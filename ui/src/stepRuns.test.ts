import { describe, expect, it } from "bun:test";
import { FileConsole } from "./consoles";
import { MethodCall, StepRef } from "./kaja";
import { RunGroup } from "./runs";
import { placedMarks, readMarks, readSteps } from "./scriptSteps";
import { drewInOrder, isOutdated, leadItem, loopDrew, loopRun, nextFailedPass, openPass, readsOnto, sentValue, stepItems, tickPasses } from "./stepRuns";

const HEAD = `import { kaja } from "kaja";\nimport { Things } from "things";\n`;
// Marks: 0 the outer loop, 1 the inner loop, 2 Things.Get, 3 Things.List.
const CODE = `${HEAD}for (const a of as) {\n  for (const b of bs) {\n    await Things.Get({ a, b });\n  }\n}\nawait Things.List({});\n`;
const marks = readMarks(CODE)!;

let ids = 0;
function call(at: StepRef, failed = false, durationMs = 10): MethodCall {
  return {
    id: `call-${ids++}`,
    appName: "things",
    service: { name: "Things" } as MethodCall["service"],
    method: { name: "Get" } as MethodCall["method"],
    input: {},
    timestamp: 0,
    durationMs,
    at,
    ...(failed ? { error: { message: "no" } } : { output: {} }),
  };
}

function ran(calls: MethodCall[], passes: { [mark: number]: number }, shape = marks.shape): RunGroup {
  const file = new FileConsole();
  file.startRun({ id: "run", title: "run", startedAt: 0, durationMs: 1 });
  file.recordSteps("run", { shape, passes });
  for (const made of calls) file.recordCall("run", made, 0);
  return file.group("run")!;
}

// Two outer passes of three inner ones each, the inner loop counting from its start.
const group = ran(
  [
    call({ mark: 2, passes: [1, 1] }),
    call({ mark: 2, passes: [1, 2] }, true, 40),
    call({ mark: 2, passes: [2, 4] }),
    call({ mark: 2, passes: [2, 6] }),
    call({ mark: 3 }),
  ],
  { 0: 2, 1: 6 },
);

describe("readsOnto", () => {
  it("holds for the script a run was made on, and for nothing else", () => {
    expect(readsOnto(group, marks)).toBe(true);
    expect(readsOnto(group, readMarks(CODE.replace("Things.List({})", "Things.Get({})")))).toBe(false);
    expect(readsOnto(ran([], {}, "call Things.Get"), marks)).toBe(false);
    expect(readsOnto(undefined, marks)).toBe(false);
  });
});

describe("isOutdated", () => {
  const read = (code: string) => readMarks(code);

  it("is a run whose steps the script no longer has, until they are back", () => {
    expect(isOutdated(group, read(CODE.replace("await Things.List({});", "")))).toBe(true);
    expect(isOutdated(group, read(HEAD))).toBe(true);
    expect(isOutdated(group, read(CODE.replace("Things.List({})", 'Things.List({ name: "a" })')))).toBe(false);
    expect(isOutdated(group, read(CODE))).toBe(false);
  });

  it("is not a run still going, nor one that recorded no steps", () => {
    const file = new FileConsole();
    file.startRun({ id: "run", title: "run", startedAt: 0 });
    file.recordSteps("run", { shape: marks.shape, passes: {} });
    expect(isOutdated(file.group("run"), read(HEAD))).toBe(false);
    const unmarked = new FileConsole();
    unmarked.startRun({ id: "run", title: "run", startedAt: 0, durationMs: 1 });
    expect(isOutdated(unmarked.group("run"), marks)).toBe(false);
  });
});

describe("stepItems", () => {
  it("is everything a step made until a pass is picked", () => {
    expect(stepItems(group, marks, 2, new Map()).length).toBe(4);
    expect(stepItems(group, marks, 3, new Map()).length).toBe(1);
  });

  it("is what the step made in the pass that is picked, at whichever depth", () => {
    expect(stepItems(group, marks, 2, new Map([[0, 2]])).map((item) => item.at?.passes)).toEqual([
      [2, 4],
      [2, 6],
    ]);
    expect(
      stepItems(
        group,
        marks,
        2,
        new Map([
          [0, 1],
          [1, 2],
        ]),
      ).length,
    ).toBe(1);
    expect(stepItems(group, marks, 3, new Map([[0, 2]])).length).toBe(1);
  });

  it("reads a run that grew since it was last read", () => {
    const file = new FileConsole();
    file.startRun({ id: "run", title: "run", startedAt: 0 });
    file.recordSteps("run", { shape: marks.shape, passes: {} });
    file.recordCall("run", call({ mark: 3 }), 0);
    const growing = file.group("run")!;
    expect(stepItems(growing, marks, 3, new Map()).length).toBe(1);
    file.recordCall("run", call({ mark: 3 }), 0);
    expect(stepItems(growing, marks, 3, new Map()).length).toBe(2);
  });
});

