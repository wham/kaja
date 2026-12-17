import { describe, expect, it } from "bun:test";
import { offerPane, scriptPanes, showPane, STEPS_ORIGIN, togglePane } from "./scriptView";
import { TextBuffer } from "./textBuffer";

const HEAD = `import { Things } from "things";\n`;
const ONE = `${HEAD}await Things.Get({});`;
const TWO = `${ONE}\nawait Things.List({});`;

describe("scriptPanes", () => {
  it("opens a script on its steps and a lone call on its code and its log", () => {
    expect(scriptPanes(new TextBuffer("a.ts", TWO))).toEqual(["steps"]);
    expect(scriptPanes(new TextBuffer("b.ts", ONE))).toEqual(["code", "log"]);
    expect(scriptPanes(new TextBuffer("c.ts", ONE), true)).toEqual(["code"]);
  });

  it("opens a lone question on its code and the steps it is asked in", () => {
    expect(scriptPanes(new TextBuffer("a.ts", `import { kaja } from "kaja";\nawait kaja.askStr("Which?");`))).toEqual(["code", "steps"]);
  });

  it("follows the text until somebody picks", () => {
    const buffer = new TextBuffer("a.ts", ONE);
    scriptPanes(buffer);
    buffer.setValue(TWO);
    expect(scriptPanes(buffer)).toEqual(["steps"]);
    togglePane(buffer, "code");
    buffer.setValue(ONE);
    expect(scriptPanes(buffer)).toEqual(["code", "steps"]);
  });

  it("takes typing in the code as picking it, and a value written from the steps as nothing", () => {
    const typed = new TextBuffer("a.ts", ONE);
    scriptPanes(typed);
    typed.setValue(`${ONE}\n`, {});
    typed.setValue(TWO);
    expect(scriptPanes(typed)).toEqual(["code", "log"]);

    const stepped = new TextBuffer("b.ts", ONE);
    scriptPanes(stepped);
    stepped.setValue(`${ONE}\n`, STEPS_ORIGIN);
    stepped.setValue(TWO);
    expect(scriptPanes(stepped)).toEqual(["steps"]);
  });

  it("keeps the panes in one order, and the last one on", () => {
    const buffer = new TextBuffer("a.ts", TWO);
    togglePane(buffer, "log");
    togglePane(buffer, "code");
    expect(scriptPanes(buffer)).toEqual(["code", "steps", "log"]);
    togglePane(buffer, "steps");
    togglePane(buffer, "code");
    togglePane(buffer, "log");
    expect(scriptPanes(buffer)).toEqual(["log"]);
  });

  it("turns a pane on for a run only until somebody has arranged them", () => {
    const buffer = new TextBuffer("a.ts", ONE);
    offerPane(buffer, "steps");
    expect(scriptPanes(buffer)).toEqual(["code", "steps", "log"]);
    togglePane(buffer, "steps");
    offerPane(buffer, "steps");
    expect(scriptPanes(buffer)).toEqual(["code", "log"]);
  });

  it("shows a run where only the code was on", () => {
    const buffer = new TextBuffer("a.ts", ONE);
    togglePane(buffer, "log");
    offerPane(buffer, "log");
    expect(scriptPanes(buffer)).toEqual(["code", "log"]);
  });

  it("keeps a phone's one view apart from the window's", () => {
    const buffer = new TextBuffer("a.ts", TWO);
    showPane(buffer, "log", true);
    expect(scriptPanes(buffer, true)).toEqual(["log"]);
    expect(scriptPanes(buffer)).toEqual(["steps"]);
  });
});
