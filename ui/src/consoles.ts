import { abandoned, Block, isAwaitingUser } from "./blocks";
import { callKey, isCallInFlight, MethodCall, StepRef, StepTrace } from "./kaja";
import { archivePayload, dropRunPayloads } from "./payloadArchive";
import {
  callStatus,
  ConsoleItem,
  ConsoleTab,
  FailureNotice,
  failureNotices,
  isScriptError,
  ItemStats,
  LogFloor,
  OutputBody,
  outputBody,
  OutputHide,
  newItemId,
  Run,
  RunGroup,
  RunSelection,
  RunStatus,
} from "./runs";
import { PerfSchedule } from "./perfTest";
import { RunMetrics } from "./runStats";
import { CallTally } from "./callTally";
import { Log, LogLevel } from "./server/api";

/**
 * The console belongs to the file: a run lands in the console of whatever it was
 * pressed on and stays there.
 *
 * None of it is React state. A call reaches the console two or three times — issued,
 * streaming, settled — and a thousand-call run writing each of those into a state
 * tree at the root of the window renders the whole window a few thousand times over.
 * So a run is an append-only buffer with its own subscribers, and React holds only
 * the small, slow-moving part: which file is on screen, and which run is selected.
 */

// How many runs one file keeps. One file can be run a thousand times.
const MAX_RUNS_PER_FILE = 25;
/**
 * How many rows one run keeps. A row is a few hundred bytes, so this is set where a
 * run stops being something anyone reads rather than where it starts to cost. Past
 * it the log says how many it stopped keeping.
 */
const MAX_ITEMS_PER_RUN = 20_000;
/**
 * How many calls in a file hold their payloads in memory. The row is cheap and the
 * payload is not, so they leave the heap separately: past this the payload is written
 * to the archive (`payloadArchive.ts`) and read back when the row is selected. What
 * the number bounds now is the heap, not the history.
 */
const MAX_PAYLOADS_PER_FILE = 500;
// Past this the least recently run file is let go — its last runs are in the store,
// which is what reopening it reads.
const MAX_FILES = 50;

class Group implements RunGroup {
  readonly items: ConsoleItem[] = [];
  readonly calls: ConsoleItem[] = [];
  readonly printed: ConsoleItem[] = [];
  // A call is not one of these, and neither is a line the script printed.
  readonly drawn: ConsoleItem[] = [];
  readonly stats = new ItemStats();
  readonly tally = new CallTally();
  readonly metrics: RunMetrics;
  drew = false;
  scriptFailed = false;
  dropped = 0;
  // There are a handful in a run at most, so the one it is parked on is found rather
  // than tracked.
  readonly #asked: ConsoleItem[] = [];
  // One per app the script asked for a budget on, so the same rule applies.
  readonly #limits: ConsoleItem[] = [];
  /**
   * A counter over everything that happens in the run, which is the whole of how "was
   * this failure reported" is answered: a failed call remembers where it settled, the
   * run remembers where it last drew, and a failure after the last thing drawn is one
   * nothing has spoken for.
   */
  #seq = 0;
  #drawnAt = 0;
  readonly #failed = new Map<string, { item: ConsoleItem; seq: number }>();

  constructor(public run: Run) {
    this.metrics = new RunMetrics(run.startedAt);
  }

