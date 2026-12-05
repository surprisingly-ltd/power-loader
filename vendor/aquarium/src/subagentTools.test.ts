/**
 * `AgentConfig.subagentTools` — the seam that narrows what the `task` subagent
 * inherits from the parent.
 *
 * The subagent is only ever constructed inside the `task` tool, so this file
 * stubs `createTaskTool` to capture the `createSubagent` factory it's handed and
 * builds one on demand. That's also why this lives in its own file rather than
 * runtime.test.ts: the stub is module-wide.
 */

import { describe, it, expect, vi } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import type { Agent as PiAgent } from "@earendil-works/pi-agent-core";
import { getAgent, resetAgentForTesting } from "./runtime";
import { configureAgent, type AgentConfig } from "./config";
import { setVfsForTesting, VirtualFs } from "./fs/vfs";
import { MemoryFsBackend } from "./fs/backends/memory";

const captured = vi.hoisted(() => ({ createSubagent: null as (() => PiAgent) | null }));
vi.mock("./tools/task", () => ({
  createTaskTool: (options: { createSubagent: () => PiAgent }): AgentTool => {
    captured.createSubagent = options.createSubagent;
    return {
      name: "task",
      label: "task",
      description: "task",
      parameters: Type.Object({}, { additionalProperties: false }),
      execute: async () => ({ content: [], details: undefined }),
    };
  },
}));

function fakeTool(name: string): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: Type.Object({}, { additionalProperties: false }),
    execute: async () => ({ content: [{ type: "text", text: "ok" }], details: undefined }),
  };
}

/**
 * The captured factory, re-widened on read: assigning `null` to reset it before
 * each build narrows the property to `null` for the rest of the function, and
 * TypeScript doesn't treat the intervening `createParentAgent` call as
 * invalidating that.
 */
function takeSubagentFactory(): () => PiAgent {
  const factory: (() => PiAgent) | null = captured.createSubagent;
  if (!factory) throw new Error("no subagent factory was created");
  return factory;
}

/** Build a parent for one turn and return the subagent it would spawn. */
async function subagentFor(overrides: Partial<AgentConfig>): Promise<PiAgent> {
  setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
  configureAgent({
    model: "test-model",
    apiBase: "http://localhost/api/llm",
    ...overrides,
  } as AgentConfig);
  resetAgentForTesting();
  captured.createSubagent = null;

  const runtime = await getAgent();
  const tools = overrides.tools;
  const hostTools = typeof tools === "function" ? await tools() : (tools ?? []);
  await runtime.createParentAgent(() => {}, hostTools);
  return takeSubagentFactory()();
}

describe("AgentConfig.subagentTools", () => {
  const discovery = fakeTool("engage");
  const capability = fakeTool("weather__get_forecast");

  it("hands the subagent the parent's host tools when no filter is configured", async () => {
    const subagent = await subagentFor({ tools: () => [discovery, capability] });
    const names = subagent.state.tools.map((tool) => tool.name);
    expect(names).toContain("engage");
    expect(names).toContain("weather__get_forecast");
  });

  it("applies the host's filter, leaving the parent's own toolset untouched", async () => {
    setVfsForTesting(new VirtualFs(new MemoryFsBackend()));
    configureAgent({
      model: "test-model",
      apiBase: "http://localhost/api/llm",
      tools: () => [discovery, capability],
      subagentTools: (parentTools) => parentTools.filter((tool) => tool !== discovery),
    } as AgentConfig);
    resetAgentForTesting();
    captured.createSubagent = null;

    const runtime = await getAgent();
    const parent = await runtime.createParentAgent(() => {}, [discovery, capability]);
    expect(parent.state.tools.map((tool) => tool.name)).toContain("engage");

    const subagent = takeSubagentFactory()();
    const names = subagent.state.tools.map((tool) => tool.name);
    expect(names).not.toContain("engage");
    expect(names).toContain("weather__get_forecast");
  });

  // The subagent never gets `task` either — no recursive delegation.
  it("never offers the subagent the task tool", async () => {
    const subagent = await subagentFor({ tools: () => [capability] });
    expect(subagent.state.tools.map((tool) => tool.name)).not.toContain("task");
  });
});
