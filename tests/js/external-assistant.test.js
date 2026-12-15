// External applications and the ✦ Assistant: a system marked an external application (markExternal) and back
// (markInBrowser), a flow drafted with one, open_page answered "It's an external application" and refused for one
// after, write_steps with a system's external: true, and an external step's fields reordered through its page file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { writeSteps } from '../../extension/lib/assistant/tools.js';
import { draftFromProcedure, externalWords, markExternal, markInBrowser } from '../../extension/lib/procedures.js';
import { externalKeys, newFlow, pageOf, validateFlow } from '../../extension/lib/flows.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, makeHost, PROMPT, RSR, call, draftOf, pageWrite, RSR_ROUTE } from './helpers/assistant.js';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const roles = (flow, ids) => ids.map((id) => pageOf(flow, id).role);
const CM = ['p-s9', 'p-s34', 'p-s36', 'p-s42'];

test('markExternal: a system’s pages not made yet become steps done there; markInBrowser turns them back', () => {
  const flow = draftOf();
  const before = structuredClone(flow.pages);
  const res = markExternal(flow, 'cm');
  assert.deepEqual(flow.external, ['cm']);
  assert.deepEqual(roles(flow, CM), ['scan', 'guide', 'external', 'guide'], 'read → screenshot, form → external application, visit → words');
  assert.deepEqual(res.pages.map((p) => [p.id, p.from, p.to]), [['p-s9', 'input', 'scan'], ['p-s34', 'guide', 'guide'], ['p-s36', 'output', 'external'], ['p-s42', 'guide', 'guide']]);
  const form = pageOf(flow, 'p-s36');
  assert.ok(externalKeys(form).length, 'the fill step’s values');
  assert.deepEqual(form.required, before.find((p) => p.id === 'p-s36').required.filter((k) => externalKeys(form).includes(k)));
  assert.equal(form.external.system, 'Case Manager', 'named as the procedure names it');
  assert.ok(!pageOf(flow, 'p-s34').url && !pageOf(flow, 'p-s34').match, 'words only');
  assert.match(externalWords(res), /\d/);
  assert.ok(!validateFlow(flow).some((i) => i.level === 'error'), JSON.stringify(validateFlow(flow).filter((i) => i.level === 'error')));
  // Twice is once.
  markExternal(flow, 'cm');
  assert.deepEqual(flow.external, ['cm']);
  assert.throws(() => markExternal(flow, 'nowhere'), /no such system/);
  // Back: each page as it was; one the person changed since stays, and is said.
  pageOf(flow, 'p-s42').name = 'Changed by the person';
  delete pageOf(flow, 'p-s42').fromExternal;
  const back = markInBrowser(flow, 'cm');
  assert.equal(flow.external, undefined);
  assert.deepEqual(roles(flow, ['p-s9', 'p-s36']), ['input', 'output']);
  const was = before.find((p) => p.id === 'p-s36');
  assert.deepEqual([pageOf(flow, 'p-s36').form, pageOf(flow, 'p-s36').required], [was.form, was.required], 'the form as it was');
  assert.deepEqual(back.kept, ['p-s42']);
});

test('a flow drafted with a system external: its steps are done there from the start, and the procedure keeps its systems as they are', () => {
  const { flow } = draftFromProcedure(RSR, { at: '2026-12-15T00:00:00.000Z', external: ['harbourHomes'] });
  assert.deepEqual(flow.external, ['harbourHomes']);
  assert.equal(pageOf(flow, 'p-s15').role, 'scan');
  assert.deepEqual(flow.procedure.doc.systems.find((s) => s.id === 'harbourHomes'), RSR.systems.find((s) => s.id === 'harbourHomes'));
  // A system the procedure doesn't have: a check, not a crash.
  flow.external.push('gone');
  assert.ok(validateFlow(flow).some((i) => i.code === 'external-system'));
});

const STEPS = {
  summary: 'Update the housing record',
  systems: [{ id: 'cw', name: 'CaseWorks', external: true }, { id: 'hh', name: 'Harbour Homes' }],
  values: [{ id: 'fullName', name: 'Full name' }, { id: 'rentArrears', name: 'Rent arrears', type: 'money' }],
  steps: [
    { id: 's1', kind: 'read', text: 'Read the name and arrears from the rent account.', system: 'hh', reads: ['fullName', 'rentArrears'] },
    { id: 's2', kind: 'fill', text: 'Enter them in the housing record.', system: 'cw', fills: ['fullName', 'rentArrears'] },
  ],
};

