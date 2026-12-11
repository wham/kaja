import type { IMessageType } from "@protobuf-ts/runtime";

// The mark a GraphQL app puts on a method whose result is read through a selection:
// the selection a generated call starts from, as JSON. See server/pkg/apps/graphql.
export const GRAPHQL_SELECT_OPTION = "kaja.graphql_select";

// SELECT_HEADER carries a call's selection to the app. It is Kaja's own, like the
// header naming the app, and is taken out before anything is sent upstream.
export const SELECT_HEADER = "X-Kaja-Select";

// Where a response carries what the server reported beside its data.
export const GRAPHQL_ERRORS_FIELD = "errors";

export const ARGUMENTS_KEY = "$args";

// defaultSelection is the selection a method's generated call is written with.
export function defaultSelection(options: { [key: string]: unknown } | undefined): unknown {
  const marked = options?.[GRAPHQL_SELECT_OPTION];
  if (typeof marked !== "string" || marked === "") return undefined;
  try {
    return JSON.parse(marked);
  } catch {
    return undefined;
  }
}

// resultType is the message a response's data field holds, which is the type a
// selection is written against.
export function resultType(response: IMessageType<any>): IMessageType<any> | undefined {
  const field = response.fields.find((candidate) => candidate.name !== GRAPHQL_ERRORS_FIELD);
  return field?.kind === "message" ? field.T() : undefined;
}

// wireSelection rewrites a selection from the names a script reads a response by to
// the names the server declares: a field is generated under a camelCase local name and
// keeps its own as the JSON name. A key nothing declares is passed on as written, so it
// is the server-side reading that says the type has no such field.
export function wireSelection(type: IMessageType<any> | undefined, selection: unknown): unknown {
  if (!type || !selection || typeof selection !== "object" || Array.isArray(selection)) return selection;
  const wire: { [key: string]: unknown } = {};
  for (const [key, value] of Object.entries(selection)) {
    if (key === ARGUMENTS_KEY) {
      wire[key] = value;
      continue;
    }
    const field = type.fields.find((candidate) => candidate.localName === key);
    wire[field?.jsonName ?? key] = wireSelection(field?.kind === "message" ? field.T() : undefined, value);
  }
  return wire;
}

// selectionText prints a selection the way a script writes one.
export function selectionText(selection: unknown, indent = ""): string {
  if (!selection || typeof selection !== "object") return JSON.stringify(selection);
  const entries = Object.entries(selection);
  if (entries.length === 0) return "{}";
  const inner = indent + "  ";
  const lines = entries.map(([key, value]) => `${inner}${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: ${selectionText(value, inner)},`);
  return `{\n${lines.join("\n")}\n${indent}}`;
}

export interface GraphqlFailure {
  message: string;
  code: "GRAPHQL_ERROR";
  body: unknown;
}

// A GraphQL server that answers with data and errors both has done part of what was
// asked. The exchange succeeded, so nothing else marks the row; this does, the way a
// tool's `isError` does: reported as a failure, handed back as the response.
export function graphqlFailure(response: unknown): GraphqlFailure | undefined {
  const errors = (response as { errors?: { message?: string }[] } | null)?.errors;
  if (!Array.isArray(errors) || errors.length === 0) return undefined;
  return { message: errors[0]?.message ?? "The server reported an error.", code: "GRAPHQL_ERROR", body: response };
}
