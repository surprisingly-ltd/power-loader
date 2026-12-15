// Worked out in the sidebar (docs/plans/worked-out-logic.md), in jsdom, on a flow made by hand: a decision worked
// out from the case's values shows its answer and why on the step it leads to, and the caseworker can change it; a
// worked-out value says what from; a wait shows the date to check again and keeps the case open; and the flow
// builder adds a wait and shows conditions in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { addPage, addWaitPage, isWaitPage, newFlow } from '../../extension/lib/flows.js';
import { markStep } from '../../extension/lib/journey.js';
import { addDays, todayIso } from '../../extension/lib/logic.js';
import { display } from '../../extension/lib/fields.js';
import { canonical } from '../../extension/lib/hash.js';
import { useBuiltInPolicy } from '../../extension/lib/policy.js';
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

// Arrears made by hand: the account, then advice when the arrears are £500 or less, else apply, wait 14 days, check.
const hf = newFlow({ name: 'Hardship' });
hf.fields = {
  arrears: { label: 'Arrears', type: 'money', manual: true },
  dob: { label: 'Date of birth', type: 'date', manual: true },
  age: { label: 'Age today', type: 'number', derive: { age: 'dob' } },
  over: { label: 'Are the arrears over £500?', type: 'choice', options: ['Yes, over £500', 'No, £500 or less'], derive: { choose: [{ option: 'Yes, over £500', when: { field: 'arrears', is: 'above', value: 500 } }, { option: 'No, £500 or less' }] } },
};
hf.pages = [];
const account = addPage(hf, 'guide');
Object.assign(account, { name: 'Account', url: `${B}cm/case-1001.html` });
const advice = addPage(hf, 'guide');
Object.assign(advice, { name: 'Advice', step: { text: 'Give money advice.', links: [], when: { field: 'over', is: 'equals', value: 'No, £500 or less' } } });
const apply = addPage(hf, 'guide');
Object.assign(apply, { name: 'Apply', step: { text: 'Apply to the fund.', links: [], when: { field: 'over', is: 'equals', value: 'Yes, over £500' } } });
const wait = addWaitPage(hf, { days: 14 });
wait.step = { text: 'Wait 14 days.', links: [], when: { field: 'over', is: 'equals', value: 'Yes, over £500' } };
const check = addPage(hf, 'guide');
Object.assign(check, { name: 'Check again', step: { text: 'Look at the account again.', links: [], when: { field: 'arrears', is: 'above', value: 2000 } } });
// A check that stops: over £9,000 the fund can't help, and its answer leads to no step.
hf.fields.limit = { label: 'Within the fund’s limit?', type: 'choice', options: ['Go on', 'Over £9,000: stop'], derive: { choose: [{ option: 'Over £9,000: stop', when: { field: 'arrears', is: 'above', value: 9000 } }, { option: 'Go on' }] } };
const close = addPage(hf, 'guide');
Object.assign(close, { name: 'Close', step: { text: 'Close the case.', links: [], when: { field: 'limit', is: 'equals', value: 'Go on' } } });
// A case starts from the forms its flow fills: one, made and tested.
hf.fields.note = { label: 'Note' };
const form = addPage(hf, 'output');
const profile = { id: 'cm/review', match: [`${B}rent-review.html*`], fields: { '#r-reason': 'CaseData.age' } };
Object.assign(form, { name: 'Review form', url: `${B}rent-review.html`, draft: { kind: 'fill', profile, picks: [{ key: 'age', box: '#r-reason' }], tested: { ok: true, fields: {}, leaks: [], snapshot: canonical(profile) } } });

