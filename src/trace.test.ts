/**
 * The trace bridge's mapping from pi events to finished spans.
 *
 * Driven through a fake agent, same as agentEvents.test.ts: the bridge is
 * pure translation plus open-span bookkeeping, and what's worth pinning down —
 * parenting, emission order, the root-arrives-last contract, the caps — is
 * deterministic against a replayed event sequence and nothing else.
 */
import { describe, expect, it, vi } from "vitest";
import type { Agent, AgentEvent, AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import {
  attachTraceBridge,
  interruptTraces,
  resolveTraceRunContext,
  TRACE_MAX_ATTR_CHARS,
  TRACE_MAX_SPANS,
  type TraceSpan,
} from "./trace";
import { createTaskTool } from "./tools/task";
import { callSandboxTool, sandboxCallIdPrefix, setSandboxTools } from "./js/sandboxTools";

const FROM_JS_1 = { callIdPrefix: sandboxCallIdPrefix("js-1") };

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

const ctx = {
  traceId: "0af7651916cd43dd8448eb211c80319c",
  parentSpanId: "b7ad6b7169203331",
  agentName: "tester",
  model: "test-model",
};

const agentStart = { type: "agent_start" } as AgentEvent;
const agentEnd = { type: "agent_end", messages: [] } as unknown as AgentEvent;
const assistantStart = {
  type: "message_start",
  message: { role: "assistant" },
} as unknown as AgentEvent;

function usage(input: number, output: number) {
  return {
    input,
    output,
    cacheRead: 3,
    cacheWrite: 4,
    totalTokens: input + output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.05 },
  };
}

function assistantEnd(opts: {
  text?: string;
  toolCalls?: { id: string; name: string }[];
  stopReason?: string;
  errorMessage?: string;
  usage?: ReturnType<typeof usage>;
}): AgentEvent {
  return {
    type: "message_end",
    message: {
      role: "assistant",
      stopReason:
        opts.stopReason ?? (opts.toolCalls?.length ? "toolUse" : "stop"),
      errorMessage: opts.errorMessage,
      usage: opts.usage,
      content: [
        ...(opts.text ? [{ type: "text", text: opts.text }] : []),
        ...(opts.toolCalls ?? []).map((tc) => ({
          type: "toolCall",
          id: tc.id,
          name: tc.name,
          arguments: {},
        })),
      ],
    },
  } as unknown as AgentEvent;
}

function toolStart(id: string, name: string, args: unknown = {}): AgentEvent {
  return {
    type: "tool_execution_start",
    toolCallId: id,
    toolName: name,
    args,
  } as unknown as AgentEvent;
}

function toolEnd(
  id: string,
  name: string,
  text: string,
  isError = false,
  details: unknown = undefined,
): AgentEvent {
  return {
    type: "tool_execution_end",
    toolCallId: id,
    toolName: name,
    result: { content: [{ type: "text", text }], details },
    isError,
  } as unknown as AgentEvent;
}

function collect(): { spans: TraceSpan[]; sink: (span: TraceSpan) => void } {
  const spans: TraceSpan[] = [];
  return { spans, sink: (span) => spans.push(span) };
}