  // A script that reports its own — a table with a result column — keeps drawing past
  // them, and the canvas stays quiet.
  get unreported(): FailureNotice[] {
    if (this.#failed.size === 0) return [];
    const late = [...this.#failed.values()].filter((failure) => failure.seq > this.#drawnAt);
    return late.length === 0 ? [] : failureNotices(late.map((failure) => failure.item));
  }

  get status(): RunStatus {
    return this.stats.status;
  }

  // A run read back from the store happened in an earlier session.
  get inFlight(): boolean {
    return !this.run.stale && this.stats.inFlight;
  }

  // Its script has not returned, or something it started has not landed. A duration
  // is what a settled run has.
  get running(): boolean {
    return !this.run.stale && this.run.durationMs === undefined;
  }

  get awaiting(): ConsoleItem | undefined {
    return this.#asked.find((item) => item.block !== undefined && isAwaitingUser(item.block));
  }

  /**
   * Calls this run is holding back to stay inside a budget. A held call is admitted
   * before its row is written — that is what keeps it out of the log and out of the
   * percentiles — so without this the run has work nothing on screen can account for.
   */
  get heldCalls(): number {
    return this.#limits.reduce((waiting, item) => waiting + (item.block?.kind === "limit" ? (item.block.waiting ?? 0) : 0), 0);
  }

  get full(): boolean {
    return this.items.length >= MAX_ITEMS_PER_RUN;
  }

  // The tables this run drew, which is what a source can still be paged from.
  tableBlockIds(): string[] {
    return this.drawn.filter((item) => item.block?.kind === "table").map((item) => item.id);
  }

  append(item: ConsoleItem): boolean {
    if (this.full) {
      this.dropped++;
      return false;
    }
    this.items.push(item);
    if (item.call) this.calls.push(item);
    if (item.printed) this.printed.push(item);
    // A line the script printed is not drawing: a script whose only output is
    // `console.log` would otherwise open on a canvas with nothing on it.
    if (item.block !== undefined || (item.logs !== undefined && !item.printed)) {
      this.drawn.push(item);
      this.drew = true;
      if (item.logs?.some((log) => log.level === LogLevel.LEVEL_ERROR)) this.scriptFailed = true;
    }
    if (item.block !== undefined && isAwaitingUser(item.block)) this.#asked.push(item);
    if (item.block?.kind === "limit") this.#limits.push(item);
    this.stats.add(item);
    this.tally.add(item);
    this.metrics.add(item);
    this.#mark(item);
    return true;
  }

  // The same item again — a settled call, another table row, an answered question.
  // The object is the one already held, so only what is counted about it moves.
  patched(item: ConsoleItem): void {
    if (item.block !== undefined && isAwaitingUser(item.block) && !this.#asked.includes(item)) this.#asked.push(item);
    this.stats.add(item);
    this.tally.add(item);
    this.metrics.add(item);
    this.#mark(item);
  }

  // Both arrive more than once, and both only ever move the mark forward.
  #mark(item: ConsoleItem): void {
    this.#seq++;
    // Printing is not drawing: a loop that logs each iteration would otherwise speak
    // for every failure it logged past.
    // Nor is the script's own crash, which a failed call handing back undefined is the
    // usual cause of: it would hide the failure behind the error it caused.
    if (item.block !== undefined || (item.logs !== undefined && !item.printed && !isScriptError(item))) this.#drawnAt = this.#seq;
    else if (item.call?.error !== undefined) this.#failed.set(item.id, { item, seq: this.#seq });
  }
}

export interface Reveal {
  itemId: string;
  seq: number;
  at: number;
}

// How long a view arriving has to act on what was asked for. A view mounted later is
// one somebody switched to, and it opens where it was left.
const REVEAL_FRESH_MS = 1500;

/** The item to show, for a view drawn because it was asked for. */
export function freshReveal(revealed: Reveal | undefined, now = Date.now()): string | undefined {
  return revealed !== undefined && now - revealed.at < REVEAL_FRESH_MS ? revealed.itemId : undefined;
}

export class FileConsole {
  runs: Run[] = [];
  selection: RunSelection | null = null;
  tab: ConsoleTab = "response";
  // The strings carrying a document that the payload pane draws opened, by path. Kept
  // by the file rather than the call, so stepping through a loop of one method keeps
  // the same string open. Empty by default: a string an API sent is a string until
  // somebody asks for it to be read.
  openedStrings: ReadonlySet<string> = new Set();
  hide?: OutputHide;
  // Undefined until somebody opens or shuts them, so a perf test opens on its numbers.
  stats?: boolean;
  // Off by default, so the list is a clean audit of calls until asked otherwise.
  logFloor: LogFloor = "off";
  // The item a step asked to be shown, counted so the same one can be asked for twice.
  revealed?: Reveal;
  // So the store is read once rather than on every visit.
  loaded = false;
  touchedAt = 0;
  // Bumped when this console has something new to show. The whole of what React
  // subscribes to.
  version = 0;

  readonly #groups = new Map<string, Group>();
  readonly #byCall = new Map<string, ConsoleItem>();
  readonly #byItem = new Map<string, { item: ConsoleItem; group: Group }>();
  // A queue with a head rather than a shifting array: a spike pushes thousands
  // through it.
  #holding: ConsoleItem[] = [];
  #held = 0;
  #ordered: RunGroup[] | null = null;

  // Told which tables left with their runs, so the sources held for them can go too.
  constructor(private readonly onTablesDropped: (blockIds: string[]) => void = () => {}) {}

  get selectedGroup(): RunGroup | undefined {
    const runId = this.selection?.runId;
    return runId === undefined ? undefined : this.#groups.get(runId);
  }

  get body(): OutputBody {
    return outputBody(this.selectedGroup, this.hide);
  }

  get statsOpen(): boolean {
    return this.stats ?? this.selectedGroup?.run.perf !== undefined;
  }

  get groups(): RunGroup[] {
    if (!this.#ordered) this.#ordered = this.runs.map((run) => this.#groups.get(run.id)!).filter(Boolean);
    return this.#ordered;
  }

  group(runId: string): RunGroup | undefined {
    return this.#groups.get(runId);
  }

  get isEmpty(): boolean {
    return this.runs.length === 0;
  }

  // What lets a file say so in the sidebar while you are looking at another one.
  get running(): boolean {
    return this.runs.some((run) => !run.stale && run.durationMs === undefined);
  }

  get agentRunning(): boolean {
    return this.runs.some((run) => !run.stale && run.durationMs === undefined && run.origin === "agent");
  }

  get waiting(): boolean {
    return this.groups.some((group) => group.awaiting !== undefined);
  }

  /**
   * Whether anything the run started is still in the air. A question the user hasn't
   * answered — or a call held for approval — counts: a run parked on the user is not
   * over, however the script that started it returned.
   */
  hasWorkInFlight(runId: string): boolean {
    const group = this.#groups.get(runId);
    return group !== undefined && group.inFlight;
  }

  startRun(run: Run): void {
    const numbered = { ...run, number: this.#nextRunNumber() };
    this.runs.push(numbered);
    this.#groups.set(numbered.id, new Group(numbered));
    this.#ordered = null;
    this.#trimRuns();
  }

  // Counting from one and never reused, so `Run 3` still says Run 3 after the oldest
  // runs have been trimmed out from under it.
  #nextRunNumber(): number {
    return this.runs.reduce((highest, run) => Math.max(highest, run.number ?? 0), 0) + 1;
  }

  /**
   * Drop the oldest runs past the cap, and everything that was pointing at them. The
   * indexes are what a call and a block are found again by, so a run taken off the
   * list without them is a run whose items the file goes on holding for as long as it
   * is open — which made the cap bound the list and nothing else.
   */
  #trimRuns(): void {
    if (this.runs.length <= MAX_RUNS_PER_FILE) return;
    const gone = this.runs.splice(0, this.runs.length - MAX_RUNS_PER_FILE);
    const goneIds = new Set(gone.map((run) => run.id));
    const tables: string[] = [];
    for (const run of gone) {
      const group = this.#groups.get(run.id);
      this.#groups.delete(run.id);
      if (!group) continue;
      tables.push(...group.tableBlockIds());
      for (const item of group.items) {
        this.#byItem.delete(item.id);
        if (item.call) this.#byCall.delete(item.call.id);
      }
    }
    // A payload still on the heap under a trimmed run would otherwise be shelved under
    // a run nothing can ask for.
    this.#holding = this.#holding.slice(this.#held).filter((item) => !goneIds.has(item.runId));
    this.#held = 0;
    // The rows are gone, so nothing is left that could ask for what is under them.
    dropRunPayloads([...goneIds]);
    if (tables.length > 0) this.onTablesDropped(tables);
    this.#ordered = null;
  }

  /**
   * A call, as it is issued and again as it settles. The object is the one the client
   * is holding and going on writing to, so it is kept rather than copied: copying per
   * update is exactly the work a spike cannot afford.
   */
  recordCall(runId: string, call: MethodCall, now: number): void {
    const known = this.#byCall.get(call.id);
    if (known) {
      this.#groups.get(known.runId)?.patched(known);
      return;
    }
    const group = this.#groups.get(runId);
    if (group === undefined) return;
    if (group.full) {
      // A call is first seen as it is issued, so only that sighting counts it as left out;
      // its settling comes back here too and is not another call. Remembering each one
      // would be a set that grows for as long as the run does.
      if (isCallInFlight(call)) group.dropped++;
      return;
    }
    const item: ConsoleItem = { id: newItemId(), runId, timestamp: call.timestamp, call, key: callKey(call), at: call.at };
    if (this.#append(runId, item)) {
      this.#byCall.set(call.id, item);
      this.#hold(item);
    }
    void now;
  }

  allItems(): ConsoleItem[] {
    return this.groups.flatMap((group) => group.items);
  }

  /**
   * A block arrives more than once — a table paints row by row, an ask is emitted as a
   * question and again as an answer — so one already in the run is replaced in place,
   * which keeps it where it was emitted instead of jumping to the end.
   */
  recordBlock(runId: string, blockId: string, block: Block, now: number, at?: StepRef): void {
    const known = this.#byItem.get(blockId);
    if (known) {
      known.item.block = block;
      known.group.patched(known.item);
      return;
    }
    this.#append(runId, { id: blockId, runId, timestamp: now, block, at });
  }

  recordSteps(runId: string, steps: StepTrace): boolean {
    const index = this.runs.findIndex((run) => run.id === runId);
    if (index === -1) return false;
    this.runs[index] = { ...this.runs[index], steps };
    const group = this.#groups.get(runId);
    if (group) group.run = this.runs[index];
    this.#ordered = null;
    return true;
  }

  recordLogs(runId: string, logs: Log[], now: number): void {
    this.#append(runId, { id: newItemId(), runId, timestamp: now, logs, at: this.#groups.get(runId)?.run.steps?.last });
  }

  // One line to an item rather than gathered: the calls view draws a row per line,
  // and a row is what makes a line selectable and readable in full.
  recordPrinted(runId: string, level: LogLevel, message: string, now: number): void {
    this.#append(runId, { id: newItemId(), runId, timestamp: now, logs: [{ level, message }], printed: true });
  }

  // A duration is written once. Both the run ending on its own and something ending
  // it — Stop, or an agent walking away from what it asked for — reach here, and a
  // run settled twice would report the second reading as how long it took.
  settleRun(runId: string, durationMs: number): boolean {
    const index = this.runs.findIndex((run) => run.id === runId);
    if (index === -1 || this.runs[index].durationMs !== undefined) return false;
    this.runs[index] = { ...this.runs[index], durationMs };
    const group = this.#groups.get(runId);
    if (group) group.run = this.runs[index];
    this.#ordered = null;
    return true;
  }

  /**
   * What the perf test running in this run has done so far. The schedule rides on the
   * run so a stale one still draws its bands, and the warm-up boundary reaches the
   * metrics here rather than through the calls — one boundary, not a mark per call.
   */
  recordPerfSchedule(runId: string, schedule: PerfSchedule): boolean {
    const index = this.runs.findIndex((run) => run.id === runId);
    if (index === -1) return false;
    this.runs[index] = { ...this.runs[index], perf: schedule };
    const group = this.#groups.get(runId);
    if (group) {
      group.run = this.runs[index];
      // Held until the boundary is known, because a sample counted under the wrong
      // phase cannot be taken back out of a histogram.
      if (schedule.warmupEndsAt !== undefined || schedule.endedAt !== undefined) group.metrics.resolveWarmup(schedule.warmupEndsAt);
      else group.metrics.declareWarmup();
    }
    this.#ordered = null;
    return true;
  }

  findBlock(blockId: string): { run: Run; block: Block } | undefined {
    const known = this.#byItem.get(blockId);
    return known?.item.block ? { run: known.group.run, block: known.item.block } : undefined;
  }

  /**
   * What the store held for this file, read once and merged in underneath: runs made
   * in this session always sit above ones read back from an earlier one.
   */
  adopt(stored: { runs: Run[]; items: ConsoleItem[] } | undefined): void {
    this.loaded = true;
    if (!stored || stored.runs.length === 0) return;

    const known = new Set(this.runs.map((run) => run.id));
    const older = stored.runs.filter((run) => !known.has(run.id));
    if (older.length === 0) return;

    const groups = new Map<string, Group>();
    for (const run of older) groups.set(run.id, new Group(run));
    this.runs = [...older, ...this.runs];
    for (const [id, group] of groups) this.#groups.set(id, group);
    for (const item of stored.items) {
      const group = groups.get(item.runId);
      if (!group) continue;
      if (group.append(item)) this.#byItem.set(item.id, { item, group });
    }
    this.#ordered = null;
    this.#trimRuns();
  }

  tableBlockIds(): string[] {
    return [...this.#groups.values()].flatMap((group) => group.tableBlockIds());
  }

  clear(now: number): void {
    dropRunPayloads(this.runs.map((run) => run.id));
    const tables = this.tableBlockIds();
    if (tables.length > 0) this.onTablesDropped(tables);
    this.runs = [];
    this.#groups.clear();
    this.#byCall.clear();
    this.#byItem.clear();
    this.#holding.length = 0;
    this.#held = 0;
    this.selection = null;
    this.#ordered = null;
    this.loaded = true;
    this.touchedAt = now;
  }

  rename(fileId: string): void {
    this.runs = this.runs.map((run) => ({ ...run, fileId }));
    for (const run of this.runs) {
      const group = this.#groups.get(run.id);
      if (group) group.run = run;
    }
    this.#ordered = null;
  }

  #append(runId: string, item: ConsoleItem): boolean {
    const group = this.#groups.get(runId);
    if (!group || !group.append(item)) return false;
    this.#byItem.set(item.id, { item, group });
    return true;
  }

  /**
   * A call keeps what it carried in memory until enough newer calls push it out, and
   * then it is shelved rather than thrown away: the row keeps its ref and the pane
   * fetches the payload back when the row is selected. The error is not let go — it is
   * small — and the verdict is written on the row, since it was read off the response
   * that is leaving. A call still in flight goes to the back of the queue instead: its
   * response has not come, and shelving it would shelve nothing.
   */
  #hold(item: ConsoleItem): void {
    this.#holding.push(item);
    let passes = this.#holding.length - this.#held;
    while (this.#holding.length - this.#held > MAX_PAYLOADS_PER_FILE && passes-- > 0) {
      const old = this.#take();
      if (!old?.call) continue;
      if (isCallInFlight(old.call)) {
        this.#holding.push(old);
        continue;
      }
      old.status = callStatus(old.call);
      old.archivedPayload = archivePayload(old.runId, { input: old.call.input, output: old.call.output, streamOutputs: old.call.streamOutputs });
      old.call.input = undefined;
      old.call.output = undefined;
      old.call.streamOutputs = old.call.streamOutputs && [];
      old.payloadsDropped = true;
    }
  }

  #take(): ConsoleItem | undefined {
    const old = this.#holding[this.#held];
    this.#holding[this.#held] = undefined as unknown as ConsoleItem;
    this.#held++;
    if (this.#held > 4096) {
      this.#holding.splice(0, this.#held);
      this.#held = 0;
    }
    return old;
  }
}

