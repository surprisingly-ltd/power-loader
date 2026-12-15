// Flows kept on this computer before every flow was one model (docs/plans/one-model.md, Phase 5): brought up to it
// once, at the background's start (lib/core.js upgradeFlows(), lib/flows.js upgradeFlow()). A flow drafted from a
// procedure with no joins (fixtures/flows/stored-tree-1.6.json, drafted and grounded route by route by the
// version before), a flow made by hand, and a flow with link patterns, before and after.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { FLOW_SCHEMA, addField, addLink, addPage, compileFlow, flowWay, newFlow, pageGrounded, routesOfFlow, setPattern, upgradeFlow, validateFlow } from '../../extension/lib/flows.js';
import { STEPS_SCHEMA, validateSteps } from '../../extension/lib/journey.js';

const root = new URL('../../', import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const stored = () => readJson('fixtures/flows/stored-tree-1.6.json');
const fields = readJson('demo/library/fields.json').fields;

let state;
globalThis.browser = {
  storage: { local: {
    get: async (keys) => structuredClone(Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in state).map((k) => [k, state[k]]))),
    set: async (patch) => { Object.assign(state, structuredClone(patch)); },
    remove: async (keys) => { for (const k of [keys].flat()) delete state[k]; },
  } },
  runtime: { id: 'x', getURL: (p) => p, onMessage: { addListener() {} } },
};
const { registerStorageWriter } = await import('../../extension/lib/storage.js');
registerStorageWriter();
const { migrateFlows, readFlows, upgradeFlows } = await import('../../extension/lib/core.js');
beforeEach(() => { state = { storageRevision: 1 }; });

// Every way through a flow by the answers that make it, from the flow drafted now: each question answered each way.
function waysOf(flow, answers = {}) {
  const w = flowWay(flow, (f) => answers[f]);
  const field = w.stopped?.go?.field;
  if (!field) return [answers];
  return (flow.fields[field].options || []).flatMap((o) => waysOf(flow, { ...answers, [field]: String(o) }));
}
const stepsOn = (flow, answers) => [...flowWay(flow, (f) => answers[f]).on].flatMap((id) => flow.pages.find((p) => p.id === id).procedure || []).sort();

test('a stored flow drafted from a procedure with no joins: flow 5, its routes’ dates its pages’, and the same way for every answer', () => {
  const flow = stored();
  assert.equal(flow.schema, 'powerloader-flow/1');
  assert.ok(flow.procedure.grounded.length && !flow.procedure.groundedPages);
  assert.equal(upgradeFlow(flow), true);
  assert.equal(flow.schema, FLOW_SCHEMA);
  assert.equal(flow.procedure.grounded, undefined);
  // A page grounded now is dated by the earliest route it was on: the trunk by the first, the deepest route's own
  // pages by the second; a page grounded on neither isn't dated.
  const on = new Map(flow.procedure.groundedPages.map((g) => [g.page, g.on]));
  assert.equal(on.get('p-r1'), '2026-12-02');
  assert.equal(on.get('p-r31'), '2026-12-09');
  assert.equal(on.has('p-r18e'), false);
  for (const p of flow.pages.filter((x) => !x.parent)) assert.equal(on.has(p.id), pageGrounded(flow, p) && on.has(p.id), p.id);
  assert.ok(routesOfFlow(flow).filter((r) => r.on).every((r) => r.grounded));
  assert.equal(upgradeFlow(flow), false, 'once');
  // Its pages run as they are: checked, compiled to steps 4, and for every answer the way reaches the same steps of
  // the procedure as the flow drafted now.
  assert.deepEqual(validateFlow(flow).filter((i) => i.level === 'error'), []);
  const steps = compileFlow(flow).files['steps.json'];
  assert.equal(steps.schema, STEPS_SCHEMA);
  assert.deepEqual(validateSteps(steps, { ...fields, ...flow.fields }), []);
  const now = draftFromProcedure(flow.procedure.doc, { fields, at: '2026-12-15T00:00:00.000Z' }).flow;
  const ways = waysOf(now);
  assert.equal(ways.length, 9);
  for (const answers of ways) assert.deepEqual(stepsOn(flow, answers), stepsOn(now, answers), JSON.stringify(answers));
});

test('a stored flow made by hand: only its schema changes; one with link patterns keeps them', () => {
  const hand = newFlow({ name: 'By hand' });
  hand.schema = 'powerloader-flow/1';
  const before = structuredClone(hand);
  assert.equal(upgradeFlow(hand), true);
  assert.deepEqual(hand, { ...before, schema: FLOW_SCHEMA });
  assert.equal(upgradeFlow(hand), false);

  const f = newFlow({ name: 'Patterns' });
  addField(f, { key: 'nino', label: 'NI number' });
  const g = addPage(f, 'guide');
  addLink(g, { label: 'Open', url: 'https://x.example/client-{nino|upper|re:niDigits}.html' });
  setPattern(f, 'niDigits', { match: '^[A-Z]{2}(\\d{6})[A-D]$', write: '$1', examples: [{ value: 'QQ123456C', out: '123456' }] });
  f.schema = 'powerloader-flow/4';
  const kept = structuredClone(f);
  assert.equal(upgradeFlow(f), true);
  assert.deepEqual(f, { ...kept, schema: FLOW_SCHEMA });
  assert.deepEqual(validateFlow(f).filter((i) => i.code.startsWith('pattern') || i.code.startsWith('link')), []);
  assert.deepEqual(compileFlow(f).files['steps.json'].patterns, f.patterns);
});

test('at the background’s start: flows moved to their own keys, then each brought up to date, once', async () => {
  const tree = stored();
  const hand = { ...newFlow({ name: 'By hand' }), schema: 'powerloader-flow/2' };
  state.flows = [tree, hand];
  await migrateFlows();
  assert.equal(await upgradeFlows(), 2);
  const [a, b] = await readFlows();
  assert.equal(a.schema, FLOW_SCHEMA);
  assert.equal(a.procedure.grounded, undefined);
  assert.ok(a.procedure.groundedPages.length);
  assert.equal(b.schema, FLOW_SCHEMA);
  assert.equal(await upgradeFlows(), 0, 'nothing the second time');
});
