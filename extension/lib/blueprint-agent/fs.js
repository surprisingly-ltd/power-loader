// The blueprint assistant's filesystem (docs/plans/blueprints.md, *Context*), as aquarium FsBackends: read-only files
// worked out afresh on every read (/blueprint/, /flow/, /library/), its notes (/memory/, kept on this computer in
// storage, every write checked), and below them a store that refuses every write, so nothing can be written
// anywhere else. Plain objects with aquarium's FsBackend methods; no import from the bundle.

const enc = new TextEncoder();
const dec = new TextDecoder();
/** A path as aquarium normalises it (vendor/aquarium/src/fs/path.ts): absolute, without ., .. or doubled slashes. */
export const norm = (p) => {
  const parts = [];
  for (const seg of String(p || '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop(); else parts.push(seg);
  }
  return `/${parts.join('/')}`;
};
const under = (dir, p) => (dir === '/' ? p !== '/' : p.startsWith(`${dir}/`));

// A listing of one directory from a set of file paths: files and the directories they are in. A file that can't be
// read yet is listed without its size, which would say something of what it holds.
function listOf(dir, files, readable = () => true) {
  const d = norm(dir);
  const out = new Map();
  for (const [path, text] of Object.entries(files)) {
    const p = norm(path);
    if (!under(d, p)) continue;
    const rest = p.slice(d === '/' ? 1 : d.length + 1).split('/');
    const base = d === '/' ? '' : d;
    if (rest.length === 1) out.set(rest[0], { path: `${base}/${rest[0]}`, is_dir: false, size: readable(p) ? enc.encode(text).length : 0, modified_at: '' });
    else if (!out.has(rest[0])) out.set(rest[0], { path: `${base}/${rest[0]}/`, is_dir: true, size: 0, modified_at: '' });
  }
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path));
}
const isDirIn = (p, files, root) => p === root || Object.keys(files).some((f) => under(p, norm(f)));

/**
 * Read-only files below `root`, from files(): { absolute path: text }, called on every read so they are always
 * current. readable(path), given the normalised path, says whether its text may be read now: a file the person
 * hasn't let in is refused here, whichever tool or path spelling reached it (grep skips it).
 */
export function filesBackend(root, files, readable = () => true) {
  const refuse = async () => { throw new Error(`${root} is read-only: only /memory/ can be written`); };
  return {
    async readBytes(path) {
      const all = await files();
      const p = norm(path);
      const hit = Object.keys(all).find((f) => norm(f) === p);
      if (hit === undefined) throw new Error(`File '${path}' not found`);
      if (!readable(p)) throw new Error(`${p} hasn’t been let in: read it with read_file, and the person sees it first`);
      return enc.encode(all[hit]);
    },
    async exists(path) { const all = await files(); const p = norm(path); return Object.keys(all).some((f) => norm(f) === p) || isDirIn(p, all, root); },
    async isDir(path) { return isDirIn(norm(path), await files(), root); },
    async list(path) { return listOf(path, await files(), readable); },
    writeBytes: refuse,
    mkdir: refuse,
    delete: refuse,
  };
}

/**
 * The assistant's notes, below /memory/: store is { all(): { path: text }, put(path, text), remove(path) } (kept in
 * storage on this computer); check(path, text) throws, with the reason the model sees, for a note that may not be
 * written: one outside /memory/, one with a placeholder, one the privacy check finds personal data in.
 * readable(path): whether a note may be read now (the person sees each the first time it is read).
 */
export function notesBackend(store, check, readable = () => true) {
  return {
    async readBytes(path) {
      const all = await store.all();
      const p = norm(path);
      if (!Object.hasOwn(all, p)) throw new Error(`File '${path}' not found`);
      if (!readable(p)) throw new Error(`${p} hasn’t been let in: read it with read_file, and the person sees it first`);
      return enc.encode(all[p]);
    },
    async exists(path) { const p = norm(path); const all = await store.all(); return p === '/memory' || Object.hasOwn(all, p) || isDirIn(p, all, '/memory'); },
    async isDir(path) { return isDirIn(norm(path), await store.all(), '/memory'); },
    async list(path) { return listOf(path, await store.all(), readable); },
    async writeBytes(path, bytes) {
      const p = norm(path);
      const text = dec.decode(bytes);
      await check(p, text);
      await store.put(p, text);
    },
    async mkdir() {},
    async delete(path) {
      const p = norm(path);
      if (p === '/memory') throw new Error('The notes folder itself can’t be removed');
      await store.remove(p);
    },
  };
}

/**
 * The store below everything else: aquarium makes its /workspace and /chats folders here, and nothing else. Every
 * write of a file refuses, so the assistant can write only its notes.
 */
export function closedBackend() {
  const dirs = new Set(['/']);
  return {
    async readBytes(path) { throw new Error(`File '${path}' not found`); },
    async exists(path) { return dirs.has(norm(path)); },
    async isDir(path) { return dirs.has(norm(path)); },
    async list(path) { const d = norm(path); return [...dirs].filter((x) => x !== d && under(d, x) && !x.slice(d === '/' ? 1 : d.length + 1).includes('/')).map((x) => ({ path: `${x}/`, is_dir: true, size: 0, modified_at: '' })); },
    async writeBytes() { throw new Error('Only notes, in /memory/, can be written'); },
    async mkdir(path) { dirs.add(norm(path)); },
    async delete() {},
  };
}
