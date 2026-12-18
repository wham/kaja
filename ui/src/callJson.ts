import { readEmbedded } from "./embeddedJson";

/**
 * The JSON document a response carries in a string, which is what `call.json()` hands back.
 *
 * It is the payload pane's own reading (`embeddedJson.ts`) given to a script: shape-driven,
 * so it reads an MCP tool's text block and a REST field called `payload` alike. A response
 * with no answer in it has no document either, which is a call that failed and a tool
 * that reported `isError`, whose text is the reason rather than a result.
 */
export function readJson(label: string, response: unknown): unknown {
  if (response === undefined || response === null) return undefined;
  if ((response as { isError?: unknown }).isError === true) return undefined;

  if (response instanceof Response) {
    throw new Error(`${label}: this is fetch, whose response reads its own body: (await fetch(url)).json()`);
  }

  const found: { path: string; document: unknown }[] = [];
  const walk = (node: unknown, path: string) => {
    if (typeof node === "string") {
      const document = readEmbedded(node);
      if (document !== undefined) found.push({ path, document });
    } else if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${path}[${index}]`));
    } else if (typeof node === "object" && node !== null) {
      for (const [key, item] of Object.entries(node)) walk(item, path === "" ? key : `${path}.${key}`);
    }
  };
  walk(response, "");

  if (found.length === 1) return found[0].document;
  if (found.length === 0) {
    throw new Error(`${label}: .json() reads a JSON document out of a string in the response, and this response has none. Read the response's own fields.`);
  }
  throw new Error(
    `${label}: .json() reads the one JSON document in the response, and this response has ${found.length}: ${found.map((each) => each.path).join(", ")}. Read the one you mean with JSON.parse.`,
  );
}
