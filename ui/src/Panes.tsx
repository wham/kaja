import { CodeXml, LucideIcon, ScrollText, Shapes } from "lucide-react";
import { useCallback, useRef } from "react";
import { cn } from "./cn";
import { LogPlace, movedHeight, movedShares, PaneShares } from "./paneShares";
import { Pane, PANES } from "./scriptView";
import { Splitter } from "./Splitter";
import { usePersistedState } from "./usePersistedState";

const PANE_LABELS: { [pane in Pane]: { label: string; icon: LucideIcon } } = {
  code: { label: "Code", icon: CodeXml },
  canvas: { label: "Canvas", icon: Shapes },
  log: { label: "Log", icon: ScrollText },
};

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
      const [, above, , log] = getComputedStyle(ref.current).gridTemplateRows.split(" ").map(parseFloat);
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
        gridTemplateAreas: [...(panes ? [across("header")] : []), row, ...(under ? [across("seam"), across("log")] : [])]
          .map((areas) => `"${areas.join(" ")}"`)
          .join(" "),
        gridTemplateRows: under ? `auto minmax(0, ${fr(1 - logHeight)}) 1px minmax(0, ${fr(logHeight)})` : panes ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)",
        gridTemplateColumns: on.map((pane) => `minmax(0, ${fr(shares[pane])})`).join(" 1px "),
      }}
    >
      {children}
      {on.slice(1).map((pane, index) => (
        <div key={pane} style={{ gridArea: `split${index + 1}` }}>
          <Splitter orientation="vertical" onResize={(delta) => onResize(on, index, delta)} />
        </div>
      ))}
      {under && (
        <div style={{ gridArea: "seam" }}>
          <Splitter orientation="horizontal" onResize={onResizeLog} />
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
}

export function PaneToggles({ panes, asking, onToggle }: PaneTogglesProps) {
  return (
    <div role="group" aria-label="Views of the script" className="flex shrink-0 items-center gap-1">
      {PANES.map((pane) => {
        const on = panes.includes(pane);
        return (
          <button
            key={pane}
            type="button"
            data-testid={`pane-${pane}`}
            aria-pressed={on}
            onClick={() => onToggle(pane)}
            className={cn(
              "flex h-[26px] items-center gap-1.5 rounded-md border px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "border-border bg-muted text-foreground" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <PaneLabel pane={pane} asking={asking && !on} />
          </button>
        );
      })}
    </div>
  );
}

export function PaneLabel({ pane, asking }: { pane: Pane; asking: boolean }) {
  const { label, icon: Icon } = PANE_LABELS[pane];
  return (
    <>
      <Icon size={14} className="shrink-0" />
      {label}
      {pane === "canvas" && asking && <span data-testid="canvas-badge" className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
    </>
  );
}
