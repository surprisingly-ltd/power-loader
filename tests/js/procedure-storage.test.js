// Procedures on this computer (docs/plans/procedures.md, *Where procedures come from*, *The data*): importing
// procedure files (addImported(), importProcedures()), removing one, and the addresses of their systems
// (setSystemAddress(), setProcedureSystem()), kept in storage as procedures and procedureSystems.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_IMPORTED, addImported, removeImported, setSystemAddress, systemAddress, systemAddressFromTab, upgradeProcedure } from '../../extension/lib/procedures.js';
import { registerStorageWriter, KEYS } from '../../extension/lib/storage.js';

const text = (name) => readFileSync(new URL(`../../demo/library/procedures/northshire-handbook/${name}.json`, import.meta.url), 'utf8');
const rsr = text('rent-support-review');
const coc = text('change-of-circumstances');
const withVersion = (t, version) => JSON.stringify({ ...JSON.parse(t), version });
const AT = '2026-12-04T10:00:00.000Z';
// Kept as version 3, read as the file said (one-model.md).
const kept = (t) => upgradeProcedure(JSON.parse(t));

let state;
globalThis.browser = {
  storage: { local: {
    get: async (k) => structuredClone(Object.fromEntries([k].flat().filter((x) => x in state).map((x) => [x, state[x]]))),
    set: async (p) => Object.assign(state, structuredClone(p)),
  } },
  runtime: { id: 'x', onMessage: { addListener() {} } },
};
registerStorageWriter();
const { importProcedures, removeProcedure, setProcedureSystem } = await import('../../extension/lib/core.js');
beforeEach(() => { state = {}; });

// ------------------------------------------------------------------ importing

test('importing several files keeps each good one as { id, doc, file, importedAt }; a bad one says why and isn’t kept', () => {
  const { list, results } = addImported([], [
    { name: 'rent-support-review.json', text: rsr },
    { name: 'broken.json', text: '{ "schema": "powerloader-procedure/1", "id": "x" ' },
    { name: 'no-steps.json', text: JSON.stringify({ schema: 'powerloader-procedure/1', id: 'x', name: 'X' }) },
    { name: 'coc.json', text: coc },
  ], AT);
  assert.deepEqual(list, [
    { id: 'rent-support-review', doc: kept(rsr), file: 'rent-support-review.json', importedAt: AT },
    { id: 'change-of-circumstances', doc: kept(coc), file: 'coc.json', importedAt: AT },
  ]);
  assert.deepEqual(results.map((r) => [r.file, r.ok, r.id]), [['rent-support-review.json', true, 'rent-support-review'], ['broken.json', false, undefined], ['no-steps.json', false, undefined], ['coc.json', true, 'change-of-circumstances']]);
  assert.deepEqual(results.map((r) => r.text).toSpliced(1, 1), [
    'Imported Rent support review version 2026-12-09',
    "no-steps.json isn't kept: The procedure has no steps",
    'Imported Change of circumstances version 4',
  ]);
  assert.match(results[1].text, /^broken\.json isn't kept: The file isn't JSON: /);
});

