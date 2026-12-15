// The assistant in the sidebar (docs/plans/procedures.md, *The assistant*): ✦ Ground it with
// the assistant offered only with the remote AI on, the organisation allowing it and tool calling not found
// missing; a conversation started from the procedure panel through the real bundle, its preview, the tool-calling
// check, a question about where a system is, a change with Undo and What the assistant has seen; Close keeping
// nothing; Assistant's notes on the Procedures tab, edited and deleted. jsdom, the demo library, the real storage
// writer, a scripted gateway behind globalThis.fetch (the assistant's fetch wraps it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { demoSet } from './helpers/library.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { draftFromProcedure, flattenSteps } from '../../extension/lib/procedures.js';
import { newPageDraft, readdress } from '../../extension/lib/drafts.js';
import { bindPage } from '../../extension/lib/flows.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { flowsOf, storeFlows } from './helpers/stored-flows.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const RSR = JSON.parse(read('demo/library/procedures/northshire-handbook/rent-support-review.json'));
const set = demoSet();
const { flow: drafted } = draftFromProcedure(RSR, { fields: set.files['fields.json'] || {}, systems: { cm: 'http://localhost:8787/demo/cm/' }, at: '2026-12-04T09:00:00.000Z' });

const dom = new JSDOM(read('extension/sidebar/sidebar.html'), { url: 'https://extension.invalid/sidebar/sidebar.html', pretendToBeVisual: true });
const { window } = dom;
const doc = window.document;
Object.assign(globalThis, { window, document: doc, DOMParser: window.DOMParser, Node: window.Node });
globalThis.CSS = window.CSS?.escape ? window.CSS : { escape: (s) => String(s).replace(/[^\w-]/g, (ch) => `\\${ch}`) };
const events = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {} });
const changed = events();
const AI = { baseUrl: 'https://gateway.invalid/v1', model: 'fast', auth: 'bearer', api: 'openai-completions', maxIterations: 3, maxHtmlChars: 120000, requestTimeoutMs: 120000, operationDeadlineMs: 300000 };
const local = {
  library: { current: set.commit, sets: { [set.commit]: set } }, flows: [drafted], procedureSystems: { cm: 'http://localhost:8787/demo/cm/' },
  settings: { welcomed: '2026-11-24T09:00:00.000Z', mode: 'build', schemaVersion: 1 },
  assistantNotes: { '/memory/systems/cm.md': '# Case management\n\nA case is at /demo/cm/case-{id}.html.' },
};
const session = { aiCredential: { baseUrl: AI.baseUrl, key: 'test-key' } };
const area = (data, name) => ({
  get: async (keys) => structuredClone(Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in data).map((k) => [k, data[k]]))),
  set: async (patch) => {
    const changes = Object.fromEntries(Object.keys(patch).map((k) => [k, { oldValue: data[k], newValue: structuredClone(patch[k]) }]));
    Object.assign(data, structuredClone(patch));
    const tell = () => changed.listeners.forEach((fn) => fn(changes, name));
    // Firefox tells the sidebar later, across processes: held back, a test sees what reads the sidebar's copy then.
    if (held) held.push(tell); else queueMicrotask(tell);
  },
  // Reported as Firefox does, so the sidebar sees a case go.
  remove: async (keys) => {
    const gone = [keys].flat().filter((k) => k in data);
    const changes = Object.fromEntries(gone.map((k) => [k, { oldValue: data[k] }]));
    for (const k of gone) delete data[k];
    if (gone.length) queueMicrotask(() => changed.listeners.forEach((fn) => fn(changes, name)));
  },
  clear: async () => { for (const k of Object.keys(data)) delete data[k]; },
});
let held = null; // storage changes not yet told to the sidebar, while a test holds them back
const hold = () => { held = []; };
const release = () => { const h = held || []; held = null; h.forEach((tell) => tell()); };
const sentToPage = []; // the messages to the page, by type: pick mode on and off
const toPage = []; // the same messages, whole
let pageText = 'Tenancy\nMonthly rent (£) 850.00';
let captured = '<main><h1>Tenancy</h1><p>Monthly rent (£) 850.00</p></main>'; // the page as captured, what it shows
let labelled = []; // the page's values beside a label (lib/agent.js labelledValues)
let showFails = false; // the page can't show the look: the dialog instead
const page = { id: 1, windowId: 1, active: true, url: 'http://localhost:8787/demo/harbour/tenancy-HH-10234.html', title: 'Tenancy HH-10234' };
globalThis.browser = {
  storage: { local: area(local, 'local'), session: area(session, 'session'), onChanged: changed },
  runtime: { id: 'extension', getURL: (p) => p, getManifest: () => ({ version: 'test' }), onMessage: events(), sendMessage: async () => undefined },
  windows: { getCurrent: async () => ({ id: 1 }) },
  permissions: { contains: async () => true, request: async () => true, onAdded: events() },
  scripting: { executeScript: async () => [] },
  downloads: { download: async () => 1, onChanged: events() },
  tabs: {
    query: async () => [page], get: async () => page, onUpdated: events(), onActivated: events(), update: async () => {},
    sendMessage: async (id, msg) => (sentToPage.push(msg.type), toPage.push(msg), msg.type === 'powerloader:previewShow' && showFails ? Promise.reject(new Error('The page changed since it was read')) : {
      'powerloader:ping': true, 'powerloader:values': [], 'powerloader:labelledValues': labelled, 'powerloader:pageWords': [], 'powerloader:capture': { html: captured, url: page.url, title: page.title },
      'powerloader:pageText': { text: pageText, url: page.url, title: page.title },
      'powerloader:pickStart': { candidates: [] },
    }[msg.type] ?? (msg.type === 'powerloader:applies' ? msg.profiles.map(() => false) : null)),
  },
};
// Extension files from the folder; the gateway's address from the script. Anything else is a mistake.
let gateway = scriptedGateway([]);
globalThis.fetch = async (url, init) => {
  const u = typeof url === 'string' ? url : url.url;
  if (u.startsWith('https://gateway.invalid/')) return gateway.fetch(url, init);
  if (/^[a-z]+:/.test(u)) throw new Error(`An unexpected request to ${u}`);
  return new Response(read(`extension/${u}`));
};
globalThis.Worker = class { postMessage() {} terminate() {} };
registerStorageWriter();
await import('../../extension/sidebar/sidebar.js');
const { getPolicy } = await import('../../extension/lib/policy.js');
const { ctx } = await import('../../extension/sidebar/sidebar.js');
const { asUi, resumeAssistant } = await import('../../extension/sidebar/assistant.js');
(await getPolicy()).values.privacyModel.required = false;

const tick = () => new Promise((r) => setTimeout(r, 5));
const until = async (fn, what = 'UI') => { for (let i = 0; i < 400; i++) { const v = fn(); if (v) return v; await tick(); } throw new Error(`${what} did not settle: ${doc.querySelector('main')?.textContent.slice(0, 900)}`); };
const byKey = (k) => doc.querySelector(`[data-key="${k}"]`);
const all = (sel) => [...doc.querySelectorAll(sel)];
const tabNamed = (name) => all('[role=tab]').find((t) => t.textContent === name);
const type = (el, value) => { el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
const flowNow = () => flowsOf(local).find((f) => f.id === drafted.id);
const setSettings = (patch) => browser.storage.local.set({ settings: { ...local.settings, ...patch } });
async function openFlow() {
  (await until(() => tabNamed('Flows'), 'the sidebar')).click();
  (await until(() => byKey(`fl-open-${drafted.id}`) || byKey('proc-panel'), 'the flow list')).click?.();
  await until(() => byKey('proc-panel'), 'the procedure panel');
}
const lastBody = (n) => JSON.stringify(gateway.requests[n].body.messages.at(-1));
// The start: sent without a preview, as nothing in it is from the browser. Its text as the gateway got it.
const START = /Help me ground this draft flow|Help me build this flow|Do what I ask here/;
const startSent = async () => {
  await until(() => gateway.requests.some((r) => START.test(JSON.stringify(r.body.messages))), 'the start sent');
  assert.doesNotMatch(doc.querySelector('[role=dialog]')?.textContent || '', /What the assistant starts from/, 'no preview of the start');
  const r = gateway.requests.find((x) => START.test(JSON.stringify(x.body.messages)));
  return r.body.messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text).join(''))).join('\n');
};
const sendPreview = async (what) => {
  const dlg = await until(() => doc.querySelector('[role=dialog]'), `the preview of ${what}`);
  byKey('px-send').click();
  await until(() => !doc.querySelector('[role=dialog]'), 'the preview closed');
  return dlg;
};

// A page the assistant would read: shown on the page (the content script is told what to draw), with the pane's
// card to let it in. Returns the card and what the page was told to show.
const letPageIn = async () => {
  const card = await until(() => byKey('as-look-send') && byKey('as-pending'), 'the look’s card');
  assert.equal(byKey('as-pending-title').textContent, 'Check what the assistant will read');
  assert.equal(doc.querySelector('[role=dialog]'), null, 'no dialog: the page shows it');
  const shown = toPage.findLast((m) => m.type === 'powerloader:previewShow');
  assert.ok(shown, 'the page is told what to show');
  const text = card.textContent;
  const address = byKey('as-look-address').textContent;
  byKey('as-look-send').click();
  await until(() => toPage.some((m) => m.type === 'powerloader:previewEnd' && m.id === shown.id), 'the page put back');
  assert.equal(toPage.findLast((m) => m.type === 'powerloader:previewEnd').outcome, 'sent');
  return { text, address, shown };
};
const fromPage = (msg) => browser.runtime.onMessage.listeners.forEach((fn) => fn(msg, { tab: { id: page.id } }));

test('✦ Ground it with the assistant: offered only with the remote AI on, allowed, and tool calling not found missing', async () => {
  await openFlow();
  assert.equal(byKey('proc-assistant'), null, 'the remote AI is off');
  await setSettings({ aiConsent: '2026-11-24', ai: AI });
  await until(() => byKey('proc-assistant'), 'offered with the remote AI on');
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: false, why: 'The model answered without calling the tool', at: '2026-12-04T09:00:00.000Z' } });
  await until(() => !byKey('proc-assistant'), 'not offered once the check found no tool calling');
  await setSettings({ toolCalling: undefined });
  await until(() => byKey('proc-assistant'), 'offered again');
  const policy = await getPolicy();
  policy.values.gateway.assistant = false;
  await setSettings({});
  await until(() => !byKey('proc-assistant'), 'not offered with the organisation’s gateway.assistant false');
  delete policy.values.gateway.assistant;
  await setSettings({});
  await until(() => byKey('proc-assistant'), 'offered');
});

