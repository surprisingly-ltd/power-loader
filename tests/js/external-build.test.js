// External application steps in Build, in a flow made by hand and in one drafted from a procedure: the overview's
// section and its add button, the step's editor, adding one after the step that was open (with no web page in the
// tab), and a system marked an external application, and back, from the procedure panel's systems list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { addField, addPage, journeyOf, newFlow, pagesOf } from '../../extension/lib/flows.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { drawBox } from './helpers/draw.js';
import { flowsOf, flowsPatch } from './helpers/stored-flows.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const RSR = JSON.parse(read('demo/library/procedures/northshire-handbook/rent-support-review.json'));
const { window } = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://extension.invalid/sidebar/sidebar.html' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
globalThis.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, (ch) => `\\${ch}`) };

const local = {};
globalThis.browser = {
  runtime: { id: 'extension', getURL: (p) => p, getManifest: () => ({ version: 'test' }), sendMessage: async () => {}, onMessage: { addListener() {} } },
  storage: {
    session: { get: async () => ({}), set: async () => {} },
    local: {
      get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in local).map((k) => [k, local[k]]))),
      set: async (patch) => { Object.assign(local, structuredClone(patch)); },
      remove: async (keys) => { for (const k of [keys].flat()) delete local[k]; },
      clear: async () => { for (const k of Object.keys(local)) delete local[k]; },
    },
  },
};
const { registerStorageWriter } = await import('../../extension/lib/storage.js');
registerStorageWriter();
const { renderFlows, flowUi, addPageCard } = await import('../../extension/sidebar/flows.js');

const byKey = (k) => document.querySelector(`[data-key="${k}"]`);
const change = (el, v) => { if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new window.Event('change', { bubbles: true })); };
const settle = () => new Promise((r) => setTimeout(r, 20));
const flowNow = () => flowsOf(local)[0];
const pageNow = (id) => flowNow().pages.find((p) => p.id === id);
const context = (url = 'about:blank') => ({ data: { flows: flowsOf(local), settings: {}, lib: null, procedureSystems: {} }, lib: null, ui: { page: { url }, tab: 'flows', view: {} }, act: { render: () => {}, refresh: () => {}, reload: async () => {} } });
const render = (url) => drawBox(renderFlows(context(url)), document.body);
const store = (flow) => { for (const k of Object.keys(local)) delete local[k]; Object.assign(local, flowsPatch([flow])); };

test('a flow made by hand: section 8, Add an external application, and its editor', async () => {
  const flow = newFlow({ name: 'Housing update' });
  const name = addField(flow, { label: 'Full name', manual: true });
  const dob = addField(flow, { label: 'Date of birth', type: 'date', manual: true });
  store(flow);
  Object.assign(flowUi, { open: flow.id, page: null });
  let body = render();
  assert.match(body.textContent, /8\. External applications/);
  assert.match(body.textContent, /A form in an app outside the browser\. The caseworker copies the values across\./);
  byKey('fl-add-external').click();
  await settle();
  const page = pagesOf(flowNow(), 'external')[0];
  assert.ok(page, 'added');
  assert.equal(journeyOf(flowNow()).at(-1).id, page.id, 'at the end of the caseworker’s order');
  body = render();
  assert.match(byKey(`fl-page-${page.id}`).closest('.fcard').textContent, /No fields yet/);

  Object.assign(flowUi, { page: page.id });
  body = render();
  // One short line, and one ⓘ: nothing more about how it works.
  assert.equal([...body.querySelectorAll('details.info')].length, 1);
  assert.deepEqual([...byKey('fl-ext-add').querySelectorAll('option')].map((o) => o.textContent), ['+ Add a field…', 'Case reference', 'Full name', 'Date of birth'], 'fields typed by the caseworker too');
  change(byKey('fl-ext-system'), 'CaseWorks');
  await settle();
  for (const k of [name, dob, 'ref']) { render(); change(byKey('fl-ext-add'), k); await settle(); }
  assert.deepEqual(pageNow(page.id).external.fields, [name, dob, 'ref']);
  body = render();
  assert.equal(byKey('fl-ext-ref-req'), null, 'the case reference can’t be required');
  change(byKey(`fl-ext-${name}-req`), true);
  await settle();
  assert.deepEqual(pageNow(page.id).required, [name]);
  render();
  byKey('fl-ext-ref-up').click();
  await settle();
  assert.deepEqual(pageNow(page.id).external.fields, [name, 'ref', dob]);
  render();
  change(byKey('fl-ext-format'), 'labelled');
  await settle();
  body = render();
  assert.equal(byKey('fl-ext-header'), null, 'no header row for Label and value');
  change(byKey('fl-ext-format'), 'csv');
  await settle();
  render();
  change(byKey('fl-ext-header'), true);
  await settle();
  assert.deepEqual(pageNow(page.id).external, { system: 'CaseWorks', fields: [name, 'ref', dob], copy: { format: 'csv', header: true } });
  render();
  byKey(`fl-ext-${dob}-rm`).click();
  await settle();
  assert.deepEqual(pageNow(page.id).external.fields, [name, 'ref']);
  Object.assign(flowUi, { page: null });
  body = render();
  assert.match(byKey(`fl-page-${page.id}`).closest('.fcard').textContent, /CaseWorks · 2 fields/);
  Object.assign(flowUi, { open: null });
});

