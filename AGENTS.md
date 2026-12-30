# Kaja

An API client: a Go backend, a React UI, and a desktop and iOS build of the same thing (Wails v3). Scripts are TypeScript, run in the window, and are often written by an agent over MCP and read by a person.

```
desktop/          Desktop and iOS app
evals/            Whether an agent can teach an API with Kaja, run by scripts/eval
protoc-gen-kaja/  Protoc plugin for TypeScript codegen (own go.mod)
server/           Backend, serves the web and is embedded in the desktop
ui/               Frontend
workspace/        Demo workspace, served by both public deployments
scripts/          Build and development scripts
```

How a call travels, per protocol, is in [docs/network-stack.md](docs/network-stack.md). Wails itself is in the `wails` skill, App Store copy in [docs/app-store.md](docs/app-store.md).

## Guidelines

### Running and generating

- See [Development](README.md#development) for how to run and test. Never run `go build` directly or `scripts/build-ui` separately; the scripts do both. Go tests need `-tags development`.
- Check port 41520 is free before `scripts/server` (it kills whatever holds it), and stop the server when done.
- Never edit generated files: `ui/src/server/api.ts`, `ui/src/bindings/`, `server/pkg/api/*.pb.go`. Don't format them either.
- Don't commit changes to `kaja.json`.
- Build output is disposable. If a build looks stale, delete `server/build` or `desktop/.task`.

### Writing

- **The default is no comment.** Write one only for a gotcha, a workaround, a magic value or an ordering that matters. If deleting it loses the reader nothing, delete it.
- Use the API's own word in code: `getWorkspace` gives a `workspace`, not a `ws`.
- **Workspace** is what a folder's kaja.json says, **Settings** are the person's, **Runtime** is the running process. Don't say "configuration" for any of them.
- A **folder** is what a person sees (labels, messages); a **dir** is what code holds (keys, fields, variables).
- **Text a person reads is plain and short**: labels, captions, errors, commit messages and pull requests alike. Say what happened or what to do next, never why it was designed that way. Use everyday verbs (has, stores, shows, needs), not "names", "declares", "carries", "holds" or "draws". Software doesn't want, say, know or guess. No aphorisms, and none of this file's own phrasing.
- "Kaja" in user-facing labels, "kaja" in code, commands and paths. No em dash in a label.
- An **agent** is what connects to Kaja's MCP server; "client" only where the MCP protocol itself is spoken. A **deeplink** is a `kaja://` address.
- You **save** a draft as a file, **discard** a draft, **delete** a file, **revert** a file to saved.
- Don't name the example API used to reproduce a bug in code, comments or tests.

### Pull requests

- Past tense in titles and commit messages ("Fixed bug").
- **The description is one paragraph of one or two sentences**: what changed for the person using Kaja, and why, in words someone who has not read the code would use. No headings, bullets or test plan, and no "X, so Y, since Z" chains. The reasoning goes in the commit message.
- **A pull request is done when its preview is approved, not when it is opened.** Wait for the `preview` workflow to deploy the latest commit, then post the two links below, with desktop and phone screenshots of what changed (none if there is nothing to see). Report a failed deploy by its failing step, not as a URL.
- Then ask with `AskUserQuestion`, always these three in this order: **1. Merge and archive** (`gh pr merge --squash --delete-branch`, then archive the session), **2. Merge only**, **3. Neither**. The links are the last thing written before the card, since a card can't make them tappable, and the question names the pull request by number. Without the tool, end with the three as a numbered list. Never merge without one of the first two.
- **Every mention of a pull request or deployment is a Markdown link with a word label, on its own line**, never a bare URL or `#123`:

  ```
  [Pull request #123](https://github.com/wham/kaja/pull/123)

  [Preview of #123](https://kaja-pr-123.fly.dev)
  ```

### What belongs in this file

Only what the code cannot tell you: an **invariant** that spans files, a **boundary** not to cross, a **decision** that would otherwise be made again, a **gotcha** a platform insists on. Not what a function does, how a screen is laid out, or what a change replaced.

**Most pull requests should not touch this file.** Reasoning about one file is a comment in that file; the story of a change is its commit message. When a rule here changes, rewrite its sentence rather than adding another. Keep the file under 20 KB: it is loaded into every session.

## UI

- shadcn-style primitives over Base UI (`render`, not `asChild`) in `ui/src/components/`, composed with Tailwind and `cn()`. **Ask before adding a shared primitive.**
- Icons are `lucide-react`'s. The exceptions are the protocol marks (`protocolMarks.ts`) and the brand marks (`brandMarks.tsx`); look in lucide before drawing another. Each app type's icon is its own.
- Colours are the tokens in `tailwind.css`: content is `bg-background`, the sidebar `bg-chrome`, floating things `bg-card`/`bg-popover`, and `bg-muted` is a highlight rather than a pane. Amber warns, emerald succeeds, `destructive` fails. `surfaces.ts` repeats two of them as hex for the native window, so change both.
- **Omit a verb the workspace or the item hasn't got rather than disabling it.** The app form's fields stay on a read-only workspace, disabled, because they are worth reading.
- **One breakpoint, 640px** (`phone.ts`). Under it the window is another frame (`PhoneFrame.tsx`) over the same view bodies. Menus and dialogs become sheets in the primitive's CSS, not in a second component. Check every UI change at both sizes.
- **A control belongs where its scope is**: a list's on its tab, a view's inside the view, and the window's on the sidebar's band or the command row, which is the one row over the work area.
- **Back and forward are a history beside the views** (`history.ts`), which are a most-recently-visited cache and forget what they evict. A stop is an address, never a view id, and an untouched draft is the call it holds. It is read off what is on screen, so a new way to navigate records nothing; only a rename has to be told (`followPlaces`). **Back never touches a run.** A phone has no buttons: the finder's list is the history there.
- **Everything auto-saves, so nothing says it saved.** A failure that already has a place of its own (a run, a form) logs to `deviceConsole`; one that doesn't goes through `console.error` and reaches the errors chip (`appErrors.ts`).
- Shortcuts are the one table in `shortcuts.ts`. A native menu item states no accelerator for a key in that table, since macOS would take it before the window does. `⌘K` is left unassigned on purpose.
- Considered and cut; don't bring back without asking: open tabs and split panes, a sidebar filter beside the finder, a status bar, bundled example scripts, a compile log view, drafts that expire on a timer.

### Secure contexts

The desktop's page is served from `wails://` and a kaja may be served over plain http, so secure-context APIs are missing. Use `copyText` (`clipboard.ts`) and `uuidV4` (`uuid.ts`), never `navigator.clipboard` or `crypto.randomUUID`. Reach the Wails runtime and bindings only through `wails.ts`, because importing them has side effects in a browser.

## Workspace, settings and variables

- **A workspace is a folder holding a kaja.json; its scripts are the `.ts` files in it.** Relative paths in the file resolve inside the folder, once, in `resolveWorkspacePaths`. The process's working directory means nothing.
- **What would a teammate cloning the repo want?** That is the workspace's. Shortcuts, the MCP switch and token, and the list of workspaces are the person's: `settings.json` on the desktop, `localStorage` in a browser, and not on the Api service. The workspace's own `shortcuts`, `mcp.enabled` and `mcp.port` are only defaults, never written by the UI, and the desktop doesn't open its MCP listener for a workspace that asks. The desktop's MCP port is `KAJA_MCP_PORT`, then the person's, then the workspace's; a served kaja has the one port, `KAJA_PORT`, and answers MCP on it.
- The desktop knows several workspaces and has one open. That is what lets the Api service take no workspace parameter.
- **Whether the workspace can be written is one answer**, `Runtime.can_update_workspace`, settled at startup and covering kaja.json and scripts alike. Ask `canWriteScripts(runtime)`, never which platform this is.
- `Runtime` and the variable statuses ride beside `Workspace` in responses and are never saved into it.
- kaja.json is read through a snapshot (`snapshot.go`), dropped whenever the file, a stored value or the open workspace changes. Calls read their parameters from it, so a replaced token works on the next call.
- Retiring a field takes both: reserve it in the proto **and** strip it in `migrateWorkspace`, or protojson refuses the whole file.
- **Every script path from the UI or an agent goes through an `os.Root`** in `server/pkg/api/scripts.go`. That is the whole access boundary. A folder holding anything but scripts is never moved or deleted.
- **A value not written in kaja.json is never displayed**, and reaches a browser only where that browser is what stores it. `${NAME}` leaves the browser unexpanded, is resolved in Go, and is redacted from what comes back.
- Stored values are in the keychain on the desktop and in the browser on a served kaja, which keeps nothing for anybody (`browser_values.go`). Items are keyed by the workspace's `id`, not its path. The keychain needs a signed build.
- A sign-in is kept in the same store but is not a variable. It belongs to the server it was issued for, and every app calling that server shares it.

## Scripts and runs

- **Everything you run is a script; the only axis is whether it has a name.** A draft has no name and no place, a file has both. Files never become drafts on their own, and discarding a draft never asks.
- **A read-only kaja is the same app minus the verbs that write files.** Drafts are IndexedDB everywhere.
- An app is addressed by its name in every import, so renaming one is followed into every script (`followAppRenames`), and renaming a script into every `kaja.run` (`followScriptRenames`).
- **A script is read with Babel (`scriptSyntax.ts`) and its types are erased, not compiled.** The repo's TypeScript has no in-process parser, and the editor's runs in a worker from the `typescript-js` alias. A new question about a script is a field on `scriptFacts`, not another parse. Type errors never stop a run; syntax errors do.
- **The canvas is a reading of the script, never a second form of it.** Every edit there is a splice of one literal or property in the source. Adding, removing and reordering steps is the code's.
- **A script says what it made, never how it looks.** The block set in `blocks.ts` is closed: no HTML, no styling, no layout. A `//` line directly over a statement is its caption, and the only prose a script draws.
- **`kaja` has one spelling per thing and no backward compatibility.** `console` and `fetch` are the standard ones, bound to the run (`scriptGlobals.ts`), so there is no `kaja.log` or `kaja.fetch`. When a verb's shape is wrong, change it and update the scripts, `kajaModule.ts` and the MCP guide together.
- **Several runs can be live at once, so there is no "current run".** Everything a run needs is closed over in the `Kaja` minted for it. What belongs to the app is on `KajaHost`.
- **A method returns a `Call`, which starts when awaited or at the end of the tick.** `kaja.approve` and Step through depend on holding one before it starts.
- **A failed call is reported and yields `undefined`; it doesn't throw.** `fetch` keeps fetch's own contract.
- **Run output is an external store, not React state** (`consoles.ts`), and so are the apps (`appStore.ts`). State at the root per call or per log line made the window stop answering; see [docs/console-at-scale.md](docs/console-at-scale.md). Whatever caps a list must also drop what its indexes hold.
- Generated requests hold zero values only. Values seen earlier are offered as completions, never written in.
- Headers belong to one call. There is no script-wide header, because it would carry one app's token to the next.

## Apps and calls

- **Everything callable is an app**: `name` plus a oneof whose set field is the type. `appTypes.ts` is the UI's registry, `server/pkg/apps` the Go contract.
- **The browser speaks only gRPC-Web, and every app call goes through `ApiService.InvokeApp`.** That door expands variables, applies the credential, times the call and redacts. A new protocol is an `Instance` in Go, never a second transport in the browser. The desktop's webview uses the same lanes (`webviewHandler`); a binding is only for what the desktop alone can do.
- `X-Kaja-*` headers and the `kaja-*` trailers are Kaja's own channel and never shown as the API's. An HTTP failure is shown as that failure, not as the gRPC status that carried it.
- A credential is resolved in Go and sent only to the server it is for. OAuth client ids shipped in `server/pkg/oauth/clients.go` are public; never ship a secret.
- **A served kaja must not proxy arbitrary URLs.** The desktop's `/fetch` lane is mounted in `webviewHandler`, never in `router.Mount`.
- Calls have no deadline of Kaja's own. The request's context reaches the upstream, which is how Stop works.
- Server streaming works for gRPC and GraphQL. Unsupported kinds stay listed and are refused with the sentence from `streaming.ts`.
- **An app compiles to a manifest, not to code** (`protoc-gen-kaja/kaja/manifest.go`), in protobuf-ts's own names, which saved scripts import. The UI builds its types from the descriptors.
- Every case in `protoc-gen-kaja/tests/` is a golden test; rewrite with `go test ./kaja -update` and review the diff. **Extend `tests/000_big` for a codegen feature and `apps/openapi/testdata/kitchensink.yaml` for a schema feature.**
- Generated fields carry the API's own name as `json_name`. What proto3 can't say (required, enum values, HTTP placement) is a mark from `kaja/http.proto`. Fields read off an MCP or GraphQL schema are `optional`, so a zero can be told from nothing.
- grpc-go's raw codec is deliberately nameless: `application/grpc+proto` is refused by servers that route on the bare type.
- The folder app's path is picked, not typed, on the desktop, because the picker is what grants a sandboxed app access.
- The `openai` key stays in kaja.json although the label is Chat.
- **Introduce Kaja as OpenAPI, MCP, GraphQL, gRPC, in that order.** Twirp is only an option on the New app form. `KajaMap.tsx`, `docs/how-it-works.svg` and the website's hero are one drawing; change them together.

## Kaja's MCP server

`server/pkg/mcp` is the protocol, `server/pkg/agent` the switchboard behind it on both builds. The MCP **app** (`server/pkg/apps/mcp`) points the other way and shares nothing.

- **Scripts run in a window**, so `run_script` goes down that window's stream and back. The read-only tools answer without one.
- Both this server and the MCP app speak the protocol before and after the `initialize` handshake was dropped. The era is read per request here, and probed once there.
- **A browser's token is the address of its own session**, kept only by that browser. Don't persist it, log it or set a CORS header on these routes. The Origin check comes before the token.
- **An agent is shown the generated TypeScript declarations, never a description of them.** `kajaModule.ts` is the reference for `kaja`; `guide.md` teaches with examples and doesn't restate it.
- **An agent never handles a secret.** `add_app` opens Kaja's own form for whatever is missing.
- A client may drop the guide, so a rule a script can't do without is repeated in the tool's description.
- A saved script's name is relative to the workspace. Agents aren't told where it is on disk.

## Desktop and iOS

- `desktop/build/config.yml` is the product's name, version and copyright; the plists are rendered from it. The build is `desktop/Taskfile.yml`.
- **The sandbox's `$HOME` is Kaja's container.** The person's own home comes from `os/user` (`homeDir`), and a path outside the workspace is shown through `selectInFinder`, since opening it fails silently.
- Zoom is `WKWebView.pageZoom`. CSS `zoom` and Wails' `SetZoom` don't reflow, so popovers come loose from their anchors.
- The traffic lights are re-centred on every AppKit relayout, not once.
- **`ios` satisfies `darwin`.** A macOS-only file says `darwin && !ios`, in the `.go` and the `.m` both. In the UI ask `isIOSApp`, since an iPad calls itself a Mac.
- iOS moves the app's container on update, so the default workspace is recorded as no path. It also reclaims listening sockets while suspended, so the MCP listener binds again.
- Pass iOS signing variables on the command line: a var given to a Task task doesn't reach the tasks it calls.
- An App Intent is an MCP tool call (`intents_ios.go`); add the tool, not a second dispatcher.
- **An eval run is its own Kaja**: the tree's build under a home folder, with a bundle id and an MCP port (`KAJA_MCP_PORT`) of its own, so the person's Kaja is never touched. Its user is an XCUITest (`desktop/uitests`), whose runner is sandboxed and reaches the harness only over loopback. The checks read what the MCP proxy recorded, never the agent's own transcript. It is a Braintrust eval (`evals/teach.eval.ts`): the loop, the trials, the parameters and the report are Braintrust's, so only starting Kaja and the scorers are written here, and a scorer reads the task's output alone.
- `scripts/demo` and `scripts/demo-ios` take the App Store screenshots, the README's included. Don't photograph them by hand.

## Demo workspace

`workspace/` is served read-only at `demo.kaja.tools` and editable on each pull request's preview. Its scripts carry no comments but captions, use only what the APIs answer without a token, and make few calls, since every visitor shares one rate limit. The `main` workflow drops the quirks app before deploying; Kaja itself has no notion of hiding an app.
