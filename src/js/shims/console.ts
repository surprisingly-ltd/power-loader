import type { ShimHost } from "../host";
import type { LogLevel } from "../protocol";

/**
 * Render an error for the model. Deliberately not `error.stack`: Firefox's
 * stack omits the name and message (and a bundled build leaves only minified
 * frames), while every browser's frames point into sandbox internals rather
 * than the code the model wrote.
 */
export function formatError(e: unknown): string {
  if (e instanceof Error) {
    return e.message ? `${e.name}: ${e.message}` : e.name;
  }
  return stringifyArg(e);
}

function stringifyArg(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return formatError(arg);
  if (typeof arg === "function") return arg.toString();
  if (typeof arg === "object") {
    try {
      return JSON.stringify(arg, jsonReplacer, 2);
    } catch {
      return Object.prototype.toString.call(arg);
    }
  }
  return String(arg);
}

function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString() + "n";
  if (typeof value === "function") return `[Function: ${value.name || "anonymous"}]`;
  if (value instanceof Uint8Array) {
    return `<Uint8Array ${value.length} bytes>`;
  }
  return value;
}

export function createConsole(host: ShimHost): Console {
  const emit = (level: LogLevel, args: unknown[]) => {
    host.log(level, args.map(stringifyArg));
  };
  return {
    log: (...args: unknown[]) => emit("log", args),
    info: (...args: unknown[]) => emit("info", args),
    warn: (...args: unknown[]) => emit("warn", args),
    error: (...args: unknown[]) => emit("error", args),
    debug: (...args: unknown[]) => emit("debug", args),
    trace: (...args: unknown[]) => emit("debug", args),
    dir: (arg: unknown) => emit("log", [arg]),
  } as unknown as Console;
}