describe("attachTraceBridge — a full run", () => {
  it("emits chat and tool spans parented to a root that arrives last", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(assistantStart);
    fire(
      assistantEnd({
        text: "Writing two files.",
        toolCalls: [
          { id: "t1", name: "write_file" },
          { id: "t2", name: "read_file" },
        ],
        usage: usage(100, 20),
      }),
    );
    fire(toolStart("t1", "write_file", { file_path: "/a" }));
    fire(toolStart("t2", "read_file", { file_path: "/b" }));
    // Parallel execution: completions arrive in REVERSE start order.
    fire(toolEnd("t2", "read_file", "b"));
    fire(toolEnd("t1", "write_file", "wrote /a"));
    fire(assistantStart);
    fire(assistantEnd({ text: "Done.", usage: usage(150, 10) }));
    fire(agentEnd);

    expect(spans.map((s) => s.name)).toEqual([
      "chat test-model",
      "execute_tool read_file",
      "execute_tool write_file",
      "chat test-model",
      "invoke_agent tester",
    ]);

    const root = spans.at(-1)!;
    expect(root.status).toEqual({ code: "OK" });
    expect(root.parentSpanId).toBe(ctx.parentSpanId);
    expect(root.attributes).toMatchObject({
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.agent.name": "tester",
      "gen_ai.request.model": "test-model",
    });
    expect(root.attributes["aquarium.spans.dropped"]).toBeUndefined();
    for (const span of spans.slice(0, -1)) {
      expect(span.parentSpanId).toBe(root.spanId);
      expect(span.traceId).toBe(ctx.traceId);
    }

    const firstChat = spans[0]!;
    expect(firstChat.attributes).toMatchObject({
      "gen_ai.operation.name": "chat",
      "gen_ai.usage.input_tokens": 100,
      "gen_ai.usage.output_tokens": 20,
      "aquarium.usage.cache_read_tokens": 3,
      "aquarium.usage.cache_write_tokens": 4,
      "aquarium.usage.cost_usd": 0.05,
      "gen_ai.response.finish_reasons": ["toolUse"],
    });
    expect(firstChat.attributes["gen_ai.output.messages"]).toBe(
      'Writing two files.\n[{"id":"t1","name":"write_file"},{"id":"t2","name":"read_file"}]',
    );
    expect(firstChat.status).toEqual({ code: "OK" });

    const writeSpan = spans[2]!;
    expect(writeSpan.attributes).toMatchObject({
      "gen_ai.operation.name": "execute_tool",
      "gen_ai.tool.name": "write_file",
      "gen_ai.tool.call.id": "t1",
      "gen_ai.tool.call.arguments": '{"file_path":"/a"}',
      "gen_ai.tool.call.result": '[{"type":"text","text":"wrote /a"}]',
    });
  });
});

describe("attachTraceBridge — failures", () => {
  it("keeps usage on an error-stopped chat span and marks it and the root ERROR", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(assistantStart);
    fire(
      assistantEnd({
        stopReason: "error",
        errorMessage: "boom",
        usage: usage(10, 0),
      }),
    );
    fire(agentEnd);

    const [chat, root] = spans as [TraceSpan, TraceSpan];
    // Tokens spent on the failed request are still spent — the same reasoning
    // as agentEvents' usage-before-error-branch note.
    expect(chat.attributes).toMatchObject({
      "gen_ai.usage.input_tokens": 10,
      "gen_ai.usage.output_tokens": 0,
      "gen_ai.response.finish_reasons": ["error"],
    });
    expect(chat.status).toEqual({ code: "ERROR", message: "boom" });
    expect(root.status).toEqual({ code: "ERROR", message: "boom" });
  });

  it("marks an ERROR tool span with the first line of the error's text", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(toolStart("t1", "grep"));
    fire(toolEnd("t1", "grep", "no matches\nsearched 3 files", true));
    fire(agentEnd);

    expect(spans[0]!.status).toEqual({ code: "ERROR", message: "no matches" });
    // Tool errors are the tool's business, not the run's: root stays OK.
    expect(spans.at(-1)!.status).toEqual({ code: "OK" });
  });

  it("caps an ERROR tool span's message like any other long value", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(toolStart("t1", "grep"));
    fire(toolEnd("t1", "grep", "x".repeat(TRACE_MAX_ATTR_CHARS + 100), true));
    fire(agentEnd);

    expect(spans[0]!.status!.message).toBe(
      "x".repeat(TRACE_MAX_ATTR_CHARS) + "… [truncated]",
    );
  });

  it("treats a stopped run as finished, and says it was stopped on the root", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(assistantStart);
    fire(assistantEnd({ stopReason: "aborted", errorMessage: "Request was aborted" }));
    fire(agentEnd);

    const [chat, root] = spans as [TraceSpan, TraceSpan];
    expect(chat.status).toEqual({ code: "OK" });
    expect(root.status).toEqual({ code: "OK" });
    expect(chat.attributes["gen_ai.response.finish_reasons"]).toEqual(["aborted"]);
    expect(root.attributes["gen_ai.response.finish_reasons"]).toEqual(["aborted"]);
  });

  it("closes a still-open tool span as ERROR before the root at agent_end", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(toolStart("t1", "slow_tool", { n: 1 }));
    fire(agentEnd);

    expect(spans.map((s) => s.name)).toEqual([
      "execute_tool slow_tool",
      "invoke_agent tester",
    ]);
    expect(spans[0]!.status).toEqual({
      code: "ERROR",
      message: "unfinished at run end",
    });
    expect(spans[0]!.attributes).toMatchObject({
      "gen_ai.tool.call.id": "t1",
      "gen_ai.tool.call.arguments": '{"n":1}',
    });
  });
});

