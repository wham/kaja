package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/wham/kaja/v2/pkg/agent"
	"github.com/wham/kaja/v2/pkg/api"
	"github.com/wham/kaja/v2/pkg/mcp"
)

// MCP wiring. The switchboard is pkg/agent's, the same one a deployed kaja answers an
// agent with, and the desktop is its degenerate case: one session on the token this
// process persists, with one window attached while the server is on over the mux the
// webview already fetches its calls on. What is left here is the one thing only this
// process can do: a loopback listener, because an agent lives in another process and
// cannot reach a wails:// URL.

// defaultMCPPort is the loopback port the MCP server binds to unless told otherwise.
// Never OS-assigned, so the connection command shown to the user stays valid across
// restarts. It sits next to kaja's web port (41520) in the registered range, so the OS
// won't hand it out as an ephemeral port.
const defaultMCPPort = 41521

const mcpPortVariable = "KAJA_MCP_PORT"

// Where the port came from, most binding first. The default has no name.
const (
	mcpPortFromEnvironment = "environment"
	mcpPortFromSettings    = "settings"
	mcpPortFromWorkspace   = "workspace"
)

func validMCPPort(port int) bool {
	return port >= 1024 && port <= 65535
}

// resolveMCPPort picks the port from the launch environment, then the person's
// setting, then kaja.json. One that is not a usable port is passed over.
func resolveMCPPort(environment string, setting int, workspace int) (port int, source string) {
	if environment != "" {
		if port, err := strconv.Atoi(strings.TrimSpace(environment)); err == nil && validMCPPort(port) {
			return port, mcpPortFromEnvironment
		}
		slog.Warn("Ignored "+mcpPortVariable+", which is not a port from 1024 to 65535", "value", environment)
	}
	if validMCPPort(setting) {
		return setting, mcpPortFromSettings
	}
	if validMCPPort(workspace) {
		return workspace, mcpPortFromWorkspace
	}
	return defaultMCPPort, ""
}

func (a *App) mcpPort() (port int, source string) {
	workspace := 0
	if a.api != nil {
		if response, err := a.api.GetWorkspace(context.Background(), &api.GetWorkspaceRequest{}); err == nil {
			workspace = int(response.GetWorkspace().GetMcp().GetPort())
		}
	}
	return resolveMCPPort(os.Getenv(mcpPortVariable), a.settings.load().Mcp.Port, workspace)
}

// MCPInfo is reported to the UI so it can show and control the MCP server and attach
// its window to the session that server reaches. Error is set when the server couldn't
// start (e.g. the port was already in use).
type MCPInfo struct {
	Enabled bool   `json:"enabled"`
	URL     string `json:"url"`
	Token   string `json:"token"`
	Error   string `json:"error"`
	// Port is the one the listener binds when it is on, and PortSource what named it:
	// "environment", "settings", "workspace", or "" for the default.
	Port       int    `json:"port"`
	PortSource string `json:"portSource"`
	// ErrorCommand is what to run in a terminal to see what Error is about.
	ErrorCommand string `json:"errorCommand"`
	// Intents is whether the system's App Intents reach the session, which keeps the
	// window attached with the switch off.
	Intents bool `json:"intents"`
	// ConfigurationPaths is where each agent keeps the file its snippet goes
	// into, keyed by the agent the MCP page shows it under.
	ConfigurationPaths map[string]string `json:"configurationPaths"`
}

// MCPServerInfo returns the current connection details for the UI's MCP page.
func (a *App) MCPServerInfo() MCPInfo {
	a.mcpMu.Lock()
	defer a.mcpMu.Unlock()
	return a.mcpInfoLocked()
}

