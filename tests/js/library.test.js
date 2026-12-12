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
  files['profiles/fill/click.json'] = { ...files['profiles/fill/dhp.json'], id: 'click', lists: [{ source: 'CaseData.x', rows: "page.locator('tr')", add: "page.locator('button[type=submit]')", fields: [{ target: "row.locator('input')", value: '.a' }] }] };
  files['profiles/fill/path.json'] = { ...files['profiles/fill/dhp.json'], id: 'path', fields: [{ target: "page.locator('#x')", value: 'Person.name' }] };
  files['forms/broken.json'] = { schema: 'powerloader-form/1', id: 'broken', name: 'Broken', version: 'v1', fields: [{ key: 'notAField' }] };
  files['profiles/pages/bad-regex.json'] = { ...files['profiles/pages/cm/client-record.json'], id: 'bad', fields: { firstName: "page.locator('h1') | regex:(" } };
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


// ------------------------------------------------------------------ procedures/ and context/ (docs/plans/procedures.md)

const demoProcedure = (name) => readFileSync(new URL(`../../demo/library/procedures/northshire-handbook/${name}.json`, import.meta.url), 'utf8');
// The demo set with some files added (or, given undefined, taken out), as a sync would store it.
function withFiles(change) {
  const set = demoSet();
  const files = { ...set.files, ...change };
  for (const [p, v] of Object.entries(change)) if (v === undefined) delete files[p];
  return { ...set, files };
}
const without = (lib, ...keys) => Object.fromEntries(Object.entries(lib).filter(([k]) => !keys.includes(k)));

test('the demo library’s procedures and context note are indexed: procedures read from their text, context as text', () => {
  const lib = demoLibrary();
  assert.deepEqual([lib.problems, lib.procedureProblems], [[], []]);
  assert.deepEqual(lib.procedures.map((b) => [b.path, b.id, b.name, b.version, b.warnings]), [
    ['procedures/northshire-handbook/arrears-chase.json', 'arrears-chase', 'Arrears chase', '2026-12-11', []],
    ['procedures/northshire-handbook/arrears-recovery.json', 'arrears-recovery', 'Rent arrears recovery', '2026-12-10', []],
    ['procedures/northshire-handbook/change-of-circumstances.json', 'change-of-circumstances', 'Change of circumstances', '4', []],
    ['procedures/northshire-handbook/council-tax-support.json', 'council-tax-support', 'Council Tax Support application', '2026-12-12', []],
    ['procedures/northshire-handbook/hardship-fund.json', 'hardship-fund', 'Hardship fund award', '2026-12-11', []],
    ['procedures/northshire-handbook/housing-costs-check.json', 'housing-costs-check', 'Housing costs check', '1', []],
    ['procedures/northshire-handbook/rent-support-review.json', 'rent-support-review', 'Rent support review', '2026-12-09', []],
    ['procedures/northshire-handbook/tenancy-records-check.json', 'tenancy-records-check', 'Tenancy records check', '1', []],
    ['procedures/northshire-handbook/tenancy-support-award.json', 'tenancy-support-award', 'Tenancy support award', '2', []],
    // Messy on purpose (fixtures/procedures/demo/tenancy-sustainment.report.md): its warnings are the checks' test.
    ['procedures/northshire-handbook/tenancy-sustainment.json', 'tenancy-sustainment', 'Tenancy sustainment', '2', [
      'Step s5 uses tenancyRef and arrears before any step reads them (step s7, later): put the steps in the order they are done',
      'Step s12 reads like work away from the computer (“a PDF”): as a fill step it waits for a page on a system, so make it other if no system has a page for it',
      'Step s13 reads like work away from the computer (“post the client a copy”): as a fill step it waits for a page on a system, so make it other if no system has a page for it',
      'Step s15 starts work later (“Six weeks after”): a case is worked one at a time, so the steps from here may be a procedure of their own',
      'Values nino (“NI number”) and niNumber (“National Insurance no.”) look like the same value: make them one if they are',
    ]],
  ]);
  const rsr = lib.procedures[6];
  assert.deepEqual(rsr.doc, JSON.parse(demoProcedure('rent-support-review')));
  assert.equal(rsr.summary, rsr.doc.summary);
  assert.deepEqual(rsr.tags, ['housing', 'rent', 'reviews']);
  assert.deepEqual(lib.context, [{ path: 'context/systems/harbourHomes.md', text: readFileSync(new URL('../../demo/library/context/systems/harbourHomes.md', import.meta.url), 'utf8') }]);
});

