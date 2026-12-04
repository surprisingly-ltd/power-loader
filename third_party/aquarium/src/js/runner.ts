import type { VirtualFs } from "../fs/vfs";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { handleHostRequest } from "./bridge";
import { admitSandboxTools, sandboxToolNames } from "./sandboxTools";
import type { MainToWorker, WorkerToMain, HostOp } from "./protocol";
import type { JsResult } from "./run";

export type { JsResult } from "./run";

/**
 * Main-thread API for running JS in the sandboxed worker.
 *
 * Each run gets a worker of its own, ended when the run settles. A Compartment
 * alone doesn't separate runs that share a worker: a timer outlives the run
 * that set it and acts in the next one with that run's files and tools, and
 * the endowments aren't hardened, so a change to one carries over. A fresh
 * worker costs ~100ms in Node, nothing beside a model call.
 *
 * Calls are serialised: while one run is in flight, others queue.
 * `terminate()` kills the in-flight run's worker (e.g. when a conversation is
 * aborted).
 */

export interface ExecuteOptions {
  vfs: VirtualFs;
  /** Working directory for fs calls inside the sandbox. */
  cwd: string;
  /** Aborts the run, and is the signal its `tools.*` calls receive. */
  abortSignal?: AbortSignal;
  /**
   * CommonJS helper modules to make `require()`-able inside the sandbox.
   * Keys are the names agents pass to `require()`.
   */
  extraModules?: Record<string, string>;
  /**
   * Names of host-admitted tools to endow as a `tools` global inside the
   * sandbox (see `sandboxToolNames` in ./sandboxTools). Omit or pass an empty
   * array to leave `tools` unendowed.
   */
  toolNames?: string[];
  /**
   * Tools to endow as the `tools` global, in place of `toolNames` and the set
   * the current turn registered. For a host running code outside any turn,
   * where no set is registered, or where the last turn's would be wrong.
   * Subject to the same admission rules as a turn's tools.
   */
  tools?: AgentTool[];
  /**
   * Prefix for the call ids of tool calls this run makes (typically the `js`
   * call's own id plus a separator), so the host can attribute the artefacts
   * of a sandbox call to the `js` entry it belongs under.
   */
  callIdPrefix?: string;
  /**
   * Cap (ms) on a single run's own execution time. The clock stops while the
   * script awaits a `tools.*` call, so a slow tool never counts against it. On
   * expiry the worker is terminated and the run resolves with a timeout error.
   * Overrides the runner default; mainly for tests.
   */
  timeoutMs?: number;
}

/**
 * Runs a script in the sandbox and returns its captured output. `JsRunner` is
 * the implementation; the interface lets tests substitute their own via
 * `configureAgent({ jsExecutor })`.
 */
export interface JsExecutor {
  execute(code: string, options: ExecuteOptions): Promise<JsResult>;
  terminate(): void;
}

interface RunnerDeps {
  spawn: () => Worker;
  /** Default execution-time cap (ms) for a run; see {@link DEFAULT_JS_TIMEOUT_MS}. */
  timeoutMs: number;
}

const defaultDeps: Pick<RunnerDeps, "spawn"> = {
  spawn: () =>
    new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
};

/**
 * Default cap on a single run. Sized as a runaway-script backstop, not a budget
 * for normal work: generous enough that heavy but legitimate jobs (parsing a
 * large spreadsheet) finish, low enough that an infinite loop can't wedge the
 * agent indefinitely. Time spent awaiting tool calls doesn't count, so it needn't
 * allow for slow tools.
 */
const DEFAULT_JS_TIMEOUT_MS = 5_000;

let nextRunId = 1;

export class JsRunner implements JsExecutor {
  private worker: Worker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private spawn: () => Worker;
  private timeoutMs: number;

  constructor(deps: Partial<RunnerDeps> = {}) {
    this.spawn = deps.spawn ?? defaultDeps.spawn;
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_JS_TIMEOUT_MS;
  }

  execute(code: string, options: ExecuteOptions): Promise<JsResult> {
    const next = this.queue.then(() => this.doExecute(code, options));
    this.queue = next.catch(() => undefined);
    return next;
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    this.queue = Promise.resolve();
  }

