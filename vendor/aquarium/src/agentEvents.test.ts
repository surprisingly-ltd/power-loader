import { describe, expect, it } from "vitest";
import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import { attachParentBridge, type RunEvent } from "./agentEvents";
import { readableLlmError } from "./llm";

/** An agent that is nothing but its subscription. */
function fakeAgent(): { agent: Agent; fire: (event: AgentEvent) => void } {
  const listeners: ((event: AgentEvent) => void)[] = [];
  const agent = {
    subscribe: (listener: (event: AgentEvent) => void) => {
      listeners.push(listener);
    },
  } as unknown as Agent;
  return { agent, fire: (event) => listeners.forEach((l) => l(event)) };
}

const start = { type: "message_start", message: { role: "assistant" } } as unknown as AgentEvent;
const delta = (text: string) =>
  ({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta: text },
  }) as unknown as AgentEvent;
const end = (message: Record<string, unknown>) =>
  ({ type: "message_end", message: { role: "assistant", ...message } }) as unknown as AgentEvent;

function bridged() {
  const { agent, fire } = fakeAgent();
  const events: RunEvent[] = [];
  attachParentBridge(agent, (e) => events.push(e));
  return { fire, events };
}

describe("attachParentBridge", () => {
  it("replaces the placeholder with a final message that keeps the streamed text", () => {
    const { fire, events } = bridged();
    fire(start);
    fire(delta("Hel"));
    fire(delta("lo"));
    fire(
      end({
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "c1", name: "grep", arguments: {} }],
      }),
    );

    const messages = events.flatMap((e) => (e.type === "message" ? [e.message] : []));
    expect(messages).toHaveLength(2);
    expect(messages[1]!.id).toBe(messages[0]!.id);
    expect(messages[1]!.content).toBe("Hello");
  });

  it("announces a tool call when the model starts writing it, under the message's id", () => {
    const { fire, events } = bridged();
    const call = { type: "toolCall", id: "c1", name: "grep", arguments: {} };
    fire(start);
    fire(delta("Searching"));
    fire({
      type: "message_update",
      assistantMessageEvent: { type: "toolcall_start", contentIndex: 1, partial: { content: [{ type: "text" }, call] } },
    } as unknown as AgentEvent);
    fire(end({ stopReason: "toolUse", content: [{ type: "text", text: "Searching" }, call] }));

    const placeholderId = (events[0] as { message: { id: string } }).message.id;
    expect(events.map((e) => e.type)).toEqual(["message", "message_delta", "tool_call_start", "message", "tool_call"]);
    expect(events[2]).toEqual({ type: "tool_call_start", messageId: placeholderId, id: "c1", name: "grep" });
  });

  it("reports an LLM failure in words a person can read", () => {
    const { fire, events } = bridged();
    fire(start);
    fire(
      end({
        stopReason: "error",
        content: [],
        errorMessage: '429: {"error":{"message":"Rate limit reached"}}',
      }),
    );

    expect(events).toEqual([{ type: "error", error: "Rate limit reached" }]);
  });

  it("marks a failed tool result as an error, in the transcript and the event", () => {
    const { fire, events } = bridged();
    fire({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "c1",
        toolName: "grep",
        content: [{ type: "text", text: "no such file" }],
        isError: true,
      },
    } as unknown as AgentEvent);

    expect(events).toMatchObject([
      { type: "message", message: { role: "tool", toolCallId: "c1", isError: true } },
      { type: "tool_result", id: "c1", content: "no such file", isError: true },
    ]);
  });
});

describe("readableLlmError", () => {
  it("takes the message from an OpenAI error envelope, or a bare one", () => {
    expect(readableLlmError('400: {"error":{"message":"Bad model"}}')).toBe("Bad model");
    expect(readableLlmError('502: {"message":"Upstream failed"}')).toBe("Upstream failed");
  });

  it("passes anything else through", () => {
    expect(readableLlmError("Network error")).toBe("Network error");
    expect(readableLlmError("500: not json")).toBe("500: not json");
    expect(readableLlmError('500: {"detail":"x"}')).toBe('500: {"detail":"x"}');
  });
});
