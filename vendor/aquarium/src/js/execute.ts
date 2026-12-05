/**
 * Core SES-based JS execution. Calls `lockdown()` once, then evaluates each
 * script in a fresh Compartment. That alone doesn't keep runs apart (see
 * `JsRunner`, which gives each run its own worker).
 *
 * Knows nothing about Web Workers or postMessage — those live in `worker.ts`.
 * Keeping them apart lets the SES bit be tested directly without spawning a
 * worker.
 */

import "ses";
import { createShims } from "./shims/index";
import { formatError } from "./shims/console";
import type { ShimHost } from "./host";
import type { HostOp } from "./protocol";

let locked = false;

const SELF_ORIGIN =
  typeof self !== "undefined" && self.location ? self.location.origin : "";

async function sameOriginFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url =
    typeof input === "string" || input instanceof URL
      ? new URL(input, SELF_ORIGIN || undefined)
      : new URL(input.url, SELF_ORIGIN || undefined);
  if (SELF_ORIGIN && url.origin !== SELF_ORIGIN) {
    throw new Error(
      `sandbox fetch blocked: ${url.origin} is not same-origin (only ${SELF_ORIGIN} is allowed)`,
    );
  }
  return fetch(input as RequestInfo, init);
}

function ensureLockdown(): void {
  if (locked) return;
  const lockdown = (globalThis as { lockdown?: (opts?: unknown) => void })
    .lockdown;
  if (!lockdown) {
    throw new Error("ses lockdown() was not installed on globalThis");
  }
  lockdown({
    errorTaming: "unsafe",
    consoleTaming: "unsafe",
    overrideTaming: "min",
  });
  locked = true;
}

interface CompartmentCtor {
  new (endowments: Record<string, unknown>): {
    evaluate(source: string): unknown;
  };
}

function getCompartment(): CompartmentCtor {
  const C = (globalThis as { Compartment?: CompartmentCtor }).Compartment;
  if (!C) throw new Error("ses Compartment is not available");
  return C;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  error?: string;
}

export interface RunCodeOptions {
  cwd: string;
  request: (op: HostOp, args: unknown[]) => Promise<unknown>;
  /**
   * Called once the wrapper Promise resolves, before stdout/stderr are
   * snapshotted. Lets the caller wait for fire-and-forget work (e.g. an
   * unawaited async IIFE doing fs I/O) to settle so its writes land and
   * its late `console.log`s are still captured. Must not throw.
   */
  drain?: () => Promise<void>;
  /**
   * CommonJS-style helper modules to expose via `require(name)` inside the
   * sandbox. Each value is evaluated in the same Compartment as the user
   * code, with `module`, `exports`, and `require` in scope; the result of
   * `module.exports` becomes the module's exports object.
   */
  extraModules?: Record<string, string>;
  /**
   * Pre-built native modules (live objects, not source) to expose via
   * `require(name)` — e.g. document libraries the host bundles into its worker.
   * Merged on top of the base modules by `createShims`.
   */
  nativeModules?: Record<string, unknown>;
  /**
   * Names of host-admitted tools (e.g. `["dice__roll_dice",
   * "registry_search"]`) to endow as a `tools` global, so sandboxed code can
   * call `tools.dice__roll_dice(args)` / `tools.registry_search(args)`. Each
   * entry proxies to the host op `tools.call`, invoked with `[name, args]`.
   * Omit or pass an empty array to leave `tools` unendowed entirely — code
   * that references it then throws a plain `ReferenceError`, as for any other
   * undeclared global.
   */
  toolNames?: string[];
}

/**
 * Evaluate `code` in a fresh hardened Compartment. The code is wrapped in an
 * async IIFE so top-level `await` works. Anything written to `console` is
 * collected; anything thrown becomes `result.error`.
 */
export async function runCode(
  code: string,
  options: RunCodeOptions,
): Promise<RunResult> {
  ensureLockdown();

  const stdout: string[] = [];
  const stderr: string[] = [];

  const host: ShimHost = {
    request: options.request,
    cwd: () => options.cwd,
    log: (level, args) => {
      const line = args.join(" ");
      if (level === "warn" || level === "error") {
        stderr.push(line);
      } else {
        stdout.push(line);
      }
    },
  };

  const shims = createShims(host, options.nativeModules);
  const Compartment = getCompartment();

  const endowments: Record<string, unknown> = {
    require: shims.require,
    console: shims.console,
    Buffer: shims.Buffer,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    atob: atob.bind(globalThis),
    btoa: btoa.bind(globalThis),
    setTimeout: setTimeout.bind(globalThis),
    clearTimeout: clearTimeout.bind(globalThis),
    setInterval: setInterval.bind(globalThis),
    clearInterval: clearInterval.bind(globalThis),
    queueMicrotask: queueMicrotask.bind(globalThis),
    structuredClone:
      typeof structuredClone === "function"
        ? structuredClone.bind(globalThis)
        : undefined,
    // SES gives child compartments a powerless `%SharedDate%` whose `Date.now()`
    // and no-arg `new Date()` throw — a covert-channel/determinism guard. That's
    // outside our threat model (sandbox isolation comes from the curated
    // endowments and frozen intrinsics, not from hiding the clock) and it breaks
    // ordinary date handling, so endow the real start-realm `Date`.
    Date,
    // Some host-provided native modules probe Web Crypto at import time
    // (e.g. PDF libraries via pkijs / @noble/ciphers), so expose it.
    crypto: typeof crypto !== "undefined" ? crypto : undefined,
    // Skill .js modules talk to capability backends (e.g. /api/jira/*) via
    // fetch. Restrict to same-origin so a misbehaving skill can't POST data
    // to an attacker server (responses would be CORS-blocked, but the
    // request body still leaves the browser).
    fetch: sameOriginFetch,
    Headers,
    Request,
    Response,
  };

  // Only endowed when a tool is admitted, so code referencing `tools` otherwise
  // throws a plain ReferenceError rather than finding an empty object. Not
  // hardened, like the other endowments.
  if (options.toolNames?.length) {
    endowments.tools = Object.fromEntries(
      options.toolNames.map((name) => [
        name,
        async (args: unknown) => options.request("tools.call", [name, args]),
      ]),
    );
  }

  const compartment = new Compartment(endowments);

  // Evaluate skill helper modules first so they're available to user code via
  // `require()`. They share the user code's compartment + endowments, so they
  // see the same `require` and can pull in fs/path/etc themselves.
  for (const [name, src] of Object.entries(options.extraModules ?? {})) {
    const wrapped =
      `((function(module, exports, require){\n${src}\n;return module.exports;})({exports:{}}, {}, require))`;
    try {
      const moduleExports = compartment.evaluate(wrapped);
      // Defined, not assigned: a skill file named __proto__.js must not change the object's prototype.
      Object.defineProperty(shims.modules, name, {
        value: moduleExports,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } catch (e) {
      return {
        stdout: stdout.join("\n"),
        stderr: stderr.join("\n"),
        error: `failed to load skill module '${name}': ${formatError(e)}`,
      };
    }
  }

  const wrapped = `(async () => {\n${code}\n})()`;

  try {
    const value = compartment.evaluate(wrapped);
    if (value && typeof (value as PromiseLike<unknown>).then === "function") {
      await (value as PromiseLike<unknown>);
    }
    if (options.drain) await options.drain();
    return { stdout: stdout.join("\n"), stderr: stderr.join("\n") };
  } catch (e) {
    if (options.drain) await options.drain();
    return {
      stdout: stdout.join("\n"),
      stderr: stderr.join("\n"),
      error: formatError(e),
    };
  }
}
