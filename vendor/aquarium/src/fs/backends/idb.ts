/**
 * IndexedDB-backed `FsBackend` — the default writable store in the browser.
 *
 * ## Why not OPFS
 *
 * OPFS looks like the natural home for a filesystem, and it is what this
 * harness used first. But Firefox fsyncs per file operation, and on a real disk
 * that dominates everything else. Measured on one machine (Firefox on btrfs,
 * writing 4 KB files):
 *
 *   create + createWritable            92 ms per file
 *   the same, issued 64-way parallel   91 ms per file  (no gain — it serialises)
 *   sync access handle, open + close   39 ms per file  (before writing a byte)
 *   read via getFile()                0.4 ms per file
 *   IndexedDB put                     0.3 ms per file
 *
 * Importing a 644-file repository took 131 seconds through OPFS and 1.6 seconds
 * through OPFS *in Chromium on the same disk* — so this is a Firefox
 * implementation cost, not an inherent storage cost. A worker using
 * `FileSystemSyncAccessHandle` was built and measured first: it removed only
 * 17% of it, because the fsync is per operation rather than per API.
 *
 * IndexedDB does not fsync per write, in either engine, and is uniformly fast.
 * Since the workload here is thousands of small text files, that is the trade
 * worth making — this backend gives up OPFS's streaming and its comfort with
 * very large binaries, neither of which a source tree needs.
 *
 * ## Shape
 *
 * One database, one store, one record per path — files *and* directories, so
 * an empty directory is a real thing that survives a reload. Keys are absolute
 * normalized paths, and a `parent` index makes `list()` a lookup on the
 * children of one directory rather than a scan of the subtree.
 *
 * Because keys are absolute and self-describing, every backend instance shares
 * the one database: `rootPath` is a prefix applied on the way in and stripped
 * on the way out.
 */

import type { FsBackend, FileInfo } from "../backend";
import { normalize, dirname } from "../path";

const DB_NAME = "aquarium-fs";
const DB_VERSION = 1;
const STORE = "entries";
const PARENT_INDEX = "parent";

interface Entry {
  /** Absolute normalized path — the key. */
  path: string;
  /** Absolute normalized path of the containing directory; "" for the root. */
  parent: string;
  dir: boolean;
  mtime: number;
  bytes?: Uint8Array;
}

/** An error carrying a `code`, so callers can tell "missing" from "broken". */
function fsError(code: string, path: string): Error & { code: string } {
  return Object.assign(new Error(`${code}: ${path}`), { code });
}

export function indexedDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, {
        keyPath: "path",
      });
      store.createIndex(PARENT_INDEX, "parent", { unique: false });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("IndexedDB upgrade blocked by another tab"));
  });
  // A failed open must not be cached, or the first transient error would make
  // storage permanently unavailable for the life of the page.
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

/**
 * Issue one read and resolve with its result.
 *
 * Reads don't need to wait for the transaction to commit — the value is there
 * as soon as the request succeeds.
 */
async function read<T>(work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = work(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}

/**
 * Issue writes and resolve once the transaction *commits* — that, not the
 * individual request callbacks, is what makes them durable and visible to the
 * next transaction.
 *
 * `work` is **synchronous on purpose, and must stay that way.** An IndexedDB
 * transaction commits as soon as its request queue drains, and Firefox applies
 * that strictly: awaiting anything mid-transaction lets it commit early, so
 * `oncomplete` fires, this promise resolves *successfully*, and the writes
 * `work` had not issued yet are silently dropped. That cost 192 of 644 files
 * on the first version of this file, with no error anywhere. Queue every
 * request in one synchronous pass and the race cannot happen.
 */
async function write(work: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
    try {
      work(tx.objectStore(STORE));
    } catch (err) {
      reject(err);
      try {
        tx.abort();
      } catch {
        // already finished
      }
    }
  });
}

