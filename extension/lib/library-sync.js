// Reading the forms library. A git URL isn't a download protocol, so the library publishes a manifest
// (library.json) at each commit, listing every file with its SHA-256. One sync is all from one commit:
// every file is checked against the manifest and validated before the set replaces the last known good one.
// Which commit: on GitLab, the branch's head, from GitLab's API, and library.json and every file are read at it. A file
// can't name the commit it is in, so the manifest's own `commit` is never trusted there (docs/plans/library-head-commit.md).
/* global browser */
import { mutateStorage } from './storage.js';
import { MAX_SOURCE_NAME, SOURCE_FOLDER, indexLibrary, isTextPath, sourceName } from './library.js';
import { MAX_GROUP_NAME, groupName, isGroupId } from './procedures.js';
import { allowedFor, checkAllowed, getPolicy } from './policy.js';
import { sha256Hex } from './hash.js';
import { recordFailure } from './diagnostics.js';
import { LIBRARY_FORMAT, LOWEST_FORMAT } from './schemas.js';
import { zipEntries, zipRead } from './unzip.js';

// A library file, at most: 4 MB, so a flow's steps.json holds a 2 MB Word or Excel template as base64 (lib/templates.js).
const MAX_FILE = 4_000_000;
// GitLab's zip of a commit, at most: past this it isn't read, and the files are fetched one by one.
export const MAX_ARCHIVE = 64_000_000;
// Fewer files than this to fetch, and they are fetched one by one: a zip holds the whole library.
export const ARCHIVE_MIN = 10;
// A library may carry hundreds of procedures (procedures/), so the manifest may list this many files.
export const MAX_FILES = 2000;

// Where the library comes from: policy first (locked), then the caseworker's settings.
export async function libraryConfig() {
  const { values, locked } = await getPolicy();
  const { settings = {} } = await browser.storage.local.get('settings');
  const mine = settings.library || {};
  const pick = (k) => (locked.has(`library.${k}`) ? values.library[k] : mine[k] ?? values.library[k]);
  return {
    baseUrl: pick('baseUrl'), branch: pick('branch') || 'main', pinCommit: values.library.pinCommit, host: pick('host') || 'auto',
    auth: values.library.auth, token: values.library.token, syncMinutes: values.library.syncMinutes,
    // A built-in policy file may allow the address by pattern: every file address is checked as it is fetched.
    allowed: allowedFor({ values }, 'library.baseUrl'),
    locked: { baseUrl: locked.has('library.baseUrl'), branch: locked.has('library.branch') },
  };
}

// "{ref}" in the address is replaced by the branch, or by the commit once the manifest names it.
export function libraryUrl(base, ref, path = '') {
  const b = String(base).includes('{ref}') ? String(base).replace('{ref}', encodeURIComponent(ref)) : String(base);
  const url = new URL(b.endsWith('/') ? b : `${b}/`);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Use HTTPS for remote libraries or HTTP on loopback');
  }
  if (url.username || url.password || url.search || url.hash) throw new Error('The library address must not contain credentials, query parameters or a fragment');
  const result = new URL(path, url);
  if (result.origin !== url.origin || (url.protocol === 'https:' && result.protocol !== 'https:')) throw new Error('Library files must stay on the library origin');
  return result.href;
}

/**
 * Where the library is hosted, which says how its commit is found: 'gitlab' (the branch's head from GitLab's API) or
 * 'files' (any other web server or git host: the commit library.json names, or one made from its contents).
 * host 'auto' (the default) is GitLab when the address is a GitLab raw-file address (…/-/raw/{ref}/…).
 */
export function libraryHost(base, host = 'auto') {
  if (host === 'gitlab' || host === 'files') return host;
  const b = String(base || '');
  return b.includes('{ref}') && /\/-\/raw\/\{ref\}(?:\/|$)/.test(b) ? 'gitlab' : 'files';
}

/**
 * The address of GitLab's API for the branch, from a raw-file address: https://host/group/project/-/raw/{ref}/…
 * gives https://host/api/v4/projects/group%2Fproject/repository/branches/{branch}. A GitLab served from a folder
 * (https://host/gitlab/…) isn't supported: the folder can't be told apart from the project's group.
 */
export function gitlabBranchUrl(base, branch) {
  const url = new URL(libraryUrl(base, 'HEAD'));
  const at = url.pathname.indexOf('/-/raw/');
  const project = decodeURIComponent(url.pathname.slice(1, at)).replace(/\/+$/, '');
  if (at < 0 || !project.includes('/')) throw new Error('The library address isn’t a GitLab raw-file address (…/group/project/-/raw/{ref}/)');
  return `${url.origin}/api/v4/projects/${encodeURIComponent(project)}/repository/branches/${encodeURIComponent(branch)}`;
}

/**
 * Where GitLab serves a commit as one zip, from a raw-file address: { folder, urls }, in the order to try them.
 * The project's own download (…/group/project/-/archive/{commit}/project-{commit}.zip, the one GitLab's Code button
 * gives, which takes the browser's sign-in) and the API's (…/api/v4/projects/:id/repository/archive.zip, which takes
 * a read token): with a token, the API's first. folder: the library's folder in the repository, and an older format's.
 */