test('adding one after the step that was open, with no web page in the tab', async () => {
  const flow = newFlow({ name: 'After' });
  const first = flow.pages[0];
  store(flow);
  Object.assign(flowUi, { open: flow.id, page: null, addAfter: first.id });
  const card = drawBox(addPageCard(context('about:blank'), flowNow()), document.body);
  assert.match(card.textContent, new RegExp(`Add a step after ${first.name}:`));
  byKey('fl-add-here-external').click();
  await settle();
  const order = journeyOf(flowNow()).map((p) => p.role);
  assert.equal(order[order.indexOf(first.role) + 1], 'external', 'right after it');
  assert.equal(flowUi.addAfter, null);
  assert.equal(addPageCard(context('about:blank'), flowNow()), null, 'nothing to add after once it is added');
  // On a web page, it is one more choice beside the tab's.
  flowUi.addAfter = first.id;
  const web = drawBox(addPageCard({ ...context('https://cm.example/case/1'), ui: { page: { url: 'https://cm.example/case/1' }, info: { kind: 'unknown' } } }, flowNow()), document.body);
  assert.ok(web.querySelector('[data-key=fl-add-here-external]'));
  assert.ok(web.querySelector('[data-key=fl-add-here-output]'));
  Object.assign(flowUi, { open: null, addAfter: null });
});

test('a flow drafted from a procedure: the section, and a system marked an external application and back from its list', async () => {
  const { flow } = draftFromProcedure(RSR, { at: '2026-12-15T00:00:00.000Z' });
  store(flow);
  Object.assign(flowUi, { open: flow.id, page: null });
  let body = render();
  assert.match(body.textContent, /8\. External applications/);
  byKey('fl-add-external').click();
  await settle();
  assert.equal(pagesOf(flowNow(), 'external').length, 1, 'added by hand in a drafted flow too');
  body = render();
  const row = byKey('proc-sys-harbourHomes');
  assert.ok(row, body.textContent.slice(0, 400));
  assert.match(row.querySelector('details.info').textContent, /Power Loader can’t see into it or fill it/);
  const before = flowNow().pages.filter((p) => p.procedure?.includes('s14') || p.id === 'p-s15').map((p) => p.role);
  byKey('proc-sys-harbourHomes-external').click();
  await settle();
  assert.deepEqual(flowNow().external, ['harbourHomes']);
  const changed = flowNow().pages.filter((p) => p.fromExternal);
  assert.ok(changed.length, 'its pages changed');
  assert.ok(changed.every((p) => ['external', 'scan', 'guide'].includes(p.role)));
  body = render();
  assert.equal(byKey('proc-sys-harbourHomes-ext').textContent, 'External application');
  assert.equal(byKey('proc-sys-harbourHomes-url'), null, 'no address controls');
  byKey('proc-sys-harbourHomes-browser').click();
  await settle();
  assert.equal(flowNow().external, undefined);
  assert.ok(!flowNow().pages.some((p) => p.fromExternal));
  assert.deepEqual(flowNow().pages.filter((p) => p.procedure?.includes('s14') || p.id === 'p-s15').map((p) => p.role), before, 'turned back');
  Object.assign(flowUi, { open: null });
});
