import { TextAlignStart } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "./cn";
import { SegmentedControl } from "./components/segmented-control";
import { consoles } from "./consoles";
import { snapDrawer } from "./phone";
import { opensOnSteps } from "./scriptSteps";
import { chooseScriptMode, useScriptMode } from "./scriptView";
import { useScriptReading } from "./Steps";
import { TextBuffer } from "./textBuffer";

// How far in from the left edge a swipe has to start to open the drawer.
const EDGE = 24;
// How far a touch travels before it is read as a swipe or a scroll.
const AXIS_SLOP = 8;
// A finger held still this long before letting go is not a flick.
const FLICK_WINDOW_MS = 100;

interface DrawerTrack {
  startX: number;
  startY: number;
  from: number;
  width: number;
  horizontal: boolean;
  progress: number;
  lastX: number;
  lastTime: number;
  velocity: number;
}

const SEGMENT = "h-[26px] flex-1 justify-center px-2.5 py-0 text-xs max-sm:min-h-0";

/** What the console is handed on a phone: the one gesture it asks the frame for. */
export interface PhoneConsole {
  // Full screen on a phone is leaving the code for the run.
  onShowRun: () => void;
  // The run's calls are over its output, and their way back stands where the switch was.
  onCovered: (covered: boolean) => void;
}

export interface PhoneScript {
  fileId: string;
  buffer: TextBuffer;
}

interface PhoneFrameProps {
  // Where you are, the header's label.
  location: React.ReactNode;
  // The sidebar, which a phone draws under the page rather than beside it.
  drawer: React.ReactNode;
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  // Run for a script, the view's own verb for anything else.
  action?: React.ReactNode;
  // The nearest script in the view stack, whose editor stays mounted in the code pane.
  script?: PhoneScript;
  // Set while that script is the view on screen: its code and its run are the body.
  onScript: boolean;
  // What is said over the script whichever half of it is showing.
  notice?: React.ReactNode;
  // The mounted editors, whichever view is current; they live in the code pane.
  editor: React.ReactNode;
  console: (phone: PhoneConsole) => React.ReactNode;
  // Every other view's body.
  children: React.ReactNode;
}

/**
 * The window under 640px: the sidebar as a drawer under the page, and a page that is
 * the sidebar toggle, where you are and the action, the view under them, and on a script, its steps and its code as the two halves of one switch. The page slides right to show
 * the drawer, from the toggle or from a swipe at the left edge, and follows the
 * finger while it does.
 */