export function gitlabArchiveUrls(base, commit, dir = '', auth = 'none') {
  const url = new URL(libraryUrl(base, 'HEAD'));
  const at = url.pathname.indexOf('/-/raw/HEAD/');
  const projectPath = url.pathname.slice(1, at).replace(/\/+$/, '');
  const project = decodeURIComponent(projectPath);
  if (at < 0 || !project.includes('/')) throw new Error('The library address isn’t a GitLab raw-file address (…/group/project/-/raw/{ref}/)');
  const folder = `${decodeURIComponent(url.pathname.slice(at + '/-/raw/HEAD/'.length))}${dir}`.replace(/\/+$/, '');
  const repo = project.split('/').pop();
  const path = folder ? `path=${encodeURIComponent(folder)}` : '';
  const sha = encodeURIComponent(commit);
  const web = `${url.origin}/${projectPath}/-/archive/${sha}/${encodeURIComponent(repo)}-${sha}.zip${path ? `?${path}` : ''}`;
  const api = `${url.origin}/api/v4/projects/${encodeURIComponent(project)}/repository/archive.zip?sha=${sha}${path ? `&${path}` : ''}`;
  return { folder, urls: auth === 'token' ? [api, web] : [web, api] };
}

/**
 * The files in GitLab's zip of a commit, by their path in the library: Map path → bytes, or { tooLarge } for one over
 * the size a file may be. Only the paths wanted. null when no zip could be had: the caller fetches files one by one.
 */
async function fetchArchive(cfg, net, at, dir, wanted, onProgress) {
  let urls, folder;
  try { ({ urls, folder } = gitlabArchiveUrls(cfg.baseUrl, at, dir, cfg.auth)); } catch { return null; }
  for (const url of urls) {
    let bytes;
    try {
      onProgress?.({ stage: 'archive', bytes: 0 });
      // Asked once, and again once after a short wait: the files one by one are the fallback, not a long wait.
      bytes = await get(url, cfg, net, { max: MAX_ARCHIVE, statusTries: 2, networkTries: 1, allowedAs: libraryUrl(cfg.baseUrl, at, 'library.json'), onBytes: (n) => onProgress?.({ stage: 'archive', bytes: n }) });
      const found = new Map();
      for (const e of zipEntries(bytes)) {
        // Everything is under one top folder, project-commit(-folder)/, then the folder asked for.
        let name = e.name.slice(e.name.indexOf('/') + 1);
        if (folder && name.startsWith(`${folder}/`)) name = name.slice(folder.length + 1);
        if (!wanted.has(name) || found.has(name)) continue;
        try { found.set(name, await zipRead(bytes, e, MAX_FILE)); } catch (x) { if (x.tooLarge) found.set(name, { tooLarge: true }); }
      }
      if (found.size) return found;
    } catch { /* the next address, then the files one by one */ }
  }
  return null;
}

const HEX_COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/; // SHA-1, or SHA-256 for a repository that uses it
// The commit a set is known by: short, as GitLab shows it. Files are fetched at the full one.
const shortCommit = (c) => c.slice(0, 8);

/** The branch's head on GitLab: { commit, title }. The address is checked as the library's own (allowed patterns). */
async function gitlabHead(cfg, net) {
  const api = gitlabBranchUrl(cfg.baseUrl, cfg.branch);
  let bytes;
  try {
    bytes = await get(api, cfg, net, { allowedAs: libraryUrl(cfg.baseUrl, cfg.branch, 'library.json') });
  } catch (e) {
    // GitLab answers 404 for a project the caseworker can't see as well as for one that isn't there.
    if (/HTTP 404/.test(e.message)) throw new Error(`GitLab found no branch “${cfg.branch}” in this project. Check the library address and branch, and that you can sign in to the project.`);
    throw e;
  }
  let b;
  try { b = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('GitLab’s answer about the branch isn’t JSON. Check the library address.'); }
  const commit = b?.commit?.id;
  if (typeof commit !== 'string' || !HEX_COMMIT.test(commit)) throw new Error('GitLab’s answer about the branch names no commit');
  return { commit, title: typeof b.commit.title === 'string' ? b.commit.title : '' };
}

// A library on a plain web server has no commit: one is made from what library.json lists, so the same files are
// the same commit. The demo library's build makes the same one (tools/build-demo-library.mjs).
export async function contentCommit(m) {
  const list = m.files.map((f) => `${f.path}:${f.sha256}`).join('\n');
  return (await sha256Hex(new TextEncoder().encode(list))).slice(0, 7);
}

export function libraryOrigin(base) {
  const u = new URL(libraryUrl(base, 'main'));
  return `${u.protocol}//${u.hostname}/*`;
}

