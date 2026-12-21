import type { BrandMark } from "./brandMarks";
import { buildApp } from "./appTypes";
import { knownApis } from "./knownApis";
import { knownGraphqlServers, knownServers } from "./knownServers";
import type { WorkspaceApp } from "./server/api";

// An app Kaja can add with nothing typed: a server it can sign in to on its own,
// as the one type it is reached through. A company reached two ways is two of these,
// since each is an app of its own.
export interface SignInApp {
  name: string;
  type: string;
  mark: BrandMark;
  app: WorkspaceApp;
}

// The OpenAPI documents whose server takes a sign-in Kaja supplies, mirroring
// `knownAPIs` in server/pkg/apps/openapi.
const signInOpenApis: { [name: string]: string } = { GitHub: "githubSignIn" };

export function signInApps(previewApps: boolean): SignInApp[] {
  const entries: SignInApp[] = [];
  for (const server of knownServers) {
    entries.push({ name: server.name, type: "mcp", mark: server.mark, app: buildApp("", "mcp", { url: server.endpoint, auth: "oauth" }, {}) });
  }
  if (previewApps) {
    for (const server of knownGraphqlServers) {
      entries.push({ name: server.name, type: "graphql", mark: server.mark, app: buildApp("", "graphql", { url: server.endpoint, auth: "oauth" }, {}) });
    }
  }
  for (const api of knownApis) {
    const scheme = signInOpenApis[api.name];
    if (!scheme) continue;
    entries.push({
      name: api.name,
      type: "openapi",
      mark: api.mark as BrandMark,
      app: buildApp("", "openapi", { specUrl: api.specUrl, securityScheme: scheme }, {}),
    });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

// One per company: the first type a company is reached through, MCP ahead of the rest.
export function popularSignInApps(previewApps: boolean, count: number): SignInApp[] {
  const seen = new Set<string>();
  return signInApps(previewApps)
    .filter((entry) => !seen.has(entry.name) && seen.add(entry.name))
    .slice(0, count);
}
