import { AppWindow, ArrowDown, Check, ChevronLeft, ChevronRight, CodeXml, Copy } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { barFraction, callErrorCode, dotClass, exchangeStatus, formatBytes, formatDuration, payloadBytes, statusClass, StatusTone } from "./callFormat";
import { formatClockTime, formatElapsed } from "./callTime";
import { cn } from "./cn";
import { IconButton } from "./components/icon-button";
import { Spinner } from "./components/spinner";
import { EmbeddedMark, printEmbedded } from "./embeddedJson";
import { fetchRequestLine, htmlDocument, renderableHtml } from "./fetchCall";
import { splitRequestLine } from "./requestLine";
import { unwrapEnvelope } from "./httpEnvelope";
import { JsonViewer } from "./JsonViewer";
import { callDurationMs, callLabel, MethodCall } from "./kaja";
import { ArchivedPayload, readArchivedPayload } from "./payloadArchive";
import { PayloadFields } from "./PayloadFields";
import { documentPath, isContainer, nodeAt, Path } from "./payloadRows";
import { printJson, runsPast } from "./payloadText";
import { shownMessage } from "./shownMessage";
import { callStatus, ConsoleItem, ConsoleTab, isScriptError, itemStatus, LogFloor, printedLevel, RunGroup, RunStatus } from "./runs";
import { useShortcutLabel } from "./shortcuts";
import { getPersistedValue, setPersistedValue } from "./storage";
import { PHONE_QUERY } from "./phone";
import { useMediaQuery } from "./useMediaQuery";
import { LogLevel } from "./server/api";
import { copyText } from "./clipboard";
import { freshReveal, Reveal } from "./consoles";
import { unwrapFailure, upstreamRequestLine } from "./upstream";
import { MissingVariable, missingVariableSentence } from "./variableUsage";

// A fixed height is what lets the log virtualise and lets the tail bar say how many
// rows are below without measuring any of them.
const CALL_ROW_HEIGHT = 24;
// A phone's row is a touch target, with the key and the time on a line of their own.
const PHONE_ROW_HEIGHT = 56;
// Rows rendered beyond each edge of the viewport, so a scroll doesn't reveal blanks.
const OVERSCAN = 8;
// How close to the bottom still counts as following the tail.
const TAIL_SLACK = CALL_ROW_HEIGHT * 2;
// How much of the pane the log may take before the payload stops shrinking. The
// payload is the thing being read; the log is how you choose it.
const MAX_LOG_HEIGHT = "45%";
const BAR_WIDTH = 88;
// Reserves the longest value it can ever hold, so the geometry is set once and
// nothing moves as calls settle and age.
const DURATION_COLUMN_CLASS = "w-[9ch] shrink-0 truncate text-right font-mono text-xs tabular-nums text-muted-foreground";

const payloadTabClass =
  "cursor-pointer select-none whitespace-nowrap rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:flex max-sm:h-11 max-sm:items-center max-sm:text-[15px]";
const payloadTabActiveClass = "font-medium text-foreground";
// Same weight as the console header's utilities: no resting chrome.
const utilityButtonClass = "h-6 w-6 rounded-md hover:bg-accent hover:text-foreground max-sm:h-9 max-sm:w-9";

export interface RunLogProps {
  // What a step asked to be shown.
  revealed?: Reveal;
  group: RunGroup;
  rows: ConsoleItem[];
  selectedItemId?: string;
  activeTab: ConsoleTab;
  // The strings carrying a document that are drawn as they were sent.
  closedStrings: ReadonlySet<string>;
  selectedItem?: ConsoleItem;
  // Wider than it is tall, so the payload is read beside the list rather than under it.
  wide: boolean;
  waiting: boolean;
  // So the tail bar can say what is being left out.
  logFloor: LogFloor;
  printed: { lines: number; errors: number };
  now: number;
  // The console's version, so the memo on this component holds exactly until the run
  // it draws has moved: the group and its rows are buffers mutated in place.
  version: number;
  tailing: boolean;
  // The same answer, readable without a render — see the note where it is made.
  tailingRef: React.MutableRefObject<boolean>;
  onTailingChange: (tailing: boolean) => void;
  onSelectRow: (itemId: string) => void;
  onTabChange: (tab: ConsoleTab) => void;
  onToggleString: (key: string) => void;
  onShowLogs: () => void;
  onGoToQuestion?: () => void;
  // A call walked into on a phone, held above the log because what is over it makes way.
  opened: boolean;
  onOpenedChange: (opened: boolean) => void;
  onRevealVariable: (name: string) => void;
}

/**
 * The flat audit log. A row is a call and only a call, which is what keeps it
 * scannable and lets every row carry the same two extra channels.
 *
 * Only the rows on screen are drawn; the rest are two spacers, because a fixed row
 * height makes the log's length a number rather than a measurement.
 */
