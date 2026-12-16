import { Code, List, LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { cn } from "./cn";
import { Editor, EditorHandle, EditorViewState, onGoToDefinition } from "./Editor";
import { chooseScriptMode, ScriptMode, useScriptMode } from "./scriptView";
import { TextBuffer } from "./textBuffer";

interface ScriptPaneProps {
  buffer: TextBuffer;
  readOnly: boolean;
  phone: boolean;
  viewState?: EditorViewState;
  onMount: (handle: EditorHandle) => void;
  onUserEdit: () => void;
  onContentHeight: (height: number) => void;
  onGoToDefinition: onGoToDefinition;
}

/**
 * A script's code. The window hides it while the steps are read rather than dropping it,
 * since it is what holds the undo history and what a refused run takes the caret into.
 */
export function ScriptPane({ buffer, readOnly, phone, viewState, onMount, onUserEdit, onContentHeight, onGoToDefinition }: ScriptPaneProps) {
  const mode = useScriptMode(buffer);

  // A hidden editor measures nothing worth keeping, so a height counts once it is drawn.
  const height = useRef<number | undefined>(undefined);
  const shown = useRef(mode === "code");
  shown.current = mode === "code";
  const reportHeight = useRef(onContentHeight);
  reportHeight.current = onContentHeight;
  const report = useCallback((next: number) => {
    height.current = next;
    if (shown.current) reportHeight.current(next);
  }, []);
  useEffect(() => {
    if (mode === "code" && height.current !== undefined) reportHeight.current(height.current);
  }, [mode]);

  const mount = useCallback(
    (handle: EditorHandle) => {
      // The editor measures itself once it is drawn, so the caret is placed a frame after
      // the code is shown.
      const inCode = (act: () => void) => {
        chooseScriptMode(buffer, "code");
        requestAnimationFrame(act);
      };
      onMount({
        ...handle,
        reveal: (offset) => inCode(() => handle.reveal(offset)),
        refuseRun: (refusal) => inCode(() => handle.refuseRun(refusal)),
      });
    },
    [onMount, buffer],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-background">
      {!phone && <ScriptViewSwitch buffer={buffer} mode="code" />}
      <Editor
        buffer={buffer}
        onMount={mount}
        onUserEdit={onUserEdit}
        onContentHeight={report}
        onGoToDefinition={onGoToDefinition}
        viewState={viewState}
        readOnly={readOnly}
        phone={phone}
      />
    </div>
  );
}

/**
 * Steps or Code, floating over the corner of whichever of them is on screen rather than
 * a row of its own, which the script would otherwise give up a line to.
 */
export function ScriptViewSwitch({ buffer, mode, className }: { buffer: TextBuffer; mode: ScriptMode; className?: string }) {
  return (
    <div
      role="group"
      aria-label="Script view"
      className={cn("absolute bottom-3 right-3 z-10 flex gap-0.5 rounded-lg border border-border bg-card p-[3px] shadow-lg", className)}
    >
      <ModeButton icon={List} label="Steps" selected={mode === "steps"} onClick={() => chooseScriptMode(buffer, "steps")} testId="script-view-steps" />
      <ModeButton icon={Code} label="Code" selected={mode === "code"} onClick={() => chooseScriptMode(buffer, "code")} testId="script-view-code" />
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
        "flex h-[26px] w-[30px] items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon size={15} />
    </button>
  );
}