const local = { settings: { welcomed: '2026-11-24T09:00:00.000Z', stepsView: 'text' }, flows: [hf] };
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
// The organisation's policy, as Firefox's managed storage gives it (lib/policy.js).
let managed = {};
const setPolicy = async (p) => { managed = p; useBuiltInPolicy(null); await browser.storage.local.set({ case: structuredClone(local.case) }); };
const runtime = events(), tabsUpdated = events(), tabsActivated = events();
globalThis.browser = {
  storage: { local: area(local, 'local'), session: area(session, 'session'), onChanged: changed, managed: { get: async () => managed } },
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
const flow = () => flowsOf(local).find((f) => f.id === hf.id);
const date = (iso) => display({ type: 'date' }, iso);

test('a decision worked out: its answer and why on the step it leads to; changed, it says so, and goes back', async () => {
  (await until(() => byKey(`start-flow-${hf.id}`), 'start card')).click();
  await until(() => local.case, 'case');
  const c = structuredClone(local.case);
  c.manual = { arrears: '1623.55', dob: '1983-07-19' };
  markStep(c, account.id, true);
  await browser.storage.local.set({ case: c });
  // Advice isn't needed; Apply is open, with the answer worked out and why.
  await until(() => byKey(`step-go-${apply.id}`)?.getAttribute('aria-current') === 'step', 'Apply open');
  const why = await until(() => byKey('step-worked-why-over'), 'the reason');
  assert.equal(why.textContent, 'Yes, over £500: Over £500 (from Arrears £1,623.55).');
  assert.match(text('step-worked-over'), /^Are the arrears over £500\? Worked out/);
  assert.equal(byKey('step-answer-over-Yes, over £500').getAttribute('aria-pressed'), 'true');
  assert.equal(byKey('step-decide'), null, 'nothing to ask');
  // Changed: the caseworker's, marked, with what was worked out.
  byKey('step-answer-over-No, £500 or less').click();
  await until(() => local.case.manual.over === 'No, £500 or less', 'changed');
  await until(() => byKey(`step-go-${advice.id}`)?.getAttribute('aria-current') === 'step', 'Advice open now');
  assert.match(text('step-worked-over'), /Changed/);
  assert.equal(text('step-worked-why-over'), 'You chose No, £500 or less. Worked out: Yes, over £500 (Over £500, from Arrears £1,623.55).');
  // Back to what was worked out: the caseworker's answer goes.
  byKey('step-answer-over-Yes, over £500').click();
  await until(() => !('over' in local.case.manual), 'back to worked out');
  await until(() => byKey(`step-go-${apply.id}`)?.getAttribute('aria-current') === 'step', 'Apply again');
});

test('a decision worked out that stops: its answer and why on the next step to do, to change', async () => {
  const c = structuredClone(local.case);
  c.manual = { ...c.manual, arrears: '9500' };
  await browser.storage.local.set({ case: c });
  const why = await until(() => byKey('step-worked-why-limit'), 'the stop, shown');
  assert.equal(why.textContent, 'Over £9,000: stop: Over £9,000 (from Arrears £9,500.00).');
  assert.equal(byKey(`step-go-${apply.id}`)?.getAttribute('aria-current'), 'step', 'on the next step to do');
  byKey('step-answer-limit-Go on').click();
  await until(() => local.case.manual.limit === 'Go on', 'changed');
  const back = structuredClone(local.case);
  back.manual = { ...back.manual, arrears: '1623.55' };
  delete back.manual.limit;
  await browser.storage.local.set({ case: back });
  await until(() => !byKey('step-worked-limit'), 'gone again');
});

test('a value worked out: in the case’s values, “Worked out”, with what from; changed, the way back to it', async () => {
  (await until(() => byKey('frow-age'), 'the age in the values')).click();
  const worked = await until(() => byKey('man-age-worked'), 'its detail');
  const age = String(Math.floor((Date.parse(todayIso()) - Date.parse('1983-07-19')) / (365.2425 * 864e5)));
  assert.equal(worked.textContent, `Worked out: ${age} (from Date of birth ${date('1983-07-19')})`);
  assert.match(byKey('frow-age').textContent, /worked out/);
  const c = structuredClone(local.case);
  c.manual.age = '50';
  await browser.storage.local.set({ case: c });
  await until(() => /changed/.test(byKey('frow-age')?.textContent || ''), 'marked changed');
  if (!byKey('man-age-back')) byKey('frow-age').click();
  (await until(() => byKey('man-age-back'), 'the way back')).click();
  await until(() => !('age' in local.case.manual), 'worked out again');
});

test('bookmarks off by the organisation: Wait until, the date to check again at the top, the case stays open; Carry on now goes on', async () => {
  await setPolicy({ workstation: { waitBookmarks: false } });
  const c = structuredClone(local.case);
  markStep(c, apply.id, true);
  await browser.storage.local.set({ case: c });
  await until(() => byKey(`step-go-${wait.id}`)?.getAttribute('aria-current') === 'step', 'the wait open');
  const due = addDays(todayIso(), 14);
  const go = await until(() => byKey('step-wait-go')?.textContent.startsWith('Wait until') && byKey('step-wait-go'), 'Wait until');
  assert.equal(go.textContent, `Wait until ${date(due)}`);
  assert.doesNotMatch(text('step-wait'), /then check again/, 'the step’s own words and the button say it');
  // This computer deletes an open case when Firefox closes, by default: said, before the date.
  assert.match(text('step-wait-kept'), /^This computer deletes the case when Firefox closes.*: keep the date in your own work list too\.$/);
  go.click();
  await until(() => local.case.steps?.[wait.id]?.waiting, 'waiting');
  assert.deepEqual(local.case.steps[wait.id].waiting.until, due);
  assert.ok(local.case.log.some((e) => e.activity === 'start_wait'), 'logged');
  await until(() => byKey('steps-waiting'), 'the date at the top');
  assert.equal(text('steps-waiting'), `Check again on ${date(due)}. This case is waiting.`);
  assert.equal(text('step-wait-until'), `Check again on ${date(due)}. Waiting 14 days since ${date(todayIso())}.`);
  assert.match(byKey(`step-go-${wait.id}`).parentElement.textContent, new RegExp(`Until ${date(due)}`));
  assert.ok(local.case, 'still the open case');
  // Carry on now: done, and the steps after it follow.
  assert.equal(text('step-done'), 'Carry on now');
  byKey('step-done').click();
  await until(() => local.case.steps?.[wait.id]?.done, 'carried on');
  await until(() => !byKey('steps-waiting'), 'no longer waiting');
});

test('a bookmark: Set aside deletes the case and keeps only the flow, the reference and the date; Resume starts it again after the wait', async () => {
  await setPolicy({});
  const c = structuredClone(local.case);
  delete c.steps[wait.id];
  c.ref = '';
  await browser.storage.local.set({ case: c });
  await until(() => byKey(`step-go-${wait.id}`)?.getAttribute('aria-current') === 'step', 'the wait open');
  const due = addDays(todayIso(), 14);
  const go = await until(() => byKey('step-wait-go')?.textContent.startsWith('Set aside') && byKey('step-wait-go'), 'Set aside until');
  assert.equal(go.textContent, `Set aside until ${date(due)}`);
  assert.match(text('step-wait-bookmark'), /^Set aside: this case is deleted, and a bookmark is kept under Waiting cases\. Resume it on the date, then clip its pages again\./);
  assert.match(text('step-wait-info'), /None of the case’s values/);
  assert.doesNotMatch(text('step-wait'), /then check again/);
  assert.equal(byKey('step-done'), null, 'no second way past it');
  // No reference: said, with a box to type it.
  assert.match(text('step-wait-no-ref'), /no reference/);
  const ref = byKey('choose-ref') || doc.getElementById('choose-ref');
  ref.value = 'HSG/2026/1015';
  ref.dispatchEvent(new window.Event('input', { bubbles: true }));
  byKey('choose-ref-use').click();
  await until(() => local.case.ref === 'HSG/2026/1015' && !byKey('step-wait-no-ref'), 'the reference');
  byKey('step-wait-go').click();
  await until(() => !local.case && local.bookmarks?.length === 1, 'set aside');
  const [b] = local.bookmarks;
  assert.match(b.flow.version, /^v-[0-9a-f]{8}$/, 'the flow’s version: a hash of its steps and fields');
  assert.ok(b.path.includes(wait.id) && Object.values(b.answers).every(Number.isInteger), 'the way to the wait: step ids and numbers only');
  assert.deepEqual({ ...b, id: '', made: '', flow: { ...b.flow, version: '' }, path: undefined, answers: undefined }, { id: '', made: '', flow: { id: hf.id, name: 'Hardship', version: '' }, ref: 'HSG/2026/1015', step: wait.id, stepName: wait.name, days: 14, until: due, done: [account.id, apply.id], names: { [account.id]: 'Account', [apply.id]: 'Apply' }, path: undefined, answers: undefined });
  assert.doesNotMatch(JSON.stringify(local.bookmarks), /1623|1983/, 'no value of the case');
  assert.equal(local.processLog.at(-1).outcome, 'waiting');
  // The start screen: what happened, and the waiting case.
  await until(() => byKey('waiting-receipt'), 'the receipt');
  assert.equal(text('waiting-receipt'), `Case set asideIts data was deleted from this browser. Its bookmark is under Waiting cases: check again on ${date(due)}.`);
  assert.match(text('waiting-cases'), /^Waiting cases · 1/);
  assert.equal(text(`bookmark-${b.id}`).startsWith(`HSG/2026/1015Hardship · check again on ${date(due)}`), true, text(`bookmark-${b.id}`));
  // Remove: the card says so, with Undo, which keeps it again.
  byKey(`bookmark-remove-${b.id}`).click();
  await until(() => byKey('bookmark-removed') && !local.bookmarks.length, 'removed');
  assert.match(text('bookmark-removed'), /^Removed: HSG\/2026\/1015, Hardship/);
  byKey('bookmark-undo').click();
  await until(() => local.bookmarks.length === 1 && byKey(`bookmark-${b.id}`) && !byKey('bookmark-removed'), 'kept again');
  // Resume: the case again, on that flow with that reference; the steps before the wait done, and the wait.
  byKey(`bookmark-resume-${b.id}`).click();
  await until(() => local.case?.steps?.[wait.id]?.done && !local.bookmarks.length, 'resumed');
  assert.equal(local.case.ref, 'HSG/2026/1015');
  assert.deepEqual(Object.keys(local.case.steps).sort(), [account.id, apply.id, wait.id].sort());
  assert.deepEqual(local.case.manual || {}, {}, 'its values are read again');
  assert.ok(local.case.log.some((e) => e.activity === 'resume_case'));
  assert.equal(byKey('steps-resumed-changed'), null, 'the same flow: nothing to say');
  // Resumed on a flow changed since: said plainly, with the steps done it no longer has, until OK.
  await browser.storage.local.set({ case: { ...structuredClone(local.case), resumed: { changed: true, gone: ['Check the arrears'] } } });
  await until(() => byKey('steps-resumed-changed'), 'the changed flow, said');
  assert.equal(text('steps-resumed-gone'), 'Done before, no longer in the flow: Check the arrears.');
  byKey('steps-resumed-ok').click();
  await until(() => !local.case.resumed && !byKey('steps-resumed-changed'), 'OK');
});

test('the flow builder: Add a step that waits opens it, its days saved; a comparison is shown in words', async () => {
  byKey('mode-build').click();
  (await until(() => byKey(`fl-open-${hf.id}`), 'the flow')).click();
  await until(() => byKey(`fl-page-${wait.id}`), 'its page in the list');
  assert.match(byKey(`fl-page-${wait.id}`).closest('.fcard').textContent, /Wait · 14 days, then check again/);
  // The worked-out fields say how.
  assert.equal(text('fl-f-age-derive'), 'Worked out: the age from Date of birth. The caseworker can change it.');
  const before = flow().pages.length;
  byKey('fl-add-wait').click();
  await until(() => flow().pages.length === before + 1 && byKey('fl-wait-card'), 'added and opened');
  const added = flow().pages.find((p) => isWaitPage(p) && p.id !== wait.id);
  const days = byKey('fl-wait-days');
  days.value = '42';
  days.dispatchEvent(new window.Event('change', { bubbles: true }));
  await until(() => flow().pages.find((p) => p.id === added.id).wait.days === 42, 'saved');
  // A comparison, in words, to remove.
  byKey('fl-page-done').click();
  (await until(() => byKey(`fl-page-${check.id}`), 'the check page')).click();
  const words = await until(() => byKey('fl-when-text-0'), 'the condition in words');
  assert.equal(words.textContent, 'Arrears over £2,000');
});
