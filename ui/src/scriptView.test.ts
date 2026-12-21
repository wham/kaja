import { describe, expect, it } from "bun:test";
import { offerPane, runPane, scriptPanes, showPane, CANVAS_ORIGIN, togglePane } from "./scriptView";
import { TextBuffer } from "./textBuffer";

const HEAD = `import { Things } from "things";\n`;
const ONE = `${HEAD}await Things.Get({});`;
const TWO = `${ONE}\nawait Things.List({});`;

describe("scriptPanes", () => {
  it("opens a script on its canvas, a lone call included", () => {
    expect(scriptPanes(new TextBuffer("a.ts", TWO))).toEqual(["canvas"]);
    expect(scriptPanes(new TextBuffer("b.ts", ONE))).toEqual(["canvas"]);
    expect(scriptPanes(new TextBuffer("c.ts", ONE), true)).toEqual(["canvas"]);
  });

  it("opens a script with nothing on its canvas on its code, and reads its run in the log", () => {
    const buffer = new TextBuffer("a.ts", "");
    expect(scriptPanes(buffer)).toEqual(["code"]);
    expect(runPane(buffer)).toBe("log");
    expect(runPane(new TextBuffer("b.ts", ONE))).toBe("canvas");
  });

  it("follows the text until somebody picks", () => {
    const buffer = new TextBuffer("a.ts", "");
    scriptPanes(buffer);
    buffer.setValue(ONE);
    expect(scriptPanes(buffer)).toEqual(["canvas"]);
    togglePane(buffer, "log");
    buffer.setValue("");
    expect(scriptPanes(buffer)).toEqual(["canvas", "log"]);
  });

  it("takes typing in the code as picking it, and a value written on the canvas as nothing", () => {
    const typed = new TextBuffer("a.ts", "");
    scriptPanes(typed);
    typed.setValue("\n", {});
    typed.setValue(TWO);
    expect(scriptPanes(typed)).toEqual(["code"]);

    const stepped = new TextBuffer("b.ts", ONE);
    scriptPanes(stepped);
    stepped.setValue(`${ONE}\n`, CANVAS_ORIGIN);
    stepped.setValue("");
    expect(scriptPanes(stepped)).toEqual(["code"]);
  });

  it("keeps the panes in one order, and the last one on", () => {
    const buffer = new TextBuffer("a.ts", TWO);
    togglePane(buffer, "log");
    togglePane(buffer, "code");
    expect(scriptPanes(buffer)).toEqual(["canvas", "code", "log"]);
    togglePane(buffer, "canvas");
    togglePane(buffer, "code");
    togglePane(buffer, "log");
    expect(scriptPanes(buffer)).toEqual(["log"]);
  });

  it("turns a pane on for a run only until somebody has arranged them", () => {
    const buffer = new TextBuffer("a.ts", ONE);
    offerPane(buffer, "log");
    expect(scriptPanes(buffer)).toEqual(["canvas", "log"]);
    togglePane(buffer, "canvas");
    offerPane(buffer, "canvas");
    expect(scriptPanes(buffer)).toEqual(["log"]);
  });

  it("shows a run where only the code was on", () => {
    const buffer = new TextBuffer("a.ts", ONE);
    togglePane(buffer, "code");
    togglePane(buffer, "canvas");
    offerPane(buffer, "canvas");
    expect(scriptPanes(buffer)).toEqual(["canvas", "code"]);
  });

  it("keeps a phone's one view apart from the window's", () => {
    const buffer = new TextBuffer("a.ts", TWO);
    showPane(buffer, "log", true);
    expect(scriptPanes(buffer, true)).toEqual(["log"]);
    expect(scriptPanes(buffer)).toEqual(["canvas"]);
  });
});
