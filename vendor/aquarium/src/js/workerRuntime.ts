/// <reference lib="webworker" />
/**
 * Web Worker runtime for the JS execution sandbox. Imports SES (which calls
 * lockdown via execute.ts on first use), then for each incoming `run` message
 * delegates to `runSandboxed` and posts the result back. Fs calls travel back to
 * the main thread as `host-request` messages and wait for a matching `response`.
 *
 * This module is only the postMessage transport: it correlates host-requests
 * with their responses and hands `runSandboxed` a `callHost` that round-trips
 * over the wire. The run/drain logic itself lives in `./run`.
 *
 * Exposed as `startSandboxWorker` rather than run on import so the host can own
 * the worker entry module: the worker's module graph is the only build-time seam
 * where deployment-specific native modules (e.g. document libraries) can be
 * bundled in. A host worker imports this, statically imports its libraries, and
 * passes them as `nativeModules`. agent-core itself depends on none of them. See
 * `@temporarybeasts/aquarium/worker`.
 */

import { runSandboxed } from "./run";
import type { MainToWorker, WorkerToMain, HostOp, RunMessage } from "./protocol";

declare const self: DedicatedWorkerGlobalScope;

/**
 * Start the sandbox worker message loop on the current worker global.
 *
 * @param nativeModules live module objects to make `require()`-able inside the
 *   sandbox, keyed by the name agents pass to `require()` (e.g. `"docx"`).
 */
export function startSandboxWorker(
  nativeModules: Record<string, unknown> = {},
): void {
  let nextRequestId = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (reason: Error) => void }
  >();

  function post(msg: WorkerToMain): void {
    self.postMessage(msg);
  }

  // The transport seam: post a host-request and resolve when its response lands.
  const callHost = (op: HostOp, args: unknown[]): Promise<unknown> => {
    const reqId = nextRequestId++;
    return new Promise((resolve, reject) => {
      pending.set(reqId, { resolve, reject });
      post({ type: "host-request", id: reqId, op, args });
    });
  };

  self.addEventListener("message", (ev: MessageEvent<MainToWorker>) => {
    // A dedicated worker's messages from the page that made it have no origin (""). Anything carrying
    // another origin than the worker's own didn't come from that page, so it's ignored.
    if (ev.origin !== "" && ev.origin !== globalThis.location?.origin) return;
    const msg = ev.data;
    if (msg.type === "response") {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) {
        const err = new Error(msg.error.message);
        err.name = msg.error.name;
        if (msg.error.code) {
          (err as Error & { code?: string }).code = msg.error.code;
        }
        p.reject(err);
      } else {
        p.resolve(msg.result);
      }
      return;
    }
    if (msg.type === "run") {
      void handleRun(msg);
    }
  });

  async function handleRun({
    id,
    code,
    cwd,
    extraModules,
    toolNames,
  }: RunMessage): Promise<void> {
    try {
      const result = await runSandboxed({
        code,
        cwd,
        extraModules,
        toolNames,
        nativeModules,
        callHost,
      });
      post({ type: "result", id, value: JSON.stringify(result) });
    } catch (e) {
      const err = e as Error;
      post({
        type: "result",
        id,
        error: { name: err.name, message: err.message, stack: err.stack },
      });
    }
  }

  post({ type: "ready" });
}
