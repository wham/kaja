import { REFUSED_GLOBALS } from "./scriptGlobals";

// The declaration of the `kaja` module — what a script gets from
// `import { kaja } from "kaja"`.
//
// Written once and read twice: the editor backs the import with it (registerKajaModule
// in Editor.tsx) and the MCP catalog carries it to an agent (mcpCatalog.ts). The
// answer is the TypeScript a script is checked against, because a second model of
// it can disagree with the code, and did.

// With names this is an exact object; with none it falls back to an index signature
// so `kaja.variables.foo` isn't flagged before any variable exists.
function kajaVariablesType(variableNames: string[]): string {
  if (variableNames.length === 0) {
    return "{ [key: string]: string }";
  }
  const members = variableNames.map((name) => `    ${JSON.stringify(name)}: string;`).join("\n");
  return `{\n${members}\n  }`;
}

// The header states what the type system can't: a script is a body of statements
// rather than a function, so it has no return value — and what it has beyond this
// module, which is the globals, printed from the one table that binds them
// (scriptGlobals.ts) so the list an agent reads is the list the runtime enforces.
function header(): string {
  return `// The Kaja runtime, imported as: import { kaja } from "kaja";
//
// A script is a body of statements, not a function: top-level \`await\` works and
// a top-level \`return\` is an error, so a script never returns anything. What it
// produces it draws — kaja.table and kaja.code draw on the run's canvas, which
// is what the person who ran it reads, and the calls it makes are recorded
// whether or not it mentions them. Words that are the same on every run are a
// \`//\` comment directly over the step they explain, which the canvas draws as
// that step's caption before the script has run at all. A caption takes
// Markdown: \`code\`, **bold**, *italic*, [links](https://…), a blank \`//\` line
// between paragraphs, and a fenced block between two \`//\` lines of \`\`\`.
//
// console.log and friends write a log beside that: the console's Calls view can
// mix those lines in among the calls, which is where a line is worth reading
// against the call before it. It is somewhere to probe rather than somewhere to
// put a script's output — the canvas is the output. There is no kaja.log; the
// standard console is the logging API, at every level.
//
// Beyond this module a script has the globals it would have anywhere. Two of
// them are the run's, under their own standard names and with no kaja spelling
// beside either: \`console\`, whose lines land in the run's log, and \`fetch\`,
// whose requests are rows in that log like an app's calls — so kaja.approve and
// kaja.rateLimit work on one, and nothing else about writing fetch changes.
// \`crypto.randomUUID()\` works here too, which it does not in every page Kaja
// runs in. A timer still going when the script ends is cleared with it: a run
// is over when its last statement is, so await what has to finish.
//
// These do not work where a script runs, and say so rather than failing at the
// line that uses them:
//
${refusedGlobals()}`;
}

// The refusals as the header states them. Each sentence opens with the global's
// own name, which is what makes the list read as one — and is also what a script
// that reached for it is thrown.
function refusedGlobals(): string {
  return Object.entries(REFUSED_GLOBALS)
    .map(([, sentence]) => wrapComment(sentence, "//   ", "//     "))
    .join("\n");
}

function wrapComment(text: string, first: string, rest: string): string {
  const lines: string[] = [];
  let line = first;
  for (const word of text.split(" ")) {
    if (line.length > first.length && line.length + 1 + word.length > 78) {
      lines.push(line);
      line = rest;
    }
    line += line.endsWith(" ") ? word : ` ${word}`;
  }
  lines.push(line);
  return lines.join("\n");
}

