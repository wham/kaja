import { describe, expect, it } from "bun:test";
import type { RpcOptions, RpcTransport } from "@protobuf-ts/runtime-rpc";
import { UPSTREAM_TRAILER } from "./upstream";
import { createAppRef, Service } from "./apps";
import { Kaja, KajaHost, MethodCall } from "./kaja";
import { LogLevel } from "./server/api";
import { classifyFailure } from "./callFailure";
import { buildReflection } from "./protoReflection";
import { STOPPED_CODE, UNSUPPORTED_CODE } from "./streaming";

// The client asks where the page is served from when it builds its transport, which
// is the one thing about a browser these tests need to be in.
(globalThis as unknown as { window: unknown }).window = { location: { href: "http://localhost:41520/" } };

const { createClient } = await import("./client");

// What the transport was called with — the only question these tests ask of it.
const sent: { message: unknown; options: RpcOptions }[] = [];

// Set by the one test about a call that was refused; a call is answered otherwise.
let refuse: Error | undefined;
// What the server answered with beside the response, as a trailer block carries it.
let trailer: Record<string, string> = {};

// What a method that streams from the client would reach, to record that it never does.
const transport = {
  mergeOptions: (options?: Partial<RpcOptions>) => ({ ...options }) as RpcOptions,
  clientStreaming(_method: unknown, options: RpcOptions) {
    sent.push({ message: undefined, options });
    return { response: Promise.resolve({}), headers: Promise.resolve({}), trailers: Promise.resolve({}) };
  },
  unary(_method: unknown, message: unknown, options: RpcOptions) {
    sent.push({ message, options });
    if (refuse) {
      return { response: Promise.reject(refuse), headers: Promise.reject(refuse), trailers: Promise.reject(refuse) };
    }
    return {
      response: Promise.resolve({ repos: [] }),
      headers: Promise.resolve({ "content-type": "application/grpc-web+proto" }),
      trailers: Promise.resolve({
        // What the app exchanged with the API it carried the call to, in the one
        // envelope everything Kaja has to say about a call travels in.
        [UPSTREAM_TRAILER]: JSON.stringify({ responseHeaders: { "X-RateLimit-Remaining": "42" }, durationMs: 12 }),
        ...trailer,
      }),
    };
  },
} as unknown as RpcTransport;

const reflection = buildReflection([
  {
    path: "github.ts",
    editorText: "",
    messages: [
      { name: "ReposListForUserRequest", typeName: "github.ReposListForUserRequest", fields: [{ no: 1, name: "per_page", kind: "scalar", T: 5 }] },
      { name: "ReposListForUserResponse", typeName: "github.ReposListForUserResponse", fields: [] },
    ],
    enums: [],
    services: [
      {
        name: "Repos",
        typeName: "github.Repos",
        methods: [
          {
            name: "ListForUser",
            input: "ReposListForUserRequest",
            output: "ReposListForUserResponse",
            I: "github.ReposListForUserRequest",
            O: "github.ReposListForUserResponse",
          },
          {
            name: "Upload",
            input: "ReposListForUserRequest",
            output: "ReposListForUserResponse",
            I: "github.ReposListForUserRequest",
            O: "github.ReposListForUserResponse",
            clientStreaming: true,
          },
        ],
      },
    ],
    declarations: [],
  },
]);

const service: Service = {
  name: "Repos",
  packageName: "github",
  sourcePath: "github",
  typeName: "github.Repos",
  methods: [{ name: "ListForUser" }],
};

const app = {
  name: "github",
  app: {
    oneofKind: "grpc",
    grpc: { headers: { "X-Tenant": "acme", Authorization: "Bearer ${TOKEN}" } },
  },
};

function client(host = new KajaHost()) {
  sent.length = 0;
  refuse = undefined;
  trailer = {};
  const calls: MethodCall[] = [];
  const kaja: Kaja = host.run({
    onMethodCallUpdate: (methodCall) => void calls.push(methodCall),
    onAsk: () => Promise.reject(new Error("not asked")),
    onApprove: () => Promise.resolve("all" as const),
    onBlockUpdate: () => {},
    onLog: (_level: LogLevel, _message: string) => {},
  });
  const appRef = createAppRef(app as never);
  return { methods: createClient(service, reflection, appRef, transport).methodsFor(kaja), calls, kaja };
}

const meta = () => sent[0].options.meta as Record<string, string>;

