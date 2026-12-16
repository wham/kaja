import { describe, expect, it } from "bun:test";
import { chooseScriptMode, scriptMode, STEPS_ORIGIN } from "./scriptView";
import { TextBuffer } from "./textBuffer";

const HEAD = `import { Things } from "things";\n`;
const ONE = `${HEAD}await Things.Get({});`;
const TWO = `${ONE}\nawait Things.List({});`;

describe("scriptMode", () => {
  it("follows the text until somebody picks", () => {
    const buffer = new TextBuffer("a.ts", ONE);
    expect(scriptMode(buffer)).toBe("code");
    buffer.setValue(TWO);
    expect(scriptMode(buffer)).toBe("steps");
    chooseScriptMode(buffer, "code");
    buffer.setValue(`${TWO}\n`);
    expect(scriptMode(buffer)).toBe("code");
  });

  it("takes typing in the code as picking it, and a value written from the steps as nothing", () => {
    const typed = new TextBuffer("a.ts", ONE);
    scriptMode(typed);
    typed.setValue(`${ONE}\n`, {});
    typed.setValue(TWO);
    expect(scriptMode(typed)).toBe("code");

    const stepped = new TextBuffer("b.ts", ONE);
    scriptMode(stepped);
    stepped.setValue(`${ONE}\n`, STEPS_ORIGIN);
    stepped.setValue(TWO);
    expect(scriptMode(stepped)).toBe("steps");
  });
});
