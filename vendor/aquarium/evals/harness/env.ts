/**
 * Provider config for the Node evals. Reads the repo-root `.env` directly and
 * resolves the model the same way the backend does — there is no backend
 * process in the loop here, so we replicate `resolve_model`
 * (`backend/config.py` / `backend/app.py`): `ai_models.get(name, name)`.
 *
 * `setup.ts` (the test-worker side) calls this to configure the agent and then
 * carries the captured value to the reporter per case, so results are labelled
 * with the model the workers actually used. `reporter.ts` calls it only as a
 * fallback when no case reported a model.
 */

import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelThinkingLevel, ThinkingLevelMap } from "@earendil-works/pi-ai";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Find the repo root by walking up to the nearest `.git`. This resolves
 * correctly in both layouts: the standalone aquarium checkout (`.git` at the
 * aquarium root) and the vendored subtree (`packages/agent-core` has no `.git`
 * of its own, so the walk-up lands on the host repo root — where the backend's
 * `.env` lives). A fixed parent count can only satisfy one layout.
 */
function findRepoRoot(startDir: string): string {
  let dir = startDir;
  for (;;) {
    if (existsSync(resolve(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break; // hit the filesystem root
    dir = parent;
  }
  // No `.git` (e.g. a source tarball): fall back to the historical
  // vendored-layout assumption, packages/agent-core/evals/harness → root.
  return resolve(startDir, "..", "..", "..", "..");
}

const REPO_ROOT = findRepoRoot(__dirname);

let loaded = false;
function ensureEnv(): void {
  if (loaded) return;
  loadDotenv({ path: resolve(REPO_ROOT, ".env"), quiet: true });
  loaded = true;
}

/**
 * The model the agent runs under.
 */
export function resolveModel(): string {
  ensureEnv();
  if (process.env.EVAL_MODEL) return process.env.EVAL_MODEL;
  return process.env.VITE_AGENT_MODEL ?? "gpt-5.4-nano";
}

/**
 * Thinking level for the run (`EVAL_THINKING=low pnpm eval …`), applied per case
 * in `runEval`'s config. Returns undefined when unset so the agent keeps its
 * built-in default ("off").
 */
export function resolveThinking(): ModelThinkingLevel | undefined {
  ensureEnv();
  return process.env.EVAL_THINKING as ModelThinkingLevel | undefined;
}

/**
 * The `reasoning_effort` value that disables thinking for the endpoint
 * (`EVAL_REASONING_OFF=none` for OpenAI direct or Ollama), wired to
 * `AgentConfig.thinkingLevelMap` so the eval exercises the real off-switch.
 * Undefined leaves the map unset, which is the production-proxy behaviour.
 */
export function resolveThinkingLevelMap(): ThinkingLevelMap | undefined {
  ensureEnv();
  const off = process.env.EVAL_REASONING_OFF;
  return off ? { off } : undefined;
}

/**
 * Per-turn wall-clock cap in ms (`EVAL_TURN_TIMEOUT_MS`), used by `runEval` to
 * abort a stuck/slow turn *cleanly* before vitest's own `testTimeout` kills the
 * worker. Default 110s, just under the 120s `testTimeout`, so a timed-out case
 * fails normally and the next case starts immediately instead of the turn
 * running on for minutes. 0 disables the cap.
 */
export function resolveTurnTimeoutMs(): number {
  ensureEnv();
  const raw = process.env.EVAL_TURN_TIMEOUT_MS;
  if (raw == null || raw === "") return 110_000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 110_000;
}

export function apiBase(): string {
  ensureEnv();
  const base = process.env.AI_API_BASE;
  if (!base) {
    throw new Error(
      "AI_API_BASE missing — the evals call the provider directly and need it " +
        `set in ${resolve(REPO_ROOT, ".env")}.`,
    );
  }
  return base;
}

export function apiKey(): string {
  ensureEnv();
  const key = process.env.AI_API_KEY;
  if (!key) {
    throw new Error(
      "AI_API_KEY missing — the evals call the provider directly and need it " +
        `set in ${resolve(REPO_ROOT, ".env")}.`,
    );
  }
  return key;
}

export const REPO_ROOT_DIR = REPO_ROOT;
export const EVAL_TAG = (): string => process.env.EVAL_TAG ?? "untagged";
