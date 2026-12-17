import { Bot, ChartColumn, Check, ChevronsUpDown, Logs, Maximize2, Minimize2, Trash2 } from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ApproveGesture, CellRun } from "./blocks";
import { callErrorCode, dotClass, formatDuration } from "./callFormat";
import { formatClockTime, formatDayLabel, formatElapsed, isSameDay } from "./callTime";
import { Canvas } from "./Canvas";
import { cn } from "./cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/dropdown-menu";
import { IconButton } from "./components/icon-button";
import { Spinner } from "./components/spinner";
import { consoles, freshReveal } from "./consoles";
import { callLabel } from "./kaja";
import { PhoneConsole } from "./PhoneFrame";
import { RunLog } from "./RunLog";
import { lastRunInput, runInputLabel } from "./runInput";
import { TRAFFIC_LIGHTS_INSET } from "./SidebarToggle";
import { scheduleNote, Stats } from "./Stats";
import {
  callRows,
  choosesOutput,
  ConsoleTab,
  failedCallsLabel,
  followSelection,
  LogFloor,
  outputBody,
  OutputBody,
  OutputHide,
  presentRun,
  printedCounts,
  RunGroup,
  RunSelection,
  streamEntries,
} from "./runs";
import { hasSteps, opensOnSteps } from "./scriptSteps";
import { ScriptViewSwitch } from "./ScriptPane";
import { matchesShortcut, useShortcutLabel } from "./shortcuts";
import { drewInOrder, readsOnto } from "./stepRuns";
import { Steps, StepsScript, useScriptReading } from "./Steps";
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
  // Whether the console sits beside the editor or under it, beside the other
  // control about the room the console is shown in.
  layoutControl?: React.ReactNode;
  // On a phone the console is the screen, beside the script's own: full screen is
  // nothing more than leaving the script for it.
  phone?: PhoneConsole;
  // Set while the script is read as its steps, which is then what the output is drawn on.
  script?: StepsScript;
}

