# App Store listing

What to put in each App Store Connect field, and which screenshots to upload.
The wording follows the website's.

Kaja is one app record with a macOS and an iOS version, since both builds carry
the same bundle identifier. The name and subtitle are shared; the promotional
text, keywords, description, what's new and screenshots are each version's own.
The macOS fields come first, and [iPhone](#iphone) is what the iOS version
differs in.

## Name (30, shared)

```
Kaja: gRPC, OpenAPI & MCP
```

## Subtitle (30, shared)

```
API client for people & agents
```

## Promotional text (170)

```
Connect OpenAPI, MCP or gRPC and sign in from the form. Explore an API yourself, or let an agent write and run typed scripts. Every request stays visible.
```

## Keywords (100)

```
twirp,rest,protobuf,proto,swagger,http,json,typescript,script,ai,load test,reflection,debug,oauth
```

## Description (4000)

```
Kaja is the API client for people and agents.

Connect OpenAPI, MCP, or gRPC. Explore APIs yourself, or let an agent write and run typed scripts. Every request stays visible and inspectable.

CONNECT YOUR API
• OpenAPI from a URL or a file
• MCP servers, whose tools become methods you can call
• gRPC and Twirp, through server reflection or your .proto files
• Sign in with your browser instead of pasting a token

RUN IT YOURSELF OR ASK AN AGENT
• Click a method and Kaja drafts the call as a TypeScript script, with autocomplete for every field
• Chain calls, page through lists, and ask for input as the script runs
• Show results as tables instead of raw JSON
• Run a load test and read latency, throughput and errors
• Point Claude Code, Codex, Cursor or any other MCP-capable agent at Kaja, and it writes and runs scripts against your APIs

SEE EXACTLY WHAT HAPPENED
Every request, response, header, status and duration stays visible, whether you made the call or an agent did.

YOUR FILES, YOUR SECRETS
A workspace is a folder: one kaja.json and your scripts, ready to commit next to your code. Tokens stay in the macOS Keychain, never in the file. Kaja collects no data.

Kaja is open source. Documentation and a live demo are at kaja.tools.
```

## What's New

```
• Workspaces: open any folder and switch between them
• Sign in with your browser instead of pasting a token
• Pick GitHub, OpenAI and other known APIs from a list
• An agent can connect an API for you
• A faster, rebuilt script editor
```

Check against the release notes before submitting.

## Other fields

| Field | Value |
| --- | --- |
| Primary category | Developer Tools |
| Secondary category | Productivity |
| Price | Free |
| Age rating | 4+ |
| Support URL | https://github.com/wham/kaja/issues |
| Marketing URL | https://kaja.tools |
| Privacy policy URL | https://kaja.tools/privacy |
| App privacy | Data Not Collected |
| Copyright | 2026 Tomas Vesely |

## Screenshots

Up to ten, 2880×1800, no alpha channel. `scripts/demo` takes them at this
size, in this order, into `desktop/build/screenshots`. The first three show in
search results, so the upload order is the Order column rather than the order
they are taken in. A shot is the window itself and fills the image, so the
caption is what the picture is for rather than something drawn into it.

| File | Order | Caption | What's on screen |
| --- | --- | --- | --- |
| `06-canvas.png` | 1 | Tables, not JSON | Full-screen canvas: `trending.ts` listing this week's most-starred repositories, each one a link into `repo-pulse.ts`. |
| `05-run.png` | 2 | See exactly what happened | The drafted `Licenses.GetAllCommonlyUsed` call, run, with its response under the editor. |
| `03-apps.png` | 3 | Connect. Run. Inspect. | The GitHub and grpcb.in trees in the sidebar, and Start listing the workspace's scripts. |
| `02-new-app.png` | 4 | Connect your API | The New app form asking for the type: OpenAPI, MCP, gRPC and Twirp. |
| `04-draft.png` | 5 | Click a method, get a typed script | The draft a click on `Licenses.GetAllCommonlyUsed` wrote. |
| `07-stats.png` | 6 | Load test with one call | Full-screen Stats for `how-fast.ts` against grpcb.in. |
| `08-variables.png` | 7 | Secrets stay out of your files | The Variables table with a Keychain row beside plain values. |
| `09-agent.png` | 8 | Works with the agent you already use | The MCP server page with the agents it can be added to. |
| `01-start.png` | 9 | Start with an app or an agent | Start in an empty workspace: the map, and the two ways in. |

## iPhone

The iOS version is iPhone only for now, so App Store Connect asks for the 6.9"
iPhone screenshots and nothing for the iPad. The name, subtitle, categories,
price, URLs, privacy answers and copyright are the ones above.

An agent cannot reach Kaja on a phone, so the copy leads with what a person does
there, and Siri and Shortcuts take the place the agents have on the Mac.

### Promotional text (170)

```
Call OpenAPI, MCP and gRPC APIs from your iPhone. Tap a method to get a typed script, run it, and read every request. Ask Siri to run the ones you use.
```

### Keywords (100)

```
rest,grpc,openapi,mcp,swagger,protobuf,http,json,typescript,script,siri,shortcuts,load test,oauth
```

### Description (4000)

```
Kaja is the API client for people and agents, now in your pocket.

Connect OpenAPI, MCP, or gRPC. Tap a method, run the call, and see exactly what went over the wire.

CONNECT YOUR API
• OpenAPI from a URL or a file
• MCP servers, whose tools become methods you can call
• gRPC through server reflection or your .proto files, and Twirp
• Sign in with your browser instead of pasting a token

TAP, RUN, READ
• Tap a method and Kaja drafts the call as a TypeScript script
• Tap any value in the code to change it, with what earlier calls sent beside it
• Chain calls, page through lists, and ask for input as the script runs
• Show results as tables instead of raw JSON
• Run a load test and read latency, throughput and errors

SEE EXACTLY WHAT HAPPENED
Every request, response, header, status and duration stays visible, field by field.

SIRI AND SHORTCUTS
Run any script by name with Siri, and get its result back as a card. Build Shortcuts that list your APIs, run a script, or add a new API.

YOUR FILES, YOUR SECRETS
A workspace is a folder: one kaja.json and your scripts. Keep it in iCloud Drive and the same workspace opens on your Mac, including scripts your agent wrote there. Tokens stay in the Keychain, never in the file. Kaja collects no data.

Kaja is open source. Documentation and a live demo are at kaja.tools.
```

### What's New

Not asked for on the first iOS version. From the next one, the release notes in
the same shape as the Mac's.

### App Review notes

```
Kaja is an API client. A fresh install opens on an empty workspace. To try it:
1. Tap the sidebar button, then + beside Apps, and choose OpenAPI.
2. Paste https://raw.githubusercontent.com/github/rest-api-description/main/descriptions/api.github.com/api.github.com.json and tap Add app.
3. Open github, then Licenses, then GetAllCommonlyUsed. Kaja drafts the call as a script.
4. Tap Run. The call needs no account, and Calls shows the request and the response.

Scripts are TypeScript the person writes or edits in the app. They run in the
system WebKit JavaScript engine, inside the app, and only call the APIs the
person configured. No code is downloaded to change the app's features.

Siri: "Run a script in Kaja".

No account and no sign-in are needed. Kaja collects no data.
```

### Screenshots

Up to ten, 1320×2868, portrait, no alpha channel. `scripts/demo-ios` takes them
on an iPhone 17 Pro Max simulator into `desktop/build/screenshots/iphone`,
named in upload order. The canvas and the headers are GitHub's live data, so
look at them before uploading: trending repositories can be anything.

| File | Caption | What's on screen |
| --- | --- | --- |
| `01-canvas.png` | Tables, not JSON | The canvas of `trending.ts`: this week's most-starred repositories as a list, each a link into `repo-pulse.ts`. |
| `02-headers.png` | See exactly what happened | `repo-pulse.ts`'s `Repos.Get` call, on its Headers view: the request line, `200 OK` and the response headers. |
| `03-apps.png` | Your APIs, a tap away | The sidebar walked into GitHub's services. |
| `04-code.png` | Scripts you can read on a phone | `trending.ts`, with its values marked to tap and its verbs as chips. |
| `05-stats.png` | Load test from your phone | Stats for `how-fast.ts` against grpcb.in. |
| `06-new-app.png` | Connect OpenAPI, MCP or gRPC | The New app form on MCP, with the servers Kaja is set up for. |
| `07-start.png` | Every script in your workspace | Start, listing the workspace's scripts with what each one calls. |

`06-new-app.png` shows Atlassian's, GitHub's and Sentry's marks. If App Review
objects to third-party marks, leave it out.