export const RunLog = memo(function RunLog({
  group,
  rows,
  selectedItemId,
  activeTab,
  closedStrings,
  selectedItem,
  wide,
  waiting,
  logFloor,
  printed,
  now,
  version,
  tailing,
  tailingRef,
  onTailingChange,
  onSelectRow,
  onTabChange,
  onToggleString,
  onShowLogs,
  onGoToQuestion,
  opened,
  onOpenedChange: setOpened,
  onRevealVariable,
  revealed,
}: RunLogProps) {
  void version;
  const phone = useMediaQuery(PHONE_QUERY);
  const rowHeight = phone ? PHONE_ROW_HEIGHT : CALL_ROW_HEIGHT;
  // A phone walks into a call rather than reading it under the log: the list has the
  // screen until a row is tapped, and the call has it until the way back is.
  const runId = group.run.id;
  useEffect(() => setOpened(false), [runId, setOpened]);
  const onRow = useCallback(
    (itemId: string) => {
      onSelectRow(itemId);
      setOpened(true);
    },
    [onSelectRow, setOpened],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const [window, setWindow] = useState({ top: 0, height: 0 });
  // After the effect that closes the level for a new run, so a call asked for stays open.
  useEffect(() => {
    const itemId = freshReveal(revealed, "log");
    if (itemId === undefined) return;
    setOpened(true);
    const element = scrollRef.current;
    const index = rows.findIndex((row) => row.id === itemId);
    if (!element || index === -1) return;
    const top = index * rowHeight;
    if (top < element.scrollTop || top + rowHeight > element.scrollTop + element.clientHeight) element.scrollTop = Math.max(0, top - element.clientHeight / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed?.seq]);
  const onTailingRef = useRef(onTailingChange);
  onTailingRef.current = onTailingChange;

  const total = rows.length;
  const beside = wide && total > 0;
  const slowest = group.stats.slowest;
  const scriptFailed = group.scriptFailed;
  // Said here as the canvas says it rather than as a way over there: the log may be the
  // only view on.
  const crash = scriptFailed ? group.drawn.find(isScriptError) : undefined;
  const crashMessage = crash?.logs?.map((log) => log.message.trim()).join("\n") ?? "";
  const showingCrash = crash !== undefined && (selectedItemId === crash.id || selectedItem === undefined);
  // A run that made no calls has nothing to list, so its error has the screen.
  const listOnly = phone && !opened && !(crash && rows.length === 0);
  const callOnly = phone && opened;
  const onShowError = useCallback(() => {
    if (!crash) return;
    onSelectRow(crash.id);
    setOpened(true);
  }, [crash, onSelectRow, setOpened]);
  // With the floor off that is everything the script printed, which is exactly when
  // the tail bar has something to offer.
  const shown = rows.length - group.calls.length;
  const hidden = { lines: printed.lines - shown, errors: logFloor === "off" ? printed.errors : 0 };

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    const measure = () => {
      // A phone hides the list while a call is open, and a list with no height reads
      // as one scrolled to the bottom, which would follow the run to its newest call.
      if (element.clientHeight === 0) return;
      setWindow({ top: element.scrollTop, height: element.clientHeight });
      const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= TAIL_SLACK;
      // Written now, not on the render this schedules: the next row may land before that
      // render does, and it must not scroll the log back down.
      if (atBottom !== tailingRef.current) onTailingRef.current(atBottom);
    };

    // A list made shorter is no longer at its bottom, which nobody scrolled away from.
    const resized = () => {
      if (tailingRef.current) element.scrollTop = element.scrollHeight;
      measure();
    };

    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(resized);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [tailingRef]);

  // Following means staying at the bottom as rows arrive.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element && tailingRef.current) element.scrollTop = element.scrollHeight;
  }, [total, tailing, tailingRef]);

  const first = Math.max(0, Math.floor(window.top / rowHeight) - OVERSCAN);
  const count = Math.max(0, Math.min(total - first, Math.ceil(window.height / rowHeight) + OVERSCAN * 2));
  const visible = rows.slice(first, first + count);
  // The log is never collapsed or summarised away, so this says what is out of sight
  // rather than standing in for it.
  const rowsBelow = Math.max(0, total - Math.round((window.top + window.height) / rowHeight));

  return (
    <div className={cn("flex min-h-0 flex-1", !beside && "flex-col")}>
      <div className={beside ? "flex w-[42%] shrink-0 flex-col" : "contents"}>
        <div
          ref={scrollRef}
          data-testid="console-log"
          className={cn("@container shrink overflow-y-auto", callOnly && "hidden", (listOnly || beside) && "flex-1")}
          style={{ maxHeight: phone || beside ? undefined : MAX_LOG_HEIGHT }}
        >
          {total === 0 && crash ? null : total === 0 ? (
            <div className="flex h-[24px] items-center px-3 text-xs text-muted-foreground max-sm:h-11 max-sm:text-[13px]">
              {/* A run parked on a question is in flight but is not on its way to
                a call — the tail bar below already says what it is doing. */}
              {group.running && !waiting
                ? "Waiting for the first call…"
                : hidden.lines > 0
                  ? `No calls. The script printed ${hidden.lines === 1 ? "1 line" : `${hidden.lines} lines`}.`
                  : "No calls."}
            </div>
          ) : (
            <div style={{ height: total * rowHeight }}>
              <div style={{ transform: `translateY(${first * rowHeight}px)` }}>
                {visible.map((item) =>
                  item.call ? (
                    <CallRow
                      key={item.id}
                      id={item.id}
                      name={callLabel(item.call)}
                      timestamp={item.timestamp}
                      loopKey={item.key}
                      status={itemStatus(item)}
                      now={isSettled(itemStatus(item)) ? 0 : now}
                      durationMs={callDurationMs(item.call)}
                      errorCode={callErrorCode(item.call)}
                      fraction={barFraction(callDurationMs(item.call), slowest)}
                      selected={item.id === selectedItemId}
                      stale={group.run.stale === true}
                      onSelect={phone ? onRow : onSelectRow}
                      tall={phone}
                    />
                  ) : (
                    <LogRow
                      key={item.id}
                      id={item.id}
                      timestamp={item.timestamp}
                      level={printedLevel(item)}
                      message={item.logs?.[0]?.message ?? ""}
                      selected={item.id === selectedItemId}
                      stale={group.run.stale === true}
                      onSelect={phone ? onRow : onSelectRow}
                      tall={phone}
                    />
                  ),
                )}
              </div>
            </div>
          )}
        </div>

        {callOnly && (
          <button
            type="button"
            data-testid="console-call-back"
            onClick={() => setOpened(false)}
            className="flex h-11 shrink-0 items-center gap-0.5 border-b border-border pr-4 pl-1 text-left text-[17px] text-muted-foreground active:bg-accent/60"
          >
            <ChevronLeft size={24} className="shrink-0" />
            <span className="shrink-0">Log</span>
            <span className="ml-3 min-w-0 flex-1 truncate text-right font-mono text-[13px] text-foreground">
              {showingCrash
                ? "Script failed"
                : selectedItem?.call
                  ? callLabel(selectedItem.call)
                  : selectedItem?.printed
                    ? logLevelLabel(printedLevel(selectedItem))
                    : ""}
            </span>
            {!showingCrash && selectedItem?.call && <CallVerdict methodCall={selectedItem.call} className="ml-2 text-[13px]" />}
          </button>
        )}
        {!callOnly && (
          <TailBar
            waiting={waiting}
            scriptFailed={scriptFailed}
            crashMessage={showingCrash ? "" : crashMessage}
            onShowError={onShowError}
            // The run's own pill counts the clock; the count is news from the second call.
            running={group.running && !waiting && (group.calls.length > 1 || group.heldCalls > 0)}
            calls={group.calls.length}
            held={group.heldCalls}
            elapsedMs={now - group.run.startedAt}
            rowsBelow={rowsBelow}
            dropped={group.dropped}
            hiddenLines={hidden.lines}
            hiddenErrors={hidden.errors}
            tailing={tailing}
            onFollow={() => onTailingChange(true)}
            onShowLogs={onShowLogs}
            onGoToQuestion={onGoToQuestion}
          />
        )}
      </div>

      {/* The payload sits in a pane of its own that never reflows as you move
          through the log — which is why Request/Response/Headers live down here
          rather than in the header. */}
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col border-border",
          beside ? "border-l" : "border-t",
          group.run.stale && "opacity-70",
          listOnly && "hidden",
        )}
      >
        {showingCrash ? (
          <ScriptErrorPane message={crashMessage} />
        ) : selectedItem?.payloadsDropped && selectedItem.call ? (
          <ShelvedPayloadPane
            key={selectedItem.id}
            item={selectedItem}
            activeTab={activeTab}
            closedStrings={closedStrings}
            onTabChange={onTabChange}
            onToggleString={onToggleString}
            onRevealVariable={onRevealVariable}
          />
        ) : selectedItem?.call ? (
          <PayloadPane
            methodCall={selectedItem.call}
            activeTab={activeTab}
            closedStrings={closedStrings}
            onTabChange={onTabChange}
            onToggleString={onToggleString}
            onRevealVariable={onRevealVariable}
          />
        ) : selectedItem?.printed ? (
          <PrintedPane message={selectedItem.logs?.[0]?.message ?? ""} level={printedLevel(selectedItem)} />
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground">
            {/* With logs mixed in, a row is not necessarily a call — and this
                pane is what a printed line's full text opens into. */}
            {total === 0 ? "Nothing to show." : logFloor === "off" ? "Select a call." : "Select a row."}
          </div>
        )}
      </div>
    </div>
  );
});

