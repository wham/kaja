import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  Completion,
  CompletionContext,
  CompletionResult,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import { Action, Diagnostic, forEachDiagnostic, forceLinting, linter, lintKeymap } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorSelection, EditorState, Extension, StateEffect, StateField } from "@codemirror/state";
import {
  crosshairCursor,
  Decoration,
  DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  hoverTooltip,
  KeyBinding,
  keymap,
  lineNumbers,
  rectangularSelection,
  scrollPastEnd,
  tooltips,
  ViewPlugin,
} from "@codemirror/view";
import { useEffect, useRef } from "react";
import { App } from "./apps";
import { codeHighlighting, codeTheme, foldMarker, printCode } from "./codeTheme";
import { mergeImports } from "./drafts";
import { formatTypeScript, formatTypeScriptWithCursor } from "./formatter";
import { kajaModuleDeclaration } from "./kajaModule";
import { importSpecifiers, isUnknownName } from "./missingImports";
import { noSuchScript } from "./scriptLink";
import { runInputDeclaration } from "./scriptInputs";
import { demandScriptParameters, knownScriptInputs, subscribeScriptParameters } from "./scriptParameters";
import { readRunReferences, runNameAt, unresolvedIn } from "./scriptRuns";
import { claimedBindings, isMacPlatform, subscribeShortcuts } from "./shortcuts";
import { runRefusals, showRefusal, RunRefusal } from "./runRefusal";
import { SETTLE_MS, settledDiagnostics } from "./settledDiagnostics";
import { valueEditing } from "./valueEditing";
import { verbChips } from "./verbChips";
import { getBuffer, lineColumnAt, offsetAt, openBuffer, TextBuffer } from "./textBuffer";
import { ScalarValue } from "./typeMemory";
import { askTypeScript, DIAGNOSTIC_ERROR, DIAGNOSTIC_WARNING, isSyntaxCode, subscribeProgram } from "./typescriptService";
import { suggestValues } from "./valueCompletions";

// Scripts get the kaja object through `import { kaja } from "kaja"` — the task runner
// resolves the import at run time (see scriptRunner). Backed by a buffer so TypeScript
// resolves the import to it and go-to-definition lands here. Called again whenever the
// configured variables change (see App.tsx) to refresh the typed `variables` member.
export function registerKajaModule(variableNames: string[]): void {
  openBuffer("/kaja.ts", kajaModuleDeclaration(variableNames));
}

registerKajaModule([]);

// What each script in the folder takes, as a declaration file so the global it declares
// is in scope in the kaja module and in every script.
openBuffer("/kaja-scripts.d.ts", runInputDeclaration([]));
subscribeScriptParameters(() => openBuffer("/kaja-scripts.d.ts", runInputDeclaration(knownScriptInputs())));

// Every editor on the page and the buffer it shows, so a change elsewhere (an app
// compiling, the folder being listed) can ask each of them to check its text again.
const liveViews = new Map<EditorView, string>();

// `forceLinting` only hurries a check that is already scheduled, so a check that has
// finished has to be asked for again: this effect is what the linter refreshes on.
const recheck = StateEffect.define<null>();

function relint(view: EditorView) {
  if (!liveViews.has(view)) return;
  view.dispatch({ effects: recheck.of(null) });
  forceLinting(view);
}

function relintAll() {
  for (const view of liveViews.keys()) relint(view);
}

// When somebody last typed in an editor, and the check that follows their pause.
const lastEdits = new WeakMap<EditorView, number>();
const settling = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();

function noteEdit(view: EditorView) {
  lastEdits.set(view, Date.now());
  clearTimeout(settling.get(view));
  settling.set(
    view,
    setTimeout(() => relint(view), SETTLE_MS),
  );
}

function settleNow(view: EditorView) {
  clearTimeout(settling.get(view));
  lastEdits.delete(view);
  relint(view);
}

// A script's text is nothing another script is checked against, so an edit in one
// editor is that editor's own linter's business.
subscribeProgram((changed) => {
  const shown = new Set(liveViews.values());
  if ([...changed].some((path) => !shown.has(path))) relintAll();
});

