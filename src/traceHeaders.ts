/**
 * Trace context for the requests a run makes: which span each one belongs
 * under, as W3C `traceparent` and `baggage` headers, so a backend's spans for
 * the request join the run's trace.
 *
 * The trace bridge (./trace) knows which spans are open, but not which one is
 * making a given request. A browser has no async-local storage, so the one
 * window that can be relied on is a tool's synchronous prefix: an async
 * function runs to its first `await` in its caller's stack. `withTraceContext`
 * makes a tool call's span active for exactly that window and restores what
 * was there before, so parallel calls each see their own. A tool that awaits
 * something before its first request is attributed to the run instead.
 *
 * The agent's own LLM requests don't need this: each agent gets a stream
 * function bound to its run (see `makeStreamFn`).
 */

import type { AgentTool } from "@earendil-works/pi-agent-core";

/** An open span a request can hang under, and the conversation it is part of. */
export interface SpanRef {
  traceId: string;
  spanId: string;
  conversationId?: string;
}

// Keyed by tool-call id, which is unique across a turn's parent, subagent and
// sandbox calls. The bridge opens an entry at tool_execution_start, which pi
// emits before it invokes `execute`, and closes it with the span.
const toolSpans = new Map<string, SpanRef>();
let active: SpanRef | null = null;
let ambientRun: (() => SpanRef | undefined) | null = null;

/**
 * The headers for a request made now: the running tool call's span if this is
 * its synchronous prefix, otherwise the running turn's root, otherwise none.
 * A host adds them to its own backend requests.
 */
export function traceHeaders(): Record<string, string> {
  return headersFor(active ?? ambientRun?.());
}

export function headersFor(span: SpanRef | null | undefined): Record<string, string> {
  if (!span) return {};
  return {
    traceparent: `00-${span.traceId}-${span.spanId}-01`,
    ...(span.conversationId && {
      baggage: `gen_ai.conversation.id=${encodeURIComponent(span.conversationId)}`,
    }),
  };
}

export function openToolSpan(toolCallId: string, span: SpanRef): void {
  toolSpans.set(toolCallId, span);
}

export function closeToolSpan(toolCallId: string): void {
  toolSpans.delete(toolCallId);
}

/** What a request made outside any tool call hangs under while a turn runs. */
export function setAmbientRun(lookup: () => SpanRef | undefined): void {
  ambientRun = lookup;
}

/** Ownership-checked, like the sandbox span emitter: a turn only clears its own. */
export function clearAmbientRun(lookup: () => SpanRef | undefined): void {
  if (ambientRun === lookup) ambientRun = null;
}

/** Wrap each tool so its call's span is active for the synchronous prefix of `execute`. */
export function withTraceContext(tools: AgentTool[]): AgentTool[] {
  return tools.map((tool) => ({
    ...tool,
    execute: (toolCallId, params, signal, onUpdate) => {
      const span = toolSpans.get(toolCallId);
      if (!span) return tool.execute(toolCallId, params, signal, onUpdate);
      const previous = active;
      active = span;
      try {
        return tool.execute(toolCallId, params, signal, onUpdate);
      } finally {
        active = previous;
      }
    },
  }));
}
