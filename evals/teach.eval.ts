// Whether an agent can teach an API with Kaja: a fresh Kaja built from this tree, an
// agent asked to explore an API with it, and a stand-in user at the window.
// A Braintrust eval, run by scripts/eval.
import { join } from "node:path";
import { Attachment, Eval } from "braintrust";
import { z } from "zod";
import { agentNames, startAgent, type Agent } from "./agent";
import { runsDir, startKaja, Stop, type Case } from "./kaja";
import { checks, counts, judge, type Output } from "./scores";

const github: Case = { prompt: "Explore GitHub API with Kaja" };

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
const stop = new AbortController();
let started = 0;

Eval("Kaja", {
  data: () => [{ input: github, metadata: { name: "github" } as Record<string, unknown> }],
  parameters: {
    agent: z.enum(agentNames).default("copilot").describe("Who is asked: Copilot CLI or Claude Code"),
    model: z.string().default("").describe("The model the agent runs as, by the agent's own name for it; Opus 5.6 when empty"),
    minutes: z.number().default(20).describe("How long the agent gets for one case"),
    judge: z.boolean().default(false).describe("Also have a model say whether the scripts are worth keeping"),
    keep: z.boolean().default(false).describe("Leave the workspace on disk, to open in Kaja afterwards"),
  },
  task: async (input: Case, { span, parameters, metadata, signal }): Promise<Output> => {
    // An experiment doesn't record its parameters, and the judge reads its switch here.
    Object.assign(metadata, parameters);
    const run = await startKaja(input, join(runsDir, stamp, `${String(++started).padStart(2, "0")}-${metadata.name ?? "case"}`), parameters.keep).catch((error) => {
      if (error instanceof Stop) {
        // The abort that follows is reported without its reason.
        console.error(`\n${error.message}\n`);
        stop.abort(error);
      }
      throw error;
    });
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), parameters.minutes * 60_000);
    signal?.addEventListener("abort", () => deadline.abort());
    let agent: Agent | undefined;
    const models = new Set<string>();
    const onModel = (model: string) => {
      if (models.has(model)) return;
      models.add(model);
      // Over the parameter, which is empty for the default and may be an alias.
      metadata.model = [...models].join(", ");
      console.error(`\n${metadata.name ?? "case"}: ${parameters.agent} is running ${model}\n`);
    };
    try {
      agent = await startAgent(parameters.agent, { model: parameters.model, work: { cwd: run.agentDir, mcp: run.mcp }, signal: deadline.signal, onModel });
      const replies = [...(input.replies ?? [])];
      let turn = await agent.ask(input.prompt);
      let turns = turn.turns;
      while (replies.length && turn.answer.includes("?") && !deadline.signal.aborted) {
        turn = await agent.ask(replies.shift()!);
        turns += turn.turns;
      }
      const workspace = await run.finish();

      const { calls, events, screenshots } = run.harness;
      const picture = (name: string) => new Attachment({ data: join(run.screensDir, name), filename: name, contentType: "image/png" });
      // The proxy's own record of each call, with the window as that call left it. Not a
      // tool span: the agent's own are, and Braintrust counts those.
      for (const call of calls) {
        const at = (run.startedAt + call.at) / 1000;
        const child = span.startSpan({ name: call.tool, type: "function", startTime: at });
        child.log({
          input: call.arguments,
          output: { text: call.text, structured: call.structured, window: call.screenshot && picture(call.screenshot) },
          error: call.isError ? call.text : undefined,
        });
        child.end({ endTime: at + call.durationMs / 1000 });
      }
      const output = { answer: turn.answer, calls, workspace, events, screens: screenshots.map((name) => ({ name, image: picture(name) })) };
      // On the row rather than as span metrics, which only the task's span would carry.
      metadata.counts = { ...counts(output), turns };
      return output;
    } finally {
      clearTimeout(timer);
      await agent?.close();
      await run.close();
    }
  },
  scores: [checks, judge],
  trialCount: Number(process.env.KAJA_EVAL_TRIALS ?? 1),
  // A run takes the screen and Kaja's MCP port, so there is one at a time.
  maxConcurrency: 1,
  signal: stop.signal,
});
