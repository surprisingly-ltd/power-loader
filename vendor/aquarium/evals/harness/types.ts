/**
 * Results schema for the agent-core evals. Deliberately the same shape as the
 * Playwright harness's `RunResultsFile` (`evals/harness/types.ts`) so the JSON
 * is interchangeable — `diff.ts` here adds a step-count column on top.
 *
 * Kept self-contained in the package: agent-core's evals don't depend on the
 * sibling `evals/` workspace.
 */

/**
 * One advisory trajectory-shape check (e.g. "steps == 7", "write_todos in
 * step 3"). Mirrors the Python suite's efficiency assertions: recorded and
 * reported, but never failing the case — pass/fail stays a pure correctness
 * signal while these grade *how* the agent got there.
 */
export interface ShapeCheck {
  name: string;
  pass: boolean;
  /** Observed value, set on failed numeric checks. */
  actual?: string;
}

/** Efficiency metrics for a case, derived from the trajectory. */
export interface CaseMetrics {
  /** Number of agent steps (assistant turns). */
  steps: number;
  /** Total tool-call requests across all steps. */
  toolCalls: number;
  /** Prompt (input) tokens summed across the turn's LLM calls. Absent on older
   *  result files or when the provider reported no usage. */
  tokensIn?: number;
  /** Completion (output) tokens summed across the turn's LLM calls. */
  tokensOut?: number;
  /** Advisory shape checks, when the case declared expectations. */
  shape?: ShapeCheck[];
}

/** Fraction of shape checks passed (0..1), or null when none declared. */
export function shapeScore(m: CaseMetrics | undefined): number | null {
  if (!m?.shape || m.shape.length === 0) return null;
  return m.shape.filter((c) => c.pass).length / m.shape.length;
}

// Carry per-case metrics from the test worker to the reporter via `task.meta`
// (vitest's structured-clone channel across the worker boundary). TaskMeta is
// declared in @vitest/runner and only re-exported by vitest, so the
// augmentation must target the declaring module.
declare module "@vitest/runner" {
  interface TaskMeta {
    metrics?: CaseMetrics;
    /** The model the worker ran this case under, captured at worker startup. */
    model?: string;
  }
}

export interface CaseResult {
  name: string;
  pass: boolean;
  latency_ms: number;
  /** Set when the case errored before assertions (e.g. the turn threw). */
  error?: string;
  /** Populated for cases that completed a turn; absent if the run threw. */
  metrics?: CaseMetrics;
  /**
   * The model this case actually ran under, reported by the worker. Lets a run
   * that straddled an `.env` edit show its per-case truth instead of a single
   * label; absent only if the worker never recorded it.
   */
  model?: string;
}

export interface RunResultsFile {
  tag: string;
  /**
   * The model the run used, summarised from the per-case models. A single value
   * for a normal run; distinct values joined with `+` if the run was mixed (e.g.
   * `.env` changed mid-run). Never re-read from `.env` at the end.
   */
  model: string;
  git_sha: string;
  started_at: string;
  cases: CaseResult[];
  summary: { passed: number; failed: number; total: number };
}
