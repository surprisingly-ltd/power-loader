/**
 * Single-level directory listing over a flat set of file entries plus an
 * explicit set of directory paths. Shared by the backends that store their
 * tree as a flat map (`MemoryFsBackend`, `FetchFsBackend`): each reports its
 * own file metadata (a memory file knows its byte length; a fetch entry knows
 * its manifest size), so the size comes in as data rather than being read off
 * content here.
 */

import type { FileInfo } from "./backend";
import { normalize } from "./path";

export interface ListFile {
  path: string;
  size: number;
  mtime: string;
}

export function listChildren(
  dirPath: string,
  files: Iterable<ListFile>,
  dirs: Iterable<string>,
): FileInfo[] {
  const n = normalize(dirPath);
  const prefix = n === "/" ? "/" : `${n}/`;
  const out: FileInfo[] = [];
  const seenDirs = new Set<string>();

  for (const f of files) {
    const p = normalize(f.path);
    if (!p.startsWith(prefix)) continue;
    const rel = p.slice(prefix.length);
    if (!rel) continue;
    const [head, ...rest] = rel.split("/");
    if (head === undefined) continue; // rel is non-empty, so head is always present
    if (rest.length === 0) {
      out.push({
        path: prefix + head,
        is_dir: false,
        size: f.size,
        modified_at: f.mtime,
      });
    } else if (!seenDirs.has(head)) {
      seenDirs.add(head);
      out.push({ path: prefix + head + "/", is_dir: true, size: 0, modified_at: "" });
    }
  }

  for (const d of dirs) {
    const dn = normalize(d);
    if (dn === n || !dn.startsWith(prefix)) continue;
    const rel = dn.slice(prefix.length);
    if (!rel) continue;
    const head = rel.split("/")[0]!; // rel is non-empty, so head is always present
    if (!seenDirs.has(head)) {
      seenDirs.add(head);
      out.push({ path: prefix + head + "/", is_dir: true, size: 0, modified_at: "" });
    }
  }

  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}
