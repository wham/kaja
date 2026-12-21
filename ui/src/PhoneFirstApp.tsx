import { ChevronRight, Plus } from "lucide-react";
import { useMemo } from "react";

import { appTypeLabel, buildApp, getAppType } from "./appTypes";
import { Button } from "./components/button";
import { knownGrpcServers } from "./knownGrpcServers";
import type { WorkspaceApp } from "./server/api";
import { popularSignInApps } from "./signInApps";

interface PhoneFirstAppProps {
  previewApps: boolean;
  onAddApp: (app: WorkspaceApp) => void;
  onNewAppClick: () => void;
}

/**
 * The cold start on a phone. There is no agent on a phone to connect, so the map and
 * its two doors give way to one call to try, a few apps Kaja can sign in to with
 * nothing typed, and the New app form for everything else.
 */
export function PhoneFirstApp({ previewApps, onAddApp, onNewAppClick }: PhoneFirstAppProps) {
  const popular = useMemo(() => popularSignInApps(previewApps, 5), [previewApps]);
  const [open] = knownGrpcServers;
  const OpenMark = open.mark;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-7 pb-6">
      <h2 className="m-0 text-center text-xl font-semibold tracking-[-0.01em] text-foreground">Make your first call</h2>
      <p className="mt-1.5 mb-5 text-center text-[15px] text-muted-foreground">Try a public server, or add an API you use.</p>
      <div className="flex flex-col gap-3.5 rounded-2xl bg-card p-3.5">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-[10px] bg-muted text-foreground">
            <OpenMark size={26} />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-base font-medium text-foreground">{open.name}</span>
            <span className="text-[13px] text-muted-foreground">A public gRPC test server. No account.</span>
          </span>
        </div>
        <Button className="h-11 rounded-[10px] text-[15px]" onClick={() => onAddApp(buildApp("", "grpc", { url: open.address }, {}))}>
          Try it
        </Button>
      </div>
      <p className="mx-0.5 mt-6 mb-2.5 text-[13px] text-muted-foreground">Or sign in to a popular API</p>
      <div className="grid grid-cols-5 gap-0.5">
        {popular.map((entry) => {
          const Mark = entry.mark;
          const TypeIcon = getAppType(entry.type)?.icon;
          return (
            <button
              key={entry.name}
              type="button"
              onClick={() => onAddApp(entry.app)}
              className="group flex flex-col items-center gap-1.5 text-xs text-foreground"
            >
              <span className="flex size-12 items-center justify-center rounded-full bg-card group-active:bg-accent">
                <Mark size={22} />
              </span>
              {entry.name}
              <span className="-mt-0.5 flex items-center gap-1 rounded-[5px] bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {TypeIcon && <TypeIcon size={11} />}
                {appTypeLabel(entry.type)}
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onNewAppClick}
        className="mt-6 flex items-center gap-3 rounded-xl border border-input px-3 py-2.5 text-left active:bg-accent"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-dashed border-input text-muted-foreground">
          <Plus size={18} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[15px] font-medium text-foreground">Add another API</span>
          <span className="text-[13px] text-muted-foreground">More popular ones, or your own</span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
      </button>
    </div>
  );
}