// Apps the value completions resolve service names against. Kept in sync from
// App.tsx as apps compile.
let valueCompletionApps: App[] = [];

export function setValueCompletionApps(apps: App[]): void {
  valueCompletionApps = apps;
  // The values a phone edits are read against the apps, so an app landing has to reach an open editor.
  for (const view of liveViews.keys()) view.dispatch({ effects: recheck.of(null) });
}

/**
 * The scripts a `kaja.run` can reach, as a link spells them. Kept in sync from App.tsx
 * as the folder is listed and written.
 *
 * Undefined until it has been listed, which is the one state worth telling apart: a
 * window that has not read the folder yet would otherwise say every destination in it
 * reaches nothing.
 */
let runDestinations: string[] | undefined;

export function setRunDestinations(names: string[] | undefined): void {
  runDestinations = names;
  relintAll();
}

// A buffer that cannot be holding one is not parsed.
const MIGHT_RUN = /\.run\s*\(/;

/**
 * The mark under a destination that reaches nothing — the failure a click on the cell
 * would have raised, said where the name is written instead of where it is pressed. It
 * stops nothing: a script's types are erased rather than checked, so the rest of it
 * runs exactly as it did, which is the same thing Run already does with a type error.
 */
function runDiagnostics(code: string): Diagnostic[] {
  const references = MIGHT_RUN.test(code) ? readRunReferences(code) : [];
  if (!references || references.length === 0) return [];
  // The destinations on screen are the ones worth knowing the parameters of, and this
  // is the one pass that has read them. What comes back rewrites the declaration the
  // editor checks a `kaja.run`'s input against.
  void demandScriptParameters(references.map((reference) => reference.name));
  const unresolved = runDestinations ? unresolvedIn(references, runDestinations) : [];
  return unresolved.map((reference) => ({ from: reference.start, to: reference.end, severity: "error", message: noSuchScript(reference.name) }));
}

// TypeScript's kind names, as the completion list draws them.
const COMPLETION_TYPE: { [kind: string]: string } = {
  method: "method",
  function: "function",
  "local function": "function",
  constructor: "class",
  property: "property",
  getter: "property",
  setter: "property",
  var: "variable",
  let: "variable",
  "local var": "variable",
  parameter: "variable",
  const: "constant",
  class: "class",
  interface: "interface",
  type: "type",
  "type parameter": "type",
  enum: "enum",
  "enum member": "constant",
  module: "namespace",
  "external module name": "namespace",
  keyword: "keyword",
  string: "text",
};

function infoElement(signature: string, documentation: string): HTMLElement {
  const element = document.createElement("div");
  element.className = "flex max-w-[36em] flex-col gap-1.5 whitespace-normal";
  if (signature) {
    const code = document.createElement("pre");
    code.className = "m-0 whitespace-pre-wrap font-mono text-xs";
    code.innerHTML = printCode(signature);
    element.appendChild(code);
  }
  if (documentation) {
    const text = document.createElement("div");
    text.className = "whitespace-pre-wrap font-sans text-xs text-muted-foreground";
    text.textContent = documentation;
    element.appendChild(text);
  }
  return element;
}

function typescriptCompletions(buffer: TextBuffer) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const word = context.matchBefore(/[\w$]*/);
    const afterDot = context.state.sliceDoc(context.pos - 1, context.pos) === ".";
    if (!context.explicit && !afterDot && (!word || word.from === word.to)) return null;
    const result = await askTypeScript("completions", buffer.path, context.pos);
    if (!result || context.aborted) return null;
    // A parameter typed `T extends string` infers the literal being typed, and TypeScript
    // offers that literal back as if it were a choice.
    const typed = context.matchBefore(/[^"'`]*/)?.text;
    const entries = result.entries.filter((entry) => !(entry.kind === "string" && entry.name === typed));
    if (entries.length === 0) return null;
    return {
      from: result.from,
      validFor: /^[\w$]*$/,
      options: entries.map((entry): Completion => ({
        label: entry.name,
        type: COMPLETION_TYPE[entry.kind] ?? "variable",
        // TypeScript ranks by sort text, which is a number as a string: locals before
        // members before globals.
        boost: Math.max(-99, 10 - (parseInt(entry.sortText, 10) || 10)),
        apply: entry.insertText,
        info: async () => {
          const details = await askTypeScript("completionDetails", buffer.path, context.pos, entry.name, entry.source);
          return details ? infoElement(details.signature, details.documentation) : null;
        },
      })),
    };
  };
}

const KAJA_IMPORT_LINE = 'import { kaja } from "kaja";\n';

function hasKajaImport(text: string): boolean {
  return /from\s+["']kaja["']/.test(text);
}

// The TypeScript service offers no import from another file, so `kaja` is offered as a
// completion that also writes the import. One transaction, so the cursor stays at the
// end of the word it completed while a line is added above it.
function kajaImportCompletion(buffer: TextBuffer) {
  return (context: CompletionContext): CompletionResult | null => {
    if (buffer.path === "/kaja.ts") return null;
    const word = context.matchBefore(/[\w$]+/);
    if (!word || !"kaja".startsWith(word.text) || hasKajaImport(context.state.doc.toString())) return null;
    return {
      from: word.from,
      options: [
        {
          label: "kaja",
          type: "variable",
          detail: 'import from "kaja"',
          info: "The Kaja runtime object (kaja.table, kaja.code, kaja.askStr, kaja.variables, kaja.value).",
          boost: 99,
          apply: (view, _completion, from, to) => {
            view.dispatch({
              changes: [
                { from: 0, insert: KAJA_IMPORT_LINE },
                { from, to, insert: "kaja" },
              ],
              selection: { anchor: from + KAJA_IMPORT_LINE.length + "kaja".length },
              userEvent: "input.complete",
            });
          },
        },
      ],
    };
  };
}

// A destination is a name rather than a handle, so the names are the whole of what the
// editor can offer. The list offered and the list the mark checks against are one list,
// so what completion writes is what resolves.
function runDestinationCompletions(context: CompletionContext): CompletionResult | null {
  const destinations = runDestinations;
  if (!destinations || destinations.length === 0) return null;
  const code = context.state.doc.toString();
  if (!MIGHT_RUN.test(code)) return null;
  const reference = runNameAt(code, context.pos);
  if (!reference) return null;
  return {
    from: reference.start,
    to: reference.end,
    // The listing's own order, which is the order the sidebar is read in.
    options: destinations.map((name, index) => ({ label: name, type: "text", boost: 99 - Math.min(index, 198) })),
    filter: true,
  };
}

function truncate(text: string): string {
  return text.length > 60 ? text.slice(0, 59) + "…" : text;
}

// Escape a value so it survives being dropped between quotes, whichever quote style the
// literal under the cursor uses.
function escapeForStringLiteral(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/'/g, "\\'").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
}

// The values a field takes are offered here rather than written into the generated
// request, so filling a field in stays a deliberate keystroke. An API that declares a
// closed set is where this earns its keep: the one string out of three it accepts is
// otherwise only in its documentation.
function valueCompletions(context: CompletionContext): CompletionResult | null {
  if (valueCompletionApps.length === 0) return null;
  const suggested = suggestValues(context.state.doc.toString(), context.pos, valueCompletionApps);
  if (!suggested) return null;

  const stringRange = suggested.position.stringRange;
  const word = context.matchBefore(/[\w$.-]*/);
  const from = stringRange ? stringRange.start : (word?.from ?? context.pos);
  const to = stringRange ? stringRange.end : context.pos;

  const { typeName, fieldName } = suggested.position;
  const shortTypeName = typeName.slice(typeName.lastIndexOf(".") + 1);

  // The API's own values first: a document is a better answer than a guess read off
  // what happened to be sent before.
  const offered: { value: ScalarValue; detail: string }[] = [
    ...suggested.position.declared.map((value) => ({ value, detail: `${shortTypeName}.${fieldName} · declared by the API` })),
    ...suggested.values.map((remembered) => ({
      value: remembered.value,
      detail: `${remembered.typeName.slice(remembered.typeName.lastIndexOf(".") + 1)}.${remembered.fieldName} · ${remembered.origin === "request" ? "sent to" : "returned by"} ${remembered.method}`,
    })),
  ];
  if (offered.length === 0) return null;

  return {
    from,
    to,
    filter: true,
    options: offered.map(({ value, detail }, index) => {
      const text = String(value);
      return {
        label: truncate(text),
        type: "constant",
        detail,
        apply: stringRange ? escapeForStringLiteral(text) : JSON.stringify(value),
        boost: 99 - Math.min(index, 198),
      };
    }),
  };
}

function importActions(name: string): Action[] {
  return importSpecifiers(name, valueCompletionApps).map((specifier) => ({
    name: `Import from "${specifier}"`,
    apply: (view) => {
      const before = view.state.doc.toString();
      const after = mergeImports(before, `import { ${name} } from "${specifier}";`);
      view.dispatch({ changes: minimalChange(before, after), userEvent: "input.import" });
      view.focus();
    },
  }));
}

function typescriptLinter(buffer: TextBuffer) {
  return linter(
    async (view) => {
      const code = view.state.doc.toString();
      const found = await askTypeScript("diagnostics", buffer.path).catch(() => []);
      // The worker answered for the text it had, which is this text only if nothing was
      // typed in between; the linter drops an answer about an older document itself.
      const length = view.state.doc.length;
      const diagnostics: Diagnostic[] = found
        .filter((diagnostic) => diagnostic.category === DIAGNOSTIC_ERROR || diagnostic.category === DIAGNOSTIC_WARNING)
        .map((diagnostic) => ({
          from: Math.min(diagnostic.start, length),
          to: Math.min(diagnostic.start + diagnostic.length, length),
          severity: diagnostic.category === DIAGNOSTIC_ERROR ? "error" : "warning",
          message: diagnostic.message,
          actions:
            !view.state.readOnly && isUnknownName(diagnostic.code)
              ? importActions(code.slice(diagnostic.start, diagnostic.start + diagnostic.length))
              : undefined,
        }));
      const shown: Diagnostic[] = [];
      forEachDiagnostic(view.state, (diagnostic, from, to) => shown.push({ ...diagnostic, from, to }));
      return settledDiagnostics([...diagnostics, ...runDiagnostics(code)], shown, Date.now() - (lastEdits.get(view) ?? 0));
    },
    {
      delay: 300,
      needsRefresh: (update) => update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(recheck))),
    },
  );
}

