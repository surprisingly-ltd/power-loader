/**
 * Which span a request names in its headers: the tool call whose synchronous
 * prefix is running, else the turn, else none. Driven through the trace bridge
 * with a fake agent, since the bridge is what opens and closes the spans.
 */
import { describe, expect, it } from "vitest";
import type { Agent, AgentEvent, AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import { attachTraceBridge, type TraceSpan } from "./trace";
import { callSandboxTool, sandboxCallIdPrefix, setSandboxTools } from "./js/sandboxTools";
import {
  clearAmbientRun,
  headersFor,
  setAmbientRun,
  traceHeaders,
  withTraceContext,
} from "./traceHeaders";

function fakeAgent(): { agent: Agent; fire: (event: AgentEvent) => void } {
  const listeners: ((event: AgentEvent) => void)[] = [];
  const agent = {
    subscribe: (listener: (event: AgentEvent) => void) => {
      listeners.push(listener);
    },
  } as unknown as Agent;
  return { agent, fire: (event) => listeners.forEach((l) => l(event)) };
}

const ctx = {
  traceId: "0af7651916cd43dd8448eb211c80319c",
  agentName: "tester",
  model: "test-model",
  conversationId: "chat 1",
};

const agentStart = { type: "agent_start" } as AgentEvent;
const agentEnd = { type: "agent_end", messages: [] } as unknown as AgentEvent;
const toolStart = (id: string, name: string) =>
  ({ type: "tool_execution_start", toolCallId: id, toolName: name, args: {} }) as AgentEvent;
const toolEnd = (id: string, name: string) =>
  ({
    type: "tool_execution_end",
    toolCallId: id,
    toolName: name,
    result: "ok",
    isError: false,
  }) as unknown as AgentEvent;

/** A tool that records the headers it would send, before and after an await. */
function fetchingTool(name: string, seen: Record<string, string>[]): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: Type.Object({}),
    execute: async () => {
      seen.push(traceHeaders());
      await Promise.resolve();
      seen.push(traceHeaders());
      return { content: [{ type: "text", text: "ok" }], details: undefined };
    },
  } as unknown as AgentTool;
}

function spanFor(spans: TraceSpan[], name: string): TraceSpan {
  return spans.find((s) => s.name === name)!;
}

describe("headersFor", () => {
  it("names the span, and the conversation as encoded baggage", () => {
    expect(headersFor({ traceId: "a".repeat(32), spanId: "b".repeat(16), conversationId: "c d" })).toEqual({
      traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01`,
      baggage: "gen_ai.conversation.id=c%20d",
    });
  });

  it("is empty with no span", () => {
    expect(headersFor(undefined)).toEqual({});
  });
});

describe("traceHeaders", () => {
  it("names each tool call's span in its synchronous prefix, and nothing after", async () => {
    const spans: TraceSpan[] = [];
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, (span) => spans.push(span), ctx);
    const seenA: Record<string, string>[] = [];
    const seenB: Record<string, string>[] = [];
    const [a, b] = withTraceContext([fetchingTool("a", seenA), fetchingTool("b", seenB)]);

    fire(agentStart);
    fire(toolStart("t1", "a"));
    fire(toolStart("t2", "b"));
    // Started together, as parallel execution does.
    await Promise.all([a!.execute("t1", {}), b!.execute("t2", {})]);
    fire(toolEnd("t1", "a"));
    fire(toolEnd("t2", "b"));
    fire(agentEnd);

    const spanA = spanFor(spans, "execute_tool a");
    const spanB = spanFor(spans, "execute_tool b");
    expect(seenA[0]!.traceparent).toBe(`00-${ctx.traceId}-${spanA.spanId}-01`);
    expect(seenB[0]!.traceparent).toBe(`00-${ctx.traceId}-${spanB.spanId}-01`);
    expect(seenA[0]!.baggage).toBe("gen_ai.conversation.id=chat%201");
    expect(seenA[1]).toEqual({});
    expect(seenB[1]).toEqual({});
  });

  it("falls back to the turn outside a tool's synchronous prefix", async () => {
    const spans: TraceSpan[] = [];
    const { agent, fire } = fakeAgent();
    const handle = attachTraceBridge(agent, (span) => spans.push(span), ctx);
    setAmbientRun(handle.runSpan);
    const seen: Record<string, string>[] = [];
    const [tool] = withTraceContext([fetchingTool("a", seen)]);

    fire(agentStart);
    fire(toolStart("t1", "a"));
    await tool!.execute("t1", {});
    fire(toolEnd("t1", "a"));
    fire(agentEnd);
    clearAmbientRun(handle.runSpan);

    const root = spans.at(-1)!;
    expect(seen[1]!.traceparent).toBe(`00-${ctx.traceId}-${root.spanId}-01`);
    expect(traceHeaders()).toEqual({});
  });

  it("names a sandbox tools.* call's own span while it runs", async () => {
    const spans: TraceSpan[] = [];
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, (span) => spans.push(span), ctx);
    const seen: Record<string, string>[] = [];
    setSandboxTools(withTraceContext([fetchingTool("echo", seen)]));

    fire(agentStart);
    fire(toolStart("js-1", "js"));
    await callSandboxTool("echo", {}, { callIdPrefix: sandboxCallIdPrefix("js-1") });
    fire(toolEnd("js-1", "js"));
    fire(agentEnd);

    const echo = spanFor(spans, "execute_tool echo");
    expect(echo.parentSpanId).toBe(spanFor(spans, "execute_tool js").spanId);
    expect(seen[0]!.traceparent).toBe(`00-${ctx.traceId}-${echo.spanId}-01`);
  });

  it("closes the span of a sandbox call that was aborted", async () => {
    const spans: TraceSpan[] = [];
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, (span) => spans.push(span), ctx);
    setSandboxTools(withTraceContext([fetchingTool("echo", [])]));
    const controller = new AbortController();
    controller.abort();

    fire(agentStart);
    fire(toolStart("js-1", "js"));
    await expect(
      callSandboxTool("echo", {}, {
        callIdPrefix: sandboxCallIdPrefix("js-1"),
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    fire(toolEnd("js-1", "js"));
    fire(agentEnd);

    expect(spanFor(spans, "execute_tool echo").status?.code).toBe("ERROR");
  });
});
