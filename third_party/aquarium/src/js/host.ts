import type { HostOp, LogLevel } from "./protocol";

/**
 * Interface that shims call to reach the outside world. In the worker it's
 * implemented over postMessage. Tests can supply a direct mock.
 */
export interface ShimHost {
  request(op: HostOp, args: unknown[]): Promise<unknown>;
  log(level: LogLevel, args: string[]): void;
  cwd(): string;
}
