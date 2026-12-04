import { describe, it, expect, beforeEach, vi } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import { configureAgent, type AgentConfig } from "../config";
import {
  callSandboxTool,
  clearSandboxSpanEmitter,
  sandboxCallIdPrefix,
  sandboxToolNames,
  setSandboxSpanEmitter,
  setSandboxTools,
  type SandboxSpanEmitter,
  type SandboxToolCall,
  type SandboxToolCallEnd,
} from "./sandboxTools";

type ReportedCall = SandboxToolCall & Partial<SandboxToolCallEnd>;

const JS_CALL = "js-1";
const FROM_JS_CALL = { callIdPrefix: sandboxCallIdPrefix(JS_CALL) };

/** An emitter that records each call, completed with its end once it ends. */
function recorder(): { calls: ReportedCall[]; emitter: SandboxSpanEmitter } {
  const calls: ReportedCall[] = [];
  const emitter: SandboxSpanEmitter = (call) => {
    const record: ReportedCall = { ...call };
    calls.push(record);
    return (end) => Object.assign(record, end);
  };
  return { calls, emitter };
}

function tool(name: string, text = "ok"): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: Type.Object({}),
    execute: async () => ({ content: [{ type: "text", text }], details: undefined }),
  };
}

function configure(overrides: Partial<AgentConfig> = {}): void {
  configureAgent({
    model: "test-model",
    apiBase: "http://localhost/api/llm",
    ...overrides,
  } as AgentConfig);
}

describe("setSandboxTools", () => {
  beforeEach(() => configure());

  it("admits every tool by default, under its own name", () => {
    setSandboxTools([tool("weather__get_forecast"), tool("grep")]);
    expect(sandboxToolNames().sort()).toEqual(["grep", "weather__get_forecast"]);
  });

  it("applies the host's filter", () => {
    configure({ sandboxTools: (tools) => tools.filter((t) => t.name !== "grep") });
    setSandboxTools([tool("weather__get_forecast"), tool("grep")]);
    expect(sandboxToolNames()).toEqual(["weather__get_forecast"]);
  });

  // Structural hazards, not host policy: `js` would recurse into another
  // sandbox run and `task` would nest an agent inside a run it can't outlive.
  it("never admits js or task, even when a host's filter hands them back", () => {
    configure({ sandboxTools: () => [tool("js"), tool("task"), tool("grep")] });
    setSandboxTools([tool("js"), tool("task"), tool("grep")]);
    expect(sandboxToolNames()).toEqual(["grep"]);
  });

  // Flat keys, so a bare tool and one namespaced under the same word are
  // distinct entries rather than a collision to resolve.
  it("keeps a bare name and a namespaced one side by side", () => {
    setSandboxTools([tool("grep"), tool("grep__search")]);
    expect(sandboxToolNames().sort()).toEqual(["grep", "grep__search"]);
  });
});

describe("callSandboxTool", () => {
  beforeEach(() => configure());

  it("flattens text content to the string the model would have seen", async () => {
    setSandboxTools([tool("grep", "two matches")]);
    await expect(callSandboxTool("grep", {})).resolves.toBe("two matches");
  });

  // Code is written before it sees a result, so the type can't depend on what
  // this particular call happened to return.
  it("still returns a string when the content includes an image", async () => {
    const image = { type: "image", data: "aGk=", mimeType: "image/png" };
    setSandboxTools([
      {
        ...tool("shot"),
        execute: async () =>
          ({ content: [{ type: "text", text: "captured" }, image], details: undefined }) as never,
      },
    ]);
    await expect(callSandboxTool("shot", {})).resolves.toBe("captured\n[image: image/png]");
  });

  // Code wants a value where the model wants a message; `details` is pi's
  // channel for exactly that, so it wins over the text when a tool sets it.
  it("hands back the tool's `details` when it set one", async () => {
    setSandboxTools([
      {
        ...tool("query"),
        execute: async () => ({
          content: [{ type: "text", text: "| id |\n| 1 |" }],
          details: { rows: [{ id: 1 }] },
        }),
      },
    ]);
    await expect(callSandboxTool("query", {})).resolves.toEqual({ rows: [{ id: 1 }] });
  });

  it("prefixes the call id with the issuing `js` call's, so its artefacts have a parent", async () => {
    const ids: string[] = [];
    setSandboxTools([
      {
        ...tool("chart"),
        execute: async (id) => {
          ids.push(id);
          return { content: [{ type: "text", text: "ok" }], details: undefined };
        },
      },
    ]);
    await callSandboxTool("chart", {}, { callIdPrefix: sandboxCallIdPrefix("call_42") });
    expect(ids[0]).toMatch(/^call_42\/sandbox-\d+$/);
  });

  // The signal bridge.ts uses to raise "unknown tool" rather than swallowing it.
  it("returns undefined for a name that isn't admitted", () => {
    setSandboxTools([tool("grep")]);
    expect(callSandboxTool("nope", {})).toBeUndefined();
  });
});