/** Every ancestor of `path`, roots first: "/a/b/c" → ["/a", "/a/b"]. */
function ancestors(path: string): string[] {
  const segments = normalize(path).split("/").filter(Boolean);
  const out: string[] = [];
  let current = "";
  for (const segment of segments.slice(0, -1)) {
    current += "/" + segment;
    out.push(current);
  }
  return out;
}

function dirEntry(path: string): Entry {
  return { path, parent: dirname(path), dir: true, mtime: Date.now() };
}

/**
 * Queue directory records for every ancestor of `path`.
 *
 * Unconditional `put` rather than get-then-put: checking first would mean
 * awaiting inside the transaction, which is exactly the hazard documented on
 * `write`. Rewriting a directory record that already exists is harmless — the
 * record is only a marker, its children are addressed independently, and
 * `list()` doesn't report a directory's mtime.
 */
function putParents(store: IDBObjectStore, path: string): void {
  for (const ancestor of ancestors(path)) store.put(dirEntry(ancestor));
}

/** Key range covering a directory's entire subtree, but not the directory. */
function subtree(path: string): IDBKeyRange {
  const prefix = path === "/" ? "/" : `${path}/`;
  return IDBKeyRange.bound(prefix, `${prefix}￿`);
}

export class IdbFsBackend implements FsBackend {
  private readonly root: string;

  constructor(rootPath?: string) {
    // normalize() leaves no trailing slash on anything but "/" itself.
    const root = rootPath ? normalize(rootPath) : "/";
    this.root = root === "/" ? "" : root;
  }

  private absolute(path: string): string {
    return normalize(`${this.root}/${path}`);
  }

  private relative(path: string): string {
    if (!this.root) return path;
    return path.startsWith(this.root) ? path.slice(this.root.length) || "/" : path;
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const key = this.absolute(path);
    const entry = (await read<Entry | undefined>((store) => store.get(key)));
    if (!entry || entry.dir) throw fsError("ENOENT", path);
    return entry.bytes ?? new Uint8Array(0);
  }

  async writeBytes(path: string, content: Uint8Array): Promise<void> {
    const key = this.absolute(path);
    // Copy: the caller may reuse or mutate the array after this resolves, and
    // IndexedDB stores a structured clone taken at request time, not at commit.
    const bytes = new Uint8Array(content.byteLength);
    bytes.set(content);
    await write((store) => {
      putParents(store, key);
      store.put({
        path: key,
        parent: dirname(key),
        dir: false,
        mtime: Date.now(),
        bytes,
      } satisfies Entry);
    });
  }

  async exists(path: string): Promise<boolean> {
    const key = this.absolute(path);
    if (key === "/" || key === this.root) return true;
    return (await read<number>((store) => store.count(key))) > 0;
  }

  async isDir(path: string): Promise<boolean> {
    const key = this.absolute(path);
    if (key === "/" || key === this.root) return true;
    const entry = await read<Entry | undefined>((store) => store.get(key));
    return !!entry && entry.dir;
  }

  async mkdir(path: string): Promise<void> {
    const key = this.absolute(path);
    if (key === "/") return;
    await write((store) => {
      putParents(store, key);
      store.put(dirEntry(key));
    });
  }

  async list(path: string): Promise<FileInfo[]> {
    const key = this.absolute(path);
    const children = await read<Entry[]>((store) =>
      store.index(PARENT_INDEX).getAll(key),
    );
    const out = children.map((entry) => ({
      // Directories are reported with a trailing slash, as every other backend
      // does — `VirtualFs.walk` and the host's file tree both rely on it.
      path: this.relative(entry.path) + (entry.dir ? "/" : ""),
      is_dir: entry.dir,
      size: entry.bytes?.byteLength ?? 0,
      modified_at: entry.dir ? "" : new Date(entry.mtime).toISOString(),
    }));
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }

  async delete(path: string): Promise<void> {
    const key = this.absolute(path);
    await write((store) => {
      // Recursive by construction: one ranged delete removes the whole subtree
      // in a single operation, however deep it is.
      store.delete(subtree(key));
      store.delete(key);
    });
  }
}
