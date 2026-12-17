import { readInstant } from "./cellTime";
import { readEmbedded } from "./embeddedJson";
import { lists } from "./pages";

/**
 * A payload read as a list of fields, one level at a time: what a phone draws in
 * place of the JSON text, which spends a 360px screen on indentation and quotes
 * and sends every long value off its right edge.
 *
 * Only the drawing changes. The fields come in the order the payload holds them,
 * a value is never rewritten into something the API did not send, and what is
 * copied is the JSON of the level on screen or the value a row was tapped on.
 */

export type Path = (string | number)[];

export type FieldValue =
  | { kind: "text"; text: string }
  | { kind: "instant"; text: string; date: Date }
  | { kind: "url"; text: string }
  | { kind: "number"; text: string }
  | { kind: "boolean"; text: string }
  | { kind: "null" }
  | { kind: "empty" }
  | { kind: "bytes"; length: number }
  // `sent` is the string an object or a list arrived as, where it was a document
  // carried in a string rather than a value of its own.
  | { kind: "object"; label?: string; count: number; sent?: string }
  | { kind: "array"; label?: string; count: number; sent?: string };

export interface Field {
  key: string | number;
  value: FieldValue;
}

// Past this many rows a level is a list nobody scrolls to the end of, and drawing
// it is what makes the pane slow to follow a run.
export const MAX_FIELDS = 500;

export function isContainer(node: unknown): node is Record<string, unknown> | unknown[] {
  return node !== null && typeof node === "object" && !ArrayBuffer.isView(node) && !(node instanceof Date);
}

// The node a path names, or undefined once the payload no longer has it — which is
// how a level held open across a new response is let go of. A string carrying a
// document is that document here, since opening its row is what reads it.
export function nodeAt(root: unknown, path: Path): unknown {
  let node = opened(root);
  for (const step of path) {
    if (!isContainer(node)) return undefined;
    node = opened((node as Record<string | number, unknown>)[step]);
  }
  return node;
}

// The string the level a path names arrived as, where it was a document in a string.
export function sentAt(root: unknown, path: Path): string | undefined {
  if (path.length === 0) return typeof root === "string" && readEmbedded(root) !== undefined ? root : undefined;
  const parent = nodeAt(root, path.slice(0, -1));
  if (!isContainer(parent)) return undefined;
  const node = (parent as Record<string | number, unknown>)[path[path.length - 1]];
  return typeof node === "string" && readEmbedded(node) !== undefined ? node : undefined;
}

function opened(node: unknown): unknown {
  return typeof node === "string" ? (readEmbedded(node) ?? node) : node;
}

export function fields(node: unknown): Field[] {
  if (Array.isArray(node)) return node.slice(0, MAX_FIELDS).map((item, index) => ({ key: index, value: readValue(item) }));
  if (!isContainer(node)) return [];
  return Object.entries(node)
    .filter(([, item]) => item !== undefined)
    .slice(0, MAX_FIELDS)
    .map(([key, item]) => ({ key, value: readValue(item) }));
}

// The list a page is about, on kaja.pages' reading of a page: the one list on it, the
// rest being plain values such as a cursor or a total. Drawn in place at the top, so
// the rows are not a tap away; an empty list is left a row, a blank screen reading as
// the whole response.
export function pageList(node: unknown): string | undefined {
  if (!isContainer(node) || Array.isArray(node)) return undefined;
  const keys = lists(node);
  if (keys.length !== 1) return undefined;
  const items = node[keys[0]] as unknown[];
  if (items.length === 0) return undefined;
  const plain = Object.entries(node).every(([key, item]) => key === keys[0] || !isContainer(item));
  return plain ? keys[0] : undefined;
}

// Where the fields open when a payload is nothing but a document in a string: at the
// document. A field beside it other than the `type` naming what it is, such as a cursor,
// leaves the payload at its top, since a level opened for you puts it out of sight.
export function documentPath(node: unknown): Path {
  const path: Path = [];
  let at = node;
  while (isContainer(at)) {
    const held = Object.entries(at).filter(([key, item]) => item !== undefined && key !== "type");
    if (held.length !== 1) return [];
    path.push(Array.isArray(at) ? 0 : held[0][0]);
    at = held[0][1];
  }
  return typeof at === "string" && readEmbedded(at) !== undefined ? path : [];
}

export function fieldCount(node: unknown): number {
  if (Array.isArray(node)) return node.length;
  if (!isContainer(node)) return 0;
  return Object.values(node).filter((item) => item !== undefined).length;
}

const URL_PATTERN = /^https?:\/\/\S+$/i;

export function readValue(value: unknown): FieldValue {
  if (value === null || value === undefined) return { kind: "null" };
  if (typeof value === "string") {
    if (value === "") return { kind: "empty" };
    const document = readEmbedded(value);
    if (document !== undefined) return { ...readValue(document), sent: value } as FieldValue;
    const date = readInstant(value);
    if (date) return { kind: "instant", text: value, date };
    if (URL_PATTERN.test(value)) return { kind: "url", text: value };
    return { kind: "text", text: value };
  }
  if (typeof value === "number" || typeof value === "bigint") return { kind: "number", text: String(value) };
  if (typeof value === "boolean") return { kind: "boolean", text: String(value) };
  if (ArrayBuffer.isView(value)) return { kind: "bytes", length: value.byteLength };
  if (Array.isArray(value)) return { kind: "array", label: arrayLabel(value), count: value.length };
  if (isContainer(value)) return { kind: "object", label: objectLabel(value as Record<string, unknown>), count: fieldCount(value) };
  return { kind: "text", text: String(value) };
}

// The fields a person would call an object by, in the order they are asked. An id
// is last because it names a record without saying anything about it.
const NAME_KEYS = ["name", "title", "displayName", "fullName", "login", "username", "email", "label", "key", "summary", "id"];

// An object's row says which one it is, so a level can be read before it is opened.
export function objectLabel(node: Record<string, unknown>): string | undefined {
  for (const key of NAME_KEYS) {
    const value = node[key];
    if (typeof value === "string" && value !== "" && value.length <= 80) return value;
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

// A list of plain values says its first few; a list of records says nothing beyond
// its count, since the first record's name is not the list's.
function arrayLabel(items: unknown[]): string | undefined {
  const head = items.slice(0, 4);
  if (head.length === 0 || !head.every((item) => typeof item === "string" || typeof item === "number")) return undefined;
  const text = head.join(", ");
  return items.length > head.length ? `${text}, …` : text;
}

// What a tap on a row copies: the text the API sent, so an instant is the instant
// rather than its age. A URL is left out, a tap on one reading as a way to open it.
export function copyableText(value: FieldValue): string | undefined {
  switch (value.kind) {
    case "text":
    case "instant":
    case "number":
    case "boolean":
      return value.text;
    default:
      return undefined;
  }
}

export function countLabel(value: { kind: "object" | "array"; count: number }): string {
  if (value.kind === "array") return value.count === 1 ? "1 item" : `${value.count} items`;
  return value.count === 1 ? "1 field" : `${value.count} fields`;
}
