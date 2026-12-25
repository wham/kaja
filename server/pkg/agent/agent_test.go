package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wham/kaja/v2/pkg/api"
	"github.com/wham/kaja/v2/pkg/mcp"
)

const token = "0123456789abcdef0123456789abcdef"

// fakeScripts is a scripts folder held in memory, keyed by name. It stands in for
// both answers a workspace gives: writable is one this kaja owns, and the zero value
// is one it only serves.
type fakeScripts struct {
	files    map[string]string
	writable bool
}

const scriptsRoot = "/w/scripts/"

func (f *fakeScripts) List() ([]mcp.ScriptInfo, error) {
	scripts := make([]mcp.ScriptInfo, 0, len(f.files))
	for name := range f.files {
		scripts = append(scripts, mcp.ScriptInfo{Path: name, Name: name, RunPath: scriptsRoot + name})
	}
	return scripts, nil
}

func (f *fakeScripts) Read(path string) (mcp.ScriptInfo, error) {
	name := strings.TrimPrefix(path, scriptsRoot)
	content, ok := f.files[name]
	if !ok {
		return mcp.ScriptInfo{}, errors.New("no script " + path)
	}
	return mcp.ScriptInfo{Path: name, Name: name, Content: content, RunPath: scriptsRoot + name}, nil
}

func (f *fakeScripts) Write(path, content string) (ScriptChange, error) {
	if !f.writable {
		return ScriptChange{}, api.ErrScriptsReadOnly
	}
	name := strings.TrimPrefix(path, scriptsRoot)
	f.files[name] = content
	return ScriptChange{Action: "write", Path: scriptsRoot + name, Content: content}, nil
}

func (f *fakeScripts) Create(name, content string) (ScriptChange, error) {
	if !f.writable {
		return ScriptChange{}, api.ErrScriptsReadOnly
	}
	f.files[name] = content
	return ScriptChange{Action: "create", Path: scriptsRoot + name, Name: name, Content: content}, nil
}

func (f *fakeScripts) Rename(path, newName string) (ScriptChange, error) {
	if !f.writable {
		return ScriptChange{}, api.ErrScriptsReadOnly
	}
	name := strings.TrimPrefix(path, scriptsRoot)
	f.files[newName] = f.files[name]
	delete(f.files, name)
	return ScriptChange{Action: "rename", OldPath: scriptsRoot + name, Path: scriptsRoot + newName, Name: newName}, nil
}

func (f *fakeScripts) RenameFolder(path, newName string) (ScriptChange, error) {
	if !f.writable {
		return ScriptChange{}, api.ErrScriptsReadOnly
	}
	for name, content := range f.files {
		if rest, ok := strings.CutPrefix(name, path+"/"); ok {
			delete(f.files, name)
			f.files[newName+"/"+rest] = content
		}
	}
	return ScriptChange{Action: "renameFolder", OldFolder: path, Folder: newName}, nil
}

func (f *fakeScripts) Delete(path string) (ScriptChange, error) {
	if !f.writable {
		return ScriptChange{}, api.ErrScriptsReadOnly
	}
	name := strings.TrimPrefix(path, scriptsRoot)
	delete(f.files, name)
	return ScriptChange{Action: "delete", Path: scriptsRoot + name}, nil
}

func (f *fakeScripts) CanWrite() bool { return f.writable }

// fakeApps answers every draft the same way, which is enough to drive the form round
// trip: the probing itself is the Api service's and is tested there.
type fakeApps struct {
	inspection mcp.AppInspection
	added      []mcp.AppDraft
}

func (f *fakeApps) Inspect(context.Context, mcp.AppDraft) (mcp.AppInspection, error) {
	return f.inspection, nil
}

func (f *fakeApps) Add(_ context.Context, draft mcp.AppDraft) error {
	f.added = append(f.added, draft)
	return nil
}

func newRegistry() *Registry {
	return NewRegistry(&fakeScripts{files: map[string]string{"releases.ts": "// releases"}}, &fakeApps{}, Streamed, "test")
}

// newOwnedRegistry is the desktop's half: a process that owns the workspace it opened,
// answering an agent with nothing in front of it.
func newOwnedRegistry() *Registry {
	return NewRegistry(&fakeScripts{files: map[string]string{"releases.ts": "// releases"}, writable: true}, &fakeApps{}, Direct, "test")
}