export function PhoneFrame({
  location,
  drawer,
  drawerOpen,
  onDrawerOpenChange,
  action,
  script,
  onScript,
  notice,
  editor,
  console: renderConsole,
  children,
}: PhoneFrameProps) {
  const fileId = script?.fileId;
  const buffer = script?.buffer;
  const code = useScriptMode(buffer) === "code";
  const [reading] = useScriptReading(buffer);
  // A script with no steps worth reading has its output on the other half.
  const stepped = opensOnSteps(reading?.steps);

  const showRun = useCallback(() => buffer && chooseScriptMode(buffer, "steps"), [buffer]);

  // A file with runs opens on them. One without opens on whichever half says more.
  useLayoutEffect(() => {
    if (fileId !== undefined && consoles.file(fileId).groups.length > 0) showRun();
  }, [fileId, showRun]);

  useSyncExternalStore(
    useCallback((notify: () => void) => (fileId === undefined ? () => {} : consoles.subscribeFile(fileId, notify)), [fileId]),
    useCallback(() => consoles.fileVersion(fileId), [fileId]),
  );
  const file = consoles.file(fileId);

  // A run starting is a request to watch it. Only a live one: the runs a file kept
  // from last time arrive settled.
  const newest = file.groups.at(-1);
  const newestRunId = newest?.run.id;
  const newestRunning = newest?.running === true;
  useLayoutEffect(() => {
    if (newestRunId !== undefined && newestRunning) showRun();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestRunId]);

  // Being asked back to a question is a request to see the run.
  const revealSeq = file.revealed?.seq;
  const seenReveal = useRef({ fileId, seq: revealSeq });
  useLayoutEffect(() => {
    const fresh = seenReveal.current.fileId === fileId && seenReveal.current.seq !== revealSeq;
    seenReveal.current = { fileId, seq: revealSeq };
    if (fresh) showRun();
  }, [fileId, revealSeq, showRun]);

  const [covered, setCovered] = useState(false);
  const phone = useMemo<PhoneConsole>(() => ({ onShowRun: showRun, onCovered: setCovered }), [showRun]);

  // The app gives the keyboard no bar of its own (keyboard_accessory_ios.m), so while
  // the script has it the header's action is the way to put it away. A value edited
  // in the code is left out, since it brings a bar with its own Done.
  const editorRef = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const host = editorRef.current;
    if (!host) return;
    const typesIn = (element: EventTarget | null) =>
      element instanceof HTMLElement &&
      host.contains(element) &&
      (element.isContentEditable || ((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && !element.closest(".cm-editor")));
    const onFocusIn = (event: FocusEvent) => setTyping(typesIn(event.target));
    const onFocusOut = (event: FocusEvent) => setTyping(typesIn(event.relatedTarget));
    host.addEventListener("focusin", onFocusIn);
    host.addEventListener("focusout", onFocusOut);
    return () => {
      host.removeEventListener("focusin", onFocusIn);
      host.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  const doneTyping = typing && onScript && code;

  const rootRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(drawerOpen);
  openRef.current = drawerOpen;
  const onDrawerOpenChangeRef = useRef(onDrawerOpenChange);
  onDrawerOpenChangeRef.current = onDrawerOpenChange;

  // The drawer's place is a CSS variable rather than state, because a drag writes it
  // on every touchmove and a render per frame would repaint the run under it.
  useLayoutEffect(() => {
    rootRef.current?.style.setProperty("--drawer-progress", drawerOpen ? "1" : "0");
  }, [drawerOpen]);
  // A drawer that opens with the page (a reload made from inside it) is in place on the
  // first style pass, or it slides in over the page it covers: a child's layout effect
  // measuring the page settles the styles before the effect above has written it.
  const [initialProgress] = useState(drawerOpen ? "1" : "0");

  useLayoutEffect(() => {
    if (drawerOpen) {
      if (!drawerRef.current?.contains(document.activeElement)) drawerRef.current?.focus({ preventScroll: true });
      return;
    }
    // A drawer going inert takes the focus with it, so it comes back to what opened it.
    const active = document.activeElement;
    if (active === null || active === document.body || drawerRef.current?.contains(active)) triggerRef.current?.focus({ preventScroll: true });
  }, [drawerOpen]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let track: DrawerTrack | undefined;
    const place = (progress: number) => root.style.setProperty("--drawer-progress", String(progress));

    const start = (event: TouchEvent) => {
      track = undefined;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      const open = openRef.current;
      // A swipe from the edge of an editor holding the keyboard is a selection, not a gesture.
      if (!open && (touch.clientX > EDGE || document.activeElement?.closest(".cm-editor"))) return;
      const width = drawerRef.current?.offsetWidth ?? 0;
      if (width === 0) return;
      const from = open ? 1 : 0;
      track = {
        startX: touch.clientX,
        startY: touch.clientY,
        from,
        width,
        horizontal: false,
        progress: from,
        lastX: touch.clientX,
        lastTime: event.timeStamp,
        velocity: 0,
      };
    };

    const move = (event: TouchEvent) => {
      if (!track) return;
      const touch = event.touches[0];
      const dx = touch.clientX - track.startX;
      const dy = touch.clientY - track.startY;
      if (!track.horizontal) {
        if (Math.abs(dx) < AXIS_SLOP && Math.abs(dy) < AXIS_SLOP) return;
        if (Math.abs(dy) >= Math.abs(dx)) {
          track = undefined;
          return;
        }
        track.horizontal = true;
        root.dataset.dragging = "";
      }
      event.preventDefault();
      const elapsed = event.timeStamp - track.lastTime;
      if (elapsed > 0) track.velocity = (touch.clientX - track.lastX) / elapsed;
      track.lastX = touch.clientX;
      track.lastTime = event.timeStamp;
      track.progress = Math.min(1, Math.max(0, track.from + dx / track.width));
      place(track.progress);
    };

    const end = (event: TouchEvent) => {
      const ended = track;
      track = undefined;
      if (!ended?.horizontal) return;
      delete root.dataset.dragging;
      const velocity = event.timeStamp - ended.lastTime > FLICK_WINDOW_MS ? 0 : ended.velocity;
      const open = snapDrawer(ended.progress, velocity);
      place(open ? 1 : 0);
      if (open !== openRef.current) onDrawerOpenChangeRef.current(open);
    };

    const cancel = () => {
      if (track?.horizontal) {
        delete root.dataset.dragging;
        place(openRef.current ? 1 : 0);
      }
      track = undefined;
    };

    root.addEventListener("touchstart", start, { passive: true });
    // Not passive: a swipe that has been read as one has to stop the page scrolling under it.
    root.addEventListener("touchmove", move, { passive: false });
    root.addEventListener("touchend", end);
    root.addEventListener("touchcancel", cancel);
    return () => {
      root.removeEventListener("touchstart", start);
      root.removeEventListener("touchmove", move);
      root.removeEventListener("touchend", end);
      root.removeEventListener("touchcancel", cancel);
    };
  }, []);

  const slide = "transition-[transform,border-radius,opacity] duration-300 ease-out group-data-[dragging]/frame:transition-none";

  return (
    <div
      ref={rootRef}
      className="group/frame fixed inset-0 overflow-hidden bg-chrome text-foreground"
      style={{ overscrollBehavior: "contain", "--drawer-width": "min(86vw, 360px)", "--drawer-progress": initialProgress } as React.CSSProperties}
    >
      <nav
        ref={drawerRef}
        id="phone-drawer"
        aria-label="Sidebar"
        tabIndex={-1}
        inert={!drawerOpen}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented) onDrawerOpenChange(false);
        }}
        className={cn("absolute inset-y-0 left-0 flex flex-col bg-chrome outline-none", slide)}
        style={{
          width: "var(--drawer-width)",
          paddingTop: "env(safe-area-inset-top)",
          transform: "translateX(calc((var(--drawer-progress) - 1) * var(--drawer-width) * 0.3))",
        }}
      >
        {drawer}
      </nav>
      <div
        inert={drawerOpen}
        className={cn("absolute inset-0 flex flex-col overflow-hidden bg-background shadow-[0_0_24px_rgba(0,0,0,0.25)]", slide)}
        style={{
          transform: "translateX(calc(var(--drawer-progress) * var(--drawer-width)))",
          borderRadius: "calc(var(--drawer-progress) * 16px) 0 0 calc(var(--drawer-progress) * 16px)",
          // Faded into the chrome rather than dimmed with black, which a dark page doesn't show.
          opacity: "calc(1 - var(--drawer-progress) * 0.6)",
        }}
      >
        <div className="shrink-0 border-b border-border bg-chrome" style={{ paddingTop: "env(safe-area-inset-top)" }}>
          <div className="flex h-[60px] items-center gap-2 px-3">
            <button
              ref={triggerRef}
              type="button"
              aria-label="Show sidebar"
              aria-expanded={drawerOpen}
              aria-controls="phone-drawer"
              onClick={() => onDrawerOpenChange(true)}
              className="flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground outline-none active:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <TextAlignStart size={22} />
            </button>
            {location}
            {/* Keeps the label centred when there is no action to balance the toggle. */}
            {doneTyping ? (
              <button
                type="button"
                data-testid="phone-done-typing"
                // Keeps the focus where it is until the click, which is what puts it away.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  (document.activeElement as HTMLElement | null)?.blur();
                  setTyping(false);
                }}
                className="flex h-[36px] shrink-0 items-center rounded-md border border-border bg-secondary px-4 text-sm font-medium text-secondary-foreground outline-none active:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                Done
              </button>
            ) : (
              (action ?? <div className="size-11 shrink-0" />)
            )}
          </div>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          {onScript && notice}
          {onScript && (code || !covered) && (
            <div className="flex h-[44px] shrink-0 items-center px-3">
              <SegmentedControl className="flex h-[32px] w-full p-[2px]" aria-label="Script view">
                <SegmentedControl.Button selected={!code} className={cn(SEGMENT, "gap-1.5")} onClick={showRun} data-testid="phone-steps">
                  {stepped ? "Steps" : "Output"}
                  {/* A run parked on a question the code's side of the switch can't show. */}
                  {code && file.selectedGroup?.awaiting !== undefined && <span data-testid="steps-badge" className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
                </SegmentedControl.Button>
                <SegmentedControl.Button
                  selected={code}
                  className={SEGMENT}
                  onClick={() => buffer && chooseScriptMode(buffer, "code")}
                  data-testid="phone-code"
                >
                  Code
                </SegmentedControl.Button>
              </SegmentedControl>
            </div>
          )}
          {onScript && (
            <div
              data-testid="phone-run"
              className={cn("flex min-h-0 flex-1 flex-col", code && "hidden")}
              style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
            >
              {renderConsole(phone)}
            </div>
          )}
          {/* Always in the document, because an editor unmounted is an editor disposed, and
              it is the one the window's view cache is holding. */}
          <div ref={editorRef} className={cn("flex min-h-0 flex-1 flex-col", !(onScript && code) && "hidden")}>
            {editor}
          </div>
          <div className={cn("flex min-h-0 flex-1 flex-col", onScript && "hidden")} style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
            {children}
          </div>
        </div>
      </div>
      {/* The page left showing beside the sidebar is faded, and a tap on it is the way back. */}
      <button
        type="button"
        aria-label="Hide sidebar"
        inert={!drawerOpen}
        onClick={() => onDrawerOpenChange(false)}
        className={cn("absolute inset-0", slide, !drawerOpen && "pointer-events-none")}
        style={{
          transform: "translateX(calc(var(--drawer-progress) * var(--drawer-width)))",
          borderRadius: "calc(var(--drawer-progress) * 16px) 0 0 calc(var(--drawer-progress) * 16px)",
        }}
      />
    </div>
  );
}
