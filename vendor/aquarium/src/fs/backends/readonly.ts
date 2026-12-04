/**
 * Read-only FsBackend over a fixed set of files held in memory. Serves content
 * that ships with the build (a source bundle) or is seeded once at boot (e.g.
 * the host's skills) as a lower layer in an `OverlayFsBackend`.
 *
 * The read path is a seeded `MemoryFsBackend`; every mutating method throws, so
 * the layer is safe to share and any accidental direct write fails loudly
 * rather than silently diverging from its source.
 */

import type { FsBackend, FileInfo } from "../backend";
import { MemoryFsBackend } from "./memory";

const READONLY = "read-only layer";

export class ReadOnlyFsBackend implements FsBackend {
  private store: MemoryFsBackend;

  constructor(files: Iterable<{ path: string; content: Uint8Array }>) {
    this.store = new MemoryFsBackend(files);
  }

  readBytes(path: string): Promise<Uint8Array> {
    return this.store.readBytes(path);
  }

  exists(path: string): Promise<boolean> {
    return this.store.exists(path);
  }

  isDir(path: string): Promise<boolean> {
    return this.store.isDir(path);
  }

  list(path: string): Promise<FileInfo[]> {
    return this.store.list(path);
  }

  async writeBytes(): Promise<void> {
    throw new Error(READONLY);
  }

  async mkdir(): Promise<void> {
    throw new Error(READONLY);
  }

  async delete(): Promise<void> {
    throw new Error(READONLY);
  }
}
