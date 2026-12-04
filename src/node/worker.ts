/**
 * The `js` sandbox's thread. The worker runtime is written for a Web Worker,
 * which talks through `self`: the global object, carrying `postMessage` and
 * `addEventListener("message")`. A worker thread's `parentPort` has both, so
 * they're lent to the global object here. `self` must stay the real global, as
 * in a browser, because libraries loaded in this thread (tsx's module parser
 * among them) reach through it for built-ins.
 *
 * SES `lockdown()` hardens the realm it runs in. Running here confines that to
 * this thread, leaving the host's own realm untouched.
 *
 * Sandboxed code is endowed with a `fetch` limited to the page's origin. A
 * thread has no origin, so that limit would admit every URL; the thread's
 * `fetch` refuses instead. The agent reaches the network only through its
 * tools, which is where credentials and scoping live.
 */
import { parentPort, workerData } from "node:worker_threads";

if (!parentPort) throw new Error("The sandbox must run as a worker thread.");
const port = parentPort;
Object.assign(globalThis, {
  self: globalThis,
  postMessage: (message: unknown) => port.postMessage(message),
  addEventListener: port.addEventListener.bind(port),
  removeEventListener: port.removeEventListener.bind(port),
  fetch: () =>
    Promise.reject(
      new Error("The sandbox has no network access. Call the agent's tools via `tools.*` instead."),
    ),
});

// Imported only once the globals exist, since static imports would run first.
const { startSandboxWorker } = await import("../js/workerRuntime");
const specifiers: Record<string, string> = workerData?.nativeModules ?? {};
const nativeModules: Record<string, unknown> = {};
for (const [name, specifier] of Object.entries(specifiers)) {
  const mod = await import(specifier);
  // A CommonJS package arrives as its namespace; `require()` should give its exports.
  nativeModules[name] = mod.default ?? mod;
}
startSandboxWorker(nativeModules);