describe("attachTraceBridge — sink safety", () => {
  it("loses only the span whose sink call threw", () => {
    const spans: TraceSpan[] = [];
    let calls = 0;
    const sink = (span: TraceSpan) => {
      calls += 1;
      if (calls === 2) throw new Error("sink broke");
      spans.push(span);
    };
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(assistantStart);
    fire(assistantEnd({ toolCalls: [{ id: "t1", name: "grep" }] }));
    fire(toolStart("t1", "grep"));
    fire(toolEnd("t1", "grep", "ok")); // the throwing call — this span is lost
    fire(assistantStart);
    fire(assistantEnd({ text: "Done." }));
    fire(agentEnd);

    expect(spans.map((s) => s.name)).toEqual([
      "chat test-model",
      "chat test-model",
      "invoke_agent tester",
    ]);
    expect(spans.at(-1)!.status).toEqual({ code: "OK" });
  });
});

/** A subagent that is a subscription plus a scripted prompt(): calling it
 *  replays `script` to the listeners, the way a real run would fire them. */
function fakeSubagent(script: AgentEvent[]): Agent {
  const listeners: ((event: AgentEvent) => void)[] = [];
  return {
    subscribe: (listener: (event: AgentEvent) => void) => {
      listeners.push(listener);
    },
    abort: () => {},
    prompt: async () => {
      for (const event of script) listeners.forEach((l) => l(event));
    },
    state: {
      messages: [
        {
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "text", text: "done" }],
        },
      ],
    },
  } as unknown as Agent;
}

describe("attachTraceBridge — task subagents", () => {
  it("nests the subagent's root under the parent's open task tool span", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    const handle = attachTraceBridge(agent, sink, ctx);

    const tool = createTaskTool({
      createSubagent: () =>
        fakeSubagent([
          agentStart,
          assistantStart,
          assistantEnd({ text: "done", usage: usage(5, 1) }),
          agentEnd,
        ]),
      emit: () => {},
      trace: {
        sink,
        traceId: ctx.traceId,
        agentName: ctx.agentName,
        model: ctx.model,
        spanIdForToolCall: (id) => handle.spanIdForToolCall(id),
      },
    });

    fire(agentStart);
    fire(toolStart("task-1", "task", { description: "do it" }));
    await tool.execute("task-1", {
      description: "do it",
      subagent_type: "general-purpose",
    });
    fire(toolEnd("task-1", "task", "done"));
    fire(agentEnd);

    expect(spans.map((s) => s.name)).toEqual([
      "chat test-model",
      "invoke_agent tester/task",
      "execute_tool task",
      "invoke_agent tester",
    ]);
    const [subChat, subRoot, taskSpan, parentRoot] = spans as [
      TraceSpan,
      TraceSpan,
      TraceSpan,
      TraceSpan,
    ];
    // One trace, two runs: the subagent's root hangs off the task span that
    // was open while it ran, and its chat span hangs off that root.
    expect(subRoot.traceId).toBe(ctx.traceId);
    expect(subRoot.parentSpanId).toBe(taskSpan.spanId);
    expect(subChat.parentSpanId).toBe(subRoot.spanId);
    expect(taskSpan.parentSpanId).toBe(parentRoot.spanId);
    expect(subRoot.status).toEqual({ code: "OK" });
  });

  it("hands the subagent its own run span for its LLM request headers", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    const handle = attachTraceBridge(agent, sink, ctx);
    let seen: string | undefined;

    const tool = createTaskTool({
      createSubagent: (runSpan) => {
        const { agent: subagent, fire: fireSub } = fakeAgent();
        return Object.assign(subagent, {
          abort: () => {},
          // Read mid-run, as the subagent's stream function would.
          prompt: async () => {
            fireSub(agentStart);
            seen = runSpan?.()?.spanId;
            fireSub(agentEnd);
          },
          state: { messages: [] },
        });
      },
      emit: () => {},
      trace: {
        sink,
        traceId: ctx.traceId,
        agentName: ctx.agentName,
        model: ctx.model,
        spanIdForToolCall: (id) => handle.spanIdForToolCall(id),
      },
    });

    fire(agentStart);
    fire(toolStart("task-1", "task", {}));
    await tool.execute("task-1", { description: "do it", subagent_type: "general-purpose" });
    fire(toolEnd("task-1", "task", "done"));
    fire(agentEnd);

    expect(seen).toBe(spans.find((s) => s.name === "invoke_agent tester/task")!.spanId);
  });

  it("runs untraced when no trace context is threaded", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    const tool = createTaskTool({
      createSubagent: () =>
        fakeSubagent([
          agentStart,
          assistantStart,
          assistantEnd({ text: "done" }),
          agentEnd,
        ]),
      emit: () => {},
    });

    fire(agentStart);
    fire(toolStart("task-1", "task", {}));
    await tool.execute("task-1", {
      description: "do it",
      subagent_type: "general-purpose",
    });
    fire(toolEnd("task-1", "task", "done"));
    fire(agentEnd);

    // Only the parent's own spans: the subagent ran, but nothing traced it.
    expect(spans.map((s) => s.name)).toEqual([
      "execute_tool task",
      "invoke_agent tester",
    ]);
  });
});

