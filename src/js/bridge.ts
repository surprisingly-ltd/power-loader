import type { VirtualFs } from "../fs/vfs";
import type { HostOp } from "./protocol";
import { callSandboxTool, sandboxToolNames, type SandboxToolSet } from "./sandboxTools";

/**
 * Main-thread handler for sandbox-side host requests. Translates each
 * `HostOp` into the appropriate call on the shared VirtualFs.
 *
 * Returning a value sends it back to the sandbox as the request's `result`.
 * Throwing here turns into an error message in the sandbox.
 */
export interface BridgeContext {
  vfs: VirtualFs;
  /** Aborts the run's tool calls when their results can no longer be used. */
  signal?: AbortSignal;
  /** Prefix for the ids of the run's tool calls; see `sandboxCallIdPrefix` in
   *  ./sandboxTools. Per run, so concurrent runs stay distinct. */
  callIdPrefix?: string;
  /** The run's own tools, in place of the turn's; see `ExecuteOptions.tools`. */
  tools?: SandboxToolSet;
}

type Encoding =
  | "utf-8"
  | "utf8"
  | "ascii"
  | "base64"
  | "hex"
  | "binary"
  | "latin1"
  | null;

function bytesToBinary(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

function binaryToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++)
    s += bytes[i]!.toString(16).padStart(2, "0");
  return s;
}

function hexToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++)
    out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

function decode(bytes: Uint8Array, encoding: Encoding): string {
  switch (encoding) {
    case "ascii":
      return new TextDecoder("ascii").decode(bytes);
    case "latin1":
    case "binary":
      return bytesToBinary(bytes);
    case "base64":
      return btoa(bytesToBinary(bytes));
    case "hex":
      return bytesToHex(bytes);
    case "utf8":
    case "utf-8":
    default:
      return new TextDecoder("utf-8").decode(bytes);
  }
}

function encode(
  data: string | Uint8Array,
  encoding: Encoding,
): Uint8Array {
  if (data instanceof Uint8Array) return data;
  switch (encoding) {
    case "latin1":
    case "binary":
      return binaryToBytes(data);
    case "base64":
      return binaryToBytes(atob(data));
    case "hex":
      return hexToBytes(data);
    case "ascii":
    case "utf8":
    case "utf-8":
    default:
      return new TextEncoder().encode(data);
  }
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

export async function handleHostRequest(
  op: HostOp,
  args: unknown[],
  ctx: BridgeContext,
): Promise<unknown> {
  const { vfs } = ctx;
  switch (op) {
    case "fs.readFile": {
      const [path, encoding] = args as [string, Encoding];
      // Bytes, as Node's fs reads them, even for a file the file tools show
      // converted to text: code that decodes a PDF should get what's in it.
      const bytes = await vfs.readBytes(path);
      if (encoding) return decode(bytes, encoding);
      return bytes;
    }
    case "fs.writeFile": {
      const [path, data, encoding] = args as [
        string,
        string | Uint8Array,
        Encoding,
      ];
      await vfs.mkdir(parentDir(path));
      const bytes = encode(data, encoding);
      await vfs.writeBytes(path, bytes);
      return undefined;
    }
    case "fs.appendFile": {
      const [path, data] = args as [string, string | Uint8Array];
      const next = encode(data, "utf8");
      let existing: Uint8Array;
      try {
        existing = await vfs.readBytes(path);
      } catch {
        existing = new Uint8Array(0);
      }
      const merged = new Uint8Array(existing.length + next.length);
      merged.set(existing, 0);
      merged.set(next, existing.length);
      await vfs.mkdir(parentDir(path));
      await vfs.writeBytes(path, merged);
      return undefined;
    }
    case "fs.readdir": {
      const [path] = args as [string];
      const list = await vfs.list(path);
      return list.map((f) => {
        const name = f.path.replace(/\/$/, "");
        const idx = name.lastIndexOf("/");
        return idx < 0 ? name : name.slice(idx + 1);
      });
    }
    case "fs.stat": {
      const [path] = args as [string];
      const isDir = await vfs.isDir(path);
      if (isDir) {
        return { isFile: false, isDirectory: true, size: 0, mtimeMs: 0 };
      }
      const bytes = await vfs.readBytes(path);
      return {
        isFile: true,
        isDirectory: false,
        size: bytes.length,
        mtimeMs: 0,
      };
    }
    case "fs.mkdir": {
      const [path] = args as [string, { recursive?: boolean } | undefined];
      await vfs.mkdir(path);
      return undefined;
    }
    case "fs.rm": {
      const [path] = args as [
        string,
        { recursive?: boolean; force?: boolean } | undefined,
      ];
      await vfs.delete(path);
      return undefined;
    }
    case "fs.exists": {
      const [path] = args as [string];
      return await vfs.exists(path);
    }
    case "tools.call": {
      // The `tools` global's entries all proxy here. Every admitted name maps
      // to an AgentTool the harness holds, so this dispatches to the same
      // object the model would have called natively — see ./sandboxTools.
      const [name, callArgs] = args as [string, unknown];
      const result = callSandboxTool(name, callArgs, ctx);
      if (result) return result;
      const available = sandboxToolNames(ctx.tools);
      throw new Error(
        `Unknown tool "${name}". Available on \`tools\`: ` +
          `${available.length > 0 ? available.join(", ") : "(none)"}.`,
      );
    }
    default:
      throw new Error(`Unknown host op: ${String(op)}`);
  }
}