// SetMCPServerEnabled starts or stops the loopback server, writes the switch into the
// settings so the next launch comes up the same way, and returns its new state.
func (a *App) SetMCPServerEnabled(enabled bool) MCPInfo {
	if enabled {
		a.startMCPServer()
	} else {
		a.stopMCPServer()
	}

	a.mcpMu.Lock()
	defer a.mcpMu.Unlock()
	// What is written is what the switch actually did, not what was asked of it: a
	// listener that refused to start is an error to report now rather than a state to
	// come back up in and fail again.
	running := a.mcpServer != nil
	if err := a.settings.update(func(settings *Settings) { settings.Mcp.Enabled = running }); err != nil {
		slog.Error("Failed to persist the MCP server setting", "error", err)
		// Never over the reason the server itself failed, which is the more useful of the two.
		if a.mcpError == "" {
			a.mcpError = fmt.Sprintf("The switch could not be written to %s: %s", settingsFileName, err)
		}
	}
	return a.mcpInfoLocked()
}

// SetMCPPort writes the person's own port, 0 to have none, and moves a listener that
// is up, or that failed to come up, onto whatever port that leaves.
func (a *App) SetMCPPort(port int) MCPInfo {
	if port != 0 && !validMCPPort(port) {
		return a.MCPServerInfo()
	}
	if err := a.settings.update(func(settings *Settings) { settings.Mcp.Port = port }); err != nil {
		slog.Error("Failed to persist the MCP port", "error", err)
		a.mcpMu.Lock()
		defer a.mcpMu.Unlock()
		a.mcpError = fmt.Sprintf("The port could not be written to %s: %s", settingsFileName, err)
		return a.mcpInfoLocked()
	}
	return a.followMCPPort()
}

// followMCPPort rebinds the listener when the port it should be on is no longer the
// one it is on, which is what a new setting or another workspace's kaja.json does.
func (a *App) followMCPPort() MCPInfo {
	port, _ := a.mcpPort()
	a.mcpMu.Lock()
	moved := !mcpListenerAlways && (a.mcpServer != nil || a.mcpError != "") && a.mcpBoundPort != port
	a.mcpMu.Unlock()
	if !moved {
		return a.MCPServerInfo()
	}
	a.stopMCPServer()
	return a.SetMCPServerEnabled(true)
}

// forgetCatalog empties what an agent is told is callable, so the workspace just left
// does not go on answering until the reloaded window pushes its own.
func (a *App) forgetCatalog() {
	a.mcpMu.Lock()
	token := a.mcpToken
	a.mcpMu.Unlock()
	if session, ok := a.agents.Session(token); ok {
		session.SetCatalog(mcp.Catalog{})
	}
}

// RegenerateMCPToken mints a new bearer token and moves a running session onto it.
// Every configuration already pasted names the old one, which is what the page warns
// about before it asks for this.
func (a *App) RegenerateMCPToken() MCPInfo {
	a.mcpMu.Lock()
	defer a.mcpMu.Unlock()

	token := randomToken(24)
	if err := a.writeMCPToken(token); err != nil {
		a.mcpError = fmt.Sprintf("Failed to store the new MCP token: %s", err)
		slog.Error("Failed to persist MCP token", "error", err)
		return a.mcpInfoLocked()
	}
	previous := a.mcpToken
	a.mcpToken = token
	if a.mcpServer == nil && !appIntents {
		return a.mcpInfoLocked()
	}
	// Opened before the old one is dropped, so the window has somewhere to reattach.
	if _, err := a.agents.Open(token); err != nil {
		a.mcpError = fmt.Sprintf("The MCP token is unusable: %s. Regenerate it.", err)
		slog.Error("Failed to open the agent session", "error", err)
		return a.mcpInfoLocked()
	}
	if previous != "" {
		a.agents.Drop(previous)
	}
	a.mcpError, a.mcpErrorCommand = "", ""
	slog.Info("MCP token regenerated")
	return a.mcpInfoLocked()
}

// The token is reported whether or not the server is running: it is the installation's,
// not the listener's, so a stopped server still has the one every pasted configuration
// names — and the page's snippets stay copyable. Startup mints it, which is why a
// workspace whose server has never been turned on has one too.
// Must be called with mcpMu held.
func (a *App) mcpInfoLocked() MCPInfo {
	port, source := a.mcpPort()
	return MCPInfo{
		Port:               port,
		PortSource:         source,
		Enabled:            a.mcpServer != nil,
		Intents:            appIntents,
		URL:                a.mcpURL,
		Token:              a.readMCPToken(),
		Error:              a.mcpError,
		ErrorCommand:       a.mcpErrorCommand,
		ConfigurationPaths: mcpAgentConfigurationPaths(),
	}
}

