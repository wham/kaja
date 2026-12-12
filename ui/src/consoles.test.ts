import { beforeEach, describe, expect, it } from "bun:test";
import { Block } from "./blocks";
import { Consoles } from "./consoles";
import { MethodCall } from "./kaja";
import { shelf } from "./payloadArchive";
import { followSelection, itemStatus, Run, RunSelection, outputBody, slowestOf, streamEntries, STREAM_CALLS, worstStatus } from "./runs";
import { LogLevel } from "./server/api";

const NOW = 1_700_000_000_000;

let store: Consoles;
// The store notifies on the frame; tests run the queue by hand so a call and
// what it does to the console are one step.
let frames: (() => void)[];

beforeEach(() => {
  store = new Consoles();
  frames = [];
  store.schedule = (run) => frames.push(run);
});

function paint(): void {
  const pending = frames;
  frames = [];
  for (const frame of pending) frame();
}

function run(id: string, fileId: string | undefined, changes: Partial<Run> = {}): Run {
  return { id, title: id, fileId, startedAt: NOW, ...changes };
}

let calls = 0;
function call(method: string, changes: Partial<MethodCall> = {}): MethodCall {
  calls++;
  return {
    id: `call-${calls}`,
    appName: "app",
    service: { name: "Repos" },
    method: { name: method },
    input: {},
    output: {},
    timestamp: NOW + calls,
    durationMs: 10,
    ...changes,
  } as MethodCall;
}

function start(fileId: string, id = `run-${fileId}`): Run {
  const created = run(id, fileId);
  store.startRun(created, NOW);
  return created;
}

describe("startRun", () => {
  it("lands a run in the console of the file it was pressed on", () => {
    start("a.ts");

    expect(store.file("a.ts").runs).toHaveLength(1);
  });

  it("keeps one file's runs out of another's", () => {
    start("a.ts");
    start("b.ts");

    expect(store.file("a.ts").runs).toHaveLength(1);
    expect(store.file("b.ts").runs).toHaveLength(1);
  });

  it("does not keep a run with no file of its own", () => {
    store.startRun(run("loose", undefined), NOW);

    expect(store.file(undefined).runs).toHaveLength(0);
  });

  it("drops the oldest runs of a file past the cap, and their calls with them", () => {
    for (let i = 0; i < 30; i++) {
      const created = start("a.ts", `run-${i}`);
      store.recordCall("a.ts", created.id, call("ListForUser"), NOW);
    }
    paint();

    const file = store.file("a.ts");
    expect(file.runs).toHaveLength(25);
    expect(file.runs[0].id).toBe("run-5");
    expect(file.allItems()).toHaveLength(25);
  });

  it("lets go of what a trimmed run was found by, and not of what is still listed", () => {
    const oldest = start("a.ts", "run-0");
    store.recordBlock("a.ts", oldest.id, "block-old", { kind: "text", text: "gone" }, NOW);
    for (let i = 1; i < 25; i++) start("a.ts", `run-${i}`);
    const newest = start("a.ts", "run-25");
    store.recordBlock("a.ts", newest.id, "block-new", { kind: "text", text: "here" }, NOW);

    expect(store.file("a.ts").runs).toHaveLength(25);
    expect(store.findBlock("block-old")).toBeUndefined();
    expect(store.findBlock("block-new")?.run.id).toBe("run-25");
  });

  it("holds fifty files and lets go of the least recently run", () => {
    for (let i = 0; i < 60; i++) {
      const created = start(`file-${i}.ts`, `run-${i}`);
      store.settleRun(`file-${i}.ts`, created.id, 10, NOW);
    }

    expect(store.file("file-0.ts").runs).toHaveLength(0);
    expect(store.file("file-59.ts").runs).toHaveLength(1);
  });

  it("keeps a file whose run is still going, however long ago it was touched", () => {
    start("running.ts", "still-going");
    for (let i = 0; i < 60; i++) {
      const created = start(`file-${i}.ts`, `run-${i}`);
      store.settleRun(`file-${i}.ts`, created.id, 10, NOW);
    }

    expect(store.file("running.ts").runs).toHaveLength(1);
    expect(store.file("file-0.ts").runs).toHaveLength(0);
  });
});