test('the demo library indexed with and without its procedures and context is the same apart from them', () => {
  const set = demoSet();
  const keep = (p) => !p.startsWith('procedures/') && !p.startsWith('context/');
  const before = { ...set, manifest: { ...set.manifest, files: set.manifest.files.filter((f) => keep(f.path)) }, files: Object.fromEntries(Object.entries(set.files).filter(([p]) => keep(p))) };
  assert.ok(Object.keys(before.files).length < Object.keys(set.files).length, 'the demo library has procedures and context to take out');
  const old = indexLibrary(before);
  assert.deepEqual([old.procedures, old.context, old.procedureProblems, old.problems], [[], [], [], []], 'a library without them has none, and no problem');
  assert.deepEqual(without(indexLibrary(set), 'procedures', 'context'), without(old, 'procedures', 'context'));
});

test('a bad procedure is skipped and reported, never a problem for the library: the rest of it is unchanged', () => {
  const good = demoLibrary();
  const unknownKind = JSON.parse(demoProcedure('change-of-circumstances'));
  unknownKind.id = 'with-a-new-kind';
  unknownKind.steps.push({ id: 'later', kind: 'photograph', text: 'Take a photo of the tenancy agreement' });
  const lib = indexLibrary(withFiles({
    'procedures/not-json.json': '{ "schema": ',
    'procedures/invalid.json': JSON.stringify({ schema: 'powerloader-procedure/1', id: 'x', name: 'No steps' }),
    'procedures/too-big.json': `${demoProcedure('rent-support-review')}${' '.repeat(500_000)}`,
    'procedures/parsed.json': JSON.parse(demoProcedure('rent-support-review')),
    'procedures/not-utf8.json': null,
    'procedures/new-kind.json': JSON.stringify(unknownKind),
  }));
  assert.deepEqual(lib.problems, []);
  const by = Object.fromEntries(lib.procedureProblems.map((p) => [p.path, p.errors.join(' ')]));
  assert.deepEqual(Object.keys(by).sort(), ['procedures/invalid.json', 'procedures/not-json.json', 'procedures/not-utf8.json', 'procedures/parsed.json', 'procedures/too-big.json']);
  assert.equal(by['procedures/not-utf8.json'], 'The file was left out by the sync', 'held as null with no reason kept');
  assert.match(by['procedures/not-json.json'], /isn't JSON/);
  assert.match(by['procedures/invalid.json'], /steps/);
  assert.match(by['procedures/too-big.json'], /over 500000 bytes/);
  assert.match(by['procedures/parsed.json'], /kept as text/);
  // A kind this version doesn't know is a warning, not a problem: the procedure is used.
  const kept = lib.procedures.find((b) => b.id === 'with-a-new-kind');
  assert.match(kept.warnings.join(' '), /a kind this version doesn't know/);
  assert.deepEqual(lib.procedures.filter((b) => b !== kept), good.procedures);
  assert.deepEqual(without(lib, 'procedureProblems', 'procedures'), without(good, 'procedureProblems', 'procedures'));
});

test('two procedures with one id are both left out, each reported; a context file must be text of at most 100 000 bytes', () => {
  const lib = indexLibrary({ ...withFiles({
    'procedures/copy.json': demoProcedure('rent-support-review'), 'procedures/again.json': demoProcedure('rent-support-review'),
    'context/glossary.md': { not: 'text' }, 'context/latin1.md': null, 'context/big.md': 'é'.repeat(50_001), 'context/fits.md': 'é'.repeat(50_000),
  }), skipped: { 'context/latin1.md': 'The file isn’t UTF-8 text' } });
  assert.deepEqual(lib.problems, [], 'none of them stops the library being used');
  assert.deepEqual(lib.procedures.map((b) => b.id), ['arrears-chase', 'arrears-recovery', 'change-of-circumstances', 'council-tax-support', 'hardship-fund', 'housing-costs-check', 'tenancy-records-check', 'tenancy-support-award', 'tenancy-sustainment']);
  const by = Object.fromEntries(lib.procedureProblems.map((p) => [p.path, p.errors]));
  assert.deepEqual(by['procedures/northshire-handbook/rent-support-review.json'], ['procedures/copy.json, procedures/again.json have the same id, rent-support-review: procedures that share an id aren’t used']);
  assert.deepEqual(by['procedures/copy.json'], ['procedures/northshire-handbook/rent-support-review.json, procedures/again.json have the same id, rent-support-review: procedures that share an id aren’t used']);
  assert.ok(by['procedures/again.json']);
  assert.match(by['context/glossary.md'][0], /must be kept as text/);
  assert.match(by['context/latin1.md'][0], /isn’t UTF-8 text/);
  assert.deepEqual(by['context/big.md'], ['The file is over 100000 bytes'], 'bytes of UTF-8, not characters');
  assert.deepEqual(lib.context.map((c) => c.path), ['context/systems/harbourHomes.md', 'context/fits.md']);
  const two = indexLibrary(withFiles({ 'procedures/copy.json': demoProcedure('rent-support-review') }));
  assert.deepEqual(two.procedureProblems.find((p) => p.path === 'procedures/copy.json').errors, ['procedures/northshire-handbook/rent-support-review.json has the same id, rent-support-review: procedures that share an id aren’t used']);
  // Many with one id: three others are named, then how many more.
  const many = indexLibrary(withFiles(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`procedures/c${n}.json`, demoProcedure('rent-support-review')]))));
  assert.deepEqual(many.procedureProblems.find((p) => p.path === 'procedures/northshire-handbook/rent-support-review.json').errors, ['procedures/c1.json, procedures/c2.json, procedures/c3.json and 2 more have the same id, rent-support-review: procedures that share an id aren’t used']);
  assert.equal(many.procedureProblems.length, 6);
});