// mcpAgentConfigurationPaths is the file each agent keeps its MCP servers in, so the
// page can link to the one it is telling you to edit. An agent whose path this machine
// can't answer for is absent, and its snippet names the file without a link.
func mcpAgentConfigurationPaths() map[string]string {
	paths := map[string]string{}
	home, err := homeDir()
	if err != nil {
		return paths
	}
	// The three configuration roots are the three Claude Desktop looks in: Application
	// Support, %AppData%, and ~/.config. Cline files itself under the same root, inside
	// the VS Code extension that hosts it.
	if dir := configurationDir(home); dir != "" {
		paths["claudeDesktop"] = filepath.Join(dir, "Claude", "claude_desktop_config.json")
		paths["cline"] = filepath.Join(dir, "Code", "User", "globalStorage", "saoudrizwan.claude-dev", "settings", "cline_mcp_settings.json")
	}
	paths["cursor"] = filepath.Join(home, ".cursor", "mcp.json")
	paths["windsurf"] = filepath.Join(home, ".codeium", "windsurf", "mcp_config.json")
	paths["codex"] = filepath.Join(home, ".codex", "config.toml")
	// Zed and Goose read ~/.config on every platform, macOS included, so these two
	// don't go through the configuration root.
	paths["zed"] = filepath.Join(home, ".config", "zed", "settings.json")
	paths["goose"] = filepath.Join(home, ".config", "goose", "config.yaml")
	return paths
}

// homeDir is the home directory of whoever is running kaja, which is not what
// os.UserHomeDir answers with here: it reads $HOME, and under the App Sandbox $HOME is
// kaja's own container, so every agent's configuration file would be looked for inside
// it. os/user reads pw_dir through the directory service, which the sandbox does not
// rewrite, so it reports the real home on either side of it.
func homeDir() (string, error) {
	if u, err := user.Current(); err == nil && u.HomeDir != "" {
		return u.HomeDir, nil
	}
	return os.UserHomeDir()
}

