import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton } from "./components/icon-button";
import { SimpleTooltip } from "./components/tooltip";
import { useShortcutLabel } from "./shortcuts";

interface HistoryButtonsProps {
  // The name of the place each one goes to; undefined where there is none.
  backTo?: string;
  forwardTo?: string;
  onGo: (direction: "back" | "forward") => void;
}

// Disabled rather than absent at either end, so the finder beside them never moves.
export function HistoryButtons({ backTo, forwardTo, onGo }: HistoryButtonsProps) {
  const back = useShortcutLabel("goBack");
  const forward = useShortcutLabel("goForward");
  return (
    <div className="flex shrink-0 items-center @max-[480px]:hidden">
      <Step icon={ChevronLeft} label="Back" to={backTo} shortcut={back} onClick={() => onGo("back")} />
      <Step icon={ChevronRight} label="Forward" to={forwardTo} shortcut={forward} onClick={() => onGo("forward")} />
    </div>
  );
}

function Step({ icon, label, to, shortcut, onClick }: { icon: typeof ChevronLeft; label: string; to?: string; shortcut: string; onClick: () => void }) {
  const button = <IconButton icon={icon} aria-label={label} disabled={to === undefined} onClick={onClick} size="sm" variant="ghost" tooltip="none" />;
  if (to === undefined) return button;
  return (
    <SimpleTooltip text={shortcut === "" ? `${label} to ${to}` : `${label} to ${to} (${shortcut})`} side="bottom">
      {button}
    </SimpleTooltip>
  );
}
