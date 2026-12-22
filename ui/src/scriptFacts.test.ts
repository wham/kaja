import { describe, expect, it } from "bun:test";
import { scriptFacts, usesOnlyApp } from "./scriptFacts";

const KAJA = 'import { kaja } from "kaja";\n';
const ZOO = 'import { Pets } from "zoo";\n';

describe("scriptFacts", () => {
  it("reads every way a script names a module", () => {
    const facts = scriptFacts(`${ZOO}export * from "farm";\nawait import("aquarium/v1");`);
    expect(facts?.modules.map(({ specifier }) => specifier)).toEqual(["zoo", "farm", "aquarium/v1"]);
  });

  it("answers the same text with the same reading, a broken one included", () => {
    expect(scriptFacts(ZOO)).toBe(scriptFacts(ZOO)!);
    expect(scriptFacts("import { from")).toBeUndefined();
    expect(scriptFacts("import { from")).toBeUndefined();
  });
});

describe("usesOnlyApp", () => {
  const only = (code: string) => usesOnlyApp(code, "zoo");

  it("is a script importing the app and nothing but kaja beside it", () => {
    expect(only(`${ZOO}await Pets.List({});`)).toBe(true);
    expect(only(`${KAJA}${ZOO}kaja.table((await Pets.List({})).pets);`)).toBe(true);
    expect(only('import { Pets } from "zoo/v1/pets";\nawait Pets.List({});')).toBe(true);
  });

  it("is not a script that uses another app", () => {
    expect(only(`${ZOO}import { Cows } from "farm";`)).toBe(false);
    expect(only(`${ZOO}await import("farm");`)).toBe(false);
    expect(only('import { Pets } from "zoology";')).toBe(false);
  });

  it("is not a script that reaches something without an import", () => {
    expect(only(`${ZOO}await fetch("https://example.com");`)).toBe(false);
    expect(only(`${ZOO}const get = globalThis.fetch;`)).toBe(false);
    expect(only(`${KAJA}${ZOO}kaja.run("report");`)).toBe(false);
    expect(only(`${KAJA}${ZOO}kaja.run(name);`)).toBe(false);
    expect(only(`${ZOO}await import(name);`)).toBe(false);
  });

  it("is not a script that uses no app, or that doesn't parse", () => {
    expect(only("")).toBe(false);
    expect(only(`${KAJA}kaja.code("zoo");`)).toBe(false);
    expect(only(`${ZOO}await Pets.List({`)).toBe(false);
  });
});