function sandboxableTool(name: string, opts?: { throwWith?: string }): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: Type.Object({}),
    execute: async () => {
      if (opts?.throwWith) throw new Error(opts.throwWith);
      return { content: [{ type: "text", text: "hi" }], details: undefined };
    },
  } as unknown as AgentTool;
}

describe("attachTraceBridge — sandbox tool calls", () => {
  it("emits nothing for a sandbox call with no js run open", async () => {
    const { spans, sink } = collect();
    const { agent } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    setSandboxTools([sandboxableTool("echo")]);
    await expect(callSandboxTool("echo", {}, FROM_JS_1)).resolves.toBe("hi");
    expect(spans).toEqual([]);
  });

  it("parents a tools.call span under the open js tool span", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    setSandboxTools([sandboxableTool("echo")]);
    fire(agentStart);
    fire(toolStart("js-1", "js", { code: "tools.echo({})" }));
    await callSandboxTool("echo", { greeting: true }, FROM_JS_1);
    fire(toolEnd("js-1", "js", "ok"));
    fire(agentEnd);

    expect(spans.map((s) => s.name)).toEqual([
      "execute_tool echo",
      "execute_tool js",
      "invoke_agent tester",
    ]);
    const [echoSpan, jsSpan] = spans as [TraceSpan, TraceSpan];
    expect(echoSpan.parentSpanId).toBe(jsSpan.spanId);
    expect(echoSpan.attributes).toMatchObject({
      "gen_ai.operation.name": "execute_tool",
      "gen_ai.tool.name": "echo",
      "aquarium.tool.sandbox": true,
      "gen_ai.tool.call.arguments": '{"greeting":true}',
      "gen_ai.tool.call.result": '"hi"',
    });
    expect(echoSpan.status).toEqual({ code: "OK" });
  });

  it("keeps the calls of overlapping js runs under their own spans", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    setSandboxTools([sandboxableTool("echo")]);
    fire(agentStart);
    fire(toolStart("js-a", "js", {}));
    fire(toolStart("js-b", "js", {}));
    await callSandboxTool("echo", { from: "a" }, { callIdPrefix: sandboxCallIdPrefix("js-a") });
    await callSandboxTool("echo", { from: "b" }, { callIdPrefix: sandboxCallIdPrefix("js-b") });
    // The later run ends first, and the earlier one carries on making calls.
    fire(toolEnd("js-b", "js", "ok"));
    await callSandboxTool("echo", { from: "a, later" }, { callIdPrefix: sandboxCallIdPrefix("js-a") });
    fire(toolEnd("js-a", "js", "ok"));
    fire(agentEnd);

    const spanOfRun = (id: string) =>
      spans.find((s) => s.attributes["gen_ai.tool.call.id"] === id)!.spanId;
    const parentOfCall = (from: string) =>
      spans.find((s) => s.attributes["gen_ai.tool.call.arguments"] === JSON.stringify({ from }))
        ?.parentSpanId;
    expect(parentOfCall("a")).toBe(spanOfRun("js-a"));
    expect(parentOfCall("b")).toBe(spanOfRun("js-b"));
    expect(parentOfCall("a, later")).toBe(spanOfRun("js-a"));
  });

  it("records what the script received, details included", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    setSandboxTools([
      {
        ...sandboxableTool("rows"),
        execute: async () => ({
          content: [{ type: "text", text: "2 rows" }],
          details: { rows: [1, 2] },
        }),
      } as unknown as AgentTool,
    ]);
    fire(agentStart);
    fire(toolStart("js-1", "js", {}));
    await callSandboxTool("rows", {}, FROM_JS_1);
    fire(toolEnd("js-1", "js", "ok"));
    fire(agentEnd);

    expect(spans[0]!.attributes["gen_ai.tool.call.result"]).toBe('{"rows":[1,2]}');
  });

  it("marks a throwing sandbox tool's span ERROR and stops tracing when the js run ends", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    setSandboxTools([sandboxableTool("boomer", { throwWith: "kapow" })]);
    fire(agentStart);
    fire(toolStart("js-1", "js", {}));
    await expect(callSandboxTool("boomer", {}, FROM_JS_1)).rejects.toThrow("kapow");
    fire(toolEnd("js-1", "js", "ok"));
    // The emitter is unhooked with its js span: a straggler call after the
    // run's end must not attach to a span that has already been emitted.
    await expect(callSandboxTool("boomer", {}, FROM_JS_1)).rejects.toThrow("kapow");
    fire(agentEnd);

    expect(spans.map((s) => s.name)).toEqual([
      "execute_tool boomer",
      "execute_tool js",
      "invoke_agent tester",
    ]);
    expect(spans[0]!.status).toEqual({ code: "ERROR", message: "kapow" });
  });
});

