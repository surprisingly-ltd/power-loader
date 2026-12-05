/**
 * Vitest setup, run once per test worker. Validates that the provider config
 * is present (fail fast with a clear message, not a cryptic 401 mid-run),
 * installs a base agent config, and after each case records its metrics onto
 * `task.meta` and — on failure, or under EVAL_DEBUG — also carries the full
 * trajectory across to the reporter, which does the dumping (a hook's
 * worker-side console isn't shown reliably; the reporter's main-process one is).
 */

import { afterEach } from "vitest";
import { configureAgent } from "../../src/index";
import { spawnSandboxWorker } from "../../src/node/spawn";
import { resolveModel, apiBase, apiKey } from "./env";
import { consumeTrajectory } from "./index";
import { installFetchCapture } from "./llmCapture";

// Wrap fetch so each case's debug dump includes the LLM requests (system
// prompt, tool schemas, messages as sent). The openai SDK reads global fetch
// lazily at client construction (first runTurn), so installing here suffices.
installFetchCapture();

// Throws here (at worker startup) if AI_API_BASE / AI_API_KEY are missing.
// Resolve the model once, here, and reuse the captured value for both the agent
// config and the per-case meta below. The reporter (a separate process) must
// record the model this worker actually ran under, not whatever `.env` says when
// the run ends — editing `.env` mid-run would otherwise mislabel the results.
const MODEL = resolveModel();
configureAgent({
  model: MODEL,
  apiBase: apiBase(),
  apiKey: apiKey(),
  spawnJsWorker: spawnSandboxWorker,
});

afterEach((ctx) => {
  // Stamp the worker's model before any early return, so even cases that record
  // no trajectory still report which model ran them.
  ctx.task.meta.model = MODEL;

  const t = consumeTrajectory();
  if (!t) return;

  ctx.task.meta.metrics = {
    steps: t.steps.length,
    toolCalls: t.toolCalls.length,
    tokensIn: t.tokensIn,
    tokensOut: t.tokensOut,
    shape: t.shape,
  };

  // `result.state` is finalised before afterEach runs, so failure is reliable.
  // Only carry the (potentially large) trajectory when the reporter will dump it.
  if (ctx.task.result?.state === "fail" || process.env.EVAL_DEBUG) {
    ctx.task.meta.trajectory = t;
  }
});
