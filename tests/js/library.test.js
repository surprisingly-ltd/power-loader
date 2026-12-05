import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demoSet, demoLibrary } from './helpers/library.js';
import { buildManifest } from '../../tools/build-demo-library.mjs';
import { confirmationFor, fillProfileFor, hostApproved, indexLibrary, pageProfiles, sourceOf, validateLibraryProfile } from '../../extension/lib/library.js';

test('the demo library manifest lists every file with its current hash', async () => {
  const built = await buildManifest();
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../demo/library/library.json', import.meta.url), 'utf8')), built);
});

test('the demo library is valid and complete', () => {
  const lib = demoLibrary();
  assert.deepEqual(lib.problems, []);
  assert.deepEqual(Object.keys(lib.forms).sort(), ['coc', 'dhp', 'hsr', 'rsr']);
  assert.equal(fillProfileFor(lib, 'rsr').id, 'fill/rent-review');
  assert.equal(fillProfileFor(lib, 'hsr').id, 'fill/housing-referral');
  assert.equal(fillProfileFor(lib, 'coc'), null);
});

test('a library’s own steps.json is reported as a file it shouldn’t have, and not read: steps belong to a flow', () => {
  const set = demoSet();
  const step = { id: 'g', name: 'Queue', role: 'guide', text: '', url: 'http://localhost:8787/demo/cases.html', match: ['http://localhost:8787/demo/cases.html*'] };
  const lib = indexLibrary({ ...set, files: { ...set.files, 'steps.json': { schema: 'powerloader-steps/1', steps: [step] } } });
  assert.match(lib.problems.find((p) => p.path === 'steps.json').errors[0], /A library doesn’t have steps of its own: steps belong to a flow/);
  assert.deepEqual(lib.steps, []);
  // The set a flow compiles to keeps its steps: that is how a case's steps are stored.
  const flowLib = indexLibrary({ ...set, commit: 'flow-abc-123', flow: { id: 'f-abc', name: 'Queue' }, files: { ...set.files, 'steps.json': { schema: 'powerloader-steps/1', steps: [step] } } });
  assert.equal(flowLib.problems.find((p) => p.path === 'steps.json'), undefined);
  assert.deepEqual(flowLib.steps.map((s) => s.id), ['g']);
});

test('library profiles are untrusted: bad hosts, clicking and broken forms are skipped and reported', () => {
  const set = demoSet();
  const files = structuredClone(set.files);
  files['profiles/pages/evil.json'] = { ...files['profiles/pages/cm/client-record.json'], id: 'evil', match: ['https://attacker.example/*'] };
  files['profiles/fill/click.json'] = { ...files['profiles/fill/dhp.json'], id: 'click', lists: [{ source: 'CaseData.x', rows: 'tr', add: 'button[type=submit]', fields: { input: '.a' } }] };
  files['profiles/fill/path.json'] = { ...files['profiles/fill/dhp.json'], id: 'path', fields: { '#x': 'Person.name' } };
  files['forms/broken.json'] = { schema: 'powerloader-form/1', id: 'broken', name: 'Broken', version: 'v1', fields: [{ key: 'notAField' }] };
  files['profiles/pages/bad-regex.json'] = { ...files['profiles/pages/cm/client-record.json'], id: 'bad', fields: { firstName: 'h1 | regex:(' } };
  const lib = indexLibrary({ ...set, files });
  const by = Object.fromEntries(lib.problems.map((p) => [p.path, p.errors.join(' ')]));
  assert.match(by['profiles/pages/evil.json'], /attacker\.example isn’t on the approved systems list/);
  assert.match(by['profiles/fill/click.json'], /can’t click/);
  assert.match(by['profiles/fill/path.json'], /CaseData/);
  assert.match(by['forms/broken.json'], /notAField/);
  assert.match(by['profiles/pages/bad-regex.json'], /invalid regex/);
  assert.ok(!lib.profiles.some((p) => ['evil', 'bad'].includes(p.id)));
  assert.ok(!lib.forms.broken);
});

test('approved hosts match exactly or by subdomain wildcard', () => {
  assert.ok(hostApproved('cm.northshire.gov.uk', ['*.northshire.gov.uk']));
  assert.ok(!hostApproved('northshire.gov.uk.attacker.example', ['*.northshire.gov.uk']));
  assert.ok(!hostApproved(null, ['x']));
  assert.deepEqual(validateLibraryProfile({ kind: 'fill', name: 'x', id: 'x', version: 'v1', match: ['http://localhost:8787/*'], fields: { a: 'CaseData.b' } }, { approvedHosts: ['localhost:8787'] }), []);
});

