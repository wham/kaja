import { describe, expect, it } from "bun:test";
import { movedHeight, movedShares } from "./paneShares";

const EVEN = { code: 1, canvas: 1, log: 1 };

describe("movedShares", () => {
  it("moves one seam and leaves the third view as it was", () => {
    const next = movedShares(EVEN, ["code", "canvas", "log"], 0, 100, 1200);
    expect(next.code).toBeCloseTo(1.25);
    expect(next.canvas).toBeCloseTo(0.75);
    expect(next.log).toBe(1);
  });

  it("stops where a view would be too narrow to read", () => {
    const next = movedShares(EVEN, ["code", "log"], 0, -5000, 1000);
    expect(next.code).toBeCloseTo(0.44);
    expect(next.code + next.log).toBeCloseTo(2);
  });

  it("holds still where there is no room to give", () => {
    expect(movedShares(EVEN, ["code", "log"], 0, 50, 300)).toEqual(EVEN);
  });
});

describe("movedHeight", () => {
  it("gives the log what the seam over it moves up by", () => {
    expect(movedHeight(0.4, -100, 1000)).toBeCloseTo(0.5);
    expect(movedHeight(0.4, 100, 1000)).toBeCloseTo(0.3);
  });

  it("stops where either side would be too short to read", () => {
    expect(movedHeight(0.4, 5000, 1000)).toBeCloseTo(0.12);
    expect(movedHeight(0.4, -5000, 1000)).toBeCloseTo(0.88);
  });

  it("splits evenly where there is no room to give", () => {
    expect(movedHeight(0.4, 50, 200)).toBe(0.5);
  });

  it("holds still before there is a height to share", () => {
    expect(movedHeight(0.4, 50, 0)).toBe(0.4);
  });
});
