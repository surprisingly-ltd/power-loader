/**
 * The harness's own trajectory, rebuilt from the `RunEvent` stream, plus a
 * human-readable renderer for failure dumps.
 *
 * Kept free of any agent-core *runtime* import (only a type-only import of
 * `PersistedMessage`, which is erased) so the setup file and any other consumer
 * can render a trajectory without dragging the agent into their process.
 */

import type { PersistedMessage } from "../../src/types";
import type { ShapeCheck } from "./types";

/** A single agent step: the model's action plus the tool results that followed. */
export interface TrajectoryStep {
  /** 1-based index within the trajectory. */
  index: number;
  /** The assistant message for this step (its `toolCalls` are the requests). */
  message: PersistedMessage;
  /** `role: "tool"` observations returned before the next assistant message. */
  observations: PersistedMessage[];
}

/**
 * A captured LLM request body — the OpenAI-compatible payload POSTed to
 * `…/chat/completions`: the assembled system prompt (`messages[0]`), the tool
 * schemas, and the full message list as the model received them.
 */
export interface LlmRequest {
  url: string;
  body: {
    model?: string;
    messages?: { role: string; content: unknown }[];
    tools?: { function?: { name?: string } }[];
    [key: string]: unknown;
  };
}

export interface Trajectory {
  steps: TrajectoryStep[];
  /** Text content of the final assistant step (empty if none). */
  finalText: string;
  /** Every tool-call request across all steps, flattened. */
  toolCalls: { name: string; args: unknown }[];
  /** End-of-turn VFS contents: absolute path → utf-8 text (binary files skipped). */
  files: Record<string, string>;
  /** Prompt (input) tokens summed across the turn's LLM calls; 0 if unreported. */
  tokensIn?: number;
  /** Completion (output) tokens summed across the turn's LLM calls. */
  tokensOut?: number;
  /** Each LLM call's `finish_reason`, in order ("length" = output truncated). */
  finishReasons?: string[];
  /** Each LLM call's reasoning/thinking text — dropped from the RunEvent surface. */
  reasoning?: string[];
  /** One entry per LLM call this turn — what the model actually saw. */
  llmRequests?: LlmRequest[];
  /** Advisory shape-check results, when the case declared expectations. */
  shape?: ShapeCheck[];
}

// Carried from the test worker to the reporter via `task.meta` (vitest's
// structured-clone channel), only when the reporter will dump it. Augments
// @vitest/runner, where TaskMeta is declared (vitest only re-exports it).
declare module "@vitest/runner" {
  interface TaskMeta {
    trajectory?: Trajectory;
  }
}

/**
 * The on-disk debug shape: the final LLM transcript plus the end state.
 *
 * `messages` is the last request's message list (system prompt, user turn,
 * assistant tool-calls, tool results) with the final assistant reply appended —
 * the conversation grows append-only, so the last request already contains every
 * earlier message, making this the complete transcript the model worked through.
 * `reasoning` holds each call's thinking text (one entry per LLM call), which the
 * messages can't show because pi drops the model's reasoning before persisting.
 */
export interface DebugDump {
  messages: unknown[];
  tools: unknown[];
  reasoning: string[];
  files: Record<string, string>;
}

export function buildDebugDump(t: Trajectory): DebugDump {
  const reqs = t.llmRequests ?? [];
  const last = reqs[reqs.length - 1]?.body;
  const messages: unknown[] = [...(last?.messages ?? [])];
  const reasoning = t.reasoning ?? [];
  const lastReasoning = reasoning[reasoning.length - 1];
  messages.push({
    role: "assistant",
    content: t.finalText,
    ...(lastReasoning ? { reasoning: lastReasoning } : {}),
  });
  return { messages, tools: last?.tools ?? [], reasoning, files: t.files };
}

function truncate(s: string, max: number): string {
  const oneLine = s.replace(/\n/g, "\\n");
  return oneLine.length > max ? `${oneLine.slice(0, max)}… (+${oneLine.length - max})` : oneLine;
}

/**
 * Render a trajectory for a failure message / console dump: each step's tool
 * calls (with args) and their observations, then the final answer and the file
 * list. Truncated for readability — the JSON dump keeps everything.
 */
export function prettyTrajectory(t: Trajectory): string {
  const lines: string[] = [];

  const reqs = t.llmRequests ?? [];
  if (reqs.length > 0) {
    const first = reqs[0].body;
    const tools = (first.tools ?? [])
      .map((x) => x.function?.name)
      .filter(Boolean);
    lines.push(`llm: ${reqs.length} call(s)${first.model ? `, model=${first.model}` : ""}`);
    lines.push(`tools: ${tools.join(", ") || "(none)"}`);
  }
  if (t.finishReasons?.length) {
    lines.push(`finish_reason: ${t.finishReasons.join(", ")}`);
  }
  const reasoning = t.reasoning ?? [];
  if (reasoning.some((r) => r.length > 0)) {
    lines.push(`reasoning: ${reasoning.map((r) => `${r.length} chars`).join(", ")}`);
  }

  for (const step of t.steps) {
    lines.push(`step ${step.index}:`);
    for (const tc of step.message.toolCalls ?? []) {
      lines.push(`  → ${tc.name}(${truncate(JSON.stringify(tc.args ?? {}), 300)})`);
    }
    const text = step.message.content.trim();
    if (text) lines.push(`  text: ${truncate(text, 300)}`);
    for (const obs of step.observations) {
      lines.push(`  ↳ [${obs.name ?? "tool"}] ${truncate(obs.content, 200)}`);
    }
  }
  lines.push(`final: ${truncate(t.finalText, 400) || "(empty)"}`);
  const paths = Object.keys(t.files);
  lines.push(`files (${paths.length}): ${paths.join(", ") || "(none)"}`);
  if (t.shape && t.shape.length > 0) {
    const passed = t.shape.filter((c) => c.pass).length;
    const missed = t.shape
      .filter((c) => !c.pass)
      .map((c) => (c.actual != null ? `${c.name} (got ${c.actual})` : c.name));
    lines.push(
      `shape: ${passed}/${t.shape.length}${missed.length ? ` — missed: ${missed.join("; ")}` : ""}`,
    );
  }
  return lines.join("\n");
}