// JSON files, and the plain-text notes under context/ (Markdown or text), each of whose folders and name starts
// with a letter or digit.
const safePath = (p) => typeof p === 'string' && (/^[A-Za-z0-9][A-Za-z0-9._/-]*\.json$/.test(p) || /^context(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)+\.(?:md|txt)$/.test(p)) && !p.split('/').includes('..');

// Is a held copy of a file kept as this version keeps it? Procedures and context notes as text (or null, for one
// that isn't UTF-8); any other file as parsed JSON.
const heldAsKept = (path, copy) => (isTextPath(path) ? typeof copy === 'string' || copy === null : copy !== undefined);

// sources: the names of the folders under procedures/ that procedures come from, { [folder]: { name } }
// (lib/library.js sourceOf()). The name is what the Build tab and its groups are called, so two sources can't share one.
function sourcesErrors(sources) {
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) return ['library.json sources must map a folder under procedures/ to { name }'];
  const errors = [];
  const seen = new Map();
  for (const [folder, s] of Object.entries(sources)) {
    const at = `library.json sources.${folder.slice(0, 40)}`;
    if (!SOURCE_FOLDER.test(folder)) errors.push(`${at}: a source's folder is 1 to 40 letters, digits, - or _, starting with a letter or digit`);
    else if (!s || typeof s !== 'object' || Array.isArray(s) || typeof s.name !== 'string' || !s.name.trim()) errors.push(`${at} must have a name`);
    else if (!sourceName(s)) errors.push(`${at}'s name is over ${MAX_SOURCE_NAME} characters`);
    else {
      const key = s.name.trim().toLowerCase();
      if (seen.has(key)) errors.push(`${at} has the same name as sources.${seen.get(key)}, ${JSON.stringify(s.name.trim())}: each source needs its own`);
      else seen.set(key, folder);
    }
  }
  return errors;
}

// groups: the groups a library's procedures are listed in, by the id a procedure gives as its `group`, { [id]: { name } }
// (lib/procedures.js groupOf()). The name is what the group's row is called, so two groups can't share one.
function groupsErrors(groups) {
  if (!groups || typeof groups !== 'object' || Array.isArray(groups)) return ['library.json groups must map a group’s id to { name }'];
  const errors = [];
  const seen = new Map();
  for (const [id, g] of Object.entries(groups)) {
    const at = `library.json groups.${id.slice(0, 40)}`;
    if (!isGroupId(id)) errors.push(`${at}: a group's id is 1 to 40 letters, digits, - or _`);
    else if (!g || typeof g !== 'object' || Array.isArray(g) || typeof g.name !== 'string' || !g.name.trim()) errors.push(`${at} must have a name`);
    else if (!groupName(g)) errors.push(`${at}'s name is over ${MAX_GROUP_NAME} characters`);
    else {
      const key = g.name.trim().toLowerCase();
      if (seen.has(key)) errors.push(`${at} has the same name as groups.${seen.get(key)}, ${JSON.stringify(g.name.trim())}: each group needs its own`);
      else seen.set(key, id);
    }
  }
  return errors;
}

// older: the older formats the library still publishes, { [format]: folder }, each folder holding a whole library
// in that format with its own library.json. A folder is a relative path ending in /, such as older/1/.
const OLDER_DIR = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*\/$/;
const olderOk = (older) => older && typeof older === 'object' && !Array.isArray(older)
  && Object.entries(older).every(([n, dir]) => /^[1-9]\d{0,3}$/.test(n) && typeof dir === 'string' && OLDER_DIR.test(dir) && !dir.split('/').includes('..'));

/**
 * Which of the library's formats to read: its own (dir '') when this version reads it, or the newest older one it
 * does. A manifest with no format is read as it is: each file's own version is still checked (indexLibrary()).
 * Resolves { dir } or throws why none can be read.
 */
export function pickFormat(m, reads = LIBRARY_FORMAT, lowest = LOWEST_FORMAT) {
  // A library with no format was published before formats: format 1.
  const format = m.format ?? 1;
  if (format >= lowest && format <= reads) return { dir: '' };
  // An older format the library keeps for older versions: never one older than this version reads.
  const usable = Object.entries(m.older || {}).map(([n, dir]) => [Number(n), dir]).filter(([n]) => n >= lowest && n <= reads).sort((a, b) => b[0] - a[0]);
  if (usable.length) return { dir: usable[0][1], format: usable[0][0] };
  // Older than this version reads: its flows are in two models (docs/plans/one-model.md).
  if (format < lowest) throw new Error(`This library needs updating: it is in format ${format}, and this version of Power Loader reads format ${lowest}${reads > lowest ? ` to ${reads}` : ''}. Whoever looks after it publishes it again from this version.`);
  throw new Error(`The library needs a newer Power Loader: it is in format ${format}, and this version reads up to format ${reads}. Update Power Loader (Firefox: Add-ons, Check for updates).`);
}

