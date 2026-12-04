import { describe, it, expect, vi } from "vitest";
import type { Agent as PiAgent, AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import {
  getCurrentSystemPrompt,
  getCurrentTools,
  Type,
  type ImageContent,
  type Message,
} from "@earendil-works/pi-ai";
import { getAgent, resetAgentForTesting, runTurn, toAgentMessages } from "./runtime";
import { buildModel, buildOpenAiModel } from "./llm";
import { configureAgent, type AgentConfig } from "./config";
import { setVfsForTesting, VirtualFs } from "./fs/vfs";
import { MemoryFsBackend } from "./fs/backends/memory";
import type { PersistedMessage } from "./types";

const model = buildModel({
  model: "test-model",
  apiBase: "http://localhost",
} as unknown as AgentConfig);

function userMessage(
  partial: Partial<PersistedMessage> & { content: string },
): PersistedMessage {
  return { id: "u1", role: "user", createdAt: 1, ...partial };
}

function userContent(msg: AgentMessage) {
  if (msg.role !== "user") throw new Error(`expected user message, got ${msg.role}`);
  return msg.content;
}

const png: ImageContent = {
  type: "image",
  mimeType: "image/png",
  data: "aGVsbG8=",
};

describe("buildOpenAiModel — cache control", () => {
  const base = {
    model: "test-model",
    apiBase: "http://localhost",
  } as unknown as AgentConfig;

  it("sets the anthropic cache-control format when the host opts in", () => {
    const m = buildOpenAiModel({ ...base, cacheControl: "anthropic" });
    expect(m.compat?.cacheControlFormat).toBe("anthropic");
  });

  it("omits cache control by default so OpenAI/Azure requests stay clean", () => {
    const m = buildOpenAiModel(base);
    expect(m.compat?.cacheControlFormat).toBeUndefined();
  });
});

describe("buildOpenAiModel — reasoning", () => {
  const base = {
    model: "test-model",
    apiBase: "http://localhost",
  } as unknown as AgentConfig;

  it("omits reasoning entirely by default, matching a proxy that defaults to no reasoning", () => {
    const m = buildOpenAiModel(base);
    expect(m.reasoning).toBe(false);
    expect(m.compat?.supportsReasoningEffort).toBeUndefined();
  });

  it("enables reasoning_effort when a level is requested", () => {
    const m = buildOpenAiModel({ ...base, thinkingLevel: "low" });
    expect(m.reasoning).toBe(true);
    expect(m.compat?.supportsReasoningEffort).toBe(true);
  });

  it("lets a host map force an explicit off value for default-thinking endpoints", () => {
    const m = buildOpenAiModel({ ...base, thinkingLevelMap: { off: "none" } });
    expect(m.reasoning).toBe(true);
    expect(m.thinkingLevelMap?.off).toBe("none");
  });

  it("passes xhigh through unless the host maps it away", () => {
    expect(buildOpenAiModel(base).thinkingLevelMap?.xhigh).toBe("xhigh");
    const m = buildOpenAiModel({ ...base, thinkingLevelMap: { xhigh: null } });
    expect(m.thinkingLevelMap?.xhigh).toBeNull();
  });
});

describe("buildModel — api selection", () => {
  const base = { model: "claude-x", apiBase: "http://localhost/api/llm/anthropic" } as AgentConfig;

  it("defaults to openai-completions", () => {
    expect(buildModel(base).api).toBe("openai-completions");
  });

  it("builds an Anthropic Messages model with adaptive thinking and Claude limits", () => {
    const m = buildModel({ ...base, api: "anthropic-messages" });
    expect(m).toMatchObject({
      api: "anthropic-messages",
      provider: "anthropic",
      baseUrl: "http://localhost/api/llm/anthropic",
      reasoning: false,
      contextWindow: 200_000,
      maxTokens: 64_000,
      compat: { forceAdaptiveThinking: true, supportsLongCacheRetention: true },
    });
  });

  it("keeps the openai-completions limits unless the host sets them", () => {
    expect(buildModel(base)).toMatchObject({ contextWindow: 400_000, maxTokens: 128_000 });
    expect(buildModel({ ...base, contextWindow: 128_000, maxTokens: 16_000 })).toMatchObject({
      contextWindow: 128_000,
      maxTokens: 16_000,
    });
  });

  it("passes the host's thinking level map to an Anthropic model", () => {
    const m = buildModel({ ...base, api: "anthropic-messages", thinkingLevelMap: { xhigh: "xhigh" } });
    expect(m.thinkingLevelMap).toEqual({ xhigh: "xhigh" });
  });

  it("leaves an Anthropic model's thinking level map unset by default", () => {
    expect(buildModel({ ...base, api: "anthropic-messages" })).not.toHaveProperty("thinkingLevelMap");
  });

  it("lets the host set limits, budget thinking and reasoning", () => {
    const m = buildModel({
      ...base,
      api: "anthropic-messages",
      adaptiveThinking: false,
      thinkingLevel: "medium",
      contextWindow: 1_000_000,
      maxTokens: 32_000,
    });
    expect(m).toMatchObject({
      reasoning: true,
      contextWindow: 1_000_000,
      maxTokens: 32_000,
      compat: { forceAdaptiveThinking: false },
    });
  });
});

describe("toAgentMessages — tool results", () => {
  it("keeps whether a tool call failed", () => {
    const history: PersistedMessage[] = [
      {
        id: "a1",
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "c1", name: "grep", args: {} },
          { id: "c2", name: "ls", args: {} },
        ],
        createdAt: 1,
      },
      { id: "t1", role: "tool", content: "no such file", toolCallId: "c1", name: "grep", isError: true, createdAt: 2 },
      { id: "t2", role: "tool", content: "a.txt", toolCallId: "c2", name: "ls", createdAt: 3 },
    ];
    const results = toAgentMessages(history, model).filter((m) => m.role === "toolResult");
    expect(results.map((m) => m.isError)).toEqual([true, false]);
  });
});

