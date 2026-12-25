import { expect, test } from "bun:test";
import { sheetDismisses } from "./sheetDrag";

test("a sheet pulled far enough is put away", () => {
  expect(sheetDismisses(120, 0)).toBe(true);
});

test("a short slow pull settles back", () => {
  expect(sheetDismisses(30, 0.1)).toBe(false);
});

test("a flick puts it away however short", () => {
  expect(sheetDismisses(20, 0.8)).toBe(true);
});

test("a pull that ended above where it began settles back", () => {
  expect(sheetDismisses(-10, 0.9)).toBe(false);
});
