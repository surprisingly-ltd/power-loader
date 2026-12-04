/**
 * POSIX-only `path` module shim. No Windows separators, no drive letters —
 * matches the rest of the virtual filesystem.
 */

function normaliseArray(parts: string[], allowAboveRoot: boolean): string[] {
  const result: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (result.length && result[result.length - 1] !== "..") {
        result.pop();
      } else if (allowAboveRoot) {
        result.push("..");
      }
    } else {
      result.push(part);
    }
  }
  return result;
}

export function normalize(p: string): string {
  if (!p) return ".";
  const isAbsolute = p.startsWith("/");
  const trailing = p.endsWith("/") && p.length > 1;
  const segments = normaliseArray(p.split("/"), !isAbsolute);
  let out = segments.join("/");
  if (!out && !isAbsolute) out = ".";
  if (out && trailing) out += "/";
  return (isAbsolute ? "/" : "") + out;
}

export function join(...parts: string[]): string {
  if (parts.length === 0) return ".";
  return normalize(parts.filter((p) => typeof p === "string").join("/"));
}

export function resolve(...parts: string[]): string {
  let resolved = "";
  let absolute = false;
  for (let i = parts.length - 1; i >= 0 && !absolute; i--) {
    const p = parts[i];
    if (!p) continue;
    resolved = p + "/" + resolved;
    absolute = p.startsWith("/");
  }
  if (!absolute) resolved = "/" + resolved;
  const segments = normaliseArray(resolved.split("/"), false);
  return "/" + segments.join("/");
}

export function dirname(p: string): string {
  if (!p) return ".";
  const idx = p.lastIndexOf("/");
  if (idx === -1) return ".";
  if (idx === 0) return "/";
  return p.slice(0, idx);
}

export function basename(p: string, ext?: string): string {
  const idx = p.lastIndexOf("/");
  let base = idx === -1 ? p : p.slice(idx + 1);
  if (ext && base.endsWith(ext) && base !== ext) {
    base = base.slice(0, -ext.length);
  }
  return base;
}

export function extname(p: string): string {
  const base = basename(p);
  const idx = base.lastIndexOf(".");
  if (idx <= 0) return "";
  return base.slice(idx);
}

export function isAbsolute(p: string): boolean {
  return typeof p === "string" && p.startsWith("/");
}

export function relative(from: string, to: string): string {
  const fromParts = normalize(from).split("/").filter(Boolean);
  const toParts = normalize(to).split("/").filter(Boolean);
  let i = 0;
  while (
    i < fromParts.length &&
    i < toParts.length &&
    fromParts[i] === toParts[i]
  ) {
    i++;
  }
  const up = Array(fromParts.length - i).fill("..");
  return [...up, ...toParts.slice(i)].join("/") || ".";
}

export const sep = "/";
export const delimiter = ":";
export const posix = {
  normalize,
  join,
  resolve,
  dirname,
  basename,
  extname,
  isAbsolute,
  relative,
  sep,
  delimiter,
};

export default {
  normalize,
  join,
  resolve,
  dirname,
  basename,
  extname,
  isAbsolute,
  relative,
  sep,
  delimiter,
  posix,
};
