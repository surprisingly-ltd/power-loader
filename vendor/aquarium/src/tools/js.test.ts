import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { configureAgent } from "../config";
import { setTextConverters, setVfsForTesting, VirtualFs } from "../fs/vfs";
import { MemoryFsBackend } from "../fs/backends/memory";
import { Type } from "@earendil-works/pi-ai";
import { spawnSandboxWorker } from "../node/spawn";
import type { JsExecutor } from "../js/runner";
import { setSandboxTools } from "../js/sandboxTools";
import { createJsTool, jsTool, resetJs } from "./js";

// Exercises the full tool path in Node: a host configures the worker-thread
// sandbox and a memory VFS, then the `js` tool runs against them — no browser
// required.
describe("jsTool end-to-end in Node", () => {
  let vfs: VirtualFs;

  beforeEach(() => {
    vfs = new VirtualFs(new MemoryFsBackend());
    setVfsForTesting(vfs);
    configureAgent({
      model: "test-model",
      apiBase: "http://localhost/api/llm",
      spawnJsWorker: spawnSandboxWorker,
    });
    resetJs();
  });
  afterAll(resetJs);

  it("runs code through the worker-thread sandbox", async () => {
    const out = await jsTool.execute("test-call", {
      code: "console.log('tool ok')",
    });
    expect(out.content).toEqual([{ type: "text", text: "tool ok" }]);
  });

  it("persists writes to the configured VFS", async () => {
    await jsTool.execute("test-call", {
      code: `await require('fs').writeFile('/workspace/made.txt', 'by tool')`,
    });
    expect(await vfs.readText("/workspace/made.txt")).toBe("by tool");
  });

  // The runner default is sized for local work; a host admitting sandbox tools
  // has to be able to raise it, since the cap covers the tool calls a script
  // awaits and not just the code around them.
  it("passes configureAgent's jsTimeoutMs to the executor, and omits it when unset", async () => {
    const seen: (number | undefined)[] = [];
    const recorder: JsExecutor = {
      execute: async (_code, options) => {
        seen.push(options.timeoutMs);
        return { stdout: "", stderr: "" };
      },
      terminate: () => {},
    };
    const configure = (jsTimeoutMs?: number) => {
      configureAgent({
        model: "test-model",
        apiBase: "http://localhost/api/llm",
        jsExecutor: () => recorder,
        jsTimeoutMs,
      });
      resetJs();
    };

    configure(45_000);
    await jsTool.execute("test-call", { code: "" });
    configure();
    await jsTool.execute("test-call", { code: "" });

    expect(seen).toEqual([45_000, undefined]);
  });

  // End-to-end through the real endowment: a registered tool is reachable
  // under its own name, and the call lands on that very AgentTool.
  it("runs a registered tool from inside the sandbox, namespaced and bare", async () => {
    configureAgent({
      model: "test-model",
      apiBase: "http://localhost/api/llm",
      spawnJsWorker: spawnSandboxWorker,
    });
    resetJs();
    setSandboxTools([
      {
        name: "dice__roll_dice",
        label: "dice__roll_dice",
        description: "roll",
        parameters: Type.Object({}),
        execute: async (_id, args) => ({
          content: [{ type: "text", text: `rolled ${(args as { sides: number }).sides}` }],
          details: undefined,
        }),
      },
      {
        name: "grep",
        label: "grep",
        description: "grep",
        parameters: Type.Object({}),
        execute: async () => ({
          content: [{ type: "text", text: "matched" }],
          details: undefined,
        }),
      },
    ]);

    const out = await jsTool.execute("test-call", {
      code: `console.log(await tools.dice__roll_dice({ sides: 20 }), await tools.grep({}))`,
    });
    expect(out.content).toEqual([{ type: "text", text: "rolled 20 matched" }]);
  });
  // §3f: a sandbox call's artefacts (a chart panel, a saved file) belong under
  // the `js` entry, so its call id must carry the `js` call's id.
  it("gives a sandbox call an id prefixed by the js call's own", async () => {
    configureAgent({
      model: "test-model",
      apiBase: "http://localhost/api/llm",
      spawnJsWorker: spawnSandboxWorker,
    });
    resetJs();
    const ids: string[] = [];
    setSandboxTools([
      {
        name: "chart",
        label: "chart",
        description: "chart",
        parameters: Type.Object({}),
        execute: async (id) => {
          ids.push(id);
          return { content: [{ type: "text", text: "drawn" }], details: undefined };
        },
      },
    ]);

    await jsTool.execute("call_42", { code: `await tools.chart({})` });
    expect(ids).toEqual([expect.stringMatching(/^call_42\/sandbox-\d+$/)]);
  });

  // So a call the script never awaited stops when the run does.
  it("cancels its tool calls' signal once the run ends", async () => {
    let toolSignal: AbortSignal | undefined;
    setSandboxTools([
      {
        name: "slow",
        label: "slow",
        description: "slow",
        parameters: Type.Object({}),
        execute: async (_id, _args, signal) => {
          toolSignal = signal;
          return { content: [], details: undefined };
        },
      },
    ]);

    await jsTool.execute("test-call", { code: `await tools.slow({})` }, new AbortController().signal);
    expect(toolSignal?.aborted).toBe(true);
  });
});

describe("createJsTool", () => {
  afterAll(() => setTextConverters({}));

  it("is the stock tool when the host adds nothing", () => {
    setTextConverters({});
    expect(createJsTool().description).toBe(jsTool.description);
  });

  it("lists the host's modules, and says fs reads converted files as bytes", () => {
    setTextConverters({ pdf: async () => "" });
    const { description } = createJsTool({ "read-excel-file": "reads .xlsx bytes" });
    expect(description).toContain("Also available via require:\n- `read-excel-file`: reads .xlsx bytes");
    expect(description).toContain("a PDF file isn't text there; `tools.read_file` returns the text");
    // After the opening paragraph, which lists the built-in modules.
    expect(description.indexOf("Also available")).toBeGreaterThan(description.indexOf("No network access."));
  });
});