test('an imported file is read as the library reads one: its size before it is parsed, never throwing', () => {
  const { list, results } = addImported([], [
    { name: 'big.json', text: `${rsr}${' '.repeat(500_000)}` },
    { name: 'binary.json', text: null },
    { name: 'deep.json', text: `${'['.repeat(45_000)}${']'.repeat(45_000)}` },
  ], AT);
  assert.deepEqual(list, []);
  assert.match(results[0].text, /^big\.json isn't kept: The file is over 500000 bytes$/);
  assert.equal(results[1].text, "binary.json isn't kept: The file isn't text");
  assert.match(results[2].text, /^deep\.json isn't kept: /);
});

test('a procedure is kept once by id: one with the same id replaces it in its place and says so', () => {
  let { list } = addImported([], [{ name: 'a.json', text: rsr }, { name: 'b.json', text: coc }], AT);
  const later = '2026-12-05T09:00:00.000Z';
  const out = addImported(list, [{ name: 'rsr-v2.json', text: withVersion(rsr, '2026-12-20') }], later);
  list = out.list;
  assert.deepEqual(out.results.map((r) => r.text), ['Replaced Rent support review version 2026-12-09 with version 2026-12-20']);
  assert.deepEqual(list.map((b) => [b.id, b.doc.version, b.file, b.importedAt]), [['rent-support-review', '2026-12-20', 'rsr-v2.json', later], ['change-of-circumstances', '4', 'b.json', AT]]);
  // Two files with one id in the same import: the second replaces the first.
  const both = addImported([], [{ name: 'one.json', text: rsr }, { name: 'two.json', text: withVersion(rsr, '9') }], AT);
  assert.deepEqual(both.list.map((b) => b.file), ['two.json']);
  assert.equal(both.results[1].text, 'Replaced Rent support review version 2026-12-09 with version 9');
  // With no version, the file says which copy it is.
  const plain = JSON.parse(rsr);
  delete plain.version;
  assert.equal(addImported(list, [{ name: 'plain.json', text: JSON.stringify(plain) }], AT).results[0].text, 'Replaced Rent support review version 2026-12-20 with the copy in plain.json');
  assert.equal(addImported([], [{ name: 'plain.json', text: JSON.stringify(plain) }], AT).results[0].text, 'Imported Rent support review');
});

test('warnings come back with the import, and the list given is not changed', () => {
  const doc = JSON.parse(coc);
  doc.steps.push({ id: 'later', kind: 'photograph', text: 'Take a photo' });
  const list = [];
  const { results } = addImported(list, [{ name: 'x'.repeat(200), text: JSON.stringify(doc) }], AT);
  assert.equal(list.length, 0);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].file, 'x'.repeat(80), 'a file name is cut to 80 characters');
  assert.match(results[0].warnings.join(' '), /a kind this version doesn't know/);
});

test('an imported procedure can be removed; removing one that isn’t there says so', () => {
  const { list } = addImported([], [{ name: 'a.json', text: rsr }, { name: 'b.json', text: coc }], AT);
  assert.deepEqual(removeImported(list, 'rent-support-review').map((b) => b.id), ['change-of-circumstances']);
  assert.throws(() => removeImported(list, 'nope'), /no longer on this computer/);
});

test('at most 200 procedures are imported; one more is refused, saying why, while a replacement is still taken', () => {
  assert.equal(MAX_IMPORTED, 200);
  const many = Array.from({ length: MAX_IMPORTED }, (_, n) => ({ name: `b${n}.json`, text: JSON.stringify({ ...JSON.parse(coc), id: `b${n}` }) }));
  const { list } = addImported([], many, AT);
  assert.equal(list.length, 200);
  const more = addImported(list, [{ name: 'rsr.json', text: rsr }, { name: 'b7-again.json', text: withVersion(JSON.stringify({ ...JSON.parse(coc), id: 'b7' }), '3') }], AT);
  assert.equal(more.list.length, 200);
  assert.deepEqual(more.results.map((r) => r.ok), [false, true]);
  assert.equal(more.results[0].text, "rsr.json isn't kept: this computer already has 200 imported procedures, the most it keeps. Remove one first, or ask for it to be put in the library.");
  assert.equal(more.list[7].doc.version, '3');
});

// ------------------------------------------------------------------ systems

test('a system’s address is kept by its id, http or https only, and an empty one forgets it', () => {
  let map = setSystemAddress({}, 'harbourHomes', 'http://localhost:8787/demo/harbour/index.html');
  map = setSystemAddress(map, 'cm', 'https://cm.example.gov.uk/cases');
  assert.deepEqual(map, { harbourHomes: 'http://localhost:8787/demo/harbour/index.html', cm: 'https://cm.example.gov.uk/cases' });
  assert.deepEqual(setSystemAddress(map, 'cm', 'https://cm.example.gov.uk/v2/'), { harbourHomes: 'http://localhost:8787/demo/harbour/index.html', cm: 'https://cm.example.gov.uk/v2/' });
  assert.deepEqual(setSystemAddress(map, 'cm', ''), { harbourHomes: 'http://localhost:8787/demo/harbour/index.html' });
  assert.deepEqual(setSystemAddress(map, 'cm', null), { harbourHomes: 'http://localhost:8787/demo/harbour/index.html' });
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'not an address', `https://x.example/${'a'.repeat(2000)}`]) assert.throws(() => setSystemAddress(map, 'cm', bad), /address/, bad);
  for (const bad of ['https://user@cm.example.gov.uk/', 'https://user:secret@cm.example.gov.uk/', 'https://:secret@cm.example.gov.uk/']) assert.throws(() => setSystemAddress(map, 'cm', bad), /user name or password/, bad);
  for (const id of ['', 'has space', 'x'.repeat(41), 7]) assert.throws(() => setSystemAddress(map, id, 'https://x.example/'), /system's id/, String(id));
});