test('a conversation: the check, the start preview, a system’s first page opened, a change, Undo, what it has seen, Close', async () => {
  gateway = scriptedGateway([
    { json: { choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ id: 'c', type: 'function', function: { name: 'report', arguments: '{"word":"OK"}' } }] } }] } },
    // The way to the tenancy page: the case's answers at the decisions before it, asked as they are met.
    { calls: [{ name: 'ask_user', args: { question: 'Is there an urgent referral?', decision: 'doesTheInboxHaveAReferralThatIsUrgentAnd' } }] },
    { calls: [{ name: 'ask_user', args: { question: 'Is there a landlord reference?', decision: 'isThereALandlordReferenceOnTheCase' } }] },
    { text: 'Step 14 is on the Harbour Homes partner portal.', calls: [{ name: 'open_page', args: { page: 'p-s15', request: 'Please open a tenancy from the partner portal.' } }] },
    { calls: [{ name: 'write_file', args: { file_path: '/flow/fields/tenancyType.md', content: '---\nbound: "typed"\n---\n' } }] },
    { text: 'Tenancy type is typed by the caseworker.' },
  ]);
  // Every announcement, as a screen reader would hear it.
  const heard = [];
  // The conversation is said only (#announce-quiet): it is on the page, so it is never a toast.
  const ear = new dom.window.MutationObserver(() => { const t = doc.getElementById('announce-quiet')?.textContent; if (t && t !== heard.at(-1)) heard.push(t); });
  ear.observe(doc.body, { subtree: true, childList: true, characterData: true });
  byKey('proc-assistant').click();
  await until(() => byKey('as-pane'), 'the pane');
  assert.equal(byKey('as-title').textContent, '✦ Assistant');
  const start = await startSent();
  // The procedure, named by the library's source it comes from.
  assert.match(start, /# Rent support review \(procedure rent-support-review, version 2026-12-09, from Northshire Handbook\)/);
  assert.match(start, /Case management/, 'the system note, in the start');
  // The case's answers: No urgent referral, a landlord reference.
  for (const [n, want] of [[1, 'No'], [1, 'Yes']]) {
    await until(() => byKey(`as-option-${n}`) && doc.querySelector(`label[for=as-option-${n}]`).textContent === want, `the decision, ${want}`);
    byKey(`as-option-${n}`).click();
    byKey('as-answer-send').click();
    await until(() => !byKey(`as-option-${n}`) || doc.querySelector(`label[for=as-option-${n}]`).textContent !== want || byKey('as-open-done'), 'answered');
  }
  // Harbour Homes' first page: the person opens it, and their tab says where the system is.
  await until(() => byKey('as-open-done'), 'the request');
  assert.equal(doc.activeElement, byKey('as-pending-title'), 'focus on the request');
  // The card says the tab's address is kept and its shape shared, so its shape goes without a preview.
  assert.match(byKey('as-open-system').textContent, /Power Loader keeps where Harbour Homes partner portal is on this computer, from this tab’s address\. The assistant only sees its shape\./);
  // The system's name is bold in the request.
  assert.ok([...byKey('as-pending').querySelectorAll('.as-ask-text b')].every((b) => /partner portal|Harbour Homes/.test(b.textContent)));
  byKey('as-open-done').click();
  await until(() => local.procedureSystems.harbourHomes, 'the address kept');
  assert.equal(local.procedureSystems.harbourHomes, 'http://localhost:8787/demo/harbour/');
  // Only the page itself is shown first, on the page: what the assistant will see of it.
  const look = await letPageIn();
  assert.equal(look.shown.text, 'Tenancy\nMonthly rent (£) 850.00', 'the page checks it still shows what was read');
  assert.equal(look.address, 'It also sees the page’s address as its shape: http://localhost:8787/demo/{part}/{part}', 'its address as its shape');
  assert.doesNotMatch(look.text, /partner portal is at/, 'not the system’s address');
  await until(() => /Tenancy type is typed by the caseworker/.test(byKey('as-log').textContent), 'the answer');
  assert.equal(doc.querySelector('[role=dialog]'), null, 'no other preview');
  // From a tenancy's page: the system, never the tenancy (its reference isn't kept, nor given to the flow's pages).
  assert.match(JSON.stringify(gateway.requests.map((r) => r.body)), /Harbour Homes partner portal is at http:\/\/localhost:8787\/demo\/\{part\}\/(?!\{)/);
  assert.equal(gateway.requests.length, 6);
  assert.equal(local.settings.toolCalling.ok, true, 'the check kept with its connection');
  assert.ok(!JSON.stringify(gateway.requests.slice(1).map((r) => r.body)).includes('tenancy-HH-10234'), 'the address’s shape only');
  assert.equal(flowNow().fields.tenancyType.bound, 'typed');
  // The log is a plain list under a heading; each entry is said once, through announce().
  assert.equal(byKey('as-log').getAttribute('role'), null);
  assert.equal(byKey('as-log').getAttribute('aria-live'), null);
  assert.equal(byKey('as-log').getAttribute('aria-labelledby'), 'as-log-title');
  await new Promise((r) => setTimeout(r, 50));
  ear.disconnect();
  const said = (re) => heard.filter((t) => re.test(t)).length;
  assert.equal(said(/Assistant: Step 14 is on the Harbour Homes partner portal\./), 1, heard.join(' | '));
  assert.equal(said(/Assistant’s change: Tenancy type is typed by the caseworker/), 1, heard.join(' | '));
  assert.equal(said(/Assistant: Tenancy type is typed by the caseworker\./), 1, heard.join(' | '));
  assert.equal(said(/You: /), 0, 'what the person did isn’t said back');
  assert.ok(!/Assistant/.test(doc.getElementById('announce')?.textContent || ''), 'no toast for the conversation');
  assert.match(byKey('as-log').textContent, /Assistant’s change: Tenancy type is typed by the caseworker/);
  assert.match(byKey('as-undo').textContent, /^Undo last change$/);
  // What it has seen: each entry with its text.
  assert.match(byKey('as-seen').textContent, /What the assistant has seen · \d+/);
  // Undo: not while the flow has changed since; then the last change, then the one before.
  const { updateFlow } = await import('../../extension/lib/core.js');
  const was = flowNow().guidance;
  await updateFlow(drafted.id, (f) => { f.guidance = 'Mine'; });
  await until(() => byKey('as-undo')?.disabled && /Undo isn’t available: The flow has changed since/.test(byKey('as-undo').title || ''), 'Undo off, saying why on its tooltip');
  assert.equal(byKey('as-undo-why'), null, 'not as a line under the conversation');
  await updateFlow(drafted.id, (f) => { if (was === undefined) delete f.guidance; else f.guidance = was; });
  await until(() => byKey('as-undo') && !byKey('as-undo').disabled, 'Undo back');
  byKey('as-undo').click();
  await until(() => flowNow().fields.tenancyType.bound === undefined, 'undone');
  byKey('as-undo').click();
  await until(() => !flowNow().pages.some((p) => p.url === 'http://localhost:8787/demo/harbour/'), 'the system’s address taken off its pages');
  // Close: nothing of it kept.
  byKey('as-close').click();
  await until(() => !byKey('as-pane') && byKey('proc-assistant'), 'closed');
  assert.equal(doc.activeElement, byKey('proc-assistant'));
});

test('a change question: Power Loader says what a yes does, from the change itself, and only a yes does it', async () => {
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: true, at: '2026-12-04T09:00:00.000Z' } });
  const was = structuredClone(flowNow().pages.find((p) => p.id === 'p-s9'));
  gateway = scriptedGateway([
    { calls: [{ name: 'ask_user', args: { question: 'Is noting the case reference done on paper?', change: { steps: ['s9'], to: 'manually' } } }] },
    { text: 'Done.' },
  ]);
  await openFlow();
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  await until(() => byKey('as-change'), 'what a yes does');
  assert.deepEqual(all('[data-key="as-pending"] input').map((i) => i.labels[0]?.textContent), ['Yes, the caseworker does step 9 manually', 'No, keep it as it is', 'Something else']);
  assert.equal(byKey('as-change').querySelector('.as-change-text').textContent, 'If you say yes, the caseworker does step 9 manually, on a page to visit with no address.');
  const info = byKey('as-change-info').textContent;
  const words = flattenSteps(RSR).find(({ step }) => step.id === 's9').step.text;
  assert.ok(info.includes(`9. ${words}`), 'the step in the procedure’s words, whole');
  assert.ok(info.includes(was.name), 'the page');
  assert.equal(flowNow().pages.find((p) => p.id === 'p-s9').role, was.role, 'nothing changed before the answer');
  byKey('as-option-0').click();
  byKey('as-answer-send').click();
  await until(() => /Done\./.test(byKey('as-log').textContent), 'the conversation goes on');
  assert.equal(flowNow().pages.find((p) => p.id === 'p-s9').role, 'guide');
  assert.match(lastBody(1), /The person said yes\. .*is now a page to visit with no address/);
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  const { updateFlow } = await import('../../extension/lib/core.js');
  await updateFlow(drafted.id, (f) => { f.pages[f.pages.findIndex((p) => p.id === 'p-s9')] = was; });
  if (byKey('fl-step-body')) { byKey('fl-page-done').click(); await until(() => !byKey('fl-step-body'), 'the steps, closed'); }
});

test('make_template through the pane: the page’s editor opens and the pane stays, with the assistant’s question in it', async () => {
  const { updateFlow } = await import('../../extension/lib/core.js');
  await updateFlow(drafted.id, (f) => { f.pages.find((p) => p.id === 'p-s15').draft = newPageDraft({ url: page.url, title: 'Tenancy' }); });
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: true, at: '2026-12-04T09:00:00.000Z' } });
  gateway = scriptedGateway([
    { calls: [{ name: 'make_template', args: { page: 'p-s15' } }] },
    { calls: [{ name: 'ask_user', args: { question: 'Is the tenancy page the one in your tab?', options: ['Yes', 'No'] } }] },
    { text: 'Thanks.' },
  ]);
  await openFlow();
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  // The page's own ✦ template request, shown on the page too (its values drawn by their words), not in the dialog;
  // not sent here.
  await until(() => byKey('as-look-cancel'), 'the template request’s card');
  assert.equal(byKey('as-pending-title').textContent, 'Check what the AI gets to make the template');
  assert.equal(doc.querySelector('[role=dialog]'), null, 'no dialog');
  assert.match(byKey('as-look-also').textContent, /^With it: .*\.$/);
  const shown = toPage.findLast((m) => m.type === 'powerloader:previewShow');
  assert.equal(shown.text, pageText, 'drawn on the page as it reads now');
  assert.match(shown.words.title, /what the AI gets to make the template/);
  byKey('as-look-cancel').click();
  await until(() => toPage.findLast((m) => m.type === 'powerloader:previewEnd')?.id === shown.id, 'the page put back');
  // The conversation stays on its tab, with the question; the page's editor is open in the Flow builder.
  await until(() => byKey('as-pending'), 'the question, on the assistant’s tab');
  assert.ok(byKey('as-pane'));
  assert.equal(doc.activeElement, byKey('as-pending-title'));
  // Under the assistant's tab the page isn't marked: pick mode (the builder's outlines) is off.
  const picking = () => sentToPage.filter((t) => /^powerloader:pick(Start|Stop)$/.test(t)).at(-1) === 'powerloader:pickStart';
  assert.equal(picking(), false, 'no outlines on the page under the assistant’s tab');
  byKey('fv-tab-manual').click();
  await until(() => byKey('fl-step-body'), 'the page’s step open, in the Flow builder');
  await until(() => picking(), 'the outlines on, in the Flow builder');
  assert.ok(!byKey('as-pane'), 'not the conversation');
  assert.match(byKey('fv-tab-assistant').textContent, /asks you/, 'the assistant’s tab says it is waiting');
  byKey('fv-tab-assistant').click();
  await until(() => byKey('as-option-0'), 'back to the question');
  await until(() => !picking(), 'the outlines off again under the assistant’s tab');
  // GOV.UK radios, one answer, the last always Something else.
  assert.deepEqual(all('[data-key="as-pending"] input').map((i) => [i.type, i.labels[0]?.textContent]), [['radio', 'Yes'], ['radio', 'No'], ['radio', 'Something else']]);
  assert.equal(byKey('as-pending').querySelector('legend').textContent, 'Is the tenancy page the one in your tab?');
  byKey('as-option-0').click();
  byKey('as-answer-send').click();
  await until(() => /Thanks\./.test(byKey('as-log').textContent), 'the conversation goes on');
  assert.match(byKey('as-log').textContent, /The assistant couldn’t: The person didn’t send the template request/);
  assert.equal(gateway.requests.length, 3, 'nothing for the cancelled template request');
  assert.match(lastBody(2), /The person chose “Yes”/);
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  byKey('fl-page-done').click();
  await until(() => !byKey('fl-step-body') && byKey('proc-panel'), 'the steps, closed');
});