describe("attachTraceBridge — what a tool result records", () => {
  it("records the content the model saw, not the tool's details", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(toolStart("t1", "query"));
    fire(toolEnd("t1", "query", "2 rows", false, { rows: ["secret"] }));
    fire(agentEnd);

    expect(spans[0]!.attributes["gen_ai.tool.call.result"]).toBe(
      '[{"type":"text","text":"2 rows"}]',
    );
  });
});

describe("interruptTraces", () => {
  it("closes what's open as ERROR with the reason, and the root last", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(toolStart("t1", "slow_tool"));
    fire(assistantStart);
    interruptTraces("page closed");

    expect(spans.map((s) => [s.name, s.status])).toEqual([
      ["chat test-model", { code: "ERROR", message: "page closed" }],
      ["execute_tool slow_tool", { code: "ERROR", message: "page closed" }],
      ["invoke_agent tester", { code: "ERROR", message: "page closed" }],
    ]);
    expect(spans.at(-1)!.spanId).toBe(spans.at(-1)!.runId);
    expect(spans.every((s) => s.runId === spans.at(-1)!.spanId)).toBe(true);
  });

  it("closes a subagent's run before its parent's", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    const handle = attachTraceBridge(agent, sink, ctx);

    const tool = createTaskTool({
      createSubagent: () => {
        const { agent: subagent, fire: fireSub } = fakeAgent();
        return Object.assign(subagent, {
          abort: () => {},
          prompt: async () => {
            fireSub(agentStart);
            interruptTraces("page closed");
          },
          state: { messages: [] },
        });
      },
      emit: () => {},
      trace: {
        sink,
        traceId: ctx.traceId,
        agentName: ctx.agentName,
        model: ctx.model,
        spanIdForToolCall: (id) => handle.spanIdForToolCall(id),
      },
    });

    fire(agentStart);
    fire(toolStart("task-1", "task", {}));
    await tool.execute("task-1", { description: "do it", subagent_type: "general-purpose" });

    expect(spans.map((s) => s.name)).toEqual([
      "invoke_agent tester/task",
      "execute_tool task",
      "invoke_agent tester",
    ]);
    expect(spans[0]!.parentSpanId).toBe(spans[1]!.spanId);
  });

  it("closes an open sandbox call, and ignores it when it settles later", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    let settle!: () => void;
    setSandboxTools([
      {
        ...sandboxableTool("slow"),
        execute: () =>
          new Promise((resolve) => {
            settle = () => resolve({ content: [{ type: "text", text: "late" }], details: undefined });
          }),
      } as unknown as AgentTool,
    ]);
    fire(agentStart);
    fire(toolStart("js-1", "js", {}));
    const call = callSandboxTool("slow", {}, FROM_JS_1);
    await vi.waitFor(() => expect(settle).toBeDefined());
    interruptTraces("page closed");

    const names = ["execute_tool slow", "execute_tool js", "invoke_agent tester"];
    expect(spans.map((s) => s.name)).toEqual(names);
    expect(spans[0]!.status).toEqual({ code: "ERROR", message: "page closed" });

    settle();
    await call;
    expect(spans.map((s) => s.name)).toEqual(names);
  });

  it("delivers nothing more if the run carries on", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(toolStart("t1", "slow_tool"));
    interruptTraces("page closed");
    const delivered = spans.length;

    fire(toolEnd("t1", "slow_tool", "ok"));
    fire(assistantStart);
    fire(assistantEnd({ text: "Done." }));
    fire(agentEnd);
    interruptTraces("page closed");

    expect(spans.length).toBe(delivered);
  });

  it("leaves a run that ended normally alone", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(agentEnd);
    interruptTraces("page closed");

    expect(spans).toHaveLength(1);
    expect(spans[0]!.status).toEqual({ code: "OK" });
  });
});

