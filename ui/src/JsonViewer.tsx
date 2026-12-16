import { json } from "@codemirror/lang-json";
import { foldable, foldedRanges, foldEffect, foldGutter, forceParsing, unfoldEffect } from "@codemirror/language";
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { search, searchKeymap, searchPanelOpen } from "@codemirror/search";
import { BlockInfo, Decoration, DecorationSet, EditorView, keymap, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { codeHighlighting, codeTheme, foldMarker } from "./codeTheme";
import { EmbeddedMark } from "./embeddedJson";
import { drawnText } from "./payloadText";
import { isMacPlatform } from "./shortcuts";

interface JsonViewerProps {
  rawText: string;
  // Where `rawText` holds a document that came in a string, and whether it is drawn as one.
  marks?: EmbeddedMark[];
  onToggleMark?: (key: string) => void;
  // What the text is a printing of, so a string opened in it keeps the scroll and a
  // new payload does not.
  payload?: string;
  // Where there is a keyboard, so a payload can be searched; a phone would raise its
  // keyboard over one.
  focusable: boolean;
  // A search was opened, which reaches text the pane may be holding back.
  onFind?: () => void;
  // How much of the page's top is under what stays there as this scrolls by.
  covered?: number;
}

const focus = new Compartment();

const viewerTheme = EditorView.theme({
  ".cm-content": { padding: "12px 0" },
  // The button that folded everything is gone, so a fold is offered wherever the pointer is.
  "&:hover .cm-fold-open": { opacity: "1" },
  ".cm-foldPlaceholder": { textIndent: "0" },
  ".cm-embedded-line": {
    backgroundColor: "color-mix(in oklch, var(--code-type) 10%, transparent)",
    boxShadow: "inset 2px 0 color-mix(in oklch, var(--code-type) 60%, transparent)",
  },
  ".cm-embedded-chip": {
    font: "600 10px/1 var(--font-sans)",
    letterSpacing: "0.02em",
    color: "var(--code-type)",
    backgroundColor: "color-mix(in oklch, var(--code-type) 16%, transparent)",
    border: "none",
    borderRadius: "4px",
    padding: "3px 5px",
    margin: "0 6px 0 0",
    textIndent: "0",
    verticalAlign: "1px",
    cursor: "pointer",
  },
  ".cm-embedded-chip:hover": { backgroundColor: "color-mix(in oklch, var(--code-type) 28%, transparent)" },
});

class ChipWidget extends WidgetType {
  constructor(
    readonly key: string,
    readonly open: boolean,
    readonly toggle: (key: string) => void,
  ) {
    super();
  }

  eq(other: ChipWidget): boolean {
    return other.key === this.key && other.open === this.open;
  }

  toDOM(): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-embedded-chip";
    button.textContent = this.open ? "STRING ▾" : "JSON ▸";
    button.title = this.open ? "Show the string as it was sent" : "Read the JSON in this string";
    // Kept off the editor's own selection handling, which would take the press as a
    // click in the text.
    button.onmousedown = (event) => event.preventDefault();
    button.onclick = () => this.toggle(this.key);
    return button;
  }
}

const NO_MARKS: EmbeddedMark[] = [];

const setMarks = StateEffect.define<DecorationSet>();

const embeddedMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (marks, transaction) => {
    for (const effect of transaction.effects) if (effect.is(setMarks)) return effect.value;
    return marks.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const embeddedLine = Decoration.line({ class: "cm-embedded-line" });

// The chip comes before the string either way, since a long one ends far from where it is
// read, and a document's lines are tinted.
function markDecorations(state: EditorState, marks: EmbeddedMark[], toggle: (key: string) => void): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const length = state.doc.length;
  for (const mark of marks) {
    if (mark.to > length) break;
    builder.add(mark.from, mark.from, Decoration.widget({ widget: new ChipWidget(mark.key, mark.open, toggle), side: -1 }));
    if (!mark.open) continue;
    const first = state.doc.lineAt(mark.from).number + 1;
    const last = state.doc.lineAt(mark.to).number;
    for (let line = first; line <= last; line++) {
      const start = state.doc.line(line).from;
      builder.add(start, start, embeddedLine);
    }
  }
  return builder.finish();
}

// Past this an indent would leave a narrow pane no width to wrap in.
const MAX_HANG = 24;

