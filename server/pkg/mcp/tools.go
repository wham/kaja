package mcp

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// The runtime contract every tool description leans on. It is repeated in the
// guide, but a tool description is the one channel a client cannot drop, so the
// facts a script would otherwise be discovered by probing live here too.
const runtimeNote = "Scripts are TypeScript run inside Kaja: top-level await works, and an import names an app - " +
	"write the `importPath` from `list_services` verbatim, which is the app's name unless it declares one name in two modules " +
	"(named imports only - `import * as ns` does not resolve). " +
	"A script is a body of statements, not a function: it has NO return value, and a top-level `return` is an error the app refuses to run. " +
	"A run reports the script's type errors, checked against the same declarations describe_method prints: a script is transpiled rather than compiled, " +
	"so a type error does not stop a run - but it is red in the file the person whose Kaja this is opens. " +
	"It draws what it produced instead: `kaja.table(rows, (item) => ({ column: item.field }))` and `kaja.code(value)` draw on the run's canvas, " +
	"which is the output the person who opens the script sees, and is how a script renders a table (never build one out of Markdown). " +
	"`console.log(...)` writes the log back to you - use it to probe while you work, and leave it out of a script " +
	"you keep; every call's request and response is reported to you without it. Every level is recorded as itself (debug/log/info/warn/error), " +
	"every other console method goes to devtools only, and there is no `kaja.log` - the standard console is the logging API. " +
	commentsNote + " " +
	"A row is an object whose keys are the column names. A paged method is read with `kaja.pages((cursor) => Service.List({ pageToken: cursor }))`, " +
	"or `kaja.pages((page) => Service.List({ page }), { page: 1 })` where it is paged by number (`{ offset: 0 }` by offset), " +
	"never a cursor loop of your own; handed to `kaja.table`, it is pulled a page at a time as the reader pages through it " +
	"(a source that is a function of a `search` parameter is restarted for each search). " +
	"Your run draws its first page and reports `more: true`; nobody is there to page it, so read the rest with `for await` over `kaja.pages` if you need it. " +
	"Get the runtime's full declaration with describe_type \"kaja\"; it comes from `import { kaja } from \"kaja\";`. " +
	"A method hands back a `Call`, not a promise: it is sent when you await it, and `await Service.Method({…})` is unchanged by that. " +
	"The call is where headers are said, either way round: `Service.Method(request, { headers: { \"Idempotency-Key\": id } })` sends one for that call alone, " +
	"over the app's own, and `const { response, headers } = await Service.Method(request).withHeaders()` is how the answer's headers are read " +
	"(lowercase names; awaiting a call without it still hands back the response alone). " +
	"Where a response carries JSON inside a string, as an MCP tool's text block does, `await Service.Method(request).json()` is that document parsed, " +
	"and `kaja.code(value)` prints any value as JSON: write no parsing helper and no `JSON.stringify`, and no helper functions over the script at all. " +
	"A call is already a step on the canvas that opens onto its response, so do not draw a response just to show it. " +
	"The app's configured headers and credential are sent without a script saying anything, so add one only where the call itself needs it. " +
	"A request is an `Input<T>` - every field optional - and a field you leave out is sent as its zero value, so write the fields you mean and no others: " +
	"spelling out the whole shape as `\"\"` and `0` sends those values and buries the ones that carry meaning. " +
	"describe_method prints the declarations, so the request shape is never something a call has to restate. " +
	"An API that is not one of the apps is reached with `fetch(url, init)` - the standard global, and the only spelling of it: " +
	"inside a script the bare name is bound to Kaja's own, and there is no `kaja.fetch` beside it. " +
	"So it is a call in the run's log like any other and works with `kaja.approve` and `kaja.rateLimit(\"api.example.com\")`. " +
	"It is made by the browser, so an API that sends no CORS headers needs an app instead; it throws what fetch throws, " +
	"and an HTTP status is a response rather than a throw. Prefer an app's method where there is one - it is typed and its credential is already configured. " +
	"Globals a script cannot use are refused with a sentence naming what to reach for instead, rather than failing where they are written: " +
	"`prompt`/`alert`/`confirm` (nobody may be watching the window), `XMLHttpRequest`/`WebSocket`/`EventSource`, " +
	"`localStorage`/`sessionStorage`/`indexedDB` and `document`/`window` (they are Kaja's own), and `require`/`process` (a script is not Node). " +
	"`crypto.randomUUID()` works, which it does not in every page Kaja runs in. " +
	"`kaja.askStr(q)`, `kaja.askInt(q)`, `kaja.askSelect(q, items)`, `kaja.askSelectMany(q, items)` and `kaja.approve(Service.Method({…}))`, which holds a call back " +
	"until it is approved, all park the run on a human, so use them only when a person is at the app."

