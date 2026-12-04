/**
 * Vitest reporter that writes the run as a `RunResultsFile` JSON — the same
 * shape the Playwright harness emits — so before/after runs diff with `diff.ts`.
 *
 * Pass/fail and duration come straight off each `TestCase`; the model the worker
 * ran under, the step/tool-call metrics and (on failure, or under EVAL_DEBUG) the
 * full trajectory ride in on `task.meta`, set by `setup.ts`'s afterEach. Running
 * in the main process means its console output is shown reliably — worker-side
 * console from a hook is not.
 */

import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Reporter, TestModule } from "vitest/node";
import { resolveModel, EVAL_TAG, REPO_ROOT_DIR } from "./env";
import { buildDebugDump, prettyTrajectory } from "./trajectory";
import type { CaseResult, RunResultsFile } from "./types";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = resolve(__dirname, "..", "results");

function gitSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: REPO_ROOT_DIR })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
}

// One run's outputs live in results/<day>/<time>__<tag>/, so split the clock
// read into an ISO day and a compact time. A single Date read keeps day and
// time from straddling midnight.
function timestampParts(): { day: string; time: string } {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`,
  };
}

function slug(s: string): string {
  return s
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .toLowerCase();
}

export default class EvalReporter implements Reporter {
  private startedAt = new Date().toISOString();

  onInit(): void {
    this.startedAt = new Date().toISOString();
  }

  onTestRunEnd(testModules: ReadonlyArray<TestModule>): void {
    const { day, time } = timestampParts();
    const runDir = resolve(RESULTS_DIR, day, `${time}__${EVAL_TAG()}`);
    mkdirSync(runDir, { recursive: true });

    const cases: CaseResult[] = [];
    for (const mod of testModules) {
      for (const test of mod.children.allTests()) {
        const result = test.result();
        if (result.state === "skipped" || result.state === "pending") continue;
        const pass = result.state === "passed";
        const errors = result.state === "failed" ? result.errors : undefined;
        cases.push({
          name: test.fullName,
          pass,
          latency_ms: Math.round(test.diagnostic()?.duration ?? 0),
          error: errors?.[0]?.message,
          metrics: test.meta().metrics,
          model: test.meta().model,
        });

        // setup.ts only carries the trajectory when it should be dumped (on
        // failure, or under EVAL_DEBUG), so its presence is the signal.
        const traj = test.meta().trajectory;
        if (traj) {
          const path = resolve(runDir, `debug-${slug(test.fullName)}.json`);
          writeFileSync(path, JSON.stringify(buildDebugDump(traj), null, 2) + "\n");
          if (!pass) {
            console.error(
              `\n[eval] FAIL — ${test.fullName}\n${prettyTrajectory(traj)}\nfull trajectory → ${path}`,
            );
          } else {
            console.log(`[eval] trajectory → ${path}`);
          }
        }
      }
    }
    cases.sort((a, b) => a.name.localeCompare(b.name));

    const passed = cases.filter((c) => c.pass).length;

    // Label the run with the model(s) the workers actually used, reported per
    // case over `task.meta`. Falls back to re-reading `.env` only when no case
    // recorded one (e.g. every case errored before its afterEach). Distinct
    // values are joined with `+` so a run that straddled an `.env` edit can't be
    // passed off as a single clean model.
    const usedModels = [
      ...new Set(cases.map((c) => c.model).filter((m): m is string => !!m)),
    ].sort();
    if (usedModels.length > 1) {
      console.warn(
        `[eval] ⚠ mixed models in one run: ${usedModels.join(", ")} — ` +
          "`.env` was likely changed mid-run; per-case models are recorded in `cases`.",
      );
    }
    const model = usedModels.length > 0 ? usedModels.join("+") : resolveModel();

    const out: RunResultsFile = {
      tag: EVAL_TAG(),
      model,
      git_sha: gitSha(),
      started_at: this.startedAt,
      cases,
      summary: { passed, failed: cases.length - passed, total: cases.length },
    };

    const shapeChecks = cases.flatMap((c) => c.metrics?.shape ?? []);
    const shapeSummary =
      shapeChecks.length > 0
        ? ` shape ${shapeChecks.filter((c) => c.pass).length}/${shapeChecks.length}.`
        : "";
    const outPath = resolve(runDir, "summary.json");
    writeFileSync(outPath, JSON.stringify(out, null, 2) + "\n");
    console.log(
      `\n[eval] wrote ${outPath}\n[eval] ${passed}/${cases.length} passed.${shapeSummary}`,
    );
  }
}
