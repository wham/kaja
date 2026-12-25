//go:build !ios

package main

// setAppearance is iOS-only: a Mac's menus and pickers follow the system's theme.
func setAppearance(dark bool) {}