const EMPTY = new FileConsole();

export type QuietListener = (fileId: string, runId: string) => void;

/**
 * Every file's console, and the one place anything writes to one. Notification is
 * coalesced to the frame: two hundred calls landing between two paints are one
 * repaint, so the cost of a spike is the cost of drawing it.
 */
export class Consoles {
  readonly #files = new Map<string, FileConsole>();
  readonly #listeners = new Map<string, Set<() => void>>();
  readonly #flagListeners = new Set<() => void>();
  readonly #quietListeners = new Set<QuietListener>();
  readonly #tableListeners = new Set<(blockIds: string[]) => void>();
  readonly #dirty = new Set<string>();
  #frame: number | null = null;
  #mru: string | null = null;
  #flags = 0;
  #flagsCache: { version: number; running: Set<string>; agent: Set<string>; waiting: Set<string> } | null = null;
  // Overridable so tests can run the queue without a frame.
  schedule: (run: () => void) => void = (run) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  };

  file(fileId: string | undefined): FileConsole {
    return (fileId !== undefined ? this.#files.get(fileId) : undefined) ?? EMPTY;
  }

  /**
   * The file's console, created if this is the first thing it has to say. The map is
   * kept in least-recently-used order, which is what eviction reads instead of sorting
   * timestamps; the reordering is skipped once a file is already the most recent.
   */
  #ensure(fileId: string, now: number): FileConsole {
    let file = this.#files.get(fileId);
    if (!file) {
      file = new FileConsole(this.#tablesDropped);
    } else if (this.#mru !== fileId) {
      this.#files.delete(fileId);
    }
    if (this.#mru !== fileId) {
      this.#files.set(fileId, file);
      this.#mru = fileId;
    }
    file.touchedAt = now;
    return file;
  }

  /**
   * One press of Run. A run with no file of its own is not kept: there is no console
   * it belongs to, and the caller still gets its results.
   */
  startRun(run: Run, now: number): void {
    if (!run.fileId) return;
    this.#ensure(run.fileId, now).startRun(run);
    this.#evict();
    this.#touch(run.fileId, true);
    this.#flagsChanged();
  }

  recordCall(fileId: string | undefined, runId: string, call: MethodCall, now: number): void {
    if (!fileId) return;
    this.#ensure(fileId, now).recordCall(runId, call, now);
    this.#touch(fileId);
    this.#maybeQuiet(fileId, runId);
  }

  recordSteps(fileId: string | undefined, runId: string, steps: StepTrace, now: number): void {
    if (!fileId) return;
    if (this.#ensure(fileId, now).recordSteps(runId, steps)) this.#touch(fileId);
  }

  recordBlock(fileId: string | undefined, runId: string, blockId: string, block: Block, now: number, at?: StepRef): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    const wasWaiting = file.waiting;
    file.recordBlock(runId, blockId, block, now, at);
    // A question drawn or answered is a gesture's worth of news, not a frame's: the
    // sidebar has to say so at once.
    this.#touch(fileId, file.waiting !== wasWaiting);
    if (file.waiting !== wasWaiting) this.#flagsChanged();
    this.#maybeQuiet(fileId, runId);
  }

  // A question whose prompt is gone: settled where it is drawn, in whichever file holds it.
  abandonBlock(blockId: string, now: number): void {
    for (const [fileId, file] of this.#files) {
      const found = file.findBlock(blockId);
      if (!found) continue;
      const settled = abandoned(found.block);
      if (settled !== found.block) this.recordBlock(fileId, found.run.id, blockId, settled, now);
      return;
    }
  }

  recordPerfSchedule(fileId: string | undefined, runId: string, schedule: PerfSchedule, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    // A phase opening or closing is a gesture's worth of news: the bands move under
    // the cursor and the page has to keep up with the run rather than with the frame.
    if (file.recordPerfSchedule(runId, schedule)) this.#touch(fileId, true);
  }

  recordLogs(fileId: string | undefined, runId: string, logs: Log[], now: number): void {
    if (!fileId) return;
    this.#ensure(fileId, now).recordLogs(runId, logs, now);
    this.#touch(fileId);
  }

  recordPrinted(fileId: string | undefined, runId: string, level: LogLevel, message: string, now: number): void {
    if (!fileId) return;
    this.#ensure(fileId, now).recordPrinted(runId, level, message, now);
    this.#touch(fileId);
  }

  settleRun(fileId: string | undefined, runId: string, durationMs: number, now: number): boolean {
    if (!fileId) return false;
    const file = this.#ensure(fileId, now);
    if (!file.settleRun(runId, durationMs)) return false;
    this.#touch(fileId, true);
    this.#flagsChanged();
    return true;
  }

  /**
   * Which run drew a block, wherever it is. A live table is paged long after its run
   * is over, and the rows it fetches belong in that run's log.
   */
  findBlock(blockId: string): { fileId: string; run: Run; block: Block } | undefined {
    for (const [fileId, file] of this.#files) {
      const found = file.findBlock(blockId);
      if (found) return { fileId, ...found };
    }
    return undefined;
  }

  adoptStoredRuns(fileId: string, stored: { runs: Run[]; items: ConsoleItem[] } | undefined, now: number): void {
    const file = this.#ensure(fileId, now);
    if (file.loaded) return;
    file.adopt(stored);
    this.#evict();
    this.#touch(fileId, true);
  }

  setSelection(fileId: string | undefined, selection: RunSelection | null, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    if (file.selection?.runId === selection?.runId && file.selection?.itemId === selection?.itemId) return;
    file.selection = selection;
    this.#touch(fileId, true);
  }

  setTab(fileId: string | undefined, tab: ConsoleTab, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    if (file.tab === tab) return;
    file.tab = tab;
    this.#touch(fileId, true);
  }

  toggleOpenedString(fileId: string | undefined, key: string, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    const opened = new Set(file.openedStrings);
    if (!opened.delete(key)) opened.add(key);
    file.openedStrings = opened;
    this.#touch(fileId, true);
  }

  /**
   * Show what a step made, where the output has it. Whatever was leaving its kind out
   * stops doing so.
   */
  reveal(fileId: string | undefined, item: ConsoleItem, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    if (item.call) file.selection = { runId: item.runId, itemId: item.id };
    else if (file.selection?.runId !== item.runId) file.selection = { runId: item.runId };
    if (file.hide === (item.call ? "calls" : "drawn")) file.hide = undefined;
    file.revealed = { itemId: item.id, seq: (file.revealed?.seq ?? 0) + 1, at: now };
    this.#touch(fileId, true);
  }

  // What the output leaves out is a decision about how this script is being read, so
  // it sticks until it is changed — a later run does not put it back.
  setHide(fileId: string | undefined, hide: OutputHide | undefined, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    if (file.hide === hide) return;
    file.hide = hide;
    this.#touch(fileId, true);
  }

  setStats(fileId: string | undefined, open: boolean, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    if (file.statsOpen === open) return;
    file.stats = open;
    this.#touch(fileId, true);
  }

  setLogFloor(fileId: string | undefined, floor: LogFloor, now: number): void {
    if (!fileId) return;
    const file = this.#ensure(fileId, now);
    if (file.logFloor === floor) return;
    file.logFloor = floor;
    this.#touch(fileId, true);
  }

  // Clearing leaves the file with an empty console rather than no console: the store
  // has been read, and re-reading it would put back what was just cleared.
  clearFile(fileId: string, now: number): void {
    this.#ensure(fileId, now).clear(now);
    this.#touch(fileId, true);
    this.#flagsChanged();
  }

  renameFile(oldId: string, newId: string): void {
    const file = this.#files.get(oldId);
    if (!file) return;
    this.#files.delete(oldId);
    if (this.#mru === oldId) this.#mru = null;
    file.rename(newId);
    this.#files.set(newId, file);
    this.#touch(oldId, true);
    this.#touch(newId, true);
    this.#flagsChanged();
  }

  dropFile(fileId: string): void {
    const file = this.#files.get(fileId);
    if (!this.#files.delete(fileId)) return;
    if (file) this.#release(file);
    if (this.#mru === fileId) this.#mru = null;
    this.#touch(fileId, true);
    this.#flagsChanged();
  }

  hasWorkInFlight(fileId: string | undefined, runId: string): boolean {
    return this.file(fileId).hasWorkInFlight(runId);
  }

  // Maintained rather than scanned: three yes/no questions used to cost a walk of
  // every item of every file, on every call a script made.
  flagSets(): { running: Set<string>; agent: Set<string>; waiting: Set<string> } {
    if (this.#flagsCache?.version === this.#flags) return this.#flagsCache;
    const running = new Set<string>();
    const agent = new Set<string>();
    const waiting = new Set<string>();
    for (const [fileId, file] of this.#files) {
      if (file.running) running.add(fileId);
      if (file.agentRunning) agent.add(fileId);
      if (file.waiting) waiting.add(fileId);
    }
    this.#flagsCache = { version: this.#flags, running, agent, waiting };
    return this.#flagsCache;
  }

  subscribeFile(fileId: string, listener: () => void): () => void {
    let listeners = this.#listeners.get(fileId);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(fileId, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners!.delete(listener);
      if (listeners!.size === 0) this.#listeners.delete(fileId);
    };
  }

  subscribeFlags(listener: () => void): () => void {
    this.#flagListeners.add(listener);
    return () => this.#flagListeners.delete(listener);
  }

  // The settle check hangs off this rather than off every change, so a run ending
  // costs one callback and not one per call it made.
  subscribeQuiet(listener: QuietListener): () => void {
    this.#quietListeners.add(listener);
    return () => this.#quietListeners.delete(listener);
  }

  // Which tables left with a run that was trimmed, cleared or dropped: the one thing
  // that holds a finished run's `Kaja` past the run is a table it can still page.
  subscribeTablesDropped(listener: (blockIds: string[]) => void): () => void {
    this.#tableListeners.add(listener);
    return () => this.#tableListeners.delete(listener);
  }

  #tablesDropped = (blockIds: string[]): void => {
    for (const listener of this.#tableListeners) listener(blockIds);
  };

  #release(file: FileConsole): void {
    dropRunPayloads(file.runs.map((run) => run.id));
    const tables = file.tableBlockIds();
    if (tables.length > 0) this.#tablesDropped(tables);
  }

  fileVersion(fileId: string | undefined): number {
    return this.file(fileId).version;
  }

  flagsVersion(): number {
    return this.#flags;
  }

  // The console has to be settled before anything reads it synchronously — a test, or
  // a run being saved.
  flush(): void {
    if (this.#frame === null) return;
    this.#frame = null;
    this.#paint();
  }

  #touch(fileId: string, immediate = false): void {
    this.#dirty.add(fileId);
    if (immediate) {
      // A gesture is news now. Only the stream of a running script is worth holding back
      // to the frame.
      this.#frame = null;
      this.#paint();
      return;
    }
    if (this.#frame !== null) return;
    this.#frame = 1;
    this.schedule(() => {
      if (this.#frame === null) return;
      this.#frame = null;
      this.#paint();
    });
  }

  #paint(): void {
    if (this.#dirty.size === 0) return;
    const dirty = [...this.#dirty];
    this.#dirty.clear();
    for (const fileId of dirty) {
      const file = this.#files.get(fileId);
      if (file) file.version++;
      for (const listener of this.#listeners.get(fileId) ?? []) listener();
    }
  }

  #flagsChanged(): void {
    this.#flags++;
    for (const listener of this.#flagListeners) listener();
  }

  #maybeQuiet(fileId: string, runId: string): void {
    if (this.file(fileId).hasWorkInFlight(runId)) return;
    for (const listener of this.#quietListeners) listener(fileId, runId);
  }

  /**
   * Files are let go in the order they were last touched, and a file with a run still
   * going is never one of them: its calls are still arriving, and a console dropped
   * out from under them is a run that stops being recorded halfway and never settles.
   * Where every file is running there is nothing to let go of, and the map is over its
   * cap until one of them ends.
   */
  #evict(): void {
    if (this.#files.size <= MAX_FILES) return;
    for (const [fileId, file] of [...this.#files]) {
      if (this.#files.size <= MAX_FILES) return;
      if (file.running) continue;
      this.#files.delete(fileId);
      // A payload goes with the row that could select it, and an evicted file's rows
      // are as gone as a discarded one's.
      this.#release(file);
      if (this.#mru === fileId) this.#mru = null;
    }
  }
}

export const consoles = new Consoles();
