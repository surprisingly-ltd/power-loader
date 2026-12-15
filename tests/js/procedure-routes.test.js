// A flow made from a procedure, grounded a case at a time (docs/plans/per-case-grounding.md, one-model.md): each page
// grounded on its own by any case that reaches it, the date each was first grounded, and the pages no case has
// reached: not visited yet, flagged and never a problem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { addressFromSystem, confirmVisits, draftFromProcedure, flattenSteps, markGrounded, useSystemAddress } from '../../extension/lib/procedures.js';
import { compileFlow, copyLibraryFlow, exportFlow, flowWay, importFlow, libraryFlow, pageGrounded, pageOf, routesOfFlow, startable, validateFlow } from '../../extension/lib/flows.js';
import { validateSteps } from '../../extension/lib/journey.js';
import { canonical } from '../../extension/lib/hash.js';
import { buildData, recoveryCases, RECOVERY_ROUTES } from '../../tools/build-demo-systems.mjs';

const root = new URL('../../', import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const fields = readJson('demo/library/fields.json').fields;
const procedure = (name) => readJson(`demo/library/procedures/northshire-handbook/${name}.json`);
const ARREARS = procedure('arrears-recovery');
const draft = (doc) => { const { flow } = draftFromProcedure(doc, { fields }); flow.name = 'Arrears'; return flow; };
const byLevel = (issues, level) => issues.filter((i) => i.level === level);

// The deepest route, as the demo case 1035 takes it (recoveryCases' apaRequest): the answer to each decision, by step.
const DEEPEST = { r5: 'Yes', r8: 'Yes', r12: 'Yes', r17: 'Yes', r21: 'The claimant', r23: 'No', r26: 'No', r30: 'Yes' };
const fieldOf = (flow, step) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === step);
// The pages a case's answers (by step) take it through.
const wayOf = (flow, answers) => { const by = new Map(Object.entries(answers).map(([st, v]) => [fieldOf(flow, st), v])); return [...flowWay(flow, (f) => by.get(f)).on]; };
// Every way through a flow, by the answers that make it: each question a case is asked, answered each way.
function waysOf(flow, answers = {}) {
  const by = new Map(Object.entries(answers));
  const w = flowWay(flow, (f) => by.get(f));
  const field = w.stopped?.go?.field;
  if (!field) return [answers];
  return (flow.fields[field].options || []).flatMap((o) => waysOf(flow, { ...answers, [field]: String(o) }));
}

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

test('a procedure’s ways through: one per answer with no decision after it, nested decisions leading to one each', () => {
  const flow = draft(ARREARS);
  const ways = waysOf(flow);
  assert.equal(ways.length, RECOVERY_ROUTES.length, 'the demo’s nine ways');
  assert.equal(Math.max(...ways.map((w) => Object.keys(w).length)), 8, 'eight decisions deep');
  assert.ok(ways.some((w) => Object.entries(DEEPEST).every(([st, v]) => w[fieldOf(flow, st)] === v)));
  // Decisions one after another: a way for each answer of each, every one from the trunk.
  const rsr = procedure('rent-support-review');
  const answers = flattenSteps(rsr).filter(({ step }) => step.kind === 'decide').map(({ step }) => step.answers.length);
  assert.equal(waysOf(draft(rsr)).length, answers.reduce((n, a) => n * a, 1), 'each answer of one, then each of the next');
  // No decision: one way, the whole procedure.
  assert.deepEqual(waysOf(draft({ ...ARREARS, steps: ARREARS.steps.filter((st) => st.kind !== 'decide') })), [{}]);
});

