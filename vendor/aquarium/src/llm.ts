/**
 * pi-ai Model descriptor for the configured endpoint.
 *
 * The host's proxy (or, in Node evals, the provider directly) speaks the
 * protocol named by `config.api`: chat completions by default, or the
 * Anthropic Messages API. The model id and base URL come straight from
 * AgentConfig. Cost metadata is bookkeeping pi never sends on the wire; zeros
 * keep it inert.
 */

import type { Model, ThinkingLevelMap } from "@earendil-works/pi-ai";
import type { AgentConfig } from "./config";

export function buildModel(
  config: AgentConfig,
): Model<"openai-completions"> | Model<"anthropic-messages"> {
  return config.api === "anthropic-messages"
    ? buildAnthropicModel(config)
    : buildOpenAiModel(config);
}

/**
 * A Claude model behind an Anthropic Messages proxy. pi owns the Anthropic
 * wire format: thinking (adaptive + effort, or a budget), and prompt-cache
 * breakpoints driven by the `cacheRetention` stream option (see makeStreamFn).
 */
export function buildAnthropicModel(config: AgentConfig): Model<"anthropic-messages"> {
  const thinkingLevel = config.thinkingLevel ?? "off";
  return {
    id: config.model,
    name: config.model,
    api: "anthropic-messages",
    provider: "anthropic",
    baseUrl: config.apiBase,
    // pi only sends `thinking` when the model is marked reasoning-capable, so
    // at "off" the request carries no `thinking` field at all and the model's
    // own default applies: no thinking, for Claude models that think only when
    // asked.
    reasoning: thinkingLevel !== "off",
    ...(config.thinkingLevelMap ? { thinkingLevelMap: config.thinkingLevelMap } : {}),
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: config.contextWindow ?? 200_000,
    maxTokens: config.maxTokens ?? 64_000,
    compat: {
      forceAdaptiveThinking: config.adaptiveThinking ?? true,
      // pi asks for the 1h TTL only when this is on *and* cacheRetention is
      // "long", so leaving it on keeps that choice with the host.
      supportsLongCacheRetention: true,
    },
  } as Model<"anthropic-messages">;
}

export function buildOpenAiModel(config: AgentConfig): Model<"openai-completions"> {
  const thinkingLevel = config.thinkingLevel ?? "off";
  // pi only offers "xhigh" when the map names it, so without this entry a
  // request for xhigh is silently clamped to high. The endpoints we target
  // accept it, so pass it through unless the host says otherwise.
  const thinkingLevelMap: ThinkingLevelMap = {
    xhigh: "xhigh",
    ...config.thinkingLevelMap,
  };
  // With a host map, the model must look reasoning-capable to pi even at
  // thinkingLevel "off", so the provider emits the map's off value rather than
  // omitting the param — which a default-thinking endpoint reads as "keep
  // thinking". `reasoning` also flips on `supportsReasoningEffort` so explicit
  // levels are sent rather than silently dropped.
  const reasoning = config.thinkingLevelMap != null || thinkingLevel !== "off";
  return {
    id: config.model,
    name: config.model,
    api: "openai-completions",
    provider: "openai",
    baseUrl: config.apiBase,
    reasoning,
    thinkingLevelMap,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: config.contextWindow ?? 400_000,
    maxTokens: config.maxTokens ?? 128_000,
    compat: {
      // The pre-migration client sent neither `store` nor per-tool `strict`;
      // suppress both so the request body stays as close as possible to the
      // eval-verified baseline.
      supportsStore: false,
      supportsStrictMode: false,
      // Anthropic/Bedrock only — pi places the cache breakpoints; the host opts
      // in via `cacheControl` because only it knows the backend (see AgentConfig).
      ...(config.cacheControl ? { cacheControlFormat: config.cacheControl } : {}),
      ...(reasoning ? { supportsReasoningEffort: true } : {}),
    },
  };
}

/**
 * The message a person should read from a failed LLM call. pi reports an HTTP
 * error as `<status>: <body>`, and when the body is an OpenAI error envelope
 * the useful part is its `message`. Anything else passes through unchanged.
 */
export function readableLlmError(message: string): string {
  const body = /^\d{3}: (\{.*\})$/s.exec(message)?.[1];
  if (!body) return message;
  try {
    const parsed = JSON.parse(body) as { message?: unknown; error?: { message?: unknown } };
    const text = parsed.error?.message ?? parsed.message;
    return typeof text === "string" ? text : message;
  } catch {
    return message;
  }
}
