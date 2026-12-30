import { describe, expect, test } from "bun:test";
import { mcpDotClass, mcpStatus, parsePort, type McpConditions } from "./mcpState";

const running: McpConditions = { enabled: true, listening: true, attached: true, onDuty: true, active: false };

describe("mcpStatus", () => {
  test("the switch is what off means", () => {
    expect(mcpStatus({ ...running, enabled: false }).state).toBe("off");
  });

  test("on, but nothing answering yet, is starting", () => {
    expect(mcpStatus({ ...running, listening: false }).state).toBe("starting");
    expect(mcpStatus({ ...running, attached: false }).state).toBe("starting");
  });

  test("the two waits are named apart, so neither reads as the other", () => {
    expect(mcpStatus({ ...running, listening: false }).note).toBe("opening the endpoint");
    expect(mcpStatus({ ...running, attached: false }).note).toBe("connecting this window");
  });

  test("a server that couldn't start says so wherever the switch is", () => {
    const status = mcpStatus({ ...running, enabled: false, error: "Port 41521 is in use by another program. Quit it, then retry." });
    expect(status.state).toBe("error");
    expect(status.note).toBe("Port 41521 is in use by another program. Quit it, then retry.");
    expect(status.tone).toBe("destructive");
  });

  test("a call in flight outranks idle, and takes the note with it", () => {
    const status = mcpStatus({ ...running, active: true });
    expect(status.state).toBe("active");
    expect(status.headline).toBe("Running");
    expect(status.note).toBeUndefined();
  });

  test("the only thing worth a line about a running server is not being on duty", () => {
    // Nothing here can tell an agent that never connected from one that is simply
    // between calls, so a running server on duty says nothing.
    expect(mcpStatus(running).note).toBeUndefined();
    expect(mcpStatus({ ...running, onDuty: false }).note).toBe("agents are using another Kaja window");
  });

  test("the dot goes out under the glow, so the two never say the same thing", () => {
    expect(mcpDotClass("active")).toBeUndefined();
    expect(mcpDotClass("running")).toBeDefined();
  });
});

describe("parsePort", () => {
  test("takes a port Kaja would bind and nothing else", () => {
    expect(parsePort(" 41600 ")).toBe(41600);
    expect(parsePort("80")).toBeUndefined();
    expect(parsePort("70000")).toBeUndefined();
    expect(parsePort("41600.5")).toBeUndefined();
    expect(parsePort("")).toBeUndefined();
  });
});
