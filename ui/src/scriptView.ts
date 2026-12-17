import { useCallback, useSyncExternalStore } from "react";
import { drawsBlocks, opensOnCanvas, readSteps } from "./scriptSteps";
import { TextBuffer } from "./textBuffer";

/**
 * The three views of a script, in the order they always stand in. The window has any of
 * them on at once and a phone has room for one, its `page`. Held by the text rather than
 * by a view, since the window's layout turns on it as much as the panes do.
 */
export type Pane = "code" | "canvas" | "log";

export const PANES: readonly Pane[] = ["code", "canvas", "log"];

/** What a write made on the canvas hands the buffer, so it is not read as typing in the code. */
export const CANVAS_ORIGIN = {};

interface ScriptView {
  panes: readonly Pane[];
  page: readonly Pane[];
  // Until somebody picks or types, the panes follow the text: a script written into a
  // blank one from outside is a canvas to read.
  follows: boolean;
  // Set once somebody has turned a pane on or off, which is the arrangement they want.
  arranged: boolean;
  listeners: Set<() => void>;
}

const views = new WeakMap<TextBuffer, ScriptView>();

function panesFor(buffer: TextBuffer): Pick<ScriptView, "panes" | "page"> {
  const ran = runPane(buffer);
  return opensOnCanvas(readSteps(buffer.getValue())) ? { panes: ["canvas"], page: ["canvas"] } : { panes: ["code", ran], page: ["code"] };
}

/** Where a run of the script is read: a lone call that draws nothing is all in its log. */
export function runPane(buffer: TextBuffer): Pane {
  const steps = readSteps(buffer.getValue());
  return opensOnCanvas(steps) || drawsBlocks(steps) ? "canvas" : "log";
}

function viewOf(buffer: TextBuffer): ScriptView {
  const known = views.get(buffer);
  if (known) return known;
  const view: ScriptView = { ...panesFor(buffer), follows: true, arranged: false, listeners: new Set() };
  views.set(buffer, view);
  buffer.onDidChange((origin) => {
    if (!view.follows) return;
    if (origin === undefined) arrange(view, panesFor(buffer));
    else if (origin !== CANVAS_ORIGIN) view.follows = false;
  });
  return view;
}

function arrange(view: ScriptView, next: Partial<Pick<ScriptView, "panes" | "page">>): void {
  const { panes = view.panes, page = view.page } = next;
  const same = (a: readonly Pane[], b: readonly Pane[]) => a.join() === b.join();
  if (same(panes, view.panes) && same(page, view.page)) return;
  view.panes = panes;
  view.page = page;
  for (const listener of [...view.listeners]) listener();
}

const withPane = (panes: readonly Pane[], pane: Pane) => PANES.filter((each) => each === pane || panes.includes(each));

export function scriptPanes(buffer: TextBuffer, phone = false): readonly Pane[] {
  const view = viewOf(buffer);
  return phone ? view.page : view.panes;
}

/** Puts a view on screen beside the ones that are, or on a phone in place of the one that is. */
export function showPane(buffer: TextBuffer, pane: Pane, phone = false): void {
  const view = viewOf(buffer);
  view.follows = false;
  arrange(view, phone ? { page: [pane] } : { panes: withPane(view.panes, pane) });
}

/** Turns a view on for a run, unless somebody has arranged them and can see the run as it is. */
export function offerPane(buffer: TextBuffer, pane: Pane): void {
  const view = viewOf(buffer);
  if (view.arranged && view.panes.some((each) => each !== "code")) return;
  arrange(view, { panes: withPane(view.panes, pane) });
}

/** The last view on stays on, there being nothing to show in its place. */
export function togglePane(buffer: TextBuffer, pane: Pane): void {
  const view = viewOf(buffer);
  view.follows = false;
  view.arranged = true;
  const left = view.panes.filter((each) => each !== pane);
  arrange(view, { panes: left.length === view.panes.length ? withPane(view.panes, pane) : left.length > 0 ? left : view.panes });
}

const CODE_ONLY: readonly Pane[] = ["code"];

export function useScriptPanes(buffer: TextBuffer | undefined, phone = false): readonly Pane[] {
  return useSyncExternalStore(
    useCallback(
      (notify: () => void) => {
        if (buffer === undefined) return () => {};
        const { listeners } = viewOf(buffer);
        listeners.add(notify);
        return () => listeners.delete(notify);
      },
      [buffer],
    ),
    useCallback(() => (buffer === undefined ? CODE_ONLY : scriptPanes(buffer, phone)), [buffer, phone]),
  );
}
