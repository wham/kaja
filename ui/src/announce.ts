import { pluralCount } from "./plural";

let message = "";
const listeners = new Set<() => void>();

function say(next: string): void {
  message = next;
  for (const listener of listeners) listener();
}

/** Says something to a screen reader and draws nothing. */
export function announce(text: string): void {
  // Emptied first: a live region set to the sentence it already holds stays silent.
  say("");
  setTimeout(() => say(text), 50);
}

export function subscribeAnnouncement(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAnnouncement(): string {
  return message;
}

interface Outcome {
  title: string;
  stopped: boolean;
  scriptFailed: boolean;
  calls: number;
  failures: number;
}

export function runAnnouncement({ title, stopped, scriptFailed, calls, failures }: Outcome): string {
  if (stopped) return `${title} stopped`;
  if (scriptFailed) return `${title} failed`;
  if (failures > 0) return `${title} finished, ${failures} of ${pluralCount(calls, "call")} failed`;
  return `${title} finished`;
}