test('a case opening elsewhere closes the assistant', async () => {
  gateway = scriptedGateway([{ text: 'Ready.' }]);
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  await until(() => /Ready\./.test(byKey('as-log')?.textContent || ''), 'started');
  await browser.storage.local.set({ case: { id: 'c1', flowId: drafted.id, started: '2026-12-04T10:00:00.000Z' } });
  await until(() => !byKey('as-pane'), 'closed when the case opened');
  assert.equal(session.assistantOpen, undefined, 'nothing to carry on');
  await browser.storage.local.remove('case');
  delete local.case;
  await setSettings({});
});

test('the sidebar closing mid-conversation: opened again, it says so, and carries on from the flow as it is', async () => {
  gateway = scriptedGateway([{ text: 'Ready.' }, { text: 'Carrying on from the draft.' }]);
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  await until(() => /Ready\./.test(byKey('as-log')?.textContent || ''), 'started');
  assert.equal(byKey('as-about').textContent, 'Work with the assistant to build a flow from the Rent support review procedure. This conversation is lost when the sidebar closes.');
  assert.deepEqual(session.assistantOpen, { flowId: drafted.id }, 'the flow it is open on, for the browser session');
  // The sidebar closes: its page goes, and the conversation with it. The next one starts afresh.
  asUi.session.close();
  Object.assign(asUi, { flowId: null, session: null, starting: false, log: [], pending: null, view: null });
  await resumeAssistant(ctx());
  const card = await until(() => byKey('as-interrupted'), 'the conversation, said to have ended');
  assert.match(card.textContent, /What the assistant changed in the flow is kept/);
  assert.match(byKey('as-resume-todo').textContent, /^\d+ pages? of \d+ (isn’t|aren’t) made and tested yet\.$/);
  assert.equal(doc.activeElement, byKey('as-resume'), 'focus on carrying on');
  assert.match(doc.getElementById('announce').textContent, /ended when the sidebar closed/);
  const before = gateway.requests.length;
  byKey('as-resume').click();
  await until(() => /Carrying on from the draft/.test(byKey('as-log')?.textContent || ''), 'carried on');
  // A new conversation, told that an earlier one ended and that the draft holds what it changed.
  assert.match(JSON.stringify(gateway.requests[before].body.messages), /Help me carry on grounding this draft flow\. An earlier conversation/);
  assert.match(byKey('as-log').textContent, /Carried on with the assistant on this flow/);
  assert.deepEqual(session.assistantOpen, { flowId: drafted.id });
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  assert.equal(session.assistantOpen, undefined, 'closed by the person: nothing to carry on');
  // Not now: the offer goes, and the flow's tabs are as usual.
  await browser.storage.session.set({ assistantOpen: { flowId: drafted.id } });
  await resumeAssistant(ctx());
  (await until(() => byKey('as-resume-not-now'), 'offered again')).click();
  await until(() => !byKey('as-interrupted') && byKey('fv-tab-manual')?.getAttribute('aria-selected') === 'true', 'gone');
  assert.equal(session.assistantOpen, undefined);
  // A flow no longer on this computer: nothing to say.
  await browser.storage.session.set({ assistantOpen: { flowId: 'f-gone' } });
  await resumeAssistant(ctx());
  assert.equal(asUi.interrupted, null);
  assert.equal(session.assistantOpen, undefined);
});

test('the assistant asks for a page and waits: It’s open shows the person what it will see, and the turn goes on', async () => {
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Please open a tenancy from the partner portal.', page: 'p-s15' } }] },
    { text: 'That’s the tenancy page.' },
  ]);
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  await until(() => byKey('as-pending'), 'the request');
  assert.equal(doc.activeElement, byKey('as-pending-title'), 'focus on the request');
  assert.equal(byKey('as-pending-title').textContent, 'Open a page in your tab');
  assert.match(byKey('as-pending').textContent, /Please open a tenancy from the partner portal\./);
  assert.doesNotMatch(byKey('as-pending').textContent, /This tab:/, 'the tab’s title is in Firefox’s title bar, not repeated');
  assert.equal(byKey('as-message'), null, 'no message box: the answer is the request’s');
  assert.equal(byKey('as-working'), null, 'not working while the assistant waits for the person');
  assert.ok(byKey('as-stop'), 'Stop is still there');
  byKey('as-open-done').click();
  const look = await letPageIn();
  assert.equal(look.shown.text, 'Tenancy\nMonthly rent (£) 850.00');
  await until(() => /That’s the tenancy page\./.test(byKey('as-log').textContent), 'the conversation goes on');
  const bubbles = [...byKey('as-log').children].map((li) => [li.className, li.textContent]);
  const asked = bubbles.findIndex(([c, t]) => c === 'as-them' && /Please open a tenancy/.test(t));
  assert.ok(asked > 0, 'the request, kept as the assistant’s bubble');
  assert.equal(bubbles[asked + 1][0], 'as-you', 'then the person’s answer, on their side');
  assert.match(bubbles[asked + 1][1], /^You: It’s open: Tenancy HH-10234\./);
  assert.equal(bubbles.at(-1)[0], 'as-them');
  // Made from the tab for the assistant's request: still as drafted, so it can still be split or merged (E5-12).
  const made = flowNow().pages.find((p) => p.id === 'p-s15');
  assert.ok(made.draft, 'made from the tab');
  assert.equal(made.drafted, true);
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
});

test('a look shown on the page: a value clicked there switched, the exact text, a page that changed; not let in, nothing of it is sent; where the page can’t show it, the dialog', async () => {
  pageText = 'Tenancy\nMonthly rent (£) 850.00\nContact jo.bloggs@example.org';
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Please open a tenancy from the partner portal.', page: 'p-s15' } }] },
    { text: 'All right, I won’t read it.' },
    { calls: [{ name: 'open_page', args: { request: 'Please open the tenancy again.', page: 'p-s15' } }] },
    { text: 'Read it.' },
  ]);
  try {
    (await until(() => byKey('proc-assistant'), 'offered')).click();
    await startSent();
    (await until(() => byKey('as-open-done'), 'the request')).click();
    await until(() => byKey('as-look-send'), 'the look’s card');
    const shown = toPage.findLast((m) => m.type === 'powerloader:previewShow');
    assert.equal(shown.text, pageText);
    const at = pageText.indexOf('jo.bloggs');
    assert.deepEqual(shown.spans.map(({ start, end, redact, label, toggle }) => ({ start, end, redact, label, toggle })), [{ start: at, end: at + 'jo.bloggs@example.org'.length, redact: true, label: 'Email 1', toggle: true }]);
    assert.match(byKey('as-pending').textContent, /1 value redacted/);
    assert.match(byKey('as-look-covered').textContent, /jo\.bloggs@example\.org → Email 1/);
    // A click on the page: from another tab, or for another look, it is ignored.
    const key = shown.spans[0].key;
    fromPage({ type: 'powerloader:previewToggle', id: 'another', key });
    browser.runtime.onMessage.listeners.forEach((fn) => fn({ type: 'powerloader:previewToggle', id: shown.id, key }, { tab: { id: 99 } }));
    await tick();
    assert.equal(byKey('as-look-plain'), null, 'nothing switched');
    fromPage({ type: 'powerloader:previewToggle', id: shown.id, key });
    await until(() => byKey('as-look-plain'), 'switched from the page');
    assert.match(byKey('as-pending').textContent, /1 sent as written/);
    const update = await until(() => toPage.findLast((m) => m.type === 'powerloader:previewUpdate'), 'the page told');
    assert.equal(update.id, shown.id);
    assert.equal(update.spans[0].redact, false, 'the page draws it as sent as written');
    // Switched back in the card.
    byKey(`as-look-switch-${key}`).click();
    await until(() => !byKey('as-look-plain'), 'redacted again');
    await until(() => toPage.findLast((m) => m.type === 'powerloader:previewUpdate').spans[0].redact === true, 'the page told again');
    // Text the person selected on the page and redacted there: added, covered, its kind theirs to choose.
    fromPage({ type: 'powerloader:previewRedact', id: shown.id, text: 'Monthly rent' });
    await until(() => toPage.findLast((m) => m.type === 'powerloader:previewUpdate')?.spans.some((x) => x.start === pageText.indexOf('Monthly rent') && x.redact && /^Reference \d$/.test(x.label)), 'covered on the page');
    assert.match(byKey('as-look-covered').textContent, /Monthly rent → Reference \d/);
    const kind = byKey('as-look-covered').querySelector('select');
    kind.value = 'person_name';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    await until(() => /Monthly rent → Name \d/.test(byKey('as-look-covered').textContent), 'its kind changed');
    // Sent as written again: simply not redacted, as before (no outline as a value found and sent as written).
    [...byKey('as-look-covered').querySelectorAll('li')].find((li) => /Monthly rent/.test(li.textContent)).querySelector('[data-key^="as-look-switch-"]').click();
    await until(() => !/Monthly rent/.test(byKey('as-look-covered')?.textContent || ''), 'not redacted');
    assert.doesNotMatch(byKey('as-look-plain')?.textContent || '', /Monthly rent/);
    await until(() => !toPage.findLast((m) => m.type === 'powerloader:previewUpdate').spans.some((x) => x.start === pageText.indexOf('Monthly rent')), 'not drawn on the page');
    // The exact text: the dialog on the same choices; cancelled, back to the card.
    byKey('as-look-exact').click();
    const dlg = await until(() => doc.querySelector('[role=dialog]'), 'the exact text');
    assert.match(dlg.textContent, /\(£\) 850\.00/);
    [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click();
    await until(() => !doc.querySelector('[role=dialog]') && byKey('as-look-send'), 'the card again');
    // The page changed under it: sent only from the exact text.
    fromPage({ type: 'powerloader:previewChanged', id: shown.id });
    await until(() => byKey('as-look-changed'), 'said');
    assert.equal(byKey('as-look-send').disabled, true);
    byKey('as-look-cancel').click();
    await until(() => /All right, I won’t read it\./.test(byKey('as-log').textContent), 'the turn goes on');
    assert.equal((await until(() => toPage.findLast((m) => m.type === 'powerloader:previewEnd'), 'the page put back')).outcome, 'cancelled');
    assert.match(byKey('as-log').textContent, /You: Didn’t send it the page\./);
    assert.doesNotMatch(JSON.stringify(gateway.requests.map((r) => r.body)), /850\.00|Contact jo|jo\.bloggs/, 'nothing of the page sent');
    // Where the page can't show it: the dialog, as before.
    showFails = true;
    type(await until(() => byKey('as-message'), 'the message box'), 'Try again');
    byKey('as-send').click();
    (await until(() => byKey('as-open-done'), 'asked again')).click();
    const fallback = await until(() => doc.querySelector('[role=dialog]'), 'the dialog');
    assert.match(fallback.textContent, /jo\.bloggs@example\.org/);
    byKey('px-send').click();
    await until(() => /Read it\./.test(byKey('as-log').textContent), 'read');
    const sent = JSON.stringify(gateway.requests.at(-1).body);
    assert.match(sent, /\(£\) 850\.00/);
    assert.ok(!sent.includes('jo.bloggs@example.org'), 'the email redacted');
  } finally {
    pageText = 'Tenancy\nMonthly rent (£) 850.00';
    showFails = false;
    byKey('as-close')?.click();
    await until(() => !byKey('as-pane'), 'closed');
  }
});

