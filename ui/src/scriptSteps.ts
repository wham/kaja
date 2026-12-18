import type { Comment, File, Node, ObjectExpression, Statement } from "@babel/types";
import { runtimeNames } from "./scriptBindings";
import { isCall, keyName, literalText, memberAccess, parseScript, walk } from "./scriptSyntax";

/**
 * A script read as the steps it takes: one for each call it makes and each thing it
 * asks `kaja` for, in the order written, with everything between them wrapped as
 * code. It is a reading of the file and never a second form of it, so a step keeps
 * where it is written and nothing here can say something the source does not.
 */

export type StepKind = "call" | "fetch" | "input" | "ask" | "draw" | "approve" | "perfTest" | "pages" | "run" | "rateLimit" | "group" | "code";

export interface StepPart {
  // A label is a word of the step's own, a value is a literal the script wrote, and a
  // name is whatever the script computes there.
  role: "label" | "value" | "name";
  text: string;
  // Where a value is written.
  start?: number;
  end?: number;
  // The request field a computed name is sent as, which is where a run says what it was.
  key?: string;
  // Where the property a request's field is written as starts.
  property?: number;
}

export interface Step {
  kind: StepKind;
  title: string;
  // The `kaja` verb it is, as written.
  verb?: string;
  parts: StepPart[];
  // What the statement binds its answer to.
  result?: string;
  children?: Step[];
  from: number;
  to: number;
  // Where the expression a run reports against starts, which is how a step finds its mark.
  at?: number;
  // The receiver and method of a call, as written, and the module the receiver came from.
  service?: string;
  method?: string;
  module?: string;
  lines?: number;
  // What a table will be drawn as, as far as the script states it.
  table?: { title?: string; columns: string[] };
  // A text read off the comment over a step rather than drawn by a run.
  caption?: boolean;
}

interface Reading {
  code: string;
  runtime: Set<string>;
  services: Map<string, string>;
  comments?: Comment[];
}

const TEXT_LIMIT = 48;
const CHOICE_LIMIT = 6;

const ASKS = new Set(["askStr", "askInt", "askSelect", "askSelectMany"]);
const AT_ONCE = new Set(["all", "allSettled", "race", "any"]);

export function readSteps(code: string): Step[] | undefined {
  const file = parseScript(code);
  if (!file || ((file as { errors?: unknown[] }).errors?.length ?? 0) > 0) return undefined;
  const runtime = runtimeNames(file);
  const reading: Reading = { code, runtime: runtime.size > 0 ? runtime : new Set(["kaja"]), services: serviceNames(file), comments: file.comments ?? [] };
  return statementSteps(
    file.program.body.filter((statement) => statement.type !== "ImportDeclaration"),
    reading,
  );
}

/** What a step will do once the script is run, in the few words that fit after its name. */
export function stepHint(step: Step): string {
  const after = (count: number) =>
    step.parts
      .slice(count)
      .map((part) => part.text)
      .join(", ")
      .replace(/, (and \d+ more)$/, " $1");
  switch (step.verb) {
    case "askStr":
      return "type an answer";
    case "askInt":
      return "type a number";
    case "askSelect":
      return step.parts.length > 2 ? `pick one of ${after(2)}` : "pick one";
    case "askSelectMany":
      return step.parts.length > 2 ? `pick any of ${after(2)}` : "pick any";
    case "table": {
      if (step.table?.columns.length) return step.table.columns.join(", ");
      const rows = step.parts.findIndex((part) => part.role === "label" && part.text === "of");
      return rows === -1 ? "" : step.parts[rows + 1].text;
    }
    case "code":
      return after(0);
    default:
      return "";
  }
}

/** Whether the reading says anything the code does not say at a glance. */
export function hasSteps(steps: Step[] | undefined): boolean {
  return countSteps(steps ?? []) > 0;
}

/** A lone call is read faster as the code it is, so a script opens on its canvas from the second. */
export function opensOnCanvas(steps: Step[] | undefined): boolean {
  return countSteps(steps ?? []) > 1;
}

const CALLS = new Set<StepKind>(["call", "fetch", "code", "group"]);

/** Whether a run of it leaves anything to see beyond its calls. */
export function drawsBlocks(steps: Step[] | undefined): boolean {
  return (steps ?? []).some((step) => (!CALLS.has(step.kind) && !step.caption) || drawsBlocks(step.children));
}

function countSteps(steps: Step[]): number {
  return steps.reduce((count, step) => count + (step.kind === "code" || step.kind === "group" || step.caption ? 0 : 1) + countSteps(step.children ?? []), 0);
}

