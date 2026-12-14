// Stopping part way (docs/plans/graph-procedures.md, step 4): a flow made from a procedure stops at a page for now. A
// case that reaches it finishes there, carrying on with the procedure; the assistant grounds nothing past it; the stop
// goes with the flow file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { FLOW_SCHEMA_3, compileFlow, cutsOf, exportFlow, flowSchemaFor, importFlow, journeyOf, procedureLink, reachOf, removePage, setCut } from '../../extension/lib/flows.js';
import { CUT_TEXT, STEPS_SCHEMA, STEPS_SCHEMA_2, caseWay, isGraphSteps, nextStepAction, stepStatus, validateSteps } from '../../extension/lib/journey.js';
import { routeMark } from '../../extension/lib/assistant/flowfiles.js';

const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const drafted = (f) => draftFromProcedure(fixture(f), { at: '2026-01-01T00:00:00.000Z' }).flow;
const tree = () => draftFromProcedure(JSON.parse(readFileSync(new URL('../../demo/library/procedures/northshire-handbook/hardship-fund.json', import.meta.url), 'utf8')), { at: '2026-01-01T00:00:00.000Z' }).flow;
const blank = () => ({ ref: 'R1', clips: [], steps: {}, filled: {}, submitted: {}, manual: {}, resolved: {}, resolvedOn: {}, excluded: [], forms: [] });
const libOf = (flow) => { const st = compileFlow(flow).files['steps.json']; return { fields: flow.fields, profiles: [], forms: {}, fill: [], steps: st.steps, schema: st.schema }; };

test('a stop is kept on the flow with its date, taken away again, and only on a flow made from a procedure', () => {
  const flow = drafted('joins.json');
  const p = journeyOf(flow)[2];
  setCut(flow, p.id, true, '2026-12-14');
  assert.deepEqual(flow.procedure.cuts, [{ page: p.id, on: '2026-12-14' }]);
  assert.deepEqual([...cutsOf(flow)], [p.id]);
  setCut(flow, p.id, false);
  assert.equal(flow.procedure.cuts, undefined);
  const plain = { ...flow, procedure: undefined };
  assert.throws(() => setCut(plain, p.id, true), /made from a procedure/);
  // A page removed takes its stop with it.
  setCut(flow, p.id, true, '2026-12-14');
  removePage(flow, p.id);
  assert.equal(flow.procedure.cuts, undefined);
});

test('a stop compiles to cut: true, which needs steps version 2 and flow version 3, even in a tree', () => {
  const flow = tree();
  assert.equal(compileFlow(flow).files['steps.json'].schema, STEPS_SCHEMA);
  const p = journeyOf(flow)[1];
  setCut(flow, p.id, true, '2026-12-14');
  const steps = compileFlow(flow).files['steps.json'];
  assert.equal(steps.schema, STEPS_SCHEMA_2);
  assert.equal(steps.steps.find((s) => s.id === p.id).cut, true);
  assert.deepEqual(validateSteps(steps, flow.fields), []);
  assert.equal(flowSchemaFor(flow), FLOW_SCHEMA_3);
  // The format: cut only in version 2, and only true.
  assert.match(validateSteps({ schema: STEPS_SCHEMA, steps: [{ ...steps.steps[0], cut: true }] }, flow.fields).join(), /"cut" need/);
  assert.match(validateSteps({ schema: STEPS_SCHEMA_2, steps: [{ ...steps.steps[0], cut: 'yes' }] }, flow.fields).join(), /"cut" must be true/);
});

test('a case that reaches the stop finishes there: the steps after it are off its way', () => {
  const flow = tree();
  const order = journeyOf(flow);
  const stop = order[1];
  setCut(flow, stop.id, true, '2026-12-14');
  const lib = libOf(flow);
  assert.equal(isGraphSteps(lib), true);
  const c = blank();
  const way = caseWay(c, lib);
  assert.equal(way.on.has(stop.id), true);
  const at = lib.steps.findIndex((s) => s.id === stop.id);
  for (const s of lib.steps.slice(at + 1)) assert.equal(stepStatus(c, s, lib), 'skipped', s.id);
  // The steps before it done: the stop is open, its button finishes the case and says why.
  for (const s of lib.steps.slice(0, at)) c.steps[s.id] = { done: true, at: '2026-12-14T00:00:00.000Z' };
  const main = nextStepAction(c, lib, {});
  assert.equal(main.kind, 'finish');
  assert.equal(main.stepId, stop.id);
  assert.equal(main.text, CUT_TEXT);
});

test('the stop goes with the flow file, its page’s id mapped on import', () => {
  const flow = drafted('joins.json');
  const p = journeyOf(flow)[2];
  setCut(flow, p.id, true, '2026-12-14');
  assert.deepEqual(procedureLink({ ...flow.procedure, cuts: [...flow.procedure.cuts, { page: 3, on: '2026-12-14' }, { page: 'x', on: 'soon' }] }).cuts, [{ page: p.id, on: '2026-12-14' }]);
  const back = importFlow(JSON.parse(JSON.stringify(exportFlow(flow))));
  const same = journeyOf(back)[2];
  assert.deepEqual(back.procedure.cuts, [{ page: same.id, on: '2026-12-14' }]);
  // A file of an older version with a stop is refused, as one with jumps is.
  const old = JSON.parse(JSON.stringify(exportFlow(tree())));
  old.procedure.cuts = [{ page: old.pages[1].id, on: '2026-12-14' }];
  assert.throws(() => importFlow(old), /or a stop, which only powerloader-flow\/3 holds/);
});

test('the assistant grounds nothing past a stop, in a graph and in a tree', () => {
  const flow = drafted('joins.json');
  const order = journeyOf(flow);
  setCut(flow, order[0].id, true, '2026-12-14');
  const route = { answers: [] };
  assert.equal(routeMark(flow, order[0], { route }).mark, 'on');
  // Past the stop; a page no case reaches even without it (the fixture's s4) is simply another way.
  const free = reachOf(flow, { stops: false }).get(order[0].id);
  for (const p of order.slice(1)) assert.deepEqual(routeMark(flow, p, { route }), free.has(p.id) ? { mark: 'other', cut: true } : { mark: 'other' }, p.id);
  assert.ok(order.slice(1).filter((p) => free.has(p.id)).length >= 3);
  const t = tree();
  const tOrder = journeyOf(t);
  setCut(t, tOrder[1].id, true, '2026-12-14');
  assert.equal(routeMark(t, tOrder[1], { route }).mark, 'on');
  assert.deepEqual(routeMark(t, tOrder[2], { route }), { mark: 'other', cut: true });
});
