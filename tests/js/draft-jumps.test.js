// Flows drafted from a procedure (docs/plans/graph-procedures.md, *Flows: jumps, not conditions*; one-model.md): pages
// that say where the case goes on to (go, next, end), powerloader-flow/5 and powerloader-steps/4, the checks on them,
// and moveStep() keeping every route as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { FLOW_SCHEMA, compileFlow, exportFlow, flowSchemaFor, importFlow, isJumpPage, journeyOf, moveStep, removePage, validateFlow } from '../../extension/lib/flows.js';
import { STEPS_SCHEMA, validateSteps } from '../../extension/lib/journey.js';

const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const drafted = (f) => draftFromProcedure(fixture(f), { at: '2026-01-01T00:00:00.000Z' }).flow;
const page = (flow, id) => flow.pages.find((p) => p.id === id);
const order = (flow) => journeyOf(flow).map((p) => p.id);
const errors = (flow) => validateFlow(flow).filter((i) => i.level === 'error' && i.code.startsWith('jump')).map((i) => i.text);
// Where the case goes from each page for each answer of a decision: page id → the next page id, or null at the end.
const ways = (flow, answers = {}) => {
  const ids = order(flow);
  return Object.fromEntries(ids.map((id, n) => {
    const p = page(flow, id);
    const by = p.go && Object.hasOwn(answers, p.go.field) ? p.go.to[answers[p.go.field]] : undefined;
    return [id, by ?? (p.end ? null : p.next ?? ids[n + 1] ?? null)];
  }));
};

test('every flow is powerloader-flow/5, its steps powerloader-steps/4: one drafted from a procedure with joins or without', () => {
  for (const f of ['joins-and-back.json', 'tree-as-graph.json']) {
    const flow = drafted(f);
    assert.ok(flow.pages.some(isJumpPage), `${f}: its pages say where the case goes on to`);
    assert.equal(flowSchemaFor(flow), FLOW_SCHEMA);
    assert.equal(exportFlow(flow).schema, FLOW_SCHEMA);
    const steps = compileFlow(flow).files['steps.json'];
    assert.equal(steps.schema, STEPS_SCHEMA);
    assert.deepEqual(validateSteps(steps, flow.fields), []);
  }
});

test('a flow’s jumps go through export and import, following new page ids; an older file is read as this version', () => {
  const flow = drafted('joins-and-back.json');
  const doc = exportFlow(flow);
  const back = importFlow(structuredClone(doc));
  const same = new Map(flow.pages.map((p, n) => [p.id, back.pages[n].id]));
  for (const [n, p] of flow.pages.entries()) {
    const q = back.pages[n];
    assert.equal(q.next, p.next === undefined ? undefined : same.get(p.next), `${p.id}'s next`);
    assert.equal(q.end, p.end);
    assert.deepEqual(q.go, p.go && { field: p.go.field, to: Object.fromEntries(Object.entries(p.go.to).map(([k, v]) => [k, same.get(v)])) });
  }
  assert.equal(importFlow({ ...structuredClone(doc), schema: 'powerloader-flow/2' }).schema, FLOW_SCHEMA);
});

test('validateFlow(): a jump goes to a later page the flow has, by an option of a choice field, and next or end, not both', () => {
  const flow = drafted('joins-and-back.json');
  assert.deepEqual(errors(flow), []);
  const c3 = page(flow, 'p-c3');
  c3.next = 'p-c1';
  assert.match(errors(flow).join('\n'), /goes on to Open the case next, which isn’t after it/);
  c3.next = 'p-gone';
  assert.match(errors(flow).join('\n'), /a step the flow doesn’t have next/);
  c3.next = 'p-c7';
  c3.end = true;
  assert.match(errors(flow).join('\n'), /goes on and ends the case: choose one/);
  delete c3.end;
  c3.go.to.Perhaps = 'p-c8';
  assert.match(errors(flow).join('\n'), /for the answer “Perhaps”, which .* doesn’t have/);
  delete c3.go.to.Perhaps;
  assert.deepEqual(errors(flow), []);
  // A page removed: the jumps to it are left to choose again.
  removePage(flow, 'p-c7');
  assert.equal(c3.next, '');
  assert.match(errors(flow).join('\n'), /choose the step next/);
});

test('moveStep() keeps every route of a graph flow: it refuses a move that would put a page before one that goes on to it', () => {
  const flow = drafted('joins.json');
  const before = order(flow);
  // s4 goes on to s5 by being before it: moving s5 up would change that, so it is refused.
  assert.throws(() => moveStep(flow, 'p-s5', -1), /goes on to Read the amount, so Read the amount has to stay after it/);
  assert.throws(() => moveStep(flow, 'p-s3', -1), /Open the case goes on to Ask for a signed form/);
  assert.deepEqual(order(flow), before, 'a refused move changes nothing');
  assert.equal(page(flow, 'p-s4').next, undefined, 'nor the pages');
});

