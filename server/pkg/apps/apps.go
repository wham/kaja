// Package apps implements kaja "apps": built-in integrations that expose a proto
// surface kaja renders and invokes the same way as a regular gRPC/Twirp app.
//
// Apps are built in today, but the App/Instance interfaces are shaped like a future
// generic gRPC "App" service so remote apps — separate processes speaking a standard
// contract — can be added without changing how the UI consumes them: Open generates
// the proto surface to render, Invoke runs a method and streams back what it answers
// with.
package apps

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"

	"github.com/wham/kaja/v2/pkg/grpc"
	"github.com/wham/protoc-go/protoc"
)

// AppHeader is the reserved header the client sends alongside the app's own, naming
// the app a call belongs to. It never reaches the wire: the request routers take it
// out and use it to look up the app — the instance to invoke, and the credential and
// transport kaja holds for it. That is what keeps a "${secret}" token where it lives,
// what makes Basic's base64 kaja's to do rather than yours, and what leaves the
// browser with no address to be told.
const AppHeader = "X-Kaja-App"

// TakeAppName removes the reserved header and returns the app it named. Header case
// is whatever the transport made of it, so it is matched without regard to case.
func TakeAppName(headers map[string]string) string {
	for name, value := range headers {
		if strings.EqualFold(name, AppHeader) {
			delete(headers, name)
			return value
		}
	}
	return ""
}

// PreviewHeader is the reserved header asking what a call would send rather than for
// the call: the door answers with the request it built and nothing goes upstream.
const PreviewHeader = "X-Kaja-Preview"

// TakePreview removes the reserved header and reports whether it was there.
func TakePreview(headers map[string]string) bool {
	for name := range headers {
		if strings.EqualFold(name, PreviewHeader) {
			delete(headers, name)
			return true
		}
	}
	return false
}

// SignInMask and ClientTokenMask are what a token kaja obtained reads as wherever a
// call reports having sent it, and what a preview writes in place of obtaining one.
const (
	SignInMask      = "${signin}"
	ClientTokenMask = "${client_credentials}"
)

// MergeMetadata adds an app's credential to the headers it sends, leaving a header
// the app configures under the same name alone: writing one out by hand is the more
// specific instruction of the two.
func MergeMetadata(headers map[string]string, metadata map[string]string) map[string]string {
	if len(metadata) == 0 {
		return headers
	}
	if headers == nil {
		headers = map[string]string{}
	}
	for name, value := range metadata {
		configured := false
		for existing := range headers {
			if strings.EqualFold(existing, name) {
				configured = true
				break
			}
		}
		if !configured {
			headers[name] = value
		}
	}
	return headers
}

// App is the contract every app type satisfies. An App is a factory: Open turns
// creation parameters into an Opened result, describing the proto surface to
// compile and the instance its methods are invoked on. ctx is the compile that asked
// for it: an app reading its surface off the network stops when the compile does.
type App interface {
	Open(ctx context.Context, parameters map[string]string, protoDir string, log func(string)) (*Opened, error)
}

// Opened is the result of opening an app: where its proto surface lives and what
// its methods are invoked on.
type Opened struct {
	// ProtoDir overrides where the proto surface to compile lives. Empty means the
	// protoDir passed to Open. A relative path ("grpcbin/proto") is resolved by the
	// compiler against the workspace, which is what an app with protos on disk uses.
	ProtoDir string
	// Compiled is the surface of an app that had to compile it to open: one that
	// generates its proto, and one that read descriptors off a server. The manifest is
	// generated off it rather than off ProtoDir, and it is let go of once that is done:
	// an opened app is kept, and this is most of what a compile allocates.
	Compiled *protoc.Result
	// Instance is what the app's methods are invoked on. Every app has one, the
	// forwarding gRPC app included: forwarding is a way of answering a call, not a
	// second kind of app.
	Instance Instance
}

