import { useMediaQuery } from "./useMediaQuery";
import { PHONE_QUERY, isIPhone, methodTag } from "./phone";
import { PhoneFinder, PhoneLocation } from "./PhoneFinder";
import { PhoneFrame } from "./PhoneFrame";
import { ScriptPane } from "./ScriptPane";
import { Pane, showPane, useScriptPanes } from "./scriptView";
import { PaneGrid } from "./Panes";
import { LogPlace } from "./paneShares";
import { CanvasScript } from "./Canvas";
import { PhoneSidebar } from "./PhoneSidebar";
import { Dialog } from "./components/dialog";
import { Button } from "./components/button";
import { FormControl } from "./components/form-control";
import { IconButton } from "./components/icon-button";
import { Checkbox } from "./components/checkbox";
import { Input } from "./components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/select";
import { Braces, FileCode, Folder, FolderOpen, Keyboard, PenLine, Plug, Plus, Save as SaveIcon, Settings2, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "./cn";
import { CommandRow } from "./CommandRow";
import { beenTo, EMPTY_HISTORY, follow, forget, History, isNavigation, leave, Place, placeKey, placeOf, reachable, step, viewAt } from "./history";
import { HistoryButtons } from "./HistoryButtons";
import { Console, RunPresentation } from "./Console";
import { newRunId, Run } from "./runs";
import { announce, runAnnouncement } from "./announce";
import { Announcer } from "./Announcer";
import { consoles } from "./consoles";
import { dropStoredFile, flushDeferredSaves, loadRuns, renameStoredFile, saveRunsLater } from "./runStore";
import { Definition } from "./Definition";
import { Destination, Finder } from "./Finder";
import { Splitter } from "./Splitter";
import { answerPlaceholder, answerProblem, normalizeAnswer } from "./ask";
import { ApproveBlock, ApproveGesture, AskBlock, Block, blockLabel, CellRun, CellStatus, TableBlock } from "./blocks";
import { fetchRequestLine } from "./fetchCall";
import { plainText } from "./inlineMarkdown";
import { ApprovalRejectedError, ApproveDecision, AskCancelledError, callDurationMs, Kaja, KajaHost, MethodCall, StepRef } from "./kaja";
import { CellRef, TableView } from "./tableView";
import { appType, buildApp, getAppType, parameterKey } from "./appTypes";
import { createPendingApp, Method, App as AppModel, Script, scriptName, Service, updateAppRef } from "./apps";
import { appStore } from "./appStore";
import { forgetManifests, moveManifest, readStoredManifests } from "./manifestCache";
import {
  agentLabel,
  agentOverflow,
  appendCall,
  createDraft,
  findAgentDraft,
  findSpare,
  findUntouched,
  isAgentDraft,
  isUntouched,
  markRun,
  recentDrafts,
  reopen,
  Draft,
  takeOver,
  withCode,
  draftsOnlyUsing,
} from "./drafts";
import { deriveDraftTitle, draftTitleText, proposeFileName } from "./draftTitle";
import { hasMultiplePackages, methodUse, recordUse } from "./treeExpansion";
import { isWithinFolder, scriptsWithin } from "./scriptTree";
import { generateMethodEditorCode } from "./appLoader";
import { barrel } from "./appImports";
import { appNeedsRecompile, appReferencesChangedVariable, appReferencesVariable, detectAppRenames } from "./appRenames";
import { AgentRun, AgentScriptChange, agentSession } from "./agentSession";
import { buildMcpCatalog } from "./mcpCatalog";
import { classifyFailure } from "./callFailure";
import { unsupportedReason } from "./streaming";
import { RunButton } from "./RunButton";
import { checkScript, ScriptDiagnostic } from "./scriptDiagnostics";
import { runRefusal } from "./runRefusal";
import { Sidebar, type PendingApp, type SidebarTab } from "./Sidebar";
import { afterSidebarToggle, SidebarToggle } from "./SidebarToggle";
import { ScriptsRegion } from "./ScriptsRegion";
import { SidebarFoot, ColorMode, FeaturePreview } from "./SidebarFoot";
import { WorkspaceControl } from "./WorkspaceMenu";
import { AppForm, type AppFormSaveControl } from "./AppForm";
import { Editor, EditorHandle, registerKajaModule, setRunDestinations, setValueCompletionApps } from "./Editor";
import { formatTypeScript } from "./formatter";
import { chromeColor, surfaceColor } from "./surfaces";
import { allBuffers, openBuffer, TextBuffer } from "./textBuffer";
import { clampZoom, declareZoom, DEFAULT_ZOOM, zoomAfter, zoomGesture, type ZoomGesture } from "./zoom";
import { remapEditorCode, remapSourcesToNewName, Sources } from "./sources";
import { logFileLevel } from "./scriptConsole";
import { deviceConsole, logScriptLine } from "./uiLog";
import { Workspace, WorkspaceApp, GetWorkspaceResponse, LogLevel, Runtime, SignInStatus, VariableStatus } from "./server/api";
import { getApiClient } from "./server/connection";
import { rpcErrorMessage } from "./rpcMessage";
import {
  dropView,
  PersistedViewState,
  restoreViews,
  serializeViews,
  showAppForm,
  setAppFormType,
  showDefinition,
  showDraft,
  showMcp,
  showApp,
  followApps,
  showScript,
  showShortcuts,
  placeIdentity,
  showVariables,
  View,
  viewIdentity,
  visit,
  withoutMissingScripts,
} from "./views";
import { Variables, VariablesSave } from "./Variables";
import { KeyboardShortcuts, type ResetAllControl } from "./KeyboardShortcuts";
import { effectiveShortcuts, saveMcpEnabled, saveShortcuts, useSettings } from "./settings";
import { matchesShortcut, setShortcutOverrides, useShortcutLabel } from "./shortcuts";
import { Mcp, idleUrl } from "./Mcp";
import { mcpStatusOf, type McpConnection, type McpControl } from "./mcpState";
import { useWorkspaceChanges } from "./useWorkspaceChanges";
import { isNewGeneration, loadWorkspace } from "./workspaceLoad";
import { usePersistedState } from "./usePersistedState";
import { SECRET_SOURCE, kajaTokenVariable, setVariables, variableKind } from "./variableExpansion";
import { onBrowserValuesChanged, storedValues } from "./browserValues";
import { appVariableUses, missingByApp, missingVariables } from "./variableUsage";
import { flushPersistedWrites, getPersistedValue, setPersistedValue } from "./storage";
import { Start } from "./Start";
import { AppPage } from "./AppPage";
import { desktop, emitWailsEvent, isIOSApp, isWailsEnvironment, onWailsEvent, setWindowBackground, setWindowTitle } from "./wails";
import {
  canWriteScripts,
  copyScriptFile,
  copyScriptFolder,
  createScriptFile,
  createScriptFolder,
  deleteScriptFile,
  deleteScriptFolder,
  listScriptFiles,
  listScriptFolders,
  readScriptFile,
  renameScriptFile,
  renameScriptFolder,
  writeScriptFile,
} from "./scriptFiles";
import { AddAppLink, compareScriptNames, hasKajaLink, isLinkedScript, linkName, noSuchScript, parseLink } from "./scriptLink";
import { remapRunReferences } from "./scriptRuns";
import { scriptFacts } from "./scriptFacts";
import { setScriptListing, setScriptSource } from "./scriptParameters";
import { useInputKeys } from "./useInputKeys";
import { lastRunInput, moveRunInput, rememberRunInput, repeatInput } from "./runInput";
import { ParameterSheet } from "./ParameterSheet";
import type { MCPInfo, WorkspacesInfo } from "./bindings/github.com/wham/kaja/desktop/models";
import { runScript, runScriptCaptured } from "./scriptRunner";

// Also reads the legacy "scratches" key: drafts were called scratches before the rename.
// `agentClient` is the same kind of lag — the field held what connects to Kaja's MCP
// server back when that was called a client — and is folded into `agentName` on the way
// in, so a draft written before the rename keeps its row and its pin.
function persistedDrafts(): Draft[] {
  const stored = getPersistedValue<(Draft & { agentClient?: string })[]>("drafts") ?? getPersistedValue<(Draft & { agentClient?: string })[]>("scratches");
  return (stored ?? []).map(({ agentClient, ...draft }) =>
    draft.agentName === undefined && agentClient !== undefined ? { ...draft, agentName: agentClient } : draft,
  );
}

// No label a script writes starts with NUL, so this item is never mistaken for a choice.
const OTHER_CHOICE = "\u0000other";

const CANVAS_ONLY: readonly Pane[] = ["canvas"];

const subscribeConsoleFlags = (notify: () => void) => consoles.subscribeFlags(notify);
const consoleFlagsVersion = () => consoles.flagsVersion();

function applyAppRename(app: AppModel, newConfig: WorkspaceApp): AppModel {
  const originalName = app.configuration.name;
  const remappedSources = remapSourcesToNewName(app.sources, originalName, newConfig.name);
  const remappedServices = app.services.map((service) => ({
    ...service,
    sourcePath: newConfig.name + service.sourcePath.slice(originalName.length),
  }));
  // Mutated in place so clients already holding the ref pick up the new values.
  updateAppRef(app.appRef, newConfig);
  return {
    ...app,
    configuration: newConfig,
    sources: remappedSources,
    services: remappedServices,
  };
}

/**
 * A run in flight and the `Kaja` its script runs against. Dropping this record
 * releases the run's approvals, sampled methods, bound clients and console
 * closures; only a live table the canvas can still page holds it past that.
 */
interface LiveRun {
  run: Run;
  kaja: Kaja;
  controller: AbortController;
  // The script itself has returned. Its calls may still be landing.
  settled: boolean;
}

/**
 * Naming a draft: the two things a file has that a draft hasn't. Renaming a file is
 * not this sheet — a file already has both, so it is typed in the row it is in.
 */
interface NameSheet {
  name: string;
  folder: string;
  // The draft being named, and its code.
  content?: string;
  draftId?: string;
}

/**
 * What a failed file operation says. A rejection reaches here as an Error, as a
 * string from the Wails bridge, or as neither, and interpolating one straight
 * into a sentence prints `Error: …` inside it or, worse, `[object Object]`.
 */
function sortScripts(scripts: Script[]): Script[] {
  return [...scripts].sort((a, b) => compareScriptNames(scriptName(a), scriptName(b)));
}

interface RunCollector {
  calls: MethodCall[];
  blocks: Map<string, Block>;
}

// A name within the scripts folder, split back into the pair a listing carries.
function scriptNameParts(name: string): { name: string; folder: string } {
  const at = name.lastIndexOf("/");
  return at === -1 ? { name, folder: "" } : { name: name.slice(at + 1), folder: name.slice(0, at) };
}

// The names a `kaja.run` reaches a listing's scripts by, which is how a deeplink spells
// them: no extension, folders kept.
function runDestinations(scripts: Script[]): string[] {
  return scripts.map((script) => linkName(scriptName(script)));
}

// A generated module, as a buffer TypeScript resolves an import against.
function writeSourceBuffer(path: string, content: string): void {
  openBuffer("/" + path, content);
}

export function App() {
  const [workspace, setWorkspace] = useState<Workspace>();
  // The key the command row names. Read as a label here so rebinding it redraws the
  // row that states it.
  const saveAsFileLabel = useShortcutLabel("saveAsFile");
  const [runtime, setRuntime] = useState<Runtime>(Runtime.create());
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  // Whether the workspace on the other end of the Api service may be written, which
  // is what the verbs that write a file are offered on.
  const canWriteFiles = canWriteScripts(runtime);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const [variableStatus, setVariableStatus] = useState<VariableStatus[]>([]);
  const [signIns, setSignIns] = useState<SignInStatus[]>([]);
  const variableWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  // The apps are a store rather than state (appStore.ts): a compile is a stream of log
  // lines, and the surface this reads moves only when one of them lands.
  const apps = useSyncExternalStore(appStore.subscribe, appStore.getSnapshot);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  // The generation of the workspace this window holds, so the watch stream's opening
  // message is applied only where it says something the window has not heard.
  const generationRef = useRef<string>(undefined);
  const [drafts, setDrafts] = useState<Draft[]>(() => persistedDrafts());
  const [views, setViews] = useState<View[]>(() => restoreViews(getPersistedValue<PersistedViewState>("views"), persistedDrafts()));
  const restoredViewIds = useRef<ReadonlySet<string>>(new Set(views.map((view) => view.id)));
  const [sidebarWidth, setSidebarWidth] = usePersistedState("sidebarWidth", 240);
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedState("sidebarCollapsed", false);
  const sidebarCollapsedRef = useRef(sidebarCollapsed);
  sidebarCollapsedRef.current = sidebarCollapsed;
  const [sidebarTab, setSidebarTab] = usePersistedState<SidebarTab>("sidebarTab", "apps");
  // The key names a list, so a collapsed sidebar comes back showing it.
  const showSidebarTab = (tab: SidebarTab) => {
    setSidebarTab(tab);
    setSidebarCollapsed(false);
    sidebarCollapsedRef.current = false;
  };
  // The canvas given the whole window, for as long as its file is the one being read.
  const [fullScreen, setFullScreen] = useState(false);
  const [scriptsActionsSlot, setScriptsActionsSlot] = useState<HTMLElement | null>(null);
  const [viewsSlot, setViewsSlot] = useState<HTMLElement | null>(null);
  const [runSlot, setRunSlot] = useState<HTMLElement | null>(null);
  const [logPlace, setLogPlace] = usePersistedState<LogPlace>("logPlace", "right");
  const [colorMode, setColorMode] = usePersistedState<ColorMode>("colorMode", "night");
  const [zoom, setZoom] = usePersistedState<number>("zoom", DEFAULT_ZOOM);
  useSyncExternalStore(subscribeConsoleFlags, consoleFlagsVersion);
  const [finder, setFinder] = useState<"first" | "previous">();
  const [history, setHistoryState] = useState(EMPTY_HISTORY);
  const historyRef = useRef(history);
  const setHistory = useCallback((next: History) => {
    historyRef.current = next;
    setHistoryState(next);
  }, []);
  const followPlaces = useCallback((rewrite: (place: Place) => Place) => setHistory(follow(historyRef.current, rewrite)), [setHistory]);
  // The phone's sidebar is a drawer, so it is a passing state rather than a persisted
  // collapse: every launch opens on the page. A reload is not a launch, and a workspace
  // switch is one made from inside the drawer, so the history entry carries it across;
  // sessionStorage would, but the desktop's page has none.
  const [phoneSidebarOpen, setPhoneSidebarOpen] = useState(() => window.history.state?.phoneSidebarOpen === true);
  useEffect(() => {
    window.history.replaceState({ ...window.history.state, phoneSidebarOpen }, "");
  }, [phoneSidebarOpen]);
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const editorRegistryRef = useRef(new Map<string, EditorHandle>());
  const [scripts, setScripts] = useState<Script[]>();
  const scriptsRef = useRef(scripts);
  scriptsRef.current = scripts;
  const [scriptFolders, setScriptFolders] = useState<string[]>([]);
  const [previewApps, setPreviewApps] = usePersistedState("featurePreview:previewApps", false);
  const previewAppsRef = useRef(previewApps);
  previewAppsRef.current = previewApps;
  const [mcpInfo, setMcpInfo] = useState<MCPInfo | undefined>();
  const [workspaces, setWorkspaces] = useState<WorkspacesInfo | undefined>();
  const mcpRequestRef = useRef(0);
  const [mcpActive, setMcpActive] = useState(false);
  const agentState = useSyncExternalStore(agentSession.subscribe, agentSession.getState);
  const settings = useSettings();
  // The endpoint and the token are this browser's address and are reported whether or
  // not the switch is on, so the MCP page names them — and every snippet stays
  // copyable — with the server off. Only `enabled` is the switch. On the desktop the
  // process read it at startup and reports what it did.
  const mcpEnabled = settings.mcp.enabled ?? workspace?.mcp?.enabled === true;
  const mcpConnection = useMemo((): McpConnection | undefined => {
    if (isWailsEnvironment()) return mcpInfo;
    if (!agentState.url || !agentState.token) return undefined;
    return { enabled: mcpEnabled, url: agentState.url, token: agentState.token, error: "" };
  }, [mcpInfo, mcpEnabled, agentState.url, agentState.token]);

  // One door from the switch to the session, so the window that flipped it and the
  // tabs told by the settings act on it the same way.
  useEffect(() => {
    agentSession.setSwitch(mcpEnabled);
  }, [mcpEnabled]);
  const setMCPEnabled = useCallback((enabled: boolean) => {
    if (!isWailsEnvironment()) {
      saveMcpEnabled(enabled);
      return;
    }
    const request = ++mcpRequestRef.current;
    if (!enabled) agentSession.releaseHost();
    void desktop()
      .then((app) => app.SetMCPServerEnabled(enabled))
      .then((info) => {
        if (mcpRequestRef.current !== request) return;
        setMcpInfo(info);
        if ((info.enabled || info.intents) && info.token) agentSession.adopt(info.token);
        else agentSession.releaseHost();
      })
      .catch((err) => {
        if (mcpRequestRef.current !== request) return;
        setMcpInfo((current) => ({
          enabled: false,
          url: "",
          token: "",
          error: rpcErrorMessage(err),
          errorCommand: "",
          port: current?.port ?? 0,
          portSource: current?.portSource ?? "",
          intents: current?.intents ?? false,
          configurationPaths: current?.configurationPaths ?? {},
        }));
        agentSession.releaseHost();
      });
  }, []);
  const regenerateMCPToken = useCallback(() => {
    if (!isWailsEnvironment()) {
      agentSession.regenerateToken();
      return;
    }
    const request = ++mcpRequestRef.current;
    void desktop()
      .then((app) => app.RegenerateMCPToken())
      .then((info) => {
        if (mcpRequestRef.current !== request) return;
        setMcpInfo(info);
        if ((info.enabled || info.intents) && info.token) agentSession.adopt(info.token);
      })
      .catch((err) => {
        if (mcpRequestRef.current !== request) return;
        // The server it was asked about is still whatever it was; only the ask failed.
        setMcpInfo((current) => (current ? { ...current, error: rpcErrorMessage(err) } : current));
      });
  }, []);
  const setMCPPort = useCallback((port: number) => {
    const request = ++mcpRequestRef.current;
    void desktop()
      .then((app) => app.SetMCPPort(port))
      .then((info) => {
        if (mcpRequestRef.current !== request) return;
        setMcpInfo(info);
        if ((info.enabled || info.intents) && info.token) agentSession.adopt(info.token);
      })
      .catch((err) => {
        if (mcpRequestRef.current !== request) return;
        setMcpInfo((current) => (current ? { ...current, error: rpcErrorMessage(err) } : current));
      });
  }, []);
  const mcpControl: McpControl | undefined = useMemo(
    () =>
      isWailsEnvironment()
        ? // Nothing on an iPhone or an iPad can reach the listener the page would describe.
          isIOSApp()
          ? undefined
          : {
              enabled: mcpInfo?.enabled === true,
              attached: agentState.attached,
              onDuty: agentState.onDuty,
              error: mcpInfo?.error || agentState.error,
              setEnabled: setMCPEnabled,
              regenerateToken: regenerateMCPToken,
              setPort: setMCPPort,
            }
        : !agentState.available
          ? undefined
          : {
              enabled: mcpEnabled,
              attached: agentState.attached,
              onDuty: agentState.onDuty,
              error: agentState.error,
              setEnabled: setMCPEnabled,
              regenerateToken: regenerateMCPToken,
            },
    [mcpInfo, mcpEnabled, agentState.available, agentState.attached, agentState.onDuty, agentState.error, setMCPEnabled, regenerateMCPToken, setMCPPort],
  );
  // The plug in the sidebar's band and the page's headline are one derivation, so the
  // two can never say different things about the same server.
  const mcpBandState = mcpControl ? mcpStatusOf(mcpConnection, mcpControl, mcpActive).state : undefined;
  const appsRef = useRef(apps);
  appsRef.current = apps;
  const [fileError, setFileError] = useState<string | undefined>();
  const [nameSheet, setNameSheet] = useState<NameSheet | null>(null);
  const [nameSheetError, setNameSheetError] = useState<string>();
  const [askPrompt, setAskPrompt] = useState<{
    question: AskBlock;
    value: string;
    // A selectMany's set; `value` is then only what is typed beside it.
    picked: string[];
    typing?: boolean;
    problem?: string;
    resolve: (answers: string[]) => void;
    reject: (reason: unknown) => void;
  } | null>(null);
  const [approvePrompt, setApprovePrompt] = useState<{
    call: ApproveBlock;
    resolve: (decision: ApproveDecision) => void;
    reject: (reason: unknown) => void;
  } | null>(null);
  // Each mounted app form's Save, which a phone draws in the header; keyed by view
  // because the cache keeps several forms mounted at once.
  const [appFormSaves, setAppFormSaves] = useState<{ [viewId: string]: AppFormSaveControl }>({});
  // What Reset all should do on the shortcuts screen, reported by the screen itself:
  // the button is the CommandRow's, like every other view-level verb, and undefined
  // is the state where there is nothing to reset.
  const [resetShortcuts, setResetShortcuts] = useState<ResetAllControl>();
  const [addVariable, setAddVariable] = useState<{ add: () => void }>();
  const onPhoneAddVariableChange = useCallback((add: (() => void) | undefined) => setAddVariable(add ? { add } : undefined), []);
  // One-shot signal to auto-expand a just-added app in the sidebar.
  const [autoExpandApp, setAutoExpandApp] = useState<{ name: string }>();
  // One-shot signal that a workspace write moved the modules a script imports: what
  // it renamed, and whether anything an import resolves against moved at all.
  const [appsMoved, setAppsMoved] = useState<Map<string, string>>();
  // A `kaja://run/…` deeplink that arrived and is waiting to be let through.
  const [linkPrompt, setLinkPrompt] = useState<{ script: Script; input: { [key: string]: string } } | null>(null);
  // The deeplink a script is being copied from, and the parameters it takes.
  const [linkSheet, setLinkSheet] = useState<{ script: Script; parameters: string[] } | null>(null);
  const [present, setPresent] = useState<RunPresentation>();
  const [runPrompt, setRunPrompt] = useState<{ fileId: string; fileName: string; parameters: string[] } | null>(null);
  const [activeRuns, setActiveRuns] = useState<LiveRun[]>([]);
  const activeRunsRef = useRef(activeRuns);
  activeRunsRef.current = activeRuns;
  // Ending one run by id, which is declared below with the rest of the run lifecycle
  // and reached from above it.
  const stopRunRef = useRef<(runId: string) => void>(() => {});
  // Pending debounced disk writes for open script views, keyed by view id.
  const scriptSaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Tab ids whose next content change is text that just came off disk or a rename
  // followed into it, not a user edit — skip the debounced disk save.
  const suppressScriptSave = useRef(new Set<string>());
  // Pending debounced writes of draft text back to the store, keyed by draft id.
  const draftSaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const showFileError = useCallback((message: string) => {
    setFileError(message);
    window.setTimeout(() => setFileError((current) => (current === message ? undefined : current)), 6000);
  }, []);

  const persistViews = useCallback(() => {
    setPersistedValue(
      "views",
      serializeViews(viewsRef.current, (viewId) => editorRegistryRef.current.get(viewId)?.saveViewState()),
    );
  }, []);

  const applyDrafts = useCallback((update: (drafts: Draft[]) => Draft[]) => {
    const next = update(draftsRef.current);
    if (next === draftsRef.current) return;
    const ordered = [...next].sort((a, b) => b.updatedAt - a.updatedAt);
    draftsRef.current = ordered;
    setDrafts(ordered);
    setPersistedValue("drafts", ordered);
  }, []);

  const updateDraft = useCallback(
    (id: string, change: (draft: Draft) => Draft) => {
      applyDrafts((list) => {
        const index = list.findIndex((draft) => draft.id === id);
        return index === -1 ? list : list.map((draft, i) => (i === index ? change(draft) : draft));
      });
    },
    [applyDrafts],
  );

  // Flush a script view's pending debounced write (e.g. before its buffer is disposed).
  const flushScriptWrite = useCallback(
    (view: View) => {
      if (view.type !== "script" || !canWriteFiles) return;
      const timer = scriptSaveTimers.current.get(view.id);
      if (!timer) return;
      clearTimeout(timer);
      scriptSaveTimers.current.delete(view.id);
      const content = view.buffer.getValue();
      setScriptSource(scriptName(view.script), content);
      writeScriptFile(view.script, content).catch((err) => showFileError(`Save failed: ${rpcErrorMessage(err)}`));
    },
    [canWriteFiles, showFileError],
  );

  const disposeView = useCallback(
    (view: View) => {
      if (view.type !== "draft" && view.type !== "script") return;
      flushScriptWrite(view);
      editorRegistryRef.current.delete(view.id);
      view.buffer.dispose();
    },
    [flushScriptWrite],
  );

  const applyViews = useCallback(
    (update: (views: View[]) => View[]) => {
      const previous = viewsRef.current;
      const current = previous[0];
      if (current?.type === "draft" || current?.type === "script") {
        const editor = editorRegistryRef.current.get(current.id);
        if (editor) current.viewState = editor.saveViewState();
      }

      const next = update(previous);
      if (next === previous) return;

      const kept = new Set(next.map((view) => view.id));
      for (const view of previous) {
        if (!kept.has(view.id)) disposeView(view);
      }

      viewsRef.current = next;
      setViews(next);
      persistViews();
    },
    [disposeView, persistViews],
  );

  /**
   * Answers to `kaja.ask*` and decisions on `kaja.approve(...)`, keyed by the block
   * they were drawn as. Each entry remembers its run, because Stop is about one run.
   */
  const pendingPromptsRef = useRef(
    new Map<string, { runId: string; stopsRun?: boolean; resolve: (answer: string | string[]) => void; reject: (error: unknown) => void }>(),
  );

  const settlePrompt = useCallback(
    (blockId: string, settle: (pending: { resolve: (answer: string | string[]) => void; reject: (error: unknown) => void }) => void) => {
      const pending = pendingPromptsRef.current.get(blockId);
      if (!pending) {
        consoles.abandonBlock(blockId, Date.now());
        return;
      }
      pendingPromptsRef.current.delete(blockId);
      settle(pending);
    },
    [],
  );

  const hostRef = useRef<KajaHost>(null);
  if (!hostRef.current) {
    hostRef.current = new KajaHost();
  }
  const host = hostRef.current;

  const beginRun = useCallback(
    (
      title: string,
      fileId: string | undefined,
      controller: AbortController,
      options?: { origin?: Run["origin"]; input?: { [key: string]: string }; collect?: RunCollector },
    ): LiveRun => {
      const input = options?.input !== undefined && Object.keys(options.input).length > 0 ? options.input : undefined;
      const run: Run = { id: newRunId(), title, fileId, startedAt: Date.now(), origin: options?.origin, input };
      consoles.startRun(run, run.startedAt);

      const collect = options?.collect;
      const kaja = host.run({
        input: options?.input,
        onMethodCallUpdate: (methodCall: MethodCall) => {
          if (collect) {
            const i = collect.calls.findIndex((m) => m.id === methodCall.id);
            if (i > -1) collect.calls[i] = methodCall;
            else collect.calls.push(methodCall);
          }
          // A fetch is not in the tree, so there is no path for it to open.
          if (!methodCall.http) recordUse(methodUse(methodCall.appName, methodCall.service, methodCall.method));
          consoles.recordCall(run.fileId, run.id, methodCall, Date.now());
        },
        onLog: (level: LogLevel, message: string) => {
          logScriptLine(logFileLevel(level), message);
          consoles.recordPrinted(run.fileId, run.id, level, message, Date.now());
        },
        onPerfSchedule: (schedule) => consoles.recordPerfSchedule(run.fileId, run.id, schedule, Date.now()),
        onSteps: (trace) => consoles.recordSteps(run.fileId, run.id, trace, Date.now()),
        // Blocks arrive more than once — a table paints row by row — so they are recorded
        // against their own id rather than appended.
        onBlockUpdate: (blockId: string, block: Block, at?: StepRef) => {
          collect?.blocks.set(blockId, block);
          consoles.recordBlock(run.fileId, run.id, blockId, block, Date.now(), at);
        },
        onAsk: (question: AskBlock, blockId: string) =>
          new Promise<string[]>((resolve, reject) => {
            if (!run.fileId) {
              // A select opens on its first option: the dialog has one field and it has to hold something.
              setAskPrompt({ question, value: question.answerType === "select" ? (question.choices?.[0] ?? "") : "", picked: [], resolve, reject });
              return;
            }
            pendingPromptsRef.current.set(blockId, { runId: run.id, resolve: (answers) => resolve(answers as string[]), reject });
          }),
        onApprove: (call: ApproveBlock, blockId: string) =>
          new Promise<ApproveDecision>((resolve, reject) => {
            if (!run.fileId) {
              setApprovePrompt({ call, resolve, reject });
              return;
            }
            pendingPromptsRef.current.set(blockId, {
              runId: run.id,
              // No script is waiting on a call it only made, so stopping at one ends the run.
              stopsRun: call.step,
              resolve: (gesture) => resolve(gesture === "rejected" ? "approved" : (gesture as ApproveDecision)),
              reject,
            });
          }),
      });

      const live: LiveRun = { run, kaja, controller, settled: false };
      setActiveRuns((runs) => [...runs, live]);
      return live;
    },
    [host],
  );

  const beginRunRef = useRef(beginRun);
  beginRunRef.current = beginRun;

  const markSettled = useCallback((runId: string) => {
    setActiveRuns((runs) => runs.map((live) => (live.run.id === runId ? { ...live, settled: true } : live)));
  }, []);

  const markSettledRef = useRef(markSettled);
  markSettledRef.current = markSettled;

  const reportScriptError = useCallback(
    (run: Run) => (error: unknown) => {
      // The run's own console is where this belongs, and `recordLogs` below puts it
      // there. `deviceConsole` keeps it out of the footer's errors, which are for what
      // Kaja failed at rather than what a script did.
      deviceConsole.error("Script error:", error);
      const message = error instanceof Error ? (error.name === "Error" ? error.message : `${error.name}: ${error.message}`) : String(error);
      consoles.recordLogs(run.fileId, run.id, [{ level: LogLevel.LEVEL_ERROR, message }], Date.now());
    },
    [],
  );

  const onAnswerAsk = useCallback((blockId: string, answers: string[]) => settlePrompt(blockId, (pending) => pending.resolve(answers)), [settlePrompt]);
  const onCancelAsk = useCallback((blockId: string) => settlePrompt(blockId, (pending) => pending.reject(new AskCancelledError())), [settlePrompt]);

  const onDecideApproval = useCallback(
    (blockId: string, gesture: ApproveGesture) => {
      const held = pendingPromptsRef.current.get(blockId);
      settlePrompt(blockId, (pending) => (gesture === "rejected" ? pending.reject(new ApprovalRejectedError()) : pending.resolve(gesture)));
      if (gesture === "rejected" && held?.stopsRun) stopRunRef.current(held.runId);
    },
    [settlePrompt],
  );

  const submitAskPrompt = useCallback(() => {
    if (!askPrompt) return;
    if (askPrompt.question.answerType === "selectMany") {
      const typed = askPrompt.typing && askPrompt.value.trim() !== "" ? [askPrompt.value.trim()] : [];
      const answers = [...(askPrompt.question.choices ?? []).filter((choice) => askPrompt.picked.includes(choice)), ...typed];
      if (answers.length === 0) {
        setAskPrompt({ ...askPrompt, problem: "Pick at least one" });
        return;
      }
      askPrompt.resolve(answers);
      setAskPrompt(null);
      return;
    }
    const problem = askPrompt.typing
      ? askPrompt.value.trim() === ""
        ? "Type an answer"
        : undefined
      : answerProblem(askPrompt.question.answerType, askPrompt.value);
    if (problem) {
      setAskPrompt({ ...askPrompt, problem });
      return;
    }
    askPrompt.resolve([askPrompt.typing ? askPrompt.value.trim() : normalizeAnswer(askPrompt.question.answerType, askPrompt.value)]);
    setAskPrompt(null);
  }, [askPrompt]);

  const [tableViews, setTableViews] = useState<{ [blockId: string]: TableView }>({});

  const onTableView = useCallback((blockId: string, view: TableView) => {
    setTableViews((current) => ({ ...current, [blockId]: view }));
  }, []);

  /**
   * Fill a live table further. The host routes the block to the `Kaja` that drew it,
   * so the calls land in that run's log however long ago it ended.
   */
  const onTablePull = useCallback(async (blockId: string, search: string, want: number) => {
    const found = consoles.findBlock(blockId);
    const table = found?.block;
    if (!found || table?.kind !== "table") return;

    const live = await hostRef.current!.pullTable(blockId, search, want);
    if (!live) {
      consoles.recordBlock(found.fileId, found.run.id, blockId, { ...table, live: false, expired: true }, Date.now());
    }
  }, []);

  const onTableCells = useCallback(async (blockId: string, cells: CellRef[]) => {
    const found = consoles.findBlock(blockId);
    const table = found?.block;
    if (!found || table?.kind !== "table") return;

    const held = await hostRef.current!.pullCells(blockId, cells);
    if (!held) {
      consoles.recordBlock(found.fileId, found.run.id, blockId, { ...table, expired: true }, Date.now());
    }
  }, []);

  // A table's source is held for as long as a row can page it, and a run trimmed,
  // cleared or dropped has no rows left to.
  useEffect(() => consoles.subscribeTablesDropped((blockIds) => host.tables.drop(blockIds)), [host]);

  const onClearConsole = useCallback((fileId: string) => {
    consoles.clearFile(fileId, Date.now());
    dropStoredFile(fileId);
  }, []);

  const onToggleColorMode = useCallback(() => {
    setColorMode((mode) => (mode === "night" ? "day" : "night"));
  }, []);

  const featurePreviews = useMemo<FeaturePreview[]>(() => [{ key: "previewApps", label: "Preview Apps", enabled: previewApps }], [previewApps]);
  const onZoom = useCallback((gesture: ZoomGesture) => setZoom((current) => zoomAfter(current, gesture)), []);

  const onToggleFeaturePreview = useCallback((key: string) => {
    if (key === "previewApps") {
      setPreviewApps((enabled) => !enabled);
    }
  }, []);

  const isNarrow = useMediaQuery("(max-width: 767px)");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const isDesktopMac = isWailsEnvironment() && navigator.platform.startsWith("Mac") && !isIOSApp();
  // iOS has no file browser to reveal a path in (desktop/reveal_ios.go).
  const canReveal = isWailsEnvironment() && !isIOSApp();
  const overflow = isNarrow ? "auto" : "hidden";
  // What the band's controls and a workspace's name need, the traffic lights being a different width at every zoom.
  const sidebarMinWidth = isNarrow ? 250 : isDesktopMac ? Math.ceil(202 + 7800 / zoom) : 220;
  const mainMinWidth = isNarrow ? 300 : 0;

  const disposeBuffersForApp = useCallback((appName: string) => {
    for (const buffer of allBuffers()) {
      if (buffer.path.startsWith("/" + appName + "/") || buffer.path === "/" + appName + ".ts") buffer.dispose();
    }
  }, []);

  const createBuffersForApp = useCallback((app: AppModel) => {
    app.sources.forEach((source) => writeSourceBuffer(source.path, source.text));
    const module = barrel(app);
    writeSourceBuffer(module.path, module.content);
  }, []);

  const syncAppsFromWorkspace = useCallback(
    (
      newWorkspace: Workspace,
      prevApps: AppModel[],
      previousVariables: { [key: string]: string },
    ): { updatedApps: AppModel[]; removedNames: Set<string>; renames: Map<string, string> } => {
      const updatedApps: AppModel[] = [];
      const newVariables = newWorkspace.variables ?? {};
      const newApps = newWorkspace.apps || [];
      const newConfigByName = new Map(newApps.map((a) => [a.name, a]));
      const prevByName = new Map(prevApps.map((p) => [p.configuration.name, p]));

      const orphans = prevApps.filter((p) => !newConfigByName.has(p.configuration.name));

      // An orphan and a newcomer describing the same server are that app renamed, so the
      // compiled app is remapped rather than recompiled. It is the same rule the scripts
      // are followed by, asked here of what is compiled rather than of the file.
      const renameMap = new Map<string, AppModel>(); // newName -> oldApp
      for (const [oldName, newName] of detectAppRenames(
        prevApps.map((p) => p.configuration),
        newApps,
        previousVariables,
        newVariables,
      )) {
        const orphan = prevByName.get(oldName);
        if (!orphan) continue;
        renameMap.set(newName, orphan);
        const idx = orphans.indexOf(orphan);
        if (idx !== -1) orphans.splice(idx, 1);
      }

      for (const newConfig of newApps) {
        const existingApp = prevByName.get(newConfig.name);
        const renamedFrom = renameMap.get(newConfig.name);

        if (renamedFrom) {
          disposeBuffersForApp(renamedFrom.configuration.name);
          const renamedApp = applyAppRename(renamedFrom, newConfig);
          createBuffersForApp(renamedApp);
          updatedApps.push(renamedApp);
          continue;
        }

        if (!existingApp) {
          updatedApps.push(createPendingApp(newConfig));
          continue;
        }

        if (appNeedsRecompile(existingApp.configuration, newConfig) || appReferencesChangedVariable(newConfig, previousVariables, newVariables)) {
          disposeBuffersForApp(existingApp.configuration.name);
          updatedApps.push(createPendingApp(newConfig));
        } else {
          updateAppRef(existingApp.appRef, newConfig);
          updatedApps.push({ ...existingApp, configuration: newConfig });
        }
      }

      const removedNames = new Set(orphans.map((p) => p.configuration.name));
      for (const orphan of orphans) {
        disposeBuffersForApp(orphan.configuration.name);
      }

      const renames = new Map([...renameMap].map(([newName, oldApp]) => [oldApp.configuration.name, newName]));
      return { updatedApps, removedNames, renames };
    },
    [disposeBuffersForApp, createBuffersForApp],
  );

  // rewriteScripts runs every open buffer and every file on disk through remap, which is
  // how a rename is followed into scripts nobody has open.
  const rewriteScripts = useCallback(
    async (remap: (code: string) => string, filedAs: (script: Script) => Script = (script) => script) => {
      const openScripts = new Set<string>();
      for (const view of viewsRef.current) {
        if (view.type !== "draft" && view.type !== "script") continue;
        if (view.type === "script") openScripts.add(view.script.path);
        const value = view.buffer.getValue();
        const next = remap(value);
        if (next === value) continue;
        // The disk write is made here rather than left to the debounce.
        suppressScriptSave.current.add(view.id);
        view.buffer.setValue(next);
        suppressScriptSave.current.delete(view.id);
        if (view.type === "script" && canWriteFiles) {
          await writeScriptFile(view.script, next).catch((err) => showFileError(`Save failed: ${rpcErrorMessage(err)}`));
        }
      }

      if (!canWriteFiles) return;
      for (const script of scriptsRef.current ?? []) {
        if (openScripts.has(script.path)) continue;
        const filed = filedAs(script);
        try {
          const file = await readScriptFile(filed);
          if (!file) continue;
          const next = remap(file.content);
          if (next === file.content) continue;
          await writeScriptFile(filed, next);
        } catch (err) {
          showFileError(`Save failed: ${rpcErrorMessage(err)}`);
        }
      }
    },
    [canWriteFiles, showFileError],
  );

  /**
   * Follow an app's rename into the scripts. An app is addressed by its name, so a
   * rename leaves every import of it naming nothing — the whole of what a script had to
   * say about that app was the name. So the drafts, the open buffers and the files on
   * disk are rewritten to the new one. Only a rename is followed: a deleted app
   * leaves nothing to rewrite to. A file the workspace won't let us write is left as it
   * is, red and correctable.
   */
  const followAppRenames = useCallback(
    async (renames: Map<string, string>) => {
      const remap = (code: string) => {
        let next = code;
        for (const [oldName, newName] of renames) next = remapEditorCode(next, oldName, newName);
        return next;
      };

      // Nothing here is work: the code, the generated form it is compared against and the
      // qualifier all move together, so a browsing buffer stays untouched and unswept and
      // the pile does not reorder under the cursor.
      applyDrafts((list) =>
        list.map((draft) => {
          const code = remap(draft.code);
          const generatedCode = remap(draft.generatedCode);
          const originAppName = draft.originAppName === undefined ? undefined : (renames.get(draft.originAppName) ?? draft.originAppName);
          if (code === draft.code && generatedCode === draft.generatedCode && originAppName === draft.originAppName) return draft;
          return { ...draft, code, generatedCode, originAppName };
        }),
      );

      await rewriteScripts(remap);
    },
    [applyDrafts, applyViews, rewriteScripts],
  );

  const applyWorkspace = useCallback(
    (newWorkspace: Workspace) => {
      const previousWorkspace = workspaceRef.current;
      const previousVariables = previousWorkspace?.variables ?? {};
      const previousApps = previousWorkspace?.apps ?? [];
      const newApps = newWorkspace.apps ?? [];
      // Read off the file rather than off what is compiled, so the answer is the same
      // whichever of the two the write reaches first.
      const renames = detectAppRenames(previousApps, newApps, previousVariables, newWorkspace.variables ?? {});
      setWorkspace(newWorkspace);

      // The app is open on the server under the name it had, and the name is the whole
      // of how a call finds it - so a rename the server has not been told about is an
      // app every call is refused by until something recompiles it. Sent from here
      // rather than from the effect below, which waits for a render: the surface is
      // remapped rather than recompiled, so nothing else is going to reopen the app.
      for (const [oldName, newName] of renames) {
        void getApiClient()
          .renameApp({ oldName, newName })
          .response.catch((err) => console.error(`Failed to rename the open app ${oldName} to ${newName}: ${rpcErrorMessage(err)}`));
      }

      const synced = syncAppsFromWorkspace(newWorkspace, appStore.getSnapshot(), previousVariables);
      // A renamed app keeps its stored manifest under its new name; a removed one has no
      // next session to open in.
      for (const [oldName, newName] of synced.renames) moveManifest(oldName, newName);
      forgetManifests([...synced.removedNames]);
      appStore.replace(synced.updatedApps, synced.renames);

      // Handed to an effect rather than done here: following a rename writes files, and
      // this runs inside the watch stream's callback.
      if (renames.size > 0) setAppsMoved(renames);
      applyViews((views) => followApps(views, renames, new Set(newApps.map((app) => app.name))));
      followPlaces((place) => (place.type === "app" ? { ...place, appName: renames.get(place.appName) ?? place.appName } : place));
    },
    [syncAppsFromWorkspace, applyViews, followPlaces],
  );

  useEffect(() => {
    if (!appsMoved) return;
    setAppsMoved(undefined);
    void followAppRenames(appsMoved);
  }, [appsMoved, followAppRenames]);

  useEffect(() => {
    if (workspaceRef.current) {
      applyWorkspace(workspaceRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewApps]);

  useEffect(() => {
    setShortcutOverrides(effectiveShortcuts(workspace?.shortcuts, settings.shortcuts));
  }, [workspace?.shortcuts, settings.shortcuts]);

  // What a script reads as kaja.variables. The desktop's UI runs inside the app's own
  // process, so a resolved value is one it already holds. On the web it is the
  // workspace's own text, with what this browser keeps for it.
  const readResolvedVariables = useCallback((variables: { [key: string]: string }) => {
    if (!hostRef.current) return;
    if (!isWailsEnvironment()) {
      const kept = storedValues();
      const resolved = { ...variables };
      for (const [name, value] of Object.entries(variables)) {
        if (variableKind(value) === "stored" && kept[name] !== undefined) resolved[name] = kept[name];
      }
      hostRef.current.variables = resolved;
      return;
    }
    desktop()
      .then((app) => app.ResolvedVariables())
      .then((resolved) => {
        // A Go map reaches TypeScript with optional values, because a JSON object may
        // omit any key. What Go sent has a value for every key it carried.
        if (hostRef.current) hostRef.current.variables = resolved as Record<string, string>;
      })
      .catch((error) => console.error("Failed to read the resolved variables", error));
  }, []);

  useEffect(() => {
    const variables = workspace?.variables ?? {};
    setVariables(variables);
    registerKajaModule(Object.keys(variables));
    readResolvedVariables(variables);
  }, [workspace?.variables, readResolvedVariables]);

  useEffect(() => onBrowserValuesChanged(() => readResolvedVariables(workspaceRef.current?.variables ?? {})), [readResolvedVariables]);

  /**
   * What a stored value moving has to say for itself. The value lives on this machine
   * rather than in kaja.json, so the file is unchanged by the write and nothing reading
   * it can tell that ${NAME} now expands to something else: the apps that expanded it
   * when they were opened go on sending the value it replaced until something opens
   * them again, and the resolved values a script reads are the ones read last time. So
   * the write says so — the same thing a workspace write says when the name's own
   * text moves. An app naming it in a header alone is left alone, a header being
   * expanded per call.
   */
  const applyStoredValue = useCallback(
    (name: string) => {
      readResolvedVariables(workspaceRef.current?.variables ?? {});
      const names = new Set([name]);
      appStore.update((apps) =>
        apps.map((app) => (appReferencesVariable(app.configuration, names) ? { ...app, compilation: { status: "pending" as const, warnings: 0 } } : app)),
      );
    },
    [readResolvedVariables],
  );

  const handleWorkspaceFileChange = useCallback(
    (response: GetWorkspaceResponse) => {
      // The stream says where it stands when it opens, which is usually where this
      // window already is.
      if (!isNewGeneration(generationRef.current, response.generation)) return;
      generationRef.current = response.generation;
      setVariableStatus(response.variableStatus);
      setSignIns(response.signIns);
      if (response.workspace) {
        applyWorkspace(response.workspace);
      }
    },
    [applyWorkspace],
  );

  useWorkspaceChanges(handleWorkspaceFileChange);

  useEffect(() => {
    setValueCompletionApps(apps);
  }, [apps]);

  // What a `kaja.run` can reach: offered inside the quotes, and marked where a name
  // reaches nothing. Undefined until the folder has been listed, so a window reading it
  // says nothing rather than saying every destination is broken.
  useEffect(() => {
    // The listing is what says which scripts exist, so it is told first: the marking
    // right after it is also what asks for the parameters of the ones on screen.
    setScriptListing(scripts);
    setRunDestinations(scripts && runDestinations(scripts));
  }, [scripts]);

  // The window's zoom is the webview's own, so it is the process behind it that is asked
  // for it. What is said here is what the layout measures against it: the room the band
  // leaves the macOS window buttons, which the zoom never scales.
  useEffect(() => {
    const wanted = clampZoom(zoom);
    declareZoom(wanted);
    if (isWailsEnvironment()) {
      emitWailsEvent("zoom:changed", wanted / 100);
    }
  }, [zoom]);

  useEffect(() => {
    document.body.style.backgroundColor = surfaceColor(colorMode);
    // The class goes on <html> so Base UI portals (rendered into <body>) are themed too.
    document.documentElement.classList.toggle("dark", colorMode === "night");
    if (isWailsEnvironment()) {
      setWindowBackground(chromeColor(colorMode));
      emitWailsEvent("appearance:changed", colorMode);
    }
  }, [colorMode]);

  // Read from the list, not the view: running or appending re-derives the title
  // without the view itself changing.
  useEffect(() => {
    const current = views[0];
    let title = "Kaja";
    if (current?.type === "draft") {
      title = `${viewIdentity(current, drafts).name} - Kaja`;
    } else if (current?.type === "script") {
      title = `${current.script.name} - Kaja`;
    }
    document.title = title;
    if (isWailsEnvironment()) {
      setWindowTitle(title);
    }
  }, [views, drafts]);

  const refreshScripts = useCallback(() => {
    listScriptFiles()
      .then((list) => {
        setScripts(sortScripts(list));
        applyViews((views) => withoutMissingScripts(views, restoredViewIds.current, list));
      })
      .catch((err) => {
        console.error("Failed to list scripts", err);
        setScripts([]);
      });
    // A folder holding nothing has no file to be inferred from, so folders are listed of their own.
    listScriptFolders()
      .then((list) => setScriptFolders(list))
      .catch(() => setScriptFolders([]));
  }, [applyViews]);

  useEffect(() => {
    refreshScripts();
  }, [refreshScripts]);

  const goRef = useRef<(direction: "back" | "forward") => Promise<void>>(async () => {});
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcut(e, "toggleSidebar")) {
        e.preventDefault();
        setSidebarCollapsed((collapsed) => !collapsed);
        return;
      }
      if (matchesShortcut(e, "showApps")) {
        e.preventDefault();
        showSidebarTab("apps");
        return;
      }
      if (matchesShortcut(e, "showScripts")) {
        e.preventDefault();
        showSidebarTab("scripts");
        return;
      }
      if (matchesShortcut(e, "finder")) {
        e.preventDefault();
        setFinder("previous");
        return;
      }
      if (matchesShortcut(e, "goBack") || matchesShortcut(e, "goForward")) {
        e.preventDefault();
        void goRef.current(matchesShortcut(e, "goBack") ? "back" : "forward");
        return;
      }
      if (matchesShortcut(e, "newDraft")) {
        e.preventDefault();
        onNewDraftRef.current();
        return;
      }
      if (matchesShortcut(e, "saveAsFile")) {
        e.preventDefault();
        onRequestSaveRef.current();
        return;
      }
      // A browser zooms itself on these keys, and better: taking them there would be
      // kaja doing the same thing worse and in one window's own way. The window has no
      // address bar to hold that control, so this is where it states it — on the desktop
      // kaja ships, which is the one whose webview can be asked to zoom (zoom.ts).
      const gesture = isDesktopMac ? zoomGesture(e) : undefined;
      if (gesture) {
        e.preventDefault();
        setZoom((current) => zoomAfter(current, gesture));
        return;
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isDesktopMac]);

  useEffect(() => {
    const handler = () => {
      // Flush any pending debounced script auto-saves before the page goes away.
      for (const view of viewsRef.current) {
        if (view.type === "script" && scriptSaveTimers.current.has(view.id)) {
          clearTimeout(scriptSaveTimers.current.get(view.id)!);
          writeScriptFile(view.script, view.buffer.getValue()).catch(() => {});
        }
      }
      scriptSaveTimers.current.clear();
      persistViews();
      flushDeferredSaves();
      flushPersistedWrites();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [persistViews]);

  // What the window has loaded, once: the workspace, then the apps - each on the
  // surface its stored manifest describes where that still fits, so scripts resolve
  // before the server has answered, and pending otherwise.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const response = await loadWorkspace();
      if (cancelled) return;
      if (response.workspace) setWorkspace(response.workspace);
      setVariableStatus(response.variableStatus);
      setSignIns(response.signIns);
      if (response.runtime) setRuntime(response.runtime);
      generationRef.current = response.generation;
      setWorkspaceLoaded(true);
      const configured = response.workspace?.apps ?? [];
      if (configured.length === 0) return;
      const stored = await readStoredManifests(configured.map((app) => app.name));
      if (cancelled) return;
      appStore.open(configured, stored);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The buffers behind an app's modules, written once per surface it lands on:
  // keyed on the sources' identity, so a compile that ended on the manifest the window
  // already holds moves nothing here, and a log line never reaches it.
  const writtenSourcesRef = useRef(new Map<string, Sources>());
  useEffect(() => {
    const seen = new Set<string>();
    for (const app of apps) {
      const name = app.configuration.name;
      seen.add(name);
      if (writtenSourcesRef.current.get(name) === app.sources) continue;
      writtenSourcesRef.current.set(name, app.sources);
      if (app.sources.length > 0) createBuffersForApp(app);
    }
    for (const name of [...writtenSourcesRef.current.keys()]) {
      if (!seen.has(name)) writtenSourcesRef.current.delete(name);
    }
  }, [apps, createBuffersForApp]);

  const showCall = useCallback(
    (code: string, originAppName: string | undefined) => {
      const now = Date.now();
      const current = viewsRef.current[0];
      const currentDraft = current?.type === "draft" ? draftsRef.current.find((s) => s.id === current.draftId) : undefined;

      // Decided before the takeover below, which would otherwise be what made the duplicate.
      const held = findUntouched(draftsRef.current, code, originAppName);
      if (held) {
        updateDraft(held.id, (draft) => reopen(draft, now));
        applyViews((views) => showDraft(views, held));
        return;
      }

      const spare = currentDraft && isUntouched(currentDraft) ? currentDraft : findSpare(draftsRef.current);
      if (spare) {
        const taken = takeOver(spare, code, originAppName, now);
        const view = viewsRef.current.find((candidate) => candidate.type === "draft" && candidate.draftId === spare.id);
        if (view?.type === "draft") view.buffer.setValue(code);
        updateDraft(spare.id, () => taken);
        applyViews((views) => showDraft(views, taken));
        return;
      }

      const draft = createDraft(code, originAppName, now);
      applyDrafts((list) => [draft, ...list]);
      applyViews((views) => showDraft(views, draft));
    },
    [applyDrafts, applyViews, updateDraft],
  );

  const onMethodSelect = useCallback(
    async (method: Method, service: Service, app: AppModel, mode: "go" | "append" = "go") => {
      // Formatted before it goes anywhere, since generated code is the one text that is.
      const code = await formatTypeScript(generateMethodEditorCode(app, service, method));
      const originAppName = app.configuration.name;
      recordUse(methodUse(originAppName, service, method));
      const now = Date.now();
      const current = viewsRef.current[0];
      const currentDraft = current?.type === "draft" ? draftsRef.current.find((s) => s.id === current.draftId) : undefined;

      if (mode === "append" && current?.type === "draft" && currentDraft) {
        const merged = await formatTypeScript(appendCall(current.buffer.getValue(), code));
        current.buffer.setValue(merged);
        updateDraft(currentDraft.id, (draft) => withCode(draft, merged, now));
        return;
      }

      showCall(code, originAppName);
    },
    [showCall, updateDraft],
  );

  const onDraftSelect = useCallback(
    (draft: Draft) => {
      applyViews((views) => showDraft(views, draft));
    },
    [applyViews],
  );

  const discardDrafts = useCallback(
    (list: Draft[]) => {
      if (list.length === 0) return;
      const ids = new Set(list.map((draft) => draft.id));
      applyViews((views) => views.filter((view) => !(view.type === "draft" && ids.has(view.draftId))));
      applyDrafts((current) => current.filter((draft) => !ids.has(draft.id)));
      for (const draft of list) {
        consoles.dropFile(draft.id);
        dropStoredFile(draft.id);
      }
    },
    [applyDrafts, applyViews],
  );

  const discardDraftsRef = useRef(discardDrafts);
  discardDraftsRef.current = discardDrafts;

  const onDiscardDraft = useCallback((draft: Draft) => discardDrafts([draft]), [discardDrafts]);

  const onNewDraft = useCallback(() => {
    const draft = createDraft("", undefined, Date.now());
    applyDrafts((list) => [draft, ...list]);
    applyViews((views) => showDraft(views, draft));
  }, [applyDrafts, applyViews]);
  const onNewDraftRef = useRef(onNewDraft);
  onNewDraftRef.current = onNewDraft;

  /**
   * An agent's snippet runs in the draft that agent already ran the same call in, and
   * in a new one otherwise. It is found by what the draft is already labelled with, so
   * there is nothing beside the list to keep in step with it.
   */
  const agentDraft = useCallback(
    (code: string, agentName: string): Draft => {
      const now = Date.now();
      const held = findAgentDraft(draftsRef.current, agentName, code);
      const draft = { ...markRun(held ?? createDraft(code, undefined, now), code, now), agentName };
      applyDrafts((list) => (held ? list.map((candidate) => (candidate.id === draft.id ? draft : candidate)) : [draft, ...list]));
      const view = viewsRef.current.find((candidate) => candidate.type === "draft" && candidate.draftId === draft.id);
      if (view?.type === "draft" && view.buffer.getValue() !== code) view.buffer.setValue(code);
      const running = consoles.flagSets().running;
      discardDraftsRef.current(agentOverflow(draftsRef.current, agentName).filter((candidate) => !running.has(candidate.id)));
      return draft;
    },
    [applyDrafts],
  );
  const agentDraftRef = useRef(agentDraft);
  agentDraftRef.current = agentDraft;

  // Only an exact copy is the same document: a script the agent wrote differently
  // from what it ran is a new one, and the buffer stays where it is.
  const consumeAgentDraft = useCallback(
    (script: Script, content: string) => {
      const draft = draftsRef.current.find((candidate) => isAgentDraft(candidate) && candidate.code === content);
      if (!draft) return;
      const id = draft.id;
      const shown = viewsRef.current.find((view) => view.type === "draft" && view.draftId === id);
      applyViews((views) => (shown ? dropView(showScript(views, script, content), shown.id) : views));
      applyDrafts((list) => list.filter((candidate) => candidate.id !== id));
      followPlaces((place) => (place.type === "draft" && place.draftId === id ? { type: "script", script } : place));
      consoles.renameFile(id, script.path);
      renameStoredFile(id, script.path);
      moveRunInput(id, script.path);
    },
    [applyDrafts, applyViews, followPlaces],
  );

  /**
   * Opening the agent's draft puts the editor in follow mode: the agent rewrites the
   * buffer between runs. Take over copies it into a draft of your own.
   */
  const agentViewName = useCallback(
    (draftId: string) => draftsRef.current.find((draft) => draft.id === draftId && isAgentDraft(draft))?.agentName,
    // The list is read through the ref, so this only has to re-run when it moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drafts],
  );

  const onTakeOverAgentDraft = useCallback(
    (draftId: string) => {
      const held = draftsRef.current.find((draft) => draft.id === draftId);
      if (!held) return;
      const now = Date.now();
      // A copy of the code and nothing of the attribution: it is yours from here.
      const mine = { ...createDraft(held.code, held.originAppName, now), title: held.title, generatedCode: "", ran: false };
      applyDrafts((list) => [mine, ...list]);
      applyViews((views) => showDraft(views, mine));
    },
    [applyDrafts, applyViews],
  );

  const onScriptSelect = useCallback(
    async (script: Script) => {
      try {
        const file = await readScriptFile(script);
        if (!file) return;
        applyViews((views) => showScript(views, file.script, file.content));
      } catch (err) {
        showFileError(`Open failed: ${rpcErrorMessage(err)}`);
      }
    },
    [applyViews, showFileError],
  );

  const onCopyScriptLink = useCallback(
    async (script: Script) => {
      try {
        const open = viewsRef.current.find((view) => view.type === "script" && view.script.path === script.path);
        const content = open?.type === "script" ? open.buffer.getValue() : (await readScriptFile(script))?.content;
        setLinkSheet({ script, parameters: (content ? scriptFacts(content)?.parameters.keys : undefined) ?? [] });
      } catch (err) {
        showFileError(`Copy deeplink failed: ${rpcErrorMessage(err)}`);
      }
    },
    [showFileError],
  );

  // The script a deeplink names, or the news that there isn't one. A destination is a
  // name on both doors — a link that arrived and a cell that was clicked — so it is
  // resolved in one place and by the link grammar's own rule.
  const findLinkedScript = useCallback(
    (named: string): Script | undefined => {
      const script = (scriptsRef.current ?? []).find((candidate) => isLinkedScript(scriptName(candidate), named));
      if (!script) showFileError(noSuchScript(named));
      return script;
    },
    [showFileError],
  );

  /**
   * A link that adds an app opens the New app form prefilled with what the link carries,
   * which is what an agent that could not finish adding one on its own asks a person to
   * do. The form is the same one the New button opens; the link only fills it in, and
   * says who is waiting to hear how it went.
   */
  const openAddAppLink = useCallback(
    (link: AddAppLink) => {
      const refuse = (error: string) => {
        showFileError(error);
        if (link.request) agentSession.reportAppForm(link.request, { saved: false });
      };
      if (!runtime.canUpdateWorkspace) {
        refuse("This workspace is read-only, so an app can't be added here.");
        return;
      }
      if (!getAppType(link.type)) {
        refuse(`Kaja has no "${link.type}" app type.`);
        return;
      }
      // The form this one replaces had an agent of its own waiting on it.
      const replaced = viewsRef.current.find((view) => view.type === "appForm" && view.mode === "create" && view.editingAppName === link.name);
      if (replaced?.type === "appForm" && replaced.agentRequest && replaced.agentRequest !== link.request) {
        agentSession.reportAppForm(replaced.agentRequest, { saved: false });
      }
      const parameters = Object.fromEntries(Object.entries(link.parameters).map(([key, value]) => [parameterKey(key), value]));
      applyViews((views) => showAppForm(views, "create", buildApp(link.name, link.type, parameters, link.headers), link.request, link.notes));
    },
    [applyViews, runtime.canUpdateWorkspace, showFileError],
  );

  const openLink = useCallback(
    (text: string) => {
      const parsed = parseLink(text);
      if (!parsed.ok) {
        showFileError(parsed.error);
        return;
      }
      if (parsed.link.kind === "add-app") {
        openAddAppLink(parsed.link);
        return;
      }
      const script = findLinkedScript(parsed.link.script);
      if (!script) return;
      // Open it first, so the question is asked over the script it is about.
      void onScriptSelect(script);
      setLinkPrompt({ script, input: parsed.link.input });
    },
    [findLinkedScript, onScriptSelect, openAddAppLink, showFileError],
  );

  const openLinkRef = useRef(openLink);
  openLinkRef.current = openLink;

  /**
   * Run a script a name reached: a deeplink the sheet confirmed, or a table cell that
   * was clicked. The run lands in that script's console, and `screen` is the one thing
   * the two doors disagree about.
   */
  const runLinkedScript = useCallback(
    async (script: Script, input: { [key: string]: string }, options: { open?: boolean; screen?: RunPresentation["screen"]; fullScreen?: boolean } = {}) => {
      try {
        const file = await readScriptFile(script);
        if (!file) return;
        // Opened from here rather than before the read, so the console is handed the
        // file and the run it is about in one paint: a size crossing with them is then
        // never a frame of the window it was carried from.
        if (options.open) applyViews((views) => showScript(views, file.script, file.content));
        rememberRunInput(file.script.path, input);
        const controller = new AbortController();
        const { run, kaja } = beginRun(file.script.name, file.script.path, controller, { input });
        if (options.screen) setPresent({ runId: run.id, screen: options.screen, fullScreen: options.fullScreen });
        runScript(file.content, kaja, apps, reportScriptError(run), controller.signal)
          .then(() => kaja.settleTables())
          .finally(() => markSettled(run.id));
      } catch (err) {
        showFileError(`Run failed: ${rpcErrorMessage(err)}`);
      }
    },
    [apps, applyViews, showFileError, reportScriptError, beginRun, markSettled],
  );

  /**
   * A table cell naming another script, clicked. The same door a deeplink goes
   * through, minus the sheet and minus the screen: that one asks first because what is
   * on the other side of a link may not be a person, and it presents because nothing
   * about the window said a run was coming. A click is a person, in a window they are
   * already reading at a size of their own, so the run goes on being read at it.
   *
   * It is presented whatever that size is. A run arriving takes the console, but the
   * console can only tell one from a file being handed over when the file is the one
   * it was already on — and a cell click is both at once, so a second click sat behind
   * the run the first one left on screen.
   */
  const onRunScriptCell = useCallback(
    (run: CellRun, fullScreen: boolean) => {
      const script = (scriptsRef.current ?? []).find((candidate) => isLinkedScript(scriptName(candidate), run.script));
      if (script) {
        void runLinkedScript(script, run.input ?? {}, { open: true, screen: "keep", fullScreen });
        return;
      }
      showFileError(noSuchScript(run.script));
    },
    [runLinkedScript, showFileError],
  );

  useEffect(() => {
    if (!isWailsEnvironment()) return;
    return onWailsEvent<string>("link:open", (link) => openLinkRef.current(link));
  }, []);

  const linksReadyRef = useRef(false);

  // The link is the page load, or a change of fragment — both the same door. The
  // fragment is cleared once handed over; `replaceState` fires no `hashchange`, so
  // clearing can't come back around as a second arrival.
  const takeLinkFromLocation = useCallback(() => {
    if (!linksReadyRef.current || !hasKajaLink(window.location.href)) return;
    const href = window.location.href;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    openLinkRef.current(href);
  }, []);

  useEffect(() => {
    if (isWailsEnvironment()) return;
    const onHashChange = () => takeLinkFromLocation();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [takeLinkFromLocation]);

  // The desktop buffers a link that arrived before the UI was listening and flushes
  // on this signal; the web reads its own URL at the same moment.
  useEffect(() => {
    if (linksReadyRef.current || scripts === undefined) return;
    linksReadyRef.current = true;
    if (isWailsEnvironment()) emitWailsEvent("link:ready");
    else takeLinkFromLocation();
  }, [scripts, takeLinkFromLocation]);

  useEffect(() => {
    if (!canWriteFiles) return;
    const unsubscribes: (() => void)[] = [];
    for (const view of views) {
      if (view.type !== "script") continue;
      const { id, buffer, script } = view;
      unsubscribes.push(
        buffer.onDidChange(() => {
          if (suppressScriptSave.current.has(id)) return;
          const existing = scriptSaveTimers.current.get(id);
          if (existing) clearTimeout(existing);
          scriptSaveTimers.current.set(
            id,
            setTimeout(() => {
              scriptSaveTimers.current.delete(id);
              const content = buffer.getValue();
              // A parameter added to this script is one its callers may name, so what was
              // written is what the editor checks the next `kaja.run` against.
              setScriptSource(scriptName(script), content);
              writeScriptFile(script, content).catch((err) => showFileError(`Save failed: ${rpcErrorMessage(err)}`));
            }, 500),
          );
        }),
      );
    }
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }, [canWriteFiles, views, showFileError]);

  // Disk is a script view's source of truth, and the persisted view-state cache can
  // go stale while the app is closed (an MCP write, an external editor, another
  // window), so re-read each restored script view on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let reconciled = false;
      for (const view of viewsRef.current) {
        if (view.type !== "script") continue;
        try {
          const file = await readScriptFile(view.script);
          if (cancelled || !file || view.buffer.getValue() === file.content) continue;
          // Suppress the auto-save this edit would trigger — the content is disk's.
          suppressScriptSave.current.add(view.id);
          view.buffer.setValue(file.content);
          suppressScriptSave.current.delete(view.id);
          reconciled = true;
        } catch {
          // File missing or unreadable (e.g. deleted while closed); keep the
          // restored buffer rather than dropping the user's view.
        }
      }
      if (!cancelled && reconciled) persistViews();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastFolderRef = useRef<string>(getPersistedValue<string>("lastScriptFolder") ?? "");
  const openNameSheet = useCallback((sheet: NameSheet) => {
    setNameSheetError(undefined);
    setNameSheet(sheet);
  }, []);

  const takenNames = useCallback((folder: string) => (scriptsRef.current ?? []).filter((script) => script.folder === folder).map((script) => script.name), []);

  const onRequestSave = useCallback(() => {
    if (!canWriteFiles) return;
    const view = viewsRef.current[0];
    if (view?.type !== "draft") return;
    openNameSheet({
      name: proposeFileName(viewIdentity(view, draftsRef.current).name, takenNames("")),
      folder: lastFolderRef.current,
      content: view.buffer.getValue(),
      draftId: view.draftId,
    });
  }, [canWriteFiles, openNameSheet, takenNames]);

  const onSaveDraftAsFile = useCallback(
    (draft: Draft, folder?: string) =>
      openNameSheet({
        name: proposeFileName(draft.title, takenNames(folder ?? "")),
        folder: folder ?? lastFolderRef.current,
        content: draft.code,
        draftId: draft.id,
      }),
    [openNameSheet, takenNames],
  );

  const onDiscardAllDrafts = useCallback(() => {
    discardDrafts(draftsRef.current);
  }, [discardDrafts]);

  const onRequestSaveRef = useRef(onRequestSave);
  onRequestSaveRef.current = onRequestSave;

  useEffect(() => {
    if (!isWailsEnvironment()) return;
    const unsubscribe = [onWailsEvent("menu:newScript", () => onNewDraftRef.current()), onWailsEvent("menu:newApp", () => onNewAppClickRef.current())];
    return () => unsubscribe.forEach((off) => off());
  }, []);

  useEffect(() => {
    if (!isWailsEnvironment()) return;
    let cancelled = false;
    const read = () =>
      desktop()
        .then((app) => app.Workspaces())
        .then((info) => {
          if (!cancelled) setWorkspaces(info);
        })
        .catch((err) => console.error(`Failed to read the workspaces: ${rpcErrorMessage(err)}`));
    void read();
    const off = onWailsEvent("workspace:changed", () => void read());
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const onOpenWorkspace = useCallback((dir: string) => emitWailsEvent("workspace:open", dir), []);
  const onChooseWorkspace = useCallback(() => emitWailsEvent("workspace:choose"), []);
  const onRevealWorkspace = useCallback(() => {
    const dir = workspaces?.current.dir;
    if (!dir) return;
    desktop()
      .then((app) => app.ShowFileInFinder(`${dir}/kaja.json`))
      .catch(() => {});
  }, [workspaces]);
  const workspaceControl = useMemo<WorkspaceControl | undefined>(
    () =>
      workspaces
        ? {
            current: workspaces.current,
            known: workspaces.known,
            onOpen: onOpenWorkspace,
            onChoose: onChooseWorkspace,
            onReveal: canReveal ? onRevealWorkspace : undefined,
          }
        : undefined,
    [workspaces, onOpenWorkspace, onChooseWorkspace, onRevealWorkspace, canReveal],
  );

  // The desktop's token is the process's, persisted so the connection command stays
  // valid; taking it is how this window attaches to the session that command reaches.
  useEffect(() => {
    if (!isWailsEnvironment()) return;
    const request = ++mcpRequestRef.current;
    desktop()
      .then((app) => app.MCPServerInfo())
      .then((info) => {
        if (mcpRequestRef.current !== request) return;
        setMcpInfo(info);
        if ((info.enabled || info.intents) && info.token) agentSession.adopt(info.token);
        else agentSession.releaseHost();
      })
      .catch((err) => {
        if (mcpRequestRef.current === request) showFileError(`MCP server: ${rpcErrorMessage(err)}`);
      });
  }, [showFileError]);

  // The catalog follows the apps, not the compiler: a change that compiles nothing —
  // deleting an app, above all the last one — must still be reflected.
  useEffect(() => {
    const variableNames = Object.keys(workspace?.variables ?? {});
    agentSession.setCatalog(() => JSON.stringify(buildMcpCatalog(apps, variableNames)));
  }, [apps, workspace?.variables]);

  // The source always arrives with the run: whichever process holds the disk reads the
  // file itself, and the window is only ever handed what to run and where it lands.
  const runForAgent = useCallback(async ({ path, code, client, controller, progress }: AgentRun): Promise<McpRunReport> => {
    // Started before the run and read after it: type-checking is the editor worker's
    // job, so it costs the run no time. Nothing here waits on it to decide anything —
    // a type error is reported, not refused, exactly as pressing Run in the window
    // leaves one to the person who wrote it.
    const checking = checkScript(code, runDestinations(scriptsRef.current ?? []));

    const draft = path ? undefined : agentDraftRef.current(code, client || "Agent");
    const fileId = path || draft?.id;
    const collect: RunCollector = { calls: [], blocks: new Map<string, Block>() };
    progress?.(() => collect.calls.length);
    const report = () => ({ methodCalls: collect.calls.map(toMethodCallLog), blocks: [...collect.blocks.values()].map(toBlockLog) });
    let result: McpRunReport;
    // The agent's controller is the run's, so an agent giving up on the answer and
    // Stop in the window are the same abort — and a run nothing is waiting for is not
    // left holding what it opened.
    const { run, kaja } = beginRunRef.current(path ? path.split("/").pop()! : (draft?.title ?? "Agent script"), fileId, controller, {
      origin: "agent",
      collect,
    });
    // On a phone the only agent is Siri, which opened the window for this run, so the
    // run is presented the way a deeplink's is rather than left behind whatever was open.
    if (isIOSApp()) {
      const script = path ? (scriptsRef.current ?? []).find((candidate) => candidate.path === path) : undefined;
      if (script) applyViews((views) => showScript(views, script, code));
      else if (draft) applyViews((views) => showDraft(views, draft));
      if (script || draft) setPresent({ runId: run.id, screen: "take" });
    }
    // Aborting the signal is not enough to end a run: a script sleeping between two
    // calls never looks at it. So the abort is what Stop is, on this run alone.
    const stop = () => stopRunRef.current(run.id);
    controller.signal.addEventListener("abort", stop);
    try {
      const captured = await runScriptCaptured(code, kaja, appsRef.current, controller.signal);
      await kaja.settleTables();
      result = { ...captured, ...report() };
    } catch (err) {
      result = { console: [], error: rpcErrorMessage(err), ...report() };
    } finally {
      controller.signal.removeEventListener("abort", stop);
      markSettledRef.current(run.id);
    }
    return { ...result, diagnostics: await checking };
  }, []);
  const runForAgentRef = useRef(runForAgent);
  runForAgentRef.current = runForAgent;

  const onAgentScriptsRef = useRef<(change: AgentScriptChange) => void>(() => {});

  // One offer, both builds: the desktop's window attaches over the mux it fetches its
  // calls on, a browser's over the one the server answers on.
  useEffect(() => {
    let timer: number | undefined;
    agentSession.start(
      (run) => runForAgentRef.current(run),
      (active) => {
        window.clearTimeout(timer);
        setMcpActive(active);
      },
      (change) => onAgentScriptsRef.current(change),
      (link) => {
        // The agent's user is looking at their terminal, not at Kaja.
        if (isWailsEnvironment()) emitWailsEvent("window:front");
        openLinkRef.current(link);
      },
    );
    return () => window.clearTimeout(timer);
  }, []);

  /**
   * A renamed script, followed into every `kaja.run` that named it — each draft, each
   * open buffer and each file on disk, the rule a renamed app is already followed under
   * (followAppRenames). A destination is the script's name and nothing else, so a rename
   * is the one edit that leaves a cell pointing at nothing, and the window is the one
   * place that knows both names.
   *
   * A deeplink outside Kaja is what the address is meant to outlive, which is why it
   * carries no extension and is not followed. A cell inside the workspace can be.
   */
  const followRenamesOnce = useCallback(
    async (renames: Map<string, string>) => {
      const names = (scriptsRef.current ?? []).map(scriptName);
      const remap = (code: string) => remapRunReferences(code, renames, names);

      // Nothing here is work: the code and the generated form it is compared against move
      // together, so a browsing buffer stays untouched, unswept and takeable over.
      applyDrafts((list) =>
        list.map((draft) => {
          const code = remap(draft.code);
          const generatedCode = remap(draft.generatedCode);
          if (code === draft.code && generatedCode === draft.generatedCode) return draft;
          return { ...draft, code, generatedCode };
        }),
      );

      // The listing has not caught up with the rename being followed — a state write is
      // not a read — so every file is opened under the name it is filed as now rather
      // than the one it was.
      await rewriteScripts(remap, (script) => {
        const moved = renames.get(scriptName(script));
        return moved === undefined ? script : { ...script, ...scriptNameParts(moved) };
      });
    },
    [applyDrafts, rewriteScripts],
  );

  // An agent moving a folder's scripts one at a time sends renames faster than a pass
  // reads the folder, so passes queue, and each reads the renames since the queue was
  // last empty off the live map: a file that moved under one pass is read by the next,
  // which still knows the rename it missed.
  const followingRenames = useRef({ renames: new Map<string, string>(), pending: 0, queue: Promise.resolve() });
  const followScriptRenames = useCallback(
    (renames: Map<string, string>) => {
      if (renames.size === 0) return Promise.resolve();
      const following = followingRenames.current;
      for (const [from, to] of renames) following.renames.set(from, to);
      following.pending++;
      const pass = following.queue
        .then(() => followRenamesOnce(following.renames))
        .finally(() => {
          if (--following.pending === 0) following.renames.clear();
        });
      following.queue = pass.catch(() => {});
      return pass;
    },
    [followRenamesOnce],
  );

  const applyScriptRename = useCallback(
    (oldPath: string, renamed: Script) => {
      setScripts((prev) => sortScripts((prev ?? []).map((script) => (script.path === oldPath ? renamed : script))));
      applyViews((views) => views.map((view) => (view.type === "script" && view.script.path === oldPath ? { ...view, script: renamed } : view)));
      followPlaces((place) => (place.type === "script" && place.script.path === oldPath ? { type: "script", script: renamed } : place));
      consoles.renameFile(oldPath, renamed.path);
      renameStoredFile(oldPath, renamed.path);
      moveRunInput(oldPath, renamed.path);
    },
    [applyViews, followPlaces],
  );

  const onConfirmNameSheet = useCallback(async () => {
    const sheet = nameSheet;
    if (!sheet) return;
    const name = sheet.name.trim();
    if (!name) {
      setNameSheetError("Enter a name.");
      return;
    }
    const folder = sheet.folder.trim().replace(/^\/+|\/+$/g, "");

    try {
      const script = await createScriptFile(name, folder, sheet.content ?? "");
      const content = sheet.content ?? "";
      setScripts((prev) => sortScripts([...(prev ?? []), script]));
      if (folder) setScriptFolders((prev) => (prev.includes(folder) ? prev : [...prev, folder].sort()));
      applyViews((views) => {
        const shown = showScript(views, script, content);
        const source = sheet.draftId && shown.find((view) => view.type === "draft" && view.draftId === sheet.draftId);
        return source ? dropView(shown, source.id) : shown;
      });
      if (sheet.draftId) {
        const id = sheet.draftId;
        applyDrafts((list) => list.filter((candidate) => candidate.id !== id));
        followPlaces((place) => (place.type === "draft" && place.draftId === id ? { type: "script", script } : place));
        consoles.renameFile(id, script.path);
        renameStoredFile(id, script.path);
        moveRunInput(id, script.path);
      }
      lastFolderRef.current = folder;
      setPersistedValue("lastScriptFolder", folder);
      setNameSheet(null);
      setNameSheetError(undefined);
    } catch (err) {
      setNameSheetError(rpcErrorMessage(err));
    }
  }, [nameSheet, applyDrafts, applyViews, followPlaces]);

  /**
   * A file's path is its name, so renaming and moving are the same write and the name
   * typed in the row has already been resolved to the folder it lands in.
   */
  const onRenameScript = useCallback(
    async (script: Script, name: string, folder: string) => {
      try {
        // Flush the pending auto-save to the current path, so the rename moves what is in
        // the buffer rather than what disk caught up to.
        const open = viewsRef.current.find((view) => view.type === "script" && view.script.path === script.path);
        if (open) flushScriptWrite(open);
        const renamed = await renameScriptFile(script, name, folder);
        applyScriptRename(script.path, renamed);
        if (folder) setScriptFolders((prev) => (prev.includes(folder) ? prev : [...prev, folder].sort()));
        await followScriptRenames(new Map([[scriptName(script), scriptName(renamed)]]));
      } catch (err) {
        showFileError(`Rename failed: ${rpcErrorMessage(err)}`);
      }
    },
    [applyScriptRename, followScriptRenames, flushScriptWrite, showFileError],
  );

  // Dropped on a folder row, so the destination is settled and there is nothing to type:
  // the file keeps its name and changes its place, which on disk is the one write a
  // rename is.
  const onMoveScript = useCallback(
    async (script: Script, folder: string) => {
      if (script.folder === folder) return;
      try {
        const open = viewsRef.current.find((view) => view.type === "script" && view.script.path === script.path);
        if (open) flushScriptWrite(open);
        const moved = await renameScriptFile(script, script.name, folder);
        applyScriptRename(script.path, moved);
        await followScriptRenames(new Map([[scriptName(script), scriptName(moved)]]));
      } catch (err) {
        showFileError(`Move failed: ${rpcErrorMessage(err)}`);
      }
    },
    [applyScriptRename, followScriptRenames, flushScriptWrite, showFileError],
  );

  const removeScriptFromUI = useCallback(
    (path: string) => {
      setScripts((prev) => (prev ?? []).filter((s) => s.path !== path));
      consoles.dropFile(path);
      dropStoredFile(path);
      applyViews((views) => {
        const shown = views.find((candidate) => candidate.type === "script" && candidate.script.path === path);
        if (!shown) return views;
        // Cancel the pending auto-save so dropping the view can't recreate the file that
        // was just deleted.
        const timer = scriptSaveTimers.current.get(shown.id);
        if (timer) {
          clearTimeout(timer);
          scriptSaveTimers.current.delete(shown.id);
        }
        return dropView(views, shown.id);
      });
    },
    [applyViews],
  );

  const onDeleteScript = useCallback(
    async (script: Script) => {
      try {
        await deleteScriptFile(script);
      } catch (err) {
        showFileError(`Delete failed: ${rpcErrorMessage(err)}`);
        return;
      }
      removeScriptFromUI(script.path);
    },
    [showFileError, removeScriptFromUI],
  );

  const onCreateFolder = useCallback(
    async (path: string) => {
      try {
        const created = await createScriptFolder(path);
        setScriptFolders((prev) => (prev.includes(created) ? prev : [...prev, created].sort()));
      } catch (err) {
        showFileError(`New folder failed: ${rpcErrorMessage(err)}`);
      }
    },
    [showFileError],
  );

  const applyFolderRename = useCallback(
    async (path: string, moved: string) => {
      setScriptFolders((prev) =>
        prev.map((folder) => (folder === path ? moved : folder.startsWith(path + "/") ? moved + folder.slice(path.length) : folder)).sort(),
      );
      // The whole folder moved at once, so the destinations are followed once rather
      // than per file: a script in the folder naming another one in it would otherwise
      // be rewritten by the first rename and read again by the second.
      const renames = new Map<string, string>();
      for (const script of scriptsRef.current ?? []) {
        if (!isWithinFolder(path, script.folder)) continue;
        const folder = moved + script.folder.slice(path.length);
        renames.set(scriptName(script), `${folder}/${script.name}`);
        applyScriptRename(script.path, {
          ...script,
          folder,
          path: script.path.slice(0, script.path.length - scriptName(script).length) + `${folder}/${script.name}`,
        });
      }
      await followScriptRenames(renames);
    },
    [applyScriptRename, followScriptRenames],
  );

  const onRenameFolder = useCallback(
    async (path: string, name: string) => {
      try {
        await applyFolderRename(path, await renameScriptFolder(path, name));
      } catch (err) {
        showFileError(`Rename failed: ${rpcErrorMessage(err)}`);
      }
    },
    [applyFolderRename, showFileError],
  );

  // A folder is a place, so deleting one deletes what is filed there — the files
  // and the folders under it alike. Disk first: nothing leaves the sidebar until
  // it is gone, so a refused delete leaves a list that still matches the disk.
  const onDeleteFolder = useCallback(
    async (path: string) => {
      const scripts = scriptsWithin(scriptsRef.current ?? [], path);
      try {
        await deleteScriptFolder(path);
      } catch (err) {
        showFileError(`Delete failed: ${rpcErrorMessage(err)}`);
        return;
      }
      setScriptFolders((prev) => prev.filter((folder) => !isWithinFolder(path, folder)));
      for (const script of scripts) removeScriptFromUI(script.path);
    },
    [showFileError, removeScriptFromUI],
  );

  // Typed in the row, so the name has already been resolved to the folder it lands in.
  // The file opens as it is made, empty, which is what a new file is for.
  const onCreateScript = useCallback(
    async (name: string, folder: string) => {
      try {
        const script = await createScriptFile(name, folder, "");
        setScripts((prev) => sortScripts([...(prev ?? []), script]));
        if (folder) setScriptFolders((prev) => (prev.includes(folder) ? prev : [...prev, folder].sort()));
        applyViews((views) => showScript(views, script, ""));
      } catch (err) {
        showFileError(`New file failed: ${rpcErrorMessage(err)}`);
      }
    },
    [applyViews, showFileError],
  );

  // The sidebar has settled the name and the folder, so what is left is the write. The
  // buffer is flushed first, so the copy is what is on screen rather than what disk
  // caught up to.
  const onCopyScript = useCallback(
    async (script: Script, name: string, folder: string) => {
      try {
        const open = viewsRef.current.find((view) => view.type === "script" && view.script.path === script.path);
        if (open) flushScriptWrite(open);
        const copied = await copyScriptFile(script, name, folder);
        setScripts((prev) => sortScripts([...(prev ?? []), copied]));
        if (folder) setScriptFolders((prev) => (prev.includes(folder) ? prev : [...prev, folder].sort()));
      } catch (err) {
        showFileError(`Paste failed: ${rpcErrorMessage(err)}`);
      }
    },
    [flushScriptWrite, showFileError],
  );

  // The disk does the copy; the sidebar mirrors it from what it already holds, the way
  // a folder rename does, rather than listing the folder again.
  const onCopyFolder = useCallback(
    async (path: string, newPath: string) => {
      try {
        for (const view of viewsRef.current) {
          if (view.type === "script" && isWithinFolder(path, view.script.folder)) flushScriptWrite(view);
        }
        const copied = await copyScriptFolder(path, newPath);
        setScriptFolders((prev) => {
          const added = prev.filter((folder) => isWithinFolder(path, folder)).map((folder) => copied + folder.slice(path.length));
          return [...new Set([...prev, copied, ...added])].sort();
        });
        const copies = scriptsWithin(scriptsRef.current ?? [], path).map((script) => {
          const folder = copied + script.folder.slice(path.length);
          return { ...script, folder, path: script.path.slice(0, script.path.length - scriptName(script).length) + `${folder}/${script.name}` };
        });
        setScripts((prev) => sortScripts([...(prev ?? []), ...copies]));
      } catch (err) {
        showFileError(`Paste failed: ${rpcErrorMessage(err)}`);
      }
    },
    [flushScriptWrite, showFileError],
  );

  const onRevealScripts = useCallback(() => {
    const folder = runtime.workspaceDir;
    if (!folder) return;
    desktop()
      .then((app) => app.ShowFileInFinder(folder))
      .catch(() => {});
  }, [runtime.workspaceDir]);

  // A file an agent wrote is a file nobody in this window wrote, so it arrives down the
  // same stream a run does and the sidebar and any open editor are brought into step.
  onAgentScriptsRef.current = (change: AgentScriptChange) => {
    switch (change.action) {
      case "write": {
        const view = viewsRef.current.find((t) => t.type === "script" && t.script.path === change.path);
        const content = change.content ?? "";
        if (change.name !== undefined) setScriptSource(scriptName({ name: change.name, folder: change.folder ?? "" }), content);
        if (view?.type === "script" && view.buffer.getValue() !== content) {
          // Apply as an edit rather than setValue so undo history survives, and record it as
          // saved — an agent's write is a save.
          suppressScriptSave.current.add(view.id);
          view.buffer.setValue(content);
          suppressScriptSave.current.delete(view.id);
          // Keep the persisted view-state cache in step so a reload restores this content.
          persistViews();
        }
        break;
      }
      case "create": {
        const script: Script = { path: change.path, name: change.name ?? "", folder: change.folder ?? "" };
        setScripts((prev) => (prev && !prev.some((s) => s.path === script.path) ? sortScripts([...prev, script]) : prev));
        if (script.folder) setScriptFolders((prev) => (prev.includes(script.folder) ? prev : [...prev, script.folder].sort()));
        setScriptSource(scriptName(script), change.content ?? "");
        consumeAgentDraft(script, change.content ?? "");
        break;
      }
      case "rename": {
        if (change.oldPath) {
          // A rename is followed whoever made it, so an agent's is followed the way the
          // sidebar's is.
          const before = (scriptsRef.current ?? []).find((script) => script.path === change.oldPath);
          const renamed: Script = { path: change.path, name: change.name ?? "", folder: change.folder ?? "" };
          applyScriptRename(change.oldPath, renamed);
          if (before) void followScriptRenames(new Map([[scriptName(before), scriptName(renamed)]]));
        }
        break;
      }
      case "renameFolder":
        if (change.oldFolder && change.folder) void applyFolderRename(change.oldFolder, change.folder);
        break;
      case "delete":
        removeScriptFromUI(change.path);
        break;
    }
  };

  const onGoToDefinition = (buffer: TextBuffer, startLineNumber: number, startColumn: number) => {
    applyViews((views) => showDefinition(views, buffer, startLineNumber, startColumn));
  };

  const sidebarCollapseThreshold = sidebarMinWidth / 2;

  const onSidebarResize = (delta: number) => {
    if (sidebarCollapsedRef.current) {
      if (delta > 0) {
        setSidebarCollapsed(false);
        sidebarCollapsedRef.current = false;
        setSidebarWidth(sidebarMinWidth);
      }
      return;
    }
    setSidebarWidth((width) => {
      const newWidth = width + delta;
      if (newWidth < sidebarCollapseThreshold) {
        setSidebarCollapsed(true);
        sidebarCollapsedRef.current = true;
        return width;
      }
      return newWidth;
    });
  };

  const onGoToView = useCallback((id: string) => applyViews((views) => visit(views, id)), [applyViews]);

  const onEditorReady = useCallback((viewId: string, handle: EditorHandle) => {
    editorRegistryRef.current.set(viewId, handle);
  }, []);

  // Only an edit somebody made writes a draft back: text written into its buffer from
  // outside (a method click, an agent's run) is written to the store by whoever wrote it.
  const onEditorUserEdit = useCallback(
    (viewId: string) => {
      const view = viewsRef.current.find((candidate) => candidate.id === viewId);
      if (view?.type !== "draft") return;
      // Debounced, because every keystroke would otherwise be a store write.
      const pending = draftSaveTimers.current.get(view.draftId);
      if (pending) clearTimeout(pending);
      draftSaveTimers.current.set(
        view.draftId,
        setTimeout(() => {
          draftSaveTimers.current.delete(view.draftId);
          updateDraft(view.draftId, (draft) => ({ ...draft, code: view.buffer.getValue(), updatedAt: Date.now() }));
        }, 400),
      );
    },
    [updateDraft],
  );

  const currentView = views[0];
  const currentPlace = placeOf(currentView, drafts);
  const currentKey = placeKey(currentPlace);
  const placeExists = (place: Place): boolean => {
    switch (place.type) {
      case "draft":
        return drafts.some((draft) => draft.id === place.draftId);
      case "call":
        return place.originAppName === undefined || apps.some((app) => app.configuration.name === place.originAppName);
      case "script":
        return (scripts ?? []).some((script) => script.path === place.script.path) || viewAt(views, drafts, place) !== undefined;
      case "app":
        return apps.some((app) => app.configuration.name === place.appName);
      case "view":
        return views.some((view) => view.id === place.viewId);
      default:
        return true;
    }
  };
  const placeExistsRef = useRef(placeExists);
  placeExistsRef.current = placeExists;

  const showPlace = useCallback(
    async (place: Place): Promise<boolean> => {
      const view = viewAt(viewsRef.current, draftsRef.current, place);
      if (view) {
        applyViews((views) => visit(views, view.id));
        return true;
      }
      switch (place.type) {
        case "draft": {
          const draft = draftsRef.current.find((candidate) => candidate.id === place.draftId);
          if (draft) applyViews((views) => showDraft(views, draft));
          return draft !== undefined;
        }
        case "call":
          showCall(place.code, place.originAppName);
          return true;
        case "script":
          try {
            const file = await readScriptFile(place.script);
            if (!file) return false;
            applyViews((views) => showScript(views, file.script, file.content));
            return true;
          } catch {
            return false;
          }
        case "app":
          applyViews((views) => showApp(views, place.appName, place.appType));
          return true;
        case "variables":
          applyViews(showVariables);
          return true;
        case "mcp":
          applyViews(showMcp);
          return true;
        case "shortcuts":
          applyViews(showShortcuts);
          return true;
        default:
          return false;
      }
    },
    [applyViews, showCall],
  );

  const shownRef = useRef<{ place: Place; viewId: string; fullScreen: boolean }>(undefined);
  const travellingRef = useRef<string>(undefined);
  const restoreScreenRef = useRef(false);
  const stepping = useRef(false);

  const go = useCallback(
    async (direction: "back" | "forward") => {
      if (stepping.current) return;
      stepping.current = true;
      try {
        for (;;) {
          const shown = shownRef.current;
          if (!shown) return;
          const next = step(historyRef.current, { place: shown.place, fullScreen: shown.fullScreen }, direction, placeExistsRef.current);
          if (!next) return;
          // Set before the place is shown: the effect that reads them runs inside the click.
          travellingRef.current = placeKey(next.to.place);
          restoreScreenRef.current = next.to.fullScreen === true;
          if (await showPlace(next.to.place)) {
            setHistory(next.history);
            return;
          }
          travellingRef.current = undefined;
          restoreScreenRef.current = false;
          setHistory(forget(historyRef.current, next.to.place));
        }
      } finally {
        stepping.current = false;
      }
    },
    [showPlace, setHistory],
  );
  goRef.current = go;

  useEffect(() => {
    const previous = shownRef.current;
    shownRef.current = { place: currentPlace, viewId: currentView.id, fullScreen };
    const travelling = travellingRef.current;
    travellingRef.current = undefined;
    // After the console's own effect, which leaves the screen whenever the file changes.
    if (restoreScreenRef.current) setFullScreen(true);
    restoreScreenRef.current = false;
    if (!previous || travelling === currentKey) return;
    if (!isNavigation(previous.place, previous.viewId, currentPlace, currentView.id)) return;
    // A place that went away under the window was not left, so what is ahead stays.
    if (!placeExists(previous.place)) return;
    setHistory(leave(historyRef.current, { place: previous.place, fullScreen: previous.fullScreen }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, currentView.id]);
  useEffect(() => {
    if (shownRef.current) shownRef.current.fullScreen = fullScreen;
  }, [fullScreen]);
  const reportAppFormSave = useCallback((viewId: string, control: AppFormSaveControl | undefined) => {
    setAppFormSaves(({ [viewId]: _, ...others }) => (control ? { ...others, [viewId]: control } : others));
  }, []);
  const inputKeys = useInputKeys(currentView?.type === "draft" || currentView?.type === "script" ? currentView.buffer : undefined);
  // Read rather than depended on: the keys move with the buffer, and Run is not a new
  // function every time a parameter is typed.
  const inputKeysRef = useRef(inputKeys);
  inputKeysRef.current = inputKeys;

  const refusesRun = useCallback((editor: EditorHandle) => {
    const refusal = runRefusal(editor.getValue());
    if (!refusal) return false;
    editor.refuseRun(refusal);
    return true;
  }, []);

  const onRunCurrentTab = useCallback(
    (input?: { [key: string]: string }, options?: { step?: boolean }) => {
      const view = viewsRef.current[0];
      if (!view || (view.type !== "draft" && view.type !== "script")) {
        return;
      }
      const editor = editorRegistryRef.current.get(view.id);
      if (!editor) {
        return;
      }
      if (refusesRun(editor)) return;
      const code = editor.getValue();
      const controller = new AbortController();
      const title = view.type === "script" ? view.script.name : (deriveDraftTitle(code) ?? viewIdentity(view, draftsRef.current).name);
      const fileId = view.type === "script" ? view.script.path : view.draftId;
      // The sheet's values where it asked, and otherwise the last run's: Run repeats
      // what the file last ran with, whichever door wrote it.
      const carried = input ?? repeatInput(lastRunInput(fileId), inputKeysRef.current);
      if (carried) rememberRunInput(fileId, carried);
      const { run, kaja } = beginRun(title, fileId, controller, carried ? { input: carried } : undefined);
      if (options?.step) kaja._stepThrough();
      // A live table draws its first page itself, and those calls are the run's.
      runScript(code, kaja, apps, reportScriptError(run), controller.signal)
        .then(() => kaja.settleTables())
        .finally(() => markSettled(run.id));
      if (view.type === "draft") {
        updateDraft(view.draftId, (draft) => markRun(draft, code, Date.now()));
      }
    },
    [apps, beginRun, reportScriptError, updateDraft, markSettled, refusesRun],
  );

  /**
   * A run is over. Settling it and dropping the record are one act: the live list is
   * where the settle check looks, so a record taken off it without a duration is a run
   * nothing can settle — and one without a duration reads as still running.
   */
  const endRuns = useCallback((over: LiveRun[], now: number, stopped = false) => {
    if (over.length === 0) return;
    for (const { run, kaja } of over) {
      kaja._endStepping();
      if (!run.fileId) continue;
      if (!consoles.settleRun(run.fileId, run.id, now - run.startedAt, now)) continue;
      const group = consoles.file(run.fileId).group(run.id);
      announce(
        runAnnouncement({
          title: run.title,
          stopped,
          scriptFailed: group?.scriptFailed ?? false,
          calls: group?.calls.length ?? 0,
          failures: group?.tally.failures ?? 0,
        }),
      );
      // Walking every item the file holds is work for the idle time after a run, not
      // for the frame it ends on.
      saveRunsLater(run.fileId);
    }
    const ids = new Set(over.map((live) => live.run.id));
    setActiveRuns((runs) => runs.filter((live) => !ids.has(live.run.id)));
  }, []);

  // A generated method-call script issues its call without awaiting it, so the
  // script's promise settles well before the response lands. It hangs off the store
  // rather than off a render, or the question would be asked again for every call.
  const settleIfQuiet = useCallback(() => {
    // Every run in flight is asked: they finish in whatever order their work does.
    // A call held by a rate limiter is work the console has never heard of — its row is
    // not written until it is let go — so the run is asked as well as the store.
    const done = activeRunsRef.current.filter(
      (live) => live.settled && !live.kaja._internal.hasCallsWaiting() && !consoles.hasWorkInFlight(live.run.fileId, live.run.id),
    );
    endRuns(done, Date.now());
  }, [endRuns]);

  useEffect(() => consoles.subscribeQuiet(settleIfQuiet), [settleIfQuiet]);
  useEffect(settleIfQuiet, [activeRuns, settleIfQuiet]);

  const currentFileId = currentView?.type === "script" ? currentView.script.path : currentView?.type === "draft" ? currentView.draftId : undefined;

  useEffect(() => {
    if (!currentFileId || consoles.file(currentFileId).loaded) return;
    consoles.adoptStoredRuns(currentFileId, loadRuns(currentFileId), Date.now());
  }, [currentFileId]);

  /**
   * Stopping a run aborts what it has in flight, cancels the questions it is parked
   * on, and ends the run itself rather than waiting for the script to unwind — a run
   * parked on a question that will never be asked again has nothing left to settle
   * it, and a script sleeping between two calls does not notice a signal at all.
   */
  const stopRuns = useCallback(
    (stopping: LiveRun[]) => {
      if (stopping.length === 0) return;
      const ids = new Set(stopping.map((live) => live.run.id));
      for (const [blockId, pending] of [...pendingPromptsRef.current.entries()]) {
        if (ids.has(pending.runId)) onCancelAsk(blockId);
      }
      for (const live of stopping) live.controller.abort();
      endRuns(stopping, Date.now(), true);
    },
    [onCancelAsk, endRuns],
  );

  // Stop is about the file on screen: it has to end what it is showing.
  const onStopActiveRun = useCallback(() => {
    stopRuns(activeRunsRef.current.filter((live) => live.run.fileId === currentFileId));
  }, [currentFileId, stopRuns]);

  // One run, by id — what an agent giving up on the answer ends.
  const stopRun = useCallback(
    (runId: string) => {
      stopRuns(activeRunsRef.current.filter((live) => live.run.id === runId));
    },
    [stopRuns],
  );
  stopRunRef.current = stopRun;

  const onRunWithParameters = useCallback(() => {
    const view = viewsRef.current[0];
    if (!view || (view.type !== "draft" && view.type !== "script")) return;
    if (inputKeys.length === 0) return;
    const editor = editorRegistryRef.current.get(view.id);
    if (editor && refusesRun(editor)) return;
    setRunPrompt({
      fileId: view.type === "script" ? view.script.path : view.draftId,
      fileName: view.type === "script" ? view.script.name : viewIdentity(view, draftsRef.current).name,
      parameters: inputKeys,
    });
  }, [inputKeys, refusesRun]);
  const onRunWithParametersRef = useRef(onRunWithParameters);
  onRunWithParametersRef.current = onRunWithParameters;

  const onCopyCurrentLink = useMemo(() => {
    if (currentView?.type !== "script") return undefined;
    const script = currentView.script;
    return () => setLinkSheet({ script, parameters: inputKeys });
  }, [currentView, inputKeys]);
  const onCopyCurrentLinkRef = useRef(onCopyCurrentLink);
  onCopyCurrentLinkRef.current = onCopyCurrentLink;

  // `ShowFileInFinder` selects the file and falls back to the nearest folder that
  // exists, so a script written but not yet flushed still lands somewhere useful.
  const onRevealCurrentScript = useMemo(() => {
    if (!canReveal || currentView?.type !== "script") return undefined;
    const path = currentView.script.path;
    return () => {
      desktop()
        .then((app) => app.ShowFileInFinder(path))
        .catch(() => {});
    };
  }, [currentView, canReveal]);

  /**
   * The copy of a read-only file, in the one place it can be edited. Taken from the
   * buffer, on the rule Run follows. Absent on the desktop, where a file is writable.
   */
  const onDuplicateAsDraft = useCallback(() => {
    const view = viewsRef.current[0];
    if (view?.type !== "script") return;
    const code = editorRegistryRef.current.get(view.id)?.getValue() ?? "";
    const now = Date.now();
    // An empty `generatedCode` is what keeps the next method click from taking this over.
    const draft = { ...createDraft(code, undefined, now), generatedCode: "" };
    applyDrafts((list) => [draft, ...list]);
    applyViews((views) => showDraft(views, draft));
  }, [applyDrafts, applyViews]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // A sheet on top of the editor answers ⏎ itself.
      if (event.defaultPrevented) return;
      if (matchesShortcut(event, "run")) {
        event.preventDefault();
        onRunCurrentTab();
        return;
      }
      if (matchesShortcut(event, "stepThrough")) {
        event.preventDefault();
        onRunCurrentTab(undefined, { step: true });
        return;
      }
      if (matchesShortcut(event, "runWithParameters")) {
        event.preventDefault();
        onRunWithParametersRef.current();
        return;
      }
      if (matchesShortcut(event, "copyDeeplink")) {
        const copy = onCopyCurrentLinkRef.current;
        // Otherwise this is the browser's own Copy and stays it.
        if (!copy) return;
        event.preventDefault();
        copy();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onRunCurrentTab]);

  const onRecompile = useCallback((appName?: string) => appStore.recompile(appName), []);

  const onNewAppClick = useCallback(() => {
    if (!runtimeRef.current.canUpdateWorkspace) return;
    applyViews((views) => showAppForm(views, "create"));
  }, [applyViews]);
  const onAddApp = useCallback(
    (app: WorkspaceApp) => {
      if (!runtimeRef.current.canUpdateWorkspace) return;
      applyViews((views) => showAppForm(views, "create", app));
    },
    [applyViews],
  );
  const onNewAppClickRef = useRef(onNewAppClick);
  onNewAppClickRef.current = onNewAppClick;

  const onOpenApp = useCallback(
    (appName: string) => {
      const app = appStore.app(appName);
      if (app) applyViews((views) => showApp(views, appName, appType(app.configuration)));
    },
    [applyViews],
  );

  const onEditApp = useCallback(
    (appName: string) => {
      const app = appStore.app(appName);
      if (app) {
        applyViews((views) => showAppForm(views, "edit", app.configuration));
      }
    },
    [applyViews],
  );

  // A sign-in is the server's, so signing out of one app signs out of every app calling
  // that server. The watch stream says so once the store has let go of it.
  const onSignOut = useCallback(async (resource: string) => {
    try {
      await getApiClient().forgetSignIn({ resource });
    } catch (error) {
      console.error(`Signing out of ${resource} failed: ${rpcErrorMessage(error)}`);
    }
  }, []);

  // Drops the form and answers with who was waiting on it, if an agent was.
  const dropAppForm = (viewId: string): string | undefined => {
    const form = viewsRef.current.find((view) => view.id === viewId);
    applyViews((views) => dropView(views, viewId));
    return form?.type === "appForm" ? form.agentRequest : undefined;
  };

  const onAppFormSubmit = async (viewId: string, app: WorkspaceApp, originalName?: string) => {
    const agentRequest = dropAppForm(viewId);

    if (!workspace) {
      if (agentRequest) agentSession.reportAppForm(agentRequest, { saved: false });
      return;
    }

    const isEdit = originalName !== undefined;
    const isNewApp = !isEdit;

    const updatedWorkspace: Workspace = {
      ...workspace,
      apps: isEdit ? (workspace.apps || []).map((a) => (a.name === originalName ? app : a)) : [...(workspace.apps || []), app],
    };

    const client = getApiClient();
    const { response } = await client.updateWorkspace({ workspace: updatedWorkspace });
    if (response.workspace) {
      applyWorkspace(response.workspace);
    }

    // A new app lands on its own page rather than wherever the form was opened from,
    // so the first thing met is what it answers to.
    if (isNewApp) applyViews((views) => showApp(views, app.name, appType(app)));
    else if (originalName !== app.name) {
      applyViews((views) => followApps(views, new Map([[originalName, app.name]]), new Set(updatedWorkspace.apps.map((a) => a.name))));
      followPlaces((place) => (place.type === "app" && place.appName === originalName ? { ...place, appName: app.name } : place));
    }

    if (isNewApp) {
      setAutoExpandApp({ name: app.name });
      // The drawer is where a phone walks to the new app, and it closed when the form opened.
      if (isPhone) setPhoneSidebarOpen(true);
    }
    if (agentRequest) agentSession.reportAppForm(agentRequest, { saved: true, name: app.name });
  };

  const onAppFormCancel = (viewId: string) => {
    const agentRequest = dropAppForm(viewId);
    if (agentRequest) agentSession.reportAppForm(agentRequest, { saved: false });
  };

  // A new app nobody has picked a type for holds nothing, so Esc takes it back off the
  // panel the way it came; past that, Cancel is the way out.
  const onAppFormCancelRef = useRef(onAppFormCancel);
  onAppFormCancelRef.current = onAppFormCancel;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const view = viewsRef.current[0];
      if (view?.type === "appForm" && view.mode === "create" && !view.initialData && !view.agentRequest) onAppFormCancelRef.current(view.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Names no variable defines are in here too: the Variables view shows them as a warning.
  const variableUses = useMemo(() => appVariableUses(workspace?.apps ?? []), [workspace?.apps]);

  const missing = useMemo(
    () => missingVariables(workspace?.variables ?? {}, variableStatus, variableUses),
    [workspace?.variables, variableStatus, variableUses],
  );
  const missingApps = useMemo(() => missingByApp(missing), [missing]);
  useEffect(() => {
    host.missingVariables = missingApps;
  }, [host, missingApps]);

  const onVariablesClick = useCallback(() => {
    applyViews(showVariables);
  }, [applyViews]);

  // One-shot, like autoExpandApp: the Variables view takes the row it names and lets go.
  const [variableReveal, setVariableReveal] = useState<{ name: string }>();
  const onRevealVariable = useCallback(
    (name: string) => {
      setVariableReveal({ name });
      applyViews(showVariables);
    },
    [applyViews],
  );

  const onMcpClick = useCallback(() => {
    applyViews(showMcp);
  }, [applyViews]);

  const onShortcutsClick = useCallback(() => {
    applyViews(showShortcuts);
  }, [applyViews]);

  const queueVariableWrite = useCallback(<T,>(write: () => PromiseLike<T>): Promise<T> => {
    const result = variableWriteChainRef.current.then(write);
    variableWriteChainRef.current = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }, []);

  const onVariablesSave = async ({ variables, renamed, cleared }: VariablesSave) => {
    if (!workspace) {
      return;
    }

    const { response, status } = await queueVariableWrite(async () => {
      const client = getApiClient();
      const { response } = await client.updateWorkspace({ workspace: { ...workspace, variables } });
      let status = response.variableStatus;
      for (const { from, to } of renamed) {
        status = (await client.renameStoredValue({ from, to })).response.variableStatus;
      }
      for (const name of cleared) {
        status = (await client.clearStoredValue({ name })).response.variableStatus;
      }
      return { response, status };
    });
    setVariableStatus(status);

    if (response.workspace) {
      applyWorkspace(response.workspace);
    }
  };

  // Machine state, not file state, so it is written when entered rather than on save.
  const onStoreVariableValue = async (name: string, value: string) => {
    const { response } = await queueVariableWrite(() => getApiClient().setStoredValue({ name, value }));
    setVariableStatus(response.variableStatus);
    applyStoredValue(name);
  };

  // Kaja's own MCP server as an app: its token is stored rather than written into
  // kaja.json, which is meant to be committed, so the app names it as a variable.
  const mcpToken = mcpConnection?.token;
  const onConnectKajaMcp = useCallback(async (): Promise<string> => {
    const workspace = workspaceRef.current;
    if (!workspace || !mcpToken) throw new Error("Kaja's MCP server has no token");
    const variables = workspace.variables ?? {};
    const name = kajaTokenVariable(variables);
    const status = await queueVariableWrite(async () => {
      const client = getApiClient();
      if (variables[name] !== SECRET_SOURCE) {
        const { response } = await client.updateWorkspace({ workspace: { ...workspace, variables: { ...variables, [name]: SECRET_SOURCE } } });
        if (response.workspace) applyWorkspace(response.workspace);
      }
      return (await client.setStoredValue({ name, value: mcpToken })).response.variableStatus;
    });
    setVariableStatus(status);
    applyStoredValue(name);
    return "${" + name + "}";
  }, [mcpToken, queueVariableWrite, applyWorkspace, applyStoredValue]);
  // Offered where there is a switch to turn the server on, or where it is on with none.
  const kajaMcpReachable = mcpControl !== undefined || mcpConnection?.enabled === true;
  const kajaMcp = useMemo(
    () => (kajaMcpReachable && mcpToken ? { endpoint: mcpConnection?.url || idleUrl(mcpConnection?.port), connect: onConnectKajaMcp } : undefined),
    [kajaMcpReachable, mcpToken, mcpConnection?.url, mcpConnection?.port, onConnectKajaMcp],
  );

  const onDeleteApp = useCallback(
    async (appName: string) => {
      const workspace = workspaceRef.current;
      if (!workspace) {
        return;
      }

      const updatedWorkspace: Workspace = {
        ...workspace,
        apps: (workspace.apps || []).filter((a) => a.name !== appName),
      };

      const client = getApiClient();
      const { response } = await client.updateWorkspace({ workspace: updatedWorkspace });
      if (!response.workspace) return;
      applyWorkspace(response.workspace);
      // Here rather than where an app is seen to leave the file: a branch switched or a
      // file edited by hand takes an app away too, and neither is a word about drafts.
      // A draft on screen is written back on a debounce, so its buffer is what it says now.
      const typed = new Map(viewsRef.current.flatMap((view) => (view.type === "draft" ? [[view.draftId, view.buffer.getValue()]] : [])));
      const current = draftsRef.current.map((draft) => ({ ...draft, code: typed.get(draft.id) ?? draft.code }));
      discardDrafts(draftsOnlyUsing(current, appName, consoles.flagSets().running));
    },
    [applyWorkspace, discardDrafts],
  );

  const commandRowInset = sidebarCollapsed ? afterSidebarToggle(isDesktopMac) : 12;

  const currentIsEditor = currentView?.type === "draft" || currentView?.type === "script";
  const currentBuffer = currentIsEditor ? currentView.buffer : undefined;
  const scriptPanes = useScriptPanes(currentBuffer, isPhone);
  const panes = !isPhone && fullScreen ? CANVAS_ONLY : scriptPanes;

  const walkable = reachable(history, currentPlace, placeExists);
  const viewDestination = (view: View): Destination => ({ ...viewIdentity(view, drafts), key: view.id, go: () => onGoToView(view.id) });
  // Where you have been leads, so the row under where you are is where Back goes.
  const beenRows = beenTo(history, currentPlace, placeExists).flatMap((place, index): Destination[] => {
    const view = viewAt(views, drafts, place);
    const identity = view ? viewIdentity(view, drafts) : placeIdentity(place, drafts);
    if (!identity) return [];
    return [
      {
        ...identity,
        key: view?.id ?? placeKey(place),
        status: index === 0 ? { note: "Last open" } : undefined,
        go: index === 0 ? () => void go("back") : () => void showPlace(place),
      },
    ];
  });
  const beenKeys = new Set(beenRows.map((row) => row.key));
  const recent: Destination[] = [
    viewDestination(currentView),
    ...beenRows,
    ...views
      .slice(1)
      .filter((view) => !beenKeys.has(view.id))
      .map(viewDestination),
  ];
  const forwardTo = walkable.forward[walkable.forward.length - 1]?.place;
  const forwardView = forwardTo && viewAt(views, drafts, forwardTo);
  const forwardName = forwardTo && (forwardView ? viewIdentity(forwardView, drafts) : placeIdentity(forwardTo, drafts))?.name;

  const elsewhere = useMemo<Destination[]>(() => {
    const shownDrafts = new Set(views.filter((view) => view.type === "draft").map((view) => view.draftId));
    const shownScripts = new Set(views.filter((view) => view.type === "script").map((view) => view.script.path));
    const destinations: Destination[] = [];

    for (const script of scripts ?? []) {
      if (shownScripts.has(script.path)) continue;
      destinations.push({
        key: `script:${script.path}`,
        name: script.name,
        path: script.folder ? `Files / ${script.folder}` : "Files",
        origin: script.folder,
        icon: FileCode,
        file: true,
        go: () => void onScriptSelect(script),
      });
    }

    for (const draft of drafts) {
      if (shownDrafts.has(draft.id)) continue;
      destinations.push({
        key: `draft:${draft.id}`,
        name: draftTitleText(draft.title),
        path: "Unsaved",
        origin: draft.agentName ? agentLabel(draft.agentName) : (draft.originAppName ?? ""),
        icon: isAgentDraft(draft) ? Plug : PenLine,
        provisional: isUntouched(draft),
        go: () => onDraftSelect(draft),
      });
    }

    // Before the calls: there are two of these and hundreds of calls.
    if (!views.some((view) => view.type === "variables")) {
      destinations.push({ key: "variables", name: "Variables", path: "Workspace", origin: "", icon: Braces, go: onVariablesClick });
    }
    if (mcpControl && !views.some((view) => view.type === "mcp")) {
      destinations.push({ key: "mcp", name: "MCP server", path: "Settings", origin: "", icon: Plug, go: onMcpClick });
    }
    // An iPhone has no keyboard to press them on.
    if (!isIPhone() && !views.some((view) => view.type === "shortcuts")) {
      destinations.push({ key: "shortcuts", name: "Keyboard shortcuts", path: "Settings", origin: "", icon: Keyboard, go: onShortcutsClick });
    }
    for (const known of workspaces?.known ?? []) {
      if (known.dir === workspaces?.current.dir) continue;
      destinations.push({
        key: `workspace:${known.dir}`,
        name: known.name,
        path: "Workspaces",
        origin: "",
        icon: FolderOpen,
        go: () => onOpenWorkspace(known.dir),
      });
    }

    const shownApps = new Set(views.flatMap((view) => (view.type === "app" ? [view.appName] : [])));
    for (const app of apps) {
      const name = app.configuration.name;
      if (shownApps.has(name)) continue;
      destinations.push({
        key: `app:${name}`,
        name,
        path: "Apps",
        origin: "",
        icon: getAppType(appType(app.configuration))?.icon ?? FileCode,
        go: () => onOpenApp(name),
      });
    }

    for (const app of apps) {
      const packages = hasMultiplePackages(app.services);
      // The mark is the only thing in a finder row that says what kind of app the
      // method belongs to, which is the whole reason the app types have one.
      const mark = getAppType(appType(app.configuration))?.icon ?? FileCode;
      for (const service of app.services) {
        const qualified = packages ? `${service.packageName}.${service.name}` : service.name;
        for (const method of service.methods) {
          destinations.push({
            // The package is part of the key: without it two same-named services in one app
            // share one, and React renders whichever it already had wherever the other belongs.
            key: `call:${app.configuration.name}/${service.packageName}.${service.name}/${method.name}`,
            name: method.name,
            path: `${app.configuration.name} / ${qualified}`,
            origin: app.configuration.name,
            icon: mark,
            uncallable: unsupportedReason(method, appType(app.configuration)) !== undefined,
            deprecated: method.deprecated,
            call: true,
            tag: methodTag(method),
            go: () => void onMethodSelect(method, service, app),
          });
        }
      }
    }

    return destinations;
  }, [
    apps,
    drafts,
    scripts,
    views,
    mcpControl,
    onDraftSelect,
    onScriptSelect,
    onMethodSelect,
    onVariablesClick,
    onMcpClick,
    onShortcutsClick,
    onOpenApp,
    workspaces,
    onOpenWorkspace,
  ]);
  // A place evicted from the views is listed where it has been, not a second time below.
  const unseen = beenKeys.size > 0 ? elsewhere.filter((destination) => !beenKeys.has(destination.key)) : elsewhere;

  const { running: runningFiles, agent: agentFiles, waiting: waitingFiles } = consoles.flagSets();

  const currentDraft = currentView?.type === "draft" ? drafts.find((draft) => draft.id === currentView.draftId) : undefined;
  const savableDraft = currentDraft;
  const fileActions =
    currentDraft && canWriteFiles ? (
      // Run's menu has both, for the width that has no room for them here.
      <div className="flex shrink-0 items-center gap-0.5 @max-[540px]:hidden">
        {savableDraft && (
          <IconButton
            icon={SaveIcon}
            aria-label={saveAsFileLabel === "" ? "Save as file" : `Save as file (${saveAsFileLabel})`}
            variant="ghost"
            size="sm"
            className="size-7 text-foreground [&_svg]:size-[14px]"
            onClick={onRequestSave}
          />
        )}
        <IconButton
          icon={X}
          aria-label={`Discard ${currentDraft.title}`}
          variant="ghost"
          size="sm"
          className="size-6 [&_svg]:size-[13px]"
          onClick={() => onDiscardDraft(currentDraft)}
        />
      </div>
    ) : undefined;

  // The counter reads from the oldest run here, so pressing Run again while one is
  // going extends the count rather than restarting it.
  const runsHere = currentFileId === undefined ? [] : activeRuns.filter((live) => live.run.fileId === currentFileId);
  const running = runsHere.length > 0;
  const runningSince = running ? Math.min(...runsHere.map((live) => live.run.startedAt)) : undefined;
  const runButton = currentIsEditor ? (
    <RunButton
      size={isPhone ? "lg" : "default"}
      onRun={() => onRunCurrentTab()}
      onStop={onStopActiveRun}
      running={running}
      startedAt={runningSince}
      onStepThrough={() => onRunCurrentTab(undefined, { step: true })}
      onRunWithParameters={inputKeys.length > 0 ? onRunWithParameters : undefined}
      onCopyDeeplink={onCopyCurrentLink}
      onRevealInFinder={onRevealCurrentScript}
      onSaveAsFile={savableDraft && canWriteFiles ? onRequestSave : undefined}
      onDiscardDraft={currentDraft ? () => onDiscardDraft(currentDraft) : undefined}
      onDuplicateAsDraft={currentView?.type === "script" && !canWriteFiles ? onDuplicateAsDraft : undefined}
    />
  ) : undefined;
  // Every view keeps its one view-level verb here. The shortcuts screen's is Reset
  // all, disabled rather than hidden while nothing on it differs from its default:
  // it is the answer to "can I get back?", which has to be readable before anything
  // is broken.
  const resetAllButton =
    currentView?.type === "shortcuts" && runtime.canUpdateWorkspace ? (
      <Button variant="ghost" size="sm" disabled={resetShortcuts === undefined} onClick={() => resetShortcuts?.onReset()}>
        Reset all
      </Button>
    ) : undefined;
  const appFormSave = currentView?.type === "appForm" && isPhone ? appFormSaves[currentView.id] : undefined;
  const appFormSaveButton = appFormSave ? (
    <Button size="sm" disabled={appFormSave.disabled} onClick={appFormSave.onSave}>
      {appFormSave.label}
    </Button>
  ) : undefined;
  const addVariableButton =
    currentView?.type === "variables" && isPhone && addVariable ? (
      <button
        type="button"
        aria-label="Add variable"
        onClick={addVariable.add}
        className="flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground outline-none active:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus size={22} />
      </button>
    ) : undefined;
  const appSettingsButton =
    currentView?.type === "app" ? (
      isPhone ? (
        <button
          type="button"
          aria-label="Settings"
          onClick={() => onEditApp(currentView.appName)}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-[15px] text-foreground outline-none active:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Settings2 size={16} />
          Settings
        </button>
      ) : (
        <Button variant="outline" size="sm" onClick={() => onEditApp(currentView.appName)}>
          <Settings2 size={15} />
          Settings
        </Button>
      )
    ) : undefined;
  const action = runButton ?? resetAllButton ?? appFormSaveButton ?? addVariableButton ?? appSettingsButton;

  // Bodies render in creation order, so bringing a file to the front never moves a
  // live editor in the DOM.
  const bodies = [...views].sort((a, b) => a.seq - b.seq);
  const isEditorView = (view: View) => view.type === "draft" || view.type === "script";
  // The phone keeps its editors in the script's sheet and everything else under the
  // header, so the two are drawn apart there; the desktop draws them in one pane.
  const editorBodies = bodies.filter(isEditorView);
  const otherBodies = bodies.filter((view) => !isEditorView(view));

  const isReadOnly = (view: View) => (view.type === "script" && !canWriteFiles) || (view.type === "draft" && agentViewName(view.draftId) !== undefined);
  const onShowCode = useCallback(
    (buffer: TextBuffer) => {
      setFullScreen(false);
      showPane(buffer, "code", isPhone);
    },
    [isPhone],
  );
  const canvasScript: CanvasScript | undefined = currentIsEditor
    ? {
        buffer: currentView.buffer,
        apps,
        readOnly: isReadOnly(currentView),
        onEdit: () => onEditorUserEdit(currentView.id),
        onShowCode: (offset) => {
          if (offset === undefined) onShowCode(currentView.buffer);
          else editorRegistryRef.current.get(currentView.id)?.reveal(offset);
        },
      }
    : undefined;
  const currentEditorId = currentIsEditor ? currentView.id : undefined;
  const onMarkCode = useCallback(
    (range: { from: number; to: number } | undefined, scroll: boolean) =>
      currentEditorId !== undefined && editorRegistryRef.current.get(currentEditorId)?.mark(range, scroll),
    [currentEditorId],
  );
  // Somebody else is writing in this one, so it follows rather than pretending you can
  // type into a buffer that is being rewritten under you.
  const agentNotice =
    currentView?.type === "draft" && agentViewName(currentView.draftId) ? (
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-card px-3 max-sm:h-auto max-sm:min-h-11 max-sm:py-1.5">
        <Plug size={15} className="shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-sm text-foreground">{agentLabel(agentViewName(currentView.draftId) ?? "")}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground max-sm:whitespace-normal">rewrites this each time it runs the call</span>
        <Button variant="outline" size="sm" className="h-6 shrink-0 max-sm:h-9" onClick={() => onTakeOverAgentDraft(currentView.draftId)}>
          Take over
        </Button>
      </div>
    ) : undefined;

  const renderBody = (view: View) => (
    <>
      {(view.type === "draft" || view.type === "script") && (
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* A file the server can't write is a file you read and
              run, not one you edit into a change nothing would
              keep. A draft beside it is unaffected: it lives in
              this browser, so it is as writable here as anywhere. */}
          <ScriptPane
            buffer={view.buffer}
            onMount={(handle) => onEditorReady(view.id, handle)}
            onUserEdit={() => onEditorUserEdit(view.id)}
            onGoToDefinition={onGoToDefinition}
            viewState={view.viewState}
            readOnly={isReadOnly(view)}
            phone={isPhone}
            onShowCode={onShowCode}
          />
        </div>
      )}
      {view.type === "definition" && (
        <Definition buffer={view.buffer} onGoToDefinition={onGoToDefinition} startLineNumber={view.startLineNumber} startColumn={view.startColumn} />
      )}
      {view.type === "appForm" && (
        <AppForm
          mode={view.mode}
          initialData={view.initialData}
          allApps={workspace?.apps ?? []}
          variables={workspace?.variables ?? {}}
          readOnly={!runtime.canUpdateWorkspace}
          onSubmit={(app, originalName) => void onAppFormSubmit(view.id, app, originalName)}
          onCancel={() => onAppFormCancel(view.id)}
          onDelete={onDeleteApp}
          onSaveControlChange={(control) => reportAppFormSave(view.id, control)}
          agentNotes={view.agentNotes}
          kaja={kajaMcp}
          onReload={view.mode === "edit" && view.initialData ? () => onRecompile(view.initialData!.name) : undefined}
          appsPreviewEnabled={previewApps}
          onTypeChange={view.mode === "create" && !view.agentRequest ? (type) => applyViews((views) => setAppFormType(views, view.id, type)) : undefined}
        />
      )}
      {view.type === "app" && (
        <AppPage
          appName={view.appName}
          app={apps.find((app) => app.configuration.name === view.appName)}
          apps={apps}
          scripts={scripts}
          drafts={drafts}
          runningFiles={runningFiles}
          active={view.id === currentView?.id}
          agentReady={mcpBandState === "running" || mcpBandState === "active"}
          onConnectAgentClick={mcpControl ? onMcpClick : undefined}
          onOpenScript={(script) => void onScriptSelect(script)}
          onOpenDraft={onDraftSelect}
          onRecompile={onRecompile}
          phone={isPhone}
        />
      )}
      {view.type === "start" && (
        <Start
          workspaceLoaded={workspaceLoaded}
          onNewAppClick={onNewAppClick}
          onAddApp={onAddApp}
          onConnectAgentClick={mcpControl ? onMcpClick : undefined}
          canUpdateWorkspace={runtime.canUpdateWorkspace}
          onOpenFinder={() => setFinder("first")}
          onNewDraft={onNewDraft}
          apps={apps}
          scripts={scripts}
          runningFiles={runningFiles}
          active={view.id === currentView?.id}
          onOpenScript={(script) => void onScriptSelect(script)}
          phone={isPhone}
        />
      )}
      {view.type === "mcp" && mcpControl && <Mcp info={mcpConnection} control={mcpControl} active={mcpActive} />}
      {view.type === "shortcuts" && (
        <KeyboardShortcuts
          shortcuts={settings.shortcuts}
          workspaceShortcuts={workspace?.shortcuts ?? {}}
          canWriteFiles={canWriteFiles}
          onSave={saveShortcuts}
          onResetAllChange={setResetShortcuts}
        />
      )}
      {view.type === "variables" && (
        <Variables
          variables={workspace?.variables ?? {}}
          status={variableStatus}
          storeAvailable={runtime.variableStoreAvailable}
          uses={variableUses}
          scripts={scripts ?? []}
          active={view.id === currentView?.id}
          readOnly={!runtime.canUpdateWorkspace}
          onSave={onVariablesSave}
          onStoreValue={onStoreVariableValue}
          onScriptSelect={(script) => void onScriptSelect(script)}
          onRevealApp={(name) => setAutoExpandApp({ name })}
          onEditApp={onEditApp}
          signIns={signIns}
          apps={workspace?.apps ?? []}
          onSignOut={onSignOut}
          reveal={variableReveal}
          onPhoneAddChange={onPhoneAddVariableChange}
        />
      )}
    </>
  );

  const bodyOf = (view: View, shownId?: string) => (
    <div key={view.id} style={{ display: view.id === (shownId ?? currentView?.id) ? "flex" : "none", flexDirection: "column", flex: 1, minHeight: 0 }}>
      {renderBody(view)}
    </div>
  );

  const phoneScriptView = views.find(isEditorView);
  const phoneScript =
    phoneScriptView && (phoneScriptView.type === "draft" || phoneScriptView.type === "script")
      ? { fileId: phoneScriptView.type === "script" ? phoneScriptView.script.path : phoneScriptView.draftId, buffer: phoneScriptView.buffer }
      : undefined;

  // Built once per change to what it shows, so the sidebar's memo holds across a run's
  // calls and a compile's lines.
  const closingSidebar = useCallback(
    <A extends unknown[]>(fn: (...args: A) => unknown) =>
      (...args: A) => {
        setPhoneSidebarOpen(false);
        fn(...args);
      },
    [],
  );

  const scriptsRegion = useMemo(
    () => (
      <ScriptsRegion
        scripts={scripts ?? []}
        folders={scriptFolders}
        drafts={drafts}
        currentDraftId={currentView?.type === "draft" ? currentView.draftId : undefined}
        currentScriptPath={currentView?.type === "script" ? currentView.script.path : undefined}
        runningFileIds={runningFiles}
        agentFileIds={agentFiles}
        waitingFileIds={waitingFiles}
        canWrite={canWriteFiles}
        onDraftSelect={isPhone ? closingSidebar(onDraftSelect) : onDraftSelect}
        actionsSlot={scriptsActionsSlot}
        onSaveDraftAsFile={onSaveDraftAsFile}
        onDiscardDraft={onDiscardDraft}
        onDiscardAllDrafts={onDiscardAllDrafts}
        onScriptSelect={isPhone ? closingSidebar(onScriptSelect) : onScriptSelect}
        onRenameScript={canWriteFiles ? onRenameScript : undefined}
        onMoveScript={canWriteFiles ? onMoveScript : undefined}
        onDeleteScript={canWriteFiles ? onDeleteScript : undefined}
        onCopyScriptLink={onCopyScriptLink}
        onCreateScript={canWriteFiles ? onCreateScript : undefined}
        onCopyScript={canWriteFiles ? onCopyScript : undefined}
        onCreateFolder={canWriteFiles ? onCreateFolder : undefined}
        onRenameFolder={canWriteFiles ? onRenameFolder : undefined}
        onDeleteFolder={canWriteFiles ? onDeleteFolder : undefined}
        onCopyFolder={canWriteFiles ? onCopyFolder : undefined}
        onRevealScripts={canReveal ? onRevealScripts : undefined}
        phone={isPhone}
        hasApps={apps.length > 0}
        onNewDraft={isPhone ? closingSidebar(onNewDraft) : onNewDraft}
        onShowApps={() => setSidebarTab("apps")}
      />
    ),
    [
      apps.length,
      onNewDraft,
      setSidebarTab,
      scripts,
      scriptFolders,
      drafts,
      currentView,
      runningFiles,
      agentFiles,
      waitingFiles,
      canWriteFiles,
      onDraftSelect,
      onSaveDraftAsFile,
      onDiscardDraft,
      onDiscardAllDrafts,
      onScriptSelect,
      onRenameScript,
      onMoveScript,
      onDeleteScript,
      onCopyScriptLink,
      onCreateScript,
      onCopyScript,
      onCreateFolder,
      onRenameFolder,
      onDeleteFolder,
      onCopyFolder,
      onRevealScripts,
      isPhone,
      closingSidebar,
      scriptsActionsSlot,
    ],
  );

  // On a phone the sidebar covers the page, so whatever it opens has to put it away.
  const phoneClosing = <A extends unknown[]>(fn: (...args: A) => unknown) => (isPhone ? closingSidebar(fn) : fn);
  const SidebarList = isPhone ? PhoneSidebar : Sidebar;
  const noScripts =
    (scripts ?? []).length === 0 &&
    scriptFolders.length === 0 &&
    recentDrafts(drafts, currentView?.type === "draft" ? currentView.draftId : undefined).length === 0;
  const pendingApps: PendingApp[] = bodies.flatMap((view) =>
    view.type === "appForm" && view.mode === "create"
      ? [{ viewId: view.id, name: viewIdentity(view).name, type: view.initialData ? appType(view.initialData) : "" }]
      : [],
  );
  const sidebar = (
    <>
      <SidebarList
        apps={apps}
        tab={sidebarTab}
        onTabChange={setSidebarTab}
        canUpdateWorkspace={runtime.canUpdateWorkspace}
        onSelect={phoneClosing(onMethodSelect)}
        onRecompileApp={onRecompile}
        onNewAppClick={phoneClosing(onNewAppClick)}
        onNewScript={phoneClosing(onNewDraft)}
        scriptsActionsRef={setScriptsActionsSlot}
        onFinderClick={isPhone ? closingSidebar(() => setFinder("first")) : () => setFinder("first")}
        onVariablesClick={phoneClosing(onVariablesClick)}
        variablesMissing={missing.length > 0 || signIns.some((signIn) => !signIn.signedIn)}
        missingVariables={missingApps}
        onRevealVariable={phoneClosing(onRevealVariable)}
        onMcpClick={mcpControl ? phoneClosing(onMcpClick) : undefined}
        mcpState={mcpBandState}
        autoExpandApp={autoExpandApp}
        reserveTrafficLights={isDesktopMac}
        workspace={workspaceControl}
        onEditApp={phoneClosing(onEditApp)}
        onOpenApp={phoneClosing(onOpenApp)}
        onDeleteApp={onDeleteApp}
        pendingApps={pendingApps}
        currentViewId={currentView?.id}
        selectedApp={
          currentView?.type === "appForm" && currentView.mode === "edit"
            ? currentView.editingAppName
            : currentView?.type === "app"
              ? currentView.appName
              : undefined
        }
        onPendingAppSelect={phoneClosing((viewId: string) => applyViews((views) => visit(views, viewId)))}
        onPendingAppDiscard={onAppFormCancel}
        scriptsRegion={scriptsRegion}
        noScripts={noScripts}
      />
      <SidebarFoot
        colorMode={colorMode}
        onToggleColorMode={onToggleColorMode}
        zoom={zoom}
        onZoom={isDesktopMac ? onZoom : undefined}
        gitRef={runtime.gitRef}
        featurePreviews={featurePreviews}
        onToggleFeaturePreview={onToggleFeaturePreview}
        onShowShortcuts={phoneClosing(onShortcutsClick)}
        phone={isPhone}
      />
    </>
  );

  return (
    <>
      {isPhone ? (
        <>
          <PhoneFinder recent={recent} elsewhere={unseen} open={finder !== undefined} onOpenChange={(open: boolean) => setFinder(open ? "first" : undefined)} />
          <PhoneFrame
            location={<PhoneLocation current={recent[0]} />}
            drawer={sidebar}
            drawerOpen={phoneSidebarOpen}
            onDrawerOpenChange={setPhoneSidebarOpen}
            action={action}
            script={phoneScript}
            runRef={setRunSlot}
            notice={agentNotice}
            onScript={phoneScriptView !== undefined && phoneScriptView.id === currentView?.id}
            editor={<div className="flex min-h-0 flex-1 flex-col">{editorBodies.map((view) => bodyOf(view, phoneScriptView?.id))}</div>}
            console={
              canvasScript && (
                <Console
                  fileId={currentFileId}
                  onAnswer={onAnswerAsk}
                  onCancelAsk={onCancelAsk}
                  onDecide={onDecideApproval}
                  tableViews={tableViews}
                  onTableView={onTableView}
                  onTablePull={onTablePull}
                  onTableCells={onTableCells}
                  onRunScript={onRunScriptCell}
                  onRevealVariable={onRevealVariable}
                  onClear={currentFileId ? () => onClearConsole(currentFileId) : undefined}
                  present={present}
                  onPresented={() => setPresent(undefined)}
                  phone
                  runSlot={runSlot}
                  panes={panes}
                  script={canvasScript}
                />
              )
            }
          >
            {otherBodies.map((view) => bodyOf(view))}
          </PhoneFrame>
        </>
      ) : (
        <div
          className="fixed inset-0 flex flex-col bg-chrome text-foreground"
          style={{
            overflow,
            WebkitOverflowScrolling: isNarrow ? "touch" : undefined,
            overscrollBehavior: isNarrow ? "contain" : "none",
          }}
        >
          <SidebarToggle reserveTrafficLights={isDesktopMac} collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((collapsed) => !collapsed)} />
          <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
            {!sidebarCollapsed && (
              <div
                style={{
                  width: isNarrow ? 250 : sidebarWidth,
                  minWidth: sidebarMinWidth,
                  maxWidth: 600,
                  display: "flex",
                  flexDirection: "column",
                  flexShrink: 0,
                  overflow: "hidden",
                }}
              >
                {sidebar}
              </div>
            )}
            <Splitter orientation="vertical" label="Resize the sidebar" quiet onResize={onSidebarResize} hitAreaSize={sidebarCollapsed ? 12 : undefined} />
            {/* The work area is a sheet laid on the frame: rounded where it meets the
                sidebar, and set apart from it by tone alone. */}
            <div
              role="main"
              className={cn("overflow-hidden bg-background", !sidebarCollapsed && "rounded-l-[10px]")}
              style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: mainMinWidth, minHeight: 0 }}
            >
              <CommandRow
                leftInset={commandRowInset}
                history={<HistoryButtons backTo={beenRows[0]?.name} forwardTo={forwardName} onGo={go} />}
                finder={
                  <Finder
                    recent={recent}
                    elsewhere={unseen}
                    open={finder !== undefined}
                    onOpenChange={(open: boolean) => setFinder(open ? "first" : undefined)}
                    highlightPrevious={finder === "previous"}
                  />
                }
                fileActions={fileActions}
                viewsRef={setViewsSlot}
                runRef={setRunSlot}
                action={action}
              />
              {agentNotice}
              <PaneGrid panes={currentIsEditor ? panes : undefined} logPlace={logPlace} fullScreen={currentIsEditor && fullScreen}>
                <div
                  className="min-h-0 min-w-0 flex-col"
                  // Hidden rather than dropped: an editor unmounted is an editor disposed.
                  style={{ gridArea: "code", display: currentIsEditor && !panes.includes("code") ? "none" : "flex", overflow }}
                >
                  {bodies.map((view) => bodyOf(view))}
                </div>
                {canvasScript && (
                  <Console
                    fileId={currentFileId}
                    reserveTrafficLights={isDesktopMac}
                    onAnswer={onAnswerAsk}
                    onCancelAsk={onCancelAsk}
                    onDecide={onDecideApproval}
                    tableViews={tableViews}
                    onTableView={onTableView}
                    onTablePull={onTablePull}
                    onTableCells={onTableCells}
                    onRunScript={onRunScriptCell}
                    onRevealVariable={onRevealVariable}
                    onClear={currentFileId ? () => onClearConsole(currentFileId) : undefined}
                    present={present}
                    onPresented={() => setPresent(undefined)}
                    runControl={runButton}
                    script={canvasScript}
                    panes={panes}
                    name={currentView && viewIdentity(currentView, drafts).name}
                    fullScreen={fullScreen}
                    onFullScreen={setFullScreen}
                    logPlace={logPlace}
                    onLogPlace={setLogPlace}
                    onMarkCode={onMarkCode}
                    viewsSlot={viewsSlot}
                    runSlot={runSlot}
                  />
                )}
              </PaneGrid>
            </div>
          </div>
        </div>
      )}
      {/* Naming a draft is what moves it into Files, so the sheet asks for the
          two things a file has that a draft doesn't: a name and a folder.
          Renaming a file is not this sheet — a file has both already, so its
          name is typed in the row it is in. */}
      {nameSheet && (
        <Dialog
          title="Save as file"
          onClose={() => {
            setNameSheet(null);
            setNameSheetError(undefined);
          }}
          footerButtons={[
            { content: "Cancel", onClick: () => setNameSheet(null) },
            { content: "Save", variant: "default", onClick: onConfirmNameSheet },
          ]}
        >
          <FormControl>
            <FormControl.Label>Name</FormControl.Label>
            <div className="relative">
              {/* A draft reads as a call name and a file as a filename;
                  proposing the filename from the derived name is what keeps the
                  section from splitting into two conventions. */}
              <Input
                autoFocus
                className="pr-9 font-mono"
                value={nameSheet.name}
                onChange={(e) => setNameSheet((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void onConfirmNameSheet();
                  }
                }}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-sm text-muted-foreground">.ts</span>
            </div>
          </FormControl>
          <FolderField
            value={nameSheet.folder}
            folders={scriptFolders}
            onChange={(folder) => setNameSheet((prev) => (prev ? { ...prev, folder } : prev))}
            onSubmit={() => void onConfirmNameSheet()}
          />
          {nameSheetError && (
            <FormControl>
              <FormControl.Validation variant="error">{nameSheetError}</FormControl.Validation>
            </FormControl>
          )}
        </Dialog>
      )}
      {askPrompt && (
        <Dialog
          title="Input"
          onClose={() => {
            askPrompt.reject(new AskCancelledError());
            setAskPrompt(null);
          }}
          footerButtons={[
            {
              content: "Cancel",
              onClick: () => {
                askPrompt.reject(new AskCancelledError());
                setAskPrompt(null);
              },
            },
            {
              content: "Submit",
              variant: "default",
              onClick: () => submitAskPrompt(),
            },
          ]}
        >
          <FormControl>
            <FormControl.Label>{askPrompt.question.question}</FormControl.Label>
            {askPrompt.question.answerType === "selectMany" ? (
              <div className="flex flex-col gap-2">
                {(askPrompt.question.choices ?? []).map((choice, index) => (
                  <label key={index} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={askPrompt.picked.includes(choice)}
                      onCheckedChange={(checked) =>
                        setAskPrompt((prev) =>
                          prev
                            ? { ...prev, problem: undefined, picked: checked ? [...prev.picked, choice] : prev.picked.filter((picked) => picked !== choice) }
                            : prev,
                        )
                      }
                    />
                    {choice}
                  </label>
                ))}
                {askPrompt.question.other && (
                  <Input
                    placeholder="Something else…"
                    value={askPrompt.value}
                    onChange={(e) => setAskPrompt((prev) => (prev ? { ...prev, typing: true, value: e.target.value, problem: undefined } : prev))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        submitAskPrompt();
                      }
                    }}
                  />
                )}
              </div>
            ) : askPrompt.question.answerType === "select" ? (
              <>
                <Select
                  value={askPrompt.typing ? OTHER_CHOICE : askPrompt.value}
                  onValueChange={(value) =>
                    setAskPrompt((prev) =>
                      prev
                        ? value === OTHER_CHOICE
                          ? { ...prev, typing: true, value: "", problem: undefined }
                          : { ...prev, typing: false, value: value ?? "", problem: undefined }
                        : prev,
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue>{(value: string) => (value === OTHER_CHOICE ? "Something else…" : value)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(askPrompt.question.choices ?? []).map((choice, index) => (
                      <SelectItem key={index} value={choice}>
                        {choice}
                      </SelectItem>
                    ))}
                    {askPrompt.question.other && <SelectItem value={OTHER_CHOICE}>Something else…</SelectItem>}
                  </SelectContent>
                </Select>
                {askPrompt.typing && (
                  <Input
                    autoFocus
                    placeholder="Something else…"
                    value={askPrompt.value}
                    onChange={(e) => setAskPrompt((prev) => (prev ? { ...prev, value: e.target.value, problem: undefined } : prev))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        submitAskPrompt();
                      }
                    }}
                  />
                )}
              </>
            ) : (
              <Input
                autoFocus
                inputMode={askPrompt.question.answerType === "int" ? "numeric" : undefined}
                placeholder={answerPlaceholder(askPrompt.question.answerType)}
                value={askPrompt.value}
                onChange={(e) => setAskPrompt((prev) => (prev ? { ...prev, value: e.target.value, problem: undefined } : prev))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitAskPrompt();
                  }
                }}
              />
            )}
            {askPrompt.problem && <FormControl.Validation variant="error">{askPrompt.problem}</FormControl.Validation>}
          </FormControl>
        </Dialog>
      )}
      {approvePrompt && (
        // Dismissing the dialog is not approving.
        <Dialog
          title="Approve call"
          onClose={() => {
            approvePrompt.reject(new ApprovalRejectedError());
            setApprovePrompt(null);
          }}
          footerButtons={[
            {
              content: "Stop",
              onClick: () => {
                approvePrompt.reject(new ApprovalRejectedError());
                setApprovePrompt(null);
              },
            },
            {
              content: `Approve all ${approvePrompt.call.method}`,
              variant: "secondary",
              onClick: () => {
                approvePrompt.resolve("all");
                setApprovePrompt(null);
              },
            },
            {
              content: "Approve",
              variant: "default",
              onClick: () => {
                approvePrompt.resolve("approved");
                setApprovePrompt(null);
              },
            },
          ]}
        >
          <div className="flex flex-col gap-2 font-mono text-xs">
            <div className="text-foreground">{approvePrompt.call.method}</div>
            <pre className="max-h-64 overflow-auto rounded-md border border-border bg-background px-2.5 py-2 leading-relaxed text-foreground">
              {approvePrompt.call.request}
            </pre>
          </div>
        </Dialog>
      )}
      {linkPrompt && (
        <ParameterSheet
          // A second deeplink arriving while this one is on screen is a different question,
          // so it gets a different sheet rather than the first one's fields.
          key={`${linkPrompt.script.path}?${new URLSearchParams(linkPrompt.input).toString()}`}
          door="arrived"
          fileName={linkPrompt.script.name}
          address={scriptName(linkPrompt.script)}
          parameters={Object.keys(linkPrompt.input)}
          values={linkPrompt.input}
          onRun={(input) => void runLinkedScript(linkPrompt.script, input, { screen: "take" })}
          onClose={() => setLinkPrompt(null)}
        />
      )}
      {linkSheet && (
        <ParameterSheet
          door="copy"
          fileName={linkSheet.script.name}
          address={scriptName(linkSheet.script)}
          parameters={linkSheet.parameters}
          onClose={() => setLinkSheet(null)}
        />
      )}
      {runPrompt && (
        <ParameterSheet
          door="run"
          fileName={runPrompt.fileName}
          parameters={runPrompt.parameters}
          values={lastRunInput(runPrompt.fileId)}
          onRun={(input) => onRunCurrentTab(input)}
          onClose={() => setRunPrompt(null)}
        />
      )}
      <Announcer />
      {/* A floating surface, so it is opaque: at 10% the destructive tint let the
          console header read straight through the message it was covering. */}
      {fileError && (
        <div
          role="alert"
          className="fixed left-1/2 top-12 z-[1000] flex max-w-[640px] -translate-x-1/2 items-start gap-2 rounded-md border border-destructive/40 bg-popover px-3 py-2 shadow-lg"
        >
          <TriangleAlert size={16} className="mt-0.5 shrink-0 text-destructive" />
          <span className="min-w-0 break-words text-sm text-destructive">{fileError}</span>
          <IconButton icon={X} aria-label="Dismiss" size="xs" variant="ghost" onClick={() => setFileError(undefined)} />
        </div>
      )}
    </>
  );
}

function FolderField({ value, folders, onChange, onSubmit }: { value: string; folders: string[]; onChange: (folder: string) => void; onSubmit: () => void }) {
  const known = value === "" || folders.includes(value);
  const [typing, setTyping] = useState(!known);

  return (
    <FormControl>
      <FormControl.Label>Folder</FormControl.Label>
      {typing ? (
        <Input
          autoFocus
          className="font-mono"
          placeholder="reports"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onSubmit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setTyping(false);
              onChange("");
            }
          }}
        />
      ) : (
        <Select
          value={value}
          onValueChange={(next: string | null) => {
            if (next === NEW_FOLDER) {
              onChange("");
              setTyping(true);
              return;
            }
            onChange(next ?? "");
          }}
        >
          <SelectTrigger>
            <span className="flex min-w-0 items-center gap-2">
              <Folder size={15} className="shrink-0 text-muted-foreground" />
              <span className="truncate">{value || "Files"}</span>
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">Files</SelectItem>
            {folders.map((folder) => (
              <SelectItem key={folder} value={folder}>
                {folder}
              </SelectItem>
            ))}
            <SelectItem value={NEW_FOLDER}>New folder…</SelectItem>
          </SelectContent>
        </Select>
      )}
    </FormControl>
  );
}

