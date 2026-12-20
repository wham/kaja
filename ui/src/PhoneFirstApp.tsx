import { Plus } from "lucide-react";
import { useMemo } from "react";

import { appTypeLabel, buildApp, getAppType } from "./appTypes";
import { knownGrpcServers } from "./knownGrpcServers";
import type { WorkspaceApp } from "./server/api";
import { signInApps } from "./signInApps";

interface PhoneFirstAppProps {
  previewApps: boolean;
  onAddApp: (app: WorkspaceApp) => void;
  onNewAppClick: () => void;
}

/**
 * The cold start on a phone. There is no agent on a phone to connect, so the map and
 * its two doors give way to the apps Kaja can add with nothing typed: a tile per
 * server and type, each opening the New app form filled in.
 */
export function PhoneFirstApp({ previewApps, onAddApp, onNewAppClick }: PhoneFirstAppProps) {
  const entries = useMemo(
    () => [
      ...knownGrpcServers.map((server) => ({
        name: server.name,
        type: "grpc",
        mark: server.mark,
        app: buildApp("", "grpc", { url: server.address }, {}),
        caption: "No account",
      })),
      ...signInApps(previewApps).map((entry) => ({ ...entry, caption: "Sign in" })),
    ],
    [previewApps],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-7 pb-6">
      <h2 className="m-0 text-center text-xl font-semibold tracking-[-0.01em] text-foreground">Add an app</h2>
      <p className="mt-1.5 mb-5 text-center text-[15px] text-muted-foreground">Pick an API to call.</p>
      <div className="grid grid-cols-3 gap-2">
        {entries.map((entry) => {
          const TypeIcon = getAppType(entry.type)?.icon;
          const Mark = entry.mark;
          return (
            <button
              key={`${entry.name}:${entry.type}`}
              type="button"
              onClick={() => onAddApp(entry.app)}
              className="relative flex flex-col items-center gap-1 rounded-xl bg-card px-1.5 pt-7 pb-3 text-sm text-foreground active:bg-accent"
            >
              <span className="absolute top-1.5 left-1.5 flex items-center gap-1 rounded-[5px] bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {TypeIcon && <TypeIcon size={11} />}
                {appTypeLabel(entry.type)}
              </span>
              <span className="flex h-[30px] items-center">
                <Mark size={26} />
              </span>
              {entry.name}
              <span className="text-[13px] text-muted-foreground">{entry.caption}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={onNewAppClick}
          className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-input px-1.5 pt-7 pb-3 text-sm text-foreground active:bg-accent"
        >
          <span className="flex h-[30px] items-center text-muted-foreground">
            <Plus size={18} />
          </span>
          Other
          <span className="text-[13px] text-muted-foreground">Any API</span>
        </button>
      </div>
    </div>
  );
}
