// Runs the eval: for each case, a fresh Kaja built from this tree, an agent told to
// teach an API with it, and a stand-in user at the window. Started by scripts/eval.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { grade, type Grade } from "./grade";
import { startHarness } from "./harness";
import { runReport, summaryReport } from "./report";

interface Case {
  prompt: string;
  // What to say back, in order, each time the agent ends its turn on a question.
  replies?: string[];
  // What to type into the New app form, by field label.
  form?: Record<string, string>;
  // Options to pick in that form before saving it, by the start of their label.
  choose?: string[];
}

const root = resolve(import.meta.dir, "..");
const builtApp = join(root, "desktop/build/bin/Kaja.app");
const uitests = join(root, "desktop/uitests");
const derived = join(import.meta.dir, "runs/.xcode");
// Its own identifier, so XCUITest attaches to this Kaja and not the person's.
const bundleId = "tools.kaja.Kaja.eval";
const mcpPort = 41521;

const flags = { runs: 1, model: "", minutes: 20, judge: false };
const names: string[] = [];
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index++) {
  const arg = argv[index];
  if (arg === "--runs") flags.runs = Number(argv[++index]);
  else if (arg === "--model") flags.model = argv[++index];
  else if (arg === "--minutes") flags.minutes = Number(argv[++index]);
  else if (arg === "--judge") flags.judge = true;
  else if (arg.startsWith("--")) throw new Error(`unknown flag ${arg}`);
  else names.push(arg);
}
const casesDir = join(import.meta.dir, "cases");
const chosen = names.length ? names : readdirSync(casesDir).map((file) => basename(file, ".json")).sort();

// A failure the next case would only meet again.
class Stop extends Error {}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const within = <T>(promise: Promise<T>, ms: number): Promise<T | undefined> => Promise.race([promise, sleep(ms).then(() => undefined)]);

// The desktop's MCP port is fixed, so a Kaja that already holds it has to go first.
function portHolder(): string {
  return Bun.spawnSync(["lsof", "-nP", `-iTCP:${mcpPort}`, "-sTCP:LISTEN", "-Fpc"]).stdout.toString().trim().split("\n").map((field) => field.slice(1)).join(" ");
}

async function listening(url: string): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await fetch(url);
      return true;
    } catch {
      await sleep(300);
    }
  }
  return false;
}

async function agentTurn(dir: string, prompt: string, mcpConfig: string, session: string | undefined, deadline: number) {
  const args = ["-p", "--mcp-config", mcpConfig, "--strict-mcp-config", "--allowedTools", "mcp__kaja,WebSearch,WebFetch"];
  // No user or local settings: the agent is a stranger's, not this machine's.
  args.push("--setting-sources", "project", "--output-format", "stream-json", "--verbose");
  if (flags.model) args.push("--model", flags.model);
  if (session) args.push("--resume", session);
  const agent = Bun.spawn(["claude", ...args], { cwd: join(dir, "agent"), stdin: new Blob([prompt]), stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => agent.kill(), Math.max(1000, deadline - Date.now()));
  const [output, errors] = await Promise.all([new Response(agent.stdout).text(), new Response(agent.stderr).text()]);
  clearTimeout(timer);
  await agent.exited;
  appendFileSync(join(dir, "transcript.jsonl"), output);
  let result: any;
  for (const line of output.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (event.type === "result") result = event;
    } catch {}
  }
  if (!result) {
    throw new Error(`the agent gave no result: ${errors.trim().split("\n").pop() || "it was stopped"}`);
  }
  return result as { result?: string; session_id: string; total_cost_usd?: number; num_turns?: number; is_error?: boolean };
}

