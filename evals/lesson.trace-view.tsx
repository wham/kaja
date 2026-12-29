// A run as the person grading it wants to read it: what was asked, each saved script beside
// the window its last run left, and what the agent said. It leaves the judge's verdict out,
// so that it doesn't sway theirs. Pushed to Braintrust by hand; see scripts/eval.
import { useEffect, useState } from "react";
import { customTraceView } from "braintrust/custom-views";
import type { Case } from "./kaja";
import { lastRuns } from "./runs";
import type { Output } from "./scores";

// Braintrust hands an attachment over as a signed address.
type Shown = Omit<Output, "screens"> & { screens: { name: string; image: { src?: string } }[] };

const border = "1px solid #e5e7eb";
const text = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 } as const;

function Source({ source }: { source: string }) {
  return (
    <pre style={{ ...text, flex: "1 1 420px", minWidth: 0, padding: 12, background: "#f9fafb", border, borderRadius: 8, font: "12px/1.6 ui-monospace, Menlo, monospace" }}>
      {source.trimEnd().split("\n").map((line, index) => (
        <div key={index} style={{ minHeight: "1.6em", color: line.trimStart().startsWith("//") ? "#047857" : undefined }}>
          {line}
        </div>
      ))}
    </pre>
  );
}

export default customTraceView<Case, Shown>({ name: "Lesson", slug: "lesson", project: "Kaja" }, ({ trace }) => {
  const [row, setRow] = useState<{ input?: Case; output?: Shown }>();
  const [failure, setFailure] = useState("");
  const root = trace.rootSpanId;

  useEffect(() => {
    let current = true;
    setRow(undefined);
    setFailure("");
    trace.fetchSpanFields(root, ["input", "output"]).then(
      (fields) => current && setRow(fields[root] ?? {}),
      (error) => current && setFailure(String(error)),
    );
    return () => {
      current = false;
    };
  }, [root]);

  const { input, output } = row ?? {};
  const page = { padding: 20, background: "#fff", color: "#111827", font: "14px/1.5 system-ui, sans-serif" };
  if (!output?.workspace) {
    return <div style={page}>{failure || (row ? "This run left no output." : "Loading…")}</div>;
  }

  const runs = lastRuns(output);
  const scripts = Object.entries(output.workspace.scripts);
  return (
    <div style={page}>
      <p style={{ ...text, fontSize: 16, fontWeight: 600 }}>{input?.prompt}</p>
      {scripts.length === 0 && <p>No script was saved.</p>}
      {scripts.map(([file, source]) => {
        const run = runs.get(file);
        const src = output.screens.find((screen) => screen.name === run?.screenshot)?.image.src;
        return (
          <section key={file} style={{ marginTop: 24 }}>
            <h2 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 8px" }}>{file}</h2>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 12 }}>
              <Source source={source} />
              {src ? (
                <a href={src} target="_blank" rel="noreferrer" style={{ flex: "1 1 420px", minWidth: 0 }}>
                  <img src={src} alt={`The window after running ${file}`} style={{ display: "block", width: "100%", border, borderRadius: 8 }} />
                </a>
              ) : (
                <p style={{ flex: "1 1 420px", margin: 0, color: "#6b7280" }}>{run ? "Its last run has no picture." : "Never run as it was saved."}</p>
              )}
            </div>
          </section>
        );
      })}
      <h2 style={{ fontSize: 14, fontWeight: 600, margin: "24px 0 8px" }}>What the agent said</h2>
      <p style={text}>{output.answer}</p>
    </div>
  );
});
