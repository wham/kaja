package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"sigs.k8s.io/yaml"

	"github.com/wham/kaja/v2/pkg/agent"
	"github.com/wham/kaja/v2/pkg/api"
	"github.com/wham/kaja/v2/pkg/router"
)

// GitRef is the git commit hash or tag, set at build time via ldflags
var GitRef string

// headerBandHeight is the 40px row the sidebar header and the command row share
// across the seam. The window buttons are centred on it rather than on the title bar
// AppKit would measure against.
const headerBandHeight = 40

// The project's configuration, which is also the product's identity: the same
// file the wails3 CLI reads and the bundle's Info.plist is rendered from.
//
//go:embed build/config.yml
var configurationYAML []byte

type Configuration struct {
	Info struct {
		ProductName string `json:"productName"`
		Version     string `json:"version"`
		Copyright   string `json:"copyright"`
	} `json:"info"`
}

var config Configuration

func init() {
	if err := yaml.Unmarshal(configurationYAML, &config); err != nil {
		slog.Error("Failed to parse build/config.yml", "error", err)
	}
}

var cfBundleVersionRe = regexp.MustCompile(`(?s)<key>CFBundleVersion</key>\s*<string>([^<]*)</string>`)

// buildNumber returns the TestFlight/App Store build number stamped into the
// bundle's Info.plist (CFBundleVersion). The testflight script overrides it; an
// ordinary bundle leaves it equal to the product version, so it is only reported
// when the two differ.
func buildNumber() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	// macOS bundle layout: <App>.app/Contents/MacOS/<exe>, Info.plist one level up.
	plistPath := filepath.Join(filepath.Dir(filepath.Dir(exe)), "Info.plist")
	data, err := os.ReadFile(plistPath)
	if err != nil {
		return ""
	}
	match := cfBundleVersionRe.FindSubmatch(data)
	if match == nil {
		return ""
	}
	version := strings.TrimSpace(string(match[1]))
	if version == config.Info.Version {
		return ""
	}
	return version
}

type App struct {
	// The application and the one window it opens. v3 has no ambient context to
	// call the runtime through: what a v2 runtime.* call took a context for is a
	// method on one of these two.
	app           *application.App
	window        *application.WebviewWindow
	api           *api.ApiService
	bookmarkStore *BookmarkStore
	settings      *settingsStore
	// Nil in a test, where nothing is stored.
	keychain *keychainStore
	// The installation's own folder; the default workspace is a folder inside it.
	kajaDir string

	// Guarded by workspaceMu.
	workspaceMu      sync.Mutex
	workspaceDir     string
	workspaces       *workspaceStore
	missingWorkspace string

	// Inbound kaja:// links, and whether the UI is listening for them yet.
	// Guarded by linkMu.
	linkMu       sync.Mutex
	linksReady   bool
	pendingLinks []string

	// The switchboard an agent reaches this window through, and the optional loopback
	// listener that puts it in front of a process that is not this one. Guarded by mcpMu.
	agents    *agent.Registry
	mcpMu     sync.Mutex
	mcpServer *http.Server
	mcpURL    string
	// The port the last start asked for, whether or not it opened.
	mcpBoundPort    int
	mcpToken        string
	mcpError        string
	mcpErrorCommand string
}

func NewApp(apiService *api.ApiService, bookmarkStore *BookmarkStore, settings *settingsStore, kajaDir string, workspaceDir string) *App {
	app := &App{
		api:           apiService,
		bookmarkStore: bookmarkStore,
		settings:      settings,
		kajaDir:       kajaDir,
		workspaceDir:  workspaceDir,
		workspaces:    newWorkspaceStore(settings, kajaDir),
	}
	// One session, one window, and no proxy between an agent and this process: the same
	// switchboard the web runs, over the same scripts folder the window's own sidebar
	// reads, and answering at once because nothing sits in front of it.
	app.agents = agent.NewRegistry(agent.NewWorkspaceScripts(apiService), agent.NewWorkspaceApps(apiService), agent.Direct, config.Info.Version)
	return app
}

// attach hands the service the application and the window it drives. Called from
// main before Run, because both exist by then and every runtime call below is a
// method on one of them.
func (a *App) attach(app *application.App, window *application.WebviewWindow) {
	a.app = app
	a.window = window
}

