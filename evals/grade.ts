import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { ToolCall } from "./harness";

export interface Check {
  id: string;
  pass: boolean;
  detail: string;
}

export interface Grade {
  pass: boolean;
  checks: Check[];
  metrics: Record<string, number>;
}

const looks = new Set(["list_services", "describe_method", "describe_type", "inspect_api"]);
const writes = new Set(["write_script", "create_script", "run_script"]);
const secretNames = /token|secret|password|api[_-]?key|authorization|bearer/i;

function scriptsIn(dir: string, root = dir): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return scriptsIn(path, root);
    }
    return name.endsWith(".ts") ? [relative(root, path)] : [];
  });
}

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

export function grade(calls: ToolCall[], workspaceDir: string, agent: { costUsd?: number; turns?: number; durationMs: number }): Grade {
  const checks: Check[] = [];
  const check = (id: string, pass: boolean, detail: string) => checks.push({ id, pass, detail });

  let apps: any[] = [];
  try {
    apps = JSON.parse(readFileSync(join(workspaceDir, "kaja.json"), "utf8")).apps ?? [];
  } catch {}
  check("app_added", apps.length > 0, apps.length ? apps.map((app) => app.name).join(", ") : "kaja.json has no app");

  const firstLook = calls.findIndex((call) => looks.has(call.tool));
  const firstWrite = calls.findIndex((call) => writes.has(call.tool));
  check(
    "looked_before_writing",
    firstWrite < 0 || (firstLook >= 0 && firstLook < firstWrite),
    firstWrite < 0 ? "wrote nothing" : firstLook < 0 ? "never read the API's methods or types" : `call ${firstLook + 1} read, call ${firstWrite + 1} wrote`,
  );

  const scripts = scriptsIn(workspaceDir);
  check("scripts_saved", scripts.length > 0, scripts.length ? scripts.join(", ") : "no script was saved");

  const runs = calls.filter((call) => call.tool === "run_script");
  // A script was run if it ran by path, or inline as the very text that was saved.
  const lastRunOf = new Map<string, ToolCall>();
  for (const script of scripts) {
    const saved = readFileSync(join(workspaceDir, script), "utf8").trim();
    const run = runs.findLast((item) => item.arguments.path === script || (typeof item.arguments.code === "string" && item.arguments.code.trim() === saved));
    if (run) {
      lastRunOf.set(script, run);
    }
  }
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

  const metrics: Record<string, number> = {
    tool_calls: calls.length,
    runs: runs.length,
    broken_runs: runs.filter((run) => troubles(run).length > 0).length,
    failed_calls: runs.reduce((sum, run) => sum + failedCalls(run), 0),
    failed_calls_in_saved: [...lastRunOf.values()].reduce((sum, run) => sum + failedCalls(run), 0),
    scripts: scripts.length,
    seconds: Math.round(agent.durationMs / 1000),
  };
  if (agent.turns !== undefined) {
    metrics.turns = agent.turns;
  }
  if (agent.costUsd !== undefined) {
    metrics.cost_usd = Math.round(agent.costUsd * 100) / 100;
  }
  return { pass: checks.every((item) => item.pass), checks, metrics };
}

// Grades a finished run again, for when a check changes: bun evals/grade.ts evals/runs/<time>/<run>
if (import.meta.main) {
  const dir = process.argv[2];
  const calls: ToolCall[] = readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const before = JSON.parse(readFileSync(join(dir, "grade.json"), "utf8"));
  const result = grade(calls, join(dir, "workspace"), { costUsd: before.metrics.cost_usd, turns: before.metrics.turns, durationMs: before.metrics.seconds * 1000 });
  console.log(JSON.stringify(result, null, 2));
}
