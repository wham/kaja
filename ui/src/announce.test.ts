import { describe, expect, it } from "bun:test";
import { runAnnouncement } from "./announce";

const quiet = { title: "who-is.ts", stopped: false, scriptFailed: false, calls: 3, failures: 0 };

describe("what a run says when it is over", () => {
  it("finished", () => {
    expect(runAnnouncement(quiet)).toBe("who-is.ts finished");
  });

  it("counts the calls that failed", () => {
    expect(runAnnouncement({ ...quiet, failures: 1 })).toBe("who-is.ts finished, 1 of 3 calls failed");
  });

  it("says the script failed rather than counting", () => {
    expect(runAnnouncement({ ...quiet, scriptFailed: true, failures: 2 })).toBe("who-is.ts failed");
  });

  it("says stopped whatever else happened", () => {
    expect(runAnnouncement({ ...quiet, stopped: true, scriptFailed: true })).toBe("who-is.ts stopped");
  });
});