describe("attachTraceBridge — limits", () => {
  it("truncates an oversized tool result with the marker", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(toolStart("t1", "read_file"));
    fire(toolEnd("t1", "read_file", "x".repeat(TRACE_MAX_ATTR_CHARS + 100)));
    fire(agentEnd);

    const result = spans[0]!.attributes["gen_ai.tool.call.result"] as string;
    expect(result.endsWith("… [truncated]")).toBe(true);
    expect(result.length).toBe(TRACE_MAX_ATTR_CHARS + "… [truncated]".length);
  });

  it("drops spans beyond the cap and counts them on the root", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    const extra = 5;
    for (let i = 0; i < TRACE_MAX_SPANS + extra; i++) {
      fire(toolStart(`t${i}`, "grep"));
      fire(toolEnd(`t${i}`, "grep", "ok"));
    }
    fire(agentEnd);

    // The cap holds for non-root spans; the root still arrives, carrying the
    // count of what it cost.
    expect(spans.length).toBe(TRACE_MAX_SPANS + 1);
    const root = spans.at(-1)!;
    expect(root.name).toBe("invoke_agent tester");
    expect(root.attributes["aquarium.spans.dropped"]).toBe(extra);
  });
});

describe("runId — which run a span belongs to", () => {
  it("stamps every span of a run with its root's span id", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(assistantStart);
    fire(assistantEnd({ text: "hi" }));
    fire(toolStart("t1", "grep"));
    fire(toolEnd("t1", "grep", "ok"));
    fire(agentEnd);

    const root = spans.at(-1)!;
    // The root identifies itself by carrying its own id, which is what makes
    // "spanId === runId" a complete test rather than a heuristic.
    expect(root.runId).toBe(root.spanId);
    expect(spans.every((s) => s.runId === root.spanId)).toBe(true);
  });

  it("separates a subagent's run from its parent's, and still ends with the outermost root", async () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    const handle = attachTraceBridge(agent, sink, ctx);

    const tool = createTaskTool({
      createSubagent: () =>
        fakeSubagent([
          agentStart,
          assistantStart,
          assistantEnd({ text: "done" }),
          agentEnd,
        ]),
      emit: () => {},
      trace: {
        sink,
        traceId: ctx.traceId,
        agentName: ctx.agentName,
        model: ctx.model,
        spanIdForToolCall: (id) => handle.spanIdForToolCall(id),
      },
    });

    fire(agentStart);
    fire(toolStart("task-1", "task", {}));
    await tool.execute("task-1", {
      description: "do it",
      subagent_type: "general-purpose",
    });
    fire(toolEnd("task-1", "task", "done"));
    fire(agentEnd);

    const [subChat, subRoot, taskSpan, parentRoot] = spans as TraceSpan[];
    // Two runs in one trace: the nested one's spans carry its own runId, so a
    // sink bucketing by runId never mixes them even though they interleave.
    expect(subChat.runId).toBe(subRoot.spanId);
    expect(subRoot.runId).toBe(subRoot.spanId);
    expect(taskSpan.runId).toBe(parentRoot.spanId);
    expect(subRoot.runId).not.toBe(parentRoot.runId);
    // The nested root arrives mid-stream; the outermost one is genuinely last.
    expect(spans.at(-1)).toBe(parentRoot);
  });
});

