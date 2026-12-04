/**
 * Captures the LLM traffic of a case at the fetch/HTTP boundary — decoupled
 * from the agent framework, so it survives refactors by recording whatever
 * OpenAI-compatible payload is POSTed to `…/chat/completions`, however built.
 *
 * Three things are captured:
 * - **Requests**: the system prompt, tool schemas and full message list *as the
 *   model actually received them*. The RunEvent trajectory can't show these —
 *   they're assembled inside the model layer (prompt sections joined, TypeBox
 *   schemas serialised), not on agent-core's stable surface.
 * - **Token usage**: pi-ai sends `stream: true` with
 *   `stream_options: { include_usage: true }`, so the final SSE chunk carries
 *   `usage.prompt_tokens` / `completion_tokens`. pi-ai parses this into
 *   `AssistantMessage.usage`, but the RunEvent bridge drops it before it reaches
 *   the evals — so we tee the response stream and read the usage chunk here,
 *   summing across the turn's calls. Token counts only (no cost): no per-model
 *   pricing table to maintain.
 * - **finish_reason and reasoning**: the same tee reads each call's
 *   `finish_reason` and accumulates its `reasoning` / `reasoning_content` /
 *   `reasoning_text` deltas. Neither survives onto the RunEvent surface — pi maps
 *   reasoning to a `thinking` block that `assistantText` drops, and a `length`
 *   finish is not an error so it flows through as a silent empty reply. Capturing
 *   them here lets `runEval` fail loud on a truncated turn and lets the debug
 *   dump keep the model's reasoning.
 *
 * One buffer per worker; vitest runs tests serially within a file, so the
 * buffer maps cleanly to the current case (reset by runEval before each turn).
 * The openai SDK reads `globalThis.fetch` lazily at client construction (which
 * happens on the first `runTurn`), so wrapping it from the setup file is enough.
 */

import type { LlmRequest } from "./trajectory";

export interface UsageTotals {
  input: number;
  output: number;
}

/** Per-turn telemetry read off the streamed response, summed across calls. */
export interface TurnTelemetry extends UsageTotals {
  /** Each LLM call's `finish_reason`, in completion order ("length" = truncated). */
  finishReasons: string[];
  /** Each LLM call's concatenated reasoning text (empty string if it emitted none). */
  reasonings: string[];
}

interface CallTelemetry {
  usage: UsageTotals | null;
  finishReason: string | null;
  reasoning: string;
}

let captured: LlmRequest[] = [];
let usageTotals: UsageTotals = { input: 0, output: 0 };
let finishReasons: string[] = [];
let reasonings: string[] = [];
// Stream parses run in the background as the agent reads its branch of the tee;
// `takeTelemetry` awaits these so totals are complete before they're read.
let pendingUsage: Promise<void>[] = [];
let installed = false;

/**
 * Read a teed SSE branch to completion, returning the call's usage (last seen),
 * finish_reason (last seen) and concatenated reasoning. OpenAI-style streams emit
 * usage in a trailing chunk (with empty `choices`); some providers attach it to
 * the final content chunk instead — taking the last occurrence covers both.
 * Parsing only ever sees whole newline-terminated `data:` lines, so a JSON.parse
 * failure means a non-JSON line (e.g. `[DONE]`), not a partial — safe to skip.
 */
async function meterStream(
  stream: ReadableStream<Uint8Array>,
): Promise<CallTelemetry> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let usage: UsageTotals | null = null;
  let finishReason: string | null = null;
  let reasoning = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const obj = JSON.parse(payload) as {
            usage?: { prompt_tokens?: number; completion_tokens?: number };
            choices?: {
              finish_reason?: string | null;
              delta?: {
                reasoning?: string | null;
                reasoning_content?: string | null;
                reasoning_text?: string | null;
              };
            }[];
          };
          if (obj.usage) {
            usage = {
              input: obj.usage.prompt_tokens ?? 0,
              output: obj.usage.completion_tokens ?? 0,
            };
          }
          const choice = obj.choices?.[0];
          if (choice) {
            if (choice.finish_reason) finishReason = choice.finish_reason;
            const d = choice.delta ?? {};
            const r = d.reasoning ?? d.reasoning_content ?? d.reasoning_text;
            if (typeof r === "string") reasoning += r;
          }
        } catch {
          // Non-JSON data line — skip.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { usage, finishReason, reasoning };
}

export function installFetchCapture(): void {
  if (installed) return;
  installed = true;
  const orig = globalThis.fetch;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    let isChat = false;
    try {
      let url: string;
      if (typeof input === "string") url = input;
      else if (input instanceof URL) url = input.href;
      else url = input.url;
      isChat = url.includes("/chat/completions");
      const body = init?.body;
      if (isChat && typeof body === "string") {
        captured.push({ url, body: JSON.parse(body) });
      }
    } catch {
      // Capture must never break a run.
    }

    const res = await orig(input, init);

    // Tee the streamed response so we can read its usage chunk without consuming
    // the body the agent needs. The agent reads `passthrough`; we drain `meter`.
    if (isChat && res.body) {
      try {
        const [passthrough, meter] = res.body.tee();
        pendingUsage.push(
          meterStream(meter)
            .then((tel) => {
              if (tel.usage) {
                usageTotals.input += tel.usage.input;
                usageTotals.output += tel.usage.output;
              }
              if (tel.finishReason) finishReasons.push(tel.finishReason);
              reasonings.push(tel.reasoning);
            })
            .catch(() => {
              // Metering must never break a run.
            }),
        );
        // Rebuild the response around the passthrough branch. Drop content-length
        // (now meaningless for a fresh stream) but keep status and the rest.
        const headers = new Headers(res.headers);
        headers.delete("content-length");
        return new Response(passthrough, {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
      } catch {
        // If teeing fails, fall back to the untouched response.
        return res;
      }
    }
    return res;
  }) as typeof fetch;
}

/** Clear the buffers before a turn. */
export function resetCapturedRequests(): void {
  captured = [];
  usageTotals = { input: 0, output: 0 };
  finishReasons = [];
  reasonings = [];
  pendingUsage = [];
}

/** Read and clear the requests captured since the last reset. */
export function takeCapturedRequests(): LlmRequest[] {
  const r = captured;
  captured = [];
  return r;
}

/**
 * Await the in-flight stream parses, then read and clear the turn's telemetry:
 * token totals, per-call finish_reasons and per-call reasoning. Token totals are
 * zero if the provider sent no usage (e.g. `include_usage` unsupported).
 */
export async function takeTelemetry(): Promise<TurnTelemetry> {
  await Promise.allSettled(pendingUsage);
  pendingUsage = [];
  const t: TurnTelemetry = { ...usageTotals, finishReasons, reasonings };
  usageTotals = { input: 0, output: 0 };
  finishReasons = [];
  reasonings = [];
  return t;
}