export function validateManifest(m) {
  const errors = [];
  if (!m || typeof m !== 'object') return ['library.json is not a JSON object'];
  if (m.schema !== 'powerloader-library/1') errors.push('library.json has an unknown schema');
  // commit is optional, and only read from a library on a git host Power Loader has no API for (libraryHost()).
  if (m.commit !== undefined && (typeof m.commit !== 'string' || !/^[0-9a-f]{7,40}$/.test(m.commit))) errors.push('library.json commit must be 7 to 40 hex digits');
  if (!Array.isArray(m.files) || !m.files.length) errors.push('library.json lists no files');
  else if (m.files.length > MAX_FILES) errors.push(`library.json lists ${m.files.length} files: at most ${MAX_FILES}`);
  else for (const f of m.files) if (!safePath(f?.path) || !/^[0-9a-f]{64}$/.test(f?.sha256 || '')) errors.push(`library.json has a bad entry: ${String(f?.path).slice(0, 80)}`);
  if (m.history !== undefined && (typeof m.history !== 'object' || Array.isArray(m.history))) errors.push('library.json history must map paths to versions');
  if (m.approvedHosts !== undefined && !(Array.isArray(m.approvedHosts) && m.approvedHosts.every((h) => typeof h === 'string'))) errors.push('library.json approvedHosts must be a list of hosts');
  if (m.format !== undefined && !(Number.isInteger(m.format) && m.format >= 1)) errors.push('library.json format must be a whole number from 1');
  if (m.older !== undefined && !olderOk(m.older)) errors.push('library.json older must map a format to its folder, such as { "1": "older/1/" }');
  if (m.sources !== undefined) errors.push(...sourcesErrors(m.sources));
  if (m.groups !== undefined) errors.push(...groupsErrors(m.groups));
  return errors;
}

// A file over MAX_FILE: refused, unless the caller leaves it out (a procedure or note, never the rest), when
// get() resolves { tooLarge: bytes }, still to be checked against its hash.
const TOO_LARGE = `The file is over ${MAX_FILE} bytes`;

// Answers worth asking again: GitLab's rate limit (429), and a busy or restarting server or proxy.
const RETRY_STATUS = new Set([429, 502, 503, 504]);
// Tries in all: for those answers, and for a dropped connection (an address that is wrong fails fast).
export const RETRIES = { status: 6, network: 3 };
// The longest wait between tries. A server that asks for longer is left until the next sync, with what's downloaded kept.
export const MAX_WAIT_MS = 120_000;
// After a 429, at most one request in this long, so GitLab's per-minute limit isn't met again straight away.
const PACE_MS = 250;
const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long to wait before trying again: the server's Retry-After or RateLimit-Reset, or doubling from 2 s. */
export function retryDelay(res, attempt, now = Date.now()) {
  const header = (name) => res?.headers?.get?.(name) ?? null;
  const after = header('retry-after');
  if (after !== null && after.trim() !== '') {
    const seconds = Number(after);
    if (Number.isFinite(seconds)) return Math.max(1000, seconds * 1000);
    const at = Date.parse(after);
    if (!Number.isNaN(at)) return Math.max(1000, at - now);
  }
  // GitLab also sends when the limit resets, in seconds since 1970.
  const reset = Number(header('ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 1e9) return Math.max(1000, reset * 1000 - now);
  return Math.min(2000 * 2 ** (attempt - 1), 30_000);
}

// allowedAs: the address checked against the allowed patterns in place of url (GitLab's API, checked as the library).
// net: { fetchFn, sleep, onWait, paced }: a 429 or busy server is asked again after a wait (onWait says how long).
async function get(url, cfg, net, { leaveOut = false, allowedAs = url, max = MAX_FILE, statusTries = RETRIES.status, networkTries = RETRIES.network, onBytes = null } = {}) {
  if (cfg.allowed) checkAllowed({ values: { allowed: { 'library.baseUrl': cfg.allowed } } }, 'library.baseUrl', allowedAs);
  const headers = cfg.auth === 'token' && cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {};
  const name = new URL(url).pathname.split('/').pop();
  let res;
  for (let attempt = 1; ; attempt++) {
    if (net.paced) await net.sleep(PACE_MS);
    try {
      res = await net.fetchFn(url, { headers, credentials: cfg.auth === 'cookies' ? 'include' : 'omit', cache: 'no-store', redirect: 'error' });
    } catch {
      if (attempt >= networkTries) throw new Error('Couldn’t reach the library. Check the address and your connection.');
      const ms = retryDelay(null, attempt);
      net.onWait?.({ ms, attempt, status: 0 });
      await net.sleep(ms);
      continue;
    }
    if (!RETRY_STATUS.has(res.status)) break;
    if (res.status === 429) net.paced = true;
    const ms = retryDelay(res, attempt);
    const busy = res.status === 429 ? 'is limiting how often it can be asked (HTTP 429)' : `is busy (HTTP ${res.status})`;
    if (ms > MAX_WAIT_MS) throw new Error(`The library ${busy} and asked for a ${Math.ceil(ms / 60_000)} minute wait. Try again then: what’s downloaded so far is kept.`);
    if (attempt >= statusTries) throw new Error(`The library ${busy}, still after ${attempt} tries. Try again in a few minutes: what’s downloaded so far is kept.`);
    net.onWait?.({ ms, attempt, status: res.status });
    await net.sleep(ms);
  }
  // Redirects may only stay on the library's own host.
  if (res.url && new URL(res.url).host !== new URL(url).host) throw new Error('The library redirected to another host, which isn’t allowed');
  if (res.status === 401 || res.status === 403) throw new Error(`The library refused access (HTTP ${res.status}). Ask IT to check the library sign-in.`);
  if (!res.ok) throw new Error(`The library returned HTTP ${res.status} for ${name}`);
  // A large download (the zip) is read as it comes, so its progress is told and it stops at max.
  const buf = onBytes && res.body?.getReader ? await readCounted(res.body, max, onBytes) : new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > max) {
    if (leaveOut) return { tooLarge: buf };
    throw new Error('A library file is too large');
  }
  return buf;
}

async function readCounted(body, max, onBytes) {
  const reader = body.getReader();
  const parts = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > max) { await reader.cancel().catch(() => {}); throw new Error('The download is too large'); }
    parts.push(value);
    onBytes(length);
  }
  const out = new Uint8Array(length);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// The network side of a sync: fetch, a wait that tests can skip, and who hears about waits.