// Writing a file checks nothing, so a script that is kept has to be run at least
// once. Said where a file is written, because that is where nothing else says it.
const writtenNote = "A file is saved as given - nothing checks it on the way to disk. run_script is what reports its type errors."

// What a comment in a script is worth saying. A script's calls name their own
// methods and its declarations state their own fields, so the comments an agent
// writes are mostly a second copy of the code beside it.
const commentsNote = "A // line directly over a statement, with no blank line between, is drawn on the canvas as that step's caption, " +
	"and captions are the only prose a script draws - there is no kaja.text. A caption is Markdown: `code`, **bold**, *italic*, [links](https://...), " +
	"an empty // line between paragraphs, and a fenced block between two // ``` lines. What the run computed is a kaja.table (its title can carry values) or kaja.code(value). " +
	"Caption what a stretch of steps is for rather than which call it is, and otherwise comment only what the code cannot say - " +
	"a magic value the API insists on, a workaround, an ordering that matters. No header block over the file."

// writeTools are the tools that put a file on disk. They are listed only where
// there is a disk to put one on (Bridge.CanWriteScripts).
var writeTools = map[string]bool{"write_script": true, "create_script": true, "rename_script": true, "rename_folder": true, "delete_script": true, "add_app": true}

// toolDefinitions is the tools/list payload. Schemas are hand-written JSON
// Schema; keep them in sync with handleToolCall below. canWrite drops the tools
// that write a file, which is the whole of what a read-only workspace changes.
func toolDefinitions(canWrite bool) []map[string]interface{} {
	all := allToolDefinitions()
	if canWrite {
		return all
	}
	kept := make([]map[string]interface{}, 0, len(all))
	for _, tool := range all {
		if name, _ := tool["name"].(string); writeTools[name] {
			continue
		}
		kept = append(kept, tool)
	}
	return kept
}

// reads annotates a tool that only looks: at the catalog, or at a file. The hints are
// advice a client displays and kaja decides nothing on - a gate that actually stopped
// a write would belong at the one door every call goes through.
func reads() map[string]interface{} {
	return map[string]interface{}{"readOnlyHint": true, "openWorldHint": false}
}

// writes annotates a tool that changes the workspace. destructive is whether it can
// take something away - overwriting a file's contents does, filing a new one does not
// - and idempotent whether saying it twice says it once.
func writes(destructive, idempotent bool) map[string]interface{} {
	return map[string]interface{}{
		"readOnlyHint":    false,
		"destructiveHint": destructive,
		"idempotentHint":  idempotent,
		"openWorldHint":   false,
	}
}

// runHints annotates run_script, which is the one tool whose reach is the script's
// rather than its own: a script calls the workspace's apps, so what it touches is
// whatever they touch, and it is not this tool's to claim otherwise.
func runHints() map[string]interface{} {
	return map[string]interface{}{
		"readOnlyHint":    false,
		"destructiveHint": true,
		"idempotentHint":  false,
		"openWorldHint":   true,
	}
}

