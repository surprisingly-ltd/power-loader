/**
 * RunEvent — the observable event stream a turn produces — and the bridges
 * that derive it from a pi Agent's event subscription.
 *
 * The union is consumed by the UI and the eval harness; its shape predates the
 * pi migration and must stay stable. Two bridges share the mapping logic: the
 * parent agent emits the top-level events, and each `task` invocation attaches
 * the subagent bridge to its nested agent to emit the `subagent_*` variants
 * tagged with the parent tool-call id.
 */

import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { readableLlmError } from "./llm";
import type { PersistedMessage, PersistedTodo } from "./types";

/**
 * An assistant `message` event replaces the placeholder of the same id, and
 * always carries at least the text streamed into it as `message_delta`s, so a
 * host can swap one for the other without merging. A tool call's arguments
 * stream without deltas, so `tool_call_start` marks the model starting one,
 * under the id its message will carry (which has no placeholder if no text
 * came first); the complete call follows in the message and `tool_call`. An
 * `error` event's `error` is written for a person to read.
 */
export type RunEvent =
  | { type: "message"; message: PersistedMessage }
  | { type: "message_delta"; id: string; delta: string }
  | { type: "tool_call_start"; messageId: string; id: string; name: string }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; content: string; isError: boolean }
  | { type: "todos"; todos: PersistedTodo[] }
  | { type: "subagent_message"; taskCallId: string; message: PersistedMessage }
  | {
      type: "subagent_message_delta";
      taskCallId: string;
      id: string;
      delta: string;
    }
  | {
      type: "subagent_tool_call_start";
      taskCallId: string;
      messageId: string;
      id: string;
      name: string;
    }
  | {
      type: "subagent_tool_call";
      taskCallId: string;
      id: string;
      name: string;
      args: unknown;
    }
  | {
      type: "subagent_tool_result";
      taskCallId: string;
      id: string;
      content: string;
    }
  | { type: "done" }
  | { type: "error"; error: string };

export type EmitRunEvent = (event: RunEvent) => void;

function messageId(): string {
  return crypto.randomUUID();
}

/** Concatenated text of an assistant message's text blocks. */
export function assistantText(msg: AssistantMessage): string {
  return msg.content.map((c) => (c.type === "text" ? c.text : "")).join("");
}

export function assistantToolCalls(
  msg: AssistantMessage,
): { id: string; name: string; args: unknown }[] {
  return msg.content
    .filter((c) => c.type === "toolCall")
    .map((tc) => ({ id: tc.id, name: tc.name, args: tc.arguments }));
}