test('moveStep() in a graph flow writes next where a page no longer has its way on after it, and drops one it no longer needs', () => {
  const flow = drafted('joins-and-back.json');
  const field = (sid) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === sid);
  const routes = [{}, { [field('c4')]: 'No' }, { [field('c4')]: 'No', [field('c5')]: 'Yes' }];
  const was = routes.map((a) => ways(flow, a));
  // c7 is after c6, which goes on to c8: c7 can go before it.
  assert.equal(moveStep(flow, 'p-c7', -1), true);
  assert.deepEqual(order(flow).slice(-3), ['p-c7', 'p-c6', 'p-c8']);
  assert.equal(page(flow, 'p-c7').next, 'p-c8', 'c7 still goes on to c8');
  routes.forEach((a, n) => assert.deepEqual(ways(flow, a), was[n], `the route ${JSON.stringify(a)} is as it was`));
  // And back: c7's next is the page after it again, so it goes.
  assert.equal(moveStep(flow, 'p-c7', 1), true);
  assert.equal(page(flow, 'p-c7').next, undefined);
  routes.forEach((a, n) => assert.deepEqual(ways(flow, a), was[n]));
});

test('moveStep() in a flow with no jumps: any two pages swap, as the way through it is just their order', () => {
  const flow = drafted('tree-as-graph.json');
  for (const p of flow.pages) { delete p.go; delete p.next; delete p.end; }
  const before = order(flow);
  const k = before.at(-2);
  assert.equal(moveStep(flow, k, 1), true);
  assert.equal(moveStep(flow, k, -1), true);
  assert.deepEqual(order(flow), before);
  assert.equal(moveStep(flow, before[1], -1), true);
  assert.deepEqual(order(flow), [before[1], before[0], ...before.slice(2)]);
  assert.ok(flow.pages.every((p) => p.next === undefined && p.end === undefined));
});

test('steps.json: go, next and end, each to a later step, go by a field’s options', () => {
  const fields = { q: { label: 'Q', type: 'choice', options: ['Yes', 'No'] } };
  const step = (id, extra = {}) => ({ id, name: id, role: 'guide', text: '', links: [], ...extra });
  const doc = (schema, ...steps) => ({ schema, steps });
  assert.deepEqual(validateSteps(doc(STEPS_SCHEMA, step('a', { go: { field: 'q', to: { No: 'c' } } }), step('b', { end: true }), step('c', { next: 'd' }), step('d')), fields), []);
  assert.match(validateSteps(doc('powerloader-steps/2', step('a', { next: 'b' }), step('b')), fields).join('\n'), /steps\.json must be \{ schema: "powerloader-steps\/4"/, 'an older version isn’t read');
  assert.match(validateSteps(doc(STEPS_SCHEMA, step('a'), step('b', { next: 'a' })), fields).join('\n'), /"next" must be the id of a step after it/);
  assert.match(validateSteps(doc(STEPS_SCHEMA, step('a', { go: { field: 'q', to: { Maybe: 'b' } } }), step('b')), fields).join('\n'), /"Maybe", which isn’t one of q’s options/);
  assert.match(validateSteps(doc(STEPS_SCHEMA, step('a', { next: 'b', end: true }), step('b')), fields).join('\n'), /"next" or "end", not both/);
  assert.match(validateSteps(doc(STEPS_SCHEMA, step('a', { end: 'yes' })), fields).join('\n'), /"end" must be true/);
});

test('compiling: each step keeps where it goes on to', () => {
  // A step whose page isn't compiled is passed over to the next one that is (compileSteps()); a drafted flow's pages
  // are all on routes no case has taken, so all compile: that is tested with grounding (step 4 of the plan).
  const flow = drafted('joins-and-back.json');
  const steps = compileFlow(flow).files['steps.json'].steps;
  const by = Object.fromEntries(steps.map((s) => [s.id, s]));
  assert.deepEqual(steps.map((s) => s.id), order(flow));
  assert.equal(by['p-c6'].next, 'p-c8');
  assert.equal(by['p-c8'].end, true);
  assert.deepEqual(by['p-c3'].go, page(flow, 'p-c3').go);
  assert.equal(by['p-back-c5-1'].next, 'p-c7', 'a Go back step carries on to where its decision does');
});
