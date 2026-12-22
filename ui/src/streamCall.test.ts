import { expect, test } from "bun:test";
import type { RpcOptions, RpcTransport } from "@protobuf-ts/runtime-rpc";
import { createAppRef } from "./apps";
import { loadApp } from "./appLoader";
import { Kaja, KajaHost, MethodCall } from "./kaja";
import { MessageFeed } from "./messageFeed";
import { callStatus } from "./runs";
import { UPSTREAM_TRAILER } from "./upstream";

(globalThis as any).window = { location: { href: "http://localhost/" } };
const { createClient } = await import("./client");

// A stream that sends `count` messages and then, unless it `ends`, waits to be let go of.
function transportSending(count: number, ends: boolean, headers: Record<string, string>) {
  const seen: { abort?: AbortSignal } = {};
  const transport = {
    mergeOptions: (options?: Partial<RpcOptions>) => ({ ...options }) as RpcOptions,
    serverStreaming(_method: unknown, _input: unknown, options: RpcOptions) {
      seen.abort = options.abort;
      async function* responses() {
        for (let n = 1; n <= count; n++) yield { n };
        if (!ends) await new Promise((_, reject) => options.abort!.addEventListener("abort", () => reject(new Error("aborted"))));
      }
      return { responses: responses(), headers: Promise.resolve(headers), trailers: Promise.resolve({}) };
    },
  } as unknown as RpcTransport;
  return { transport, seen };
}

async function ticks(count: number, ends: boolean, stop?: AbortSignal, headers: Record<string, string> = {}) {
  const configuration = { name: "demo", app: { oneofKind: "graphql", graphql: {} } } as any;
  const message = (name: string) => ({ name, typeName: `demo.${name}`, fields: [{ no: 1, name: "n", kind: "scalar", T: 5 }] });
  const modules = [
    {
      path: "demo.ts",
      editorText: "",
      messages: [message("TickRequest"), message("Tick")],
      enums: [],
      services: [
        {
          name: "Clock",
          typeName: "demo.Clock",
          methods: [{ name: "Tick", input: "TickRequest", output: "Tick", I: "demo.TickRequest", O: "demo.Tick", serverStreaming: true }],
        },
      ],
      declarations: [],
    },
  ] as any;
  const app = await loadApp({ version: 2, modules }, configuration);
  const { buildReflection } = await import("./protoReflection");
  const { transport, seen } = transportSending(count, ends, headers);
  const calls: MethodCall[] = [];
  const kaja: Kaja = new KajaHost().run({
    onMethodCallUpdate: (call) => void (calls.includes(call) || calls.push(call)),
    onAsk: () => Promise.reject(new Error("not asked")),
    onApprove: () => Promise.resolve("all" as const),
    onBlockUpdate: () => {},
    onLog: () => {},
  });
  kaja._internal.abortSignal = stop;
  const client = createClient(app.services[0], buildReflection(modules), createAppRef(configuration), transport);
  return { tick: () => client.methodsFor(kaja).Tick({}) as any, calls, seen };
}

test("a loop reads every message of a stream that ends", async () => {
  const { tick, calls } = await ticks(3, true);
  const read: number[] = [];
  for await (const message of tick()) read.push(message.n);
  expect(read).toEqual([1, 2, 3]);
  expect(callStatus(calls[0])).toBe("success");
});

test("awaiting a stream hands back its last message", async () => {
  const { tick } = await ticks(3, true);
  expect(await tick()).toEqual({ n: 3 });
});

test("leaving the loop ends the call upstream and is not a failure", async () => {
  const { tick, calls, seen } = await ticks(2, false);
  for await (const message of tick()) if (message.n === 2) break;
  await Bun.sleep(0);
  expect(seen.abort!.aborted).toBe(true);
  expect(calls[0].error).toBeUndefined();
  expect(callStatus(calls[0])).toBe("success");
});

test("Stop ends the loop and the call, which did not fail", async () => {
  const controller = new AbortController();
  const { tick, calls } = await ticks(1, false, controller.signal);
  const read: number[] = [];
  for await (const message of tick()) {
    read.push(message.n);
    setTimeout(() => controller.abort(), 0);
  }
  expect(read).toEqual([1]);
  expect(calls[0].error).toBeUndefined();
  expect(calls[0].streamComplete).toBe(true);
});

test("a feed lets go of nothing once the stream is over", () => {
  const feed = new MessageFeed();
  feed.end();
  feed.cancel();
  expect(feed.cancelled).toBe(false);
});

test("a stream that is let go of keeps the exchange it opened with", async () => {
  const opening = {
    request: "GET wss://example.com/graphql",
    status: 101,
    statusText: "Switching Protocols",
    requestHeaders: { Authorization: "Bearer ${TOKEN}" },
    responseHeaders: { Upgrade: "websocket" },
  };
  const { tick, calls } = await ticks(1, false, undefined, { [UPSTREAM_TRAILER]: encodeURIComponent(JSON.stringify(opening)) });
  for await (const _ of tick()) {
    expect(calls[0].requestLine).toBe(opening.request);
    await new Promise((resolve) => setTimeout(resolve));
    break;
  }
  await new Promise((resolve) => setTimeout(resolve));
  expect(callStatus(calls[0])).toBe("success");
  expect(calls[0].responseStatus).toBe(101);
  expect(calls[0].upstreamRequestHeaders).toEqual(opening.requestHeaders);
  expect(calls[0].upstreamResponseHeaders).toEqual(opening.responseHeaders);
  expect(calls[0].upstreamDurationMs).toBeUndefined();
  expect(calls[0].durationMs).toBeDefined();
});