describe("resolveTraceRunContext — the host's half of the context", () => {
  const traceId = "0af7651916cd43dd8448eb211c80319c";
  const spanId = "b7ad6b7169203331";

  it("takes well-formed ids as given", () => {
    expect(resolveTraceRunContext({ traceId, parentSpanId: spanId })).toEqual({
      traceId,
      parentSpanId: spanId,
      valid: true,
    });
  });

  it("mints a trace id when the host supplies none, and stays valid", () => {
    const resolved = resolveTraceRunContext(undefined);
    expect(resolved.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(resolved.parentSpanId).toBeUndefined();
    expect(resolved.valid).toBe(true);
  });

  it("discards a malformed id rather than emitting it, and says so", () => {
    // Wrong width, uppercase and non-hex are all the same mistake: an id that
    // would be rejected far downstream, long after the run it described.
    for (const bad of [spanId, traceId.toUpperCase(), "not-an-id", ""]) {
      const resolved = resolveTraceRunContext({ traceId: bad });
      expect(resolved.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(resolved.traceId).not.toBe(bad);
      expect(resolved.valid).toBe(false);
    }
    const parent = resolveTraceRunContext({ traceId, parentSpanId: traceId });
    expect(parent.parentSpanId).toBeUndefined();
    expect(parent.valid).toBe(false);
  });
});

describe("attachTraceBridge — a host-supplied parent", () => {
  it("hangs the run's root under it, and the root still ends the run", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(agentEnd);

    const root = spans.at(-1)!;
    expect(root.parentSpanId).toBe(ctx.parentSpanId);
    // The reason `spanId === runId` is the documented test: with a host parent
    // the outermost root has a parentSpanId like any other span.
    expect(root.spanId).toBe(root.runId);
  });

  it("flags a run whose host context had to be discarded", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, { ...ctx, hostContextInvalid: true });

    fire(agentStart);
    fire(agentEnd);

    expect(spans.at(-1)!.attributes["aquarium.trace.host_context_invalid"]).toBe(
      true,
    );
  });
});

describe("attachTraceBridge — the conversation and the turn", () => {
  const userEnd = (content: unknown) =>
    ({ type: "message_end", message: { role: "user", content } }) as unknown as AgentEvent;

  it("stamps the conversation id on every span", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, { ...ctx, conversationId: "chat-1" });

    fire(agentStart);
    fire(assistantStart);
    fire(assistantEnd({ toolCalls: [{ id: "t1", name: "grep" }] }));
    fire(toolStart("t1", "grep"));
    fire(toolEnd("t1", "grep", "ok"));
    fire(agentEnd);

    expect(spans).toHaveLength(3);
    for (const span of spans) {
      expect(span.attributes["gen_ai.conversation.id"]).toBe("chat-1");
    }
  });

  it("records the prompt and the final reply on the root", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(userEnd([{ type: "text", text: "How many?" }, { type: "image" }]));
    fire(assistantStart);
    fire(assistantEnd({ text: "Let me look.", toolCalls: [{ id: "t1", name: "grep" }] }));
    fire(toolStart("t1", "grep"));
    fire(toolEnd("t1", "grep", "ok"));
    fire(assistantStart);
    fire(assistantEnd({ text: "Three." }));
    fire(agentEnd);

    expect(spans.at(-1)!.attributes).toMatchObject({
      "gen_ai.input.messages": "How many?",
      "gen_ai.output.messages": "Three.",
    });
  });

  it("leaves out a reply the run never gave", () => {
    const { spans, sink } = collect();
    const { agent, fire } = fakeAgent();
    attachTraceBridge(agent, sink, ctx);

    fire(agentStart);
    fire(userEnd("Hello"));
    fire(assistantStart);
    fire(assistantEnd({ text: "Hmm.", toolCalls: [{ id: "t1", name: "grep" }] }));
    fire(assistantStart);
    fire(assistantEnd({ stopReason: "error", errorMessage: "boom" }));
    fire(agentEnd);

    const root = spans.at(-1)!;
    expect(root.attributes["gen_ai.input.messages"]).toBe("Hello");
    // The last assistant message is the reply, and this one has no text: an
    // earlier message's text would misreport what the run answered.
    expect(root.attributes["gen_ai.output.messages"]).toBeUndefined();
  });
});
