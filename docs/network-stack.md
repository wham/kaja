# The network stack

Every call a script makes through an app starts as JavaScript and crosses one
Go process before it reaches an API. This is the map: the lane a call travels,
what each hop adds and removes, and what comes back out of band.
[AGENTS.md](../AGENTS.md) records the rules; the [seven traces](#seven-traces)
at the end walk one real call through each lane.

## Three facts carry the whole picture

**1. The client speaks gRPC-Web and nothing else.** Whatever an app talks to
upstream, the page sends one kind of request: `POST /app/…` on its own origin,
framed as gRPC-Web. Which protocol reaches the API is the Go process's
business, so there is one browser transport, one framing and one out-of-band
channel — and one set of doors, which
[the desktop mounts](#the-desktop-mounts-the-same-mux) rather than
reimplements.

**2. The app's name is the only address.** The reserved request header
**`X-Kaja-App`** names the app a call belongs to, and that is all the browser
knows. The Go side takes the header out, looks the app up in `kaja.json` at
call time, expands `${NAME}` references and applies the app's credential —
none of which the browser ever holds.

**3. Everything Kaja has to say rides beside the response, never inside it.**
The reserved trailer **`kaja-upstream`** is one object: the duration Kaja
measured, the exchange an app made — its request line, the status it was
answered with, and the headers both ways (redacted) — and an HTTP failure
shown in place of the gRPC status it was tunnelled through. The client routes it
onto the call (`absorbReserved`) and never shows it as a response header.

```
┌─────────────── browser tab · desktop webview ───────────────────────────┐
│  script ── Repos.Get({ owner: "wham", repo: "kaja" })                   │
│    └─► protobuf-ts client   (gRPC-Web fetch)                            │
│          X-Header-X-Kaja-App: github                                    │
│          X-Header-<name>:     <value — ${NAME} travels unexpanded>      │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │  POST /app/{pkg.Service/Method}
┌──────────────────────────── kaja (Go) ──────────────────────────────────┐
│  grpc.Serve — de-frame the request, invoke, frame out however many      │
│              messages come back, one at a time                          │
│   └─► InvokeApp — the one door (below)                                  │
│        └─► Manager.Invoke(name) ─► the app's Instance ─► a Stream       │
│                                                                         │
│   openapi · twirp · mcp · openai · folder  │  grpc                      │
│   transcode here, or post the same bytes   │  forward the call as a     │
│   on (twirp) — a stream of one             │  server stream             │
└──────────────────────┬─────────────────────┴─────────────┬──────────────┘
                       │ HTTPS / HTTP POST                 │ gRPC (HTTP/2)
                       ▼                                   ▼
                  upstream API                       upstream gRPC
```

## The one door

Every app call passes through `ApiService.InvokeApp`, which does the header
work in a fixed order:

1. **`TakeAppName`** — pull `X-Kaja-App` out of the headers.
2. **`ExpandAll`** — resolve `${NAME}` references. The browser sends them
   unexpanded, because the value behind one may be kaja's to hold and the
   browser's never to read.
3. **`appConnection`** — read the app out of `kaja.json` **now**, for its
   credential and TLS. At call time rather than held from Open, so a replaced
   token takes effect on the next call rather than the next compile.
4. **`MergeMetadata`** — apply the credential without displacing a header the
   app configures under the same name.

Then the clock starts and `Manager.Invoke` routes the call to the instance
registered under that name.

Because every call passes here, this is also the one place a headless kaja can
be watched from: the door writes a single `slog` debug line per call — the
method, the app, the duration it measured, the **names** of the headers a
`${NAME}` resolved in, and an upstream failure's status. Names and never
values, since expanding in Go is what keeps a value out of the browser and a
log file is no better a place for it; and nothing is written, or even
gathered, unless the level is on.

## Who talks to the API

| family | apps | the upstream call is made by |
| --- | --- | --- |
| forwarded | `grpc` | Go, forwarding the browser's own call |
| in-process | `openapi` · `twirp` · `mcp` · `openai` · `folder` | Go, from the request it built |
| neither | the Api service · a script's `fetch` | nobody, or the browser — the desktop's own process where the webview cannot |

The two families are "who talks to the API", not two lanes. Every app answers
`Invoke` with an `apps.Stream` — the response messages, then the `Report` the
call ends with — and a unary method is the stream that stops after one
message, so nothing anywhere branches on what kind of method a call names.

- **Forwarded** — the request the browser framed is the request the upstream
  gRPC server gets, which is what carries a server stream through. Every
  forwarded call is opened as a server stream, because nothing in a gRPC-Web
  request says which kind of method it names and a unary call is a stream of
  one.
- **In-process** — Go builds the upstream request itself, from openapi's REST
  mapping down to twirp, whose whole job is posting the same protobuf bytes at
  `<url>/twirp/<method>`. The folder app is the one instance with no upstream
  arrow at all: its "exchange" is the disk behind `os.Root`, and it forwards
  no headers.

**There is no deadline.** A call lives exactly as long as the browser's
request: no timer of Kaja's own to cut a long stream short, and Stop's aborted
fetch cancels the call upstream on every lane — the forwarded stream and the
in-process apps' HTTP requests alike carry the request's context, so a
cancelled call is a request the upstream sees closed rather than one Kaja goes
on waiting for.

**What the door reads about the app, it reads off a snapshot.** `kaja.json`
is parsed and its variables resolved once, and that reading is dropped when the
file moves on disk, a write lands, a stored value changes or another workspace
is opened — so a call expands its headers and reads the app's credential without
touching the disk or the keychain, and still sees a replaced token on the next
call. Every app type reads its credential per call this way, from the
parameters the call carries (`apps.Call.Parameters`).

## The way back

Responses leave as **binary** gRPC-Web frames (`application/grpc-web+proto`),
one frame per message, flushed as each arrives. Requests arrive in the same
format: the transport is told to send binary rather than the base64 it
defaults to. A `grpc-web-text` body is a third more bytes, and it is one
continuous base64 stream — a frame whose bytes miss a group boundary holds its
last two back until the next message gives them company, which on a stream is
a message held until the one after it. Binary frames have no such seam, so
neither direction has one.

The last frame is the trailer block:

| trailer | carries |
| --- | --- |
| `grpc-status` · `grpc-message` | the verdict — a genuine gRPC status, or the closest mapping of an HTTP failure |
| `kaja-upstream` | one JSON object: `durationMs`, the exchange (`request`, `status`, `statusText`, or `grpcStatus` for a forwarded call), `requestHeaders` and `responseHeaders` (`${NAME}` values redacted back out), and on a failure the whole `error` |
| *the server's own metadata* | a forwarded call only: what the gRPC server answered with, under its own names |

- **A stream says it twice.** A subscription or a forwarded call also sends
  `kaja-upstream` as a response header when it opens, without a duration: a
  stream the script leaves or Stop ends never reaches its trailer. It is held to
  3 KB, since a proxy refuses a response whose headers outgrow its buffer, and
  drops the notices first and then the headers to fit.
- **One carrier, one name.** There is one framing, so a Twirp failure is
  answered in gRPC-Web trailers like everything else rather than in a header
  of its own; and a trailer block is escaped, budgeted and parsed per name, so
  four keys bought nothing four fields of one object don't.
- **The block is bounded** (64 KB). A value that doesn't fit is dropped whole
  rather than cut — half a JSON object is worse than none — and a
  `kaja-upstream` too big is written again without the two header sets, so the
  failure itself still gets through.
- **Values are percent-escaped** (`escapeTrailerValue`). Clients split the
  block on CRLF and read it as Latin-1, so unescaped UTF-8 arrives mangled and
  a newline in a value would end its line early.
- **The tunnel never shows through.** An upstream HTTP failure rides whole
  under `error`; the `grpc-status` beside it only keeps a plain gRPC-Web
  client sensible. The client shows the HTTP failure and drops the tunnel.
- **An upstream cannot write into Kaja's channel.** The names carrying the
  frame (`content-type`, `grpc-status`, anything `-bin` or `kaja-upstream`)
  are dropped from a forwarded server's metadata on the way through.

## The desktop mounts the same mux

Nothing about a call is different on the desktop. `webviewHandler`
(`desktop/main.go`) registers the two lanes with the same `router.Mount` the
web server calls and hands the mux to Wails, which serves it to the webview
through its own scheme handler. The pictures above *are* the desktop's
pictures — one client, one framing, one door, one `kaja-upstream` — with
`wails://localhost` where the web has `localhost:41520`.

```
   wails://localhost/…  ──►  WKURLSchemeHandler  ──►  webviewHandler
                                                        ├─ router.Mount  (/Api, /app)
                                                        ├─ agent.Mount   (/agent-session, /mcp)
                                                        ├─ mountFetch    (/fetch)
                                                        └─ assetHandler  (the UI)
```

The agent switchboard is mounted the same way and for the same reason: a window
offers itself to an agent over an NDJSON stream it holds open, and a stream is a
response the scheme handler writes in pieces exactly as it writes a server
stream's frames. So the desktop is one browser with one window permanently
attached, and `pkg/agent` is the whole of the bridge on both builds — the
loopback listener (`127.0.0.1:41521` unless `KAJA_MCP_PORT`, the person's setting
or kaja.json's `mcp.port` names another port) is only `ServeMCP` in front of it, there
because an agent lives in another process and cannot fetch a `wails://` URL.

What crosses a Wails binding instead is what only the desktop can do at all:
the native dialogs, revealing a file in Finder, `kaja://` links, and the
resolved variables a script may read because the UI is inside this process.
None of it is a call. The scripts folder is not among them — it is the Api
service's, on the lane above, so the window's sidebar and a browser's reach it
by the same call and the writes are refused by the one process that owns the
workspace rather than by the platform the UI happens to be on.

## What never crosses which line

- **Credentials and `${NAME}` values stay in Go.** The JS side sends
  references; the Go side resolves them on the way out and redacts them out of
  what an app reports exchanging, so the Headers view shows `Bearer ${TOKEN}`.
- **`X-Kaja-App` never reaches an upstream.** The one door removes it before
  anything is forwarded.
- **`kaja-upstream` never reads as the API's headers.** One boundary in
  `client.ts` consumes it, and an upstream that sent a trailer of that name
  has it dropped on the way in.
- **The tunnel never shows through.** An upstream HTTP failure arrives as the
  HTTP failure it was; an upstream gRPC status crosses as itself, not as a
  gateway 500.
- **Durations are stamped where the exchange happened.** Every Go hop measures
  its upstream call and the UI shows that number; only the run's wall time is
  the client's own clock.

Each of those is a test rather than only a claim.
[`server/pkg/router/traces_test.go`](../server/pkg/router/traces_test.go) runs
the lane whole — `router.Mount` → `grpc.Serve` → `InvokeApp` → a real app → an
upstream that records what it was sent — and asserts one bullet per case. A
layer's own test can only say what that layer did with what it was handed;
which values reach the wire is a property of the lane as a whole, so a line
here that stops being true fails there instead of rotting quietly. The bullets
run on the app that forwards the bytes the client framed, and then once more
per family — an app that transcodes a document, one that speaks a protocol of
its own, and one that answers here with no upstream at all — because they are
the door's rules rather than any app's.

## Seven traces

One real call per lane. Five are calls against the demo workspace
([`workspace/kaja.json`](../workspace/kaja.json)); the workspace has no folder
app, and a script's `fetch` belongs to no app.

Every app call — traces 1 to 5 — shares one spine, on both builds:

1. `client.ts` — merge the app's headers with the call's own and add
   `X-Kaja-App: <name>`; each rides the request as `X-Header-<name>`,
   `${NAME}` references intact. There is nothing else to say: the app's name
   is the address.
2. `POST <origin>/app/<pkg.Service/Method>`, `application/grpc-web+proto` —
   the origin is `localhost:41520` in a browser, `wails://localhost` on the
   desktop, and the same mux answers both.
3. `grpc.Serve` de-frames the message → `InvokeApp`,
   [the one door](#the-one-door): take the name, expand `${NAME}`, read the
   app out of `kaja.json`, merge its credential, start the clock.
4. **The app's `Instance` answers** — the part each trace below tells.
5. Back — binary frames as messages arrive, then the trailer: `grpc-status`,
   `kaja-upstream` (the duration and the redacted exchange), and a forwarded
   server's metadata under its own names.
6. `absorbReserved` eats `kaja-upstream`, whose exchange is what the Headers
   view shows as the API's own; everything left — header and trailer metadata
   read as one — is the browser's hop, shown only for an app that reports no
   exchange.

What differs is hop 4: who talks to the API, and how.

### 1. gRPC — `HelloService.SayHello({ greeting: "kaja" })`

The grpc app forwards rather than transcodes: it opens `OpenServerStream` at
**`grpcb.in:443`**, `/hello.HelloService/SayHello`, and the request
the browser framed is the request the server gets — every call, unary or not.
Response frames are forwarded as they arrive, and the server's own metadata
comes back in the trailer under its own names: this lane is a bridge rather
than a hop, so what the server answered with **is** the call's response
headers, on a refusal as well as a success. `kaja-upstream` states the
exchange all the same — `POST https://grpcb.in/hello.HelloService/SayHello`,
the metadata the call carried, the server's own answer and the `grpcStatus`
it ended with — because the transport's headers on the browser's side are
Kaja's own server's, and a proxy in front of a deployment writes its own there.

### 2. OpenAPI — `Repos.Get({ owner: "wham", repo: "kaja" })`

GitHub's document titles itself *GitHub v3 REST API* and tags the operation
`repos`, so the method path is `openapi.git_hub_v3_rest_api.Repos/Get`. The
app transcodes: protobuf → `protojson` → `transcode`, which reads the path
(`/repos/{owner}/{repo}`) and query parameters off the marked fields and
layers headers in order — spec auth, then app headers, then per-call header
params. Then **`GET https://api.github.com/repos/wham/kaja`, made by Go**;
the JSON answer comes back through `protojson`, strict first, then with
unreadable members pruned. `kaja-upstream` reports the whole exchange —
duration, the request line and the status it was answered with, request and
response headers, `Bearer ${TOKEN}` where a variable stood.

An upstream `>= 400` is an `apps.UpstreamError`: the whole failure rides
under `error` in the same trailer, and the frame's `grpc-status` is only the
closest mapping.

### 3. Twirp — `Quirks.Sum({ a: "2", b: "3" })`

A Twirp method is a POST of the request message at a URL — a thing this
process does rather than a protocol the client needs — so the middle is that
there is no middle: the protobuf the client framed is the body, under
`Content-Type: application/protobuf` unless the app configures that name
itself, at **`POST https://quirks.kaja.tools/twirp/quirks.v1.Quirks/Sum`**.
The response bytes are the method's response message, verbatim. A Twirp error
is an HTTP failure carrying a JSON body, so it comes back like any other
app's: the row is labelled `404`, the response tab shows `{"code":…,"msg":…}`
as the API sent it, and `msg` is the summary.

### 4. MCP — `Tools.SearchRepositories({ query })`

`search_repositories` becomes `mcp.Tools/SearchRepositories`. Each request
field carries the property's own `json_name`, so the decoded message **is** the
arguments object, wrapped as
`{"jsonrpc":"2.0","method":"tools/call","params":{"name":"search_repositories","arguments":{…}}}`
and posted at **`https://api.githubcopilot.com/mcp/`** — `application/json`,
`Accept: application/json, text/event-stream`, `MCP-Protocol-Version`, then
the era's pair: modern gets `Mcp-Method` + `Mcp-Name`, handshake-era gets
`Mcp-Session-Id`. (The era was settled once, by a `server/discover` probe.)
Back comes a JSON object, or an SSE stream whose last data event is the
response → `content` + `isError` + `structuredContent`. `isError: true` is an
ordinary response, not a failure.

### 5. Folder — `Folder.ReadFile({ file: "team/notes.md" })`

Static proto surface, so `folder.Folder/ReadFile` whatever the app is called.
**No wire**: `filepath.IsLocal` as a lexical check, then an `os.Root` rooted
at the app's `path` — the boundary is the syscall, symlinks included. Nothing
forwarded, nothing exchanged, so `kaja-upstream` holds the duration alone.

The one thing that differs by build is **whose disk**: yours on the desktop
(sandboxed macOS reaches it through a security-scoped bookmark), the
**server's** on the web — which is why a deployed kaja's folder app is a
container's filesystem and not the reader's.

### 6. Internal API — `GetWorkspace`

Not an app call, so it leaves the spine at the address: no app, nothing for
the door to look up, no upstream.

1. `POST <origin>/Api/GetWorkspace` — `api.proto` declares no package, so
   the path is `/Api/<Method>`.
2. The same `grpc.Serve` de-frames the message → `ApiService.Invoke`, which
   dispatches off the generated `Api_ServiceDesc` and hands back the stream
   its responses arrive on — here, a stream of one.
3. `GetWorkspace` answers from the workspace snapshot — `kaja.json` read,
   migrated and its variables resolved once — plus `Runtime`, and a
   `generation` fingerprinting the file and the variable statuses. The one
   build difference in the whole trace: the desktop has a `VariableStore`, so
   a value can resolve `KEYCHAIN`; the web resolves against the values the
   browser sent with the call (`X-Kaja-Values`) and the environment.
4. Back — one data frame and a trailer carrying `grpc-status` alone: nothing
   was forwarded, so there is no `kaja-upstream` to say. A failed call is
   `status.Convert`'s `UNKNOWN`, carrying the service's own message.

Two methods here stream, and nothing in a request says which kind of call it
is: the door is the same `grpc.Serve`, writing more data frames before the same
trailer. `Compile` is one call for what used to be two: it opens the app —
registering its instance under the app's name, the address every call carries —
and compiles its surface, streaming the log as it is written, then the verdict
with the manifest. A surface compiled earlier in the process is reused unless
the request says `fresh`; an app that generates its own proto compiles it once
and leaves the descriptors for the manifest, so protoc runs once per app.
`WatchWorkspace` opens with the workspace as it stands, which the window
accepts or ignores by its `generation`, then sends the whole workspace each time
`kaja.json` changes on disk — the file being watched is read where the change
is noticed, so nothing is fetched after being told, and neither build has a
notification transport of its own. The stream ends when another workspace is
opened, and the window opens a new one.

### 7. A script's own `fetch` — `await fetch("https://api.example.com/v1/things")`

The bare name inside a script body is bound to `runFetch` (`scriptGlobals`),
so there is no unrecorded request a script can make and no second spelling to
learn — `fetch` is the standard API and the only one.
**No app, so no `X-Kaja-App` and nothing to look up** — and on the web, no Go
process either.

1. `describeRequest` reads the verb, the absolute URL, the body and the
   headers — without sending.
2. Back comes a `Call<Response>`, which starts when awaited; holding it
   instead is what makes `kaja.approve(fetch(url, { method: "DELETE" }))`
   work.
3. On start — `acquireRateLimit(host)`. The budget is the **host's**, because
   that is what a fetch has instead of an app
   (`kaja.rateLimit("api.example.com")`).
4. The row is written: `http` on the `MethodCall` marks it a fetch, named
   `GET api.example.com · /v1/things`.
5. **Who makes it is the build's one difference** (`sendFetch` in
   `fetchTransport.ts`). On the **web**, browser → `api.example.com`
   directly. On the **desktop** the page is served from `wails://`, an origin
   WebKit reads as insecure and opaque, so the browser's own request fails
   before it is sent whatever CORS the API allows: the call goes
   `POST wails://localhost/fetch` instead — the target under
   `X-Kaja-Fetch-Url` / `-Method`, the script's headers under `X-Header-<name>`
   as on the app lane — and `desktop/fetch.go` makes it. Back come the API's
   own status, headers and body, plus `X-Kaja-Fetch-Url` for where the response
   was finally read from and `X-Kaja-Fetch-Error` where there was no response
   at all. The transport consumes that channel and hands up the `Response`.
   The lane is registered in `webviewHandler`, never in `router.Mount`: a door
   that forwards any URL a caller names is one the web must not have.
6. `holdResponse` reads the body once and hands the script a `Response` over
   the same bytes — which is why a streamed response is the one thing
   a script's `fetch` does not carry.
7. 2xx → `output`; non-2xx → an upstream-failure-shaped error (status,
   request line, body), so the row goes red with `404` on it and the response
   tab shows what the API sent — **and the `Response` is still handed back**,
   with `ok` false, because that is fetch. A request that never completed
   **throws**: the one place Kaja's "reported, never thrown" gives way to the
   API it borrowed.

On the web, Kaja is not in the path: CORS is the API's to allow (an API that
sends none needs an app), and the response headers are the API's own directly.
Routing *that* through Go would make a deployed kaja a proxy for arbitrary
URLs, which it must not be — which is why the desktop's lane is the desktop's
alone. Either way a `${NAME}` in a header is **not** expanded: the script reads
`kaja.variables` and passes the value.

What `kaja.variables` holds is the build's other difference: resolved values on
the **desktop** (the UI runs inside the app's process), the workspace's
own text on the **web** with the values that browser stores laid over it, so a
stored value it doesn't hold reads back as the literal `${secret}`.
