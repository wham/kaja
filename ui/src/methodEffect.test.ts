import { describe, expect, it } from "bun:test";
import { methodEffect } from "./methodEffect";

describe("methodEffect", () => {
  it("is settled by the HTTP verb", () => {
    expect(methodEffect({ name: "CreateIssue", http: "GET /issues" })).toEqual({ read: true, certain: true });
    expect(methodEffect({ name: "ListIssues", http: "POST /issues/search" })).toEqual({ read: false, certain: true });
    expect(methodEffect({ name: "Issues", http: "QUERY issues" })).toEqual({ read: true, certain: true });
  });

  it("is read off the name where nothing else says", () => {
    expect(methodEffect({ name: "GetUser" })).toEqual({ read: true, certain: false });
    expect(methodEffect({ name: "List" })).toEqual({ read: true, certain: false });
    expect(methodEffect({ name: "Generate" })).toEqual({ read: false, certain: false });
    expect(methodEffect({ name: "SaveIssue" })).toEqual({ read: false, certain: false });
  });
});