test('a request from the tab: drawn by its words for a template; exactly one let in already isn’t asked about again', async () => {
  const { lookPresenter } = await import('../../extension/sidebar/look.js');
  const { prepare, review } = await import('../../extension/lib/ai/boundary.js');
  const { effectiveSettings } = await import('../../extension/lib/privacy-detect.js');
  const text = 'Client\nName\tSophie Harrison\nEmail\tsophie@example.org\nNotes about Sophie Harrison';
  const state = () => prepare({ purpose: 'profile', title: 't', parts: [{ id: 'meta', label: 'Page', kind: 'text', text: 'Title: Client' }, { id: 'html', label: 'Reduced page HTML', kind: 'html', text: '<td>Sophie Harrison</td><td>sophie@example.org</td><p>Notes about Sophie Harrison</p>' }], compose: () => [] },
    { known: [{ category: 'person_name', text: 'Sophie Harrison' }, { category: 'email', text: 'sophie@example.org' }], patterns: [], modelSpans: {}, settings: effectiveSettings({}), identifierTypes: {}, model: { ready: true } });
  const approved = new Set();
  const asked = [];
  const present = lookPresenter({ tab: { id: page.id, url: page.url }, page: text, ask: async (p) => { asked.push(p); return true; }, context: ctx, match: true, approved });
  const dialog = async () => { throw new Error('no dialog'); };
  assert.equal(await present(state(), { review, dialog }), true);
  const shown = toPage.findLast((m) => m.type === 'powerloader:previewShow');
  const at = (v, from = 0) => text.indexOf(v, from);
  assert.deepEqual(shown.spans.map((x) => [x.start, x.end, x.label]), [
    [at('Sophie Harrison'), at('Sophie Harrison') + 15, 'Name 1'], [at('sophie@'), at('sophie@') + 18, 'Email 2'], [at('Sophie Harrison', 20), at('Sophie Harrison', 20) + 15, 'Name 1'],
  ], 'each value wherever its words are on the page');
  assert.equal(asked.length, 1);
  // The same request again, exactly: let in without asking.
  assert.equal(await present(state(), { review, dialog }), true);
  assert.equal(asked.length, 1, 'not asked twice');
  // Something else in it: asked.
  const other = state();
  other.over[review(other).parts[1].findings[0].key] = false;
  await present(other, { review, dialog });
  assert.equal(asked.length, 2);
});

test('a template request on a page just let in, unchanged: the person’s choices carried over, not asked again', async () => {
  const { lookPresenter } = await import('../../extension/sidebar/look.js');
  const { prepare, review } = await import('../../extension/lib/ai/boundary.js');
  const { effectiveSettings } = await import('../../extension/lib/privacy-detect.js');
  const text = 'Client\nName\tSophie Harrison\nCase type\tTenancy sustainment\nAllocated worker\tB. Officer';
  const context = (extra = []) => ({ known: [{ category: 'person_name', text: 'Sophie Harrison' }, ...extra], patterns: [], modelSpans: {}, settings: effectiveSettings({}), identifierTypes: {}, model: { ready: true } });
  const pages = new Map();
  const approved = new Set();
  const asked = [];
  const tab = { id: page.id, url: page.url };
  const dialog = async () => { throw new Error('no dialog'); };
  // The look: the person redacts the worker's name on the page, then sends it.
  const look = prepare({ purpose: 'assistant-look', title: 't', parts: [{ id: 'page', label: 'p', kind: 'text', text: `The page at x\n\n${text}` }], compose: () => [] }, context());
  const showLook = lookPresenter({ tab, page: text, ask: async (p) => { asked.push(p); p.look.state.extra.push({ text: 'B. Officer', category: 'person_name' }); return true; }, context: ctx, approved, pages });
  assert.equal(await showLook(look, { review, dialog }), true);
  // The template request on it: the same choices, nothing new sent as written, so not asked.
  const template = (t = text) => prepare({ purpose: 'profile', title: 't', parts: [{ id: 'meta', label: 'Page', kind: 'text', text: 'Title: Client' }, { id: 'html', label: 'Reduced page HTML', kind: 'html', text: `<td>Sophie Harrison</td><td>Tenancy sustainment</td><td>B. Officer</td>${t === text ? '' : '<td>Priority</td><td>High</td>'}` }], compose: () => [] }, context());
  const showTemplate = (t = text) => lookPresenter({ tab, page: t, ask: async (p) => { asked.push(p); return true; }, context: ctx, match: true, approved, pages });
  const st = template();
  assert.equal(await showTemplate()(st, { review, dialog }), true);
  assert.equal(asked.length, 1, 'not asked twice for the same page');
  const sent = review(st).parts[1].sent;
  assert.doesNotMatch(sent, /B\. Officer|Sophie Harrison/, 'what the person redacted on the page is redacted here too');
  // The page changed since: asked, with what the person chose on it still chosen.
  const changed = `${text}\nPriority\tHigh`;
  const st2 = template(changed);
  await showTemplate(changed)(st2, { review, dialog });
  assert.equal(asked.length, 2);
  assert.doesNotMatch(review(st2).parts[1].sent, /B\. Officer/);
});

test('views of a page: redaction wins where looks disagree; another person’s look at the same address, another case or another hash, and earlier views don’t go', async () => {
  const { lookPresenter } = await import('../../extension/sidebar/look.js');
  const { prepare, review } = await import('../../extension/lib/ai/boundary.js');
  const { effectiveSettings } = await import('../../extension/lib/privacy-detect.js');
  const context = () => ({ known: [], patterns: [], modelSpans: {}, settings: effectiveSettings({}), identifierTypes: {}, model: { ready: true } });
  const dialog = async () => { throw new Error('no dialog'); };
  const tab = { id: page.id, url: `${page.url}#x` };
  const lookAt = async (pages, text, { redact = [], plain = [], at = tab, caseCtx = ctx } = {}) => {
    const st = prepare({ purpose: 'assistant-look', title: 't', parts: [{ id: 'page', label: 'p', kind: 'text', text: `The page at x\n\n${text}` }], compose: () => [] }, context());
    return lookPresenter({ tab: at, page: text, context: caseCtx, approved: new Set(), pages, ask: async (p) => {
      for (const t of redact) p.look.state.extra.push({ text: t, category: 'person_name' });
      for (const f of review(p.look.state).parts[0].findings) if (plain.includes(f.text)) p.look.state.over[f.key] = false;
      return true;
    } })(st, { review, dialog });
  };
  // Contacts keeps "Jordan" (an emergency contact) redacted; Summary ("Jordan Road" depot) sends it as written.
  const pages = new Map();
  await lookAt(pages, 'Contacts\nEmergency contact Jordan\nPhone 07700 900123', { redact: ['Jordan'] });
  await lookAt(pages, 'Summary\nDepot Jordan Road\nPhone 07700 900123', { redact: ['Jordan'] });
  const entry = pages.get(page.url.split('#')[0]);
  for (const v of entry.views) v.decided.set('Jordan', v.page.startsWith('Summary') ? false : true);
  entry.decided.set('Jordan', false);
  entry.redacted = entry.redacted.filter((x) => x.text !== 'Jordan');
  const asked = [];
  const st = prepare({ purpose: 'profile', title: 't', parts: [{ id: 'html', label: 'h', kind: 'html', text: '<p>Depot Jordan Road</p>' }, { id: 'view1', label: 'v (at 10:00)', kind: 'html', text: '<dt>Emergency contact</dt><dd>Jordan</dd>' }], compose: () => [] }, context());
  assert.equal(await lookPresenter({ tab, page: entry.page, context: ctx, match: true, approved: new Set(), pages, ask: async (p) => { asked.push(p); return true; } })(st, { review, dialog }), true);
  assert.equal(asked.length, 1, 'asked: another view goes');
  assert.doesNotMatch(review(st).parts[1].sent, /Jordan/, 'redacted in the view: redaction wins');
  // Another person at the same address (nothing redacted in common): the earlier views go.
  await lookAt(pages, 'Contacts\nEmergency contact Sam\nPhone 07700 900999', { redact: ['Sam'] });
  assert.deepEqual(pages.get(page.url.split('#')[0]).views.map((v) => v.page.split('\n')[0]), ['Contacts'], 'only the new person’s view');
  assert.match(pages.get(page.url.split('#')[0]).views[0].page, /Sam/);
  // Another case open: likewise.
  const other = () => ({ ...ctx(), data: { ...ctx().data, case: { id: 'another-case' } } });
  await lookAt(pages, 'Summary\nPhone 07700 900999', { caseCtx: other });
  assert.deepEqual(pages.get(page.url.split('#')[0]).views.map((v) => v.page.split('\n')[0]), ['Summary']);
  // Each view keeps its full address, hash and all, for the sidebar to send only those at the address open now.
  assert.equal(pages.get(page.url.split('#')[0]).views[0].url, tab.url);
});

test('views of a page: a text redacted in another view is redacted everywhere, but inside the labels and headings where it was a label word (R5-1)', async () => {
  const { lookPresenter } = await import('../../extension/sidebar/look.js');
  const { prepare, review } = await import('../../extension/lib/ai/boundary.js');
  const { effectiveSettings } = await import('../../extension/lib/privacy-detect.js');
  const context = () => ({ known: [], patterns: [], modelSpans: {}, settings: effectiveSettings({}), identifierTypes: {}, model: { ready: true } });
  const dialog = async () => { throw new Error('no dialog'); };
  // An earlier look redacted the History cells "Employment" (a label word there: not inside its labels and heading)
  // and "Universal Credit", the line values "Beacon Bakery" and "Kwesi Mensah", and the Member cell "Kwesi".
  const text = 'Employment and income\nEmployment status\nEmployed\nType\tEmployer or benefit\nEmployment\tBeacon Bakery';
  const redacted = [{ text: 'Employment', category: 'reference', notIn: ['Employment and income', 'Employment status'] }, { text: 'Universal Credit', category: 'reference' },
    { text: 'Beacon Bakery', category: 'reference' }, { text: 'Kwesi Mensah', category: 'reference' }, { text: 'Kwesi', category: 'reference' }];
  const view = { page: text, url: page.url, caseId: ctx().data?.case?.id || null, at: Date.now(), decided: new Map(redacted.map((x) => [x.text, true])), extra: [], redacted, pairs: {}, name: null, staff: [] };
  const pages = new Map([[page.url, { page: text, decided: new Map(view.decided), extra: [], redacted, views: [view] }]]);
  const html = '<h1>Employment and income</h1><dl><dt>Employment status</dt><dd>Employed</dd></dl><table><tr><td>Employment</td><td>Beacon Bakery</td></tr><tr><td>Benefit</td><td> Universal Credit </td></tr></table>'
    + '<p>Works at Beacon Bakery on weekends, ask Kwesi Mensah to confirm. Employment checked.</p><h2>Kwesi benefits</h2>';
  const st = prepare({ purpose: 'profile', title: 't', parts: [{ id: 'html', label: 'h', kind: 'html', text: html }, { id: 'view1', label: 'v (at 10:00)', kind: 'html', text: html }], compose: () => [] }, context());
  assert.equal(await lookPresenter({ tab: { id: page.id, url: page.url }, page: text, context: ctx, match: true, approved: new Set(), pages, ask: async () => true })(st, { review, dialog }), true);
  for (const sent of review(st).parts.map((p) => p.sent)) {
    assert.match(sent, /<h1>Employment and income<\/h1>/, 'the heading as written');
    assert.match(sent, /<dt>Employment status<\/dt>/, 'the label as written');
    assert.doesNotMatch(sent, /<td>Employment<\/td>|Universal Credit|Employment checked/, 'the cells, and the label word in prose, redacted');
    assert.doesNotMatch(sent, /Beacon Bakery|Kwesi/, 'a line’s values and a person’s name redacted everywhere: prose, a heading');
  }
});

