import type { StreamFeed } from "./kaja";

/**
 * One streaming call's messages, kept from the first so a loop that starts late misses
 * none, with the signal that lets go of it.
 */
export class MessageFeed implements StreamFeed<any> {
  messages: any[] = [];
  done = false;
  #controller = new AbortController();
  #waiting: (() => void)[] = [];
  #unfollow?: () => void;

  /** The signal the call is sent with, which the run's own Stop also reaches. */
  follow(run: AbortSignal | undefined): AbortSignal {
    if (run) {
      const stop = () => this.#controller.abort();
      if (run.aborted) stop();
      else run.addEventListener("abort", stop);
      this.#unfollow = () => run.removeEventListener("abort", stop);
    }
    return this.#controller.signal;
  }

  get cancelled(): boolean {
    return this.#controller.signal.aborted;
  }

  push(message: any): void {
    this.messages.push(message);
    this.#wake();
  }

  end(): void {
    this.done = true;
    this.#unfollow?.();
    this.#wake();
  }

  next(): Promise<void> {
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  cancel(): void {
    if (!this.done) this.#controller.abort();
  }

  #wake(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const resolve of waiting) resolve();
  }
}