async function judge(prompt: string, workspaceDir: string, answer: string): Promise<unknown> {
  const scripts = readdirSync(workspaceDir, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(".ts"))
    .sort()
    .map((file) => `--- ${file}\n${readFileSync(join(workspaceDir, file), "utf8")}`)
    .join("\n\n");
  const rubric = `A person asked an agent: "${prompt}"

The agent used Kaja, an API client whose scripts are TypeScript the person reads and runs. A "//" line directly over a statement is drawn as that step's caption. These are the scripts it saved, then what it told the person.

${scripts || "(no scripts)"}

--- what the agent said
${answer}

Score how well this teaches the API to someone who has never used it, each from 1 (poor) to 5 (excellent):
- progression: do the scripts go from the simplest call to composed ones, in an order worth following
- coverage: do they touch the API's main nouns and verbs rather than one corner
- readability: would a person understand each script, and what it shows, from reading it

Answer with one JSON object and nothing else: {"progression": n, "coverage": n, "readability": n, "notes": "two sentences"}`;
  const model = Bun.spawn(["claude", "-p", "--setting-sources", "project", "--tools", "", "--output-format", "json"], { cwd: workspaceDir, stdin: new Blob([rubric]), stdout: "pipe", stderr: "ignore" });
  const output = await new Response(model.stdout).text();
  try {
    const text: string = JSON.parse(output).result;
    return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    return { error: "the judge did not answer with JSON" };
  }
}

