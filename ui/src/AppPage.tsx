import { Check, Copy, Plug, RotateCw } from "lucide-react";
import { useMemo, useState } from "react";
import { appPrompts } from "./agentPrompts";
import { AppCall, appCalls } from "./appActivity";
import { appFor } from "./appImports";
import { App, isReady, Script } from "./apps";
import { appAddress, appType, appTypeLabel } from "./appTypes";
import { AppTypeIcon } from "./AppTypeIcon";
import { copyText } from "./clipboard";
import { cn } from "./cn";
import { Button } from "./components/button";
import { Spinner } from "./components/spinner";
import { agentLabel, Draft, shortAge } from "./drafts";
import { FileName } from "./FileName";
import { pickMethodHint } from "./NoFileBlankslate";
import { pluralCount } from "./plural";
import { lastRunTimes, storedRuns } from "./runStore";
import { topScripts } from "./scriptShape";
import { AppCompileMarker } from "./Sidebar";
import { ScriptCard, useScriptShapes } from "./Start";

// How many scripts are read to find the ones importing the app.
const SCRIPTS_READ = 60;
const CALLS_SHOWN = 8;

interface AppPageProps {
  appName: string;
  app: App | undefined;
  apps: App[];
  scripts: Script[] | undefined;
  drafts: Draft[];
  runningFiles: Set<string>;
  // A file auto-saves and a run lands without the listing moving, so both are read
  // again each time the page comes back on screen.
  active: boolean;
  // Kaja's own MCP server is up, so there is an agent to hand a prompt to.
  agentReady: boolean;
  onConnectAgentClick?: () => void;
  onOpenScript: (script: Script) => void;
  onOpenDraft: (draft: Draft) => void;
  onRecompile: (appName: string) => void;
  phone?: boolean;
}

interface CallRow extends AppCall {
  script?: Script;
  draft?: Draft;
}

/**
 * An app's page: what has been done with it. The tree and the finder already list what
 * it answers to, so this says what they have no room for: the scripts that import it
 * and the calls made to it lately. An app nothing has used yet says how to start.
 */
