import { describe, expect, it } from "bun:test";
import { appPrompts, methodPrompt } from "./agentPrompts";
import { Method, Service } from "./apps";

function service(name: string, methods: Method[]): Service {
  return { name, packageName: "", sourcePath: "", typeName: name, methods };
}

describe("methodPrompt", () => {
  it("asks for a reading method to be drawn and a writing one to be approved", () => {
    const tools = service("Tools", []);
    expect(methodPrompt("linear", tools, { name: "ListIssues" })).toBe(
      "Write a Kaja script that calls Tools.ListIssues from the linear app and draws what it returns.",
    );
    expect(methodPrompt("linear", tools, { name: "SaveIssue", http: "POST /issues" })).toContain("has me approve the call");
    expect(methodPrompt("linear", tools, { name: "SaveIssue" })).toContain("draws what it returns");
  });
});

describe("appPrompts", () => {
  it("offers the app, one read and one write", () => {
    const prompts = appPrompts(
      "linear",
      [service("Tools", [{ name: "SaveIssue", http: "POST /issues" }, { name: "ListIssues" }, { name: "GetIssue" }])],
      "mcp",
    );
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain("What can the linear app");
    expect(prompts[1]).toContain("Tools.ListIssues");
    expect(prompts[2]).toContain("Tools.SaveIssue");
  });

  it("never suggests a deprecated method or one Kaja can't call", () => {
    const prompts = appPrompts(
      "github",
      [service("Repos", [{ name: "ListOld", deprecated: true }, { name: "WatchEvents", serverStreaming: true }, { name: "GetRepo" }])],
      "openapi",
    );
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Repos.GetRepo");
  });
});