describe("recordCall", () => {
  it("updates a call already in the run rather than appending it again", () => {
    const created = start("a.ts");
    const issued = call("Get", { output: undefined, durationMs: undefined });
    store.recordCall("a.ts", created.id, issued, NOW);
    issued.output = { id: "kaja" };
    issued.durationMs = 42;
    store.recordCall("a.ts", created.id, issued, NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.calls).toHaveLength(1);
    expect(group.calls[0].call?.durationMs).toBe(42);
    expect(group.status).toBe("success");
  });

  it("keeps calls in the order they started", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("First"), NOW);
    store.recordCall("a.ts", created.id, call("Second"), NOW);
    paint();

    expect(store.file("a.ts").groups[0].calls.map((item) => item.call?.method.name)).toEqual(["First", "Second"]);
  });

  it("reads what identifies the call once, when it is issued", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get", { input: { id: "kaja" } }), NOW);
    paint();

    expect(store.file("a.ts").groups[0].calls[0].key).toBe("kaja");
  });
});

describe("a run of a thousand calls", () => {
  it("keeps every row, because the log is the audit record", () => {
    const created = start("a.ts");
    for (let i = 0; i < 1000; i++) store.recordCall("a.ts", created.id, call("Get", { input: { id: `repo-${i}` } }), NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.calls).toHaveLength(1000);
    expect(group.dropped).toBe(0);
  });

  it("lets the oldest payloads go and says so on the row that lost one", () => {
    const created = start("a.ts");
    for (let i = 0; i < 700; i++) store.recordCall("a.ts", created.id, call("Get", { input: { id: `repo-${i}` }, output: { items: [1, 2, 3] } }), NOW);
    paint();

    const calls = store.file("a.ts").groups[0].calls;
    expect(calls[0].payloadsDropped).toBe(true);
    expect(calls[0].call?.output).toBeUndefined();
    // The row is still the record that the call happened, and still says which
    // pass through the loop it was.
    expect(calls[0].key).toBe("repo-0");
    expect(calls[699].payloadsDropped).toBeUndefined();
    expect(calls[699].call?.output).toBeDefined();
  });

  // Out of the heap is not out of reach: the row carries where its payload went, and
  // selecting it is what fetches it back.
  it("says where a payload went when there is a shelf to put it on", () => {
    const available = shelf.available;
    shelf.available = () => true;
    try {
      const created = start("a.ts");
      for (let i = 0; i < 700; i++) store.recordCall("a.ts", created.id, call("Get", { output: { items: [1, 2, 3] } }), NOW);
      paint();

      const calls = store.file("a.ts").groups[0].calls;
      expect(typeof calls[0].archivedPayload).toBe("number");
      expect(calls[699].archivedPayload).toBeUndefined();
    } finally {
      shelf.available = available;
    }
  });

  // The status was read off a response that has left the heap; the row keeps the verdict.
  it("keeps a shelved call's verdict rather than reading it as pending", () => {
    const created = start("a.ts");
    for (let i = 0; i < 700; i++) {
      store.recordCall("a.ts", created.id, call("Get", { output: { ok: true }, error: i === 0 ? { code: "NOT_FOUND" } : undefined }), NOW);
    }
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.calls[0].payloadsDropped).toBe(true);
    expect(itemStatus(group.calls[0])).toBe("error");
    expect(group.calls[1].payloadsDropped).toBe(true);
    expect(itemStatus(group.calls[1])).toBe("success");
    expect(group.status).toBe("error");
    expect(group.inFlight).toBe(false);
  });

  it("shelves a settled call and sends one still in flight to the back of the queue", () => {
    const created = start("a.ts");
    const open = call("Get", { output: undefined, durationMs: undefined });
    store.recordCall("a.ts", created.id, open, NOW);
    for (let i = 0; i < 600; i++) store.recordCall("a.ts", created.id, call("Get", { output: { ok: true } }), NOW);
    paint();

    const calls = store.file("a.ts").groups[0].calls;
    expect(calls[0].payloadsDropped).toBeUndefined();
    expect(calls[1].payloadsDropped).toBe(true);
  });

  it("repaints once a frame, not once a call", () => {
    const created = start("a.ts");
    let notified = 0;
    store.subscribeFile("a.ts", () => notified++);

    for (let i = 0; i < 500; i++) store.recordCall("a.ts", created.id, call("Get"), NOW);
    expect(notified).toBe(0);
    paint();

    expect(notified).toBe(1);
  });

  it("keeps calls out of what was drawn and counts them", () => {
    const created = start("a.ts");
    for (let i = 0; i < 200; i++) store.recordCall("a.ts", created.id, call("Get", { input: { id: `repo-${i}` } }), NOW);
    store.recordBlock("a.ts", created.id, "block-1", { kind: "text", text: "done" }, NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.drawn).toHaveLength(1);
    expect(group.tally.calls).toBe(200);
    expect(group.tally.methodLabel).toBe("Repos.Get ×200");
  });
});

