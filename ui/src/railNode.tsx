import { Braces, CircleDot, Gauge, Hand, LucideIcon, Table2, Timer } from "lucide-react";
import { cn } from "./cn";
import { Spinner } from "./components/spinner";

export const KIND_ICONS: Record<string, LucideIcon> = { code: Braces, table: Table2, ask: CircleDot, approve: Hand, perf: Gauge, limit: Timer };

const TONES = {
  idle: "border-foreground/15 text-muted-foreground",
  success: "border-emerald-500/50 from-emerald-500/10 to-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  error: "border-destructive/50 from-destructive/10 to-destructive/10 text-destructive",
  waiting: "border-amber-500/50 from-amber-500/10 to-amber-500/10 text-amber-600 dark:text-amber-400",
};

export type Tone = keyof typeof TONES;

/** A step's mark on the rail, in the colour of how it went. One with no icon is a dot. */
export function Node({ icon: Icon, tone = "idle", busy, low }: { icon?: LucideIcon; tone?: Tone; busy?: boolean; low?: boolean | "desktop" }) {
  return (
    <span
      aria-hidden
      className={cn("relative flex h-[22px] w-[21px] shrink-0 items-center justify-center max-sm:h-7", low && "mt-1.5", low === "desktop" && "max-sm:mt-0")}
    >
      {busy || Icon ? (
        <span className={cn("flex size-[21px] items-center justify-center rounded-full border bg-background bg-linear-to-b", TONES[tone])}>
          {busy ? <Spinner className="size-3 shrink-0" /> : Icon && <Icon className="size-3 shrink-0" strokeWidth={1.75} />}
        </span>
      ) : (
        <span className="size-[7px] rounded-full border border-foreground/25 bg-background" />
      )}
    </span>
  );
}
