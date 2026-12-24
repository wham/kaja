import { Script } from "./apps";
import { Draft, isAgentDraft, isUntouched } from "./drafts";
import { draftTitleText } from "./draftTitle";
import type { View } from "./views";

/**
 * Where Back and Forward go. The views are a cache in most-recently-visited order and
 * forget what they evict, so this is kept beside them: the places the window showed, in
 * the order it showed them.
 *
 * A place is an address rather than a view, because a view's id does not outlive its
 * eviction. An untouched draft is the call it holds and not the draft: the next call
 * picked takes the draft over, so the draft's id would lead to whatever was picked last.
 */
export type Place =
  | { type: "start" | "variables" | "mcp" | "shortcuts" }
  | { type: "draft"; draftId: string }
  | { type: "call"; code: string; originAppName?: string; name: string }
  | { type: "script"; script: Script }
  | { type: "app"; appName: string; appType: string }
  // A form or a definition, which is somewhere to go back to only while it is mounted.
  | { type: "view"; viewId: string };

export interface Stop {
  place: Place;
  fullScreen?: boolean;
}

// Oldest first in both, so the next one either way is the last.
export interface History {
  back: Stop[];
  forward: Stop[];
}

export const EMPTY_HISTORY: History = { back: [], forward: [] };

const LIMIT = 50;

// Spelled as the finder spells a destination it lists, so one place is one row there.
export function placeKey(place: Place): string {
  switch (place.type) {
    case "draft":
      return `draft:${place.draftId}`;
    case "call":
      return `call:${place.originAppName ?? ""}:${place.code}`;
    case "script":
      return `script:${place.script.path}`;
    case "app":
      return `app:${place.appName}`;
    case "view":
      return `view:${place.viewId}`;
    default:
      return place.type;
  }
}

export function placeOf(view: View, drafts: Draft[]): Place {
  switch (view.type) {
    case "draft": {
      const draft = drafts.find((candidate) => candidate.id === view.draftId);
      if (draft && !isAgentDraft(draft) && isUntouched(draft)) {
        return { type: "call", code: draft.generatedCode, originAppName: draft.originAppName, name: draftTitleText(draft.title) };
      }
      return { type: "draft", draftId: view.draftId };
    }
    case "script":
      return { type: "script", script: view.script };
    case "app":
      return { type: "app", appName: view.appName, appType: view.appType };
    case "definition":
    case "appForm":
      return { type: "view", viewId: view.id };
    default:
      return { type: view.type };
  }
}

export function viewAt(views: View[], drafts: Draft[], place: Place): View | undefined {
  const key = placeKey(place);
  return views.find((view) => placeKey(placeOf(view, drafts)) === key);
}

/**
 * Whether moving from one stop to the next was somebody going somewhere. A view that
 * stays put while its place changes is a draft being edited or a file being renamed,
 * with one exception: a call picked over an untouched draft replaces what was there.
 */
export function isNavigation(from: Place, fromViewId: string, to: Place, toViewId: string): boolean {
  if (placeKey(from) === placeKey(to)) return false;
  if (fromViewId !== toViewId) return true;
  return from.type === "call" && to.type === "call";
}

export function leave(history: History, from: Stop): History {
  return { back: [...history.back, from].slice(-LIMIT), forward: [] };
}

function settle(stops: Stop[], current: Place, exists: (place: Place) => boolean): Stop[] {
  const settled: Stop[] = [];
  for (const stop of stops) {
    if (!exists(stop.place)) continue;
    const last = settled[settled.length - 1];
    if (last && placeKey(last.place) === placeKey(stop.place)) continue;
    settled.push(stop);
  }
  const here = placeKey(current);
  while (settled.length > 0 && placeKey(settled[settled.length - 1].place) === here) settled.pop();
  return settled;
}

/**
 * The history as it can be walked now. Nothing is taken out of it when a draft is
 * discarded or a file deleted: what is gone is passed over when it is read, so every
 * way a place can go away is covered without each of them having to say so.
 */
export function reachable(history: History, current: Place, exists: (place: Place) => boolean): History {
  return { back: settle(history.back, current, exists), forward: settle(history.forward, current, exists) };
}

export function step(
  history: History,
  current: Stop,
  direction: "back" | "forward",
  exists: (place: Place) => boolean,
): { history: History; to: Stop } | undefined {
  const { back, forward } = reachable(history, current.place, exists);
  const from = direction === "back" ? back : forward;
  const to = from[from.length - 1];
  if (!to) return undefined;
  const rest = from.slice(0, -1);
  return direction === "back" ? { history: { back: rest, forward: [...forward, current] }, to } : { history: { back: [...back, current], forward: rest }, to };
}

// A rename or a draft saved as a file: the place is the same one under another address.
export function follow(history: History, rewrite: (place: Place) => Place): History {
  const moved = (stops: Stop[]) => stops.map((stop) => ({ ...stop, place: rewrite(stop.place) }));
  return { back: moved(history.back), forward: moved(history.forward) };
}

export function forget(history: History, place: Place): History {
  const key = placeKey(place);
  const kept = (stops: Stop[]) => stops.filter((stop) => placeKey(stop.place) !== key);
  return { back: kept(history.back), forward: kept(history.forward) };
}

// Where you have been, most recent first and each place once.
export function beenTo(history: History, current: Place, exists: (place: Place) => boolean): Place[] {
  const seen = new Set([placeKey(current)]);
  const places: Place[] = [];
  for (const stop of [...reachable(history, current, exists).back].reverse()) {
    const key = placeKey(stop.place);
    if (seen.has(key)) continue;
    seen.add(key);
    places.push(stop.place);
  }
  return places;
}