describe("a run past the row cap", () => {
  const CAP = 20_000;

  it("counts a call it has no room for once, as it is issued, and not again as it settles", () => {
    const created = start("a.ts");
    for (let i = 0; i < CAP; i++) store.recordCall("a.ts", created.id, call("Get"), NOW);
    const late = call("Get", { output: undefined, durationMs: undefined });
    store.recordCall("a.ts", created.id, late, NOW);
    late.output = {};
    late.durationMs = 5;
    store.recordCall("a.ts", created.id, late, NOW);
    store.recordCall("a.ts", created.id, late, NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.calls).toHaveLength(CAP);
    expect(group.dropped).toBe(1);
    expect(group.status).toBe("success");
  });
});

describe("what leaves with a trimmed run", () => {
  it("is never shelved under it", () => {
    const first = start("a.ts", "run-0");
    const kept: ReturnType<typeof call>[] = [];
    for (let i = 0; i < 10; i++) {
      const made = call("Get", { output: { items: [i] } });
      kept.push(made);
      store.recordCall("a.ts", first.id, made, NOW);
    }
    for (let i = 1; i <= 25; i++) start("a.ts", `run-${i}`);
    expect(store.file("a.ts").runs[0].id).toBe("run-1");

    const newest = store.file("a.ts").runs[24];
    for (let i = 0; i < 600; i++) store.recordCall("a.ts", newest.id, call("Get", { output: { ok: true } }), NOW);
    paint();

    // The trimmed run's calls still carry what they carried: nothing shelved them.
    expect(kept.every((made) => made.output !== undefined)).toBe(true);
  });

  it("names the tables that went, so their sources can go too", () => {
    const dropped: string[][] = [];
    store.subscribeTablesDropped((blockIds) => dropped.push(blockIds));
    const oldest = start("a.ts", "run-0");
    store.recordBlock("a.ts", oldest.id, "table-old", { kind: "table", columns: ["a"], rows: [] }, NOW);
    store.recordBlock("a.ts", oldest.id, "text-old", { kind: "text", text: "not a table" }, NOW);
    for (let i = 1; i <= 25; i++) start("a.ts", `run-${i}`);

    expect(dropped).toEqual([["table-old"]]);

    const newest = store.file("a.ts").runs[24];
    store.recordBlock("a.ts", newest.id, "table-new", { kind: "table", columns: ["a"], rows: [] }, NOW);
    store.clearFile("a.ts", NOW);
    expect(dropped[1]).toEqual(["table-new"]);

    const other = start("b.ts");
    store.recordBlock("b.ts", other.id, "table-b", { kind: "table", columns: ["a"], rows: [] }, NOW);
    store.dropFile("b.ts");
    expect(dropped[2]).toEqual(["table-b"]);
  });
});

describe("what a script printed", () => {
  // The canvas is what the run drew, and printing is not drawing.
  it("never reaches the canvas", () => {
    const created = start("a.ts");
    store.recordPrinted("a.ts", created.id, LogLevel.LEVEL_INFO, "tick", NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.drawn).toHaveLength(0);
    expect(group.drew).toBe(false);
  });

  // A loop that logs each iteration would otherwise speak for every failure it
  // logged past.
  it("does not report a failure on the script's behalf", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get", { error: { code: "NOT_FOUND" } }), NOW);
    store.recordPrinted("a.ts", created.id, LogLevel.LEVEL_INFO, "tick", NOW);
    paint();

    expect(store.file("a.ts").groups[0].unreported).toHaveLength(1);
  });
});

