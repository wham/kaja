import { FieldInfo, IMessageType, ScalarType } from "@protobuf-ts/runtime";
import type { CallExpression, Node, ObjectExpression, ObjectProperty, OptionalCallExpression } from "@babel/types";
import { importLines } from "./appLoader";
import { App } from "./apps";
import { declaredValues } from "./declarations";
import { defaultFieldValue, Imports } from "./defaultInput";
import { mergeImports } from "./drafts";
import { isCall, keyName, parseScript, walk } from "./scriptSyntax";
import { resolveMethod } from "./valueCompletions";

/**
 * The fields a call's request could send and doesn't, and the two edits that change
 * which it does. Like a value, each is a splice of the source: a field is added as
 * the property a generated call would have written, and removed as that property.
 */

interface Request {
  app: App;
  message: IMessageType<any>;
  call: CallExpression | OptionalCallExpression;
  // Undefined where the call is written with no request at all.
  object?: ObjectExpression;
}

function requestAt(code: string, apps: App[], call: number): Request | undefined {
  const file = parseScript(code);
  if (!file) return undefined;
  let found: Request | undefined;
  walk(file.program, (node) => {
    if (found || !isCall(node) || node.start !== call) return;
    const resolved = resolveMethod(file, node, apps);
    const argument = node.arguments[0] as Node | undefined;
    const object = argument && unwrap(argument);
    if (!resolved || (object && object.type !== "ObjectExpression")) return;
    found = { app: resolved.app, message: resolved.method.I, call: node, object: object as ObjectExpression | undefined };
  });
  return found;
}

/** Where each call the steps can add a field to is written. */
export function callsTakingFields(code: string, apps: App[]): Set<number> {
  const calls = new Set<number>();
  const file = parseScript(code);
  if (!file) return calls;
  walk(file.program, (node) => {
    if (!isCall(node)) return;
    const resolved = resolveMethod(file, node, apps);
    const argument = node.arguments[0] as Node | undefined;
    if (!resolved || (argument && unwrap(argument).type !== "ObjectExpression")) return;
    if (resolved.method.I.fields.some((field) => !field.oneof)) calls.add(node.start!);
  });
  return calls;
}

interface Level {
  message: IMessageType<any>;
  object?: ObjectExpression;
}

function levelAt(request: Request, path: string[]): Level | undefined {
  let level: Level = { message: request.message, object: request.object };
  for (const name of path) {
    const field = level.message.fields.find((candidate) => candidate.localName === name);
    if (!field || !opens(field)) return undefined;
    const written = level.object && propertyOf(level.object, field);
    const value = written && unwrap(written.value as Node);
    if (value && value.type !== "ObjectExpression") return undefined;
    level = { message: field.T(), object: value as ObjectExpression | undefined };
  }
  return level;
}

/**
 * What can be added under `path`: the fields the request doesn't write there, and the
 * messages it writes as a literal, which are the way to the fields inside them.
 */
export function addableFields(code: string, apps: App[], call: number, path: string[]): FieldInfo[] {
  const request = requestAt(code, apps, call);
  const level = request && levelAt(request, path);
  if (!level) return [];
  return level.message.fields.filter((field) => {
    if (field.oneof) return false;
    const written = level.object && propertyOf(level.object, field);
    if (!written) return true;
    return opens(field) && unwrap(written.value as Node).type === "ObjectExpression";
  });
}

/** A message is walked into rather than added, so what is written is a field somebody chose. */
export function opens(field: FieldInfo): field is FieldInfo & { kind: "message"; T: () => IMessageType<any> } {
  return field.kind === "message" && !field.repeat;
}

/**
 * The code with the field at `path` written into the call's request, and where its
 * value then is. The objects on the way to it are written where they are missing.
 */