test('pages are matched to profiles, specific ones first, and confirmations to forms', () => {
  const lib = demoLibrary();
  assert.deepEqual(pageProfiles(lib, 'http://localhost:8787/demo/client-1042.html').map((p) => p.id), ['cm/client-record']);
  assert.deepEqual(pageProfiles(lib, 'http://localhost:8787/demo/index.html'), []);
  assert.deepEqual(confirmationFor(lib, 'http://localhost:8787/demo/dhp-submitted.html?ref=DHP-20417', 'Your reference is DHP-20417'), { formId: 'dhp', ref: 'DHP-20417' });
  assert.equal(confirmationFor(lib, 'http://localhost:8787/demo/dhp-submitted.html', 'No reference here'), null);
});


// ------------------------------------------------------------------ blueprints/ and context/ (docs/plans/blueprints.md)

const demoBlueprint = (name) => readFileSync(new URL(`../../demo/library/blueprints/northshire-handbook/${name}.json`, import.meta.url), 'utf8');
// The demo set with some files added (or, given undefined, taken out), as a sync would store it.
function withFiles(change) {
  const set = demoSet();
  const files = { ...set.files, ...change };
  for (const [p, v] of Object.entries(change)) if (v === undefined) delete files[p];
  return { ...set, files };
}
const without = (lib, ...keys) => Object.fromEntries(Object.entries(lib).filter(([k]) => !keys.includes(k)));

test('the demo library’s blueprints and context note are indexed: blueprints read from their text, context as text', () => {
  const lib = demoLibrary();
  assert.deepEqual([lib.problems, lib.blueprintProblems], [[], []]);
  assert.deepEqual(lib.blueprints.map((b) => [b.path, b.id, b.name, b.version, b.warnings]), [
    ['blueprints/northshire-handbook/change-of-circumstances.json', 'change-of-circumstances', 'Change of circumstances', '3', []],
    ['blueprints/northshire-handbook/rent-support-review.json', 'rent-support-review', 'Rent support review', '2026-12-02', []],
  ]);
  const rsr = lib.blueprints[1];
  assert.deepEqual(rsr.doc, JSON.parse(demoBlueprint('rent-support-review')));
  assert.equal(rsr.summary, rsr.doc.summary);
  assert.deepEqual(rsr.tags, ['housing', 'rent', 'reviews']);
  assert.deepEqual(lib.context, [{ path: 'context/systems/harbourHomes.md', text: readFileSync(new URL('../../demo/library/context/systems/harbourHomes.md', import.meta.url), 'utf8') }]);
});

test('the demo library indexed with and without its blueprints and context is the same apart from them', () => {
  const set = demoSet();
  const keep = (p) => !p.startsWith('blueprints/') && !p.startsWith('context/');
  const before = { ...set, manifest: { ...set.manifest, files: set.manifest.files.filter((f) => keep(f.path)) }, files: Object.fromEntries(Object.entries(set.files).filter(([p]) => keep(p))) };
  assert.ok(Object.keys(before.files).length < Object.keys(set.files).length, 'the demo library has blueprints and context to take out');
  const old = indexLibrary(before);
  assert.deepEqual([old.blueprints, old.context, old.blueprintProblems, old.problems], [[], [], [], []], 'a library without them has none, and no problem');
  assert.deepEqual(without(indexLibrary(set), 'blueprints', 'context'), without(old, 'blueprints', 'context'));
});

