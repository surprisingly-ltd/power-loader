import { describe, expect, it, vi } from "vitest";
import type {
  AfterToolCallContext,
  AgentTool,
  AgentToolResult,
  BeforeToolCallContext,
} from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import {
  composeAfterToolCall,
  composeBeforeToolCall,
  withAroundToolCall,
} from "./hooks";
import { configureAgent, type ToolCallResultContext } from "./config";
import { callSandboxTool, setSandboxTools } from "./js/sandboxTools";

const TOOL_CALL = { type: "toolCall", id: "t1", name: "notes__add", arguments: {} };

// pi's context, of which the host is shown only the call.
const CTX = {
  assistantMessage: { content: [] },
  toolCall: TOOL_CALL,
  args: { text: "milk" },
} as unknown as BeforeToolCallContext;
const CALL = { toolName: "notes__add", toolCallId: "t1", args: { text: "milk" } };

function afterCtx(text: string, isError = false): AfterToolCallContext {
  return {
    toolCall: TOOL_CALL,
    args: { text: "milk" },
    result: { content: [{ type: "text", text }] },
    isError,
  } as unknown as AfterToolCallContext;
}

describe("composeBeforeToolCall", () => {
  it("returns the guard unchanged when there is no host hook", () => {
    const guard = vi.fn();
    expect(composeBeforeToolCall(guard, undefined)).toBe(guard);
  });

  it("blocks on the guard without consulting the host", async () => {
    const guard = vi.fn(async () => ({ block: true, reason: "no parallel todos" }));
    const host = vi.fn(async () => undefined);

    const result = await composeBeforeToolCall(guard, host)(CTX);

    expect(result).toEqual({ block: true, reason: "no parallel todos" });
    expect(host).not.toHaveBeenCalled();
  });

  it("consults the host when the guard allows, returning the host's decision", async () => {
    const guard = vi.fn(async () => undefined);
    const host = vi.fn(async () => ({ block: true, reason: "denied by user" }));

    const result = await composeBeforeToolCall(guard, host)(CTX);

    expect(result).toEqual({ block: true, reason: "denied by user" });
    expect(guard).toHaveBeenCalledOnce();
    expect(host).toHaveBeenCalledOnce();
  });

  it("allows when both the guard and the host allow", async () => {
    const composed = composeBeforeToolCall(
      async () => undefined,
      async () => undefined,
    );
    expect(await composed(CTX)).toBeUndefined();
  });

  it("shows the host the call in the terms a sandbox call uses, with the signal", async () => {
    const signal = new AbortController().signal;
    const guard = vi.fn(async () => undefined);
    const host = vi.fn(async () => undefined);

    await composeBeforeToolCall(guard, host)(CTX, signal);

    expect(guard).toHaveBeenCalledWith(CTX, signal);
    expect(host).toHaveBeenCalledWith(CALL, signal);
  });
});

describe("composeAfterToolCall", () => {
  it("returns the eviction hook unchanged when there is no host hook", () => {
    const evict = vi.fn();
    expect(composeAfterToolCall(evict, undefined)).toBe(evict);
  });

  it("shows the host the evicted result, not the original", async () => {
    const evict = async () => ({ content: [{ type: "text" as const, text: "evicted" }] });
    const seen: string[] = [];
    const host = async (context: ToolCallResultContext) => {
      const [block] = context.result.content;
      if (block?.type === "text") seen.push(block.text);
      return undefined;
    };

    await composeAfterToolCall(evict, host)(afterCtx("original"));

    expect(seen).toEqual(["evicted"]);
  });

  it("lets the host's overrides win field-by-field over the eviction's", async () => {
    const evict = async () => ({
      content: [{ type: "text" as const, text: "evicted" }],
      isError: false,
    });
    const host = async () => ({ isError: true });

    const result = await composeAfterToolCall(evict, host)(afterCtx("original"));

    expect(result).toEqual({
      content: [{ type: "text", text: "evicted" }],
      isError: true,
    });
  });

  it("keeps the eviction's result when the host overrides nothing", async () => {
    const evicted = { content: [{ type: "text" as const, text: "evicted" }] };

    const result = await composeAfterToolCall(
      async () => evicted,
      async () => undefined,
    )(afterCtx("original"));

    expect(result).toEqual(evicted);
  });

  it("shows the host the call and its untouched result when eviction rewrites nothing", async () => {
    const context = afterCtx("original", true);
    const host = vi.fn(async () => undefined);

    await composeAfterToolCall(async () => undefined, host)(context);

    expect(host).toHaveBeenCalledWith(
      { ...CALL, result: context.result, isError: true },
      undefined,
    );
  });
});