test('only a system address’s site and path are kept: never its query or fragment', () => {
  assert.deepEqual(setSystemAddress({}, 'cm', 'https://CM.example.gov.uk:443/cases/HSG-1042?client=NC-5347&tab=2#notes'), { cm: 'https://cm.example.gov.uk/cases/HSG-1042' });
  assert.deepEqual(setSystemAddress({}, 'cm', 'http://localhost:8787/demo/cm/index.html?q=Smith'), { cm: 'http://localhost:8787/demo/cm/index.html' });
  assert.deepEqual(setSystemAddress({}, 'cm', 'https://cm.example.gov.uk'), { cm: 'https://cm.example.gov.uk/' });
  // The length is of what is kept: a long query doesn't refuse it.
  assert.deepEqual(setSystemAddress({}, 'cm', `https://cm.example.gov.uk/a?${'q'.repeat(3000)}`), { cm: 'https://cm.example.gov.uk/a' });
});

test('a system’s address from the tab stops before the part of its path that names a record', () => {
  assert.equal(systemAddressFromTab('http://localhost:8787/demo/harbour/tenancy-HH-37571.html'), 'http://localhost:8787/demo/harbour/');
  assert.equal(systemAddressFromTab('http://localhost:8787/demo/cm/case-1004.html?tab=2#notes'), 'http://localhost:8787/demo/cm/');
  assert.equal(systemAddressFromTab('https://cm.example.gov.uk/cases/12345/details'), 'https://cm.example.gov.uk/cases/');
  assert.equal(systemAddressFromTab('http://localhost:8787/demo/cm/index.html?q=Smith'), 'http://localhost:8787/demo/cm/index.html');
  assert.equal(systemAddressFromTab('https://cm.example.gov.uk'), 'https://cm.example.gov.uk/');
});

test('a system called __proto__ is never an id, and is only ever a key', () => {
  assert.throws(() => setSystemAddress({}, '__proto__', 'https://x.example/'), /isn't|is 1 to 40/);
  assert.throws(() => setSystemAddress({}, 'constructor', 'https://x.example/'));
  const map = setSystemAddress({}, 'cm', 'https://x.example/');
  assert.equal(Object.getPrototypeOf(map), Object.prototype);
  assert.equal(systemAddress(JSON.parse('{"__proto__":"https://x.example/"}'), '__proto__'), 'https://x.example/');
  assert.equal(systemAddress({}, '__proto__'), null);
  assert.equal(systemAddress({}, 'constructor'), null);
  assert.equal(systemAddress(undefined, 'cm'), null);
  assert.deepEqual(structuredClone(map), map);
});

// ------------------------------------------------------------------ storage (lib/core.js)

test('imported procedures and system addresses are storage keys the writer accepts', () => {
  assert.ok(KEYS.includes('procedures'));
  assert.ok(KEYS.includes('procedureSystems'));
});

test('importProcedures keeps the good files in storage and says what happened to each', async () => {
  const now = new Date(AT);
  const out = await importProcedures([{ name: 'rsr.json', text: rsr }, { name: 'bad.json', text: 'nope' }], { now });
  assert.deepEqual(out.map((r) => r.ok), [true, false]);
  assert.deepEqual(state.procedures, [{ id: 'rent-support-review', doc: kept(rsr), file: 'rsr.json', importedAt: AT }]);
  const again = await importProcedures([{ name: 'rsr2.json', text: withVersion(rsr, '2026-12-20') }], { now });
  assert.equal(again[0].text, 'Replaced Rent support review version 2026-12-09 with version 2026-12-20');
  assert.deepEqual(state.procedures.map((b) => [b.id, b.file]), [['rent-support-review', 'rsr2.json']]);
  // Nothing good: storage isn't written.
  const revision = state.storageRevision;
  await importProcedures([{ name: 'bad.json', text: '' }], { now });
  assert.equal(state.storageRevision, revision);
  await removeProcedure('rent-support-review');
  assert.deepEqual(state.procedures, []);
  await assert.rejects(removeProcedure('rent-support-review'), /no longer on this computer/);
});

test('setProcedureSystem keeps procedureSystems by system id', async () => {
  await setProcedureSystem('harbourHomes', 'http://localhost:8787/demo/harbour/index.html');
  await setProcedureSystem('cm', 'http://localhost:8787/demo/cm/index.html');
  assert.deepEqual(state.procedureSystems, { harbourHomes: 'http://localhost:8787/demo/harbour/index.html', cm: 'http://localhost:8787/demo/cm/index.html' });
  await assert.rejects(setProcedureSystem('cm', 'ftp://x.example/'), /http/);
  await setProcedureSystem('cm', '');
  assert.deepEqual(state.procedureSystems, { harbourHomes: 'http://localhost:8787/demo/harbour/index.html' });
});
