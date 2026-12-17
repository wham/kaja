import { PanelLeft } from "lucide-react";
import { IconButton } from "./components/icon-button";
import { SimpleTooltip } from "./components/tooltip";
import { useShortcutLabel } from "./shortcuts";

// The desktop window hides its title bar, so whatever sits in that corner has to
// clear the traffic lights. They are the system's own and are drawn in the screen's
// pixels however the window is zoomed, so the room left for them is stated in those.
export const TRAFFIC_LIGHTS_INSET = "calc(78px / var(--zoom, 1))";

const CORNER_INSET = "8px";

// Where whatever shares the window's left corner with the toggle starts.
export function afterSidebarToggle(reserveTrafficLights: boolean): string {
  return `calc(${reserveTrafficLights ? TRAFFIC_LIGHTS_INSET : CORNER_INSET} + 32px)`;
}

interface SidebarToggleProps {
  reserveTrafficLights: boolean;
  collapsed: boolean;
  onToggle: () => void;
}

// One button over both states rather than one in each, so it keeps its place and its
// focus as the sidebar goes out from under it.
export function SidebarToggle({ reserveTrafficLights, collapsed, onToggle }: SidebarToggleProps) {
  const shortcut = useShortcutLabel("toggleSidebar");
  const label = collapsed ? "Show sidebar" : "Hide sidebar";
  return (
    <div
      className="absolute top-0 z-10 flex h-10 items-center"
      style={{ left: reserveTrafficLights ? TRAFFIC_LIGHTS_INSET : CORNER_INSET, "--wails-draggable": "no-drag" } as React.CSSProperties}
    >
      <SimpleTooltip text={shortcut === "" ? label : `${label} (${shortcut})`} side="bottom">
        <IconButton icon={PanelLeft} aria-label={label} aria-expanded={!collapsed} onClick={onToggle} size="sm" variant="ghost" tooltip="none" />
      </SimpleTooltip>
    </div>
  );
}