const TOOLTIP_INSET = 8;

// CodeMirror lays a tooltip out against the window, and one wider than that space is
// pinned to the window's left edge, under the sidebar. So the space is the editor's own
// on three sides, and a tooltip wraps to its width. Its foot is the window's, since the
// pane is short: the host is on the body because the pane clips what is drawn inside it.
// It has no size because the theme's root rule draws the container inside it at 100%.
function tooltipBounds(): Extension {
  const host = document.createElement("div");
  host.className = "fixed top-0 left-0 z-50 size-0 text-xs";
  return [
    ViewPlugin.fromClass(
      class {
        observer: ResizeObserver;

        constructor(view: EditorView) {
          document.body.appendChild(host);
          this.observer = new ResizeObserver(() => host.style.setProperty("--tooltip-max-width", `${view.dom.clientWidth - 2 * TOOLTIP_INSET}px`));
          this.observer.observe(view.dom);
        }

        destroy() {
          this.observer.disconnect();
          host.remove();
        }
      },
    ),
    tooltips({
      parent: host,
      tooltipSpace: (view) => {
        const rect = view.dom.getBoundingClientRect();
        return { top: rect.top, bottom: window.innerHeight, left: rect.left + TOOLTIP_INSET, right: rect.right - TOOLTIP_INSET };
      },
    }),
  ];
}

