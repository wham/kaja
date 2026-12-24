import type { Node } from "@babel/types";
import { scriptFacts } from "./scriptFacts";
import { compareScriptNames, isLinkedScript, linkName } from "./scriptLink";
import { isCall, literalText, memberAccess } from "./scriptSyntax";

/**
 * The scripts a script says it can reach: every `kaja.run("…")` in it, and where the
 * name sits.
 *
 * A destination is a name rather than a handle, so nothing in the language checks it —
 * a script whose target was renamed goes on compiling and fails at the click. Reading
 * the names off the AST is what gives the three answers around that one rule: the
 * squiggle over a name that reaches nothing, the completion inside the quotes, and the
 * rewrite a rename makes. All three resolve through `isLinkedScript`, which is what the
 * click itself resolves through, so none of them can disagree with what clicking does.
 *
 * The AST rather than a pattern over the text, for scriptInputs' reason: `kaja` is an
 * ordinary local binding, and a `kaja.run` in a comment or a string is not a
 * destination. A name the script computes is left alone rather than guessed at.
 */
export interface RunReference {
  /** The name between the quotes, as it is written. */
  name: string;
  /** Offsets of the contents, so a rewrite or a marker covers the name and not its quotes. */
  start: number;
  end: number;
}

/** The destination a node names, where it is a `kaja.run("…")`. */
export function runReference(node: Node, receivers: Set<string>, code: string): RunReference | undefined {
  if (!isCall(node)) return undefined;
  const callee = memberAccess(node.callee);
  if (callee?.name !== "run" || callee.object.type !== "Identifier" || !receivers.has(callee.object.name)) return undefined;
  return contents(node.arguments[0], code);
}

/** Every destination the script names, in source order, or undefined where it doesn't parse. */
export function readRunReferences(code: string): readonly RunReference[] | undefined {
  return scriptFacts(code)?.runs;
}

/** The destination the cursor is inside, which is where a script name is being typed. */
export function runNameAt(code: string, offset: number): RunReference | undefined {
  return readRunReferences(code)?.find((reference) => offset >= reference.start && offset <= reference.end);
}

/**
 * The destinations that reach nothing, against the names the scripts folder holds.
 * A blank one is left out: it is a script that named no script, which is what the run
 * itself refuses by name.
 */
export function unresolvedIn(references: readonly RunReference[], scriptNames: string[]): RunReference[] {
  return references.filter((reference) => reference.name !== "" && !scriptNames.some((script) => isLinkedScript(script, reference.name)));
}

/**
 * The same code with every destination a rename broke pointing at where its script went.
 *
 * `scripts` are the names the listing holds, whether or not it has caught up with the
 * renames. A bare name can fit files in several folders and reaches the first of them,
 * so it is followed only where the renamed script is the one it reached. A name that
 * still reaches that script is left exactly as it was.
 */
export function remapRunReferences(code: string, renames: Map<string, string>, scripts: readonly string[]): string {
  if (renames.size === 0) return code;
  const moved = new Set([...renames.keys(), ...renames.values()]);
  const others = scripts.filter((script) => !moved.has(script));
  const before = [...others, ...renames.keys()].sort(compareScriptNames);
  const after = [...others, ...renames.values()].sort(compareScriptNames);
  let next = code;
  // Back to front, so an earlier edit cannot move a later one's offsets.
  for (const { name, start, end } of (readRunReferences(code) ?? []).toReversed()) {
    const reaches = (names: string[]) => names.find((script) => isLinkedScript(script, name));
    const from = reaches(before);
    const to = from === undefined ? undefined : renames.get(from);
    if (to === undefined || reaches(after) === to) continue;
    // The extension is optional in a link and whoever wrote it chose, so the rewrite
    // says the new name the way the old one was said.
    next = next.slice(0, start) + (name.endsWith(".ts") ? `${linkName(to)}.ts` : linkName(to)) + next.slice(end);
  }
  return next;
}

function contents(node: Node | undefined, code: string): RunReference | undefined {
  if (!node || literalText(node) === undefined) return undefined;
  const from = node.start! + 1;
  const to = node.end! - 1;
  const name = code.slice(from, to);
  // An escape makes what is written and what it means two different strings, and a
  // script name needs neither: the disk resolves a relative, forward-slashed name.
  return name.includes("\\") ? undefined : { name, start: from, end: to };
}
