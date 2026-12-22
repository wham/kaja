import { useCallback } from "react";
import { Editor, EditorHandle, EditorViewState, onGoToDefinition } from "./Editor";
import { TextBuffer } from "./textBuffer";

interface ScriptPaneProps {
  buffer: TextBuffer;
  readOnly: boolean;
  phone: boolean;
  onShowCode: (buffer: TextBuffer) => void;
  viewState?: EditorViewState;
  onMount: (handle: EditorHandle) => void;
  onUserEdit: () => void;
  onGoToDefinition: onGoToDefinition;
}

/** A script's code, which whatever asks for a place in it turns on. */
export function ScriptPane({ buffer, onMount, phone, onShowCode, ...editor }: ScriptPaneProps) {
  const mount = useCallback(
    (handle: EditorHandle) => {
      // The editor measures itself once it is drawn, so the caret is placed a frame after
      // the code is shown.
      const inCode = (act: () => void) => {
        onShowCode(buffer);
        requestAnimationFrame(act);
      };
      onMount({
        ...handle,
        reveal: (offset) => inCode(() => handle.reveal(offset)),
        refuseRun: (refusal) => inCode(() => handle.refuseRun(refusal)),
      });
    },
    [onMount, buffer, onShowCode],
  );

  return <Editor buffer={buffer} onMount={mount} phone={phone} {...editor} />;
}
