import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Braces,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Files,
  Gauge,
  Globe,
  Hand,
  Hash,
  Link,
  ListChecks,
  LogIn,
  LucideIcon,
  Plus,
  Repeat,
  Table2,
  TextCursorInput,
  Timer,
} from "lucide-react";
import { App, Method } from "./apps";
import { appType, getAppType } from "./appTypes";
import { callErrorCode, formatDuration } from "./callFormat";
import { BlockProps, BlockView } from "./BlockView";
import { cn } from "./cn";
import { PLAIN_TEXT } from "./components/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/dropdown-menu";
import { Spinner } from "./components/spinner";
import { freshReveal, Reveal, REVEAL_LIT_MS } from "./consoles";
import { InlineText } from "./InlineText";
import { callDurationMs } from "./kaja";
import { methodTag } from "./phone";
import { addField, callsListingFields, fieldKind, fieldRows, removeField } from "./requestFields";
import { controlFor, RequestValue, requestValues, TextControl, ValueControl } from "./requestValues";
import { CallPayloadBox, CallPayloadProps } from "./RunLog";
import { ConsoleItem, isScriptError, itemStatus, RunGroup, worstStatus } from "./runs";
import { hasSteps, Marks, placedMarks, readMarks, readSteps, Step, stepHint, StepPart } from "./scriptSteps";
import { CANVAS_ORIGIN } from "./scriptView";
import { leadItem, loopDrew, LoopPass, loopRun, nextFailedPass, openPass, Picks, readsOnto, sentValue, stepItems, tickPasses } from "./stepRuns";
import { TextBuffer } from "./textBuffer";
import { useAnswerFollow } from "./useAnswerFollow";

const READ_DELAY_MS = 150;
const STRIP_TICKS = 60;
// How many passes of a loop that draws are on the page before the earlier ones are asked for.
const DRAWN_PASSES = 20;

/** The script a console's runs are of, where its canvas is what is being read. */
export interface CanvasScript {
  buffer: TextBuffer;
  apps: App[];
  readOnly: boolean;
  onEdit: () => void;
  onShowCode: (offset?: number) => void;
}

export interface ScriptReading {
  code: string;
  steps: Step[];
  marks?: Marks;
  placed: ReadonlySet<number>;
}

function readScript(code: string): ScriptReading | undefined {
  const steps = readSteps(code);
  if (!steps) return undefined;
  const marks = readMarks(code);
  return { code, steps, marks, placed: marks ? placedMarks(steps, marks) : new Set() };
}

