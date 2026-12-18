import { describe, expect, it } from "bun:test";
import { hasSteps, opensOnCanvas, readSteps, Step, stepHint } from "./scriptSteps";

const HEAD = `import { kaja } from "kaja";\nimport { Things, Others } from "example";\n`;

function outline(steps: Step[] | undefined, depth = 0): string[] {
  return (steps ?? []).flatMap((step) => {
    const parts = step.parts.map((part) => (part.role === "value" ? `[${part.text}]` : part.role === "name" ? `<${part.text}>` : part.text)).join(" ");
    const head = step.kind === "code" ? `{${step.lines}}` : step.title;
    const line = [head, parts, step.result ? `-> ${step.result}` : ""].filter(Boolean).join(" ");
    return [`${"  ".repeat(depth)}${line}`, ...outline(step.children, depth + 1)];
  });
}

describe("readSteps", () => {
  it("reads a call as its request, literals as values and the rest by name", () => {
    const steps = readSteps(`${HEAD}const found = await Things.List({ owner, state: "open", perPage: 20, filter: { since } });\n`);
    expect(outline(steps)).toEqual(["Things.List <owner> state [open] perPage [20] <filter.since> -> found"]);
    expect(steps![0]).toMatchObject({ kind: "call", service: "Things", method: "List" });
  });

  it("says where a value is written", () => {
    const code = `${HEAD}await Things.List({ state: "open" });\n`;
    const value = readSteps(code)![0].parts.find((part) => part.role === "value")!;
    expect(code.slice(value.start, value.end)).toBe(`"open"`);
  });

  it("wraps what is neither a call nor a verb as code, naming what it declares", () => {
    const steps = readSteps(
      `${HEAD}const [owner, repo] = full.split("/");\nconst since = soon();\nawait Things.Get({ owner });\nfunction soon() {\n  return 1;\n}\n`,
    );
    expect(outline(steps)).toEqual(["{2} -> owner, repo, since", "Things.Get <owner>", "{3} function soon"]);
  });

  it("reads the comment directly over a step as its caption", () => {
    const steps = readSteps(
      `${HEAD}// Read the **thing**\n// and its friends.\nconst found = await Things.List({});\n\n// A note after a gap\n\nawait Others.Get({}); // beside\n// Count them.\nconst n = found.length;\nfor (const x of found) {\n  // One more.\n  await Things.Get({ x });\n}\n`,
    );
    expect(outline(steps)).toEqual([
      "Text Read the **thing**\nand its friends.",
      "Things.List -> found",
      "Others.Get",
      "Text Count them.",
      "{1} -> n",
      "Each <x of found>",
      "  Text One more.",
      "  Things.Get <x>",
    ]);
    expect(steps![0]).toMatchObject({ caption: true });
  });

  it("keeps a caption's lines apart, so a fence in it stays a block", () => {
    const steps = readSteps(`${HEAD}// Try:\n//\n// \`\`\`\n// kaja://run/x\n// \`\`\`\nawait Things.Get({});\n`);
    expect(steps![0].parts[0].text).toBe("Try:\n\n```\nkaja://run/x\n```");
  });

  it("does not count a caption as a step", () => {
    expect(opensOnCanvas(readSteps(`${HEAD}// Fetch it.\nawait Things.Get({});\n`))).toBe(false);
  });

  it("merges an input with the ask that stands in for it", () => {
    const steps = readSteps(`${HEAD}const full = kaja.input.repo || (await kaja.askStr("Which?"));\n`);
    expect(outline(steps)).toEqual(["Input [repo] or ask [Which?] -> full"]);
  });

  it("names calls made at once one by one", () => {
    const steps = readSteps(`${HEAD}const [a, b] = await Promise.all([Things.Get({}), Others.List({})]);\n`);
    expect(outline(steps)).toEqual(["At once", "  Things.Get -> a", "  Others.List -> b"]);
  });

  it("reads a table as its title, its rows and its columns", () => {
    const steps = readSteps(
      `${HEAD}kaja.table(pulls.items, (pr) => ({ title: pr.title, author: kaja.run("who-is", { user: pr.user }) }), { title: "Open" });\n`,
    );
    expect(outline(steps)).toEqual(["Table [Open] of <pulls.items> columns [title] [author ↗ who-is]"]);
  });

  it("puts the call a table pages through under it", () => {
    const steps = readSteps(`${HEAD}kaja.table(kaja.pages((page) => Things.List({ page })), ["name"]);\n`);
    expect(outline(steps)).toEqual(["Table columns [name]", "  Pages", "    Things.List <page>"]);
  });

  it("keeps a condition and a loop as groups, code inside them included", () => {
    const steps = readSteps(
      `${HEAD}if (rows.length > 0) {\n  const top = rows[0];\n  kaja.code(\`Top: \${top.name}\`);\n}\nfor (const row of rows) {\n  await Things.Get({ id: row.id });\n}\n`,
    );
    expect(outline(steps)).toEqual(["If <rows.length > 0>", "  {1} -> top", "  Code <`Top: ${top.name}`>", "Each <row of rows>", "  Things.Get id <row.id>"]);
  });

  it("reads an approval as the call it holds and a load test as its body", () => {
    const steps = readSteps(
      `${HEAD}await kaja.approve(Things.Delete({ id: 1 }));\nawait kaja.perfTest(async () => {\n  await Things.Get({});\n}, { iterations: 10 });\n`,
    );
    expect(outline(steps)).toEqual(["Approve", "  Things.Delete id [1]", "Load test iterations [10]", "  Things.Get"]);
  });

  it("reads a fetch by its verb", () => {
    const steps = readSteps(`await fetch("https://example.com/hook", { method: "post" });\n`);
    expect(steps![0]).toMatchObject({ kind: "fetch", method: "POST" });
    expect(outline(steps)).toEqual(["fetch [https://example.com/hook]"]);
  });

  it("lists the choices an ask offers", () => {
    const steps = readSteps(`${HEAD}const language = (await kaja.askSelect("Which?", ["Go", "Rust"], { other: true })).toLowerCase();\n`);
    expect(outline(steps)).toEqual(["Ask [Which?] from [Go] [Rust] -> language"]);
  });

  it("follows kaja under another name and ignores a type import", () => {
    const steps = readSteps(`import { kaja as k } from "kaja";\nimport type { Thing } from "example";\nk.code("hi");\nThing.Get({});\n`);
    expect(outline(steps)).toEqual(["Code [hi]", "{1}"]);
  });

  it("has nothing to say about a file that does not parse", () => {
    expect(readSteps(`${HEAD}await Things.Get({`)).toBeUndefined();
  });
});