describe("failures the run said nothing about", () => {
  it("names a failed call nothing was drawn after", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get", { error: { code: "NOT_FOUND", message: "Not Found" } }), NOW);
    paint();

    expect(store.file("a.ts").groups[0].unreported).toEqual([
      { itemId: expect.any(String), method: "Repos.Get", count: 1, code: "NOT_FOUND", message: "Not Found" },
    ]);
  });

  it("stays quiet about one the script drew past", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get", { error: { code: "NOT_FOUND" } }), NOW);
    store.recordBlock("a.ts", created.id, "block-1", { kind: "table", columns: ["id", "result"], rows: [["repo-1", "404"]] }, NOW);
    paint();

    expect(store.file("a.ts").groups[0].unreported).toHaveLength(0);
  });

  it("stays quiet about one a table drew past long after it was emitted", () => {
    const created = start("a.ts");
    const table: Block = { kind: "table", columns: ["id", "result"], rows: [] };
    store.recordBlock("a.ts", created.id, "block-1", table, NOW);
    store.recordCall("a.ts", created.id, call("Get", { error: { code: "NOT_FOUND" } }), NOW);
    store.recordBlock("a.ts", created.id, "block-1", { ...table, rows: [["repo-1", "404"]] }, NOW);
    paint();

    expect(store.file("a.ts").groups[0].unreported).toHaveLength(0);
  });

  it("names the failures a script crashed on rather than hiding them behind the crash", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("ListForUser", { error: { code: "UNAUTHENTICATED", message: "Requires authentication" } }), NOW);
    store.recordLogs("a.ts", created.id, [{ level: LogLevel.LEVEL_ERROR, message: "TypeError: undefined is not an object" }], NOW);
    paint();

    const [group] = store.file("a.ts").groups;
    expect(group.unreported).toHaveLength(1);
    expect(group.scriptFailed).toBe(true);
  });

  it("says one row for a method that failed the same way ten times", () => {
    const created = start("a.ts");
    for (let i = 0; i < 10; i++) store.recordCall("a.ts", created.id, call("Get", { error: { code: "NOT_FOUND" } }), NOW);
    paint();

    const [notice] = store.file("a.ts").groups[0].unreported;
    expect(notice.count).toBe(10);
  });
});

describe("what a run says about itself", () => {
  it("says the same as deriving it from the items would", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get", { durationMs: 40 }), NOW);
    store.recordCall("a.ts", created.id, call("Get", { durationMs: 300 }), NOW);
    store.recordCall("a.ts", created.id, call("Get", { durationMs: 90, error: { code: "NOT_FOUND" } }), NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.status).toBe(worstStatus(group.items));
    expect(group.stats.slowest).toBe(slowestOf(group.items));
    expect(group.stats.failures).toBe(1);
  });

  it("is pending while a call is still in flight", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get", { output: undefined, durationMs: undefined }), NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.status).toBe("pending");
    expect(group.inFlight).toBe(true);
  });

  it("counts a script error as a failure of the run", () => {
    const created = start("a.ts");
    store.recordLogs("a.ts", created.id, [{ level: LogLevel.LEVEL_ERROR, message: "boom" }], NOW);
    paint();

    expect(store.file("a.ts").groups[0].status).toBe("error");
  });

  // A held call is admitted before its row is written, so the log has nothing to show
  // for it and the clock in the tail bar moves for work nothing can name. The limiter's
  // own block is the one record of it, so the run reads the count off that.
  it("counts the calls a budget is holding back", () => {
    const created = start("a.ts");
    const limit = { kind: "limit", app: "github", state: "held", calls: 3, held: 1, waitedMs: 900, waiting: 2 } as const;
    store.recordBlock("a.ts", created.id, "limit-1", limit, NOW);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.heldCalls).toBe(2);

    store.recordBlock("a.ts", created.id, "limit-1", { ...limit, state: "clear", waiting: undefined }, NOW);
    paint();
    expect(group.heldCalls).toBe(0);
  });

  it("never reports a run read back from the store as in flight", () => {
    store.adoptStoredRuns("a.ts", { runs: [run("old", "a.ts", { stale: true })], items: [] }, NOW);

    expect(store.file("a.ts").groups[0].inFlight).toBe(false);
  });
});

