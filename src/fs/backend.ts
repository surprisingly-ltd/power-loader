/**
 * FsBackend — the raw, path-addressed storage primitives that differ between
 * stores. Everything backend-agnostic
 * (text encode/decode, walk/grep/glob, change events) lives in `VirtualFs`.
 *
 * Deliberately **bytes-only**: there is a single storage path for all content,
 * so binary files round-trip losslessly. (The previous in-memory store kept
 * strings and corrupted binary data through a TextEncoder/TextDecoder hop.)
 */

export interface FileInfo {
  path: string;
  is_dir: boolean;
  size: number;
  modified_at: string;
}

export interface FsBackend {
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, content: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  isDir(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  /** Single-level listing. Directory entries have a trailing "/" in `path`. */
  list(path: string): Promise<FileInfo[]>;
  /** Removes a file, or a directory and everything under it; `"/"` empties the
   *  backend's whole root. A missing path is not an error. */
  delete(path: string): Promise<void>;
}
