import { AtlassianMark, GitHubMark, KajaMark, LinearMark, NotionMark, SentryMark, type BrandMark } from "./brandMarks";

// A server Kaja is set up for: a name, the endpoint it is reached at, and the mark it
// is recognised by. An entry exists where signing in is something Kaja can carry
// through knowing nothing but the address, and there are two ways to be that: the
// server registers a client on demand, or its authorization server has an entry in
// the Go side's own list because it registers nobody. Being on this list is what
// "sign-in ready" says, and which of the two it was is not something a row reports -
// a bundled client id is what it costs Kaja, not what it costs you.
export interface KnownServer {
  name: string;
  endpoint: string;
  mark: BrandMark;
  // Where the server is Kaja's own, which needs no sign-in: the credential is the token
  // this window's MCP server already holds, and this is what puts it somewhere the app
  // can name it. It resolves to the reference the app's bearer token is written as.
  connect?: () => Promise<string>;
  // Where Kaja's registration with the server is the installed app's alone, what a
  // Kaja in a browser asks for in its place.
  browserClient?: string;
}

export const knownServers: KnownServer[] = [
  { name: "Atlassian", endpoint: "https://mcp.atlassian.com/v2/mcp", mark: AtlassianMark },
  { name: "GitHub", endpoint: "https://api.githubcopilot.com/mcp/", mark: GitHubMark },
  { name: "Linear", endpoint: "https://mcp.linear.app/mcp", mark: LinearMark },
  { name: "Notion", endpoint: "https://mcp.notion.com/mcp", mark: NotionMark },
  { name: "Sentry", endpoint: "https://mcp.sentry.dev/mcp", mark: SentryMark },
];

// The GraphQL servers Kaja knows the authorization server of, a GraphQL endpoint
// publishing nothing to discover one from. Keep in step with `signIns` in
// server/pkg/apps/graphql.
export const knownGraphqlServers: KnownServer[] = [
  { name: "GitHub", endpoint: "https://api.github.com/graphql", mark: GitHubMark },
  {
    name: "Linear",
    endpoint: "https://api.linear.app/graphql",
    mark: LinearMark,
    browserClient:
      "Kaja's own registration with Linear is the desktop and iPhone app's. Here, paste the client ID of an OAuth application created in Linear's API settings.",
  },
];

// The address without the scheme, which is how a server is written down everywhere
// but in the field itself.
export function endpointLabel(endpoint: string): string {
  return endpoint.replace(/^https?:\/\//, "");
}

// canonicalEndpoint is the address an entry is matched on: the scheme and host as the
// URL parser reads them, without a default port, a fragment, or a trailing slash. It
// is the rule the Go side keeps a token under, said in the browser.
export function canonicalEndpoint(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}${url.search}`;
}

// The match is on the endpoint and nothing else, so it is exact: what a server calls
// itself is not read, and an address that is a ${VARIABLE}, a localhost port or
// anything else nobody bundled simply isn't one of these.
export function knownServerFor(url: string, servers: KnownServer[] = knownServers): KnownServer | undefined {
  const canonical = canonicalEndpoint(url);
  if (!canonical) return undefined;
  return servers.find((server) => canonicalEndpoint(server.endpoint) === canonical);
}

// What the field offers while it is being typed into: a name or an address the query
// appears in.
export function matchingServers(query: string, servers: KnownServer[] = knownServers): KnownServer[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return servers;
  return servers.filter((server) => (server.name + " " + endpointLabel(server.endpoint)).toLowerCase().includes(needle));
}

// withKaja is the list with Kaja's own MCP server in it, where this window has one to
// offer. It is not bundled, because its address is this installation's or this
// browser's, so it is matched like the rest and only where it is.
export function withKaja(kaja: Omit<KnownServer, "name" | "mark"> | undefined): KnownServer[] {
  if (!kaja) return knownServers;
  return [...knownServers, { name: "Kaja", mark: KajaMark, ...kaja }].sort((a, b) => a.name.localeCompare(b.name));
}
