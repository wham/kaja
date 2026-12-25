import type { IMessageType } from "@protobuf-ts/runtime";
import type { MethodInfo } from "@protobuf-ts/runtime-rpc";
import type { App, Method, Service } from "./apps";
import type { Source } from "./sources";

/**
 * What the API says about a method and its fields, read off the module the editor is given,
 * which is where the hover over the same name in the code reads it. The manifest's own
 * `doc` is cut to a line.
 */

export interface ResolvedMethod {
  app: App;
  service: Service;
  method: Method;
  info?: MethodInfo;
}

const MARKS = /^\[(?:required|\w+ parameter|carries the HTTP payload|one of: .*)\](?: \[.*\])?$/;

/** The method's description, a paragraph at a time. */
export function methodDoc({ app, service, method }: ResolvedMethod): string[] {
  const text = app.sources.find((source) => source.importPath === service.sourcePath)?.text ?? "";
  const doc = membersDocs(text, `export declare const ${service.name}: {`, "\n};").get(method.name) ?? method.doc ?? "";
  const read = paragraphs(doc);
  return read[0] === method.http ? read.slice(1) : read;
}

/** The description of each field of a message, by the name a script writes it under. */
export function fieldDocs(sources: Source[], message: IMessageType<any>): Map<string, string> {
  for (const source of sources) {
    const name = source.messageNames?.[message.typeName];
    if (name === undefined) continue;
    const docs = membersDocs(source.text, `export interface ${name} {`, "\n}");
    return new Map([...docs].map(([field, doc]) => [field, paragraphs(doc)[0] ?? ""]));
  }
  return new Map();
}

// protoc-gen-kaja writes a member at one indent with its JSDoc over it, so a member is
// found by the line it is on rather than by parsing a module that can be megabytes long.
function membersDocs(text: string, opening: string, closing: string): Map<string, string> {
  const docs = new Map<string, string>();
  const at = text.startsWith(opening) ? 0 : text.indexOf(`\n${opening}`) + 1;
  if (at === 0 && !text.startsWith(opening)) return docs;
  const from = at + opening.length;
  const to = text.indexOf(closing, from);
  let doc: string[] = [];
  for (const line of text.slice(from, to === -1 ? undefined : to).split("\n")) {
    if (line === "    /**") doc = [];
    else if (line.startsWith("     * ") || line === "     *") doc.push(line.slice(7).replaceAll("*\\/", "*/"));
    else {
      const member = /^ {4}"?([\w$]+)"?[?:(<]/.exec(line);
      if (!member) continue;
      docs.set(member[1], doc.join("\n"));
      doc = [];
    }
  }
  return docs;
}

function paragraphs(doc: string): string[] {
  const lines: string[] = [];
  for (const line of doc.split("\n")) {
    const said = line.replace(/^\s*>\s?/, "").replace(/^\[!\w+\]$/, "");
    if (said === "@deprecated" || MARKS.test(said)) continue;
    // A list is the one thing here whose lines may not run on.
    if (/^\s*(?:[-*]|\d+\.)\s/.test(said)) lines.push("");
    lines.push(said);
  }
  return lines
    .join("\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
}

/** A method as its proto declares it, by the names the generated code uses. */
export function methodSignature(info: MethodInfo, method: Method): string {
  const name = (type: IMessageType<any>) => type.typeName.slice(type.typeName.lastIndexOf(".") + 1);
  return `(${method.clientStreaming ? "stream " : ""}${name(info.I)}) returns (${method.serverStreaming ? "stream " : ""}${name(info.O)})`;
}
