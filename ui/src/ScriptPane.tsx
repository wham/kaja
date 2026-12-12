import { Code, List, LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { App } from "./apps";
import { cn } from "./cn";
import { Editor, EditorHandle, EditorViewState, onGoToDefinition } from "./Editor";
import { opensOnSteps, readSteps } from "./scriptSteps";
import { Steps } from "./Steps";
import { TextBuffer } from "./textBuffer";

type Mode = "steps" | "code";

interface ScriptPaneProps {
  buffer: TextBuffer;
  fileId?: string;
  apps: App[];
  readOnly: boolean;
  phone: boolean;
  viewState?: EditorViewState;
  onMount: (handle: EditorHandle) => void;
  onUserEdit: () => void;
  onContentHeight: (height: number) => void;
  onGoToDefinition: onGoToDefinition;
}

function readMode(buffer: TextBuffer): Mode {
  return opensOnSteps(readSteps(buffer.getValue())) ? "steps" : "code";
}

/**
 * A script's own pane: its steps, with its code behind them. The editor stays mounted
 * under the steps, since it is what holds the undo history and what a refused run
 * takes the caret into.
 */
export function ScriptPane({ buffer, fileId, apps, readOnly, phone, viewState, onMount, onUserEdit, onContentHeight, onGoToDefinition }: ScriptPaneProps) {
  const [mode, setMode] = useState<Mode>(() => readMode(buffer));
  // Until somebody picks, the pane follows the text: a blank script or a lone call is code,
  // and a script written into it from outside is steps to read.
  const chosen = useRef(false);
  const stepsOrigin = useRef({});
  const editor = useRef<EditorHandle | undefined>(undefined);

  useEffect(
    () =>
      buffer.onDidChange((origin) => {
        if (chosen.current) return;
        if (origin === undefined) setMode(readMode(buffer));
        // Typing in the code is choosing it.
        else if (origin !== stepsOrigin.current) chosen.current = true;
      }),
    [buffer],
  );

  const choose = useCallback((next: Mode) => {
    chosen.current = true;
    setMode(next);
  }, []);

  const heights = useRef<{ steps?: number; code?: number }>({});
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const reportHeight = useRef(onContentHeight);
  reportHeight.current = onContentHeight;
  const report = useCallback((of: Mode, height: number) => {
    heights.current[of] = height;
    if (modeRef.current === of) reportHeight.current(height);
  }, []);
  useEffect(() => {
    const height = heights.current[mode];
    if (height !== undefined) reportHeight.current(height);
  }, [mode]);

  // The editor measures itself once it is drawn, so the caret is placed a frame after
  // the code is shown.
  const inCode = useCallback(
    (act: (handle: EditorHandle) => void) => {
      choose("code");
      requestAnimationFrame(() => editor.current && act(editor.current));
    },
    [choose],
  );

  const mount = useCallback(
    (handle: EditorHandle) => {
      editor.current = handle;
      onMount({
        ...handle,
        reveal: (offset) => inCode((shown) => shown.reveal(offset)),
        refuseRun: (refusal) => inCode((shown) => shown.refuseRun(refusal)),
      });
    },
    [onMount, inCode],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-background">
      {/* Floating over the corner rather than a row of its own, which the script would
          otherwise give up a line to on every screen. */}
      <div
        role="group"
        aria-label="Script view"
        className="absolute right-3 bottom-3 z-10 flex gap-0.5 rounded-lg border border-border bg-card p-[3px] shadow-lg max-sm:right-4 max-sm:bottom-[calc(16px+env(safe-area-inset-bottom))] max-sm:rounded-xl max-sm:p-1"
      >
        <ModeButton icon={List} label="Steps" selected={mode === "steps"} onClick={() => choose("steps")} testId="script-view-steps" />
        <ModeButton icon={Code} label="Code" selected={mode === "code"} onClick={() => choose("code")} testId="script-view-code" />
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", mode !== "steps" && "hidden")}>
        <Steps
          buffer={buffer}
          fileId={fileId}
          apps={apps}
          readOnly={readOnly}
          active={mode === "steps"}
          origin={stepsOrigin.current}
          onEdit={onUserEdit}
          onShowCode={(offset) => (offset === undefined ? choose("code") : inCode((shown) => shown.reveal(offset)))}
          onContentHeight={(height) => report("steps", height)}
        />
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", mode !== "code" && "hidden")}>
        <Editor
          buffer={buffer}
          onMount={mount}
          onUserEdit={onUserEdit}
          onContentHeight={(height) => report("code", height)}
          onGoToDefinition={onGoToDefinition}
          viewState={viewState}
          readOnly={readOnly}
          phone={phone}
        />
      </div>
    </div>
  );
}

function ModeButton({
  icon: Icon,
  label,
  selected,
  onClick,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  selected: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={selected}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "flex h-[26px] w-[30px] items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:size-11 max-sm:rounded-lg",
        selected ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="size-[15px] max-sm:size-5" />
    </button>
  );
}