func allToolDefinitions() []map[string]interface{} {
	str := func(desc string) map[string]interface{} {
		return map[string]interface{}{"type": "string", "description": desc}
	}
	num := func(desc string) map[string]interface{} {
		return map[string]interface{}{"type": "number", "description": desc}
	}
	obj := func(props map[string]interface{}, required ...string) map[string]interface{} {
		schema := map[string]interface{}{"type": "object", "properties": props}
		if len(required) > 0 {
			schema["required"] = required
		}
		return schema
	}
	array := func(items map[string]interface{}, desc string) map[string]interface{} {
		return map[string]interface{}{"type": "array", "items": items, "description": desc}
	}
	params := func(desc string) map[string]interface{} {
		return map[string]interface{}{"type": "object", "additionalProperties": map[string]interface{}{"type": "string"}, "description": desc}
	}
	return []map[string]interface{}{
		{
			"name":        "list_services",
			"title":       "List services",
			"annotations": reads(),
			"description": "Index of everything a script can call: every app, service and method, each method's request and response type, " +
				"and whether calling it reads or writes. Start here, then use describe_method for the one you want. " +
				"Filter with app, service or search to keep the answer small on a large API.",
			"inputSchema": obj(map[string]interface{}{
				"app":     str("Only this app."),
				"service": str("Only this service."),
				"search":  str("Only methods whose app, service, method name, HTTP request or description contains this text."),
			}),
		},
		{
			"name":        "describe_method",
			"title":       "Describe method",
			"annotations": reads(),
			"description": "Everything needed to call one method: its TypeScript signature, the declarations of every type that signature " +
				"names (transitively), whether the call reads or writes, and a call to start from. " +
				"This is the generated code a script is checked against, so it is the whole answer - there is nothing else to read.",
			"inputSchema": obj(map[string]interface{}{
				"method": str("\"<Service>.<Method>\", e.g. \"Issues.ListForRepo\". Prefix with \"<app>/\" when two apps share a service name."),
			}, "method"),
		},
		{
			"name":        "describe_type",
			"title":       "Describe type",
			"annotations": reads(),
			"description": "The TypeScript declaration of one type, with everything it references. " +
				"Use it when describe_method had to cut a large type short, or to look a type up on its own. " +
				"Ask for \"kaja\" to get the runtime object a script writes its output with - the canvas verbs " +
				"(text, code, table), the user's variables, ask, and the JSON builders.",
			"inputSchema": obj(map[string]interface{}{
				"name": str("The type's name, e.g. \"Show\" - or \"kaja\" for the runtime object."),
				"app":  str("Which app declares it, when two apps declare the same name."),
			}, "name"),
		},
		{
			"name":        "list_scripts",
			"title":       "List scripts",
			"annotations": reads(),
			"description": "List the saved Kaja scripts: each one's name, the folder it is filed in, and its path.",
			"inputSchema": obj(map[string]interface{}{}),
		},
		{
			"name":        "read_script",
			"title":       "Read script",
			"annotations": reads(),
			"description": "Read the full contents of a script by its path.",
			"inputSchema": obj(map[string]interface{}{"path": str("Path of the script, as returned by list_scripts.")}, "path"),
		},
		{
			"name":        "write_script",
			"title":       "Write script",
			"annotations": writes(true, true),
			"description": "Overwrite the contents of an existing script identified by its path. " + writtenNote + " " + commentsNote,
			"inputSchema": obj(map[string]interface{}{
				"path":    str("Path of the script to overwrite, as returned by list_scripts."),
				"content": str("New TypeScript contents."),
			}, "path", "content"),
		},
		{
			"name":        "create_script",
			"title":       "Create script",
			"annotations": writes(false, false),
			"description": "Create a new script. Fails if one with the same name already exists. " +
				"Scripts live in folders: name a folder in the path to file it there, and the folder is created if it doesn't exist. " +
				writtenNote + " " + commentsNote,
			"inputSchema": obj(map[string]interface{}{
				"name":    str("File name, e.g. \"sync-users\" or \"reports/weekly-usage\". A .ts extension is added if missing."),
				"content": str("Initial TypeScript contents."),
			}, "name", "content"),
		},
		{
			"name":        "rename_script",
			"title":       "Rename script",
			"annotations": writes(false, false),
			"description": "Rename a script, or move it into another folder — on disk those are one operation, because a file's path is its name.",
			"inputSchema": obj(map[string]interface{}{
				"path":     str("Path of the script to rename, as returned by list_scripts."),
				"new_name": str("New name, optionally with a folder (\"reports/churn\"). A .ts extension is added if missing."),
			}, "path", "new_name"),
		},
		{
			"name":        "rename_folder",
			"title":       "Rename folder",
			"annotations": writes(false, false),
			"description": "Rename a folder of scripts where it is, moving every script filed in it in one step. Use this rather than renaming the scripts one by one.",
			"inputSchema": obj(map[string]interface{}{
				"path":     str("Path of the folder to rename, as the folder of a script in list_scripts, e.g. \"reports\" or \"reports/2024\"."),
				"new_name": str("The folder's new name. A name, not a path: the folder stays where it is."),
			}, "path", "new_name"),
		},
		{
			"name":        "delete_script",
			"title":       "Delete script",
			"annotations": writes(true, true),
			"description": "Delete a script by its path.",
			"inputSchema": obj(map[string]interface{}{"path": str("Path of the script to delete, as returned by list_scripts.")}, "path"),
		},
		{
			"name":        "inspect_api",
			"title":       "Inspect API",
			"annotations": reads(),
			"description": "Probe an API before adding it as an app: what answers at the address, how much it exposes, and what adding it would still need " +
				"(a credential, a proto folder, a choice of server). Nothing is written. " +
				"It is for an address you found yourself and are not sure of: one the user gave you, or one you know, goes straight to add_app, which probes it the same way. " +
				"For an OpenAPI document Kaja fetches and reads it itself - its servers, its security schemes, how many operations - " +
				"so hand it the document's URL rather than downloading or searching the document yourself. " + appDraftNote,
			"inputSchema": obj(map[string]interface{}{
				"type":       str(appTypeNote),
				"parameters": params("The type's kaja.json fields, each value a string. " + appParametersNote),
			}, "type"),
		},
		{
			"name":        "add_app",
			"title":       "Add app",
			"annotations": writes(false, false),
			"description": "Add an API to the workspace as an app, so its methods become callable from a script. " +
				"The address is probed first: when everything the app needs is there it is added at once and its services are listed back; " +
				"when something is missing - a credential, a proto folder, which of several servers - Kaja opens its own New app form " +
				"in front of the user, prefilled with what you gave. Each call waits a few seconds and then answers that the form is still open: " +
				"call add_app again with the same name without ending your turn, which waits again and answers with what the user did " +
				"rather than opening a second form. " +
				"Before adding an API you don't know, read its documentation for what the user will have to supply: an address that differs per tenant or region, " +
				"a credential sent somewhere unusual (an API key as the basic-auth username), where in its dashboard a key is made. Put what you learn in hints, " +
				"one per field, which the form shows beside that field while the user fills it in. " +
				"Ask the user for anything that is not a secret - which tenant or region, which server - before you call, so the form has less left in it. " +
				"When the API publishes itself more than one way - an MCP server beside a GraphQL endpoint, an OpenAPI document beside a gRPC server - ask the user which to add before you call, " +
				"saying what each is good for: an MCP server is a few coarse tools written for an agent, the others are the whole API. " +
				"Never ask the user for a token or password yourself: name a `${VARIABLE}` in its place, or leave it out and let the form take it. " +
				"When the user handed you the address or you are sure what it is, call add_app directly; use inspect_api first only for an address you found yourself and are not sure of. " + appDraftNote,
			"inputSchema": obj(map[string]interface{}{
				"name":       str("The app's name, which is what a script imports it as: `import { Shows } from \"<name>\"`."),
				"type":       str(appTypeNote),
				"parameters": params("The type's kaja.json fields, each value a string. " + appParametersNote),
				"headers":    params("Headers sent with every request, by name."),
				"hints": map[string]interface{}{
					"type": "object",
					"description": "What the user should know about a field, keyed by the same kaja.json names as parameters and shown beside that field in the form: " +
						"`base_url`: {\"text\": \"Put your tenant's name where it says <tenant>.\", \"needs_user\": true}; " +
						"`security_scheme`: {\"text\": \"The API-key scheme covers every operation but the token exchange.\"}. " +
						"A sentence each, from the API's documentation. There is no hint about the app as a whole: a caveat goes with the field it is about, " +
						"such as what a key can reach with the key. Never a secret's value.",
					"additionalProperties": obj(map[string]interface{}{
						"text": str("The sentence the user reads beside the field."),
						"needs_user": map[string]interface{}{"type": "boolean", "description": "True where the user still has something to do in this field: " +
							"a credential to type, a <placeholder> left in a value for them to replace. Leave it out where the hint explains what you filled in."},
					}, "text"),
				},
			}, "name", "type"),
		},
		{
			"name":        "run_script",
			"title":       "Run script",
			"annotations": runHints(),
			"description": "Run a script and return its console output, what it drew on the run's canvas, and every RPC it made with a typed verdict on each. " +
				"Provide either path (a saved script) or code (an inline snippet). " +
				"Inline code is not hidden: it runs in a draft in the user's own sidebar, pinned at the top of Drafts and labelled with your name, " +
				"and every run lands in that draft's console beside the user's own runs. You get the same draft each time; if the user clears it, " +
				"the next run makes another. A rejected call does not throw - it is " +
				"reported and the script keeps going, with undefined in place of the response. " +
				runtimeNote,
			"inputSchema": obj(map[string]interface{}{
				"path": str("Path of a saved script to run, as returned by list_scripts."),
				"code": str("Inline TypeScript to run instead of a saved script."),
			}),
			// The same run the text content renders, in the shape a caller parses. Nothing
			// here is required: a run that was refused before it started reports the refusal
			// and no structure at all.
			"outputSchema": obj(map[string]interface{}{
				"script": str("The script that ran, by path, or \"inline script\"."),
				"calls": array(obj(map[string]interface{}{
					"label":      str("The app, service and method called, or the request line of a fetch."),
					"durationMs": num("How long the call took."),
					"request":    map[string]interface{}{"description": "What was sent, or a note in its place where it was too large to report."},
					"response":   map[string]interface{}{"description": "What came back, or a note in its place where it was too large to report."},
					"failure": obj(map[string]interface{}{
						"kind":             str("What kind of failure it was, which is what says whether a different request would help."),
						"message":          str("What the service said."),
						"status":           num("The HTTP status, where the call was one."),
						"code":             str("The gRPC status code, where the call was one."),
						"advice":           str("What to do about a failure of this kind."),
						"missingVariables": array(str("A variable name."), "Variables the app uses that have no value on the machine Kaja runs on, so the call sent the reference as written."),
					}),
				}), "Every RPC the script made, in the order it made them."),
				"console": array(str("One line the script printed."), "What the script printed."),
				"blocks": array(obj(map[string]interface{}{
					"kind":    str("text, code, table, an ask, approve or perfTest."),
					"label":   str("What the block was titled, where it carries one."),
					"text":    str("A text block's whole text."),
					"columns": array(str("A column name."), "A table's columns."),
					"rows":    num("How many rows a table drew."),
					"pending": num("Cells that never landed. Nobody is there to draw the rest of a table for you."),
					"failed":  num("Cells that failed to load."),
				}), "What the script drew on the run's canvas. Only a text block's contents are echoed: you wrote the rest."),
				"diagnostics": array(obj(map[string]interface{}{
					"line":    num("Line the error is on."),
					"column":  num("Column the error is on."),
					"message": str("What the checker said."),
				}), "The script's type errors. None of them stopped the run, and all of them are red in the file a person opens."),
				"stopped":  str("Where the script stopped, if it did. A rejected call does not stop a script."),
				"returned": map[string]interface{}{"description": "What the script returned, which does nothing: a script is a body of statements."},
			}),
		},
	}
}

