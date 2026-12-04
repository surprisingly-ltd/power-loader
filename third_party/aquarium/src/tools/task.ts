/**
 * task — delegate a self-contained piece of work to an ephemeral subagent.
 *
 * Each call runs a nested pi Agent (same model, the general-purpose subagent
 * prompt, the parent tool set minus `task`) to completion and returns its final
 * assistant text. The subagent's own activity streams to the UI as `subagent_*`
 * RunEvents tagged with this call's tool-call id.
 *
 * The `subagent_type` argument is kept in the schema (so the model-visible
 * contract is stable) but ignored: every call is pinned to the only type,
 * "general-purpose", since models otherwise hallucinate types.
 */

import type { Agent, AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { attachSubagentBridge, type EmitRunEvent } from "../agentEvents";
import { attachTraceBridge, type TraceBridgeHandle, type TraceSink } from "../trace";
import type { SpanRef } from "../traceHeaders";
import { TOOL_DESCRIPTIONS } from "../promptText";
import { defineTool, text } from "./common";

/** How a task call joins the parent run's trace, threaded from runtime.ts
 *  through createParentAgent. Absent when no tracer is configured, and the
 *  tool then behaves exactly as it always has. */
export interface TaskTraceContext {
  sink: TraceSink;
  traceId: string;
  agentName: string;
  model: string;
  conversationId?: string;
  /** Looks up the parent bridge's OPEN `execute_tool` span for a tool-call
   *  id. A function rather than the bridge handle itself because the bridge
   *  only attaches after the agent — and with it this tool — has been
   *  constructed (see the holder in runtime.ts). */
  spanIdForToolCall(toolCallId: string): string | undefined;
}

export function createTaskTool(options: {
  /** `runSpan` names the subagent's own run in its LLM request headers. */
  createSubagent: (runSpan?: () => SpanRef | undefined) => Agent;
  emit: EmitRunEvent;
  trace?: TaskTraceContext;
}): AgentTool {
  return defineTool({
    name: "task",
    label: "task",
    description: TOOL_DESCRIPTIONS.task,
    parameters: Type.Object(
      {
        description: Type.String({
          description: "The task to execute with the selected agent",
        }),
        subagent_type: Type.String({
          description: "Name of the agent to use. Available: general-purpose",
        }),
      },
      {
        additionalProperties: false,
        $schema: "https://json-schema.org/draft/2020-12/schema",
      },
    ),
    execute: async (
      toolCallId,
      params: { description: string; subagent_type: string },
      signal,
    ) => {
      // Late-bound for the same reason as the holder in runtime.ts: the bridge
      // attaches to an agent that already exists.
      const traceHandle: { current?: TraceBridgeHandle } = {};
      const subagent = options.createSubagent(() => traceHandle.current?.runSpan());
      attachSubagentBridge(subagent, toolCallId, options.emit);
      const trace = options.trace;
      if (trace) {
        // The subagent joins the parent's trace rather than opening one of
        // its own: same trace id, its root parented under the parent's
        // `execute_tool task` span for this very call — still open, because
        // pi emits tool_execution_start before invoking execute. Named
        // `<agent>/task` rather than after `subagent_type`, which is pinned
        // to "general-purpose" (see module doc) and would name every
        // subagent identically across hosts; the parent's name is the one
        // that says whose delegate ran.
        traceHandle.current = attachTraceBridge(subagent, trace.sink, {
          traceId: trace.traceId,
          parentSpanId: trace.spanIdForToolCall(toolCallId),
          agentName: `${trace.agentName}/task`,
          model: trace.model,
          conversationId: trace.conversationId,
        });
      }
      const onAbort = () => subagent.abort();
      signal?.addEventListener("abort", onAbort);
      try {
        await subagent.prompt(params.description);
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }

      const messages = subagent.state.messages;
      const last = [...messages]
        .reverse()
        .find((m) => (m as { role: string }).role === "assistant") as
        | AssistantMessage
        | undefined;
      if (!last) return text("Task completed");
      if (last.stopReason === "error" || last.stopReason === "aborted") {
        throw new Error(last.errorMessage ?? "Subagent failed");
      }
      const content = last.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");
      return text(content || "Task completed");
    },
  });
}
