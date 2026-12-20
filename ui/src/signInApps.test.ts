import { describe, expect, test } from "bun:test";
import { appType } from "./appTypes";
import { signInApps } from "./signInApps";

describe("signInApps", () => {
  test("a server reached two ways is two apps", () => {
    const github = signInApps(true).filter((entry) => entry.name === "GitHub");
    expect(github.map((entry) => entry.type)).toEqual(["mcp", "graphql", "openapi"]);
    expect(github.map((entry) => appType(entry.app))).toEqual(["mcp", "graphql", "openapi"]);
  });

  test("GraphQL waits for the preview", () => {
    expect(signInApps(false).some((entry) => entry.type === "graphql")).toBe(false);
  });
});
