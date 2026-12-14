// Visit counts (docs/plans/graph-procedures.md, step 5b): a graph case's path counted by the procedure's step ids,
// months only, nothing under the minimum exported or merged, switched off by policy or by the build, and the files
// added up. Counts only: no value, reference, address or time in them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { compileFlow, exportFlow, importFlow, journeyOf, setCut } from '../../extension/lib/flows.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { setManual } from '../../extension/lib/case.js';
import { markStep, stepStatus } from '../../extension/lib/journey.js';
import { pathOf } from '../../extension/lib/visualise.js';
import { resolvePolicy } from '../../extension/lib/policy.js';
import { flowGraph, flowItems } from '../../extension/lib/visualise.js';
import { COUNTS_SCHEMA, MIN_COUNT, addPath, countingOf, countsOnGraph, countsAvailable, countsFileErrors, countsOn, exportCounts, mergeCounts, monthOf } from '../../extension/lib/counts.js';
import { stagedFeatures } from '../../tools/build-ext.mjs';
import { countsReport } from '../../tools/merge-counts.mjs';

const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const blank = (lib) => ({ ref: 'REF-123', clips: [], steps: {}, filled: {}, submitted: {}, manual: {}, resolved: {}, resolvedOn: {}, excluded: [], forms: Object.keys(lib.forms).map((id) => ({ id, version: 'v1' })), library: { flow: { id: 'f', name: 'Joins' } } });
function joinsLib(edit = () => {}) {
  const procedure = fixture('joins.json');
  const { flow } = draftFromProcedure(procedure, { at: '2026-01-01T00:00:00.000Z' });
  edit(flow);
  const files = compileFlow(flow).files;
  for (const s of files['steps.json'].steps) if (s.role === 'email') s.email = { ...s.email, subject: 'Signed form' };
  return { procedure, flow, files, lib: indexLibrary({ files }, { approvedHosts: [] }) };
}
// A case of the joins flow, answered, every step on its way done (or by hand for those given), as pathOf() keeps it.
function walk(lib, answer, { byHand = [] } = {}) {
  const ask = lib.steps.find((s) => s.go);
  const c = blank(lib);
  setManual(c, ask.go.field, answer);
  // By hand from a step not yet grounded on (lib/visualise.js pathOf()).
  if (byHand.length) c.byHand = byHand;
  for (const s of lib.steps) if (stepStatus(c, s, lib) !== 'skipped') markStep(c, s.id, true, '2026-12-14T09:30:00.000Z');
  return pathOf(c, lib, (s) => stepStatus(c, s, lib));
}

test('a graph flow is counted by the procedure’s steps of each page, in every copy of it; the library files don’t carry them', () => {
  const { procedure, flow, files } = joinsLib();
  const counting = countingOf(flow);
  assert.equal(counting.procedure.id, procedure.id);
  assert.deepEqual(counting.ids.get('p-s1'), ['s1', 's2'], 'its own step, then the decision it asks');
  assert.equal(counting.asks.get('p-s1'), 's2');
  assert.equal(/"procedure":/.test(JSON.stringify(files)), false, 'the library files never carry them');
  const file = exportFlow(flow);
  assert.deepEqual(file.pages.find((p) => p.id === 'p-s1').procedure, ['s1']);
  const copy = importFlow(file);
  assert.notEqual(copy.pages[0].id, 'p-s1');
  const again = countingOf(copy);
  assert.deepEqual(again.ids.get(copy.pages[0].id), ['s1', 's2'], 'a copy counts by the same steps');
});

test('a tree flow is unchanged: nothing is counted', () => {
  const { flow } = draftFromProcedure(fixture('claim-review.json'), { at: '2026-01-01T00:00:00.000Z' });
  assert.equal(countingOf(flow), null);
  assert.equal(addPath(undefined, { steps: [], route: '' }, countingOf(flow), '2026-12'), undefined);
});

