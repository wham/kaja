//go:build ios

package main

/*
#cgo LDFLAGS: -framework UIKit
void kajaSetAppearance(int dark);
*/
import "C"

// setAppearance puts what UIKit draws over the page (the keyboard, a select's menu,
// the document picker) in the page's theme rather than the phone's.
func setAppearance(dark bool) {
	if dark {
		C.kajaSetAppearance(1)
		return
	}
	C.kajaSetAppearance(0)
}
