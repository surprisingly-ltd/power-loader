/**
 * Runtime — invoke the agent for a single turn and stream observable events
 * back to the caller as the `RunEvent` union the UI consumes.
 *
 * Each turn constructs a fresh pi Agent seeded with the persisted history
 * (state lives in the chat store, not the agent), bridges its event
 * subscription into an async generator, and runs to completion.
 */

import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import type {
  Api,
  ImageContent,
  JsonObject,
  Model,
  ToolCall,
  Usage,
} from "@earendil-works/pi-ai";
import { buildAgent, type Agent } from "./build";
import type { AgentConfig } from "./config";
import { attachParentBridge, type RunEvent } from "./agentEvents";
import {
  attachTraceBridge,
  resolveTraceRunContext,
  type TraceBridgeHandle,
} from "./trace";
import { clearAmbientRun, setAmbientRun } from "./traceHeaders";
import type { PersistedMessage } from "./types";

export type { RunEvent };

let agentPromise: Promise<Agent> | null = null;
export function getAgent(): Promise<Agent> {
  if (!agentPromise) agentPromise = buildAgent();
  return agentPromise;
}

/**
 * Drop the memoized agent runtime so the next `runTurn` rebuilds it. Hosts call
 * this after re-`configureAgent`-ing to apply a new model, system prompt, skill
 * set or tool set mid-session — e.g. a host that rebuilds a dialect-specific
 * prompt when the active project changes. The host's skills, a static tool
 * array, the VFS and the prompt are resolved at build time, so a reset is how
 * changes to them take effect.
 */
export function resetAgent(): void {
  agentPromise = null;
}

/**
 * Reset the memoized agent between eval/test cases (re-seed skills, pick up
 * per-case `tools`, bind a fresh per-case VFS). Alias of {@link resetAgent}.
 */
export const resetAgentForTesting = resetAgent;

function emptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

/**
 * Convert persisted history to pi messages. System messages never appear in
 * persisted history; replayed assistant metadata (usage, stop reason) is
 * synthesised since only the content matters for the next model call.
 */
export function toAgentMessages(
  history: PersistedMessage[],
  model: Model<Api>,
): AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const m of history) {
    if (m.role === "user") {
      // A text-only turn stays a plain string (the common case); a turn with
      // attached images becomes the content-block array pi expects, mirroring
      // what `agent.prompt(text, images)` builds for the live turn.
      const content =
        m.images && m.images.length > 0
          ? [
              ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
              ...m.images,
            ]
          : m.content;
      out.push({ role: "user", content, timestamp: m.createdAt });
    } else if (m.role === "assistant") {
      const toolCalls: ToolCall[] = (m.toolCalls ?? []).map((tc) => ({
        type: "toolCall",
        id: tc.id,
        name: tc.name,
        arguments: (tc.args ?? {}) as JsonObject,
      }));
      out.push({
        role: "assistant",
        content: [
          ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
          ...toolCalls,
        ],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: emptyUsage(),
        stopReason: toolCalls.length ? "toolUse" : "stop",
        timestamp: m.createdAt,
      });
    } else if (m.role === "tool") {
      out.push({
        role: "toolResult",
        toolCallId: m.toolCallId ?? "",
        toolName: m.name ?? "",
        content: [{ type: "text", text: m.content }],
        isError: m.isError ?? false,
        timestamp: m.createdAt,
      });
    }
    // "system" never occurs in persisted history; skip if it somehow does.
  }
  return patchDanglingToolCalls(out);
}

/**
 * Enforce tool-call/result pairing in replayed history: a tool call whose
 * result never landed (e.g. the user sent a new message mid-run) gets a
 * cancelled-stub result, and orphan results are dropped. Providers reject
 * transcripts where calls and results don't pair up.
 */
function patchDanglingToolCalls(messages: AgentMessage[]): AgentMessage[] {
  const allToolCallIds = new Set<string>();
  for (const msg of messages) {
    if (msg.role === "assistant") {
      for (const block of msg.content) {
        if (block.type === "toolCall") allToolCallIds.add(block.id);
      }
    }
  }
  const patched: AgentMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role === "toolResult" && !allToolCallIds.has(msg.toolCallId)) {
      continue;
    }
    patched.push(msg);
    if (msg.role !== "assistant") continue;
    for (const block of msg.content) {
      if (block.type !== "toolCall") continue;
      const answered = messages
        .slice(i + 1)
        .some((m) => m.role === "toolResult" && m.toolCallId === block.id);
      if (answered) continue;
      patched.push({
        role: "toolResult",
        toolCallId: block.id,
        toolName: block.name,
        content: [
          {
            type: "text",
            text: `Tool call ${block.name} with id ${block.id} was cancelled - another message came in before it could be completed.`,
          },
        ],
        isError: false,
        timestamp: msg.timestamp,
      });
    }
  }
  return patched;
}

