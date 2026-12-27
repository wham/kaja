// One Kaja per run: the tree's build under a home folder of its own, the MCP proxy in
// front of it and a stand-in user at its window.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { startHarness, type Harness } from "./harness";

export interface Case {
  prompt: string;
  // What to say back, in order, each time the agent ends its turn on a question.
  replies?: string[];
  // What to type into the New app form, by field label.
  form?: Record<string, string>;
  // Options to pick in that form before saving it, by the start of their label.
  choose?: string[];
}

export interface Workspace {
  apps: { name?: string; [key: string]: unknown }[];
  scripts: Record<string, string>;
}

export interface Run {
  harness: Harness;
  startedAt: number;
  screensDir: string;
  // Where the agent works, and how it reaches Kaja.
  agentDir: string;
  mcp: { type: "http"; url: string; headers: Record<string, string> };
  // Stops the stand-in user and reads what the agent left in the workspace.
  finish(): Promise<Workspace>;
  close(): Promise<void>;
}

// A failure the next case would only meet again.
export class Stop extends Error {}

const root = resolve(import.meta.dir, "..");
const builtApp = join(root, "desktop/build/bin/Kaja.app");
const uitests = join(root, "desktop/uitests");
export const runsDir = join(import.meta.dir, "runs");
const derived = join(runsDir, ".xcode");
// Its own identifier, so XCUITest attaches to this Kaja and not the person's.
const bundleId = "tools.kaja.Kaja.eval";
const mcpPort = 41521;
const standInBuild = ["-project", "KajaUITests.xcodeproj", "-scheme", "KajaUITests", "-destination", "platform=macOS", "-derivedDataPath", derived];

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

let prepared: string | undefined;

// The app under the eval's own identifier and the stand-in user's build, made once.
function prepare(): string {
  if (prepared) {
    return prepared;
  }
  if (!existsSync(builtApp)) {
    throw new Stop("desktop/build/bin/Kaja.app is missing; run scripts/eval, which builds it");
  }
  const holder = portHolder();
  if (holder) {
    throw new Stop(`port ${mcpPort} is held by ${holder} (pid, name); quit it first, since the eval's Kaja serves MCP there`);
  }
  const app = join(runsDir, "Kaja.app");
  rmSync(app, { recursive: true, force: true });
  mkdirSync(runsDir, { recursive: true });
  cpSync(builtApp, app, { recursive: true });
  Bun.spawnSync(["/usr/libexec/PlistBuddy", "-c", `Set :CFBundleIdentifier ${bundleId}`, join(app, "Contents/Info.plist")]);
  Bun.spawnSync(["codesign", "-s", "-", "--force", app]);
  const build = Bun.spawnSync(["xcodebuild", "build-for-testing", ...standInBuild], { cwd: uitests });
  if (build.exitCode !== 0) {
    throw new Stop(`the stand-in user did not build:\n${build.stdout.toString().split("\n").filter((line) => line.includes("error")).join("\n")}`);
  }
  return (prepared = app);
}

function scriptsIn(dir: string, root = dir): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      Object.assign(found, scriptsIn(path, root));
    } else if (name.endsWith(".ts")) {
      found[relative(root, path)] = readFileSync(path, "utf8");
    }
  }
  return found;
}

function readWorkspace(dir: string): Workspace {
  let apps: Workspace["apps"] = [];
  try {
    apps = JSON.parse(readFileSync(join(dir, "kaja.json"), "utf8")).apps ?? [];
  } catch {}
  return { apps, scripts: scriptsIn(dir) };
}

// Everything a run leaves on disk is under dir: Kaja's and the stand-in's logs, the screenshots.
export async function startKaja(spec: Case, dir: string): Promise<Run> {
  const app = prepare();
  const home = join(dir, "home");
  const kajaDir = join(home, "Library/Application Support/kaja");
  const screensDir = join(dir, "screens");
  const agentDir = join(dir, "agent");
  for (const made of [kajaDir, screensDir, agentDir]) mkdirSync(made, { recursive: true });

  const token = randomBytes(24).toString("hex");
  writeFileSync(join(kajaDir, "settings.json"), JSON.stringify({ mcp: { enabled: true, token } }));
  const startedAt = Date.now();
  const kaja = Bun.spawn([join(app, "Contents/MacOS/Kaja")], { env: { ...process.env, HOME: home }, stdout: Bun.file(join(dir, "kaja.log")), stderr: Bun.file(join(dir, "kaja.log")) });
  let harness: Harness | undefined;
  let standIn: ReturnType<typeof Bun.spawn> | undefined;
  let standingIn: Promise<void> | undefined;
  let over = false;
  let refused = false;

  async function close() {
    over = true;
    harness?.finish();
    standIn?.kill();
    kaja.kill();
    await kaja.exited;
    harness?.stop();
    // The token, the webview's storage and the keychain's stand-ins: nothing worth keeping.
    rmSync(home, { recursive: true, force: true });
  }

  try {
    if (!(await listening(`http://127.0.0.1:${mcpPort}/mcp`))) {
      throw new Error(`Kaja's MCP server did not start; see ${join(dir, "kaja.log")}`);
    }
    harness = startHarness({ upstream: `http://127.0.0.1:${mcpPort}/mcp`, screensDir, form: spec.form ?? {}, choose: spec.choose ?? [], startedAt });
    // The runner has been killed mid-run with nothing in the log to say why, so it is
    // started again until the run is over; what it missed shows as a gap in the pictures.
    const standInUrl = `${harness.url}/standin`;
    const watch = harness;
    standingIn = (async () => {
      for (let launch = 1; launch <= 6 && !over; launch++) {
        if (launch > 1) watch.events.push({ at: Date.now() - startedAt, name: "stand-in restarted" });
        const log = join(dir, `standin-${launch}.log`);
        standIn = Bun.spawn(["xcodebuild", "test-without-building", ...standInBuild], {
          cwd: uitests,
          env: { ...process.env, TEST_RUNNER_KAJA_EVAL_HARNESS: standInUrl, TEST_RUNNER_KAJA_EVAL_BUNDLE_ID: bundleId },
          stdout: Bun.file(log),
          stderr: Bun.file(log),
        });
        await standIn.exited;
        // macOS asks for a password before it lets a test drive the screen, and no retry answers that.
        if (readFileSync(log, "utf8").includes("failed to initialize for UI testing")) {
          refused = true;
          return;
        }
      }
    })();
    if ((await within(Promise.race([harness.ready.then(() => true), standingIn.then(() => false)]), 120_000)) !== true) {
      if (refused) {
        throw new Stop("macOS did not let the test drive the screen. Answer its password prompt when it appears, or run `sudo automationmodetool enable-automationmode-without-authentication` once.");
      }
      throw new Error(`the stand-in user did not reach the window; see ${join(dir, "standin-1.log")}`);
    }
  } catch (error) {
    await close();
    throw error;
  }

  const running = harness;
  const standing = standingIn;
  return {
    harness: running,
    startedAt,
    screensDir,
    agentDir,
    mcp: { type: "http", url: `${running.url}/mcp`, headers: { Authorization: `Bearer ${token}` } },
    async finish() {
      await running.shoot("final");
      over = true;
      running.finish();
      await within(standing, 30_000);
      return readWorkspace(join(kajaDir, "workspace"));
    },
    close,
  };
}
