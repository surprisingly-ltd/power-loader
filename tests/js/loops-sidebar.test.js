// Going back to an earlier step in the sidebar (docs/plans/procedure-loops.md), in jsdom, on a flow made by hand: the
// Case tab's Go back card starts a round and the steps from the target open again; after the most rounds it is
// Carry on; and the flow builder adds a step that goes back and chooses where to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { BACK_NAME, addBackPage, addPage, isBackPage, journeyOf, newFlow } from '../../extension/lib/flows.js';
import { MAX_ROUNDS, markStep } from '../../extension/lib/journey.js';
import { canonical } from '../../extension/lib/hash.js';
import { flowsOf } from './helpers/stored-flows.js';

const B = 'http://localhost:8787/demo/';
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const dom = new JSDOM(read('extension/sidebar/sidebar.html'), { url: 'https://extension.invalid/sidebar/sidebar.html', pretendToBeVisual: true });
const { window } = dom;
const doc = window.document;
Object.assign(globalThis, { window, document: doc, DOMParser: window.DOMParser, Node: window.Node });
globalThis.CSS = window.CSS?.escape ? window.CSS : { escape: (s) => String(s).replace(/[^\w-]/g, (ch) => `\\${ch}`) };
const events = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {} });
const changed = events();

// A chase made by hand: open the account, remind them, and if they haven't paid go back to the account.
const chase = newFlow({ name: 'Chase' });
chase.fields = { paid: { label: 'Have they paid?', type: 'choice', options: ['Yes', 'No'], manual: true } };
chase.pages = [];
const account = addPage(chase, 'guide');
Object.assign(account, { name: 'Account', url: `${B}cm/case-1001.html` });
const remind = addPage(chase, 'guide');
Object.assign(remind, { name: 'Remind', step: { text: 'Email them a reminder.', links: [] } });
const back = addBackPage(chase, { after: remind.id, to: account.id });
back.step = { text: '', links: [], when: { field: 'paid', is: 'equals', value: 'No' } };
const close = addPage(chase, 'guide');
Object.assign(close, { name: 'Close', step: { text: 'Close the case.', links: [], when: { field: 'paid', is: 'equals', value: 'Yes' } } });
// A case starts from the forms its flow fills: one, made and tested.
chase.fields.note = { label: 'Note' };
const form = addPage(chase, 'output');
const profile = { id: 'cm/review', match: [`${B}rent-review.html*`], fields: { '#r-reason': 'CaseData.note' } };
Object.assign(form, { name: 'Review form', url: `${B}rent-review.html`, draft: { kind: 'fill', profile, picks: [{ key: 'note', box: '#r-reason' }], tested: { ok: true, fields: {}, leaks: [], snapshot: canonical(profile) } } });

const local = { settings: { welcomed: '2026-11-24T09:00:00.000Z', stepsView: 'text' }, flows: [chase] };
const session = {};
const area = (data, name) => ({
  get: async (keys) => structuredClone(Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in data).map((k) => [k, data[k]]))),
  set: async (patch) => {
    const changes = Object.fromEntries(Object.keys(patch).map((k) => [k, { oldValue: data[k], newValue: structuredClone(patch[k]) }]));
    Object.assign(data, structuredClone(patch));
    queueMicrotask(() => changed.listeners.forEach((fn) => fn(changes, name)));
  },
  remove: async (keys) => { for (const k of [keys].flat()) delete data[k]; },
  clear: async () => { for (const k of Object.keys(data)) delete data[k]; },
});
let page = { id: 1, windowId: 1, active: true, url: `${B}index.html`, title: 'Demo' };
const runtime = events(), tabsUpdated = events(), tabsActivated = events();
globalThis.browser = {
  storage: { local: area(local, 'local'), session: area(session, 'session'), onChanged: changed },
  runtime: {
    id: 'extension', getURL: (p) => p, getManifest: () => ({ version: 'test' }), onMessage: runtime,
    sendMessage: async (msg) => { const out = await Promise.all(runtime.listeners.map((fn) => fn(msg, { id: 'extension' }))); return out.find((x) => x !== undefined); },
  },
  windows: { getCurrent: async () => ({ id: 1 }) },
  permissions: { contains: async () => true, request: async () => true, onAdded: events() },
  scripting: { executeScript: async () => [] },
  tabs: {
    query: async () => [page], get: async () => page, onUpdated: tabsUpdated, onActivated: tabsActivated,
    update: async (id, { url }) => { page = { ...page, url }; },
    sendMessage: async (id, msg) => (msg.type === 'powerloader:ping' ? true : msg.type === 'powerloader:applies' ? msg.profiles.map(() => false) : null),
  },
};
globalThis.fetch = async (url) => new Response(read(`extension/${url}`));
globalThis.Worker = class { postMessage() {} terminate() {} };
registerStorageWriter();
await import('../../extension/sidebar/sidebar.js');

