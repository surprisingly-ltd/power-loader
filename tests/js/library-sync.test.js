import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manifest } from './helpers/library.js';
import { makeZip } from './helpers/zip.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { ARCHIVE_MIN, checkLibrary, commitStatus, contentCommit, fetchLibrary, gitlabArchiveUrls, gitlabBranchUrl, libraryHost, libraryUrl, MAX_WAIT_MS, partialSync, progressText, pruneSets, retryDelay, syncFailureShown, syncLibrary, validateManifest } from '../../extension/lib/library-sync.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';

const BASE = 'https://git.example.gov.uk/lib/-/raw/{ref}/';
const demo = (path) => readFileSync(new URL(`../../demo/library/${path}`, import.meta.url));
let state, requests, serve;
const noWait = async () => {};
// A library server: files by commit; branch "main" resolves to the current commit's manifest.
function server({ files = {}, manifestOverride, redirectTo } = {}) {
  return async (url, init) => {
    requests.push({ url, init });
    const u = new URL(url);
    const m = /\/raw\/([^/]+)\/(.+)$/.exec(u.pathname);
    const [, ref, path] = m;
    if (redirectTo) return { ok: true, status: 200, url: redirectTo, arrayBuffer: async () => new ArrayBuffer(0) };
    let body;
    if (path === 'library.json') body = Buffer.from(JSON.stringify(manifestOverride || manifest));
    else if (ref !== manifest.commit) return { ok: false, status: 404, url };
    else body = files[path] ?? demo(path);
    return { ok: true, status: 200, url, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
}
// Most tests read the library as on a git host Power Loader has no API for: by the commit library.json names.
// GitLab's own are below.
const cfg = (extra = {}) => ({ baseUrl: BASE, branch: 'main', auth: 'none', host: 'files', ...extra });

beforeEach(() => { requests = []; });

test('library addresses require encrypted remote transport and cannot contain credentials', async () => {
  for (const baseUrl of ['http://library.example/lib/', 'https://user:secret@library.example/lib/', 'https://library.example/lib/?token=secret', 'file:///tmp/library/']) {
    await assert.rejects(fetchLibrary(cfg({ baseUrl }), { fetchFn: server() }), /HTTPS|credentials/);
    assert.equal(requests.length, 0);
  }
  assert.equal(libraryUrl('http://[::1]:8787/lib/', 'main', 'library.json'), 'http://[::1]:8787/lib/library.json');
  assert.throws(() => libraryUrl(BASE, 'main', 'https://elsewhere.example/file.json'), /origin/);
});

test('a sync fetches the manifest by branch, then every file from the commit it names', async () => {
  const set = await fetchLibrary(cfg(), { fetchFn: server() });
  assert.equal(set.commit, manifest.commit);
  assert.equal(Object.keys(set.files).length, manifest.files.length);
  assert.match(requests[0].url, /\/raw\/main\/library\.json$/);
  assert.ok(requests.slice(1).every((r) => r.url.includes(`/raw/${manifest.commit}/`)));
  assert.equal(requests[0].init.credentials, 'omit');
  assert.equal(requests[0].init.redirect, 'error');
});

test('a file with the wrong hash, or that fails validation, rejects the whole set', async () => {
  await assert.rejects(fetchLibrary(cfg(), { fetchFn: server({ files: { 'forms/hsr.json': Buffer.from('{"tampered":true}') } }) }), /forms\/hsr\.json doesn’t match the library manifest/);
  // A profile that is valid JSON with the right hash but clicks: validation rejects it.
  const bad = Buffer.from(JSON.stringify({ ...JSON.parse(demo('profiles/fill/dhp.json')), lists: [{ source: 'CaseData.x', rows: "page.locator('tr')", add: "page.locator('#go')", fields: [{ target: "row.locator('.a')", value: '.b' }] }] }));
  const { createHash } = await import('node:crypto');
  const m2 = { ...manifest, files: manifest.files.map((f) => (f.path === 'profiles/fill/dhp.json' ? { ...f, sha256: createHash('sha256').update(bad).digest('hex') } : f)) };
  await assert.rejects(fetchLibrary(cfg(), { fetchFn: server({ files: { 'profiles/fill/dhp.json': bad }, manifestOverride: m2 }) }), /failed validation: Fill profiles can’t click/);
});

test('policy can pin a commit, and the library may not redirect elsewhere', async () => {
  // On a git host, everything is read at the pinned commit, whatever library.json names.
  await assert.rejects(fetchLibrary(cfg({ pinCommit: 'abcdef0' }), { fetchFn: server() }), /HTTP 404/);
  assert.ok(requests.every((r) => r.url.includes('/raw/abcdef0/')));
  const pinned = await fetchLibrary(cfg({ pinCommit: manifest.commit }), { fetchFn: server() });
  assert.equal(pinned.commit, manifest.commit);
  assert.match(requests.at(-manifest.files.length - 1).url, new RegExp(`/raw/${manifest.commit}/library.json`));
  // On a web server, which serves only what it has, another commit is refused.
  await assert.rejects(fetchLibrary(cfg({ baseUrl: 'https://files.example.gov.uk/lib/', pinCommit: 'abcdef0' }), { fetchFn: webServer() }), /pinned to abcdef0 by policy, but the server offered/);
  await assert.rejects(fetchLibrary(cfg(), { fetchFn: server({ redirectTo: 'https://elsewhere.example/x' }) }), /redirected to another host/);
});

test('a read token from policy is sent as a bearer header; cookies only when policy says so', async () => {
  await fetchLibrary(cfg({ auth: 'token', token: 'policy-token' }), { fetchFn: server() });
  assert.equal(requests[0].init.headers.Authorization, 'Bearer policy-token');
  requests = [];
  await fetchLibrary(cfg({ auth: 'cookies' }), { fetchFn: server() });
  assert.equal(requests[0].init.credentials, 'include');
  assert.equal(requests[0].init.headers.Authorization, undefined);
});

test('manifests with unsafe paths or a bad commit are refused; the commit may be left out', () => {
  assert.match(validateManifest({ ...manifest, files: [{ path: '../secret.json', sha256: 'a'.repeat(64) }] })[0], /bad entry/);
  assert.match(validateManifest({ ...manifest, commit: '' })[0], /commit must be 7 to 40 hex digits/);
  const { commit, ...without } = manifest;
  assert.ok(commit);
  assert.deepEqual(validateManifest(without), []);
  assert.equal(libraryUrl('http://localhost:8787/demo/library', 'main', 'library.json'), 'http://localhost:8787/demo/library/library.json');
});

test('sets kept: current, last known good, and the commit the active case is pinned to', () => {
  const s = pruneSets({ current: 'c3', previous: 'c2', sets: { c1: {}, c2: {}, c3: {}, c0: {} } }, 'c0');
  assert.deepEqual(Object.keys(s.sets).sort(), ['c0', 'c2', 'c3']);
});

test('syncLibrary records failures without replacing the last good set, and retires published drafts', async () => {
  state = { settings: { library: { baseUrl: BASE, branch: 'main', host: 'files' } }, library: { current: 'old1234', sets: { old1234: { commit: 'old1234', files: {} } } } };
  globalThis.browser = {
    storage: { local: { get: async (k) => structuredClone(Object.fromEntries([k].flat().filter((x) => x in state).map((x) => [x, state[x]]))), set: async (p) => Object.assign(state, structuredClone(p)), remove: async (k) => { for (const x of [k].flat()) delete state[x]; } } },
    runtime: { id: 'x', onMessage: { addListener() {} } },
  };
  registerStorageWriter();
  const failed = await syncLibrary({ fetchFn: async () => { throw new Error('offline'); }, sleep: noWait });
  assert.equal(failed.ok, false);
  assert.equal(state.library.current, 'old1234');
  assert.match(state.library.lastSync.error, /Couldn’t reach the library/);
  const ok = await syncLibrary({ fetchFn: server() });
  assert.equal(ok.ok, true);
  assert.equal(state.library.current, manifest.commit);
  assert.equal(state.library.previous, 'old1234');
});

test('a timed sync fetches only library.json when the commit is the one held, and only changed files otherwise', async () => {
  const have = await fetchLibrary(cfg(), { fetchFn: server() });
  requests = [];
  const same = await fetchLibrary(cfg(), { fetchFn: server(), have });
  assert.deepEqual(same, { unchanged: true, commit: manifest.commit });
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /library\.json$/);
  // A new commit that changes one file: only that file is fetched.
  const { createHash } = await import('node:crypto');
  const changed = Buffer.from(JSON.stringify({ ...JSON.parse(demo('forms/hsr.json')), name: 'Housing support request (changed)' }));
  const next = { ...manifest, commit: 'feedc0de', files: manifest.files.map((f) => (f.path === 'forms/hsr.json' ? { ...f, sha256: createHash('sha256').update(changed).digest('hex') } : f)) };
  requests = [];
  const fetchFn = async (url, init) => {
    const path = /\/raw\/[^/]+\/(.+)$/.exec(new URL(url).pathname)[1];
    if (path === 'library.json') { const body = Buffer.from(JSON.stringify(next)); return { ok: true, status: 200, url, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) }; }
    requests.push({ url, init });
    const body = path === 'forms/hsr.json' ? changed : demo(path);
    return { ok: true, status: 200, url, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
  const set = await fetchLibrary(cfg(), { fetchFn, have });
  assert.equal(set.commit, 'feedc0de');
  assert.deepEqual(requests.map((r) => r.url), ['https://git.example.gov.uk/lib/-/raw/feedc0de/forms/hsr.json']);
  assert.equal(set.files['forms/hsr.json'].name, 'Housing support request (changed)');
  assert.equal(Object.keys(set.files).length, manifest.files.length);
});

test('a failed timed sync says nothing until the library is a day out of date', () => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  const st = (lastSync, lastGood) => ({ current: 'c1', sets: { c1: { syncedAt: '2026-11-20T00:00:00Z' } }, lastSync, lastGood });
  assert.equal(syncFailureShown(st({ ok: false, auto: true, at: 't' }, '2026-11-26T09:00:00Z'), now), false);
  assert.equal(syncFailureShown(st({ ok: false, auto: true, at: 't' }, '2026-11-25T09:00:00Z'), now), true);
  assert.equal(syncFailureShown(st({ ok: false, auto: true, at: 't' }), now), true, 'no good sync since: the set’s own date');
  assert.equal(syncFailureShown(st({ ok: false, at: 't' }, '2026-11-26T09:00:00Z'), now), true, 'asked for: always shown');
  assert.equal(syncFailureShown(st({ ok: true }), now), false);
});

test('syncLibrary with the commit already held records the sync and keeps the set', async () => {
  const set = await fetchLibrary(cfg(), { fetchFn: server() });
  state.settings = { library: { baseUrl: BASE, branch: 'main', host: 'files' } };
  state.library = { current: set.commit, sets: { [set.commit]: set } };
  requests = [];
  const out = await syncLibrary({ fetchFn: server(), auto: true, now: new Date('2026-11-26T10:00:00Z') });
  assert.deepEqual(out, { ok: true, commit: set.commit, changed: false });
  assert.equal(requests.length, 1);
  assert.equal(state.library.lastGood, '2026-11-26T10:00:00.000Z');
  assert.equal(state.library.sets[set.commit].files['forms/hsr.json'].id, set.files['forms/hsr.json'].id);
  requests = [];
  assert.deepEqual(await syncLibrary({ fetchFn: server() }), { ok: true, commit: set.commit, changed: false }, 'Update to latest on the commit held: library.json only');
  assert.equal(requests.length, 1);
  requests = [];
  await syncLibrary({ fetchFn: server(), full: true });
  assert.equal(requests.length, manifest.files.length + 1, 'a full sync fetches and checks every file');
  const failed = await syncLibrary({ fetchFn: async () => { throw new Error('offline'); }, sleep: noWait, auto: true });
  assert.equal(failed.ok, false);
  assert.equal(state.library.lastSync.auto, true);
});

// ------------------------------------------------------------------ procedures/ and context/ (docs/plans/procedures.md)

const sha = async (buf) => (await import('node:crypto')).createHash('sha256').update(buf).digest('hex');
// The demo manifest with these files' contents changed (or added), and a server for it.
async function changed(contents) {
  const files = manifest.files.filter((f) => !(f.path in contents));
  for (const [path, body] of Object.entries(contents)) files.push({ path, sha256: await sha(body) });
  return server({ files: contents, manifestOverride: { ...manifest, files } });
}

test('a manifest may list up to 2000 files', () => {
  const list = (n) => ({ ...manifest, files: Array.from({ length: n }, (_, i) => ({ path: `procedures/b${i}.json`, sha256: 'a'.repeat(64) })) });
  assert.deepEqual(validateManifest(list(501)), []);
  assert.deepEqual(validateManifest(list(2000)), []);
  assert.deepEqual(validateManifest(list(2001)), ['library.json lists 2001 files: at most 2000']);
  assert.deepEqual(validateManifest(list(0)), ['library.json lists no files']);
});

test('a manifest may name the sources its procedures come from: folders under procedures/, each with a name', () => {
  const sources = (s) => validateManifest({ ...manifest, sources: s });
  assert.deepEqual(sources({ 'policies-hub': { name: 'Policies Hub' }, Old_2: { name: 'Old handbook', more: 1 } }), []);
  assert.deepEqual(sources({}), []);
  assert.deepEqual(validateManifest({ ...manifest, sources: undefined }), [], 'optional');
  assert.deepEqual(validateManifest(JSON.parse(JSON.stringify(manifest))).length, 0, 'the demo’s');
  for (const bad of [[], 'Policies Hub', null, 3]) assert.deepEqual(sources(bad), ['library.json sources must map a folder under procedures/ to { name }'], JSON.stringify(bad));
  for (const folder of ['', '-hub', 'a/b', 'a.b', '..', 'x'.repeat(41)]) assert.match(sources({ [folder]: { name: 'Hub' } })[0], /a source's folder is 1 to 40 letters, digits, - or _/, folder);
  for (const s of [{}, { name: '' }, { name: '  ' }, { name: 3 }, 'Hub', null, ['Hub']]) assert.deepEqual(sources({ hub: s }), ['library.json sources.hub must have a name'], JSON.stringify(s));
  assert.deepEqual(sources({ hub: { name: 'x'.repeat(40) } }), []);
  assert.deepEqual(sources({ hub: { name: 'x'.repeat(41) } }), ['library.json sources.hub\'s name is over 40 characters']);
  assert.deepEqual(sources({ a: {}, b: { name: 'B' }, 'c.d': { name: 'C' } }).length, 2, 'each bad source is said');
  // Two sources can't share a name, whatever its case and spaces: it names the tab and the groups.
  assert.deepEqual(sources({ hub: { name: 'Policies Hub' }, old: { name: ' policies hub ' } }), ['library.json sources.old has the same name as sources.hub, "policies hub": each source needs its own']);
  assert.deepEqual(sources({ hub: { name: 'Policies Hub' }, old: { name: 'Policies Hub (old)' } }), []);
});

test('a manifest may name the groups its procedures are listed in, by the id a procedure gives, each with a name', () => {
  const groups = (g) => validateManifest({ ...manifest, groups: g });
  assert.deepEqual(groups({ claims: { name: 'Claims' }, Rent_2: { name: 'Rent and tenancy', more: 1 } }), []);
  assert.deepEqual(groups({}), []);
  assert.deepEqual(validateManifest({ ...manifest, groups: undefined }), [], 'optional');
  for (const bad of [[], 'Claims', null, 3]) assert.deepEqual(groups(bad), ['library.json groups must map a group’s id to { name }'], JSON.stringify(bad));
  for (const id of ['', 'a/b', 'a.b', 'a b', 'x'.repeat(41)]) assert.match(groups({ [id]: { name: 'Claims' } })[0], /a group's id is 1 to 40 letters, digits, - or _/, id);
  for (const g of [{}, { name: '' }, { name: '  ' }, { name: 3 }, 'Claims', null, ['Claims']]) assert.deepEqual(groups({ claims: g }), ['library.json groups.claims must have a name'], JSON.stringify(g));
  assert.deepEqual(groups({ claims: { name: 'x'.repeat(120) } }), []);
  assert.deepEqual(groups({ claims: { name: 'x'.repeat(121) } }), ['library.json groups.claims\'s name is over 120 characters']);
  // Two groups can't share a name, whatever its case and spaces: it names the group's row.
  assert.deepEqual(groups({ claims: { name: 'Claims' }, old: { name: ' claims ' } }), ['library.json groups.old has the same name as groups.claims, "claims": each group needs its own']);
});

test('a manifest with bad sources is refused by a sync, and the library held is kept', async () => {
  const have = await fetchLibrary(cfg(), { fetchFn: server() });
  state = { settings: { library: { baseUrl: BASE, branch: 'main', host: 'files' } }, library: { current: have.commit, sets: { [have.commit]: have } } };
  globalThis.browser = {
    storage: { local: { get: async (k) => structuredClone(Object.fromEntries([k].flat().filter((x) => x in state).map((x) => [x, state[x]]))), set: async (p) => Object.assign(state, structuredClone(p)) } },
    runtime: { id: 'x', onMessage: { addListener() {} } },
  };
  registerStorageWriter();
  const bad = { ...manifest, commit: 'b0b0b0b', sources: { 'northshire-handbook': { name: 'x'.repeat(41) } } };
  const out = await syncLibrary({ fetchFn: server({ manifestOverride: bad }) });
  assert.equal(out.ok, false);
  assert.match(state.library.lastSync.error, /sources\.northshire-handbook's name is over 40 characters/);
  assert.equal(state.library.current, have.commit);
  assert.deepEqual(Object.keys(state.library.sets), [have.commit]);
});

test('only context/ may have Markdown or text files', () => {
  const paths = (...p) => validateManifest({ ...manifest, files: p.map((path) => ({ path, sha256: 'a'.repeat(64) })) });
  assert.deepEqual(paths('context/systems/cm.md', 'context/glossary.txt', 'context/notes.json', 'procedures/a.json'), []);
  assert.deepEqual(paths('context/a/b.c/d-e_f.md'), []);
  for (const bad of ['notes.md', 'procedures/a.md', 'context/../x.md', 'context/a.html', 'context/.md/../b.md', 'flows/context/a.md',
    'context//a.md', 'context/./a.md', 'context/.hidden.md', 'context/a/.md', 'context/.md', 'context/-a.md', 'context/a/', 'context.md']) assert.match(paths(bad)[0], /bad entry/, bad);
});

test('a sync keeps procedures and context notes as text, and they are indexed', async () => {
  const set = await fetchLibrary(cfg(), { fetchFn: server() });
  assert.equal(set.files['procedures/northshire-handbook/rent-support-review.json'], demo('procedures/northshire-handbook/rent-support-review.json').toString('utf8'));
  assert.equal(typeof set.files['context/systems/harbourHomes.md'], 'string');
  assert.equal(typeof set.files['forms/hsr.json'], 'object');
  const lib = indexLibrary(set);
  assert.deepEqual(lib.procedures.map((b) => b.id), ['arrears-chase', 'arrears-recovery', 'change-of-circumstances', 'council-tax-support', 'hardship-fund', 'housing-costs-check', 'rent-support-review', 'tenancy-records-check', 'tenancy-support-award', 'tenancy-sustainment']);
  assert.deepEqual(lib.context.map((c) => c.path), ['context/systems/harbourHomes.md']);
});

test('a bad procedure, duplicate ids, or a context file that isn’t UTF-8 or is too big are left out: the rest of the commit is taken', async () => {
  // Each with a changed form beside it: the change is taken, and the bad file is reported, not a reason to refuse the set.
  const form = Buffer.from(JSON.stringify({ ...JSON.parse(demo('forms/hsr.json')), name: 'Housing support request (changed)' }));
  const access = demo('access.json');
  const cases = {
    'procedures/northshire-handbook/rent-support-review.json': [Buffer.from('{"schema":"powerloader-procedure/1"}'), /The procedure has no id/],
    'procedures/copy.json': [demo('procedures/northshire-handbook/rent-support-review.json'), /has the same id, rent-support-review/],
    'procedures/future.json': [Buffer.from(JSON.stringify({ ...JSON.parse(demo('procedures/northshire-handbook/change-of-circumstances.json')), id: 'future', values: [{ id: 'when', name: 'When', type: 'duration' }] })), /type/],
    'context/systems/harbourHomes.md': [Buffer.from([0x23, 0x20, 0xff, 0xfe]), /isn’t UTF-8 text/],
    'context/big.md': [Buffer.from('x'.repeat(100_001)), /over 100000 bytes/],
  };
  for (const [path, [body, why]] of Object.entries(cases)) {
    const set = await fetchLibrary(cfg(), { fetchFn: await changed({ [path]: body, 'forms/hsr.json': form, 'access.json': access }) });
    const lib = indexLibrary(set);
    assert.deepEqual(lib.problems, [], path);
    assert.equal(lib.forms.hsr.name, 'Housing support request (changed)', path);
    assert.ok(lib.access && lib.flows.length > 0, path);
    assert.match(lib.procedureProblems.find((p) => p.path === path).errors.join(' '), why, path);
  }
  // Not parsed as JSON: Markdown is fine.
  const set = await fetchLibrary(cfg(), { fetchFn: await changed({ 'context/glossary.md': Buffer.from('# Glossary\n\n- **CoC**: change of circumstances\n') }) });
  assert.equal(set.files['context/glossary.md'], '# Glossary\n\n- **CoC**: change of circumstances\n');
});

test('syncLibrary takes a commit with a bad procedure as the current library', async () => {
  state = { settings: { library: { baseUrl: BASE, branch: 'main', host: 'files' } } };
  globalThis.browser = {
    storage: { local: { get: async (k) => structuredClone(Object.fromEntries([k].flat().filter((x) => x in state).map((x) => [x, state[x]]))), set: async (p) => Object.assign(state, structuredClone(p)) } },
    runtime: { id: 'x', onMessage: { addListener() {} } },
  };
  registerStorageWriter();
  const out = await syncLibrary({ fetchFn: await changed({ 'procedures/bad.json': Buffer.from('not json') }) });
  assert.equal(out.ok, true);
  assert.equal(state.library.current, manifest.commit);
  assert.equal(state.library.sets[manifest.commit].files['procedures/bad.json'], 'not json');
});

test('a held copy is reused only as this version keeps it: a procedure held parsed is fetched again as text', async () => {
  const have = await fetchLibrary(cfg(), { fetchFn: server() });
  have.files['procedures/northshire-handbook/rent-support-review.json'] = JSON.parse(have.files['procedures/northshire-handbook/rent-support-review.json']);
  const next = { ...manifest, commit: 'feedc0de' };
  requests = [];
  const fetchFn = async (url) => {
    const path = /\/raw\/[^/]+\/(.+)$/.exec(new URL(url).pathname)[1];
    const body = path === 'library.json' ? Buffer.from(JSON.stringify(next)) : demo(path);
    if (path !== 'library.json') requests.push(path);
    return { ok: true, status: 200, url, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
  const set = await fetchLibrary(cfg(), { fetchFn, have });
  assert.deepEqual(requests, ['procedures/northshire-handbook/rent-support-review.json']);
  assert.equal(typeof set.files['procedures/northshire-handbook/rent-support-review.json'], 'string');
});

test('on the same commit, a set whose text files another version kept parsed is fetched again, not called unchanged', async () => {
  const have = await fetchLibrary(cfg(), { fetchFn: server() });
  requests = [];
  assert.deepEqual(await fetchLibrary(cfg(), { fetchFn: server(), have }), { unchanged: true, commit: manifest.commit });
  assert.equal(requests.length, 1);
  // A context note that isn't UTF-8 is held as null: that is how this version keeps it, so still unchanged.
  const nulled = { ...have, files: { ...have.files, 'context/systems/harbourHomes.md': null } };
  assert.equal((await fetchLibrary(cfg(), { fetchFn: server(), have: nulled })).unchanged, true);
  const parsed = { ...have, files: { ...have.files, 'procedures/northshire-handbook/rent-support-review.json': JSON.parse(have.files['procedures/northshire-handbook/rent-support-review.json']) } };
  requests = [];
  const set = await fetchLibrary(cfg(), { fetchFn: server(), have: parsed });
  assert.equal(set.unchanged, undefined);
  assert.equal(typeof set.files['procedures/northshire-handbook/rent-support-review.json'], 'string');
  assert.deepEqual(requests.map((r) => new URL(r.url).pathname.split(`/${manifest.commit}/`)[1]).filter(Boolean), ['procedures/northshire-handbook/rent-support-review.json'], 'only that file is fetched');
});

test('a held JSON file is reused whatever it parsed to, even text', async () => {
  const note = Buffer.from('"a JSON file that is a string"');
  const fetchFn = await changed({ 'extra/note.json': note });
  const have = await fetchLibrary(cfg(), { fetchFn });
  assert.equal(have.files['extra/note.json'], 'a JSON file that is a string');
  requests = [];
  const next = await fetchLibrary(cfg(), { fetchFn, have: { ...have, commit: 'feedc0de' } });
  assert.equal(next.files['extra/note.json'], 'a JSON file that is a string');
  assert.equal(requests.filter((r) => !r.url.endsWith('library.json')).length, 0, 'nothing fetched again');
});

test('a procedure or note too large to fetch is left out with its reason; any other file too large, or a missing one, still refuses the commit', async () => {
  const huge = Buffer.alloc(4_000_001, 0x20);
  const fetchFn = await changed({ 'procedures/huge.json': huge, 'context/huge.md': huge });
  const set = await fetchLibrary(cfg(), { fetchFn });
  assert.equal(set.files['procedures/huge.json'], null);
  assert.deepEqual(set.skipped, { 'procedures/huge.json': 'The file is over 4000000 bytes', 'context/huge.md': 'The file is over 4000000 bytes' });
  const lib = indexLibrary(set);
  assert.deepEqual(lib.problems, []);
  assert.deepEqual(lib.procedureProblems.map((p) => [p.path, p.errors[0]]), [['procedures/huge.json', 'The file is over 4000000 bytes'], ['context/huge.md', 'The file is over 4000000 bytes']]);
  // Left out for its size, it is fetched (and its hash checked) again at the next sync, never reused.
  requests = [];
  const next = await fetchLibrary(cfg(), { fetchFn, have: { ...set, commit: 'feedc0de' } });
  assert.equal(requests.filter((r) => /huge/.test(r.url)).length, 2);
  assert.deepEqual(next.skipped, set.skipped);
  // Its hash is checked though it isn't kept: a file that doesn't match refuses the commit, as any does.
  const other = Buffer.alloc(4_000_001, 0x21);
  const files = manifest.files.concat({ path: 'procedures/huge.json', sha256: await sha(huge) });
  await assert.rejects(fetchLibrary(cfg(), { fetchFn: server({ files: { 'procedures/huge.json': other }, manifestOverride: { ...manifest, files } }) }), /procedures\/huge\.json doesn’t match the library manifest \(wrong hash\)/);
  // A library with nothing left out has no skipped at all.
  assert.equal('skipped' in await fetchLibrary(cfg(), { fetchFn: server() }), false);
  await assert.rejects(fetchLibrary(cfg(), { fetchFn: await changed({ 'forms/huge.json': huge }) }), /A library file is too large/);
  const missing = async (url, init) => (url.endsWith('/procedures/northshire-handbook/rent-support-review.json') ? { ok: false, status: 404, url } : server()(url, init));
  await assert.rejects(fetchLibrary(cfg(), { fetchFn: missing }), /HTTP 404 for rent-support-review\.json/);
});

test('the index of a stored set is cached by its commit and when it was synced, so Sync now on the same commit is seen', async () => {
  const { indexedCount, libraryAt } = await import('../../extension/lib/core.js');
  const set = await fetchLibrary(cfg(), { fetchFn: server(), now: new Date('2026-12-04T09:00:00Z') });
  const first = libraryAt({ sets: { [set.commit]: set } }, set.commit);
  assert.equal(libraryAt({ sets: { [set.commit]: structuredClone(set) } }, set.commit), first, 'the same sync: indexed once');
  // Held parsed by another version, then fetched again on the same commit: the new copy is indexed.
  const old = { ...set, syncedAt: '2026-12-01T09:00:00.000Z', files: { ...set.files, 'procedures/northshire-handbook/rent-support-review.json': JSON.parse(set.files['procedures/northshire-handbook/rent-support-review.json']) } };
  assert.match(libraryAt({ sets: { [set.commit]: old } }, set.commit).procedureProblems[0].errors[0], /sync the library again/);
  assert.deepEqual(libraryAt({ sets: { [set.commit]: set } }, set.commit).procedureProblems, []);
  assert.equal(indexedCount(set.commit), 1, 'only the latest copy of a commit is kept');
});

// ------------------------------------------------------------------ which commit (docs/plans/library-head-commit.md)

const body = (buf) => ({ arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
const json = (v) => Buffer.from(JSON.stringify(v));

// A web server with no commits: library.json and the files at the address, whatever the commit.
function webServer({ manifestOverride } = {}) {
  return async (url, init) => {
    requests.push({ url, init });
    const path = new URL(url).pathname.replace(/^\/lib\//, '');
    return { ok: true, status: 200, url, ...body(path === 'library.json' ? json(manifestOverride || manifest) : demo(path)) };
  };
}

const GITLAB = 'https://git.example.gov.uk/casework/lib/-/raw/{ref}/';
const HEAD = 'c0ffee1234567890abcdef1234567890abcdef12';
const BRANCH_API = 'https://git.example.gov.uk/api/v4/projects/casework%2Flib/repository/branches/main';
// GitLab: the branch's head from its API, and files only at a commit. library.json still names a commit, a stale one,
// as it does when CI can't write the commit it is in.
// archive: which of GitLab's zips of a commit it serves ('web', 'api' or both); none, as when archives are turned off.
// zipFiles: the zip's files in place of the demo library's, by path.
function gitlab({ head = HEAD, manifestOverride = { ...manifest, commit: 'dead000' }, branches = { main: head }, archive = [], zipFiles = null } = {}) {
  return async (url, init) => {
    requests.push({ url, init });
    const u = new URL(url);
    const web = /^\/casework\/lib\/-\/archive\/([^/]+)\/lib-([^/]+)\.zip$/.exec(u.pathname);
    const api = u.pathname === '/api/v4/projects/casework%2Flib/repository/archive.zip';
    if (web || api) {
      const sha = web ? web[1] : u.searchParams.get('sha');
      if (!archive.includes(web ? 'web' : 'api') || !head.startsWith(sha)) return { ok: false, status: 404, url };
      const top = `lib-${sha}-${sha}`;
      const contents = zipFiles || Object.fromEntries(manifest.files.map((f) => [f.path, demo(f.path)]));
      return { ok: true, status: 200, url, ...body(makeZip({ [`${top}/README.md`]: 'not in the library', ...Object.fromEntries(Object.entries(contents).map(([k, v]) => [`${top}/${k}`, v])) })) };
    }
    const branch = /^\/api\/v4\/projects\/casework%2Flib\/repository\/branches\/(.+)$/.exec(u.pathname);
    if (branch) {
      const id = branches[decodeURIComponent(branch[1])];
      return id ? { ok: true, status: 200, url, ...body(json({ name: branch[1], commit: { id, short_id: id.slice(0, 8), title: 'Add the arrears form' } })) } : { ok: false, status: 404, url };
    }
    const [, ref, path] = /\/casework\/lib\/-\/raw\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (!head.startsWith(ref) || ref.length < 7) return { ok: false, status: 404, url };
    return { ok: true, status: 200, url, ...body(path === 'library.json' ? json(manifestOverride) : demo(path)) };
  };
}
const glCfg = (extra = {}) => ({ baseUrl: GITLAB, branch: 'main', auth: 'none', host: 'auto', ...extra });

test('a GitLab raw-file address is read through GitLab; any other address as files', () => {
  assert.equal(libraryHost(GITLAB), 'gitlab');
  assert.equal(libraryHost('https://git.example.gov.uk/casework/lib/-/raw/{ref}/library/'), 'gitlab');
  assert.equal(libraryHost('https://files.example.gov.uk/lib/'), 'files');
  assert.equal(libraryHost('https://git.example.gov.uk/casework/lib/raw/{ref}/'), 'files');
  assert.equal(libraryHost(GITLAB, 'files'), 'files', 'policy decides when it says');
  assert.equal(libraryHost('https://files.example.gov.uk/{ref}/', 'gitlab'), 'gitlab');
  assert.equal(gitlabBranchUrl(GITLAB, 'main'), BRANCH_API);
  assert.equal(gitlabBranchUrl('https://git.example.gov.uk/a/b/c/-/raw/{ref}/lib/', 'release/2'), 'https://git.example.gov.uk/api/v4/projects/a%2Fb%2Fc/repository/branches/release%2F2');
  assert.throws(() => gitlabBranchUrl('https://git.example.gov.uk/lib/-/raw/{ref}/', 'main'), /isn’t a GitLab raw-file address/);
});

test('on GitLab, the branch’s head comes from the API, and library.json and every file are read at it', async () => {
  const set = await fetchLibrary(glCfg(), { fetchFn: gitlab() });
  assert.equal(set.commit, HEAD.slice(0, 8), 'known by the head, not by the stale commit library.json names');
  assert.equal(requests[0].url, BRANCH_API);
  assert.equal(requests[1].url, `https://git.example.gov.uk/casework/lib/-/raw/${HEAD}/library.json`);
  // Archives turned off: both of GitLab's zips are asked for, then every file one by one.
  assert.deepEqual(requests.slice(2, 4).map((r) => r.url), [`https://git.example.gov.uk/casework/lib/-/archive/${HEAD}/lib-${HEAD}.zip`, `https://git.example.gov.uk/api/v4/projects/casework%2Flib/repository/archive.zip?sha=${HEAD}`]);
  assert.ok(requests.slice(4).every((r) => r.url.includes(`/raw/${HEAD}/`)));
  assert.equal(Object.keys(set.files).length, manifest.files.length);
  assert.equal(requests[0].init.redirect, 'error');
  // With no message in library.json, the commit's title.
  const { message, ...plain } = manifest;
  assert.ok(message);
  assert.equal((await fetchLibrary(glCfg(), { fetchFn: gitlab({ manifestOverride: plain }) })).message, 'Add the arrears form');
});

test('on GitLab, a timed sync at the same head reads only the branch and library.json', async () => {
  const have = await fetchLibrary(glCfg(), { fetchFn: gitlab() });
  requests = [];
  assert.deepEqual(await fetchLibrary(glCfg(), { fetchFn: gitlab(), have }), { unchanged: true, commit: HEAD.slice(0, 8) });
  assert.equal(requests.length, 2);
  // A new head: a new commit, with each file whose hash is the same reused.
  const next = 'beef00001234567890abcdef1234567890abcdef';
  requests = [];
  const set = await fetchLibrary(glCfg(), { fetchFn: gitlab({ head: next }), have });
  assert.equal(set.commit, 'beef0000');
  assert.equal(requests.length, 2, 'nothing changed but the commit');
});

test('on GitLab, the sign-in goes to the API too, and a missing branch says so', async () => {
  await fetchLibrary(glCfg({ auth: 'token', token: 'read-token' }), { fetchFn: gitlab() });
  assert.equal(requests[0].init.headers.Authorization, 'Bearer read-token');
  requests = [];
  await fetchLibrary(glCfg({ auth: 'cookies' }), { fetchFn: gitlab() });
  assert.equal(requests[0].init.credentials, 'include');
  await assert.rejects(fetchLibrary(glCfg({ branch: 'nope' }), { fetchFn: gitlab() }), /GitLab found no branch “nope”/);
  const odd = async (url) => ({ ok: true, status: 200, url, ...body(json({ commit: { id: 'main' } })) });
  await assert.rejects(fetchLibrary(glCfg(), { fetchFn: odd }), /names no commit/);
});

test('on GitLab, a pinned commit is read without asking for the branch', async () => {
  const set = await fetchLibrary(glCfg({ pinCommit: HEAD.slice(0, 7) }), { fetchFn: gitlab() });
  assert.equal(set.commit, HEAD.slice(0, 7));
  assert.ok(requests.every((r) => r.url.includes(`/raw/${HEAD.slice(0, 7)}/`) || r.url.includes(`/archive/${HEAD.slice(0, 7)}/`) || r.url.includes(`sha=${HEAD.slice(0, 7)}`)));
  assert.ok(!requests.some((r) => r.url.includes('/branches/')));
});

test('on GitLab, the API is allowed by the library’s own patterns, and asked nothing when they refuse it', async () => {
  await fetchLibrary(glCfg({ allowed: ['https://git.example.gov.uk/casework/*'] }), { fetchFn: gitlab() });
  assert.equal(requests[0].url, BRANCH_API);
  requests = [];
  await assert.rejects(fetchLibrary(glCfg({ allowed: ['https://git.example.gov.uk/other/*'] }), { fetchFn: gitlab() }), /doesn’t allow this address/);
  assert.equal(requests.length, 0);
});

test('on a web server, the commit is made from library.json’s files, as the demo library’s build makes it', async () => {
  const base = 'https://files.example.gov.uk/lib/';
  const { commit, ...without } = manifest;
  const set = await fetchLibrary(cfg({ baseUrl: base, host: 'auto' }), { fetchFn: webServer({ manifestOverride: without }) });
  assert.equal(set.commit, await contentCommit(manifest));
  assert.equal(set.commit, commit);
  // A commit library.json names is no use without {ref} in the address: it is the files that say which.
  const stale = await fetchLibrary(cfg({ baseUrl: base, host: 'auto' }), { fetchFn: webServer({ manifestOverride: { ...manifest, commit: 'dead000' } }) });
  assert.equal(stale.commit, commit);
  // Pinned by the commit library.json names, as before.
  assert.equal((await fetchLibrary(cfg({ baseUrl: base, pinCommit: commit }), { fetchFn: webServer() })).commit, commit);
});

// ------------------------------------------------------------------ rate limits, carrying on, progress and updates

const refused = (url, status, headers = {}) => ({ ok: false, status, url, headers: new Headers(headers), arrayBuffer: async () => new ArrayBuffer(0) });
const notPace = (ms) => ms !== 250;
// Storage for syncLibrary(), with remove(): a finished sync takes away what a stopped one kept.
function storageFor(initial) {
  state = initial;
  globalThis.browser = {
    storage: { local: { get: async (k) => structuredClone(Object.fromEntries([k].flat().filter((x) => x in state).map((x) => [x, state[x]]))), set: async (p) => Object.assign(state, structuredClone(p)), remove: async (k) => { for (const x of [k].flat()) delete state[x]; } } },
    runtime: { id: 'x', onMessage: { addListener() {} } },
  };
  registerStorageWriter();
}

test('a 429 or a busy server is asked again after the wait it asks for, the wait is told, and requests are paced after', async () => {
  let limited = 2;
  let busy = 1;
  const inner = server();
  const fetchFn = async (url, init) => {
    if (url.endsWith('/forms/hsr.json') && limited-- > 0) return refused(url, 429, { 'Retry-After': '7' });
    if (url.endsWith('/library.json') && busy-- > 0) return refused(url, 503);
    return inner(url, init);
  };
  const waits = [];
  const seen = [];
  const set = await fetchLibrary(cfg(), { fetchFn, sleep: async (ms) => { waits.push(ms); }, onProgress: (p) => seen.push(p) });
  assert.equal(set.commit, manifest.commit);
  assert.deepEqual(waits.filter(notPace), [2000, 7000, 7000], 'doubling from 2 s with no Retry-After, then what the server asked');
  assert.ok(waits.filter((ms) => ms === 250).length > 0, 'one request at a time, a moment apart, after a 429');
  assert.deepEqual(seen.filter((p) => p.stage === 'waiting').map((p) => [p.status, p.seconds]), [[503, 2], [429, 7], [429, 7]]);
  assert.equal(seen[0].stage, 'commit');
  const files = seen.filter((p) => p.stage === 'files');
  assert.deepEqual(files.at(-1), { stage: 'files', done: manifest.files.length, total: manifest.files.length, reused: 0 });
  assert.equal(seen.at(-1).stage, 'checking');
  assert.match(progressText(seen.find((p) => p.status === 429)), /slow down \(HTTP 429\)\. Trying again in 7 s/);
  assert.equal(progressText({ stage: 'files', done: 5, total: 10, reused: 3 }), 'Downloading 2 of 7 files (3 already here)');
});

test('how long to wait: Retry-After in seconds or as a date, GitLab’s RateLimit-Reset, or doubling from 2 s', () => {
  const now = Date.parse('2026-12-15T10:00:00Z');
  const res = (headers) => ({ headers: new Headers(headers) });
  assert.equal(retryDelay(res({ 'Retry-After': '30' }), 1, now), 30_000);
  assert.equal(retryDelay(res({ 'Retry-After': 'Tue, 15 Dec 2026 10:00:45 GMT' }), 1, now), 45_000);
  assert.equal(retryDelay(res({ 'RateLimit-Reset': String(now / 1000 + 12) }), 1, now), 12_000);
  assert.equal(retryDelay(res({ 'Retry-After': '0' }), 1, now), 1000, 'never sooner than a second');
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => retryDelay(null, n, now)), [2000, 4000, 8000, 16000, 30000, 30000]);
});

test('a server that keeps limiting, or asks for too long a wait, stops the sync with the files checked so far', async () => {
  const blocked = manifest.files[3].path;
  const inner = server();
  const limit = (headers) => async (url, init) => (url.endsWith(`/${blocked}`) ? (requests.push({ url }), refused(url, 429, headers)) : inner(url, init));
  const waits = [];
  const e = await fetchLibrary(cfg(), { fetchFn: limit({}), sleep: async (ms) => { waits.push(ms); } }).catch((x) => x);
  assert.match(e.message, /limiting how often it can be asked \(HTTP 429\), still after 6 tries/);
  assert.equal(requests.filter((r) => r.url.endsWith(`/${blocked}`)).length, 6);
  assert.deepEqual(Object.keys(e.partial.files), manifest.files.slice(0, 3).map((f) => f.path));
  assert.equal(e.partial.files[manifest.files[0].path].sha256, manifest.files[0].sha256);
  waits.length = 0;
  const long = await fetchLibrary(cfg(), { fetchFn: limit({ 'Retry-After': String(MAX_WAIT_MS / 1000 + 3600) }), sleep: async (ms) => { waits.push(ms); } }).catch((x) => x);
  assert.match(long.message, /asked for a 62 minute wait/);
  assert.deepEqual(waits.filter(notPace), [], 'not waited for');
});

test('a file checked by a sync that stopped isn’t fetched again, unless its hash has changed', async () => {
  const have = await fetchLibrary(cfg(), { fetchFn: server() });
  const resume = { files: Object.fromEntries(manifest.files.map((f) => [f.path, { sha256: f.sha256, value: have.files[f.path] }])) };
  resume.files['forms/hsr.json'] = { sha256: 'f'.repeat(64), value: { stale: true } };
  requests = [];
  const seen = [];
  const set = await fetchLibrary(cfg(), { fetchFn: server(), resume, onProgress: (p) => seen.push(p) });
  assert.deepEqual(requests.map((r) => new URL(r.url).pathname.split('/raw/')[1]), ['main/library.json', `${manifest.commit}/forms/hsr.json`]);
  assert.equal(set.files['forms/hsr.json'].id, have.files['forms/hsr.json'].id);
  assert.equal(seen.filter((p) => p.stage === 'files').at(-1).reused, manifest.files.length - 1);
});

test('syncLibrary keeps what a stopped sync checked, says how much, and the next sync carries on from it', async () => {
  storageFor({ settings: { library: { baseUrl: BASE, branch: 'main', host: 'files' } } });
  const broken = manifest.files[4].path;
  const inner = server();
  const first = await syncLibrary({ fetchFn: async (url, init) => (url.endsWith(`/${broken}`) ? refused(url, 500) : inner(url, init)), sleep: noWait });
  assert.equal(first.ok, false);
  assert.equal(first.kept, 4);
  assert.match(first.error, /HTTP 500/);
  assert.equal(state.library.lastSync.kept, 4);
  assert.deepEqual(partialSync(state.libraryPartial, BASE), { at: state.libraryPartial.at, count: 4 });
  assert.equal(partialSync(state.libraryPartial, 'https://elsewhere.example.gov.uk/lib/'), null, 'only for the address it came from');
  requests = [];
  const second = await syncLibrary({ fetchFn: server(), sleep: noWait });
  assert.deepEqual(second, { ok: true, commit: manifest.commit, changed: true });
  assert.equal(requests.length, 1 + manifest.files.length - 4, 'library.json, then only the files not checked before');
  assert.equal(state.libraryPartial, undefined, 'gone once the sync finishes');
  // A partial left for another address isn't used.
  state.libraryPartial = { baseUrl: 'https://elsewhere.example.gov.uk/lib/', files: { [broken]: { sha256: 'x', value: {} } } };
  requests = [];
  await syncLibrary({ fetchFn: server(), full: true });
  assert.equal(requests.length, 1 + manifest.files.length);
});

test('Check for updates asks GitLab only for the branch, and says when it is at a newer commit than the one loaded', async () => {
  storageFor({ settings: { library: { baseUrl: GITLAB, branch: 'main', host: 'auto' } } });
  await syncLibrary({ fetchFn: gitlab() });
  const loaded = HEAD.slice(0, 8);
  assert.equal(state.library.current, loaded);
  assert.equal(state.library.latest.commit, loaded, 'a sync records the commit it found');
  assert.equal(commitStatus(state.library).newer, false);
  const next = 'beef00001234567890abcdef1234567890abcdef';
  requests = [];
  const out = await checkLibrary({ fetchFn: gitlab({ head: next }), now: new Date('2026-12-15T09:00:00Z') });
  assert.deepEqual(out, { ok: true, commit: 'beef0000', title: 'Add the arrears form', newer: true });
  assert.deepEqual(requests.map((r) => r.url), [BRANCH_API], 'nothing downloaded');
  assert.equal(state.library.current, loaded, 'the loaded commit is kept until it is updated');
  assert.deepEqual(commitStatus(state.library), { current: loaded, latest: { commit: 'beef0000', title: 'Add the arrears form', checkedAt: '2026-12-15T09:00:00.000Z' }, checkedAt: '2026-12-15T09:00:00.000Z', error: null, newer: true });
  assert.equal(commitStatus(state.library, { pinCommit: loaded }).newer, false, 'pinned by policy: never newer');
  // A failed check keeps what was known, and says why.
  const failed = await checkLibrary({ fetchFn: gitlab({ branches: {} }) });
  assert.match(failed.error, /no branch “main”/);
  assert.equal(commitStatus(state.library).latest.commit, 'beef0000');
  assert.match(commitStatus(state.library).error, /no branch/);
  // Update to latest: only the commit changed, so nothing but the branch and library.json is fetched.
  requests = [];
  assert.deepEqual(await syncLibrary({ fetchFn: gitlab({ head: next }) }), { ok: true, commit: 'beef0000', changed: true });
  assert.equal(requests.length, 2);
  assert.equal(commitStatus(state.library).newer, false);
  assert.equal(commitStatus(state.library).error, null);
});

test('two syncs at once in one page are one sync', async () => {
  storageFor({ settings: { library: { baseUrl: BASE, branch: 'main', host: 'files' } } });
  requests = [];
  const [a, b] = await Promise.all([syncLibrary({ fetchFn: server() }), syncLibrary({ fetchFn: server() })]);
  assert.deepEqual(a, b);
  assert.equal(requests.length, 1 + manifest.files.length);
});

// ------------------------------------------------------------------ GitLab's zip of a commit, then files one by one

test('GitLab’s zips of a commit: the project’s own download first, the API’s first with a read token, limited to the library’s folder', () => {
  assert.deepEqual(gitlabArchiveUrls(GITLAB, HEAD), { folder: '', urls: [`https://git.example.gov.uk/casework/lib/-/archive/${HEAD}/lib-${HEAD}.zip`, `https://git.example.gov.uk/api/v4/projects/casework%2Flib/repository/archive.zip?sha=${HEAD}`] });
  const inFolder = gitlabArchiveUrls('https://git.example.gov.uk/dept/team/forms/-/raw/{ref}/library/', 'abc1234', 'older/4/', 'token');
  assert.equal(inFolder.folder, 'library/older/4');
  assert.deepEqual(inFolder.urls, [
    'https://git.example.gov.uk/api/v4/projects/dept%2Fteam%2Fforms/repository/archive.zip?sha=abc1234&path=library%2Folder%2F4',
    'https://git.example.gov.uk/dept/team/forms/-/archive/abc1234/forms-abc1234.zip?path=library%2Folder%2F4',
  ]);
});

test('on GitLab, many files come in one zip, each checked against library.json', async () => {
  const seen = [];
  const set = await fetchLibrary(glCfg(), { fetchFn: gitlab({ archive: ['web'] }), onProgress: (p) => seen.push(p) });
  assert.equal(set.commit, HEAD.slice(0, 8));
  assert.deepEqual(requests.map((r) => new URL(r.url).pathname.split('/').pop()), ['main', 'library.json', `lib-${HEAD}.zip`], 'three requests in all');
  assert.equal(Object.keys(set.files).length, manifest.files.length);
  assert.equal(set.files['forms/hsr.json'].id, JSON.parse(demo('forms/hsr.json')).id);
  assert.ok(seen.some((p) => p.stage === 'archive'));
  assert.match(progressText({ stage: 'archive', bytes: 3_200_000 }), /one zip: 3\.2 MB/);
  // With a read token, the API's zip.
  requests = [];
  await fetchLibrary(glCfg({ auth: 'token', token: 't' }), { fetchFn: gitlab({ archive: ['api'] }) });
  assert.equal(requests.length, 3);
  assert.equal(requests[2].init.headers.Authorization, 'Bearer t');
});

test('a file the zip lacks, or holds with the wrong hash, is fetched by itself; a few files are fetched one by one', async () => {
  const contents = Object.fromEntries(manifest.files.map((f) => [f.path, demo(f.path)]));
  delete contents['forms/hsr.json'];
  contents['forms/dhp.json'] = Buffer.from('{"tampered":true}');
  const set = await fetchLibrary(glCfg(), { fetchFn: gitlab({ archive: ['web'], zipFiles: contents }) });
  assert.deepEqual(requests.slice(3).map((r) => new URL(r.url).pathname.split(`/raw/${HEAD}/`)[1]).sort(), ['forms/dhp.json', 'forms/hsr.json']);
  assert.notEqual(set.files['forms/dhp.json'].tampered, true);
  // A damaged zip: every file one by one.
  requests = [];
  const broken = async (url, init) => (url.includes('/archive/') ? (requests.push({ url }), { ok: true, status: 200, url, ...body(Buffer.from('not a zip')) }) : gitlab()(url, init));
  assert.equal((await fetchLibrary(glCfg(), { fetchFn: broken })).commit, HEAD.slice(0, 8));
  // Fewer files to fetch than ARCHIVE_MIN: no zip.
  const have = await fetchLibrary(glCfg(), { fetchFn: gitlab({ archive: ['web'] }) });
  const few = manifest.files.slice(0, ARCHIVE_MIN - 1).map((f) => f.path);
  const older = { ...have, commit: 'old', manifest: { ...have.manifest, files: have.manifest.files.map((f) => (few.includes(f.path) ? { ...f, sha256: '0'.repeat(64) } : f)) } };
  requests = [];
  await fetchLibrary(glCfg(), { fetchFn: gitlab({ archive: ['web'] }), have: older });
  assert.ok(!requests.some((r) => r.url.includes('archive')));
  assert.equal(requests.length, 2 + few.length);
});

test('a zip GitLab answers with 429 is asked for once more, then the files are fetched one by one', async () => {
  const waits = [];
  const limited = async (url, init) => (url.includes('archive') ? (requests.push({ url }), refused(url, 429, { 'Retry-After': '5' })) : gitlab()(url, init));
  const set = await fetchLibrary(glCfg(), { fetchFn: limited, sleep: async (ms) => { waits.push(ms); } });
  assert.equal(set.commit, HEAD.slice(0, 8));
  assert.equal(requests.filter((r) => r.url.includes('archive')).length, 4, 'each zip twice');
});

test('the browser’s fetch is called as a plain function, never as a method of another object', async () => {
  const inner = server();
  async function strictFetch(url, init) {
    if (this !== undefined && this !== globalThis) throw new TypeError('fetch called on an object that does not implement interface Window');
    return inner(url, init);
  }
  assert.equal((await fetchLibrary(cfg(), { fetchFn: strictFetch })).commit, manifest.commit);
});