// Call is one method invocation on its way to an app.
type Call struct {
	// Method is the gRPC method path, e.g. "openapi.petstore.PetstoreApi/GetPet".
	Method string
	// Request is the encoded protobuf of the method's request message.
	Request []byte
	// Headers are forwarded upstream, the app's own credential already merged in.
	Headers map[string]string
	// TLS is how a forwarded call reaches its server. It is read from kaja.json when
	// the call is made rather than held from Open, which is what makes a replaced
	// certificate take effect on the next call; an app that answers in this process
	// makes no such connection and ignores it.
	TLS grpc.TLSOptions
	// Parameters are the app's parameters as they stand when the call is made,
	// expanded and with their paths resolved: the same map Open was handed, read again
	// from kaja.json. An app that derives a credential from them derives it per call,
	// so a replaced token takes effect on the next call rather than the next compile.
	// nil means the parameters the instance was opened with, which is what an
	// instance opened outside the door is invoked with. Read-only.
	Parameters map[string]string
}

// Instance is a live, opened app that can invoke its generated methods.
type Instance interface {
	// Invoke starts the call and hands back the stream its responses arrive on. A
	// unary method is a stream of one — the frames on the wire are the same either
	// way — which is what lets one lane carry every app and every kind of method.
	Invoke(ctx context.Context, call *Call) (Stream, error)
}

// Previewer is an instance that can build the request a call would make without
// making it. It obtains nothing on the way: a token kaja would sign in or exchange
// for is written as its mask, so a preview never spends or renews one.
type Previewer interface {
	Preview(ctx context.Context, call *Call) (*Report, error)
}

// Closer is what an instance holding something between calls - an idle connection, a
// session a server tracks - also satisfies. Close releases it; the instance stays
// usable, opening what it needs again on the next call, so an instance both a cache
// and a registry point at can be closed by either without the other noticing.
type Closer interface {
	Close() error
}

// CloseInstance releases what an instance holds, where it holds anything.
func CloseInstance(instance Instance) {
	if closer, ok := instance.(Closer); ok {
		if err := closer.Close(); err != nil {
			slog.Debug("Closing an app instance", "error", err)
		}
	}
}

// Stream is a call in progress: the response messages, then what the exchange had to
// say for itself.
type Stream interface {
	// Recv returns the next response message as encoded protobuf, io.EOF once there
	// are none left.
	Recv() ([]byte, error)
	// Report is what the call has to say once Recv has stopped — a trailer is
	// metadata about a response, so there is nothing to read before there is one.
	Report() *Report
}

// Opener is a Stream that knows its exchange before its first message. A stream let go
// of never reaches the trailer its Report is carried in, and letting go is how most end.
type Opener interface {
	// Opening is called once, before Recv.
	Opening() *Report
}

// Report is what a call says about itself beside its response messages: the hop kaja
// made on its behalf, and what a forwarded call's server answered with.
type Report struct {
	// Metadata is what a forwarded call's server answered with, under its own names.
	// That lane is a bridge rather than a hop — the same call is forwarded — so the
	// server's metadata is the response's own rather than an exchange of kaja's.
	Metadata map[string]string
	// RequestHeaders/ResponseHeaders are the upstream exchange an app made on the
	// call's behalf, which the client shows as the API's own headers. An app with no
	// upstream hop leaves them empty.
	RequestHeaders  map[string]string
	ResponseHeaders map[string]string
	// Request, Status and StatusText are the upstream exchange the Headers view states
	// around those headers: the request line the app made and the status it was
	// answered with. A failure carries the same three on its UpstreamError, so these
	// are what a call that succeeded has instead — nothing else records them. An app
	// with no upstream hop leaves them empty.
	Request    string
	Status     int
	StatusText string
	// GRPCStatus is the status a forwarded call ended with, which is that lane's status
	// line: the HTTP status under it is 200 whatever the call did. A pointer, because
	// OK is zero and is the status most worth stating.
	GRPCStatus *int
	// Notices are what the upstream said while the call was being made, rather than
	// in answer to it: an MCP server's progress and log notifications arrive on the
	// response stream ahead of the response. A call that says nothing for a minute
	// is indistinguishable from one that failed, so they are shown beside the
	// exchange that carried them.
	Notices []string
	// DurationMs is the wall-clock time of the call as this process measured it — the
	// upstream exchange plus the app's own encode/decode, and nothing of the trip
	// between the UI and here. Stamped by ApiService.InvokeApp, the one door every
	// call goes through, so an app never fills it in itself.
	DurationMs int64
}