type toolCallParams struct {
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments"`
}

// toolArguments is a call's arguments read loosely: a scalar is a string whatever it
// was written as, and an object is a map of strings, which is the one shape the app
// tools take (parameters, headers). Anything else is left out rather than refused.
type toolArguments struct {
	strings map[string]string
	maps    map[string]map[string]string
	// objects is each object argument as it was sent, for one whose values are not strings.
	objects map[string]map[string]interface{}
}

func readToolArguments(raw json.RawMessage) (toolArguments, bool) {
	args := toolArguments{strings: map[string]string{}, maps: map[string]map[string]string{}, objects: map[string]map[string]interface{}{}}
	if len(raw) == 0 {
		return args, true
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return args, false
	}
	for key, value := range decoded {
		switch v := value.(type) {
		case map[string]interface{}:
			fields := map[string]string{}
			for name, field := range v {
				if text, ok := scalarString(field); ok {
					fields[name] = text
				}
			}
			args.maps[key] = fields
			args.objects[key] = v
		default:
			if text, ok := scalarString(v); ok {
				args.strings[key] = text
			}
		}
	}
	return args, true
}

func scalarString(value interface{}) (string, bool) {
	switch v := value.(type) {
	case string:
		return v, true
	case bool:
		return strconv.FormatBool(v), true
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64), true
	}
	return "", false
}

