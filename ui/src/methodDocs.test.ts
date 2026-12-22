import { describe, expect, it } from "bun:test";
import { fieldDocs, methodDoc, ResolvedMethod } from "./methodDocs";

const text = `import type { Call } from "kaja";

/**
 * A request.
 */
export interface ListRequest {
    /**
     * Who owns it.
     * A login.
     *
     * More about it.
     *
     * [required] [path parameter]
     */
    owner: string;
    repo?: string;
    /**
     * [query parameter] [one of: open, closed]
     */
    state: string;
    /**
     * Which one.
     */
    pick: {
        oneofKind: "a";
        a: string;
    } | {
        oneofKind: undefined;
    };
}

export declare const Issues: {
    /**
     * GET /issues
     *
     * Lists issues.
     *
     * > [!NOTE]
     * > Pulls too: a *\\/ b.
     *
     * - one
     * - two
     *
     * @deprecated
     */
    List(input: Input<ListRequest>, options?: CallOptions): Call<ListRequest>;
    Get(input: Input<ListRequest>, options?: CallOptions): Call<ListRequest>;
};
`;

const source = { importPath: "issues", text, messageNames: { "v1.ListRequest": "ListRequest" } };
const app = { sources: [source] };
const resolved = (method: object) => ({ app, service: { name: "Issues", sourcePath: "issues" }, method }) as unknown as ResolvedMethod;

describe("methodDoc", () => {
  it("reads the paragraphs without the request line and the tags", () => {
    expect(methodDoc(resolved({ name: "List", http: "GET /issues" }))).toEqual(["Lists issues.", "Pulls too: a */ b.", "- one", "- two"]);
  });

  it("says nothing for a method with no comment, and falls back on the short one off the service", () => {
    expect(methodDoc(resolved({ name: "Get" }))).toEqual([]);
    expect(methodDoc(resolved({ name: "Upload", doc: "Uploads." }))).toEqual(["Uploads."]);
  });
});

describe("fieldDocs", () => {
  it("keeps the first paragraph and leaves the marks out", () => {
    const docs = fieldDocs(app.sources as never, { typeName: "v1.ListRequest" } as never);
    expect([...docs]).toEqual([
      ["owner", "Who owns it.\nA login."],
      ["repo", ""],
      ["state", ""],
      ["pick", "Which one."],
    ]);
  });
});