// OneMessage is the stream of a call that answers all at once, which is every app
// kaja invokes in this process rather than forwards. A nil report is a call with
// nothing to report — a local app, or a service running in this process — and stays
// nil rather than becoming an empty one nobody asked for.
func OneMessage(body []byte, report *Report) Stream {
	return &oneMessage{body: body, report: report}
}

type oneMessage struct {
	body   []byte
	sent   bool
	report *Report
}

func (s *oneMessage) Recv() ([]byte, error) {
	if s.sent {
		return nil, io.EOF
	}
	s.sent = true
	return s.body, nil
}

func (s *oneMessage) Report() *Report { return s.report }

// Manager owns the registry of app types and the set of live instances.
//
// An instance is registered under the app's own name, which is the address the client
// already sends: there is nothing for the browser to be told and nothing for it to get
// wrong, and reopening an app replaces the instance it had rather than leaving it
// behind.
type Manager struct {
	mu        sync.Mutex
	types     map[string]App
	instances map[string]Instance
}

// NewManager builds a Manager with the given built-in app types registered.
func NewManager(types map[string]App) *Manager {
	return &Manager{
		types:     types,
		instances: map[string]Instance{},
	}
}

// Instantiate opens an app of the given type without registering it, which is what
// a caller holding opened apps of its own - a compile cache - does before deciding
// what name the instance answers under.
func (m *Manager) Instantiate(ctx context.Context, appType string, parameters map[string]string, protoDir string, log func(string)) (*Opened, error) {
	m.mu.Lock()
	app, ok := m.types[appType]
	m.mu.Unlock()
	if !ok {
		return nil, fmt.Errorf("unknown app type %q", appType)
	}
	opened, err := app.Open(ctx, parameters, protoDir, log)
	if err != nil {
		return nil, err
	}
	if opened.Instance == nil {
		return nil, fmt.Errorf("the %s app opened without an instance", appType)
	}
	return opened, nil
}

// Register makes instance the one answering under name, closing whatever answered
// there before unless it is the same instance registered again.
func (m *Manager) Register(name string, instance Instance) {
	m.mu.Lock()
	previous := m.instances[name]
	m.instances[name] = instance
	m.mu.Unlock()
	if previous != nil && previous != instance {
		CloseInstance(previous)
	}
}

// Rename moves the instance open under oldName to newName, which is what following
// an app's rename into the registry is: a rename leaves the app's parameters alone —
// that is what makes it a rename rather than a different app — so the instance open
// under the old name is the right one and only the address it answers to has moved.
// Renaming a name nothing is open under is not a failure: two windows watching one
// file both follow the same rename, and the second one has nothing left to move.
func (m *Manager) Rename(oldName string, newName string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	instance, ok := m.instances[oldName]
	if !ok || oldName == newName {
		return
	}
	delete(m.instances, oldName)
	m.instances[newName] = instance
}

// Clear forgets every open instance, closing what each held.
func (m *Manager) Clear() {
	m.mu.Lock()
	instances := m.instances
	m.instances = map[string]Instance{}
	m.mu.Unlock()
	for _, instance := range instances {
		CloseInstance(instance)
	}
}

// Invoke routes a call to the app registered under name.
func (m *Manager) Invoke(ctx context.Context, name string, call *Call) (Stream, error) {
	m.mu.Lock()
	instance, ok := m.instances[name]
	m.mu.Unlock()
	if !ok {
		return nil, fmt.Errorf("app %q %w", name, ErrNotOpen)
	}

	return instance.Invoke(ctx, call)
}

// Preview is what a call would send. An instance that builds no request of its own
// reports the headers the door hands it, which is all of what it forwards.
func (m *Manager) Preview(ctx context.Context, name string, call *Call) (*Report, error) {
	m.mu.Lock()
	instance, ok := m.instances[name]
	m.mu.Unlock()
	if !ok {
		return nil, fmt.Errorf("app %q %w", name, ErrNotOpen)
	}
	if previewer, ok := instance.(Previewer); ok {
		return previewer.Preview(ctx, call)
	}
	return &Report{RequestHeaders: call.Headers}, nil
}

// ErrNotOpen is a call naming an app nothing has opened in this process.
var ErrNotOpen = errors.New("is not open (it may need to be recompiled)")

// IsOpen reports whether an instance answers under name.
func (m *Manager) IsOpen(name string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.instances[name]
	return ok
}
