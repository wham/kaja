import { describe, expect, it } from "bun:test";
import { followTop, scrolledBack } from "./canvasFollow";

const view = { scrollTop: 500, clientHeight: 400, scrollHeight: 900, answered: { top: 700, bottom: 780 } };

describe("followTop", () => {
  it("stays at the end while what follows the answer fits", () => {
    expect(followTop({ ...view, scrollHeight: 1000 })).toBe(600);
  });

  it("stops with the answered block at the top", () => {
    expect(followTop({ ...view, scrollHeight: 3000 })).toBe(688);
  });

  it("goes past the answered block to the next question", () => {
    expect(followTop({ ...view, scrollHeight: 3000, waiting: { top: 2800, bottom: 2988 } })).toBe(2600);
  });

  it("shows the start of a question taller than the canvas", () => {
    expect(followTop({ ...view, scrollHeight: 3000, waiting: { top: 2000, bottom: 2988 } })).toBe(1988);
  });

  it("never scrolls back up", () => {
    expect(followTop({ ...view, scrollTop: 750, scrollHeight: 3000 })).toBe(750);
  });
});

describe("scrolledBack", () => {
  it("is a move up that leaves the end", () => {
    expect(scrolledBack(500, { scrollTop: 450, clientHeight: 400, scrollHeight: 900 })).toBe(true);
  });

  it("is not the offset a collapsing block clamps, nor a move down", () => {
    expect(scrolledBack(500, { scrollTop: 420, clientHeight: 400, scrollHeight: 820 })).toBe(false);
    expect(scrolledBack(500, { scrollTop: 550, clientHeight: 400, scrollHeight: 1200 })).toBe(false);
  });
});