// ServiceStartup is the v3 startup hook. It runs once, in registration order,
// before the frontend is served.
func (a *App) ServiceStartup(ctx context.Context, options application.ServiceOptions) error {
	// The UI says when it is listening, and everything held so far goes to it.
	a.app.Event.On("link:ready", func(*application.CustomEvent) { a.flushLinks() })
	a.app.Event.On("window:front", func(*application.CustomEvent) { a.bringToFront() })
	a.app.Event.On("signin:settled", func(*application.CustomEvent) { a.closeSignIn() })
	a.app.Event.On("signin:ask", func(*application.CustomEvent) { a.askSignIn() })

	// On their own goroutines because both end in a dialog or a reload, which wait on
	// the main thread.
	a.app.Event.On("workspace:choose", func(*application.CustomEvent) { go a.chooseWorkspace() })
	a.app.Event.On("workspace:open", func(event *application.CustomEvent) {
		if dir, ok := event.Data.(string); ok && dir != "" {
			go a.openWorkspace(dir, "")
		}
	})

	// The window's zoom is the webview's own, so the window asks for it here rather than
	// drawing it itself. The buttons in the corner are the system's and are not scaled by
	// it, so the band they are centred on is a different number of points at every zoom.
	a.app.Event.On("zoom:changed", func(event *application.CustomEvent) {
		factor, ok := event.Data.(float64)
		if !ok || factor <= 0 {
			return
		}
		setPageZoom(factor)
		alignTrafficLights(int(math.Round(headerBandHeight * factor)))
	})

	a.app.Event.On("appearance:changed", func(event *application.CustomEvent) {
		if mode, ok := event.Data.(string); ok {
			setAppearance(mode == "night")
		}
	})

	// The token is the installation's address rather than the listener's, so it is
	// minted when kaja starts rather than when its server does: the MCP page names it
	// and every snippet on it is copyable before the switch has ever been turned on.
	a.mcpMu.Lock()
	a.mcpToken = a.loadOrCreateMCPToken()
	if appIntents {
		if _, err := a.agents.Open(a.mcpToken); err != nil {
			slog.Error("Failed to open the agent session", "error", err)
		}
	}
	a.mcpMu.Unlock()

	// Started here rather than left for the window to ask for: the window attaches to
	// whatever is already running when it reads MCPServerInfo.
	if mcpListenerAlways || a.settings.load().Mcp.Enabled {
		a.startMCPServer()
	}

	// Read here rather than in main because a folder outside the container is reachable
	// only once the bookmarks are restored, which happens before this hook. On its own
	// goroutine because a dialog waits on the main thread, which is running this hook.
	if a.missingWorkspace != "" {
		go a.reportMissingWorkspace(a.missingWorkspace)
	}

	return nil
}

// ServiceShutdown stops the MCP server and whatever the Api service is watching.
func (a *App) ServiceShutdown() error {
	a.stopMCPServer()
	return a.api.Close()
}

// openLink is what the platform hands a kaja:// link to. It is held until the UI is
// listening rather than emitted at once: a link is what launches the app as often as
// not, and on a cold launch this runs long before there is a webview to hear it.
// What the link means is the UI's to decide (scriptLink.ts); which workspace it means
// it in is decided here, since the script may be in one that isn't open.
func (a *App) openLink(link string) {
	if dir, elsewhere := a.workspaceForLink(link); elsewhere {
		go a.openWorkspace(dir, link)
		return
	}
	a.linkMu.Lock()
	if !a.linksReady {
		a.pendingLinks = append(a.pendingLinks, link)
		a.linkMu.Unlock()
		return
	}
	a.linkMu.Unlock()
	a.deliverLink(link)
}

func (a *App) flushLinks() {
	a.linkMu.Lock()
	a.linksReady = true
	pending := a.pendingLinks
	a.pendingLinks = nil
	a.linkMu.Unlock()

	for _, link := range pending {
		a.deliverLink(link)
	}
}

func (a *App) deliverLink(link string) {
	a.window.UnMinimise()
	a.window.Show()
	a.app.Event.Emit("link:open", link)
}

