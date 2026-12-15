// Library formats: a file in a version this one can't read is refused, never read as another; a library keeps
// older formats beside its own, and a sync reads the newest this version knows (extension/lib/schemas.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { demoSet } from './helpers/library.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { fetchLibrary, pickFormat, validateManifest } from '../../extension/lib/library-sync.js';
import { FORMATS, LIBRARY_FORMAT, formatOf, newerMessage, readsSchema, unreadableSchemas } from '../../extension/lib/schemas.js';
import { importFlow } from '../../extension/lib/flows.js';
import { buildManifests, libraryFormat, root as libraryRoot } from '../../tools/build-demo-library.mjs';
import { publishedLibraryTag } from '../../tools/published-library.mjs';

const read = (p) => readFileSync(new URL(`../../demo/library/${p}`, import.meta.url));

test('this version reads every version of a type up to the newest it knows, and no type it has never heard of', () => {
  assert.equal(LIBRARY_FORMAT, 5);
  assert.ok(readsSchema('powerloader-profile/1') && readsSchema('powerloader-profile/2') && readsSchema('powerloader-profile/3') && readsSchema('powerloader-profile/4'));
  assert.ok(readsSchema('powerloader-procedure/1') && readsSchema('powerloader-procedure/2') && readsSchema('powerloader-procedure/3') && readsSchema('powerloader-procedure/4'));
  assert.ok(readsSchema('powerloader-flow/5') && readsSchema('powerloader-steps/4'));
  // A flow and its steps from before the one model aren't read from a library: it needs publishing again.
  for (const s of ['powerloader-flow/1', 'powerloader-flow/2', 'powerloader-flow/3', 'powerloader-flow/4', 'powerloader-steps/1', 'powerloader-steps/2', 'powerloader-steps/3']) {
    assert.ok(!readsSchema(s), s);
    assert.match(newerMessage([s]), /needs updating/, s);
  }
  assert.match(newerMessage(['powerloader-flow/6']), /Update Power Loader/);
  assert.ok(!readsSchema('powerloader-procedure/5') && !readsSchema('powerloader-flow/6') && !readsSchema('powerloader-steps/5'));
  assert.ok(!readsSchema('powerloader-profile/5'));
  assert.ok(!readsSchema('powerloader-widget/1'));
  // The library's own manifest and the other files with a reader of their own are theirs to judge.
  assert.ok(readsSchema('powerloader-library/1') && readsSchema('powerloader-backup/1'));
  // Found at any depth: a flow holds its templates.
  assert.deepEqual(unreadableSchemas({ schema: 'powerloader-flow/5', pages: [{ profile: { schema: 'powerloader-profile/5' } }] }), ['powerloader-profile/5']);
});

test('a library’s format is the lowest that holds every file', () => {
  assert.equal(formatOf(['powerloader-form/1', 'powerloader-profile/1']), 1);
  assert.equal(formatOf(['powerloader-form/1', 'powerloader-profile/2', 'powerloader-library/1']), 2);
  assert.equal(formatOf(['powerloader-form/1', 'powerloader-profile/3']), 3);
  assert.equal(formatOf(['powerloader-procedure/2', 'powerloader-profile/2']), 3);
  assert.equal(formatOf(['powerloader-flow/2']), 3);
  // One model, with named patterns (flow 5, steps 4, profile 4), is format 5: format 4 is released, so never changed.
  assert.equal(formatOf(['powerloader-profile/4']), 5);
  assert.equal(formatOf(['powerloader-flow/5', 'powerloader-steps/4']), 5);
  assert.deepEqual([FORMATS[5]['powerloader-flow'], FORMATS[5]['powerloader-steps'], FORMATS[5]['powerloader-profile']], [5, 4, 4]);
  assert.equal(formatOf(['powerloader-flow/3', 'powerloader-steps/2', 'powerloader-profile/3']), 4);
  assert.deepEqual([FORMATS[4]['powerloader-flow'], FORMATS[4]['powerloader-steps'], FORMATS[4]['powerloader-profile']], [3, 2, 3]);
  assert.equal(formatOf(['powerloader-profile/5']), null);
  // A graph procedure (procedure 3) is format 4; one with a document step (procedure 4) is format 5.
  assert.equal(formatOf(['powerloader-procedure/3', 'powerloader-profile/3']), 4);
  assert.equal(formatOf(['powerloader-procedure/4']), 5);
  assert.equal(formatOf(['powerloader-procedure/5']), null);
  // A released format is never changed: format 1 is what 1.4.1 reads, format 2 what 1.5.1 reads, format 3 what 1.6.0 reads.
  assert.equal(FORMATS[1]['powerloader-profile'], 1);
  assert.deepEqual([FORMATS[2]['powerloader-procedure'], FORMATS[2]['powerloader-flow'], FORMATS[2]['powerloader-profile']], [1, 1, 2]);
  assert.deepEqual([FORMATS[3]['powerloader-procedure'], FORMATS[3]['powerloader-flow'], FORMATS[3]['powerloader-profile']], [2, 2, 3]);
});