describe("loopRun", () => {
  it("counts every pass the run made, the ones nothing happened in included", () => {
    const inner = loopRun(group, marks, 1, new Map());
    expect(inner.passes.map((pass) => [pass.pass, pass.calls])).toEqual([
      [1, 1],
      [2, 1],
      [3, 0],
      [4, 1],
      [5, 0],
      [6, 1],
    ]);
    expect(inner.failed).toBe(1);
    expect(inner.passes[1]).toMatchObject({ failed: true, durationMs: 40 });
    expect(loopRun(group, marks, 0, new Map()).passes.map((pass) => pass.calls)).toEqual([2, 2]);
  });

  it("shows an inner loop the passes it made during the outer pass that is picked", () => {
    expect(loopRun(group, marks, 1, new Map([[0, 2]])).passes.map((pass) => pass.pass)).toEqual([4, 5, 6]);
    expect(loopRun(group, marks, 1, new Map([[0, 1]])).failed).toBe(1);
  });

  it("has no passes for a loop the run never entered", () => {
    expect(loopRun(ran([call({ mark: 3 })], {}), marks, 0, new Map()).passes).toEqual([]);
  });
});

describe("tickPasses", () => {
  it("draws a pass a tick until there are too many, then runs of them", () => {
    const passes = loopRun(group, marks, 1, new Map()).passes;
    expect(tickPasses(passes, 60).length).toBe(6);
    expect(tickPasses(passes, 3).map((tick) => tick.map((pass) => pass.pass))).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
  });
});

describe("sentValue", () => {
  it("reads what a request sent under a key, nested ones included", () => {
    expect(sentValue({ owner: "kaja-tools", page: { size: 20 } }, "owner")).toBe("kaja-tools");
    expect(sentValue({ owner: "kaja-tools", page: { size: 20 } }, "page.size")).toBe("20");
    expect(sentValue({ draft: false }, "draft")).toBe("false");
  });

  it("has nothing to say about a value a chip cannot", () => {
    expect(sentValue({ page: { size: 20 } }, "page")).toBeUndefined();
    expect(sentValue({}, "owner")).toBeUndefined();
    expect(sentValue(undefined, "owner")).toBeUndefined();
  });
});

describe("leadItem", () => {
  it("is the failure where there is one, and the last thing made where there is not", () => {
    const items = stepItems(group, marks, 2, new Map());
    expect(leadItem(items)).toBe(items[1]);
    expect(leadItem([items[0], items[2]])).toBe(items[2]);
    expect(leadItem([])).toBeUndefined();
  });
});

describe("the pass a loop is read at", () => {
  const passes = [false, true, false, true].map((failed, index) => ({ pass: index + 1, calls: 1, failed, running: false, durationMs: 1 }));
  it("is the latest while it runs, and then the first that failed or the last", () => {
    expect(openPass({ passes, failed: 2 }, true)).toBe(4);
    expect(openPass({ passes, failed: 2 }, false)).toBe(2);
    expect(openPass({ passes: passes.filter((pass) => !pass.failed), failed: 0 }, false)).toBe(3);
    expect(openPass({ passes: [], failed: 0 }, false)).toBeUndefined();
  });

  it("steps through the ones that failed and back round", () => {
    expect(nextFailedPass({ passes, failed: 2 }, 2)).toBe(4);
    expect(nextFailedPass({ passes, failed: 2 }, 4)).toBe(2);
    expect(nextFailedPass({ passes: passes.slice(0, 2), failed: 1 }, 2)).toBeUndefined();
  });
});

describe("drewInOrder", () => {
  const drew = (body: string, ats: StepRef[]) => {
    const code = `${HEAD}${body}`;
    const read = readMarks(code)!;
    const file = new FileConsole();
    file.startRun({ id: "run", title: "run", startedAt: 0, durationMs: 1 });
    file.recordSteps("run", { shape: read.shape, passes: {} });
    ats.forEach((at, index) => file.recordBlock("run", `block-${index}`, { kind: "text", text: "" }, 0, at));
    const made = file.group("run")!;
    return { inOrder: drewInOrder(made, read, placedMarks(readSteps(code)!, read)), made, read };
  };

  it("holds for a page drawn from the top, a loop's passes one after another", () => {
    const loop = `for (const a of await kaja.askSelectMany("Which?", as)) {\n  kaja.code("a");\n  kaja.code("b");\n}`;
    const { inOrder, made, read } = drew(loop, [
      { mark: 1 },
      { mark: 2, passes: [1] },
      { mark: 3, passes: [1] },
      { mark: 2, passes: [2] },
      { mark: 3, passes: [2] },
    ]);
    expect(inOrder).toBe(true);
    expect(loopDrew(made, read, 0)).toBe(true);
  });

  it("holds for a table over an answer asked for in its own arguments", () => {
    expect(drew(`kaja.table(await kaja.askSelectMany("Which?", as));`, [{ mark: 1 }, { mark: 0 }]).inOrder).toBe(true);
  });

  it("does not hold for a helper drawing between two steps", () => {
    expect(drew(`kaja.code("a");\nshow();\nkaja.code("b");\nfunction show() {\n  kaja.code("c");\n}`, [{ mark: 0 }, { mark: 2 }, { mark: 1 }]).inOrder).toBe(
      false,
    );
  });

  it("does not hold for a block no step reports", () => {
    expect(drew(`kaja.code(await kaja.askStr("Who?"));`, [{ mark: 1 }, { mark: 0 }]).inOrder).toBe(false);
  });
});
