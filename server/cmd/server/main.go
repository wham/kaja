package main

import (
	"flag"
	"fmt"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	assets "github.com/wham/kaja/v2"
	"github.com/wham/kaja/v2/pkg/agent"
	"github.com/wham/kaja/v2/pkg/api"
	"github.com/wham/kaja/v2/pkg/router"
)

const defaultPort = 41520

// GitRef is the git commit hash or tag, set at build time via ldflags
var GitRef string

func handleStatus(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusOK)
	w.Write([]byte("OK"))
}

func main() {
	// The server serves a workspace it does not own — a Git checkout, a mounted volume —
	// so it serves it read-only. --editable opts out of that for development.
	editable := flag.Bool("editable", false, "allow the UI to write the workspace")
	workspaceDir := flag.String("workspace", "../workspace", "the folder holding the kaja.json to serve")
	flag.Parse()

	workspaceFile := filepath.Join(*workspaceDir, "kaja.json")
	workspace := api.LoadGetWorkspaceResponse(workspaceFile).Workspace

	mime.AddExtensionType(".ts", "text/plain")
	mux := http.NewServeMux()

	// No variable store on the web server: a "${secret}" variable's value comes from the
	// environment.
	apiService := api.NewApiService(workspaceFile, *editable, GitRef, "", nil)

	// The internal Api service and the per-app target lane, the same two the desktop
	// mounts under its webview.
	router.Mount(mux, apiService)

	// The agent session. A script runs in a browser, so a deployed kaja can only answer
	// an agent by forwarding the run to a window that has offered itself. The window makes
	// up the token and holds the stream; this server holds nothing at rest.
	agent.Mount(mux, agent.NewRegistry(agent.NewWorkspaceScripts(apiService), agent.NewWorkspaceApps(apiService), agent.Streamed, GitRef))

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}

		http.ServeFileFS(w, r, assets.StaticFS, "static/index.html")
	})

	mux.HandleFunc("GET /static/{name...}", func(w http.ResponseWriter, r *http.Request) {
		// index.html must be served via /.
		if r.PathValue("name") == "index.html" {
			http.NotFound(w, r)
			return
		}

		http.ServeFileFS(w, r, assets.StaticFS, "static/"+r.PathValue("name"))
	})

	mux.HandleFunc("GET /main.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript")
		w.Write(assets.ReadUiBundle().MainJs)
	})

	mux.HandleFunc("GET /main.css", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/css")
		w.Write(assets.ReadUiBundle().MainCss)
	})

	mux.HandleFunc("GET /typescript.worker.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript")
		w.Write(assets.ReadUiBundle().WorkerJs)
	})

	mux.HandleFunc("GET /status", handleStatus)

	root := http.NewServeMux()
	root.Handle(workspace.PathPrefix+"/", logRequest(http.StripPrefix(workspace.PathPrefix, mux)))

	// Used in kaja launch scripts to determine if the server has started. slog.Info is
	// not visible with Docker's -a STDOUT flag — its output is buffered. Ideally rewrite
	// the launch scripts to use the /status endpoint.
	fmt.Println("Server started")
	port := listenPort(os.Getenv("KAJA_PORT"))
	slog.Info("Server started", "URL", fmt.Sprintf("http://localhost:%d", port))
	// No write timeout: a watch and a long stream are responses that take as long as
	// they take. The header timeout is what a client holding a connection open
	// without saying anything costs.
	server := &http.Server{Addr: fmt.Sprintf(":%d", port), Handler: root, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	slog.Error("Failed to start server", "error", server.ListenAndServe())
	os.Exit(1)
}

// listenPort is the one port a served kaja answers on, MCP included. KAJA_PORT moves it
// so that two can run on one machine.
func listenPort(value string) int {
	if value == "" {
		return defaultPort
	}
	port, err := strconv.Atoi(value)
	if err != nil || port < 1 || port > 65535 {
		slog.Warn("Ignored KAJA_PORT, which is not a port", "value", value)
		return defaultPort
	}
	return port
}

func logRequest(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rw := &responseWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rw, r)
		slog.Info("Request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", rw.status)
	})
}

type responseWriter struct {
	http.ResponseWriter
	status int
}

func (rw *responseWriter) WriteHeader(code int) {
	rw.status = code
	rw.ResponseWriter.WriteHeader(code)
}

func (rw *responseWriter) Flush() {
	if flusher, ok := rw.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}
