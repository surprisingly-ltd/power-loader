import { describe, it, expect, afterEach } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { JsRunner } from "./runner";
import { setSandboxTools } from "./sandboxTools";
import { VirtualFs } from "../fs/vfs";
import { MemoryFsBackend } from "../fs/backends/memory";
import type { MainToWorker, WorkerToMain } from "./protocol";

type Listener = (ev: { data: WorkerToMain }) => void;

/**
 * Minimal stand-in for a Web Worker that speaks the run/result postMessage
 * protocol — enough to drive JsRunner in Node without a real worker. By
 * default it announces "ready" then never replies to a run, simulating a
 * wedged script; pass `onRun` to script a reply.
 */
class FakeWorker {
  terminated = false;
  runs: MainToWorker[] = [];
  /** Called when the runner answers a host request. */
  onResponse?: (msg: MainToWorker) => void;
  private listeners = new Set<Listener>();

  constructor(private onRun?: (msg: MainToWorker, self: FakeWorker) => void) {
    // The runner attaches its "ready" listener synchronously after spawn(),
    // so emit on a microtask to land after it is registered.
    queueMicrotask(() => this.emit({ type: "ready" }));
  }

  addEventListener(type: string, fn: Listener) {
    if (type === "message") this.listeners.add(fn);
  }
  removeEventListener(type: string, fn: Listener) {
    if (type === "message") this.listeners.delete(fn);
  }
  postMessage(msg: MainToWorker) {
    // A real worker clones what it's sent, and throws on what it can't.
    structuredClone(msg);
    if (msg.type === "run") {
      this.runs.push(msg);
      this.onRun?.(msg, this);
    } else {
      this.onResponse?.(msg);
    }
  }
  terminate() {
    this.terminated = true;
    this.listeners.clear();
  }
  emit(data: WorkerToMain) {
    for (const fn of [...this.listeners]) fn({ data });
  }
}

const dummyVfs = () => new VirtualFs(new MemoryFsBackend());
const asWorker = (f: FakeWorker) => f as unknown as Worker;

describe("JsRunner startup", () => {
  it("rejects when the worker fails to start, and spawns afresh for the next call", async () => {
    let attempts = 0;
    const runner = new JsRunner({
      spawn: () => {
        if (attempts++ > 0) {
          return asWorker(
            new FakeWorker((msg, self) =>
              self.emit({ type: "result", id: (msg as { id: number }).id, value: null }),
            ),
          );
        }
        // Fails to load, as a worker whose entry can't be resolved does.
        let onError: ((ev: { message: string }) => void) | undefined;
        queueMicrotask(() => onError?.({ message: "Cannot find package 'tsx'" }));
        return {
          addEventListener: (type: string, fn: typeof onError) => {
            if (type === "error") onError = fn;
          },
          removeEventListener: () => {},
          postMessage: () => {},
          terminate: () => {},
        } as unknown as Worker;
      },
    });
    const options = { vfs: dummyVfs(), cwd: "/workspace" };

    await expect(runner.execute("1", options)).rejects.toThrow(
      "The sandbox worker failed to start: Cannot find package 'tsx'",
    );
    await expect(runner.execute("1", options)).resolves.toEqual({ stdout: "", stderr: "" });
  });
});

