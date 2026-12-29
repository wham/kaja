// Apart from the scorers because the trace view needs it too, and that runs in a browser.
import type { ToolCall } from "./harness";
import type { Output } from "./scores";

// A script was run if it ran by path, or inline as the very text that was saved.
export function lastRuns(output: Pick<Output, "calls" | "workspace">): Map<string, ToolCall> {
  const runs = output.calls.filter((call) => call.tool === "run_script");
  const lastRunOf = new Map<string, ToolCall>();
  for (const [script, source] of Object.entries(output.workspace.scripts)) {
    const saved = source.trim();
    const run = runs.findLast((item) => item.arguments.path === script || (typeof item.arguments.code === "string" && item.arguments.code.trim() === saved));
    if (run) {
      lastRunOf.set(script, run);
    }
  }
  return lastRunOf;
}