/**
 * A console belongs to a script and holds its runs, and a run is read as one output.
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
  layoutControl,
  phone,
  script,
}: ConsoleProps) {
  useSyncExternalStore(
    useCallback((notify: () => void) => (fileId === undefined ? () => {} : consoles.subscribeFile(fileId, notify)), [fileId]),
    useCallback(() => consoles.fileVersion(fileId), [fileId]),
  );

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

  /**
   * Whether the console has the whole window. A size rather than a mode — the run keeps
   * running, the log keeps recording — so it belongs to the run being read and nothing
   * about it survives a restart. Whatever the output is showing is shown at it: the
   * room is worth as much to a thousand-row log as it is to the canvas.
   */
  const [fullScreen, setFullScreen] = useState(false);
  // Carried across entering and leaving, so the way back lands where you left.
  const canvasScroll = useRef(0);
  const canvasFollow = useRef<string | undefined>(undefined);

  // A settled call shows the wall-clock time it was made, which never changes, so the
  // clock only runs while something is still going.
  const ticking = groups.some((group) => group.running || group.inFlight);

  useEffect(() => {
    if (!ticking) return;
    const interval = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(interval);
  }, [ticking]);

  // Something a step asked for is something being read, so the log stops following the run.
  const revealed = file.revealed;
  useEffect(() => {
    if (freshReveal(revealed) !== undefined) setTailing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed?.seq, setTailing]);

  const onSelect = useCallback((next: RunSelection | null) => consoles.setSelection(fileId, next, Date.now()), [fileId]);
  const onTabChange = useCallback((tab: ConsoleTab) => consoles.setTab(fileId, tab, Date.now()), [fileId]);
  const onToggleString = useCallback((key: string) => consoles.toggleString(fileId, key, Date.now()), [fileId]);
  const onHide = useCallback((hide: OutputHide | undefined) => consoles.setHide(fileId, hide, Date.now()), [fileId]);
  const onStats = useCallback((open: boolean) => consoles.setStats(fileId, open, Date.now()), [fileId]);

  const enterFullScreen = useCallback(() => {
    // The output already has the phone's whole screen; taking it means leaving the
    // script for the run.
    if (phone) {
      phone.onShowRun();
      return;
    }
    setFullScreen(true);
  }, [phone]);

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
  const [reading, read] = useScriptReading(script?.buffer);
  const stepped = reading !== undefined && (phone ? opensOnSteps(reading.steps) : hasSteps(reading.steps));
  const marks = reading?.marks;
  // Asked of every run of this script the file has kept, so one that draws from its
  // helpers is not laid out as steps until the moment it proves that it does.
  const outOfOrder = stepped && marks !== undefined && groups.some((group) => readsOnto(group, marks) && !drewInOrder(group, marks, reading.placed));
  // A run shown the other way than it would be, which is picked for the run on screen.
  const [flipped, setFlipped] = useState<string>();
  const flip = flipped !== undefined && flipped === selectedGroup?.run.id;
  // A run that arrived on its own is there for what it made, so its calls stay out of it.
  const [quiet, setQuiet] = useState<string>();
  const hushed = quiet !== undefined && quiet === selectedGroup?.run.id && choosesOutput(selectedGroup);
  const sameScript: boolean = readsOnto(selectedGroup, marks);
  const fits: "steps" | "otherScript" | "run" =
    !stepped || !selectedGroup || sameScript
      ? "steps"
      : selectedGroup.run.steps
        ? "otherScript"
        : selectedGroup.running && selectedGroup.items.length === 0
          ? "steps"
          : "run";
  const onSteps = fits === "steps" ? outOfOrder === flip : fits === "otherScript" && !flip;
  const logged = selectedGroup !== undefined && selectedGroup.calls.length + selectedGroup.printed.length > 0;
  const picked: OutputBody | undefined = !stepped
    ? file.body
    : file.hide === "drawn" && logged
      ? "log"
      : hushed || (file.hide === "calls" && choosesOutput(selectedGroup))
        ? "canvas"
        : undefined;
  const body: OutputBody | "steps" = picked ?? (onSteps ? "steps" : outputBody(selectedGroup, undefined));
  const statsOpen = file.statsOpen;
  const streamed = body === "stream" ? selectedGroup : undefined;
  const entries = useMemo(
    () => (streamed ? streamEntries(streamed, logFloor) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streamed, streamed?.items.length, logFloor],
  );
  // A log of one call has nothing to choose between, so the run names the call and the
  // log draws no row. It comes back the moment a second row lands, and at full screen,
  // whose bar names the run without a pill.
  const soleCall = !fullScreen && body === "log" && rows.length === 1 && rows[0].call ? rows[0] : undefined;
  const selectedItem = (selection?.itemId !== undefined ? rows.find((item) => item.id === selection.itemId) : undefined) ?? soleCall;
  const runCall = soleCall?.call && { name: callLabel(soleCall.call), errorCode: callErrorCode(soleCall.call) };
  const waiting = selectedGroup?.awaiting;
  const onLogFloorChange = useCallback((floor: LogFloor) => consoles.setLogFloor(fileId, floor, Date.now()), [fileId]);
  const onShowLogs = useCallback(() => onLogFloorChange("all"), [onLogFloorChange]);
  const onShowPrinted = useCallback(() => {
    onLogFloorChange("all");
    onHide("drawn");
  }, [onLogFloorChange, onHide]);
  const onGoToCanvas = useCallback(() => onHide(undefined), [onHide]);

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

  // A request for that call's place in the complete record, which only the log has. It
  // changes what the output shows and nothing else: the log is drawn at whatever size
  // the canvas was.
  const selectFromCanvas = useCallback(
    (itemId: string) => {
      const item = selectedGroup?.items.find((candidate) => candidate.id === itemId);
      if (!item) return;
      consoles.reveal(fileId, item, Date.now());
      onHide("drawn");
    },
    [selectedGroup, fileId, onHide],
  );

  // Full screen belongs to the run you were reading. Before the paint rather than
  // after it, so the file being handed over is never drawn at the size of the one
  // before it — which is also what lets a size be carried across, below.
  useLayoutEffect(() => {
    setFullScreen(false);
  }, [fileId]);

  const leaveFullScreen = useCallback(() => {
    setFullScreen(false);
    setQuiet(undefined);
  }, []);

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
      if (present.screen === "keep") setFullScreen(present.fullScreen === true);
      else {
        enterFullScreen();
        setQuiet(group.run.id);
      }
    }
    onPresented?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present, file.version]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (matchesShortcut(event, "fullScreenRun")) {
        if (!selectedGroup || phone) return;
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

  // Picking a row is a decision to read it, so the log stops moving under it.
  const selectRow = useCallback(
    (itemId: string) => {
      if (!selectedGroup) return;
      setTailing(false);
      onSelect({ runId: selectedGroup.run.id, itemId });
    },
    [selectedGroup, onSelect],
  );

  const payload = { activeTab, closedStrings, onTabChange, onToggleString, onRevealVariable };
  const steps = (note: React.ReactNode) =>
    script &&
    reading && (
      <Steps
        key={fileId}
        script={script}
        reading={reading}
        onRead={read}
        group={selectedGroup}
        fullScreen={fullScreen}
        note={note}
        payload={payload}
        revealed={revealed}
        onOpenLog={selectFromCanvas}
        onShowPrinted={onShowPrinted}
        blocks={{
          onAnswer,
          onCancelAsk,
          onDecide,
          onOpenStats: () => onStats(true),
          tableViews,
          onTableView,
          onTablePull,
          onTableCells,
          onRunScript: onRunScriptCell,
        }}
      />
    );
  const viewSwitch = script && !phone && <ScriptViewSwitch buffer={script.buffer} mode="steps" className={body === "log" ? "bottom-10" : undefined} />;

  // A selected Response over an empty panel implies a state the console doesn't have.
  if (groups.length === 0) {
    // Run repeats these, and with no run on screen nothing else says so.
    const repeated = fileId === undefined ? undefined : runInputLabel(lastRunInput(fileId));
    if (script && reading && (stepped || !phone)) {
      return (
        <div className="relative flex min-h-0 flex-1 flex-col bg-background">
          {steps(repeated && <div className="truncate font-mono text-xs text-muted-foreground">Last run with {repeated}</div>)}
          {viewSwitch}
        </div>
      );
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 bg-background px-4 text-xs text-muted-foreground">
        <div>Run a script to see its calls here. {!phone && <span className="ml-1 font-mono">{runLabel}</span>}</div>
        {repeated && <div className="max-w-full truncate">Last run with {repeated}</div>}
      </div>
    );
  }

  const runLog = selectedGroup && (
    <RunLog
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
      onGoToCanvas={onGoToCanvas}
      onRevealVariable={onRevealVariable}
      revealed={revealed}
    />
  );

  const said =
    picked !== undefined || !selectedGroup
      ? undefined
      : fits === "otherScript"
        ? { text: `${runName(selectedGroup, groups)} was made on another version of this script.`, flip: flip ? "Show steps" : "Show its output" }
        : fits === "steps" && outOfOrder
          ? flip
            ? { text: "The script draws from its functions, so it ran in another order.", flip: "Show as it ran" }
            : { text: "Shown in the order it ran.", flip: "Show as steps" }
          : undefined;
  const note = said && (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {said.text}
      <button
        type="button"
        className="underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setFlipped(flip ? undefined : selectedGroup?.run.id)}
      >
        {said.flip}
      </button>
    </div>
  );
  const output = !selectedGroup ? null : body === "log" ? (
    runLog
  ) : body === "steps" ? (
    steps(note)
  ) : (
    <Canvas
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
      onOpenStats={() => onStats(true)}
      scrollRef={canvasScroll}
      followRef={canvasFollow}
      revealed={revealed}
      tableViews={tableViews}
      onTableView={onTableView}
      onRunScript={onRunScriptCell}
      onTablePull={onTablePull}
      onTableCells={onTableCells}
    />
  );
  // The numbers are a band over the output rather than a page in place of it, so what
  // they are about stays on screen under them.
  const view = (
    <>
      {selectedGroup && statsOpen && selectedGroup.calls.length > 0 && (
        <div
          data-testid="console-stats"
          // A perf test is run for its numbers; any other run keeps most of the room for what it made.
          className={cn("flex shrink-0 flex-col border-b border-border", selectedGroup.run.perf ? "max-h-[70%]" : "max-h-[40%]")}
        >
          <Stats group={selectedGroup} />
        </div>
      )}
      {body !== "steps" && note && <div className="shrink-0 px-3 pt-3">{note}</div>}
      {output}
    </>
  );
  const controls = selectedGroup && (
    <Console.Show
      group={selectedGroup}
      body={body}
      hide={hushed && body === "canvas" ? "calls" : file.hide}
      stepped={stepped}
      statsOpen={statsOpen}
      waiting={waiting !== undefined}
      logFloor={logFloor}
      printed={printed}
      onHide={(hide) => {
        setQuiet(undefined);
        onHide(hide);
      }}
      onStats={onStats}
      onLogFloorChange={onLogFloorChange}
    />
  );
  const question = selectedGroup?.awaiting && stepped && (
    <button
      type="button"
      data-testid="console-waiting"
      onClick={() => selectedGroup.awaiting && consoles.reveal(fileId, selectedGroup.awaiting, Date.now())}
      className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md bg-amber-500/[0.12] px-2.5 text-xs text-amber-600 outline-none hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-400 max-sm:h-8"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
      Waiting for you
    </button>
  );

  if (phone) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <div className="flex h-10 shrink-0 items-center gap-3 border-y border-border px-3">
          <Console.RunSelect
            groups={groups}
            selectedGroup={selectedGroup}
            onSelect={selectRun}
            onClear={onClear}
            now={now}
            call={runCall}
            compact
            asking={Boolean(question)}
          />
          {question}
          {controls}
        </div>
        {view}
      </div>
    );
  }

  if (fullScreen && selectedGroup) {
    return (
      <Console.FullScreen
        group={selectedGroup}
        reserveTrafficLights={reserveTrafficLights}
        now={now}
        controls={controls}
        runControl={runControl}
        question={question}
        onLeave={leaveFullScreen}
      >
        {view}
      </Console.FullScreen>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-background">
      {/* One row spanning the full console width, and it holds its shape: which
          run, what of it is shown, and the room it is shown in. Stepping through
          the runs is the picker's and the two run keys' — a pair of arrows beside a
          picker that already lists every run is the same verb twice, at the
          cost of the room the pill truncates for. Everything leaves in order of
          what it is worth as the panel narrows, and the run pill truncates
          through all of it. */}
      <div className="@container flex h-[35px] shrink-0 items-center gap-3 overflow-hidden border-b border-border px-3">
        <Console.RunSelect
          groups={groups}
          selectedGroup={selectedGroup}
          onSelect={selectRun}
          onClear={onClear}
          now={now}
          call={runCall}
          asking={Boolean(question)}
        />
        {question}
        {/* What the run was told to do, beside the numbers it shaped. */}
        {statsOpen && selectedGroup?.run.perf !== undefined && (
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground @max-[620px]:hidden">{scheduleNote(selectedGroup.run.perf)}</span>
        )}
        {controls}
        {(layoutControl || selectedGroup) && (
          <div className={cn("flex shrink-0 items-center gap-1 @max-[430px]:hidden", !controls && "ml-auto")}>
            {layoutControl}
            {selectedGroup && (
              <IconButton
                icon={Maximize2}
                aria-label="Full screen"
                variant="ghost"
                size="sm"
                className={utilityButtonClass}
                data-testid="console-fullscreen"
                onClick={enterFullScreen}
              />
            )}
          </div>
        )}
      </div>
      {view}
      {viewSwitch}
    </div>
  );
}