// configurationDir is os.UserConfigDir resolved against a home directory handed in.
// Only macOS derives that root from $HOME and only macOS sandboxes, so %AppData% and
// $XDG_CONFIG_HOME are left to the standard library, which is where they are right.
func configurationDir(home string) string {
	if runtime.GOOS == "darwin" {
		return filepath.Join(home, "Library", "Application Support")
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return dir
}

func (a *App) startMCPServer() {
	a.mcpMu.Lock()
	defer a.mcpMu.Unlock()
	if a.mcpServer != nil {
		return
	}
	a.mcpError, a.mcpErrorCommand = "", ""
	if a.mcpToken == "" {
		a.mcpToken = a.loadOrCreateMCPToken()
	}
	// Opened rather than waited for: the window attaches under this token a moment from
	// now, and an agent pointed at it before then must not be told the token is wrong.
	if _, err := a.agents.Open(a.mcpToken); err != nil {
		a.mcpError = fmt.Sprintf("The MCP token is unusable: %s. Regenerate it.", err)
		slog.Error("Failed to open the agent session", "error", err)
		return
	}
	port, _ := a.mcpPort()
	a.mcpBoundPort = port
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	ln, err := net.Listen("tcp", addr)
	if err != nil && mcpListenerAlways {
		// Nothing on a phone is configured with the port, and an app of Kaja's own is
		// pointed at whatever URL is reported.
		ln, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		// Don't fall back to a random port — that would silently break the connection
		// command the user has configured.
		a.mcpError, a.mcpErrorCommand = listenFailure(err, port, runtime.GOOS, kajaHoldsPort(port))
		slog.Error("Failed to start MCP server", "addr", addr, "error", err)
		return
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/mcp", a.agents.ServeMCP)
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	a.mcpServer = srv
	a.mcpURL = fmt.Sprintf("http://%s/mcp", ln.Addr().String())
	slog.Info("MCP server started", "url", a.mcpURL)
	go a.serveMCP(srv, ln)
}

// listenFailure is the sentence for a port that would not open and, where another
// program holds it, the command that names that program. The sandbox keeps Kaja from
// looking the holder up itself.
func listenFailure(err error, port int, goos string, heldByKaja bool) (message, command string) {
	if !errors.Is(err, syscall.EADDRINUSE) {
		return fmt.Sprintf("Port %d could not be opened: %s", port, err), ""
	}
	if heldByKaja {
		return fmt.Sprintf("Another copy of Kaja is using port %d. Quit it, then retry.", port), ""
	}
	switch goos {
	case "windows":
		command = fmt.Sprintf("netstat -ano | findstr :%d", port)
	case "linux":
		command = fmt.Sprintf("ss -ltnp 'sport = :%d'", port)
	default:
		command = fmt.Sprintf("lsof -nP -iTCP:%d -sTCP:LISTEN", port)
	}
	return fmt.Sprintf("Port %d is in use by another program. Quit it, then retry.", port), command
}

// kajaHoldsPort asks whatever listens on the port whether it is a Kaja, without a token:
// the refusal still carries the Server header.
func kajaHoldsPort(port int) bool {
	client := http.Client{Timeout: time.Second}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/mcp", port))
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.Header.Get("Server") == agent.ServerName
}

// serveMCP serves until the server is shut down. iOS reclaims a listening socket while
// the app is suspended, so accept fails once it is back in front; the port is bound
// again rather than leaving a server that answers nothing.
func (a *App) serveMCP(srv *http.Server, ln net.Listener) {
	for {
		err := srv.Serve(ln)
		if err == nil || err == http.ErrServerClosed {
			return
		}
		slog.Error("MCP server stopped", "error", err)
		for {
			time.Sleep(time.Second)
			a.mcpMu.Lock()
			current := a.mcpServer == srv
			a.mcpMu.Unlock()
			if !current {
				return
			}
			if ln, err = net.Listen("tcp", ln.Addr().String()); err == nil {
				slog.Info("MCP server listening again", "url", a.mcpURL)
				break
			}
		}
	}
}

func (a *App) stopMCPServer() {
	a.mcpMu.Lock()
	defer a.mcpMu.Unlock()
	srv := a.mcpServer
	a.mcpError, a.mcpErrorCommand = "", ""
	if srv == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		_ = srv.Close()
	}
	if !appIntents {
		a.agents.Drop(a.mcpToken)
	}
	a.mcpServer = nil
	a.mcpURL = ""
	slog.Info("MCP server stopped")
}

// loadOrCreateMCPToken returns the token the settings hold, minting one the first time.
// Persisting it keeps an installed agent working when the server is turned on again.
// Startup is what calls it: minting is a thing kaja does, never a thing reporting the
// state of the server does.
// Must be called with mcpMu held.
func (a *App) loadOrCreateMCPToken() string {
	if token := a.readMCPToken(); token != "" {
		return token
	}
	token := randomToken(24)
	if err := a.writeMCPToken(token); err != nil {
		slog.Warn("Failed to persist MCP token", "error", err)
	}
	return token
}

// readMCPToken returns the token this kaja is reached under, or "" where none has
// been written yet. It never writes one: reporting the state of the server must not be
// what creates its credential.
// Must be called with mcpMu held.
func (a *App) readMCPToken() string {
	if a.mcpToken != "" {
		return a.mcpToken
	}
	return a.settings.load().Mcp.Token
}

// Must be called with mcpMu held.
func (a *App) writeMCPToken(token string) error {
	return a.settings.update(func(settings *Settings) { settings.Mcp.Token = token })
}

func randomToken(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		// crypto/rand should never fail; fall back to a time-based value.
		return hex.EncodeToString([]byte(time.Now().Format(time.RFC3339Nano)))
	}
	return hex.EncodeToString(b)
}
