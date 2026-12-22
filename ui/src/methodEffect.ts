import { Method } from "./apps";

export interface MethodEffect {
  read: boolean;
  // False where the effect was read off the method's name because nothing else said.
  certain: boolean;
}

// The rule `readOnly` in server/pkg/mcp/catalog.go states for an agent, so the app's
// page and list_services never disagree about a method.
export function methodEffect(method: Pick<Method, "name" | "http">): MethodEffect {
  const space = method.http?.indexOf(" ") ?? -1;
  if (method.http && space > 0) {
    const verb = method.http.slice(0, space).toUpperCase();
    return { read: READING_VERBS.has(verb), certain: true };
  }
  return { read: readingName(method.name), certain: false };
}

// QUERY and SUBSCRIPTION are GraphQL's, and read by definition.
const READING_VERBS = new Set(["GET", "HEAD", "OPTIONS", "TRACE", "QUERY", "SUBSCRIPTION"]);

const READING_PREFIXES = [
  "Get",
  "List",
  "Read",
  "Fetch",
  "Search",
  "Query",
  "Find",
  "Lookup",
  "Describe",
  "Count",
  "Check",
  "Watch",
  "Export",
  "Download",
  "Resolve",
  "Has",
  "Is",
  "Show",
  "View",
  "Peek",
  "Stream",
];

// A prefix counts only where it ends the name or a capital follows it, so "Get" is
// GetUser and not Generate.
function readingName(name: string): boolean {
  return READING_PREFIXES.some((prefix) => {
    if (!name.startsWith(prefix)) return false;
    const rest = name.slice(prefix.length);
    return rest === "" || (rest[0] >= "A" && rest[0] <= "Z");
  });
}