// bringToFront raises the window over whatever app has the focus, which Show alone
// does not do while Kaja is in the background.
func (a *App) bringToFront() {
	a.window.UnMinimise()
	a.window.Show()
	a.window.Focus()
}

// buildAppMenu assembles the native application menu.
func (a *App) buildAppMenu() *application.Menu {
	appMenu := a.app.Menu.New()
	appMenu.AddRole(application.AppMenu)

	fileMenu := appMenu.AddSubmenu("File")
	// No accelerator: the key for a new script is the window's own, and it is the
	// workspace's to rebind. An accelerator here is macOS taking one fixed key before
	// the webview ever sees it, which is the one way the menu and the window could
	// come to disagree about what ⌘N does.
	fileMenu.Add("New Script").OnClick(func(*application.Context) {
		a.app.Event.Emit("menu:newScript")
	})
	fileMenu.Add("New App…").OnClick(func(*application.Context) {
		a.app.Event.Emit("menu:newApp")
	})
	fileMenu.AddSeparator()
	fileMenu.Add("Open Workspace…").OnClick(func(*application.Context) {
		go a.chooseWorkspace()
	})
	// Rebuilt whenever the list changes.
	recent := fileMenu.AddSubmenu("Open Recent")
	info := a.Workspaces()
	for _, workspace := range info.Known {
		dir := workspace.Dir
		item := recent.AddCheckbox(workspace.Name, dir == info.Current.Dir)
		item.OnClick(func(*application.Context) {
			go a.openWorkspace(dir, "")
		})
	}
	recent.AddSeparator()
	recent.Add("Clear Menu").OnClick(func(*application.Context) {
		go a.clearRecentWorkspaces()
	})

	appMenu.AddRole(application.EditMenu)
	viewMenu := appMenu.AddSubmenu("View")
	viewMenu.Add("Reload").SetAccelerator("CmdOrCtrl+R").OnClick(func(*application.Context) {
		a.window.Reload()
	})
	appMenu.AddRole(application.WindowMenu)

	helpMenu := appMenu.AddSubmenu("Help")
	helpMenu.Add("Show Config in Finder").OnClick(func(*application.Context) {
		a.showWorkspaceInFinder()
	})
	helpMenu.Add("Show Logs in Finder").OnClick(func(*application.Context) {
		a.showLogsInFinder()
	})

	return appMenu
}

// showWorkspaceInFinder reveals the open workspace's kaja.json in the system file
// browser with the file itself selected.
func (a *App) showWorkspaceInFinder() {
	a.workspaceMu.Lock()
	dir := a.workspaceDir
	a.workspaceMu.Unlock()
	selectInFinder(workspaceFileIn(dir))
}

// showLogsInFinder reveals the logs directory (see LogFromUI) in the system
// file browser, creating it first if it doesn't exist yet.
func (a *App) showLogsInFinder() {
	dir := filepath.Join(a.kajaDir, "logs")
	if err := os.MkdirAll(dir, 0755); err != nil {
		slog.Warn("Failed to create logs directory", "error", err)
		return
	}
	openFolderInFinder(dir)
}

// ShowFileInFinder reveals a path in the system file browser, selected in the folder
// holding it. A path that isn't there yet falls back to the nearest ancestor that is,
// so the link always lands somewhere.
//
// Everything here goes through the selecting call rather than opening the folder,
// because a sandboxed kaja is not allowed to open a folder it has no access to and an
// agent's configuration file is one such folder every time. Revealing is not gated the
// same way: Finder does it on kaja's behalf, so it works wherever the path is.
func (a *App) ShowFileInFinder(path string) {
	if target := revealTarget(path); target != "" {
		selectInFinder(target)
	}
}

// OpenInBrowser hands a URL to the system browser, the webview being no place to
// navigate away to.
func (a *App) OpenInBrowser(url string) error {
	return a.openInBrowser(url)
}

// revealTarget is the path Finder is pointed at: the one asked for, or the nearest
// ancestor that answers for itself. Empty where there is nothing to reveal.
func revealTarget(path string) string {
	if strings.TrimSpace(path) == "" {
		return ""
	}
	for p := path; ; {
		// A stat that fails for anything but the path not being there is a question this
		// process can't answer — under the App Sandbox a path outside the container may
		// refuse its metadata — so Finder is asked about it rather than the walk climbing
		// past the folder the answer was in.
		if _, err := os.Stat(p); err == nil || !errors.Is(err, os.ErrNotExist) {
			return p
		}
		parent := filepath.Dir(p)
		if parent == p {
			return ""
		}
		p = parent
	}
}

