// Routes through a flow made from a procedure, grounded a case at a time (docs/plans/per-case-grounding.md): each
// route worked out from the procedure's decisions and the pages' conditions, which are grounded, the date each was
// first grounded, and the pages on no route a case has taken: not visited yet, flagged and never a problem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure, flattenSteps, markGrounded, routeKey, routesOf } from '../../extension/lib/procedures.js';
import { pageGrounded, pageOf, routesOfFlow, validateFlow } from '../../extension/lib/flows.js';
import { canonical } from '../../extension/lib/hash.js';
import { buildData, recoveryCases, RECOVERY_ROUTES } from '../../tools/build-demo-systems.mjs';

const root = new URL('../../', import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const fields = readJson('demo/library/fields.json').fields;
const procedure = (name) => readJson(`demo/library/procedures/northshire-handbook/${name}.json`);
const ARREARS = procedure('arrears-recovery');
const draft = (doc) => { const { flow } = draftFromProcedure(doc, { fields }); flow.name = 'Arrears'; return flow; };
const byLevel = (issues, level) => issues.filter((i) => i.level === level);

// The deepest route, as the demo case 1035 takes it (recoveryCases' apaRequest).
const DEEPEST = 'r5=Yes>r8=Yes>r12=Yes>r17=Yes>r21=The claimant>r23=No>r26=No>r30=Yes';

// Ground a page as a case would: an address for a page to go through, a template made and tested for one to clip.
function ground(flow, id) {
  const p = pageOf(flow, id);
  if (p.role === 'guide') { p.url = `http://localhost:8787/demo/${id}.html`; return; }
  if (p.role !== 'input') return;
  const steps = new Map(flattenSteps(flow.procedure.doc).map(({ step }) => [step.id, step]));
  const reads = p.procedure.flatMap((s) => steps.get(s)?.reads || []);
  const profile = { id: `x-${id}`, match: ['http://localhost:8787/demo/*'], fields: Object.fromEntries(reads.map((k) => [k, `#${k}`])) };
  p.draft = { kind: 'extract', profile, tested: { ok: true, fields: {}, leaks: [], snapshot: canonical(profile) } };
}

test('a procedure’s routes: one per answer with no decision under it, nested decisions leading to one route each', () => {
  const routes = routesOf(ARREARS, draft(ARREARS));
  assert.equal(routes.length, RECOVERY_ROUTES.length, 'the demo’s nine routes');
  assert.ok(routes.some((r) => routeKey(r) === DEEPEST));
  assert.equal(Math.max(...routes.map((r) => r.length)), 8, 'eight decisions deep');
  assert.ok(routes.every((r) => r.every((x) => typeof x.field === 'string')), 'each decision has its choice field');
  // Decisions one after another: a route for each answer of each, every one from the trunk.
  const rsr = procedure('rent-support-review');
  const answers = flattenSteps(rsr).filter(({ step }) => step.kind === 'decide').reduce((n, { step }) => n + step.answers.length, 0);
  assert.equal(routesOf(rsr, draft(rsr)).length, answers);
  // No decision: one route, the whole procedure.
  assert.deepEqual(routesOf({ ...ARREARS, steps: ARREARS.steps.filter((s) => s.kind !== 'decide') }, draft(ARREARS)), [[]]);
});

test('a draft nobody has grounded: every page not made is not visited yet, and none is a problem', () => {
  const flow = draft(ARREARS);
  const issues = validateFlow(flow);
  assert.deepEqual(issues.filter((i) => ['unbound', 'guide-unbound'].includes(i.code) && i.level !== 'todo'), []);
  assert.ok(byLevel(issues, 'todo').length > 10);
  assert.ok(byLevel(issues, 'todo').every((i) => i.notVisited && i.pageId && /: not visited yet$/.test(i.text)));
  assert.deepEqual(byLevel(issues, 'error'), []);
  assert.ok(routesOfFlow(flow).every((r) => !r.grounded && !r.visited && r.on === null));
  // A flow made by hand has no routes, and its pages not made are problems as before.
  const hand = structuredClone(flow);
  delete hand.procedure;
  assert.equal(routesOfFlow(hand), null);
  assert.ok(byLevel(validateFlow(hand), 'error').some((i) => i.code === 'unbound'));
});

test('one route grounded: its pages are made, the others are not visited yet, and the date it was grounded is kept', () => {
  const flow = draft(ARREARS);
  const deepest = routesOfFlow(flow).find((r) => r.key === DEEPEST);
  for (const id of deepest.pages) ground(flow, id);
  const routes = routesOfFlow(flow);
  // With it, every route whose own pages are only emails is grounded too: an email needs nothing from the systems.
  const emailsOnly = (r) => r.pages.every((id) => deepest.pages.includes(id) || pageOf(flow, id).role === 'email');
  assert.deepEqual(routes.filter((r) => r.grounded).map((r) => r.key), routes.filter(emailsOnly).map((r) => r.key));
  assert.deepEqual(routes.filter((r) => r.grounded).map((r) => r.key), ['r5=No', 'r5=Yes>r8=No', 'r5=Yes>r8=Yes>r12=No', 'r5=Yes>r8=Yes>r12=Yes>r17=Yes>r21=Harbour Homes already (a managed payment)', DEEPEST, 'r5=Yes>r8=Yes>r12=Yes>r17=Yes>r21=The claimant>r23=No>r26=No>r30=No']);
  assert.ok(deepest.pages.every((id) => pageGrounded(flow, pageOf(flow, id))));
  // The pages only another route has are not visited yet; the trunk is on the grounded route, so it isn't.
  const issues = validateFlow(flow);
  assert.deepEqual(byLevel(issues, 'error'), []);
  const todo = new Set(byLevel(issues, 'todo').map((i) => i.pageId));
  assert.ok(todo.has('p-r18a') && todo.has('p-r10') === false && todo.has('p-r1') === false);
  assert.ok([...todo].every((id) => !deepest.pages.includes(id)));
  // The date it was first grounded, and nothing else about it.
  assert.equal(markGrounded(flow, routes, '2026-12-11'), true);
  assert.deepEqual(flow.procedure.grounded, routes.filter((r) => r.grounded).map((r) => ({ route: r.key, on: '2026-12-11' })));
  assert.equal(markGrounded(flow, routesOfFlow(flow), '2026-12-12'), false, 'the first date stays');
  assert.equal(routesOfFlow(flow).find((r) => r.key === DEEPEST).on, '2026-12-11');
  // A page on it broken later is a problem: the route was visited, so it isn't quietly not visited yet.
  delete pageOf(flow, 'p-r31').draft;
  const after = validateFlow(flow);
  assert.ok(byLevel(after, 'error').some((i) => i.code === 'unbound' && i.pageId === 'p-r31'));
  assert.equal(markGrounded(flow, routesOfFlow(flow), '2026-12-13'), false, 'every route keeps its date while it is broken');
  assert.ok(flow.procedure.grounded.some((g) => g.route === DEEPEST && g.on === '2026-12-11'));
});

test('every route of the demo procedure is taken by demo cases', () => {
  const routes = routesOf(ARREARS, draft(ARREARS)).map(routeKey);
  const cases = recoveryCases(buildData());
  assert.deepEqual(Object.keys(cases), RECOVERY_ROUTES);
  assert.equal(routes.length, RECOVERY_ROUTES.length);
  assert.ok(Object.values(cases).every((list) => list.length >= 2));
});