test('every kind of library file in a version this one can’t read is a problem, not read as another', () => {
  const set = demoSet();
  const flowPath = Object.keys(set.files).find((p) => p.startsWith('flows/'));
  const bump = (doc) => ({ ...doc, schema: doc.schema.replace(/\/\d+$/, '/99') });
  const cases = {
    'fields.json': bump(set.files['fields.json']),
    'privacy.json': bump(set.files['privacy.json']),
    'access.json': bump(set.files['access.json']),
    'forms/dhp.json': bump(set.files['forms/dhp.json']),
    'profiles/pages/biv/employment.json': bump(set.files['profiles/pages/biv/employment.json']),
    'profiles/fill/dhp.json': bump(set.files['profiles/fill/dhp.json']),
    'profiles/documents/payslip.json': bump(set.files['profiles/documents/payslip.json']),
    [flowPath]: { ...set.files[flowPath], pages: set.files[flowPath].pages.map((p) => (p.profile ? { ...p, profile: bump(p.profile) } : p)) },
    'forms/new.json': { schema: 'powerloader-widget/1', id: 'new' },
  };
  for (const [p, doc] of Object.entries(cases)) {
    const lib = indexLibrary({ ...set, files: { ...set.files, [p]: doc } });
    const errors = lib.problems.filter((x) => x.path === p).flatMap((x) => x.errors);
    assert.ok(errors.some((e) => /can’t read\. Update Power Loader/.test(e)), `${p} at an unknown version was read: ${errors}`);
  }
});

test('a flow file with a template this version can’t read is refused on import, and so is the template itself', () => {
  const set = demoSet();
  const flow = set.files[Object.keys(set.files).find((p) => p.startsWith('flows/'))];
  const newer = { ...flow, pages: flow.pages.map((p) => (p.profile ? { ...p, profile: { ...p.profile, schema: 'powerloader-profile/5' } } : p)) };
  assert.throws(() => importFlow(newer), /needs a newer Power Loader.*powerloader-profile\/5/);
  assert.ok(importFlow(flow).pages.length);
  const errors = globalThis.PowerLoaderExtract.validateProfile({ ...set.files['profiles/pages/biv/employment.json'], schema: 'powerloader-profile/5' });
  assert.match(errors[0], /powerloader-profile\/5, which this version of Power Loader can’t read/);
});