describe("toAgentMessages — user image reconstruction", () => {
  it("keeps a text-only turn as a plain string", () => {
    const [msg] = toAgentMessages([userMessage({ content: "hello" })], model);
    expect(msg).toMatchObject({ role: "user", content: "hello" });
  });

  it("rebuilds a turn with images as text + image content blocks", () => {
    const [msg] = toAgentMessages(
      [userMessage({ content: "what is this?", images: [png] })],
      model,
    );
    expect(msg.role).toBe("user");
    expect(userContent(msg)).toEqual([
      { type: "text", text: "what is this?" },
      png,
    ]);
  });

  it("omits the text block for an image-only turn (empty content)", () => {
    const [msg] = toAgentMessages(
      [userMessage({ content: "", images: [png] })],
      model,
    );
    expect(userContent(msg)).toEqual([png]);
  });

  it("treats an empty images array as a plain text turn", () => {
    const [msg] = toAgentMessages(
      [userMessage({ content: "hello", images: [] })],
      model,
    );
    expect(userContent(msg)).toBe("hello");
  });
});

function fakeTool(name: string): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: Type.Object({}, { additionalProperties: false }),
    execute: async () => ({
      content: [{ type: "text", text: "ok" }],
      details: undefined,
    }),
  };
}

function baseConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    model: "test-model",
    apiBase: "http://localhost/api/llm",
    ...overrides,
  };
}

describe("createParentAgent — tools resolution (Seam A)", () => {
  it("lists a skill written since the agent was built, at the start of the next turn", async () => {
    const vfs = new VirtualFs(new MemoryFsBackend());
    setVfsForTesting(vfs);
    configureAgent(baseConfig({ tools: [fakeTool("tool_a")] }));
    resetAgentForTesting();

    const runtime = await getAgent();
    await vfs.writeText(
      "/skills/jira/SKILL.md",
      "---\nname: jira_lookup\ndescription: Look things up in Jira.\n---\n\n# Jira\n",
    );
    const agent = await runtime.createParentAgent(() => {}, [fakeTool("tool_a")]);
    expect(agent.state.systemPrompt).toContain("jira_lookup");
  });

  it("tools-as-function: each call's resolved array is what the agent gets", async () => {
    setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
    const toolA = fakeTool("tool_a");
    const toolB = fakeTool("tool_b");
    let calls = 0;
    configureAgent(baseConfig({ tools: () => (calls++ === 0 ? [toolA] : [toolB]) }));
    resetAgentForTesting();

    const runtime = await getAgent();
    const resolve = async (): Promise<AgentTool[]> => {
      const { tools } = runtime.config;
      if (!tools) return [];
      return Array.isArray(tools) ? tools : await tools();
    };

    const turn1 = await runtime.createParentAgent(() => {}, await resolve());
    expect(turn1.state.tools.map((t) => t.name)).toContain("tool_a");
    expect(turn1.state.tools.map((t) => t.name)).not.toContain("tool_b");

    const turn2 = await runtime.createParentAgent(() => {}, await resolve());
    expect(turn2.state.tools.map((t) => t.name)).toContain("tool_b");
    expect(turn2.state.tools.map((t) => t.name)).not.toContain("tool_a");
  });
});

/**
 * Drive the mid-turn refresh hook the way pi's loop does: with the turn context
 * it is about to reuse for the next provider request. pi snapshots the agent's
 * messages per turn, so the array here is deliberately a copy — the hook is
 * expected to hand that very array back.
 */