/**
 * Where a run reports against the script: every call it makes, every verb that draws,
 * and every loop, numbered in the order written. A mark is a position in that order
 * rather than an offset, so a run still reads onto a script whose values were edited
 * after it, and `shape` is what says the two are still the same script.
 */
export interface Mark {
  kind: "call" | "verb" | "loop";
  at: number;
  end: number;
  // What the runner wraps: the call, the verb's receiver, or the start of a loop's body.
  wrap: [from: number, to: number];
  // The loops it is written inside, outermost first.
  loops: number[];
}

export interface Marks {
  list: Mark[];
  byOffset: Map<number, number>;
  shape: string;
}

const DRAWS = new Set(["text", "code", "table", "approve", "perfTest", "rateLimit", ...ASKS]);
const LOOPS = new Set(["ForStatement", "ForOfStatement", "ForInStatement", "WhileStatement", "DoWhileStatement"]);

export function readMarks(code: string, file: File | undefined = parseScript(code)): Marks | undefined {
  if (!file) return undefined;
  const runtime = runtimeNames(file);
  const reading: Reading = { code, runtime: runtime.size > 0 ? runtime : new Set(["kaja"]), services: serviceNames(file) };
  const list: Mark[] = [];
  const labels: string[] = [];
  const bodies: { mark: number; from: number; to: number }[] = [];
  walk(file.program, (node) => {
    if (LOOPS.has(node.type)) {
      const body = (node as { body: Node }).body;
      if (body.type !== "BlockStatement") return;
      bodies.push({ mark: list.length, from: body.start!, to: body.end! });
      list.push({ kind: "loop", at: node.start!, end: node.end!, wrap: [body.start! + 1, body.start! + 1], loops: [] });
      labels.push("loop");
      return;
    }
    if (!isCall(node)) return;
    const site = siteOf(node, reading);
    if (!site) return;
    const receiver = site.kind === "verb" ? memberAccess(node.callee)!.object : node;
    list.push({ kind: site.kind, at: node.start!, end: node.end!, wrap: [receiver.start!, receiver.end!], loops: [] });
    labels.push(`${site.kind} ${site.name}`);
  });
  list.forEach((mark) => {
    mark.loops = bodies.filter((body) => body.from <= mark.at && mark.at < body.to).map((body) => body.mark);
  });
  return { list, byOffset: new Map(list.map((mark, index) => [mark.at, index])), shape: labels.join("\n") };
}

/** The marks some step reports. A verb inside another's arguments has none. */
export function placedMarks(steps: Step[], marks: Marks, placed: Set<number> = new Set()): Set<number> {
  for (const step of steps) {
    const mark = step.at === undefined ? undefined : marks.byOffset.get(step.at);
    if (mark !== undefined) placed.add(mark);
    placedMarks(step.children ?? [], marks, placed);
  }
  return placed;
}

// Whether a run has anything to say about this call, and under what name.
function siteOf(node: Node, reading: Reading): { kind: "call" | "verb"; name: string } | undefined {
  // An optional call is left alone: wrapping part of a chain changes where it short-circuits.
  if (node.type !== "CallExpression") return undefined;
  if (node.callee.type === "Identifier" && node.callee.name === "fetch") return { kind: "call", name: "fetch" };
  const callee = node.callee.type === "MemberExpression" ? memberAccess(node.callee) : undefined;
  if (!callee || callee.object.type !== "Identifier") return undefined;
  if (reading.services.has(callee.object.name)) return { kind: "call", name: `${callee.object.name}.${callee.name}` };
  if (isRuntime(callee.object, reading) && DRAWS.has(callee.name)) return { kind: "verb", name: callee.name };
  return undefined;
}

function serviceNames(file: File): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of file.program.body) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
    if (statement.source.value === "kaja" || statement.source.value === "./kaja") continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === "ImportSpecifier" && specifier.importKind !== "type") names.set(specifier.local.name, statement.source.value);
    }
  }
  return names;
}

function statementSteps(statements: Statement[], reading: Reading): Step[] {
  const steps: Step[] = [];
  let plain: Statement[] = [];
  const flush = () => {
    if (plain.length === 0) return;
    steps.push(codeStep(plain, reading));
    plain = [];
  };
  for (const statement of statements) {
    const read = hasMark(statement, reading) ? stepsOf(statement, reading) : [];
    const said = caption(statement, reading);
    if (read.length === 0 && !said) {
      plain.push(statement);
      continue;
    }
    flush();
    if (said) steps.push(said);
    if (read.length === 0) plain.push(statement);
    else steps.push(...read);
  }
  flush();
  return steps;
}