test('a draft nobody has grounded: every page not made is not visited yet, and none is a problem', () => {
  const flow = draft(ARREARS);
  const issues = validateFlow(flow);
  assert.deepEqual(issues.filter((i) => ['unbound', 'guide-unbound'].includes(i.code) && i.level !== 'todo'), []);
  assert.ok(byLevel(issues, 'todo').length > 10);
  assert.ok(byLevel(issues, 'todo').every((i) => i.notVisited && i.pageId && /: not visited yet$/.test(i.text)));
  assert.deepEqual(byLevel(issues, 'error'), []);
  // A page is grounded only when it needs nothing from a system (an email, say); none is dated yet.
  assert.ok(routesOfFlow(flow).every((r) => r.grounded === ['email'].includes(pageOf(flow, r.page).role) || (r.grounded && pageGrounded(flow, pageOf(flow, r.page)))));
  assert.ok(routesOfFlow(flow).some((r) => !r.grounded));
  assert.ok(routesOfFlow(flow).every((r) => r.on === null));
  // A flow made by hand has no pages to ground this way, and its pages not made are problems as before.
  const hand = structuredClone(flow);
  delete hand.procedure;
  assert.equal(routesOfFlow(hand), null);
  assert.ok(byLevel(validateFlow(hand), 'error').some((i) => i.code === 'unbound'));
});

test('one way grounded: its pages are made, the others not visited yet, and the date each was grounded is kept', () => {
  const flow = draft(ARREARS);
  const deepest = wayOf(flow, DEEPEST);
  for (const id of deepest) ground(flow, id);
  assert.ok(deepest.every((id) => pageGrounded(flow, pageOf(flow, id))));
  // The pages only another way has are not visited yet; the trunk is on the grounded way, so it isn't.
  const issues = validateFlow(flow);
  assert.deepEqual(byLevel(issues, 'error'), []);
  const todo = new Set(byLevel(issues, 'todo').map((i) => i.pageId));
  assert.ok(todo.has('p-r18a') && todo.has('p-r10') === false && todo.has('p-r1') === false);
  assert.ok([...todo].every((id) => !deepest.includes(id)));
  // The date each page was first grounded, and nothing else about it.
  const pages = routesOfFlow(flow);
  assert.equal(markGrounded(flow, pages, '2026-12-11'), true);
  assert.deepEqual(flow.procedure.groundedPages, pages.filter((r) => r.grounded).map((r) => ({ page: r.page, on: '2026-12-11' })));
  assert.equal(flow.procedure.grounded, undefined);
  assert.equal(markGrounded(flow, routesOfFlow(flow), '2026-12-12'), false, 'the first date stays');
  // A page on it broken later is a problem: it was visited, so it isn't quietly not visited yet.
  delete pageOf(flow, 'p-r31').draft;
  const after = validateFlow(flow);
  assert.ok(byLevel(after, 'error').some((i) => i.code === 'unbound' && i.pageId === 'p-r31'));
  assert.equal(markGrounded(flow, routesOfFlow(flow), '2026-12-13'), false, 'every page keeps its date while it is broken');
  assert.ok(flow.procedure.groundedPages.some((g) => g.page === 'p-r31' && g.on === '2026-12-11'));
});

test('a system’s address given to its pages to visit doesn’t ground them until a case goes through them', () => {
  const flow = draft(ARREARS);
  const visits = flow.pages.filter((p) => p.role === 'guide' && !p.url);
  for (const s of ARREARS.systems) useSystemAddress(flow, s.id, `http://localhost:8787/demo/${s.id}/`);
  const given = visits.filter((p) => pageOf(flow, p.id).url);
  assert.ok(given.length > 3, 'pages to visit on every way have their system’s address');
  assert.ok(given.every((p) => addressFromSystem(pageOf(flow, p.id)) && !pageGrounded(flow, pageOf(flow, p.id))), 'no page is grounded by addresses alone');
  // The deepest way grounded with a case: its visits are confirmed, its pages to clip made. The others' stay as they were.
  const deepest = wayOf(flow, DEEPEST);
  const confirmed = confirmVisits(flow, deepest);
  assert.ok(confirmed.length && confirmed.every((id) => deepest.includes(id)));
  for (const id of deepest) if (pageOf(flow, id).role === 'input') ground(flow, id);
  assert.ok(deepest.every((id) => pageGrounded(flow, pageOf(flow, id))));
  const waiting = flow.pages.filter((p) => addressFromSystem(p));
  assert.ok(waiting.length && waiting.every((p) => !deepest.includes(p.id)));
  assert.ok(byLevel(validateFlow(flow), 'todo').some((i) => i.pageId === waiting[0].id && i.code === 'guide-unbound'), 'quietly not visited yet');
  // On a way a case took, a visit still at its system's start is a warning to check it, never quiet.
  markGrounded(flow, routesOfFlow(flow), '2026-12-11');
  const trunk = pageOf(flow, confirmed[0]);
  trunk.fromSystem = trunk.url;
  assert.ok(byLevel(validateFlow(flow), 'warn').some((i) => i.pageId === trunk.id && i.code === 'guide-system'));
  confirmVisits(flow, [trunk.id]);
  // The mark goes with the flow file, and lapses when the page's address is set on the page itself.
  const back = importFlow(exportFlow(flow), { keepIds: true });
  assert.deepEqual(back.pages.filter((p) => addressFromSystem(p)).map((p) => p.id), waiting.map((p) => p.id));
  const one = pageOf(back, waiting[0].id);
  one.url = 'http://localhost:8787/demo/cm/arrears.html';
  assert.ok(!addressFromSystem(one) && pageGrounded(back, one));
});

