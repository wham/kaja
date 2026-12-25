/**
 * The most a response is drawn at. Past it the viewer spends longer parsing than
 * anyone spends reading, so the tail is cut and the cut says so — the same
 * bargain the store makes with expired payloads, and better than a pane that
 * takes a second to paint something nobody scrolls to the end of.
 */
const MAX_DRAWN_CHARS = 2_000_000;

/**
 * A response is printed, not formatted. Prettier costs about 2 ms a payload and
 * a parser download, against a fiftieth of that for the printer built into the
 * language, and the two disagree only in places nobody reads a response for. It
 * is also synchronous, which is what stops a slow payload landing over a newer
 * one — the selection follows a run as it happens.
 */
export function printJson(value: unknown): string {
  try {
    return jsonText(value, 2) ?? "";
  } catch {
    return String(value);
  }
}

const BIG_INTEGER = "\u0001n";
const PRINTED_BIG_INTEGER = /"\\u0001n(-?\d+)"/g;
// A string is matched by its quotes and escapes, since the engine gives up on one long match.
const JSON_TOKEN = /\\.|"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** JSON.stringify for a payload: a bigint is an integer, bytes are base64, and NaN and the infinities are named. */
export function jsonText(value: unknown, indent?: number): string | undefined {
  let marked = false;
  const text = JSON.stringify(
    value,
    (_key, item) => {
      if (typeof item === "number") return Number.isFinite(item) ? item : String(item);
      if (item instanceof Uint8Array) return base64(item);
      if (typeof item !== "bigint") return item;
      marked = true;
      return BIG_INTEGER + item;
    },
    indent,
  );
  return marked ? text.replace(PRINTED_BIG_INTEGER, "$1") : text;
}

// Bytes and the numbers JSON has no word for, written the way protobuf's JSON writes them.
function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** JSON.parse for a payload that is shown: an integer a number would round is a bigint. */
export function parsePayload(text: string): unknown {
  // Parsed as it came first, so marking the integers can't make bad JSON good.
  const parsed: unknown = JSON.parse(text);
  if (!/\d{16}/.test(text)) return parsed;
  let marked = false;
  let quoted = false;
  const exact = text.replace(JSON_TOKEN, (token) => {
    if (token === '"') quoted = !quoted;
    if (quoted || !/^-?\d{16,}$/.test(token) || Number.isSafeInteger(Number(token))) return token;
    marked = true;
    return `"\\u0001n${token}"`;
  });
  if (!marked) return parsed;
  return JSON.parse(exact, (_key, item) => (typeof item === "string" && item.startsWith(BIG_INTEGER) ? BigInt(item.slice(BIG_INTEGER.length)) : item));
}

// What is handed to the editor: the payload, or its head and a line saying how
// much of it is not being drawn.
export function drawnText(text: string): string {
  if (text.length <= MAX_DRAWN_CHARS) return text;
  const dropped = text.length - MAX_DRAWN_CHARS;
  return `${text.slice(0, MAX_DRAWN_CHARS)}\n\n… ${dropped.toLocaleString()} more characters not shown. Copy to get all of it.`;
}

/** Whether a text takes more than so many lines, a long one wrapping at so many columns. */
export function runsPast(text: string, lines: number, columns: number): boolean {
  let taken = 0;
  for (let at = 0; at <= text.length;) {
    const newline = text.indexOf("\n", at);
    const end = newline === -1 ? text.length : newline;
    taken += Math.max(1, Math.ceil((end - at) / columns));
    if (taken > lines) return true;
    at = end + 1;
  }
  return false;
}