async function runCase(name: string, dir: string, app: string): Promise<Grade> {
  const spec: Case = JSON.parse(readFileSync(join(casesDir, `${name}.json`), "utf8"));
  const home = join(dir, "home");
  const kajaDir = join(home, "Library/Application Support/kaja");
  const screensDir = join(dir, "screens");
  for (const made of [kajaDir, screensDir, join(dir, "agent")]) mkdirSync(made, { recursive: true });

  const token = randomBytes(24).toString("hex");
  writeFileSync(join(kajaDir, "settings.json"), JSON.stringify({ mcp: { enabled: true, token } }));
  const startedAt = Date.now();
  const kaja = Bun.spawn([join(app, "Contents/MacOS/Kaja")], { env: { ...process.env, HOME: home }, stdout: Bun.file(join(dir, "kaja.log")), stderr: Bun.file(join(dir, "kaja.log")) });
  let harness: ReturnType<typeof startHarness> | undefined;
  let standIn: ReturnType<typeof Bun.spawn> | undefined;
  let standingIn: Promise<void> | undefined;
  let over = false;
  let refused = false;
  try {
    if (!(await listening(`http://127.0.0.1:${mcpPort}/mcp`))) {
      throw new Error("Kaja's MCP server did not start; see kaja.log");
    }
    harness = startHarness({ upstream: `http://127.0.0.1:${mcpPort}/mcp`, screensDir, form: spec.form ?? {}, choose: spec.choose ?? [], startedAt });
    // The runner has been killed mid-run with nothing in the log to say why, so it is
    // started again until the run is over; what it missed shows as a gap in the pictures.
    const standInUrl = `${harness.url}/standin`;
    const watch = harness;
    standingIn = (async () => {
      for (let launch = 1; launch <= 6 && !over; launch++) {
        if (launch > 1) watch.events.push({ at: Date.now() - startedAt, name: "stand-in restarted" });
        standIn = Bun.spawn(["xcodebuild", "test-without-building", "-project", "KajaUITests.xcodeproj", "-scheme", "KajaUITests", "-destination", "platform=macOS", "-derivedDataPath", derived], {
          cwd: uitests,
          env: { ...process.env, TEST_RUNNER_KAJA_EVAL_HARNESS: standInUrl, TEST_RUNNER_KAJA_EVAL_BUNDLE_ID: bundleId },
          stdout: Bun.file(join(dir, `standin-${launch}.log`)),
          stderr: Bun.file(join(dir, `standin-${launch}.log`)),
        });
        await standIn.exited;
        // macOS asks for a password before it lets a test drive the screen, and no retry answers that.
        if (readFileSync(join(dir, `standin-${launch}.log`), "utf8").includes("failed to initialize for UI testing")) {
          refused = true;
          return;
        }
      }
    })();
    if ((await within(Promise.race([harness.ready.then(() => true), standingIn.then(() => false)]), 120_000)) !== true) {
      if (refused) {
        throw new Stop("macOS did not let the test drive the screen. Answer its password prompt when it appears, or run `sudo automationmodetool enable-automationmode-without-authentication` once.");
      }
      throw new Error("the stand-in user did not reach the window; see standin-1.log");
    }

    const mcpConfig = join(dir, "agent/mcp.json");
    writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { kaja: { type: "http", url: `${harness.url}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }));
    const deadline = Date.now() + flags.minutes * 60_000;
    const replies = [...(spec.replies ?? [])];
    let turn = await agentTurn(dir, spec.prompt, mcpConfig, undefined, deadline);
    let cost = turn.total_cost_usd ?? 0;
    let turns = turn.num_turns ?? 0;
    while (replies.length && (turn.result ?? "").includes("?") && Date.now() < deadline) {
      turn = await agentTurn(dir, replies.shift()!, mcpConfig, turn.session_id, deadline);
      cost += turn.total_cost_usd ?? 0;
      turns += turn.num_turns ?? 0;
    }
    const durationMs = Date.now() - startedAt;
    await harness.shoot("final");
    over = true;
    harness.finish();
    await within(standingIn, 30_000);

    const workspaceDir = join(dir, "workspace");
    cpSync(join(kajaDir, "workspace"), workspaceDir, { recursive: true });
    writeFileSync(join(dir, "calls.jsonl"), harness.calls.map((call) => JSON.stringify(call)).join("\n") + "\n");
    const result = grade(harness.calls, workspaceDir, { costUsd: cost, turns, durationMs });
    const verdict = flags.judge ? await judge(spec.prompt, workspaceDir, turn.result ?? "") : undefined;
    writeFileSync(join(dir, "grade.json"), JSON.stringify({ ...result, judge: verdict }, null, 2));
    writeFileSync(join(dir, "report.html"), runReport({ title: basename(dir), prompt: spec.prompt, grade: result, calls: harness.calls, events: harness.events, screenshots: harness.screenshots, answer: turn.result ?? "", judge: verdict }));
    return result;
  } finally {
    over = true;
    harness?.finish();
    standIn?.kill();
    kaja.kill();
    await kaja.exited;
    harness?.stop();
    // The token, the webview's storage and the keychain's stand-ins: nothing worth keeping.
    rmSync(home, { recursive: true, force: true });
    rmSync(join(dir, "agent/mcp.json"), { force: true });
  }
}

if (!existsSync(builtApp)) {
  throw new Error("desktop/build/bin/Kaja.app is missing; run scripts/eval, which builds it");
}
const holder = portHolder();
if (holder) {
  throw new Error(`port ${mcpPort} is held by ${holder} (pid, name); quit it first, since the eval's Kaja serves MCP there`);
}
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
const outDir = join(import.meta.dir, "runs", stamp);
mkdirSync(outDir, { recursive: true });
const app = join(outDir, "Kaja.app");
cpSync(builtApp, app, { recursive: true });
Bun.spawnSync(["/usr/libexec/PlistBuddy", "-c", `Set :CFBundleIdentifier ${bundleId}`, join(app, "Contents/Info.plist")]);
Bun.spawnSync(["codesign", "-s", "-", "--force", app]);
const build = Bun.spawnSync(["xcodebuild", "build-for-testing", "-project", "KajaUITests.xcodeproj", "-scheme", "KajaUITests", "-destination", "platform=macOS", "-derivedDataPath", derived], { cwd: uitests });
if (build.exitCode !== 0) {
  throw new Error(`the stand-in user did not build:\n${build.stdout.toString().split("\n").filter((line) => line.includes("error")).join("\n")}`);
}

const rows: { name: string; dir: string; grade?: Grade; error?: string }[] = [];
cases: for (const name of chosen) {
  for (let index = 1; index <= flags.runs; index++) {
    const run = `${name}-${index}`;
    process.stdout.write(`${run} … `);
    try {
      const result = await runCase(name, join(outDir, run), app);
      rows.push({ name: run, dir: run, grade: result });
      const failed = result.checks.filter((check) => !check.pass).map((check) => check.id);
      console.log(`${result.pass ? "passed" : `failed ${failed.join(", ")}`} (${Object.entries(result.metrics).map(([key, value]) => `${key} ${value}`).join(", ")})`);
    } catch (error) {
      rows.push({ name: run, dir: run, error: String((error as Error).message ?? error) });
      console.log(`did not finish: ${(error as Error).message ?? error}`);
      if (error instanceof Stop) break cases;
    }
  }
}
rmSync(app, { recursive: true, force: true });
writeFileSync(join(outDir, "summary.json"), JSON.stringify(rows, null, 2));
writeFileSync(join(outDir, "index.html"), summaryReport(stamp, rows));
const graded = rows.filter((row) => row.grade);
console.log(`\n${graded.filter((row) => row.grade!.pass).length} of ${rows.length} passed. ${join(outDir, "index.html")}`);