function isSettled(status: RunStatus): boolean {
  return status === "success" || status === "error";
}

/**
 * A row whose payload left the heap. It is on the shelf rather than gone, so the pane
 * asks for it back and draws the same pane it would have drawn — the reach of the log
 * is what the disk holds, and only the working set is what React does.
 */
const ShelvedPayloadPane = function ({ item, ...pane }: { item: ConsoleItem } & Omit<PayloadPaneProps, "methodCall">) {
  // Null once the shelf has answered with nothing, which is a payload old enough to
  // have been let go of there too.
  const [payload, setPayload] = useState<ArchivedPayload | null | undefined>(undefined);
  const ref = item.archivedPayload;

  useEffect(() => {
    if (ref === undefined) {
      setPayload(null);
      return;
    }
    let live = true;
    setPayload(undefined);
    void readArchivedPayload(ref).then((found) => {
      if (live) setPayload(found ?? null);
    });
    return () => {
      live = false;
    };
  }, [ref]);

  if (payload === null) return <NoPayload>Payload no longer available. Run again to see it.</NoPayload>;
  // A read off the shelf lands within a frame or two, so the wait says nothing rather
  // than flashing a state nobody has time to read.
  if (payload === undefined) return <div className="min-h-0 flex-1" />;
  return <PayloadPane methodCall={{ ...item.call!, ...payload }} {...pane} />;
};

/** A call's payload wherever it is kept: in the heap, on the shelf, or no longer. */
export function CallPayload({ item, ...pane }: { item: ConsoleItem } & Omit<PayloadPaneProps, "methodCall">) {
  if (item.payloadsDropped) return <ShelvedPayloadPane key={item.id} item={item} {...pane} />;
  return <PayloadPane methodCall={item.call!} {...pane} />;
}

const SHORT_BOX = 240;
const TALL_BOX = 440;
// What the short box shows of a payload without scrolling.
const SHORT_BOX_LINES = 9;

/**
 * A call opened on a page. One of two heights, so a few lines don't stand in a box made
 * for a page of them, and it only ever grows, so what is under it holds still while the
 * tabs and the calls in it are gone through.
 */
export function CallPayloadBox({ header, ...payload }: { header?: React.ReactNode } & React.ComponentProps<typeof CallPayload>) {
  const [tall, setTall] = useState(false);
  const grow = useCallback(() => setTall(true), []);
  return (
    // A phone's long answer takes the screen it would otherwise leave empty under a box scrolled inside the page.
    <div
      data-testid="call-box"
      className={cn("flex flex-col", tall && "max-sm:!h-[max(440px,calc(100dvh-300px))]")}
      style={{ height: tall ? TALL_BOX : SHORT_BOX }}
    >
      {header}
      <CallPayload key={payload.item.id} {...payload} onLong={tall ? undefined : grow} />
    </div>
  );
}

// A payload that is not there any more, and why. Expiry is only bearable when it is
// a stated state rather than a silent hole.
const NoPayload = function ({ children }: { children: React.ReactNode }) {
  const runLabel = useShortcutLabel("run");
  return (
    <div className="flex items-center gap-2 px-4 py-3">
      <span className="text-xs text-muted-foreground">{children}</span>
      <span className="font-mono text-xs text-muted-foreground">{runLabel}</span>
    </div>
  );
};

interface LogRowProps {
  id: string;
  timestamp: number;
  level: LogLevel;
  message: string;
  selected: boolean;
  stale: boolean;
  onSelect: (itemId: string) => void;
  tall?: boolean;
}

/**
 * One line the script printed, mixed into the calls where it was printed. The same
 * fixed 24px as a call row, truncating rather than wrapping — the windowing is
 * arithmetic only because every row is that height. The full line is one click away
 * in the pane below.
 */
export const LogRow = memo(function LogRow({ id, timestamp, level, message, selected, stale, onSelect, tall }: LogRowProps) {
  return (
    <div
      data-testid="console-log-row"
      className={cn(
        "flex shrink-0 cursor-pointer items-center gap-2.5 px-3",
        tall ? "border-b border-border pl-4 active:bg-accent/60" : selected ? "bg-accent" : "hover:bg-accent/50",
        stale && "opacity-75",
      )}
      style={{ height: tall ? PHONE_ROW_HEIGHT : CALL_ROW_HEIGHT }}
      onClick={() => onSelect(id)}
    >
      {/* A printed line is a channel rather than a verdict, so it takes a bar in
          the status slot instead of a dot: it is deliberately not one of the
          things the run's dot is the worst of. */}
      <span className={cn("h-[9px] w-[2px] shrink-0 rounded-full", logLevelClass(level))} />
      <span className="w-[8ch] shrink-0 font-mono text-xs tabular-nums text-muted-foreground @max-[360px]:hidden">{formatClockTime(timestamp)}</span>
      <span className={cn("min-w-0 flex-1 truncate font-mono text-xs", level >= LogLevel.LEVEL_WARN ? logLevelTextClass(level) : "text-muted-foreground/80")}>
        {message}
      </span>
    </div>
  );
});

