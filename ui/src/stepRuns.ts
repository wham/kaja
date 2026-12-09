import { callDurationMs } from "./kaja";
import { ConsoleItem, itemStatus, RunGroup } from "./runs";
import { Marks } from "./scriptSteps";

/**
 * A run read back onto the script's steps: what each one made, and how the passes of
 * each loop went. The run says which mark made an item, so this is a lookup rather
 * than a guess, and it holds only for a script with the shape the run was made on.
 */

/** The pass picked in each loop, by the loop's mark. A loop nothing picked shows them all. */
export type Picks = ReadonlyMap<number, number>;

export interface LoopPass {
  pass: number;
  calls: number;
  failed: boolean;
  running: boolean;
  durationMs: number;
}

export interface LoopRun {
  // Every pass the strip draws, in order, the ones nothing happened in included.
  passes: LoopPass[];
  failed: number;
}

interface Index {
  seen: number;
  byMark: Map<number, ConsoleItem[]>;
}

// A run only ever grows at the end and an item never changes its mark, so the index is
// extended rather than rebuilt.
const indexes = new WeakMap<RunGroup, Index>();

function indexOf(group: RunGroup): Map<number, ConsoleItem[]> {
  let index = indexes.get(group);
  if (index === undefined || index.seen > group.items.length) {
    index = { seen: 0, byMark: new Map() };
    indexes.set(group, index);
  }
  for (; index.seen < group.items.length; index.seen++) {
    const item = group.items[index.seen];
    if (item.at === undefined) continue;
    const held = index.byMark.get(item.at.mark);
    if (held) held.push(item);
    else index.byMark.set(item.at.mark, [item]);
  }
  return index.byMark;
}

/** Whether the run was made on a script that still has these steps. */
export function readsOnto(group: RunGroup | undefined, marks: Marks | undefined): group is RunGroup {
  return group !== undefined && marks !== undefined && marks.list.length > 0 && group.run.steps?.shape === marks.shape;
}

/** What a step made in the run, in the order it happened, in the passes that are picked. */
export function stepItems(group: RunGroup, marks: Marks, mark: number, picks: Picks): ConsoleItem[] {
  const items = indexOf(group).get(mark) ?? [];
  const loops = marks.list[mark]?.loops ?? [];
  if (!loops.some((loop) => picks.has(loop))) return items;
  return items.filter((item) => loops.every((loop, depth) => !picks.has(loop) || item.at?.passes?.[depth] === picks.get(loop)));
}

/**
 * The passes of a loop. A loop inside one whose pass is picked shows the passes it made
 * during that one, which are the ones between the first and the last that did anything:
 * the run counts a loop's passes from its start, not from the pass around it.
 */
export function loopRun(group: RunGroup, marks: Marks, loop: number, picks: Picks): LoopRun {
  const byMark = indexOf(group);
  const around = marks.list[loop]?.loops ?? [];
  const within = around.some((outer) => picks.has(outer));
  const seen = new Map<number, LoopPass>();
  marks.list.forEach((mark, index) => {
    const depth = mark.loops.indexOf(loop);
    if (depth === -1) return;
    for (const item of byMark.get(index) ?? []) {
      const passes = item.at?.passes;
      if (passes === undefined) continue;
      if (!around.every((outer, at) => !picks.has(outer) || passes[at] === picks.get(outer))) continue;
      const number = passes[depth];
      let pass = seen.get(number);
      if (pass === undefined) seen.set(number, (pass = { pass: number, calls: 0, failed: false, running: false, durationMs: 0 }));
      const status = itemStatus(item);
      if (status === "error") pass.failed = true;
      if (status === "pending" || status === "streaming") pass.running = true;
      if (item.call) {
        pass.calls++;
        pass.durationMs += callDurationMs(item.call) ?? 0;
      }
    }
  });

  const numbers = [...seen.keys()];
  const first = within ? Math.min(...numbers) : 1;
  const last = within ? Math.max(...numbers) : Math.max(group.run.steps?.passes[loop] ?? 0, ...numbers);
  const passes: LoopPass[] = [];
  if (numbers.length > 0 || !within) {
    for (let pass = first; pass <= last; pass++) passes.push(seen.get(pass) ?? { pass, calls: 0, failed: false, running: false, durationMs: 0 });
  }
  return { passes, failed: passes.filter((pass) => pass.failed).length };
}

/** A strip has room for so many ticks, so a longer loop is drawn as runs of passes. */
export function tickPasses(passes: LoopPass[], limit: number): LoopPass[][] {
  if (passes.length <= limit) return passes.map((pass) => [pass]);
  const size = Math.ceil(passes.length / limit);
  const ticks: LoopPass[][] = [];
  for (let at = 0; at < passes.length; at += size) ticks.push(passes.slice(at, at + size));
  return ticks;
}

/** The value a request sent under a key, where it is something a chip can say. */
export function sentValue(input: unknown, key: string): string | undefined {
  let value: unknown = input;
  for (const part of key.split(".")) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as { [key: string]: unknown })[part];
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  return undefined;
}

/** The item a step is opened on: a failure first, since that is what was clicked for. */
export function leadItem(items: ConsoleItem[]): ConsoleItem | undefined {
  return items.find((item) => itemStatus(item) === "error") ?? items[items.length - 1];
}