test('a bad blueprint is skipped and reported, never a problem for the library: the rest of it is unchanged', () => {
  const good = demoLibrary();
  const unknownKind = JSON.parse(demoBlueprint('change-of-circumstances'));
  unknownKind.id = 'with-a-new-kind';
  unknownKind.steps.push({ id: 'later', kind: 'photograph', text: 'Take a photo of the tenancy agreement' });
  const lib = indexLibrary(withFiles({
    'blueprints/not-json.json': '{ "schema": ',
    'blueprints/invalid.json': JSON.stringify({ schema: 'powerloader-blueprint/1', id: 'x', name: 'No steps' }),
    'blueprints/too-big.json': `${demoBlueprint('rent-support-review')}${' '.repeat(100_000)}`,
    'blueprints/parsed.json': JSON.parse(demoBlueprint('rent-support-review')),
    'blueprints/not-utf8.json': null,
    'blueprints/new-kind.json': JSON.stringify(unknownKind),
  }));
  assert.deepEqual(lib.problems, []);
  const by = Object.fromEntries(lib.blueprintProblems.map((p) => [p.path, p.errors.join(' ')]));
  assert.deepEqual(Object.keys(by).sort(), ['blueprints/invalid.json', 'blueprints/not-json.json', 'blueprints/not-utf8.json', 'blueprints/parsed.json', 'blueprints/too-big.json']);
  assert.equal(by['blueprints/not-utf8.json'], 'The file was left out by the sync', 'held as null with no reason kept');
  assert.match(by['blueprints/not-json.json'], /isn't JSON/);
  assert.match(by['blueprints/invalid.json'], /steps/);
  assert.match(by['blueprints/too-big.json'], /over 100000 bytes/);
  assert.match(by['blueprints/parsed.json'], /kept as text/);
  // A kind this version doesn't know is a warning, not a problem: the blueprint is used.
  const kept = lib.blueprints.find((b) => b.id === 'with-a-new-kind');
  assert.match(kept.warnings.join(' '), /a kind this version doesn't know/);
  assert.deepEqual(lib.blueprints.filter((b) => b !== kept), good.blueprints);
  assert.deepEqual(without(lib, 'blueprintProblems', 'blueprints'), without(good, 'blueprintProblems', 'blueprints'));
});

test('two blueprints with one id are both left out, each reported; a context file must be text of at most 100 000 bytes', () => {
  const lib = indexLibrary({ ...withFiles({
    'blueprints/copy.json': demoBlueprint('rent-support-review'), 'blueprints/again.json': demoBlueprint('rent-support-review'),
    'context/glossary.md': { not: 'text' }, 'context/latin1.md': null, 'context/big.md': 'é'.repeat(50_001), 'context/fits.md': 'é'.repeat(50_000),
  }), skipped: { 'context/latin1.md': 'The file isn’t UTF-8 text' } });
  assert.deepEqual(lib.problems, [], 'none of them stops the library being used');
  assert.deepEqual(lib.blueprints.map((b) => b.id), ['change-of-circumstances']);
  const by = Object.fromEntries(lib.blueprintProblems.map((p) => [p.path, p.errors]));
  assert.deepEqual(by['blueprints/northshire-handbook/rent-support-review.json'], ['blueprints/copy.json, blueprints/again.json have the same id, rent-support-review: procedures that share an id aren’t used']);
  assert.deepEqual(by['blueprints/copy.json'], ['blueprints/northshire-handbook/rent-support-review.json, blueprints/again.json have the same id, rent-support-review: procedures that share an id aren’t used']);
  assert.ok(by['blueprints/again.json']);
  assert.match(by['context/glossary.md'][0], /must be kept as text/);
  assert.match(by['context/latin1.md'][0], /isn’t UTF-8 text/);
  assert.deepEqual(by['context/big.md'], ['The file is over 100000 bytes'], 'bytes of UTF-8, not characters');
  assert.deepEqual(lib.context.map((c) => c.path), ['context/systems/harbourHomes.md', 'context/fits.md']);
  const two = indexLibrary(withFiles({ 'blueprints/copy.json': demoBlueprint('rent-support-review') }));
  assert.deepEqual(two.blueprintProblems.find((p) => p.path === 'blueprints/copy.json').errors, ['blueprints/northshire-handbook/rent-support-review.json has the same id, rent-support-review: procedures that share an id aren’t used']);
  // Many with one id: three others are named, then how many more.
  const many = indexLibrary(withFiles(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`blueprints/c${n}.json`, demoBlueprint('rent-support-review')]))));
  assert.deepEqual(many.blueprintProblems.find((p) => p.path === 'blueprints/northshire-handbook/rent-support-review.json').errors, ['blueprints/c1.json, blueprints/c2.json, blueprints/c3.json and 2 more have the same id, rent-support-review: procedures that share an id aren’t used']);
  assert.equal(many.blueprintProblems.length, 6);
});

