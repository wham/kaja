import type { File, Node } from "@babel/types";
import { runtimeNames } from "./scriptBindings";
import { inputParameters, ScriptParameters } from "./scriptInputs";
import { RunReference, runReference } from "./scriptRuns";
import { scriptShape, ScriptShape } from "./scriptShape";
import { memberAccess, parseScript, walk } from "./scriptSyntax";

/** A module the script names, in any of the ways a script can name one. */
export interface ModuleReference {
  specifier: string;
  /** Offsets of the literal, quotes included. */
  start: number;
  end: number;
}

/** What a script depends on and what it makes, read off one parse. */
export interface ScriptFacts {
  modules: readonly ModuleReference[];
  runs: readonly RunReference[];
  parameters: ScriptParameters;
  shape: ScriptShape;
  /** Whether it reaches something its imports don't name: a fetch, another script, a computed import. */
  reachesElsewhere: boolean;
}

// Several readers ask about the same text in one beat, and a rename asks about every
// draft at once. Keyed by the text, so nothing has to say when an entry is stale.
const KEPT = 64;
const kept = new Map<string, ScriptFacts | undefined>();

/** Undefined where the script doesn't parse. */
export function scriptFacts(code: string): ScriptFacts | undefined {
  const held = kept.has(code);
  const facts = held ? kept.get(code) : readFacts(code);
  kept.delete(code);
  kept.set(code, facts);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return facts;
}

function readFacts(code: string): ScriptFacts | undefined {
  const file = parseScript(code);
  if (!file) return undefined;
  return { ...references(file, code), parameters: inputParameters(file), shape: scriptShape(file) };
}

function references(file: File, code: string): Pick<ScriptFacts, "modules" | "runs" | "reachesElsewhere"> {
  // A file mid-edit may not have written the import yet, and the runtime is spelled
  // `kaja` everywhere it isn't aliased.
  const runtime = runtimeNames(file);
  const receivers = runtime.size > 0 ? runtime : new Set(["kaja"]);

  const modules: ModuleReference[] = [];
  const runs: RunReference[] = [];
  let reachesElsewhere = false;
  walk(file.program, (node) => {
    const source = moduleSource(node);
    if (source?.type === "StringLiteral") modules.push({ specifier: source.value, start: source.start!, end: source.end! });
    else if (source) reachesElsewhere = true;

    if (node.type === "Identifier" && node.name === "fetch") reachesElsewhere = true;
    const access = memberAccess(node);
    if (access?.name === "run" && access.object.type === "Identifier" && receivers.has(access.object.name)) reachesElsewhere = true;

    const run = runReference(node, receivers, code);
    if (run) runs.push(run);
  });
  return { modules, runs, reachesElsewhere };
}

function moduleSource(node: Node): Node | undefined {
  if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || node.type === "ExportNamedDeclaration") {
    return node.source ?? undefined;
  }
  return node.type === "ImportExpression" ? node.source : undefined;
}

/** Whether a module specifier addresses an app, by its name or by a path under it. */
export function namesApp(specifier: string, appName: string): boolean {
  return specifier === appName || specifier.startsWith(appName + "/");
}

/**
 * Whether the app is all the script is for. A script that doesn't parse, or that could
 * still do something with the app gone, is not.
 */
export function usesOnlyApp(code: string, appName: string): boolean {
  const facts = scriptFacts(code);
  if (!facts || facts.reachesElsewhere) return false;
  const apps = facts.modules.filter(({ specifier }) => specifier !== "kaja" && specifier !== "./kaja");
  return apps.length > 0 && apps.every(({ specifier }) => namesApp(specifier, appName));
}