function typescriptHover(buffer: TextBuffer) {
  return hoverTooltip(async (_view, pos) => {
    const info = await askTypeScript("quickInfo", buffer.path, pos);
    if (!info) return null;
    return {
      pos: info.start,
      end: info.end,
      above: true,
      create: () => {
        const dom = infoElement(info.signature, info.documentation);
        dom.classList.add("px-2.5", "py-1.5");
        return { dom };
      },
    };
  });
}

function isDefinitionModifier(event: MouseEvent | KeyboardEvent): boolean {
  return isMacPlatform() ? event.metaKey : event.ctrlKey;
}

const showCall = StateEffect.define<{ from: number; to: number } | undefined>();
const callLine = Decoration.line({ class: "cm-marked-call" });

const markedCall = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(lines, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(showCall)) continue;
      if (!effect.value) return Decoration.none;
      const { doc } = transaction.state;
      const last = doc.lineAt(Math.min(effect.value.to, doc.length)).number;
      const starts = [];
      for (let line = doc.lineAt(Math.min(effect.value.from, doc.length)).number; line <= last; line++) starts.push(callLine.range(doc.line(line).from));
      return Decoration.set(starts);
    }
    return lines.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const showLink = StateEffect.define<{ from: number; to: number } | null>();
const linkMark = Decoration.mark({ class: "cm-definition-link" });