test('a procedure without a version, summary or tags is listed with empty ones', () => {
  const doc = JSON.parse(demoProcedure('change-of-circumstances'));
  for (const k of ['version', 'summary', 'tags']) delete doc[k];
  const lib = indexLibrary(withFiles({ 'procedures/northshire-handbook/change-of-circumstances.json': JSON.stringify(doc) }));
  const b = lib.procedures.find((x) => x.id === 'change-of-circumstances');
  assert.deepEqual([b.version, b.summary, b.tags], ['', '', []]);
});

test('a library procedure’s source is its folder under procedures/, named by library.json’s sources, else by the folder', () => {
  const NH = { id: 'northshire-handbook', name: 'Northshire Handbook' };
  assert.deepEqual(demoLibrary().procedures.map((b) => b.source), [NH, NH, NH, NH, NH, NH, NH, NH, NH, NH], 'the demo’s procedures come from one named source');
  const copy = (id) => JSON.stringify({ ...JSON.parse(demoProcedure('rent-support-review')), id });
  const lib = indexLibrary(withFiles({ 'procedures/flat.json': copy('flat'), 'procedures/hub/a.json': copy('in-hub'), 'procedures/hub/deeper/b.json': copy('deeper') }));
  const by = Object.fromEntries(lib.procedures.map((b) => [b.id, b.source]));
  assert.deepEqual(by.flat, null, 'directly under procedures/: no source');
  assert.deepEqual(by['in-hub'], { id: 'hub', name: 'hub' }, 'a folder library.json doesn’t name is shown by its name');
  assert.deepEqual(by.deeper, { id: 'hub', name: 'hub' }, 'the first folder is the source');
  assert.deepEqual(by['rent-support-review'], NH);
  // A library with no sources and flat procedures/ is indexed as before, each with no source.
  const set = demoSet();
  const flat = { ...set, manifest: { ...set.manifest, sources: undefined }, files: Object.fromEntries(Object.entries(set.files).map(([p, v]) => [p.replace('procedures/northshire-handbook/', 'procedures/'), v])) };
  assert.deepEqual(indexLibrary(flat).procedures.map((b) => [b.path, b.source]), [['procedures/arrears-chase.json', null], ['procedures/arrears-recovery.json', null], ['procedures/change-of-circumstances.json', null], ['procedures/council-tax-support.json', null], ['procedures/hardship-fund.json', null], ['procedures/housing-costs-check.json', null], ['procedures/rent-support-review.json', null], ['procedures/tenancy-records-check.json', null], ['procedures/tenancy-support-award.json', null], ['procedures/tenancy-sustainment.json', null]]);
  assert.deepEqual(sourceOf('procedures/hub/x.json', { sources: { hub: { name: ' Policies Hub ' } } }), { id: 'hub', name: 'Policies Hub' });
  assert.equal(sourceOf('procedures/x.json', { sources: { hub: { name: 'Policies Hub' } } }), null);
  assert.deepEqual(sourceOf('procedures/toString/x.json', {}), { id: 'toString', name: 'toString' }, 'only the manifest’s own keys name a source');
});