async function prepareNextTurn(agent: PiAgent) {
  const context = {
    messages: agent.state.messages.slice(),
    tools: agent.state.tools.slice(),
  };
  const update = await agent.prepareNextTurnWithContext?.({
    context,
  } as Parameters<NonNullable<PiAgent["prepareNextTurnWithContext"]>>[0]);
  return { context, update };
}

describe("createParentAgent — mid-turn tool refresh (prepareNextTurn)", () => {
  it("re-resolves config.tools() so a capability engaged mid-turn is offered on the next request", async () => {
    setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
    const toolA = fakeTool("tool_a");
    const toolB = fakeTool("tool_b");
    // Stands in for the live capability table: mutated when something "engages"
    // partway through the turn.
    const active: AgentTool[] = [toolA];
    configureAgent(baseConfig({ tools: () => [...active] }));
    resetAgentForTesting();

    const runtime = await getAgent();
    const agent = await runtime.createParentAgent(() => {}, [...active]);

    const before = agent.state.tools.map((t) => t.name);
    expect(before).toContain("tool_a");
    expect(before).not.toContain("tool_b");
    expect(agent.prepareNextTurnWithContext).toBeDefined();

    // Engage tool_b mid-turn, then let the loop prepare its next request.
    active.push(toolB);
    const { update } = await prepareNextTurn(agent);

    const after = update?.context?.tools?.map((t) => t.name) ?? [];
    expect(after).toContain("tool_a");
    expect(after).toContain("tool_b");
  });

  it("reproduces an identical prompt when skills are stable, and copies the transcript", async () => {
    setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
    configureAgent(baseConfig({ tools: () => [fakeTool("tool_a")] }));
    resetAgentForTesting();

    const runtime = await getAgent();
    const agent = await runtime.createParentAgent(() => {}, [fakeTool("tool_a")]);
    agent.state.messages = [
      ...agent.state.messages,
      { role: "user", content: "hello", timestamp: 1 },
    ];

    const { context, update } = await prepareNextTurn(agent);

    // Unchanged skills add no system message, so the prompt is byte-identical —
    // the request prefix is stable and the prompt cache stays warm.
    expect(update?.messages).toBeUndefined();
    // The loop's own array, passed straight back: pi keeps appending to the
    // array it snapshotted, and state.messages stays untouched.
    expect(update?.context?.messages).toBe(context.messages);
    expect(update?.context?.messages).not.toBe(agent.state.messages);
  });

  it("re-reads the skills listing so a skill written mid-turn lands in the system prompt", async () => {
    const vfs = new VirtualFs(new MemoryFsBackend());
    setVfsForTesting(vfs);
    configureAgent(baseConfig({ tools: () => [fakeTool("tool_a")] }));
    resetAgentForTesting();

    const runtime = await getAgent();
    const agent = await runtime.createParentAgent(() => {}, [fakeTool("tool_a")]);
    const before = agent.state.systemPrompt;
    expect(before).not.toContain("jira_lookup");

    // Stands in for an engage writing the capability's SKILL.md mid-turn — the
    // tool and the skill land together, so the listing must refresh with them.
    await vfs.writeText(
      "/skills/jira/SKILL.md",
      "---\nname: jira_lookup\ndescription: Look things up in Jira.\n---\n\n# Jira\n",
    );

    const { update } = await prepareNextTurn(agent);
    const after = getCurrentSystemPrompt([
      ...agent.state.messages,
      ...(update?.messages ?? []),
    ] as Message[]);
    expect(after).toContain("jira_lookup");
    // Only the skills section is patched; the rest of the prompt stays put.
    expect(update?.messages).toEqual([
      expect.objectContaining({
        role: "system",
        content: "",
        sections: { skills: expect.stringContaining("jira_lookup") },
      }),
    ]);
  });

  it("still patches the skills listing after a refresh that failed to resolve the tools", async () => {
    const vfs = new VirtualFs(new MemoryFsBackend());
    setVfsForTesting(vfs);
    let failing = true;
    configureAgent(
      baseConfig({
        tools: () => {
          if (failing) throw new Error("discovery unavailable");
          return [fakeTool("tool_a")];
        },
      }),
    );
    resetAgentForTesting();

    const runtime = await getAgent();
    const agent = await runtime.createParentAgent(() => {}, [fakeTool("tool_a")]);
    await vfs.writeText(
      "/skills/jira/SKILL.md",
      "---\nname: jira_lookup\ndescription: Look things up in Jira.\n---\n\n# Jira\n",
    );

    await expect(prepareNextTurn(agent)).rejects.toThrow("discovery unavailable");
    failing = false;
    const { update } = await prepareNextTurn(agent);

    expect(update?.messages).toEqual([
      expect.objectContaining({ sections: { skills: expect.stringContaining("jira_lookup") } }),
    ]);
  });

  it("refreshes the skills listing but keeps the tools for a static tools array", async () => {
    const vfs = new VirtualFs(new MemoryFsBackend());
    setVfsForTesting(vfs);
    const tools = [fakeTool("tool_a")];
    configureAgent(baseConfig({ tools }));
    resetAgentForTesting();

    const runtime = await getAgent();
    const agent = await runtime.createParentAgent(() => {}, tools);
    await vfs.writeText(
      "/skills/jira/SKILL.md",
      "---\nname: jira_lookup\ndescription: Look things up in Jira.\n---\n\n# Jira\n",
    );

    const { context, update } = await prepareNextTurn(agent);
    expect(update?.context?.tools).toBe(context.tools);
    expect(update?.messages).toEqual([
      expect.objectContaining({ sections: { skills: expect.stringContaining("jira_lookup") } }),
    ]);
  });
});