function netFor({ fetchFn = globalThis.fetch, sleep = sleepFor, onProgress = null } = {}) {
  // Called as a plain function: the browser's fetch refuses to be called as a method of anything but the window.
  return { fetchFn: (url, init) => fetchFn(url, init), sleep, paced: false, onWait: onProgress ? (w) => onProgress({ stage: 'waiting', seconds: Math.ceil(w.ms / 1000), status: w.status, attempt: w.attempt }) : null };
}

/**
 * Which commit the library is at, and its manifest: { head, at, commit, manifest, dir, format }. at is the commit files
 * are read at; commit is the one the set is known by.
 */
async function resolveCommit(cfg, net, { reads, lowest, head: knownHead } = {}) {
  if (!cfg.baseUrl) throw new Error('Enter the library address');
  const host = libraryHost(cfg.baseUrl, cfg.host);
  const hasRef = String(cfg.baseUrl).includes('{ref}');
  // GitLab: the branch's head (or the pinned commit), and everything read at it.
  const head = knownHead || (host === 'gitlab' ? (cfg.pinCommit ? { commit: cfg.pinCommit, title: '' } : await gitlabHead(cfg, net)) : null);
  const ref = head?.commit || cfg.pinCommit || cfg.branch;
  const readManifest = async (at) => {
    const bytes = await get(libraryUrl(cfg.baseUrl, ref, `${at}library.json`), cfg, net);
    let m;
    try { m = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error(`${at}library.json isn’t valid JSON`); }
    const errors = validateManifest(m);
    if (errors.length) throw new Error(at ? `${at}: ${errors[0]}` : errors[0]);
    return m;
  };
  let manifest = await readManifest('');
  // The newest format this version reads: the library's own, or an older one it keeps beside it.
  const { dir, format } = pickFormat(manifest, reads, lowest);
  if (dir) {
    manifest = await readManifest(dir);
    if (manifest.format !== undefined && manifest.format !== format) throw new Error(`${dir}library.json is in format ${manifest.format}, not ${format}`);
  }
  // The commit the files are read at, and the one the set is known by.
  let at, commit;
  if (head) [at, commit] = [head.commit, shortCommit(head.commit)];
  else if (hasRef && cfg.pinCommit) [at, commit] = [cfg.pinCommit, cfg.pinCommit];
  else if (hasRef && manifest.commit) [at, commit] = [manifest.commit, manifest.commit];
  else [at, commit] = [ref, await contentCommit(manifest)];
  // Pinned on a web server, which serves only what it has: refused unless that is the pinned commit.
  const same = (x, y) => !!x && !!y && (x.startsWith(y) || y.startsWith(x));
  if (cfg.pinCommit && !hasRef && !same(commit, cfg.pinCommit) && !same(manifest.commit, cfg.pinCommit)) {
    throw new Error(`The library is pinned to ${cfg.pinCommit} by policy, but the server offered ${commit}`);
  }
  return { head, at, commit, manifest, dir, format };
}

/**
 * The commit the library is at now, without downloading it: { commit, title }. On GitLab one request to its API;
 * elsewhere library.json (and an older format's, when this version reads that one).
 */
export async function latestCommit(cfg, { fetchFn, sleep, reads = LIBRARY_FORMAT, lowest = LOWEST_FORMAT } = {}) {
  const net = netFor({ fetchFn, sleep });
  if (!cfg.baseUrl) throw new Error('Enter the library address');
  if (libraryHost(cfg.baseUrl, cfg.host) === 'gitlab') {
    const head = cfg.pinCommit ? { commit: cfg.pinCommit, title: '' } : await gitlabHead(cfg, net);
    return { commit: shortCommit(head.commit), title: head.title };
  }
  const r = await resolveCommit(cfg, net, { reads, lowest });
  return { commit: r.commit, title: String(r.manifest.message || '').slice(0, 200) };
}