// A value no folder can have, so picking it can't collide with one.
const NEW_FOLDER = "\u0000new";

// `result` is a value the script returned, which a script is not supposed to do —
// carried so the report can correct it rather than swallow it.
interface McpRunReport {
  console: string[];
  result?: unknown;
  error?: string;
  methodCalls: unknown[];
  blocks?: unknown[];
  // What the type checker made of the script. A run reports them; it is never
  // stopped by one (see scriptDiagnostics).
  diagnostics?: ScriptDiagnostic[];
}

function toBlockLog(block: Block) {
  const table = block.kind === "table" ? block : undefined;
  return {
    kind: block.kind,
    label: blockLabel(block),
    // Siri says this aloud.
    text: block.kind === "text" ? plainText(block.text) : undefined,
    columns: table?.columns,
    rows: table?.rows.length,
    // An agent has nobody to press Next, so it is told the rows are a page rather
    // than the set.
    more: table?.live === true && table.exhausted !== true ? true : undefined,
    // A cell that is a function is fetched when its row is drawn, and past the first
    // page nobody drew this one.
    ...countCells(table),
  };
}

function countCells(table: TableBlock | undefined): { pending?: number; failed?: number } {
  let pending = 0;
  let failed = 0;
  for (const row of Object.values<{ [column: number]: CellStatus }>(table?.cells ?? {})) {
    for (const status of Object.values<CellStatus>(row)) {
      if (status.error === undefined) pending++;
      else failed++;
    }
  }
  return { pending: pending || undefined, failed: failed || undefined };
}

function toMethodCallLog(call: MethodCall) {
  return {
    app: call.http ? undefined : call.appName,
    service: call.service.name,
    method: call.method.name,
    // What the call was, where a service and a method are not it. The agent reads the
    // report rather than the log, so the request line has to be in it.
    http: call.http && fetchRequestLine(call.http.method, call.http.url),
    // The API's time when Kaja measured it — what an agent reasoning about
    // latency wants — the round trip when nothing did.
    durationMs: callDurationMs(call),
    input: call.input,
    output: call.output,
    failure:
      call.error === undefined ? undefined : { ...classifyFailure(call.error), missingVariables: call.missingVariables?.map((variable) => variable.name) },
  };
}
