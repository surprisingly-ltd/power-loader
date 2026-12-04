/**
 * Eval harness over agent-core's stable surface: `runTurn` → `RunEvent` stream.
 *
 * It deliberately does NOT touch the agent framework's own types — coupling
 * the evals to whatever loop implementation is current would mean they break
 * in cross-implementation comparisons. Instead each case drives `runTurn` and
 * rebuilds the harness's own `Trajectory` from the events (assistant message =
 * a step's action; following tool messages = its observations).
 *
 * Per case we bind a fresh in-memory VFS and rebuild the agent so skills, tools
 * and seeded files are isolated. Matchers are plain assertions over the
 * `Trajectory`; `runEval` also records step/tool-call metrics for the reporter.
 */

import { expect } from "vitest";
import {
  runTurn,
  configureAgent,
  resetAgentForTesting,
  setVfsForTesting,
  VirtualFs,
  MemoryFsBackend,
  type AgentConfig,
  type PersistedMessage,
  type SkillFile,
} from "../../src/index";
import { spawnSandboxWorker } from "../../src/node/spawn";
import {
  resolveModel,
  apiBase,
  apiKey,
  resolveThinking,
  resolveThinkingLevelMap,
  resolveTurnTimeoutMs,
} from "./env";
import type { Trajectory, TrajectoryStep } from "./trajectory";
import type { ShapeCheck } from "./types";
import {
  resetCapturedRequests,
  takeCapturedRequests,
  takeTelemetry,
} from "./llmCapture";

export type { Trajectory, TrajectoryStep } from "./trajectory";

/**
 * Advisory expectations about the trajectory's shape, mirroring the Python
 * suite's `TrajectoryScorer.expect(...)`. They are scored into named
 * `ShapeCheck`s on the trajectory (surfaced in the results JSON, the diff and
 * failure dumps) but NEVER fail the case — only explicit `expect*` assertions
 * do. Hard-asserting these was the original porting bug: an agent that takes
 * an extra step is worse, not broken.
 */
export interface ShapeExpectations {
  /** Expected number of agent steps (assistant turns). */
  steps?: number;
  /** Expected total tool-call requests across all steps. */
  toolCallRequests?: number;
  /** Specific tool calls that should appear. */
  toolCalls?: ExpectedToolCall[];
  /**
   * Details a good final reply would mention (case-insensitive). Advisory
   * because a terse "Done." after correct tool use is worse, not wrong —
   * hard-gate reply content only when the prompt explicitly demands it.
   */
  finalTextMentions?: string[];
}

export interface ExpectedToolCall {
  name: string;
  /** 1-based step the call should land in; any step if omitted. */
  step?: number;
  /** Arg entries that must be present with exactly these values. */
  argsContains?: Record<string, unknown>;
}

export interface RunEvalParams {
  /** The user message to send to the agent. */
  query: string;
  /** Seed files written to the VFS before the agent is built (absolute paths). */
  initialFiles?: Record<string, string>;
  /** Extra tools exposed to the parent agent (`AgentTool` objects). */
  tools?: AgentConfig["tools"];
  /** Skills installed via `configureAgent` (written on build by ensureSkillsOnDisk). */
  skills?: SkillFile[];
  /** Override the built-in system prompt. */
  systemPrompt?: string;
  /** Prior turns, for multi-turn cases. */
  history?: PersistedMessage[];
  /** Advisory shape expectations — scored and reported, never failing. */
  expect?: ShapeExpectations;
}

function baseConfig(): AgentConfig {
  return {
    model: resolveModel(),
    apiBase: apiBase(),
    apiKey: apiKey(),
    thinkingLevel: resolveThinking(),
    thinkingLevelMap: resolveThinkingLevelMap(),
    spawnJsWorker: spawnSandboxWorker,
  };
}

// Module-local so `setup.ts`'s afterEach can record metrics and dump the
// trajectory on failure without each case wiring it by hand. Safe because
// vitest runs tests serially within a file and each file is its own worker.
let lastTrajectory: Trajectory | null = null;

/** Read and clear the trajectory recorded by the most recent `runEval`. */
export function consumeTrajectory(): Trajectory | null {
  const t = lastTrajectory;
  lastTrajectory = null;
  return t;
}

async function snapshotFiles(vfs: VirtualFs): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const info of await vfs.walk("/")) {
    if (info.is_dir) continue;
    try {
      files[info.path] = await vfs.readText(info.path);
    } catch {
      // Binary or unreadable — skip; these cases assert over text only.
    }
  }
  return files;
}

