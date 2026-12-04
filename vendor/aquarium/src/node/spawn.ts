/**
 * A worker thread dressed as the Web Worker that `JsRunner` expects — the `js`
 * sandbox for Node hosts, passed as `configureAgent({ spawnJsWorker })`.
 *
 * The two differ only in how events arrive: a Web Worker dispatches an event
 * object to `addEventListener`, a worker thread emits the bare payload to `on`.
 * Everything else the runner uses (`postMessage`, `terminate`) matches.
 *
 * The thread loads tsx itself rather than inheriting this process's
 * `execArgv`, so it can run the TypeScript entry whatever started the host,
 * test runners included. The host must have tsx installed.
 */
import { Worker } from "node:worker_threads";

type Listener = (event: unknown) => void;

/** How each event the runner listens for is dressed as a Web Worker's. */
const toEvent: Record<string, (payload: unknown) => unknown> = {
  message: (data) => ({ data }),
  error: (error) => ({ message: error instanceof Error ? error.message : String(error), error }),
};

/**
 * @param nativeModules modules to make `require()`-able inside the sandbox, as
 *   the Node counterpart of `startSandboxWorker`'s argument: keyed by the name
 *   agents pass to `require()`, each value a specifier the thread imports. Live
 *   modules can't cross into a thread, so they travel by name. A bare package
 *   name resolves from this package's location, so the host must have it
 *   installed; an absolute `file:` URL works from anywhere.
 */
export function spawnSandboxWorker(
  nativeModules: Record<string, string> = {},
): globalThis.Worker {
  // Not the literal `new URL("./worker.ts", import.meta.url)`: Vite rewrites
  // that pattern into a served asset URL when it transforms this module for a
  // browser-like environment (vitest's jsdom), and a thread needs a file URL.
  const here = import.meta.url;
  const thread = new Worker(new URL("./worker.ts", here), {
    execArgv: ["--import", "tsx"],
    workerData: { nativeModules },
  });
  // Node throws an `error` event that nothing listens for, which would take
  // the host down whenever the runner isn't listening.
  thread.on("error", (err) => console.error("Sandbox worker failed", err));
  const handlers = new Map<Listener, (payload: unknown) => void>();

  const adapter = {
    postMessage: (message: unknown) => thread.postMessage(message),
    addEventListener(type: string, listener: Listener) {
      const dress = toEvent[type];
      if (!dress || handlers.has(listener)) return;
      const handler = (payload: unknown) => listener(dress(payload));
      handlers.set(listener, handler);
      thread.on(type, handler);
    },
    removeEventListener(type: string, listener: Listener) {
      const handler = handlers.get(listener);
      if (!toEvent[type] || !handler) return;
      thread.off(type, handler);
      handlers.delete(listener);
    },
    terminate: () => void thread.terminate(),
  };
  return adapter as unknown as globalThis.Worker;
}