test('a blueprint without a version, summary or tags is listed with empty ones', () => {
  const doc = JSON.parse(demoBlueprint('change-of-circumstances'));
  for (const k of ['version', 'summary', 'tags']) delete doc[k];
  const lib = indexLibrary(withFiles({ 'blueprints/northshire-handbook/change-of-circumstances.json': JSON.stringify(doc) }));
  const b = lib.blueprints.find((x) => x.id === 'change-of-circumstances');
  assert.deepEqual([b.version, b.summary, b.tags], ['', '', []]);
});

test('a library blueprint’s source is its folder under blueprints/, named by library.json’s sources, else by the folder', () => {
  const NH = { id: 'northshire-handbook', name: 'Northshire Handbook' };
  assert.deepEqual(demoLibrary().blueprints.map((b) => b.source), [NH, NH], 'the demo’s procedures come from one named source');
  const copy = (id) => JSON.stringify({ ...JSON.parse(demoBlueprint('rent-support-review')), id });
  const lib = indexLibrary(withFiles({ 'blueprints/flat.json': copy('flat'), 'blueprints/hub/a.json': copy('in-hub'), 'blueprints/hub/deeper/b.json': copy('deeper') }));
  const by = Object.fromEntries(lib.blueprints.map((b) => [b.id, b.source]));
  assert.deepEqual(by.flat, null, 'directly under blueprints/: no source');
  assert.deepEqual(by['in-hub'], { id: 'hub', name: 'hub' }, 'a folder library.json doesn’t name is shown by its name');
  assert.deepEqual(by.deeper, { id: 'hub', name: 'hub' }, 'the first folder is the source');
  assert.deepEqual(by['rent-support-review'], NH);
  // A library with no sources and flat blueprints/ is indexed as before, each with no source.
  const set = demoSet();
  const flat = { ...set, manifest: { ...set.manifest, sources: undefined }, files: Object.fromEntries(Object.entries(set.files).map(([p, v]) => [p.replace('blueprints/northshire-handbook/', 'blueprints/'), v])) };
  assert.deepEqual(indexLibrary(flat).blueprints.map((b) => [b.path, b.source]), [['blueprints/change-of-circumstances.json', null], ['blueprints/rent-support-review.json', null]]);
  assert.deepEqual(sourceOf('blueprints/hub/x.json', { sources: { hub: { name: ' Policies Hub ' } } }), { id: 'hub', name: 'Policies Hub' });
  assert.equal(sourceOf('blueprints/x.json', { sources: { hub: { name: 'Policies Hub' } } }), null);
  assert.deepEqual(sourceOf('blueprints/toString/x.json', {}), { id: 'toString', name: 'toString' }, 'only the manifest’s own keys name a source');
});

test('a held set is read by the manifest check’s rules: a folder that isn’t a source’s has none, a name it can’t use is the folder’s', () => {
  const copy = (id) => JSON.stringify({ ...JSON.parse(demoBlueprint('rent-support-review')), id });
  const long = 'f'.repeat(220);
  const set = withFiles({ [`blueprints/${long}/a.json`]: copy('long-folder'), 'blueprints/.hidden/b.json': copy('hidden'), 'blueprints/hub/c.json': copy('hub') });
  // As an older version could have held it, before the sync checked sources.
  set.manifest = { ...set.manifest, sources: { ...set.manifest.sources, hub: { name: 'n'.repeat(300) }, [long]: { name: 'Long' }, '.hidden': { name: 'Hidden' } } };
  const by = Object.fromEntries(indexLibrary(set).blueprints.map((b) => [b.id, b.source]));
  assert.equal(by['long-folder'], null, 'a 220-character folder is no source');
  assert.equal(by.hidden, null, 'nor is .hidden');
  assert.deepEqual(by.hub, { id: 'hub', name: 'hub' }, 'a 300-character name falls back to the folder');
  for (const s of [undefined, null, {}, { name: 3 }, { name: '  ' }, { name: 'x'.repeat(41) }]) assert.deepEqual(sourceOf('blueprints/hub/x.json', { sources: { hub: s } }), { id: 'hub', name: 'hub' }, JSON.stringify(s));
  assert.deepEqual(sourceOf('blueprints/hub/x.json', { sources: { hub: { name: 'x'.repeat(40) } } }), { id: 'hub', name: 'x'.repeat(40) });
});