function buildTrajectory(
  events: { type: string; message?: PersistedMessage }[],
  files: Record<string, string>,
): Trajectory {
  const steps: TrajectoryStep[] = [];
  let current: TrajectoryStep | null = null;
  const seenAssistant = new Set<string>();

  for (const ev of events) {
    if (ev.type !== "message" || !ev.message) continue;
    const m = ev.message;
    if (m.role === "assistant") {
      // The streaming path emits an empty placeholder before the final
      // ("values"-mode) message lands; drop placeholders and dedup by id.
      const empty = !m.content && !(m.toolCalls && m.toolCalls.length > 0);
      if (empty) continue;
      if (m.id && seenAssistant.has(m.id)) continue;
      if (m.id) seenAssistant.add(m.id);
      current = { index: steps.length + 1, message: m, observations: [] };
      steps.push(current);
    } else if (m.role === "tool" && current) {
      current.observations.push(m);
    }
  }

  const finalText =
    steps.length > 0 ? steps[steps.length - 1].message.content : "";
  const toolCalls = steps.flatMap((s) =>
    (s.message.toolCalls ?? []).map((tc) => ({ name: tc.name, args: tc.args })),
  );

  return { steps, finalText, toolCalls, files };
}

function matchesArgs(
  args: unknown,
  argsContains: Record<string, unknown>,
): boolean {
  if (args == null || typeof args !== "object") return false;
  return Object.entries(argsContains).every(
    ([k, v]) => (args as Record<string, unknown>)[k] === v,
  );
}

function checkShape(t: Trajectory, e: ShapeExpectations): ShapeCheck[] {
  const checks: ShapeCheck[] = [];
  if (e.steps != null) {
    checks.push({
      name: `steps == ${e.steps}`,
      pass: t.steps.length === e.steps,
      actual: String(t.steps.length),
    });
  }
  if (e.toolCallRequests != null) {
    checks.push({
      name: `tool call requests == ${e.toolCallRequests}`,
      pass: t.toolCalls.length === e.toolCallRequests,
      actual: String(t.toolCalls.length),
    });
  }
  for (const exp of e.toolCalls ?? []) {
    const steps =
      exp.step != null
        ? t.steps.slice(exp.step - 1, exp.step)
        : t.steps;
    const pass = steps
      .flatMap((s) => s.message.toolCalls ?? [])
      .some(
        (tc) =>
          tc.name === exp.name &&
          (!exp.argsContains || matchesArgs(tc.args, exp.argsContains)),
      );
    const args = exp.argsContains
      ? `(${Object.entries(exp.argsContains)
          .map(([k, v]) => `${k}=${v}`)
          .join(", ")})`
      : "";
    const where = exp.step != null ? ` in step ${exp.step}` : "";
    checks.push({ name: `${exp.name}${args}${where}`, pass });
  }
  for (const text of e.finalTextMentions ?? []) {
    checks.push({
      name: `mentions ${JSON.stringify(text)}`,
      pass: t.finalText.toLowerCase().includes(text.toLowerCase()),
    });
  }
  return checks;
}