describe("settleRun", () => {
  it("gives the run its wall duration", () => {
    const created = start("a.ts");
    store.settleRun("a.ts", created.id, 1200, NOW);

    expect(store.file("a.ts").runs[0].durationMs).toBe(1200);
  });

  it("leaves a file alone when the run has already gone", () => {
    start("a.ts");

    expect(store.settleRun("a.ts", "gone", 10, NOW)).toBe(false);
  });

  // What Stop does: a run parked on a question nobody is going to answer has
  // nothing left to settle it, so the duration is what ends it — and it has to
  // end it everywhere, or the spinner it left behind turns until the window is
  // reloaded.
  it("ends a run that is still parked on a question", () => {
    const created = start("a.ts");
    store.recordBlock("a.ts", created.id, "block-1", { kind: "ask", question: "which?", answerType: "str" }, NOW);

    store.settleRun("a.ts", created.id, 1200, NOW);

    expect(store.file("a.ts").group(created.id)!.running).toBe(false);
    expect(store.file("a.ts").running).toBe(false);
    expect([...store.flagSets().running]).toEqual([]);
  });
});

// A gesture on a question whose prompt went with a reload is answered by settling it,
// or the question stays on the canvas with nothing that can end it.
describe("abandonBlock", () => {
  it("cancels a question nothing is listening for", () => {
    const created = start("a.ts");
    store.recordBlock("a.ts", created.id, "block-1", { kind: "ask", question: "which?", answerType: "select", choices: ["a", "b"] }, NOW);

    store.abandonBlock("block-1", NOW);

    expect(store.file("a.ts").findBlock("block-1")!.block).toEqual({
      kind: "ask",
      question: "which?",
      answerType: "select",
      choices: ["a", "b"],
      cancelled: true,
    });
    expect(store.file("a.ts").waiting).toBe(false);
    expect([...store.flagSets().waiting]).toEqual([]);
  });

  it("leaves an answered question as it was", () => {
    const created = start("a.ts");
    const answered: Block = { kind: "ask", question: "which?", answerType: "str", answers: ["a"] };
    store.recordBlock("a.ts", created.id, "block-1", answered, NOW);

    store.abandonBlock("block-1", NOW);

    expect(store.file("a.ts").findBlock("block-1")!.block).toEqual(answered);
  });
});

describe("hasWorkInFlight", () => {
  it("is what the settle check waits on", () => {
    const created = start("a.ts");
    const issued = call("Get", { output: undefined, durationMs: undefined });
    store.recordCall("a.ts", created.id, issued, NOW);

    expect(store.hasWorkInFlight("a.ts", created.id)).toBe(true);

    issued.output = {};
    store.recordCall("a.ts", created.id, issued, NOW);

    expect(store.hasWorkInFlight("a.ts", created.id)).toBe(false);
  });

  it("keeps a run parked on a question open, however its script returned", () => {
    const created = start("a.ts");
    const question: Block = { kind: "ask", question: "which?", answerType: "str" };
    store.recordBlock("a.ts", created.id, "block-1", question, NOW);

    expect(store.hasWorkInFlight("a.ts", created.id)).toBe(true);

    store.recordBlock("a.ts", created.id, "block-1", { ...question, answers: ["this one"] }, NOW);

    expect(store.hasWorkInFlight("a.ts", created.id)).toBe(false);
  });

  it("tells the settle check the moment a run goes quiet", () => {
    const created = start("a.ts");
    const quiet: string[] = [];
    store.subscribeQuiet((fileId, runId) => quiet.push(`${fileId}:${runId}`));
    const issued = call("Get", { output: undefined, durationMs: undefined });
    store.recordCall("a.ts", created.id, issued, NOW);

    expect(quiet).toEqual([]);

    issued.output = {};
    store.recordCall("a.ts", created.id, issued, NOW);

    expect(quiet).toEqual([`a.ts:${created.id}`]);
  });
});

describe("recordBlock", () => {
  it("keeps a block where it was emitted as it fills in", () => {
    const created = start("a.ts");
    store.recordBlock("a.ts", created.id, "table-1", { kind: "table", columns: ["a"], rows: [] }, NOW);
    store.recordCall("a.ts", created.id, call("Get"), NOW);
    store.recordBlock("a.ts", created.id, "table-1", { kind: "table", columns: ["a"], rows: [["1"]] }, NOW);
    paint();

    const items = store.file("a.ts").groups[0].items;
    expect(items).toHaveLength(2);
    expect(items[0].id).toBe("table-1");
    expect(items[0].block).toEqual({ kind: "table", columns: ["a"], rows: [["1"]] });
  });

  it("has nowhere to put a block from a run with no console", () => {
    store.recordBlock(undefined, "run-1", "block-1", { kind: "text", text: "hello" }, NOW);

    expect(store.file(undefined).runs).toHaveLength(0);
  });

  it("says which files are stopped waiting for an answer", () => {
    const created = start("a.ts");
    start("b.ts");
    store.recordBlock("a.ts", created.id, "block-1", { kind: "ask", question: "which?", answerType: "str" }, NOW);

    expect([...store.flagSets().waiting]).toEqual(["a.ts"]);
  });
});