test('a held set is read by the manifest check’s rules: a folder that isn’t a source’s has none, a name it can’t use is the folder’s', () => {
  const copy = (id) => JSON.stringify({ ...JSON.parse(demoProcedure('rent-support-review')), id });
  const long = 'f'.repeat(220);
  const set = withFiles({ [`procedures/${long}/a.json`]: copy('long-folder'), 'procedures/.hidden/b.json': copy('hidden'), 'procedures/hub/c.json': copy('hub') });
  // As an older version could have held it, before the sync checked sources.
  set.manifest = { ...set.manifest, sources: { ...set.manifest.sources, hub: { name: 'n'.repeat(300) }, [long]: { name: 'Long' }, '.hidden': { name: 'Hidden' } } };
  const by = Object.fromEntries(indexLibrary(set).procedures.map((b) => [b.id, b.source]));
  assert.equal(by['long-folder'], null, 'a 220-character folder is no source');
  assert.equal(by.hidden, null, 'nor is .hidden');
  assert.deepEqual(by.hub, { id: 'hub', name: 'hub' }, 'a 300-character name falls back to the folder');
  for (const s of [undefined, null, {}, { name: 3 }, { name: '  ' }, { name: 'x'.repeat(41) }]) assert.deepEqual(sourceOf('procedures/hub/x.json', { sources: { hub: s } }), { id: 'hub', name: 'hub' }, JSON.stringify(s));
  assert.deepEqual(sourceOf('procedures/hub/x.json', { sources: { hub: { name: 'x'.repeat(40) } } }), { id: 'hub', name: 'x'.repeat(40) });
});

test('a library procedure’s group is its group id, named by library.json’s groups, else by the id', () => {
  const copy = (id, group) => JSON.stringify({ ...JSON.parse(demoProcedure('rent-support-review')), id, ...(group ? { group } : {}) });
  const set = withFiles({ 'procedures/hub/a.json': copy('a', 'rent'), 'procedures/hub/b.json': copy('b', 'other'), 'procedures/hub/c.json': copy('c') });
  set.manifest = { ...set.manifest, groups: { rent: { name: ' Rent and tenancy ' } } };
  const lib = indexLibrary(set);
  const by = Object.fromEntries(lib.procedures.map((b) => [b.id, b.group]));
  assert.deepEqual(by.a, { id: 'rent', name: 'Rent and tenancy' });
  assert.deepEqual(by.b, { id: 'other', name: 'other' }, 'a group library.json doesn’t name is shown by its id');
  assert.equal(by.c, null, 'none');
  assert.deepEqual(lib.groups, set.manifest.groups, 'kept, to name an imported procedure’s group');
  assert.deepEqual(indexLibrary(withFiles({})).groups, {}, 'none named');
});
