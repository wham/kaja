import { kaja } from "kaja";
import { HelloService } from "grpcb.in";

const budgetMs = Number(kaja.input.budgetMs) || 500;

const report = await kaja.perfTest(({ iteration }) => HelloService.SayHello({ greeting: `call ${iteration}` }), {
  iterations: 200,
  concurrency: 4,
  warmup: 10,
});

// A p99 over the budget fails the run.
const p99 = Math.round(report.latency.p99 ?? 0);
if (p99 > budgetMs) throw new Error(`p99 ${p99} ms, over the ${budgetMs} ms budget, across ${report.requests} calls to grpcb.in.`);
