import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { App, Method } from "./apps";
import { callErrorCode, dotClass, formatDuration } from "./callFormat";
import { cn } from "./cn";
import { PLAIN_TEXT } from "./components/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./components/dropdown-menu";
import { Spinner } from "./components/spinner";
import { consoles } from "./consoles";
import { callDurationMs } from "./kaja";
import { methodTag } from "./phone";
import { addableFields, addField, callsTakingFields, fieldKind, opens, removeField, writtenFields } from "./requestFields";
import { controlFor, RequestValue, requestValues, TextControl, ValueControl } from "./requestValues";
import { ConsoleItem, itemStatus, RunGroup, worstStatus } from "./runs";
import { hasSteps, Marks, readMarks, readSteps, Step, StepKind, StepPart } from "./scriptSteps";
import { leadItem, LoopPass, loopRun, Picks, readsOnto, sentValue, stepItems, tickPasses } from "./stepRuns";
import { TextBuffer } from "./textBuffer";

const READ_DELAY_MS = 150;
// How often a run in flight redraws its steps. A step's verdict is read off every item
// it made, which a frame is too often for at a thousand calls.
const RUN_BEAT_MS = 150;
const STRIP_TICKS = 60;

interface StepsProps {
  buffer: TextBuffer;
  // Whose runs the steps report, where the script has a console.
  fileId?: string;
  apps: App[];
  readOnly: boolean;
  // Whether the steps are what the pane is showing: a hidden reading follows nothing.
  active: boolean;
  // Handed to the buffer with a write made here, so the pane can tell it from one made elsewhere.
  origin: unknown;
  onEdit: () => void;
  onShowCode: (offset?: number) => void;
  onContentHeight: (height: number) => void;
}

interface Reading {
  code: string;
  steps: Step[];
}

const KIND_COLOR: Partial<Record<StepKind, string>> = {
  call: "var(--code-type)",
  fetch: "var(--code-type)",
  draw: "var(--code-string)",
  input: "var(--code-number)",
  ask: "var(--code-number)",
  approve: "var(--code-number)",
};

const TOKEN = "inline-flex h-5 max-w-full items-center rounded px-1.5 font-mono text-xs max-sm:h-7 max-sm:text-[13px]";

/**
 * A script as the steps it takes. It is read off the buffer and writes back only the
 * literal a value was changed in and the property a field was added or removed as, so
 * the file stays the one thing that is true.
 */
