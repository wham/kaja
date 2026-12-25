package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLogFileMovesAsideAtItsLimit(t *testing.T) {
	path := filepath.Join(t.TempDir(), "kaja.log")
	log := &logFile{}
	log.open(path)
	line := []byte(strings.Repeat("x", 1<<20-1) + "\n")
	for i := 0; i < 12; i++ {
		if _, err := log.Write(line); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{path, path + ".1"} {
		info, err := os.Stat(name)
		if err != nil {
			t.Fatal(err)
		}
		if info.Size() > maxLogBytes {
			t.Errorf("%s is %d bytes, over the limit of %d", filepath.Base(name), info.Size(), maxLogBytes)
		}
	}
	entries, _ := os.ReadDir(filepath.Dir(path))
	if len(entries) != 2 {
		t.Errorf("%d files kept, want kaja.log and kaja.log.1", len(entries))
	}
}

func TestLogFileCountsWhatWasThereBefore(t *testing.T) {
	path := filepath.Join(t.TempDir(), "kaja.log")
	if err := os.WriteFile(path, make([]byte, maxLogBytes), 0644); err != nil {
		t.Fatal(err)
	}
	log := &logFile{}
	log.open(path)
	if _, err := log.Write([]byte("next\n")); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(path)
	if string(got) != "next\n" {
		t.Errorf("kaja.log holds %d bytes after a write past the limit, want the new line alone", len(got))
	}
}