describe("JsRunner timeout", () => {
  it("terminates a wedged worker and returns a timeout error", async () => {
    let fake!: FakeWorker;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker(); // never replies to the run
        return asWorker(fake);
      },
      timeoutMs: 20,
    });

    const res = await runner.execute("while (true) {}", {
      vfs: dummyVfs(),
      cwd: "/workspace",
    });

    expect(res.error).toMatch(/timed out/i);
    expect(fake.terminated).toBe(true);
  });

  it("resolves a normal run without tripping the timeout", async () => {
    let fake!: FakeWorker;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker((msg, self) =>
          self.emit({
            type: "result",
            id: (msg as { id: number }).id,
            value: JSON.stringify({ stdout: "ok", stderr: "" }),
          }),
        );
        return asWorker(fake);
      },
      timeoutMs: 1000,
    });

    const res = await runner.execute("console.log('ok')", {
      vfs: dummyVfs(),
      cwd: "/workspace",
    });

    expect(res).toEqual({ stdout: "ok", stderr: "" });
  });

  it("honours a per-call timeout override", async () => {
    let fake!: FakeWorker;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker();
        return asWorker(fake);
      },
      timeoutMs: 60_000, // runner default would not fire during the test
    });

    const res = await runner.execute("while (true) {}", {
      vfs: dummyVfs(),
      cwd: "/workspace",
      timeoutMs: 20,
    });

    expect(res.error).toMatch(/timed out/i);
    expect(fake.terminated).toBe(true);
  });

  it("terminates the worker when aborted mid-run", async () => {
    const controller = new AbortController();
    let fake!: FakeWorker;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker(() => controller.abort());
        return asWorker(fake);
      },
      timeoutMs: 1000,
    });

    await expect(
      runner.execute("hang()", {
        vfs: dummyVfs(),
        cwd: "/workspace",
        abortSignal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.terminated).toBe(true);
  });
});

describe("JsRunner timeout while tools run", () => {
  const slowTool = (execute: AgentTool["execute"]) =>
    setSandboxTools([
      { name: "slow", label: "slow", description: "", parameters: {}, execute } as unknown as AgentTool,
    ]);

  afterEach(() => setSandboxTools([]));

  /** A worker whose script calls `tools.slow()` and finishes once answered. */
  const callsSlowTool = (onResponse?: (msg: MainToWorker) => void) =>
    new FakeWorker((msg, self) => {
      const runId = (msg as { id: number }).id;
      self.onResponse = (res) => {
        onResponse?.(res);
        self.emit({ type: "result", id: runId, value: JSON.stringify({ stdout: "ok", stderr: "" }) });
      };
      self.emit({ type: "host-request", id: 1, op: "tools.call", args: ["slow", {}] });
    });

  it("pauses the clock while a tool call is in flight", async () => {
    slowTool(async () => {
      await new Promise((r) => setTimeout(r, 100));
      return { content: [{ type: "text", text: "done" }], details: undefined };
    });
    const runner = new JsRunner({
      spawn: () => asWorker(callsSlowTool()),
      timeoutMs: 30,
    });

    const res = await runner.execute("await tools.slow()", { vfs: dummyVfs(), cwd: "/workspace" });

    expect(res).toEqual({ stdout: "ok", stderr: "" });
  });

  it("resumes the clock once the tool call returns", async () => {
    slowTool(async () => ({ content: [{ type: "text", text: "done" }], details: undefined }));
    let fake!: FakeWorker;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker((_msg, self) =>
          self.emit({ type: "host-request", id: 1, op: "tools.call", args: ["slow", {}] }),
        );
        return asWorker(fake);
      },
      timeoutMs: 30,
    });

    const res = await runner.execute("await tools.slow(); while (true) {}", {
      vfs: dummyVfs(),
      cwd: "/workspace",
    });

    expect(res.error).toMatch(/timed out/i);
    expect(fake.terminated).toBe(true);
  });

  it("answers with an error when a tool's details can't cross to the worker", async () => {
    slowTool(async () => ({ content: [], details: { callback: () => {} } }));
    let response: MainToWorker | undefined;
    const runner = new JsRunner({
      spawn: () => asWorker(callsSlowTool((res) => (response = res))),
      timeoutMs: 1000,
    });

    await runner.execute("await tools.slow()", { vfs: dummyVfs(), cwd: "/workspace" });

    expect(response).toMatchObject({ type: "response", id: 1, error: { name: "DataCloneError" } });
  });

  it("prefixes the run's tool call ids without the worker's help", async () => {
    let callId: string | undefined;
    slowTool(async (id) => {
      callId = id;
      return { content: [], details: undefined };
    });
    const runner = new JsRunner({
      spawn: () => asWorker(callsSlowTool()),
      timeoutMs: 1000,
    });

    await runner.execute("await tools.slow()", {
      vfs: dummyVfs(),
      cwd: "/workspace",
      callIdPrefix: "call_9/",
    });

    expect(callId).toMatch(/^call_9\/sandbox-\d+$/);
  });

  it("aborts an in-flight tool call when the run is aborted", async () => {
    const controller = new AbortController();
    let toolSignal: AbortSignal | undefined;
    slowTool((_id, _args, signal) => {
      toolSignal = signal;
      controller.abort();
      return new Promise(() => {});
    });
    const runner = new JsRunner({
      spawn: () =>
        asWorker(
          new FakeWorker((_msg, self) =>
            self.emit({ type: "host-request", id: 1, op: "tools.call", args: ["slow", {}] }),
          ),
        ),
      timeoutMs: 1000,
    });

    await expect(
      runner.execute("await tools.slow()", {
        vfs: dummyVfs(),
        cwd: "/workspace",
        abortSignal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(toolSignal?.aborted).toBe(true);
  });
});

// Seam B plumbing: `ExecuteOptions.toolNames` must reach the worker as
// `RunMessage.toolNames` — the worker itself (workerRuntime.ts) only forwards
// it to `runSandboxed`, exercised directly in sandbox.test.ts, so this checks
// just the postMessage leg.
describe("JsRunner — toolNames in the posted run message", () => {
  function respondOk(): (msg: MainToWorker, self: FakeWorker) => void {
    return (msg, self) =>
      self.emit({
        type: "result",
        id: (msg as { id: number }).id,
        value: JSON.stringify({ stdout: "ok", stderr: "" }),
      });
  }

  it("includes the configured toolNames in the run message", async () => {
    let fake!: FakeWorker;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker(respondOk());
        return asWorker(fake);
      },
      timeoutMs: 1000,
    });

    await runner.execute("console.log('ok')", {
      vfs: dummyVfs(),
      cwd: "/workspace",
      toolNames: ["dice__roll_dice", "registry_search"],
    });

    expect(fake.runs).toHaveLength(1);
    expect(fake.runs[0]).toMatchObject({
      type: "run",
      toolNames: ["dice__roll_dice", "registry_search"],
    });
  });

  it("leaves toolNames undefined in the run message when not configured", async () => {
    let fake!: FakeWorker;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker(respondOk());
        return asWorker(fake);
      },
      timeoutMs: 1000,
    });

    await runner.execute("console.log('ok')", { vfs: dummyVfs(), cwd: "/workspace" });

    expect((fake.runs[0] as { toolNames?: string[] }).toolNames).toBeUndefined();
  });
});

