/**
 * OverlayFsBackend — a union of one writable `upper` layer over zero or more
 * read-only `lower` layers, in the manner of OverlayFS. It is itself an
 * `FsBackend`, so `VirtualFs` and everything above it (the file tools, the `js`
 * sandbox bridge, `walk`/`grep`/`glob`) are unchanged: the layering lives
 * entirely below the facade.
 *
 * Precedence is upper-first, then lowers in array order:
 *   - **read / isDir / exists** — the first layer that knows the path decides
 *     its type, so an upper entry shadows a lower one of the same name.
 *   - **write / mkdir** — always land in the upper layer. Writing over a path
 *     that exists only in a lower shadows it (copy-up), which is how a built-in
 *     file gets "edited": the new bytes live in `upper` and win on read.
 *   - **list** — the union of every layer, deduped by name with upper winning.
 *   - **delete** — removes from `upper` when present; a path that exists *only*
 *     in a lower throws, since a read-only layer can't be modified and there
 *     are no whiteout markers to hide it.
 *
 * The no-whiteout consequence to know: deleting a directory that exists in both
 * `upper` and a lower removes only the upper's copy; the lower's entries show
 * through again afterwards.
 *
 * **Mounts** sit outside the layering, like a bind mount. Every operation on a
 * mount point or below it goes to that mount's backend alone, writes included,
 * so the host decides where those files live (a server, say) and nothing under
 * the mount is ever copied up. The mount point shows in its parent's listing.
 */

import type { FsBackend, FileInfo } from "../backend";
import { normalize } from "../path";

/** A writable subtree served by its own backend. The backend is given absolute
 *  paths (the mount point itself and everything below it) and must answer for
 *  the mount point as a directory. */
export interface Mount {
  path: string;
  backend: FsBackend;
}

export interface OverlayLayers {
  /** The single writable layer. All writes, mkdirs and copy-ups land here. */
  upper: FsBackend;
  /** Read-only layers, searched after `upper` in array order. */
  lowers?: FsBackend[];
  mounts?: Mount[];
}

export class OverlayFsBackend implements FsBackend {
  private upper: FsBackend;
  private lowers: FsBackend[];
  private mounts: Mount[] = [];

  constructor({ upper, lowers = [], mounts = [] }: OverlayLayers) {
    this.upper = upper;
    this.lowers = lowers;
    this.setMounts(mounts);
  }

  /** Replace the read-only layers (the upper layer is fixed for the instance).
   *  Lets the host swap in skills / bundle / network layers once async config
   *  has resolved, without rebuilding the writable store. */
  setLowers(lowers: FsBackend[]): void {
    this.lowers = lowers;
  }

  /** Replace the mounts, as `setLowers` replaces the lowers. */
  setMounts(mounts: Mount[]): void {
    this.mounts = mounts.map((m) => ({ path: normalize(m.path), backend: m.backend }));
  }

  private mountFor(path: string): FsBackend | undefined {
    const n = normalize(path);
    return this.mounts.find((m) => n === m.path || n.startsWith(`${m.path}/`))?.backend;
  }

  /** Whether `path` is a directory above some mount point, e.g. "/a" for "/a/b". */
  private aboveMount(path: string): boolean {
    const n = normalize(path);
    const prefix = n === "/" ? "/" : `${n}/`;
    return this.mounts.some((m) => m.path.startsWith(prefix));
  }

  private layers(): FsBackend[] {
    return [this.upper, ...this.lowers];
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const mount = this.mountFor(path);
    if (mount) return mount.readBytes(normalize(path));
    for (const layer of this.layers()) {
      if (await layer.exists(path)) {
        if (await layer.isDir(path)) {
          throw new Error(`'${path}' is a directory`);
        }
        return layer.readBytes(path);
      }
    }
    throw new Error(`File '${path}' not found`);
  }

  async exists(path: string): Promise<boolean> {
    const mount = this.mountFor(path);
    if (mount) return mount.exists(normalize(path));
    if (this.aboveMount(path)) return true;
    for (const layer of this.layers()) {
      if (await layer.exists(path)) return true;
    }
    return false;
  }

  async isDir(path: string): Promise<boolean> {
    const mount = this.mountFor(path);
    if (mount) return mount.isDir(normalize(path));
    if (this.aboveMount(path)) return true;
    for (const layer of this.layers()) {
      if (await layer.exists(path)) return layer.isDir(path);
    }
    return false;
  }

  writeBytes(path: string, content: Uint8Array): Promise<void> {
    const mount = this.mountFor(path);
    if (mount) return mount.writeBytes(normalize(path), content);
    return this.upper.writeBytes(path, content);
  }

  mkdir(path: string): Promise<void> {
    const mount = this.mountFor(path);
    if (mount) return mount.mkdir(normalize(path));
    return this.upper.mkdir(path);
  }

  async list(path: string): Promise<FileInfo[]> {
    const mount = this.mountFor(path);
    if (mount) return mount.list(normalize(path));
    const merged = new Map<string, FileInfo>();
    // Mounts first, so a mount point hides whatever a layer has at that name.
    const n = normalize(path);
    const prefix = n === "/" ? "/" : `${n}/`;
    for (const m of this.mounts) {
      if (!m.path.startsWith(prefix)) continue;
      const head = m.path.slice(prefix.length).split("/")[0]!;
      merged.set(prefix + head, { path: `${prefix}${head}/`, is_dir: true, size: 0, modified_at: "" });
    }
    for (const layer of this.layers()) {
      for (const info of await layer.list(path)) {
        // Key by name (trailing "/" stripped) so an upper file shadows a lower
        // directory of the same name, and vice versa. First layer wins.
        const name = info.path.replace(/\/$/, "");
        if (!merged.has(name)) merged.set(name, info);
      }
    }
    return [...merged.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  async delete(path: string): Promise<void> {
    const mount = this.mountFor(path);
    if (mount) return mount.delete(normalize(path));
    if (this.aboveMount(path)) {
      throw new Error(`Cannot delete '${path}': it holds a mount`);
    }
    if (await this.upper.exists(path)) {
      await this.upper.delete(path);
      return;
    }
    for (const lower of this.lowers) {
      if (await lower.exists(path)) {
        throw new Error(
          `Cannot delete '${path}': it belongs to a read-only layer`,
        );
      }
    }
    // Not in any layer — defer to the upper's missing-path behaviour.
    await this.upper.delete(path);
  }
}
