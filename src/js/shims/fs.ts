import type { ShimHost } from "../host";
import { resolve as pathResolve } from "./path";
import { Buffer } from "./buffer";

/**
 * `fs` shim. Every operation is async and goes via the host. Only the promise-
 * shaped API is exposed — Node's callback variants would just be a thin
 * adaptor and agents are better steered toward the modern style anyway.
 *
 * Both `require('fs')` and `require('fs/promises')` return the same object.
 */

export interface Stats {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  size: number;
  mtimeMs: number;
}

type BufferEncoding =
  | "utf-8"
  | "utf8"
  | "ascii"
  | "base64"
  | "hex"
  | "binary"
  | "latin1";

export interface ReadFileOptions {
  encoding?: BufferEncoding | null;
}

export interface WriteFileOptions {
  encoding?: BufferEncoding | null;
}

export interface MkdirOptions {
  recursive?: boolean;
}

export interface RmOptions {
  recursive?: boolean;
  force?: boolean;
}

function resolvePath(host: ShimHost, p: string): string {
  if (p.startsWith("/")) return p;
  return pathResolve(host.cwd(), p);
}

function makeStats(raw: {
  isFile: boolean;
  isDirectory: boolean;
  size?: number;
  mtimeMs?: number;
}): Stats {
  return {
    isFile: () => raw.isFile,
    isDirectory: () => raw.isDirectory,
    isSymbolicLink: () => false,
    size: raw.size ?? 0,
    mtimeMs: raw.mtimeMs ?? 0,
  };
}

export function createFs(host: ShimHost) {
  async function readFile(
    path: string,
    options?: BufferEncoding | ReadFileOptions,
  ): Promise<string | Buffer> {
    const enc =
      typeof options === "string" ? options : options?.encoding ?? null;
    const result = await host.request("fs.readFile", [
      resolvePath(host, path),
      enc,
    ]);
    if (enc) return result as string;
    if (result instanceof Uint8Array) return Buffer.from(result);
    if (Array.isArray(result)) return Buffer.from(result as number[]);
    return Buffer.from(result as ArrayBuffer);
  }

  async function writeFile(
    path: string,
    data: string | Uint8Array,
    options?: BufferEncoding | WriteFileOptions,
  ): Promise<void> {
    const enc =
      typeof options === "string"
        ? options
        : options?.encoding ?? (typeof data === "string" ? "utf8" : null);
    let payload: string | Uint8Array;
    if (typeof data === "string") {
      payload = data;
    } else if (data instanceof Uint8Array) {
      payload = new Uint8Array(data);
    } else {
      payload = data;
    }
    await host.request("fs.writeFile", [resolvePath(host, path), payload, enc]);
  }

  async function appendFile(
    path: string,
    data: string | Uint8Array,
  ): Promise<void> {
    let payload: string | Uint8Array;
    if (typeof data === "string") {
      payload = data;
    } else if (data instanceof Uint8Array) {
      payload = new Uint8Array(data);
    } else {
      payload = data;
    }
    await host.request("fs.appendFile", [resolvePath(host, path), payload]);
  }

  async function readdir(path: string): Promise<string[]> {
    return (await host.request("fs.readdir", [
      resolvePath(host, path),
    ])) as string[];
  }

  async function stat(path: string): Promise<Stats> {
    const raw = (await host.request("fs.stat", [resolvePath(host, path)])) as {
      isFile: boolean;
      isDirectory: boolean;
      size?: number;
      mtimeMs?: number;
    };
    return makeStats(raw);
  }

  async function mkdir(path: string, options?: MkdirOptions): Promise<void> {
    await host.request("fs.mkdir", [resolvePath(host, path), options ?? {}]);
  }

  async function rm(path: string, options?: RmOptions): Promise<void> {
    await host.request("fs.rm", [resolvePath(host, path), options ?? {}]);
  }

  async function unlink(path: string): Promise<void> {
    await host.request("fs.rm", [resolvePath(host, path), { recursive: false }]);
  }

  async function access(path: string): Promise<void> {
    const ok = await host.request("fs.exists", [resolvePath(host, path)]);
    if (!ok) {
      const err = new Error(
        `ENOENT: no such file or directory, access '${path}'`,
      ) as Error & { code?: string };
      err.code = "ENOENT";
      throw err;
    }
  }

  async function exists(path: string): Promise<boolean> {
    return (await host.request("fs.exists", [
      resolvePath(host, path),
    ])) as boolean;
  }

  async function copyFile(src: string, dest: string): Promise<void> {
    const bytes = (await host.request("fs.readFile", [
      resolvePath(host, src),
      null,
    ])) as Uint8Array | ArrayBuffer | number[];
    const payload =
      bytes instanceof Uint8Array
        ? new Uint8Array(bytes)
        : Array.isArray(bytes)
          ? new Uint8Array(bytes)
          : new Uint8Array(bytes as ArrayBuffer);
    await host.request("fs.writeFile", [resolvePath(host, dest), payload, null]);
  }

  const syncNotSupported = (name: string) => () => {
    throw new Error(
      `fs.${name} is not available in this sandbox — the filesystem is async-only. ` +
        `Use \`await fs.${name.replace(/Sync$/, "")}(...)\` from \`fs/promises\` instead.`,
    );
  };

  const api = {
    readFile,
    writeFile,
    appendFile,
    readdir,
    stat,
    mkdir,
    rm,
    unlink,
    access,
    exists,
    copyFile,
    readFileSync: syncNotSupported("readFileSync"),
    writeFileSync: syncNotSupported("writeFileSync"),
    appendFileSync: syncNotSupported("appendFileSync"),
    readdirSync: syncNotSupported("readdirSync"),
    statSync: syncNotSupported("statSync"),
    existsSync: syncNotSupported("existsSync"),
    mkdirSync: syncNotSupported("mkdirSync"),
    rmSync: syncNotSupported("rmSync"),
    unlinkSync: syncNotSupported("unlinkSync"),
    accessSync: syncNotSupported("accessSync"),
    copyFileSync: syncNotSupported("copyFileSync"),
  };

  return {
    ...api,
    promises: api,
  };
}

export type FsShim = ReturnType<typeof createFs>;