export function kajaModuleDeclaration(variableNames: string[]): string {
  return `${header()}

/**
 * A call that hasn't been made yet, which is what every service method hands
 * back: \`Repos.Get({ owner, repo })\` is the call, and awaiting it is what sends it.
 *
 * A call starts when it is awaited — or at the end of the tick, if nothing has
 * claimed it — so a bare \`GRPCBin.Empty({})\` still goes out, and
 * \`Promise.all([a(), b()])\` still runs both at once. The gap of one tick is
 * what kaja.approve holds a call in.
 */
export interface Call<T> extends PromiseLike<T> {
  /**
   * The response with the headers the API answered with beside it — the whole
   * of how a script reads them. Header names are lowercase.
   *
   *   const { response, headers } = await Repos.ListForUser({ username: "octocat" }).withHeaders();
   *   const remaining = headers["x-ratelimit-remaining"];
   *
   * Awaiting the call itself still hands back the response alone, so this is
   * what you write on the rare call whose headers you want, and nothing else
   * changes. It works on a call already named and sent, too — a call that has
   * gone out is not sent twice.
   *
   * A call the API refused hands back \`undefined\` as its response — a failed
   * call is reported rather than thrown — with the headers it was refused
   * with, which is usually when they are worth reading.
   */
  withHeaders(): Promise<{ response: T; headers: { [name: string]: string } }>;
  /**
   * The JSON document the response carries in a string, parsed. An API with nowhere
   * to put structure puts it there: an MCP tool that declares no output schema answers
   * with its result as the text of a content block.
   *
   *   const { teams } = await Tools.ListTeams({}).json();
   *   kaja.table(teams, ["key", "name"]);
   *
   * So a script never writes a helper to dig the text out and parse it. A call that
   * failed, and a tool that answered with \`isError\`, hand back \`undefined\`. A response
   * that is typed already has no document to read: use its fields.
   */
  json(): Promise<any>;
}

/**
 * A call that answers with more than one message: a server stream, or a GraphQL
 * subscription. Loop over it to read each message as it arrives:
 *
 *   for await (const event of Subscription.IssueCreated({}, { id: true, title: true })) {
 *     table.row({ issue: event.issueCreated?.title });
 *     if (++seen === 5) break;
 *   }
 *
 * Leaving the loop ends the call. Awaiting the call instead waits for the stream to
 * end and hands back the last message, and a subscription rarely ends by itself.
 */
export interface Stream<T> extends Call<T>, AsyncIterable<T> {}

/**
 * What a call is made with, beyond the request it sends. Optional on every
 * method: a call that says nothing about its headers sends the app's own.
 *
 *   await Issues.Create(
 *     { owner, repo, title },
 *     { headers: { "X-GitHub-Api-Version": "2022-11-28" } },
 *   );
 *
 * Headers are laid over the ones the app is configured with, matched by name
 * without regard to case, so one written here replaces the app's rather than
 * arriving beside it. A value may name a variable — \`"Bearer \${TOKEN}"\` — and
 * kaja resolves it on the way out, which is how a script sends a value it is
 * not allowed to read.
 */
export interface CallOptions {
  headers?: { [name: string]: string };
}

/**
 * The request a service method takes: the generated type with every field
 * optional, at every depth.
 *
 * A field that is left out is sent as its zero value, which is what the wire
 * format does with a zero anyway — so \`Repos.ListForUser({ username: "octocat" })\` and a
 * call that also spells out every other field as \`""\` and \`0\` send the same
 * request. Write the fields you mean; a field the API insists on is marked
 * \`[required]\` in its declaration.
 */
export type Input<T> = T extends Uint8Array
  ? T
  : T extends (infer Element)[]
    ? Input<Element>[]
    : T extends object
      ? { [K in keyof T]?: Input<T[K]> }
      : T;

type SelectionOf<T> = T extends readonly (infer Element)[]
  ? SelectionOf<Element>
  : T extends object
    ? true | ({ [K in keyof T]?: SelectionOf<NonNullable<T[K]>> } & { $args?: { [name: string]: unknown } })
    : true | { $args: { [name: string]: unknown } };

/**
 * What a GraphQL call reads off its result, passed beside its arguments:
 *
 *   const { repository } = await Query.Repository(
 *     { owner: "kaja-tools", name: "kaja" },
 *     { name: true, issues: { $args: { first: 10 }, nodes: { title: true } } },
 *   );
 *
 * A field is \`true\`, or the selection of what it holds. \`true\` on a field
 * that holds an object reads that object's plain values. \`$args\` is the
 * arguments a field takes, which its declaration lists; they travel as
 * variables, so an enum is written as the string it is. A field an interface
 * or a union has only through one of its types is selected like any other,
 * and \`typename\` says which type came back.
 */
export type Selection<Response> = { [K in Exclude<keyof Response, "errors">]: SelectionOf<NonNullable<Response[K]>> }[Exclude<keyof Response, "errors">];

type SelectedOf<T, S> = T extends readonly (infer Element)[]
  ? SelectedOf<Element, S>[]
  : S extends true
    ? T
    : keyof S extends "$args"
      ? T
      : T extends object
        ? { [K in keyof T as K extends keyof S ? K : never]: SelectedOf<T[K], S[K & keyof S]> }
        : T;

/**
 * What a GraphQL call hands back: the response with the fields the selection
 * named and no others. \`errors\` is what the server reported beside the data;
 * a call answered with any is reported as failed and still handed back.
 */
export type Selected<Response, S> = { [K in keyof Response]: K extends "errors" ? Response[K] : SelectedOf<Response[K], S> };

/** A plain JSON value, as accepted by kaja.value and friends. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** google.protobuf.Value. */
export interface Value {
  kind:
    | { oneofKind: "nullValue"; nullValue: 0 }
    | { oneofKind: "numberValue"; numberValue: number }
    | { oneofKind: "stringValue"; stringValue: string }
    | { oneofKind: "boolValue"; boolValue: boolean }
    | { oneofKind: "structValue"; structValue: Struct }
    | { oneofKind: "listValue"; listValue: ListValue };
}

/** google.protobuf.Struct. */
export interface Struct {
  fields: { [key: string]: Value };
}

/** google.protobuf.ListValue. */
export interface ListValue {
  values: Value[];
}

/**
 * A cell a table draws. Anything is a value and is rendered as text — but a
 * value you do not have yet is one of these two instead, and the cell draws as
 * loading until it arrives:
 *
 *   () => Ratings.GetRating({ id })   a function: nothing has been called yet,
 *                                     so it is called when the row is drawn —
 *                                     the rows you never page to cost nothing —
 *                                     and can be called again if it fails.
 *   ratings.then((r) => r[id])        a promise: work already under way, which
 *                                     the table only waits for.
 *
 * An Error, thrown or returned, is a cell that stopped: it draws as "—" with the
 * message on hover, and the rest of the table carries on filling.
 *
 * A kaja.run(…) is the one cell that is not a value at all: it draws as a link,
 * and clicking it runs another script.
 */
export type Cell = unknown;

/**
 * A cell that runs another script, from kaja.run. Nothing runs when it is made —
 * it is where the cell goes, and the click is what goes there.
 */
export interface RunCell {
  readonly label: string;
}

/**
 * What the script a kaja.run names reads as kaja.input. \`KajaScripts\` is written
 * out of the scripts folder, so naming a key the script never reads is an error
 * where it is written. A script Kaja has not read, and one that reads keys it
 * doesn't name, takes any key.
 */
type KajaRunInput<Script extends string> = Script extends keyof KajaScripts ? KajaScripts[Script] : { [key: string]: unknown };

/**
 * A row: its keys are the columns, in the order they are written, so a header is
 * never matched to its value by counting. A key a row names for the first time
 * adds a column, and the rows already drawn leave it blank.
 *
 *   { name: user.name, "last seen": user.lastSeen, history: kaja.run("audit", { id: user.id }) }
 *
 * JavaScript puts an object's keys that look like whole numbers ("1", "2") ahead
 * of the rest, so a row with columns named that way is a Map, which keeps the
 * order it was written in:
 *
 *   new Map([["row", "A"], ["1", a1], ["2", a2]])
 */
export type RowObject = { [column: string]: Cell } | ReadonlyMap<string, Cell>;

/** A table being filled in on the run's canvas. */
export interface Table {
  /**
   * Append a row. It appears at once, so a loop paints as it runs, and the
   * handle it hands back is how you finish it.
   *
   * A cell that isn't a value yet is a promise or a function (see Cell), which
   * is how a row is drawn from what you already have while the rest of it is
   * fetched:
   *
   *   for (const repo of repos) {
   *     table.row({ name: repo.name, release: () => Repos.GetLatestRelease({ owner, repo: repo.name }).then((release) => release.tagName) });
   *   }
   */
  row(cells: RowObject): Row;
  /**
   * State how many rows there are in the whole result set — the count an API
   * reports beside a page, which is the only place it can come from. Say it as
   * you learn it; the last word wins, and a new search starts the question over.
   * kaja.pages says it for you when the page carries one.
   */
  total(count: number | undefined): void;
}

/** A row already on the canvas, which the run can keep up to date. */
export interface Row {
  /**
   * Rewrite the columns you name and leave the rest as they are.
   *
   *   const row = table.row({ id: account.id, status: "checking…" });
   *   row.update({ status: await check(account) });
   *
   * A cell that was still on its way in a column you rewrite is dropped: it
   * answered the row as it was.
   */
  update(cells: RowObject): void;
}

/**
 * What a table draws its rows from. An array is an iterable; so is an async
 * generator and so is kaja.pages, and those only run when something pulls them —
 * which is what makes paging fetch a page and nothing else.
 */
export type Rows<T> = Iterable<T> | AsyncIterable<T>;

/**
 * …or a function returning one, which is what a search that reaches the server
 * needs: a new search is a new result set, so the source is started again with
 * the text in hand. Declare the parameter and the search box goes to your
 * source; leave it out and the box filters the rows already loaded.
 */
export type RowSource<T> = Rows<T> | ((search: string) => Rows<T>);

export interface TableOptions {
  /** A heading drawn above the table, saying what it is. */
  title?: string;
  /** How many rows a page shows. 50 where nothing says. */
  pageSize?: number;
}

/**
 * The items of a paged list method, from kaja.pages. Iterate it, or hand it to
 * kaja.table, which pulls a page only when paging needs one.
 */
export interface Pages<T> extends AsyncIterable<T> {}

/** Where kaja.pages finds what it needs on a page, when the page can't say. */
export interface PagesOptions<P, T> {
  /** The items on a page. Read off the page's one list where nothing says. */
  items?: (page: P) => Iterable<T>;
  /**
   * The cursor the next page is asked for with; empty or missing is the last
   * page. Read off nextPageToken, nextToken, nextCursor or endCursor
   * where nothing says.
   */
  next?: (page: P) => string | undefined | null;
  /** How many items there are in all. Read off totalSize, totalCount or total where nothing says. */
  total?: (page: P) => number | undefined;
}

/** How kaja.pages counts through a list paged by number rather than by cursor. */
export type PageNumbering = (
  | {
      /** The first page's number: 1 for a list numbered from one, 0 from zero. Each page asks for the next. */
      page: number;
      offset?: never;
    }
  | {
      /** The first item's offset, usually 0. Each page moves it on by the items it held. */
      offset: number;
      page?: never;
    }
) & {
  /**
   * Where the list ends. "short", the default, is the first page holding fewer
   * items than the first page did, or none. "empty" asks until a page holds
   * none, for an API whose pages can come back short before the end.
   */
  until?: "short" | "empty";
};

// What kaja.pages reads off a page that it isn't told about. A page short of either
// is a call that has to say, so it is the editor that asks rather than the run.
type PageCursorKey = "nextPageToken" | "nextToken" | "nextCursor" | "endCursor";
type CursorPage = { [K in PageCursorKey]: { [_ in K]: string | undefined | null } }[PageCursorKey];
type PageListKey<P> = { [K in keyof P]-?: NonNullable<P[K]> extends readonly unknown[] ? K : never }[keyof P];
type IsOne<K, All = K> = [K] extends [never] ? false : K extends unknown ? ([All] extends [K] ? true : false) : false;
type OneList<P> = IsOne<PageListKey<P>> extends true ? unknown : { "kaja.pages: say which list holds the items": never };
type PageItem<P> = IsOne<PageListKey<P>> extends true ? (NonNullable<P[PageListKey<P>]> extends readonly (infer E)[] ? E : never) : never;
type PageNext<P> = (page: P) => string | undefined | null;

/** The Kaja runtime object. Import it with: import { kaja } from "kaja"; */
export declare const kaja: {
  /**
   * What a \`kaja://run/<script>?url=…&note=…\` link handed this run, read by
   * name: \`kaja.input.url\`. Every value is text, and the whole query belongs
   * to the script — no parameter name is reserved.
   *
   * Run repeats what the file last ran with, so a script keeps the values it
   * was last given. A parameter nothing has ever carried is undefined: guard
   * it (\`kaja.input.url ?? ""\`), or ask for it with \`kaja.askStr\` and the
   * script works both ways.
   */
  input: { [name: string]: string };
  /**
   * User-defined variables. Manage them in the Variables tab; read them here,
   * e.g. kaja.variables.API_BASE_URL. A variable whose value this machine holds
   * (your keychain, or an environment variable) reads the same way.
   */
  variables: ${kajaVariablesType(variableNames)};
  /**
   * Ask the user for text, and park the run on the answer. The question is
   * drawn on the run's canvas and the run stops there until it is answered; if
   * the user cancels, the script stops.
   *
   *   const name = await kaja.askStr("Which customer?");
   */
  askStr(question: string): Promise<string>;
  /**
   * Ask the user for a whole number. The field will not submit anything else,
   * so this always resolves with a number — never ask for text and parse it
   * yourself.
   *
   *   const limit = await kaja.askInt("How many rows?");
   */
  askInt(question: string): Promise<number>;
  /**
   * Ask the user to pick one of a list. Strings resolve as themselves; give
   * any other items with a function saying how each is shown, and the item
   * picked comes back, so picking from a list of records hands you the record.
   *
   *   const region = await kaja.askSelect("Which region?", ["eu", "us"]);
   *
   *   const repo = await kaja.askSelect("Which repository?", repos, (repo) => repo.fullName);
   *
   * \`{ other: true }\` adds "Something else…", where the user types an answer
   * of their own, which comes back as the text typed. Text matching a label is
   * that item, so with records a string is always something typed:
   *
   *   const target = await kaja.askSelect("Which repository?", repos, (repo) => repo.fullName, { other: true });
   *   if (typeof target === "string") { … }
   */
  askSelect(question: string, choices: readonly string[], options?: { other?: boolean }): Promise<string>;
  askSelect<T>(question: string, items: readonly T[], label: (item: T) => string, options?: { other?: false }): Promise<T>;
  askSelect<T>(question: string, items: readonly T[], label: (item: T) => string, options: { other: true }): Promise<T | string>;
  /**
   * Ask the user to pick one or more of a list. It reads like askSelect and hands
   * back a list: the strings, or the items, in the list's order and never empty.
   * Picking one is still one keystroke; picking several is the user's to start.
   *
   *   const people = await kaja.askSelectMany("Who's coming?", team, (person) => person.login);
   *
   * \`{ other: true }\` lets the user type answers of their own beside the ones
   * picked, which come back last, as the text typed. To allow picking nothing,
   * offer an item that says so.
   */
  askSelectMany(question: string, choices: readonly string[], options?: { other?: boolean }): Promise<string[]>;
  askSelectMany<T>(question: string, items: readonly T[], label: (item: T) => string, options?: { other?: false }): Promise<T[]>;
  askSelectMany<T>(question: string, items: readonly T[], label: (item: T) => string, options: { other: true }): Promise<(T | string)[]>;
  /**
   * Hold a call until it is approved. The call and the request it is about to
   * send are drawn on the run's canvas and the run stops there; approving sends
   * it and hands back the response, and not approving stops the script.
   *
   *   const issue = await kaja.approve(Issues.Create({ owner, repo, title }));
   *
   * Write the call inside the parentheses. That is what makes it a call that
   * hasn't happened yet: a call kept in a variable and awaited elsewhere has
   * already gone out, and approving one is then too late to mean anything.
   *
   * Beside Approve the canvas offers **Approve all**, which settles this call
   * and every later one to the same method in this run — so a loop can be read
   * a couple of times and then let go. Nothing about that is the script's to
   * decide: write kaja.approve around every call worth a decision, and which of
   * them are read one by one is settled in front of them.
   */
  approve<T>(call: Call<T>): Promise<T>;
  /**
   * Put a snippet of code on the run's canvas. A value that is not a string is
   * printed as JSON, so there is no JSON.stringify to write.
   *
   *   kaja.code(query, "sql");
   *   kaja.code(settings);
   *
   * It is also how a run states a value it computed that is no row of a table:
   *
   *   kaja.code({ open: pulls.length, stale });
   *
   * There is no verb for prose. Words that are the same on every run are a \`//\`
   * comment over the step they explain, which the canvas draws as its caption.
   */
  code(code: unknown, language?: string): void;
  /**
   * A table cell that runs another script when it is clicked, with the values you
   * give it. The same script, the same parameters and the same grammar as a
   * deeplink; this is that link said inside the window.
   *
   *   kaja.table(issues, (issue) => ({
   *     issue: issue.title,
   *     comments: issue.comments,
   *     detail: kaja.run("issue-detail", { number: issue.number }),
   *   }));
   *
   * The cell says its column's name unless you give it a label:
   *
   *   kaja.run("orders/refund", { order: order.id }, { label: "Refund" });
   *
   * Name the script the way a deeplink does — no extension, folders kept
   * ("reports/churn") — and it must be a saved file, since a draft has no name to
   * be reached by. Every value is sent as text and read there as kaja.input.<key>,
   * so the script on the other end is an ordinary script:
   *
   *   const number = kaja.input.number ?? (await kaja.askStr("Which issue?"));
   *
   * Use it for the action a row invites rather than as a way to structure work: a
   * script calling another script's work directly is a function call, not a cell.
   *
   * The parameters are checked against what the named script reads, so a key it
   * never looks at is an error where it is written rather than a value that
   * silently arrives nowhere.
   */
  run<Script extends string>(script: Script, input?: KajaRunInput<Script>, options?: { label?: string }): RunCell;
  /**
   * Draw a table on the run's canvas. This is how a script renders a table:
   * never build one out of Markdown or ASCII, and never return it.
   *
   * Hand it the rows and say what each one shows. Each item becomes a row
   * through the function, whose keys are the columns:
   *
   *   kaja.table(users, (user) => ({
   *     name: user.name,
   *     email: user.email,
   *     "last seen": user.lastSeen,
   *     history: kaja.run("admin/audit-log", { userId: user.id }),
   *   }));
   *
   * Or name the fields to show as they are:
   *
   *   kaja.table(users, ["name", "email", "lastSeen"]);
   *
   * A cell holding a timestamp (an ISO string or a Date) draws as how long ago
   * it was, with the time itself on hover, so pass it as it came.
   *
   * The rows can be a source the table pages through — kaja.pages, or an async
   * generator. It is pulled only when paging asks for rows it hasn't got, so
   * the second page costs a call and the tenth costs one only if you go there.
   * The table searches and pages either way.
   *
   *   const users = kaja.pages((cursor) => Users.ListUsers({ pageSize: 50, pageToken: cursor }));
   *   kaja.table(users, (user) => ({ name: user.name, email: user.email }), { title: "Users" });
   *
   * A source that is a function of the search text is started again for each
   * search, which is how the box reaches the server:
   *
   *   kaja.table(
   *     (search) => kaja.pages((page) => Search.Repos({ q: search, perPage: 50, page }), { page: 1 }),
   *     (repo) => ({ name: repo.fullName, stars: repo.stargazersCount }),
   *   );
   *
   * Without rows, the table is filled through the handle it hands back, a row
   * at a time, so a loop paints rather than reporting at the end. A row hands
   * back a handle too: write it when the work starts, update it when it ends.
   * This is how a summary table is built — never redraw the whole table.
   *
   *   const table = kaja.table({ title: "Accounts" });
   *   const rows = accounts.map((account) => ({
   *     account,
   *     row: table.row({ id: account.id, name: account.name, status: "checking…" }),
   *   }));
   *   for (const { account, row } of rows) {
   *     row.update({ status: await check(account) });
   *   }
   *
   * A cell whose value comes from somewhere else can be handed over as a promise
   * or a function instead, and draws as loading until it lands:
   *
   *   const releases = Repos.ListReleases({ owner, repo });
   *   kaja.table(commits, (commit) => ({ sha: commit.sha, released: releases.then((page) => page.items.some((release) => release.targetCommitish === commit.sha)) }));
   */
  table<T>(rows: RowSource<T>, columns: ((item: T) => RowObject) | readonly (keyof T & string)[], options?: TableOptions): Table;
  table(rows: RowSource<object>, options?: TableOptions): Table;
  table(options?: TableOptions): Table;
  /**
   * Read a paged list method as the items it lists. Write the call as a
   * function of the cursor; the first page is asked for with "", and the pages
   * stop at an empty cursor or a failed call.
   *
   *   const users = kaja.pages((cursor) => Users.ListUsers({ pageSize: 50, pageToken: cursor }));
   *   for await (const user of users) { … }
   *
   * The items are the page's one list, the cursor is nextPageToken, nextToken,
   * nextCursor or endCursor, and a totalSize, totalCount or total is handed to
   * the table drawing it. Where a page has none of those, or more than one
   * list, say where they are:
   *
   *   kaja.pages((cursor) => Events.List({ after: cursor }), { items: (page) => page.events, next: (page) => page.after });
   *
   * A list paged by number says where it starts, and the call is handed the
   * page's number — or, with offset, the first item's — instead of a cursor:
   *
   *   kaja.pages((page) => Issues.ListForRepo({ owner, repo, perPage: 50, page }), { page: 1 });
   *   kaja.pages((offset) => Orders.ListOrders({ limit: 100, offset }), { offset: 0 });
   *
   * There is no cursor to say where it ends, so it ends at a page shorter than
   * the first, or an empty one; { until: "empty" } asks until a page is empty.
   *
   * A pages is read lazily, so handed to kaja.table it fetches a page only when
   * the table is paged to it.
   */
  pages<P, T>(fetch: (page: number) => PromiseLike<P>, options: PageNumbering & Omit<PagesOptions<P, T>, "next"> & { items: (page: P) => Iterable<T> }): Pages<T>;
  pages<P>(fetch: (page: number) => PromiseLike<P & OneList<P>>, options: PageNumbering & Omit<PagesOptions<P, PageItem<P>>, "next">): Pages<PageItem<P>>;
  pages<P, T>(fetch: (cursor: string) => PromiseLike<P>, options: PagesOptions<P, T> & { items: (page: P) => Iterable<T>; next: PageNext<P> }): Pages<T>;
  pages<P, T>(fetch: (cursor: string) => PromiseLike<P & CursorPage>, options: PagesOptions<P, T> & { items: (page: P) => Iterable<T> }): Pages<T>;
  pages<P>(fetch: (cursor: string) => PromiseLike<P & OneList<P>>, options: PagesOptions<P, PageItem<P>> & { next: PageNext<P> }): Pages<PageItem<P>>;
  pages<P>(fetch: (cursor: string) => PromiseLike<P & CursorPage & OneList<P>>, options?: PagesOptions<P, PageItem<P>>): Pages<PageItem<P>>;
  /**
   * Run a body over and over on a schedule, and give the run's Stats page a shape
   * worth charting. The body is one iteration: \`concurrency\` virtual users each
   * run it in a loop, and every call inside it is sampled.
   *
   *   const report = await kaja.perfTest(
   *     async ({ iteration }) => {
   *       await HelloService.SayHello({ greeting: names[iteration % names.length] });
   *     },
   *     { iterations: 1000, concurrency: 10, warmup: 50, rampUp: "10s" },
   *   );
   *   if ((report.latency.p99 ?? 0) > budgetMs) {
   *     throw new Error(\`p99 \${report.latency.p99} ms, over the \${budgetMs} ms budget\`);
   *   }
   *
   * The test reports itself. The run opens on its Stats page — requests,
   * throughput, error rate, the percentiles, latency over time, the distribution,
   * concurrency and a row per method — and leaves a tile block on the canvas
   * carrying the same headline. So don't draw those numbers a second time: a
   * table of p50/p90/p99 is the Stats page retyped, and a narrower reading of it.
   *
   * The report is handed back to be judged against something — a budget, another
   * schedule, the method that got slow — which is the one thing Stats cannot say.
   * A verdict that fails the test is a thrown error, which ends the run red with
   * the sentence on it; one that passes needs nothing drawn.
   *
   * The budget is \`iterations\` or \`duration\` ("30s"), not both; \`duration\` is the
   * whole test, ramps included. A numeric \`warmup\` is iterations and a string is
   * time; either way those calls are measured and then left out of the percentiles.
   * \`rampDown\` needs \`duration\` — with iterations the test ends when the last one
   * does, which is nothing to ramp down from.
   *
   * A failed call fails the iteration, not the test: it runs to the end and the
   * failures are the data. Failed calls are left out of the latency and counted
   * everywhere else.
   *
   * kaja.askStr and kaja.approve throw inside the body — ten virtual users parked
   * on one question is a deadlock wearing a dialog. Ask before the test, or take
   * the value from kaja.input.
   */
  perfTest(body: (context: { iteration: number; vu: number }) => unknown, options?: PerfTestOptions): Promise<PerfReport>;
  /**
   * Watch an API's rate limit and obey it, for the app the given service belongs to.
   *
   *   kaja.rateLimit(Repos);
   *   for (const repo of page.items) {
   *     await Repos.ListCommits({ owner: "octocat", repo: repo.name });
   *   }
   *
   * Nothing is paced until you call this — a script that doesn't is never slowed —
   * and the service is only pointed at, never replaced, so every call below stays
   * exactly as it was written. It applies to the whole app, because a budget is the
   * API's rather than one service's.
   *
   * A fetch has no app, so its budget is named by the host it goes to — the same
   * budget however it is written:
   *
   *   kaja.rateLimit("api.example.com", { perSecond: 5 });
   *
   * It reads what the API already says on every response: RateLimit-Limit /
   * -Remaining / -Reset, the X-RateLimit- and X-Rate-Limit- spellings of the same
   * three, and Retry-After. While there is headroom nothing waits. Below \`reserve\`
   * of the budget the calls that are left are spread over the time that is left, so
   * they run out at the reset rather than well before it. With nothing left, or after
   * a 429, calls are held until the window turns over.
   *
   * The waiting happens before a call is made, so a held call adds nothing to its own
   * latency and writes no row until it goes out.
   *
   * For an API that documents a limit but publishes no headers, say it:
   *
   *   kaja.rateLimit(Repos, { perSecond: 10 });
   *
   * The handle reads live, so it can be declared first and read at the end.
   *
   *   const limit = kaja.rateLimit(Repos);
   *   // …
   *   if (limit.held > 0) kaja.code({ held: limit.held, waitedMs: limit.waitedMs });
   */
  rateLimit(target: object | string, options?: RateLimitOptions): RateLimit;
  /**
   * Generate a random version 4 UUID, e.g. "9b2b1a94-3c6e-4f6e-9d2a-0f6b7c8d9e0f".
   *
   *   const id = kaja.uuidV4();
   *
   * \`crypto.randomUUID()\` is this same function inside a script — the page Kaja
   * runs in is not always a secure context, so the global on its own would throw.
   */
  uuidV4(): string;
  /**
   * Build a google.protobuf.Value from a plain JSON value, instead of writing
   * its oneof out by hand. Objects and arrays are converted all the way down.
   *
   *   kaja.value("ready");
   *   kaja.value({ retries: 3, tags: ["a", "b"] });
   */
  value(input: JsonValue): Value;
  /**
   * Build a google.protobuf.Struct from a plain object.
   *
   *   kaja.struct({ region: "eu", replicas: 2 });
   */
  struct(input: { [key: string]: JsonValue }): Struct;
  /**
   * Build a google.protobuf.ListValue from a plain array.
   *
   *   kaja.listValue(["a", 1, true]);
   */
  listValue(input: JsonValue[]): ListValue;
};

/** How a rate limiter is shaped. Every field has a default that suits an API publishing headers. */
export interface RateLimitOptions {
  /** A ceiling of your own, for an API that publishes no headers to read. */
  perSecond?: number;
  /** The share of the budget below which what is left is spread rather than spent. Default 0.2. */
  reserve?: number;
  /** The longest one call is held before it is let go to be refused. Default "5m". */
  maxWait?: number | string;
}

/** A live reading of what a limiter is doing. Every member re-reads when you touch it. */
export interface RateLimit {
  /** "clear" while there is headroom, "pacing" while spreading, "held" while waiting out a window. */
  readonly state: "clear" | "pacing" | "held";
  readonly calls: number;
  /** How many of those calls had to wait. */
  readonly held: number;
  readonly waitedMs: number;
  /** Calls the API refused as over the limit despite the pacing. */
  readonly refusals: number;
  readonly limit?: number;
  readonly remaining?: number;
}

/** How a perf test is shaped. The budget is iterations or duration, never both. */
export interface PerfTestOptions {
  iterations?: number;
  /** The whole test, ramps and warm-up included: "30s", "2m", or milliseconds. */
  duration?: number | string;
  /** Virtual users at the plateau. Default 1. */
  concurrency?: number;
  /** A number is iterations, a string is time. Measured, then left out of the percentiles. */
  warmup?: number | string;
  rampUp?: number | string;
  /** Needs duration: with iterations there is no moment to start draining from. */
  rampDown?: number | string;
}

/** Of the calls that succeeded outside the warm-up — the sample set Stats describes. */
export interface PerfLatency {
  min?: number;
  p50?: number;
  p90?: number;
  p95?: number;
  p99?: number;
  max?: number;
  mean?: number;
}

export interface PerfReport {
  iterations: number;
  /** An iteration whose body threw. A failed call does not throw, so this is not that. */
  failedIterations: number;
  requests: number;
  failures: number;
  errorRate: number;
  durationMs: number;
  rps: number;
  latency: PerfLatency;
  methods: { method: string; calls: number; failures: number; p50?: number; p95?: number; p99?: number; max?: number; rps: number }[];
}
`;
}