/** Run one agent turn against a fresh VFS + agent and return its trajectory. */
export async function runEval(params: RunEvalParams): Promise<Trajectory> {
  const vfs = new VirtualFs(new MemoryFsBackend());
  setVfsForTesting(vfs);
  for (const [path, content] of Object.entries(params.initialFiles ?? {})) {
    await vfs.writeText(path, content);
  }

  const skills = params.skills;
  configureAgent({
    ...baseConfig(),
    tools: params.tools,
    systemPrompt: params.systemPrompt,
    skills: skills ? () => skills : undefined,
  });
  resetAgentForTesting();
  resetCapturedRequests();

  const threadId = crypto.randomUUID();
  const events: { type: string; message?: PersistedMessage }[] = [];
  let errored: string | null = null;

  // Cap each turn below vitest's testTimeout and abort it cleanly when exceeded,
  // so a slow/stuck turn fails *as this case* and frees the worker immediately,
  // rather than running on (an un-cancelled turn would block the next case for
  // minutes on a slow local model). 0 disables the cap.
  const turnTimeoutMs = resolveTurnTimeoutMs();
  const ac = new AbortController();
  const timer =
    turnTimeoutMs > 0 ? setTimeout(() => ac.abort(), turnTimeoutMs) : null;
  try {
    for await (const ev of runTurn(
      params.history ?? [],
      params.query,
      threadId,
      undefined,
      { signal: ac.signal },
    )) {
      if (ev.type === "error") errored = (ev as { error: string }).error;
      if (ev.type === "message") {
        events.push({ type: ev.type, message: (ev as { message: PersistedMessage }).message });
      } else {
        events.push({ type: ev.type });
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (errored) throw new Error(`agent run errored: ${errored}`);

  const trajectory = buildTrajectory(events, await snapshotFiles(vfs));
  trajectory.llmRequests = takeCapturedRequests();
  const tel = await takeTelemetry();
  trajectory.tokensIn = tel.input;
  trajectory.tokensOut = tel.output;
  trajectory.finishReasons = tel.finishReasons;
  trajectory.reasoning = tel.reasonings;
  if (params.expect) trajectory.shape = checkShape(trajectory, params.expect);
  lastTrajectory = trajectory;

  // A turn cut short by the timeout is unreliable regardless of what it managed
  // to stream, so fail it as a timeout (after stashing the trajectory above, so
  // the debug dump still captures the partial run) rather than scoring partial
  // output. This is the cap that keeps a slow turn from blocking the suite.
  if (ac.signal.aborted) {
    throw new Error(
      `agent turn aborted after ${turnTimeoutMs}ms (EVAL_TURN_TIMEOUT_MS) — ` +
        "too slow or stuck for this case; partial output discarded.",
    );
  }

  // Distinguish "the model ran and got it wrong" from "the turn produced nothing
  // usable" — the latter is almost always a provider/config fault (most often
  // the prompt filling the model's context window, which returns an empty reply
  // with finish_reason="length"), which the content matchers would otherwise
  // report as a vague empty-reply failure. Fail loud with the cause, *after*
  // stashing the trajectory above so the debug dump (now carrying the reasoning)
  // still gets written.
  const noUsableReply =
    trajectory.steps.length === 0 ||
    (trajectory.finalText.trim() === "" && trajectory.toolCalls.length === 0);
  if (noUsableReply) {
    const truncated = tel.finishReasons.includes("length");
    throw new Error(
      "agent turn produced no usable reply (no final text, no tool calls)" +
        (truncated ? '; the model stopped on finish_reason="length"' : "") +
        `. prompt=${tel.input} tok, completion=${tel.output} tok. A near-empty ` +
        "completion after a large prompt usually means the prompt filled the " +
        "model's context window — raise the provider's context limit (Ollama: " +
        "OLLAMA_CONTEXT_LENGTH, or the model's num_ctx).",
    );
  }
  return trajectory;
}

/* Matchers — hard correctness gates that fail the case, the analogue of the
 * Python suite's `.success(...)` assertions. Anything about the *shape* of the
 * trajectory (step counts, which tool ran when) belongs in `RunEvalParams.expect`
 * instead, where it is scored but never fails. */

export function expectFinalTextContains(
  t: Trajectory,
  text: string,
  caseInsensitive = false,
): void {
  const hay = caseInsensitive ? t.finalText.toLowerCase() : t.finalText;
  const needle = caseInsensitive ? text.toLowerCase() : text;
  expect(
    hay.includes(needle),
    `expected final text to contain ${JSON.stringify(text)} (ci=${caseInsensitive})\n--- final text ---\n${t.finalText}`,
  ).toBe(true);
}

/** The turn must end with a user-facing reply, not a bare tool call. */
export function expectFinalTextNonEmpty(t: Trajectory): void {
  expect(
    t.finalText.trim().length,
    "expected a non-empty final reply",
  ).toBeGreaterThan(0);
}

export function expectFinalTextNotContains(
  t: Trajectory,
  text: string,
  caseInsensitive = false,
): void {
  const hay = caseInsensitive ? t.finalText.toLowerCase() : t.finalText;
  const needle = caseInsensitive ? text.toLowerCase() : text;
  expect(
    hay.includes(needle),
    `expected final text NOT to contain ${JSON.stringify(text)}\n--- final text ---\n${t.finalText}`,
  ).toBe(false);
}

export function countToolCalls(t: Trajectory, name: string): number {
  return t.toolCalls.filter((tc) => tc.name === name).length;
}

export function expectFileContains(
  t: Trajectory,
  path: string,
  substring: string,
): void {
  expect(t.files[path], `file ${path} missing or empty`).toBeTypeOf("string");
  expect(t.files[path]).toContain(substring);
}

export function expectFileNotContains(
  t: Trajectory,
  path: string,
  substring: string,
): void {
  if (t.files[path] == null) return;
  expect(t.files[path]).not.toContain(substring);
}

export function expectFileEquals(
  t: Trajectory,
  path: string,
  value: string,
): void {
  expect(t.files[path]).toBe(value);
}
