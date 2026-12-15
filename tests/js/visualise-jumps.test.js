// The walked record and Visualise for graphs (docs/plans/graph-procedures.md, step 5): a graph procedure and a graph
// flow drawn with their jumps and ends, a case's path kept in the order walked with its route and its stop, counts
// per edge from those paths, and the sizes of a large process timed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure, validateProcedure } from '../../extension/lib/procedures.js';
import { compileFlow, journeyOf, routesOfFlow, setCut, validateFlow } from '../../extension/lib/flows.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { setManual } from '../../extension/lib/case.js';
import { markStep, stepStatus } from '../../extension/lib/journey.js';
import { flowGraph, flowItems, pathCounts, pathOf, procedureGraph, stepItems } from '../../extension/lib/visualise.js';
import { buildGraphFixture } from '../../tools/build-graph-fixture.mjs';

const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const edgesOf = (g) => g.edges.map((e) => `${e.source}>${e.target}${e.label ? `:${e.label}` : ''}${e.back ? ' back' : ''}`);
const blank = (lib) => ({ ref: 'R1', clips: [], steps: {}, filled: {}, submitted: {}, manual: {}, resolved: {}, resolvedOn: {}, excluded: [], forms: Object.keys(lib.forms).map((id) => ({ id, version: 'v1' })), library: { flow: { id: 'f-joins', name: 'Joins' } } });
// The joins fixture's flow as a case's library: its email given words, as a maintainer would.
function joinsLib(edit = () => {}) {
  const { flow } = draftFromProcedure(fixture('joins.json'), { at: '2026-01-01T00:00:00.000Z' });
  edit(flow);
  const files = compileFlow(flow).files;
  for (const s of files['steps.json'].steps) if (s.role === 'email') s.email = { ...s.email, subject: 'Signed form' };
  return { flow, lib: indexLibrary({ files }, { approvedHosts: [] }) };
}

test('a graph procedure is drawn with its jumps and ends: nothing falls through from an answer that jumps', () => {
  const g = procedureGraph(fixture('joins.json'));
  const e = edgesOf(g);
  assert.ok(e.includes('s2>s5:Yes'), e.join(' '));
  assert.ok(e.includes('s3>s9'), e.join(' '));
  assert.ok(e.includes('s9>end'));
  // s4: every answer of the decision before it jumps, so nothing leads to it.
  assert.equal(g.edges.filter((x) => x.target === 's4').length, 0);
  assert.ok(g.edges.filter((x) => x.jump).length >= 3);
});

test('a graph flow is drawn with an edge for each answer, its own way, its next and its end', () => {
  const { flow } = joinsLib();
  const g = flowGraph(flowItems(flow), flow.fields);
  const ask = journeyOf(flow).find((p) => p.go);
  const out = g.edges.filter((x) => x.source === ask.id);
  for (const [answer, to] of Object.entries(ask.go.to)) assert.ok(out.some((x) => x.target === to && x.label === answer && x.when.value === answer), answer);
  assert.ok(g.edges.some((x) => x.target === 'end'));
  // A stop leads nowhere, and is marked.
  const stop = journeyOf(flow)[1];
  setCut(flow, stop.id, true, '2026-12-14');
  const cut = flowGraph(flowItems(flow), flow.fields);
  assert.equal(cut.nodes.find((x) => x.id === stop.id).cut, true);
  assert.equal(cut.edges.filter((x) => x.source === stop.id && !x.back).length, 0);
});

