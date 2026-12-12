import { describe, expect, it } from "bun:test";
import { MethodCall } from "./kaja";
import { ConsoleItem } from "./runs";
import { CallTally } from "./callTally";

const NOW = 1_700_000_000_000;

let items = 0;
function call(method: string, changes: Partial<MethodCall> = {}): ConsoleItem {
  items++;
  const methodCall = {
    id: `call-${items}`,
    appName: "app",
    service: { name: "Issues" },
    method: { name: method },
    input: {},
    output: {},
    timestamp: NOW + items,
    durationMs: 10,
    ...changes,
  } as MethodCall;
  return { id: `item-${items}`, runId: "run-1", timestamp: methodCall.timestamp, call: methodCall };
}

describe("what the tally counts", () => {
  it("counts a call once however many times it arrives", () => {
    const tally = new CallTally();
    const item = call("Get", { durationMs: undefined, output: undefined });
    tally.add(item);
    item.call!.durationMs = 40;
    item.call!.error = { code: "NOT_FOUND" };
    tally.add(item);

    expect(tally.calls).toBe(1);
    expect(tally.failures).toBe(1);
  });

  it("names the two methods it called most, with counts", () => {
    const tally = new CallTally();
    for (let index = 0; index < 42; index++) tally.add(call("Create"));
    tally.add(call("ListForRepo"));
    tally.add(call("Get"));

    expect(tally.methodLabel).toBe("Issues.Create ×42 · Issues.ListForRepo");
  });

  it("says nothing about a run that has made no calls", () => {
    expect(new CallTally().methodLabel).toBeUndefined();
  });
});