const CHIP = "flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs max-sm:h-8 max-sm:px-2.5";
const CHIP_ON = "border-border bg-muted text-foreground";
const CHIP_OFF = "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground";

interface ShowProps {
  group: RunGroup;
  body: OutputBody | "steps";
  hide?: OutputHide;
  // Whether the output is drawn on the script's steps, with the log as the other reading.
  stepped: boolean;
  statsOpen: boolean;
  waiting: boolean;
  logFloor: LogFloor;
  printed: { lines: number; errors: number };
  onHide: (hide: OutputHide | undefined) => void;
  onStats: (open: boolean) => void;
  onLogFloorChange: (floor: LogFloor) => void;
}

/**
 * What of the run the output shows. Each control is there only where the run has
 * what it is about, so a run that only made calls has nothing to choose between. It is
 * a component because the full-screen bar carries it too: a size is not a mode.
 */
Console.Show = function ({ group, body, hide, stepped, statsOpen, waiting, logFloor, printed, onHide, onStats, onLogFloorChange }: ShowProps) {
  const calls = group.calls.length;
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      {calls > 0 && (
        <button
          type="button"
          data-testid="console-stats-toggle"
          aria-pressed={statsOpen}
          aria-label={statsOpen ? "Hide stats" : "Show stats"}
          title={group.tally.methodLabel}
          className={cn(CHIP, "@max-[430px]:hidden", statsOpen ? CHIP_ON : cn(CHIP_OFF, "text-muted-foreground/60"))}
          onClick={() => onStats(!statsOpen)}
        >
          <ChartColumn size={15} />
        </button>
      )}
      {stepped && choosesOutput(group) && body !== "log" && (
        <button
          type="button"
          data-testid="console-show-calls"
          aria-pressed={hide !== "calls"}
          className={cn(CHIP, hide !== "calls" ? CHIP_ON : CHIP_OFF)}
          onClick={() => onHide(hide === "calls" ? undefined : "calls")}
        >
          Calls
        </button>
      )}
      {stepped && calls + printed.lines > 0 && (
        <button
          type="button"
          data-testid="console-show-log"
          aria-pressed={hide === "drawn"}
          className={cn(CHIP, hide === "drawn" ? CHIP_ON : CHIP_OFF)}
          onClick={() => onHide(hide === "drawn" ? undefined : "drawn")}
        >
          Log
        </button>
      )}
      {!stepped && choosesOutput(group) && (
        <>
          <button
            type="button"
            data-testid="console-show-drawn"
            aria-pressed={hide !== "drawn"}
            className={cn(CHIP, hide !== "drawn" ? CHIP_ON : CHIP_OFF)}
            onClick={() => onHide(hide === "drawn" ? undefined : "drawn")}
          >
            UI
            {/* A run parked on a question nothing on screen is asking. */}
            {waiting && hide === "drawn" && <span data-testid="drawn-badge" className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
          </button>
          <button
            type="button"
            data-testid="console-show-calls"
            aria-pressed={hide !== "calls"}
            className={cn(CHIP, hide !== "calls" ? CHIP_ON : CHIP_OFF)}
            onClick={() => onHide(hide === "calls" ? undefined : "calls")}
          >
            Calls
          </button>
        </>
      )}
      {/* Only there when the run printed something, on the same rule as
          everything else here: a control over nothing is chrome. */}
      {body !== "canvas" && body !== "steps" && printed.lines > 0 && (
        <Console.LogFloorSelect floor={logFloor} lines={printed.lines} errors={printed.errors} onChange={onLogFloorChange} />
      )}
    </div>
  );
};