// LogFromUI appends a log line from the frontend to <kajaHome>/logs/kaja.log, tagged
// "[ui]". The webview console is otherwise only reachable through Web Inspector, so
// this is how a TestFlight user captures frontend errors.
func (a *App) LogFromUI(level string, message string) error {
	_, err := fmt.Fprintf(kajaLog, "%s [ui] [%s] %s\n", time.Now().Format(time.RFC3339), level, message)
	return err
}

// ResolvedVariables returns every configured variable's value, including the ones
// kaja.json only names. Scripts read them as kaja.variables.<name>. Desktop only: its
// UI runs inside this process, so there is no remote browser being handed a value it
// shouldn't have.
func (a *App) ResolvedVariables() (map[string]string, error) {
	return a.api.Variables().Values(), nil
}

// OpenDirectoryDialog opens a native directory picker, inside start where one is
// given, so a folder already named is granted with one click. On macOS it saves a
// security-scoped bookmark so the sandbox remembers access across app restarts.
func (a *App) OpenDirectoryDialog(start string) (string, error) {
	dialog := a.app.Dialog.OpenFile().
		CanChooseFiles(false).
		CanChooseDirectories(true).
		SetTitle("Select Workspace Directory")
	if start != "" {
		dialog = dialog.SetDirectory(start)
	}
	dir, err := dialog.PromptForSingleSelection()
	if err != nil || dir == "" {
		return dir, err
	}

	if a.bookmarkStore != nil {
		if err := a.bookmarkStore.Save(dir, dir); err != nil {
			slog.Warn("Failed to save bookmark", "path", dir, "error", err)
		}
	}

	return dir, nil
}

// OpenFileDialog opens a native file picker for a single file. On macOS it saves a
// security-scoped bookmark so a sandboxed app (e.g. a gRPC app reading its
// certificates) can read the file across restarts.
func (a *App) OpenFileDialog() (string, error) {
	path, err := a.app.Dialog.OpenFile().
		CanChooseFiles(true).
		CanChooseDirectories(false).
		SetTitle("Select File").
		PromptForSingleSelection()
	if err != nil || path == "" {
		return path, err
	}

	if a.bookmarkStore != nil {
		if err := a.bookmarkStore.Save(path, path); err != nil {
			slog.Warn("Failed to save bookmark", "path", path, "error", err)
		}
	}

	return path, nil
}

// restoreBookmarks resolves every saved security-scoped bookmark, re-granting sandbox
// access on app restart.
func restoreBookmarks(store *BookmarkStore) {
	entries, err := store.loadEntries()
	if err != nil {
		return
	}
	for _, e := range entries {
		path, err := store.Restore(e.Key)
		if err != nil {
			slog.Warn("Failed to restore bookmark", "key", e.Key, "error", err)
			continue
		}
		slog.Info("Restored sandbox access", "path", path)
	}
}

// appSupportDir returns the app's sandboxed Application Support directory.
// Under App Sandbox this resolves to ~/Library/Containers/<bundle-id>/Data/Library/Application Support/kaja.
// Outside sandbox it resolves to ~/Library/Application Support/kaja.
func appSupportDir() (string, error) {
	homeDir, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(homeDir, "Library", "Application Support", "kaja")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	return dir, nil
}

// webviewHandler is everything the window fetches: the UI, the two call lanes the
// web server answers on, the agent switchboard it offers itself to, and the one lane
// only the desktop has. The webview asks for all of it over HTTP the way a browser
// does — same requests, same gRPC-Web framing, same X-Kaja-App and kaja-upstream
// channels, same NDJSON stream — so the desktop has no transport of its own and
// nothing to keep in step.
func webviewHandler(apiService *api.ApiService, agents *agent.Registry, assets http.Handler) http.Handler {
	mux := http.NewServeMux()
	router.Mount(mux, apiService)
	agent.Mount(mux, agents)
	// Registered here rather than in router.Mount, which the web serves too: a script's
	// own fetch is the browser's call everywhere a browser can make it.
	mountFetch(mux, &http.Client{})
	mux.Handle("/", assets)
	return mux
}

