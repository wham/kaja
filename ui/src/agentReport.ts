/**
 * A run's report, cut to what the server will take.
 *
 * The server trims every payload to a few kilobytes before an agent sees it, but it
 * refuses a body over eight megabytes outright, and a refused report is an agent told
 * two minutes later that the script never finished. So a report that large is cut here
 * first, to the same order the server cuts to, and says so where it did.
 */

// Under the server's limit in bytes even where every character is three.
export const MAX_REPORT_CHARS = 2_000_000;
// The server's own caps (maxPayload, maxConsoleLines in server/pkg/mcp/run.go).
const MAX_PAYLOAD_CHARS = 4000;
const MAX_CONSOLE_LINES = 200;

interface Report {
  console?: unknown;
  methodCalls?: unknown;
}

export function fitReport<T extends Report>(report: T, text: (value: unknown) => string | undefined): T {
  const lines = Array.isArray(report.console) ? (report.console as unknown[]).map((line) => cut(String(line))) : [];
  const kept =
    lines.length > MAX_CONSOLE_LINES ? [...lines.slice(0, MAX_CONSOLE_LINES - 1), `… ${lines.length - MAX_CONSOLE_LINES + 1} more line(s) not shown`] : lines;
  const calls = Array.isArray(report.methodCalls) ? (report.methodCalls as { input?: unknown; output?: unknown }[]) : [];
  return {
    ...report,
    console: kept,
    methodCalls: calls.map((call) => ({ ...call, input: fitPayload(call.input, text), output: fitPayload(call.output, text) })),
  };
}

function fitPayload(value: unknown, text: (value: unknown) => string | undefined): unknown {
  const written = text(value);
  return written === undefined || written.length <= MAX_PAYLOAD_CHARS ? value : cut(written);
}

function cut(written: string): string {
  return written.length <= MAX_PAYLOAD_CHARS ? written : `${written.slice(0, MAX_PAYLOAD_CHARS)}… (truncated, ${written.length} characters total)`;
}
