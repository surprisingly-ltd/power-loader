/**
 * `pnpm eval:aggregate <results...json>` — aggregate repeated runs of the same
 * configuration (the analogue of the Python suite's `run_trials.py`).
 *
 * Each case is a single stochastic LLM trajectory, so one run can't
 * distinguish a flaky failure from a regression, nor surface a small
 * improvement. Run the suite N times under one tag, then aggregate:
 * per-case pass rate, mean steps and mean shape score over the N runs are the
 * "how good", not just "did it pass".
 *
 *   for i in 1 2 3 4 5; EVAL_TAG=prompt-v2 pnpm eval; end
 *   pnpm eval:aggregate packages/agent-core/evals/results/*__prompt-v2.json
 */

import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { shapeScore, type RunResultsFile } from "../harness/types";

function resolveArg(p: string): string {
  if (isAbsolute(p)) return p;
  return resolve(process.env.INIT_CWD ?? process.cwd(), p);
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

function mean(xs: number[]): number | null {
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function fmt(x: number | null, digits = 1): string {
  return x == null ? "—" : x.toFixed(digits);
}

function pct(x: number | null): string {
  return x == null ? "—" : `${Math.round(x * 100)}%`;
}

interface CaseAggregate {
  runs: number;
  passes: number;
  steps: number[];
  tokens: number[];
  shapeScores: number[];
}

async function main(): Promise<void> {
  const paths = process.argv.slice(2);
  if (paths.length < 2) {
    console.error("usage: pnpm eval:aggregate <a.json> <b.json> [more...]");
    process.exit(1);
  }
  const runs = await Promise.all(
    paths.map(async (p) => JSON.parse(await readFile(resolveArg(p), "utf8")) as RunResultsFile),
  );

  const tags = new Set(runs.map((r) => r.tag));
  const models = new Set(runs.map((r) => r.model));
  console.log(
    `${runs.length} runs · tag ${[...tags].join(", ")} · model ${[...models].join(", ")}`,
  );
  if (tags.size > 1 || models.size > 1) {
    console.log(
      "⚠ mixed tags/models — these runs do not all measure the same configuration",
    );
  }
  console.log();

  const byCase = new Map<string, CaseAggregate>();
  for (const run of runs) {
    for (const c of run.cases) {
      let agg = byCase.get(c.name);
      if (!agg) {
        agg = { runs: 0, passes: 0, steps: [], tokens: [], shapeScores: [] };
        byCase.set(c.name, agg);
      }
      agg.runs += 1;
      if (c.pass) agg.passes += 1;
      if (c.metrics) agg.steps.push(c.metrics.steps);
      if (c.metrics?.tokensIn != null || c.metrics?.tokensOut != null) {
        agg.tokens.push((c.metrics.tokensIn ?? 0) + (c.metrics.tokensOut ?? 0));
      }
      const s = shapeScore(c.metrics);
      if (s != null) agg.shapeScores.push(s);
    }
  }

  const cols = [
    pad("case", 44),
    pad("pass", 8),
    pad("steps μ", 8),
    pad("tokens μ", 9),
    "shape μ",
  ];
  console.log(cols.join(" "));
  console.log("-".repeat(cols.join(" ").length));

  const names = [...byCase.keys()].sort();
  for (const name of names) {
    const agg = byCase.get(name)!;
    console.log(
      [
        pad(name, 44),
        pad(`${agg.passes}/${agg.runs}`, 8),
        pad(fmt(mean(agg.steps)), 8),
        pad(fmt(mean(agg.tokens), 0), 9),
        pct(mean(agg.shapeScores)),
      ].join(" "),
    );
  }

  const totalCases = [...byCase.values()];
  const passRate = mean(totalCases.map((a) => a.passes / a.runs));
  const overallShape = mean(totalCases.flatMap((a) => a.shapeScores));
  console.log();
  console.log(
    `overall: pass rate ${pct(passRate)} · shape ${pct(overallShape)} across ${totalCases.length} cases`,
  );
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
