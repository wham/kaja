//go:build ios

package main

import "path/filepath"

// workspaceLocation says where a workspace is in a phone's own words: the app's
// container is a path nobody can go to, and a folder picked in Files is known by its name.
func workspaceLocation(home, dir string) string {
	if rel, err := filepath.Rel(home, dir); err == nil && filepath.IsLocal(rel) {
		return "On this iPhone"
	}
	return filepath.Base(dir)
}