describe("a call's headers", () => {
  it("sends the app's own where the call says nothing", async () => {
    const { methods } = client();
    await methods.ListForUser({ perPage: 25 });
    expect(meta()["X-Header-X-Tenant"]).toBe("acme");
    expect(meta()["X-Header-Authorization"]).toBe("Bearer ${TOKEN}");
  });

  it("lays the call's own over them, replacing by name whatever the case", async () => {
    const { methods } = client();
    await methods.ListForUser({}, { headers: { authorization: "Bearer other", "Idempotency-Key": "k1" } });
    expect(meta()["X-Header-authorization"]).toBe("Bearer other");
    expect(meta()["X-Header-Authorization"]).toBeUndefined();
    expect(meta()["X-Header-Idempotency-Key"]).toBe("k1");
    expect(meta()["X-Header-X-Tenant"]).toBe("acme");
  });

  it("names the app the call belongs to, which is the whole of where it is going", async () => {
    const { methods } = client();
    await methods.ListForUser({});
    expect(meta()["X-Header-X-Kaja-App"]).toBe("github");
  });

  it("shows the call's whole set as written, references intact", async () => {
    const { methods, calls } = client();
    await methods.ListForUser({}, { headers: { "Idempotency-Key": "k1" } });
    expect(calls[0].requestHeaders).toEqual({
      "X-Tenant": "acme",
      Authorization: "Bearer ${TOKEN}",
      "Idempotency-Key": "k1",
    });
  });

  it("refuses the reserved one where it is written, rather than sending it", () => {
    const { methods } = client();
    expect(() => methods.ListForUser({}, { headers: { "x-kaja-app": "somebody-else" } })).toThrow("X-Kaja-App");
    expect(sent).toHaveLength(0);
  });

  it("hands them back on a refusal, which is when they say why", async () => {
    const { methods } = client();
    refuse = Object.assign(new Error("unauthenticated"), {
      code: "UNAUTHENTICATED",
      meta: { "WWW-Authenticate": "Bearer" },
    });
    // A failed call is reported rather than thrown, so it is the response that is
    // missing — the headers it was refused with are there to be read.
    expect(await methods.ListForUser({}).withHeaders()).toEqual({
      response: undefined,
      headers: { "www-authenticate": "Bearer" },
    });
  });

  it("says which of the app's variables had nothing behind them when the call failed", async () => {
    const host = new KajaHost();
    host.missingVariables = new Map([["github", [{ name: "TOKEN", defined: true, apps: ["github"] }]]]);
    const { methods, calls } = client(host);
    refuse = Object.assign(new Error("unauthenticated"), { code: "UNAUTHENTICATED" });
    await methods.ListForUser({});
    expect(calls.at(-1)?.missingVariables?.map((variable) => variable.name)).toEqual(["TOKEN"]);
  });

  it("says nothing about them on a call that succeeded", async () => {
    const host = new KajaHost();
    host.missingVariables = new Map([["github", [{ name: "TOKEN", defined: true, apps: ["github"] }]]]);
    const { methods, calls } = client(host);
    await methods.ListForUser({});
    expect(calls.at(-1)?.missingVariables).toBeUndefined();
  });

  it("hands back the response with what the API answered with beside it", async () => {
    const { methods } = client();
    const { response, headers } = await methods.ListForUser({}).withHeaders();
    expect(response).toEqual({ repos: [] });
    expect(headers).toEqual({ "x-ratelimit-remaining": "42" });
  });
});

describe("a method that streams from the client", () => {
  const streaming: Service = { ...service, methods: [{ name: "Upload", clientStreaming: true }] };

  function streamingClient() {
    sent.length = 0;
    const calls: MethodCall[] = [];
    const kaja: Kaja = new KajaHost().run({
      onMethodCallUpdate: (methodCall) => void calls.push(methodCall),
      onAsk: () => Promise.reject(new Error("not asked")),
      onApprove: () => Promise.resolve("all" as const),
      onBlockUpdate: () => {},
      onLog: (_level: LogLevel, _message: string) => {},
    });
    const appRef = createAppRef(app as never);
    return { methods: createClient(streaming, reflection, appRef, transport).methodsFor(kaja), calls };
  }

  it("is refused with Kaja's own sentence, before any transport is asked", async () => {
    const { methods, calls } = streamingClient();

    expect(await methods.Upload({ chunk: "a" })).toBeUndefined();
    expect(sent).toHaveLength(0);
    expect(calls[0].error).toEqual({ message: "Client streaming is not supported by Kaja yet.", code: UNSUPPORTED_CODE });
    // Reported rather than thrown, like any other refused call, and read back as the
    // one kind no request can fix.
    expect(classifyFailure(calls[0].error).kind).toBe("UNSUPPORTED");
  });

  it("is still a row, because the script did make the call", async () => {
    const { methods, calls } = streamingClient();
    await methods.Upload({ chunk: "a" });
    expect(calls[0].method.name).toBe("Upload");
    expect(calls[0].input).toEqual({ chunk: "a" });
  });
});

describe("what a server said about a call", () => {
  it("reads a trailer as it was written rather than as it was escaped", async () => {
    const { methods, calls } = client();
    trailer = {
      "grpc-status-details-bin": '[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"RATE_LIMITED"}]',
      "x-label": "%C5%99ada%201",
    };
    await methods.ListForUser({});
    const headers = calls[calls.length - 1].responseHeaders ?? {};
    expect(headers["x-label"]).toBe("řada 1");
    expect(headers["grpc-status-details-bin"]).toContain("RATE_LIMITED");
  });
});

describe("a stopped run", () => {
  it("throws at the next call rather than making it, so a loop ends", async () => {
    const { methods, calls, kaja } = client();
    const stop = new AbortController();
    kaja._internal.abortSignal = stop.signal;
    await methods.ListForUser({});
    stop.abort();
    let thrown: unknown;
    await methods.ListForUser({}).then(undefined, (error: unknown) => (thrown = error));
    expect((thrown as Error).name).toBe("RunStoppedError");
    expect(sent).toHaveLength(1);
    expect(calls.filter((call) => call.error)).toHaveLength(0);
  });

  it("says the call in flight was stopped, not that the transport cancelled", async () => {
    const { methods, calls, kaja } = client();
    const stop = new AbortController();
    kaja._internal.abortSignal = stop.signal;
    refuse = Object.assign(new Error("aborted"), { code: "CANCELLED" });
    const call = methods.ListForUser({}).start();
    stop.abort();
    expect(await call).toBeUndefined();
    const failed = calls[calls.length - 1];
    expect(failed.error.code).toBe(STOPPED_CODE);
    expect(classifyFailure(failed.error).kind).toBe("TRANSPORT");
  });
});
