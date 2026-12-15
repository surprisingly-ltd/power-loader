// Waiting cases as bookmarks (lib/bookmarks.js; docs/plans/worked-out-logic.md, "Resume from a bookmark"): what a
// bookmark keeps (the flow, the case reference, the step, the date; no value of the case), the order they are listed
// in, how long they are kept, the organisation's switch, and the steps a case started again from one has done.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { registerStorageWriter, KEYS } from '../../extension/lib/storage.js';
import { BOOKMARK_KEEP_DAYS, GATHERS, addBookmark, bookmarksOfFlow, flowVersion, removeFlowBookmarks, bookmarkOf, restoreBookmark, bookmarksOn, isDue, keptBookmarks, keptUntil, pruneBookmarks, removeBookmark, resumeSteps, sortBookmarks } from '../../extension/lib/bookmarks.js';
import { POLICY_DEFAULTS, resolvePolicy } from '../../extension/lib/policy.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { compileFlow } from '../../extension/lib/flows.js';
import { markSubmitted, setManual } from '../../extension/lib/case.js';
import { goBack } from '../../extension/lib/journey.js';

let state;
globalThis.browser = {
  storage: { local: {
    get: async (k) => structuredClone(Object.fromEntries([k].flat().filter((x) => x in state).map((x) => [x, state[x]]))),
    set: async (p) => Object.assign(state, structuredClone(p)),
  } },
  runtime: { id: 'x', onMessage: { addListener() {} } },
};
registerStorageWriter();
beforeEach(() => { state = {}; });

const HARDSHIP = JSON.parse(readFileSync(new URL('../../demo/library/procedures/northshire-handbook/hardship-fund.json', import.meta.url), 'utf8'));
const { flow } = draftFromProcedure(HARDSHIP, { at: '2026-12-12T00:00:00.000Z' });
const files = compileFlow(flow).files;
const lib = { fields: files['fields.json'].fields, steps: files['steps.json'].steps, forms: {}, profiles: [] };
const wait = lib.steps.find((s) => s.wait);
const before = lib.steps.slice(0, lib.steps.indexOf(wait));

const aCase = () => {
  const c = { id: 'case-1', ref: 'HSG/2026/1015', clips: [], manual: {}, excluded: [], decisions: {}, steps: {}, forms: [], library: { commit: 'flow-x', flow: { id: flow.id, name: flow.name } } };
  for (const s of before) c.steps[s.id] = { done: true, at: '2026-12-12T09:00:00.000Z' };
  setManual(c, 'arrears', '1623.55');
  setManual(c, 'dob', '1983-07-19');
  // The answers that take the case's way to the wait: worked out from these, or given.
  setManual(c, 'employmentStatus', 'Not working');
  setManual(c, 'isThereAnyoneElseInTheHouseholdYouHavenT', 'No');
  setManual(c, 'theHouseholdSWeeklyIncomeEveryoneAddedUp', 'Under £700');
  setManual(c, 'hasHarbourHomesServedANoticeOfSeekingPos', 'Yes');
  return c;
};

test('a bookmark keeps the flow, the case reference, the step, its days and the date, and the steps done by id: no value', () => {
  const { path, answers, ...b } = bookmarkOf(aCase(), lib, wait, '2026-12-12', 'b-1');
  // Every flow keeps the way to here, by step ids, and its decisions' answers by number.
  assert.ok(path.includes(wait.id) && path.every((id) => lib.steps.some((s) => s.id === id)));
  assert.ok(Object.values(answers).every(Number.isInteger));
  assert.deepEqual(b, {
    id: 'b-1', flow: { id: flow.id, name: 'Hardship fund award', version: flowVersion(lib) }, ref: 'HSG/2026/1015', step: wait.id, stepName: wait.name, days: 14,
    until: '2026-12-26', made: '2026-12-12', done: before.map((s) => s.id), names: Object.fromEntries(before.map((s) => [s.id, s.name])),
  });
  assert.doesNotMatch(JSON.stringify(b), /1623|1983/, 'none of the case’s values');
  // A library's flow is kept by its path, to start it the same way.
  const fromLib = aCase();
  fromLib.library.flow.fromLibrary = { commit: 'abc', path: 'flows/hardship.flow.json' };
  assert.equal(bookmarkOf(fromLib, lib, wait, '2026-12-12').flow.path, 'flows/hardship.flow.json');
  assert.ok(KEYS.includes('bookmarks'));
});

