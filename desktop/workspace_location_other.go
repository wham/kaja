//go:build !ios

package main

func workspaceLocation(home, dir string) string {
	return homeRelative(home, dir)
}
