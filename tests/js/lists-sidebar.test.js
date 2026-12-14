// The Case tab's table of a list's rows (docs/plans/lists.md), in jsdom: the demo's Hardship fund award, drafted, with a
// row for each person in the household; added, changed and removed by the caseworker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { demoLibrary } from './helpers/library.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { addRow } from '../../extension/lib/lists.js';
import { editPicks, newFillDraft } from '../../extension/lib/drafts.js';
import { flowsOf } from './helpers/stored-flows.js';

const lib = demoLibrary();
const B = 'http://localhost:8787/demo/';
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const dom = new JSDOM(read('extension/sidebar/sidebar.html'), { url: 'https://extension.invalid/sidebar/sidebar.html', pretendToBeVisual: true });
const { window } = dom;
const doc = window.document;
Object.assign(globalThis, { window, document: doc, DOMParser: window.DOMParser, Node: window.Node });
globalThis.CSS = window.CSS?.escape ? window.CSS : { escape: (s) => String(s).replace(/[^\w-]/g, (ch) => `\\${ch}`) };
const events = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {} });
const changed = events();
const E = globalThis.PowerLoaderExtract;
const pageDoc = (url) => new JSDOM(read(`demo/${url.split('/demo/')[1].split(/[?#]/)[0]}`), { url }).window.document;
// The demo's Hardship fund award, drafted: its people's names and incomes are a list (each: householdMember).
const HARDSHIP = JSON.parse(read('demo/library/procedures/northshire-handbook/hardship-fund.json'));
const hardship = draftFromProcedure(HARDSHIP, lib).flow;
hardship.name = 'Hardship fund';
// Its application form made: the people in a table, a row each.
{
  const form = hardship.pages.find((p) => p.role === 'output');
  form.url = `${B}hardship/apply-NC-3101.html`;
  form.draft = newFillDraft({ id: 'apply', name: 'Apply' }, { url: form.url });
  editPicks(form.draft, (ps) => ps.push(
    { box: "page.getByLabel('People in household')", key: 'householdSize' },
    { box: "page.getByLabel('Household weekly income, everyone added up (£)')", key: 'householdIncome' },
    { box: 'row.getByLabel(/^Person \\d+: name$/)', key: 'memberName', list: "page.locator('#members > tbody > tr')", each: 'householdMember' },
    { box: 'row.getByLabel(/^Person \\d+: weekly income \\(£\\)$/)', key: 'memberIncome', list: "page.locator('#members > tbody > tr')", each: 'householdMember' },
  ));
}
const local = { settings: { welcomed: '2026-11-24T09:00:00.000Z', stepsView: 'text' }, flows: [hardship] };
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
const sent = [];
let gatherFails = false;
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
    sendMessage: async (id, msg) => {
      sent.push({ type: msg.type, url: page.url });
      const d = pageDoc(page.url);
      if (msg.type === 'powerloader:showValues') return { found: Object.keys(msg.fields).filter((k) => typeof msg.fields[k] !== 'string' || (msg.schema === 'powerloader-profile/2' ? E.locate(d, msg.fields[k], { schema: msg.schema }) : E.locate(d, E.locatorOf(msg.fields[k]))).length), shownIn: 0 };
      if (msg.type === 'powerloader:gatherValues') { if (gatherFails) throw new Error('gone'); return { toLeft: true, items: Object.keys(msg.fields).map((key) => ({ key, at: 0, y: null })) }; }
      if (msg.type === 'powerloader:ping') return true;
      if (msg.type === 'powerloader:applies') return msg.profiles.map((p) => E.profileApplies(p, page.url, d));
      if (msg.type === 'powerloader:extract') return { ...E.extract(d, msg.profile, { baseUrl: page.url }), url: page.url, title: d.title };
      if (msg.type === 'powerloader:pageText') return { text: d.body.textContent, url: page.url, title: d.title };
      if (msg.type === 'powerloader:values') return [];
      return null;
    },
  },
};
globalThis.fetch = async (url) => new Response(read(`extension/${url}`));
globalThis.Worker = class { postMessage() {} terminate() {} };
registerStorageWriter();
await import('../../extension/sidebar/sidebar.js');