export function addField(code: string, apps: App[], call: number, path: string[]): { code: string; at: number } | undefined {
  const request = requestAt(code, apps, call);
  if (!request || path.length === 0) return undefined;

  let level: Level = { message: request.message, object: request.object };
  let depth = 0;
  for (; depth < path.length - 1; depth++) {
    const field = level.message.fields.find((candidate) => candidate.localName === path[depth]);
    if (!field || !opens(field)) return undefined;
    const written = level.object && propertyOf(level.object, field);
    if (!written) break;
    const value = unwrap(written.value as Node);
    if (value.type !== "ObjectExpression") return undefined;
    level = { message: field.T(), object: value };
  }

  let message = level.message;
  let opened = "";
  for (let index = depth; index < path.length - 1; index++) {
    const field = message.fields.find((candidate) => candidate.localName === path[index]);
    if (!field || !opens(field)) return undefined;
    opened += `${field.localName}: { `;
    message = field.T();
  }
  const leaf = message.fields.find((candidate) => candidate.localName === path[path.length - 1]);
  if (!leaf || leaf.oneof || (depth === path.length - 1 && level.object && propertyOf(level.object, leaf))) return undefined;

  const imports: Imports = {};
  const head = `${opened}${leaf.localName}: `;
  const property = head + startingValue(leaf, request.app, imports) + " }".repeat(path.length - 1 - depth);

  let from: number;
  let written: string;
  if (!level.object) {
    from = request.call.end! - 1;
    written = `{ ${property} }`;
  } else if (level.object.properties.length === 0) {
    from = level.object.start!;
    written = `{ ${property} }`;
    code = code.slice(0, from) + code.slice(level.object.end!);
  } else {
    const last = level.object.properties[level.object.properties.length - 1];
    from = last.end!;
    const line = code.slice(code.lastIndexOf("\n", last.start!) + 1, last.start!);
    const ownLine = code.slice(level.object.start!, last.start!).includes("\n") && line.trim() === "";
    written = (ownLine ? `,\n${line}` : ", ") + property;
  }
  const opening = written.indexOf(property) + head.length;
  const inserted = code.slice(0, from) + written + code.slice(from);
  const lines = importLines(request.app, imports);
  const merged = lines.length > 0 ? mergeImports(inserted, lines.join("\n")) : inserted;
  return { code: merged, at: from + opening + merged.length - inserted.length };
}

// A scalar and an enum start at what a generated call writes. A list and a map start
// empty: one generated element is a request nobody asked for.
function startingValue(field: FieldInfo, app: App, imports: Imports): string {
  if (field.repeat) return "[]";
  if (field.kind === "map") return "{}";
  if (field.kind === "scalar" && field.T === ScalarType.BYTES) return "new Uint8Array()";
  // An empty string is not one of the values an API names, and the first of them is.
  const declared = field.kind === "scalar" ? declaredValues(field) : [];
  if (declared.length > 0) return JSON.stringify(declared[0]);
  return defaultFieldValue(field, app.sources, imports);
}

/** The properties the call at `call` writes its request with, computed ones included. */
export function writtenFields(code: string, call: number): { name: string; property: number }[] {
  const file = parseScript(code);
  if (!file) return [];
  let written: { name: string; property: number }[] = [];
  walk(file.program, (node) => {
    if (!isCall(node) || node.start !== call) return;
    const argument = node.arguments[0] as Node | undefined;
    const object = argument && unwrap(argument);
    if (object?.type !== "ObjectExpression") return;
    written = object.properties.flatMap((member) => {
      const name = member.type === "ObjectProperty" && !member.computed ? keyName(member.key) : undefined;
      return name === undefined ? [] : [{ name, property: member.start! }];
    });
  });
  return written;
}

/** The code without the property written at `property`. */
export function removeField(code: string, property: number): string | undefined {
  const file = parseScript(code);
  if (!file) return undefined;
  let removed: string | undefined;
  walk(file.program, (node) => {
    if (removed !== undefined || node.type !== "ObjectExpression") return;
    const index = node.properties.findIndex((member) => member.type === "ObjectProperty" && member.start === property);
    if (index === -1) return;
    const member = node.properties[index];
    const next = node.properties[index + 1];
    const previous = node.properties[index - 1];
    if (next) removed = code.slice(0, member.start!) + code.slice(next.start!);
    else if (previous) removed = code.slice(0, previous.end!) + code.slice(member.end!);
    else removed = code.slice(0, node.start!) + "{}" + code.slice(node.end!);
  });
  return removed;
}

/** How a field's kind is said beside its name. */
export function fieldKind(field: FieldInfo): string {
  const kind =
    field.kind === "message"
      ? shortName(field.T().typeName)
      : field.kind === "enum"
        ? shortName(field.T()[0])
        : field.kind === "map"
          ? "map"
          : scalarName(field.T);
  return field.repeat ? `${kind} list` : kind;
}

function shortName(typeName: string): string {
  return typeName.slice(typeName.lastIndexOf(".") + 1);
}

function scalarName(type: ScalarType): string {
  if (type === ScalarType.STRING) return "text";
  if (type === ScalarType.BOOL) return "true or false";
  if (type === ScalarType.BYTES) return "bytes";
  return "number";
}

function propertyOf(object: ObjectExpression, field: FieldInfo): ObjectProperty | undefined {
  for (const member of object.properties) {
    if (member.type !== "ObjectProperty" || member.computed) continue;
    const key = keyName(member.key);
    if (key === field.localName || key === field.name || key === field.jsonName) return member;
  }
  return undefined;
}

function unwrap(node: Node): Node {
  let current = node;
  while (current.type === "TSAsExpression" || current.type === "TSSatisfiesExpression" || current.type === "TSNonNullExpression") {
    current = current.expression;
  }
  return current;
}
