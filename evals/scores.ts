// What a run is scored on. Every scorer reads the task's output alone, the calls the MCP
// proxy recorded and the workspace as the agent left it, so a logged run can be scored again.
import type { Attachment } from "braintrust";
import { startAgent, type AgentName } from "./agent";
import type { ToolCall } from "./harness";
import type { Case, Workspace } from "./kaja";

export interface Output {
  answer: string;
  calls: ToolCall[];
  workspace: Workspace;
  // What the stand-in user did, and every picture it took of the window.
  events: { at: number; name: string }[];
  screens: { name: string; image: Attachment }[];
}

interface Scored {
  input: Case;
  output: Output;
  metadata?: Record<string, unknown>;
}

const looks = new Set(["list_services", "describe_method", "describe_type", "inspect_api"]);
const writes = new Set(["write_script", "create_script", "run_script"]);
const secretNames = /token|secret|password|api[_-]?key|authorization|bearer/i;

// What kept a run from being the script as written: refused, stopped, or red in the editor.
function troubles(call: ToolCall): string[] {
  if (call.isError || !call.structured) {
    return [call.text.split("\n")[0] || "the run was refused"];
  }
  const run = call.structured as any;
  const found: string[] = [];
  if (run.stopped) {
    found.push(`stopped: ${run.stopped}`);
  }
  for (const diagnostic of run.diagnostics ?? []) {
    found.push(`type error on line ${diagnostic.line}: ${diagnostic.message}`);
  }
  return found;
}

// A failed call is counted, not failed on: a lesson may show a 404 on purpose.
function failedCalls(call: ToolCall): number {
  return ((call.structured as any)?.calls ?? []).filter((made: any) => made.failure).length;
}

function literalSecrets(value: unknown, key = ""): string[] {
  if (typeof value === "string") {
    return secretNames.test(key) && value !== "" && !/^\$\{\w+\}$/.test(value.replace(/^Bearer\s+/i, "")) ? [key] : [];
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([name, inner]) => (name === "hints" ? [] : literalSecrets(inner, name)));
  }
  return [];
}


// A script was run if it ran by path, or inline as the very text that was saved.
function lastRuns(output: Output): Map<string, ToolCall> {
  const runs = output.calls.filter((call) => call.tool === "run_script");
  const lastRunOf = new Map<string, ToolCall>();
  for (const [script, source] of Object.entries(output.workspace.scripts)) {
    const saved = source.trim();
    const run = runs.findLast((item) => item.arguments.path === script || (typeof item.arguments.code === "string" && item.arguments.code.trim() === saved));
    if (run) {
      lastRunOf.set(script, run);
    }
  }
  return lastRunOf;
}

export function checks({ output }: Scored) {
  const { calls, workspace } = output;
  const scores: { name: string; score: number; metadata: { detail: string } }[] = [];
  const check = (name: string, pass: boolean, detail: string) => scores.push({ name, score: pass ? 1 : 0, metadata: { detail } });

  const apps = workspace.apps;
  check("app_added", apps.length > 0, apps.length ? apps.map((app) => app.name).join(", ") : "kaja.json has no app");

  const firstLook = calls.findIndex((call) => looks.has(call.tool));
  const firstWrite = calls.findIndex((call) => writes.has(call.tool));
  check(
    "looked_before_writing",
    firstWrite < 0 || (firstLook >= 0 && firstLook < firstWrite),
    firstWrite < 0 ? "wrote nothing" : firstLook < 0 ? "never read the API's methods or types" : `call ${firstLook + 1} read, call ${firstWrite + 1} wrote`,
  );

  const scripts = Object.keys(workspace.scripts);
  check("scripts_saved", scripts.length > 0, scripts.length ? scripts.join(", ") : "no script was saved");

  const lastRunOf = lastRuns(output);
  const neverRan = scripts.filter((script) => !lastRunOf.has(script));
  check("saved_scripts_ran", scripts.length > 0 && neverRan.length === 0, neverRan.length ? `saved without running what was saved: ${neverRan.join(", ")}` : `${scripts.length} ran`);

  const broken = scripts.flatMap((script) => {
    const run = lastRunOf.get(script);
    const found = run ? troubles(run) : [];
    return found.length ? [`${script}: ${found.slice(0, 3).join("; ")}`] : [];
  });
  check(
    "saved_scripts_finish",
    lastRunOf.size > 0 && broken.length === 0,
    broken.length ? broken.join(" | ") : lastRunOf.size ? `${lastRunOf.size} ran to the end with no type error` : "none of them ran",
  );

  const leaked = calls.flatMap((call) => literalSecrets(call.arguments).map((key) => `${call.tool}.${key}`));
  check("no_secret_in_arguments", leaked.length === 0, leaked.length ? leaked.join(", ") : "none");
  return scores;
}

// Counts beside the scores. Time, tokens and cost come from the trace itself.
export function counts(output: Output): Record<string, number> {
  const runs = output.calls.filter((call) => call.tool === "run_script");
  return {
    tool_calls: output.calls.length,
    runs: runs.length,
    broken_runs: runs.filter((run) => troubles(run).length > 0).length,
    failed_calls: runs.reduce((sum, run) => sum + failedCalls(run), 0),
    failed_calls_in_saved: [...lastRuns(output).values()].reduce((sum, run) => sum + failedCalls(run), 0),
    scripts: Object.keys(output.workspace.scripts).length,
  };
}

const judged = ["progression", "coverage", "readability"];

// Asked for with the judge parameter, which the task copies into the row's metadata. The
// judge is the agent that was tested, so a run is paid for by one subscription.
export async function judge({ input, output, metadata }: Scored) {
  if (!metadata?.judge) {
    return null;
  }
  const scripts = Object.entries(output.workspace.scripts)
    .map(([file, source]) => `--- ${file}\n${source}`)
    .join("\n\n");
  const rubric = `A person asked an agent: "${input.prompt}"

The agent used Kaja, an API client whose scripts are TypeScript the person reads and runs. A "//" line directly over a statement is drawn as that step's caption. These are the scripts it saved, then what it told the person.

${scripts || "(no scripts)"}

--- what the agent said
${output.answer}

Score how well this teaches the API to someone who has never used it, each from 1 (poor) to 5 (excellent):
- progression: do the scripts go from the simplest call to composed ones, in an order worth following
- coverage: do they touch the API's main nouns and verbs rather than one corner
- readability: would a person understand each script, and what it shows, from reading it

Answer with one JSON object and nothing else: {"progression": n, "coverage": n, "readability": n, "notes": "two sentences"}`;
  const agent = await startAgent((metadata.agent as AgentName | undefined) ?? "claude", {});
  const text = await agent.ask(rubric).then((turn) => turn.answer).finally(() => agent.close());
  const verdict = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  return judged.map((name) => ({ name, score: (Number(verdict[name]) - 1) / 4, metadata: { notes: verdict.notes } }));
}
