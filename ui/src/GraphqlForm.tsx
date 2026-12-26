import { CircleAlert, CircleCheck, CircleX, RefreshCw, ShieldCheck, TriangleAlert, Variable, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./components/button";
import { IconButton } from "./components/icon-button";
import { AppNameField } from "./AppNameField";
import { ReadingRow } from "./InspectStatus";
import { FormSection } from "./FormSection";
import { VariableSuggestInput } from "./VariableSuggestInput";
import { buildApp, CustomFormProps } from "./appTypes";
import { cn } from "./cn";
import { PHONE_QUERY } from "./phone";
import { useMediaQuery } from "./useMediaQuery";
import { AUTH_BEARER, AUTH_NONE, AUTH_OAUTH, deriveAppName } from "./mcpServer";
import { isReadableUrl, joinReading, remember, uniqueAppName } from "./appForms";
import { pluralCount } from "./plural";
import { KnownServer, knownGraphqlServers, knownServerFor, matchingServers } from "./knownServers";
import { ClearButton, KnownChip, KnownList, KnownMarks, knownMarksPadding } from "./KnownList";
import { GraphqlApp, GraphqlProblem, GraphqlProblemKind, GraphqlServer, InspectGraphqlResponse } from "./server/api";
import { getApiClient } from "./server/connection";
import { rpcErrorMessage } from "./rpcMessage";
import { SignInState, followSignIn } from "./SignIn";
import { AuthenticationSection, withEndpoint } from "./McpForm";
import { isWailsEnvironment } from "./wails";

type ReadState =
  { status: "idle" } | { status: "reading" } | { status: "read"; server: GraphqlServer; signedIn: boolean } | { status: "problem"; problem: GraphqlProblem };

function graphqlApp(parameters: Record<string, string>): GraphqlApp | undefined {
  const app = buildApp("", "graphql", parameters, {});
  return app.app.oneofKind === "graphql" ? app.app.graphql : undefined;
}

const READ_DEBOUNCE_MS = 600;

const inspected = new Map<string, GraphqlServer>();
const reading = new Map<string, Promise<InspectGraphqlResponse>>();

function inspectionKey(parameters: Record<string, string>): string {
  return (parameters.url ?? "").trim();
}

function inspect(key: string, graphql: GraphqlApp | undefined): Promise<InspectGraphqlResponse> {
  return joinReading(reading, key, () =>
    getApiClient()
      .inspectGraphql({ graphql })
      .then(({ response }) => response),
  );
}

// The kinds that say the server wants a credential before it describes itself.
const WANTS_CREDENTIAL = new Set([
  GraphqlProblemKind.GRAPHQL_PROBLEM_UNAUTHORIZED,
  GraphqlProblemKind.GRAPHQL_PROBLEM_FORBIDDEN,
  GraphqlProblemKind.GRAPHQL_PROBLEM_INTROSPECTION,
]);

// GraphqlForm is the New/Edit form for a GraphQL app. It asks where the server is,
// and what follows is what the server's own schema said.
export function GraphqlForm({
  nameField,
  name,
  onNameChange,
  duplicateName,
  takenNames,
  parameters,
  onParametersChange,
  variables,
  readOnly,
  onSurfaceChange,
  onReadyChange,
  onReload,
}: CustomFormProps) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [state, setState] = useState<ReadState>({ status: "idle" });
  const [signIn, setSignIn] = useState<SignInState>({ status: "idle" });
  const parametersRef = useRef(parameters);
  parametersRef.current = parameters;
  const readIdRef = useRef(0);
  const [nameTouched, setNameTouched] = useState(Boolean(name));
  const typedRef = useRef(false);
  const [picker, setPicker] = useState(false);
  const [highlight, setHighlight] = useState(0);

  const url = parameters.url ?? "";
  const servers = knownGraphqlServers;
  const known = useMemo(() => knownServerFor(url, servers), [url, servers]);
  const offered = useMemo(() => matchingServers(url, servers), [url, servers]);
  const browserClient = isWailsEnvironment() ? undefined : known?.browserClient;
  const picking = picker && !readOnly && !known && offered.length > 0;
  const marks = !readOnly && !url.trim();
  const clearable = picker && !readOnly && url !== "";
  const server = state.status === "read" ? state.server : undefined;
  const problem = state.status === "problem" ? state.problem : undefined;
  const unresolved = problem?.kind === GraphqlProblemKind.GRAPHQL_PROBLEM_UNRESOLVED;
  const source = inspectionKey(parameters);

  const read = useCallback(async (options?: { fresh?: boolean }) => {
    const parameters = parametersRef.current;
    const key = inspectionKey(parameters);
    const readId = ++readIdRef.current;

    // A sign-in can go from the Variables view, so one is never vouched for from the cache.
    const signsIn = parameters.auth === AUTH_OAUTH;
    const cached = options?.fresh || signsIn ? undefined : inspected.get(key);
    if (cached) {
      setState({ status: "read", server: cached, signedIn: false });
      return;
    }

    setState({ status: "reading" });
    const failed = (detail: string): GraphqlProblem => ({ kind: GraphqlProblemKind.GRAPHQL_PROBLEM_UNSPECIFIED, message: "Couldn't read the server", detail });
    try {
      const response = await inspect(key, graphqlApp(parameters));
      if (readId !== readIdRef.current) return;
      if (response.server && !response.problem) {
        remember(inspected, key, response.server);
        setState({ status: "read", server: response.server, signedIn: signsIn });
      } else {
        setState({ status: "problem", problem: response.problem ?? failed("") });
      }
    } catch (error) {
      if (readId !== readIdRef.current) return;
      setState({ status: "problem", problem: failed(rpcErrorMessage(error)) });
    }
  }, []);

  const authorize = useCallback(async () => {
    const app = graphqlApp(parametersRef.current);
    if (await followSignIn((abort) => getApiClient().authorizeGraphql({ graphql: app }, { abort }), setSignIn)) read({ fresh: true });
  }, [read]);

  const forget = useCallback(async () => {
    try {
      await getApiClient().forgetGraphqlAuthorization({ graphql: graphqlApp(parametersRef.current) });
    } catch {
      // A token kaja could not drop is one the next call fails with, which is where that is said.
    }
    setSignIn({ status: "idle" });
    read({ fresh: true });
  }, [read]);

  useEffect(() => {
    const typed = typedRef.current;
    typedRef.current = false;

    if (!isReadableUrl(parametersRef.current.url ?? "")) {
      readIdRef.current++;
      setState({ status: "idle" });
      return;
    }
    if (!typed) {
      read();
      return;
    }
    const timer = setTimeout(() => read(), READ_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [source, read]);

  useEffect(() => setHighlight(0), [url]);

  useEffect(() => onSurfaceChange(server ? { count: server.queryCount + server.mutationCount } : undefined), [server, onSurfaceChange]);

  useEffect(() => {
    if (nameTouched) return;
    if (!server) {
      onNameChange("");
      return;
    }
    const endpoint = parametersRef.current.url ?? "";
    const derived = uniqueAppName(deriveAppName(endpoint, knownServerFor(endpoint, servers)?.name ?? ""), takenNames);
    if (derived) onNameChange(derived);
  }, [server, nameTouched, takenNames, onNameChange, servers]);

  useEffect(() => setSignIn({ status: "idle" }), [source]);

  // A server that won't describe itself without a credential is asking for one: the
  // sign-in where Kaja knows how, a token everywhere else.
  useEffect(() => {
    if (readOnly || !problem || !WANTS_CREDENTIAL.has(problem.kind)) return;
    const wanted = knownServerFor(parametersRef.current.url ?? "", servers) ? AUTH_OAUTH : AUTH_BEARER;
    onParametersChange((previous) => ((previous.auth ?? "") === "" ? { ...previous, auth: wanted } : previous));
  }, [problem, readOnly, servers, onParametersChange]);

  useEffect(() => {
    onReadyChange((Boolean(server) || unresolved) && isReadableUrl(parametersRef.current.url ?? ""));
  }, [server, unresolved, url, onReadyChange]);

  const setParameter = (key: string, value: string) => onParametersChange((previous) => ({ ...previous, [key]: value }));

  const pick = (chosen: KnownServer) => {
    setPicker(false);
    typedRef.current = false;
    onParametersChange((previous) => ({ ...previous, url: chosen.endpoint, auth: AUTH_OAUTH }));
  };

  const auth = (parameters.auth ?? "").trim() || ((parameters.token ?? "").trim() ? AUTH_BEARER : AUTH_NONE);
  const showSubscriptions = Boolean(server && server.subscriptionCount > 0) || Boolean(parameters.subscriptionUrl);
  const showAuthentication = Boolean(server) || auth === AUTH_OAUTH || Boolean(problem && WANTS_CREDENTIAL.has(problem.kind));

  return (
    <div className={cn("flex flex-col", phone ? "gap-5" : "gap-7")}>
      <FormSection lead fields={["url"]}>
        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium text-foreground" htmlFor="graphql-url">
            GraphQL endpoint
          </label>

          <div className="relative">
            <VariableSuggestInput
              id="graphql-url"
              value={url}
              onValueChange={(value) => {
                typedRef.current = true;
                onParametersChange((previous) => withEndpoint(previous, value));
              }}
              variables={variables}
              placeholder="https://example.com/graphql"
              inputMode="url"
              disabled={readOnly}
              className={clearable ? "pr-9" : known ? "pr-28" : marks ? knownMarksPadding(servers.length, phone) : undefined}
              trailingAction={
                clearable ? (
                  <ClearButton
                    onClear={() => {
                      typedRef.current = true;
                      onParametersChange((previous) => withEndpoint(previous, ""));
                    }}
                  />
                ) : known ? (
                  <KnownChip entry={known} />
                ) : (
                  marks && <KnownMarks entries={servers} inputId="graphql-url" open={picking} onOpen={() => setPicker(true)} />
                )
              }
              onFocus={() => setPicker(true)}
              onBlur={() => setPicker(false)}
              onKeyDown={(event) => {
                if (picking && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                  event.preventDefault();
                  setHighlight((previous) => (previous + (event.key === "ArrowDown" ? 1 : offered.length - 1)) % offered.length);
                  return;
                }
                if (picking && event.key === "Escape") {
                  event.preventDefault();
                  setPicker(false);
                  return;
                }
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (picking) pick(offered[highlight % offered.length]);
                else read({ fresh: true });
              }}
            />
            {picking && (
              <KnownList
                heading="Servers Kaja is set up for"
                note="sign-in ready"
                entries={offered.map((entry) => ({
                  name: entry.name,
                  address: entry.endpoint,
                  mark: entry.mark,
                  note: entry.browserClient && !isWailsEnvironment() ? "your client ID" : undefined,
                }))}
                query={url}
                highlight={highlight % offered.length}
                onHighlight={setHighlight}
                onPick={(index) => pick(offered[index])}
                footer={
                  !url.trim() || isReadableUrl(url) ? (
                    <>
                      Or paste any endpoint. <span className="font-mono">{"${VARIABLES}"}</span> work here too.
                    </>
                  ) : (
                    "Nothing typed here is a URL yet, so no server has been reached."
                  )
                }
              />
            )}
          </div>

          {state.status === "reading" && (
            <ReadingRow
              label="Reading the schema…"
              onCancel={() => {
                readIdRef.current++;
                setState({ status: "idle" });
              }}
            />
          )}
          {server && (
            <ServerSummary
              server={server}
              onRefresh={() => {
                read({ fresh: true });
                onReload?.();
              }}
            />
          )}
          {problem && <ProblemBanner problem={problem} readOnly={readOnly} onRetry={() => read({ fresh: true })} />}
        </div>
      </FormSection>

      {(server || unresolved) && (nameField || unresolved) && (
        <FormSection>
          <AppNameField
            id="graphql-name"
            name={name}
            onNameChange={(value) => {
              setNameTouched(true);
              onNameChange(value);
            }}
            duplicate={duplicateName}
            readOnly={readOnly}
            caption={nameTouched || !server ? undefined : "From the endpoint."}
          />
        </FormSection>
      )}

      {showAuthentication && (
        <FormSection fields={["auth", "clientId", "scope", "apiKeyName", "token"]}>
          <AuthenticationSection
            selected={auth}
            onSelect={(value) => onParametersChange((previous) => ({ ...previous, auth: value }))}
            known={known}
            parameters={parameters}
            onParameterChange={setParameter}
            variables={variables}
            readOnly={readOnly}
            signedIn={state.status === "read" && state.signedIn}
            signIn={signIn}
            onSignIn={authorize}
            onSignOut={forget}
            clientNote={
              browserClient ??
              "A GraphQL server says nothing about where it signs in, so this works where the endpoint's own host describes an authorization server."
            }
            ownClientOnly={Boolean(browserClient)}
          />
        </FormSection>
      )}

      {showSubscriptions && (
        <FormSection fields={["subscriptionUrl"]}>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium text-foreground" htmlFor="graphql-subscription-url">
              Subscription endpoint
            </label>
            <VariableSuggestInput
              id="graphql-subscription-url"
              value={parameters.subscriptionUrl ?? ""}
              onValueChange={(value) => setParameter("subscriptionUrl", value)}
              variables={variables}
              placeholder={url.trim().replace(/^http/, "ws")}
              disabled={readOnly}
            />
            <p className="text-xs text-muted-foreground">Only needed where subscriptions are served at another address.</p>
          </div>
        </FormSection>
      )}
    </div>
  );
}

function ServerSummary({ server, onRefresh }: { server: GraphqlServer; onRefresh: () => void }) {
  const parts = [`${server.queryCount} ${server.queryCount === 1 ? "query" : "queries"}`, pluralCount(server.mutationCount, "mutation")];
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <CircleCheck size={15} className="shrink-0 text-emerald-700 dark:text-emerald-400" />
      <span className="min-w-0 truncate">
        <span className="text-foreground">{parts.join(" · ")}</span> read by introspection
        {server.subscriptionCount > 0 && ` · ${pluralCount(server.subscriptionCount, "subscription")}`}
      </span>
      <IconButton icon={RefreshCw} aria-label="Reload from server" variant="ghost" size="xs" className="ml-auto shrink-0" onClick={onRefresh} />
    </div>
  );
}

function ProblemBanner({ problem, readOnly, onRetry }: { problem: GraphqlProblem; readOnly: boolean; onRetry: () => void }) {
  const unresolved = problem.kind === GraphqlProblemKind.GRAPHQL_PROBLEM_UNRESOLVED;
  const step = problem.kind === GraphqlProblemKind.GRAPHQL_PROBLEM_SIGN_IN || unresolved;
  const warning = WANTS_CREDENTIAL.has(problem.kind);
  const Icon: LucideIcon = unresolved
    ? Variable
    : step
      ? ShieldCheck
      : warning
        ? TriangleAlert
        : problem.kind === GraphqlProblemKind.GRAPHQL_PROBLEM_NOT_GRAPHQL
          ? CircleAlert
          : CircleX;

  return (
    <div
      className={cn(
        "flex items-start gap-2 max-sm:flex-wrap rounded-md border px-3 py-2",
        step ? "border-border bg-card" : warning ? "border-amber-500/40 bg-amber-500/10" : "border-destructive/40 bg-destructive/10",
      )}
    >
      <div className={cn("pt-0.5", step ? "text-muted-foreground" : warning ? "text-amber-700 dark:text-amber-400" : "text-destructive")}>
        <Icon size={15} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm text-foreground">{problem.message}</p>
        {problem.detail && <p className="break-words font-mono text-xs text-muted-foreground">{problem.detail}</p>}
      </div>
      {!readOnly && !step && (
        <div className="ml-auto flex shrink-0 items-center gap-2 max-sm:w-full max-sm:pl-[23px]">
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