describe("hasSteps", () => {
  it("is false for a script that is code alone", () => {
    expect(hasSteps(readSteps(`const a = 1;\nconsole.log(a);\n`))).toBe(false);
    expect(hasSteps(readSteps(``))).toBe(false);
    expect(hasSteps(undefined)).toBe(false);
  });

  it("is true once the script calls or draws", () => {
    expect(hasSteps(readSteps(`${HEAD}kaja.code("hi");\n`))).toBe(true);
  });
});

describe("opensOnCanvas", () => {
  it("is false for a lone call, which is what clicking a method writes", () => {
    expect(opensOnCanvas(readSteps(`${HEAD}const response = await Things.Get({ id: "" });\n`))).toBe(false);
  });

  it("is true from the second step, wherever it is written", () => {
    expect(opensOnCanvas(readSteps(`${HEAD}const [a, b] = await Promise.all([Things.Get({}), Others.List({})]);\n`))).toBe(true);
    expect(opensOnCanvas(readSteps(`${HEAD}kaja.table(await Things.List({}), ["name"]);\n`))).toBe(true);
  });
});

describe("stepHint", () => {
  const hint = (statement: string) => stepHint(readSteps(`${HEAD}${statement}\n`)![0]);

  it("says how a question is answered", () => {
    expect(hint(`await kaja.askStr("Name?");`)).toBe("type an answer");
    expect(hint(`await kaja.askInt("How many?");`)).toBe("type a number");
    expect(hint(`await kaja.askSelect("Which?", teams, (team) => team.name);`)).toBe("pick one of teams");
    expect(hint(`await kaja.askSelectMany("Which?", ["a", "b", "c", "d", "e", "f", "g", "h"]);`)).toBe("pick any of a, b, c, d, e, f and 2 more");
  });

  it("names a table's columns, and its rows where the columns are not written", () => {
    expect(hint(`kaja.table(found.items, (item) => ({ id: item.id, name: item.name }));`)).toBe("id, name");
    expect(hint(`kaja.table(found.items);`)).toBe("found.items");
    expect(hint(`kaja.table();`)).toBe("");
  });
});
