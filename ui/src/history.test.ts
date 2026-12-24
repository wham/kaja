import { describe, expect, it } from "bun:test";
import { createDraft, markRun } from "./drafts";
import { beenTo, EMPTY_HISTORY, follow, forget, History, isNavigation, leave, Place, placeKey, placeOf, reachable, step, viewAt } from "./history";
import { showDraft, showVariables, startView, View } from "./views";

const NOW = 1_700_000_000_000;
const start: Place = { type: "start" };
const variables: Place = { type: "variables" };
const mcp: Place = { type: "mcp" };
const file = (path: string): Place => ({ type: "script", script: { path, name: path.split("/").pop()!, folder: "" } });
const everything = () => true;

function visited(...places: Place[]): History {
  return places.reduce((history, place) => leave(history, { place }), EMPTY_HISTORY);
}

describe("placeOf", () => {
  const listCode = `import { Repos } from "github";\n\nRepos.List({});\n`;

  it("reads an untouched draft as the call it holds", () => {
    const draft = createDraft(listCode, "github", NOW);
    const [view] = showDraft([], draft);
    expect(placeOf(view, [draft])).toEqual({ type: "call", code: listCode, originAppName: "github", name: "List" });
  });

  it("reads a draft that was run as the draft", () => {
    const draft = markRun(createDraft(listCode, "github", NOW), listCode, NOW);
    const [view] = showDraft([], draft);
    expect(placeOf(view, [draft])).toEqual({ type: "draft", draftId: draft.id });
  });

  it("reads an agent's draft as the draft, since nothing takes it over", () => {
    const draft = { ...createDraft(listCode, "github", NOW), agentName: "claude" };
    const [view] = showDraft([], draft);
    expect(placeOf(view, [draft]).type).toBe("draft");
  });

  it("finds the view a place is shown in", () => {
    const views: View[] = showVariables([startView()]);
    expect(viewAt(views, [], variables)?.type).toBe("variables");
    expect(viewAt(views, [], mcp)).toBeUndefined();
  });
});

describe("isNavigation", () => {
  const call = (code: string): Place => ({ type: "call", code, name: "Call" });

  it("is a change of view", () => {
    expect(isNavigation(start, "start-1", variables, "variables-2")).toBe(true);
  });

  it("is not a draft being edited where it stands", () => {
    expect(isNavigation(call("a"), "draft-1", { type: "draft", draftId: "d" }, "draft-1")).toBe(false);
  });

  it("is not a file being renamed", () => {
    expect(isNavigation(file("/a.ts"), "script-1", file("/b.ts"), "script-1")).toBe(false);
  });

  it("is a call picked over an untouched draft", () => {
    expect(isNavigation(call("a"), "draft-1", call("b"), "draft-1")).toBe(true);
  });
});

describe("step", () => {
  it("goes back to the place left last and can come forward again", () => {
    const history = visited(start, variables);
    const back = step(history, { place: mcp }, "back", everything)!;
    expect(back.to.place).toEqual(variables);
    const forward = step(back.history, back.to, "forward", everything)!;
    expect(forward.to.place).toEqual(mcp);
    expect(forward.history).toEqual(history);
  });

  it("has nowhere to go at either end", () => {
    expect(step(EMPTY_HISTORY, { place: start }, "back", everything)).toBeUndefined();
    expect(step(visited(start), { place: variables }, "forward", everything)).toBeUndefined();
  });

  it("passes over a place that is gone", () => {
    const history = visited(start, file("/gone.ts"));
    const back = step(history, { place: variables }, "back", (place) => placeKey(place) !== "script:/gone.ts")!;
    expect(back.to.place).toEqual(start);
    expect(back.history.back).toEqual([]);
  });

  it("carries the screen a place was left at", () => {
    const history = leave(EMPTY_HISTORY, { place: file("/a.ts"), fullScreen: true });
    expect(step(history, { place: file("/b.ts") }, "back", everything)!.to.fullScreen).toBe(true);
  });
});

describe("leave", () => {
  it("drops what was ahead", () => {
    const back = step(visited(start, variables), { place: mcp }, "back", everything)!;
    expect(leave(back.history, back.to).forward).toEqual([]);
  });

  it("keeps a bounded number of stops", () => {
    let history = EMPTY_HISTORY;
    for (let index = 0; index < 80; index++) history = leave(history, { place: file(`/${index}.ts`) });
    expect(history.back.length).toBe(50);
    expect(history.back[49].place).toEqual(file("/79.ts"));
  });
});

describe("reachable", () => {
  it("never offers the place the window is on", () => {
    expect(reachable(visited(start, variables), variables, everything).back.map((stop) => stop.place)).toEqual([start]);
  });

  it("makes one stop of two that became neighbours", () => {
    const history = visited(start, file("/gone.ts"), start);
    const back = reachable(history, variables, (place) => place.type !== "script").back;
    expect(back.map((stop) => stop.place)).toEqual([start]);
  });
});

describe("follow and forget", () => {
  it("follows a rename", () => {
    const history = follow(visited(file("/a.ts"), variables), (place) => (placeKey(place) === "script:/a.ts" ? file("/b.ts") : place));
    expect(history.back.map((stop) => placeKey(stop.place))).toEqual(["script:/b.ts", "variables"]);
  });

  it("forgets a place it could not open", () => {
    expect(forget(visited(file("/a.ts"), variables), file("/a.ts")).back.map((stop) => stop.place)).toEqual([variables]);
  });
});

describe("beenTo", () => {
  it("lists each place once, the last one left first", () => {
    const history = visited(start, variables, start, mcp);
    expect(beenTo(history, file("/a.ts"), everything)).toEqual([mcp, start, variables]);
  });
});
