import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { timeAgo } from "./cellTime";
import { copyText } from "./clipboard";
import { cn } from "./cn";
import { copyableText, countLabel, Field, fieldCount, fields, FieldValue, MAX_FIELDS, nodeAt, pageList, Path, sentAt } from "./payloadRows";

interface PayloadFieldsProps {
  value: unknown;
  // What the top level is called in the trail: "response" or "request".
  root: string;
  path: Path;
  onPathChange: (path: Path) => void;
  // On a page that scrolls, rather than a scroller of its own.
  inline?: boolean;
}

// A phone's reading of a payload: one level as a list of fields, the key over its
// value at the whole width, and a nested object or list as a row that opens it.
export function PayloadFields({ value, root, path: requested, onPathChange, inline = false }: PayloadFieldsProps) {
  const list = pageList(value);
  // The page's list is the top level, so a step to it is a step to the top.
  const lands = (path: Path) => (list !== undefined && path.length === 1 && path[0] === list ? [] : path);
  const path = lands(requested);
  const go = (next: Path) => {
    if (inline && scrollerRef.current) offsets.current.set(level, scrollerRef.current.getBoundingClientRect().top);
    onPathChange(lands(next));
  };
  const inPlace = list !== undefined && path.length === 0;
  const beside = inPlace ? fields(value).filter((field) => field.key !== list) : [];
  const node = nodeAt(value, inPlace ? [list] : path);
  const rows = fields(node);
  const total = fieldCount(node);
  const sent = inPlace ? undefined : sentAt(value, path);
  const level = path.join("\u0000");
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Where each level was left, so going back lands on the row that was opened: how far it
  // was scrolled, or on a page where its top was.
  const offsets = useRef(new Map<string, number>());

  const shownLevel = useRef(level);
  useLayoutEffect(() => {
    const element = scrollerRef.current;
    if (!element) return;
    const left = offsets.current.get(level);
    if (!inline) element.scrollTop = left ?? 0;
    else if (shownLevel.current !== level) {
      const bar = element.closest("[data-payload]")?.firstElementChild;
      const top = element.getBoundingClientRect().top;
      if (left !== undefined) scrollParent(element)?.scrollBy(0, top - left);
      // The page stays where the last level was pressed, which is past the end of a shorter one.
      else if (bar && bar.getBoundingClientRect().bottom > top + 1) element.scrollIntoView({ block: "start" });
    }
    shownLevel.current = level;
  }, [level, inline]);

  return (
    <div
      ref={scrollerRef}
      className={cn("bg-background", inline ? "scroll-mt-11" : "min-h-0 flex-1 overflow-auto")}
      // Read as it moves rather than on the way out, by which time the next level has replaced the rows.
      onScroll={(event) => offsets.current.set(level, event.currentTarget.scrollTop)}
    >
      {path.length > 0 && <Trail root={root} path={path} onPathChange={go} className={inline ? "top-[calc(44px-var(--page-inset,0px))]" : undefined} />}
      {/* Keyed by the level, so its long values open folded. */}
      <div key={level}>
        {inPlace && (
          <div className="border-b border-border px-4 pt-2 pb-1.5 text-xs text-muted-foreground">
            {list} · {countLabel({ kind: "array", count: total })}
          </div>
        )}
        {rows.length === 0 ? (
          <div className="px-4 py-3 text-[15px] text-muted-foreground">{Array.isArray(node) ? "No items" : "No fields"}</div>
        ) : (
          rows.map((field) => <FieldRow key={field.key} field={field} onOpen={() => go([...(inPlace ? [list] : path), field.key])} />)
        )}
        {total > rows.length && (
          <div className="px-4 py-3 text-xs text-muted-foreground">{(total - MAX_FIELDS).toLocaleString()} more not shown. Copy to get all of it.</div>
        )}
        {sent !== undefined && (
          <div className="mt-6 border-t border-border">
            <FieldRow field={{ key: "as sent", value: { kind: "text", text: sent } }} onOpen={() => {}} mono />
          </div>
        )}
        {beside.length > 0 && (
          <div className="mt-6 border-t border-border">
            {beside.map((field) => (
              <FieldRow key={field.key} field={field} onOpen={() => go([field.key])} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function scrollParent(element: Element): Element | undefined {
  let parent = element.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
  return parent ?? undefined;
}

export function Trail({ root, path, onPathChange, className }: { root: string; path: Path; onPathChange: (path: Path) => void; className?: string }) {
  const steps = [root, ...path.map(String)];
  return (
    <div className={cn("sticky top-0 z-10 flex min-h-10 items-center gap-1 border-b border-border bg-background pr-4 pl-1 text-[15px]", className)}>
      <button
        type="button"
        aria-label="Back"
        className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-accent"
        onClick={() => onPathChange(path.slice(0, -1))}
      >
        <ChevronLeft size={20} />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden whitespace-nowrap">
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          return (
            <span key={index} className={cn("flex items-center gap-1", last ? "min-w-0" : "shrink-0")}>
              {index > 0 && <ChevronRight size={14} className="shrink-0 text-muted-foreground/60" />}
              {last ? (
                <span className="truncate font-medium text-foreground">{step}</span>
              ) : (
                <button type="button" className="text-muted-foreground active:text-foreground" onClick={() => onPathChange(path.slice(0, index))}>
                  {step}
                </button>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}

// Past this a value is folded to its first lines, and a tap unfolds it.
const LONG_TEXT = 240;

function FieldRow({ field, onOpen, mono = false }: { field: Field; onOpen: () => void; mono?: boolean }) {
  const { value } = field;
  const opens = (value.kind === "object" || value.kind === "array") && value.count > 0;
  const [unfolded, setUnfolded] = useState(false);
  const long = "text" in value && value.text.length > LONG_TEXT;
  const copyable = copyableText(value);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    // A long press that selected part of the value ends in a click too.
    if (copyable === undefined || !window.getSelection()?.isCollapsed) return;
    if (!(await copyText(copyable))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const body = (
    <div className="min-w-0 flex-1">
      <div className={cn("truncate text-xs", copied ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>{copied ? "Copied" : field.key}</div>
      <div className={cn("wrap-anywhere", mono ? "font-mono text-xs" : "text-[15px]", long && !unfolded && "line-clamp-4")}>
        <Value value={value} />
      </div>
      {"sent" in value && value.sent !== undefined && <div className="mt-0.5 text-xs text-muted-foreground">JSON in a string</div>}
      {long && (
        <button
          type="button"
          className="mt-0.5 text-xs text-muted-foreground active:text-foreground"
          onClick={(event) => {
            event.stopPropagation();
            setUnfolded(!unfolded);
          }}
        >
          {unfolded ? "Show less" : `Show all ${value.text.length.toLocaleString()} characters`}
        </button>
      )}
    </div>
  );

  if (!opens) {
    return (
      <div
        className={cn("flex min-h-12 items-center border-b border-border px-4 py-2 select-text", copyable !== undefined && "active:bg-accent/60")}
        onClick={copyable !== undefined ? copy : undefined}
      >
        {body}
      </div>
    );
  }

  return (
    <button type="button" className="flex min-h-12 w-full items-center gap-2 border-b border-border px-4 py-2 text-left active:bg-accent/60" onClick={onOpen}>
      {body}
      <ChevronRight size={18} className="shrink-0 text-muted-foreground/60" />
    </button>
  );
}

function Value({ value }: { value: FieldValue }) {
  switch (value.kind) {
    case "text":
      return <span className="whitespace-pre-wrap">{value.text}</span>;
    case "url":
      return <span className="text-sky-700 dark:text-sky-400">{value.text}</span>;
    case "instant":
      // The age is the reading and the instant is what the API sent, kept beside it
      // because a phone has no hover to carry it.
      return (
        <>
          {timeAgo(value.date, Date.now())}
          <span className="ml-2 text-xs text-muted-foreground">{value.text}</span>
        </>
      );
    case "number":
      return <span className="tabular-nums">{value.text}</span>;
    case "boolean":
      return <>{value.text}</>;
    case "null":
      return <span className="text-muted-foreground">null</span>;
    case "empty":
      return <span className="text-muted-foreground italic">empty</span>;
    case "bytes":
      return <span className="text-muted-foreground">{value.length.toLocaleString()} bytes</span>;
    case "object":
    case "array":
      if (value.count === 0) return <span className="text-muted-foreground">{value.kind === "array" ? "No items" : "No fields"}</span>;
      return (
        <>
          {value.label && <span className="mr-1.5">{value.label}</span>}
          <span className="text-[13px] text-muted-foreground">
            {value.label && "· "}
            {countLabel(value)}
          </span>
        </>
      );
  }
}
