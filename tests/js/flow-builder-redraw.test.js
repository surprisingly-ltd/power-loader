// The Flow builder draws the flow again at every save (typing its name saves), so what it works out from the whole
// flow is kept until the flow changes in a way that reads it (sidebar/flows.js checksOf, ui/dom.js memo). Kept, but
// never stale: a change to a page or to the checks shows at once. jsdom, the real sidebar and storage writer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { contract, importFlow, pagesOf } from '../../extension/lib/flows.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const dom = new JSDOM(read('extension/sidebar/sidebar.html'), { url: 'https://extension.invalid/sidebar/sidebar.html', pretendToBeVisual: true });
const { window } = dom;
const doc = window.document;
Object.assign(globalThis, { window, document: doc, DOMParser: window.DOMParser, Node: window.Node });
globalThis.CSS = window.CSS?.escape ? window.CSS : { escape: (s) => String(s).replace(/[^\w-]/g, (c) => `\\${c}`) };
const events = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {} });
const changed = events();
const area = (data, name) => ({
  get: async (keys) => structuredClone(Object.fromEntries((keys == null ? Object.keys(data) : [keys].flat()).filter((k) => k in data).map((k) => [k, data[k]]))),
  set: async (patch) => {
    const changes = Object.fromEntries(Object.keys(patch).map((k) => [k, { oldValue: data[k], newValue: structuredClone(patch[k]) }]));
    Object.assign(data, structuredClone(patch));
    queueMicrotask(() => changed.listeners.forEach((fn) => fn(changes, name)));
  },
  remove: async (keys) => { for (const k of [keys].flat()) delete data[k]; },
  clear: async () => { for (const k of Object.keys(data)) delete data[k]; },
});
// A demo flow from the library, imported as it would be: a form, pages to clip, fields gathered from them.
const made = importFlow(JSON.parse(read('demo/library/flows/rent-support-review.flow.json')));
const local = { settings: { welcomed: '2026-12-01T09:00:00.000Z', mode: 'build', schemaVersion: 1 }, flows: [made] };
const runtime = events();
const page = { id: 1, windowId: 1, active: true, url: 'http://localhost:8787/demo/index.html', title: 'Power Loader demo pages' };
globalThis.browser = {
  storage: { local: area(local, 'local'), session: area({}, 'session'), onChanged: changed },
  runtime: {
    id: 'extension', getURL: (p) => p, getManifest: () => ({ version: 'test' }), onMessage: runtime,
    sendMessage: async (msg) => { const out = await Promise.all(runtime.listeners.map((fn) => fn(msg, { id: 'extension' }))); return out.find((x) => x !== undefined); },
  },
  windows: { getCurrent: async () => ({ id: 1 }) },
  permissions: { contains: async () => true, request: async () => true, onAdded: events() },
  scripting: { executeScript: async () => [] },
  tabs: { query: async () => [page], get: async () => page, onUpdated: events(), onActivated: events(), sendMessage: async () => null },
};
globalThis.fetch = async (url) => new Response(read(`extension/${url}`));
globalThis.Worker = class { postMessage() {} terminate() {} };
registerStorageWriter();
const { ctx } = await import('../../extension/sidebar/sidebar.js');
const { checksOf } = await import('../../extension/sidebar/flows.js');
const { readFlow, updateFlow } = await import('../../extension/lib/core.js');

const tick = () => new Promise((r) => setTimeout(r, 5));
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { const v = fn(); if (v) return v; await tick(); } throw new Error(`${what} did not settle: ${doc.body.textContent.slice(0, 600)}`); };
const byKey = (k) => doc.querySelector(`[data-key="${k}"]`);
const cardOf = (pageId) => byKey(`fl-page-${pageId}`)?.closest('.fcard');
const checks = () => [...doc.querySelectorAll('.sec-title')].find((t) => t.textContent.startsWith('Checks'))?.parentElement.textContent || '';
const fieldsTable = () => [...doc.querySelectorAll('.sec-title')].find((t) => t.textContent.startsWith('Fields'))?.parentElement.textContent || '';

