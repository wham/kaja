// What stands between the agent, Kaja and the stand-in user during one run: a proxy in
// front of Kaja's MCP server that records every tool call, and the endpoints the
// XCUITest polls. Recording here rather than reading the agent's transcript keeps the
// grading the same whichever agent is driving.

export interface ToolCall {
  at: number;
  tool: string;
  arguments: Record<string, unknown>;
  durationMs: number;
  isError: boolean;
  text: string;
  structured?: Record<string, unknown>;
  screenshot?: string;
}

export interface Harness {
  url: string;
  calls: ToolCall[];
  events: { at: number; name: string }[];
  screenshots: string[];
  ready: Promise<void>;
  shoot(name: string): Promise<string | undefined>;
  finish(): void;
  stop(): void;
}

// A tool whose result changes what the window shows.
const photographed = new Set(["run_script", "add_app", "write_script", "create_script"]);

export function startHarness(options: { upstream: string; screensDir: string; form: Record<string, string>; choose: string[]; startedAt: number }): Harness {
  const { upstream, screensDir, form, choose, startedAt } = options;
  const calls: ToolCall[] = [];
  const events: { at: number; name: string }[] = [];
  const screenshots: string[] = [];
  const wanted: string[] = [];
  const waiting = new Map<string, (file: string | undefined) => void>();
  let done = false;
  let standInSeen = false;
  let sequence = 0;
  let markReady = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  const elapsed = () => Date.now() - startedAt;

  function shoot(label: string): Promise<string | undefined> {
    if (!standInSeen || done) {
      return Promise.resolve(undefined);
    }
    const name = `${String(++sequence).padStart(2, "0")}-${label}`;
    wanted.push(name);
    return new Promise((resolve) => {
      waiting.set(name, resolve);
      setTimeout(() => {
        if (waiting.delete(name)) {
          // Or a stand-in that comes back later photographs a screen long gone.
          const stale = wanted.indexOf(name);
          if (stale >= 0) wanted.splice(stale, 1);
          resolve(undefined);
        }
      }, 8000);
    });
  }

  async function record(request: any, response: any, started: number) {
    if (request?.method !== "tools/call") {
      return;
    }
    const result = response?.result ?? {};
    const call: ToolCall = {
      at: started - startedAt,
      tool: request.params?.name ?? "",
      arguments: request.params?.arguments ?? {},
      durationMs: Date.now() - started,
      isError: Boolean(result.isError || response?.error),
      text: response?.error?.message ?? (result.content ?? []).map((part: any) => part.text ?? "").join("\n"),
      structured: result.structuredContent,
    };
    calls.push(call);
    if (photographed.has(call.tool)) {
      call.screenshot = await shoot(call.tool);
    }
  }

  async function proxy(request: Request): Promise<Response> {
    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.delete("content-length");
    if (request.method !== "POST") {
      return fetch(upstream, { method: request.method, headers });
    }
    const body = await request.text();
    const started = Date.now();
    let sent: any;
    try {
      sent = JSON.parse(body);
    } catch {}
    const answer = await fetch(upstream, { method: "POST", headers, body });
    const answerHeaders = new Headers(answer.headers);
    answerHeaders.delete("content-length");
    answerHeaders.delete("content-encoding");

    if (!(answer.headers.get("content-type") ?? "").includes("text/event-stream")) {
      const text = await answer.text();
      try {
        await record(sent, JSON.parse(text), started);
      } catch {}
      return new Response(text, { status: answer.status, headers: answerHeaders });
    }

    // Progress goes straight through, so a long run keeps the connection alive. The
    // event carrying the result is held until the window has been photographed, or the
    // agent's next call could change the screen first.
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let pending = "";
    const held = new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, controller) {
        pending += decoder.decode(chunk, { stream: true });
        let end: number;
        while ((end = pending.search(/\r?\n\r?\n/)) >= 0) {
          const length = pending.slice(end).match(/^\r?\n\r?\n/)![0].length;
          const event = pending.slice(0, end + length);
          pending = pending.slice(end + length);
          const data = event
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          try {
            const message = JSON.parse(data);
            if (message.id !== undefined && message.id === sent?.id && ("result" in message || "error" in message)) {
              await record(sent, message, started);
            }
          } catch {}
          controller.enqueue(encoder.encode(event));
        }
      },
      flush(controller) {
        if (pending) {
          controller.enqueue(encoder.encode(pending));
        }
      },
    });
    return new Response(answer.body!.pipeThrough(held), { status: answer.status, headers: answerHeaders });
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 255,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/mcp") {
        return proxy(request);
      }
      if (url.pathname === "/standin/state") {
        standInSeen = true;
        return Response.json({ done, shoot: wanted.splice(0), form, choose });
      }
      if (url.pathname === "/standin/event") {
        const name = url.searchParams.get("name") ?? "";
        events.push({ at: elapsed(), name });
        if (name === "ready") {
          standInSeen = true;
          markReady();
        }
        return new Response("ok");
      }
      if (url.pathname === "/standin/screenshot") {
        const name = url.searchParams.get("name") ?? "";
        let file: string | undefined;
        if (!url.searchParams.has("skipped")) {
          // The stand-in photographs the form and the approval unasked, under a bare name.
          file = `${waiting.has(name) ? name : `${String(++sequence).padStart(2, "0")}-${name}`}.png`;
          await Bun.write(`${screensDir}/${file}`, await request.arrayBuffer());
          screenshots.push(file);
        }
        const resolve = waiting.get(name);
        waiting.delete(name);
        resolve?.(file);
        return new Response("ok");
      }
      return new Response("not found", { status: 404 });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    calls,
    events,
    screenshots,
    ready,
    shoot,
    finish: () => {
      done = true;
    },
    stop: () => server.stop(true),
  };
}
