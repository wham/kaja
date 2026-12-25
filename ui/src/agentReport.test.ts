import { describe, expect, it } from "bun:test";
import { fitReport } from "./agentReport";

const text = (value: unknown) => JSON.stringify(value);

describe("fitReport", () => {
  it("leaves a payload the server would show whole as it is", () => {
    const report = { console: ["a"], methodCalls: [{ input: { id: 1 }, output: "x".repeat(50_000) }] };
    const fitted = fitReport(report, text);
    expect(fitted.console).toEqual(["a"]);
    expect((fitted.methodCalls[0] as { input: unknown }).input).toEqual({ id: 1 });
  });

  it("cuts the payloads of one it would refuse, and says so", () => {
    const report = {
      console: [],
      methodCalls: Array.from({ length: 500 }, (_, id) => ({ method: "Get", input: { id }, output: { blob: "x".repeat(20_000) } })),
    };
    const fitted = fitReport(report, text);
    expect(text(fitted)!.length).toBeLessThan(2_500_000);
    const call = fitted.methodCalls[3] as { method: string; input: unknown; output: unknown };
    expect(call.method).toBe("Get");
    expect(call.input).toEqual({ id: 3 });
    expect(call.output).toMatch(/^\{"blob":"x+… \(truncated, 20011 characters total\)$/);
  });

  it("keeps the first console lines and counts the rest", () => {
    const report = { console: Array.from({ length: 300_000 }, (_, i) => `line ${i}`), methodCalls: [] };
    const fitted = fitReport(report, text);
    expect(fitted.console).toHaveLength(200);
    expect(fitted.console[198]).toBe("line 198");
    expect(fitted.console[199]).toBe("… 299801 more line(s) not shown");
  });
});