test('listed due ones first, each by its date; kept until 30 days after its date', () => {
  const b = (id, until, made = '2026-12-01') => ({ id, flow: { id: 'f', name: 'F' }, ref: id, step: 's', until, made, done: [] });
  const list = [b('later', '2027-01-20'), b('due2', '2026-12-10'), b('soon', '2026-12-20'), b('due1', '2026-12-01')];
  assert.deepEqual(sortBookmarks(list, '2026-12-12').map((x) => x.id), ['due1', 'due2', 'soon', 'later']);
  assert.equal(isDue(b('x', '2026-12-12'), '2026-12-12'), true, 'due on its date');
  assert.equal(BOOKMARK_KEEP_DAYS, 30);
  assert.equal(keptUntil(b('x', '2026-12-01')), '2026-12-31');
  assert.deepEqual(keptBookmarks([b('old', '2026-11-11'), b('kept', '2026-11-12'), { id: 'junk' }], '2026-12-12').map((x) => x.id), ['kept']);
});

test('stored: one for the same flow and reference takes the place of the one before; removed; pruned; off, all go', async () => {
  const one = bookmarkOf(aCase(), lib, wait, '2026-12-12', 'b-1');
  assert.deepEqual(await addBookmark(one), { bookmark: one, replaced: null });
  const again = await addBookmark({ ...one, id: 'b-2' });
  assert.equal(again.replaced.id, 'b-1', 'says which it replaced');
  await addBookmark({ ...one, id: 'b-3', ref: 'HSG/2026/1017' });
  assert.deepEqual(state.bookmarks.map((x) => x.id), ['b-2', 'b-3']);
  await removeBookmark('b-2');
  assert.deepEqual(state.bookmarks.map((x) => x.id), ['b-3']);
  // Undo: put back, once.
  assert.equal(await restoreBookmark({ ...one, id: 'b-2' }), true);
  assert.equal(await restoreBookmark({ ...one, id: 'b-2' }), false);
  await removeBookmark('b-2');
  state.bookmarks.push({ ...one, id: 'b-old', ref: 'HSG/2026/1001', until: '2026-01-01' });
  const on = resolvePolicy({}, {});
  assert.equal(bookmarksOn(on), true, 'on by default');
  assert.equal(POLICY_DEFAULTS.workstation.waitBookmarks, true);
  assert.deepEqual((await pruneBookmarks(on, '2026-12-12')).map((x) => x.id), ['b-3']);
  assert.deepEqual(state.bookmarks.map((x) => x.id), ['b-3']);
  const off = resolvePolicy({}, { workstation: { waitBookmarks: false } });
  assert.equal(bookmarksOn(off), false);
  assert.ok(off.locked.has('workstation.waitBookmarks'));
  assert.deepEqual(await pruneBookmarks(off, '2026-12-12'), []);
  assert.deepEqual(state.bookmarks, []);
});

test('a case started again from its bookmark: the steps before the wait done, its pages to clip not, the wait done', () => {
  const steps = { steps: [{ id: 'p1', role: 'guide' }, { id: 'p2', role: 'input' }, { id: 'p3', role: 'output' }, { id: 'pw', role: 'guide', wait: { days: 14 } }, { id: 'p4', role: 'input' }] };
  const c0 = { ref: 'R', clips: [], steps: { p1: { done: true }, p2: { done: true }, p3: { done: true } }, library: { flow: { id: 'f', name: 'F' } } };
  const b = bookmarkOf(c0, steps, steps.steps[3], '2026-12-12');
  assert.deepEqual(b.done, ['p1', 'p2', 'p3']);
  const c = { steps: {} };
  assert.equal(resumeSteps(c, steps, b, '2026-12-26T09:00:00.000Z'), 3);
  assert.deepEqual(Object.keys(c.steps).sort(), ['p1', 'p3', 'pw'], 'the page to clip is clipped again; the form filled stays done');
  assert.deepEqual(c.steps.pw, { done: true, at: '2026-12-26T09:00:00.000Z' });
  // A step the flow no longer has is left out.
  const gone = { steps: {} };
  resumeSteps(gone, steps, { ...b, done: ['p-nothing'], step: 'p-gone' });
  assert.deepEqual(gone.steps, {});
});

// The flow of the review's round 2: fill and submit a form, fetch a page, wait, then more.
const formFlow = { steps: [
  { id: 'p1', role: 'guide', name: 'Open the case' },
  { id: 'p2', role: 'input', name: 'Clip the account', profileId: 'acc' },
  { id: 'p3', role: 'fetch', name: 'Fetch the notes', fetch: { requests: [{ profileId: 'notes' }] } },
  { id: 'p4', role: 'output', name: 'Fill in the claim', formId: 'f1' },
  { id: 'p5', role: 'scan', name: 'Read the letter', scan: {} },
  { id: 'pw', role: 'guide', name: 'Wait 14 days', wait: { days: 14 } },
  { id: 'p6', role: 'output', name: 'Fill in the review', formId: 'f2' },
  { id: 'p7', role: 'guide', name: 'Paid?', back: { to: 'pw' } },
] };

