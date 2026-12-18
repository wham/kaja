import { describe, expect, it } from "bun:test";
import { Inline, parseInline, parseParagraphs, plainText } from "./inlineMarkdown";

function marked(source: string): string {
  const write = (nodes: Inline[]): string =>
    nodes
      .map((node) => {
        if (node.kind === "text") return node.text;
        if (node.kind === "code") return `<code>${node.text}</code>`;
        if (node.kind === "link") return `<a ${node.href}>${write(node.children)}</a>`;
        return `<${node.kind}>${write(node.children)}</${node.kind}>`;
      })
      .join("");
  return write(parseInline(source));
}

describe("parseInline", () => {
  it("reads code, bold, italic and links", () => {
    expect(marked("plus `query` for keywords")).toBe("plus <code>query</code> for keywords");
    expect(marked("**bold**, *italic* and _italic_")).toBe("<strong>bold</strong>, <em>italic</em> and <em>italic</em>");
    expect(marked("see [the docs](https://example.com/a_(b)).")).toBe("see <a https://example.com/a_(b)>the docs</a>.");
  });

  it("nests one mark in another", () => {
    expect(marked("**a `b` *c***")).toBe("<strong>a <code>b</code> <em>c</em></strong>");
    expect(marked("*a **b** c*")).toBe("<em>a <strong>b</strong> c</em>");
    expect(marked("***both***")).toBe("<strong><em>both</em></strong>");
    expect(marked("[[bug] **fix**](https://example.com)")).toBe("<a https://example.com>[bug] <strong>fix</strong></a>");
  });

  it("reads nothing inside code", () => {
    expect(marked("`a *b* _c_`")).toBe("<code>a *b* _c_</code>");
    expect(marked("`` a`b ``")).toBe("<code>a`b</code>");
  });

  it("leaves what is not a mark as it was written", () => {
    for (const text of [
      "list_issue_statuses and snake_case_name",
      "__init__",
      "5*3*2 and 2 * 3 * 4",
      "a ** b ** c",
      "an unclosed `tick, *star and **stars",
      "`one\ntwo`",
      "**",
      "****",
      "# 12 issues\n- one\n- two",
      "[x](javascript:alert(1)) [y]",
      "```",
    ]) {
      expect(marked(text)).toBe(text);
    }
  });

  it("writes an escaped mark plain", () => {
    expect(marked("\\*not italic\\* and \\`not code\\`")).toBe("*not italic* and `not code`");
    expect(marked("C:\\temp")).toBe("C:\\temp");
  });

  it("stays quick on text full of marks", () => {
    const start = performance.now();
    parseInline("*a ".repeat(2000));
    parseInline("**a ".repeat(2000));
    parseInline("[".repeat(2000));
    parseInline("_a ".repeat(2000));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("plainText", () => {
  it("drops the marks and keeps the words", () => {
    expect(plainText("**Done**: `3` of [5](https://example.com)")).toBe("Done: 3 of 5");
  });
});

describe("parseParagraphs", () => {
  it("runs lines on into a paragraph and breaks at a blank line", () => {
    expect(parseParagraphs("Read the **repo**\nand its pulls.\n\nThen count.")).toEqual([
      { kind: "prose", text: "Read the **repo** and its pulls." },
      { kind: "prose", text: "Then count." },
    ]);
  });

  it("keeps a fence's lines as they were written", () => {
    expect(parseParagraphs("Run it as\n```sh\nkaja://run/x?id=1\n  indented\n```\nand wait.")).toEqual([
      { kind: "prose", text: "Run it as" },
      { kind: "fence", language: "sh", code: "kaja://run/x?id=1\n  indented" },
      { kind: "prose", text: "and wait." },
    ]);
  });

  it("runs a fence left open to the end", () => {
    expect(parseParagraphs("```\na\nb")).toEqual([{ kind: "fence", code: "a\nb" }]);
  });
});
