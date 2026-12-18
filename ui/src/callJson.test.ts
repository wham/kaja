import { describe, expect, it } from "bun:test";
import { readJson } from "./callJson";

const tool = (text: string, isError?: boolean) => ({ content: [{ type: "text", text }], isError });

describe("readJson", () => {
  it("reads the document a tool's text block carries", () => {
    expect(readJson("Tools.ListTeams", tool('{"teams":[{"key":"PCK"}]}'))).toEqual({ teams: [{ key: "PCK" }] });
  });

  it("reads a response that is the string itself", () => {
    expect(readJson("Tools.Get", "[1,2]")).toEqual([1, 2]);
  });

  it("has nothing for a call that failed", () => {
    expect(readJson("Tools.Get", undefined)).toBeUndefined();
  });

  it("has nothing for a tool that reported failure, whatever its text", () => {
    expect(readJson("Tools.Get", tool('{"reason":"no such team"}', true))).toBeUndefined();
  });

  it("refuses a response with no document in it", () => {
    expect(() => readJson("Repos.Get", { name: "kaja", stars: "123" })).toThrow("Repos.Get: .json()");
  });

  it("refuses to pick between two documents, naming both", () => {
    const response = {
      content: [
        { type: "text", text: "{}" },
        { type: "text", text: "[]" },
      ],
    };
    expect(() => readJson("Tools.Get", response)).toThrow("content[0].text, content[1].text");
  });
});
