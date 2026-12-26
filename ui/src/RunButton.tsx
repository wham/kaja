import { ChevronDown, CopyPlus, FolderOpen, Link, type LucideIcon, Play, SlidersHorizontal, Save, StepForward, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "./cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./components/dropdown-menu";
import { Spinner } from "./components/spinner";
import { useShortcutLabel } from "./shortcuts";

interface RunButtonProps {
  onRun: () => void;
  onStop: () => void;
  running: boolean;
  // Wall-clock start of the run in flight, for the elapsed counter.
  startedAt?: number;
  // The same run, held in front of every call it makes.
  onStepThrough?: () => void;
  // Omitted rather than disabled on a script that reads nothing — a greyed item makes
  // people hunt for the way to enable it.
  onRunWithParameters?: () => void;
  // A file's address outside Kaja.
  onCopyDeeplink?: () => void;
  // The file itself, on the disk this process owns.
  onRevealInFinder?: () => void;
  // What a draft has instead of an address: the sheet that gives it one, and the
  // discard that closes the buffer. Absent on a file.
  onSaveAsFile?: () => void;
  onDiscardDraft?: () => void;
  // A read-only file's only route to a copy you can change.
  onDuplicateAsDraft?: () => void;
  // The phone's header is taller than the command row and has no keyboard to hint at.
  size?: "default" | "lg";
}

// Run is the last control before the utility icons in the command row. Running keeps
// the button's shape and swaps its label for Stop.
//
// Plain Run keeps its place and its ⌘⏎; the caret beside it is where the gestures that
// need a sheet first live, so pressing Run never opens anything. The caret is the
// script's action menu rather than a parameters affordance, so it is on for every
// script and the menu is what varies — keying it to `kaja.input` gave the pill two
// widths, a control moving under the cursor for a reason nothing on screen explains.
//
// The second group is what this script is once the run is over, and every script has
// an answer: a file offers the address it has, a draft the sheet that gives it one.
export function RunButton({
  onRun,
  onStop,
  running,
  startedAt,
  onStepThrough,
  onRunWithParameters,
  onCopyDeeplink,
  onRevealInFinder,
  onSaveAsFile,
  onDiscardDraft,
  onDuplicateAsDraft,
  size = "default",
}: RunButtonProps) {
  const large = size === "lg";
  const elapsedMs = useElapsed(running, startedAt);
  const runLabel = useShortcutLabel("run");
  const stepThroughLabel = useShortcutLabel("stepThrough");
  const runWithParametersLabel = useShortcutLabel("runWithParameters");
  const copyDeeplinkLabel = useShortcutLabel("copyDeeplink");
  const saveAsFileLabel = useShortcutLabel("saveAsFile");
  // What the second group holds, which decides whether there is a separator above it.
  const aboutTheScript = [onCopyDeeplink, onRevealInFinder, onSaveAsFile, onDiscardDraft, onDuplicateAsDraft].some(Boolean);
  // Mid-run the button is Stop, which is one thing to press and nothing to choose
  // between.
  // A phone's menu is a sheet of rows, each led by its mark as every other sheet's are.
  const mark = (Icon: LucideIcon) => large && <Icon size={18} className="text-muted-foreground" />;
  const split = !running && (aboutTheScript || onStepThrough !== undefined || onRunWithParameters !== undefined);

  return (
    <div
      className={cn(
        "flex shrink-0 items-stretch overflow-hidden",
        large ? "h-[36px] rounded-md" : "h-7 rounded-[7px]",
        running ? "border border-border bg-secondary text-secondary-foreground" : "bg-emerald-700 text-white",
      )}
    >
      <button
        type="button"
        onClick={() => (running ? onStop() : onRun())}
        className={cn("flex items-center", large ? "gap-2 px-4" : "gap-1.5 px-2.5", !running && "hover:bg-emerald-800")}
      >
        {running ? <Spinner className={cn("text-muted-foreground", large ? "size-[15px]" : "size-[13px]")} /> : <Play size={large ? 15 : 13} />}
        <span className={cn("font-medium", large ? "text-sm" : "text-xs")}>{running ? "Stop" : "Run"}</span>
        {running ? (
          <span className="font-mono text-xs tabular-nums text-muted-foreground @max-[480px]:hidden">{(elapsedMs / 1000).toFixed(1)}s</span>
        ) : (
          // The hint is the first thing to go as the command row narrows: the screens that
          // narrow it that far have no keyboard to press.
          !large && runLabel !== "" && <span className="font-mono text-xs opacity-90 @max-[760px]:hidden">{runLabel}</span>
        )}
      </button>
      {split && (
        <>
          <div className="w-px bg-black/25" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="More run options"
                className={cn("flex items-center justify-center", large ? "w-11" : "w-[22px]", "hover:bg-emerald-800")}
              >
                <ChevronDown size={large ? 15 : 13} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[260px]">
              <DropdownMenuItem onSelect={() => onRun()}>
                {mark(Play)}
                <span className="flex-1">Run</span>
                <Shortcut label={runLabel} />
              </DropdownMenuItem>
              {onStepThrough && (
                <DropdownMenuItem onSelect={() => onStepThrough()}>
                  {mark(StepForward)}
                  <span className="flex-1">Step through</span>
                  <Shortcut label={stepThroughLabel} />
                </DropdownMenuItem>
              )}
              {onRunWithParameters && (
                <DropdownMenuItem onSelect={() => onRunWithParameters()}>
                  {mark(SlidersHorizontal)}
                  <span className="flex-1">Run with parameters…</span>
                  <Shortcut label={runWithParametersLabel} />
                </DropdownMenuItem>
              )}
              {aboutTheScript && <DropdownMenuSeparator />}
              {/* The same sheet with the URL line, so the three doors sit in
                  one menu and read as one feature. */}
              {onCopyDeeplink && (
                <DropdownMenuItem onSelect={() => onCopyDeeplink()}>
                  {mark(Link)}
                  <span className="flex-1">Copy deeplink…</span>
                  <Shortcut label={copyDeeplinkLabel} />
                </DropdownMenuItem>
              )}
              {onRevealInFinder && (
                <DropdownMenuItem onSelect={() => onRevealInFinder()}>
                  {mark(FolderOpen)}
                  <span className="flex-1">Reveal in Finder</span>
                </DropdownMenuItem>
              )}
              {/* A draft's counterpart to the address a file has: it has no
                  deeplink because it has no name, and this is the sheet that
                  fixes that. */}
              {onSaveAsFile && (
                <DropdownMenuItem onSelect={() => onSaveAsFile()}>
                  {mark(Save)}
                  <span className="flex-1">Save as file…</span>
                  <Shortcut label={saveAsFileLabel} />
                </DropdownMenuItem>
              )}
              {onDiscardDraft && (
                <DropdownMenuItem onSelect={() => onDiscardDraft()}>
                  {mark(X)}
                  <span className="flex-1">Discard</span>
                </DropdownMenuItem>
              )}
              {onDuplicateAsDraft && (
                <DropdownMenuItem onSelect={() => onDuplicateAsDraft()}>
                  {mark(CopyPlus)}
                  <span className="flex-1">Duplicate as draft</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}

function Shortcut({ label }: { label: string }) {
  return <span className="shrink-0 font-mono text-xs text-muted-foreground">{label}</span>;
}

function useElapsed(running: boolean, startedAt?: number): number {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!running || startedAt === undefined) {
      setElapsedMs(0);
      return;
    }
    setElapsedMs(Date.now() - startedAt);
    const interval = setInterval(() => setElapsedMs(Date.now() - startedAt), 100);
    return () => clearInterval(interval);
  }, [running, startedAt]);

  return elapsedMs;
}
