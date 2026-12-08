import type { ShimHost } from "../host";
import { createFs } from "./fs";
import { createConsole } from "./console";
import pathModule from "./path";
import osModule from "./os";
import { Buffer } from "./buffer";

/**
 * Build the set of node-ish modules wired to a particular host.
 *
 * `nativeModules` is merged on top of the base set: it carries host-provided
 * libraries (e.g. document libs) that can't be base modules because they would
 * pull deployment-specific dependencies into agent-core. The host bundles them
 * into its own worker entry and passes them through here.
 */
export function createShims(
  host: ShimHost,
  nativeModules: Record<string, unknown> = {},
) {
  const fs = createFs(host);
  const console = createConsole(host);

  // A Map, so a module's name is never a property name: a skill file named __proto__.js is just a module.
  const modules = new Map<string, unknown>(Object.entries({
    fs,
    "fs/promises": fs,
    "node:fs": fs,
    "node:fs/promises": fs,
    path: pathModule,
    "node:path": pathModule,
    os: osModule,
    "node:os": osModule,
    buffer: { Buffer },
    "node:buffer": { Buffer },
    console: { default: console, ...console },
    "node:console": { default: console, ...console },
    ...nativeModules,
  }));

  function require(id: string): unknown {
    if (modules.has(id)) return modules.get(id);
    throw new Error(`Cannot find module '${id}'`);
  }

  return {
    require,
    console,
    Buffer,
    modules,
  };
}