// next reads the next message a window is sent, failing rather than hanging.
func next(t *testing.T, stream *Stream) Message {
	t.Helper()
	select {
	case message := <-stream.Messages():
		return message
	case <-time.After(2 * time.Second):
		t.Fatal("no message reached the window")
		return Message{}
	}
}

// drain reads until a message of the given type arrives, stepping over the
// duty and activity chatter a window also receives.
func drain(t *testing.T, stream *Stream, kind string) Message {
	t.Helper()
	for i := 0; i < 10; i++ {
		if message := next(t, stream); message.Type == kind {
			return message
		}
	}
	t.Fatalf("no %q message reached the window", kind)
	return Message{}
}

func call(t *testing.T, registry *Registry, method string, params any) map[string]any {
	t.Helper()
	body := map[string]any{"jsonrpc": "2.0", "id": 1, "method": method}
	if params != nil {
		body["params"] = params
	}
	encoded, _ := json.Marshal(body)
	request := httptest.NewRequest(http.MethodPost, "/mcp", bytes.NewReader(encoded))
	request.Header.Set("Authorization", "Bearer "+token)
	recorder := httptest.NewRecorder()
	registry.ServeMCP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("%s: status = %d, body = %s", method, recorder.Code, recorder.Body.String())
	}
	var response map[string]any
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatalf("%s: decode: %v (%s)", method, err, recorder.Body.String())
	}
	return response
}

// toolText is the text a tool answered with, and whether it was a failure.
func toolText(t *testing.T, response map[string]any) (string, bool) {
	t.Helper()
	result, ok := response["result"].(map[string]any)
	if !ok {
		t.Fatalf("no result in %v", response)
	}
	content, ok := result["content"].([]any)
	if !ok || len(content) == 0 {
		t.Fatalf("no content in %v", result)
	}
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	isError, _ := result["isError"].(bool)
	return text, isError
}