// What pi does to a model's arguments before running the tool, the sandbox
// path must do too, or the hooks and the tool see different args per path.
describe("callSandboxTool — arguments", () => {
  const sized = (execute: AgentTool["execute"]): AgentTool => ({
    ...tool("resize"),
    parameters: Type.Object({ width: Type.Number(), height: Type.Number() }),
    prepareArguments: (args) => ({ height: 100, ...(args as object) }) as never,
    execute,
  });

  it("fills defaults and coerces types before the hook and the tool see them", async () => {
    const before = vi.fn(async () => undefined);
    configure({ beforeToolCall: before });
    const execute = vi.fn(async () => ({ content: [{ type: "text" as const, text: "ok" }], details: undefined }));
    setSandboxTools([sized(execute)]);

    await callSandboxTool("resize", { width: "50" });

    const expected = { width: 50, height: 100 };
    expect(before).toHaveBeenCalledWith(expect.objectContaining({ args: expected }), undefined);
    expect(execute).toHaveBeenCalledWith(expect.any(String), expected, undefined, expect.any(Function));
  });

  it("rejects arguments that fail the schema without asking the hook or running the tool", async () => {
    const before = vi.fn(async () => undefined);
    const execute = vi.fn();
    configure({ beforeToolCall: before });
    setSandboxTools([sized(execute)]);

    await expect(callSandboxTool("resize", { width: "wide" })).rejects.toThrow(/Validation failed/);
    expect(before).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("treats a call with no arguments as an empty object, as a model's would be", async () => {
    const before = vi.fn(async () => undefined);
    configure({ beforeToolCall: before });
    setSandboxTools([tool("grep")]);

    await callSandboxTool("grep", undefined);

    expect(before).toHaveBeenCalledWith(expect.objectContaining({ args: {} }), undefined);
  });
});

// A permission gate in `beforeToolCall` has to hold for code as well as for
// the model, or the sandbox is a way round it.
describe("callSandboxTool — beforeToolCall", () => {
  it("asks the hook about the call, with the signal, before running it", async () => {
    const order: string[] = [];
    const signal = new AbortController().signal;
    const before = vi.fn(async () => {
      order.push("before");
      return undefined;
    });
    configure({ beforeToolCall: before });
    setSandboxTools([
      {
        ...tool("notes__add"),
        execute: async () => {
          order.push("execute");
          return { content: [{ type: "text", text: "added" }], details: undefined };
        },
      },
    ]);

    await expect(callSandboxTool("notes__add", { text: "milk" }, { signal })).resolves.toBe("added");

    expect(order).toEqual(["before", "execute"]);
    expect(before).toHaveBeenCalledWith(
      { toolName: "notes__add", toolCallId: expect.stringMatching(/^sandbox-\d+$/), args: { text: "milk" } },
      signal,
    );
  });

  it("rejects a blocked call with the hook's reason, without running the tool", async () => {
    const execute = vi.fn();
    configure({
      beforeToolCall: async () => ({ block: true, reason: "The user declined." }),
    });
    setSandboxTools([{ ...tool("notes__add"), execute }]);

    await expect(callSandboxTool("notes__add", {})).rejects.toThrow("The user declined.");
    expect(execute).not.toHaveBeenCalled();
  });

  // pi checks the signal after the hook too: a gate that settles as allowed on
  // abort mustn't let the call through.
  it("doesn't run the tool when the run was aborted while the hook waited", async () => {
    const controller = new AbortController();
    const execute = vi.fn();
    configure({
      beforeToolCall: async () => {
        controller.abort();
        return undefined;
      },
    });
    setSandboxTools([{ ...tool("notes__add"), execute }]);

    await expect(
      callSandboxTool("notes__add", {}, { signal: controller.signal }),
    ).rejects.toThrow("Operation aborted");
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports a blocked call as a failed span", async () => {
    const { calls, emitter } = recorder();
    configure({ beforeToolCall: async () => ({ block: true, reason: "No." }) });
    setSandboxSpanEmitter(JS_CALL, emitter);
    setSandboxTools([tool("notes__add")]);
    try {
      await callSandboxTool("notes__add", {}, FROM_JS_CALL)!.catch(() => {});
    } finally {
      clearSandboxSpanEmitter(JS_CALL);
    }

    expect(calls[0]).toMatchObject({ toolName: "notes__add", result: "No.", isError: true });
  });
});

describe("callSandboxTool — afterToolCall", () => {
  it("shows the hook the call and its result, and returns what it overrides", async () => {
    const after = vi.fn(async () => ({ details: { rows: 2 } }));
    configure({ afterToolCall: after });
    setSandboxTools([tool("query", "two rows")]);

    await expect(callSandboxTool("query", { sql: "x" })).resolves.toEqual({ rows: 2 });
    expect(after).toHaveBeenCalledWith(
      {
        toolName: "query",
        toolCallId: expect.stringMatching(/^sandbox-\d+$/),
        args: { sql: "x" },
        result: { content: [{ type: "text", text: "two rows" }], details: undefined },
        isError: false,
      },
      undefined,
    );
  });

  it("sees a thrown tool as an error result, as on pi's path", async () => {
    const after = vi.fn(async () => undefined);
    configure({ afterToolCall: after });
    setSandboxTools([
      {
        ...tool("query"),
        execute: async () => {
          throw new Error("kapow");
        },
      },
    ]);

    await expect(callSandboxTool("query", {})).rejects.toThrow("kapow");
    expect(after).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({ content: [{ type: "text", text: "kapow" }] }),
        isError: true,
      }),
      undefined,
    );
  });

  it("sees a result the tool marks as an error as one, and rejects", async () => {
    const after = vi.fn(async () => undefined);
    configure({ afterToolCall: after });
    setSandboxTools([
      {
        ...tool("query"),
        execute: async () => ({
          content: [{ type: "text", text: "404 not found" }],
          details: { status: 404 },
          isError: true,
        }),
      },
    ]);

    await expect(callSandboxTool("query", {})).rejects.toThrow("404 not found");
    expect(after).toHaveBeenCalledWith(expect.objectContaining({ isError: true }), undefined);
  });

  it("rejects when the hook marks the result an error", async () => {
    configure({
      afterToolCall: async () => ({
        content: [{ type: "text", text: "over budget" }],
        isError: true,
      }),
    });
    setSandboxTools([tool("query", "fine")]);

    await expect(callSandboxTool("query", {})).rejects.toThrow("over budget");
  });

  it("isn't consulted for a call beforeToolCall blocked", async () => {
    const after = vi.fn(async () => undefined);
    configure({ beforeToolCall: async () => ({ block: true }), afterToolCall: after });
    setSandboxTools([tool("query")]);

    await expect(callSandboxTool("query", {})).rejects.toThrow("Tool execution was blocked");
    expect(after).not.toHaveBeenCalled();
  });
});

