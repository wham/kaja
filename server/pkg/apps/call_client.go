package apps

import "net/http"

// NewCallClient is the HTTP client an app makes its calls with. It has no timeout: a
// call lives as long as the request that asked for it, and Stop is that request's
// context. The transport is the app's own, so closing its idle connections closes no
// other app's, and it keeps enough of them that a script fanning out over one host
// reuses connections rather than dialling one per call, which the default of two does.
func NewCallClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConnsPerHost = 64
	return &http.Client{Transport: transport}
}
