interface Span {
  top: number;
  bottom: number;
}

export interface FollowView {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  // Both in the scrolled content's own coordinates.
  answered: Span;
  waiting?: Span;
}

const MARGIN = 12;

/**
 * Where a canvas following an answered question is scrolled to: down with what the run
 * draws until the answered block is at the top, so nothing drawn since is passed over,
 * and past that only for the next question. Never back up.
 */
export function followTop({ scrollTop, clientHeight, scrollHeight, answered, waiting }: FollowView): number {
  let top = answered.top - MARGIN;
  if (waiting) top = Math.max(top, Math.min(waiting.bottom + MARGIN - clientHeight, waiting.top - MARGIN));
  return Math.max(scrollTop, Math.min(top, scrollHeight - clientHeight));
}

/**
 * Whether the reader scrolled back up. A block that collapses as it settles also moves
 * the offset up, but leaves the canvas at its end.
 */
export function scrolledBack(
  previous: number,
  { scrollTop, clientHeight, scrollHeight }: Pick<FollowView, "scrollTop" | "clientHeight" | "scrollHeight">,
): boolean {
  return scrollTop < previous - 1 && scrollHeight - clientHeight - scrollTop > 1;
}
