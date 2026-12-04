/**
 * Transport-agnostic core of a single sandbox run. Wraps `runCode` with the
 * host-request tracking + drain logic: the bounded wait for fire-and-forget
 * host calls to settle, and the orphaned-request warning. The worker
 * (`workerRuntime`) supplies a `callHost` that round-trips over postMessage;
 * keeping that out of here lets tests drive a run with a stub `callHost`.
 */

import { runCode } from "./execute";
import type { HostOp } from "./protocol";

export interface JsResult {
  stdout: string;
  stderr: string;
  error?: string;
}

/**
 * Max time (ms) to wait for orphan host-requests to settle after the wrapper
 * Promise resolves. Large enough that slow fs calls complete, small enough that
 * a truly stuck script doesn't lock up the run forever.
 */
const DRAIN_TIMEOUT_MS = 5000;

const abandonWarning = (count: number) =>
  `[js sandbox] abandoned ${count} unawaited host-request(s) — your code likely ` +
  "has fire-and-forget async work (e.g. an async IIFE that wasn't awaited). " +
  "Top-level await is supported; write your code at the top level instead of " +
  "wrapping it in '(async () => { ... })()'.";

export interface SandboxRun {
  code: string;
  cwd: string;
  extraModules?: Record<string, string>;
  /** Names of host-admitted tools to endow as a `tools` global; see
   *  `sandboxToolNames` in ./sandboxTools. */
  toolNames?: string[];
  nativeModules?: Record<string, unknown>;
  /** Reach the host (fs ops, app ops). The transport-specific seam. */
  callHost: (op: HostOp, args: unknown[]) => Promise<unknown>;
  /** Override the drain timeout; for tests. Defaults to {@link DRAIN_TIMEOUT_MS}. */
  drainTimeoutMs?: number;
}

export async function runSandboxed(run: SandboxRun): Promise<JsResult> {
  const drainTimeoutMs = run.drainTimeoutMs ?? DRAIN_TIMEOUT_MS;
  let nextId = 1;
  const pending = new Map<number, { reject: (reason: Error) => void }>();

  const request = (op: HostOp, args: unknown[]): Promise<unknown> => {
    const id = nextId++;
    return new Promise<unknown>((resolve, reject) => {
      pending.set(id, { reject });
      run.callHost(op, args).then(
        (value) => {
          pending.delete(id);
          resolve(value);
        },
        (err: Error) => {
          pending.delete(id);
          reject(err);
        },
      );
    });
  };

  let abandoned = 0;
  const drain = async (): Promise<void> => {
    const deadline = Date.now() + drainTimeoutMs;
    while (pending.size > 0 && Date.now() < deadline) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    if (pending.size === 0) return;
    abandoned = pending.size;
    const err = new Error(
      "orphaned host-request: run ended before this call completed",
    );
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };

  const result = await runCode(run.code, {
    cwd: run.cwd,
    request,
    drain,
    extraModules: run.extraModules,
    toolNames: run.toolNames,
    nativeModules: run.nativeModules,
  });

  let stderr = result.stderr;
  if (abandoned > 0) {
    const warn = abandonWarning(abandoned);
    stderr = stderr ? `${stderr}\n${warn}` : warn;
  }
  return { stdout: result.stdout, stderr, error: result.error };
}