describe("the sidebar's three sets", () => {
  it("name the files with a run that has not settled", () => {
    const created = start("a.ts");
    start("b.ts", "run-b");
    store.settleRun("b.ts", "run-b", 10, NOW);

    expect([...store.flagSets().running]).toEqual(["a.ts"]);

    store.settleRun("a.ts", created.id, 10, NOW);

    expect([...store.flagSets().running]).toEqual([]);
  });

  it("say which of those an agent is driving", () => {
    store.startRun(run("run-a", "a.ts", { origin: "agent" }), NOW);
    start("b.ts");

    expect([...store.flagSets().agent]).toEqual(["a.ts"]);
  });

  it("never count a run read back from the store", () => {
    store.adoptStoredRuns("a.ts", { runs: [run("old", "a.ts", { stale: true })], items: [] }, NOW);

    expect([...store.flagSets().running]).toEqual([]);
  });

  it("are not disturbed by the calls a run makes", () => {
    const created = start("a.ts");
    let flips = 0;
    store.subscribeFlags(() => flips++);

    for (let i = 0; i < 100; i++) store.recordCall("a.ts", created.id, call("Get"), NOW);

    expect(flips).toBe(0);
  });
});

describe("adoptStoredRuns", () => {
  it("puts stored runs underneath what has been run since", () => {
    const created = start("a.ts");
    store.adoptStoredRuns("a.ts", { runs: [run("old", "a.ts", { stale: true })], items: [] }, NOW);

    expect(store.file("a.ts").runs.map((r) => r.id)).toEqual(["old", created.id]);
  });

  it("reads the store once, so a second visit does not put back what was cleared", () => {
    store.adoptStoredRuns("a.ts", { runs: [run("old", "a.ts", { stale: true })], items: [] }, NOW);
    store.clearFile("a.ts", NOW);
    store.adoptStoredRuns("a.ts", { runs: [run("old", "a.ts", { stale: true })], items: [] }, NOW);

    expect(store.file("a.ts").runs).toHaveLength(0);
  });

  it("marks a file with nothing stored as read", () => {
    store.adoptStoredRuns("a.ts", undefined, NOW);

    expect(store.file("a.ts").loaded).toBe(true);
  });

  it("brings a stored run's items back with it", () => {
    const stored = run("old", "a.ts", { stale: true });
    store.adoptStoredRuns("a.ts", { runs: [stored], items: [{ id: "i1", runId: "old", timestamp: NOW, call: call("Get") }] }, NOW);

    expect(store.file("a.ts").groups[0].calls).toHaveLength(1);
  });
});

describe("selection, tab and what the output leaves out", () => {
  it("are kept per file, so coming back finds the console as it was left", () => {
    start("a.ts");
    start("b.ts");
    store.setSelection("a.ts", { runId: "run-a.ts", itemId: "i1" }, NOW);
    store.setTab("a.ts", "request", NOW);
    store.setHide("a.ts", "calls", NOW);

    expect(store.file("a.ts").selection).toEqual({ runId: "run-a.ts", itemId: "i1" });
    expect(store.file("a.ts").tab).toBe("request");
    expect(store.file("a.ts").hide).toBe("calls");
    expect(store.file("b.ts").tab).toBe("response");
    expect(store.file("b.ts").hide).toBeUndefined();
  });

  it("start on the response tab with nothing selected", () => {
    start("a.ts");

    expect(store.file("a.ts").tab).toBe("response");
    expect(store.file("a.ts").selection).toBeNull();
  });

  it("sticks to the file across later runs", () => {
    start("a.ts", "run-1");
    store.setHide("a.ts", "drawn", NOW);
    start("a.ts", "run-2");

    expect(store.file("a.ts").hide).toBe("drawn");
  });
});