export function Steps({ buffer, fileId, apps, readOnly, active, origin, onEdit, onShowCode, onContentHeight }: StepsProps) {
  const [reading, setReading] = useState<Reading>(() => ({ code: buffer.getValue(), steps: readSteps(buffer.getValue()) ?? [] }));
  const [opened, setOpened] = useState<Set<string>>(() => new Set());

  const read = useCallback(() => {
    const code = buffer.getValue();
    const steps = readSteps(code);
    // A buffer that doesn't parse keeps the steps it had until it does.
    if (steps) setReading({ code, steps });
  }, [buffer]);

  useEffect(() => {
    if (!active) return;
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
  }, [active, buffer, read]);

  const values = useMemo(() => {
    const byStart = new Map<number, RequestValue>();
    if (!readOnly) for (const value of requestValues(reading.code, apps)) byStart.set(value.start, value);
    return byStart;
  }, [reading.code, apps, readOnly]);

  const takesFields = useMemo(() => (readOnly ? new Set<number>() : callsTakingFields(reading.code, apps)), [reading.code, apps, readOnly]);
  // Where the value of a field just added is written, which is the one that opens to be typed.
  const [fresh, setFresh] = useState<number>();

  const rewrite = useCallback(
    (next: string | undefined) => {
      // The steps are a reading of one text, and only that text has these offsets.
      if (next === undefined || buffer.getValue() !== reading.code || next === reading.code) return false;
      buffer.setValue(next, origin);
      read();
      onEdit();
      return true;
    },
    [buffer, reading.code, origin, read, onEdit],
  );
  const write = useCallback(
    (value: RequestValue, written: string) => void rewrite(reading.code.slice(0, value.start) + written + reading.code.slice(value.end)),
    [rewrite, reading.code],
  );
  const add = useCallback(
    (call: number, path: string[]) => {
      const added = addField(reading.code, apps, call, path);
      if (added && rewrite(added.code)) setFresh(added.at);
    },
    [rewrite, reading.code, apps],
  );
  const remove = useCallback((property: number) => void rewrite(removeField(reading.code, property)), [rewrite, reading.code]);
  const freshOpened = useCallback(() => setFresh(undefined), []);

  const contentRef = useRef<HTMLDivElement>(null);
  const reportHeight = useRef(onContentHeight);
  reportHeight.current = onContentHeight;
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const observer = new ResizeObserver(() => {
      if (content.offsetHeight > 0) reportHeight.current(content.offsetHeight);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const toggle = useCallback((key: string) => {
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  useRunBeat(fileId, active);
  const file = consoles.file(fileId);
  const group = file.selectedGroup;
  const marks = useMemo(() => readMarks(reading.code), [reading.code]);
  const [picks, setPicks] = useState<Map<number, number>>(() => new Map());
  const runId = group?.run.id;
  useEffect(() => setPicks(new Map()), [runId]);

  const pick = useCallback(
    (loop: number, pass: number | undefined) => {
      setPicks((current) => {
        const next = new Map(current);
        // A pass picked inside this loop was one of the pass being left.
        marks?.list.forEach((mark, index) => {
          if (mark.loops.includes(loop)) next.delete(index);
        });
        if (pass === undefined) next.delete(loop);
        else next.set(loop, pass);
        return next;
      });
    },
    [marks],
  );
  const reveal = useCallback((item: ConsoleItem) => consoles.reveal(fileId, item, Date.now()), [fileId]);

  const ran: Ran | undefined =
    readsOnto(group, marks) && marks
      ? {
          group,
          marks,
          picks,
          pick,
          reveal,
          shown: file.body === "log" ? file.selection?.itemId : file.revealed?.itemId,
        }
      : undefined;

  const context: Context = {
    code: reading.code,
    apps,
    values,
    takesFields,
    fresh,
    editable: !readOnly,
    opened,
    toggle,
    write,
    add,
    remove,
    onFreshOpened: freshOpened,
    onShowCode,
    ran,
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-background" data-testid="script-steps">
      <div ref={contentRef} className="px-4 pb-14 pt-3 max-sm:pb-[calc(80px+env(safe-area-inset-bottom))]">
        {hasSteps(reading.steps) ? (
          <StepList steps={reading.steps} context={context} />
        ) : (
          <div className="flex flex-col items-start gap-2 py-2 text-sm text-muted-foreground">
            <span>This script calls no API and draws nothing, so it has no steps.</span>
            <button type="button" className="text-foreground underline underline-offset-2" onClick={() => onShowCode()}>
              Show code
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// The run the steps are reporting, where it was made on a script of this shape.
interface Ran {
  group: RunGroup;
  marks: Marks;
  picks: Picks;
  pick: (loop: number, pass: number | undefined) => void;
  reveal: (item: ConsoleItem) => void;
  // The item the console is showing.
  shown?: string;
}

interface Context {
  code: string;
  apps: App[];
  values: Map<number, RequestValue>;
  takesFields: Set<number>;
  fresh?: number;
  opened: Set<string>;
  toggle: (key: string) => void;
  write: (value: RequestValue, written: string) => void;
  add: (call: number, path: string[]) => void;
  remove: (property: number) => void;
  editable: boolean;
  onFreshOpened: () => void;
  onShowCode: (offset?: number) => void;
  ran?: Ran;
}

function useRunBeat(fileId: string | undefined, active: boolean): void {
  const [, setBeat] = useState(0);
  useEffect(() => {
    if (!active || fileId === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = 0;
    const beat = () => {
      timer = undefined;
      last = performance.now();
      setBeat((count) => count + 1);
    };
    beat();
    const unsubscribe = consoles.subscribeFile(fileId, () => {
      if (timer !== undefined) return;
      const wait = RUN_BEAT_MS - (performance.now() - last);
      if (wait <= 0) beat();
      else timer = setTimeout(beat, wait);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [fileId, active]);
}

function StepList({ steps, context }: { steps: Step[]; context: Context }) {
  return (
    <div className="relative before:absolute before:bottom-3.5 before:left-[4.5px] before:top-3.5 before:w-px before:bg-border">
      {steps.map((step, index) => (
        <StepRow key={`${index}:${step.kind}:${step.title}`} step={step} context={context} />
      ))}
    </div>
  );
}

function StepRow({ step, context }: { step: Step; context: Context }) {
  const source = step.kind === "code" ? context.code.slice(step.from, step.to) : "";
  const open = step.kind === "code" && context.opened.has(source);
  const method = step.kind === "call" ? findMethod(context.apps, step) : undefined;
  const verb = step.kind === "fetch" ? step.method : method?.http?.split(" ")[0]?.toUpperCase();
  const writes = step.kind === "fetch" ? verb !== "GET" && verb !== "HEAD" : method !== undefined && methodTag(method) === "write";
  const color = KIND_COLOR[step.kind];
  const hollow = step.kind === "group" || step.kind === "code";

  const ran = context.ran;
  const mark = ran && step.at !== undefined ? ran.marks.byOffset.get(step.at) : undefined;
  const loop = ran && mark !== undefined && ran.marks.list[mark].kind === "loop" ? loopRun(ran.group, ran.marks, mark, ran.picks) : undefined;
  const items = ran && mark !== undefined && !loop ? stepItems(ran.group, ran.marks, mark, ran.picks) : [];
  const lead = leadItem(items);
  const shown = ran?.shown !== undefined && items.some((item) => item.id === ran.shown);
  const asked = step.kind === "input" && step.parts[0]?.role === "value" ? ran?.group.run.input?.[step.parts[0].text] : undefined;
  // A step the run never came to, once there is nothing left that could reach it. An
  // input that was handed over is one whose question was never needed.
  const unreached = ran !== undefined && mark !== undefined && !loop && items.length === 0 && !asked && !ran.group.running;
  // What a computed name was sent as, where the step made one call to read it off.
  const sent = items.length === 1 && items[0].call && !items[0].call.http ? items[0].call.input : undefined;

  return (
    <div data-step={step.kind}>
      <div
        data-shown={shown || undefined}
        className={cn("relative -mx-2 flex items-start gap-2.5 rounded-md px-2 py-1.5", shown && "bg-muted/60", unreached && "opacity-50")}
      >
        <span
          className={cn(
            "relative z-10 mt-[5px] size-2.5 shrink-0 rounded-[3px] ring-2 ring-background max-sm:mt-[9px]",
            shown && "ring-transparent",
            hollow && "border border-muted-foreground/60 bg-background",
            step.kind === "code" && "border-dashed",
          )}
          style={hollow ? undefined : { backgroundColor: color ?? "var(--muted-foreground)" }}
        />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
          {verb && (
            <span
              className={cn(
                "rounded border px-1 text-[10px] font-semibold leading-[14px] tracking-wide",
                writes ? "border-amber-500/50 text-amber-600 dark:text-amber-400" : "border-border text-muted-foreground",
              )}
            >
              {verb}
            </span>
          )}
          {step.kind === "code" ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => context.toggle(source)}
              className={cn(
                TOKEN,
                "border border-dashed border-muted-foreground/40 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              {"{ }"} {step.lines === 1 ? "1 line" : `${step.lines} lines`}
            </button>
          ) : (
            <span
              className={cn(
                "text-sm font-medium leading-5 max-sm:leading-7",
                (step.kind === "call" || step.kind === "fetch") && "font-mono text-[13px]",
                step.kind === "group" && "text-muted-foreground",
                method?.deprecated && "line-through",
              )}
            >
              {step.title}
            </span>
          )}
          {step.parts.map((part, index) => (
            <Part key={index} part={part} context={context} sent={sent} removable={step.kind === "call" && context.editable} />
          ))}
          {step.kind === "call" && step.at !== undefined && context.takesFields.has(step.at) && (
            <AddField call={step.at} title={step.title} context={context} />
          )}
        </div>
        {step.result && (
          <span
            className={cn(
              "mt-0.5 max-w-[38%] shrink-0 truncate font-mono text-xs leading-4 text-muted-foreground max-sm:mt-1.5",
              (lead || loop) && "max-sm:hidden",
            )}
            title={step.result}
          >
            → {step.result}
          </span>
        )}
        {lead ? (
          <Verdict items={items} onOpen={() => ran?.reveal(lead)} />
        ) : loop && loop.passes.length > 0 ? (
          <span className={cn(VERDICT, "text-muted-foreground")}>
            {loop.passes.length === 1 ? "1 pass" : `${loop.passes.length.toLocaleString()} passes`}
            {loop.failed > 0 && <span className="text-destructive">{loop.failed.toLocaleString()} failed</span>}
          </span>
        ) : asked !== undefined ? (
          <span className={cn(VERDICT, "max-w-[45%] text-foreground")} title={asked}>
            <span className="truncate">{asked === "" ? "empty" : asked}</span>
          </span>
        ) : null}
      </div>
      {ran && mark !== undefined && loop && loop.passes.length > 1 && (
        <PassStrip passes={loop.passes} picked={ran.picks.get(mark)} onPick={(pass) => ran.pick(mark, pass)} />
      )}
      {open && (
        <div className="relative z-10 mb-1 ml-5 overflow-hidden rounded-md border border-border bg-card">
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
      {step.children && step.children.length > 0 && (
        <div className="ml-5">
          <StepList steps={step.children} context={context} />
        </div>
      )}
    </div>
  );
}

const VERDICT = "mt-0.5 flex shrink-0 items-center gap-2 font-mono text-xs leading-4 tabular-nums max-sm:mt-1.5";

/** What the run made of a step, and the way to it in the console. */
function Verdict({ items, onOpen }: { items: ConsoleItem[]; onOpen: () => void }) {
  const status = worstStatus(items);
  const only = items.length === 1 ? items[0] : undefined;
  const failed = items.length > 1 ? items.filter((item) => itemStatus(item) === "error").length : 0;
  const block = only?.block;
  const said =
    only?.call !== undefined
      ? [only.call.error !== undefined ? callErrorCode(only.call) : undefined, formatDuration(callDurationMs(only.call))].filter(Boolean).join(" ")
      : block?.kind === "table"
        ? `${block.rows.length.toLocaleString()} ${block.rows.length === 1 ? "row" : "rows"}`
        : block?.kind === "ask"
          ? block.cancelled
            ? "cancelled"
            : (block.answers?.join(", ") ?? "waiting")
          : block?.kind === "approve"
            ? (block.decision ?? "waiting")
            : only === undefined
              ? `${items.length.toLocaleString()} ${items[0].call ? "calls" : "times"}`
              : "";
  const waiting = block !== undefined && (block.kind === "ask" || block.kind === "approve") && status === "pending";
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Show in the console"
      data-testid="step-verdict"
      className={cn(
        VERDICT,
        "-my-px max-w-[45%] rounded-md border border-border py-0.5 pl-2 pr-1.5 text-muted-foreground outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:mt-0 max-sm:py-[5px]",
      )}
    >
      {status === "pending" && !waiting ? (
        <Spinner className="size-3 shrink-0" />
      ) : (
        <span className={cn("size-1.5 shrink-0 rounded-full", waiting ? "bg-amber-500" : dotClass(status))} />
      )}
      {said !== "" && (
        <span className={cn("truncate", block?.kind === "ask" && block.answers !== undefined && "text-foreground")} title={said}>
          {said}
        </span>
      )}
      {failed > 0 && <span className="text-destructive">{failed.toLocaleString()} failed</span>}
      <ChevronRight className="size-3 shrink-0" />
    </button>
  );
}

/**
 * A loop's passes, one tick each: how long it took, and whether anything in it failed.
 * Picking one is what the steps under it then report, and a loop too long for a tick a
 * pass draws them in runs.
 */
function PassStrip({ passes, picked, onPick }: { passes: LoopPass[]; picked: number | undefined; onPick: (pass: number | undefined) => void }) {
  const ticks = useMemo(() => tickPasses(passes, STRIP_TICKS), [passes]);
  const slowest = Math.max(1, ...passes.map((pass) => pass.durationMs));
  const at = picked === undefined ? -1 : passes.findIndex((pass) => pass.pass === picked);
  const step = (by: number) => {
    const next = passes[Math.max(0, Math.min(passes.length - 1, at + by))];
    if (next) onPick(next.pass);
  };
  return (
    <div className="relative z-10 mb-1 ml-5 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="step-passes">
      <div className="flex h-5 items-end gap-[3px] max-sm:h-7 max-sm:w-full">
        {ticks.map((tick) => {
          const held = at !== -1 && tick.includes(passes[at]);
          const failed = tick.some((pass) => pass.failed);
          const empty = tick.every((pass) => pass.calls === 0 && !pass.failed && !pass.running);
          const height = empty ? 2 : 4 + Math.round((Math.max(...tick.map((pass) => pass.durationMs)) / slowest) * 14);
          const first = (tick.find((pass) => pass.failed) ?? tick[0]).pass;
          return (
            <button
              key={tick[0].pass}
              type="button"
              aria-label={tick.length === 1 ? `Pass ${tick[0].pass}` : `Passes ${tick[0].pass} to ${tick[tick.length - 1].pass}`}
              aria-pressed={held}
              onClick={() => onPick(held ? undefined : first)}
              className="group flex h-full w-1.5 items-end outline-none max-sm:w-auto max-sm:flex-1"
            >
              <span
                className={cn(
                  "w-full rounded-[1.5px] group-hover:bg-foreground group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  held ? "bg-foreground" : failed ? "bg-destructive" : empty ? "bg-muted-foreground/30" : "bg-muted-foreground/60",
                  tick.some((pass) => pass.running) && "animate-pulse",
                )}
                style={{ height }}
              />
            </button>
          );
        })}
      </div>
      {at !== -1 && (
        <div className="flex items-center gap-1.5 font-mono text-xs text-foreground">
          <button type="button" aria-label="Previous pass" disabled={at === 0} onClick={() => step(-1)} className={PASS_BUTTON}>
            ‹
          </button>
          <span className="tabular-nums">
            {(at + 1).toLocaleString()} of {passes.length.toLocaleString()}
          </span>
          <button type="button" aria-label="Next pass" disabled={at === passes.length - 1} onClick={() => step(1)} className={PASS_BUTTON}>
            ›
          </button>
          <button
            type="button"
            onClick={() => onPick(undefined)}
            className="ml-1 font-sans text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
          >
            All passes
          </button>
        </div>
      )}
    </div>
  );
}

const PASS_BUTTON =
  "flex size-5 items-center justify-center rounded border border-border text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 max-sm:size-7";

function Part({ part, context, sent, removable }: { part: StepPart; context: Context; sent?: unknown; removable: boolean }) {
  if (part.role === "label" && removable && part.property !== undefined) return <FieldName part={part} context={context} />;
  if (part.role === "label") return <span className="text-xs leading-5 text-muted-foreground max-sm:text-[13px] max-sm:leading-7">{part.text}</span>;
  if (part.role === "name") {
    const was = part.key !== undefined && sent !== undefined ? sentValue(sent, part.key) : undefined;
    return (
      <span className={cn(TOKEN, "border border-border text-muted-foreground")} title={was === undefined ? part.text : `${part.text}: ${was}`}>
        <span className={cn("truncate", was !== undefined && "max-w-[16ch]")}>{part.text}</span>
        {was !== undefined && (
          <span className="ml-1.5 max-w-[24ch] shrink-0 truncate border-l border-border pl-1.5 text-foreground">{was === "" ? "empty" : was}</span>
        )}
      </span>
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
 * What the call could still send, a level at a time, and the way to take a value out
 * again. A message is walked into rather than added, so only a field somebody picked is written.
 */
function AddField({ call, title, context }: { call: number; title: string; context: Context }) {
  const [path, setPath] = useState<string[]>([]);
  return (
    <DropdownMenu onOpenChange={(open: boolean) => open && setPath([])}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Add a field to ${title}`}
          data-testid="step-add-field"
          className={cn(
            TOKEN,
            "border border-dashed border-muted-foreground/50 px-1 text-muted-foreground outline-none hover:border-solid hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:px-2",
          )}
        >
          <Plus className="size-3 max-sm:size-3.5" />
        </button>
      </DropdownMenuTrigger>
      {/* The field a pick adds takes the focus, which the trigger would otherwise take back. */}
      <DropdownMenuContent align="start" finalFocus={false} className="max-h-[min(24rem,70vh)] min-w-[16rem] overflow-y-auto">
        <AddFieldItems call={call} title={title} path={path} onPath={setPath} context={context} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const MENU_HEAD = "px-2 py-1.5 text-xs text-muted-foreground max-sm:px-4 max-sm:py-2 max-sm:text-[13px]";

function AddFieldItems({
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
  const fields = addableFields(context.code, context.apps, call, path);
  const written = path.length === 0 ? writtenFields(context.code, call) : [];
  return (
    <>
      {path.length === 0 ? (
        <div className={MENU_HEAD}>Add to {title}</div>
      ) : (
        <DropdownMenuItem closeOnClick={false} onSelect={() => onPath(path.slice(0, -1))} className="text-muted-foreground">
          <ChevronLeft className="size-3.5" />
          <span className="font-mono text-[13px] max-sm:text-[15px]">{path.join(".")}</span>
        </DropdownMenuItem>
      )}
      {fields.length === 0 && <div className={MENU_HEAD}>Every field is written.</div>}
      {fields.map((field) => {
        const walked = opens(field);
        return (
          <DropdownMenuItem
            key={field.localName}
            closeOnClick={!walked}
            onSelect={() => (walked ? onPath([...path, field.localName]) : context.add(call, [...path, field.localName]))}
          >
            <span className="flex-1 truncate font-mono text-[13px] max-sm:text-[15px]">{field.localName}</span>
            <span className="text-xs text-muted-foreground max-sm:text-[13px]">{fieldKind(field)}</span>
            {walked && <ChevronRight className="size-3.5 text-muted-foreground" />}
          </DropdownMenuItem>
        );
      })}
      {written.length > 0 && <DropdownMenuSeparator />}
      {written.map((field) => (
        <DropdownMenuItem key={field.property} variant="danger" onSelect={() => context.remove(field.property)}>
          <span className="truncate">
            Remove <span className="font-mono text-[13px] max-sm:text-[15px]">{field.name}</span>
          </span>
        </DropdownMenuItem>
      ))}
    </>
  );
}

/** A field's name is the way to take the field out, beside its value being the way to change it. */
function FieldName({ part, context }: { part: StepPart; context: Context }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="step-field-name"
          className="rounded text-xs leading-5 text-muted-foreground underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:text-[13px] max-sm:leading-7"
        >
          {part.text}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem variant="danger" onSelect={() => context.remove(part.property!)}>
          <Trash2 className="size-3.5 max-sm:size-[18px]" />
          <span className="truncate">
            Remove <span className="font-mono text-[13px] max-sm:text-[15px]">{part.text}</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
  const listId = `steps-${label}-suggestions`;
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

function findMethod(apps: App[], step: Step): Method | undefined {
  const named = apps.filter((app) => step.module === app.configuration.name || step.module?.startsWith(`${app.configuration.name}/`));
  for (const app of named.length > 0 ? named : apps) {
    const service = app.services.find((candidate) => candidate.name === step.service);
    const method = service?.methods.find((candidate) => candidate.name.toLowerCase() === step.method?.toLowerCase());
    if (method) return method;
  }
  return undefined;
}