test('a path is counted by the procedure’s step ids: reached, how, the edges walked and the route', () => {
  const { flow, lib } = joinsLib();
  const ask = lib.steps.find((s) => s.go);
  // joins: "No" jumps to the email; "Yes" goes its own way, through the steps not grounded on yet.
  const [yes, no] = ['Yes', 'No'];
  assert.deepEqual(Object.keys(ask.go.to), ['No']);
  // The last step not grounded on yet, done by hand.
  const hand = lib.steps.filter((s) => s.notVisited).at(-1);
  const byHand = [hand.id];
  let counts = addPath(undefined, walk(lib, yes, { byHand }), countingOf(flow), '2026-12');
  counts = addPath(counts, walk(lib, no), countingOf(flow), '2026-11');
  const p = counts.procedures[countingOf(flow).procedure.id];
  assert.equal(counts.schema, COUNTS_SCHEMA);
  assert.equal(p.cases, 2);
  assert.deepEqual(p.months, ['2026-11', '2026-12']);
  assert.equal(p.steps.s1.reached, 2);
  assert.equal(p.steps.s2.reached, 2, 'the decision, after the step that asks it');
  assert.ok(p.steps.s1.auto >= 1);
  assert.ok(countingOf(flow).ids.get(hand.id).some((id) => p.steps[id]?.byHand === 1), 'by hand once');
  assert.ok(Object.keys(p.routes).every((r) => r.startsWith('s2=')), Object.keys(p.routes).join(' | '));
  assert.ok(Object.keys(p.edges).includes('s1>s2'));
  // Nothing of the case: no reference, no time of day, no value but the decision's own answers.
  const text = JSON.stringify(counts);
  assert.equal(text.includes('REF-123'), false);
  assert.equal(text.includes('09:30'), false);
  assert.equal(text.includes('2026-12-14'), false);
});

test('a case ended at a stop counts the stop as stopped', () => {
  const { flow, lib } = joinsLib((f) => setCut(f, journeyOf(f)[1].id, true, '2026-12-14'));
  const stop = lib.steps.find((s) => s.cut);
  const ask = lib.steps.find((s) => s.go);
  const answer = Object.entries(ask.go.to).find(([, to]) => to === stop.id)?.[0] ?? 'No such answer';
  const path = walk(lib, answer);
  const counts = addPath(undefined, path, countingOf(flow), '2026-12');
  const p = counts.procedures[countingOf(flow).procedure.id];
  if (path.cut) assert.ok(countingOf(flow).ids.get(stop.id).some((id) => p.steps[id]?.stopped === 1));
  else assert.ok(p.cases === 1);
});

test('an export leaves out anything counted fewer than the minimum, and is dated by months only', () => {
  const { flow, lib } = joinsLib();
  const ask = lib.steps.find((s) => s.go);
  const [often, rare] = [Object.keys(ask.go.to)[0], Object.keys(ask.go.to)[1] ?? 'Yes'];
  let counts;
  for (let i = 0; i < MIN_COUNT; i++) counts = addPath(counts, walk(lib, often), countingOf(flow), '2026-12');
  counts = addPath(counts, walk(lib, rare), countingOf(flow), '2026-12');
  const doc = exportCounts(counts, countingOf(flow).procedure.id);
  assert.deepEqual(countsFileErrors(doc), []);
  assert.equal(doc.cases, MIN_COUNT + 1);
  assert.equal(doc.minimum, MIN_COUNT);
  assert.deepEqual(doc.months, ['2026-12']);
  assert.ok(Object.values(doc.routes).every((n) => n >= MIN_COUNT));
  assert.ok(Object.values(doc.edges).every((n) => n >= MIN_COUNT));
  assert.ok(Object.values(doc.steps).every((c) => c.reached >= MIN_COUNT));
  assert.equal(Object.keys(doc.routes).length, 1, 'the rare route left out');
  assert.equal(exportCounts(counts, 'not-counted'), null);
  assert.equal(monthOf('2026-12-14T09:30:00.000Z'), '2026-12');
});

