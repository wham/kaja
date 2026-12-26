import { useState } from "react";

import { cn } from "./cn";

const HIT_AREA = 9;
const OVERLAP = 4;
const BAR = 2;
const KEY_STEP = 16;

interface SplitterProps {
  orientation: "vertical" | "horizontal";
  onResize: (delta: number) => void;
  label: string;
  hitAreaSize?: number;
  // Nothing drawn at rest, for a seam the two sides' tones already show: the line
  // appears only under the pointer and while dragging.
  quiet?: boolean;
}

export function Splitter({ orientation, onResize, label, hitAreaSize, quiet }: SplitterProps) {
  const [isResizing, setIsResizing] = useState(false);
  const isVertical = orientation === "vertical";

  const onMouseDown = (event: React.MouseEvent) => {
    setIsResizing(true);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.document.body.style.cursor = isVertical ? "col-resize" : "row-resize";

    function onMouseMove(e: MouseEvent) {
      onResize(isVertical ? e.movementX : e.movementY);
      e.preventDefault();
    }

    function onMouseUp() {
      setIsResizing(false);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.document.body.style.cursor = "";
    }

    event.preventDefault();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const back = isVertical ? "ArrowLeft" : "ArrowUp";
    const forward = isVertical ? "ArrowRight" : "ArrowDown";
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    onResize(event.key === back ? -KEY_STEP : KEY_STEP);
  };

  const hitArea = hitAreaSize ?? HIT_AREA;

  return (
    <div className={cn("relative shrink-0", !quiet && "bg-border", isVertical ? "h-full w-px" : "h-px w-full")}>
      <div
        role="separator"
        aria-orientation={isVertical ? "vertical" : "horizontal"}
        aria-label={label}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className={cn("group absolute z-[2] outline-none", isVertical ? "top-0 h-full cursor-col-resize" : "left-0 w-full cursor-row-resize")}
        style={isVertical ? { width: hitArea, left: -OVERLAP } : { height: hitArea, top: -OVERLAP }}
        onMouseDown={onMouseDown}
      >
        <div
          className={cn(
            "absolute bg-[#257de0] transition-opacity delay-100 duration-[120ms]",
            isVertical ? "top-0 h-full" : "left-0 w-full",
            isResizing ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
          )}
          style={isVertical ? { left: OVERLAP - 1, width: BAR } : { top: OVERLAP - 1, height: BAR }}
        />
      </div>
    </div>
  );
}
