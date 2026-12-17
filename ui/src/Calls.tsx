import { Check, ChevronDown, ChevronLeft, ChevronRight, Logs } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "./cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/dropdown-menu";
import { callLabel } from "./kaja";
import { RunLog, RunLogProps } from "./RunLog";
import { callsLabel, LogFloor, RunGroup } from "./runs";
import { Stats } from "./Stats";
import { formatMs } from "./statsChart";

interface CallsProps extends Omit<RunLogProps, "opened" | "onOpenedChange"> {
  // Set while the calls cover the output, naming what is under them.
  back?: { label: string; onBack: () => void };
  statsOpen: boolean;
  onStats: (open: boolean) => void;
  onLogFloorChange: (floor: LogFloor) => void;
}

/** Every call a run made: what they add up to, the log of them, and the one picked in it. */
export function Calls({ back, statsOpen, onStats, onLogFloorChange, ...log }: CallsProps) {
  const { group, printed, logFloor, sole, selectedItem } = log;
  const [opened, setOpened] = useState(false);
  const several = group.calls.length > 1;

  return (
    <div data-testid="console-calls" className="flex min-h-0 flex-1 flex-col bg-background">
      {back && (
        <button
          type="button"
          data-testid="console-calls-back"
          onClick={back.onBack}
          className={cn(
            "flex h-8 shrink-0 items-center gap-1 border-b border-border pr-3 pl-2 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            "max-sm:h-12 max-sm:gap-0.5 max-sm:pr-4 max-sm:pl-1 max-sm:text-[17px] max-sm:active:bg-accent/60",
            // A call walked into on a phone has a way back of its own.
            opened && !sole && "max-sm:hidden",
          )}
        >
          <ChevronLeft className="size-4 shrink-0 max-sm:size-6" />
          <span className="shrink-0">{back.label}</span>
          <span className={cn("ml-auto min-w-0 truncate pl-3 text-foreground max-sm:text-[15px]", !sole && "sm:hidden")}>
            {sole && selectedItem?.call ? <span className="font-mono text-[13px]">{callLabel(selectedItem.call)}</span> : callsLabel(group)}
          </span>
        </button>
      )}
      {(several || printed.lines > 0) && (
        <div className={cn("flex shrink-0 items-center gap-2 border-b border-border pr-2", opened && !sole && "max-sm:hidden")}>
          {several && <StatsToggle group={group} open={statsOpen} onToggle={() => onStats(!statsOpen)} />}
          {printed.lines > 0 && (
            <div className="ml-auto flex h-9 shrink-0 items-center">
              <LogFloorSelect floor={logFloor} lines={printed.lines} errors={printed.errors} onChange={onLogFloorChange} />
            </div>
          )}
        </div>
      )}
      {several && statsOpen && (
        <div
          data-testid="console-stats"
          // A perf test is run for its numbers; any other run keeps most of the room for its calls.
          className={cn("flex shrink-0 flex-col border-b border-border", group.run.perf ? "max-h-[70%]" : "max-h-[40%]", opened && !sole && "max-sm:hidden")}
        >
          <Stats group={group} />
        </div>
      )}
      <RunLog {...log} opened={opened} onOpenedChange={setOpened} />
    </div>
  );
}

function StatsToggle({ group, open, onToggle }: { group: RunGroup; open: boolean; onToggle: () => void }) {
  const { version } = group.metrics;
  const median = useMemo(
    () => (open ? undefined : group.metrics.view(1, 1, group.run.durationMs).p50),
    // The metrics are a buffer, so their version is what says the median moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, group.metrics, version, group.run.durationMs],
  );
  const failures = group.tally.failures;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      data-testid="console-stats-toggle"
      aria-expanded={open}
      aria-label={open ? "Hide stats" : "Show stats"}
      onClick={onToggle}
      className="flex h-9 min-w-0 flex-1 items-center gap-4 pr-1 pl-3 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:h-11 max-sm:pl-4"
    >
      {open ? (
        <span className="text-foreground">Stats</span>
      ) : (
        <>
          <Figure label="Median" value={formatMs(median)} />
          <Figure label="Slowest" value={formatMs(group.stats.slowest)} />
          {failures > 0 && <Figure label="Failed" value={failures.toLocaleString()} className="text-destructive" />}
        </>
      )}
      <Chevron className="ml-auto size-3.5 shrink-0" />
    </button>
  );
}

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <span className="shrink-0">
      {label} <span className={cn("font-mono tabular-nums", className ?? "text-foreground")}>{value}</span>
    </span>
  );
}

const FLOOR_LABELS: { floor: LogFloor; label: string; note: string }[] = [
  { floor: "off", label: "Off", note: "Calls only" },
  { floor: "error", label: "Errors", note: "console.error" },
  { floor: "warn", label: "Warnings", note: "console.warn and above" },
  { floor: "all", label: "All", note: "Everything the script printed" },
];

/**
 * A floor rather than a checkbox per level: the levels are ordered, and "warnings but
 * not errors" is not a question anyone asks.
 */
function LogFloorSelect({ floor, lines, errors, onChange }: { floor: LogFloor; lines: number; errors: number; onChange: (floor: LogFloor) => void }) {
  const [open, setOpen] = useState(false);
  const active = floor !== "off";

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="console-log-floor"
          aria-label="Include what the script printed"
          className={cn(
            "flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs max-sm:h-8 max-sm:px-2.5",
            active ? "border-border bg-muted text-foreground" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Logs size={15} />
          <span className="font-mono tabular-nums">{lines}</span>
          {errors > 0 && <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-label={`${errors} printed at error level`} />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" className="w-[240px] p-0">
        <div className="border-b border-border px-3 py-2 text-xs tracking-[0.06em] text-muted-foreground">SCRIPT LOG</div>
        {FLOOR_LABELS.map((option) => (
          <DropdownMenuItem
            key={option.floor}
            className={cn("h-9 gap-3 rounded-none px-3", option.floor === floor && "bg-accent")}
            onSelect={() => {
              onChange(option.floor);
              setOpen(false);
            }}
          >
            <span className="w-3 shrink-0">{option.floor === floor && <Check size={15} />}</span>
            <span className="flex-1 text-xs text-foreground">{option.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{option.note}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