func main() {
	kajaDir, err := appSupportDir()
	if err != nil {
		slog.Error("Failed to get application support directory", "error", err)
		println("Error:", err.Error())
		return
	}

	setupLogging(kajaDir)

	defaultDir := defaultWorkspaceDir(kajaDir)
	keychain := NewKeychainStore()
	if err := migrateDefaultWorkspace(kajaDir, osKeychainItems{keychain}); err != nil {
		slog.Error("Failed to move the default workspace", "error", err)
		println("Error:", err.Error())
		return
	}
	if err := os.MkdirAll(defaultDir, 0755); err != nil {
		slog.Error("Failed to create the default workspace", "path", defaultDir, "error", err)
		println("Error:", err.Error())
		return
	}

	bookmarkStore := NewBookmarkStore(filepath.Join(kajaDir, "bookmarks.json"))
	restoreBookmarks(bookmarkStore)

	// After the bookmarks, which is what grants access to a folder outside the container.
	if err := migrateSettings(kajaDir); err != nil {
		slog.Error("Failed to move the settings", "error", err)
		println("Error:", err.Error())
		return
	}
	settings := newSettingsStore(kajaDir)
	workspaces := newWorkspaceStore(settings, kajaDir)
	workspaceDir, missingWorkspace := workspaces.current()
	if workspaceDir != defaultDir {
		if err := readableFolder(workspaceDir); err != nil {
			slog.Warn("Failed to open the last workspace", "path", workspaceDir, "error", err)
			missingWorkspace, workspaceDir = workspaceDir, defaultDir
		}
	}
	workspaceFile := workspaceFileIn(workspaceDir)

	// Create API service. Variable values that kaja.json only names live in the
	// OS keychain, filed under the workspace's id.
	apiService := api.NewApiService(workspaceFile, true, GitRef, buildNumber(), keychain)
	adoptStoredValues(apiService, workspaceFile, osKeychainItems{keychain})

	kaja := NewApp(apiService, bookmarkStore, settings, kajaDir, workspaceDir)
	kaja.missingWorkspace = missingWorkspace
	kaja.keychain = keychain

	// Creating the application, creating the window and running are three steps in v3.
	// The About box is the application's Name and Description rather than a Mac option:
	// the AppMenu role's About item shows them.
	wailsApp := application.New(application.Options{
		Name:        config.Info.ProductName,
		Description: config.Info.Version + "\n" + config.Info.Copyright,
		Services: []application.Service{
			application.NewService(kaja),
		},
		Assets: application.AssetOptions{
			Handler: webviewHandler(apiService, kaja.agents, assetHandler()),
		},
		LogLevel: slog.LevelError,
		Mac: application.MacOptions{
			// v2 quit with its only window; v3 keeps the application alive unless told.
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	// The window buttons are part of the same row as the sidebar header and the command
	// row. Asked for here rather than from the startup hook, which runs behind whatever
	// else that hook does: this is the window's geometry, so it is queued before the app
	// runs rather than racing the first frame.
	alignTrafficLights(headerBandHeight)

	window := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: config.Info.ProductName,
		// The size VS Code and its forks open a workspace window at, and the minimum they
		// allow. Wails centers the window on the display for us, and macOS puts it back
		// where it was left from the second launch on.
		Width:            1440,
		Height:           900,
		MinWidth:         400,
		MinHeight:        270,
		BackgroundColour: application.NewRGB(23, 23, 23),
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarHidden,
		},
		URL: "/",
	})

	kaja.attach(wailsApp, window)
	rememberWindowFrame(window)
	serveIntents(kaja)
	wailsApp.Menu.Set(kaja.buildAppMenu())

	// A kaja:// link is an application event in v3 rather than a Mac option. Registered
	// before Run so the URL a cold launch arrives with is not the one that is missed.
	wailsApp.Event.OnApplicationEvent(events.Common.ApplicationLaunchedWithUrl, func(event *application.ApplicationEvent) {
		kaja.openLink(event.Context().URL())
	})
	onOpenURL(kaja.openLink)

	if err := wailsApp.Run(); err != nil {
		println("Error:", err.Error())
	}
}
