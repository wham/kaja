package main

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"syscall"
	"testing"

	"github.com/wham/kaja/v2/pkg/agent"
)

func TestListenFailureNamesTheCommandThatFindsTheHolder(t *testing.T) {
	held := fmt.Errorf("listen: %w", syscall.EADDRINUSE)

	message, command := listenFailure(held, 41521, "darwin", false)
	if !strings.Contains(message, "in use by another program") || command != "lsof -nP -iTCP:41521 -sTCP:LISTEN" {
		t.Fatalf("got %q, %q", message, command)
	}
	if _, command := listenFailure(held, 41521, "windows", false); command != "netstat -ano | findstr :41521" {
		t.Fatalf("got %q", command)
	}

	message, command = listenFailure(held, 41521, "darwin", true)
	if !strings.Contains(message, "Another copy of Kaja") || command != "" {
		t.Fatalf("got %q, %q", message, command)
	}

	message, command = listenFailure(errors.New("permission denied"), 41521, "darwin", false)
	if !strings.Contains(message, "permission denied") || command != "" {
		t.Fatalf("got %q, %q", message, command)
	}
}

func TestKajaHoldsPort(t *testing.T) {
	port := func(server *httptest.Server) int {
		return server.Listener.Addr().(*net.TCPAddr).Port
	}

	kaja := httptest.NewServer(http.HandlerFunc(agent.NewRegistry(nil, nil, agent.Direct, "").ServeMCP))
	defer kaja.Close()
	if !kajaHoldsPort(port(kaja)) {
		t.Fatal("a Kaja was not recognised")
	}

	other := httptest.NewServer(http.NotFoundHandler())
	defer other.Close()
	if kajaHoldsPort(port(other)) {
		t.Fatal("another program was taken for a Kaja")
	}
}

func TestMCPPortFrom(t *testing.T) {
	for value, want := range map[string]int{"": 41521, "41531": 41531, "0": 41521, "70000": 41521, "port": 41521} {
		if got := mcpPortFrom(value); got != want {
			t.Errorf("mcpPortFrom(%q) = %d, want %d", value, got, want)
		}
	}
}