describe("run numbering", () => {
  it("counts a file's runs from one", () => {
    start("a.ts", "run-1");
    start("a.ts", "run-2");

    expect(store.file("a.ts").runs.map((r) => r.number)).toEqual([1, 2]);
  });

  it("never reuses a number the trimmed runs already spent", () => {
    for (let i = 0; i < 30; i++) start("a.ts", `run-${i}`);

    const numbers = store.file("a.ts").runs.map((r) => r.number);
    expect(numbers[0]).toBe(6);
    expect(numbers[numbers.length - 1]).toBe(30);
  });

  it("numbers each file's runs on its own", () => {
    start("a.ts", "run-a1");
    start("b.ts", "run-b1");

    expect(store.file("b.ts").runs[0].number).toBe(1);
  });
});

describe("renaming, taking and dropping a file", () => {
  it("moves a console to the name the file now has", () => {
    const created = start("draft-1");
    store.renameFile("draft-1", "/scripts/repo.ts");

    expect(store.file("draft-1").runs).toHaveLength(0);
    expect(store.file("/scripts/repo.ts").runs[0].id).toBe(created.id);
    expect(store.file("/scripts/repo.ts").runs[0].fileId).toBe("/scripts/repo.ts");
  });

  it("leaves a store with nothing under that name alone", () => {
    start("a.ts");
    store.renameFile("gone", "b.ts");

    expect(store.file("b.ts").runs).toHaveLength(0);
  });

  it("drops a file outright", () => {
    start("a.ts");
    store.dropFile("a.ts");

    expect(store.file("a.ts").runs).toHaveLength(0);
  });
});

describe("what a run's output is drawn as", () => {
  function drewAndCalled(calls = 1) {
    const created = start("a.ts");
    for (let i = 0; i < calls; i++) store.recordCall("a.ts", created.id, call("Get"), NOW);
    store.recordBlock("a.ts", created.id, "b1", { kind: "text", text: "hello" }, NOW);
    paint();
    return store.file("a.ts").groups[0];
  }

  it("is a stream of both for a run that drew and called", () => {
    expect(outputBody(drewAndCalled(), undefined)).toBe("stream");
  });

  it("is the log or the canvas once one of the two is left out", () => {
    const group = drewAndCalled();

    expect(outputBody(group, "drawn")).toBe("log");
    expect(outputBody(group, "calls")).toBe("canvas");
  });

  it("is the canvas for a run that only drew, whatever is left out", () => {
    const created = start("a.ts");
    store.recordBlock("a.ts", created.id, "b1", { kind: "text", text: "hello" }, NOW);
    paint();

    expect(outputBody(store.file("a.ts").groups[0], "drawn")).toBe("canvas");
  });

  it("is the log for a run that only made calls, whatever is left out", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get"), NOW);
    paint();

    expect(outputBody(store.file("a.ts").groups[0], "calls")).toBe("log");
  });

  it("is the log when there is no run at all", () => {
    expect(outputBody(undefined, undefined)).toBe("log");
  });

  it("folds a long stretch of calls into one entry naming the first it left out", () => {
    const group = drewAndCalled(STREAM_CALLS + 3);
    const entries = streamEntries(group, "off");

    expect(entries).toHaveLength(STREAM_CALLS + 2);
    expect(entries[STREAM_CALLS]).toEqual({ folded: 3, first: group.calls[STREAM_CALLS] });
    expect(entries[STREAM_CALLS + 1]).toEqual({ item: group.drawn[0] });
  });

  it("shows a step's call again when calls were being left out", () => {
    const group = drewAndCalled();
    store.setHide("a.ts", "calls", NOW);
    store.reveal("a.ts", group.calls[0], NOW);

    expect(store.file("a.ts").hide).toBeUndefined();
  });
});