const tick = () => new Promise((r) => setTimeout(r, 5));
const until = async (fn, what = 'UI') => { for (let i = 0; i < 300; i++) { const v = fn(); if (v) return v; await tick(); } throw new Error(`${what} did not settle: ${doc.body.textContent.slice(0, 900)}`); };
const byKey = (k) => doc.querySelector(`[data-key="${k}"]`);
const go = async (file) => {
  page = { ...page, url: `${B}${file}` };
  tabsActivated.listeners.forEach((fn) => fn({ windowId: 1, tabId: 1 }));
  await tick(); await tick();
};
const flow = flowsOf(local)[0];
const text = (k) => byKey(k)?.textContent || '';
const set = (el, v) => { el.value = v; el.dispatchEvent(new window.Event('input', { bubbles: true })); };

test('the Case tab: a list’s rows in a table, added, changed and removed manually; its total follows', async () => {
  (await until(() => byKey(`start-flow-${flow.id}`), 'start card')).click();
  // Its form isn't tested on this computer: started anyway.
  (await until(() => [...doc.querySelectorAll('dialog button, [role=dialog] button')].find((b) => b.textContent === 'Start case'), 'Start case')).click();
  await until(() => local.case, 'case');
  const c = structuredClone(local.case);
  const caseLib = { fields: flow.fields };
  addRow(c, caseLib, 'householdMember', { memberName: 'Gemma Jackson', memberIncome: '603.14' });
  addRow(c, caseLib, 'householdMember', { memberName: 'Amelia Quinn', memberIncome: '0' });
  await browser.storage.local.set({ case: c });
  const table = await until(() => byKey('list-householdMember-row-2') && byKey('list-householdMember'), 'the people’s table');
  assert.match(table.textContent, /^Household members · 2/);
  assert.deepEqual([...table.querySelectorAll('thead th')].map((th) => th.textContent), ['Row', 'Name', 'Weekly income', 'Change'], 'short headings: the block’s title says whose');
  assert.deepEqual([...table.querySelectorAll('thead th')].slice(1, 3).map((th) => th.title), ['Name of a person in the household', 'Weekly income of a person in the household'], 'the whole words too');
  assert.deepEqual([...table.querySelectorAll('tbody tr')].map((tr) => [...tr.cells].slice(0, 3).map((td) => td.textContent)), [['1', 'Gemma Jackson', '£603.14'], ['2', 'Amelia Quinn', '£0.00']]);
  assert.ok(table.querySelector('.info, [data-info], details, button[aria-label^="About"]'), 'how rows are added, behind an Info');
  // Add one.
  byKey('list-householdMember-add').click();
  await until(() => byKey('list-householdMember-edit'), 'the new row’s boxes');
  const boxes = byKey('list-householdMember-edit').querySelectorAll('input');
  assert.equal(boxes.length, 2);
  set(boxes[0], 'Arthur Jackson');
  set(boxes[1], '10');
  byKey('list-householdMember-save').click();
  await until(() => local.case.lists.householdMember.rows.length === 3, 'the row added');
  assert.deepEqual(local.case.lists.householdMember.rows[2].values, { memberName: 'Arthur Jackson', memberIncome: '10' });
  assert.equal(local.case.log.at(-1).activity, 'edit_value');
  await until(() => byKey('list-householdMember-row-3'), 'shown');
  // Change one: Amelia's income.
  byKey('list-householdMember-change-2').click();
  const edit = await until(() => byKey('list-householdMember-edit'), 'its boxes');
  assert.equal(edit.querySelectorAll('input')[0].value, 'Amelia Quinn');
  set(edit.querySelectorAll('input')[1], '25.50');
  byKey('list-householdMember-save').click();
  await until(() => local.case.lists.householdMember.rows[1].values.memberIncome === '25.50', 'changed');
  // The total is worked out from the rows: £603.14 + £25.50 + £10.00.
  await until(() => doc.body.textContent.includes('£638.64'), 'the total worked out again');
  // Remove one.
  byKey('list-householdMember-change-1').click();
  (await until(() => byKey('list-householdMember-remove'), 'Remove')).click();
  await until(() => local.case.lists.householdMember.rows.length === 2, 'removed');
  assert.deepEqual(local.case.lists.householdMember.rows.map((r) => r.values.memberName), ['Amelia Quinn', 'Arthur Jackson']);
});

