import { RunArchive } from "./runStore";

// One method as one run called it: a loop of two hundred calls is a row that counts.
export interface AppCall {
  fileId: string;
  service: string;
  method: string;
  count: number;
  failed: number;
  slowestMs?: number;
  at: number;
  agent: boolean;
}

/**
 * What the stored runs say was called on an app, newest first. It is read off the runs
 * rather than kept as a ledger of its own, so a row is always a run somebody can open.
 */
export function appCalls(archive: RunArchive, appName: string, limit: number): AppCall[] {
  const rows: AppCall[] = [];
  for (const [fileId, stored] of Object.entries(archive)) {
    for (const { run, items } of stored.runs) {
      const byMethod = new Map<string, AppCall>();
      for (const item of items) {
        const call = item.call;
        if (!call || call.http || call.appName !== appName) continue;
        const key = `${call.service}.${call.method}`;
        let row = byMethod.get(key);
        if (!row) {
          row = { fileId, service: call.service, method: call.method, count: 0, failed: 0, at: call.timestamp, agent: run.origin === "agent" };
          byMethod.set(key, row);
        }
        row.count++;
        if (call.error !== undefined || item.status === "error") row.failed++;
        row.at = Math.max(row.at, call.timestamp);
        const duration = call.upstreamDurationMs ?? call.durationMs;
        if (duration !== undefined) row.slowestMs = Math.max(row.slowestMs ?? 0, duration);
      }
      rows.push(...byMethod.values());
    }
  }
  return rows.sort((a, b) => b.at - a.at).slice(0, limit);
}