test('done as the case shows it: a form submitted is done, so it isn’t offered again; all that gathers values is gathered again', () => {
  const c = { ref: 'R', clips: [{ id: 'c1', profile: { id: 'acc' } }, { id: 'c2', profile: { id: 'notes' } }], manual: {}, excluded: [], decisions: {}, steps: { p1: { done: true }, p5: { done: true } }, forms: [{ id: 'f1' }], submitted: {}, filled: {}, library: { commit: 'flow-a-1', flow: { id: 'f', name: 'F' } } };
  markSubmitted(c, 'f1', { how: 'observed', at: '2026-12-12T10:00:00.000Z' });
  const b = bookmarkOf(c, formFlow, formFlow.steps[5], '2026-12-12');
  assert.deepEqual(b.done, ['p1', 'p2', 'p3', 'p4', 'p5'], 'the clip, the fetch and the form are done without a mark');
  assert.deepEqual([...GATHERS], ['input', 'fetch', 'scan']);
  assert.deepEqual(b.submitted, { f1: 'observed' }, 'the form’s id and how it was known: no reference, no value');
  const resumed = { steps: {}, submitted: {}, library: { commit: 'flow-a-1' } };
  resumeSteps(resumed, formFlow, b, '2026-12-26T09:00:00.000Z');
  assert.deepEqual(Object.keys(resumed.steps).sort(), ['p1', 'p4', 'pw'], 'the form stays done; the clip, fetch and scan are done again');
  assert.deepEqual(resumed.submitted, { f1: { at: '2026-12-26T09:00:00.000Z', how: 'observed' } }, 'still submitted, so Finish and the close warning don’t count it');
  assert.equal(resumed.resumed, undefined, 'the same flow: nothing to say');
});

test('the rounds go with the bookmark as numbers, so the most rounds still holds; a changed flow is said, with the steps gone', () => {
  const c = { ref: 'R', clips: [], manual: {}, excluded: [], decisions: {}, steps: {}, forms: [], submitted: {}, filled: {}, library: { commit: 'flow-a-1', flow: { id: 'f', name: 'F' } } };
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'pw', 'p6']) c.steps[id] = { done: true };
  goBack(c, formFlow, 'p7');
  goBack(c, formFlow, 'p7');
  const b = bookmarkOf(c, formFlow, formFlow.steps[5], '2026-12-12');
  assert.deepEqual(b.rounds, { p7: { to: 'pw', n: 2 } });
  assert.doesNotMatch(JSON.stringify(b.rounds), /clips|manual/);
  const resumed = { steps: {}, library: { commit: 'flow-a-1' } };
  resumeSteps(resumed, formFlow, b);
  assert.equal(resumed.rounds.length, 2);
  assert.deepEqual(resumed.rounds.map((r) => [r.n, r.from, r.to]), [[2, 'p7', 'pw'], [3, 'p7', 'pw']]);
  // A new commit that changes only the library's privacy patterns or site rules isn't a change to the flow.
  const privacy = { steps: {}, library: { commit: 'abc-new' } };
  resumeSteps(privacy, structuredClone(formFlow), b);
  assert.equal(privacy.resumed, undefined);
  // A step changed: said.
  const edited = { steps: {} };
  resumeSteps(edited, { steps: formFlow.steps.map((s) => (s.id === 'p6' ? { ...s, name: 'Fill in the review form' } : s)) }, b);
  assert.deepEqual(edited.resumed, { changed: true, gone: [] });
  // The flow changed since: said, with the steps done it no longer has, by name.
  const changed = { steps: {}, library: { commit: 'flow-a-2' } };
  const fewer = { steps: formFlow.steps.filter((s) => s.id !== 'p1') };
  resumeSteps(changed, fewer, b);
  assert.deepEqual(changed.resumed, { changed: true, gone: ['Open the case'] });
});

test('a flow deleted takes its bookmarks with it; a library flow’s, kept by its path, stay', async () => {
  const mk = (id, flowId, path) => ({ id, flow: { id: flowId, name: 'F', ...(path ? { path } : {}) }, ref: id, step: 's', until: '2026-12-20', made: '2026-12-06', done: [] });
  state.bookmarks = [mk('a', 'f-1'), mk('b', 'f-1', 'flows/f.flow.json'), mk('c', 'f-2'), mk('d', 'f-1')];
  assert.deepEqual(bookmarksOfFlow(state.bookmarks, 'f-1').map((b) => b.id), ['a', 'd']);
  assert.equal(await removeFlowBookmarks('f-1'), 2);
  assert.deepEqual(state.bookmarks.map((b) => b.id), ['b', 'c']);
  assert.equal(await removeFlowBookmarks('f-9'), 0);
});