test('the Flow builder keeps what it worked out across a save of the name, and never shows it stale', async () => {
  (await until(() => byKey(`fl-open-${made.id}`), 'the flows listed')).click();
  await until(() => byKey('fl-name'), 'the Flow builder');
  const flow = () => readFlow(made.id);
  const clip = pagesOf(made, 'input').find((p) => contract(made).some((r) => r.gathered.includes(p.id)));
  assert.ok(clip, 'a page the fields table names');
  assert.match(cardOf(clip.id).textContent, new RegExp(clip.name));
  assert.match(fieldsTable(), new RegExp(`From ${clip.name}`));
  const access = () => ctx().data.access;
  const kept = checksOf(await flow(), access());

  // Only the name: the checks aren't worked out again, the same ones are used.
  await updateFlow(made.id, (f) => { f.name = 'Rent support review, renamed'; });
  await until(() => byKey('fl-name').value === 'Rent support review, renamed', 'the new name drawn');
  assert.equal(checksOf(await flow(), access()), kept, 'the same checks, not worked out again');
  assert.equal(checksOf({ ...await flow(), guidance: 'Something else' }, access()), kept, 'the guidance isn’t read by them either');

  // A page renamed: its card and the fields table that names it show the new name.
  await updateFlow(made.id, (f) => { f.pages.find((p) => p.id === clip.id).name = 'The tenancy record'; });
  await until(() => /The tenancy record/.test(cardOf(clip.id)?.textContent || ''), 'the page’s card');
  await until(() => /From The tenancy record/.test(fieldsTable()), 'the fields table');
  assert.doesNotMatch(fieldsTable(), new RegExp(`From ${clip.name}`));
  const renamed = checksOf(await flow(), access());
  assert.notEqual(renamed, kept, 'worked out again for the changed page');

  // The checks follow the flow: no name is a problem, and a name again is not.
  assert.doesNotMatch(checks(), /Give the flow a name/);
  await updateFlow(made.id, (f) => { f.name = ''; });
  await until(() => /Give the flow a name/.test(checks()), 'the problem shown');
  await updateFlow(made.id, (f) => { f.name = 'Named again'; });
  await until(() => !/Give the flow a name/.test(checks()), 'the problem gone');
  assert.deepEqual(checksOf(await flow(), access()), renamed);

  // A field removed: the fields table and the checks are drawn again from the changed flow.
  const field = contract(await flow()).find((r) => r.gathered.includes(clip.id));
  await updateFlow(made.id, (f) => { delete f.fields[field.key]; });
  await until(() => !fieldsTable().includes(field.label), 'the field gone from the table');
  assert.notEqual(checksOf(await flow(), access()), renamed);
});

test('a field’s type whose save fails goes back to the type stored; a deleted flow’s kept checks go with it', async () => {
  await until(() => byKey('fl-name'), 'the Flow builder');
  const row = contract(await readFlow(made.id)).find((r) => doc.querySelector(`[data-key="fl-f-${r.key}-type"]`));
  const select = () => byKey(`fl-f-${row.key}-type`);
  const was = select().value;
  const other = [...select().options].map((o) => o.value).find((v) => v !== was);
  const set = browser.storage.local.set;
  browser.storage.local.set = async () => { browser.storage.local.set = set; throw new Error('Disk full'); };
  select().value = other;
  select().dispatchEvent(new window.Event('change', { bubbles: true }));
  await until(() => browser.storage.local.set === set, 'the save tried');
  await until(() => select()?.value === was, 'the stored type shown again');
  assert.equal((await readFlow(made.id)).fields[row.key].type || 'text', was);
  // A flow deleted: what was kept for it isn't.
  const { updateFlows } = await import('../../extension/lib/core.js');
  const before = checksOf(await readFlow(made.id), ctx().data.access);
  const copy = { ...structuredClone(await readFlow(made.id)), id: 'f-gone' };
  await updateFlows((list) => { list.push(copy); });
  const keptGone = checksOf(copy, ctx().data.access);
  await updateFlows((list) => { list.splice(list.findIndex((f) => f.id === 'f-gone'), 1); });
  await until(() => !(ctx().data.flows || []).some((f) => f.id === 'f-gone'), 'the flow gone');
  await updateFlow(made.id, (f) => { f.name = 'Drawn again'; });
  await until(() => byKey('fl-name')?.value === 'Drawn again', 'drawn again');
  assert.notEqual(checksOf(copy, ctx().data.access), keptGone, 'worked out afresh: nothing was kept for the deleted flow');
  assert.ok(before);
});