  private async doExecute(
    code: string,
    options: ExecuteOptions,
  ): Promise<JsResult> {
    const worker = this.spawn();
    this.worker = worker;
    const end = () => {
      worker.terminate();
      if (this.worker === worker) this.worker = null;
    };
    try {
      await whenReady(worker);
    } catch (err) {
      end();
      throw err;
    }

    if (options.abortSignal?.aborted) {
      end();
      throw new DOMException("Aborted", "AbortError");
    }

    const runId = nextRunId++;
    const tools = options.tools && admitSandboxTools(options.tools);
    const ctx = {
      vfs: options.vfs,
      signal: options.abortSignal,
      callIdPrefix: options.callIdPrefix,
      tools,
    };
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;

    return new Promise<JsResult>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let remainingMs = timeoutMs;
      let timerStartedAt = 0;
      let toolCallsInFlight = 0;

      // Detach listeners exactly once, however the run ends (result, abort,
      // timeout). Guards against a late `result` racing a fired timeout.
      const finish = (outcome: () => void) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        options.abortSignal?.removeEventListener("abort", handleAbort);
        end();
        outcome();
      };

      const onTimeout = () => {
        // The worker is wedged (e.g. an infinite loop) and can't post a
        // result. Report a recoverable error rather than throwing, so the
        // agent can adjust and retry.
        finish(() =>
          resolve({
            stdout: "",
            stderr: "",
            error: `Execution timed out after ${Math.round(timeoutMs / 1000)}s of script time (waiting on tools doesn't count) and was terminated. Check for an infinite loop or heavy synchronous work.`,
          }),
        );
      };

      // The timeout is a runaway-script backstop, so it only runs while the
      // script could be the thing holding things up. While a tool call is in
      // flight it pauses: a slow MCP job is not a wedged worker. A script that
      // fires a call unawaited and then spins escapes the clock only until
      // that call returns.
      const startTimer = () => {
        if (timeoutMs <= 0 || settled) return;
        timerStartedAt = Date.now();
        timer = setTimeout(onTimeout, remainingMs);
      };
      const pauseTimer = () => {
        if (timer === undefined) return;
        clearTimeout(timer);
        timer = undefined;
        remainingMs -= Date.now() - timerStartedAt;
      };

      const handleAbort = () => {
        finish(() => reject(new DOMException("Aborted", "AbortError")));
      };
      options.abortSignal?.addEventListener("abort", handleAbort, { once: true });

      const onMessage = (ev: MessageEvent<WorkerToMain>) => {
        const msg = ev.data;
        if (msg.type === "host-request") {
          const isToolCall = msg.op === "tools.call";
          if (isToolCall && toolCallsInFlight++ === 0) pauseTimer();
          handleHostRequest(msg.op as HostOp, msg.args, ctx)
            .finally(() => {
              if (isToolCall && --toolCallsInFlight === 0) startTimer();
            })
            .then((result) =>
              worker.postMessage({
                type: "response",
                id: msg.id,
                result,
              } satisfies MainToWorker),
            )
            // Also catches postMessage throwing on a result it can't clone (a
            // tool's `details` can be anything). Unanswered, the script's await
            // would hang until the timeout, so the failure goes back to it.
            .catch((err: Error) =>
              worker.postMessage({
                type: "response",
                id: msg.id,
                error: { name: err.name, message: err.message },
              } satisfies MainToWorker),
            );
        } else if (msg.type === "result" && msg.id === runId) {
          if (msg.error) {
            const err = new Error(msg.error.message);
            err.name = msg.error.name;
            if (msg.error.stack) err.stack = msg.error.stack;
            finish(() => reject(err));
            return;
          }
          if (msg.value == null) {
            finish(() => resolve({ stdout: "", stderr: "" }));
            return;
          }
          const parsed = JSON.parse(msg.value) as JsResult;
          finish(() => resolve(parsed));
        }
      };
      worker.addEventListener("message", onMessage);

      startTimer();

      worker.postMessage({
        type: "run",
        id: runId,
        code,
        cwd: options.cwd,
        extraModules: options.extraModules,
        toolNames: tools ? sandboxToolNames(tools) : options.toolNames,
      } satisfies MainToWorker);
    });
  }
}

function whenReady(worker: Worker): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const settle = (outcome: () => void) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      outcome();
    };
    const onMessage = (ev: MessageEvent<WorkerToMain>) => {
      if (ev.data.type === "ready") settle(resolve);
    };
    // A worker that fails to load never posts `ready`, and nothing else
    // would end the wait: the run's timeout and abort aren't armed yet.
    const onError = (ev: Event) => {
      const detail = (ev as ErrorEvent).message;
      settle(() =>
        reject(new Error(`The sandbox worker failed to start${detail ? `: ${detail}` : ""}`)),
      );
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
  });
}