test('a question with several answers: GOV.UK checkboxes, Something else opening a box; then Check the flow, opening the Flow builder', async () => {
  gateway = scriptedGateway([
    { calls: [{ name: 'ask_user', args: { question: 'Which teams get the referral?', options: ['Money advice', 'Tenancy sustainment'], multiple: true } }], usage: { input: 23456, output: 100 } },
    { text: 'Done for now.\n\n- **Two** pages made' },
  ]);
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  await until(() => byKey('as-option-other'), 'the question');
  assert.deepEqual(all('[data-key="as-pending"] input').map((i) => i.type), ['checkbox', 'checkbox', 'checkbox']);
  assert.match(byKey('as-pending').textContent, /Select all that apply\./);
  assert.equal(byKey('as-other'), null, 'no box until Something else is ticked');
  byKey('as-option-1').click();
  byKey('as-option-other').click();
  const box = await until(() => byKey('as-other'), 'the box under Something else');
  assert.equal(box.localName, 'textarea', 'a long answer wraps');
  assert.equal(byKey('as-option-other').getAttribute('aria-expanded'), 'true');
  byKey('as-answer-send').click();
  assert.ok(byKey('as-pending'), 'not sent with the box empty');
  type(box, 'And the area team');
  byKey('as-answer-send').click();
  assert.equal(byKey('as-check'), null, 'not while the person is asked');
  await until(() => byKey('as-check'), 'Check the flow, once the turn has ended');
  assert.match(lastBody(1), /The person chose “Tenancy sustainment”, and answered: And the area team/);
  // The assistant's words as Markdown, as text nodes.
  assert.equal(byKey('as-log').querySelector('.as-md li b')?.textContent, 'Two');
  assert.match(byKey('as-check-flow').textContent, /In the flow builder, at the first page its checks name: /);
  assert.equal(byKey('as-check').textContent, 'Check the flow', 'the page’s name is beside the button, not on it');
  // How long the conversation is, as the AI measured it.
  // A ring beside Close: its share of the limit where old page reads are trimmed (200,000 tokens by default).
  assert.match(byKey('as-size').getAttribute('aria-label'), /^This conversation is about \d{2},000 tokens long, (\d+)% of 200,000\.$/);
  assert.equal(byKey('as-size').textContent, `${/(\d+)%/.exec(byKey('as-size').getAttribute('aria-label'))[1]}%`);
  byKey('as-check').click();
  await until(() => byKey('fv-tab-manual')?.getAttribute('aria-selected') === 'true' && byKey('fl-step-body'), 'the page, in the Flow builder');
  byKey('fv-tab-assistant').click();
  await until(() => byKey('as-close'), 'the conversation again');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  byKey('fl-page-done').click();
  await until(() => !byKey('fl-step-body') && byKey('proc-panel'), 'the steps, closed');
});

test('a start that can’t go as the settings redact it (the privacy model required, not ready) is shown; cancelled, nothing is sent', async () => {
  gateway = scriptedGateway([{ text: 'never' }]);
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: true, at: '2026-12-04T09:00:00.000Z' } });
  const policy = await getPolicy();
  policy.values.privacyModel.required = true;
  try {
    (await until(() => byKey('proc-assistant'), 'offered')).click();
    const dlg = await until(() => doc.querySelector('[role=dialog]'), 'the start preview');
    assert.match(dlg.textContent, /privacy model isn’t ready/);
    [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click();
    await until(() => !byKey('as-pane'), 'closed');
    assert.equal(gateway.requests.length, 0);
    assert.equal(doc.activeElement, byKey('proc-assistant'), 'focus back on the button');
  } finally { policy.values.privacyModel.required = false; }
});

test('Assistant’s notes on the Procedures tab: read, edited (checked for personal data), deleted', async () => {
  tabNamed('Northshire Handbook').click();
  await until(() => byKey('as-notes'), 'the notes');
  assert.match(byKey('as-notes').textContent, /Assistant’s notes · 1/);
  assert.match(byKey('as-notes').textContent, /A case is at \/demo\/cm\/case-\{id\}\.html/);
  byKey('as-note-edit-/memory/systems/cm.md').click();
  const box = await until(() => byKey('as-note-text'), 'the editor');
  assert.equal(doc.activeElement, box);
  type(box, 'The tenant’s NI number is QQ 12 34 56 C');
  byKey('as-note-save').click();
  await until(() => /personal data in the note/.test(doc.getElementById('announce')?.textContent || ''), 'refused');
  assert.match(local.assistantNotes['/memory/systems/cm.md'], /A case is at/);
  type(byKey('as-note-text'), '# Case management\n\nCases are at /demo/cm/case-{id}.html.');
  byKey('as-note-save').click();
  await until(() => /Cases are at/.test(local.assistantNotes['/memory/systems/cm.md'] || ''), 'saved');
  await until(() => byKey('as-note-delete-/memory/systems/cm.md'), 'drawn again');
  byKey('as-note-delete-/memory/systems/cm.md').click();
  const dlg = await until(() => doc.querySelector('[role=dialog]'), 'confirm');
  [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Delete note').click();
  await until(() => !local.assistantNotes['/memory/systems/cm.md'], 'deleted');
  await until(() => /Assistant’s notes · 0/.test(byKey('as-notes').textContent), 'none');
});

test('✦ Make a flow from this procedure: drafted, opened, and the assistant started on it at once', async () => {
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: true, at: '2026-12-04T09:00:00.000Z' } });
  gateway = scriptedGateway([{ text: 'Step 1 is on Case Manager. Where is it?' }]);
  tabNamed('Northshire Handbook').click();
  (await until(() => byKey('proc-open-library-change-of-circumstances'), 'the procedure')).click();
  const make = await until(() => byKey('proc-make'), 'its view');
  assert.equal(make.disabled, false);
  assert.equal(byKey('proc-make-by-rule'), null, 'no other way while the assistant is offered');
  make.click();
  // The start, sent without a preview; then the conversation, on the flow just made.
  assert.match(await startSent(), /# Change of circumstances/);
  await until(() => /Step 1 is on Case Manager/.test(byKey('as-log')?.textContent || ''), 'the assistant’s first message');
  const made = flowsOf(local).find((f) => f.procedure?.id === 'change-of-circumstances');
  assert.ok(made && byKey('as-pane'), 'the new flow, open, with the assistant');
  assert.equal(byKey('fv-tab-assistant').getAttribute('aria-selected'), 'true', 'the assistant is the tab in view');
  byKey('fv-tab-manual').click();
  await until(() => byKey('proc-panel'), 'the procedure’s panel, by hand');
  byKey('fv-tab-assistant').click();
  (await until(() => byKey('as-close'), 'the conversation again')).click();
  await until(() => byKey('fv-tab-manual')?.getAttribute('aria-selected') === 'true', 'closed: Build by hand in view');
  await until(() => !byKey('as-pane'), 'closed');
  await storeFlows(browser.storage.local, flowsOf(local).filter((f) => f !== made));
});

test('✦ Make a flow from this procedure says why when the assistant isn’t offered, and drafts without it', async () => {
  tabNamed('Northshire Handbook').click();
  (await until(() => byKey('proc-open-library-change-of-circumstances'), 'the procedure')).click();
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: false, why: 'The model answered without calling the tool.', at: '2026-12-04T09:00:00.000Z' } });
  await until(() => byKey('proc-make')?.disabled, 'not offered');
  assert.match(byKey('proc-make-why').textContent, /^Your model didn’t use tools when its connection was tested \(The model answered without calling the tool\)\. Open Settings, or make the draft without the assistant\.$/);
  const policy = await getPolicy();
  policy.values.gateway.assistant = false;
  await setSettings({ toolCalling: undefined });
  await until(() => /^Your organisation has turned off the assistant\. You can make the draft without the assistant\.$/.test(byKey('proc-make-why')?.textContent || ''), 'turned off');
  assert.equal(byKey('proc-make-settings'), null, 'nothing to change in Settings');
  delete policy.values.gateway.assistant;
  byKey('proc-make-by-rule').click();
  await until(() => byKey('proc-panel') && doc.activeElement === byKey('proc-panel-title'), 'the flow, at its panel');
  assert.equal(byKey('as-pane'), null, 'no assistant');
});

// New flow's steps (extension/sidebar/start-flow.js), from the list of flows.
async function newFlow() {
  (await until(() => tabNamed('Flows'), 'the sidebar')).click();
  const away = await until(() => byKey('fl-back-list') || byKey('fl-start-cancel') || byKey('fl-new'), 'a flow, the steps or the list');
  if (away !== byKey('fl-new')) away.click();
  (await until(() => byKey('fl-new'), 'the list')).click();
  await until(() => byKey('fl-start'), 'the first step');
}
const gatewayJson = (reply) => ({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(reply) } }] } });

test('New flow, step 1: the library’s procedures by source and its forms, to pick without searching; a procedure picked, the assistant starts on it', async () => {
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: true, at: '2026-12-04T09:00:00.000Z' } });
  gateway = scriptedGateway([{ text: 'Step 1 is on Case Manager. Where is it?' }]);
  await newFlow();
  assert.equal(byKey('fl-start-title').textContent, 'Step 1 of 3: Start from your library?');
  assert.equal(doc.activeElement, byKey('fl-start-title'));
  assert.equal(byKey('fl-start-step-library').getAttribute('aria-current'), 'step');
  assert.match(byKey('fl-start-step-describe').textContent, /Step 3 of 3, to come/);
  assert.equal(byKey('fl-start-skip').textContent, 'Continue without a procedure');
  assert.equal(byKey('fl-start-procedures').open, false, 'folded until opened');
  assert.equal(byKey('fl-start-forms').open, false);
  assert.match(byKey('fl-start-procedures').querySelector('summary').textContent, /Written procedures10/);
  assert.match(byKey('fl-start-group-northshire-handbook').textContent, /^Northshire Handbook10 procedures/);
  assert.equal(byKey('fl-start-page-group-northshire-handbook').textContent, '1–5 of 10', 'ten procedures: five at a time');
  const use = byKey('fl-start-use-library-change-of-circumstances');
  assert.equal(use.textContent, '✦ Use this', 'it starts the assistant');
  assert.ok(use.classList.contains('magic'));
  assert.ok(byKey('fl-start-form-dhp'), 'the library’s forms too');
  // Every procedure listed, with no search: the first five, then the rest on the next page.
  const listed = () => [...byKey('fl-start-group-northshire-handbook').querySelectorAll('[data-key^="fl-start-proc-"]')].map((li) => li.dataset.key.replace('fl-start-proc-library-', ''));
  assert.deepEqual(listed(), ['arrears-chase', 'arrears-recovery', 'change-of-circumstances', 'council-tax-support', 'hardship-fund']);
  byKey('fl-start-next-group-northshire-handbook').click();
  await until(() => byKey('fl-start-proc-library-rent-support-review'), 'the next page');
  assert.deepEqual(listed(), ['housing-costs-check', 'rent-support-review', 'tenancy-records-check', 'tenancy-support-award', 'tenancy-sustainment']);
  byKey('fl-start-prev-group-northshire-handbook').click();
  await until(() => byKey('fl-start-use-library-change-of-circumstances'), 'back to the first page');
  assert.ok(byKey('fl-start-filter'), 'ten procedures and the forms: a box to narrow them');
  byKey('fl-start-use-library-change-of-circumstances').click();
  assert.match(await startSent(), /# Change of circumstances/);
  await until(() => /Step 1 is on Case Manager/.test(byKey('as-log')?.textContent || ''), 'the assistant’s first message');
  const made = flowsOf(local).find((f) => f.procedure?.id === 'change-of-circumstances');
  assert.ok(made && made.procedure.from === 'library');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  await storeFlows(browser.storage.local, flowsOf(local).filter((f) => f !== made));
});

test('New flow, step 1: more than five procedures shown five at a time, Previous and Next', async () => {
  const imported = Array.from({ length: 7 }, (_, i) => ({ id: `imp-${i}`, doc: { ...RSR, id: `imp-${i}`, name: `Imported ${i + 1}` }, file: `imp-${i}.json`, importedAt: '2026-12-04T09:00:00.000Z' }));
  await browser.storage.local.set({ procedures: imported });
  await newFlow();
  const group = await until(() => byKey('fl-start-group-imported'), 'the imported ones');
  const names = () => [...group.querySelectorAll('li > b')].map((b) => b.textContent);
  assert.deepEqual(names(), ['Imported 1', 'Imported 2', 'Imported 3', 'Imported 4', 'Imported 5']);
  assert.equal(byKey('fl-start-page-group-imported').textContent, '1–5 of 7');
  assert.equal(byKey('fl-start-prev-group-imported').disabled, true);
  byKey('fl-start-procedures').open = true;
  byKey('fl-start-next-group-imported').click();
  await until(() => names()[0] === 'Imported 6', 'the next page');
  assert.deepEqual(names(), ['Imported 6', 'Imported 7']);
  assert.equal(byKey('fl-start-next-group-imported').disabled, true);
  assert.equal(doc.activeElement, byKey('fl-start-page-group-imported'), 'focus on where it is now');
  assert.equal(byKey('fl-start-procedures').open, true, 'kept open');
  byKey('fl-start-cancel').click();
  await browser.storage.local.remove('procedures');
  delete local.procedures;
});

