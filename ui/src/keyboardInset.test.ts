import { expect, test } from "bun:test";
import { hiddenByKeyboard } from "./keyboardInset";

test("a field under the keyboard is hidden", () => {
  expect(hiddenByKeyboard(520, 564, 500)).toBe(true);
});

test("a field flush against the keyboard is hidden, since what is under it would be", () => {
  expect(hiddenByKeyboard(450, 494, 500)).toBe(true);
});

test("a field well above the keyboard is left where it is", () => {
  expect(hiddenByKeyboard(100, 144, 500)).toBe(false);
});

test("a field scrolled off the top is hidden", () => {
  expect(hiddenByKeyboard(-20, 24, 500)).toBe(true);
});

test("a field too tall for the margin only has to fit", () => {
  expect(hiddenByKeyboard(10, 480, 500)).toBe(false);
});
