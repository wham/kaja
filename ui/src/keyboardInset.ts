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
    document.documentElement.toggleAttribute("data-keyboard", inset > 0);
    if (inset > 0) revealFocused();
  };
  viewport.addEventListener("resize", measure);
  viewport.addEventListener("scroll", measure);
  // A field focused while the keyboard is already up moves no viewport.
  document.addEventListener("focusin", () => revealFocused());
  document.addEventListener("keydown", leaveOnReturn);
  measure();
}

// Room left between a field and the keyboard, so what is under it (a hint, a result) shows too.
const REVEAL_MARGIN = 72;

/**
 * Whether a field whose box is `top` to `bottom` is out of the `height` left above the
 * keyboard, and so has to be scrolled to.
 */
export function hiddenByKeyboard(top: number, bottom: number, height: number): boolean {
  const margin = bottom - top + REVEAL_MARGIN <= height ? REVEAL_MARGIN : 0;
  return top < 0 || bottom > height - margin;
}

function typesText(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) return !["checkbox", "radio", "button", "submit", "range", "file", "color"].includes(element.type);
  return false;
}

let revealing = 0;

// The layout is pinned to what the keyboard leaves (PhoneFrame), which undoes the pan iOS
// makes to show a field, so the field is scrolled to here. The editor scrolls itself.
function revealFocused(): void {
  cancelAnimationFrame(revealing);
  revealing = requestAnimationFrame(() => {
    const viewport = window.visualViewport;
    const focused = document.activeElement;
    if (!viewport || !typesText(focused) || focused.closest(".cm-editor")) return;
    if (window.innerHeight - viewport.height < 100) return;
    const box = focused.getBoundingClientRect();
    const top = viewport.offsetTop;
    if (hiddenByKeyboard(box.top - top, box.bottom - top, viewport.height)) focused.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}

/**
 * Return on a touch keyboard puts it away, since nothing else on a one-line field does:
 * the app shows no bar over the keyboard (keyboard_accessory_ios.m). A field that has
 * its own use for Return has taken the event by the time it gets here.
 */
function leaveOnReturn(event: KeyboardEvent): void {
  if (event.key !== "Enter" || event.defaultPrevented || event.isComposing) return;
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  const target = event.target;
  if (target instanceof HTMLInputElement && typesText(target) && !target.closest(".cm-editor")) target.blur();
}
