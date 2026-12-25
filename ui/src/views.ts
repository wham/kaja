import { Braces, FileCode, House, Keyboard, PenLine, Plug, Plus, Settings, type LucideIcon } from "lucide-react";
import { appType, appTypeLabel, buildApp, getAppType } from "./appTypes";
import { Script } from "./apps";
import { AgentNotes } from "./agentHints";
import { isUntouched, Draft } from "./drafts";
import { draftTitleText } from "./draftTitle";
import type { EditorViewState } from "./Editor";
import { WorkspaceApp } from "./server/api";
import { openBuffer, TextBuffer } from "./textBuffer";
import type { Place } from "./history";

// How many views the pane keeps mounted. There is no "open files" set: this is a
// cache, so going back to something is instant and keeps its cursor. It has no UI and
// nothing can be closed out of it.
const MOUNTED_LIMIT = 10;

// Most-recently-visited order — `views[0]` is what the window is showing, `views[1]`
// is what ⌘P⏎ goes back to — and the tail is evicted once the cache is full.
interface ViewBase {
  id: string;
  // Creation order. Bodies are rendered in it, so a live editor is never moved
  // in the DOM when the visit order changes.
  seq: number;
}

// Where the window opens and where "back" ends up. It holds nothing of its own, so it
// costs nothing to keep mounted for the life of the session.
export interface StartView extends ViewBase {
  type: "start";
}

// The draft itself lives in the draft store and outlives the view.
export interface DraftView extends ViewBase {
  type: "draft";
  draftId: string;
  buffer: TextBuffer;
  viewState?: EditorViewState;
}

export interface DefinitionView extends ViewBase {
  type: "definition";
  buffer: TextBuffer;
  startLineNumber: number;
  startColumn: number;
}

// The view is the app: it is named after it, and a new app is the unsaved instance
// of the same document.
export interface AppFormView extends ViewBase {
  type: "appForm";
  mode: "create" | "edit";
  editingAppName?: string;
  initialData?: WorkspaceApp;
  // Set where an agent opened the form and is waiting to hear whether it was saved.
  agentRequest?: string;
  agentNotes?: AgentNotes;
}

export interface ScriptView extends ViewBase {
  type: "script";
  script: Script;
  buffer: TextBuffer;
  viewState?: EditorViewState;
}

export interface VariablesView extends ViewBase {
  type: "variables";
}

// Kaja's own MCP server. Like the variables it saves as you go, so there is nothing
// here to protect from eviction.
export interface McpView extends ViewBase {
  type: "mcp";
}

// An app's own page: what it answers to, read as a reference. The settings are a
// form of their own, one step back from it. The type is the app's from creation on,
// so it is held here for the icon rather than looked up.
export interface AppView extends ViewBase {
  type: "app";
  appName: string;
  appType: string;
}

// The keys the window states. It saves as you go like the variables do.
export interface ShortcutsView extends ViewBase {
  type: "shortcuts";
}

export type View = DraftView | DefinitionView | AppFormView | AppView | ScriptView | VariablesView | McpView | ShortcutsView | StartView;

let sequence = 0;

function nextView(type: string): ViewBase {
  sequence++;
  return { id: `${type}-${sequence}`, seq: sequence };
}

// A draft keeps the same buffer path across sessions, so its identity in the editor is
// the one the store uses.
function editorBuffer(name: string, code: string): TextBuffer {
  return openBuffer("/" + name + ".ts", code);
}

// A form holds edits that exist nowhere else, so it is never evicted to make room.
function holdsWork(view: View): boolean {
  return view.type === "variables" || view.type === "appForm";
}

/**
 * Start, the permanent last entry of the list. Visiting it brings it to the front like
 * anything else and leaving it lets it fall back down, but it never leaves: it is the
 * one place there is always a way back to, which is what the empty pane it replaced
 * could not be.
 */
export function startView(): StartView {
  return { ...nextView("start"), type: "start" };
}

// Bringing a view to the front is the only way one becomes current.
export function visit(views: View[], id: string): View[] {
  const index = views.findIndex((view) => view.id === id);
  if (index <= 0) return views;
  return [views[index], ...views.slice(0, index), ...views.slice(index + 1)];
}

