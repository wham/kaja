import { Bot, ChevronsUpDown, Maximize2, Minimize2, PanelBottom, PanelRight, Trash2 } from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ApproveGesture, CellRun } from "./blocks";
import { Calls } from "./Calls";
import { callErrorCode, dotClass, formatDuration } from "./callFormat";
import { formatClockTime, formatDayLabel, formatElapsed, isSameDay } from "./callTime";
import { Canvas, CanvasScript, useScriptReading } from "./Canvas";
import { cn } from "./cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/dropdown-menu";
import { IconButton } from "./components/icon-button";
import { Spinner } from "./components/spinner";
import { consoles } from "./consoles";
import { callLabel } from "./kaja";
import { logHasPlace, PaneToggles } from "./Panes";
import { LogPlace } from "./paneShares";
import { lastRunInput, runInputLabel } from "./runInput";
import { TRAFFIC_LIGHTS_INSET } from "./SidebarToggle";
import { scheduleNote } from "./Stats";
import {
  callRows,
  drewAndCalled,
  ConsoleTab,
  failedCallsLabel,
  followSelection,
  LogFloor,
  presentRun,
  printedCounts,
  RunGroup,
  RunSelection,
  ConsoleItem,
  isScriptError,
  streamEntries,
} from "./runs";
import { hasSteps } from "./scriptSteps";
import { offerPane, Pane, runPane, showPane, togglePane } from "./scriptView";
import { matchesShortcut, useShortcutLabel } from "./shortcuts";
import { drewInOrder, isOutdated, readsOnto } from "./stepRuns";
import { Stream } from "./Stream";
import { CellRef, TableView } from "./tableView";

export type { ConsoleItem } from "./runs";

// The dropdown is a fixed 420px and scrolls after eight rows, so a long session
// never turns the console header into a full-height surface.
const RUN_ROW_HEIGHT = 32;
const MAX_VISIBLE_RUN_ROWS = 8;
// Utilities carry no resting chrome: they are worth no more weight than the tabs
// beside them.
const utilityButtonClass = "h-6 w-6 rounded-md hover:bg-accent hover:text-foreground";

/**
 * Why a run nobody pressed Run for is on screen, which is the one thing the two doors
 * that start one disagree about. A deeplink arrives from outside the window, so its
 * run `take`s the screen the moment it draws; a table cell was clicked inside one, so
 * its run only `keep`s the size it was clicked at.
 */
export interface RunPresentation {
  runId: string;
  screen: "take" | "keep";
  /**
   * The size the click was made at, which `keep` restores. A panel is as much a size
   * as the screen is, so a click made at one presents too — without that the run is
   * started and never shown, and the console goes on drawing the run before it.
   */
  fullScreen?: boolean;
}

/**
 * The window given over to the script: the views it has on, or for a run that arrived on
 * its own, what that run drew.
 */
export type ConsoleScreen = "panes" | "run";

interface ConsoleProps {
  // The whole scope: the runs are that file's runs, and changing it swaps consoles
  // rather than reporting a new run.
  fileId?: string;
  reserveTrafficLights?: boolean;
  onAnswer: (blockId: string, answers: string[]) => void;
  onCancelAsk: (blockId: string) => void;
  onDecide: (blockId: string, gesture: ApproveGesture) => void;
  tableViews: { [blockId: string]: TableView };
  onTableView: (blockId: string, view: TableView) => void;
  onTablePull: (blockId: string, search: string, want: number) => void;
  onTableCells: (blockId: string, cells: CellRef[]) => void;
  // What a table cell naming another script does when it is clicked, and the size it
  // was clicked at.
  onRunScript: (run: CellRun, fullScreen: boolean) => void;
  // Where a failed call's missing variable is fixed.
  onRevealVariable: (name: string) => void;
  onClear?: () => void;
  // A run nobody pressed Run for, worth showing rather than leaving in a panel.
  // One-shot — `onPresented` is called once it has been shown, and once it is clear
  // it never will be.
  present?: RunPresentation;
  onPresented?: () => void;
  // So a run can be started again from full screen rather than only from the command
  // row the canvas covers.
  runControl?: React.ReactNode;
  // The views on screen, of which the code is the window's own to draw.
  panes: readonly Pane[];
  // Absent on a phone, where a view is the screen already.
  screen?: ConsoleScreen;
  onScreen?: (screen: ConsoleScreen | undefined) => void;
  logPlace?: LogPlace;
  onLogPlace?: (place: LogPlace) => void;
  // Lights a call's lines in the code, scrolling to them for one somebody picked.
  onMarkCode?: (range: { from: number; to: number } | undefined, scroll: boolean) => void;
  phone?: boolean;
  script: CanvasScript;
}

