/**
 * Network-on-demand FsBackend. A read-only lower layer whose tree is described
 * up front by a manifest, but whose file *contents* are fetched lazily on first
 * read and then cached in memory for the lifetime of the instance.
 *
 * `exists`, `isDir` and `list` answer purely from the manifest — no network —
 * so directory traversal (`walk`/`glob`) is cheap and never pulls bytes it
 * doesn't need. Only `readBytes` touches the network. Mutating methods throw:
 * writes belong in the overlay's upper layer.
 *
 * The instance owns the cache, so keep one instance alive across turns (don't
 * rebuild it) to keep fetched bytes warm.
 */

import type { FsBackend, FileInfo } from "../backend";
import { normalize, dirname } from "../path";
import { listChildren, type ListFile } from "../listing";

export interface FetchFileEntry {
  /** Absolute VFS path the file appears at, e.g. "/refs/spec.pdf". */
  path: string;
  /** URL the bytes are fetched from on first read. */
  url: string;
  /** Byte length, if known, so `list` can report a size without fetching. */
  size?: number;
}

/** Fetch the bytes at `url`. Injectable so non-browser hosts (and tests) can
 *  supply their own transport; defaults to the global `fetch`. */
export type FetchBytes = (url: string) => Promise<Uint8Array>;

const defaultFetchBytes: FetchBytes = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

export class FetchFsBackend implements FsBackend {
  private entries = new Map<string, FetchFileEntry>();
  private dirs = new Set<string>(["/"]);
  private cache = new Map<string, Promise<Uint8Array>>();

  constructor(
    manifest: Iterable<FetchFileEntry>,
    private fetchBytes: FetchBytes = defaultFetchBytes,
  ) {
    for (const entry of manifest) {
      const n = normalize(entry.path);
      this.entries.set(n, { ...entry, path: n });
      for (let dir = dirname(n); dir !== "/"; dir = dirname(dir)) {
        this.dirs.add(dir);
      }
    }
  }

  readBytes(path: string): Promise<Uint8Array> {
    const n = normalize(path);
    const cached = this.cache.get(n);
    if (cached) return cached;
    const entry = this.entries.get(n);
    if (!entry) return Promise.reject(new Error(`File '${path}' not found`));
    // Cache the in-flight promise so concurrent reads share one fetch; drop it
    // on failure so a later read can retry rather than replaying the error.
    const pending = this.fetchBytes(entry.url).catch((err) => {
      this.cache.delete(n);
      throw err;
    });
    this.cache.set(n, pending);
    return pending;
  }

  async exists(path: string): Promise<boolean> {
    const n = normalize(path);
    return this.entries.has(n) || this.dirs.has(n);
  }

  async isDir(path: string): Promise<boolean> {
    return this.dirs.has(normalize(path));
  }

  async list(path: string): Promise<FileInfo[]> {
    const files: ListFile[] = [...this.entries.values()].map((e) => ({
      path: e.path,
      size: e.size ?? 0,
      mtime: "",
    }));
    return listChildren(path, files, this.dirs);
  }

  async writeBytes(): Promise<void> {
    throw new Error("read-only layer");
  }

  async mkdir(): Promise<void> {
    throw new Error("read-only layer");
  }

  async delete(): Promise<void> {
    throw new Error("read-only layer");
  }
}