function tool(name: string, execute?: AgentTool["execute"]): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: Type.Object({}, { additionalProperties: false }),
    execute:
      execute ??
      (async () => ({ content: [{ type: "text", text: "ok" }], details: undefined })),
  } as unknown as AgentTool;
}

describe("withAroundToolCall", () => {
  it("returns the tools untouched when no host hook is set", () => {
    const tools = [tool("grep")];
    expect(withAroundToolCall(tools, undefined)).toBe(tools);
  });

  it("wraps the call, and is told which call it is wrapping", async () => {
    const seen: unknown[] = [];
    const [wrapped] = withAroundToolCall([tool("grep")], async (context, run) => {
      seen.push(context);
      return run();
    });

    const result = await wrapped!.execute("t1", { pattern: "x" });

    expect(seen).toEqual([{ toolName: "grep", toolCallId: "t1", args: { pattern: "x" } }]);
    expect(result.content).toEqual([{ type: "text", text: "ok" }]);
  });

  it("holds scope for the whole call, not just its ends", async () => {
    const order: string[] = [];
    const [wrapped] = withAroundToolCall(
      [
        tool("grep", async () => {
          order.push("during");
          return { content: [{ type: "text", text: "ok" }], details: undefined };
        }),
      ],
      async (_context, run) => {
        order.push("before");
        try {
          return await run();
        } finally {
          order.push("after");
        }
      },
    );

    await wrapped!.execute("t1", {});

    expect(order).toEqual(["before", "during", "after"]);
  });

  it("passes the signal and update callback through untouched", async () => {
    const controller = new AbortController();
    let received: { signal?: AbortSignal; onUpdate?: unknown } = {};
    const [wrapped] = withAroundToolCall(
      [
        tool("grep", async (_id, _params, signal, onUpdate) => {
          received = { signal, onUpdate };
          return { content: [{ type: "text", text: "ok" }], details: undefined };
        }),
      ],
      (_context, run) => run(),
    );

    const onUpdate = () => {};
    await wrapped!.execute("t1", {}, controller.signal, onUpdate);

    expect(received.signal).toBe(controller.signal);
    expect(received.onUpdate).toBe(onUpdate);
  });

  it("surfaces a failing tool as a rejection the hook can see and must rethrow", async () => {
    let observed: unknown;
    const [wrapped] = withAroundToolCall(
      [
        tool("grep", async () => {
          throw new Error("kapow");
        }),
      ],
      async (_context, run) => {
        try {
          return await run();
        } catch (error) {
          observed = error;
          throw error;
        }
      },
    );

    await expect(wrapped!.execute("t1", {})).rejects.toThrow("kapow");
    expect(observed).toBeInstanceOf(Error);
  });

  it("lets a hook substitute a result by not running the call", async () => {
    let ran = false;
    const [wrapped] = withAroundToolCall(
      [
        tool("grep", async () => {
          ran = true;
          return { content: [{ type: "text", text: "ok" }], details: undefined };
        }),
      ],
      async () =>
        ({
          content: [{ type: "text", text: "substituted" }],
          details: undefined,
        }) as AgentToolResult<unknown>,
    );

    const result = await wrapped!.execute("t1", {});

    expect(ran).toBe(false);
    expect(result.content).toEqual([{ type: "text", text: "substituted" }]);
  });

  it("fires for a sandbox tools.* call", async () => {
    configureAgent({ model: "test-model", apiBase: "http://test" });
    const seen: string[] = [];
    // The wrapped tools are what build.ts registers with the sandbox.
    setSandboxTools(
      withAroundToolCall([tool("grep")], async (context, run) => {
        seen.push(context.toolName);
        return run();
      }),
    );

    await expect(callSandboxTool("grep", {})).resolves.toBe("ok");
    expect(seen).toEqual(["grep"]);
  });
});