describe("runTurn — per-turn tools resolution wiring", () => {
  it("resolves config.tools() fresh every turn and passes the result into createParentAgent", async () => {
    setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
    const toolA = fakeTool("tool_a");
    const toolB = fakeTool("tool_b");
    let calls = 0;
    configureAgent(baseConfig({ tools: () => (calls++ === 0 ? [toolA] : [toolB]) }));
    resetAgentForTesting();

    const runtime = await getAgent();
    const spy = vi.spyOn(runtime, "createParentAgent");

    // Aborting a turn right as it starts proves the resolution + hand-off
    // happened (the spy records the call) without waiting on — or needing —
    // a real model response. `ac.abort()` runs synchronously immediately
    // after `gen.next()`, i.e. before the generator resumes past its first
    // `await`, so the signal is already aborted by the time `runTurn` wires
    // its abort listener; the turn then unwinds to a clean `done`.
    async function driveAbortedTurn(): Promise<void> {
      const ac = new AbortController();
      const gen = runTurn([], "hi", "thread-1", undefined, { signal: ac.signal });
      const first = gen.next();
      ac.abort();
      await first;
      for (;;) {
        const step = await gen.next();
        if (step.done) break;
      }
    }

    await driveAbortedTurn();
    await driveAbortedTurn();

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0][1]?.map((t) => t.name)).toEqual(["tool_a"]);
    expect(spy.mock.calls[1][1]?.map((t) => t.name)).toEqual(["tool_b"]);
  });

  it("seeds history after the system message, keeping the prompt and tools", async () => {
    setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
    configureAgent(baseConfig({ tools: [fakeTool("tool_a")] }));
    resetAgentForTesting();

    const runtime = await getAgent();
    const spy = vi.spyOn(runtime, "createParentAgent");

    const ac = new AbortController();
    const gen = runTurn([userMessage({ content: "earlier" })], "hi", "thread-1", undefined, {
      signal: ac.signal,
    });
    const first = gen.next();
    ac.abort();
    await first;
    for (;;) if ((await gen.next()).done) break;

    const agent = (await spy.mock.results[0]!.value) as PiAgent;
    const [system, earlier] = agent.state.messages;
    expect(system?.role).toBe("system");
    expect(agent.state.systemPrompt).toContain("## Skills");
    expect(getCurrentTools(agent.state.messages as Message[]).map((t) => t.name)).toContain(
      "tool_a",
    );
    expect(earlier && userContent(earlier)).toBe("earlier");
  });
});

describe("runTurn — beforeRequest", () => {
  it("ends the turn with the hook's error and makes no network request when it refuses", async () => {
    setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network used"));
    const seen: string[] = [];
    configureAgent(
      baseConfig({
        systemPrompt: "ROLE-MARKER: you help make flows.",
        tools: [fakeTool("host_tool_marker")],
        builtinTools: { js: false, files: false, todos: false, task: false },
        beforeRequest: ({ context }) => {
          seen.push(JSON.stringify(context.messages));
          throw new Error("Not approved: part 3");
        },
      }),
    );
    resetAgentForTesting();
    try {
      const events = [];
      for await (const e of runTurn([], "hello from the person", "t1")) events.push(e);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain("hello from the person");
      // The whole request: the system prompt and the tool definitions ride in system messages.
      expect(seen[0]).toContain("ROLE-MARKER");
      expect(seen[0]).toContain("host_tool_marker");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(events).toContainEqual({ type: "error", error: "Not approved: part 3" });
    } finally {
      fetchSpy.mockRestore();
      resetAgentForTesting();
    }
  });
});