test('New flow with a case open: the case is closed first, before any step', async () => {
  (await until(() => tabNamed('Flows'), 'the sidebar')).click();
  await browser.storage.local.set({ case: { id: 'c1', flowId: drafted.id, started: '2026-12-04T10:00:00.000Z', clips: [], forms: [], log: [] } });
  await until(() => ctx().data.case, 'the case open');
  (await until(() => byKey('fl-new'), 'the list')).click();
  const dialog = await until(() => doc.querySelector('[role=dialog]'), 'asked first');
  assert.match(dialog.textContent, /Close the open case first/);
  assert.equal(byKey('fl-start'), null, 'no step yet');
  byKey('fl-new-keep').click();
  await until(() => !doc.querySelector('[role=dialog]'), 'kept');
  assert.equal(byKey('fl-start'), null);
  // Discard it…: the case's own Discard dialog, and once it is discarded, the first step.
  const { act } = ctx();
  const discard = act.discard;
  const asked = [];
  act.discard = (opts) => { asked.push(opts); };
  byKey('fl-new').click();
  (await until(() => byKey('fl-new-discard'), 'asked again')).click();
  act.discard = discard;
  assert.equal(asked.length, 1, 'Discard asks first, as it does in Casework');
  await browser.storage.local.remove('case');
  delete local.case;
  await until(() => !ctx().data.case, 'the case gone');
  await asked[0].then();
  await until(() => byKey('fl-start'), 'then the first step');
  byKey('fl-start-cancel').click();
});

test('New flow, skipped to the name, ✦ described: the flow made with the description as its guidance, and the assistant starts on it, writes the steps and drafts the flow', async () => {
  const description = '1. Read the arrears on Harbour Homes\n2. Under £2,000\n3. Fill the DHP form';
  const steps = {
    summary: 'Help with rent arrears',
    systems: [{ id: 'hh', name: 'Harbour Homes' }],
    values: [{ id: 'rentArrears', name: 'Rent arrears', type: 'money' }],
    steps: [
      { id: 's1', kind: 'read', text: 'Read the arrears from the rent account.', system: 'hh', reads: ['rentArrears'] },
      { id: 's2', kind: 'check', text: 'Check the arrears are under £2,000.', check: { value: 'rentArrears', below: 2000 } },
      { id: 's3', kind: 'fill', text: 'Fill the DHP form.', fills: ['rentArrears'] },
    ],
  };
  gateway = scriptedGateway([
    // A note of several values: refused with the reason, for the assistant to fix; nothing changes.
    { calls: [{ name: 'write_steps', args: { ...steps, steps: [...steps.steps, { id: 's4', kind: 'note', text: 'Note it.', notes: ['rentArrears'] }] } }] },
    { calls: [{ name: 'write_steps', args: steps }] },
    { text: 'Where is Harbour Homes?' },
  ]);
  await newFlow();
  byKey('fl-start-skip').click();
  await until(() => byKey('fl-start-title')?.textContent === 'Step 2 of 3: Name the flow', 'the name');
  assert.equal(doc.activeElement, byKey('fl-start-name'));
  assert.equal(byKey('fl-start-skip'), null);
  assert.equal(byKey('fl-start-done-library').textContent, 'None');
  assert.equal(byKey('fl-start-describe-go').disabled, true, 'named first');
  type(byKey('fl-start-name'), 'Arrears help');
  await until(() => !byKey('fl-start-describe-go').disabled, 'named');
  byKey('fl-start-describe-go').click();
  await until(() => byKey('fl-start-title')?.textContent === 'Step 3 of 3: ✦ Describe it to the assistant', 'the description');
  assert.equal(byKey('fl-start-done-name').textContent, 'Arrears help');
  assert.doesNotMatch(byKey('fl-start-step-describe').textContent + byKey('fl-start-step-name').textContent, /procedure/i, 'the person asked for a flow');
  assert.equal(byKey('fl-start-send').disabled, true, 'nothing to send yet');
  type(byKey('fl-start-describe'), description);
  await until(() => !byKey('fl-start-send').disabled, 'ready');
  byKey('fl-start-send').click();
  // The start: the name, the description and the flow as it is, and no procedure.
  const start = await startSent();
  assert.match(start, /Help me build this flow\. It has no procedure and no steps yet/);
  assert.match(start, /Arrears help/);
  assert.match(start, /Under £2,000/);
  await until(() => /Where is Harbour Homes\?/.test(byKey('as-log')?.textContent || ''), 'the assistant’s first message');
  const refusal = JSON.stringify(gateway.requests[1].body.messages.at(-1));
  assert.match(refusal, /The steps can’t be used, so nothing changed: Step s4: notes must be a value id/);
  const made = flowsOf(local).find((f) => f.name === 'Arrears help');
  assert.equal(made.guidance, description, 'the guidance is the person’s own words');
  assert.equal(made.procedure.from, 'described');
  assert.equal(made.procedure.id, 'described-arrears-help');
  assert.deepEqual(made.procedure.doc.steps.map((x) => x.id), ['s1', 's2', 's3']);
  assert.deepEqual(made.pages.map((p) => p.role).sort(), ['input', 'output'], 'drafted from the steps, the blank pages gone');
  assert.ok(Object.hasOwn(made.fields, 'rentArrears'));
  assert.match(byKey('as-about').textContent, /build a flow from the steps from your description/);
  // Undo takes the steps back too.
  byKey('as-undo').click();
  await until(() => !flowsOf(local).find((f) => f.name === 'Arrears help').procedure, 'undone');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  await storeFlows(browser.storage.local, flowsOf(local).filter((f) => f.name !== 'Arrears help'));
});

test('New flow, Change and Cancel; built manually: an empty flow with the name typed, as before', async () => {
  await newFlow();
  byKey('fl-start-skip').click();
  await until(() => byKey('fl-start-change-library'), 'the name, with step 1 done');
  byKey('fl-start-change-library').click();
  await until(() => byKey('fl-start-title')?.textContent === 'Step 1 of 3: Start from your library?' && doc.activeElement === byKey('fl-start-title'), 'back');
  byKey('fl-start-cancel').click();
  await until(() => byKey('fl-new') && doc.activeElement === byKey('fl-new'), 'the list again');
  await newFlow();
  byKey('fl-start-skip').click();
  type(await until(() => byKey('fl-start-name'), 'the name'), 'Manual');
  byKey('fl-start-manual').click();
  await until(() => byKey('fl-name')?.value === 'Manual', 'the new flow, named');
  const made = flowsOf(local).find((f) => f.name === 'Manual');
  assert.ok(made && !made.procedure);
  // The assistant's tab is there on a flow built manually too, the flow builder chosen; started, it builds from
  // what the person tells it.
  assert.equal(byKey('fv-tab-manual').getAttribute('aria-selected'), 'true');
  gateway = scriptedGateway([{ text: 'How is the work done?' }]);
  byKey('fv-tab-assistant').click();
  (await until(() => byKey('as-start'), 'the assistant’s tab')).click();
  const start = await startSent();
  assert.match(start, /It has no procedure and no steps yet: I haven’t said how the work is done yet/);
  assert.match(start, /The flow is called “Manual”/);
  await until(() => /How is the work done\?/.test(byKey('as-log')?.textContent || ''), 'its first message');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  // A fresh conversation started with what the person types: the start leads with it, and it is their first line.
  gateway = scriptedGateway([{ text: 'Which page shows the tenancy type?' }]);
  byKey('fv-tab-assistant').click();
  assert.equal((await until(() => byKey('as-start'), 'the start again')).textContent, '✦ Start the assistant');
  byKey('as-request').focus();
  type(byKey('as-request'), 'Add a step to note the tenancy type');
  await until(() => byKey('as-start')?.textContent === '✦ Send to the assistant', 'the button says it sends');
  assert.equal(doc.activeElement, byKey('as-request'), 'still typing in the box');
  byKey('as-start').click();
  const asked = await startSent();
  assert.match(asked, /Do what I ask here, and only that[^]*Add a step to note the tenancy type[^]*The flow is called “Manual”/);
  assert.doesNotMatch(asked, /Help me build this flow/);
  await until(() => /Which page shows the tenancy type\?/.test(byKey('as-log')?.textContent || ''), 'its answer');
  assert.match(byKey('as-log').textContent, /Add a step to note the tenancy type/);
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed again');
  byKey('fv-tab-assistant').click();
  await until(() => byKey('as-request'), 'the box back');
  assert.equal(byKey('as-request').value, '', 'sent, so not kept');
  await storeFlows(browser.storage.local, flowsOf(local).filter((f) => f !== made));
});

test('New flow, step 1: a library form, copied with its templates, as Make a flow from a library form did', async () => {
  await newFlow();
  byKey('fl-start-use-form-dhp').click();
  await until(() => byKey('fl-name') && flowsOf(local).some((f) => f.name === 'Discretionary housing payment'), 'the flow, open');
  const made = flowsOf(local).find((f) => f.name === 'Discretionary housing payment');
  assert.ok(made.pages.some((p) => p.role === 'output' && p.draft), 'the form, with its template');
  assert.equal(byKey('fl-lib-form'), null, 'no other place to do it');
  await storeFlows(browser.storage.local, flowsOf(local).filter((f) => f !== made));
});

test('It’s open for a page made but never tested, now open on another page (the notice, not the tenancy): made again from the tab; one tested OK stays', async () => {
  const { pageToMakeHere } = await import('../../extension/sidebar/flows.js');
  const tenancy = 'https://hh.example/tenancy-HH-1.html';
  const notice = 'https://hh.example/notice-HH-1.html';
  const page = { id: 'p-s7', role: 'input', name: 'Possession notice', draft: newPageDraft({ url: tenancy, title: 'Tenancy', from: 'you' }) };
  const at = (url) => ({ data: { flows: [{ id: 'f1', pages: [page], fields: {} }] }, ui: { page: { url }, info: {} } });
  assert.equal(pageToMakeHere(at(tenancy), 'f1', 'p-s7'), null, 'open where it was made: nothing to make');
  assert.equal(pageToMakeHere(at(notice), 'f1', 'p-s7'), page, 'open on another page: made again from it');
  page.draft.tested = { ok: true, fields: {}, leaks: [] };
  assert.equal(pageToMakeHere(at(notice), 'f1', 'p-s7'), null, 'tested OK: stays as it is');
});