test('a sync picks the newest format this version reads: the library’s own, else the newest older one, else says to update', () => {
  assert.deepEqual(pickFormat({ format: 5 }), { dir: '' });
  assert.deepEqual(pickFormat({ format: 6, older: { 1: 'older/1/', 2: 'older/2/', 3: 'older/3/', 4: 'older/4/', 5: 'older/5/' } }), { dir: 'older/5/', format: 5 });
  // An organisation's build that reads up to format 4 (graph procedures, no patterns) finds older/4/.
  assert.deepEqual(pickFormat({ format: 5, older: { 1: 'older/1/', 2: 'older/2/', 3: 'older/3/', 4: 'older/4/' } }, 4, 1), { dir: 'older/4/', format: 4 });
  // 1.6.0 reads up to format 3: a library of graph procedures keeps format 3 under older/ for it.
  assert.deepEqual(pickFormat({ format: 4, older: { 1: 'older/1/', 2: 'older/2/', 3: 'older/3/' } }, 3, 1), { dir: 'older/3/', format: 3 });
  assert.deepEqual(pickFormat({ format: 3, older: { 1: 'older/1/', 2: 'older/2/' } }, 2, 1), { dir: 'older/2/', format: 2 });
  assert.deepEqual(pickFormat({ format: 3, older: { 1: 'older/1/' } }, 1, 1), { dir: 'older/1/', format: 1 });
  assert.throws(() => pickFormat({ format: 6 }), /needs a newer Power Loader: it is in format 6, and this version reads up to format 5/);
  // This version never syncs a format older than 5 kept beside a newer one: its flows are in two models.
  assert.throws(() => pickFormat({ format: 6, older: { 3: 'older/3/', 4: 'older/4/' } }), /needs a newer Power Loader/);
  // A library still in a format before the one model, or with no format (format 1), needs updating.
  for (const m of [{}, { format: 3 }, { format: 4 }, { format: 4, older: { 3: 'older/3/' } }]) assert.throws(() => pickFormat(m), /This library needs updating: it is in format \d, and this version of Power Loader reads format 5\./);
  assert.match(validateManifest({ schema: 'powerloader-library/1', commit: 'abcdef0', files: [{ path: 'a.json', sha256: 'a'.repeat(64) }], older: { 1: '../x/' } })[0], /older must map/);
  assert.match(validateManifest({ schema: 'powerloader-library/1', commit: 'abcdef0', files: [{ path: 'a.json', sha256: 'a'.repeat(64) }], format: 'two' })[0], /format must be/);
});

