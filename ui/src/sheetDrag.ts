import { useCallback, useEffect, useRef } from "react";
import { PHONE_QUERY } from "./phone";

// How far down a sheet is pulled, or how fast, before letting go puts it away.
const DISMISS_DISTANCE = 80;
const DISMISS_VELOCITY = 0.5;
const AXIS_SLOP = 8;

/**
 * Whether letting go of a sheet pulled `distance` px down at `velocity` px/ms puts it
 * away. A flick does however little it travelled.
 */
export function sheetDismisses(distance: number, velocity: number): boolean {
  return distance > 0 && (distance >= DISMISS_DISTANCE || velocity >= DISMISS_VELOCITY);
}

function scrolledParent(from: EventTarget | null, sheet: HTMLElement): boolean {
  for (let node = from instanceof Element ? from : null; node && node !== sheet.parentElement; node = node.parentElement) {
    if (node.scrollTop > 0) return true;
  }
  return false;
}

/**
 * A phone's sheet follows a finger pulling it down and is put away when let go far
 * enough. The pull starts anywhere that isn't scrolled, so a list in the sheet scrolls
 * back to its top first.
 */
export function useSheetDrag<T extends HTMLElement>(onDismiss: () => void): React.RefCallback<T> {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const cleanupRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => cleanupRef.current?.(), []);

  return useCallback((sheet: T | null) => {
    cleanupRef.current?.();
    cleanupRef.current = undefined;
    if (!sheet) return;
    let track: { startX: number; startY: number; lastY: number; lastTime: number; velocity: number; pulling: boolean } | undefined;

    const start = (event: TouchEvent) => {
      track = undefined;
      if (event.touches.length !== 1 || !window.matchMedia(PHONE_QUERY).matches) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select"))) return;
      if (scrolledParent(target, sheet)) return;
      const touch = event.touches[0];
      track = { startX: touch.clientX, startY: touch.clientY, lastY: touch.clientY, lastTime: event.timeStamp, velocity: 0, pulling: false };
    };
    const move = (event: TouchEvent) => {
      if (!track) return;
      const touch = event.touches[0];
      const dx = touch.clientX - track.startX;
      const dy = touch.clientY - track.startY;
      if (!track.pulling) {
        if (Math.abs(dx) < AXIS_SLOP && Math.abs(dy) < AXIS_SLOP) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
          track = undefined;
          return;
        }
        track.pulling = true;
        sheet.style.transition = "none";
      }
      event.preventDefault();
      const elapsed = event.timeStamp - track.lastTime;
      if (elapsed > 0) track.velocity = (touch.clientY - track.lastY) / elapsed;
      track.lastY = touch.clientY;
      track.lastTime = event.timeStamp;
      sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
    };
    const end = () => {
      const ended = track;
      track = undefined;
      if (!ended?.pulling) return;
      sheet.style.transition = "";
      if (sheetDismisses(ended.lastY - ended.startY, ended.velocity)) {
        sheet.style.transform = "translateY(100%)";
        dismissRef.current();
        return;
      }
      sheet.style.transform = "";
    };

    sheet.addEventListener("touchstart", start, { passive: true });
    // Not passive: a pull that has been read as one must not also scroll what is under it.
    sheet.addEventListener("touchmove", move, { passive: false });
    sheet.addEventListener("touchend", end);
    sheet.addEventListener("touchcancel", end);
    cleanupRef.current = () => {
      sheet.removeEventListener("touchstart", start);
      sheet.removeEventListener("touchmove", move);
      sheet.removeEventListener("touchend", end);
      sheet.removeEventListener("touchcancel", end);
    };
  }, []);
}

/** The handle that says a sheet can be pulled. Drawn under 640px only. */
export const SHEET_GRABBER = "sm:hidden mx-auto mt-2 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-muted-foreground/40";