const tick = () => new Promise((r) => setTimeout(r, 5));
const until = async (fn, what = 'UI') => { for (let i = 0; i < 300; i++) { const v = fn(); if (v) return v; await tick(); } throw new Error(`${what} did not settle: ${doc.body.textContent.slice(0, 900)}`); };
const byKey = (k) => doc.querySelector(`[data-key="${k}"]`);
const text = (k) => byKey(k)?.textContent || '';
const flow = () => flowsOf(local).find((f) => f.id === chase.id);
// The case with the steps before the back step done, and its answer No.
const unpaid = async (c = structuredClone(local.case)) => {
  for (const id of [account.id, remind.id]) markStep(c, id, true);
  await browser.storage.local.set({ case: c });
};

test('the Case tab: a step that goes back asks its question, then Go back starts a round and the steps open again', async () => {
  (await until(() => byKey(`start-flow-${chase.id}`), 'start card')).click();
  await until(() => local.case, 'case');
  await unpaid();
  // Not answered yet: the question is asked at the step, and there is no Go back.
  await until(() => byKey('step-decide'), 'the question asked');
  assert.equal(byKey('step-back-go'), null);
  byKey('step-answer-paid-No').click();
  const go = await until(() => byKey('step-back-go'), 'Go back');
  assert.equal(go.textContent, 'Go back to Account ↺');
  assert.equal(byKey(`step-go-${back.id}`).getAttribute('aria-current'), 'step');
  assert.match(text('step-back'), /The 2 steps from Account open again\. What they gave this case is kept as round 1\./);
  go.click();
  await until(() => local.case.rounds?.length === 1, 'a round');
  const [round] = local.case.rounds;
  assert.deepEqual([round.n, round.from, round.to], [2, back.id, account.id]);
  assert.deepEqual(round.manual, { paid: 'No' }, 'the answer is asked again next round');
  assert.equal(local.case.manual.paid, undefined);
  assert.deepEqual(Object.keys(local.case.steps || {}), [], 'the steps from Account are open again');
  assert.ok(local.case.log.some((e) => e.activity === 'go_back'), 'logged');
  await until(() => / · round 2$/.test(text('steps-count')), 'the round in the count');
  await until(() => byKey(`step-go-${account.id}`)?.getAttribute('aria-current') === 'step', 'Account open');
});

test('after the most rounds, a step that goes back says so, and Carry on goes past it', async () => {
  const c = structuredClone(local.case);
  c.rounds = Array.from({ length: MAX_ROUNDS }, (_, i) => ({ n: i + 2, at: '2026-12-11T00:00:00.000Z', from: back.id, to: account.id, steps: [], clips: [], manual: {}, filled: {}, submitted: {}, marks: {} }));
  c.manual = { ...c.manual, paid: 'No' };
  await unpaid(c);
  await until(() => byKey('step-back-most'), 'the most');
  assert.equal(text('step-back-most'), `Gone back ${MAX_ROUNDS} times, the most a step can: carry on.`);
  assert.equal(byKey('step-back-go'), null);
  assert.equal(byKey('step-done'), null, 'Carry on is the one way past it');
  byKey('step-carry-on').click();
  await until(() => local.case.steps?.[back.id]?.done, 'marked done');
  assert.equal(local.case.rounds.length, MAX_ROUNDS, 'no round more');
});

test('the flow builder: Add a step that goes back opens it; it goes back to a step chosen from those before it', async () => {
  byKey('mode-build').click();
  (await until(() => byKey(`fl-open-${chase.id}`), 'the flow')).click();
  // The step that goes back, drafted by hand, is listed with where it goes.
  await until(() => byKey(`fl-page-${back.id}`), 'its page in the list');
  assert.match(byKey(`fl-page-${back.id}`).closest('.fcard, li, div').textContent, /Go back · to Account/);
  const before = flow().pages.length;
  byKey('fl-add-back').click();
  await until(() => flow().pages.length === before + 1 && byKey('fl-back-card'), 'added and opened');
  const added = flow().pages.find((p) => isBackPage(p) && p.id !== back.id);
  assert.equal(added.name, BACK_NAME);
  assert.equal(journeyOf(flow()).at(-1).id, added.id, 'added last');
  const select = byKey('fl-back-to');
  assert.deepEqual([...select.options].map((o) => o.textContent), ['Choose a step…', '1. Account', '2. Remind', `3. ${BACK_NAME}`, '4. Close', '5. Review form']);
  assert.match(doc.body.textContent, /choose the step to go back to/);
  select.value = remind.id;
  select.dispatchEvent(new window.Event('change', { bubbles: true }));
  await until(() => flow().pages.find((p) => p.id === added.id).back.to === remind.id, 'saved');
  await until(() => !/choose the step to go back to/.test(doc.body.textContent), 'the check gone');
  assert.doesNotMatch(doc.body.textContent, /This page is made and tested/, 'nothing to make');
});