const definitionLink = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(link, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(showLink)) return effect.value ? Decoration.set([linkMark.range(effect.value.from, effect.value.to)]) : Decoration.none;
    }
    return transaction.docChanged ? Decoration.none : link;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Holding the modifier turns a name with a definition into a link, which is how a
 * ⌘-click is found at all. The worker is asked per word, so a name it cannot place
 * stays plain rather than promising a jump that goes nowhere.
 */
function definitionLinks(buffer: TextBuffer): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      pointer: { x: number; y: number } | undefined;
      shown: { from: number; to: number } | undefined;
      asked = 0;
      held = false;

      constructor(readonly view: EditorView) {
        window.addEventListener("keydown", this.onKey);
        window.addEventListener("keyup", this.onKey);
        window.addEventListener("blur", this.onBlur);
      }

      onKey = (event: KeyboardEvent) => {
        this.held = isDefinitionModifier(event);
        if (this.held && this.pointer) this.probe();
        else this.clear();
      };

      onBlur = () => {
        this.held = false;
        this.clear();
      };

      move(event: MouseEvent) {
        this.pointer = { x: event.clientX, y: event.clientY };
        this.held = isDefinitionModifier(event);
        if (this.held) this.probe();
        else this.clear();
      }

      leave() {
        this.pointer = undefined;
        this.clear();
      }

      probe() {
        const pos = this.pointer && this.view.posAtCoords(this.pointer);
        const word = pos === null || pos === undefined ? null : this.view.state.wordAt(pos);
        if (!word || pos === null || pos === undefined) return this.clear();
        if (this.shown && this.shown.from === word.from && this.shown.to === word.to) return;
        const asking = ++this.asked;
        void askTypeScript("definition", buffer.path, pos).then((definitions) => {
          if (asking !== this.asked || !this.held) return;
          this.show(definitions.length > 0 ? { from: word.from, to: word.to } : undefined);
        });
      }

      show(range: { from: number; to: number } | undefined) {
        this.shown = range;
        this.view.dispatch({ effects: showLink.of(range ?? null) });
      }

      clear() {
        this.asked++;
        if (this.shown) this.show(undefined);
      }

      destroy() {
        window.removeEventListener("keydown", this.onKey);
        window.removeEventListener("keyup", this.onKey);
        window.removeEventListener("blur", this.onBlur);
      }
    },
    {
      eventHandlers: {
        mousemove(event) {
          this.move(event);
        },
        mouseleave() {
          this.leave();
        },
      },
    },
  );
  return [definitionLink, plugin];
}

