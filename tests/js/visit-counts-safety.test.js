// Visit counts kept safe (docs/plans/one-model.md, Phase 1 items 1 to 7): nothing small in a file, ids that can't
// reach Object.prototype, routes whose answers hold any character, counting that fails closed and can be deleted, a
// build without the counting code, and merge input checked whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure, validateProcedure } from '../../extension/lib/procedures.js';
import { compileFlow } from '../../extension/lib/flows.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { resolvePolicy } from '../../extension/lib/policy.js';
import * as counts from '../../extension/lib/counts.js';
import * as countsUi from '../../extension/sidebar/counts-ui.js';
import * as noCounts from '../../tools/no-visit-counts/counts.js';
import * as noCountsUi from '../../tools/no-visit-counts/counts-ui.js';
import { NO_COUNTS_FILES, zipName } from '../../tools/build-ext.mjs';

const { COUNTS_SCHEMA, KEEP_MONTHS, MIN_COUNT, addPath, countingOf, countsAtEnd, countsAvailable, countsFileErrors, exportCounts, mergeCounts, pruneCounts } = counts;
const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const FILE_A = '0b0e2c1e-6a1d-4c5e-9a43-1f2e3d4c5b6a';
const FILE_B = '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const policy = resolvePolicy({ schema: 'powerloader-policy/1', name: null, policy: {} });
const on = { visitCounts: true };
const flags = { visitCounts: true };

function joins() {
  const { flow } = draftFromProcedure(fixture('joins.json'), { at: '2026-01-01T00:00:00.000Z' });
  const files = compileFlow(flow).files;
  for (const s of files['steps.json'].steps) if (s.role === 'email') s.email = { ...s.email, subject: 'Signed form' };
  const lib = indexLibrary({ files }, { approvedHosts: [] });
  return { flow, lib, counting: countingOf(flow) };
}
// A path as lib/visualise.js pathOf() keeps a graph case's: every step done, the route as [step, answer] pairs.
const pathFor = (lib, answer, how = 'done') => ({ steps: lib.steps.map((s) => ({ id: s.id, how })), route: [[lib.steps.find((s) => s.go).id, answer]] });
const polluted = () => ['reached', 'months', 'cases', 'steps'].some((k) => k in {});

test('1. a procedure, a month or a step’s own count under the minimum never reaches a file or a total', () => {
  const { lib, counting } = joins();
  let c;
  for (let i = 0; i < MIN_COUNT; i++) c = addPath(c, pathFor(lib, 'Yes'), counting, '2026-12');
  c = addPath(c, pathFor(lib, 'Yes', 'byHand'), counting, '2026-11');
  const doc = exportCounts(c, FILE_A);
  const p = doc.procedures[counting.procedure.id];
  assert.deepEqual(p.months, ['2026-12'], 'one case in 2026-11: the month isn’t named');
  assert.equal(p.cases, MIN_COUNT + 1);
  for (const step of Object.values(p.steps)) {
    assert.equal(step.byHand, undefined, 'by hand once: left out, though the step is kept');
    assert.ok(Object.values(step).every((n) => n >= MIN_COUNT), JSON.stringify(step));
  }
  // A procedure with too few cases is left out whole, in a file and in a total.
  const one = addPath(undefined, pathFor(lib, 'Yes'), counting, '2026-12');
  assert.equal(exportCounts(one, FILE_A), null);
  const small = (id) => ({ schema: COUNTS_SCHEMA, ids: [id], minimum: MIN_COUNT, procedures: { p1: { months: ['2026-12'], cases: 1, steps: {}, edges: {}, routes: {} } } });
  assert.deepEqual(mergeCounts([small(FILE_A), small(FILE_B)]).procedures, {});
});