func (s *Server) handleToolCall(ctx context.Context, params json.RawMessage, caller string) (interface{}, *rpcError) {
	var p toolCallParams
	if err := json.Unmarshal(params, &p); err != nil {
		return nil, &rpcError{Code: codeInvalidParams, Message: "invalid params"}
	}
	arguments, ok := readToolArguments(p.Arguments)
	if !ok {
		return nil, &rpcError{Code: codeInvalidParams, Message: "invalid arguments"}
	}
	args := arguments.strings

	if writeTools[p.Name] && !s.bridge.CanWriteScripts() {
		return errorToolResult(fmt.Errorf("this Kaja serves a workspace it does not own, so %s is not available. Scripts here can be read and run, not written", p.Name)), nil
	}

	switch p.Name {
	case "list_services":
		catalog := s.bridge.Catalog()
		if len(catalog.Apps) == 0 && s.bridge.CanWriteScripts() {
			return textToolResult(noAppsYet), nil
		}
		return textToolResult(catalog.listServices(args["app"], args["service"], args["search"])), nil
	case "describe_method":
		return s.describeMethod(args["method"]), nil
	case "describe_type":
		return s.describeType(args["name"], args["app"]), nil
	case "list_scripts":
		scripts, err := s.bridge.ListScripts()
		if err != nil {
			return errorToolResult(err), nil
		}
		return jsonToolResult(scripts)
	case "read_script":
		content, err := s.bridge.ReadScript(args["path"])
		if err != nil {
			return errorToolResult(err), nil
		}
		return textToolResult(content), nil
	case "write_script":
		if err := s.bridge.WriteScript(args["path"], args["content"]); err != nil {
			return errorToolResult(err), nil
		}
		return textToolResult("Saved " + args["path"]), nil
	case "create_script":
		info, err := s.bridge.CreateScript(args["name"], args["content"])
		if err != nil {
			return errorToolResult(err), nil
		}
		return jsonToolResult(info)
	case "rename_script":
		info, err := s.bridge.RenameScript(args["path"], args["new_name"])
		if err != nil {
			return errorToolResult(err), nil
		}
		return jsonToolResult(info)
	case "rename_folder":
		folder, err := s.bridge.RenameFolder(args["path"], args["new_name"])
		if err != nil {
			return errorToolResult(err), nil
		}
		return textToolResult("Renamed " + args["path"] + " to " + folder), nil
	case "delete_script":
		if err := s.bridge.DeleteScript(args["path"]); err != nil {
			return errorToolResult(err), nil
		}
		return textToolResult("Deleted " + args["path"]), nil
	case "inspect_api":
		return s.inspectApi(ctx, appDraft(arguments)), nil
	case "add_app":
		return s.addApp(ctx, appDraft(arguments), caller, progressToken(params)), nil
	case "run_script":
		return s.runScript(ctx, args["path"], args["code"], caller, progressToken(params)), nil
	default:
		return nil, &rpcError{Code: codeInvalidParams, Message: fmt.Sprintf("unknown tool %q", p.Name)}
	}
}