/**
 * Every chord the window states is left out of the editor's keymap, because the editor
 * matches first and then stops the event — ⌘⏎ would insert a line below rather than run
 * the script. A binding the window claims later is taken out of every editor then.
 */
function normalizeKaja(binding: string): string {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const modifiers = parts.map((part) => (part === "Mod" ? (isMacPlatform() ? "meta" : "ctrl") : part.toLowerCase()));
  return [...modifiers.sort(), key.toLowerCase()].join("+");
}

function normalizeCodeMirror(binding: string): string {
  const parts = binding.split(/-(?!$)/);
  const key = parts.pop() ?? "";
  const modifiers = parts.map((part) => {
    const name = part.toLowerCase();
    if (name === "mod") return isMacPlatform() ? "meta" : "ctrl";
    if (name === "cmd") return "meta";
    if (name === "c") return "ctrl";
    if (name === "a") return "alt";
    if (name === "s") return "shift";
    if (name === "m") return "meta";
    return name;
  });
  return [...modifiers.sort(), key.toLowerCase()].join("+");
}

function unclaimed(bindings: readonly KeyBinding[]): KeyBinding[] {
  const claimed = new Set(claimedBindings().map(normalizeKaja));
  return bindings.filter((binding) => {
    const key = (isMacPlatform() ? binding.mac : undefined) ?? binding.key;
    return !key || !claimed.has(normalizeCodeMirror(key));
  });
}

const keys = new Compartment();
const values = new Compartment();
const gutter = new Compartment();
const editable = new Compartment();
const chips = new Compartment();

export interface EditorViewState {
  anchor: number;
  head: number;
  scrollTop: number;
}

export interface EditorHandle {
  getValue(): string;
  saveViewState(): EditorViewState;
  // Puts the caret at an offset and scrolls to it.
  reveal(offset: number): void;
  // Lights the lines of a call picked elsewhere, scrolling to them only when asked.
  mark(range: { from: number; to: number } | undefined, scroll: boolean): void;
  // Takes the caret to what stops the script from running and says what it is.
  refuseRun(refusal: RunRefusal): void;
}

export interface onGoToDefinition {
  (buffer: TextBuffer, startLineNumber: number, startColumn: number): void;
}

interface EditorProps {
  buffer: TextBuffer;
  readOnly?: boolean;
  /**
   * Whether to run the buffer through prettier as it is shown. Only a generated module
   * is: it is printed by the TypeScript printer, lives in memory and is nobody's file. A
   * script's buffer is never touched, because a script is a file on disk and this
   * editor auto-saves — reformatting it here would rewrite somebody's file for the
   * crime of being opened, in prettier's defaults rather than in the settings the file
   * was written under.
   */
  format?: boolean;
  onMount?: (handle: EditorHandle) => void;
  // A change somebody made in this editor, rather than one written into its buffer.
  onUserEdit?: () => void;
  onGoToDefinition: onGoToDefinition;
  startLineNumber?: number;
  startColumn?: number;
  viewState?: EditorViewState;
  // A phone's column has no room for a gutter: no line numbers, no folding.
  phone?: boolean;
}

// Applied by the editor when its buffer was written by someone else, so the change is
// not written back into the buffer it came from.
const fromBuffer = Annotation.define<boolean>();

// The smallest edit that turns one text into the other, so an edit written from outside
// (a rename followed, a file re-read from disk) is one undo step that leaves the cursor
// where it was unless the text under it moved.
function minimalChange(before: string, after: string): { from: number; to: number; insert: string } {
  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let end = 0;
  while (end < shorter - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}

const phoneMargins = EditorView.theme({ ".cm-content": { padding: "12px 16px calc(12px + env(safe-area-inset-bottom))" } });

function gutterExtensions(phone: boolean): Extension {
  return phone ? phoneMargins : [lineNumbers(), foldGutter({ markerDOM: foldMarker }), scrollPastEnd()];
}

const phoneValues = valueEditing({ apps: () => valueCompletionApps, recheck });

function valueExtensions(on: boolean): Extension {
  return on ? phoneValues : [];
}

const phoneChips = verbChips();

// Read-only text still takes the focus, so it can be searched and walked with the keys,
// except on a phone, where a focused field is a keyboard over the code.
function editableExtensions(readOnly: boolean, phone: boolean): Extension {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly || !phone)];
}