// A long value wraps under its own key rather than back at the margin.
const hangingIndent = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = hangs(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = hangs(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function hangs(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to;) {
      const line = view.state.doc.lineAt(at);
      const hang = Math.min(/^ */.exec(line.text)![0].length + 2, MAX_HANG);
      builder.add(line.from, line.from, Decoration.line({ attributes: { style: `padding-left: calc(${hang}ch + 4px); text-indent: -${hang}ch` } }));
      at = line.to + 1;
    }
  }
  return builder.finish();
}

function viewerFoldMarker(open: boolean): HTMLElement {
  const marker = foldMarker(open);
  marker.title = `${open ? "Fold" : "Unfold"}. ${isMacPlatform() ? "⌥" : "Alt+"}click for everything inside it too`;
  return marker;
}

// ⌥click takes everything under a line with it, as it does in the tree.
function foldInside(view: EditorView, line: BlockInfo): boolean {
  const folded: StateEffect<unknown>[] = [];
  foldedRanges(view.state).between(line.from, line.to, (from, to) => void folded.push(unfoldEffect.of({ from, to })));
  if (folded.length > 0) {
    view.dispatch({ effects: folded });
    return true;
  }
  forceParsing(view, view.state.doc.length, 500);
  const { state } = view;
  const range = foldable(state, line.from, line.to);
  if (!range) return false;
  const effects = [foldEffect.of(range)];
  for (let at = state.doc.lineAt(range.from).to + 1; at < range.to;) {
    const inner = state.doc.lineAt(at);
    const nested = foldable(state, inner.from, inner.to);
    if (nested) effects.push(foldEffect.of(nested));
    at = inner.to + 1;
  }
  view.dispatch({ effects });
  return true;
}

/**
 * A payload, read rather than edited. The text is the editor's own DOM, so a long press
 * on a phone selects it and offers Copy the way any text does.
 */
export function JsonViewer({ rawText, marks = NO_MARKS, onToggleMark, payload, focusable, onFind, covered = 0 }: JsonViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const toggleRef = useRef(onToggleMark);
  toggleRef.current = onToggleMark;
  const findRef = useRef(onFind);
  findRef.current = onFind;
  const payloadRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!containerRef.current) return;
    const view = new EditorView({
      parent: containerRef.current,
      state: EditorState.create({
        extensions: [
          EditorState.readOnly.of(true),
          focus.of(EditorView.editable.of(focusable)),
          keymap.of(searchKeymap),
          search({ top: true }),
          json(),
          embeddedMarks,
          foldGutter({
            markerDOM: viewerFoldMarker,
            domEventHandlers: { click: (view, line, event) => (event as MouseEvent).altKey && foldInside(view, line) },
          }),
          EditorView.lineWrapping,
          EditorView.scrollMargins.of(() => ({ top: covered })),
          EditorView.theme({ ".cm-panels-top": { top: `calc(${covered}px - var(--page-inset, 0px)) !important` } }),
          hangingIndent,
          EditorView.updateListener.of((update) => {
            if (searchPanelOpen(update.state) && !searchPanelOpen(update.startState)) findRef.current?.();
          }),
          // Ahead of the shared theme, which it overrides.
          viewerTheme,
          codeTheme,
          codeHighlighting,
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: focus.reconfigure(EditorView.editable.of(focusable)) });
  }, [focusable]);

  // Print the payload into the viewer. Synchronous on purpose: the selection follows a
  // run as it happens, so this runs as often as the console repaints, and an async
  // format could land over a newer payload.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const drawn = drawnText(rawText);
    const toggle = (key: string) => toggleRef.current?.(key);
    const samePayload = payload !== undefined && payloadRef.current === payload;
    payloadRef.current = payload;
    if (view.state.doc.toString() === drawn) {
      view.dispatch({ effects: setMarks.of(markDecorations(view.state, marks, toggle)) });
      return;
    }
    // Opening or closing a string rewrites the text under the reader, so only a new
    // payload goes back to the top.
    const scrollTop = view.scrollDOM.scrollTop;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: drawn } });
    view.dispatch({ effects: setMarks.of(markDecorations(view.state, marks, toggle)) });
    view.scrollDOM.scrollTop = samePayload ? scrollTop : 0;
  }, [rawText, marks, payload]);

  return <div ref={containerRef} className="h-full bg-background text-xs" />;
}