function show(views: View[], view: View): View[] {
  const next = [view, ...views];
  // Start sits outside the cap, so it never costs a real view its place.
  if (next.filter((candidate) => candidate.type !== "start").length <= MOUNTED_LIMIT) return next;

  // Drop the least recently visited view the cache is free to let go of.
  for (let index = next.length - 1; index > 0; index--) {
    if (next[index].type !== "start" && !holdsWork(next[index])) return [...next.slice(0, index), ...next.slice(index + 1)];
  }
  return next;
}

// The document it showed is untouched; this only stops rendering it.
export function dropView(views: View[], id: string): View[] {
  return views.filter((view) => view.id !== id);
}

// A file deleted while the window was closed leaves the view it was restored into,
// which would otherwise stand for a script the workspace no longer has. Only the
// restored views are asked: one opened since is newer than the listing.
export function withoutMissingScripts(views: View[], restored: ReadonlySet<string>, listed: Script[]): View[] {
  const paths = new Set(listed.map((script) => script.path));
  const kept = views.filter((view) => !(view.type === "script" && restored.has(view.id) && !paths.has(view.script.path)));
  return kept.length === views.length ? views : kept;
}

function update<T extends View>(views: View[], id: string, type: T["type"], changes: Partial<T>): View[] {
  return views.map((view) => (view.id === id && view.type === type ? ({ ...view, ...changes } as View) : view));
}

export function showDraft(views: View[], draft: Draft): View[] {
  const existing = views.find((view) => view.type === "draft" && view.draftId === draft.id);
  if (existing) return visit(views, existing.id);

  return show(views, { ...nextView("draft"), type: "draft", draftId: draft.id, buffer: editorBuffer(draft.id, draft.code) });
}

export function showScript(views: View[], script: Script, content: string): View[] {
  const existing = views.find((view) => view.type === "script" && view.script.path === script.path);
  if (existing?.type === "script") {
    // Refresh contents in case the file changed on disk.
    existing.buffer.setValue(content);
    existing.script = script;
    return visit([...views], existing.id);
  }

  const view = nextView("script");
  return show(views, { ...view, type: "script", script, buffer: editorBuffer(view.id, content) });
}

export function showDefinition(views: View[], buffer: TextBuffer, startLineNumber: number, startColumn: number): View[] {
  return show(views, { ...nextView("definition"), type: "definition", buffer, startLineNumber, startColumn });
}

export function showAppForm(views: View[], mode: "create" | "edit", initialData?: WorkspaceApp, agentRequest?: string, agentNotes?: AgentNotes): View[] {
  const editingAppName = initialData?.name || undefined;
  const existing = views.find((view) => view.type === "appForm" && view.mode === mode && view.editingAppName === editingAppName);
  // A form an agent opened is refilled with what the agent sent. A new app started
  // without a type is the pending row being gone back to, so whatever was typed stays.
  if (existing && (agentRequest || (mode === "create" && initialData))) {
    return visit(update<AppFormView>(views, existing.id, "appForm", { initialData, agentRequest, agentNotes }), existing.id);
  }
  if (existing) return visit(views, existing.id);

  return show(views, {
    ...nextView("appForm"),
    type: "appForm",
    mode,
    editingAppName,
    initialData,
    agentRequest,
    agentNotes,
  });
}

// Picking a type in a new app's form starts it over as that type; no type is the
// choice being asked again.
export function setAppFormType(views: View[], id: string, type: string): View[] {
  return views.map((view) => {
    if (view.id !== id || view.type !== "appForm" || view.mode !== "create") return view;
    return { ...view, initialData: type ? buildApp(view.initialData?.name ?? "", type, {}, {}) : undefined };
  });
}

export function showApp(views: View[], appName: string, type: string): View[] {
  const existing = views.find((view) => view.type === "app" && view.appName === appName);
  if (existing) return visit(views, existing.id);
  return show(views, { ...nextView("app"), type: "app", appName, appType: type });
}

