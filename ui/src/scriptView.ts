import { useCallback, useSyncExternalStore } from "react";
import { opensOnSteps, readSteps } from "./scriptSteps";
import { TextBuffer } from "./textBuffer";

/**
 * Whether a script is being read as its steps or as its code. The window's layout turns
 * on it as much as the pane does, so it is held by the text rather than by a view.
 */
export type ScriptMode = "steps" | "code";

/** What a write made from the steps hands the buffer, so it is not read as typing in the code. */
export const STEPS_ORIGIN = {};

interface ScriptView {
  mode: ScriptMode;
  // Until somebody picks, the view follows the text: a blank script or a lone call is
  // code, and a script written into it from outside is steps to read.
  chosen: boolean;
  listeners: Set<() => void>;
}

const views = new WeakMap<TextBuffer, ScriptView>();

function modeOf(buffer: TextBuffer): ScriptMode {
  return opensOnSteps(readSteps(buffer.getValue())) ? "steps" : "code";
}

function viewOf(buffer: TextBuffer): ScriptView {
  const known = views.get(buffer);
  if (known) return known;
  const view: ScriptView = { mode: modeOf(buffer), chosen: false, listeners: new Set() };
  views.set(buffer, view);
  buffer.onDidChange((origin) => {
    if (view.chosen) return;
    if (origin === undefined) show(view, modeOf(buffer));
    // Typing in the code is choosing it.
    else if (origin !== STEPS_ORIGIN) view.chosen = true;
  });
  return view;
}

function show(view: ScriptView, mode: ScriptMode): void {
  if (view.mode === mode) return;
  view.mode = mode;
  for (const listener of [...view.listeners]) listener();
}

export function scriptMode(buffer: TextBuffer): ScriptMode {
  return viewOf(buffer).mode;
}

export function chooseScriptMode(buffer: TextBuffer, mode: ScriptMode): void {
  const view = viewOf(buffer);
  view.chosen = true;
  show(view, mode);
}

export function useScriptMode(buffer: TextBuffer | undefined): ScriptMode {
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
    useCallback(() => (buffer === undefined ? "code" : scriptMode(buffer)), [buffer]),
  );
}