/**
 * Resolve `AgentConfig.tools` for one turn: an array is used as-is, a
 * function is invoked (and awaited) fresh. Called once per `runTurn` — not
 * once per `buildAgent` — so a host's tool-discovery function can pick up
 * capabilities found since the last turn without a `resetAgent()`.
 */
async function resolveTurnTools(
  tools: AgentConfig["tools"],
): Promise<AgentTool[]> {
  if (!tools) return [];
  return Array.isArray(tools) ? tools : await tools();
}

export interface RunTurnOptions {
  /**
   * Cancels the in-flight turn when it fires — wire it to a host "stop" control
   * or a timeout. The active LLM request is aborted (pi propagates the signal to
   * the transport) and the turn ends cleanly with a final `done` event; whatever
   * the assistant streamed before the abort is preserved in the events already
   * yielded. A signal that is already aborted ends the turn before any model call.
   */
  signal?: AbortSignal;
}

export async function* runTurn(
  history: PersistedMessage[],
  userMessage: string,
  threadId: string,
  images?: ImageContent[],
  options?: RunTurnOptions,
): AsyncGenerator<RunEvent> {
  const signal = options?.signal;
  const traceHandle: { current?: TraceBridgeHandle } = {};
  const runSpan = () => traceHandle.current?.runSpan();
  try {
    if (signal?.aborted) {
      yield { type: "done" };
      return;
    }
    const runtime = await getAgent();
    const hostTools = await resolveTurnTools(runtime.config.tools);

    const queue: RunEvent[] = [];
    let wake: (() => void) | null = null;
    const emit = (event: RunEvent) => {
      queue.push(event);
      wake?.();
      wake = null;
    };

    // A second, independent subscriber on the same event stream: the tracer
    // sees what attachParentBridge drops (agent_start, tool executions)
    // without RunEvent — the documented-stable host contract — changing.
    // The bridge can only attach once the agent exists, but the agent's
    // stream function needs the bridge's run span for its headers, and the
    // `task` tool — built inside createParentAgent — needs its tool-span
    // lookup to parent subagent traces. The holder squares that circle: both
    // capture a late-bound function now, and the handle lands in the holder
    // right after the bridge attaches, well before any request or tool runs.
    const tracer = runtime.config.tracer;
    // Resolved per run, not per configuration: the span this turn belongs
    // under is whatever the host was doing when it called runTurn.
    const hostContext = tracer
      ? resolveTraceRunContext(runtime.config.traceContext?.())
      : undefined;
    const trace = tracer
      ? {
          sink: tracer,
          traceId: hostContext!.traceId,
          agentName: runtime.config.tracerAgentName ?? "agent",
          model: runtime.config.model,
          conversationId: threadId || undefined,
          spanIdForToolCall: (id: string) =>
            traceHandle.current?.spanIdForToolCall(id),
          runSpan,
        }
      : undefined;

    const agent = await runtime.createParentAgent(emit, hostTools, trace);
    const bridge = attachParentBridge(agent, emit);
    if (trace) {
      traceHandle.current = attachTraceBridge(agent, trace.sink, {
        traceId: trace.traceId,
        parentSpanId: hostContext!.parentSpanId,
        agentName: trace.agentName,
        model: trace.model,
        conversationId: trace.conversationId,
        hostContextInvalid: !hostContext!.valid,
      });
      // A host request made outside any tool call during this turn hangs
      // under the turn's root.
      setAmbientRun(runSpan);
    }
    // Appended, not assigned: the agent's transcript already opens with the
    // system message carrying the prompt and tools.
    agent.state.messages = [
      ...agent.state.messages,
      ...toAgentMessages(history, runtime.model),
    ];

    // A host-requested abort is not an error: pi surfaces it as an
    // "aborted"-stopped assistant message (→ bridge `error` event) and rejects
    // prompt() with an AbortError, but the caller asked for it, so both paths
    // report a clean `done` instead.
    let abortedByHost = false;
    const onAbort = () => {
      if (abortedByHost) return;
      abortedByHost = true;
      agent.abort();
    };

    // pi encodes LLM failures as an error-stopped assistant message (surfaced
    // by the bridge as an `error` event, which ends the turn without a `done`,
    // matching the pre-migration stream semantics) rather than rejecting
    // prompt(); the rejection arm is a safety net for unexpected throws.
    void agent.prompt(userMessage, images).then(
      () => {
        if (!bridge.hasErrored()) emit({ type: "done" });
      },
      (err) =>
        emit(
          abortedByHost
            ? { type: "done" }
            : { type: "error", error: (err as Error).message },
        ),
    );

    // Wire abort only after prompt() has started the run (so agent.abort() has an
    // active run to cancel), and re-check in case it fired during getAgent().
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      while (true) {
        while (queue.length > 0) {
          let event = queue.shift()!;
          if (abortedByHost && event.type === "error") event = { type: "done" };
          yield event;
          if (event.type === "done" || event.type === "error") return;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  } catch (err) {
    yield { type: "error", error: (err as Error).message };
  } finally {
    clearAmbientRun(runSpan);
  }
}