test('write_steps: a system with external: true is the flow’s, never the procedure’s; its fill becomes an external application step', () => {
  const flow = newFlow({ name: 'Housing record' });
  writeSteps(flow, STEPS);
  assert.deepEqual(flow.external, ['cw']);
  assert.deepEqual(flow.procedure.doc.systems, [{ id: 'cw', name: 'CaseWorks' }, { id: 'hh', name: 'Harbour Homes' }], 'the procedure’s systems stay { id, name }');
  assert.deepEqual(flow.pages.map((p) => p.role), ['input', 'external']);
  assert.deepEqual(externalKeys(flow.pages[1]), ['fullName', 'rentArrears']);
  // Written again without it: still external, as the person said.
  writeSteps(flow, { ...STEPS, systems: STEPS.systems.map(({ id, name }) => ({ id, name })) });
  assert.deepEqual(flow.external, ['cw']);
  // On a flow with pages made, a system said to be external now: its pages not made yet change.
  const made = newFlow({ name: 'Made' });
  writeSteps(made, { ...STEPS, systems: STEPS.systems.map(({ id, name }) => ({ id, name })) });
  made.pages[0].draft = { kind: 'page', profile: { fields: {} } };
  assert.match(writeSteps(made, STEPS), /`cw` is an external application: 1 of its pages not made yet is now done there/);
  assert.deepEqual(made.pages.map((p) => p.role), ['input', 'external']);
});

test('open_page answered “It’s an external application”: what changed is said to the model and the person, Undo-able; its pages are never opened after', async () => {
  const script = [
    { calls: [call('open_page', { page: 'p-s9', request: 'Open a case in Case management.' })] },
    { calls: [call('open_page', { page: 'p-s34', request: 'Open the case’s notes.' })] },
    { calls: [pageWrite('p-s36', { fields: ['ref'] })] },
    { text: 'Case management is an external application.' },
  ];
  const gw = scriptedGateway(script);
  const host = makeHost({ gateway: gw.fetch, answers: [{ external: true }], systems: {} });
  const session = createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT, route: RSR_ROUTE });
  const result = await session.start();
  assert.equal(result.ok, true, result.error);
  assert.equal(host.asked.length, 1, 'asked once');
  const told = (n) => JSON.stringify(gw.requests[n].body.messages.slice(-2));
  assert.match(told(1), /The person says `cm` is now an external application/);
  assert.match(told(1), /Screenshot to read/);
  assert.match(told(2), /is an external application, outside the browser: its pages can’t be opened/);
  assert.match(told(3), /fields is the order of/, 'only the order of its values');
  const flow = host.flowNow;
  assert.deepEqual(flow.external, ['cm']);
  assert.equal(pageOf(flow, 'p-s36').role, 'external');
  const change = host.events.find((e) => e.type === 'change' && e.external);
  assert.ok(change, 'the person is told, with the pages');
  assert.equal(change.external.system, 'Case Manager');
  assert.ok(change.external.pages.length >= 3);
  assert.ok(!host.events.some((e) => e.type === 'refused' && /external/.test(e.text || '')), 'the answer isn’t a refusal');
  assert.deepEqual(session.changes.map((c) => c.tool), ['open_page'], 'kept for Undo');
});

test('an external step’s fields reordered through its page file: only its own values, each once', async () => {
  const flow = draftOf();
  markExternal(flow, 'cm');
  const keys = externalKeys(pageOf(flow, 'p-s36'));
  const order = [...keys].reverse();
  const gw = scriptedGateway([{ calls: [pageWrite('p-s36', { fields: order })] }, { calls: [pageWrite('p-s9', { fields: ['ref'] })] }, { text: 'Done.' }]);
  const host = makeHost({ flow, gateway: gw.fetch });
  const session = createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT, route: RSR_ROUTE });
  assert.equal((await session.start()).ok, true);
  assert.deepEqual(externalKeys(pageOf(host.flowNow, 'p-s36')), order);
  assert.match(JSON.stringify(gw.requests[2].body.messages.slice(-2)), /isn’t a form in an external application/);
});