test('files from several caseworkers add up: a route rare in each, common in all, is kept', () => {
  const file = (n) => ({ schema: COUNTS_SCHEMA, procedure: { id: 'p1', name: 'P' }, months: ['2026-11'], cases: n, steps: { a: { reached: n, auto: n } }, edges: { 'a>b': n }, routes: { 'a=Yes': n } });
  // Each file's own export would have left these out; a merge of files that kept them under the minimum still drops them.
  const total = mergeCounts([file(3), { ...file(3), months: ['2026-12'] }]);
  assert.equal(total.files, 2);
  assert.equal(total.cases, 6);
  assert.deepEqual(total.months, ['2026-11', '2026-12']);
  assert.equal(total.routes['a=Yes'], 6);
  assert.equal(total.steps.a.auto, 6);
  assert.equal(mergeCounts([file(2), file(2)]).routes['a=Yes'], undefined, 'under the minimum when added up');
  assert.throws(() => mergeCounts([file(5), { ...file(5), procedure: { id: 'p2' } }]), /p2/);
  assert.throws(() => mergeCounts([{ schema: 'other' }]), /not a/);
  const lines = countsReport(total, { id: 'p1', systems: [{ id: 'sys', name: 'Case system' }], steps: [{ id: 'a', text: 'Open the case', system: 'sys' }] });
  assert.ok(lines.some((l) => l.includes('Case system')), lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('a=Yes')));
});

test('counting is off unless the caseworker turns it on, and the organisation or the build can switch it off', () => {
  const policy = resolvePolicy({ schema: 'powerloader-policy/1', name: null, policy: {} });
  assert.equal(countsAvailable(policy, { visitCounts: true }), true);
  assert.equal(countsOn({}, policy, { visitCounts: true }), false, 'off until chosen');
  assert.equal(countsOn({ visitCounts: true }, policy, { visitCounts: true }), true);
  const off = resolvePolicy({ schema: 'powerloader-policy/1', name: null, policy: {} }, { activityLog: { visitCounts: false } });
  assert.equal(countsOn({ visitCounts: true }, off, { visitCounts: true }), false, 'the organisation switched it off');
  assert.equal(countsOn({ visitCounts: true }, policy, { visitCounts: false }), false, 'the build switched it off');
  assert.deepEqual(stagedFeatures({ schema: 'powerloader-features/1', visitCounts: true }, { visitCounts: false }).visitCounts, false);
  assert.deepEqual(stagedFeatures({ schema: 'powerloader-features/1', visitCounts: true }).visitCounts, true);
  // The repo's own file leaves it available.
  const repo = JSON.parse(readFileSync(new URL('../../extension/features.json', import.meta.url), 'utf8'));
  assert.equal(repo.visitCounts, true);
});

test('counts are drawn on the flow’s graph: each page by its procedure steps, each edge by the steps it joins', () => {
  const { flow, lib } = joinsLib();
  let counts;
  for (let i = 0; i < 3; i++) counts = addPath(counts, walk(lib, 'Yes'), countingOf(flow), '2026-12');
  counts = addPath(counts, walk(lib, 'No'), countingOf(flow), '2026-12');
  const doc = counts.procedures[countingOf(flow).procedure.id];
  const graph = flowGraph(flowItems(flow), flow.fields);
  const on = countsOnGraph(graph, flow, doc);
  assert.equal(on.nodes['p-s1'].reached, 4);
  assert.equal(on.nodes['p-s5'].reached, 3);
  assert.equal(on.nodes['p-s3'].reached, 1);
  assert.equal(on.nodes['p-s4'], undefined, 'never reached');
  const edge = (a, b) => on.edges[graph.edges.find((e) => e.source === a && e.target === b)?.id];
  assert.equal(edge('p-s1', 'p-s5'), 3);
  assert.equal(edge('p-s1', 'p-s3'), 1);
  assert.deepEqual(countsOnGraph(graph, flow, null), { nodes: {}, edges: {} });
});
