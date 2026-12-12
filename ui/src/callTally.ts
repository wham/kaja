import { callLabel } from "./kaja";
import { ConsoleItem } from "./runs";

/**
 * The run's calls, counted as they happen: how many, how many failed, and which
 * methods most of them were. Kept as the run goes because a perf test's twenty
 * thousand calls are not re-walked per repaint.
 */
export class CallTally {
  #failed = new Set<string>();
  #seen = new Set<string>();
  #methods = new Map<string, number>();

  get calls(): number {
    return this.#seen.size;
  }

  get failures(): number {
    return this.#failed.size;
  }

  // `add` is idempotent for the same item: the second arrival is what it failed with
  // and how long it took, not another call.
  add(item: ConsoleItem): void {
    const call = item.call;
    if (call === undefined) return;

    if (!this.#seen.has(item.id)) {
      this.#seen.add(item.id);
      const method = callLabel(call);
      this.#methods.set(method, (this.#methods.get(method) ?? 0) + 1);
    }
    if (call.error !== undefined) this.#failed.add(item.id);
  }

  /**
   * The two methods the run called most — the one thing that says what two hundred
   * identical rows were actually doing. A method called once is named without a
   * count, since `×1` is noise.
   */
  get methodLabel(): string | undefined {
    if (this.#methods.size === 0) return undefined;
    return [...this.#methods]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([method, count]) => (count > 1 ? `${method} ×${count}` : method))
      .join(" · ");
  }
}
