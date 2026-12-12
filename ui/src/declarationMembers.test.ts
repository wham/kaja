import { describe, expect, it } from "bun:test";
import { declarationMembers } from "./declarationMembers";

describe("declarationMembers", () => {
  it("reads each member with its type and its doc", () => {
    const text = [
      "/** A request. */",
      "export interface ListIssuesRequest {",
      "    /** Team name or key. */",
      "    team?: string;",
      "    /**",
      "     * How many to return.",
      "     * Defaults to 50.",
      "     */",
      "    limit?: number;",
      "    labels: string[];",
      '    "x-header"?: { [key: string]: string };',
      "}",
    ].join("\n");
    expect(declarationMembers(text)).toEqual([
      { name: "team", type: "string", optional: true, doc: "Team name or key." },
      { name: "limit", type: "number", optional: true, doc: "How many to return. Defaults to 50." },
      { name: "labels", type: "string[]", optional: false, doc: undefined },
      { name: "x-header", type: "{ [key: string]: string }", optional: true, doc: undefined },
    ]);
  });

  it("reads an empty interface as no members", () => {
    expect(declarationMembers("export interface Empty {\n}")).toEqual([]);
  });

  it("is undefined for what is not an interface", () => {
    expect(declarationMembers("export enum State {\n    OPEN = 0\n}")).toBeUndefined();
    expect(declarationMembers("export type Id = string;")).toBeUndefined();
  });
});