// The full text of a printed line, which is why the row above it may truncate.
const PrintedPane = function ({ message, level }: { message: string; level: LogLevel }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[30px] shrink-0 items-center gap-2 border-b border-border px-3">
        <span className={cn("h-[9px] w-[2px] shrink-0 rounded-full", logLevelClass(level))} />
        <span className="text-xs text-muted-foreground">{logLevelLabel(level)}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 py-2">
        <pre className={cn("whitespace-pre-wrap break-words font-mono text-xs", level >= LogLevel.LEVEL_WARN ? logLevelTextClass(level) : "text-foreground")}>
          {message}
        </pre>
      </div>
    </div>
  );
};

function logLevelClass(level: LogLevel): string {
  if (level === LogLevel.LEVEL_ERROR) return "bg-destructive";
  if (level === LogLevel.LEVEL_WARN) return "bg-amber-500";
  return "bg-muted-foreground/40";
}

function logLevelTextClass(level: LogLevel): string {
  if (level === LogLevel.LEVEL_ERROR) return "text-destructive";
  if (level === LogLevel.LEVEL_WARN) return "text-amber-700 dark:text-amber-400";
  return "text-muted-foreground";
}

function logLevelLabel(level: LogLevel): string {
  if (level === LogLevel.LEVEL_ERROR) return "console.error";
  if (level === LogLevel.LEVEL_WARN) return "console.warn";
  if (level === LogLevel.LEVEL_DEBUG) return "console.debug";
  return "console.log";
}

interface TailBarProps {
  waiting: boolean;
  scriptFailed: boolean;
  crashMessage: string;
  onShowError: () => void;
  // The one state here that is about the run rather than about what the log is
  // leaving out.
  running: boolean;
  calls: number;
  // Calls waiting on a budget. They are not rows yet, so the count of rows above says
  // nothing about them and the clock below looks like it is moving for nothing.
  held: number;
  elapsedMs: number;
  rowsBelow: number;
  // The log says where it stops being complete rather than quietly ending there.
  dropped: number;
  // Left out of the list is not the same as never happened, and a clean list over a
  // run that printed an error is the one thing this refuses to be.
  hiddenLines: number;
  hiddenErrors: number;
  tailing: boolean;
  onFollow: () => void;
  onShowLogs: () => void;
  onGoToQuestion?: () => void;
}

/**
 * What the log can't say inside a row. A run parked on a question, or one whose script
 * threw, is a fact about the whole run, and the log stays readable while it waits.
 */
const TailBar = function ({
  waiting,
  scriptFailed,
  crashMessage,
  onShowError,
  running,
  calls,
  held,
  elapsedMs,
  rowsBelow,
  dropped,
  hiddenLines,
  hiddenErrors,
  tailing,
  onFollow,
  onShowLogs,
  onGoToQuestion,
}: TailBarProps) {
  if (!waiting && !scriptFailed && !running && rowsBelow <= 0 && dropped === 0 && hiddenLines === 0 && tailing) return null;

  const state = waiting ? "waiting" : scriptFailed ? "failed" : running ? "running" : "counts";

  return (
    <div
      data-testid="console-tail"
      className={cn(
        "flex h-[26px] shrink-0 items-center gap-2 border-t px-3 font-mono text-xs max-sm:h-11 max-sm:text-[13px]",
        state === "waiting" && "border-t-border bg-amber-500/10",
        state === "failed" && "border-t-border bg-destructive/10",
        (state === "running" || state === "counts") && "border-t-border",
      )}
    >
      {state === "waiting" && (
        <>
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
          <span className="text-amber-700 dark:text-amber-400">Waiting for an answer</span>
        </>
      )}
      {state === "failed" && (
        <button
          type="button"
          data-testid="console-script-failed"
          className="flex min-w-0 items-center gap-2 text-left text-destructive hover:underline"
          onClick={onShowError}
          title={crashMessage}
        >
          <span className="shrink-0">Script failed</span>
          {crashMessage && <span className="min-w-0 truncate text-destructive/80">{crashMessage.split("\n")[0]}</span>}
        </button>
      )}
      {state === "running" && (
        <>
          <Spinner className="size-3" />
          <span className="text-muted-foreground">
            {calls === 1 ? "1 call" : `${calls} calls`} · {formatElapsed(elapsedMs)}
          </span>
          {held > 0 && <span className="text-amber-700 dark:text-amber-400">{held === 1 ? "1 call held" : `${held} calls held`}</span>}
        </>
      )}
      {(state === "running" || state === "counts") && rowsBelow > 0 && <span className="text-muted-foreground">{rowsBelow} more</span>}
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {hiddenLines > 0 && (
          <button
            type="button"
            data-testid="console-show-logs"
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground max-sm:h-11 max-sm:text-[13px] max-sm:text-foreground max-sm:underline max-sm:underline-offset-2"
            onClick={onShowLogs}
            title="Mix what the script printed into the calls"
          >
            {hiddenErrors > 0 && <span className="h-1.5 w-1.5 rounded-full bg-destructive" />}
            <span className="sm:hidden">Show </span>
            {hiddenLines === 1 ? "1 log line" : `${hiddenLines} log lines`}
          </button>
        )}
        {dropped > 0 && <span className="text-muted-foreground">{dropped} not kept</span>}
        {!tailing && (
          <button
            type="button"
            data-testid="console-follow"
            className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={onFollow}
          >
            <ArrowDown size={13} />
            Latest
          </button>
        )}
        {onGoToQuestion && state === "waiting" && (
          <button
            type="button"
            className="rounded-full border border-amber-500 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400"
            onClick={onGoToQuestion}
          >
            Answer
          </button>
        )}
      </div>
    </div>
  );
};

// Flush with the tail bar's own edge, so the two read as one statement.
function ScriptErrorPane({ message }: { message: string }) {
  return (
    <div data-testid="console-script-error" className="min-h-0 flex-1 overflow-y-auto font-mono text-xs">
      <div className="whitespace-pre-wrap break-words bg-destructive/10 px-3 py-2.5 text-destructive">{message}</div>
    </div>
  );
}

interface CallRowProps {
  id: string;
  name: string;
  timestamp: number;
  loopKey?: string;
  status: RunStatus;
  durationMs?: number;
  errorCode?: string;
  fraction?: number;
  selected: boolean;
  stale: boolean;
  onSelect: (itemId: string) => void;
  now: number;
  // The phone's row: two lines at a height a thumb finds.
  tall?: boolean;
  // Opened under the row rather than walked into.
  inPlace?: boolean;
}