const FLOOR_LABELS: { floor: LogFloor; label: string; note: string }[] = [
  { floor: "off", label: "Off", note: "Calls only" },
  { floor: "error", label: "Errors", note: "console.error" },
  { floor: "warn", label: "Warnings", note: "console.warn and above" },
  { floor: "all", label: "All", note: "Everything the script printed" },
];

/**
 * A floor rather than a checkbox per level: the levels are ordered, and "warnings but
 * not errors" is not a question anyone asks.
 */
Console.LogFloorSelect = function ({
  floor,
  lines,
  errors,
  onChange,
}: {
  floor: LogFloor;
  lines: number;
  errors: number;
  onChange: (floor: LogFloor) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = floor !== "off";

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="console-log-floor"
          aria-label="Include what the script printed"
          className={cn(CHIP, "@max-[430px]:hidden", active ? CHIP_ON : CHIP_OFF)}
        >
          <Logs size={15} />
          <span className="font-mono tabular-nums">{lines}</span>
          {errors > 0 && <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-label={`${errors} printed at error level`} />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" className="w-[240px] p-0">
        <div className="border-b border-border px-3 py-2 text-xs tracking-[0.06em] text-muted-foreground">SCRIPT LOG</div>
        {FLOOR_LABELS.map((option) => (
          <DropdownMenuItem
            key={option.floor}
            className={cn("h-9 gap-3 rounded-none px-3", option.floor === floor && "bg-accent")}
            onSelect={() => {
              onChange(option.floor);
              setOpen(false);
            }}
          >
            <span className="w-3 shrink-0">{option.floor === floor && <Check size={15} />}</span>
            <span className="flex-1 text-xs text-foreground">{option.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{option.note}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

interface FullScreenProps {
  group: RunGroup;
  reserveTrafficLights?: boolean;
  now: number;
  // The header's own, so taking the screen takes nothing of the run with it.
  controls: React.ReactNode;
  // The command row's own button, rendered here rather than reimplemented, so the two
  // can never disagree about whether the file can run or why it can't.
  runControl?: React.ReactNode;
  // The way back to what the run stopped to ask.
  question?: React.ReactNode;
  onLeave: () => void;
  children: React.ReactNode;
}

/**
 * The run with the whole window. A view state rather than a second window — the run
 * keeps running and the log keeps recording behind it — so the only chrome left is a
 * 40px bar: which script, which run, what of it is shown, Run, and the way out.
 */
Console.FullScreen = function ({ group, reserveTrafficLights, now, controls, runControl, question, onLeave, children }: FullScreenProps) {
  const waiting = group.awaiting !== undefined;
  const time = formatClockTime(group.run.startedAt);
  const input = runInputLabel(group.run.input);

  return (
    <div data-testid="console-fullscreen-view" className="fixed inset-0 z-50 flex flex-col bg-background">
      <div
        className="flex h-[40px] shrink-0 items-center gap-3 border-b border-border pr-3"
        style={{ paddingLeft: reserveTrafficLights ? TRAFFIC_LIGHTS_INSET : 12 }}
      >
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-mono text-xs text-foreground">{group.run.title}</span>
          <span className="shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground">
            Run {group.run.number} · {time}
          </span>
          {input && (
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={input}>
              {input}
            </span>
          )}
        </div>
        {waiting && question ? (
          question
        ) : waiting ? (
          <div className="flex h-[20px] shrink-0 items-center gap-1.5 rounded-md bg-amber-500/[0.12] px-2">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            <span className="font-mono text-xs text-amber-600 dark:text-amber-400">waiting for you</span>
          </div>
        ) : group.running ? (
          // The Run button in this bar is Stop mid-run, with the same spinner and counter, so
          // the chip is only drawn when it isn't there.
          runControl ? null : (
            <div className="flex h-[20px] shrink-0 items-center gap-1.5 rounded-md bg-muted px-2">
              <Spinner className="size-3" />
              <span className="font-mono text-xs tabular-nums text-muted-foreground">{formatElapsed(now - group.run.startedAt)}</span>
            </div>
          )
        ) : (
          <span className={cn("shrink-0 font-mono text-xs", group.status === "error" ? "text-destructive" : "text-muted-foreground")}>
            {failedCallsLabel(group) ?? (group.status === "error" ? "failed" : formatDuration(group.run.durationMs))}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {controls}
          <div className="h-4 w-px bg-border" />
          {/* Running a script again used to mean leaving full screen and coming
              back, which is two gestures around the one thing this screen is
              for. It is the command row's own button, so Run repeats the values
              the run in this bar was launched with and the caret is where they
              are changed. */}
          {runControl}
          {runControl && <div className="h-4 w-px bg-border" />}
          <IconButton
            icon={Minimize2}
            aria-label="Leave full screen"
            variant="ghost"
            size="sm"
            className={utilityButtonClass}
            data-testid="console-fullscreen-leave"
            onClick={onLeave}
          />
        </div>
      </div>
      {children}
    </div>
  );
};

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
  const detail = asking && selectedGroup ? (compact ? undefined : formatClockTime(selectedGroup.run.startedAt)) : summary?.detail;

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
          {summary?.failed && <span className="shrink-0 font-mono text-xs text-destructive">{summary.failed}</span>}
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