// describeMethod answers for one method, and when it can't, says what to ask for
// instead: an ambiguous name lists its candidates, an unknown one lists the
// nearest matches. A miss that only says no costs a whole extra round trip.
func (s *Server) describeMethod(name string) map[string]interface{} {
	if strings.TrimSpace(name) == "" {
		return errorToolResult(fmt.Errorf("provide method, e.g. \"Issues.ListForRepo\""))
	}
	catalog := s.bridge.Catalog()
	resolved, ambiguous, ok := catalog.findMethod(name)
	if ok {
		return textToolResult(catalog.describeMethod(resolved))
	}
	if len(ambiguous) > 0 {
		return errorToolResult(fmt.Errorf("%q is exposed by more than one app; ask for one of: %s", name, strings.Join(ambiguous, ", ")))
	}
	if suggestions := catalog.suggest(name); len(suggestions) > 0 {
		return errorToolResult(fmt.Errorf("no method %q. Closest: %s", name, strings.Join(suggestions, ", ")))
	}
	return errorToolResult(fmt.Errorf("no method %q. Call list_services to see what is callable", name))
}

// describeType answers for one type by name. Types live per app, so a name two
// apps both declare is reported rather than guessed at. "kaja" is the exception:
// it belongs to no app, and it is what a script writes its output with.
func (s *Server) describeType(name, appName string) map[string]interface{} {
	if strings.TrimSpace(name) == "" {
		return errorToolResult(fmt.Errorf("provide name, e.g. \"Show\""))
	}
	catalog := s.bridge.Catalog()

	if isRuntimeName(name) && catalog.Runtime != "" {
		return textToolResult(catalog.Runtime)
	}

	var found []CatalogApp
	for _, app := range catalog.Apps {
		if appName != "" && !strings.EqualFold(app.Name, appName) {
			continue
		}
		if _, ok := app.Declarations[name]; ok {
			found = append(found, app)
		}
	}

	switch len(found) {
	case 0:
		if near := catalog.suggestTypes(name); len(near) > 0 {
			return errorToolResult(fmt.Errorf("no type %q. Closest: %s", name, strings.Join(near, ", ")))
		}
		return errorToolResult(fmt.Errorf("no type %q. Call list_services to see what is callable", name))
	case 1:
		return textToolResult(fmt.Sprintf("%s · %s\n\n%s", found[0].Name, name, found[0].renderDeclarations(name)))
	}
	names := make([]string, 0, len(found))
	for _, app := range found {
		names = append(names, app.Name)
	}
	return errorToolResult(fmt.Errorf("%q is declared by more than one app (%s); pass app to choose", name, strings.Join(names, ", ")))
}

