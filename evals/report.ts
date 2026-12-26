import type { Grade } from "./grade";
import type { ToolCall } from "./harness";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length)}\n… ${text.length - length} more characters` : text);
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

const style = `
  body { font: 14px/1.5 -apple-system, sans-serif; margin: 32px auto; max-width: 1100px; padding: 0 24px; color: #1f2328; }
  h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 32px; }
  table { border-collapse: collapse; } td, th { padding: 4px 12px 4px 0; text-align: left; vertical-align: top; }
  .pass { color: #1a7f37; } .fail { color: #cf222e; }
  .call { border-top: 1px solid #d0d7de; padding: 12px 0; display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  pre { background: #f6f8fa; padding: 8px; overflow: auto; max-height: 320px; white-space: pre-wrap; word-break: break-word; font-size: 12px; margin: 4px 0; }
  img { max-width: 100%; border: 1px solid #d0d7de; }
  .meta { color: #656d76; }
`;

export function runReport(run: {
  title: string;
  prompt: string;
  grade: Grade;
  calls: ToolCall[];
  events: { at: number; name: string }[];
  screenshots: string[];
  answer: string;
  judge?: unknown;
}): string {
  const shown = new Set(run.calls.map((call) => call.screenshot));
  const loose = run.screenshots.filter((file) => !shown.has(file));
  return `<!doctype html><meta charset="utf-8"><title>${escape(run.title)}</title><style>${style}</style>
<h1>${escape(run.title)} <span class="${run.grade.pass ? "pass" : "fail"}">${run.grade.pass ? "passed" : "failed"}</span></h1>
<p>${escape(run.prompt)}</p>
<table>${run.grade.checks.map((check) => `<tr><td class="${check.pass ? "pass" : "fail"}">${check.pass ? "✓" : "✗"} ${check.id}</td><td>${escape(check.detail)}</td></tr>`).join("")}</table>
<p class="meta">${Object.entries(run.grade.metrics).map(([name, value]) => `${name} ${value}`).join(" · ")}</p>
${run.judge ? `<h2>Judge</h2><pre>${escape(JSON.stringify(run.judge, null, 2))}</pre>` : ""}
<h2>What the agent said at the end</h2><pre>${escape(run.answer)}</pre>
<h2>Tool calls</h2>
${run.calls
  .map(
    (call, index) => `<div class="call"><div><b>${index + 1}. ${call.tool}</b> <span class="meta">${clock(call.at)} · ${call.durationMs} ms${call.isError ? ' · <span class="fail">error</span>' : ""}</span>
<pre>${escape(clip(JSON.stringify(call.arguments, null, 2), 3000))}</pre><pre>${escape(clip(call.text, 3000))}</pre></div>
<div>${call.screenshot ? `<a href="screens/${call.screenshot}"><img src="screens/${call.screenshot}"></a>` : ""}</div></div>`,
  )
  .join("")}
<h2>The stand-in user</h2>
<p class="meta">${run.events.map((event) => `${clock(event.at)} ${event.name}`).join(" · ") || "did nothing"}</p>
${loose.map((file) => `<p>${file}<br><a href="screens/${file}"><img src="screens/${file}" style="max-width:50%"></a></p>`).join("")}
`;
}

export function summaryReport(stamp: string, rows: { name: string; dir: string; grade?: Grade; error?: string }[]): string {
  const checks = [...new Set(rows.flatMap((row) => row.grade?.checks.map((check) => check.id) ?? []))];
  const metrics = [...new Set(rows.flatMap((row) => Object.keys(row.grade?.metrics ?? {})))];
  return `<!doctype html><meta charset="utf-8"><title>Eval ${stamp}</title><style>${style}</style>
<h1>Eval ${stamp}</h1>
<table><tr><th>run</th><th></th>${checks.map((id) => `<th>${id}</th>`).join("")}${metrics.map((id) => `<th>${id}</th>`).join("")}</tr>
${rows
  .map((row) => {
    if (!row.grade) {
      return `<tr><td>${row.name}</td><td class="fail" colspan="99">${escape(row.error ?? "no result")}</td></tr>`;
    }
    const grade = row.grade;
    return `<tr><td><a href="${row.dir}/report.html">${row.name}</a></td><td class="${grade.pass ? "pass" : "fail"}">${grade.pass ? "passed" : "failed"}</td>${checks
      .map((id) => {
        const check = grade.checks.find((item) => item.id === id);
        return `<td class="${check?.pass ? "pass" : "fail"}">${check?.pass ? "✓" : "✗"}</td>`;
      })
      .join("")}${metrics.map((id) => `<td>${grade.metrics[id] ?? ""}</td>`).join("")}</tr>`;
  })
  .join("")}</table>`;
}