export function AppPage({
  appName,
  app,
  apps,
  scripts,
  drafts,
  runningFiles,
  active,
  agentReady,
  onConnectAgentClick,
  onOpenScript,
  onOpenDraft,
  onRecompile,
  phone,
}: AppPageProps) {
  const [copied, setCopied] = useState<string>();

  const candidates = useMemo(() => (active ? topScripts(scripts ?? [], lastRunTimes(), SCRIPTS_READ) : []), [active, scripts]);
  const shapes = useScriptShapes(candidates);
  const using = useMemo(
    () =>
      candidates
        .filter((script) => shapes?.get(script.path)?.imports.some(({ specifier }) => appFor(apps, specifier)?.configuration.name === appName))
        .slice(0, phone ? 6 : 9),
    [candidates, shapes, apps, appName, phone],
  );

  const calls = useMemo<CallRow[]>(() => {
    if (!active) return [];
    // A run whose file is gone is a row with nowhere to go.
    return appCalls(storedRuns(), appName, CALLS_SHOWN * 4)
      .map((call) => ({
        ...call,
        script: scripts?.find((script) => script.path === call.fileId),
        draft: drafts.find((draft) => draft.id === call.fileId),
      }))
      .filter((call) => call.script || call.draft)
      .slice(0, CALLS_SHOWN);
  }, [active, appName, scripts, drafts]);

  if (!app) {
    return (
      <div className="flex flex-1 items-center justify-center bg-background p-6 text-sm text-muted-foreground">No app named {appName} in this workspace</div>
    );
  }

  const type = appType(app.configuration);
  const ready = isReady(app.compilation.status);
  const methods = app.services.reduce((count, service) => count + service.methods.length, 0);
  const loaded = scripts !== undefined && shapes !== undefined;
  const unused = loaded && using.length === 0 && calls.length === 0;
  const prompts = unused && agentReady && ready ? appPrompts(appName, app.services, type) : [];

  const copy = async (text: string) => {
    if (!(await copyText(text))) return;
    setCopied(text);
    setTimeout(() => setCopied((current) => (current === text ? undefined : current)), 1500);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
      <div className={cn("flex flex-col gap-6 py-[18px]", phone ? "px-4" : "px-5")}>
        <header className="flex min-w-0 items-center gap-3">
          <AppTypeIcon type={type} size={phone ? 22 : 20} className="shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col">
            <h1 className={cn("m-0 flex items-center truncate font-semibold text-foreground", phone ? "text-xl" : "text-base")}>
              {appName}
              <AppCompileMarker app={app} size={14} />
            </h1>
            <span className="truncate text-xs text-muted-foreground">
              {[
                appTypeLabel(type),
                appAddress(app.configuration),
                ready && methods > 0 && `${pluralCount(app.services.length, "service")} · ${pluralCount(methods, "method")}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        </header>

        {app.compilation.status === "error" ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 max-w-[680px] text-sm whitespace-pre-line text-destructive">{app.compilation.error ?? "Compilation failed"}</p>
            <Button variant="outline" size="sm" onClick={() => onRecompile(appName)}>
              <RotateCw size={15} />
              Recompile
            </Button>
          </div>
        ) : (
          !ready && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner size="sm" />
              Compiling
            </div>
          )
        )}

        {using.length > 0 && (
          <section aria-label="Scripts" className="flex flex-col gap-2">
            <h2 className="m-0 text-xs font-semibold text-foreground">Scripts</h2>
            <div className={cn("grid gap-3", phone ? "grid-cols-1" : "grid-cols-[repeat(auto-fill,minmax(220px,1fr))]")}>
              {using.map((script) => (
                <ScriptCard
                  key={script.path}
                  script={script}
                  shape={shapes?.get(script.path)}
                  apps={apps}
                  running={runningFiles.has(script.path)}
                  onOpen={() => onOpenScript(script)}
                />
              ))}
            </div>
          </section>
        )}

        {calls.length > 0 && (
          <section aria-label="Called lately" className="flex flex-col gap-1">
            <h2 className="m-0 mb-1 text-xs font-semibold text-foreground">Called lately</h2>
            {calls.map((call) => (
              <CallRowButton
                key={`${call.fileId}/${call.service}.${call.method}/${call.at}`}
                call={call}
                onOpen={() => (call.script ? onOpenScript(call.script) : call.draft && onOpenDraft(call.draft))}
                phone={phone}
              />
            ))}
          </section>
        )}

        {unused && ready && (
          <section aria-label="Start" className="flex flex-col gap-3">
            <p className={cn("m-0 text-muted-foreground", phone ? "text-[15px]" : "text-sm")}>
              Nothing has called {appName} yet. {pickMethodHint(phone ?? false)}
            </p>
            {prompts.length > 0 && (
              <div className="flex max-w-[680px] flex-col gap-1.5">
                <h2 className="m-0 text-xs font-semibold text-foreground">Or ask your agent</h2>
                {prompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void copy(prompt)}
                    title="Copy"
                    className={cn(
                      "flex min-w-0 items-center gap-3 rounded-md border border-border px-3 py-2 text-left text-foreground outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring",
                      phone ? "min-h-11 text-[15px]" : "text-sm",
                    )}
                  >
                    <span className="min-w-0 flex-1">{prompt}</span>
                    {copied === prompt ? (
                      <Check size={14} className="shrink-0 text-emerald-700 dark:text-emerald-400" />
                    ) : (
                      <Copy size={14} className="shrink-0 text-muted-foreground" />
                    )}
                  </button>
                ))}
              </div>
            )}
            {!agentReady && onConnectAgentClick && (
              <Button variant="outline" size="sm" className="self-start" onClick={onConnectAgentClick}>
                <Plug size={15} />
                Connect an agent
              </Button>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function CallRowButton({ call, onOpen, phone }: { call: CallRow; onOpen: () => void; phone?: boolean }) {
  const who = call.draft?.agentName ? agentLabel(call.draft.agentName) : call.agent ? "Agent" : undefined;
  const source = call.script ? <FileName name={call.script.name} /> : call.draft?.title;
  const failed = call.failed > 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex w-full min-w-0 gap-x-4 border-t border-border text-left outline-none first-of-type:border-t-0 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring",
        phone ? "min-h-12 flex-col justify-center py-1.5 active:bg-accent" : "items-baseline px-1 py-1.5",
      )}
    >
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={cn("truncate font-mono", phone ? "text-sm" : "text-[13px]", failed ? "text-destructive" : "text-foreground")}>
          {call.service}.{call.method}
        </span>
        {call.count > 1 && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">×{call.count}</span>}
        {failed && <span className="shrink-0 text-xs text-destructive">{call.count > 1 ? `${call.failed} failed` : "failed"}</span>}
      </span>
      <span className={cn("flex min-w-0 items-baseline gap-x-4 text-xs text-muted-foreground", !phone && "shrink-0")}>
        <span className={cn("truncate", !phone && "max-w-[220px]")}>{source}</span>
        {who && <span className="shrink-0">{who}</span>}
        {!phone && call.slowestMs !== undefined && <span className="w-16 shrink-0 text-right tabular-nums">{Math.round(call.slowestMs)} ms</span>}
        <span className={cn("shrink-0 tabular-nums", !phone && "w-10 text-right")}>{shortAge(call.at, Date.now())}</span>
      </span>
    </button>
  );
}