/**
 * The `//` lines directly over a statement, with no blank line between, read as the
 * text the canvas draws over its step. A comment beside code or after it says nothing.
 */
function caption(statement: Statement, reading: Reading): Step | undefined {
  const comments = reading.comments ?? [];
  let index = comments.findIndex((comment) => comment.end! <= statement.start! && reading.code.slice(comment.end!, statement.start!).trim() === "");
  if (index === -1) return undefined;
  const lines: Comment[] = [];
  for (let line = statement.loc!.start.line - 1; index >= 0; index--, line--) {
    const comment = comments[index];
    if (comment.type !== "CommentLine" || comment.loc!.end.line !== line || !ownLine(comment, reading.code)) break;
    lines.unshift(comment);
  }
  const text = lines
    .map((comment) => comment.value.replace(/^ /, ""))
    .join(" ")
    .trim();
  if (lines.length === 0 || text === "" || /^(@|eslint|prettier-ignore)/.test(text)) return undefined;
  return {
    kind: "draw",
    title: "Text",
    verb: "text",
    caption: true,
    parts: [{ role: "label", text }],
    from: lines[0].start!,
    to: lines[lines.length - 1].end!,
  };
}

function ownLine(comment: Comment, code: string): boolean {
  return code.slice(code.lastIndexOf("\n", comment.start! - 1) + 1, comment.start!).trim() === "";
}

function codeStep(statements: Statement[], reading: Reading): Step {
  const from = statements[0].start!;
  const to = statements[statements.length - 1].end!;
  const declared: string[] = [];
  const functions: string[] = [];
  for (const statement of statements) {
    if (statement.type === "FunctionDeclaration" && statement.id) functions.push(statement.id.name);
    if (statement.type === "VariableDeclaration") for (const declarator of statement.declarations) declared.push(...boundNames(declarator.id));
  }
  const parts: StepPart[] = functions.length === statements.length ? [{ role: "label", text: `function ${functions.join(", ")}` }] : [];
  return {
    kind: "code",
    title: "",
    parts,
    result: declared.length > 0 ? declared.join(", ") : undefined,
    from,
    to,
    lines: reading.code.slice(from, to).split("\n").length,
  };
}

function boundNames(pattern: Node): string[] {
  const names: string[] = [];
  walk(pattern, (node, parent) => {
    if (node.type !== "Identifier") return;
    // A key being renamed and a default's own expression bind nothing.
    if (parent?.type === "ObjectProperty" && parent.key === node && parent.value !== node) return;
    if (parent?.type === "AssignmentPattern" && parent.right === node) return;
    names.push(node.name);
  });
  return names;
}

function stepsOf(statement: Statement, reading: Reading): Step[] {
  const block = (node: Statement) => statementSteps(node.type === "BlockStatement" ? node.body : [node], reading);
  const group = (title: string, header: string | undefined, node: Node, children: Step[]): Step => ({
    kind: "group",
    title,
    parts: header ? [{ role: "name", text: short(header) }] : [],
    children,
    from: node.start!,
    to: node.end!,
  });

  const loop = (title: string, header: string | undefined, node: Node, children: Step[]): Step => ({
    ...group(title, header, node, children),
    at: node.start!,
  });

  switch (statement.type) {
    case "BlockStatement":
      return statementSteps(statement.body, reading);
    case "IfStatement": {
      const steps = [...expressionSteps(statement.test, reading), group("If", text(statement.test, reading), statement, block(statement.consequent))];
      if (statement.alternate) {
        if (statement.alternate.type === "IfStatement") steps.push(...stepsOf(statement.alternate, reading));
        else steps.push(group("Otherwise", undefined, statement.alternate, block(statement.alternate)));
      }
      return steps;
    }
    case "ForOfStatement":
    case "ForInStatement": {
      const item = statement.left.type === "VariableDeclaration" ? text(statement.left.declarations[0].id, reading) : text(statement.left, reading);
      const source = expressionSteps(statement.right, reading);
      if (source.length > 0) {
        source[source.length - 1].result = item;
        return [...source, loop("Each", item, statement, block(statement.body))];
      }
      return [loop("Each", `${item} of ${text(statement.right, reading)}`, statement, block(statement.body))];
    }
    case "ForStatement":
    case "WhileStatement":
    case "DoWhileStatement":
      return [loop("Repeat", statement.test ? text(statement.test, reading) : undefined, statement, block(statement.body))];
    case "TryStatement": {
      const steps = statementSteps(statement.block.body, reading);
      if (statement.handler) steps.push(group("On error", undefined, statement.handler, statementSteps(statement.handler.body.body, reading)));
      if (statement.finalizer) steps.push(group("Finally", undefined, statement.finalizer, statementSteps(statement.finalizer.body, reading)));
      return steps;
    }
    case "FunctionDeclaration":
      return [group("Function", statement.id?.name, statement, statementSteps(statement.body.body, reading))];
    case "VariableDeclaration": {
      const steps: Step[] = [];
      for (const declarator of statement.declarations) {
        const read = declarator.init ? expressionSteps(declarator.init, reading) : [];
        if (read.length === 0) {
          steps.push({
            kind: "code",
            title: "",
            parts: [],
            result: boundNames(declarator.id).join(", "),
            from: declarator.start!,
            to: declarator.end!,
            lines: 1,
          });
          continue;
        }
        bind(read, declarator.id, reading);
        steps.push(...read);
      }
      return steps;
    }
    case "ExpressionStatement": {
      const steps = expressionSteps(statement.expression, reading);
      if (statement.expression.type === "AssignmentExpression" && steps.length > 0) bind(steps, statement.expression.left, reading);
      return steps;
    }
    default:
      return expressionSteps(statement, reading);
  }
}

