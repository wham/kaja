interface CommandRowProps {
  // Room for the sidebar toggle, and the macOS traffic lights before it, when this
  // row is what the window's left corner lands on.
  leftInset: number | string;
  // Back and forward, ahead of the finder that says where they left you.
  history?: React.ReactNode;
  // The finder's trigger; it owns its own popover.
  finder: React.ReactNode;
  // Save and discard for the draft being edited, next to its name.
  fileActions?: React.ReactNode;
  // Where the console draws a script's views and the run they read. They are its to draw
  // because it alone subscribes to the runs, and a call must not repaint the window.
  viewsRef: React.Ref<HTMLDivElement>;
  runRef: React.Ref<HTMLDivElement>;
  // What you do with the current view: Run for a script, the view's own verb for
  // anything else. Each view has at most one, so the row keeps its shape.
  action?: React.ReactNode;
}

const NO_DRAG = { "--wails-draggable": "no-drag" } as React.CSSProperties;

// The one row over the work area: back and forward, finder and save/discard, a script's views, its run and
// the action. The sides share what the middle leaves, so the views stay centred until the
// right side needs more than its half. As it narrows the words go before the buttons do,
// and the finder truncates through all of it.
export function CommandRow({ leftInset, history, finder, fileActions, viewsRef, runRef, action }: CommandRowProps) {
  return (
    <div
      className="group/row @container h-[40px] shrink-0 border-b border-border/70 bg-background"
      style={{ "--wails-draggable": "drag" } as React.CSSProperties}
    >
      <div
        className="grid h-full grid-cols-[minmax(36px,1fr)_auto_minmax(min-content,1fr)] items-center gap-2 @max-[380px]:gap-1 pr-3"
        style={{ paddingLeft: leftInset }}
      >
        <div className="flex min-w-0 items-center gap-1.5 justify-self-start" style={{ ...NO_DRAG, maxWidth: "100%" }}>
          {history}
          {finder}
          {fileActions}
        </div>
        <div ref={viewsRef} className="flex items-center" style={NO_DRAG} />
        <div className="flex items-center gap-2 justify-self-end whitespace-nowrap" style={NO_DRAG}>
          <div ref={runRef} className="flex items-center gap-2 empty:hidden" />
          {action}
        </div>
      </div>
    </div>
  );
}
