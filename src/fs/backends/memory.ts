/**
 * In-memory FsBackend. Used where there's no IndexedDB, in tests, and as
 * the read path behind `ReadOnlyFsBackend`. Stores file contents as
 * `Uint8Array`, so binary files round-trip losslessly.
 *
 * Pass `seed` to pre-populate the store synchronously at construction (so a
 * read-only layer can be ready without an async write loop).
 */

import type { FsBackend, FileInfo } from "../backend";
import { normalize } from "../path";
import { listChildren } from "../listing";

export class MemoryFsBackend implements FsBackend {
  private files = new Map<string, { content: Uint8Array; mtime: string }>();
  private dirs = new Set<string>(["/"]);

  constructor(seed?: Iterable<{ path: string; content: Uint8Array }>) {
    if (seed) for (const f of seed) this.set(f.path, f.content);
  }

  private set(path: string, content: Uint8Array): void {
    const n = normalize(path);
    let cur = "/";
    for (const seg of n.split("/").slice(1, -1)) {
      cur = cur === "/" ? `/${seg}` : `${cur}/${seg}`;
      this.dirs.add(cur);
    }
    this.files.set(n, { content, mtime: new Date().toISOString() });
  }

  async writeBytes(path: string, content: Uint8Array): Promise<void> {
    this.set(path, content);
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const f = this.files.get(normalize(path));
    if (!f) throw new Error(`File '${path}' not found`);
    return f.content;
  }

  async exists(path: string): Promise<boolean> {
    const n = normalize(path);
    return this.files.has(n) || this.dirs.has(n);
  }

  async isDir(path: string): Promise<boolean> {
    return this.dirs.has(normalize(path));
  }

  async mkdir(path: string): Promise<void> {
    const n = normalize(path);
    let cur = "/";
    for (const seg of n.split("/").slice(1)) {
      cur = cur === "/" ? `/${seg}` : `${cur}/${seg}`;
      this.dirs.add(cur);
    }
  }

  async list(path: string): Promise<FileInfo[]> {
    const files = [...this.files].map(([p, meta]) => ({
      path: p,
      size: meta.content.length,
      mtime: meta.mtime,
    }));
    return listChildren(path, files, this.dirs);
  }

  async delete(path: string): Promise<void> {
    const n = normalize(path);
    if (this.files.delete(n)) return;
    if (this.dirs.has(n)) {
      const prefix = n === "/" ? "/" : `${n}/`;
      if (n !== "/") this.dirs.delete(n);
      for (const f of [...this.files.keys()]) {
        if (f.startsWith(prefix)) this.files.delete(f);
      }
      for (const d of [...this.dirs]) {
        if (d !== "/" && d.startsWith(prefix)) this.dirs.delete(d);
      }
    }
  }
}
