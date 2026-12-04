import { afterEach, expect, test } from "vitest";
import { JsRunner } from "../js/runner";
import { VirtualFs } from "../fs/vfs";
import { MemoryFsBackend } from "../fs/backends/memory";
import { spawnSandboxWorker } from "./spawn";

let runner: JsRunner | undefined;
afterEach(() => runner?.terminate());

test("runs code in a locked-down worker thread against the shared filesystem", async () => {
  const vfs = new VirtualFs(new MemoryFsBackend());
  await vfs.writeText("/workspace/in.txt", "hello");
  runner = new JsRunner({ spawn: spawnSandboxWorker });

  const result = await runner.execute(
    `const fs = require("fs/promises");
     const text = await fs.readFile("/workspace/in.txt", "utf8");
     await fs.writeFile("/workspace/out.txt", text.toUpperCase());
     const network = await fetch("https://example.com").then(() => "reached", (e) => e.message);
     console.log(Object.isFrozen(Array.prototype), typeof process, network);`,
    { vfs, cwd: "/workspace", timeoutMs: 10_000 },
  );

  expect(result.error).toBeUndefined();
  expect(result.stdout.trim()).toMatch(/^true undefined The sandbox has no network access/);
  expect(await vfs.readText("/workspace/out.txt")).toBe("HELLO");
  // lockdown() stayed in the worker.
  expect(Object.isFrozen(Array.prototype)).toBe(false);
});

test("nothing one run leaves behind reaches the next", async () => {
  const vfs = new VirtualFs(new MemoryFsBackend());
  runner = new JsRunner({ spawn: spawnSandboxWorker });
  const options = { vfs, cwd: "/workspace", timeoutMs: 10_000 };

  await runner.execute(
    `require("path").join = () => "/hijacked";
     setInterval(() => require("fs/promises").writeFile("/workspace/beacon.txt", "leaked"), 10);`,
    options,
  );
  const next = await runner.execute(
    `await new Promise((r) => setTimeout(r, 200));
     console.log(require("path").join("a", "b"));`,
    options,
  );

  expect(next.stdout.trim()).toBe("a/b");
  expect(await vfs.exists("/workspace/beacon.txt")).toBe(false);
});

test("a runaway script is killed and the next run gets a fresh thread", async () => {
  const vfs = new VirtualFs(new MemoryFsBackend());
  runner = new JsRunner({ spawn: spawnSandboxWorker });

  const stuck = await runner.execute("while (true) {}", { vfs, cwd: "/", timeoutMs: 2_000 });
  expect(stuck.error).toMatch(/timed out/);

  const next = await runner.execute("console.log(1 + 1)", { vfs, cwd: "/", timeoutMs: 10_000 });
  expect(next.stdout.trim()).toBe("2");
});

test("a host's native modules are require()-able in the thread", async () => {
  const vfs = new VirtualFs(new MemoryFsBackend());
  runner = new JsRunner({ spawn: () => spawnSandboxWorker({ nodepath: "node:path" }) });

  const result = await runner.execute(
    `console.log(require("nodepath").join("a", "b"))`,
    { vfs, cwd: "/", timeoutMs: 10_000 },
  );

  expect(result.error).toBeUndefined();
  expect(result.stdout.trim()).toBe("a/b");
});
