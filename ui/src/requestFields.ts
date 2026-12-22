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
 * The fields a call's request could send and which of them it does, and the two edits that change
 * which it does. Like a value, each is a splice of the source: a field is added as
 * the property a generated call would have written, and removed as that property.
 */

interface Request {
  // Undefined where the call's method did not resolve, whose written fields are still listed.
  app?: App;
  message?: IMessageType<any>;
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
    if (object && object.type !== "ObjectExpression") return;
    found = { app: resolved?.app, message: resolved?.method.I, call: node, object: object as ObjectExpression | undefined };
  });
  return found;
}

/**
 * Where each call is written whose fields the steps can list, which is what it could send
 * or what it writes, and whether any of them is still to be written.
 */
export function callsListingFields(code: string, apps: App[]): Map<number, boolean> {
  const calls = new Map<number, boolean>();
  const file = parseScript(code);
  if (!file) return calls;
  walk(file.program, (node) => {
    if (!isCall(node)) return;
    const argument = node.arguments[0] as Node | undefined;
    const object = argument && unwrap(argument);
    if (object && object.type !== "ObjectExpression") return;
    const message = resolveMethod(file, node, apps)?.method.I;
    const takes = message?.fields.some((field) => !field.oneof);
    const writes = object?.type === "ObjectExpression" && object.properties.some((member) => member.type === "ObjectProperty" && !member.computed);
    if (takes || writes) calls.set(node.start!, message !== undefined && lacksField(message, object as ObjectExpression | undefined));
  });
  return calls;
}

function lacksField(message: IMessageType<any>, object: ObjectExpression | undefined): boolean {
  return message.fields.some((field) => {
    if (field.oneof) return false;
    const written = object && propertyOf(object, field);
    if (!written) return true;
    const value = unwrap(written.value as Node);
    return opens(field) && value.type === "ObjectExpression" && lacksField(field.T(), value);
  });
}

interface Level {
  message?: IMessageType<any>;
  object?: ObjectExpression;
}

function levelAt(request: Request, path: string[]): Level | undefined {
  let level: Level = { message: request.message, object: request.object };
  for (const name of path) {
    const field = level.message?.fields.find((candidate) => candidate.localName === name);
    if (!field || !opens(field)) return undefined;
    const written = level.object && propertyOf(level.object, field);
    const value = written && unwrap(written.value as Node);
    if (value && value.type !== "ObjectExpression") return undefined;
    level = { message: field.T(), object: value as ObjectExpression | undefined };
  }
  return level;
}

export interface FieldRow {
  name: string;
  // Undefined for a property the request writes that none of its message's fields is.
  field?: FieldInfo;
  // Where the property is written, undefined while it is not.
  property?: number;
  // A message written as a literal, or not at all, is walked into rather than ticked.
  walks: boolean;
}

/**
 * Every field the request could write under `path`, each saying whether it does, then
 * the properties it writes that no field names, so each of those can still be taken out.
 */
export function fieldRows(code: string, apps: App[], call: number, path: string[]): FieldRow[] {
  const request = requestAt(code, apps, call);
  const level = request && levelAt(request, path);
  if (!level) return [];
  const matched = new Set<ObjectProperty>();
  const rows: FieldRow[] = (level.message?.fields ?? [])
    .filter((field) => !field.oneof)
    .map((field) => {
      const written = level.object && propertyOf(level.object, field);
      if (written) matched.add(written);
      const walks = opens(field) && (!written || unwrap(written.value as Node).type === "ObjectExpression");
      return { name: field.localName, field, property: written?.start ?? undefined, walks };
    });
  for (const member of level.object?.properties ?? []) {
    if (member.type !== "ObjectProperty" || member.computed || matched.has(member)) continue;
    const name = keyName(member.key);
    if (name !== undefined) rows.push({ name, property: member.start!, walks: false });
  }
  return rows;
}

/** The message at `path` under one, or undefined where the path leads to none. */
export function messageAt(message: IMessageType<any>, path: string[]): IMessageType<any> | undefined {
  let level: IMessageType<any> | undefined = message;
  for (const name of path) {
    const field: FieldInfo | undefined = level?.fields.find((candidate) => candidate.localName === name);
    level = field && opens(field) ? field.T() : undefined;
  }
  return level;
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
  if (!request?.message || !request.app || path.length === 0) return undefined;
  const app = request.app;

  let level: { message: IMessageType<any>; object?: ObjectExpression } = { message: request.message, object: request.object };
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
  const property = head + startingValue(leaf, app, imports) + " }".repeat(path.length - 1 - depth);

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
  const lines = importLines(app, imports);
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

/**
 * The code without the property written at `property`. A nested object it leaves empty
 * goes with it, since a message is written exactly where some of it is.
 */
export function removeField(code: string, property: number): string | undefined {
  const file = parseScript(code);
  if (!file) return undefined;
  let container: ObjectExpression | undefined;
  walk(file.program, (node) => {
    if (container || node.type !== "ObjectExpression") return;
    if (node.properties.some((member) => member.type === "ObjectProperty" && member.start === property)) container = node;
  });
  if (!container) return undefined;
  const emptied = container;
  if (emptied.properties.length === 1) {
    let holder: ObjectProperty | undefined;
    walk(file.program, (node) => {
      if (!holder && node.type === "ObjectProperty" && unwrap(node.value as Node) === emptied) holder = node;
    });
    if (holder) return removeField(code, holder.start!);
  }
  const index = emptied.properties.findIndex((member) => member.start === property);
  const member = emptied.properties[index];
  const next = emptied.properties[index + 1];
  const previous = emptied.properties[index - 1];
  if (next) return code.slice(0, member.start!) + code.slice(next.start!);
  if (previous) return code.slice(0, previous.end!) + code.slice(member.end!);
  return code.slice(0, emptied.start!) + "{}" + code.slice(emptied.end!);
}

/** What a field takes: the values the API declared for it, or its kind. */
export function fieldTakes(field: FieldInfo): string {
  const declared = declaredValues(field);
  return declared.length > 0 ? declared.join(", ") : fieldKind(field);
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
  if (type === ScalarType.STRING) return "string";
  if (type === ScalarType.BOOL) return "boolean";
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
