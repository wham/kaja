import { CodeXml, LucideIcon, ScrollText, Shapes } from "lucide-react";
import { useCallback, useRef } from "react";
import { cn } from "./cn";
import { movedShares, PaneShares } from "./paneShares";
import { Pane, PANES } from "./scriptView";
import { Splitter } from "./Splitter";
import { usePersistedState } from "./usePersistedState";

const PANE_LABELS: { [pane in Pane]: { label: string; icon: LucideIcon } } = {
  code: { label: "Code", icon: CodeXml },
  canvas: { label: "Canvas", icon: Shapes },
  log: { label: "Log", icon: ScrollText },
};

const EVEN: PaneShares = { code: 1, canvas: 1, log: 1 };

interface PaneGridProps {
  // Absent where the view is no script, and the one body has the whole room.
  panes?: readonly Pane[];
  fullScreen: boolean;
  children: React.ReactNode;
}

/**
 * The room a script's views share. Each child takes its place by grid area, so a view
 * going on or off, or the whole taking the window, moves nothing in the document and the
 * editors in it stay mounted.
 */
export function PaneGrid({ panes, fullScreen, children }: PaneGridProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [stored, setShares] = usePersistedState<Partial<PaneShares>>("paneShares", EVEN);
  const shares = { ...EVEN, ...stored };
  const onResize = useCallback(
    (on: readonly Pane[], index: number, delta: number) =>
      setShares((current) => movedShares({ ...EVEN, ...current }, on, index, delta, ref.current?.clientWidth ?? 0)),
    [setShares],
  );

  const on = panes ?? ["code"];
  const row = on.flatMap((pane, index) => (index === 0 ? [pane] : [`split${index}`, pane]));
  return (
    <div
      ref={ref}
      data-testid={fullScreen ? "console-fullscreen-view" : undefined}
      className={cn("grid min-h-0 flex-1 bg-background", fullScreen && "fixed inset-0 z-50")}
      style={{
        gridTemplateAreas: [...(panes ? [row.map(() => "header")] : []), row].map((areas) => `"${areas.join(" ")}"`).join(" "),
        gridTemplateRows: panes ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)",
        gridTemplateColumns: on.map((pane) => `minmax(0, ${shares[pane]}fr)`).join(" 1px "),
      }}
    >
      {children}
      {on.slice(1).map((pane, index) => (
        <div key={pane} style={{ gridArea: `split${index + 1}` }}>
          <Splitter orientation="vertical" onResize={(delta) => onResize(on, index, delta)} />
        </div>
      ))}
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
