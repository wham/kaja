import { describe, expect, it } from "bun:test";
import { movedShares } from "./paneShares";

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
