import { useCallback, useEffect, useRef, useState } from "react";
import { App } from "./apps";
import { cn } from "./cn";
import { SegmentedControl } from "./components/segmented-control";
import { Editor, EditorHandle, EditorViewState, onGoToDefinition } from "./Editor";
import { opensOnSteps, readSteps } from "./scriptSteps";
import { Steps } from "./Steps";
import { TextBuffer } from "./textBuffer";

type Mode = "steps" | "code";

const HEADER_HEIGHT = 32;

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
    if (modeRef.current === of) reportHeight.current(height + HEADER_HEIGHT);
  }, []);
  useEffect(() => {
    const height = heights.current[mode];
    if (height !== undefined) reportHeight.current(height + HEADER_HEIGHT);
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

  const segment = "h-[20px] px-2.5 py-0 text-xs max-sm:h-[26px] max-sm:min-h-0 max-sm:px-3.5";

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-end px-3 max-sm:h-10" style={phone ? undefined : { height: HEADER_HEIGHT }}>
        <SegmentedControl className="h-[26px] shrink-0 p-[2px] max-sm:h-[32px]" aria-label="Script view">
          <SegmentedControl.Button selected={mode === "steps"} className={segment} onClick={() => choose("steps")} data-testid="script-view-steps">
            Steps
          </SegmentedControl.Button>
          <SegmentedControl.Button selected={mode === "code"} className={segment} onClick={() => choose("code")} data-testid="script-view-code">
            Code
          </SegmentedControl.Button>
        </SegmentedControl>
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
