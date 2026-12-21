import { describe, expect, test } from "bun:test";
import { appType } from "./appTypes";
import { popularSignInApps, signInApps } from "./signInApps";

describe("signInApps", () => {
  test("a server reached two ways is two apps", () => {
    const github = signInApps(true).filter((entry) => entry.name === "GitHub");
    expect(github.map((entry) => entry.type)).toEqual(["mcp", "graphql", "openapi"]);
    expect(github.map((entry) => appType(entry.app))).toEqual(["mcp", "graphql", "openapi"]);
  });

  test("GraphQL waits for the preview", () => {
    expect(signInApps(false).some((entry) => entry.type === "graphql")).toBe(false);
  });

  test("the popular ones name a company once", () => {
    const popular = popularSignInApps(true, 5);
    expect(popular.map((entry) => entry.name)).toEqual(["Atlassian", "GitHub", "Linear", "Notion", "Sentry"]);
    expect(popular.map((entry) => entry.type)).toEqual(["mcp", "openapi", "mcp", "mcp", "mcp"]);
  });
});
