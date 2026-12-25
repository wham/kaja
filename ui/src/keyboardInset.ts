/**
 * How much of the bottom of the layout the on-screen keyboard is covering, as
 * `--keyboard-inset` on the root, and how far the page was panned up for it, as
 * `--keyboard-pan`. iOS lays the keyboard over the page rather than resizing it, and
 * pans even where the field was in view, so what is fixed to an edge has to read these.
 */
export function watchKeyboardInset(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const measure = () => {
    // A pinch moves the same viewport, and nothing should be laid out to follow that.
    const pinched = Math.abs(viewport.scale - 1) > 0.01;
    const pan = pinched ? 0 : Math.max(0, Math.round(viewport.offsetTop));
    const inset = pinched ? 0 : Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
    document.documentElement.style.setProperty("--keyboard-pan", `${pan}px`);
    document.documentElement.style.setProperty("--keyboard-inset", `${inset}px`);
  };
  viewport.addEventListener("resize", measure);
  viewport.addEventListener("scroll", measure);
  measure();
}