// The demo library served from disk, as a git host serves raw files: library.json by branch, files by commit.
function serve(manifests, rootOverride) {
  const requests = [];
  const fetchFn = async (url) => {
    requests.push(url);
    const [, ref, p] = /\/raw\/([^/]+)\/(.+)$/.exec(new URL(url).pathname);
    let body;
    if (p.endsWith('library.json')) {
      const m = p === 'library.json' ? { ...manifests['library.json'], ...rootOverride } : manifests[p];
      body = Buffer.from(JSON.stringify(m));
    } else {
      const dir = p.startsWith('older/') ? `${p.split('/').slice(0, 2).join('/')}/` : '';
      const commit = manifests[`${dir}library.json`].commit;
      if (ref !== commit) return { ok: false, status: 404, url };
      body = read(p);
    }
    return { ok: true, status: 200, url, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
  return { fetchFn, requests, manifests };
}
test('the demo library keeps formats 1, 2 and 3 under older/, and a version that reads only one syncs that whole library', async () => {
  const built = await buildManifests();
  assert.equal(built['library.json'].format, 5);
  assert.deepEqual(built['library.json'].older, { 1: 'older/1/', 2: 'older/2/', 3: 'older/3/' });
  for (const n of [1, 2, 3]) {
    assert.equal(built[`older/${n}/library.json`].format, n);
    assert.equal(await libraryFormat(path.join(libraryRoot, `older/${n}`)), n);
  }
  // Format 2 is the library as 1.5.1 had it: its procedures at version 1, read as before.
  assert.equal(JSON.parse(read('older/2/procedures/northshire-handbook/rent-support-review.json')).schema, 'powerloader-procedure/1');
  // Format 3 is the library as 1.6.0 had it, its flows flow 1.
  assert.equal(JSON.parse(read('older/3/flows/rent-support-review.flow.json')).schema, 'powerloader-flow/1');
  // The root's files never include an older format's.
  assert.ok(built['library.json'].files.every((f) => !f.path.startsWith('older/')));

  const cfg = { baseUrl: 'https://git.example.gov.uk/lib/-/raw/{ref}/', branch: 'main', auth: 'none', host: 'files' };
  const now = serve(built);
  const set = await fetchLibrary(cfg, { fetchFn: now.fetchFn });
  assert.equal(set.dir, undefined);
  assert.equal(set.manifest.format, 5);
  assert.deepEqual(indexLibrary(set).problems, []);

  // An older version picks the newest format it reads: the files of each older format hold flows from before the one
  // model, so this version's own checks refuse them (an older version reads them), after fetching from the right place.
  const picks = async (rootOverride, reads, dir) => {
    const lib = serve(built, rootOverride);
    await assert.rejects(fetchLibrary(cfg, { fetchFn: lib.fetchFn, reads, lowest: 1 }), /needs updating/);
    assert.ok(lib.requests.some((u) => u.endsWith(`/raw/main/${dir}library.json`)), dir);
    const commit = built[`${dir}library.json`].commit;
    assert.ok(lib.requests.filter((u) => !u.endsWith('library.json')).every((u) => u.includes(`/raw/${commit}/${dir}`)), dir);
  };
  // 1.6.0 reads up to format 3; 1.5.1 up to 2, when the library has moved on; 1.4.1 only 1.
  await picks(undefined, 3, 'older/3/');
  await picks({ format: 99 }, 2, 'older/2/');
  await picks({ format: 99, older: { 1: 'older/1/' } }, 1, 'older/1/');
  assert.equal(JSON.parse(read('older/1/profiles/pages/biv/employment.json')).schema, 'powerloader-profile/1');

  // Nothing this version reads: refused, with the reason; never a format older than it reads.
  await assert.rejects(fetchLibrary(cfg, { fetchFn: serve(built, { format: 99 }).fetchFn }), /needs a newer Power Loader/);
  await assert.rejects(fetchLibrary(cfg, { fetchFn: serve(built, { format: 99, older: undefined }).fetchFn }), /needs a newer Power Loader/);
});

test('a library’s flow from before the one model: a problem that says it needs updating, and the rest read', async () => {
  const built = await buildManifests();
  // Read from files: every flow is a problem, and the rest is read.
  const files = {};
  for (const f of built['older/3/library.json'].files) files[f.path] = f.path.endsWith('.json') ? JSON.parse(read(`older/3/${f.path}`)) : String(read(`older/3/${f.path}`));
  const lib = indexLibrary({ commit: 'abc1234', manifest: built['older/3/library.json'], files });
  const flows = Object.keys(files).filter((p) => p.startsWith('flows/'));
  assert.ok(flows.length);
  assert.deepEqual(lib.problems.map((x) => x.path).sort(), flows.sort());
  for (const x of lib.problems) assert.match(x.errors.join(), /from an older version of Power Loader.*needs updating/);
});

test('the site publishes the library from the newest tag: a published release’s or a library-* tag', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pl-tags-'));
  try {
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
    git('init', '-q');
    const commit = (n, when) => {
      writeFileSync(path.join(dir, 'f'), String(n));
      git('add', 'f');
      execFileSync('git', ['-C', dir, 'commit', '-qm', String(n)], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } });
    };
    commit(1, '2026-12-01T10:00:00Z'); git('tag', 'v1.4.1');
    commit(2, '2026-12-02T10:00:00Z'); git('tag', 'v1.5.0');
    assert.equal(publishedLibraryTag(dir, ['v1.4.1']), 'v1.4.1');
    assert.equal(publishedLibraryTag(dir, ['v1.5.0', 'v1.4.1']), 'v1.5.0');
    commit(3, '2026-12-03T10:00:00Z'); git('tag', 'library-2026-12-03');
    assert.equal(publishedLibraryTag(dir, ['v1.5.0', 'v1.4.1']), 'library-2026-12-03');
    assert.equal(publishedLibraryTag(dir, []), 'library-2026-12-03');
    commit(4, '2026-12-04T10:00:00Z'); git('tag', 'v1.6.0');
    assert.equal(publishedLibraryTag(dir, ['v1.6.0', 'v1.5.0']), 'v1.6.0');
    assert.throws(() => publishedLibraryTag(dir, ['v9.9.9']), /fetch the tags/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