// An app's page follows a rename and goes with an app that is gone, and so does a
// form editing it, since a save would write over a name nothing answers to.
export function followApps(views: View[], renames: Map<string, string>, names: Set<string>): View[] {
  let changed = false;
  const next = views.flatMap((view): View[] => {
    if (view.type === "appForm" && view.mode === "edit" && view.editingAppName !== undefined && !names.has(view.editingAppName)) {
      changed = true;
      return [];
    }
    if (view.type !== "app") return [view];
    const appName = renames.get(view.appName) ?? view.appName;
    if (!names.has(appName)) {
      changed = true;
      return [];
    }
    if (appName === view.appName) return [view];
    changed = true;
    return [{ ...view, appName }];
  });
  return changed ? next : views;
}

export function showVariables(views: View[]): View[] {
  const existing = views.find((view) => view.type === "variables");
  if (existing) return visit(views, existing.id);
  return show(views, { ...nextView("variables"), type: "variables" });
}

export function showMcp(views: View[]): View[] {
  const existing = views.find((view) => view.type === "mcp");
  if (existing) return visit(views, existing.id);
  return show(views, { ...nextView("mcp"), type: "mcp" });
}

export function showShortcuts(views: View[]): View[] {
  const existing = views.find((view) => view.type === "shortcuts");
  if (existing) return visit(views, existing.id);
  return show(views, { ...nextView("shortcuts"), type: "shortcuts" });
}

export interface ViewIdentity {
  name: string;
  // Where it sits, for the finder's list: "github / Repos", "Unsaved".
  path: string;
  // Empty where the name is already the whole answer.
  origin: string;
  icon: LucideIcon;
  // A browsing buffer: still exactly its generated code and never run, so the next call
  // you pick takes it over. Wherever it is named it is dimmed.
  provisional?: boolean;
  // The name is a filename, so its extension is dimmed wherever it is drawn. Stated
  // rather than read off the dot, because a draft's title is a call — `Sum · 5.3` has
  // no extension to find.
  file?: boolean;
}

export function viewIdentity(view: View, drafts: Draft[] = []): ViewIdentity {
  switch (view.type) {
    case "draft": {
      // The draft store owns the name — it is read from the code, so the view can't have
      // its own copy without the two drifting apart.
      const draft = drafts.find((candidate) => candidate.id === view.draftId);
      return {
        name: draft ? draftTitleText(draft.title) : "Draft",
        path: "Unsaved",
        origin: draft?.originAppName ?? "",
        icon: PenLine,
        provisional: draft !== undefined && isUntouched(draft),
      };
    }
    case "script":
      // The folder is the qualifier, which tells two same-named files in different folders
      // apart.
      return {
        name: view.script.name,
        path: view.script.folder ? `Files / ${view.script.folder}` : "Files",
        origin: view.script.folder,
        icon: FileCode,
        file: true,
      };
    case "definition":
      return { name: fileName(view.buffer.path), path: "Definition", origin: "", icon: FileCode };
    case "appForm":
      return { name: appFormName(view), path: "Apps", origin: "", icon: appFormIcon(view) };
    case "app":
      return { name: view.appName, path: "Apps", origin: "", icon: getAppType(view.appType)?.icon ?? Plug };
    case "variables":
      return { name: "Variables", path: "Workspace", origin: "", icon: Braces };
    case "mcp":
      return { name: "MCP server", path: "Settings", origin: "", icon: Plug };
    case "shortcuts":
      return { name: "Keyboard shortcuts", path: "Settings", origin: "", icon: Keyboard };
    // No qualifier: it is one view of its own, and the finder row saying so twice is
    // the icon treatment it is not supposed to have.
    case "start":
      return { name: "Start", path: "", origin: "", icon: House };
  }
}

// How a place the views no longer hold is named. A form or a definition is only its view.
export function placeIdentity(place: Place, drafts: Draft[]): ViewIdentity | undefined {
  switch (place.type) {
    case "draft":
      return viewIdentity({ type: "draft", draftId: place.draftId } as DraftView, drafts);
    case "call":
      return { name: place.name, path: "Unsaved", origin: place.originAppName ?? "", icon: PenLine, provisional: true };
    case "script":
      return viewIdentity({ type: "script", script: place.script } as ScriptView);
    case "app":
      return viewIdentity({ type: "app", appName: place.appName, appType: place.appType } as AppView);
    case "view":
      return undefined;
    default:
      return viewIdentity({ type: place.type } as View);
  }
}

