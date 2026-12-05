/**
 * VirtualFs — a backend-agnostic filesystem facade shared across the agent's
 * tools. Paths are absolute POSIX strings (e.g. "/workspace/foo.txt"); "/" is
 * the root.
 *
 * The facade owns everything that doesn't depend on the storage medium: text
 * encode/decode over the backend's bytes API, `walk`/`grep`/`glob`, and change
 * events. The medium-specific bits live behind `FsBackend` — `IdbFsBackend`
 * in a browser, `MemoryFsBackend` in Node and tests.
 */

import type { FsBackend, FileInfo } from "./backend";
import { IdbFsBackend, indexedDbAvailable } from "./backends/idb";
import { MemoryFsBackend } from "./backends/memory";
import { OverlayFsBackend, type Mount } from "./backends/overlay";
import { normalize, dirname, basename } from "./path";

export type { FileInfo } from "./backend";

export interface VfsEvent {
  type: "write" | "delete" | "mkdir";
  path: string;
}

type Listener = (event: VfsEvent) => void;

/** Produces the text of a file in a binary format, such as a PDF's extracted text. */
export type TextConverter = (bytes: Uint8Array, path: string) => Promise<string>;

let _textConverters: Record<string, TextConverter> = {};

/**
 * Set the host's converters, keyed by lower-case extension without the dot.
 * Set from `AgentConfig.textConverters` by `configureAgent`. They live at the
 * facade so the file tools (`read_file`, `grep`, `edit_file`) all see the same
 * view of a file, while `readBytes` keeps the original. The sandbox's `fs`
 * reads bytes, as Node's does. A converted file can't be written as text, and
 * `grep` over a directory skips it.
 */
export function setTextConverters(converters: Record<string, TextConverter>): void {
  _textConverters = converters;
}

/** The extensions the host converts, for the tool descriptions that name them. */
export function convertedExtensions(): string[] {
  return Object.keys(_textConverters);
}

export function textConverterFor(path: string): TextConverter | undefined {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? _textConverters[name.slice(dot + 1).toLowerCase()] : undefined;
}

export class VirtualFs {
  private listeners = new Set<Listener>();

  constructor(private backend: FsBackend) {}

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: VfsEvent) {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch (err) {
        console.error("vfs listener error", err);
      }
    }
  }

  exists(path: string): Promise<boolean> {
    return this.backend.exists(path);
  }

  isDir(path: string): Promise<boolean> {
    return this.backend.isDir(path);
  }

  async readText(path: string): Promise<string> {
    const bytes = await this.backend.readBytes(path);
    const convert = textConverterFor(path);
    return convert ? convert(bytes, normalize(path)) : new TextDecoder().decode(bytes);
  }

  readBytes(path: string): Promise<Uint8Array> {
    return this.backend.readBytes(path);
  }

  async writeText(path: string, content: string): Promise<void> {
    // Its text is a view of its bytes, so writing that text back would destroy
    // the original. Bytes, as from the sandbox, still go through `writeBytes`.
    if (textConverterFor(path)) {
      throw new Error(
        `'${path}' is shown as text converted from its original bytes, so it can't be written as text. Write a new file instead.`,
      );
    }
    await this.backend.writeBytes(path, new TextEncoder().encode(content));
    this.emit({ type: "write", path: normalize(path) });
  }

  async writeBytes(path: string, content: Uint8Array): Promise<void> {
    await this.backend.writeBytes(path, content);
    this.emit({ type: "write", path: normalize(path) });
  }

  async mkdir(path: string): Promise<void> {
    await this.backend.mkdir(path);
    this.emit({ type: "mkdir", path: normalize(path) });
  }

  list(path: string): Promise<FileInfo[]> {
    return this.backend.list(path);
  }

  async walk(path = "/"): Promise<FileInfo[]> {
    const out: FileInfo[] = [];
    const stack = [path];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const info of await this.list(cur)) {
        out.push(info);
        if (info.is_dir) stack.push(info.path.replace(/\/$/, ""));
      }
    }
    return out;
  }

  async delete(path: string): Promise<void> {
    await this.backend.delete(path);
    this.emit({ type: "delete", path: normalize(path) });
  }

  async grep(
    pattern: string,
    path = "/",
  ): Promise<{ path: string; line: number; text: string }[]> {
    const re = new RegExp(pattern);
    const matches: { path: string; line: number; text: string }[] = [];
    // A directory greps everything under it; a file path greps just that file.
    // (walk() on a file yields nothing, so without this a file path would
    // silently return no matches — e.g. grepping an evicted /large_tool_results
    // entry by the path the eviction message hands back.)
    // A directory skips converted files: converting one can be slow and costly
    // (OCR, say), so a search converts only a file it names.
    const targets = (await this.isDir(path))
      ? (await this.walk(path))
          .filter((info) => !info.is_dir && !textConverterFor(info.path))
          .map((i) => i.path)
      : [path];
    for (const filePath of targets) {
      try {
        const content = await this.readText(filePath);
        content.split("\n").forEach((line, i) => {
          if (re.test(line))
            matches.push({ path: filePath, line: i + 1, text: line });
        });
      } catch {
        // skip unreadable (missing path, binary, etc.)
      }
    }
    return matches;
  }

  async glob(pattern: string): Promise<FileInfo[]> {
    // Matched against each file's full absolute path, so the pattern is itself
    // the scope, e.g. `/foo/**/*.md`.
    const re = globToRegExp(pattern);
    return (await this.walk()).filter((f) => re.test(f.path));
  }
}