// How often a sync in progress saves what it has downloaded, so a sync that is cut off (the sidebar closed) resumes.
const CHECKPOINT_MS = 10_000;

/**
 * Fetch, check and validate one commit of the library. Resolves the stored set; rejects without
 * changing anything when a file is missing, has the wrong hash or fails validation.
 * have: the set already held. When the manifest names its commit, resolves { unchanged: true, commit } after
 * fetching only library.json; otherwise a file whose hash is the same as the held copy's isn't fetched again.
 * resume: { files: { [path]: { sha256, value, skipped? } } }, files an earlier sync checked against their hash before it
 * stopped; one whose hash is still the manifest's isn't fetched again. A rejection carries the files checked so far
 * as error.partial, in that shape, and checkpoint(partial) is called with them every few seconds as the sync goes.
 * onProgress({ stage, done, total, reused, seconds }): stage 'commit' (finding the commit), 'files', 'waiting'
 * (the server asked for a wait of `seconds`) and 'checking' (validating the set).
 */
// reads and lowest: the formats this version reads (the tests pass an older version's).
export async function fetchLibrary(cfg, { fetchFn = globalThis.fetch, sleep, now = new Date(), have = null, resume = null, checkpoint = null, onProgress = null, reads = LIBRARY_FORMAT, lowest = LOWEST_FORMAT } = {}) {
  const net = netFor({ fetchFn, sleep, onProgress });
  onProgress?.({ stage: 'commit' });
  const { head, at, commit, manifest, dir } = await resolveCommit(cfg, net, { reads, lowest });
  // The same commit is unchanged, unless a text file is held as another version kept it: then it is fetched again.
  const keptAsThis = have?.files && Object.entries(have.files).every(([p, v]) => !isTextPath(p) || heldAsKept(p, v));
  // The same commit in another format (Power Loader was updated, and reads a newer one) is fetched again.
  if (keptAsThis && have.commit === commit && (have.dir || '') === dir) return { unchanged: true, commit };
  const held = new Map((have?.files && Array.isArray(have.manifest?.files) ? have.manifest.files : []).map((f) => [f.path, f.sha256]));
  const resumed = resume?.files && typeof resume.files === 'object' ? resume.files : {};
  const files = {};
  // Why a procedure or note held as null was left out, for indexLibrary() to report.
  const skipped = {};
  // Every file checked against its hash in this sync or the one it resumes: kept if this one stops.
  const partial = { files: {} };
  const total = manifest.files.length;
  let done = 0, reused = 0, lastCheckpoint = Date.now();
  const progress = () => onProgress?.({ stage: 'files', done, total, reused });
  // First what is already here (held, or checked by a sync that stopped); then the rest, from GitLab's zip of the
  // commit when there are many, and one by one for any the zip didn't give.
  const need = [];
  for (const f of manifest.files) {
    // Checked against its hash when it was fetched, and the hash is the same: the held copy is this file, if it
    // is held as this version keeps it (text for procedures/ and context/, parsed JSON for the rest).
    // One left out for its size is fetched again, to check it: it is never reused.
    const tooLargeBefore = have?.skipped && Object.hasOwn(have.skipped, f.path) && have.skipped[f.path] === TOO_LARGE;
    if (held.get(f.path) === f.sha256 && heldAsKept(f.path, have.files[f.path]) && !tooLargeBefore) {
      files[f.path] = have.files[f.path];
      if (files[f.path] === null && have.skipped && Object.hasOwn(have.skipped, f.path)) skipped[f.path] = have.skipped[f.path];
      done++; reused++;
      continue;
    }
    // Fetched and checked by a sync that stopped before it finished.
    const r = Object.hasOwn(resumed, f.path) ? resumed[f.path] : null;
    if (r && r.sha256 === f.sha256 && heldAsKept(f.path, r.value) && r.skipped !== TOO_LARGE) {
      files[f.path] = r.value;
      if (r.skipped) skipped[f.path] = r.skipped;
      partial.files[f.path] = r;
      done++; reused++;
      continue;
    }
    need.push(f);
  }
  const zipped = need.length >= ARCHIVE_MIN && libraryHost(cfg.baseUrl, cfg.host) === 'gitlab'
    ? await fetchArchive(cfg, net, at, dir, new Set(need.map((f) => f.path)), onProgress) : null;
  progress();
  try {
    for (const f of need) {
      // From the one commit, so a push during the sync can't mix two versions. A procedure or note
      // too large to fetch is left out, as one that is too large to use is; a file that is missing still refuses it.
      // A file from the zip that isn't the one library.json lists is fetched by itself, and checked again.
      let got = zipped?.get(f.path);
      if (got && !got.tooLarge && await sha256Hex(got) !== f.sha256) got = null;
      if (got?.tooLarge && !isTextPath(f.path)) got = null;
      if (!got) got = await get(libraryUrl(cfg.baseUrl, at, `${dir}${f.path}`), cfg, net, { leaveOut: isTextPath(f.path) });
      const bytes = got.tooLarge === true ? null : got.tooLarge || got;
      if (bytes && await sha256Hex(bytes) !== f.sha256) throw new Error(`${f.path} doesn’t match the library manifest (wrong hash)`);
      if (got.tooLarge) { files[f.path] = null; skipped[f.path] = TOO_LARGE; done++; progress(); continue; }
      // Procedures and context notes are kept as text: a procedure is read with its own size check (indexLibrary()).
      // One that isn't UTF-8 is kept as null, which indexLibrary() reports and leaves out: it doesn't stop the sync.
      if (isTextPath(f.path)) {
        try { files[f.path] = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { files[f.path] = null; skipped[f.path] = 'The file isn’t UTF-8 text'; }
      } else {
        try { files[f.path] = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error(`${f.path} isn’t valid JSON`); }
      }
      partial.files[f.path] = { sha256: f.sha256, value: files[f.path], ...(skipped[f.path] ? { skipped: skipped[f.path] } : {}) };
      done++; progress();
      if (checkpoint && Date.now() - lastCheckpoint > CHECKPOINT_MS) {
        lastCheckpoint = Date.now();
        await checkpoint(partial).catch(() => {});
      }
    }
  } catch (e) {
    e.partial = partial;
    throw e;
  }
  onProgress?.({ stage: 'checking', done, total, reused });
  const set = { commit, message: String(manifest.message || head?.title || '').slice(0, 200), syncedAt: now.toISOString(), manifest: { ...manifest }, files, ...(dir ? { dir } : {}), ...(Object.keys(skipped).length ? { skipped } : {}) };
  const lib = indexLibrary(set);
  if (lib.problems.length) {
    const p = lib.problems[0];
    // Every file matched its hash: kept, so a fixed commit needs only the files that changed.
    throw Object.assign(new Error(`${p.path} failed validation: ${p.errors[0]}${lib.problems.length > 1 ? ` (and ${lib.problems.length - 1} more)` : ''}`), { partial });
  }
  return set;
}

// Keep the current set, the previous one (last known good) and whatever the active case is pinned to.
export function pruneSets(state, caseCommit) {
  const keep = new Set([state.current, state.previous, caseCommit].filter(Boolean));
  state.sets = Object.fromEntries(Object.entries(state.sets || {}).filter(([commit]) => keep.has(commit)));
  return state;
}

// A timed sync that fails says nothing to the caseworker until the library has been out of date this long.
export const STALE_MS = 24 * 3600_000;

/** Should a failed sync be shown? Always after the caseworker asked for it; after a timed one, once it's stale. */
export function syncFailureShown(state, now = Date.now()) {
  const last = state?.lastSync;
  if (!last || last.ok) return false;
  if (!last.auto) return true;
  const good = state.lastGood || state.sets?.[state.current]?.syncedAt;
  return !good || now - Date.parse(good) > STALE_MS;
}

// The files a sync that stopped had checked, for the next one to carry on from: { baseUrl, at, files }, stored apart
// from the library, and only for the address it was downloaded from.
const PARTIAL = 'libraryPartial';
const partialCount = (p) => Object.keys(p?.files || {}).length;

async function savePartial(cfg, partial, now) {
  if (!partialCount(partial)) return;
  await mutateStorage(() => ({ patch: { [PARTIAL]: { baseUrl: cfg.baseUrl, at: now.toISOString(), files: partial.files } } }), [PARTIAL]);
}

/** What a stopped sync left to carry on from, for this address: { at, count }, or null. */
export function partialSync(stored, baseUrl) {
  return stored && stored.baseUrl === baseUrl && partialCount(stored) ? { at: stored.at, count: partialCount(stored) } : null;
}

// One sync at a time in this page: a second call while one runs waits for it, and hears its progress.
let running = null;
const listeners = new Set();
/** Hear a sync's progress, whoever started it: fn({ stage, done, total, reused, seconds }). Returns a way to stop. */
export function onSyncProgress(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const tell = (p) => { for (const fn of [...listeners]) { try { fn(p); } catch { /* a closed page */ } } };

/**
 * Sync now: download the branch's latest commit. Resolves { ok, commit, changed, error?, kept? }. Files the held set
 * already has (same hash) aren't fetched again, nor those a sync that stopped had checked (kept: how many a failed
 * sync leaves for the next). auto: a timed sync (at start, on the alarm, when the sidebar opens), whose failure is
 * recorded without a message until the library is a day out of date. full: fetch and check every file (none reused).
 */
export function syncLibrary(opts = {}) {
  if (running) return running;
  running = runSync(opts).finally(() => { running = null; tell({ stage: 'done' }); });
  return running;
}

/** Is a sync running in this page? */
export const syncing = () => !!running;

async function runSync({ fetchFn, sleep, now = new Date(), auto = false, full = false, onProgress = null } = {}) {
  const cfg = await libraryConfig();
  const { library: held, [PARTIAL]: stored } = await browser.storage.local.get(['library', PARTIAL]);
  const resume = !full && stored?.baseUrl === cfg.baseUrl ? stored : null;
  const progress = (p) => { onProgress?.(p); tell(p); };
  let set;
  try {
    set = await fetchLibrary(cfg, {
      fetchFn, sleep, now, resume, onProgress: progress,
      have: full ? null : held?.sets?.[held.current] || null,
      checkpoint: (partial) => savePartial(cfg, partial, now),
    });
  } catch (e) {
    const error = e.message || String(e);
    void recordFailure('library-sync');
    const kept = partialCount(e.partial);
    if (kept) await savePartial(cfg, e.partial, now).catch(() => {});
    await mutateStorage(({ library }) => ({ patch: { library: { sets: {}, ...library, lastSync: { at: now.toISOString(), ok: false, error, ...(kept ? { kept } : {}), ...(auto ? { auto } : {}) } } } }), ['library']);
    return { ok: false, error, ...(kept ? { kept } : {}) };
  }
  const latest = { commit: set.commit, ...(set.message ? { title: set.message } : {}), checkedAt: now.toISOString() };
  if (set.unchanged) {
    return mutateStorage(({ library }) => {
      const state = { sets: {}, ...(library || {}) };
      // Another sync may have moved on meanwhile: only the commit it checked is confirmed.
      if (state.current !== set.commit) return { result: { ok: true, commit: state.current, changed: false } };
      state.lastSync = { at: now.toISOString(), ok: true, commit: set.commit };
      state.lastGood = now.toISOString();
      state.latest = { ...latest, title: state.sets?.[set.commit]?.message || '' };
      return { patch: { library: state }, remove: stored ? [PARTIAL] : [], result: { ok: true, commit: set.commit, changed: false } };
    }, ['library', PARTIAL]);
  }
  return mutateStorage(({ library, case: c }) => {
    const state = { sets: {}, ...(library || {}) };
    const changed = state.current !== set.commit;
    if (changed) state.previous = state.current || null;
    state.sets = { ...state.sets, [set.commit]: set };
    state.current = set.commit;
    state.lastSync = { at: now.toISOString(), ok: true, commit: set.commit };
    state.lastGood = now.toISOString();
    state.latest = latest;
    pruneSets(state, c?.library?.commit);
    return { patch: { library: state }, remove: stored ? [PARTIAL] : [], result: { ok: true, commit: set.commit, changed } };
  }, ['library', 'case', PARTIAL]);
}

/**
 * Check for updates: which commit the branch is at, without downloading it. Recorded as library.latest
 * { commit, title, checkedAt } (or { error, checkedAt }). Resolves { ok, commit, title, newer, error? }.
 */
export async function checkLibrary({ fetchFn, sleep, now = new Date() } = {}) {
  const cfg = await libraryConfig();
  let latest;
  try {
    const head = await latestCommit(cfg, { fetchFn, sleep });
    latest = { commit: head.commit, ...(head.title ? { title: head.title } : {}), checkedAt: now.toISOString() };
  } catch (e) {
    const error = e.message || String(e);
    await mutateStorage(({ library }) => ({ patch: { library: { sets: {}, ...library, latest: { ...(library?.latest || {}), error, checkedAt: now.toISOString() } } } }), ['library']);
    return { ok: false, error };
  }
  return mutateStorage(({ library }) => {
    const state = { sets: {}, ...(library || {}) };
    state.latest = latest;
    return { patch: { library: state }, result: { ok: true, commit: latest.commit, title: latest.title || '', newer: state.current !== latest.commit } };
  }, ['library']);
}

/**
 * What Settings says about the commit: { current, latest, newer, checkedAt, error }. newer: the branch is at a commit
 * other than the one used (pinned by policy: never newer). latest: null until a sync or a check has asked.
 */
export function commitStatus(state, cfg = {}) {
  const current = state?.current || null;
  const latest = state?.latest?.commit ? state.latest : null;
  return {
    current, latest, checkedAt: state?.latest?.checkedAt || null, error: state?.latest?.error || null,
    newer: !!(current && latest && latest.commit !== current && !cfg.pinCommit),
  };
}

/** What a sync is doing, in words. */
export function progressText(p) {
  if (!p) return '';
  if (p.stage === 'commit') return 'Finding the latest commit…';
  if (p.stage === 'checking') return 'Checking the files…';
  if (p.stage === 'archive') return `Downloading the library as one zip${p.bytes ? `: ${(p.bytes / 1e6).toFixed(1)} MB` : ''}…`;
  if (p.stage === 'waiting') {
    const why = p.status === 429 ? 'The library asked Power Loader to slow down (HTTP 429).' : p.status ? `The library is busy (HTTP ${p.status}).` : 'The connection dropped.';
    return `${why} Trying again in ${p.seconds} s…`;
  }
  const fetched = p.done - (p.reused || 0);
  const toFetch = p.total - (p.reused || 0);
  return `Downloading ${fetched} of ${toFetch} ${toFetch === 1 ? 'file' : 'files'}${p.reused ? ` (${p.reused} already here)` : ''}`;
}