/**
 * A console belongs to a script and holds its runs, each read on the
 * script's canvas and in the log of its calls. What it draws is cells of the grid the code stands in (`PaneGrid`).
 * What it reads is not React state — a run is a buffer the store appends to, and this is the
 * only thing in the window that subscribes to it, so a thousand calls repaint the
 * console and nothing else.
 */
export function Console({
  fileId,
  reserveTrafficLights,
  onAnswer,
  onCancelAsk,
  onDecide,
  tableViews,
  onTableView,
  onTablePull,
  onTableCells,
  onRunScript,
  onRevealVariable,
  onClear,
  present,
  onPresented,
  runControl,
  panes,
  screen,
  onScreen,
  logPlace = "right",
  onLogPlace,
  onMarkCode,
  phone = false,
  script,
}: ConsoleProps) {
  useSyncExternalStore(
    useCallback((notify: () => void) => (fileId === undefined ? () => {} : consoles.subscribeFile(fileId, notify)), [fileId]),
    useCallback(() => consoles.fileVersion(fileId), [fileId]),
  );

  const { buffer } = script;
  const runLabel = useShortcutLabel("run");
  const file = consoles.file(fileId);
  const groups = file.groups;
  const selection = file.selection;
  const activeTab = file.tab;
  const closedStrings = file.closedStrings;
  const newest = groups[groups.length - 1];

  const [now, setNow] = useState(Date.now());
  /**
   * Whether the log is following the run, like a terminal.
   *
   * The ref is the answer and the state only redraws the chip: a run appends between
   * two of your wheel events, and anything reading this from a render would still be
   * following on the frame that scrolls the log back down under your hands.
   */
  const tailingRef = useRef(true);
  const [tailing, setTailingState] = useState(true);
  const setTailing = useCallback((next: boolean) => {
    if (tailingRef.current === next) return;
    tailingRef.current = next;
    setTailingState(next);
  }, []);

  // A size rather than a mode: the run keeps running, and the views that are on stay on.
  const fullScreen = screen !== undefined;
  // Carried across entering and leaving, so the way back lands where you left.
  const streamScroll = useRef(0);
  const streamFollow = useRef<string | undefined>(undefined);

  // A settled call shows the wall-clock time it was made, which never changes, so the
  // clock only runs while something is still going.
  const ticking = groups.some((group) => group.running || group.inFlight);

  useEffect(() => {
    if (!ticking) return;
    const interval = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(interval);
  }, [ticking]);

  const revealed = file.revealed;
  const onSelect = useCallback((next: RunSelection | null) => consoles.setSelection(fileId, next, Date.now()), [fileId]);
  const onTabChange = useCallback((tab: ConsoleTab) => consoles.setTab(fileId, tab, Date.now()), [fileId]);
  const onToggleString = useCallback((key: string) => consoles.toggleString(fileId, key, Date.now()), [fileId]);
  const show = useCallback((pane: Pane) => showPane(buffer, pane, phone), [buffer, phone]);
  const onStats = useCallback((open: boolean) => consoles.setStats(fileId, open, Date.now()), [fileId]);

  // A phone's view is its screen already.
  const enterFullScreen = useCallback(() => (phone ? show("canvas") : onScreen?.("panes")), [phone, show, onScreen]);

  // What tells a run arriving apart from a call arriving inside the one already on
  // screen, and both apart from the console being handed a different file.
  const followedRef = useRef<{ fileId?: string; runId?: string }>({});

  useEffect(() => {
    const sameFile = followedRef.current.fileId === fileId;
    const isNewRun = sameFile && followedRef.current.runId !== newest?.run.id;
    const arrived = !sameFile || isNewRun;
    followedRef.current = { fileId, runId: newest?.run.id };
    // Pressing Run is a request to watch what it does, and so is opening another file.
    if (arrived) setTailing(true);
    // Arriving at another file is not a run arriving: its own selection has just been
    // restored.
    const next = followSelection(selection, groups, isNewRun, tailingRef.current);
    if (next?.runId !== selection?.runId || next?.itemId !== selection?.itemId) onSelect(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, file.version, tailing]);

  // A phone opens a file that has been run on its run.
  useLayoutEffect(() => {
    if (phone && groups.length > 0) showPane(buffer, runPane(buffer), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone, buffer]);

  // A run starting is a request to watch it. Only a live one: the runs a file kept from
  // last time arrive settled.
  const live = newest?.running ? newest.run : undefined;
  useLayoutEffect(() => {
    if (live === undefined) return;
    // Run pressed right after an edit is a run of steps that haven't been read yet.
    read();
    if (phone) showPane(buffer, runPane(buffer), true);
    else offerPane(buffer, runPane(buffer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone, buffer, live?.id]);
  // A perf test is run for its numbers, which are the log's.
  const measuring = live?.perf !== undefined;
  useLayoutEffect(() => {
    if (measuring && !phone) offerPane(buffer, "log");
  }, [measuring, phone, buffer, live?.id]);

  const selectedGroup = file.selectedGroup;
  const logFloor = file.logFloor;
  // The merge is a walk of two ordered lists, but it is read on every repaint of a run
  // that may be thousands long, and both sides only ever grow at the end.
  const rows = useMemo(
    () => (selectedGroup ? callRows(selectedGroup, logFloor) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedGroup, selectedGroup?.calls.length, selectedGroup?.printed.length, logFloor],
  );
  const printed = useMemo(() => (selectedGroup ? printedCounts(selectedGroup) : { lines: 0, errors: 0 }), [selectedGroup, selectedGroup?.printed.length]);
  const [reading, read] = useScriptReading(buffer);
  const stepped = hasSteps(reading?.steps);
  const marks = reading?.marks;
  const outdated = isOutdated(selectedGroup, marks);
  // Asked of every run of this script the file has kept, so one that draws from its
  // helpers is not laid out as steps until the moment it proves that it does.
  const outOfOrder = stepped && marks !== undefined && groups.some((group) => readsOnto(group, marks) && !drewInOrder(group, marks, reading!.placed));
  // A run shown the other way than it would be, which is picked for the run on screen.
  const [flipped, setFlipped] = useState<string>();
  const flip = flipped !== undefined && flipped === selectedGroup?.run.id;
  // A run that arrived on its own is there for what it made, so its calls stay out of it.
  const [quiet, setQuiet] = useState<string>();
  const hushed = quiet !== undefined && quiet === selectedGroup?.run.id && !outdated && drewAndCalled(selectedGroup);
  const sameScript: boolean = readsOnto(selectedGroup, marks);
  const starting = selectedGroup?.running === true && selectedGroup.run.steps === undefined && selectedGroup.items.length === 0;
  const fitsSteps = !selectedGroup || sameScript || outdated || starting;
  const ranInOrder = !outdated && (stepped ? !fitsSteps || outOfOrder !== flip : selectedGroup?.drew === true);
  const body: "drawn" | "stream" | "steps" = hushed ? "drawn" : selectedGroup && ranInOrder ? "stream" : "steps";
  const statsOpen = file.statsOpen;
  const onCode = panes.includes("code");
  const onCanvas = panes.includes("canvas");
  const onLog = panes.includes("log");
  const streamed = body === "stream" ? selectedGroup : undefined;
  const entries = useMemo(
    () => (streamed ? streamEntries(streamed, logFloor) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streamed, streamed?.items.length, logFloor],
  );
  // A log of one call has nothing to choose between, so the run names the call and the
  // log draws no row. It comes back the moment a second row lands.
  const soleCall = onLog && rows.length === 1 && rows[0].call ? rows[0] : undefined;
  const selectedItem = (selection?.itemId !== undefined ? rows.find((item) => item.id === selection.itemId) : undefined) ?? soleCall;
  const runCall = soleCall?.call ? { name: callLabel(soleCall.call), errorCode: callErrorCode(soleCall.call) } : undefined;
  const waiting = selectedGroup?.awaiting;
  const onLogFloorChange = useCallback((floor: LogFloor) => consoles.setLogFloor(fileId, floor, Date.now()), [fileId]);
  const onShowLogs = useCallback(() => onLogFloorChange("all"), [onLogFloorChange]);
  const onShowPrinted = useCallback(() => {
    onLogFloorChange("all");
    show("log");
  }, [onLogFloorChange, show]);
  const onOpenStats = useCallback(() => {
    onStats(true);
    show("log");
  }, [onStats, show]);

  const showOnCanvas = useCallback(
    (item: ConsoleItem) => {
      show("canvas");
      consoles.reveal(fileId, item, "canvas", Date.now());
    },
    [show, fileId],
  );
  const placed = reading?.placed;
  const hasStep = useCallback(
    (item: ConsoleItem | undefined) => sameScript && item?.at !== undefined && placed?.has(item.at.mark) === true,
    [sameScript, placed],
  );
  const onShowOnCanvas = useCallback(() => selectedItem && showOnCanvas(selectedItem), [selectedItem, showOnCanvas]);
  // What stopped the run, or what it is stopped on.
  const onGoToCanvas = useCallback(() => {
    const item = selectedGroup?.awaiting ?? selectedGroup?.drawn.find(isScriptError);
    if (item) showOnCanvas(item);
  }, [selectedGroup, showOnCanvas]);

  const selectRun = useCallback(
    (group: RunGroup) => {
      setTailing(true);
      onSelect({ runId: group.run.id, itemId: group.calls[group.calls.length - 1]?.id });
    },
    [onSelect],
  );

  // Previous run and next run, which step through this file's runs without opening
  // the dropdown.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const step = matchesShortcut(event, "previousRun") ? -1 : matchesShortcut(event, "nextRun") ? 1 : 0;
      if (step === 0) return;
      if (groups.length === 0) return;
      event.preventDefault();
      const index = groups.findIndex((group) => group.run.id === selection?.runId);
      const from = index === -1 ? groups.length - 1 : index;
      const next = Math.max(0, Math.min(groups.length - 1, from + step));
      selectRun(groups[next]);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [groups, selection?.runId, selectRun]);

  // A request for that call's place in the complete record, which only the log has.
  const selectFromCanvas = useCallback(
    (itemId: string) => {
      const item = selectedGroup?.items.find((candidate) => candidate.id === itemId);
      if (!item) return;
      setTailing(false);
      consoles.reveal(fileId, item, "log", Date.now());
      show("log");
    },
    [selectedGroup, fileId, show, setTailing],
  );

  // Full screen belongs to the run you were reading. Before the paint rather than
  // after it, so the file being handed over is never drawn at the size of the one
  // before it — which is also what lets a size be carried across, below.
  useLayoutEffect(() => {
    onScreen?.(undefined);
  }, [fileId, onScreen]);

  const leaveFullScreen = useCallback(() => {
    onScreen?.(undefined);
    setQuiet(undefined);
  }, [onScreen]);

  // A click is made at a size, and the size is part of what was clicked.
  const onRunScriptCell = useCallback((run: CellRun) => onRunScript(run, fullScreen), [onRunScript, fullScreen]);

  /**
   * A run that arrived from a deeplink is shown rather than left in a panel: the moment
   * it draws, the canvas takes the window. It waits for that first block rather than
   * opening on an empty screen, and a run that ends without drawing is dropped. A run a
   * cell started asks for nothing of the sort — it keeps the screen it was clicked at,
   * at once and whatever it goes on to draw.
   *
   * Declared after the effect that clears full screen, so a fresh file's reset cannot
   * land on top of the presentation it was opened for.
   */
  useLayoutEffect(() => {
    if (present === undefined) return;
    const group = groups.find((candidate) => candidate.run.id === present.runId);
    const presentation = present.screen === "keep" ? (group ? "present" : "wait") : presentRun(group);
    if (presentation === "wait") return;
    if (presentation === "present" && group) {
      if (selection?.runId !== group.run.id) onSelect({ runId: group.run.id, itemId: group.calls[group.calls.length - 1]?.id });
      if (present.screen === "keep") onScreen?.(present.fullScreen === true ? "panes" : undefined);
      else {
        if (phone) show("canvas");
        else onScreen?.("run");
        setQuiet(group.run.id);
      }
    }
    onPresented?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present, file.version]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (matchesShortcut(event, "fullScreenRun")) {
        if (phone || (!selectedGroup && !fullScreen)) return;
        event.preventDefault();
        if (fullScreen) leaveFullScreen();
        else enterFullScreen();
        return;
      }
      // Esc is the screen's only when nothing else wanted it: a focused ask field cancels
      // its question first, and a held call refuses itself.
      if (event.key === "Escape" && fullScreen && !event.defaultPrevented) {
        event.preventDefault();
        leaveFullScreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedGroup, fullScreen, enterFullScreen, leaveFullScreen, phone]);

  // Set by a row somebody picked, which is worth scrolling the code for where following
  // the run is not.
  const picked = useRef<string | undefined>(undefined);
  // Picking a row is a decision to read it, so the log stops moving under it.
  const selectRow = useCallback(
    (itemId: string) => {
      if (!selectedGroup) return;
      setTailing(false);
      onSelect({ runId: selectedGroup.run.id, itemId });
      picked.current = itemId;
      const item = onCanvas && !phone ? selectedGroup.calls.find((call) => call.id === itemId) : undefined;
      if (item && hasStep(item)) consoles.reveal(fileId, item, "canvas", Date.now());
    },
    [selectedGroup, onSelect, onCanvas, phone, hasStep, fileId],
  );

  const called = onCode && onLog && !phone && !soleCall && sameScript ? selectedItem?.at?.mark : undefined;
  const { at: from, end: to } = (called !== undefined && marks?.list[called]) || {};
  useEffect(() => {
    onMarkCode?.(from !== undefined && to !== undefined ? { from, to } : undefined, picked.current === selectedItem?.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onMarkCode, from, to, selectedItem?.id]);

  const payload = { activeTab, closedStrings, onTabChange, onToggleString, onRevealVariable };
  const canvas = (note: React.ReactNode) =>
    reading ? (
      <Canvas
        key={fileId}
        script={script}
        reading={reading}
        onRead={read}
        group={outdated ? undefined : selectedGroup}
        fullScreen={fullScreen}
        note={note}
        payload={payload}
        revealed={revealed}
        marked={onLog && !phone ? selection?.itemId : undefined}
        onOpenLog={selectFromCanvas}
        onShowPrinted={onShowPrinted}
        blocks={{
          onAnswer,
          onCancelAsk,
          onDecide,
          onOpenStats,
          tableViews,
          onTableView,
          onTablePull,
          onTableCells,
          onRunScript: onRunScriptCell,
        }}
      />
    ) : (
      <Blank>
        <div>This script has to parse before its canvas can be drawn.</div>
      </Blank>
    );

  // The log is the one view with anything to say about a run the steps have outgrown.
  const namesRun = groups.length > 0 && (onLog || groups.some((group) => !isOutdated(group, marks)));
  // Run repeats these, and with no run on screen nothing else says so.
  const repeated = namesRun || fileId === undefined ? undefined : runInputLabel(lastRunInput(fileId));
  const said =
    !selectedGroup || (hushed && !phone)
      ? undefined
      : hushed
        ? { text: "Its calls are left out.", flip: stepped ? "Show the whole script" : "Show its calls" }
        : fitsSteps && !outdated && outOfOrder
          ? flip
            ? { text: "The script draws from its functions, so it ran in another order.", flip: "Show as it ran" }
            : { text: "Shown in the order it ran.", flip: "Show in script order" }
          : undefined;
  const note = said && (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {said.text}
      <button
        type="button"
        className="underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => (hushed ? setQuiet(undefined) : setFlipped(flip ? undefined : selectedGroup?.run.id))}
      >
        {said.flip}
      </button>
    </div>
  );
  // Kept once it has been on screen, so going back finds it as it was.
  const kept = useRef<{ fileId?: string; panes: Set<Pane> }>({ panes: new Set() });
  if (kept.current.fileId !== fileId) kept.current = { fileId, panes: new Set() };
  for (const pane of panes) kept.current.panes.add(pane);
  const cell = (pane: Pane, body: React.ReactNode) =>
    kept.current.panes.has(pane) && (
      <div
        data-testid={`console-${pane}`}
        className={cn("relative min-h-0 min-w-0 flex-col bg-background", panes.includes(pane) ? "flex" : "hidden", phone && "flex-1")}
        style={{ gridArea: pane }}
      >
        {body}
      </div>
    );
  const cells = (
    <>
      {cell(
        "canvas",
        body === "steps" || !selectedGroup ? (
          canvas(note ?? (repeated && <div className="truncate font-mono text-xs text-muted-foreground">Last run with {repeated}</div>))
        ) : (
          <>
            {note && <div className="shrink-0 px-3 pt-3">{note}</div>}
            <Stream
              group={selectedGroup}
              fullScreen={fullScreen}
              entries={entries}
              now={now}
              payload={payload}
              onAnswer={onAnswer}
              onCancelAsk={onCancelAsk}
              onDecide={onDecide}
              onSelectCall={selectFromCanvas}
              onFullScreen={enterFullScreen}
              onOpenStats={onOpenStats}
              scrollRef={streamScroll}
              followRef={streamFollow}
              revealed={revealed}
              tableViews={tableViews}
              onTableView={onTableView}
              onRunScript={onRunScriptCell}
              onTablePull={onTablePull}
              onTableCells={onTableCells}
            />
          </>
        ),
      )}
      {cell(
        "log",
        selectedGroup ? (
          <Calls
            wide={logPlace === "bottom" && logHasPlace(panes)}
            statsOpen={statsOpen}
            onStats={onStats}
            onLogFloorChange={onLogFloorChange}
            onShowOnCanvas={phone && hasStep(selectedItem) ? onShowOnCanvas : undefined}
            group={selectedGroup}
            rows={rows}
            selectedItemId={selection?.itemId}
            activeTab={activeTab}
            closedStrings={closedStrings}
            selectedItem={selectedItem}
            sole={soleCall !== undefined}
            waiting={waiting !== undefined}
            logFloor={logFloor}
            printed={printed}
            now={now}
            version={file.version}
            tailing={tailing}
            tailingRef={tailingRef}
            onTailingChange={setTailing}
            onSelectRow={selectRow}
            onTabChange={onTabChange}
            onToggleString={onToggleString}
            onShowLogs={onShowLogs}
            onGoToCanvas={outdated ? undefined : onGoToCanvas}
            onRevealVariable={onRevealVariable}
            revealed={revealed}
          />
        ) : (
          <Blank>
            <div>Run a script to see its calls here. {!phone && <span className="ml-1 font-mono">{runLabel}</span>}</div>
            {repeated && !onCanvas && <div className="max-w-full truncate">Last run with {repeated}</div>}
          </Blank>
        ),
      )}
    </>
  );

  const question = selectedGroup?.awaiting && (
    <button
      type="button"
      data-testid="console-waiting"
      onClick={() => selectedGroup.awaiting && showOnCanvas(selectedGroup.awaiting)}
      className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md bg-amber-500/[0.12] px-2.5 text-xs text-amber-600 outline-none hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-400 max-sm:h-8"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
      Waiting for you
    </button>
  );
  const runSelect = namesRun && (
    <Console.RunSelect
      groups={groups}
      selectedGroup={selectedGroup}
      onSelect={selectRun}
      onClear={onClear}
      now={now}
      call={runCall}
      compact={phone}
      asking={Boolean(question)}
    />
  );

  if (phone) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {runSelect && (
          <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-y border-border px-3">
            {runSelect}
            {question}
          </div>
        )}
        {cells}
      </div>
    );
  }

  const onToggle = (pane: Pane) => {
    if (screen !== "run") return togglePane(buffer, pane);
    // The run had the screen to itself, so a view picked there joins the ones that are on.
    setQuiet(undefined);
    onScreen?.("panes");
    show(pane);
  };
  const title = fullScreen && selectedGroup?.run.title;

  return (
    <>
      {/* What every view on screen shares: which of them are on, and the run two of them read. */}
      <div
        className={cn("@container flex min-w-0 items-center gap-3 overflow-hidden border-b border-border px-3", fullScreen ? "h-[40px]" : "h-[35px]")}
        style={{ gridArea: "header", paddingLeft: fullScreen && reserveTrafficLights ? TRAFFIC_LIGHTS_INSET : undefined }}
      >
        {title && <span className="min-w-0 max-w-[30%] truncate font-mono text-xs text-foreground">{title}</span>}
        <PaneToggles panes={panes} asking={selectedGroup?.awaiting !== undefined} onToggle={onToggle} />
        <div className="ml-auto flex min-w-0 items-center gap-3">
          {/* What the run was told to do, beside the numbers it shaped. */}
          {onLog && statsOpen && selectedGroup?.run.perf !== undefined && (
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground @max-[620px]:hidden">{scheduleNote(selectedGroup.run.perf)}</span>
          )}
          {question}
          {runSelect}
          {fullScreen && runControl}
          {logHasPlace(panes) && (
            <IconButton
              icon={logPlace === "bottom" ? PanelBottom : PanelRight}
              aria-label={logPlace === "bottom" ? "Move the log to the right" : "Move the log to the bottom"}
              variant="ghost"
              size="sm"
              className={cn(utilityButtonClass, "shrink-0")}
              data-testid="console-log-place"
              onClick={() => onLogPlace?.(logPlace === "bottom" ? "right" : "bottom")}
            />
          )}
          {(selectedGroup || fullScreen) && (
            <IconButton
              icon={fullScreen ? Minimize2 : Maximize2}
              aria-label={fullScreen ? "Leave full screen" : "Full screen"}
              variant="ghost"
              size="sm"
              className={cn(utilityButtonClass, "shrink-0", !fullScreen && "@max-[430px]:hidden")}
              data-testid={fullScreen ? "console-fullscreen-leave" : "console-fullscreen"}
              onClick={fullScreen ? leaveFullScreen : enterFullScreen}
            />
          )}
        </div>
      </div>
      {cells}
    </>
  );
}

function Blank({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-4 text-center text-xs text-muted-foreground">{children}</div>;
}

interface RunSelectProps {
  groups: RunGroup[];
  selectedGroup?: RunGroup;
  onSelect: (group: RunGroup) => void;
  onClear?: () => void;
  now: number;
  // The run's only call, said here because the log draws no row for it.
  call?: { name: string; errorCode?: string };
  // Bare text in a row of its own rather than a pill, on the phone's strip.
  compact?: boolean;
  // The question it is waiting on is said beside it, so the pill only says when it ran.
  asking?: boolean;
}

// The pill inherits the status of the run it names, so a waiting or failed run is
// legible without opening the menu.
Console.RunSelect = function ({ groups, selectedGroup, onSelect, onClear, now, call, compact, asking }: RunSelectProps) {
  const [open, setOpen] = useState(false);
  const summary = selectedGroup ? runSummary(selectedGroup, groups, now) : undefined;
  const failed = summary?.failed;
  // A strip has no room for the clock, which the menu says.
  const time = compact && !selectedGroup?.run.stale ? undefined : summary?.time;
  const outcome = asking ? undefined : summary?.outcome;
  const said = [time, outcome].filter(Boolean).join(" · ");
  const detail = said && failed ? `${said} ·` : said;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="console-call-select"
          className={cn(
            "flex min-w-0 items-center gap-2",
            compact ? "h-[28px] shrink" : "h-[26px] rounded-md border bg-muted px-2.5 hover:bg-accent",
            !compact && (summary?.waiting ? "border-amber-500/60" : "border-transparent"),
          )}
          title={summary?.name}
        >
          {/* The mark is not here: it is three times the width of the dot it
              would swap back to, and the pill's whole label steps left as the
              run lands. The log's tail bar, which nothing is aligned to, is
              where it goes. */}
          {summary?.pending && !summary.waiting ? (
            <Spinner className="size-3" />
          ) : (
            <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", summary?.dotClass)} />
          )}
          <span className="shrink-0 font-mono text-xs text-foreground">{summary?.name}</span>
          {call && <span className="min-w-0 truncate font-mono text-xs text-foreground">{call.name}</span>}
          {call?.errorCode && <span className="shrink-0 font-mono text-xs text-destructive">{call.errorCode}</span>}
          {/* What the run carried, because Run repeats it: the values the next press
              will send have to be readable without opening the sheet that sets them. */}
          {summary?.input && (
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={summary.input}>
              {summary.input}
            </span>
          )}
          {summary?.agent && <Bot size={14} className="shrink-0 text-muted-foreground" aria-label="Run by an agent" />}
          {detail && (
            <span className={cn("truncate font-mono text-xs", summary?.waiting ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
              {detail}
            </span>
          )}
          {failed && <span className="shrink-0 font-mono text-xs text-destructive">{failed}</span>}
          {/* Until there is an earlier run, the menu has nothing to pick. */}
          {groups.length > 1 && <ChevronsUpDown size={15} className="shrink-0 text-muted-foreground" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" className="w-[300px] p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-xs tracking-[0.06em] text-muted-foreground">RUNS</span>
          <span className="font-mono text-xs text-muted-foreground">{groups.length}</span>
        </div>
        <div className="overflow-y-auto" style={{ maxHeight: MAX_VISIBLE_RUN_ROWS * RUN_ROW_HEIGHT }}>
          {dayGroupedRows(groups, now).map(({ group, summary, dayLabel }) => (
            <Fragment key={group.run.id}>
              {dayLabel && <div className="px-3 pb-1 pt-2 font-mono text-[11px] text-muted-foreground/70">{dayLabel}</div>}
              <Console.RunRow
                {...summary}
                stale={group.run.stale === true}
                isSelected={group.run.id === selectedGroup?.run.id}
                onSelect={() => onSelect(group)}
              />
            </Fragment>
          ))}
        </div>
        {onClear && (
          <DropdownMenuItem
            className="h-8 gap-2 rounded-none border-t border-border px-3 text-xs text-muted-foreground"
            onSelect={() => {
              onClear();
              setOpen(false);
            }}
          >
            <Trash2 size={15} />
            Clear history
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

interface RunRowProps extends RunSummaryLine {
  stale: boolean;
  isSelected: boolean;
  onSelect: () => void;
}

// Memoized so the tick that counts up an in-flight run only re-renders that run's
// row; every settled row holds a value that no longer changes.
Console.RunRow = memo(function RunRow({ name, detail, failed, input, dotClass: dot, pending, waiting, agent, stale, isSelected, onSelect }: RunRowProps) {
  return (
    <DropdownMenuItem
      data-testid="console-row"
      className={cn("h-8 gap-3 rounded-none px-3", isSelected && "bg-accent", stale && "opacity-75")}
      onSelect={onSelect}
    >
      {pending && !waiting ? <Spinner className="size-3" /> : <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} />}
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="shrink-0 font-mono text-xs text-foreground">{name}</span>
        {input && (
          <span className="truncate font-mono text-xs text-muted-foreground" title={input}>
            {input}
          </span>
        )}
      </div>
      {agent && <Bot size={14} className="shrink-0 text-muted-foreground" aria-label="Run by an agent" />}
      <span className={cn("shrink-0 truncate font-mono text-xs", waiting ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")} title={detail}>
        {detail}
      </span>
      {failed && <span className="-ml-1 shrink-0 font-mono text-xs text-destructive">{failed}</span>}
    </DropdownMenuItem>
  );
});

interface RunSummaryLine {
  name: string;
  time: string;
  outcome?: string;
  // `14:03 · 1.2 s`, `13:51 · waiting`, `13:44 · failed`.
  detail?: string;
  // `2 of 5 failed`, drawn after the detail in the colour it is.
  failed?: string;
  // `id=42 · month=2026-01`, absent on a run that carried nothing.
  input?: string;
  dotClass: string;
  pending: boolean;
  waiting: boolean;
  // A console holds runs of both, so it is the run that says it, not the file.
  agent: boolean;
}

function runSummary(group: RunGroup, groups: RunGroup[], now: number): RunSummaryLine {
  const waiting = group.awaiting !== undefined;
  const time = group.run.stale ? formatStaleTime(group.run.startedAt) : formatClockTime(group.run.startedAt);
  // Still going is a state of the run, not of a call: a script sleeping between two of
  // them is running, and a verdict read off the calls so far would be one the run has
  // not reached.
  // A held call is admitted before its row is written, so a run whose clock is moving
  // for one has nothing in its log to show for it. This line is what the picker lists
  // every run of the file by, which makes it the one place a run not on screen can say
  // what it is doing.
  const elapsed = group.heldCalls > 0 ? `${formatElapsed(now - group.run.startedAt)} · held` : formatElapsed(now - group.run.startedAt);
  const failed = failedCallsLabel(group);
  const outcome = waiting
    ? "waiting"
    : group.running
      ? elapsed
      : failed
        ? undefined
        : group.status === "error"
          ? "failed"
          : formatDuration(group.run.durationMs);
  const statement = outcome ? `${time} · ${outcome}` : time;

  return {
    name: runName(group, groups),
    time,
    outcome,
    detail: failed ? `${statement} ·` : statement,
    failed,
    input: runInputLabel(group.run.input),
    dotClass: cn(waiting ? "bg-amber-500" : dotClass(group.status), group.run.stale && "opacity-50"),
    pending: group.running,
    waiting,
    agent: group.run.origin === "agent",
  };
}

/**
 * A console holds one script's runs, so naming each after that script says the same
 * thing every row. The number is the run's own — a position would renumber as the
 * oldest runs are trimmed.
 */
function runName(group: RunGroup, groups: RunGroup[]): string {
  return `Run ${group.run.number ?? groups.indexOf(group) + 1}`;
}

interface DayGroupedRow {
  group: RunGroup;
  summary: RunSummaryLine;
  // Set on the first row of a day other than today.
  dayLabel?: string;
}

// Newest first, so a label lands on the first row of each day the list moves back
// into; today needs none. Everything under a date header is by definition not live.
function dayGroupedRows(groups: RunGroup[], now: number): DayGroupedRow[] {
  const rows = [...groups].reverse().map((group) => ({ group, summary: runSummary(group, groups, now) }));
  let previousTimestamp = now;
  return rows.map((row) => {
    const timestamp = row.group.run.startedAt;
    const dayLabel = isSameDay(timestamp, previousTimestamp) ? undefined : formatDayLabel(timestamp);
    previousTimestamp = timestamp;
    return { ...row, dayLabel };
  });
}

// A run that isn't live is dated rather than clocked.
function formatStaleTime(timestamp: number): string {
  return isSameDay(timestamp, Date.now()) ? formatClockTime(timestamp) : formatDayLabel(timestamp);
}