describe("sandbox span emitter", () => {
  beforeEach(() => configure());

  it("reports the call — flattened result, timings, no error", async () => {
    const { calls, emitter } = recorder();
    setSandboxSpanEmitter(JS_CALL, emitter);
    setSandboxTools([tool("grep", "two matches")]);
    try {
      await callSandboxTool("grep", { pattern: "x" }, FROM_JS_CALL);
    } finally {
      clearSandboxSpanEmitter(JS_CALL);
    }

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      toolName: "grep",
      args: { pattern: "x" },
      result: "two matches",
      isError: false,
    });
    expect(calls[0]!.endTime).toBeGreaterThanOrEqual(calls[0]!.startTime);
  });

  it("a throwing emitter loses its span, not the sandbox call", async () => {
    const emitter = () => {
      throw new Error("emitter broke");
    };
    setSandboxSpanEmitter(JS_CALL, emitter);
    setSandboxTools([tool("grep", "ok")]);
    try {
      await expect(callSandboxTool("grep", {}, FROM_JS_CALL)).resolves.toBe("ok");
    } finally {
      clearSandboxSpanEmitter(JS_CALL);
    }
  });

  it("reports a call to the js run that issued it, whichever others are open", async () => {
    const first = recorder();
    const second = recorder();
    setSandboxSpanEmitter("js-first", first.emitter);
    setSandboxSpanEmitter("js-second", second.emitter);
    setSandboxTools([tool("grep", "ok")]);
    try {
      await callSandboxTool("grep", {}, { callIdPrefix: sandboxCallIdPrefix("js-first") });
      clearSandboxSpanEmitter("js-second");
      await callSandboxTool("grep", {}, { callIdPrefix: sandboxCallIdPrefix("js-first") });
    } finally {
      clearSandboxSpanEmitter("js-first");
    }
    expect(first.calls).toHaveLength(2);
    expect(second.calls).toHaveLength(0);
  });
});