describe("JsRunner — a run's own tools", () => {
  const stub = (name: string, text: string) =>
    ({
      name,
      label: name,
      description: "",
      parameters: {},
      execute: async () => ({ content: [{ type: "text", text }], details: undefined }),
    }) as unknown as AgentTool;

  afterEach(() => setSandboxTools([]));

  it("endows and calls the run's tools in place of the turn's", async () => {
    setSandboxTools([stub("turn_tool", "from the turn")]);
    let fake!: FakeWorker;
    let response: MainToWorker | undefined;
    const runner = new JsRunner({
      spawn: () => {
        fake = new FakeWorker((msg, self) => {
          const runId = (msg as { id: number }).id;
          self.onResponse = (res) => {
            response = res;
            self.emit({ type: "result", id: runId, value: JSON.stringify({ stdout: "", stderr: "" }) });
          };
          self.emit({ type: "host-request", id: 1, op: "tools.call", args: ["own_tool", {}] });
        });
        return asWorker(fake);
      },
      timeoutMs: 1000,
    });

    await runner.execute("await tools.own_tool()", {
      vfs: dummyVfs(),
      cwd: "/workspace",
      tools: [stub("own_tool", "from the run"), stub("js", "never admitted")],
    });

    expect(fake.runs[0]).toMatchObject({ toolNames: ["own_tool"] });
    expect(response).toMatchObject({ type: "response", id: 1, result: "from the run" });
  });
});
