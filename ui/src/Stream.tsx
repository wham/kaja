import { AlertTriangle, Braces, Globe, OctagonX } from "lucide-react";
import { KIND_ICONS, Node } from "./railNode";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { freshReveal, Reveal, REVEAL_LIT_MS } from "./consoles";
import { BlockProps, BlockView } from "./BlockView";
import { ApproveGesture, CellRun } from "./blocks";
import { barFraction, callErrorCode } from "./callFormat";
import { cn } from "./cn";
import { PHONE_QUERY } from "./phone";
import { useAnswerFollow } from "./useAnswerFollow";
import { useMediaQuery } from "./useMediaQuery";
import { CellRef, TableView } from "./tableView";
import { ConsoleItem, FailureNotice, isScriptError, itemStatus, printedLevel, RunGroup, StreamEntry, worstStatus } from "./runs";
import { CallPayloadBox, CallPayloadProps, CallRow, LogRow } from "./RunLog";
import { callDurationMs, callLabel } from "./kaja";
import { Log, LogLevel } from "./server/api";

interface StreamProps {
  group: RunGroup;
  // A size, not a mode: everything below reads it only to decide how much air a
  // block is given.
  fullScreen?: boolean;
  onAnswer: (blockId: string, answers: string[]) => void;
  onCancelAsk: (blockId: string) => void;
  onDecide: (blockId: string, gesture: ApproveGesture) => void;
  // The run's calls and printed lines among what it drew, where the canvas shows them.
  entries?: StreamEntry[];
  now: number;
  payload: CallPayloadProps;
  // Opens a call in the log, which is where one the stream folded away is.
  onSelectCall: (itemId: string) => void;
  onFullScreen?: () => void;
  // Handed down to a perf block, which is a headline and the way to its charts.
  onOpenStats?: () => void;
  // Carried across entering and leaving full-screen, so the way back lands where you
  // left rather than at the top.
  scrollRef?: React.MutableRefObject<number>;
  // The answered question the canvas is following the run from, carried the same way.
  followRef: React.MutableRefObject<string | undefined>;
  // What a step asked to be shown.
  revealed?: Reveal;
  // View state rather than something the run drew, so it is held above the canvas
  // and survives switching views.
  tableViews: { [blockId: string]: TableView };
  onTableView: (blockId: string, view: TableView) => void;
  onTablePull: (blockId: string, search: string, want: number) => void;
  onTableCells: (blockId: string, cells: CellRef[]) => void;
  // A cell that runs another script. The canvas knows the destination and nothing
  // about the scripts folder, so going there is the window's to do.
  onRunScript: (run: CellRun) => void;
}

type Piece = { item: ConsoleItem } | { rows: StreamEntry[] };

// Calls in a row are one frame of rows; anything drawn stands on its own.
function pieces(entries: StreamEntry[]): Piece[] {
  const list: Piece[] = [];
  for (const entry of entries) {
    if (!("folded" in entry) && !entry.item.call && !entry.item.printed) {
      list.push({ item: entry.item });
      continue;
    }
    const last = list[list.length - 1];
    if (last && "rows" in last) last.rows.push(entry);
    else list.push({ rows: [entry] });
  }
  return list;
}

// The step canvas's rail, so a run read in the order it ran wears the same marks.
const RAIL =
  "relative grid grid-cols-[21px_minmax(0,1fr)] items-start gap-x-3 before:absolute before:-bottom-4 before:left-[10px] before:top-3 before:w-px before:bg-border last:before:hidden has-[+[data-text]]:before:hidden max-sm:gap-x-2.5";

function itemNode(item: ConsoleItem, waiting: boolean) {
  if (isScriptError(item)) return <Node icon={OctagonX} tone="error" />;
  if (!item.block) return <Node />;
  return <Node icon={KIND_ICONS[item.block.kind] ?? Braces} tone={waiting ? "waiting" : "idle"} low />;
}

function CallsNode({ rows }: { rows: StreamEntry[] }) {
  const status = worstStatus(rows.flatMap((row) => ("item" in row && row.item.call ? [row.item] : [])));
  return <Node icon={Globe} tone={status === "success" || status === "error" ? status : "idle"} busy={status === "pending" || status === "streaming"} />;
}

/**
 * What the run drew, in emission order, with its calls among it: the canvas of a
 * run its script cannot place.
 */
