import { Pane } from "./scriptView";

/** How much of the width each view takes against the others that are on. */
export type PaneShares = { [pane in Pane]: number };

const MIN_PANE_WIDTH = 220;

/** The shares once the seam after `on[index]` has moved, which only its two sides answer for. */
export function movedShares(shares: PaneShares, on: readonly Pane[], index: number, delta: number, width: number): PaneShares {
  const [left, right] = [on[index], on[index + 1]];
  if (width <= 0 || right === undefined) return shares;
  const perPixel = on.reduce((sum, pane) => sum + shares[pane], 0) / width;
  const both = shares[left] + shares[right];
  const least = Math.min(MIN_PANE_WIDTH * perPixel, both / 2);
  const next = Math.min(both - least, Math.max(least, shares[left] + delta * perPixel));
  return { ...shares, [left]: next, [right]: both - next };
}
