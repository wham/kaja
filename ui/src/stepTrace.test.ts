import { describe, expect, it } from "bun:test";
import { App, createPendingApp } from "./apps";
import { Block } from "./blocks";
import { Call, Kaja, StepRef, StepTrace } from "./kaja";
import { runScriptCaptured, traced } from "./scriptRunner";
import { readMarks } from "./scriptSteps";
import { Source } from "./sources";

const HEAD = `import { kaja } from "kaja";\nimport { Things } from "things";\n`;

function trace() {
  const calls: { label: string; at?: StepRef }[] = [];
  const blocks: { block: Block; at?: StepRef }[] = [];
  const seen = new Set<string>();
  let steps: StepTrace | undefined;
  const kaja = new Kaja({
    onMethodCallUpdate: () => {},
    onAsk: async () => ["yes"],
    onApprove: async () => "approved" as const,
    onBlockUpdate: (blockId, block, at) => {
      if (seen.has(blockId)) return;
      seen.add(blockId);
      blocks.push({ block, at });
    },
    onLog: () => {},
    onSteps: (trace) => (steps = trace),
  });
  const app = createPendingApp({ name: "things", app: { oneofKind: undefined } });
  app.services = [{ name: "Things", packageName: "things", sourcePath: "things/things", typeName: "", methods: [] }];
  app.sources = [{ importPath: "things/things", serviceNames: ["Things"], enums: {} } as unknown as Source];
  const method = (label: string) => (input: unknown) =>
    new Call(label, input, async (at) => {
      calls.push({ label, at });
      return { items: [1, 2] };
    });
  app.clients["things.Things"] = { methodsFor: () => ({ Get: method("Get"), List: method("List") }) } as any;
  const run = (code: string) => runScriptCaptured(HEAD + code, kaja, [app as App]);
  return { run, calls, blocks, steps: () => steps };
}

describe("a run's marks", () => {
  it("names the call each step made", async () => {
    const { run, calls } = trace();
    const result = await run(`const a = await Things.Get({ id: 1 });\nconst b = await Things.List({});\nreturn a.items.length + b.items.length;`);
    expect(result.error).toBeUndefined();
    expect(result.result).toBe(4);
    expect(calls).toEqual([
      { label: "Get", at: { mark: 0 } },
      { label: "List", at: { mark: 1 } },
    ]);
  });

  it("names a call nothing awaited, and both of two made at once", async () => {
    const { run, calls } = trace();
    await run(`Things.Get({});\nawait Promise.all([Things.List({}), Things.Get({})]);`);
    expect(calls.map((call) => call.at?.mark).sort()).toEqual([0, 1, 2]);
  });

  it("names the block a verb drew, whatever its arguments went and did first", async () => {
    const { run, blocks, calls } = trace();
    const result = await run(`kaja.text("a");\nkaja.table((await Things.List({})).items, (item) => ({ item }));\nawait kaja.askStr("Sure?");`);
    expect(result.error).toBeUndefined();
    expect(blocks.map(({ block, at }) => [block.kind, at?.mark])).toEqual([
      ["text", 0],
      ["table", 1],
      ["ask", 3],
    ]);
    expect(calls).toEqual([{ label: "List", at: { mark: 2 } }]);
  });

  it("says which pass of each loop around it a call was made in", async () => {
    const { run, calls, steps } = trace();
    await run(
      `for (const a of [1, 2]) {\n  for (const b of [1, 2, 3]) {\n    if (b === 2) continue;\n    await Things.Get({ a, b });\n  }\n}\nawait Things.List({});`,
    );
    expect(calls.map((call) => call.at)).toEqual([
      { mark: 2, passes: [1, 1] },
      { mark: 2, passes: [1, 3] },
      { mark: 2, passes: [2, 4] },
      { mark: 2, passes: [2, 6] },
      { mark: 3 },
    ]);
    expect(steps()?.passes).toEqual({ 0: 2, 1: 6 });
  });

  it("says the last step it came to, which a verb is before its arguments are read", async () => {
    const { run, steps } = trace();
    const result = await run(`kaja.text("a");\nconst nothing: any = undefined;\nkaja.text(nothing.name);\nkaja.text("b");`);
    expect(result.error).toBeDefined();
    expect(steps()?.last).toEqual({ mark: 1 });
  });

  it("leaves a script it cannot name a step of alone", async () => {
    const { run } = trace();
    const result = await run(`const sum = [1, 2].reduce((a, b) => a + b, 0);\nreturn sum;`);
    expect(result.result).toBe(3);
  });
});

describe("readMarks", () => {
  it("keeps its shape through an edit to a value, and loses it to an edit to a step", () => {
    const shape = (code: string) => readMarks(HEAD + code)?.shape;
    const written = `for (const id of [1]) {\n  await Things.Get({ id, name: "a" });\n}\nkaja.text("done");`;
    expect(shape(written.replace('"a"', '"b"').replace("[1]", "[1, 2, 3]"))).toBe(shape(written));
    expect(shape(written.replace("Things.Get", "Things.List"))).not.toBe(shape(written));
    expect(shape(written.replace('kaja.text("done");', ""))).not.toBe(shape(written));
  });

  it("wraps a call whole, a verb at its receiver and a loop at the top of its body", () => {
    const code = `for (const id of [1]) {await Things.Get({ id });}\nkaja.text("done");`;
    expect(
      traced(
        code,
        readMarks(HEAD + code)!.list.map((mark) => ({ ...mark, wrap: [mark.wrap[0] - HEAD.length, mark.wrap[1] - HEAD.length] })),
      ),
    ).toBe(`for (const id of [1]) {__kajaStep(0);await __kajaStep(1,Things.Get({ id }));}\n__kajaStep(2,kaja).text("done");`);
  });
});