test('2. __proto__, constructor and prototype are never ids: nothing reaches Object.prototype, and a start doesn’t throw', () => {
  const { flow, lib } = joins();
  for (const id of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(countingOf({ ...flow, procedure: { ...flow.procedure, id } }), null, `procedure id ${id}`);
    const counting = { ...countingOf(flow), procedure: { id }, ids: new Map(lib.steps.map((s) => [s.id, [id]])) };
    assert.equal(addPath(undefined, pathFor(lib, 'Yes'), counting, '2026-12'), undefined, `procedure id ${id}`);
    // A step counted as one of them: left out.
    const steps = { ...countingOf(flow), ids: new Map(lib.steps.map((s) => [s.id, [id, 's1']])) };
    const c = addPath(undefined, pathFor(lib, 'Yes'), steps, '2026-12');
    assert.equal(Object.hasOwn(c.procedures[flow.procedure.id].steps, id), false);
    assert.equal(c.procedures[flow.procedure.id].steps.s1.reached, lib.steps.length);
    assert.equal(polluted(), false);
    // A procedure with one as its id, or a step's, is refused.
    const doc = fixture('joins.json');
    assert.match(validateProcedure({ ...doc, id }).errors.join('\n'), new RegExp(`but not ${id}`));
    assert.match(validateProcedure({ ...doc, steps: [{ ...doc.steps[0], id }, ...doc.steps.slice(1)] }).errors.join('\n'), /isn't allowed/);
  }
  // A file with them, as JSON.parse makes it: refused, and the merge of one that gets past never pollutes.
  const evil = JSON.parse(`{"schema":"${COUNTS_SCHEMA}","ids":["${FILE_A}"],"minimum":5,"procedures":{"constructor":{"months":[],"cases":9,"steps":{},"edges":{},"routes":{}},"p1":{"months":[],"cases":9,"steps":{"__proto__":{"reached":9}},"edges":{},"routes":{"__proto__":9}}}}`);
  assert.ok(countsFileErrors(evil).some((e) => /constructor/.test(e)));
  assert.ok(countsFileErrors(evil).some((e) => /steps/.test(e)));
  const routesOnly = JSON.parse(`{"schema":"${COUNTS_SCHEMA}","ids":["${FILE_A}"],"minimum":5,"procedures":{"p1":{"months":[],"cases":9,"steps":{},"edges":{},"routes":{"__proto__":9}}}}`);
  const total = mergeCounts([routesOnly]);
  assert.equal(Object.getOwnPropertyDescriptor(total.procedures.p1.routes, '__proto__')?.value, 9);
  assert.equal(polluted(), false);
});

test('3. a route is [decision, answer] pairs: an answer such as “Income > £16,000” is counted whole', () => {
  const { lib, counting } = joins();
  const ask = lib.steps.find((s) => s.go);
  let c;
  for (let i = 0; i < MIN_COUNT; i++) c = addPath(c, { ...pathFor(lib, 'x'), route: [[ask.id, 'Income > £16,000 = high']] }, counting, '2026-12');
  const routes = Object.keys(c.procedures[counting.procedure.id].routes);
  assert.deepEqual(routes, [`${counting.asks.get(ask.id)}=Income   £16,000   high`]);
  // A route kept as text by an older path isn't counted as one.
  assert.equal(addPath(undefined, { ...pathFor(lib, 'x'), route: `${ask.id}=Yes` }, counting, '2026-12'), undefined);
});

test('4. counting fails closed: no policy read, no counting; on only with activityLog.visitCounts true or unset', () => {
  assert.equal(countsAvailable(null, flags), false);
  assert.equal(countsAvailable(undefined, flags), false);
  assert.equal(countsAvailable({ values: {} }, flags), false);
  assert.equal(countsAvailable(policy, flags), true);
  assert.equal(countsAvailable({ values: { activityLog: {} } }, flags), true, 'unset');
  assert.equal(countsAvailable({ values: { activityLog: { visitCounts: 'yes' } } }, flags), false);
  const { lib, counting } = joins();
  const path = pathFor(lib, 'Yes');
  assert.equal(countsAtEnd(undefined, { policy: null, settings: on, counting, path, month: '2026-12', flags }), undefined, 'the policy unread: not counted');
  const kept = countsAtEnd(undefined, { policy, settings: on, counting, path, month: '2026-12', flags });
  assert.equal(kept.procedures[counting.procedure.id].cases, 1);
  assert.equal(countsAtEnd(kept, { policy: null, settings: on, counting, path, month: '2026-12', flags }), kept, 'unread: kept as it is, not deleted');
});

test('5. counts are deleted when counting is switched off, by the caseworker, the organisation or the build, and kept for a limited time', () => {
  const { lib, counting } = joins();
  const kept = addPath(undefined, pathFor(lib, 'Yes'), counting, '2026-12');
  const off = resolvePolicy({ schema: 'powerloader-policy/1', name: null, policy: {} }, { activityLog: { visitCounts: false } });
  assert.equal(countsAtEnd(kept, { policy, settings: {}, month: '2026-12', flags }), null, 'the caseworker stopped counting');
  assert.equal(countsAtEnd(kept, { policy: off, settings: on, month: '2026-12', flags }), null, 'the organisation switched it off');
  assert.equal(countsAtEnd(kept, { policy, settings: on, month: '2026-12', flags: { visitCounts: false } }), null, 'the build');
  assert.equal(countsAtEnd(kept, { policy, settings: on, month: '2026-12', flags }), kept);
  // Kept from a procedure's first month for KEEP_MONTHS, then deleted.
  const later = (n) => { const d = new Date(Date.UTC(2026, 11 + n, 1)); return d.toISOString().slice(0, 7); };
  assert.equal(pruneCounts(kept, later(KEEP_MONTHS - 1)), kept);
  assert.equal(pruneCounts(kept, later(KEEP_MONTHS)), null);
  const two = addPath(kept, pathFor(lib, 'Yes'), { ...counting, procedure: { id: 'newer' } }, later(6));
  assert.deepEqual(Object.keys(pruneCounts(two, later(KEEP_MONTHS)).procedures), ['newer']);
  assert.equal(countsAtEnd(two, { policy, settings: on, month: later(KEEP_MONTHS + 6), flags }), null);
  // The sidebar deletes them when the box is unticked, and with the kept logs.
  const ui = readFileSync(new URL('../../extension/sidebar/counts-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /if \(!on\) await mutateStorage\(\(\) => \(\{ patch: \{ visitCounts: null \} \}\)/);
  const settings = readFileSync(new URL('../../extension/sidebar/settings.js', import.meta.url), 'utf8');
  assert.match(settings, /patch: \{ processLog: \[\], visitCounts: null \}/);
});

test('6. a build without visit counts has its own zip name, and the counting code left out', async () => {
  assert.equal(zipName('1.7.0'), 'power-loader-1.7.0.zip');
  assert.equal(zipName('1.7.0', { noCounts: true }), 'power-loader-1.7.0-no-visit-counts.zip');
  assert.equal(zipName('1.7.0', { slug: 'example-council', noCounts: true }), 'power-loader-1.7.0-example-council-no-visit-counts.zip');
  assert.deepEqual(Object.keys(NO_COUNTS_FILES).sort(), ['lib/counts.js', 'sidebar/counts-ui.js']);
  // Each stand-in exports exactly what the code it replaces does, so every import still resolves.
  assert.deepEqual(Object.keys(noCounts).sort(), Object.keys(counts).sort());
  assert.deepEqual(Object.keys(noCountsUi).sort(), Object.keys(countsUi).sort());
  for (const [name, v] of Object.entries(noCounts)) assert.equal(typeof v, typeof counts[name], name);
  assert.equal(noCounts.countsAvailable(policy), false);
  assert.equal(noCounts.countsAtEnd({ schema: COUNTS_SCHEMA, procedures: {} }), null, 'counts kept from before are deleted');
  // No counting in them: nothing adds a path.
  const stand = readFileSync(new URL('../../tools/no-visit-counts/counts.js', import.meta.url), 'utf8');
  assert.equal(/reached|perMonth/.test(stand), false);
});

test('7. merge input is checked whole: name, route keys, minimum and limits', () => {
  const ok = () => ({ schema: COUNTS_SCHEMA, ids: [FILE_A], minimum: MIN_COUNT, procedures: { p1: { name: 'P', months: ['2026-12'], cases: 9, steps: { a: { reached: 9 } }, edges: { 'a>b': 9 }, routes: { 'a=Yes': 9 } } } });
  assert.deepEqual(countsFileErrors(ok()), []);
  const bad = (edit, re) => { const d = ok(); edit(d); assert.ok(countsFileErrors(d).some((e) => re.test(e)), JSON.stringify(countsFileErrors(d))); assert.throws(() => mergeCounts([d])); };
  bad((d) => { d.procedures.p1.name = 7; }, /name/);
  bad((d) => { d.procedures.p1.name = 'x'.repeat(121); }, /name/);
  bad((d) => { d.procedures.p1.name = 'P\u001b[2J'; }, /name/);
  bad((d) => { d.procedures.p1.routes = { 'a=\u001b]0;pwned\u0007': 9 }; }, /routes/);
  bad((d) => { d.procedures.p1.routes = { 'a=\u009b31m': 9 }; }, /routes/);
  bad((d) => { delete d.minimum; }, /minimum/);
  bad((d) => { d.minimum = 1; }, /minimum/);
  bad((d) => { d.procedures.p1.months = Array.from({ length: 121 }, () => '2026-12'); }, /months/);
  bad((d) => { d.procedures.p1.steps = Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`s${i}`, { reached: 9 }])); }, /steps/);
  bad((d) => { d.procedures.p1.edges = { 'a>b>c': 9 }; }, /edges/);
  bad((d) => { d.procedures = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`p${i}`, ok().procedures.p1])); }, /procedures/);
});