func (s *Server) runScript(ctx context.Context, path, code, caller string, token json.RawMessage) map[string]interface{} {
	if path == "" && code == "" {
		return errorToolResult(fmt.Errorf("provide either path or code"))
	}
	result, err := s.bridge.RunScript(ctx, path, code, caller, runProgress(ctx, token))
	if err != nil {
		return errorToolResult(err)
	}
	label := path
	if label == "" {
		label = "inline script"
	}
	for i := range result.MethodCalls {
		result.MethodCalls[i].Input = compactJSON(result.MethodCalls[i].Input)
		result.MethodCalls[i].Output = compactJSON(result.MethodCalls[i].Output)
	}
	// Both halves of the same run: the text is what a client with no structured
	// content is left with, and it is the one a person reads in a transcript.
	answer := textToolResult(renderRun(label, result))
	answer["structuredContent"] = reportRun(label, result)
	return answer
}

// textToolResult wraps plain text in the MCP tool-result shape.
func textToolResult(text string) map[string]interface{} {
	return map[string]interface{}{
		"content": []map[string]interface{}{{"type": "text", "text": text}},
	}
}

// errorToolResult reports a tool failure to the model (isError=true) rather than
// a protocol error, so the agent can read and react to it.
func errorToolResult(err error) map[string]interface{} {
	return map[string]interface{}{
		"content": []map[string]interface{}{{"type": "text", "text": err.Error()}},
		"isError": true,
	}
}

// jsonToolResult renders any value as pretty JSON text content.
func jsonToolResult(v interface{}) (interface{}, *rpcError) {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return nil, &rpcError{Code: codeInternal, Message: err.Error()}
	}
	return textToolResult(string(b)), nil
}
