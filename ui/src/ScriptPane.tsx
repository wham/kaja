import { useCallback } from "react";
import { Editor, EditorHandle, EditorViewState, onGoToDefinition } from "./Editor";
import { showPane } from "./scriptView";
import { TextBuffer } from "./textBuffer";

interface ScriptPaneProps {
  buffer: TextBuffer;
  readOnly: boolean;
  phone: boolean;
  viewState?: EditorViewState;
  onMount: (handle: EditorHandle) => void;
  onUserEdit: () => void;
  onGoToDefinition: onGoToDefinition;
}

/** A script's code, which whatever asks for a place in it turns on. */
export function ScriptPane({ buffer, onMount, phone, ...editor }: ScriptPaneProps) {
  const mount = useCallback(
    (handle: EditorHandle) => {
      // The editor measures itself once it is drawn, so the caret is placed a frame after
      // the code is shown.
      const inCode = (act: () => void) => {
        showPane(buffer, "code", phone);
        requestAnimationFrame(act);
      };
      onMount({
        ...handle,
        reveal: (offset) => inCode(() => handle.reveal(offset)),
        refuseRun: (refusal) => inCode(() => handle.refuseRun(refusal)),
      });
    },
    [onMount, buffer, phone],
  );

  return <Editor buffer={buffer} onMount={mount} phone={phone} {...editor} />;
}
