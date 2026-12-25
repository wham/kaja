package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// setupLogging routes slog to <kajaHome>/logs/kaja.log so server-side logs land
// in the same shareable file as the UI logs (see LogFromUI). Without this, slog
// only writes to stderr, which a Finder-launched .app discards — so failures
// like the MCP server not starting were invisible. Output is also mirrored to
// stderr for the dev build.
func setupLogging(kajaDir string) {
	dir := filepath.Join(kajaDir, "logs")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return
	}
	kajaLog.open(filepath.Join(dir, "kaja.log"))
	w := io.MultiWriter(os.Stderr, kajaLog)
	slog.SetDefault(slog.New(newServerLogHandler(w, slog.LevelInfo)))
}

// maxLogBytes is where kaja.log is moved aside to kaja.log.1, replacing the one before
// it. Nothing else ever empties the file, and a phone's storage is what it fills.
const maxLogBytes = 5 << 20

// kajaLog is the one writer of kaja.log, for the server's lines and the UI's alike:
// two handles on the file could not move it aside without one writing on into the copy.
var kajaLog = &logFile{}

type logFile struct {
	mu   sync.Mutex
	path string
	file *os.File
	size int64
}

func (l *logFile) open(path string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.path = path
	l.reopen()
}

func (l *logFile) reopen() {
	if l.file != nil {
		l.file.Close()
		l.file = nil
	}
	f, err := os.OpenFile(l.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if err != nil {
		return
	}
	l.file, l.size = f, 0
	if info, err := f.Stat(); err == nil {
		l.size = info.Size()
	}
}

func (l *logFile) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.path == "" {
		return 0, os.ErrNotExist
	}
	if l.file == nil || l.size+int64(len(p)) > maxLogBytes {
		if l.file != nil {
			l.file.Close()
			l.file = nil
			_ = os.Rename(l.path, l.path+".1")
		}
		l.reopen()
		if l.file == nil {
			return 0, os.ErrNotExist
		}
	}
	n, err := l.file.Write(p)
	l.size += int64(n)
	return n, err
}

// serverLogHandler writes single-line records as "<time> [server] [LEVEL] msg
// key=value ...", matching the format LogFromUI uses for "[ui]" lines.
type serverLogHandler struct {
	mu    *sync.Mutex
	w     io.Writer
	level slog.Level
	attrs []slog.Attr
}

func newServerLogHandler(w io.Writer, level slog.Level) *serverLogHandler {
	return &serverLogHandler{mu: &sync.Mutex{}, w: w, level: level}
}

func (h *serverLogHandler) Enabled(_ context.Context, l slog.Level) bool {
	return l >= h.level
}

func (h *serverLogHandler) Handle(_ context.Context, r slog.Record) error {
	var b strings.Builder
	fmt.Fprintf(&b, "%s [server] [%s] %s", r.Time.Format(time.RFC3339), r.Level.String(), r.Message)
	for _, a := range h.attrs {
		fmt.Fprintf(&b, " %s=%v", a.Key, a.Value.Any())
	}
	r.Attrs(func(a slog.Attr) bool {
		fmt.Fprintf(&b, " %s=%v", a.Key, a.Value.Any())
		return true
	})
	b.WriteByte('\n')
	h.mu.Lock()
	defer h.mu.Unlock()
	_, err := io.WriteString(h.w, b.String())
	return err
}

func (h *serverLogHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	nh := *h
	nh.attrs = append(append([]slog.Attr{}, h.attrs...), attrs...)
	return &nh
}

func (h *serverLogHandler) WithGroup(_ string) slog.Handler {
	return h
}
