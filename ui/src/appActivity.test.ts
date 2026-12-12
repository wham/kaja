import { describe, expect, it } from "bun:test";
import { appCalls } from "./appActivity";
import { RunArchive } from "./runStore";

const NOW = 1_700_000_000_000;

function call(appName: string, method: string, timestamp: number, extra: object = {}) {
  return { id: `${method}-${timestamp}`, timestamp, call: { appName, service: "Query", method, timestamp, durationMs: 100, ...extra } };
}

function archive(): RunArchive {
  return {
    "/scripts/triage.ts": {
      storedAt: NOW,
      runs: [
        {
          run: { id: "r1", title: "triage", startedAt: NOW },
          items: [
            call("tracker", "Issues", NOW + 1),
            call("tracker", "Issues", NOW + 2, { durationMs: 300, error: { message: "refused" } }),
            call("other", "Teams", NOW + 3),
            call("", "GET", NOW + 4, { http: { method: "GET", url: "https://example.com" } }),
          ],
        },
      ],
    },
    "draft-1": {
      storedAt: NOW,
      runs: [{ run: { id: "r2", title: "Teams", startedAt: NOW + 10, origin: "agent" }, items: [call("tracker", "Teams", NOW + 10)] }],
    },
  } as RunArchive;
}

describe("appCalls", () => {
  it("counts a method once per run, newest first, and leaves other apps and fetches out", () => {
    expect(appCalls(archive(), "tracker", 10)).toEqual([
      { fileId: "draft-1", service: "Query", method: "Teams", count: 1, failed: 0, slowestMs: 100, at: NOW + 10, agent: true },
      { fileId: "/scripts/triage.ts", service: "Query", method: "Issues", count: 2, failed: 1, slowestMs: 300, at: NOW + 2, agent: false },
    ]);
  });

  it("stops at the limit", () => {
    expect(appCalls(archive(), "tracker", 1)).toHaveLength(1);
  });
});