function fileName(path: string): string {
  return path.split("/").pop() || path;
}

function appFormName(view: AppFormView): string {
  if (view.mode === "edit" && view.editingAppName) {
    return view.editingAppName;
  }
  // A new app is named for its type once one is picked.
  const type = view.initialData ? appType(view.initialData) : "";
  return type ? `New ${appTypeLabel(type)} app` : "New app";
}

function appFormIcon(view: AppFormView): LucideIcon {
  return (view.initialData ? getAppType(appType(view.initialData))?.icon : undefined) ?? (view.mode === "create" ? Plus : Settings);
}

interface PersistedDraftView {
  type: "draft";
  draftId: string;
  viewState?: object;
}

interface PersistedScriptView {
  type: "script";
  scriptPath: string;
  scriptName: string;
  scriptFolder?: string;
  code: string;
  viewState?: object;
}

/**
 * What a build from before the word changed wrote for a draft. Read, never written.
 */
interface LegacyScratchView {
  type: "scratch";
  scratchId: string;
  viewState?: object;
}

type PersistedView = PersistedDraftView | PersistedScriptView | LegacyScratchView;

// The draft a persisted view is a window onto, under either spelling.
export function persistedDraftId(view: PersistedView): string | undefined {
  if (view.type === "draft") return view.draftId;
  if (view.type === "scratch") return view.scratchId;
  return undefined;
}

// The visit order is the order of the list, so nothing else has to be stored. Start
// is not among them, being recreated on every launch by definition.
export interface PersistedViewState {
  views: PersistedView[];
}

export function serializeViews(views: View[], getViewState: (id: string) => EditorViewState | undefined): PersistedViewState {
  const serialized: PersistedView[] = [];

  for (const view of views) {
    if (view.type === "draft") {
      serialized.push({ type: "draft", draftId: view.draftId, viewState: (getViewState(view.id) ?? view.viewState) as object | undefined });
    } else if (view.type === "script") {
      serialized.push({
        type: "script",
        scriptPath: view.script.path,
        scriptName: view.script.name,
        scriptFolder: view.script.folder,
        code: view.buffer.getValue(),
        viewState: (getViewState(view.id) ?? view.viewState) as object | undefined,
      });
    }
  }

  return { views: serialized };
}

export function restoreViews(state: PersistedViewState | undefined, drafts: Draft[]): View[] {
  const views: View[] = [];

  for (const persisted of state?.views ?? []) {
    if (persisted.type === "script") {
      const view = nextView("script");
      views.push({
        ...view,
        type: "script",
        script: { path: persisted.scriptPath, name: persisted.scriptName, folder: persisted.scriptFolder ?? "" },
        buffer: editorBuffer(view.id, persisted.code),
        viewState: restoredViewState(persisted.viewState),
      });
      continue;
    }

    // State written by a build that persisted the retired compile log still names it.
    const draftId = persistedDraftId(persisted);
    if (draftId === undefined) continue;

    // A draft pruned while its view was cached simply doesn't come back.
    const draft = drafts.find((candidate) => candidate.id === draftId);
    if (!draft) continue;

    views.push({
      ...nextView("draft"),
      type: "draft",
      draftId: draft.id,
      buffer: editorBuffer(draft.id, draft.code),
      viewState: restoredViewState(persisted.viewState),
    });
  }

  // Start is the bottom of every stack, which on a workspace that restored nothing
  // makes it the view the window opens on.
  views.push(startView());
  return views;
}

// A view state written by the editor this one replaced is a shape this one cannot read,
// and the cursor it held is not worth keeping over that.
function restoredViewState(persisted: object | undefined): EditorViewState | undefined {
  const state = persisted as Partial<EditorViewState> | undefined;
  if (typeof state?.anchor !== "number" || typeof state.head !== "number") return undefined;
  return { anchor: state.anchor, head: state.head, scrollTop: typeof state.scrollTop === "number" ? state.scrollTop : 0 };
}
