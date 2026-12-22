import { describe, expect, it } from "bun:test";
import { ApproveBlock, Block } from "./blocks";
import { ApprovalRejectedError, ApproveDecision, Call, Kaja } from "./kaja";

// A Kaja whose canvas is a map, and whose approvals are decided by the test. The
// asks are counted, because "how many times was I asked" is the whole of what a
// standing approval changes.
function held(decide: (call: ApproveBlock) => Promise<ApproveDecision>) {
  const blocks = new Map<string, Block>();
  const asked: string[] = [];
  const kaja = new Kaja({
    onMethodCallUpdate: () => {},
    onAsk: () => Promise.reject(new Error("not asked")),
    onApprove: (call) => {
      asked.push(call.method);
      return decide(call);
    },
    onBlockUpdate: (blockId, block) => void blocks.set(blockId, block),
    onLog: () => {},
  });
  const approvals = (): ApproveBlock[] => [...blocks.values()].filter((block): block is ApproveBlock => block.kind === "approve");
  const only = (): ApproveBlock => {
    const block = approvals()[0];
    if (!block) throw new Error("nothing was held for approval");
    return block;
  };
  return { kaja, only, approvals, asked };
}

function stub(method = "Shows.CreateShow"): { call: Call<string>; sends: number } {
  const state = { sends: 0 };
  const call = new Call(method, { title: "Vera Lune" }, async () => {
    state.sends++;
    return "show-1";
  });
  return {
    call,
    get sends() {
      return state.sends;
    },
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("kaja.approve", () => {
  it("holds the call until it is approved, then sends it and hands back the response", async () => {
    const { kaja, only } = held(async () => "approved");
    const stubbed = stub();

    const response = await kaja.approve(stubbed.call);

    expect(response).toBe("show-1");
    expect(stubbed.sends).toBe(1);
    expect(only()).toEqual({ kind: "approve", method: "Shows.CreateShow", request: '{\n  "title": "Vera Lune"\n}', decision: "approved" });
  });

  it("states what the call would send, asked for before the question is drawn", async () => {
    const { kaja, only } = held(async () => "approved");
    const preview = { line: "POST https://api.example.com/shows", headers: { Authorization: "Bearer ${TOKEN}" } };
    const call = new Call(
      "Shows.CreateShow",
      { title: "Vera Lune" },
      async () => "show-1",
      undefined,
      async () => preview,
    );

    await kaja.approve(call);

    expect(only().preview).toEqual(preview);
    expect(only().request).toBe('{\n  "title": "Vera Lune"\n}');
  });

  it("holds the call all the same when nothing can say what it would send", async () => {
    const { kaja, only } = held(async () => "approved");
    const call = new Call(
      "Shows.CreateShow",
      {},
      async () => "show-1",
      undefined,
      async () => {
        throw new Error("the door is shut");
      },
    );

    expect(await kaja.approve(call)).toBe("show-1");
    expect(only().preview).toBeUndefined();
  });

  it("never sends the call when it is not approved", async () => {
    const { kaja, only } = held(async () => {
      throw new ApprovalRejectedError();
    });
    const stubbed = stub();

    await expect(kaja.approve(stubbed.call)).rejects.toBeInstanceOf(ApprovalRejectedError);
    // The tick that would have started an unclaimed call has been and gone.
    await tick();
    expect(stubbed.sends).toBe(0);
    expect(only().decision).toBe("rejected");
  });

  it("holds the call for as long as the question is on screen", async () => {
    let decide = () => {};
    const { kaja } = held(() => new Promise<ApproveDecision>((resolve) => (decide = () => resolve("approved"))));
    const stubbed = stub();

    const approving = kaja.approve(stubbed.call);
    // Several ticks with the question unanswered. A call that was only first in
    // line rather than claimed would have gone out in the first of them.
    await tick();
    await tick();
    expect(stubbed.sends).toBe(0);

    decide();
    await approving;
    expect(stubbed.sends).toBe(1);
  });

  it("draws the call before it asks, so the canvas parks on it", async () => {
    let drawn: ApproveBlock | undefined;
    const { kaja, only } = held(async (call) => {
      drawn = only();
      expect(call.method).toBe("Shows.CreateShow");
      expect(call.request).toContain("Vera Lune");
      return "approved";
    });

    await kaja.approve(stub().call);

    expect(drawn).toEqual({ kind: "approve", method: "Shows.CreateShow", request: '{\n  "title": "Vera Lune"\n}' });
  });

  it("refuses a call that has already gone out, which nothing could take back", async () => {
    const { kaja } = held(async () => "approved");
    const stubbed = stub();
    await tick();

    await expect(kaja.approve(stubbed.call)).rejects.toThrow(/already been sent/);
    expect(stubbed.sends).toBe(1);
  });
});

describe("kaja.approve — approve all", () => {
  it("asks once, then sends every later call to the same method", async () => {
    const { kaja, asked } = held(async () => "all");

    const first = stub();
    expect(await kaja.approve(first.call)).toBe("show-1");
    const second = stub();
    expect(await kaja.approve(second.call)).toBe("show-1");

    expect(first.sends).toBe(1);
    expect(second.sends).toBe(1);
    expect(asked).toEqual(["Shows.CreateShow"]);
  });

  it("draws nothing for the calls that ride on it — they are cards and rows already", async () => {
    const { kaja, approvals } = held(async () => "all");

    await kaja.approve(stub().call);
    await kaja.approve(stub().call);

    expect(approvals()).toEqual([
      { kind: "approve", method: "Shows.CreateShow", request: '{\n  "title": "Vera Lune"\n}', decision: "approved", standing: true },
    ]);
  });

  it("does not reach another method", async () => {
    const { kaja, asked } = held(async () => "all");

    await kaja.approve(stub("Shows.CreateShow").call);
    await kaja.approve(stub("Shows.DeleteShow").call);
    await kaja.approve(stub("Shows.CreateShow").call);

    expect(asked).toEqual(["Shows.CreateShow", "Shows.DeleteShow"]);
  });

  it("covers the run it was given in and no further", async () => {
    const { kaja, asked } = held(async () => "all");

    await kaja.approve(stub().call);
    // What runScript does at the top of every run: the guard is back the next time
    // Run is pressed.
    kaja._internal.approvedMethods.clear();
    await kaja.approve(stub().call);

    expect(asked).toEqual(["Shows.CreateShow", "Shows.CreateShow"]);
  });

  it("sends a standing call at once and only once", async () => {
    const { kaja } = held(async () => "all");
    await kaja.approve(stub().call);

    const stubbed = stub();
    const approving = kaja.approve(stubbed.call);
    // Nothing is waited on, so the call goes out in the turn it was written in —
    // which is what "let it run" asked for. It is still claimed, so the tick that
    // starts an unclaimed call has nothing left to start.
    expect(stubbed.sends).toBe(1);

    await approving;
    await tick();
    expect(stubbed.sends).toBe(1);
  });
});

// A call as the client makes one: held by the run before it is sent.
function made(kaja: Kaja, method: string, writes = true): { call: Call<string>; sends: number } {
  const state = { sends: 0 };
  const call = new Call(method, { title: "Vera Lune" }, async (at, cleared) => {
    if (!cleared) await kaja._hold(method, { title: "Vera Lune" }, at, writes);
    state.sends++;
    return "show-1";
  });
  return {
    call,
    get sends() {
      return state.sends;
    },
  };
}

describe("a run stepping through", () => {
  it("leaves a call alone unless the run is stepping", async () => {
    const { kaja, asked } = held(async () => "approved");
    expect(await made(kaja, "Shows.CreateShow").call).toBe("show-1");
    expect(asked).toEqual([]);
  });

  it("holds a call the script only made, as a step and not as something drawn", async () => {
    const { kaja, only, asked } = held(async () => "approved");
    kaja._stepThrough();

    const stubbed = made(kaja, "Shows.CreateShow");
    expect(await stubbed.call).toBe("show-1");

    expect(asked).toEqual(["Shows.CreateShow"]);
    expect(stubbed.sends).toBe(1);
    expect(only()).toEqual({ kind: "approve", method: "Shows.CreateShow", request: '{\n  "title": "Vera Lune"\n}', step: true, decision: "approved" });
  });

  it("holds calls made at once one at a time", async () => {
    const waiting: (() => void)[] = [];
    const { kaja, asked } = held(() => new Promise((resolve) => waiting.push(() => resolve("approved"))));
    kaja._stepThrough();

    const both = Promise.all([made(kaja, "Shows.Get").call, made(kaja, "Shows.List").call]);
    await tick();
    expect(asked).toEqual(["Shows.Get"]);
    waiting[0]();
    await tick();
    expect(asked).toEqual(["Shows.Get", "Shows.List"]);
    waiting[1]();
    await both;
  });

  it("sends the rest without asking once told to", async () => {
    const { kaja, asked } = held(async () => "rest");
    kaja._stepThrough();

    await made(kaja, "Shows.Get").call;
    await made(kaja, "Shows.CreateShow").call;
    expect(asked).toEqual(["Shows.Get"]);
  });

  it("stops only at writes once told to", async () => {
    const { kaja, asked } = held(async () => "writes");
    kaja._stepThrough();

    await made(kaja, "Shows.Get", false).call;
    await made(kaja, "Shows.List", false).call;
    await made(kaja, "Shows.CreateShow").call;
    expect(asked).toEqual(["Shows.Get", "Shows.CreateShow"]);
  });

  it("does not ask twice about a call the script holds for approval itself", async () => {
    const { kaja, asked } = held(async () => "approved");
    kaja._stepThrough();

    const stubbed = made(kaja, "Shows.CreateShow");
    await kaja.approve(stubbed.call);
    expect(asked).toEqual(["Shows.CreateShow"]);
    expect(stubbed.sends).toBe(1);
  });

  it("never sends a call it was stopped at, awaited or not", async () => {
    const { kaja, only } = held(async () => {
      throw new ApprovalRejectedError();
    });
    kaja._stepThrough();

    const bare = made(kaja, "Shows.CreateShow");
    await tick();
    expect(bare.sends).toBe(0);
    expect(only().decision).toBe("rejected");
  });

  it("stops holding when the run is over", async () => {
    const { kaja, asked } = held(async () => "approved");
    kaja._stepThrough();
    kaja._endStepping();

    await made(kaja, "Shows.List").call;
    expect(asked).toEqual([]);
  });
});