test('every way through the demo procedure is taken by demo cases', () => {
  const ways = waysOf(draft(ARREARS));
  const cases = recoveryCases(buildData());
  assert.deepEqual(Object.keys(cases), RECOVERY_ROUTES);
  assert.equal(ways.length, RECOVERY_ROUTES.length);
  assert.ok(Object.values(cases).every((list) => list.length >= 2));
});

test('a flow grounded along one way runs the others by hand: its steps say so, from this computer or a library', () => {
  const flow = draft(ARREARS);
  for (const id of wayOf(flow, DEEPEST)) ground(flow, id);
  markGrounded(flow, routesOfFlow(flow), '2026-12-11');
  const stepsOf = (f) => compileFlow(f).files['steps.json'];
  const steps = stepsOf(flow);
  assert.deepEqual(validateSteps(steps, { ...fields, ...flow.fields }), [], 'a valid steps.json');
  const byId = Object.fromEntries(steps.steps.map((st) => [st.id, st]));
  // A page to clip no case has reached is a step to do by hand, with the values it would clip to type.
  assert.equal(byId['p-r18e'].role, 'guide');
  assert.equal(byId['p-r18e'].notVisited, true);
  assert.deepEqual(byId['p-r18e'].types, ['dhpRef']);
  // Grounded pages run as before.
  assert.ok(steps.steps.some((st) => st.role === 'input' && !st.notVisited));
  assert.equal(steps.steps.find((st) => st.role === 'input' && !st.notVisited).types, undefined);
  // It starts with no form made, and nothing not visited counts as unmade.
  assert.deepEqual([startable(flow).ok, startable(flow).unmade], [true, []]);
  // From a library: the flow file has only the procedure's id and version; the library gives the procedure back.
  const lib = { commit: 'c1', procedures: [{ id: ARREARS.id, version: ARREARS.version ?? '', doc: ARREARS }], flows: [{ path: 'flows/arrears.flow.json', doc: exportFlow(flow) }] };
  assert.equal(exportFlow(flow).procedure.doc, undefined);
  assert.deepEqual(exportFlow(flow).procedure.groundedPages, [...flow.procedure.groundedPages]);
  for (const f of [libraryFlow(lib, 'flows/arrears.flow.json'), copyLibraryFlow(lib, 'flows/arrears.flow.json')]) {
    assert.deepEqual(stepsOf(f).steps.map((st) => [st.id, st.role, !!st.notVisited]), steps.steps.map((st) => [st.id, st.role, !!st.notVisited]));
  }
  // Another version of the procedure in the library isn't used: the steps are as an older Power Loader has them.
  const other = { ...lib, procedures: [{ ...lib.procedures[0], version: 'other' }] };
  assert.equal(stepsOf(libraryFlow(other, 'flows/arrears.flow.json')).steps.some((st) => st.notVisited), false);
});