export function Editor({
  buffer,
  onMount,
  onUserEdit,
  onGoToDefinition,
  readOnly = false,
  format = false,
  startLineNumber = 0,
  startColumn = 0,
  viewState,
  phone = false,
}: EditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // Read through refs, so the editor is created once per buffer rather than per render.
  const callbacks = useRef({ onUserEdit, onGoToDefinition, phone });
  callbacks.current = { onUserEdit, onGoToDefinition, phone };
  const editsValues = phone && !readOnly;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const goToDefinition = async (view: EditorView, pos: number) => {
      const [definition] = await askTypeScript("definition", buffer.path, pos);
      if (!definition) return;
      if (definition.path === buffer.path) {
        view.dispatch({ selection: { anchor: definition.start }, effects: EditorView.scrollIntoView(definition.start, { y: "center" }) });
        view.focus();
        return;
      }
      const target = getBuffer(definition.path);
      if (!target) return;
      const { line, column } = lineColumnAt(target.getValue(), definition.start);
      callbacks.current.onGoToDefinition(target, line, column);
    };

    const formatDocument = (view: EditorView) => {
      const before = view.state.doc.toString();
      formatTypeScript(before).then((formatted) => {
        if (view.state.doc.toString() !== before) return;
        view.dispatch({ changes: minimalChange(before, formatted), userEvent: "input.format" });
      });
      return true;
    };

    const ownKeys = (): KeyBinding[] =>
      unclaimed([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap,
        indentWithTab,
        {
          key: "F12",
          run: (view) => {
            void goToDefinition(view, view.state.selection.main.head);
            return true;
          },
        },
        { key: "Shift-Alt-f", run: formatDocument },
      ]);

    const state = EditorState.create({
      doc: buffer.getValue(),
      extensions: [
        gutter.of(gutterExtensions(phone)),
        values.of(valueExtensions(editsValues)),
        chips.of(phone ? phoneChips : []),
        editable.of(editableExtensions(readOnly, phone)),
        keys.of(keymap.of(ownKeys())),
        history(),
        // The native selection on a phone, which is what its handles, its callout and
        // its paste act on; a drawn one is what makes multiple cursors possible.
        phone ? [] : [drawSelection(), rectangularSelection(), crosshairCursor()],
        dropCursor(),
        indentOnInput(),
        indentUnit.of("  "),
        EditorState.tabSize.of(2),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        search({ top: true }),
        // The pane is deliberately short so the response gets the room. Vertical
        // scrolling is the cost of that; horizontal scrolling would be worse, so a line
        // too long to fit wraps instead.
        EditorView.lineWrapping,
        javascript({ typescript: true }),
        codeTheme,
        codeHighlighting,
        autocompletion({
          override: [typescriptCompletions(buffer), kajaImportCompletion(buffer), runDestinationCompletions, valueCompletions],
          icons: false,
        }),
        typescriptLinter(buffer),
        runRefusals,
        typescriptHover(buffer),
        tooltipBounds(),
        definitionLinks(buffer),
        markedCall,
        EditorView.domEventHandlers({
          mousedown: (event, view) => {
            if (!isDefinitionModifier(event) || event.button !== 0) return false;
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos === null) return false;
            event.preventDefault();
            void goToDefinition(view, pos);
            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(fromBuffer))) {
            buffer.setValue(update.state.doc.toString(), update.view);
            if (
              update.transactions.some(
                (transaction) =>
                  transaction.isUserEvent("input") ||
                  transaction.isUserEvent("delete") ||
                  transaction.isUserEvent("undo") ||
                  transaction.isUserEvent("redo") ||
                  transaction.isUserEvent("move"),
              )
            ) {
              noteEdit(update.view);
              callbacks.current.onUserEdit?.();
            }
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: container });
    viewRef.current = view;
    liveViews.set(view, buffer.path);

    const unsubscribeBuffer = buffer.onDidChange((origin) => {
      if (origin === view) return;
      const before = view.state.doc.toString();
      const after = buffer.getValue();
      if (before === after) return;
      view.dispatch({ changes: minimalChange(before, after), annotations: fromBuffer.of(true) });
    });

    const unsubscribeShortcuts = subscribeShortcuts(() => view.dispatch({ effects: keys.reconfigure(keymap.of(ownKeys())) }));

    let disposed = false;
    const reveal = (offset: number) => {
      view.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: "center" }) });
    };
    const goingTo = !viewState && startLineNumber > 0;

    if (format) {
      const text = buffer.getValue();
      const cursor = goingTo ? offsetAt(text, startLineNumber, startColumn) : 0;
      formatTypeScriptWithCursor(text, cursor).then((result) => {
        if (disposed) return;
        buffer.setValue(result.code);
        if (goingTo) reveal(Math.min(result.cursorOffset, view.state.doc.length));
      });
    } else if (viewState) {
      const length = view.state.doc.length;
      view.dispatch({ selection: EditorSelection.single(Math.min(viewState.anchor, length), Math.min(viewState.head, length)) });
      // The scroll position is the layout's, which the first measure has to settle.
      requestAnimationFrame(() => {
        if (!disposed) view.scrollDOM.scrollTop = viewState.scrollTop;
      });
    } else if (goingTo) {
      reveal(offsetAt(buffer.getValue(), startLineNumber, startColumn));
    }

    const refuseRun = async (refusal: RunRefusal) => {
      const code = view.state.doc;
      closeCompletion(view);
      settleNow(view);
      // The worker's is the sentence the squiggle says; Babel's is what is left without one.
      const found = await askTypeScript("diagnostics", buffer.path).catch(() => []);
      if (disposed || !view.state.doc.eq(code)) return;
      const first = found.find((diagnostic) => diagnostic.category === DIAGNOSTIC_ERROR && isSyntaxCode(diagnostic.code));
      const { offset, message } = first ? { offset: Math.min(first.start, code.length), message: first.message } : refusal;
      view.dispatch({
        selection: { anchor: offset },
        effects: [showRefusal.of({ offset, message }), EditorView.scrollIntoView(offset, { y: "center" })],
      });
      // On a phone the focus is a keyboard over the code.
      if (!callbacks.current.phone) view.focus();
    };

    onMount?.({
      getValue: () => view.state.doc.toString(),
      saveViewState: () => ({ anchor: view.state.selection.main.anchor, head: view.state.selection.main.head, scrollTop: view.scrollDOM.scrollTop }),
      refuseRun: (refusal) => void refuseRun(refusal),
      mark: (range, scroll) =>
        view.dispatch({
          effects: [showCall.of(range), ...(range && scroll ? [EditorView.scrollIntoView(Math.min(range.from, view.state.doc.length), { yMargin: 48 })] : [])],
        }),
      reveal: (offset) => reveal(Math.min(offset, view.state.doc.length)),
    });

    return () => {
      disposed = true;
      unsubscribeBuffer();
      unsubscribeShortcuts();
      liveViews.delete(view);
      clearTimeout(settling.get(view));
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffer]);

  // A view mounts before the process has said whether it may write the workspace: a
  // window restores its views synchronously and the answer arrives with the workspace.
  // Without this the file that was open when the window last closed stays read-only for
  // the session.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: [editable.reconfigure(editableExtensions(readOnly, phone)), recheck.of(null)] });
  }, [readOnly, phone]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: [gutter.reconfigure(gutterExtensions(phone)), chips.reconfigure(phone ? phoneChips : [])] });
  }, [phone]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: values.reconfigure(valueExtensions(editsValues)) });
  }, [editsValues]);

  return <div ref={containerRef} className="h-full w-full bg-background text-xs" />;
}