test('A page made after others were tested: its address uses their values (this flow’s fields, kept in memory only, forgotten with the case or the flow), and says what a case can’t open', async () => {
  const { knownValues, rememberValues, addressNote, forgetValues } = await import('../../extension/sidebar/flows.js');
  const fields = { clientId: { label: 'Client ID' }, nino: { label: 'NI number', type: 'nino' }, claimNo: { label: 'Claim number' }, tenancyRef: { label: 'Landlord reference' } };
  const flow = { id: 'f-addr', fields, pages: ['p-case', 'p-claim', 'p-plan', 'p-rent', 'p-case2'].map((id) => ({ id, role: 'input', name: id })) };
  const other = { id: 'f-other', fields, pages: [{ id: 'p-x', role: 'input', name: 'x' }] };
  const context = { data: { flows: [flow, other], case: null } };
  rememberValues(context, flow, 'p-case', { clientId: { count: 1, value: 'NC-7497' }, nino: { count: 1, value: 'qq 86 58 75 b' }, surname: { count: 1, value: 'Kowalska' }, rows: { rows: true, count: 3 }, none: { count: 0, value: '' } });
  rememberValues(context, flow, 'p-claim', { claimNo: { count: 1, value: 'CL-28554' } });
  assert.deepEqual(knownValues(context, 'f-addr', 'p-claim'), { clientId: 'NC-7497', nino: 'qq 86 58 75 b' }, 'never its own page’s, a field not the flow’s, a list or a value not found; as read, as a clip keeps it');
  assert.deepEqual(knownValues(context, 'f-other', 'p-x'), {}, 'another flow’s are its own');
  bindPage(flow, 'p-plan', { url: 'http://localhost:8787/demo/plans/clients/NC-7497/claims/CL-28554.html', title: 'Plan', known: knownValues(context, 'f-addr', 'p-plan') });
  assert.equal(flow.pages[2].draft.profile.urlPattern, 'http://localhost:8787/demo/plans/clients/{clientId}/claims/{claimNo}.html');
  const rents = flow.pages[3];
  rents.draft = newPageDraft({ url: 'http://localhost:8787/demo/rents/statement/0037571.html', title: 'Rent' });
  rents.draft.tested = { ok: true, url: 'http://localhost:8787/demo/rents/statement/0037571.html' };
  rememberValues(context, flow, 'p-case2', { tenancyRef: { count: 1, value: 'HH-37571' } });
  assert.deepEqual(addressNote(context, 'f-addr', rents), { vars: [], ref: true, same: false, yourself: false, unknown: false, padded: [], ambiguous: false, shown: false, held: false }, 'leading zeros: written by filters now, so nothing is unknown');
  assert.equal(readdress(rents.draft, rents.draft.tested.url, knownValues(context, 'f-addr', 'p-rent')), true);
  assert.equal(rents.draft.profile.urlPattern, 'http://localhost:8787/demo/rents/statement/{tenancyRef|digits|pad:7}.html', 'the tenancy number’s digits, padded to 7 (profile 3)');
  assert.deepEqual(addressNote(context, 'f-addr', rents), { vars: ['tenancyRef'], ref: false, same: false, yourself: false, unknown: false, padded: [], ambiguous: false, shown: false, held: false });
  // A case opened (or ended) since: what was read before is forgotten.
  context.data.case = { id: 'case-1', library: { commit: 'abc' } };
  assert.deepEqual(knownValues(context, 'f-addr', 'p-plan'), {}, 'forgotten when the case changes');
  context.data.case = null;
  rememberValues(context, flow, 'p-case', { clientId: { count: 1, value: 'NC-7497' } });
  forgetValues('f-addr');
  assert.deepEqual(knownValues(context, 'f-addr', 'p-plan'), {}, 'forgotten when the flow is deleted');
  rememberValues(context, flow, 'p-case', { clientId: { count: 1, value: 'NC-7497' } });
  context.data.flows = [other];
  assert.deepEqual(knownValues(context, 'f-addr', 'p-plan'), {}, 'a flow gone');
  // Another flow's open case lends nothing.
  context.data.flows = [flow];
  context.data.case = { id: 'case-2', library: { commit: 'flow-addr-extra-123abc' }, ref: 'X' };
  context.data.caseLib = { fields };
  assert.deepEqual(knownValues(context, 'f-addr', 'p-plan'), {}, 'a flow whose id only begins the same');
  // This flow's own case lends its values; when the sidebar loads with the case ended, what was read goes at once.
  const { forgetValuesBut } = await import('../../extension/sidebar/flows.js');
  const { newCase: startCase, setManual: typeIn } = await import('../../extension/lib/case.js');
  const own = { ...startCase({ commit: 'flow-addr-123abc', fields, forms: {} }, [], { noForms: true, id: 'case-3' }), library: { commit: 'flow-addr-123abc' } };
  typeIn(own, 'clientId', 'NC-1111');
  context.data.case = own;
  assert.deepEqual(knownValues(context, 'f-addr', 'p-plan'), { ref: '', clientId: 'NC-1111' });
  rememberValues(context, flow, 'p-case', { claimNo: { count: 1, value: 'CL-28554' } });
  forgetValuesBut(null, [flow]);
  context.data.case = null;
  assert.deepEqual(knownValues(context, 'f-addr', 'p-plan'), {}, 'forgotten when the case ended');
});

test('make_template with a value to bind: the template request carries the label just bound, though the sidebar hasn’t caught up yet', async () => {
  const { updateFlow } = await import('../../extension/lib/core.js');
  await updateFlow(drafted.id, (f) => { f.pages.find((p) => p.id === 'p-s15').draft = newPageDraft({ url: page.url, title: 'Tenancy' }); delete f.fields.monthlyRent?.bound; });
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: true, at: '2026-12-04T09:00:00.000Z' } });
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Open the tenancy.', page: 'p-s15' } }] },
    // From the binding on, the sidebar isn't told of the change until the template request has been sent.
    () => { hold(); return { calls: [{ name: 'make_template', args: { page: 'p-s15', values: { monthlyRent: 'Monthly rent (£)' } } }] }; },
    () => { release(); return { text: JSON.stringify({ name: 'Tenancy', fields: { monthlyRent: "page.valueFor('Monthly rent (£)') | number" } }) }; },
    { text: 'Done.' },
  ]);
  await openFlow();
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request')).click();
  await letPageIn();
  // The template request, on the page just let in: sent with the label the same call bound.
  await until(() => gateway.requests.length >= 3 || doc.querySelector('[role=dialog]') || /make the template/.test(byKey('as-pending-title')?.textContent || ''), `the template request (${gateway.requests.length} requests; ${byKey('as-log')?.textContent.slice(-300)})`);
  if (doc.querySelector('[role=dialog]')) byKey('px-send').click();
  else if (byKey('as-look-send')) byKey('as-look-send').click();
  const sent = await until(() => gateway.requests.find((r) => /Case fields:/.test(JSON.stringify(r.body))), 'the template request sent');
  assert.match(JSON.stringify(sent.body), /next to “Monthly rent \(£\)”/);
  await until(() => /Done\./.test(byKey('as-log').textContent), 'the conversation goes on');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
});
test('make_template on a page with tabs: the request holds every view of it the person let in, each as captured then, its redactions kept; one refused isn’t sent; the card says so', async () => {
  const { updateFlow } = await import('../../extension/lib/core.js');
  byKey('fl-page-done')?.click();
  await updateFlow(drafted.id, (f) => { f.pages.find((p) => p.id === 'p-s15').draft = newPageDraft({ url: page.url, title: 'Tenancy' }); });
  await setSettings({ toolCalling: { baseUrl: AI.baseUrl, model: AI.model, api: AI.api, ok: true, at: '2026-12-04T09:00:00.000Z' } });
  // Each tab of the record has its phone number at the top: the same record.
  const top = 'Call 07700 900123';
  const views = {
    summary: [`Tenancy\n${top}\nSummary\nMonthly rent (£) 850.00`, `<main><h1>Tenancy</h1><p>${top}</p><section aria-label="Summary"><p>Monthly rent (£) 850.00</p></section></main>`, []],
    // A note beside its label: redacted as a labelled value in the look, though nothing else would find it.
    identity: [`Tenancy\n${top}\nIdentity\nNI number QQ 12 34 56 C\nNote ask for the caretaker first`, `<main><h1>Tenancy</h1><p>${top}</p><section aria-label="Identity"><dl><dt>NI number</dt><dd>QQ 12 34 56 C</dd><dt>Note</dt><dd>ask for the caretaker first</dd></dl></section></main>`, ['ask for the caretaker first']],
    contact: [`Tenancy\n${top}\nContact\nEmail jo@example.org`, `<main><h1>Tenancy</h1><p>${top}</p><section aria-label="Contact"><dl><dt>Email</dt><dd>jo@example.org</dd></dl></section></main>`, []],
  };
  const show = (v) => { [pageText, captured] = views[v]; labelled.splice(0, labelled.length, ...views[v][2]); };
  show('identity');
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Open the Identity tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'open_page', args: { request: 'Open the Contact tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'open_page', args: { request: 'Open the Summary tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'make_template', args: { page: 'p-s15' } }] },
    { text: JSON.stringify({ name: 'Tenancy', fields: { monthlyRent: "page.valueFor('Monthly rent (£)') | number" } }) },
    { text: 'Done.' },
  ]);
  await openFlow();
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Identity')).click();
  await letPageIn();
  // The Contact tab: not let in.
  show('contact');
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Contact')).click();
  byKey(await until(() => byKey('as-look-cancel') && 'as-look-cancel', 'the look at Contact')).click();
  await until(() => gateway.requests.length >= 3, 'the refusal told');
  show('summary');
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Summary')).click();
  await letPageIn();
  // The page is as it was let in, but another view goes with it: the card is shown, saying so.
  await until(() => byKey('as-look-views') && /make the template/.test(byKey('as-pending-title')?.textContent || ''), 'the template request’s card');
  assert.match(byKey('as-look-views').textContent, /^Also sends an earlier view of this page you let it see \(\d\d:\d\d\)\.$/);
  byKey('as-look-send').click();
  const sent = JSON.stringify((await until(() => gateway.requests.find((r) => /Case fields:/.test(JSON.stringify(r.body))), 'the template request sent')).body);
  assert.match(sent, /aria-label=\\"Summary\\"/, 'the view open now');
  assert.match(sent, /aria-label=\\"Identity\\"[^]*NI number/, 'the Identity tab as it was let in');
  assert.doesNotMatch(sent, /QQ 12 34 56 C/, 'its NI number redacted, as in the look');
  assert.doesNotMatch(sent, /caretaker/, 'its note redacted, as in the look, though nothing finds it now');
  assert.doesNotMatch(sent, /Contact|jo@example/, 'not the view the person refused');
  await until(() => /Done\./.test(byKey('as-log').textContent), 'the conversation goes on');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  [pageText, captured] = ['Tenancy\nMonthly rent (£) 850.00', '<main><h1>Tenancy</h1><p>Monthly rent (£) 850.00</p></main>'];
  labelled.splice(0);
});
test('another person at the same address, sharing only who is signed in: their earlier view isn’t sent with the template request (R2-3)', async () => {
  const { updateFlow } = await import('../../extension/lib/core.js');
  byKey('fl-page-done')?.click();
  await updateFlow(drafted.id, (f) => { f.pages.find((p) => p.id === 'p-s15').draft = newPageDraft({ url: page.url, title: 'Tenancy' }); });
  const NOTE = 'Prefers visits after school run, ex partner not to be told new address';
  const views = {
    summary: ['Tenancy\nSigned in as Bea Officer\nTenant John Smith\nSummary\nMonthly rent (£) 850.00', '<main><h1>Tenancy</h1><p>Signed in as Bea Officer</p><p>Tenant John Smith</p><section aria-label="Summary"><p>Monthly rent (£) 850.00</p></section></main>', [{ text: '850.00', label: 'Monthly rent (£)', cell: false }, { text: 'John Smith', label: 'Tenant', cell: false }, { text: 'Bea Officer', label: 'Signed in as', cell: false }]],
    notes: [`Tenancy\nSigned in as Bea Officer\nTenant Maria Kowalska\nNotes\nCase note ${NOTE}`, `<main><h1>Tenancy</h1><p>Signed in as Bea Officer</p><p>Tenant Maria Kowalska</p><section aria-label="Notes"><dl><dt>Case note</dt><dd>${NOTE}</dd></dl></section></main>`, [{ text: NOTE, label: 'Case note', cell: false }, { text: 'Maria Kowalska', label: 'Tenant', cell: false }, { text: 'Bea Officer', label: 'Signed in as', cell: false }]],
  };
  const show = (v) => { [pageText, captured] = views[v]; labelled.splice(0, labelled.length, ...views[v][2]); };
  show('notes');
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Open the Notes tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'open_page', args: { request: 'Open the Summary tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'make_template', args: { page: 'p-s15' } }] },
    { text: JSON.stringify({ name: 'Tenancy', fields: { monthlyRent: "page.valueFor('Monthly rent (£)') | number" } }) },
    { text: 'Done.' },
  ]);
  await openFlow();
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Notes')).click();
  await letPageIn();
  show('summary');
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Summary')).click();
  await letPageIn();
  // The page now, as let in, and no other view: sent without asking again.
  const sent = JSON.stringify((await until(() => gateway.requests.find((r) => /Case fields:/.test(JSON.stringify(r.body))), 'the template request sent')).body);
  assert.doesNotMatch(sent, /aria-label=\\"Notes\\"/, 'Maria Kowalska’s Notes view isn’t sent with John Smith’s page');
  assert.ok(!sent.includes('school run'));
  await until(() => /Done\./.test(byKey('as-log').textContent), 'the conversation goes on');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  [pageText, captured] = ['Tenancy\nMonthly rent (£) 850.00', '<main><h1>Tenancy</h1><p>Monthly rent (£) 850.00</p></main>'];
  labelled.splice(0);
});
test('another person at the same address, their name a heading with no label, sharing only who is signed in: their earlier view isn’t sent (R3-2)', async () => {
  const { updateFlow } = await import('../../extension/lib/core.js');
  byKey('fl-page-done')?.click();
  await updateFlow(drafted.id, (f) => { f.pages.find((p) => p.id === 'p-s15').draft = newPageDraft({ url: page.url, title: 'Tenancy' }); });
  const NOTE = 'Prefers visits after school run, ex partner not to be told new address';
  const views = {
    summary: ['Tenancy\nSigned in as Bea Officer\nJohn Smith\nSummary\nMonthly rent (£) 850.00', '<main><h1>Tenancy</h1><p>Signed in as Bea Officer</p><h2>John Smith</h2><section aria-label="Summary"><p>Monthly rent (£) 850.00</p></section></main>', [{ text: '850.00', label: 'Monthly rent (£)', cell: false }, { text: 'Bea Officer', label: 'Signed in as', cell: false }]],
    notes: [`Tenancy\nSigned in as Bea Officer\nMaria Kowalska\nNotes\nCase note ${NOTE}`, `<main><h1>Tenancy</h1><p>Signed in as Bea Officer</p><h2>Maria Kowalska</h2><section aria-label="Notes"><dl><dt>Case note</dt><dd>${NOTE}</dd></dl></section></main>`, [{ text: NOTE, label: 'Case note', cell: false }, { text: 'Bea Officer', label: 'Signed in as', cell: false }]],
  };
  const show = (v) => { [pageText, captured] = views[v]; labelled.splice(0, labelled.length, ...views[v][2]); };
  show('notes');
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Open the Notes tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'open_page', args: { request: 'Open the Summary tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'make_template', args: { page: 'p-s15' } }] },
    { text: JSON.stringify({ name: 'Tenancy', fields: { monthlyRent: "page.valueFor('Monthly rent (£)') | number" } }) },
    { text: 'Done.' },
  ]);
  await openFlow();
  (await until(() => byKey('proc-assistant'), 'offered')).click();
  await startSent();
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Notes')).click();
  await letPageIn();
  show('summary');
  byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Summary')).click();
  await letPageIn();
  // The page now, as let in, and no other view: sent without asking again.
  const sent = JSON.stringify((await until(() => gateway.requests.find((r) => /Case fields:/.test(JSON.stringify(r.body))), 'the template request sent')).body);
  assert.doesNotMatch(sent, /aria-label=\\"Notes\\"/, 'Maria Kowalska’s Notes view isn’t sent with John Smith’s page');
  assert.ok(!sent.includes('school run'));
  await until(() => /Done\./.test(byKey('as-log').textContent), 'the conversation goes on');
  byKey('as-close').click();
  await until(() => !byKey('as-pane'), 'closed');
  [pageText, captured] = ['Tenancy\nMonthly rent (£) 850.00', '<main><h1>Tenancy</h1><p>Monthly rent (£) 850.00</p></main>'];
  labelled.splice(0);
});



