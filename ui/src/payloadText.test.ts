import { expect, test } from "bun:test";
import { jsonText, parsePayload, drawnText, printJson, runsPast } from "./payloadText";

test("prints a payload the way the pane shows it", () => {
  expect(printJson({ id: "issue-1", labels: [1, 2] })).toEqual(`{\n  "id": "issue-1",\n  "labels": [\n    1,\n    2\n  ]\n}`);
});

test("prints a 64-bit field rather than throwing on it", () => {
  expect(printJson({ id: 9007199254740993n })).toEqual(`{\n  "id": 9007199254740993\n}`);
});

test("undefined has nothing to print", () => {
  expect(printJson(undefined)).toEqual("");
});

test("a payload under the ceiling is drawn as itself", () => {
  const text = printJson({ id: "x" });
  expect(drawnText(text)).toEqual(text);
});

test("a payload over the ceiling says how much of it is not drawn", () => {
  const text = "x".repeat(2_000_100);
  const drawn = drawnText(text);
  expect(drawn.length).toBeLessThan(text.length);
  expect(drawn).toContain("100 more characters not shown");
});

test("counts the lines a text takes, a long one wrapping", () => {
  expect(runsPast("", 1, 10)).toBe(false);
  expect(runsPast("a\nb\nc", 3, 10)).toBe(false);
  expect(runsPast("a\nb\nc\nd", 3, 10)).toBe(true);
  expect(runsPast("a".repeat(30), 3, 10)).toBe(false);
  expect(runsPast("a".repeat(31), 3, 10)).toBe(true);
});

test("a payload keeps the integers a number would round", () => {
  const text = '{"id":1234567890123456789,"low":-9007199254740993,"note":"1234567890123456789 \\"9007199254740993","n":[1,2.5,1e3,1000000000000000]}';
  expect(jsonText(parsePayload(text))).toBe(text.replace("1e3", "1000"));
  expect((parsePayload(text) as any).n).toEqual([1, 2.5, 1000, 1000000000000000]);
});

test("marking an integer doesn't make bad JSON good", () => {
  expect(() => parsePayload("{1234567890123456789: 1}")).toThrow();
});

test("an integer after a very long string is still exact", () => {
  const text = `{"s":"${'\\"'.repeat(2_500_000)}","id":1234567890123456789}`;
  expect(jsonText(parsePayload(text)) === text).toBe(true);
});