/**
 * One call, and the same shape for every one of them.
 *
 * Every prop is a value rather than an object, which is what makes the memo hold: a
 * settled row is handed the same twelve values on every repaint and doesn't render
 * again. `now` is the exception and is passed as zero unless the row is counting up.
 */
export const CallRow = memo(function CallRow({
  id,
  name,
  timestamp,
  loopKey,
  status,
  durationMs,
  errorCode,
  fraction,
  selected,
  stale,
  onSelect,
  now,
  tall,
  inPlace,
}: CallRowProps) {
  const pending = status === "pending" || status === "streaming";

  if (tall) {
    return (
      <div
        data-testid="console-call-row"
        className={cn(
          "flex shrink-0 cursor-pointer items-center gap-3 border-b border-border pr-2 pl-4 active:bg-accent/60",
          selected && "bg-accent/40",
          stale && "opacity-75",
        )}
        style={{ height: PHONE_ROW_HEIGHT }}
        onClick={() => onSelect(id)}
      >
        {pending ? <Spinner className="size-3.5" /> : <span className={cn("size-2 shrink-0 rounded-full", dotClass(status))} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[14px] text-foreground">{name}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {formatClockTime(timestamp)}
            {loopKey && ` · ${loopKey}`}
          </span>
        </span>
        {errorCode && <span className="shrink-0 font-mono text-xs text-destructive">{errorCode}</span>}
        <span className="w-[68px] shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">
          {pending ? formatElapsed(now - timestamp) : formatDuration(durationMs)}
          {fraction !== undefined && (
            <span
              aria-hidden
              className={cn("mt-1 ml-auto block h-[3px] rounded-sm", status === "error" ? "bg-destructive/40" : "bg-muted-foreground/30")}
              style={{ width: `${Math.max(4, fraction * 100)}%` }}
            />
          )}
        </span>
        <ChevronRight size={18} className={cn("shrink-0 text-muted-foreground/60 transition-transform", inPlace && selected && "rotate-90")} />
      </div>
    );
  }

  return (
    <div
      data-testid="console-call-row"
      className={cn("flex shrink-0 cursor-pointer items-center gap-2.5 px-3", selected ? "bg-accent" : "hover:bg-accent/50", stale && "opacity-75")}
      style={{ height: CALL_ROW_HEIGHT }}
      onClick={() => onSelect(id)}
    >
      {pending ? <Spinner className="size-3" /> : <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dotClass(status))} />}
      <span className="w-[8ch] shrink-0 font-mono text-xs tabular-nums text-muted-foreground @max-[360px]:hidden">{formatClockTime(timestamp)}</span>
      <span className={cn("min-w-0 flex-1 truncate font-mono text-xs", selected ? "text-foreground" : "text-muted-foreground")}>{name}</span>
      {loopKey && <span className="shrink-0 truncate font-mono text-xs text-muted-foreground/80 @max-[440px]:hidden">{loopKey}</span>}
      {errorCode && <span className="shrink-0 font-mono text-xs text-destructive">{errorCode}</span>}
      {fraction !== undefined && (
        <span className="shrink-0 @max-[500px]:hidden" style={{ width: BAR_WIDTH }} aria-hidden>
          <span
            className={cn("block h-[6px] rounded-sm", status === "error" ? "bg-destructive/40" : "bg-muted-foreground/30")}
            style={{ width: `${fraction * 100}%` }}
          />
        </span>
      )}
      <span className={DURATION_COLUMN_CLASS}>{pending ? formatElapsed(now - timestamp) : formatDuration(durationMs)}</span>
    </div>
  );
});

export interface CallPayloadProps {
  activeTab: ConsoleTab;
  closedStrings: ReadonlySet<string>;
  onTabChange: (tab: ConsoleTab) => void;
  onToggleString: (key: string) => void;
  onRevealVariable: (name: string) => void;
}

interface PayloadPaneProps extends CallPayloadProps {
  methodCall: MethodCall;
  // Told that the request or the response needs the taller box. Left out where nothing asks.
  onLong?: () => void;
}

// What the pane draws, and the documents in it that can be drawn as they were sent.
interface PanePayload {
  content?: unknown;
  // What the JSON viewer draws: the payload printed, with each string carrying a
  // document marked where it is.
  rawText: string;
  marks: EmbeddedMark[];
  // The payload printed as the API sent it, which is what is copied whatever is drawn.
  sent: () => string;
  // Text rather than a payload to walk: a stream's messages, or a fetched file.
  text?: boolean;
  // Measured before the reading, because how big the answer was is a fact about the
  // exchange rather than about how the pane is drawing it.
  bytes?: number;
}

const NONE_CLOSED: ReadonlySet<string> = new Set();

function readPayload(value: unknown, closed: ReadonlySet<string>, root: string): PanePayload {
  const printed = printEmbedded(value, closed, root);
  return { content: value, rawText: printed.text, marks: printed.marks, sent: () => printJson(value), bytes: payloadBytes(value) };
}

// Whether anything has come back. A stream sets `output` on every message, so the
// list is what says a streaming call has answered.
function hasResponse(methodCall: MethodCall): boolean {
  if (methodCall.output !== undefined || methodCall.error !== undefined) return true;
  return methodCall.streamOutputs !== undefined && (methodCall.streamOutputs.length > 0 || methodCall.streamComplete === true);
}

/**
 * What the response is shown as, which is what its size is measured from: an HTTP
 * failure is the body the API sent, a stream is its messages one after another, and
 * anything else is the message with whatever encoding carried it taken off.
 */
function responsePayload(methodCall: MethodCall, closed: ReadonlySet<string>): PanePayload {
  const payload = messagePayload(methodCall, closed);
  if (!methodCall.http) return payload;
  // A fetch's text is the file it fetched, so it is drawn as that text rather than as a
  // JSON string of it, and its size is what came off the wire rather than the length
  // of what the log made of it.
  const file = payload.content;
  if (typeof file === "string") return { ...payload, rawText: file, marks: [], sent: () => file, text: true, bytes: methodCall.http.bytes ?? payload.bytes };
  return { ...payload, bytes: methodCall.http.bytes ?? payload.bytes };
}