// `*` and `?` stay within a single path segment; `**/` spans zero or more
// directories, so `/src/**/*.ts` matches both `/src/a.ts` and `/src/x/b.ts`.
// Placeholders are expanded last so the regex syntax they introduce isn't
// reprocessed by the `*`/`?` passes.
export function globToRegExp(pattern: string): RegExp {
  return new RegExp(
    "^" +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*\//g, "::GLOBSTAR_SLASH::")
        .replace(/\*\*/g, "::DOUBLESTAR::")
        .replace(/\*/g, "[^/]*")
        .replace(/\?/g, "[^/]")
        .replace(/::GLOBSTAR_SLASH::/g, "(?:.*/)?")
        .replace(/::DOUBLESTAR::/g, ".*") +
      "$",
  );
}

/**
 * Pick the writable upper layer for the current environment: IndexedDB (see the
 * header of `backends/idb.ts` for why not OPFS), or memory for a runtime without
 * it, such as Node in tests.
 */
export function makeUpperBackend(rootPath?: string): FsBackend {
  return indexedDbAvailable() ? new IdbFsBackend(rootPath) : new MemoryFsBackend();
}

// Shared singleton — used by the agent backend, tools, and the UI.
// `setActiveProject` swaps the singleton to a VFS scoped to that project's
// root. All chats inside a project share that filesystem.
//
// The backend is always an `OverlayFsBackend` so read-only layers (skills, a
// bundle, network sources) can be attached after async config resolves via
// `setReadonlyLayers`. With no lowers it behaves exactly like the bare upper.
let _vfs: VirtualFs | null = null;
let _overlay: OverlayFsBackend | null = null;
let _activeProjectId: string | null = null;
let _fsRoot = "/";
let _upperFactory: ((rootPath: string) => FsBackend) | null = null;

/**
 * Replace the environment-picked writable layer with the host's own, e.g. a
 * disk-backed store on a Node server. Set from `AgentConfig.upperBackend` by
 * `configureAgent`. Like `setFsRoot`, a change rebuilds the active VFS.
 */
export function setUpperBackendFactory(factory: ((rootPath: string) => FsBackend) | undefined): void {
  const next = factory ?? null;
  if (next === _upperFactory) return;
  _upperFactory = next;
  if (_vfs) {
    _vfs = buildVfs(_activeProjectId ? projectRoot(_activeProjectId) : _fsRoot);
  }
}

/**
 * Namespace ALL of the harness's storage — project trees and the default
 * unscoped VFS — under a directory (e.g. "/myapp"), so multiple aquarium hosts
 * served from one origin don't share or clobber each other's files. Set from
 * `AgentConfig.fsRoot` by `configureAgent`; defaults to "/". Changing the root rebuilds the active VFS so
 * a late configure still lands correctly.
 */
export function setFsRoot(root: string): void {
  const next = "/" + root.split("/").filter(Boolean).join("/");
  if (next === _fsRoot) return;
  _fsRoot = next;
  if (_vfs) {
    _vfs = buildVfs(
      _activeProjectId ? projectRoot(_activeProjectId) : _fsRoot,
    );
  }
}

function fsRootPrefix(): string {
  return _fsRoot === "/" ? "" : _fsRoot;
}

function projectRoot(id: string): string {
  return `${fsRootPrefix()}/projects/${id}`;
}

function makeUpper(rootPath: string): FsBackend {
  return _upperFactory ? _upperFactory(rootPath) : makeUpperBackend(rootPath);
}

function buildVfs(rootPath: string): VirtualFs {
  _overlay = new OverlayFsBackend({ upper: makeUpper(rootPath) });
  return new VirtualFs(_overlay);
}

export function getVfs(): VirtualFs {
  if (!_vfs) _vfs = buildVfs(_fsRoot);
  return _vfs;
}

export function getActiveProjectId(): string | null {
  return _activeProjectId;
}

export function setActiveProject(projectId: string): VirtualFs {
  if (_activeProjectId !== projectId || !_vfs) {
    _activeProjectId = projectId;
    _vfs = buildVfs(projectRoot(projectId));
  }
  return _vfs;
}

/**
 * Attach the read-only lower layers to the active VFS, replacing any previous
 * set. No-op when the current VFS isn't overlay-backed (e.g. a test injected a
 * plain backend via `setVfsForTesting`). Called once async config has resolved
 * the host's skills / bundle / network layers (see `build.ts`).
 */
export function setReadonlyLayers(layers: FsBackend[]): void {
  _overlay?.setLowers(layers);
}

/** Attach the host's writable mounts to the active VFS, as `setReadonlyLayers`
 *  attaches its lowers. */
export function setMounts(mounts: Mount[]): void {
  _overlay?.setMounts(mounts);
}

/**
 * Test seam: force `getVfs()` to return `vfs` (typically a `MemoryFsBackend`
 * instance the test holds a reference to), or reset to lazy default with `null`.
 */
export function setVfsForTesting(vfs: VirtualFs | null = null): void {
  _vfs = vfs;
  _overlay = null;
  _activeProjectId = null;
}

export async function deleteProjectFs(projectId: string): Promise<void> {
  if (_activeProjectId === projectId) {
    // Drop the active VFS so its backend can't be reused; the next getVfs() or
    // setActiveProject() builds a fresh one. For a memory-backed upper this drop
    // *is* the deletion — the files live in the discarded instance.
    _activeProjectId = null;
    _vfs = null;
    _overlay = null;
  }
  await makeUpper(projectRoot(projectId)).delete("/");
}

export const path = { normalize, dirname, basename };