test('the Case tab: a cell to fix and a conflict said in words, a total that waits for every row, rows to note again after a wait', async () => {
  const c = structuredClone(local.case);
  const caseLib = { fields: flow.fields };
  c.lists = {};
  addRow(c, caseLib, 'householdMember', { memberName: 'Gemma Jackson', memberIncome: 'six hundred' });
  addRow(c, caseLib, 'householdMember', { memberName: 'Amelia Quinn', memberIncome: '0' });
  c.lists.householdMember.rows[1].from.memberIncome = 'typed';
  c.lists.householdMember.rows[1].clash = { memberIncome: { value: '45.00', clip: 'k9' } };
  await browser.storage.local.set({ case: c });
  const table = await until(() => byKey('list-householdMember')?.textContent.includes('six hundred') && byKey('list-householdMember'), 'the table');
  assert.deepEqual([...table.querySelectorAll('tbody tr')].map((tr) => tr.cells[2].textContent), ['six hundred⚠ Needs fixing', '£0.00⚠ Conflict']);
  assert.match(table.textContent, /Totals and counts change when the rows do\./);
  assert.match(table.textContent, /Name: Name of a person in the household/, 'the whole words behind ⓘ');
  assert.match(text('frow-householdIncome'), /Waits for every household member’s weekly income/);
  // The conflict: the caseworker's kept until they choose; the page's used.
  byKey('list-householdMember-change-2').click();
  await until(() => byKey('list-householdMember-clash-memberIncome'), 'the conflict in the row');
  assert.match(text('list-householdMember-clash-memberIncome'), /You typed £0\.00; the page says £45\.00\./);
  byKey('list-householdMember-use-memberIncome').click();
  await until(() => local.case.lists.householdMember.rows[1].values.memberIncome === '45.00' && !local.case.lists.householdMember.rows[1].clash, 'the page’s used');
  // Resumed after a wait with three people noted before: said, and the total waits for them.
  const r = structuredClone(local.case);
  r.listsBefore = { householdMember: 3 };
  r.lists.householdMember.rows[0].values.memberIncome = '603.14';
  await browser.storage.local.set({ case: r });
  await until(() => /Waits until all 3 household members are noted again/.test(text('frow-householdIncome')), 'the total waits');
  // The Steps tab says what to do.
  local.settings.stepsView = 'steps';
  const notice = await until(() => byKey('steps-rows-again-householdMember') || (byKey('view-steps')?.click(), null), 'the notice on the Steps tab');
  assert.equal(notice.querySelector('p').textContent, 'Note the household members again: 3 before the wait, 2 now. What is worked out from them, and forms and emails with them, wait until all are noted.');
  // The household changed during the wait: the two there are now are all of them.
  byKey('steps-rows-fewer-householdMember').click();
  await until(() => !local.case.listsBefore, 'the rows now are all');
  await until(() => !byKey('steps-rows-again-householdMember'), 'the notice gone');
  assert.equal(local.case.log.at(-1).detail, 'household members: 2 now');
});

test('a clip says which row it went into, and moves to another', async () => {
  const { rowLine } = await import('../../extension/sidebar/caseview.js');
  const caseLib = { fields: flow.fields };
  const c = { lists: {}, log: [] };
  addRow(c, caseLib, 'householdMember', { memberName: 'Gemma Jackson' });
  addRow(c, caseLib, 'householdMember', { memberName: 'Arthur Jackson' });
  c.lists.householdMember.rows[1].values.memberIncome = '45.00';
  c.lists.householdMember.rows[1].from.memberIncome = 'k7';
  const calls = [];
  const context = { ui: { page: { url: 'x' } }, data: { case: c }, lib: caseLib, act: { update: (fn, said) => { fn(c, caseLib); calls.push(said); } } };
  const { rerender, unmount } = await import('../../extension/ui/dom.js');
  const region = doc.createElement('div');
  doc.body.append(region);
  rerender(region, rowLine(context, { id: 'k7', source: 'income|x' }));
  const line = region.firstElementChild;
  assert.match(line.textContent, /^Into household member 2 \(Arthur Jackson\)\./);
  assert.deepEqual([...line.querySelectorAll('option')].map((o) => o.textContent), ['Move to household member 1 (Gemma Jackson)', 'Move to a new household member']);
  line.querySelector('button').click();
  assert.deepEqual(c.lists.householdMember.rows.map((r) => r.values), [{ memberName: 'Gemma Jackson', memberIncome: '45.00' }, { memberName: 'Arthur Jackson' }]);
  assert.deepEqual(calls, ['Moved to household member 1 (Gemma Jackson)']);
  assert.equal(c.log.at(-1).detail, 'Moved to household member 1', 'the log: the row’s number, no name');
  unmount(region);
  region.remove();
});