/** Pull the text out of a tool result's content blocks for the UI. */
export function flattenToolContent(
  content: ToolResultMessage["content"],
): string {
  return content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/**
 * Shared mapping from pi events to per-message callbacks. Mirrors the
 * pre-migration emission order: a placeholder assistant message opens on the
 * first streamed delta (so the UI can fill a bubble as tokens arrive), the
 * complete message replaces it by id, tool calls follow, and each tool result
 * lands when its message is finalised.
 */
function attachBridge(
  agent: Agent,
  sink: {
    placeholder(id: string): void;
    delta(id: string, delta: string): void;
    toolCallStart(messageId: string, call: { id: string; name: string }): void;
    assistant(message: { id: string; content: string; toolCalls: { id: string; name: string; args: unknown }[] }): void;
    toolResult(result: ToolResultMessage): void;
    error(error: string): void;
  },
): void {
  let currentId: string | null = null;
  // The text streamed into the current message so far. Empty means no
  // placeholder has been opened for it yet.
  let streamed = "";

  agent.subscribe((event: AgentEvent) => {
    switch (event.type) {
      case "message_start": {
        if ((event.message as { role: string }).role === "assistant") {
          currentId = messageId();
          streamed = "";
        }
        break;
      }
      case "message_update": {
        const ev = event.assistantMessageEvent;
        if (ev.type === "toolcall_start") {
          const block = ev.partial.content[ev.contentIndex];
          currentId ??= messageId();
          if (block?.type === "toolCall") sink.toolCallStart(currentId, block);
          break;
        }
        if (ev.type !== "text_delta" || !ev.delta) break;
        currentId ??= messageId();
        if (!streamed) sink.placeholder(currentId);
        streamed += ev.delta;
        sink.delta(currentId, ev.delta);
        break;
      }
      case "message_end": {
        const m = event.message as { role: string };
        if (m.role === "assistant") {
          const am = event.message as AssistantMessage;
          const id = currentId ?? messageId();
          const text = streamed;
          currentId = null;
          streamed = "";
          if (am.stopReason === "error" || am.stopReason === "aborted") {
            sink.error(am.errorMessage ?? "LLM call failed");
            break;
          }
          // Whatever the final message says, the placeholder it replaces must
          // not lose text the host has already shown.
          const content = assistantText(am) || text;
          const toolCalls = assistantToolCalls(am);
          if (content || toolCalls.length) {
            sink.assistant({ id, content, toolCalls });
          }
        } else if (m.role === "toolResult") {
          sink.toolResult(event.message as ToolResultMessage);
        }
        break;
      }
    }
  });
}

/**
 * Emit top-level RunEvents for the parent agent. `done` is emitted by the
 * caller once the run settles, and is suppressed after an error.
 */
export function attachParentBridge(
  agent: Agent,
  emit: EmitRunEvent,
): { hasErrored: () => boolean } {
  let errored = false;
  attachBridge(agent, {
    placeholder: (id) =>
      emit({
        type: "message",
        message: { id, role: "assistant", content: "", createdAt: Date.now() },
      }),
    delta: (id, delta) => emit({ type: "message_delta", id, delta }),
    toolCallStart: (messageId, { id, name }) => emit({ type: "tool_call_start", messageId, id, name }),
    assistant: ({ id, content, toolCalls }) => {
      emit({
        type: "message",
        message: {
          id,
          role: "assistant",
          content,
          toolCalls: toolCalls.length ? toolCalls : undefined,
          createdAt: Date.now(),
        },
      });
      for (const tc of toolCalls) {
        emit({ type: "tool_call", id: tc.id, name: tc.name, args: tc.args });
      }
    },
    toolResult: (tr) => {
      const content = flattenToolContent(tr.content);
      emit({
        type: "message",
        message: {
          id: messageId(),
          role: "tool",
          content,
          toolCallId: tr.toolCallId,
          name: tr.toolName,
          ...(tr.isError ? { isError: true } : {}),
          createdAt: Date.now(),
        },
      });
      emit({ type: "tool_result", id: tr.toolCallId, content, isError: tr.isError });
    },
    error: (error) => {
      errored = true;
      emit({ type: "error", error: readableLlmError(error) });
    },
  });
  return { hasErrored: () => errored };
}

/**
 * Emit `subagent_*` RunEvents for a nested `task` agent, attributed to the
 * parent tool call. Subagent LLM failures are not emitted here — the task
 * tool inspects the final state and raises them as its own tool error.
 */
export function attachSubagentBridge(
  agent: Agent,
  taskCallId: string,
  emit: EmitRunEvent,
): void {
  attachBridge(agent, {
    placeholder: (id) =>
      emit({
        type: "subagent_message",
        taskCallId,
        message: { id, role: "assistant", content: "", createdAt: Date.now() },
      }),
    delta: (id, delta) =>
      emit({ type: "subagent_message_delta", taskCallId, id, delta }),
    toolCallStart: (messageId, { id, name }) =>
      emit({ type: "subagent_tool_call_start", taskCallId, messageId, id, name }),
    assistant: ({ id, content, toolCalls }) => {
      emit({
        type: "subagent_message",
        taskCallId,
        message: {
          id,
          role: "assistant",
          content,
          toolCalls: toolCalls.length ? toolCalls : undefined,
          createdAt: Date.now(),
        },
      });
      for (const tc of toolCalls) {
        emit({
          type: "subagent_tool_call",
          taskCallId,
          id: tc.id,
          name: tc.name,
          args: tc.args,
        });
      }
    },
    toolResult: (tr) =>
      emit({
        type: "subagent_tool_result",
        taskCallId,
        id: tr.toolCallId,
        content: flattenToolContent(tr.content),
      }),
    error: () => {},
  });
}