test('a client’s name on a line that only mentions a team isn’t staff: another person’s view at the same address goes (R4-1)', async () => {
  const { lookPresenter } = await import('../../extension/sidebar/look.js');
  const { prepare, review } = await import('../../extension/lib/ai/boundary.js');
  const { effectiveSettings } = await import('../../extension/lib/privacy-detect.js');
  const known = [{ category: 'person_name', text: 'Maria Kowalska' }, { category: 'person_name', text: 'John Smith' }, { category: 'person_name', text: 'Bea Officer' }, { category: 'date', text: '12/12/2026' }, { category: 'reference', text: 'Harbour Homes' }];
  const context = () => ({ known, patterns: [], modelSpans: {}, settings: effectiveSettings({}), identifierTypes: {}, model: { ready: true } });
  const tab = { id: page.id, url: 'http://localhost:8787/demo/probe5.html' };
  const dialog = async () => { throw new Error('no dialog'); };
  const A = 'Maria Kowalska · Rent team\nLandlord Harbour Homes\nUpdated 12/12/2026\nNotes\nCase note Prefers visits after school run';
  const B = 'John Smith · Rent team\nLandlord Harbour Homes\nUpdated 12/12/2026\nSummary\nMonthly rent 850.00';
  const look = (t) => prepare({ purpose: 'assistant-look', title: 't', parts: [{ id: 'page', label: 'p', kind: 'text', text: `The page at x\n\n${t}` }], compose: () => [] }, context());
  const kept = async (texts) => {
    const pages = new Map();
    for (const t of texts) assert.equal(await lookPresenter({ tab, page: t, ask: async () => true, context: ctx, approved: new Set(), pages })(look(t), { review, dialog }), true);
    return pages.get(tab.url).views.map((v) => v.page.split('\n')[0]);
  };
  assert.deepEqual(await kept([A, B]), ['John Smith · Rent team'], 'Maria’s view goes');
  assert.deepEqual(await kept([A, B].map((x) => x.replace(' · Rent team', ''))), ['John Smith']);
  // A name after a staff label is staff: two tabs of one record, the same officer signed in, stay together.
  const tabs = ['Signed in as Bea Officer\nMaria Kowalska\nNotes', 'Officer: Bea Officer\nMaria Kowalska\nSummary'];
  assert.equal((await kept(tabs)).length, 2);
});

test('PROBE6: a labelled value of another view, repeated in prose in that view, is redacted in the prose too (R5-1)', async () => {
  const { updateFlow } = await import('../../extension/lib/core.js');
  byKey('fl-page-done')?.click();
  await updateFlow(drafted.id, (f) => { f.pages.find((p) => p.id === 'p-s15').draft = newPageDraft({ url: page.url, title: 'Tenancy' }); });
  const views = {
    summary: ['Tenancy\nHH-39455\nSummary\nMonthly rent (£) 850.00', '<main><h1>Tenancy</h1><p>HH-39455</p><section aria-label="Summary"><p>Monthly rent (£) 850.00</p></section></main>', [{ text: '850.00', label: 'Monthly rent (£)', cell: false }, { text: 'HH-39455', label: 'Reference', cell: false }]],
    work: ['Tenancy\nHH-39455\nWork\nEmployer Beacon Bakery\nCase note Works at Beacon Bakery on weekends, ask Kwesi Mensah to confirm', '<main><h1>Tenancy</h1><p>HH-39455</p><section aria-label="Work"><dl><dt>Employer</dt><dd>Beacon Bakery</dd><dt>Contact</dt><dd>Kwesi Mensah</dd></dl><p>Works at Beacon Bakery on weekends, ask Kwesi Mensah to confirm</p></section></main>', [{ text: 'Beacon Bakery', label: 'Employer', cell: false }, { text: 'Kwesi Mensah', label: 'Contact', cell: false }, { text: 'HH-39455', label: 'Reference', cell: false }]],
  };
  const show = (v) => { [pageText, captured, labelled] = views[v]; };
  show('work');
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Open the Work tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'open_page', args: { request: 'Open the Summary tab.', page: 'p-s15' } }] },
    { calls: [{ name: 'make_template', args: { page: 'p-s15' } }] },
    { text: JSON.stringify({ name: 'Tenancy', fields: { monthlyRent: "page.valueFor('Monthly rent (£)') | number" } }) },
    { text: 'Done.' },
  ]);
  try {
    if (byKey('fl-step-body')) { byKey('fl-page-done').click(); await until(() => !byKey('fl-step-body'), 'the steps, closed'); }
    (await until(() => byKey('proc-assistant'), 'offered')).click();
    await startSent();
    byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Work')).click();
    await letPageIn();
    assert.doesNotMatch(gateway.requests.map((r) => JSON.stringify(r.body)).join(''), /Beacon Bakery|Kwesi Mensah/, 'not in the look');
    show('summary');
    byKey(await until(() => byKey('as-open-done') && 'as-open-done', 'the request for Summary')).click();
    await letPageIn();
    for (let i = 0; i < 50 && !gateway.requests.some((r) => /Case fields:/.test(JSON.stringify(r.body))); i++) { byKey('as-look-send')?.click(); await new Promise((r) => setTimeout(r, 50)); }
    const sent = JSON.stringify((await until(() => gateway.requests.find((r) => /Case fields:/.test(JSON.stringify(r.body))), 'the template request sent')).body);
    assert.ok(sent.includes('aria-label=\\"Work\\"'), 'the Work view goes');
    assert.deepEqual(sent.match(/Beacon Bakery|Kwesi Mensah/g) || [], [], 'nor in the template request: the dd’s or the note’s');
  } finally {
    byKey('as-close')?.click();
    [pageText, captured, labelled] = ['Tenancy\nMonthly rent (£) 850.00', '<main><h1>Tenancy</h1><p>Monthly rent (£) 850.00</p></main>', []];
  }
});

test('the open-page card: It’s an external application, with its ⓘ; the change said in the conversation, bold, with what changed behind its ⓘ', async () => {
  const before = structuredClone(flowNow());
  gateway = scriptedGateway([
    { calls: [{ name: 'open_page', args: { request: 'Please open the case in Case Manager.', page: 'p-s36' } }] },
    { text: 'Case Manager is outside the browser now.' },
  ]);
  try {
    if (byKey('fl-step-body')) { byKey('fl-page-done').click(); await until(() => !byKey('fl-step-body'), 'the steps, closed'); }
    (await until(() => byKey('proc-assistant'), 'offered')).click();
    await startSent();
    await until(() => byKey('as-open-external'), 'the request');
    assert.equal(byKey('as-open-external').textContent, 'It’s an external application');
    assert.match(byKey('as-open-external-info').textContent, /Power Loader can’t see into it or fill it/);
    // One ⓘ on the card.
    assert.equal(byKey('as-pending').querySelectorAll('details.info').length, 1);
    byKey('as-open-external').click();
    await until(() => /Case Manager is outside the browser now\./.test(byKey('as-log').textContent), 'the conversation goes on');
    assert.deepEqual(flowNow().external, ['cm']);
    assert.equal(flowNow().pages.find((p) => p.id === 'p-s36').role, 'external');
    const line = byKey('as-external');
    assert.ok(line, 'the change, said');
    assert.equal(line.querySelector('b').textContent, 'Case Manager');
    assert.match(byKey('as-external-info').textContent, /External application/);
    const bubbles = [...byKey('as-log').children].map((li) => [li.className, li.textContent]);
    assert.ok(bubbles.some(([c, t]) => c === 'as-you' && /Case Manager is an external application\./.test(t)), 'the person’s answer, on their side');
  } finally {
    byKey('as-close')?.click();
    await until(() => !byKey('as-pane'), 'closed');
    await storeFlows(browser.storage.local, flowsOf(local).map((f) => (f.id === before.id ? before : f)));
  }
});