export function Stream({
  group,
  fullScreen,
  entries,
  now,
  payload,
  onAnswer,
  onCancelAsk,
  onDecide,
  onSelectCall,
  onFullScreen,
  onOpenStats,
  scrollRef,
  followRef,
  revealed,
  tableViews,
  onTableView,
  onTablePull,
  onTableCells,
  onRunScript,
}: StreamProps) {
  const unreported = group.unreported;
  const phone = useMediaQuery(PHONE_QUERY);
  const all = entries ?? group.drawn.map((item) => ({ item }));
  // The calls a crash happened on are what explains it, so they are read first.
  const shown = unreported.length === 0 ? all : all.filter((entry) => "folded" in entry || !isScriptError(entry.item));
  const crashes = unreported.length === 0 ? [] : group.drawn.filter(isScriptError);
  const scroller = useRef<HTMLDivElement>(null);
  const runId = group.run.id;
  const [opened, setOpened] = useState<{ runId: string; itemId: string }>();
  const open = opened?.runId === runId ? opened.itemId : undefined;
  const toggle = (itemId: string) => setOpened(open === itemId ? undefined : { runId, itemId });

  // The same document in another container, so the offset is carried rather than the
  // element.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !scrollRef) return;
    element.scrollTop = scrollRef.current;
    const remember = () => void (scrollRef.current = element.scrollTop);
    element.addEventListener("scroll", remember, { passive: true });
    return () => {
      remember();
      element.removeEventListener("scroll", remember);
    };
  }, [scrollRef, fullScreen]);

  // After the offset is restored, so what was asked for is where the canvas ends up.
  const [lit, setLit] = useState<string>();
  useLayoutEffect(() => {
    const itemId = freshReveal(revealed, "canvas");
    if (itemId === undefined) return;
    followRef.current = undefined;
    const element = scroller.current;
    const target = element?.querySelector(`[data-item="${CSS.escape(itemId)}"]`);
    if (!element || !(target instanceof HTMLElement)) return;
    element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top - 12;
    setLit(itemId);
    const timer = setTimeout(() => setLit(undefined), REVEAL_LIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed?.seq]);

  const noticeScroll = useAnswerFollow({ scroller, followRef, running: group.running, waitingId: group.awaiting?.id });
  const answer = (blockId: string, answers: string[]) => {
    followRef.current = blockId;
    onAnswer(blockId, answers);
  };
  const decide = useCallback(
    (blockId: string, gesture: ApproveGesture) => {
      followRef.current = blockId;
      onDecide(blockId, gesture);
    },
    [followRef, onDecide],
  );

  if (group.items.length === 0) {
    return <Stream.Notice>{group.running ? "Waiting for the first call…" : "This run drew nothing."}</Stream.Notice>;
  }
  if (shown.length === 0 && unreported.length === 0) {
    return <Stream.Notice>{group.running ? "Nothing drawn yet…" : "This run drew nothing."}</Stream.Notice>;
  }

  const entry = (item: ConsoleItem) => (
    <Stream.Entry
      item={item}
      fullScreen={fullScreen}
      onAnswer={answer}
      onCancelAsk={onCancelAsk}
      onDecide={decide}
      onFullScreen={onFullScreen}
      onOpenStats={onOpenStats}
      tableViews={tableViews}
      onTableView={onTableView}
      onTablePull={onTablePull}
      onTableCells={onTableCells}
      onRunScript={onRunScript}
    />
  );
  const slowest = group.stats.slowest;
  const stale = group.run.stale === true;

  return (
    <div
      ref={scroller}
      data-testid="canvas-stream"
      onScroll={noticeScroll}
      // Reaching for anything on the canvas is reading it. An answer is given on the
      // click, so the press before it does not undo it.
      onPointerDown={() => (followRef.current = undefined)}
      className={cn(
        "@container flex min-h-0 flex-1 flex-col gap-4 overflow-auto font-mono text-xs",
        fullScreen ? "px-8 py-6" : "p-3",
        group.run.stale && "opacity-70",
      )}
    >
      {pieces(shown).map((piece) =>
        "rows" in piece ? (
          <div key={"folded" in piece.rows[0] ? piece.rows[0].first.id : piece.rows[0].item.id} className={cn("shrink-0", RAIL)}>
            <span className="max-sm:mt-2">
              <CallsNode rows={piece.rows} />
            </span>
            <div data-testid="canvas-calls" className="min-w-0 overflow-hidden rounded-md border border-border bg-card">
              {piece.rows.map((row) =>
                "folded" in row ? (
                  <button
                    key={row.first.id}
                    type="button"
                    data-testid="canvas-calls-folded"
                    className="flex h-6 w-full items-center px-3 text-left text-muted-foreground hover:bg-accent/50 hover:text-foreground max-sm:h-11 max-sm:pl-4"
                    onClick={() => onSelectCall(row.first.id)}
                  >
                    {row.folded.toLocaleString()} more {row.folded === 1 ? "call" : "calls"}
                  </button>
                ) : row.item.call ? (
                  <div key={row.item.id} data-item={row.item.id}>
                    <CallRow
                      id={row.item.id}
                      name={callLabel(row.item.call)}
                      timestamp={row.item.timestamp}
                      loopKey={row.item.key}
                      status={itemStatus(row.item)}
                      now={row.item.call.durationMs === undefined ? now : 0}
                      durationMs={callDurationMs(row.item.call)}
                      errorCode={callErrorCode(row.item.call)}
                      fraction={barFraction(callDurationMs(row.item.call), slowest)}
                      selected={row.item.id === open}
                      stale={stale}
                      onSelect={toggle}
                      tall={phone}
                      inPlace
                    />
                    {row.item.id === open && (
                      <div className="border-y border-border bg-background">
                        <CallPayloadBox item={row.item} {...payload} />
                      </div>
                    )}
                  </div>
                ) : (
                  <LogRow
                    key={row.item.id}
                    id={row.item.id}
                    timestamp={row.item.timestamp}
                    level={printedLevel(row.item)}
                    message={row.item.logs?.[0]?.message ?? ""}
                    selected={false}
                    stale={stale}
                    onSelect={onSelectCall}
                    tall={phone}
                  />
                ),
              )}
            </div>
          </div>
        ) : (
          // Blocks keep their full height and the canvas scrolls. Without this a long table
          // is squeezed to a couple of rows to make the run fit.
          <div
            key={piece.item.id}
            data-item={piece.item.id}
            data-text={piece.item.block?.kind === "text" || undefined}
            className={cn("shrink-0", piece.item.block?.kind === "text" ? "flex" : RAIL)}
          >
            {piece.item.block?.kind !== "text" && itemNode(piece.item, group.awaiting?.id === piece.item.id)}
            <div
              className={cn(
                "min-w-0 flex-1 rounded-lg outline outline-1 outline-offset-4 transition-[outline-color] duration-500",
                lit === piece.item.id ? "outline-ring" : "outline-transparent",
              )}
            >
              {entry(piece.item)}
            </div>
          </div>
        ),
      )}
      {unreported.map((failure) => (
        <div key={failure.itemId} className={cn("shrink-0", RAIL)}>
          <Node icon={Globe} tone="error" />
          <Stream.Failure failure={failure} onOpen={() => onSelectCall(failure.itemId)} />
        </div>
      ))}
      {crashes.map((item) => (
        <div key={item.id} className={cn("shrink-0", RAIL)}>
          {itemNode(item, false)}
          {entry(item)}
        </div>
      ))}
    </div>
  );
}