// Calls made at once into an array pattern are named one by one; anything else names
// the last step, which is the one whose answer the statement keeps.
function bind(steps: Step[], target: Node, reading: Reading): void {
  const last = steps[steps.length - 1];
  if (target.type === "ArrayPattern" && last.kind === "group" && last.children && last.children.length === target.elements.length) {
    target.elements.forEach((element, index) => {
      if (element) last.children![index].result = short(text(element, reading));
    });
    return;
  }
  last.result = short(text(target, reading));
}

function hasMark(node: Node, reading: Reading): boolean {
  let found = false;
  walk(node, (inner) => {
    if (found) return false;
    if (markOf(inner, reading)) found = true;
  });
  return found;
}

function expressionSteps(node: Node, reading: Reading): Step[] {
  const steps: Step[] = [];
  walk(node, (inner) => {
    if (inner.type === "LogicalExpression" && (inner.operator === "||" || inner.operator === "??")) {
      const left = expressionSteps(inner.left, reading);
      const right = expressionSteps(inner.right, reading);
      if (left.length === 1 && left[0].kind === "input" && right.length === 1 && right[0].kind === "ask") {
        steps.push({ ...left[0], parts: [...left[0].parts, { role: "label", text: "or ask" }, ...right[0].parts], to: inner.end!, at: right[0].at });
        return false;
      }
    }
    if (isCall(inner)) {
      const callee = memberAccess(inner.callee);
      const list = inner.arguments[0];
      if (callee && callee.object.type === "Identifier" && callee.object.name === "Promise" && AT_ONCE.has(callee.name) && list?.type === "ArrayExpression") {
        const children = list.elements.flatMap((element) => (element ? expressionSteps(element, reading) : []));
        if (children.length > 1) {
          steps.push({ kind: "group", title: "At once", parts: [], children, from: inner.start!, to: inner.end! });
          return false;
        }
      }
    }
    const step = markOf(inner, reading);
    if (!step) return;
    steps.push(step);
    return false;
  });
  return steps;
}

function markOf(node: Node, reading: Reading): Step | undefined {
  const range: { from: number; to: number; at?: number } = { from: node.start!, to: node.end! };
  const access = memberAccess(node);
  if (access) {
    // `kaja.input.repo`: the key is what is worth a step, so it is read from the outside.
    const inner = memberAccess(access.object);
    if (inner && isRuntime(inner.object, reading) && inner.name === "input") {
      return { kind: "input", title: "Input", verb: "input", parts: [{ role: "value", text: access.name }], ...range };
    }
    return undefined;
  }
  if (!isCall(node)) return undefined;
  if (siteOf(node, reading)) range.at = node.start!;
  const args = node.arguments as Node[];
  if (node.callee.type === "Identifier" && node.callee.name === "fetch") {
    const options = args[1]?.type === "ObjectExpression" ? args[1] : undefined;
    const method = options && literalText(property(options, "method"));
    return { kind: "fetch", title: "fetch", method: (method ?? "GET").toUpperCase(), parts: args[0] ? [valuePart(args[0], reading)] : [], ...range };
  }
  const callee = memberAccess(node.callee);
  if (!callee || callee.object.type !== "Identifier") return undefined;
  if (reading.services.has(callee.object.name)) {
    return {
      kind: "call",
      title: `${callee.object.name}.${callee.name}`,
      service: callee.object.name,
      method: callee.name,
      module: reading.services.get(callee.object.name),
      parts: args[0] ? requestParts(unwrap(args[0]), reading, "") : [],
      ...range,
    };
  }
  if (!isRuntime(callee.object, reading)) return undefined;
  const step = verbStep(callee.name, args, reading, range);
  return step && { ...step, verb: callee.name };
}

