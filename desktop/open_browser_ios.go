//go:build ios

package main

/*
#cgo LDFLAGS: -framework UIKit -framework AuthenticationServices
#include <stdlib.h>
void kajaBeginSignIn(const char *url);
void kajaEndSignIn(void);
*/
import "C"

import (
	"net/url"
	"sync"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Wails' Browser.OpenURL spawns `open`, which a phone hasn't got and its sandbox
// wouldn't run; UIKit is what hands a URL to Safari.
//
// A sign-in that comes back to the loopback listener is the exception: Safari
// leaves Kaja in the background, iOS suspends it, and the redirect waits on a
// listener that can't answer. An authentication session is presented over Kaja,
// which keeps it in the foreground until the window says the sign-in settled.
func (a *App) openInBrowser(link string) error {
	if !returnsToLoopback(link) {
		application.IOS.OpenURL(link)
		return nil
	}
	signInMu.Lock()
	signInOpen = true
	signInApp = a
	signInMu.Unlock()
	target := C.CString(link)
	defer C.free(unsafe.Pointer(target))
	C.kajaBeginSignIn(target)
	return nil
}

func (a *App) closeSignIn() {
	C.kajaEndSignIn()
	signInMu.Lock()
	signInOpen = false
	signInMu.Unlock()
}

var (
	signInMu   sync.Mutex
	signInOpen bool
	signInApp  *App
)

// askSignIn answers whether the sign-in sheet is still up, now if it is not and
// when it closes if it is. iOS drops the window's request for the sign-in while
// the sheet covers it, and the window is frozen with it, so it asks once it is
// back rather than counting on an event sent while it could not hear it.
func (a *App) askSignIn() {
	signInMu.Lock()
	open := signInOpen
	signInMu.Unlock()
	if !open {
		a.app.Event.Emit("signin:closed")
	}
}

//export kajaSignInClosed
func kajaSignInClosed() {
	go signInClosed()
}

func signInClosed() {
	signInMu.Lock()
	app := signInApp
	wasOpen := signInOpen
	signInOpen = false
	signInMu.Unlock()
	if wasOpen && app != nil {
		app.app.Event.Emit("signin:closed")
	}
}

func returnsToLoopback(link string) bool {
	parsed, err := url.Parse(link)
	if err != nil {
		return false
	}
	redirect, err := url.Parse(parsed.Query().Get("redirect_uri"))
	return err == nil && redirect.Scheme == "http" && redirect.Hostname() == "127.0.0.1"
}
