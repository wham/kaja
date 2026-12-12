import { Check, ChevronLeft, ChevronRight, Copy, PenLine, RotateCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { appPrompts, methodPrompt } from "./agentPrompts";
import { App, isReady, Method, Service } from "./apps";
import { appAddress, appType, appTypeLabel } from "./appTypes";
import { AppTypeIcon } from "./AppTypeIcon";
import { copyText } from "./clipboard";
import { cn } from "./cn";
import { Button } from "./components/button";
import { PLAIN_TEXT } from "./components/input";
import { SegmentedControl } from "./components/segmented-control";
import { Spinner } from "./components/spinner";
import { DeclarationMember, declarationMembers } from "./declarationMembers";
import { Declaration } from "./declarations";
import { DEPRECATION_NOTE } from "./deprecation";
import { importSpecifierFor } from "./mcpCatalog";
import { methodEffect, MethodEffect } from "./methodEffect";
import { AppCompileMarker, MethodName } from "./Sidebar";
import { unsupportedReason } from "./streaming";
import { hasMultiplePackages } from "./treeExpansion";

type EffectFilter = "all" | "read" | "write";

interface Entry {
  key: string;
  service: Service;
  method: Method;
  effect: MethodEffect;
}

interface AppReferenceProps {
  appName: string;
  app: App | undefined;
  // Kaja's own MCP server is up, so there is an agent to hand a prompt to.
  agentReady: boolean;
  onDraft: (method: Method, service: Service, app: App) => void;
  onRecompile: (appName: string) => void;
  phone?: boolean;
}

/**
 * An app's page: every method it answers to, read as a reference. It is where a new
 * app lands once saved and where the app's row goes, so the first thing met after
 * adding an API is what it can do rather than the form it was added through.
 */
export function AppReference({ appName, app, agentReady, onDraft, onRecompile, phone }: AppReferenceProps) {
  const [filter, setFilter] = useState("");
  const [effect, setEffect] = useState<EffectFilter>("all");
  const [selectedKey, setSelectedKey] = useState<string>();
  // A phone reads the list and one method as two levels, the way the drawer walks the tree.
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState<string>();

  const type = app ? appType(app.configuration) : "";
  const services = app?.services ?? [];
  const packages = hasMultiplePackages(services);

  const entries = useMemo<Entry[]>(
    () =>
      services.flatMap((service) =>
        service.methods.map((method) => ({
          key: `${service.typeName}/${method.name}`,
          service,
          method,
          effect: methodEffect(method),
        })),
      ),
    [services],
  );

  const stated = entries.some((entry) => entry.effect.certain);

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return entries.filter((entry) => {
      if (effect === "read" && !(entry.effect.certain && entry.effect.read)) return false;
      if (effect === "write" && !(entry.effect.certain && !entry.effect.read)) return false;
      if (!needle) return true;
      return [entry.method.name, entry.service.name, entry.method.doc ?? ""].some((text) => text.toLowerCase().includes(needle));
    });
  }, [entries, filter, effect]);

  const declarations = useMemo(() => {
    const all: { [name: string]: Declaration } = {};
    for (const source of app?.sources ?? []) Object.assign(all, source.declarations);
    return all;
  }, [app?.sources]);

  const prompts = useMemo(() => (agentReady && app ? appPrompts(appName, services, type) : []), [agentReady, app, appName, services, type]);

  const copy = async (key: string, text: string) => {
    if (!(await copyText(text))) return;
    setCopied(key);
    setTimeout(() => setCopied((current) => (current === key ? undefined : current)), 1500);
  };

  // The selection outlives a filter that hides it, so clearing the filter finds it again.
  const selected = visible.find((entry) => entry.key === selectedKey) ?? visible[0];

  if (!app) {
    return <Notice>No app named {appName} in this workspace</Notice>;
  }

  const header = (
    <header className={cn("flex shrink-0 flex-col gap-3 border-b border-border", phone ? "px-4 py-4" : "px-6 py-4")}>
      <div className="flex min-w-0 items-center gap-3">
        <AppTypeIcon type={type} size={phone ? 22 : 20} className="shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className={cn("m-0 flex items-center truncate font-semibold text-foreground", phone ? "text-xl" : "text-base")}>
            {appName}
            <AppCompileMarker app={app} size={14} />
          </h1>
          <span className="truncate text-xs text-muted-foreground">{[appTypeLabel(type), appAddress(app.configuration)].filter(Boolean).join(" · ")}</span>
        </div>
      </div>
      {prompts.length > 0 && (
        <section aria-label="Ask your agent" className="flex flex-col gap-1.5">
          <h2 className="m-0 text-xs font-medium text-muted-foreground">Ask your agent</h2>
          <div className={cn("flex gap-2", phone ? "flex-col" : "flex-wrap")}>
            {prompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => void copy(prompt, prompt)}
                title="Copy"
                className={cn(
                  "flex min-w-0 items-center gap-2 rounded-md border border-border px-2.5 text-left text-foreground outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring",
                  phone ? "min-h-11 text-[15px]" : "h-8 max-w-[520px] text-xs",
                )}
              >
                <span className={cn("min-w-0 flex-1", !phone && "truncate")}>{prompt}</span>
                {copied === prompt ? (
                  <Check size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy size={14} className="shrink-0 text-muted-foreground" />
                )}
              </button>
            ))}
          </div>
        </section>
      )}
    </header>
  );

  if (!isReady(app.compilation.status) || entries.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
        {header}
        <AppState app={app} onRecompile={() => onRecompile(appName)} />
      </div>
    );
  }

  const list = (
    <nav aria-label={`Methods of ${appName}`} className={cn("flex min-h-0 flex-col", !phone && "w-[340px] shrink-0 border-r border-border")}>
      <div className={cn("flex shrink-0 items-center gap-2", phone ? "px-4 py-3" : "px-3 py-3")}>
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-input px-2 focus-within:ring-2 focus-within:ring-ring max-sm:h-10">
          <Search size={14} className="shrink-0 text-muted-foreground" />
          <input
            {...PLAIN_TEXT}
            aria-label="Filter methods"
            placeholder="Filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="min-w-0 flex-1 border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground max-sm:text-base"
          />
        </label>
        {stated && (
          <SegmentedControl aria-label="Read or write">
            {(["all", "read", "write"] as const).map((option) => (
              <SegmentedControl.Button key={option} selected={effect === option} onClick={() => setEffect(option)} className="capitalize">
                {option}
              </SegmentedControl.Button>
            ))}
          </SegmentedControl>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {visible.length === 0 && <p className="m-0 px-3 py-2 text-sm text-muted-foreground">Nothing matches</p>}
        {visible.map((entry, index) => {
          const previous = visible[index - 1];
          const heading = services.length > 1 && previous?.service !== entry.service;
          const current = !phone && entry === selected;
          return (
            <div key={entry.key}>
              {heading && (
                <h3 className="m-0 px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground">
                  {packages ? `${entry.service.packageName}.${entry.service.name}` : entry.service.name}
                </h3>
              )}
              <button
                type="button"
                aria-current={current || undefined}
                onClick={() => {
                  setSelectedKey(entry.key);
                  if (phone) setOpened(true);
                }}
                className={cn(
                  "flex w-full min-w-0 items-center gap-2 rounded-md px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  phone ? "min-h-14 py-2 active:bg-accent" : "py-1.5 hover:bg-accent/40",
                  current && "bg-accent/60",
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={cn("min-w-0 flex-1 truncate font-mono text-foreground", phone ? "text-sm" : "text-[13px]")}>
                      <MethodName
                        name={entry.method.name}
                        deprecated={entry.method.deprecated === true}
                        unsupported={unsupportedReason(entry.method, type) !== undefined}
                      />
                    </span>
                    <EffectMark effect={entry.effect} />
                  </span>
                  {entry.method.doc && (
                    <span className={cn("truncate text-muted-foreground", phone ? "text-[13px]" : "text-xs")}>{firstSentence(entry.method.doc)}</span>
                  )}
                </span>
                {phone && <ChevronRight size={16} className="shrink-0 text-muted-foreground" />}
              </button>
            </div>
          );
        })}
      </div>
    </nav>
  );

  const detail = selected && (
    <MethodDetail
      key={selected.key}
      appName={appName}
      app={app}
      entry={selected}
      importPath={importSpecifierFor(app, selected.service)}
      declarations={declarations}
      agentReady={agentReady}
      copied={copied}
      onCopy={copy}
      onDraft={() => onDraft(selected.method, selected.service, app)}
      phone={phone}
    />
  );

  if (phone) {
    if (opened && detail) {
      return (
        <div className="flex min-h-0 flex-1 flex-col bg-background">
          <button
            type="button"
            onClick={() => setOpened(false)}
            className="flex min-h-11 shrink-0 items-center gap-1 border-b border-border px-2 text-[15px] text-muted-foreground active:bg-accent"
          >
            <ChevronLeft size={18} />
            {appName}
          </button>
          {detail}
        </div>
      );
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
        {header}
        {list}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {header}
      <div className="flex min-h-0 flex-1">
        {list}
        {detail}
      </div>
    </div>
  );
}

function MethodDetail({
  appName,
  app,
  entry,
  importPath,
  declarations,
  agentReady,
  copied,
  onCopy,
  onDraft,
  phone,
}: {
  appName: string;
  app: App;
  entry: Entry;
  importPath: string;
  declarations: { [name: string]: Declaration };
  agentReady: boolean;
  copied?: string;
  onCopy: (key: string, text: string) => void;
  onDraft: () => void;
  phone?: boolean;
}) {
  const { service, method } = entry;
  const refusal = unsupportedReason(method, appType(app.configuration));
  const input = method.input ? declarations[method.input] : undefined;
  const output = method.output ? declarations[method.output] : undefined;
  const signature = method.selects
    ? `${service.name}.${method.name}(input: Input<${method.input ?? "unknown"}>, select: Selection<${method.output ?? "unknown"}>): Call<${method.output ?? "unknown"}>`
    : `${service.name}.${method.name}(input: Input<${method.input ?? "unknown"}>): Call<${method.output ?? "unknown"}>`;
  const promptKey = `method:${entry.key}`;

  const actions = (
    <>
      <Button size={phone ? "default" : "sm"} className={cn(phone && "h-12 flex-1 rounded-xl text-base")} onClick={onDraft}>
        <PenLine size={phone ? 18 : 15} />
        Draft a call
      </Button>
      {agentReady && (
        <Button
          variant="outline"
          size={phone ? "default" : "sm"}
          className={cn(phone && "h-12 rounded-xl text-base")}
          onClick={() => onCopy(promptKey, methodPrompt(appName, service, method))}
        >
          {copied === promptKey ? <Check size={phone ? 18 : 15} /> : <Copy size={phone ? 18 : 15} />}
          {copied === promptKey ? "Copied" : "Copy for agent"}
        </Button>
      )}
    </>
  );

  return (
    <article aria-label={method.name} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className={cn("flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto", phone ? "px-4 py-5" : "px-8 py-6")}>
        <div className="flex shrink-0 flex-wrap items-start gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h2 className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-lg font-semibold text-foreground">
              <span className={cn(method.deprecated && "text-muted-foreground line-through")}>{method.name}</span>
              <EffectMark effect={entry.effect} />
            </h2>
            {method.http && <span className="font-mono text-xs break-all text-muted-foreground">{method.http}</span>}
            {method.deprecated && <span className="text-sm text-amber-600 dark:text-amber-400">{DEPRECATION_NOTE}</span>}
            {refusal && <span className="text-sm text-muted-foreground">{refusal}</span>}
            {method.doc && <p className="m-0 max-w-[680px] text-sm leading-relaxed whitespace-pre-line text-foreground/90">{method.doc}</p>}
          </div>
          {!phone && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>

        <pre className="m-0 shrink-0 overflow-x-auto rounded-lg bg-card px-3.5 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
          {`import { ${service.name} } from "${importPath}";\n\n${signature}`}
        </pre>

        <Members title="Input" declaration={input} empty="Takes nothing" phone={phone} />
        <Members title="Returns" declaration={output} empty="Returns nothing" phone={phone} />
      </div>
      {phone && <div className="flex shrink-0 gap-2 border-t border-border px-4 pt-3 pb-[max(env(safe-area-inset-bottom),12px)]">{actions}</div>}
    </article>
  );
}

function Members({ title, declaration, empty, phone }: { title: string; declaration?: Declaration; empty: string; phone?: boolean }) {
  if (!declaration) return null;
  const members = declarationMembers(declaration.text);

  return (
    <section aria-label={title} className="flex shrink-0 flex-col">
      <h3 className="m-0 mb-1.5 flex items-baseline gap-2 text-xs font-medium text-muted-foreground">
        {title}
        <span className="font-mono">{declaration.name}</span>
      </h3>
      {members === undefined ? (
        <pre className="m-0 overflow-x-auto rounded-lg bg-card px-3.5 py-3 font-mono text-xs leading-relaxed text-foreground">{declaration.text}</pre>
      ) : members.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{empty}</p>
      ) : (
        members.map((member) => <MemberRow key={member.name} member={member} phone={phone} />)
      )}
    </section>
  );
}

function MemberRow({ member, phone }: { member: DeclarationMember; phone?: boolean }) {
  return (
    <div
      className={cn("border-t border-border py-2", phone ? "flex flex-col gap-0.5" : "grid grid-cols-[minmax(0,240px)_minmax(0,200px)_minmax(0,1fr)] gap-4")}
    >
      <span className="truncate font-mono text-[13px] text-foreground">{member.name}</span>
      <span className="font-mono text-xs break-words text-[var(--code-type)]">{member.type}</span>
      <MemberDoc doc={member.doc} />
    </div>
  );
}

// Only where the API said so: a mark read off a method's name is a guess, and a column
// of guesses on a gRPC app said every method wrote.
// The app folds what TypeScript can't say into the doc as bracketed notes
// ("[required]", "[query parameter]"); they read as tags beside the sentence.
function MemberDoc({ doc }: { doc?: string }) {
  if (!doc) return <span />;
  const tags = [...doc.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1]);
  const text = doc.replace(/\s*\[[^\]]+\]/g, "").trim();
  return (
    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] leading-snug text-muted-foreground">
      {text && <span>{text}</span>}
      {tags.map((tag) => (
        <span key={tag} className="rounded bg-muted px-1.5 py-px text-[11px] text-foreground/80">
          {tag}
        </span>
      ))}
    </span>
  );
}

function EffectMark({ effect }: { effect: MethodEffect }) {
  if (!effect.certain) return null;
  const read = effect.read;
  return (
    <span className={cn("shrink-0 font-sans text-[11px] font-normal", read ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400")}>
      {read ? "read" : "write"}
    </span>
  );
}

function AppState({ app, onRecompile }: { app: App; onRecompile: () => void }) {
  if (app.compilation.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3 px-6 py-6">
        <p className="m-0 max-w-[680px] text-sm whitespace-pre-line text-destructive">{app.compilation.error ?? "Compilation failed"}</p>
        <Button variant="outline" size="sm" onClick={onRecompile}>
          <RotateCw size={15} />
          Recompile
        </Button>
      </div>
    );
  }
  if (!isReady(app.compilation.status)) {
    return (
      <div className="flex items-center gap-2 px-6 py-6 text-sm text-muted-foreground">
        <Spinner size="sm" />
        Compiling
      </div>
    );
  }
  return <Notice>This app has no methods</Notice>;
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center bg-background p-6 text-sm text-muted-foreground">{children}</div>;
}

// The list has a line per method, so it says what the first sentence says.
function firstSentence(doc: string): string {
  const line = doc.trim().split("\n")[0];
  const end = line.search(/\.(\s|$)/);
  return end === -1 ? line : line.slice(0, end + 1);
}