function verbStep(verb: string, args: Node[], reading: Reading, range: { from: number; to: number; at?: number }): Step | undefined {
  if (verb === "text") return { kind: "draw", title: "Text", parts: args[0] ? templateParts(args[0], reading) : [], ...range };
  if (verb === "code") return { kind: "draw", title: "Code", parts: args[0] ? [valuePart(args[0], reading)] : [], ...range };
  if (verb === "table") return tableStep(args, reading, range);
  if (ASKS.has(verb)) {
    const parts: StepPart[] = args[0] ? [valuePart(args[0], reading)] : [];
    const choices = args[1];
    if (verb !== "askStr" && verb !== "askInt" && choices) {
      parts.push({ role: "label", text: verb === "askSelectMany" ? "any of" : "from" });
      if (choices.type === "ArrayExpression" && choices.elements.every((element) => element && isLiteral(element))) {
        for (const element of choices.elements.slice(0, CHOICE_LIMIT)) parts.push(valuePart(element!, reading));
        if (choices.elements.length > CHOICE_LIMIT) parts.push({ role: "label", text: `and ${choices.elements.length - CHOICE_LIMIT} more` });
      } else {
        parts.push({ role: "name", text: short(text(choices, reading)) });
      }
    }
    return { kind: "ask", title: "Ask", parts, ...range };
  }
  if (verb === "approve") return { kind: "approve", title: "Approve", parts: [], children: args[0] ? expressionSteps(args[0], reading) : [], ...range };
  if (verb === "pages") return { kind: "pages", title: "Pages", parts: [], children: args[0] ? expressionSteps(args[0], reading) : [], ...range };
  if (verb === "perfTest") {
    const body = args[0] && isFunction(args[0]) ? args[0].body : undefined;
    const children = body ? (body.type === "BlockStatement" ? statementSteps(body.body, reading) : expressionSteps(body, reading)) : [];
    const options = args[1] && unwrap(args[1]);
    return { kind: "perfTest", title: "Load test", parts: options ? requestParts(options, reading, "") : [], children, ...range };
  }
  if (verb === "run") {
    const parts: StepPart[] = args[0] ? [valuePart(args[0], reading)] : [];
    if (args[1]?.type === "ObjectExpression") parts.push(...requestParts(args[1], reading, ""));
    return { kind: "run", title: "Link", parts, ...range };
  }
  if (verb === "rateLimit") return { kind: "rateLimit", title: "Rate limit", parts: args.map((arg) => valuePart(arg, reading)), ...range };
  return undefined;
}

function tableStep(args: Node[], reading: Reading, range: { from: number; to: number; at?: number }): Step {
  const [rows, second, third] = args;
  const options = [third, second].find((arg) => arg?.type === "ObjectExpression") as ObjectExpression | undefined;
  const parts: StepPart[] = [];
  const title = options && property(options, "title");
  if (title) parts.push(valuePart(title, reading));

  const children = rows ? expressionSteps(rows, reading) : [];
  if (rows && children.length === 0 && !(rows.type === "ArrayExpression" && rows.elements.length === 0)) {
    parts.push({ role: "label", text: "of" }, { role: "name", text: short(text(rows, reading)) });
  }

  const columns: StepPart[] = [];
  const shape = second && isFunction(second) ? returned(second.body) : second;
  if (shape?.type === "ObjectExpression") {
    for (const member of shape.properties) {
      if (member.type !== "ObjectProperty" || member.computed) continue;
      const key = keyName(member.key);
      if (key === undefined) continue;
      const linked = linkedScript(member.value, reading);
      columns.push({ role: "value", text: linked ? `${key} ↗ ${linked}` : key });
    }
  } else if (shape?.type === "ArrayExpression") {
    for (const element of shape.elements) {
      const name = literalText(element);
      if (name !== undefined) columns.push({ role: "value", text: name });
    }
  }
  if (columns.length > 0) parts.push({ role: "label", text: "columns" }, ...columns);
  const table = { title: title && literalText(title), columns: columns.map((column) => column.text.split(" ↗ ")[0]) };
  return { kind: "draw", title: "Table", parts, table, children: children.length > 0 ? children : undefined, ...range };
}

