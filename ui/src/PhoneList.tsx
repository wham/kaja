import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { forwardRef, useRef } from "react";
import { cn } from "./cn";

// A phone's sidebar is read at arm's length and tapped with a thumb, so a row is the
// 44pt iOS asks a touch target to be and its name is at the body size iOS reads at.
export const PHONE_ROW = "flex min-h-11 w-full cursor-pointer select-none items-center gap-3 rounded-xl px-3 text-left text-[17px] outline-none";
export const PHONE_ICON = 20;

// The verbs at a row's right edge: a target a thumb finds without covering the name.
export const PHONE_ROW_ACTION =
  "-mr-1.5 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-accent [&_svg]:size-[18px]";

export function PhoneRowAction({
  icon: Icon,
  label,
  menu,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  // The row's own menu, which holding the row opens too.
  menu?: boolean;
  onClick: (event: React.MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup={menu ? "menu" : undefined}
      className={PHONE_ROW_ACTION}
      onClick={(event) => {
        event.stopPropagation();
        onClick(event);
      }}
    >
      <Icon />
    </button>
  );
}

const LONG_PRESS_MS = 450;
const LONG_PRESS_SLOP = 10;

interface PhoneRowProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onClick"> {
  icon?: React.ReactNode;
  current?: boolean;
  // A row that opens a level rather than a file says so with the chevron iOS draws there.
  opens?: boolean;
  trailing?: React.ReactNode;
  onClick?: (event: React.MouseEvent) => void;
}

export const PhoneRow = forwardRef<HTMLDivElement, PhoneRowProps>(function PhoneRow(
  { icon, current, opens, trailing, onClick, className, children, ...rest },
  ref,
) {
  const press = useRef<{ timer: number; x: number; y: number } | undefined>(undefined);
  const held = useRef(false);
  const release = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = undefined;
  };
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-current={current || undefined}
      // Held, a row opens the menu its own button opens, which is where iOS keeps a row's verbs.
      onTouchStart={(event) => {
        release();
        held.current = false;
        const row = event.currentTarget;
        const menu = row.querySelector<HTMLElement>('[aria-haspopup="menu"]');
        if (!menu || event.touches.length !== 1 || menu.contains(event.target as Node)) return;
        const { clientX: x, clientY: y } = event.touches[0];
        const timer = window.setTimeout(() => {
          press.current = undefined;
          held.current = true;
          menu.click();
        }, LONG_PRESS_MS);
        press.current = { timer, x, y };
      }}
      onTouchMove={(event) => {
        const started = press.current;
        if (!started) return;
        const touch = event.touches[0];
        if (Math.hypot(touch.clientX - started.x, touch.clientY - started.y) > LONG_PRESS_SLOP) release();
      }}
      onTouchEnd={release}
      onTouchCancel={release}
      onClick={(event) => {
        // The finger that opened the menu also lifts, and that is not a tap on the row.
        if (held.current) {
          held.current = false;
          return;
        }
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        event.currentTarget.click();
      }}
      className={cn(PHONE_ROW, current ? "bg-accent text-accent-foreground" : "text-foreground active:bg-accent/60", className)}
      {...rest}
    >
      {icon !== undefined && <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">{icon}</span>}
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      {trailing}
      {opens && <ChevronRight size={18} className="shrink-0 text-muted-foreground/60" />}
    </div>
  );
});

/** A group's name over its rows, the way a phone's own lists head a section. */
export function PhoneSection({ children, trailing, sticky }: { children: React.ReactNode; trailing?: React.ReactNode; sticky?: boolean }) {
  return (
    <div className={cn("flex min-h-9 items-center gap-2 px-3 pt-3 pb-1 text-[15px] text-muted-foreground", sticky && "sticky top-0 z-10 bg-chrome")}>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
    </div>
  );
}

/**
 * What a level below the top opens with: the way back, named by where it goes, and the
 * level's own name under it, so a list of methods is never a list of nobody's.
 */
export function PhoneLevelHeader({
  back,
  onBack,
  icon,
  title,
  subtitle,
  trailing,
  onOpen,
  current,
}: {
  back: string;
  onBack: () => void;
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  trailing?: React.ReactNode;
  onOpen?: () => void;
  current?: boolean;
}) {
  return (
    <div className="pb-1">
      <button
        type="button"
        onClick={onBack}
        className="-ml-1 flex h-11 max-w-full items-center gap-0.5 rounded-xl pr-3 pl-1 text-[17px] text-muted-foreground outline-none active:bg-accent/60"
      >
        <ChevronLeft size={24} className="shrink-0" />
        <span className="truncate">{back}</span>
      </button>
      {onOpen ? (
        <PhoneRow current={current} opens onClick={onOpen} className={cn("my-1 min-h-16 gap-3 py-2.5", !current && "bg-muted/60")} trailing={trailing}>
          {icon}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[20px] font-semibold text-foreground">{title}</span>
            {subtitle && <span className="block truncate text-[14px] text-muted-foreground">{subtitle}</span>}
          </span>
        </PhoneRow>
      ) : (
        <div className="flex min-h-10 items-center gap-2.5 px-3">
          {icon}
          <h2 className="min-w-0 flex-1 truncate text-[22px] font-semibold text-foreground">{title}</h2>
          {trailing}
        </div>
      )}
    </div>
  );
}
