import { describe, expect, test } from "bun:test";
import { appType } from "./appTypes";
import { popularSignInApps, signInApps } from "./signInApps";

describe("signInApps", () => {
  test("a server reached two ways is two apps", () => {
    const github = signInApps().filter((entry) => entry.name === "GitHub");
    expect(github.map((entry) => entry.type)).toEqual(["mcp", "graphql", "openapi"]);
    expect(github.map((entry) => appType(entry.app))).toEqual(["mcp", "graphql", "openapi"]);
  });

  test("the popular ones name a company once", () => {
    const popular = popularSignInApps(5, true);
    expect(popular.map((entry) => entry.name)).toEqual(["Atlassian", "GitHub", "Linear", "Notion", "Sentry"]);
    expect(popular.map((entry) => entry.type)).toEqual(["mcp", "openapi", "graphql", "mcp", "mcp"]);
  });

  test("a browser is not offered a sign-in that asks it for a client ID", () => {
    const popular = popularSignInApps(5, false);
    expect(popular.map((entry) => entry.name)).toEqual(["Atlassian", "GitHub", "Linear", "Notion", "Sentry"]);
    expect(popular.map((entry) => entry.type)).toEqual(["mcp", "openapi", "mcp", "mcp", "mcp"]);
  });
});
