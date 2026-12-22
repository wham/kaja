import { describe, expect, it } from "bun:test";
import { leadingHeader, requestLineParts } from "./callPreview";

describe("requestLineParts", () => {
  it("splits the verb, the origin and the path", () => {
    expect(requestLineParts("POST https://api.example.com/repos/a/b/issues?state=open")).toEqual({
      verb: "POST",
      origin: "https://api.example.com",
      path: "/repos/a/b/issues?state=open",
    });
  });

  it("keeps a query on a bare origin", () => {
    expect(requestLineParts("GET http://localhost:8080?x=1")).toEqual({ verb: "GET", origin: "http://localhost:8080", path: "?x=1" });
  });

  it("leaves a target that is no URL whole", () => {
    expect(requestLineParts("query repository")).toEqual({ verb: "query", origin: "", path: "repository" });
    expect(requestLineParts("GET https://api.example.com")).toEqual({ verb: "GET", origin: "https://api.example.com", path: "" });
  });
});

describe("leadingHeader", () => {
  it("names the credential among the headers", () => {
    expect(leadingHeader({ Accept: "application/json", Authorization: "Bearer ${TOKEN}" })).toBe("Authorization Bearer ${TOKEN}");
    expect(leadingHeader({ Accept: "application/json", "X-API-Key": "${KEY}" })).toBe("X-API-Key ${KEY}");
  });

  it("singles nothing out where there is no credential", () => {
    expect(leadingHeader({ Accept: "application/json" })).toBeUndefined();
    expect(leadingHeader(undefined)).toBeUndefined();
  });
});
