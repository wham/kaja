import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { App, Method } from "./apps";
import { cn } from "./cn";
import { PLAIN_TEXT } from "./components/input";
import { methodTag } from "./phone";
import { controlFor, RequestValue, requestValues, TextControl, ValueControl } from "./requestValues";
import { hasSteps, readSteps, Step, StepKind, StepPart } from "./scriptSteps";
import { TextBuffer } from "./textBuffer";

const READ_DELAY_MS = 150;

interface StepsProps {
  buffer: TextBuffer;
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
 * literal a value was changed in, so the file stays the one thing that is true.
 */
export function Steps({ buffer, apps, readOnly, active, origin, onEdit, onShowCode, onContentHeight }: StepsProps) {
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

  const write = useCallback(
    (value: RequestValue, written: string) => {
      // The steps are a reading of one text, and only that text has these offsets.
      if (buffer.getValue() !== reading.code) return;
      const next = reading.code.slice(0, value.start) + written + reading.code.slice(value.end);
      if (next === reading.code) return;
      buffer.setValue(next, origin);
      read();
      onEdit();
    },
    [buffer, reading.code, origin, read, onEdit],
  );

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

  const context: Context = { code: reading.code, apps, values, opened, toggle, write, onShowCode };

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-background" data-testid="script-steps">
      <div ref={contentRef} className="px-4 pb-4 pt-1 max-sm:pb-[calc(16px+env(safe-area-inset-bottom))]">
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

interface Context {
  code: string;
  apps: App[];
  values: Map<number, RequestValue>;
  opened: Set<string>;
  toggle: (key: string) => void;
  write: (value: RequestValue, written: string) => void;
  onShowCode: (offset?: number) => void;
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

  return (
    <div data-step={step.kind}>
      <div className="relative flex items-start gap-2.5 py-1.5">
        <span
          className={cn(
            "relative z-10 mt-[5px] size-2.5 shrink-0 rounded-[3px] ring-2 ring-background max-sm:mt-[9px]",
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
            <Part key={index} part={part} context={context} />
          ))}
        </div>
        {step.result && (
          <span className="mt-0.5 max-w-[38%] shrink-0 truncate font-mono text-xs leading-4 text-muted-foreground max-sm:mt-1.5" title={step.result}>
            → {step.result}
          </span>
        )}
      </div>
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

function Part({ part, context }: { part: StepPart; context: Context }) {
  if (part.role === "label") return <span className="text-xs leading-5 text-muted-foreground max-sm:text-[13px] max-sm:leading-7">{part.text}</span>;
  if (part.role === "name") {
    return (
      <span className={cn(TOKEN, "border border-border text-muted-foreground")} title={part.text}>
        <span className="truncate">{part.text}</span>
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
  return <ValueToken text={part.text} label={value.key} control={control} onWrite={(written) => context.write(value, written)} />;
}

const OTHER = "\u0000other";

function ValueToken({ text, label, control, onWrite }: { text: string; label: string; control: ValueControl; onWrite: (written: string) => void }) {
  const [typing, setTyping] = useState(false);
  const field: TextControl | undefined = control.kind === "choice" ? control.other : control;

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
