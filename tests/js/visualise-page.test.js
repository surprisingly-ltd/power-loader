// A graph opened larger, in a tab of its own: New tab keeps the graph in session storage and opens
// visualise/visualise.html on it; that page draws it, shows a step's words, and follows the sidebar's changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const ARREARS = JSON.parse(read('demo/library/procedures/northshire-handbook/arrears-recovery.json'));
const session = {};
const tabs = [];
const listeners = [];
const area = (d, name) => ({
  get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in d).map((k) => [k, d[k]]))),
  set: async (patch) => {
    Object.assign(d, structuredClone(patch));
    const changes = Object.fromEntries(Object.keys(patch).map((k) => [k, { newValue: structuredClone(d[k]) }]));
    queueMicrotask(() => listeners.forEach((fn) => fn(changes, name)));
  },
  remove: async () => {},
});
globalThis.browser = {
  storage: { local: area({}, 'local'), session: area(session, 'session'), onChanged: { addListener: (fn) => listeners.push(fn) } },
  runtime: { id: 'x', getURL: (p) => `moz-extension://x/${p}` },
  windows: { getCurrent: async () => ({ id: 7 }) },
  tabs: { create: async (o) => { tabs.push(o); return { id: 2 }; } },
};
const page = (url, html = '<main id="app"></main><div id="announce"></div>') => {
  const { window } = new JSDOM(html, { url, pretendToBeVisual: true });
  Object.assign(globalThis, { window, document: window.document, Node: window.Node, location: window.location });
  globalThis.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, (c) => `\\${c}`) };
  return window.document;
};
const tick = () => new Promise((r) => setTimeout(r, 5));
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { const v = fn(); if (v) return v; await tick(); } throw new Error(what); };

test('New tab opens the graph larger; the page shows a step’s words, follows the sidebar, and says when it has gone', async () => {
  let doc = page('moz-extension://x/sidebar/sidebar.html');
  const { rerender } = await import('../../extension/ui/dom.js');
  const { procedureVisual, shownOpen } = await import('../../extension/sidebar/visualise.js');
  const { syncShown } = await import('../../extension/sidebar/shown.js');
  let procs = [{ id: 'arrears', doc: ARREARS }];
  const ctx = () => ({ data: { settings: {}, procedures: procs, lib: null }, ui: {}, act: { render: () => {} } });
  rerender(doc.getElementById('app'), procedureVisual(ctx(), ARREARS, 'file-arrears', { from: 'file', id: 'arrears' }));
  doc.querySelector('[data-key="vis-big-proc-file-arrears"]').click();
  await until(() => tabs.length, 'a tab opened');
  const [{ url, windowId }] = tabs;
  assert.equal(windowId, 7, 'in the sidebar’s window');
  const id = new URL(url).searchParams.get('g');
  assert.equal(id, 'proc:file:arrears');
  assert.match(url, /^moz-extension:\/\/x\/visualise\/visualise\.html\?g=/);
  assert.equal(session.graphsShown[id].title, ARREARS.name);
  assert.ok(shownOpen.has(id), 'followed from the sidebar');

  doc = page(url, read('extension/visualise/visualise.html'));
  await import('../../extension/visualise/visualise.js');
  await until(() => doc.querySelector('[data-key="big-title"]'), 'the page drawn');
  assert.equal(doc.querySelector('[data-key="big-title"]').textContent, ARREARS.name);
  assert.equal(doc.querySelector('[data-key="vis-big-big"]'), null, 'no New tab on the New tab');
  doc.querySelector('[data-key="vis-node-big-r2"]').click();
  const detail = await until(() => doc.querySelector('[data-key="big-detail"]'), 'the step chosen');
  assert.ok(detail.textContent.includes(ARREARS.steps.find((s) => s.id === 'r2').text));

  // The procedure changes in the sidebar: the tab follows.
  procs = [{ id: 'arrears', doc: { ...ARREARS, name: 'Arrears, renamed' } }];
  syncShown(ctx);
  await until(() => doc.querySelector('[data-key="big-title"]')?.textContent === 'Arrears, renamed', 'the tab followed');
  assert.equal(doc.title, 'Arrears, renamed – Power Loader');
  // And it goes.
  procs = [];
  syncShown(ctx);
  await until(() => doc.querySelector('[data-key="big-gone"]'), 'said gone');
});
