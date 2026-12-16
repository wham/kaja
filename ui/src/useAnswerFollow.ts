import { RefObject, useLayoutEffect, useRef } from "react";
import { followTop, scrolledBack } from "./canvasFollow";

/**
 * Scrolls a run's output with what comes after an answer, until the answered block is
 * at the top or the reader scrolls back. `lastItemId` is where the output ends, for a
 * page that already has the rest of the script on it.
 */
export function useAnswerFollow({
  scroller,
  followRef,
  running,
  waitingId,
  lastItemId,
}: {
  scroller: RefObject<HTMLElement | null>;
  followRef: RefObject<string | undefined>;
  running: boolean;
  waitingId: string | undefined;
  lastItemId?: string;
}): () => void {
  const lastTop = useRef(0);
  const noticeScroll = () => {
    const element = scroller.current;
    if (!element) return;
    if (scrolledBack(lastTop.current, element)) followRef.current = undefined;
    lastTop.current = element.scrollTop;
  };
  // On every render: a block fills in without anything being added to the run.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || followRef.current === undefined) return;
    // The reader's own scroll may not have been reported yet, and it outranks this one.
    noticeScroll();
    const span = (itemId: string | undefined) => {
      const target = itemId === undefined ? null : element.querySelector(`[data-item="${CSS.escape(itemId)}"]`);
      if (!target) return undefined;
      const origin = element.getBoundingClientRect().top - element.scrollTop;
      const rect = target.getBoundingClientRect();
      return { top: rect.top - origin, bottom: rect.bottom - origin };
    };
    const answered = span(followRef.current);
    if (!answered) return;
    const { scrollTop, clientHeight } = element;
    const end = span(lastItemId)?.bottom;
    const scrollHeight = end === undefined ? element.scrollHeight : Math.min(element.scrollHeight, end + 24);
    const top = followTop({ scrollTop, clientHeight, scrollHeight, answered, waiting: span(waitingId) });
    if (top !== scrollTop) element.scrollTop = top;
    lastTop.current = element.scrollTop;
    if (!running) followRef.current = undefined;
  });
  return noticeScroll;
}