/** The buffer read as steps, and the way to read it again now rather than in a moment. */
export function useScriptReading(buffer: TextBuffer | undefined): [ScriptReading | undefined, () => void] {
  const [, setBeat] = useState(0);
  const held = useRef<{ buffer?: TextBuffer; reading?: ScriptReading }>({});
  if (held.current.buffer !== buffer) held.current = { buffer, reading: buffer && readScript(buffer.getValue()) };

  const read = useCallback(() => {
    const current = held.current;
    const code = current.buffer?.getValue();
    if (code === undefined || code === current.reading?.code) return;
    // A buffer that doesn't parse keeps the steps it had until it does.
    const reading = readScript(code);
    if (!reading) return;
    current.reading = reading;
    setBeat((beat) => beat + 1);
  }, []);

  useEffect(() => {
    if (!buffer) return;
    read();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = buffer.onDidChange(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(read, READ_DELAY_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [buffer, read]);

  return [held.current.reading, read];
}

type BlockHandlers = Omit<BlockProps, "id" | "block" | "fullScreen" | "onFullScreen">;

interface CanvasProps {
  script: CanvasScript;
  reading: ScriptReading;
  onRead: () => void;
  group?: RunGroup;
  fullScreen?: boolean;
  // What is said over the canvas about the run, and what can be done about it.
  note?: React.ReactNode;
  blocks: BlockHandlers;
  payload: CallPayloadProps;
  revealed?: Reveal;
  // The call picked in the log beside the canvas.
  marked?: string;
  onOpenLog: (itemId: string) => void;
  onShowPrinted: () => void;
}

const TOKEN = "inline-flex h-5 max-w-full items-center rounded px-1.5 font-mono text-xs max-sm:h-7 max-sm:text-[13px]";

// Where each script was left, since taking the screen and giving it back are two mounts.
const scrolled = new WeakMap<TextBuffer, number>();

/**
 * A script as the steps it takes, each turning into what it made once it has run. It is
 * read off the buffer and writes back only the literal a value was changed in and the
 * property a field was added or removed as, so the file stays the one thing that is true.
 */
export function Canvas({ script, reading, onRead, group, fullScreen, note, blocks, payload, revealed, marked, onOpenLog, onShowPrinted }: CanvasProps) {
  const { buffer, apps, readOnly, onEdit, onShowCode } = script;
  const [opened, setOpened] = useState<Set<string>>(() => new Set());

  const values = useMemo(() => {
    const byStart = new Map<number, RequestValue>();
    if (!readOnly) for (const value of requestValues(reading.code, apps)) byStart.set(value.start, value);
    return byStart;
  }, [reading.code, apps, readOnly]);

  const listsFields = useMemo(() => (readOnly ? new Set<number>() : callsListingFields(reading.code, apps)), [reading.code, apps, readOnly]);
  // Where the value of a field just added is written, which is the one that opens to be typed.
  const [fresh, setFresh] = useState<number>();

  const rewrite = (next: string | undefined) => {
    // The steps are a reading of one text, and only that text has these offsets.
    if (next === undefined || buffer.getValue() !== reading.code || next === reading.code) return false;
    buffer.setValue(next, CANVAS_ORIGIN);
    onRead();
    onEdit();
    return true;
  };

  const toggle = useCallback((key: string) => {
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  const runId = group?.run.id;
  const [looking, setLooking] = useState<Looking>(() => lookingAt(undefined));
  const look = looking.runId === runId ? looking : lookingAt(runId);
  const update = (change: (current: Looking) => Partial<Looking>) =>
    setLooking((current) => {
      const now = current.runId === runId ? current : lookingAt(runId);
      return { ...now, ...change(now) };
    });

  const { marks } = reading;
  const ran: Ran | undefined = readsOnto(group, marks) && marks ? { group, marks, picks: NO_PICKS } : undefined;
  // What went wrong is what the run is read for, so it is open until somebody closes it.
  const firstFailed = ran && ran.group.run.perf === undefined ? ran.group.calls.find((item) => itemStatus(item) === "error")?.id : undefined;

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef<string | undefined>(undefined);
  const noticeScroll = useAnswerFollow({
    scroller,
    followRef: following,
    running: group?.running === true,
    waitingId: group?.awaiting?.id,
    lastItemId: group?.items[group.items.length - 1]?.id,
  });
  const anchor = useAnchor(scroller, content, following);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = scrolled.get(buffer) ?? 0;
  }, [buffer]);

  const [lit, setLit] = useState<string>();
  const [showing, setShowing] = useState<{ itemId: string }>();
  useLayoutEffect(() => {
    const itemId = freshReveal(revealed, "canvas");
    if (itemId === undefined) return;
    const item = ran?.group.items.find((candidate) => candidate.id === itemId);
    if (ran && item?.call && item.at) {
      const { mark, passes = [] } = item.at;
      const { at, loops } = ran.marks.list[mark];
      update((now) => ({
        passes: new Map([...now.passes, ...loops.flatMap((loop, depth) => (passes[depth] === undefined ? [] : [[loop, passes[depth]] as const]))]),
        calls: new Map(now.calls).set(placeOf(at, passes), itemId),
      }));
    }
    setShowing({ itemId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed?.seq]);
  // Once the pass and the call it is in are the ones drawn, which is a render later.
  useLayoutEffect(() => {
    if (!showing || !showItem(scroller.current, showing.itemId, true)) return;
    following.current = undefined;
    setLit(showing.itemId);
    const timer = setTimeout(() => setLit(undefined), REVEAL_LIT_MS);
    return () => clearTimeout(timer);
  }, [showing]);

  // A run that stops to ask has to be seen asking, unless the page is being read.
  const touched = useRef<string | undefined>(undefined);
  const touch = () => (touched.current = runId);
  const waitingId = group?.awaiting?.id;
  useLayoutEffect(() => {
    if (waitingId !== undefined && touched.current !== runId && following.current === undefined) showItem(scroller.current, waitingId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingId]);

  const context: Context = {
    code: reading.code,
    apps,
    values,
    listsFields,
    fresh,
    editable: !readOnly,
    opened,
    toggle,
    write: (value, written) => void rewrite(reading.code.slice(0, value.start) + written + reading.code.slice(value.end)),
    add: (call, path) => {
      const added = addField(reading.code, apps, call, path);
      if (added && rewrite(added.code)) setFresh(added.at);
    },
    remove: (property) => void rewrite(removeField(reading.code, property)),
    onFreshOpened: () => setFresh(undefined),
    onShowCode,
    blocks: {
      ...blocks,
      onAnswer: (blockId, answers) => {
        following.current = blockId;
        blocks.onAnswer(blockId, answers);
      },
      onDecide: (blockId, gesture) => {
        following.current = blockId;
        blocks.onDecide(blockId, gesture);
      },
    },
    payload,
    lit,
    marked,
    look,
    isOpen: (item, stepped) => look.open.get(item.id) ?? (item.id === firstFailed || (stepped === true && itemStatus(item) === "error")),
    setOpen: (itemId, open) => update((now) => ({ open: new Map(now.open).set(itemId, open) })),
    showCall: (place, itemId) => update((now) => ({ calls: new Map(now.calls).set(place, itemId), open: new Map(now.open).set(itemId, true) })),
    pick: (loop, pass) => update((now) => ({ passes: new Map(now.passes).set(loop, pass) })),
    ran,
  };

  return (
    <div
      ref={scroller}
      data-testid="canvas"
      onScroll={() => {
        noticeScroll();
        anchor.hold();
        if (scroller.current && scroller.current.clientHeight > 0) scrolled.set(buffer, scroller.current.scrollTop);
      }}
      onWheel={touch}
      onTouchMove={touch}
      onPointerDown={() => (following.current = undefined)}
      className="@container/canvas min-h-0 flex-1 overflow-auto bg-background [overflow-anchor:none]"
    >
      <div
        ref={content}
        className={cn(
          "mx-auto flex w-full flex-col gap-2 px-7 pb-24 pt-5 @max-[520px]/canvas:px-4 max-sm:px-4 max-sm:pb-10 max-sm:pt-4",
          fullScreen ? "max-w-[1200px]" : "max-w-[940px]",
          group?.run.stale && "opacity-70",
        )}
      >
        {note}
        {hasSteps(reading.steps) ? (
          <div className="flex min-w-0 flex-col gap-2">
            <StepList steps={reading.steps} context={context} />
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
            <span>This script calls no API and draws nothing, so its canvas is empty.</span>
            <button type="button" className="text-foreground underline underline-offset-2" onClick={() => onShowCode()}>
              Show code
            </button>
          </div>
        )}
        {ran && <Unplaced ran={ran} placed={reading.placed} context={context} onOpenLog={onOpenLog} onShowPrinted={onShowPrinted} />}
      </div>
    </div>
  );
}

function showItem(scroller: HTMLElement | null, itemId: string, ifNeeded = false): boolean {
  const target = scroller?.querySelector(`[data-item="${CSS.escape(itemId)}"]`);
  if (!scroller || !target) return false;
  const view = scroller.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  if (ifNeeded && rect.top >= view.top && rect.bottom <= view.bottom) return true;
  // Whole where there is room for it, and from its top where there isn't.
  const down = ifNeeded ? Math.min(rect.bottom - view.bottom + 24, rect.top - view.top - 24) : rect.top - view.top - 24;
  scroller.scrollTop += down;
  return true;
}

/**
 * Holds what is being read where it is while the steps above it fill in, which WebKit
 * has no scroll anchoring to do. What is held is the step over the top edge, or the
 * first one under it.
 */
function useAnchor(
  scroller: React.RefObject<HTMLDivElement | null>,
  content: React.RefObject<HTMLDivElement | null>,
  following: React.RefObject<string | undefined>,
): { hold: () => void } {
  const held = useRef<{ element: Element; top: number; scrollTop: number } | undefined>(undefined);
  const hold = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    const edge = element.getBoundingClientRect().top;
    let found: { element: Element; top: number } | undefined;
    for (const step of element.querySelectorAll("[data-step]")) {
      const rect = step.getBoundingClientRect();
      if (rect.top > edge) {
        found ??= { element: step, top: rect.top - edge };
        break;
      }
      if (rect.bottom > edge) found = { element: step, top: rect.top - edge };
    }
    held.current = found && { ...found, scrollTop: element.scrollTop };
  }, [scroller]);

  useLayoutEffect(() => {
    const observed = content.current;
    if (!observed) return;
    const observer = new ResizeObserver(() => {
      const element = scroller.current;
      const was = held.current;
      if (element && was?.element.isConnected && following.current === undefined && element.scrollTop > 0) {
        // How far the step moved in the page, so a scroll since it was held, such as a search
        // going to its match, is not taken back. One the page grew too short for is no scroll.
        const top = was.element.getBoundingClientRect().top - element.getBoundingClientRect().top;
        const moved = top + element.scrollTop - (was.top + was.scrollTop);
        const from = was.scrollTop > element.scrollHeight - element.clientHeight ? was.scrollTop : element.scrollTop;
        if (Math.abs(moved) >= 1) element.scrollTop = from + moved;
      }
      hold();
    });
    observer.observe(observed);
    return () => observer.disconnect();
  }, [scroller, content, following, hold]);

  return { hold };
}

// What of a run is being looked at, which goes with the run.
interface Looking {
  runId?: string;
  // The pass picked in a loop, by its mark.
  passes: ReadonlyMap<number, number>;
  // The call shown at a step that made several, by the step and the passes it is in.
  calls: ReadonlyMap<string, string>;
  open: ReadonlyMap<string, boolean>;
}

function lookingAt(runId: string | undefined): Looking {
  return { runId, passes: new Map(), calls: new Map(), open: new Map() };
}

const NO_PICKS: Picks = new Map();

// The run the steps are showing, where it was made on a script of this shape.
interface Ran {
  group: RunGroup;
  marks: Marks;
  // The pass each loop around a step is being read at.
  picks: Picks;
}

interface Context {
  code: string;
  apps: App[];
  values: Map<number, RequestValue>;
  listsFields: Set<number>;
  fresh?: number;
  opened: Set<string>;
  toggle: (key: string) => void;
  write: (value: RequestValue, written: string) => void;
  add: (call: number, path: string[]) => void;
  remove: (property: number) => void;
  editable: boolean;
  onFreshOpened: () => void;
  onShowCode: (offset?: number) => void;
  blocks: BlockHandlers;
  payload: CallPayloadProps;
  lit?: string;
  marked?: string;
  look: Looking;
  // A pass somebody picked opens what failed in it, where a page of failures opens the first.
  stepped?: boolean;
  isOpen: (item: ConsoleItem, stepped?: boolean) => boolean;
  setOpen: (itemId: string, open: boolean) => void;
  showCall: (place: string, itemId: string) => void;
  pick: (loop: number, pass: number) => void;
  ran?: Ran;
  // One pass among several on the page, which draws only what it came to.
  only?: "reached";
}

// A call step in one pass of each loop around it, outermost first.
function placeOf(at: number | undefined, passes: number[]): string {
  return `${at}:${passes.join(",")}`;
}

// A list inside another step's own row is that step's, so it draws no rail of its own.
function StepList({ steps, context, inline }: { steps: Step[]; context: Context; inline?: boolean }) {
  return (
    <>
      {steps.map((step, index) => (
        <StepRow key={`${index}:${step.kind}:${step.title}`} step={step} context={context} inline={inline} />
      ))}
    </>
  );
}

// Whether the run came to this step or to any under it, and undefined where no mark says.
function reached(step: Step, ran: Ran): boolean | undefined {
  const mark = step.at === undefined ? undefined : ran.marks.byOffset.get(step.at);
  let known: boolean | undefined;
  if (mark !== undefined && ran.marks.list[mark].kind !== "loop") {
    if (stepItems(ran.group, ran.marks, mark, ran.picks).length > 0) return true;
    known = false;
  }
  for (const child of step.children ?? []) {
    const under = reached(child, ran);
    if (under) return true;
    known ??= under;
  }
  return known;
}

interface Made {
  calls: ConsoleItem[];
  blocks: ConsoleItem[];
  // The script's own error, where this is the step it stopped at.
  stopped?: ConsoleItem;
}

const NOTHING: Made = { calls: [], blocks: [] };

function madeBy(step: Step, ran: Ran | undefined): Made {
  const mark = ran && step.at !== undefined ? ran.marks.byOffset.get(step.at) : undefined;
  if (!ran || mark === undefined) return NOTHING;
  const items = stepItems(ran.group, ran.marks, mark, ran.picks);
  if (items.length === 0) return NOTHING;
  return { calls: items.filter((item) => item.call), blocks: items.filter((item) => item.block), stopped: items.find(isScriptError) };
}

function StepRow({ step, context, inline }: { step: Step; context: Context; inline?: boolean }) {
  const { ran } = context;
  const came = ran && reached(step, ran);
  if (context.only === "reached" && came !== true) return null;
  const made = madeBy(step, ran);

  const body = () => {
    switch (step.kind) {
      case "code":
        return <CodeRow step={step} context={context} />;
      case "group":
        return <GroupRow step={step} context={context} came={came} />;
      case "call":
      case "fetch":
        return <CallRow step={step} calls={made.calls} context={context} dim={came === false} />;
      case "pages":
        return step.children?.length ? <StepList steps={step.children} context={context} inline /> : <VerbLine verb="pages" name="Pages" />;
      case "run":
        return (
          <VerbLine verb="run" name="Link">
            <Parts step={step} context={context} />
          </VerbLine>
        );
      case "input":
        return <InputRow step={step} blocks={made.blocks} context={context} dim={came === false} />;
      default:
        return <DrawnStep step={step} blocks={made.blocks} context={context} dim={came === false} />;
    }
  };

  const isText = step.kind === "draw" && step.title === "Text";
  return (
    <div
      data-step={step.kind}
      data-text={isText || undefined}
      className={cn("flex min-w-0 flex-col gap-2", isText ? "mb-1 mt-[18px] first:mt-0 [[data-text]+&]:mt-0" : !inline && RAIL)}
    >
      {body()}
      {made.stopped && <Stopped item={made.stopped} onShowCode={() => context.onShowCode(step.from)} />}
    </div>
  );
}

// The hairline from a step's mark to the next one's, which a text breaks.
const RAIL =
  "relative before:absolute before:-bottom-2 before:left-[10px] before:top-3 before:w-px before:bg-foreground/20 last:before:hidden has-[+[data-text]]:before:hidden";

const TONES = {
  idle: "border-foreground/30 text-foreground/80",
  success: "border-emerald-500/70 from-emerald-500/15 to-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  error: "border-destructive/50 from-destructive/10 to-destructive/10 text-destructive",
  waiting: "border-amber-500/50 from-amber-500/10 to-amber-500/10 text-amber-600 dark:text-amber-400",
};

type Tone = keyof typeof TONES;

/** A step's mark on the rail, in the colour of how it went. One with no icon is a dot. */
function Node({ icon: Icon, tone = "idle", busy, low }: { icon?: LucideIcon; tone?: Tone; busy?: boolean; low?: boolean }) {
  return (
    <span aria-hidden className={cn("relative flex h-[22px] w-[21px] shrink-0 items-center justify-center max-sm:h-7", low && "mt-1.5")}>
      {busy || Icon ? (
        <span className={cn("flex size-[21px] items-center justify-center rounded-full border bg-background bg-linear-to-b", TONES[tone])}>
          {busy ? <Spinner className="size-3 shrink-0" /> : Icon && <Icon className="size-3 shrink-0" strokeWidth={1.75} />}
        </span>
      ) : (
        <span className="size-[7px] rounded-full border border-foreground/25 bg-background" />
      )}
    </span>
  );
}

function Railed({ node, children }: { node: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[21px_minmax(0,1fr)] items-start gap-x-3 max-sm:gap-x-2.5">
      {node}
      <div className="flex min-w-0 flex-col gap-2">{children}</div>
    </div>
  );
}

// Where a step's own row starts, for what stands under it.
const UNDER_NODE = "ml-[33px] max-sm:ml-[31px]";

function Parts({ step, context, sent }: { step: Step; context: Context; sent?: unknown }) {
  return (
    <>
      {step.parts.map((part, index) => (
        <Part key={index} part={part} context={context} sent={sent} />
      ))}
    </>
  );
}

function Stopped({ item, onShowCode }: { item: ConsoleItem; onShowCode: () => void }) {
  return (
    <div
      data-testid="step-stopped"
      data-item={item.id}
      className={cn("flex flex-col gap-1 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[13px] leading-5", UNDER_NODE)}
    >
      <span className="font-medium text-destructive">The script stopped here.</span>
      <span className="break-words font-mono text-xs leading-5 text-foreground">{item.logs?.map((log) => log.message).join("\n")}</span>
      <button
        type="button"
        onClick={onShowCode}
        className="self-start text-xs text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:py-1.5 max-sm:text-[13px]"
      >
        Show in code
      </button>
    </div>
  );
}

function CodeRow({ step, context }: { step: Step; context: Context }) {
  const source = context.code.slice(step.from, step.to);
  const open = context.opened.has(source);
  const named = step.parts.map((part) => part.text).join(" ");
  return (
    <Railed node={<Node />}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => context.toggle(source)}
        className="flex max-w-full items-center gap-1.5 self-start rounded font-mono text-xs leading-5 text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:py-1"
      >
        {open ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
        <span className="truncate">{named || (step.lines === 1 ? "1 line of code" : `${step.lines} lines of code`)}</span>
      </button>
      {open && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <pre className="overflow-x-auto px-3 py-2 font-mono text-xs leading-[18px] text-[var(--code-text)]">{source}</pre>
          <button
            type="button"
            onClick={() => context.onShowCode(step.from)}
            className="w-full border-t border-border px-3 py-1.5 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:py-2.5"
          >
            Edit in code
          </button>
        </div>
      )}
    </Railed>
  );
}

const NESTED = "flex min-w-0 flex-col gap-2 pl-[33px] max-sm:pl-4";

function GroupRow({ step, context, came }: { step: Step; context: Context; came: boolean | undefined }) {
  const { ran } = context;
  const children = step.children ?? [];
  const mark = ran && step.at !== undefined ? ran.marks.byOffset.get(step.at) : undefined;
  if (step.title === "At once") return <StepList steps={children} context={context} inline />;
  if (ran && mark !== undefined && ran.group.run.steps!.passes[mark] !== undefined) return <LoopRow step={step} loop={mark} context={{ ...context, ran }} />;

  const key = `${step.from}:${step.title}`;
  // A branch nothing went into is said in a line, and is still there to be read.
  const folded = came === false && ran?.group.running === false && !context.opened.has(key);
  return (
    <>
      {came === false && ran?.group.running === false ? (
        <GroupName step={step}>
          <button
            type="button"
            aria-expanded={!folded}
            onClick={() => context.toggle(key)}
            className="flex max-w-full items-center gap-1.5 self-start rounded opacity-60 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring max-sm:py-1"
          >
            {folded ? <ChevronRight className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
            <GroupLabel step={step} />
            <span className="shrink-0 text-xs text-muted-foreground">not reached</span>
          </button>
        </GroupName>
      ) : (
        <GroupName step={step} />
      )}
      {!folded && (
        <div className={NESTED}>
          <StepList steps={children} context={context} />
        </div>
      )}
    </>
  );
}

function GroupLabel({ step }: { step: Step }) {
  return (
    <span className="min-w-0 truncate text-xs leading-[22px] text-muted-foreground max-sm:text-[13px] max-sm:leading-7">
      {step.title} <span className="font-mono">{step.parts.map((part) => part.text).join(" ")}</span>
    </span>
  );
}

function GroupName({ step, children }: { step: Step; children?: React.ReactNode }) {
  return <Railed node={<Node icon={step.at === undefined ? undefined : Repeat} />}>{children ?? <GroupLabel step={step} />}</Railed>;
}

/**
 * A loop that ran. One that drew is read whole, a pass after a pass, since what it drew
 * is the point of it; one that only called is read a pass at a time under its strip.
 */
function LoopRow({ step, loop, context }: { step: Step; loop: number; context: Context & { ran: Ran } }) {
  const { ran } = context;
  const { group, marks, picks } = ran;
  const [earlier, setEarlier] = useState(false);
  const children = step.children ?? [];
  const run = loopRun(group, marks, loop, picks);
  const at = (pass: number): Context => ({ ...context, ran: { ...ran, picks: new Map(picks).set(loop, pass) } });
  const name = <GroupName step={step} />;

  if (loopDrew(group, marks, loop)) {
    const hidden = earlier ? 0 : Math.max(0, run.passes.length - DRAWN_PASSES);
    const passes = run.passes.slice(hidden);
    return (
      <>
        {name}
        <div className={cn(NESTED, "gap-4")}>
          {hidden > 0 && (
            <button type="button" onClick={() => setEarlier(true)} className={LINK}>
              Show {hidden.toLocaleString()} earlier {hidden === 1 ? "pass" : "passes"}
            </button>
          )}
          {passes.map((pass, index) => (
            <div key={pass.pass} className="flex min-w-0 flex-col gap-2 empty:hidden">
              <StepList
                steps={children}
                context={{ ...at(pass.pass), only: passes.length > 1 && !(group.running && index === passes.length - 1) ? "reached" : context.only }}
              />
            </div>
          ))}
        </div>
      </>
    );
  }

  const picked = context.look.passes.get(loop);
  const shown = picked !== undefined && run.passes.some((pass) => pass.pass === picked) ? picked : openPass(run, group.running);
  if (shown === undefined) {
    return (
      <>
        {name}
        <div className={cn(NESTED, "opacity-50")}>
          <StepList steps={children} context={context} />
        </div>
      </>
    );
  }
  return (
    <>
      {name}
      <div className={NESTED}>
        {run.passes.length > 1 && <PassStrip passes={run.passes} failed={run.failed} shown={shown} onPick={(pass) => context.pick(loop, pass)} />}
        <StepList steps={children} context={{ ...at(shown), stepped: context.stepped || picked !== undefined }} />
      </div>
    </>
  );
}

const LINK =
  "self-start text-xs text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:py-1.5 max-sm:text-[13px]";

function CallRow({ step, calls, context, dim }: { step: Step; calls: ConsoleItem[]; context: Context; dim: boolean }) {
  const called = step.kind === "call" ? findCalled(context.apps, step) : undefined;
  const method = called?.method;
  const app = called?.app ?? importedApp(context.apps, step);
  const icon = step.kind === "fetch" ? Globe : app && getAppType(appType(app.configuration))?.icon;
  const verb = step.kind === "fetch" ? step.method : method?.http?.split(" ")[0]?.toUpperCase();
  const writes = step.kind === "fetch" ? verb !== "GET" && verb !== "HEAD" : method !== undefined && methodTag(method) === "write";

  const place = placeOf(step.at, [...(context.ran?.picks ?? NO_PICKS).values()]);
  const picked = context.look.calls.get(place);
  const shown = (picked !== undefined ? calls.find((item) => item.id === picked) : undefined) ?? leadItem(calls);
  const open = shown !== undefined && context.isOpen(shown, context.stepped);
  const sent = shown?.call && !shown.call.http ? shown.call.input : undefined;
  const adds = step.kind === "call" && step.at !== undefined && context.listsFields.has(step.at);
  const status = shown === undefined ? undefined : calls.length === 1 ? itemStatus(shown) : worstStatus(calls);
  const busy = status === "pending" || status === "streaming";

  return (
    <Railed node={<Node icon={icon ?? Globe} tone={status === "success" || status === "error" ? status : "idle"} busy={busy} />}>
      <div
        data-item={shown?.id}
        className={cn(
          "group/row flex min-w-0 items-start gap-x-2.5 gap-y-1 rounded-md outline outline-1 outline-offset-4 transition-[outline-color] duration-500 @max-[520px]/canvas:flex-wrap max-sm:flex-wrap",
          shown !== undefined && (context.lit === shown.id || context.marked === shown.id) ? "outline-ring" : "outline-transparent",
          dim && "opacity-50",
        )}
      >
        <span
          className={cn(
            "flex min-w-0 shrink-0 items-center gap-1.5 truncate font-mono text-[13px] leading-[22px] @max-[520px]/canvas:shrink max-sm:shrink max-sm:text-[14px] max-sm:leading-7",
            method?.deprecated && "line-through",
          )}
        >
          <span className="truncate">{step.title}</span>
          {verb && writes && (
            <span className="rounded border border-amber-500/50 px-1 text-[10px] font-semibold leading-[14px] tracking-wide text-amber-600 dark:text-amber-400">
              {verb}
            </span>
          )}
        </span>
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 py-px",
            step.parts.length > 0 && "@max-[520px]/canvas:order-last @max-[520px]/canvas:basis-full max-sm:order-last max-sm:basis-full",
          )}
        >
          <Parts step={step} context={context} sent={sent} />
          {adds && <Fields call={step.at!} title={step.title} context={context} />}
          {step.result && (
            <span
              title={step.result}
              className="truncate pl-1 font-mono text-xs leading-5 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 max-sm:hidden"
            >
              → {step.result}
            </span>
          )}
        </div>
        {shown && <Verdict items={calls} shown={shown} open={open} onToggle={() => context.setOpen(shown.id, !open)} />}
      </div>
      {shown && open && (
        <div className="@container overflow-hidden rounded-lg border border-border bg-background">
          <CallPayloadBox
            item={shown}
            {...context.payload}
            header={calls.length > 1 && <CallStepper calls={calls} shown={shown} onShow={(item) => context.showCall(place, item.id)} />}
          />
        </div>
      )}
    </Railed>
  );
}

function CallStepper({ calls, shown, onShow }: { calls: ConsoleItem[]; shown: ConsoleItem; onShow: (item: ConsoleItem) => void }) {
  const at = calls.indexOf(shown);
  return (
    <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border px-3 font-mono text-xs text-muted-foreground max-sm:h-11">
      <button type="button" aria-label="Previous call" disabled={at === 0} onClick={() => onShow(calls[at - 1])} className={PASS_BUTTON}>
        ‹
      </button>
      <span className="tabular-nums text-foreground">
        Call {(at + 1).toLocaleString()} of {calls.length.toLocaleString()}
      </span>
      <button type="button" aria-label="Next call" disabled={at === calls.length - 1} onClick={() => onShow(calls[at + 1])} className={PASS_BUTTON}>
        ›
      </button>
    </div>
  );
}

/** How the step's calls went, and what opens the one shown. */
function Verdict({ items, shown, open, onToggle }: { items: ConsoleItem[]; shown: ConsoleItem; open: boolean; onToggle: () => void }) {
  const failed = items.length > 1 ? items.filter((item) => itemStatus(item) === "error").length : 0;
  const call = shown.call!;
  const said = items.length > 1 ? `${items.length.toLocaleString()} calls` : call.error !== undefined ? callErrorCode(call) : undefined;
  // How long it took is the open card's to say, so on the row it waits to be pointed at,
  // except on a phone, which has nothing to point with.
  const took = items.length === 1 && !open ? formatDuration(callDurationMs(call)) : "";
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? "Hide the call" : "Show the call"}
      data-testid="step-verdict"
      className={cn(
        "group/verdict -mr-1.5 ml-auto flex h-[22px] shrink-0 items-center gap-2 rounded-md px-1.5 font-mono text-xs tabular-nums text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:h-7",
        open && "text-foreground",
      )}
    >
      {took && (
        <span className="text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/verdict:opacity-100 max-sm:opacity-100">
          {took}
        </span>
      )}
      {said && <span className={cn(items.length === 1 && call.error !== undefined && "text-destructive")}>{said}</span>}
      {failed > 0 && <span className="text-destructive">{failed.toLocaleString()} failed</span>}
      {open ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
    </button>
  );
}

const KIND_ICONS: Record<string, LucideIcon> = { code: Braces, table: Table2, ask: CircleDot, approve: Hand, perf: Gauge, limit: Timer };

function Drawn({ item, context, verb }: { item: ConsoleItem; context: Context; verb?: string }) {
  const block = item.block!;
  const drawn = (
    <div
      data-item={item.id}
      className={cn(
        "@container min-w-0 rounded-lg font-mono text-xs outline outline-1 outline-offset-4 transition-[outline-color] duration-500",
        context.lit === item.id ? "outline-ring" : "outline-transparent",
      )}
    >
      {item.block!.kind === "text" ? (
        <div className={TEXT}>
          <InlineText text={item.block!.text} />
        </div>
      ) : (
        <BlockView id={item.id} block={item.block!} {...context.blocks} />
      )}
    </div>
  );
  if (block.kind === "text") return drawn;
  const waiting = context.ran?.group.awaiting?.id === item.id;
  return <Railed node={<Node icon={(verb && VERB_ICONS[verb]) || KIND_ICONS[block.kind] || Braces} tone={waiting ? "waiting" : "idle"} low />}>{drawn}</Railed>;
}

const TEXT = "max-w-[72ch] whitespace-pre-wrap break-words font-sans text-sm leading-[21px] text-foreground/85 max-sm:text-[15px] max-sm:leading-[22px]";

/** A step that draws: what it drew once it has, and what it will draw until then. */
function DrawnStep({ step, blocks, context, dim }: { step: Step; blocks: ConsoleItem[]; context: Context; dim: boolean }) {
  const under = step.children && step.children.length > 0 && <StepList steps={step.children} context={context} inline={step.kind !== "perfTest"} />;
  const drawn = blocks.map((item) => <Drawn key={item.id} item={item} context={context} verb={step.verb} />);
  if (step.kind === "perfTest") {
    return (
      <>
        {blocks.length === 0 && (
          <div className={cn(dim && "opacity-50")}>
            <VerbLine verb="perfTest" name="Load test">
              <Parts step={step} context={context} />
            </VerbLine>
          </div>
        )}
        {drawn}
        {under && <div className={NESTED}>{under}</div>}
      </>
    );
  }
  return (
    <>
      {under}
      {blocks.length > 0 ? (
        drawn
      ) : (
        <div className={cn(dim && "opacity-50")}>
          <Blank step={step} context={context} />
        </div>
      )}
    </>
  );
}

const VERB_ICONS: Record<string, LucideIcon> = {
  table: Table2,
  code: Braces,
  askStr: TextCursorInput,
  askInt: Hash,
  askSelect: CircleDot,
  askSelectMany: ListChecks,
  approve: Hand,
  perfTest: Gauge,
  rateLimit: Timer,
  run: Link,
  pages: Files,
  input: LogIn,
};

/** A `kaja` verb in one line, its mark on the rail the calls keep theirs on. */
function VerbLine({ verb, name, children }: { verb: string; name: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="max-sm:text-[15px]" data-verb={verb}>
      <Railed node={<Node icon={VERB_ICONS[verb] ?? Braces} />}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 text-xs leading-[22px] text-muted-foreground max-sm:text-[13px] max-sm:leading-7">
          <span className="text-[13px] text-foreground max-sm:text-[15px]">{name}</span>
          {children}
        </div>
      </Railed>
    </div>
  );
}

// An expression in a text is one private-use character until a run, so a mark around it still closes.
const SLOT = 0xe000;

/** A step before it has made anything, which is not one that is loading. */
function Blank({ step, context }: { step: Step; context: Context }) {
  if (step.title === "Text") {
    return (
      <div className={TEXT}>
        <InlineText
          text={step.parts.map((part, index) => (part.role === "label" ? part.text : String.fromCharCode(SLOT + index))).join("")}
          slot={(character) => {
            const part = step.parts[character.charCodeAt(0) - SLOT];
            return part && <span className="font-mono text-xs font-normal text-muted-foreground">{part.text}</span>;
          }}
        />
      </div>
    );
  }
  const verb = step.verb ?? "";
  if (step.kind === "rateLimit") {
    return (
      <VerbLine verb={verb} name={step.title}>
        <Parts step={step} context={context} />
      </VerbLine>
    );
  }
  const hint = stepHint(step);
  return (
    <VerbLine verb={verb} name={blankName(step)}>
      {hint && <span className="min-w-0 break-words">{hint}</span>}
    </VerbLine>
  );
}

function blankName(step: Step): React.ReactNode {
  if (step.kind === "approve") return "Asks before it sends";
  if (step.kind !== "ask") return step.table?.title ?? step.title;
  const question = step.parts[0];
  return question?.role === "name" ? <span className="font-mono text-xs">{question.text}</span> : (question?.text ?? "Asks you");
}

function InputRow({ step, blocks, context, dim }: { step: Step; blocks: ConsoleItem[]; context: Context; dim: boolean }) {
  const [key, ...asks] = step.parts;
  const given = context.ran?.group.run.input?.[key.text];
  if (blocks.length > 0) return <DrawnStep step={step} blocks={blocks} context={context} dim={dim} />;
  return (
    <div className={cn(dim && "opacity-50")}>
      <VerbLine
        verb="input"
        name={
          <>
            Input <span className="font-mono">{key.text}</span>
          </>
        }
      >
        {given !== undefined ? (
          <span className={cn(TOKEN, "bg-muted text-foreground")} title={given}>
            <span className="truncate">{given === "" ? "empty" : given}</span>
          </span>
        ) : (
          asks.length > 0 && (
            <span className="min-w-0 break-words">
              {asks
                .slice(0, 2)
                .map((part) => part.text)
                .join(" ")}
            </span>
          )
        )}
      </VerbLine>
    </div>
  );
}

// What the run made that no step reports, since a page that left it out could not be trusted.
function Unplaced({
  ran,
  placed,
  context,
  onOpenLog,
  onShowPrinted,
}: {
  ran: Ran;
  placed: ReadonlySet<number>;
  context: Context;
  onOpenLog: (itemId: string) => void;
  onShowPrinted: () => void;
}) {
  const { group } = ran;
  const isPlaced = (item: ConsoleItem) => item.at !== undefined && placed.has(item.at.mark);
  const calls = group.calls.filter((item) => !isPlaced(item));
  const blocks = group.drawn.filter((item) => item.block && !isPlaced(item));
  const stopped = group.scriptFailed ? group.drawn.filter((item) => isScriptError(item) && !isPlaced(item)) : [];
  const printed = group.printed.length;
  if (calls.length + blocks.length + stopped.length + printed === 0) return null;
  return (
    <>
      {blocks.map((item) => (
        <Drawn key={item.id} item={item} context={context} />
      ))}
      {stopped.map((item) => (
        <Stopped key={item.id} item={item} onShowCode={() => context.onShowCode()} />
      ))}
      {calls.length > 0 && (
        <button type="button" onClick={() => onOpenLog(calls[0].id)} className={LINK}>
          {calls.length.toLocaleString()} more {calls.length === 1 ? "call" : "calls"}
        </button>
      )}
      {printed > 0 && (
        <button type="button" onClick={onShowPrinted} className={cn(LINK, "mt-3")}>
          {printed.toLocaleString()} {printed === 1 ? "line" : "lines"} printed
        </button>
      )}
    </>
  );
}

/**
 * A loop's passes, one tick each: how long it took, and whether anything in it failed.
 * Picking one is what the steps under it then show, and a loop too long for a tick a
 * pass draws them in runs.
 */
function PassStrip({ passes, failed, shown, onPick }: { passes: LoopPass[]; failed: number; shown: number; onPick: (pass: number) => void }) {
  const ticks = tickPasses(passes, STRIP_TICKS);
  const slowest = passes.reduce((most, pass) => Math.max(most, pass.durationMs), 1);
  const at = passes.findIndex((pass) => pass.pass === shown);
  const next = failed > 0 ? nextFailedPass({ passes, failed }, shown) : undefined;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="step-passes">
      <div className="flex h-5 items-end gap-[3px] max-sm:h-7 max-sm:w-full">
        {ticks.map((tick) => {
          const held = tick.includes(passes[at]);
          const broke = tick.some((pass) => pass.failed);
          const empty = tick.every((pass) => pass.calls === 0 && !pass.failed && !pass.running);
          const height = empty ? 2 : 4 + Math.round((Math.max(...tick.map((pass) => pass.durationMs)) / slowest) * 14);
          const first = (tick.find((pass) => pass.failed) ?? tick[0]).pass;
          return (
            <button
              key={tick[0].pass}
              type="button"
              aria-label={tick.length === 1 ? `Pass ${tick[0].pass}` : `Passes ${tick[0].pass} to ${tick[tick.length - 1].pass}`}
              aria-pressed={held}
              onClick={() => onPick(first)}
              className="group flex h-full w-1.5 items-end outline-none max-sm:w-auto max-sm:flex-1"
            >
              <span
                className={cn(
                  "w-full rounded-[1.5px] group-hover:bg-foreground group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  broke ? "bg-destructive" : held ? "bg-foreground" : empty ? "bg-muted-foreground/30" : "bg-muted-foreground/50",
                  held && broke && "ring-2 ring-foreground",
                  tick.some((pass) => pass.running) && "animate-pulse",
                )}
                style={{ height }}
              />
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-1.5 font-mono text-xs text-foreground">
        <button type="button" aria-label="Previous pass" disabled={at <= 0} onClick={() => onPick(passes[at - 1].pass)} className={PASS_BUTTON}>
          ‹
        </button>
        <span className="tabular-nums">
          {(at + 1).toLocaleString()} of {passes.length.toLocaleString()}
        </span>
        <button type="button" aria-label="Next pass" disabled={at === passes.length - 1} onClick={() => onPick(passes[at + 1].pass)} className={PASS_BUTTON}>
          ›
        </button>
        {failed > 0 && <span className="ml-1 text-destructive">{failed.toLocaleString()} failed</span>}
        {next !== undefined && (
          <button type="button" onClick={() => onPick(next)} className={cn(LINK, "ml-1 self-center font-sans")}>
            Next failed pass
          </button>
        )}
      </div>
    </div>
  );
}

const PASS_BUTTON =
  "flex size-5 items-center justify-center rounded border border-border text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 max-sm:size-7";

function Part({ part, context, sent }: { part: StepPart; context: Context; sent?: unknown }) {
  if (part.role === "label") return <span className="text-xs leading-5 text-muted-foreground max-sm:text-[13px] max-sm:leading-7">{part.text}</span>;
  if (part.role === "name") {
    const was = part.key !== undefined && sent !== undefined ? sentValue(sent, part.key) : undefined;
    // `{ owner }` writes its field's name nowhere else.
    const named = was !== undefined && part.property !== undefined;
    return (
      <>
        {named && <span className="text-xs leading-5 text-muted-foreground max-sm:text-[13px] max-sm:leading-7">{part.text}</span>}
        <span
          className={cn(TOKEN, "border border-border px-[5px]", was === undefined ? "text-muted-foreground" : "max-w-[32ch] text-foreground")}
          title={was === undefined ? part.text : `${part.text} = ${was}`}
        >
          <span className="truncate">{was === undefined ? part.text : was === "" ? "empty" : was}</span>
        </span>
      </>
    );
  }
  const value = part.start === undefined ? undefined : context.values.get(part.start);
  const control = value && controlFor(value, context.code);
  if (!value || !control) {
    return (
      <span className={cn(TOKEN, "bg-muted text-foreground")} title={part.text}>
        <span className="truncate">{part.text === "" ? " " : part.text}</span>
      </span>
    );
  }
  return (
    <ValueToken
      text={part.text}
      label={value.key}
      control={control}
      fresh={context.fresh === value.start}
      onFreshOpened={context.onFreshOpened}
      onWrite={(written) => context.write(value, written)}
    />
  );
}

/**
 * Every field the call could send, a level at a time, ticked where it is written: ticking
 * writes one and unticking takes it out. A message is walked into rather than ticked, so
 * only a field somebody picked is written.
 */
function Fields({ call, title, context }: { call: number; title: string; context: Context }) {
  const [path, setPath] = useState<string[]>([]);
  return (
    <DropdownMenu onOpenChange={(open: boolean) => open && setPath([])}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Fields of ${title}`}
          data-testid="step-fields"
          className={cn(
            TOKEN,
            "border border-dashed border-muted-foreground/50 px-1 text-muted-foreground outline-none hover:border-solid hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:px-2",
            // Out of the way until the row is pointed at, where there is something to point with.
            "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100 [@media(hover:hover)]:data-[popup-open]:opacity-100",
          )}
        >
          <Plus className="size-3 max-sm:size-3.5" />
        </button>
      </DropdownMenuTrigger>
      {/* The field a tick adds takes the focus, which the trigger would otherwise take back. */}
      <DropdownMenuContent align="start" finalFocus={false} className="max-h-[min(24rem,70vh)] min-w-[16rem] overflow-y-auto">
        <FieldItems call={call} title={title} path={path} onPath={setPath} context={context} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const MENU_HEAD = "px-2 py-1.5 text-xs text-muted-foreground max-sm:px-4 max-sm:py-2 max-sm:text-[13px]";

function FieldItems({
  call,
  title,
  path,
  onPath,
  context,
}: {
  call: number;
  title: string;
  path: string[];
  onPath: (path: string[]) => void;
  context: Context;
}) {
  const rows = fieldRows(context.code, context.apps, call, path);
  return (
    <>
      {path.length === 0 ? (
        <div className={MENU_HEAD}>Fields of {title}</div>
      ) : (
        <DropdownMenuItem closeOnClick={false} onSelect={() => onPath(path.slice(0, -1))} className="text-muted-foreground">
          <ChevronLeft className="size-3.5" />
          <span className="font-mono text-[13px] max-sm:text-[15px]">{path.join(".")}</span>
        </DropdownMenuItem>
      )}
      {rows.map((row, index) => {
        const written = row.property !== undefined;
        return (
          <DropdownMenuItem
            key={`${index}:${row.name}`}
            role="menuitemcheckbox"
            aria-checked={written}
            data-testid="step-field"
            // Taking a field out leaves the list open for the next; writing one opens its value.
            closeOnClick={!row.walks && !written}
            onSelect={() => {
              if (row.walks) onPath([...path, row.name]);
              else if (written) context.remove(row.property!);
              else context.add(call, [...path, row.name]);
            }}
          >
            <span
              className={cn(
                "flex size-3.5 items-center justify-center rounded-[4px] border max-sm:size-5 max-sm:rounded-md",
                written ? "border-foreground bg-foreground text-background" : "border-muted-foreground/60",
              )}
            >
              {written && <Check className="size-2.5 stroke-[3] max-sm:size-3.5" />}
            </span>
            <span className="flex-1 truncate font-mono text-[13px] max-sm:text-[15px]">{row.name}</span>
            {row.field && <span className="text-xs text-muted-foreground max-sm:text-[13px]">{fieldKind(row.field)}</span>}
            {row.walks && <ChevronRight className="size-3.5 text-muted-foreground" />}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

const OTHER = "\u0000other";

function ValueToken({
  text,
  label,
  control,
  fresh,
  onFreshOpened,
  onWrite,
}: {
  text: string;
  label: string;
  control: ValueControl;
  fresh: boolean;
  onFreshOpened: () => void;
  onWrite: (written: string) => void;
}) {
  const [typing, setTyping] = useState(fresh && control.kind !== "choice");
  const field: TextControl | undefined = control.kind === "choice" ? control.other : control;
  useEffect(() => {
    if (fresh) onFreshOpened();
  }, [fresh, onFreshOpened]);

  if (typing && field) {
    return (
      <ValueField
        label={label}
        control={field}
        onDone={(written) => {
          setTyping(false);
          if (written !== undefined) onWrite(written);
        }}
      />
    );
  }

  if (control.kind === "choice") {
    const selected = control.choices.findIndex((choice) => choice.selected);
    return (
      <select
        aria-label={label}
        value={selected === -1 ? "" : String(selected)}
        onChange={(event) => {
          if (event.target.value === OTHER) setTyping(true);
          else if (event.target.value !== "") onWrite(control.choices[Number(event.target.value)].text);
        }}
        // A select is as wide as its longest option unless it is told what it is showing.
        style={{ width: `${(selected === -1 ? text : control.choices[selected].label).length + 2}ch` }}
        className={cn(
          TOKEN,
          "cursor-pointer appearance-none bg-muted pr-1.5 text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
        )}
      >
        {selected === -1 && <option value="">{text}</option>}
        {control.choices.map((choice, index) => (
          <option key={choice.label} value={String(index)}>
            {choice.label}
          </option>
        ))}
        {control.other && <option value={OTHER}>Other…</option>}
      </select>
    );
  }

  return (
    <button
      type="button"
      aria-label={`${label}: ${text}`}
      onClick={() => setTyping(true)}
      className={cn(TOKEN, "cursor-text bg-muted text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring")}
    >
      <span className="truncate">{text === "" ? "  " : text}</span>
    </button>
  );
}

function ValueField({ label, control, onDone }: { label: string; control: TextControl; onDone: (written: string | undefined) => void }) {
  const [draft, setDraft] = useState(control.value);
  const settled = useRef(false);
  const settle = (keep: boolean) => {
    if (settled.current) return;
    settled.current = true;
    onDone(keep && draft !== control.value ? control.write(draft) : undefined);
  };
  const listId = `canvas-${label}-suggestions`;
  return (
    <>
      <input
        {...PLAIN_TEXT}
        autoFocus
        aria-label={label}
        inputMode={control.kind === "number" ? "decimal" : undefined}
        list={control.suggestions.length > 0 ? listId : undefined}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={() => settle(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") settle(true);
          if (event.key === "Escape") {
            event.preventDefault();
            settle(false);
          }
        }}
        style={{ width: `${Math.max(draft.length, 4) + 3}ch` }}
        className={cn(TOKEN, "bg-background text-foreground outline-none ring-2 ring-ring")}
      />
      {control.suggestions.length > 0 && (
        <datalist id={listId}>
          {control.suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      )}
    </>
  );
}

function importedApp(apps: App[], step: Step): App | undefined {
  return apps.find((app) => step.module === app.configuration.name || step.module?.startsWith(`${app.configuration.name}/`));
}

function findCalled(apps: App[], step: Step): { app: App; method: Method } | undefined {
  const named = apps.filter((app) => step.module === app.configuration.name || step.module?.startsWith(`${app.configuration.name}/`));
  for (const app of named.length > 0 ? named : apps) {
    const service = app.services.find((candidate) => candidate.name === step.service);
    const method = service?.methods.find((candidate) => candidate.name.toLowerCase() === step.method?.toLowerCase());
    if (method) return { app, method };
  }
  return undefined;
}
