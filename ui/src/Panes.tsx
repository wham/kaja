import { Maximize2, PanelBottom, PanelRight } from "lucide-react";
import { useCallback, useRef } from "react";
import { cn } from "./cn";
import { IconButton } from "./components/icon-button";
import { LogPlace, movedHeight, movedShares, PaneShares } from "./paneShares";
import { Pane, PANES } from "./scriptView";
import { Splitter } from "./Splitter";
import { usePersistedState } from "./usePersistedState";

const PANE_LABELS: { [pane in Pane]: string } = { code: "Code", canvas: "Canvas", log: "Log" };

const EVEN: PaneShares = { code: 1, canvas: 1, log: 1 };
const LOG_HEIGHT = 0.4;

// Tracks whose fr add up to less than one leave the rest of the room empty.
const fr = (share: number) => `${share * 100}fr`;

/** Whether there is a view for the log to stand beside or under, and so a place to pick. */
export function logHasPlace(panes: readonly Pane[]): boolean {
  return panes.length > 1 && panes.includes("log");
}

interface PaneGridProps {
  // Absent where the view is no script, and the one body has the whole room.
  panes?: readonly Pane[];
  logPlace: LogPlace;
  fullScreen: boolean;
  children: React.ReactNode;
}

/**
 * The room a script's views share. Each child takes its place by grid area, so a view
 * going on or off, or the whole taking the window, moves nothing in the document and the
 * editors in it stay mounted.
 */
export function PaneGrid({ panes, logPlace, fullScreen, children }: PaneGridProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [stored, setShares] = usePersistedState<Partial<PaneShares>>("paneShares", EVEN);
  const [logHeight, setLogHeight] = usePersistedState("logHeight", LOG_HEIGHT);
  const shares = { ...EVEN, ...stored };
  const onResize = useCallback(
    (on: readonly Pane[], index: number, delta: number) =>
      setShares((current) => movedShares({ ...EVEN, ...current }, on, index, delta, ref.current?.clientWidth ?? 0)),
    [setShares],
  );
  const onResizeLog = useCallback(
    (delta: number) => {
      if (!ref.current) return;
      const [above, , log] = getComputedStyle(ref.current).gridTemplateRows.split(" ").map(parseFloat);
      setLogHeight((current) => movedHeight(current, delta, above + log));
    },
    [setLogHeight],
  );

  const under = panes !== undefined && logPlace === "bottom" && logHasPlace(panes);
  const on = under ? panes.filter((pane) => pane !== "log") : (panes ?? ["code"]);
  const row = on.flatMap((pane, index) => (index === 0 ? [pane] : [`split${index}`, pane]));
  const across = (area: string) => row.map(() => area);
  return (
    <div
      ref={ref}
      data-testid={fullScreen ? "console-fullscreen-view" : undefined}
      className={cn("grid min-h-0 flex-1 bg-background", fullScreen && "fixed inset-0 z-50")}
      style={{
        gridTemplateAreas: [...(fullScreen ? [across("header")] : []), row, ...(under ? [across("seam"), across("log")] : [])]
          .map((areas) => `"${areas.join(" ")}"`)
          .join(" "),
        gridTemplateRows: under ? `minmax(0, ${fr(1 - logHeight)}) 1px minmax(0, ${fr(logHeight)})` : fullScreen ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)",
        gridTemplateColumns: on.map((pane) => `minmax(0, ${fr(shares[pane])})`).join(" 1px "),
      }}
    >
      {children}
      {on.slice(1).map((pane, index) => (
        <div key={pane} style={{ gridArea: `split${index + 1}` }}>
          <Splitter
            orientation="vertical"
            label={`Resize ${PANE_LABELS[on[index]]} and ${PANE_LABELS[pane]}`}
            onResize={(delta) => onResize(on, index, delta)}
          />
        </div>
      ))}
      {under && (
        <div style={{ gridArea: "seam" }}>
          <Splitter orientation="horizontal" label="Resize the log" onResize={onResizeLog} />
        </div>
      )}
    </div>
  );
}

interface PaneTogglesProps {
  panes: readonly Pane[];
  // A question nobody can see while the canvas is off.
  asking: boolean;
  onToggle: (pane: Pane) => void;
  onFullScreen: () => void;
  logPlace: LogPlace;
  onLogPlace?: (place: LogPlace) => void;
}

const HALF =
  "@max-[540px]:hidden h-auto w-6 rounded-l-none rounded-r-[5px] border-0 border-l text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3";

export function PaneToggles({ panes, asking, onToggle, onFullScreen, logPlace, onLogPlace }: PaneTogglesProps) {
  const placed = logHasPlace(panes);
  return (
    <div role="group" aria-label="Views of the script" className="flex shrink-0 items-center gap-1">
      {PANES.map((pane) => {
        const on = panes.includes(pane);
        return (
          <div key={pane} className={cn("flex h-[26px] items-stretch rounded-md border", on ? "border-border bg-muted" : "border-transparent")}>
            <button
              type="button"
              data-testid={`pane-${pane}`}
              aria-pressed={on}
              onClick={() => onToggle(pane)}
              className={cn(
                "flex items-center gap-1.5 rounded-[5px] px-2.5 text-xs outline-none @max-[380px]:px-1.5 focus-visible:ring-2 focus-visible:ring-ring",
                (pane === "canvas" || (pane === "log" && placed)) && "rounded-r-none",
                on ? "text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <PaneLabel pane={pane} asking={asking && !on} />
            </button>
            {pane === "canvas" && (
              <IconButton
                icon={Maximize2}
                aria-label="Full screen canvas"
                variant="ghost"
                size="sm"
                data-testid="console-fullscreen"
                onClick={onFullScreen}
                className={cn(HALF, on ? "border-border" : "border-transparent")}
              />
            )}
            {pane === "log" && placed && (
              <IconButton
                icon={logPlace === "bottom" ? PanelBottom : PanelRight}
                aria-label={logPlace === "bottom" ? "Move the log to the right" : "Move the log to the bottom"}
                variant="ghost"
                size="sm"
                data-testid="console-log-place"
                onClick={() => onLogPlace?.(logPlace === "bottom" ? "right" : "bottom")}
                className={cn(HALF, "border-border")}
              />
            )}
          </div>
        );
      })}
      {/* The room the log's half takes, so a view going on or off moves no button. */}
      {!placed && <span className="w-5 @max-[540px]:hidden" />}
    </div>
  );
}

export function PaneLabel({ pane, asking }: { pane: Pane; asking: boolean }) {
  return (
    <>
      {PANE_LABELS[pane]}
      {pane === "canvas" && asking && <span data-testid="canvas-badge" className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
    </>
  );
}