Stream.Notice = function ({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 flex-1 items-center justify-center p-3 text-center text-xs text-muted-foreground">{children}</div>;
};

interface EntryProps extends Omit<BlockProps, "id" | "block"> {
  item: ConsoleItem;
}

Stream.Entry = function ({ item, ...handlers }: EntryProps) {
  if (item.logs) return <Stream.Logs logs={item.logs} />;
  if (!item.block) return null;
  return <BlockView id={item.id} block={item.block} {...handlers} />;
};

/**
 * A failure nothing was drawn after — the canvas does not interrupt itself for one
 * the script reported in a better place. Stated once per method.
 */
Stream.Failure = function ({ failure, onOpen }: { failure: FailureNotice; onOpen: () => void }) {
  const said = [failure.code, failure.message].filter(Boolean).join(" ");

  return (
    <div
      data-testid="canvas-failure"
      className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-destructive"
    >
      <AlertTriangle size={14} className="shrink-0" />
      <span className="min-w-0 truncate">
        {failure.count > 1 && `${failure.count} × `}
        {failure.method} failed{said && `: ${said}`}
      </span>
      <button type="button" className="ml-auto shrink-0 whitespace-nowrap hover:text-foreground" onClick={onOpen}>
        Open in log
      </button>
    </div>
  );
};

// A script that threw is the run's own failure rather than any one call's.
Stream.Logs = function ({ logs }: { logs: Log[] }) {
  const failed = logs.some((log) => log.level === LogLevel.LEVEL_ERROR);
  return (
    <div
      className={cn("flex flex-col gap-1 rounded-r-md border-l-2 py-2.5 pl-3 pr-3", failed ? "border-destructive bg-destructive/10" : "border-border bg-card")}
    >
      {logs.map((log, index) => (
        <div key={index} className={cn("whitespace-pre-wrap break-words", failed ? "text-destructive" : "text-foreground")}>
          {log.message.trim()}
        </div>
      ))}
    </div>
  );
};