// A token is the address of a browser, so one no window has attached with is not
// a session at all — there is nothing for it to name.
func TestAnUnattachedTokenIsNotASession(t *testing.T) {
	registry := newRegistry()
	request := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"initialize"}`))
	request.Header.Set("Authorization", "Bearer "+token)
	recorder := httptest.NewRecorder()
	registry.ServeMCP(recorder, request)
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for a token nothing is attached under, got %d", recorder.Code)
	}
}

func TestATokenMustLookLikeOne(t *testing.T) {
	registry := newRegistry()
	for _, bad := range []string{"", "short", strings.Repeat("x", 200), "has spaces in it and is long enough"} {
		if _, err := registry.Attach(bad); err == nil {
			t.Errorf("expected %q to be refused", bad)
		}
	}
}

// The window is where a script runs, so with none attached run_script says so
// rather than waiting out a timeout the agent can do nothing with.
func TestRunWithNoWindowSaysSo(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	stream.Detach()

	text, isError := toolText(t, call(t, registry, "tools/call", map[string]any{
		"name":      "run_script",
		"arguments": map[string]string{"code": "1 + 1"},
	}))
	if !isError {
		t.Error("expected a tool failure")
	}
	if !strings.Contains(text, "no Kaja window is attached") {
		t.Errorf("expected the sentence that says what to do, got %q", text)
	}
}

// A run is forwarded to the window and its answer forwarded back: the server is
// a switchboard, and this is the whole of what it switches.
func TestARunIsForwardedToTheWindow(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()

	session, _ := registry.Session(token)
	go func() {
		message := drain(t, stream, "run")
		session.Result(message.RunID, mcp.RunResult{Console: []string{"[INFO] 2 issues"}})
	}()

	text, isError := toolText(t, call(t, registry, "tools/call", map[string]any{
		"name":      "run_script",
		"arguments": map[string]string{"code": "kaja.code('hi')"},
	}))
	if isError {
		t.Fatalf("expected the run to be reported, got a failure: %s", text)
	}
	if !strings.Contains(text, "2 issues") {
		t.Errorf("expected the window's console in the report, got %q", text)
	}
}

// The server owns the disk, so a saved script is read here and the window is
// handed source — but the path still travels, because that is what the run lands
// under in the console.
func TestASavedScriptIsReadByTheServer(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()

	session, _ := registry.Session(token)
	sent := make(chan Message, 1)
	go func() {
		message := drain(t, stream, "run")
		sent <- message
		session.Result(message.RunID, mcp.RunResult{})
	}()

	call(t, registry, "tools/call", map[string]any{
		"name":      "run_script",
		"arguments": map[string]string{"path": "releases.ts"},
	})

	message := <-sent
	if message.Code != "// releases" {
		t.Errorf("expected the file's contents to reach the window, got %q", message.Code)
	}
	// The window is handed its own name for the file, whatever the agent called it:
	// a console, a history and a sidebar row are all keyed on that one.
	if message.Path != "/w/scripts/releases.ts" {
		t.Errorf("expected the path to travel with it, got %q", message.Path)
	}
}

// Where the workspace sits on the machine serving it is the server's business, and
// an agent may be another process or another person's browser. Every path it is
// given is a name under the scripts root, which is also what it hands back.
func TestAnAgentIsGivenNamesRatherThanPlacesOnDisk(t *testing.T) {
	registry := newOwnedRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()

	listed, _ := toolText(t, call(t, registry, "tools/call", map[string]any{"name": "list_scripts"}))
	if !strings.Contains(listed, `"path": "releases.ts"`) {
		t.Errorf("expected the script named under the scripts root, got %s", listed)
	}
	if strings.Contains(listed, scriptsRoot) {
		t.Errorf("list_scripts named the server's own folder: %s", listed)
	}

	created, _ := toolText(t, call(t, registry, "tools/call", map[string]any{
		"name":      "create_script",
		"arguments": map[string]string{"name": "reports/weekly.ts", "content": "// weekly"},
	}))
	if strings.Contains(created, scriptsRoot) {
		t.Errorf("create_script named the server's own folder: %s", created)
	}
}

// The console of a run is in memory in the window that ran it, so a run must
// land in the window being looked at.
func TestTheMostRecentlyFocusedWindowIsOnDuty(t *testing.T) {
	registry := newRegistry()
	first, _ := registry.Attach(token)
	defer first.Detach()
	second, _ := registry.Attach(token)
	defer second.Detach()

	session, _ := registry.Session(token)
	session.Focus(first.ID)

	go func() {
		message := drain(t, first, "run")
		session.Result(message.RunID, mcp.RunResult{Console: []string{"first"}})
	}()

	text, _ := toolText(t, call(t, registry, "tools/call", map[string]any{
		"name":      "run_script",
		"arguments": map[string]string{"code": "1"},
	}))
	if !strings.Contains(text, "first") {
		t.Errorf("expected the focused window to answer, got %q", text)
	}
}

// A stream drops constantly — a laptop sleeps, a proxy restarts. The run waiting
// on it must fail then and there rather than wait out the two minutes.
func TestAWindowClosingFailsItsRun(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	session, _ := registry.Session(token)

	go func() {
		drain(t, stream, "run")
		stream.Detach()
	}()

	done := make(chan error, 1)
	go func() {
		_, err := session.Run(context.Background(), "", "1", "Claude Code", nil)
		done <- err
	}()

	select {
	case err := <-done:
		if !errors.Is(err, ErrWindowClosed) {
			t.Errorf("expected the run to fail with the window, got %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the run did not fail when its window went away")
	}
}

// Giving up on a run's answer has to give up on the run: the script goes on in the
// window, holding whatever it opened, with nothing left to report to.
func TestGivingUpOnARunTellsTheWindowToDropIt(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()
	session, _ := registry.Session(token)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := session.Run(ctx, "", "1", "Claude Code", nil)
		done <- err
	}()

	// The window is never answered, so the run is still going when the agent leaves.
	started := drain(t, stream, "run")
	cancel()

	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected the run to end with the request, got %v", err)
	}
	aborted := drain(t, stream, "abort")
	if aborted.RunID != started.RunID {
		t.Errorf("abort named run %q, want the one that was started, %q", aborted.RunID, started.RunID)
	}
}

// Discovery is the half that does not need a live window, so it keeps answering
// across a reload — only run_script actually needs one.
func TestTheCatalogSurvivesTheWindow(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	session, _ := registry.Session(token)
	session.SetCatalog(mcp.Catalog{Apps: []mcp.CatalogApp{{
		Name: "grpcb.in",
		Type: "grpc",
		Services: []mcp.CatalogService{{
			Name:       "HelloService",
			ImportPath: "grpcb.in/hello",
			Methods:    []mcp.CatalogMethod{{Name: "SayHello", Signature: "SayHello(input: HelloRequest): Promise<HelloResponse>"}},
		}},
	}}})
	stream.Detach()

	text, isError := toolText(t, call(t, registry, "tools/call", map[string]any{"name": "list_services"}))
	if isError {
		t.Fatalf("expected the catalog to answer, got a failure: %s", text)
	}
	if !strings.Contains(text, "SayHello") {
		t.Errorf("expected the catalog the window pushed, got %q", text)
	}
}

// Disconnect is what answers "I pasted that token during a screenshare", so it
// has to take effect now rather than when the session would have expired.
func TestDisconnectingForgetsTheToken(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	session, _ := registry.Session(token)
	session.SetCatalog(mcp.Catalog{Apps: []mcp.CatalogApp{{Name: "grpcb.in"}}})
	stream.Detach()

	request := httptest.NewRequest(http.MethodPost, "/agent-session/detach", nil)
	request.Header.Set("Authorization", "Bearer "+token)
	recorder := httptest.NewRecorder()
	registry.ServeDetach(recorder, request)
	if recorder.Code != http.StatusNoContent {
		t.Fatalf("detach: status = %d", recorder.Code)
	}

	// Not even discovery, which is what would otherwise go on answering out of
	// the catalog the session was still holding.
	mcpRequest := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	mcpRequest.Header.Set("Authorization", "Bearer "+token)
	mcpRecorder := httptest.NewRecorder()
	registry.ServeMCP(mcpRecorder, mcpRequest)
	if mcpRecorder.Code != http.StatusUnauthorized {
		t.Errorf("expected the token to name nothing after a disconnect, got %d", mcpRecorder.Code)
	}
}

// A workspace this kaja does not own has no verbs that write it, so the tools
// that write a file are absent rather than offered and then refused.
func TestNoToolWritesAFile(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()

	response := call(t, registry, "tools/list", nil)
	result, _ := response["result"].(map[string]any)
	tools, _ := result["tools"].([]any)
	names := map[string]bool{}
	for _, tool := range tools {
		entry, _ := tool.(map[string]any)
		name, _ := entry["name"].(string)
		names[name] = true
	}
	for _, write := range []string{"write_script", "create_script", "rename_script", "rename_folder", "delete_script"} {
		if names[write] {
			t.Errorf("%s is listed on a workspace nothing may write", write)
		}
	}
	for _, read := range []string{"list_scripts", "read_script", "run_script", "list_services"} {
		if !names[read] {
			t.Errorf("%s should still be listed", read)
		}
	}

	text, isError := toolText(t, call(t, registry, "tools/call", map[string]any{
		"name":      "create_script",
		"arguments": map[string]string{"name": "x", "content": "1"},
	}))
	if !isError || !strings.Contains(text, "does not own") {
		t.Errorf("expected the refusal to say why, got %q", text)
	}
}

// The plug in the sidebar is the one thing that reports an agent working in a
// window nobody is watching, so every window of the browser hears about it.
func TestActivityReachesEveryWindow(t *testing.T) {
	registry := newRegistry()
	first, _ := registry.Attach(token)
	defer first.Detach()
	second, _ := registry.Attach(token)
	defer second.Detach()

	call(t, registry, "tools/list", nil)

	for _, stream := range []*Stream{first, second} {
		message := drain(t, stream, "activity")
		if message.InFlight != 1 {
			t.Errorf("expected the request to be reported as in flight, got %d", message.InFlight)
		}
	}
}

// A ping is a keepalive rather than use, so it does not light the plug.
func TestPingIsNotActivity(t *testing.T) {
	registry := newRegistry()
	stream, _ := registry.Attach(token)
	defer stream.Detach()
	drain(t, stream, "duty")

	call(t, registry, "ping", nil)

	select {
	case message := <-stream.Messages():
		if message.Type == "activity" {
			t.Error("a ping lit the plug")
		}
	case <-time.After(100 * time.Millisecond):
	}
}

// heldResponse is a ResponseWriter whose body may be read while the handler is
// still writing it. httptest.ResponseRecorder may not: this is the one handler
// that answers with a stream held open for as long as the window is, so the test
// and the handler are both at the buffer at once.
type heldResponse struct {
	header http.Header

	mu   sync.Mutex
	body strings.Builder
}

func newHeldResponse() *heldResponse {
	return &heldResponse{header: http.Header{}}
}

func (r *heldResponse) Header() http.Header { return r.header }

func (r *heldResponse) WriteHeader(int) {}

func (r *heldResponse) Flush() {}

func (r *heldResponse) Write(b []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.body.Write(b)
}

func (r *heldResponse) String() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.body.String()
}

// The stream is held open by the window; the handler writes what the session
// sends down it, starting with the window's own id.
func TestAttachStreamsTheWindowsIdentity(t *testing.T) {
	registry := newRegistry()
	request := httptest.NewRequest(http.MethodPost, "/agent-session/attach", nil)
	request.Header.Set("Authorization", "Bearer "+token)
	ctx, cancel := context.WithCancel(request.Context())
	request = request.WithContext(ctx)
	response := newHeldResponse()

	done := make(chan struct{})
	go func() {
		registry.ServeAttach(response, request)
		close(done)
	}()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && !strings.Contains(response.String(), "hello") {
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	<-done

	if !strings.Contains(response.String(), `"type":"hello"`) {
		t.Errorf("expected the window to be told its id, got %q", response.String())
	}
}

// A file an agent wrote is a file nobody in the window wrote, so every window is told
// down the same stream a run goes down. This is what the desktop's Wails event was.
func TestAWriteReachesEveryWindow(t *testing.T) {
	registry := newOwnedRegistry()
	first, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer first.Detach()
	second, _ := registry.Attach(token)
	defer second.Detach()

	call(t, registry, "tools/call", map[string]any{
		"name":      "create_script",
		"arguments": map[string]string{"name": "usage.ts", "content": "// usage"},
	})

	for _, stream := range []*Stream{first, second} {
		message := drain(t, stream, "scripts")
		if message.Change == nil {
			t.Fatal("a scripts message reached a window with nothing in it")
		}
		if message.Change.Action != "create" || message.Change.Path != "/w/scripts/usage.ts" {
			t.Errorf("change = %+v", *message.Change)
		}
		// The content travels so a window can tell the agent's own draft being saved.
		if message.Change.Content != "// usage" {
			t.Errorf("expected the content to travel with a create, got %q", message.Change.Content)
		}
	}
}

// A folder renamed is one change rather than one per script in it, so the window can
// follow the links into every script it moved in a single pass.
func TestAFolderRenameReachesTheWindowOnce(t *testing.T) {
	scripts := &fakeScripts{writable: true, files: map[string]string{"admin/users.ts": "", "admin/teams.ts": ""}}
	registry := NewRegistry(scripts, &fakeApps{}, Direct, "test")
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()

	text, isError := toolText(t, call(t, registry, "tools/call", map[string]any{
		"name":      "rename_folder",
		"arguments": map[string]string{"path": "admin", "new_name": "benchling"},
	}))
	if isError || !strings.Contains(text, "benchling") {
		t.Fatalf("rename_folder = %q", text)
	}
	message := drain(t, stream, "scripts")
	if message.Change == nil || message.Change.Action != "renameFolder" || message.Change.OldFolder != "admin" || message.Change.Folder != "benchling" {
		t.Fatalf("change = %+v", message.Change)
	}
	if _, ok := scripts.files["benchling/users.ts"]; !ok {
		t.Errorf("the folder's scripts did not move: %v", scripts.files)
	}
}

// The desktop opens its session on the token it persists, so an agent pointed at that
// token before the window has offered itself is answered rather than told the token is
// wrong. The window then joins that same session.
func TestAProcessMayOpenItsOwnSession(t *testing.T) {
	registry := newOwnedRegistry()
	opened, err := registry.Open(token)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if opened.Attached() {
		t.Error("a session opened by the process has no window yet")
	}

	// Discovery answers with no window; only a run needs one.
	call(t, registry, "tools/list", nil)

	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()
	if session, _ := registry.Session(token); session != opened {
		t.Error("the window opened a second session rather than joining the one that was there")
	}
}

// Every door is registered in one place, so the desktop's webview reaches the same
// switchboard a browser does.
func TestMountRegistersTheDoors(t *testing.T) {
	mux := http.NewServeMux()
	Mount(mux, newRegistry())
	for _, path := range []string{"/agent-session/detach", "/agent-session/focus", "/agent-session/catalog", "/agent-session/result", "/mcp"} {
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader("{}"))
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, request)
		// No token, so every one of them refuses rather than falling through to a 404.
		if recorder.Code != http.StatusUnauthorized {
			t.Errorf("POST %s = %d, want 401", path, recorder.Code)
		}
	}
	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/agent-session", nil))
	if recorder.Code != http.StatusOK {
		t.Errorf("GET /agent-session = %d, want 200", recorder.Code)
	}
}

// The web's door is the same door, so the origin is checked here too - and ahead of
// the token, or a cross-origin page could tell a real token from a guessed one by
// which refusal it got back.
func TestMCPRefusesACrossOriginPage(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()

	for _, bearer := range []string{token, "not-the-token-not-the-token-nope"} {
		request := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
		request.Header.Set("Authorization", "Bearer "+bearer)
		request.Header.Set("Origin", "https://attacker.test")
		recorder := httptest.NewRecorder()
		registry.ServeMCP(recorder, request)
		if recorder.Code != http.StatusForbidden {
			t.Errorf("token %q: status = %d, want 403", bearer, recorder.Code)
		}
	}
}

// A window beats only for a run somebody is listening to, and what it says reaches the
// agent waiting on that run and nothing else.
func TestARunBeatsOnlyWhereSomebodyIsListening(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	defer stream.Detach()
	session, _ := registry.Session(token)

	quiet := make(chan error, 1)
	go func() {
		_, err := session.Run(context.Background(), "", "1", "Claude Code", nil)
		quiet <- err
	}()
	unwatched := drain(t, stream, "run")
	if unwatched.Progress {
		t.Error("a run nobody asked about was told to beat")
	}
	session.Result(unwatched.RunID, mcp.RunResult{})
	if err := <-quiet; err != nil {
		t.Fatalf("run: %v", err)
	}

	beats := make(chan mcp.RunProgress, 4)
	done := make(chan error, 1)
	go func() {
		_, err := session.Run(context.Background(), "", "2", "Claude Code", func(progress mcp.RunProgress) { beats <- progress })
		done <- err
	}()
	started := drain(t, stream, "run")
	if !started.Progress {
		t.Fatal("a run that was asked about was not told to beat")
	}

	session.Progress(started.RunID, mcp.RunProgress{Calls: 3})
	select {
	case beat := <-beats:
		if beat.Calls != 3 {
			t.Errorf("calls = %d, want 3", beat.Calls)
		}
	case <-time.After(time.Second):
		t.Fatal("the beat did not reach the agent waiting on the run")
	}

	// A run nobody is waiting on is one the beat is dropped for rather than routed
	// somewhere else.
	session.Progress("no-such-run", mcp.RunProgress{Calls: 9})
	session.Result(started.RunID, mcp.RunResult{})
	if err := <-done; err != nil {
		t.Fatalf("run: %v", err)
	}
	if len(beats) != 0 {
		t.Errorf("a beat reached a run nobody asked about")
	}
}

// An agent that cannot finish adding an app hands the person a link to the form, and
// what the person does with it comes back to the agent through the session. The link
// is to the window being looked at, in that window's own address, and carries no
// secret a client's log could keep.
func TestAppFormRoundTrip(t *testing.T) {
	registry := newRegistry()
	stream, _ := registry.Attach(token)
	defer stream.Detach()
	session, _ := registry.Session(token)

	draft := mcp.AppDraft{Name: "Petstore", Type: "openapi", Parameters: map[string]string{
		"spec_url": "https://petstore.example/openapi.json", "token": "sk-live-secret", "password": "${PASSWORD}", "base_url": "",
	}, Headers: map[string]string{"X-Tenant": "acme"},
		Hints: map[string]mcp.AppHint{"base_url": {Text: "Your tenant's address.", NeedsUser: true}, "username": {Text: " "}, "spec_url": {Text: "The public document."}}, Agent: "Claude"}

	if err := session.OpenAppForm(context.Background(), draft); err != nil {
		t.Fatal(err)
	}

	link := nextOfType(t, stream, "form").Link
	if !strings.HasPrefix(link, "kaja://add-app?") {
		t.Errorf("link = %q", link)
	}
	for _, want := range []string{"type=openapi", "name=Petstore", "request=", "spec_url=https%3A%2F%2Fpetstore.example%2Fopenapi.json", "password=%24%7BPASSWORD%7D", "headers=%7B%22X-Tenant%22%3A%22acme%22%7D",
		"agent=Claude"} {
		if !strings.Contains(link, want) {
			t.Errorf("link lacks %q: %s", want, link)
		}
	}
	for _, leaked := range []string{"sk-live-secret", "token=", "base_url="} {
		if strings.Contains(link, leaked) {
			t.Errorf("link carries %q: %s", leaked, link)
		}
	}

	parsed, err := url.Parse(link)
	if err != nil {
		t.Fatal(err)
	}
	// A blank hint says nothing, so it is not carried.
	if hints := parsed.Query().Get("hints"); hints != `{"base_url":{"text":"Your tenant's address.","needs_user":true},"spec_url":{"text":"The public document."}}` {
		t.Errorf("hints = %s", hints)
	}
	request := parsed.Query().Get("request")
	// A wait that runs out leaves the form open.
	short, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	if _, found, err := session.AwaitAppForm(short, "Petstore"); !found || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("found = %v, err = %v", found, err)
	}

	// The person finishes it with nobody waiting, and the next wait is handed what they did.
	session.AppFormResult(request, mcp.AppFormOutcome{Saved: true, Name: "Petstore"})
	// A form is finished once, so an answer after it lands nowhere.
	session.AppFormResult(request, mcp.AppFormOutcome{Saved: false})
	outcome, found, err := session.AwaitAppForm(context.Background(), "Petstore")
	if err != nil || !found {
		t.Fatalf("found = %v, err = %v", found, err)
	}
	if !outcome.Saved || outcome.Name != "Petstore" {
		t.Errorf("outcome = %+v", outcome)
	}
	// And handed over once.
	if _, found, _ := session.AwaitAppForm(context.Background(), "Petstore"); found {
		t.Errorf("a finished form was handed over twice")
	}
}

func TestAppFormFailsWhenTheWindowCloses(t *testing.T) {
	registry := newRegistry()
	stream, _ := registry.Attach(token)
	session, _ := registry.Session(token)

	if err := session.OpenAppForm(context.Background(), mcp.AppDraft{Name: "Petstore", Type: "openapi"}); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, _, err := session.AwaitAppForm(context.Background(), "Petstore")
		done <- err
	}()
	nextOfType(t, stream, "form")
	// The wait has to have found the form before the window goes, or it finds none.
	time.Sleep(20 * time.Millisecond)
	stream.Detach()
	if err := <-done; err == nil || !strings.Contains(err.Error(), "disconnected") {
		t.Errorf("err = %v", err)
	}
	// Nobody can finish a form in a window that went away, so the next call opens it again.
	if _, found, _ := session.AwaitAppForm(context.Background(), "Petstore"); found {
		t.Errorf("a form in a closed window is still waited on")
	}
}

// nextOfType reads the window's stream up to the first message of a type.
func nextOfType(t *testing.T, stream *Stream, kind string) Message {
	t.Helper()
	timeout := time.After(time.Second)
	for {
		select {
		case message := <-stream.Messages():
			if message.Type == kind {
				return message
			}
		case <-timeout:
			t.Fatalf("no %q message", kind)
		}
	}
}

// The window compiles what was written, so a freshly added app is callable only once
// the window has pushed a catalog naming it.
func TestAwaitAppReadsTheCatalog(t *testing.T) {
	registry := newRegistry()
	session, _ := registry.Open(token)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if session.AwaitApp(ctx, "Petstore") {
		t.Fatal("an app nothing has compiled was reported callable")
	}
	session.SetCatalog(mcp.Catalog{Apps: []mcp.CatalogApp{{Name: "Petstore", Services: []mcp.CatalogService{{Name: "Pets"}}}}})
	if !session.AwaitApp(context.Background(), "Petstore") {
		t.Error("a compiled app was not reported callable")
	}
}

// A catalog push naming the window it came from is believed only from the window on
// duty: a tab that has just loaded and compiled half its apps must not overwrite the
// picture the window being looked at pushed.
func TestOnlyTheWindowOnDutyPushesTheCatalog(t *testing.T) {
	registry := newRegistry()
	first, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	second, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	session, _ := registry.Session(token)
	session.Focus(first.ID)

	push := func(streamID string, name string) int {
		request := httptest.NewRequest(http.MethodPost, "/agent-session/catalog", strings.NewReader(`{"apps":[{"name":"`+name+`"}]}`))
		request.Header.Set("Authorization", "Bearer "+token)
		request.Header.Set(StreamHeader, streamID)
		recorder := httptest.NewRecorder()
		registry.ServeCatalog(recorder, request)
		return recorder.Code
	}
	if code := push(first.ID, "full"); code != http.StatusNoContent {
		t.Fatalf("the window on duty was refused: %d", code)
	}
	if code := push(second.ID, "partial"); code != http.StatusConflict {
		t.Fatalf("a window not on duty was taken: %d", code)
	}
	if catalog := session.Handler(); catalog == nil {
		t.Fatal("no handler")
	}
	session.mu.Lock()
	name := session.catalog.Apps[0].Name
	session.mu.Unlock()
	if name != "full" {
		t.Errorf("catalog names %q, want the one the window on duty pushed", name)
	}

	// Duty moving is what lets the other window's push through.
	session.Focus(second.ID)
	if code := push(second.ID, "partial"); code != http.StatusNoContent {
		t.Fatalf("the window that gained duty was refused: %d", code)
	}
}

// Sessions are bounded whether or not a window is attached, and a browser offering
// itself past the bound is told so rather than taken.
func TestSessionsAreCapped(t *testing.T) {
	registry := newRegistry()
	for i := 0; i < maxSessions; i++ {
		if _, err := registry.Attach(strings.Repeat("a", 24) + strings.Repeat("b", 8-len(strconv.Itoa(i))) + strconv.Itoa(i)); err != nil {
			t.Fatalf("attach %d: %v", i, err)
		}
	}
	request := httptest.NewRequest(http.MethodPost, "/agent-session/attach", nil)
	request.Header.Set("Authorization", "Bearer "+token)
	recorder := httptest.NewRecorder()
	registry.ServeAttach(recorder, request)
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("attach past the cap answered %d, want 503", recorder.Code)
	}
}

// An abort waits for the window rather than being dropped on a full buffer: a run
// nobody is coming for is a script left going otherwise.
func TestAnAbortWaitsForTheWindow(t *testing.T) {
	registry := newRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	// Fill the window's buffer with chatter it has not read.
	for i := 0; i < streamBuffer; i++ {
		stream.send(Message{Type: "activity"})
	}
	done := make(chan bool, 1)
	go func() { done <- stream.sendWithin(Message{Type: "abort", RunID: "r"}, 2*time.Second) }()
	time.Sleep(50 * time.Millisecond)
	// The window catches up, and the abort lands behind what it had.
	var got Message
	for got.Type != "abort" {
		got = next(t, stream)
	}
	if !<-done {
		t.Error("the abort was dropped although the window read its messages in time")
	}
}

// A file change waits for the window too: the window applies each one to the listing
// it holds, so one dropped behind a burst is a sidebar that stays wrong.
func TestAFileChangeWaitsForTheWindow(t *testing.T) {
	registry := newOwnedRegistry()
	stream, err := registry.Attach(token)
	if err != nil {
		t.Fatalf("attach: %v", err)
	}
	session, _ := registry.Session(token)
	for len(stream.messages) < streamBuffer {
		stream.send(Message{Type: "activity"})
	}
	const changes = 3 * streamBuffer
	for i := 0; i < changes; i++ {
		go session.ScriptChanged(ScriptChange{Action: "delete", Path: strconv.Itoa(i)})
	}
	seen := map[string]bool{}
	for len(seen) < changes {
		if message := next(t, stream); message.Type == "scripts" {
			seen[message.Change.Path] = true
		}
	}
}

// Browsers attaching at once past the idle bound all stay known: a session is not
// idle in the moment between being made and being attached to.
func TestAttachingBrowsersAreNotSwept(t *testing.T) {
	registry := newRegistry()
	const browsers = maxSessions - 1
	tokens := make([]string, browsers)
	var attaching sync.WaitGroup
	for i := range tokens {
		tokens[i] = strings.Repeat("c", 24) + strconv.Itoa(1000+i)
		attaching.Add(1)
		go func(token string) {
			defer attaching.Done()
			if _, err := registry.Attach(token); err != nil {
				t.Errorf("attach: %v", err)
			}
		}(tokens[i])
	}
	attaching.Wait()
	for _, token := range tokens {
		if _, ok := registry.Session(token); !ok {
			t.Fatalf("a browser holding a stream under %s is unknown", token)
		}
	}
}
