/**
 * Message types exchanged between the main thread and the JS execution worker.
 *
 * Main → Worker:
 *   - { type: "run", id, code, cwd }                Start an evaluation.
 *   - { type: "response", id, result?, error? }     Reply to a host request.
 *
 * Worker → Main:
 *   - { type: "ready" }                             Worker has finished lockdown().
 *   - { type: "host-request", id, op, args }        Shim is calling out to host.
 *   - { type: "log", level, args }                  console.* call from sandboxed code.
 *   - { type: "result", id, value?, error? }        Final result of a run.
 */

export type HostOp =
  | "fs.readFile"
  | "fs.writeFile"
  | "fs.appendFile"
  | "fs.readdir"
  | "fs.stat"
  | "fs.mkdir"
  | "fs.rm"
  | "fs.exists"
  | "tools.call";

export interface RunMessage {
  type: "run";
  id: number;
  code: string;
  cwd: string;
  /**
   * CommonJS-style helper modules to make `require()`-able inside the
   * sandbox. Keyed by the name agents will pass to `require()` (typically
   * the source file's basename without `.js`). Source is evaluated in the
   * same Compartment as user code before the user code runs.
   */
  extraModules?: Record<string, string>;
  /**
   * Names of host-admitted tools to endow as a `tools` global (e.g.
   * `"dice__roll_dice"`). Each call proxies to the host op `tools.call`.
   */
  toolNames?: string[];
}

export interface HostResponseMessage {
  type: "response";
  id: number;
  result?: unknown;
  error?: { name: string; message: string; code?: string };
}

export type MainToWorker = RunMessage | HostResponseMessage;

export interface ReadyMessage {
  type: "ready";
}

export interface HostRequestMessage {
  type: "host-request";
  id: number;
  op: HostOp;
  args: unknown[];
}

export type LogLevel = "log" | "info" | "warn" | "error" | "debug";

export interface LogMessage {
  type: "log";
  runId: number;
  level: LogLevel;
  args: string[];
}

export interface ResultMessage {
  type: "result";
  id: number;
  value?: string | null;
  error?: { name: string; message: string; stack?: string };
}

export type WorkerToMain =
  | ReadyMessage
  | HostRequestMessage
  | LogMessage
  | ResultMessage;
