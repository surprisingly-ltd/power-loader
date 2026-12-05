import { describe, it, expect, afterAll } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import { JsRunner } from "./runner";
import { spawnSandboxWorker } from "../node/spawn";
import { runSandboxed } from "./run";
import { setSandboxTools, sandboxToolNames } from "./sandboxTools";
import { VirtualFs, setTextConverters } from "../fs/vfs";
import { MemoryFsBackend } from "../fs/backends/memory";
import { configureAgent } from "../config";

// One worker thread for the file: spawning is the slow part, and each run gets a
// fresh Compartment anyway.
const runner = new JsRunner({ spawn: spawnSandboxWorker });
afterAll(() => runner.terminate());

function setup() {
  const vfs = new VirtualFs(new MemoryFsBackend());
  const run = (code: string, cwd = "/workspace") =>
    runner.execute(code, { vfs, cwd });
  return { vfs, runner, run };
}

describe("sandbox runs", () => {
  it("captures console.log output", async () => {
    const { run } = setup();
    const res = await run("console.log('hello', 42)");
    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("hello 42");
  });

  it("reads and writes the shared VFS via require('fs')", async () => {
    const { vfs, run } = setup();
    const res = await run(`
      const fs = require('fs');
      await fs.writeFile('/workspace/out.txt', 'from sandbox');
      console.log(await fs.readFile('/workspace/out.txt', 'utf8'));
    `);
    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("from sandbox");
    // The write lands in the same filesystem the host sees.
    expect(await vfs.readText("/workspace/out.txt")).toBe("from sandbox");
  });

  it("round-trips binary bytes through fs", async () => {
    const { vfs, run } = setup();
    const res = await run(`
      const fs = require('fs');
      await fs.writeFile('/workspace/b.bin', new Uint8Array([0, 255, 128, 1]));
      const buf = await fs.readFile('/workspace/b.bin');
      console.log([buf.length, buf[0], buf[1], buf[2], buf[3]].join(','));
    `);
    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("4,0,255,128,1");
    expect(Array.from(await vfs.readBytes("/workspace/b.bin"))).toEqual([
      0, 255, 128, 1,
    ]);
  });

  it("reads a file with a text converter as Node would, its bytes decoded", async () => {
    setTextConverters({ docx: async () => "converted" });
    try {
      const { vfs, run } = setup();
      await vfs.writeBytes("/uploads/a.docx", new TextEncoder().encode("PK raw"));
      const res = await run(`
        const fs = require('fs');
        console.log(await fs.readFile('/uploads/a.docx', 'utf8'));
        console.log((await fs.readFile('/uploads/a.docx')).length);
      `);
      expect(res.error).toBeUndefined();
      expect(res.stdout).toBe("PK raw\n6");
    } finally {
      setTextConverters({});
    }
  });

  it("supports top-level await", async () => {
    const { run } = setup();
    const res = await run(`
      const x = await Promise.resolve(7);
      console.log(x * 6);
    `);
    expect(res.stdout).toBe("42");
  });

  it("endows a working Date (SES would otherwise tame it)", async () => {
    const { run } = setup();
    const res = await run(`
      const now = Date.now();
      const year = new Date(now).getUTCFullYear();
      console.log(typeof now === 'number' && now > 0 && year >= 2024);
    `);
    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("true");
  });

  it("exposes base modules via require", async () => {
    const { run } = setup();
    const res = await run(`
      const path = require('path');
      console.log(path.join('/a', 'b', '..', 'c'));
    `);
    expect(res.stdout).toBe("/a/c");
  });

  it("makes extraModules require()-able", async () => {
    const { vfs } = setup();
    const res = await runner.execute(
      `const greet = require('greeter'); console.log(greet('world'));`,
      {
        vfs,
        cwd: "/workspace",
        extraModules: {
          greeter: `module.exports = (name) => 'hi ' + name;`,
        },
      },
    );
    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("hi world");
  });

  it("takes a module named __proto__ as a module, not as the modules' prototype", async () => {
    const { vfs } = setup();
    const res = await runner.execute(
      `console.log(require('__proto__').n, require('path').join('/a', 'b'));`,
      {
        vfs,
        cwd: "/workspace",
        // A computed key: in a literal, `__proto__:` would set this object's prototype instead.
        extraModules: { ["__proto__"]: `module.exports = { n: 1 };` },
      },
    );
    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("1 /a/b");
  });

  it("captures thrown errors", async () => {
    const { run } = setup();
    const res = await run(`throw new Error('boom')`);
    expect(res.error).toBe("Error: boom");
  });

  // Firefox's stack has no "Name: message" line, and bundled frames are opaque.
  it("reports a thrown error's name and message, not its stack", async () => {
    const { run } = setup();
    const res = await run(`
      const e = new TypeError('bad input');
      e.stack = 'a@https://example.test/worker-abc123.js:1:4242';
      throw e;
    `);
    expect(res.error).toBe("TypeError: bad input");
  });

  it("reports a shim's error message", async () => {
    const { run } = setup();
    const res = await run(`require('fs').readFileSync('/x')`);
    expect(res.error).toMatch(/^Error: fs\.readFileSync is not available/);
    expect(res.error).not.toContain("\n");
  });

  it("reports a thrown non-Error value readably", async () => {
    const { run } = setup();
    const res = await run(`throw { code: 42 }`);
    expect(res.error).toContain('"code": 42');
  });

  it("logs an Error passed to console.error by name and message", async () => {
    const { run } = setup();
    const res = await run(`console.error(new RangeError('too big'))`);
    expect(res.stderr).toBe("RangeError: too big");
  });

  it("drains fire-and-forget writes so they still land", async () => {
    const { vfs, run } = setup();
    // The write is not awaited; drain must wait for it to settle.
    const res = await run(`require('fs').writeFile('/workspace/late.txt', 'landed')`);
    expect(res.error).toBeUndefined();
    expect(await vfs.readText("/workspace/late.txt")).toBe("landed");
  });

  it("warns about orphaned host-requests that never settle", async () => {
    const res = await runSandboxed({
      code: `require('fs').readFile('/never').catch(() => {})`,
      cwd: "/workspace",
      drainTimeoutMs: 20,
      // A host that never responds — the request stays in flight past drain.
      callHost: () => new Promise(() => {}),
    });
    expect(res.stderr).toContain("abandoned");
  });

  it("throws on an already-aborted signal", async () => {
    const { runner, vfs } = setup();
    await expect(
      runner.execute("console.log('nope')", {
        vfs,
        cwd: "/workspace",
        abortSignal: AbortSignal.abort(),
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

// The `tools` global (Seam B): sandboxed code calls tools.<path>(args), which
// proxies to the host op `tools.call`. The harness answers that op itself,
// routing to the AgentTool registered under that name (see ./sandboxTools).
describe("sandbox `tools` global", () => {
  function stubTool(name: string, execute: AgentTool["execute"]): AgentTool {
    return {
      name,
      label: name,
      description: name,
      parameters: Type.Object({}),
      execute,
    };
  }

  it("is undefined when no toolNames are configured — same as any other undeclared global", async () => {
    const { run } = setup();
    const res = await run("console.log(typeof tools)");
    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("undefined");
  });

  it("routes a namespaced and a bare name to the registered tool, with its args", async () => {
    const { vfs, runner } = setup();
    configureAgent({ model: "test-model", apiBase: "http://localhost/api/llm" });
    const seen: unknown[] = [];
    setSandboxTools([
      stubTool("dice__roll_dice", async (_id, args) => {
        seen.push(args);
        return { content: [{ type: "text", text: `rolled` }], details: undefined };
      }),
      stubTool("registry_search", async (_id, args) => {
        seen.push(args);
        return { content: [{ type: "text", text: "no results" }], details: undefined };
      }),
    ]);

    const res = await runner.execute(
      `
      const a = await tools.dice__roll_dice({ sides: 6 });
      const b = await tools.registry_search({ q: "x" });
      console.log(JSON.stringify([a, b]));
      `,
      { vfs, cwd: "/workspace", toolNames: sandboxToolNames() },
    );

    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe(JSON.stringify(["rolled", "no results"]));
    expect(seen).toEqual([{ sides: 6 }, { q: "x" }]);
  });

  it("surfaces a thrown tool error in the run's error", async () => {
    const { vfs, runner } = setup();
    configureAgent({ model: "test-model", apiBase: "http://localhost/api/llm" });
    setSandboxTools([
      stubTool("dice__roll_dice", async () => {
        throw new Error("dice jammed");
      }),
    ]);

    const res = await runner.execute(`await tools.dice__roll_dice({ sides: 6 });`, {
      vfs,
      cwd: "/workspace",
      toolNames: sandboxToolNames(),
    });

    expect(res.error).toContain("dice jammed");
  });

  // Reachable if a name outlives its registration — the run's endowment is
  // built from a snapshot. The error names what's actually callable.
  it("names the available tools when a name has no registered tool", async () => {
    const { vfs, runner } = setup();
    configureAgent({ model: "test-model", apiBase: "http://localhost/api/llm" });
    setSandboxTools([stubTool("grep", async () => ({ content: [], details: undefined }))]);

    const res = await runner.execute(`await tools.dice__roll_dice({ sides: 6 });`, {
      vfs,
      cwd: "/workspace",
      toolNames: ["dice__roll_dice"],
    });

    expect(res.error).toContain('Unknown tool "dice__roll_dice"');
    expect(res.error).toContain("grep");
  });

  // Names are keys, not paths, so a name that isn't a valid identifier is
  // reached with bracket notation and needs no escaping rule of its own.
  it("endows a hyphenated name as an ordinary key", async () => {
    const res = await runSandboxed({
      code: `console.log(await tools["dps-jira__search"]({ q: "x" }))`,
      cwd: "/workspace",
      toolNames: ["dps-jira__search"],
      callHost: (_op, args) => Promise.resolve(`handled:${(args as [string])[0]}`),
    });

    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("handled:dps-jira__search");
  });

  it("runSandboxed: the endowment flows through run.ts to a stub callHost, transport-agnostically", async () => {
    const seen: unknown[] = [];
    const res = await runSandboxed({
      code: `console.log(await tools.echo("ping"))`,
      cwd: "/workspace",
      toolNames: ["echo"],
      callHost: (op, args) => {
        seen.push([op, args]);
        return Promise.resolve("pong");
      },
    });

    expect(res.error).toBeUndefined();
    expect(res.stdout).toBe("pong");
    expect(seen).toEqual([["tools.call", ["echo", "ping"]]]);
  });
});