function messagePayload(methodCall: MethodCall, closed: ReadonlySet<string>): PanePayload {
  if (methodCall.error !== undefined) return readPayload(unwrapFailure(methodCall.error), closed, "response");
  if (methodCall.streamOutputs !== undefined) {
    const sent: string[] = [];
    const marks: EmbeddedMark[] = [];
    let rawText = "";
    methodCall.streamOutputs.forEach((message, index) => {
      const value = unwrapEnvelope(methodCall.outputType, shownMessage(methodCall.outputType, message));
      const printed = printEmbedded(value, closed, `response/${index}`);
      if (index > 0) rawText += "\n\n";
      marks.push(...printed.marks.map((mark) => ({ ...mark, from: mark.from + rawText.length, to: mark.to + rawText.length })));
      rawText += printed.text;
      sent.push(printJson(value));
    });
    return { rawText, marks, sent: () => sent.join("\n\n"), text: true, bytes: payloadBytes(undefined, sent.join("\n\n")) };
  }
  return readPayload(unwrapEnvelope(methodCall.outputType, shownMessage(methodCall.outputType, methodCall.output)), closed, "response");
}

const PayloadPane = function ({ methodCall, activeTab, closedStrings, onTabChange, onToggleString, onRevealVariable, onLong }: PayloadPaneProps) {
  const [copied, setCopied] = useState(false);
  const phone = useMediaQuery(PHONE_QUERY);
  // A phone reads the payload as fields, a level at a time; the JSON is a tap away.
  const [rawJson, setRawJson] = useState(() => getPersistedValue<boolean>("payloadRawJson") ?? false);
  const [rendered, setRendered] = useState(false);
  // Unset until somebody walks the fields, and read off the payload until then.
  const [path, setPath] = useState<Path>();
  const answered = hasResponse(methodCall);
  const hasError = methodCall.error !== undefined;
  // Copy acts on the payload, so it exists exactly when one is drawn — not over the
  // headers table, not while a response is still coming.
  const showsJson = activeTab !== "headers" && !(activeTab === "response" && !answered);
  // A fetch carries the verb it was written with; a call kaja carried states its
  // request line beside the headers it went out with instead.
  const requestLine = methodCall.http ? fetchRequestLine(methodCall.http.method, methodCall.http.url) : undefined;

  const copy = async () => {
    const copiedText = page !== undefined ? await copyText(page) : readsFields ? await copyText(printJson(nodeAt(content, levelPath))) : await copyText(sent());
    if (!copiedText) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  // Switch to the response tab when the response arrives.
  useEffect(() => {
    if (answered && activeTab === "request") {
      onTabChange("response");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answered]);

  // The call is mutated in place as it settles, so what it is read against is the
  // fields that move with it rather than the object alone.
  const { content, rawText, marks, sent, text, bytes } = useMemo(
    () =>
      activeTab === "request"
        ? readPayload(shownMessage(methodCall.inputType, methodCall.input), closedStrings, "request")
        : responsePayload(methodCall, closedStrings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [methodCall, methodCall.input, methodCall.output, methodCall.error, methodCall.streamOutputs?.length, methodCall.streamComplete, activeTab, closedStrings],
  );

  // Asked of the request and the response together, so moving between the tabs never
  // changes it, and with every document open, so neither does a chip.
  const asks = onLong !== undefined;
  const long = useMemo(
    () =>
      asks &&
      [readPayload(shownMessage(methodCall.inputType, methodCall.input), NONE_CLOSED, "request"), responsePayload(methodCall, NONE_CLOSED)].some((payload) =>
        runsPast(payload.rawText, SHORT_BOX_LINES, phone ? 40 : 100),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [asks, phone, methodCall, methodCall.input, methodCall.output, methodCall.error, methodCall.streamOutputs?.length, methodCall.streamComplete],
  );
  useLayoutEffect(() => {
    if (long) onLong?.();
  }, [long, onLong]);

  // A stream is printed as its messages one after another, which is text rather than
  // a payload to walk.
  const readsFields = phone && !rawJson && !text;
  const html = activeTab === "response" && methodCall.http ? htmlDocument(content, methodCall.responseHeaders?.["content-type"]) : undefined;
  const page = rendered ? html : undefined;
  useEffect(() => setPath(undefined), [methodCall.id, activeTab]);
  // A level the payload no longer has, a new message having moved it, falls back to the nearest one it still has.
  let levelPath = path ?? documentPath(content);
  while (levelPath.length > 0 && !isContainer(nodeAt(content, levelPath))) levelPath = levelPath.slice(0, -1);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The pane names itself: which part of the call on the left, and what
          came back of it on the right. Without the readout a successful call and
          an empty one look the same. */}
      <div className="@container flex h-[28px] shrink-0 items-center gap-4 overflow-hidden px-3 max-sm:h-11 max-sm:gap-3 max-sm:pr-2 max-sm:pl-4">
        <PayloadTabs methodCall={methodCall} activeTab={activeTab} onTabChange={onTabChange} />
        {/* A phone's row has room for the tabs and the tools; the verdict is on the call's own row above. */}
        {activeTab !== "headers" && !phone && <ResponseSummary methodCall={methodCall} bytes={bytes} sizeOnly={activeTab === "request"} />}
        {showsJson && (
          <div className="flex shrink-0 items-center gap-1 max-sm:ml-auto">
            {/* First in the cluster, because it decides what Copy acts
                on. Absent where there is no document to read, so the button
                appearing is how you find out there is one. */}
            {html !== undefined && (
              <IconButton
                icon={AppWindow}
                aria-label={rendered ? "Show the source" : "Show the page"}
                variant="ghost"
                size="sm"
                className={cn(utilityButtonClass, rendered && "bg-accent text-foreground")}
                onClick={() => setRendered(!rendered)}
              />
            )}
            {phone && !text && (
              <IconButton
                icon={CodeXml}
                aria-label={rawJson ? "Show as fields" : "Show as JSON"}
                variant="ghost"
                size="sm"
                className={cn(utilityButtonClass, rawJson && "bg-accent text-foreground")}
                onClick={() => {
                  setRawJson(!rawJson);
                  setPersistedValue("payloadRawJson", !rawJson);
                }}
              />
            )}
            <IconButton icon={copied ? Check : Copy} aria-label="Copy JSON" variant="ghost" size="sm" className={utilityButtonClass} onClick={copy} />
          </div>
        )}
      </div>
      {activeTab === "headers" ? (
        <HeadersContent methodCall={methodCall} />
      ) : activeTab === "response" && !answered ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">Waiting for a response…</div>
      ) : (
        <>
          {activeTab === "response" && hasError && requestLine && (
            <div className="border-y border-border bg-destructive/10 px-4 py-1.5 font-mono text-xs text-destructive">{requestLine}</div>
          )}
          {activeTab === "response" &&
            hasError &&
            methodCall.missingVariables?.map((variable) => (
              <MissingVariableLine key={variable.name} variable={variable} onReveal={() => onRevealVariable(variable.name)} />
            ))}
          {page !== undefined ? (
            <RenderedPage html={page} url={methodCall.http!.url} />
          ) : readsFields ? (
            <PayloadFields key={`${methodCall.id}:${activeTab}`} value={content} root={activeTab} path={levelPath} onPathChange={setPath} />
          ) : (
            <JsonViewer rawText={rawText} marks={marks} onToggleMark={onToggleString} payload={`${methodCall.id}:${activeTab}`} focusable={!phone} />
          )}
        </>
      )}
    </div>
  );
};

// Sandboxed with nothing allowed: the page is drawn and its scripts, forms and
// navigation of the window are not. Its own canvas is white whatever Kaja's theme is,
// which is what the page was written against.
function RenderedPage({ html, url }: { html: string; url: string }) {
  const srcDoc = useMemo(() => renderableHtml(html, url), [html, url]);
  return <iframe title="Rendered response" sandbox="" srcDoc={srcDoc} className="min-h-0 w-full flex-1 border-0 bg-white" style={{ colorScheme: "light" }} />;
}

// The response says the API refused the call; this says what it was sent, which is
// the half of the story only Kaja knows.
function MissingVariableLine({ variable, onReveal }: { variable: MissingVariable; onReveal: () => void }) {
  return (
    <div className="flex items-center gap-3 border-b border-border bg-amber-500/10 px-4 py-1.5 text-xs text-amber-700 dark:text-amber-300">
      <span className="min-w-0 flex-1">{missingVariableSentence(variable)}, so it was sent as written.</span>
      <button type="button" className="shrink-0 rounded-full border border-amber-500 px-2 py-0.5 hover:bg-amber-500/10" onClick={onReveal}>
        {variable.defined ? "Set value" : "Define it"}
      </button>
    </div>
  );
}

interface PayloadTabsProps {
  methodCall: MethodCall;
  activeTab: ConsoleTab;
  onTabChange: (tab: ConsoleTab) => void;
}

const PayloadTabs = function ({ methodCall, activeTab, onTabChange }: PayloadTabsProps) {
  const isStreaming = methodCall.streamOutputs !== undefined;
  const streamCount = isStreaming ? methodCall.streamOutputs!.length : 0;

  const tab = (id: ConsoleTab, label: string) => (
    <button
      type="button"
      aria-pressed={activeTab === id}
      className={cn(payloadTabClass, activeTab === id && payloadTabActiveClass)}
      onClick={() => onTabChange(id)}
    >
      {label}
    </button>
  );

  return (
    <div className="flex shrink-0 items-center gap-4 max-sm:min-w-0 max-sm:shrink max-sm:gap-3 max-sm:overflow-hidden">
      {tab("request", "Request")}
      {tab("response", `Response${isStreaming && streamCount > 0 ? ` (${streamCount})` : ""}`)}
      {tab("headers", "Headers")}
    </div>
  );
};

interface ResponseSummaryProps {
  methodCall: MethodCall;
  bytes?: number;
  // The strip describes the pane in front of you, and the row above already states
  // what happened: on the request there is no status and no duration to have, so the
  // size of what was sent is the whole of what only this pane knows.
  sizeOnly?: boolean;
}

// Status colour appears here and in the call's dot, and nowhere else.
function CallVerdict({ methodCall, className }: { methodCall: MethodCall; className?: string }) {
  const status = callStatus(methodCall);
  const label = { pending: "Pending", streaming: "Streaming", success: "OK", error: callErrorCode(methodCall) ?? "Error" }[status];
  return (
    <span data-testid="console-status" className={cn("shrink-0 font-mono font-medium", statusClass(status), className)}>
      {label}
    </span>
  );
}

const ResponseSummary = function ({ methodCall, bytes, sizeOnly }: ResponseSummaryProps) {
  const duration = formatDuration(callDurationMs(methodCall));
  // The stated time is the API's once Kaja measured it; the round trip stays a
  // hover away.
  const durationTitle =
    methodCall.upstreamDurationMs !== undefined && methodCall.durationMs !== undefined
      ? `API ${formatDuration(methodCall.upstreamDurationMs)} · end to end ${formatDuration(methodCall.durationMs)}`
      : undefined;
  const size = formatBytes(bytes);
  const streamCount = methodCall.streamOutputs?.length;

  return (
    <div className="ml-auto flex shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap font-mono text-xs">
      {!sizeOnly && <CallVerdict methodCall={methodCall} />}
      {!sizeOnly && duration && (
        <span title={durationTitle} className="shrink-0 tabular-nums text-muted-foreground @max-[430px]:hidden">
          {duration}
        </span>
      )}
      {size && <span className="shrink-0 tabular-nums text-muted-foreground @max-[500px]:hidden">{size}</span>}
      {!sizeOnly && streamCount !== undefined && (
        <span className="shrink-0 text-muted-foreground @max-[560px]:hidden">
          {streamCount} {streamCount === 1 ? "message" : "messages"}
        </span>
      )}
    </div>
  );
};

interface HeadersContentProps {
  methodCall: MethodCall;
}

// The column the key and the verb are set against: enough for "GET" and the two
// spaces after it, which is what a wrapped request line hangs to.
const HANGING_INDENT = 30;

const HeadersContent = function ({ methodCall }: HeadersContentProps) {
  // One panel, and it is always the API's own headers: where Kaja carried the call it
  // reports what it exchanged upstream, and where the browser called the API directly
  // the transport headers are that exchange. The hop between the browser and Kaja is
  // never what a call is being read for.
  const upstreamRequestHeaders = methodCall.upstreamRequestHeaders || {};
  const upstreamResponseHeaders = methodCall.upstreamResponseHeaders || {};
  // The request line of the upstream call. A call reports its own; a failure from
  // before that was recorded still carries one, which is what the fallback reads.
  // A fetch states its own either way: the browser made that call, so nothing else
  // records which one it was.
  const requestLine = methodCall.requestLine ?? upstreamRequestLine(methodCall.error);
  // A fetch is the direct case by construction — nothing carried it, so the transport's
  // headers below are the API's own.
  const hasUpstream =
    methodCall.http === undefined &&
    (requestLine !== undefined || Object.keys(upstreamRequestHeaders).length > 0 || Object.keys(upstreamResponseHeaders).length > 0);
  const requestHeaders = hasUpstream ? upstreamRequestHeaders : methodCall.requestHeaders || {};
  const responseHeaders = hasUpstream ? upstreamResponseHeaders : methodCall.responseHeaders || {};
  const { bytes } = useMemo(
    () => responsePayload(methodCall, NONE_CLOSED),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [methodCall, methodCall.output, methodCall.error, methodCall.streamOutputs?.length, methodCall.streamComplete],
  );
  const answered = hasResponse(methodCall);
  // What the server said while it was working, which reached us between the request
  // and the response and is stated where it happened.
  const notices = methodCall.notices ?? [];

  return (
    <div className="@container min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-xs">
      {/* A narrow pane has no width for a key column: the longest name would take most of it. */}
      <div className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-7 gap-y-[3px] @max-[520px]:grid-cols-[minmax(0,1fr)]">
        <HeaderGroupBar label="Request" headers={requestHeaders} size={payloadBytes(methodCall.input)} />
        {requestLine && <RequestLine line={requestLine} />}
        <HeaderRows headers={requestHeaders} />
        {notices.length > 0 && (
          <>
            <HeaderGroupBar label="Notices" headers={{}} className="mt-4" />
            {notices.map((notice, index) => (
              <span key={index} className="whitespace-pre-wrap wrap-anywhere text-foreground" style={{ gridColumn: "1/-1" }}>
                {notice}
              </span>
            ))}
          </>
        )}
        <HeaderGroupBar
          label="Response"
          headers={responseHeaders}
          status={exchangeStatus(methodCall)}
          durationMs={callDurationMs(methodCall)}
          size={answered ? bytes : undefined}
          pending={!answered}
          className="mt-4"
        />
        {/* A call with no response yet keeps its bar and nothing under it: the half
            exists, and a placeholder would be stating something nobody sent. A stream
            has its headers before its first message. */}
        {(answered || hasUpstream) && <HeaderRows headers={responseHeaders} />}
      </div>
    </div>
  );
};

const statusToneClass: { [tone in StatusTone]: string } = {
  success: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/40 dark:text-emerald-400",
  redirect: "border-border bg-muted text-muted-foreground",
  error: "border-destructive bg-destructive/10 text-destructive",
};

interface HeaderGroupBarProps {
  label: string;
  headers: { [key: string]: string };
  status?: { code: string; reason?: string; tone: StatusTone };
  durationMs?: number;
  size?: number;
  pending?: boolean;
  className?: string;
}

/**
 * The rule above one half of the exchange, carrying what belongs to that half and
 * nothing the call row above already states: the status the response came with, the
 * time it took, the bytes each way, and the copy that takes this half alone.
 */
const HeaderGroupBar = function ({ label, headers, status, durationMs, size, pending, className }: HeaderGroupBarProps) {
  const [copied, setCopied] = useState(false);
  const names = Object.keys(headers);

  const copy = async () => {
    if (!(await copyText(names.map((name) => `${name}: ${headers[name]}`).join("\n")))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className={cn("mb-1.5 flex items-center gap-2.5", className)} style={{ gridColumn: "1/-1" }}>
      <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
      {status && (
        <span className={cn("flex h-5 min-w-0 items-center gap-1.5 rounded-md border px-1.5 text-[11px]", statusToneClass[status.tone])}>
          <span className="font-medium">{status.code}</span>
          {status.reason && <span className="truncate">{status.reason}</span>}
        </span>
      )}
      {pending && <span role="img" aria-label="Waiting for a response" className={cn("size-1.5 shrink-0 rounded-full", dotClass("pending"))} />}
      <span className="h-px min-w-4 flex-1 bg-border" />
      {durationMs !== undefined && (
        <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground @max-[340px]:hidden">{formatDuration(durationMs)}</span>
      )}
      {size !== undefined && <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground @max-[340px]:hidden">{formatBytes(size)}</span>}
      {names.length > 0 && (
        <IconButton
          icon={copied ? Check : Copy}
          aria-label={`Copy ${label.toLowerCase()} headers`}
          variant="ghost"
          size="xs"
          className="size-5 shrink-0 hover:bg-accent hover:text-foreground [&_svg]:size-3.5"
          onClick={copy}
        />
      )}
    </div>
  );
};

/**
 * The call, with the origin and the query behind the verb and the path. Those two are
 * what identify it; the rest is context, and dimming it is what lets the path be found
 * in a line that wraps over three of them.
 */
const RequestLine = function ({ line }: { line: string }) {
  const { method, origin, path, query } = splitRequestLine(line);

  return (
    <div className="mb-1.5 wrap-anywhere" style={{ gridColumn: "1/-1", textIndent: -HANGING_INDENT, paddingLeft: HANGING_INDENT }}>
      {method && <span className="font-medium text-foreground">{method}&nbsp;&nbsp;</span>}
      {origin && <span className="text-muted-foreground">{origin}</span>}
      <span className="text-foreground">{path}</span>
      {query && <span className="text-muted-foreground">{query}</span>}
    </div>
  );
};

/**
 * One row per header, names as the server sent them and in the order they arrived:
 * the log's job is to be complete, and reordering is editorialising. Both halves are
 * cells of the one grid, so a value starts at the same x wherever it is read.
 */
const HeaderRows = function ({ headers }: { headers: { [key: string]: string } }) {
  return (
    <>
      {Object.keys(headers).map((name) => (
        <HeaderRow key={name} name={name} value={headers[name]} />
      ))}
    </>
  );
};

const HeaderRow = function ({ name, value }: { name: string; value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!(await copyText(value))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  // `contents` rather than a row of its own: the two cells belong to the pane's one
  // grid, and only their wrapper can carry the hover the copy is revealed by.
  return (
    <div className="group contents">
      <span className="text-muted-foreground">{name}</span>
      <span className="relative wrap-anywhere text-foreground @max-[520px]:mb-1.5 @max-[520px]:pl-3">
        {value}
        <IconButton
          icon={copied ? Check : Copy}
          aria-label={`Copy ${name}`}
          variant="ghost"
          size="xs"
          tooltip="native"
          className="absolute -top-px right-0 size-5 bg-background opacity-0 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [&_svg]:size-3.5"
          onClick={copy}
        />
      </span>
    </div>
  );
};