test('a graph case’s path: its steps in the order walked, its route by the answers met, no values', () => {
  const { lib } = joinsLib();
  const ask = lib.steps.find((s) => s.go);
  const c = blank(lib);
  const answer = Object.keys(ask.go.to)[0];
  setManual(c, ask.go.field, answer);
  for (const s of lib.steps) if (stepStatus(c, s, lib) !== 'skipped') markStep(c, s.id, true, '2026-12-14T00:00:00.000Z');
  const path = pathOf(c, lib, (s) => stepStatus(c, s, lib));
  assert.deepEqual(path.route, [[ask.id, answer]]);
  assert.ok(path.steps.every((s) => s.how === 'done'));
  assert.equal(path.steps[0].id, lib.steps[0].id);
  assert.equal(path.cut, undefined);
  assert.equal(JSON.stringify(path).includes('R1'), false, 'no case reference');
  // Counts per edge: the edges walked, each once; none of the other answer's.
  const g = flowGraph(stepItems(lib), lib.fields);
  const counts = pathCounts(g, [path, path]);
  const taken = g.edges.filter((e) => counts.edges[e.id] > 0).map((e) => `${e.source}>${e.target}`);
  const ids = ['start', ...path.steps.map((s) => s.id), 'end'];
  assert.deepEqual(new Set(taken), new Set(ids.slice(1).map((id, i) => `${ids[i]}>${id}`)));
  assert.ok(g.edges.filter((e) => counts.edges[e.id] > 0).every((e) => counts.edges[e.id] === 2));
});

test('a case that ends at a stop keeps it in its path; the edge to the end isn’t counted', () => {
  const { lib } = joinsLib((flow) => setCut(flow, journeyOf(flow)[1].id, true, '2026-12-14'));
  const c = blank(lib);
  // The answer that leads to the stop (the second step): the one its go names, or any other, its own way.
  const ask = lib.steps[0];
  const answer = Object.entries(ask.go?.to || {}).find(([, to]) => to === lib.steps[1].id)?.[0] ?? 'Something else';
  if (ask.go) setManual(c, ask.go.field, answer);
  markStep(c, ask.id, true, '2026-12-14T00:00:00.000Z');
  const path = pathOf(c, lib, (s) => stepStatus(c, s, lib));
  assert.equal(path.cut, lib.steps[1].id);
  assert.deepEqual(path.steps.map((s) => s.id), [lib.steps[0].id, lib.steps[1].id]);
  const g = flowGraph(stepItems(lib), lib.fields);
  const counts = pathCounts(g, [path]);
  assert.equal(g.edges.filter((e) => e.target === 'end' && counts.edges[e.id]).length, 0);
});

test('a large process’s shape: generated, checked, drafted, drawn, checked as a flow and counted, each quickly', () => {
  const times = {};
  const time = (k, fn) => { const t = performance.now(); const out = fn(); times[k] = Math.round(performance.now() - t); return out; };
  const { doc, shape } = buildGraphFixture('large', 1);
  assert.ok(shape.steps >= 850 && shape.steps <= 1000 && shape.decisions === 140 && shape.joins >= 60, JSON.stringify(shape));
  assert.deepEqual(time('validate', () => validateProcedure(doc)).errors, []);
  const { flow } = time('draft', () => draftFromProcedure(doc, { at: '2026-01-01T00:00:00.000Z' }));
  time('procedureGraph', () => procedureGraph(doc));
  const g = time('flowGraph', () => flowGraph(flowItems(flow), flow.fields));
  time('routes', () => routesOfFlow(flow));
  time('validateFlow', () => validateFlow(flow));
  // 200 kept paths of 300 steps each, counted onto the graph.
  const ids = g.nodes.filter((x) => x.type === 'page').map((x) => x.id);
  const paths = Array.from({ length: 200 }, (_, k) => ({ route: [], answers: [], steps: ids.filter((_, i) => (i + k) % 3 === 0).map((id) => ({ id, how: 'done' })) }));
  time('pathCounts', () => pathCounts(g, paths));
  // Each a fraction of a second on a laptop; generous here, as CI machines vary.
  for (const [k, ms] of Object.entries(times)) assert.ok(ms < 3000, `${k} took ${ms} ms: ${JSON.stringify(times)}`);
  console.log(`large graph (${shape.steps} steps, ${flow.pages.length} pages): ${JSON.stringify(times)}`);
});
