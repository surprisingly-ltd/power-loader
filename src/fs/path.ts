/**
 * POSIX path helpers shared by the VFS facade and its backends. Paths are
 * absolute strings (e.g. "/workspace/foo.txt"); "/" is the root.
 */

export function normalize(path: string): string {
  if (!path) return "/";
  if (!path.startsWith("/")) path = "/" + path;
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return "/" + parts.join("/");
}

export function dirname(path: string): string {
  const n = normalize(path);
  if (n === "/") return "/";
  const idx = n.lastIndexOf("/");
  return idx <= 0 ? "/" : n.slice(0, idx);
}

export function basename(path: string): string {
  const n = normalize(path);
  const idx = n.lastIndexOf("/");
  return n.slice(idx + 1);
}