// The script a cell links to, where the cell is a `kaja.run`.
function linkedScript(node: Node, reading: Reading): string | undefined {
  let script: string | undefined;
  walk(node, (inner) => {
    if (script !== undefined) return false;
    if (!isCall(inner)) return;
    const callee = memberAccess(inner.callee);
    if (callee && isRuntime(callee.object, reading) && callee.name === "run") script = literalText(inner.arguments[0] as Node) ?? "script";
  });
  return script;
}

function returned(body: Node): Node | undefined {
  if (body.type !== "BlockStatement") return unwrap(body);
  const last = body.body.findLast((statement) => statement.type === "ReturnStatement");
  return last?.type === "ReturnStatement" && last.argument ? unwrap(last.argument) : undefined;
}

// A request as the keys it sets: a literal is a value, a nested object its keys in
// turn, and anything computed is named by how it is written.
function requestParts(node: Node, reading: Reading, prefix: string): StepPart[] {
  if (node.type !== "ObjectExpression") return [{ role: "name", text: short(text(node, reading)) }];
  const parts: StepPart[] = [];
  for (const member of node.properties) {
    if (member.type !== "ObjectProperty" || member.computed) {
      parts.push({ role: "name", text: short(text(member, reading)) });
      continue;
    }
    const key = keyName(member.key);
    if (key === undefined) continue;
    const value = unwrap(member.value);
    if (value.type === "Identifier" && value.name === key) {
      parts.push({ role: "name", text: prefix + key, key: prefix + key, property: member.start! });
    } else if (value.type === "ObjectExpression") {
      parts.push(...requestParts(value, reading, `${prefix}${key}.`));
    } else {
      const part = valuePart(value, reading);
      parts.push({ role: "label", text: prefix + key, property: member.start! }, part.role === "name" ? { ...part, key: prefix + key } : part);
    }
  }
  return parts;
}

function templateParts(node: Node, reading: Reading): StepPart[] {
  if (node.type !== "TemplateLiteral") {
    const literal = literalText(node);
    return [literal !== undefined ? { role: "label", text: literal } : { role: "name", text: short(text(node, reading)) }];
  }
  const parts: StepPart[] = [];
  node.quasis.forEach((quasi, index) => {
    const written = quasi.value.cooked ?? quasi.value.raw;
    if (written !== "") parts.push({ role: "label", text: written });
    const expression = node.expressions[index];
    if (expression) parts.push({ role: "name", text: short(text(expression, reading)) });
  });
  return parts;
}

function valuePart(node: Node, reading: Reading): StepPart {
  const value = unwrap(node);
  if (!isLiteral(value)) return { role: "name", text: short(text(value, reading)) };
  return { role: "value", text: literalText(value) ?? text(value, reading), start: value.start!, end: value.end! };
}

function isLiteral(node: Node): boolean {
  if (node.type === "StringLiteral" || node.type === "NumericLiteral" || node.type === "BooleanLiteral" || node.type === "NullLiteral") return true;
  if (node.type === "TemplateLiteral") return node.expressions.length === 0;
  return node.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "NumericLiteral";
}

function isFunction(node: Node): node is Extract<Node, { type: "ArrowFunctionExpression" | "FunctionExpression" }> {
  return node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";
}

function isRuntime(node: Node, reading: Reading): boolean {
  return node.type === "Identifier" && reading.runtime.has(node.name);
}

function property(object: ObjectExpression, name: string): Node | undefined {
  for (const member of object.properties) {
    if (member.type === "ObjectProperty" && !member.computed && keyName(member.key) === name) return member.value;
  }
  return undefined;
}

function unwrap(node: Node): Node {
  let current = node;
  while (
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "AwaitExpression" ||
    current.type === "ParenthesizedExpression"
  ) {
    current = (current as { expression?: Node; argument?: Node }).expression ?? (current as { argument: Node }).argument;
  }
  return current;
}

function text(node: Node, reading: Reading): string {
  return reading.code.slice(node.start!, node.end!);
}

function short(written: string): string {
  const flat = written.replace(/\s+/g, " ").trim();
  return flat.length > TEXT_LIMIT ? flat.slice(0, TEXT_LIMIT - 1) + "…" : flat;
}