describe("followSelection", () => {
  function groupsWith(...counts: number[]) {
    for (const [index, count] of counts.entries()) {
      const created = start("a.ts", `run-${index}`);
      for (let i = 0; i < count; i++) store.recordCall("a.ts", created.id, call("Get"), NOW);
    }
    paint();
    return store.file("a.ts").groups;
  }

  const at = (runId: string, itemId?: string): RunSelection => ({ runId, itemId });

  it("opens a run that has just arrived, whichever run was being read", () => {
    const groups = groupsWith(1, 1);
    expect(followSelection(at("run-0"), groups, true, false)?.runId).toBe("run-1");
  });

  it("opens the first run there is", () => {
    expect(followSelection(null, groupsWith(1), true, true)?.runId).toBe("run-0");
  });

  it("follows the newest call while the log is at the bottom", () => {
    const groups = groupsWith(2);
    const newest = groups[0].calls[1].id;
    expect(followSelection(at("run-0", groups[0].calls[0].id), groups, false, true)?.itemId).toBe(newest);
  });

  it("leaves the cursor where it is once the log has been scrolled off the bottom", () => {
    const groups = groupsWith(2);
    const first = groups[0].calls[0].id;
    expect(followSelection(at("run-0", first), groups, false, false)?.itemId).toBe(first);
  });

  it("leaves a run stepped back to alone when a call lands in a later one", () => {
    const groups = groupsWith(1, 1);
    expect(followSelection(at("run-0"), groups, false, true)?.runId).toBe("run-0");
  });

  it("follows the newest run when the selected one has gone", () => {
    const groups = groupsWith(1, 1);
    expect(followSelection(at("gone"), groups, false, false)?.runId).toBe("run-1");
  });

  it("selects the header of a run that has produced nothing yet", () => {
    const groups = groupsWith(0);
    expect(followSelection(null, groups, true, true)).toEqual({ runId: "run-0", itemId: undefined });
  });

  it("has nothing to select once the history is cleared", () => {
    expect(followSelection(at("run-0"), [], false, true)).toBeNull();
  });
});

describe("clearing a file", () => {
  it("leaves it with an empty console rather than no console", () => {
    start("a.ts");
    store.clearFile("a.ts", NOW);

    expect(store.file("a.ts").runs).toHaveLength(0);
    expect(store.file("a.ts").loaded).toBe(true);
  });
});

describe("findBlock", () => {
  it("says which run drew a block, so a page fetched later lands in it", () => {
    const created = start("a.ts");
    store.recordBlock("a.ts", created.id, "table-1", { kind: "table", columns: ["a"], rows: [] }, NOW);

    expect(store.findBlock("table-1")?.run.id).toBe(created.id);
    expect(store.findBlock("table-1")?.fileId).toBe("a.ts");
    expect(store.findBlock("nothing")).toBeUndefined();
  });
});

describe("what a script printed", () => {
  it("is kept beside the calls rather than among them", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get"), NOW);
    store.recordPrinted("a.ts", created.id, LogLevel.LEVEL_INFO, "42 repos", NOW + 1);
    paint();

    const group = store.file("a.ts").groups[0];
    expect(group.calls).toHaveLength(1);
    expect(group.printed).toHaveLength(1);
    // Both are still items, which is what puts them in one order.
    expect(group.items).toHaveLength(2);
  });

  /**
   * A script whose only output is `console.log` would otherwise open on a canvas
   * with nothing on it. Printing is not drawing.
   */
  it("does not count as something drawn", () => {
    const created = start("a.ts");
    store.recordPrinted("a.ts", created.id, LogLevel.LEVEL_INFO, "42 repos", NOW);
    paint();

    expect(store.file("a.ts").groups[0].drew).toBe(false);
    expect(outputBody(store.file("a.ts").groups[0], undefined)).toBe("log");
  });

  it("does not fail a run, even at error level", () => {
    const created = start("a.ts");
    store.recordCall("a.ts", created.id, call("Get"), NOW);
    store.recordPrinted("a.ts", created.id, LogLevel.LEVEL_ERROR, "gave up on page 3", NOW + 1);
    paint();

    expect(store.file("a.ts").groups[0].status).toBe("success");
    expect(store.file("a.ts").groups[0].stats.failures).toBe(0);
  });

  // A script error is a verdict Kaja wrote, and goes on being one.
  it("leaves a script error failing the run", () => {
    const created = start("a.ts");
    store.recordLogs("a.ts", created.id, [{ level: LogLevel.LEVEL_ERROR, message: "boom" }], NOW);
    paint();

    expect(store.file("a.ts").groups[0].status).toBe("error");
  });
});

describe("the log floor", () => {
  it("is off until it is asked for, and then sticks to the file", () => {
    start("a.ts");
    expect(store.file("a.ts").logFloor).toBe("off");

    store.setLogFloor("a.ts", "all", NOW);
    expect(store.file("a.ts").logFloor).toBe("all");
    // Another file is another decision.
    start("b.ts");
    expect(store.file("b.ts").logFloor).toBe("off");
  });
});
