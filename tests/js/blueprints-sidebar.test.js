// The Blueprints tab and the blueprint panel, in Build (docs/plans/blueprints.md, *Making a flow from a
// blueprint*): the library's and imported blueprints, search, a blueprint read as its steps, import and remove,
// Make a flow from this blueprint, the systems, and the panel's places, Make it…, Not needed, What changed and the
// draft's notes; the validateFlow() warning; the backup; a redraw when storage changes. jsdom, the demo library,
// the real storage writer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import { demoSet } from './helpers/library.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { LIMITS, flattenSteps } from '../../extension/lib/blueprints.js';
import { exportFlow, importFlow } from '../../extension/lib/flows.js';
import { newPageDraft, togglePick } from '../../extension/lib/drafts.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const RSR = JSON.parse(read('demo/library/blueprints/northshire-handbook/rent-support-review.json'));
const set = demoSet();
// A library flow made from the Change of circumstances blueprint, and a blueprint the library can't use.
set.files['flows/change-of-circumstances.flow.json'] = { ...set.files['flows/change-of-circumstances.flow.json'], blueprint: { id: 'change-of-circumstances', version: '3', name: 'Change of circumstances', from: 'library', notNeeded: [] } };
set.files['blueprints/broken.json'] = '{ not json';
set.manifest = { ...set.manifest, files: [...set.manifest.files, { path: 'blueprints/broken.json', sha256: '0'.repeat(64) }] };

const dom = new JSDOM(read('extension/sidebar/sidebar.html'), { url: 'https://extension.invalid/sidebar/sidebar.html', pretendToBeVisual: true });
const { window } = dom;
const doc = window.document;
Object.assign(globalThis, { window, document: doc, DOMParser: window.DOMParser, Node: window.Node });
globalThis.CSS = window.CSS?.escape ? window.CSS : { escape: (s) => String(s).replace(/[^\w-]/g, (ch) => `\\${ch}`) };
const events = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {} });
const changed = events();
const local = { library: { current: set.commit, sets: { [set.commit]: set } }, settings: { welcomed: '2026-11-24T09:00:00.000Z', mode: 'build' }, flows: [] };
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
let page = { id: 1, windowId: 1, active: true, url: 'http://localhost:8787/demo/cm/queue.html?case=HSG-1042#top', title: 'Your work queue' };
const runtime = events();
const tabsActivated = events();
const saved = [];
const blobs = new Map();
URL.createObjectURL = (blob) => { const u = `blob:test/${blobs.size}`; blobs.set(u, blob); return u; };
URL.revokeObjectURL = () => {};
globalThis.browser = {
  storage: { local: area(local, 'local'), session: area(session, 'session'), onChanged: changed },
  runtime: { id: 'extension', getURL: (p) => p, getManifest: () => ({ version: 'test' }), onMessage: runtime, sendMessage: async () => undefined },
  windows: { getCurrent: async () => ({ id: 1 }) },
  permissions: { contains: async () => true, request: async () => true, onAdded: events() },
  scripting: { executeScript: async () => [] },
  downloads: { download: async ({ url, filename }) => { saved.push({ filename, text: await blobs.get(url).text() }); return saved.length; }, onChanged: events() },
  tabs: {
    query: async () => [page], get: async () => page, onUpdated: events(), onActivated: tabsActivated, update: async (id, { url }) => { page = { ...page, url }; },
    sendMessage: async (id, msg) => (msg.type === 'powerloader:ping' ? true : msg.type === 'powerloader:applies' ? msg.profiles.map(() => false) : null),
  },
};
globalThis.fetch = async (url) => new Response(read(`extension/${url}`));
globalThis.Worker = class { postMessage() {} terminate() {} };
registerStorageWriter();
await import('../../extension/sidebar/sidebar.js');
const { updateFlow } = await import('../../extension/lib/core.js');

const tick = () => new Promise((r) => setTimeout(r, 5));
const until = async (fn, what = 'UI') => { for (let i = 0; i < 300; i++) { const v = fn(); if (v) return v; await tick(); } throw new Error(`${what} did not settle: ${doc.querySelector('main')?.textContent.slice(0, 900)}`); };
const byKey = (k) => doc.querySelector(`[data-key="${k}"]`);
const all = (sel) => [...doc.querySelectorAll(sel)];
const tabNamed = (name) => all('[role=tab]').find((t) => t.textContent === name);
const type = (el, value, ev = 'input') => { el.value = value; el.dispatchEvent(new window.Event(ev, { bubbles: true })); };
const text = (k) => byKey(k)?.textContent || '';
const pressConfirm = async (label) => { const dlg = await until(() => doc.querySelector('[role=dialog]'), 'dialog'); [...dlg.querySelectorAll('button')].find((b) => b.textContent === label).click(); };
// Files as an <input type=file> gives them, one bad and one too big to read.
const file = (name, body, size) => ({ name, size: size ?? body.length, text: async () => { if (size > LIMITS.bytes) throw new Error('a big file is never read'); return body; } });
const choose = async (files) => {
  const input = doc.getElementById('bp-import');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
};
const flowOf = () => local.flows.find((f) => f.blueprint?.id === 'rent-support-review');
// Everything a person reads or hears: the sidebar's text, its labels, placeholders and titles, and what is announced.
// A library file's path (blueprints/…) is a path, not a word.
const seen = () => [doc.querySelector('#app').textContent, ...all('#app [aria-label], #app [placeholder], #app [title]').flatMap((el) => ['aria-label', 'placeholder', 'title'].map((k) => el.getAttribute(k) || '')), doc.getElementById('announce')?.textContent || ''].join('\n');
const neverBlueprint = () => assert.doesNotMatch(seen(), /blueprint(?!s\/)/i, seen().match(/.{0,80}blueprint(?!s\/).{0,40}/is)?.[0]);
const stepCount = flattenSteps(RSR).length;

test('the Blueprints tab lists the library’s blueprints, says which were skipped and which are already a flow', async () => {
  (await until(() => tabNamed('Northshire Handbook'), 'Build tabs')).click();
  assert.deepEqual(all('[role=tab]').map((t) => t.textContent), ['Flows', 'Templates', 'Northshire Handbook', 'Privacy', 'Settings']);
  await until(() => byKey('bp-library'), 'the library’s blueprints');
  assert.deepEqual(all('[data-key="bp-library"] .fcard').map((r) => r.dataset.key), ['bp-library-change-of-circumstances', 'bp-library-rent-support-review']);
  assert.match(text('bp-library-rent-support-review'), new RegExp(`version 2026-12-02 · ${stepCount} steps`));
  assert.match(doc.querySelector('main').textContent, new RegExp(`Northshire Handbook · 2commit ${set.commit} · read-only`));
  // Named after the one source the library's procedures come from, with nothing imported; never "blueprint".
  assert.equal(text('bp-title'), 'Northshire Handbook');
  assert.match(doc.querySelector('main').textContent, /Start with a procedure from Northshire Handbook\./);
  neverBlueprint();
  // A blueprint the library can't use is skipped and said; the rest of the library is used.
  assert.match(text('bp-skipped'), /1 procedure or note in your library was skipped\. The rest of the library is used/);
  assert.match(text('bp-skipped'), /blueprints\/broken\.json: The file isn't JSON/);
  // Already a flow: the library's flow made from it, with a link.
  assert.match(text('bp-already-change-of-circumstances'), /Already a flow: Change of circumstances \(library\)/);
  assert.equal(byKey('bp-already-rent-support-review'), null);
  assert.match(doc.querySelector('main').textContent, /On this computer · 0imported from files/);
  assert.match(doc.querySelector('main').textContent, /None imported/);
});

test('search: every word, over steps, answers and values, ignoring case; nothing found says so', async () => {
  type(byKey('bp-search'), 'CAUGHT up');
  await until(() => !byKey('bp-library-rent-support-review'), 'filtered');
  assert.ok(byKey('bp-library-change-of-circumstances'), 'a nested question’s words');
  assert.equal(text('bp-found'), '1 procedure found');
  assert.equal(byKey('bp-found').getAttribute('role'), null, 'said through announce(), not a status of its own');
  await until(() => doc.getElementById('announce')?.textContent === '1 procedure found', 'the count said once typing pauses');
  type(byKey('bp-search'), 'monthly rent');
  await until(() => byKey('bp-library-rent-support-review'), 'a value’s name');
  type(byKey('bp-search'), 'SPELLING');
  await until(() => !byKey('bp-library-change-of-circumstances'), 'an answer');
  assert.ok(byKey('bp-library-rent-support-review'));
  type(byKey('bp-search'), 'zzz nothing');
  await until(() => /No procedure matches “zzz nothing”/.test(text('bp-found')), 'none');
  assert.match(text('bp-group-northshire-handbook'), /Northshire Handbook · 0.*None of these match\./);
  type(byKey('bp-search'), '');
  await until(() => byKey('bp-library-rent-support-review') && byKey('bp-library-change-of-circumstances'), 'all again');
});

test('there is no control that makes or edits a blueprint, on the tab or in a blueprint', async () => {
  const controls = () => all('main button, main input, main select, main textarea, main [contenteditable]');
  const check = () => {
    for (const el of controls()) {
      assert.ok(!['TEXTAREA', 'SELECT'].includes(el.tagName) && !el.hasAttribute('contenteditable'), `nothing to write a blueprint in: ${el.outerHTML.slice(0, 80)}`);
      if (el.tagName === 'INPUT') assert.ok(['search', 'file', 'url'].includes(el.type), `only search, import and a system's address: ${el.outerHTML.slice(0, 80)}`);
      assert.doesNotMatch(el.textContent, /edit|new (blueprint|procedure)|write|change (the|this) (blueprint|procedure)/i, el.textContent);
    }
  };
  check();
  byKey('bp-open-library-rent-support-review').click();
  await until(() => byKey('bp-detail'), 'the blueprint');
  check();
  byKey('bp-back').click();
  await until(() => byKey('bp-library'), 'back');
});

test('import: several files, one bad and one too big; each says why, and the bad ones are an error', async () => {
  const unknown = read('fixtures/blueprints/valid/unknown-kind.json');
  const claim = JSON.parse(read('fixtures/blueprints/valid/claim-review.json'));
  // Blueprint text is untrusted: what looks like HTML is shown as text.
  const hostile = { ...claim, name: '<img src=x onerror="globalThis.pwned=1">Claim review', steps: [{ ...claim.steps[0], text: '<b>Open</b> the case' }, ...claim.steps.slice(1)] };
  await choose([file('unknown.json', unknown), file('wrong.json', '{"schema":"powerloader-blueprint/1"}'), file('claim.json', JSON.stringify(hostile)), file('huge.json', '', LIMITS.bytes + 1)]);
  await until(() => byKey('bp-import-results'), 'the results');
  const lines = all('[data-key="bp-import-results"] p').map((p) => p.textContent);
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^Imported .* \(\d+ warnings?: open it to read/);
  assert.match(lines[1], /^wrong\.json isn't kept: /);
  assert.match(lines[2], /^Imported <img src=x onerror="globalThis\.pwned=1">Claim review version 4$/);
  assert.match(lines[3], /^huge\.json isn't kept: The file is over 100000 bytes$/);
  assert.match(text('error-notice'), /wrong\.json isn't kept/, 'a file that isn’t kept is an error, which stays on screen');
  assert.deepEqual(local.blueprints.map((b) => b.id), ['evidence-wait', 'claim-review']);
  await until(() => byKey('bp-here'), 'listed on this computer');
  // With imported ones too, the tab is Procedures, and the library's are under their source's name.
  assert.deepEqual(all('[role=tab]').map((t) => t.textContent), ['Flows', 'Templates', 'Procedures', 'Privacy', 'Settings']);
  assert.equal(text('bp-title'), 'Procedures');
  assert.match(text('bp-group-northshire-handbook'), /^Northshire Handbook · 2commit/);
  assert.match(text('bp-file-claim-review'), /<img src=x onerror/);
  assert.equal(doc.querySelector('#app img, #app b b'), null, 'no element made from a blueprint’s text');
  assert.equal(globalThis.pwned, undefined);
  // A file whose id is here already replaces it, and says so. Pressing Import clears the last error.
  byKey('bp-import-btn').click();
  await choose([file('claim-5.json', JSON.stringify({ ...hostile, name: 'Claim review', version: '5' }))]);
  await until(() => /Replaced <img src=x onerror="globalThis\.pwned=1">Claim review version 4 with version 5/.test(text('bp-import-results')), 'replaced');
  assert.equal(local.blueprints.length, 2);
  assert.equal(local.blueprints[1].doc.version, '5');
  assert.equal(byKey('error-notice'), null, 'no error this time');
});

test('a blueprint reads as its numbered steps, kinds and branches, values and warnings first; an imported one can be removed', async () => {
  byKey('bp-open-file-evidence-wait').click();
  await until(() => byKey('bp-detail'), 'the imported blueprint');
  assert.equal(doc.activeElement, byKey('bp-back'), 'focus on the way back');
  const warnings = byKey('bp-warnings');
  assert.match(warnings.textContent, /warning/);
  assert.match(warnings.textContent, /doesn't know/);
  assert.ok(warnings.compareDocumentPosition(byKey('bp-make')) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'warnings at the top');
  assert.match(text('bp-steps'), /Other \(/, 'a kind this version doesn’t know is shown as other, with its own kind');
  byKey('bp-back').click();
  await until(() => byKey('bp-library'), 'back');
  assert.equal(doc.activeElement, byKey('bp-open-file-evidence-wait'), 'focus back on the blueprint');
  // The library's: numbered in reading order, branches under their answers, the values, the written procedure.
  byKey('bp-open-library-rent-support-review').click();
  await until(() => byKey('bp-detail'), 'the library’s blueprint');
  // Its summary, then what it says throughout, in full; no line about where it came from or how a flow is drafted.
  assert.match(byKey('bp-detail').textContent, /^ProcedureRent support reviewDecide whether .*A rent support review decides/s);
  assert.match(text('bp-intro'), /Who this applies to: every caseworker/);
  assert.equal(doc.querySelector('[data-key="bp-detail"] details'), null, 'not folded away');
  assert.doesNotMatch(byKey('bp-detail').textContent, /in your library, commit|Drafted at once|by rule, with no AI/);
  // Where its systems are isn't asked here: the assistant asks as it needs one.
  assert.equal(byKey('bp-systems'), null);
  neverBlueprint();
  const steps = all('[data-key^="bp-s-"]');
  assert.equal(steps.length, stepCount);
  assert.deepEqual(steps.slice(0, 4).map((li) => li.textContent.match(/^\d+\./)[0]), ['1.', '2.', '3.', '4.']);
  assert.match(byKey('bp-s-s3').textContent, /^3\. Decide Does the inbox have a referral/);
  assert.ok(byKey('bp-s-s4').closest('.bp-branch'), 'a branch’s step is indented under its answer');
  assert.ok(!byKey('bp-s-s6').closest('.bp-branch'));
  assert.match(byKey('bp-s-s3').textContent, /If “Yes”.*4\. Other Deal with it.*If “No”Nothing more: carry on\./s);
  assert.match(byKey('bp-s-s45').textContent, /Monthly rent is less than 885/);
  assert.match(byKey('bp-s-s41').textContent, /To: income\.team@example\.org/);
  assert.equal(all('[data-key="bp-values"] li').length, RSR.values.length);
  assert.match(text('bp-source'), /http:\/\/localhost:8787\/demo\/intranet\/rent-support-review\.html, updated 2026-12-02/);
  assert.equal(byKey('bp-warnings'), null, 'no warnings');
  byKey('bp-back').click();
  await until(() => byKey('bp-library'), 'back');
  // Remove: asked first; a library blueprint has no Remove.
  assert.equal(byKey('bp-remove-rent-support-review'), null);
  byKey('bp-remove-evidence-wait').click();
  await pressConfirm('Remove it');
  await until(() => local.blueprints.length === 1, 'removed');
  await until(() => !byKey('bp-file-evidence-wait'), 'gone from the list');
  assert.equal(doc.activeElement, byKey('bp-import-btn'));
});

test('Make a flow from this blueprint drafts it by rule, keeps its notes, and opens it at the panel', async () => {
  // Where two of its systems are, kept on this computer before (by the assistant or the panel).
  await browser.storage.local.set({ blueprintSystems: { cm: 'http://localhost:8787/demo/cm/queue.html', harbourHomes: 'https://partners.harbourhomes.example/tenancy' } });
  for (let i = 0; i < 5; i++) await tick(); // the sidebar's data has them
  byKey('bp-open-library-rent-support-review').click();
  // ✦ An AI action: with the remote AI off it says so, and the draft can still be made without the assistant.
  const make = await until(() => byKey('bp-make'), 'the procedure');
  assert.equal(make.textContent, '✦ Make a flow from this procedure');
  assert.equal(make.disabled, true);
  assert.equal(make.getAttribute('aria-describedby'), 'bp-make-why');
  assert.match(text('bp-make-why'), /^The ✦ Remote AI is off\. Open Settings, or make the draft without the assistant\.$/);
  byKey('bp-make-by-rule').click();
  await until(() => flowOf() && byKey('bp-panel'), 'the flow, open');
  const flow = flowOf();
  assert.equal(flow.id, 'f-rent-support-review');
  assert.deepEqual({ ...flow.blueprint, doc: undefined, notes: undefined }, { id: 'rent-support-review', version: '2026-12-02', name: 'Rent support review', from: 'library', notNeeded: [], doc: undefined, notes: undefined });
  assert.deepEqual(flow.blueprint.doc, RSR);
  assert.deepEqual(flow.blueprint.notes.map((n) => n.code).sort(), ['clash', 'clash', 'email-blank', 'email-blank', 'email-recipient', 'email-who']);
  assert.equal(doc.querySelector('[role=tab][aria-selected=true]').textContent, 'Flows');
  assert.equal(doc.activeElement, byKey('bp-panel-title'), 'focus on the panel');
  // The systems known before it was made gave its pages their addresses.
  assert.equal(flow.pages.find((p) => p.id === 'p-s9').url, 'http://localhost:8787/demo/cm/queue.html');
  assert.equal(flow.pages.find((p) => p.id === 'p-s15').url, 'https://partners.harbourhomes.example/tenancy');
  assert.equal(flow.pages.find((p) => p.id === 'p-s1').url, '', 'Customer Messages isn’t known');
  tabNamed('Procedures').click();
  await until(() => byKey('bp-already-rent-support-review'), 'already a flow');
  assert.match(text('bp-already-rent-support-review'), /Already a flow: Rent support review$/);
  // A second flow from it gets an id of its own (then goes, so the rest is about the first).
  byKey('bp-open-library-rent-support-review').click();
  (await until(() => byKey('bp-make-by-rule'), 'the blueprint')).click();
  await until(() => local.flows.some((f) => f.id === 'f-rent-support-review-2'), 'a second flow');
  await browser.storage.local.set({ flows: local.flows.filter((f) => f.id !== 'f-rent-support-review-2') });
  tabNamed('Procedures').click();
  await until(() => byKey('bp-already-rent-support-review'), 'the list');
});

test('the panel: every step’s place, every value’s state, the draft’s notes with the emails first', async () => {
  byKey('bp-flow-rent-support-review-0').click();
  await until(() => byKey('bp-panel'), 'the panel, from Already a flow');
  const flow = flowOf();
  assert.equal(all('[data-key^="bp-step-"]').length, stepCount);
  assert.match(text('bp-steps-title'), /all in the flow/);
  assert.match(text('bp-step-s1'), /Page to visit: Open the team inbox first/);
  assert.match(text('bp-step-s6'), /In the instructions of On the case page/);
  assert.match(text('bp-step-s3'), /Field: Does the inbox have a referral/);
  assert.match(text('bp-step-s45'), /Rule on Monthly rent, on /);
  assert.match(text('bp-step-s4'), /Only when “Does the inbox have a referral that is urgent and still ope…” is “Yes”/);
  assert.equal(all('[data-key^="bp-value-"]').length, RSR.values.length);
  assert.match(text('bp-value-recommendation'), /✓ Typed by the caseworker/);
  assert.match(text('bp-value-monthlyRent'), /Not found on a page yet/);
  await updateFlow(flow.id, (f) => { f.fields.monthlyRent.bound = { page: 'p-s15', label: 'Monthly rent' }; });
  await until(() => /✓ Bound/.test(text('bp-value-monthlyRent')), 'bound');
  // Found on a page made to clip it; no field once the flow's field is gone.
  const tenancyType = flow.fields.tenancyType;
  await updateFlow(flow.id, (f) => { f.pages.find((p) => p.id === 'p-s15').draft = togglePick(newPageDraft({ url: 'https://partners.harbourhomes.example/tenancy', title: 'Tenancy' }), '#arrears', 'arrears'); delete f.fields.tenancyType; });
  await until(() => /✓ Found on Note the monthly rent/.test(text('bp-value-arrears')), `found: ${text('bp-value-arrears')}`);
  await until(() => /No field in the flow/.test(text('bp-value-tenancyType')), 'no field');
  // A long state wraps at a narrow width: nothing in the row keeps it on one line.
  assert.ok(!all('[data-key^="bp-value-"], [data-key^="bp-value-"] *').some((el) => /nowrap/.test(el.getAttribute('style') || '')));
  assert.equal(byKey('bp-value-arrears').querySelector('.pill').style.whiteSpace, 'normal');
  await updateFlow(flow.id, (f) => { delete f.pages.find((p) => p.id === 'p-s15').draft; f.fields.tenancyType = tenancyType; });
  await until(() => /Not found on a page yet/.test(text('bp-value-arrears')), 'as it was');
  // The notes: the email's first, with a way to its page, where the email editor says it too.
  const first = all('[data-key="bp-notes"] li')[0];
  assert.equal(first.dataset.code, 'email-recipient');
  assert.match(first.textContent, /income\.team@example\.org.*check it is who it should go to/);
  byKey('bp-note-0-open').click();
  await until(() => byKey('fl-em-blueprint'), 'the email’s editor');
  assert.match(text('fl-em-blueprint'), /From the procedure: check before you use it.*income\.team@example\.org/);
  // A part set from the person's answer to the assistant: its mark and Keep it sit outside the box's label, so the
  // box is named by its part alone.
  const email = flowOf().pages.find((p) => p.role === 'email' && /income\.team/.test(p.email?.to || ''));
  await updateFlow(flow.id, (f) => { f.pages.find((p) => p.id === email.id).emailBy = { to: 'ai', cc: 'ai' }; });
  await until(() => byKey('fl-em-keep-to') && byKey('fl-em-keep-cc'), 'the marks');
  for (const [k, name] of [['to', 'To'], ['cc', 'Cc (optional)']]) {
    const box = byKey(`fl-em-${email.id}-${k}`);
    assert.equal(box.labels.length, 1);
    assert.equal(box.labels[0].textContent, name, `the ${k} box’s name`);
    assert.ok(!box.labels[0].contains(byKey(`fl-em-keep-${k}`)) && !box.labels[0].contains(byKey(`fl-em-by-ai-${k}`)));
  }
  assert.match(doc.getElementById(byKey(`fl-em-${email.id}-to`).getAttribute('aria-describedby')).textContent, /Addresses, separated by commas/);
  byKey('fl-em-keep-to').click();
  await until(() => !byKey('fl-em-keep-to'), 'kept');
  assert.deepEqual(flowOf().pages.find((p) => p.id === email.id).emailBy, { cc: 'ai' });
  assert.equal(doc.activeElement, byKey(`fl-em-${email.id}-to`), 'focus on the box');
  await updateFlow(flow.id, (f) => { delete f.pages.find((p) => p.id === email.id).emailBy; });
  byKey('fl-page-done').click();
  await until(() => byKey('bp-panel'), 'back to the flow');
});

test('a system set in the panel gives its address to the flow’s pages for it that have none', async () => {
  assert.equal(flowOf().pages.find((p) => p.id === 'p-s1').url, '');
  type(byKey('bp-sys-messages-url'), 'http://localhost:8787/demo/messages/inbox.html');
  byKey('bp-sys-messages-save').click();
  await until(() => flowOf().pages.find((p) => p.id === 'p-s1').url, 'the page has it');
  assert.equal(flowOf().pages.find((p) => p.id === 'p-s1').url, 'http://localhost:8787/demo/messages/inbox.html');
  assert.equal(local.blueprintSystems.messages, 'http://localhost:8787/demo/messages/inbox.html');
  // Changed: pages that have an address keep it.
  byKey('bp-sys-cm-change').click();
  await until(() => byKey('bp-sys-cm-url'), 'change');
  type(byKey('bp-sys-cm-url'), 'http://localhost:8787/demo/cm/other.html');
  byKey('bp-sys-cm-save').click();
  await until(() => local.blueprintSystems.cm.endsWith('other.html'), 'changed');
  assert.equal(flowOf().pages.find((p) => p.id === 'p-s9').url, 'http://localhost:8787/demo/cm/queue.html');
});

test('systems in the panel: the current page or a typed address, kept as its site and path only; a bad one is an error', async () => {
  assert.match(text('bp-sys-harbourHomes'), /Harbour Homes partner portal/);
  byKey('bp-sys-cm-change').click();
  (await until(() => byKey('bp-sys-cm-here'), 'changing')).click();
  await until(() => local.blueprintSystems.cm === 'http://localhost:8787/demo/cm/queue.html', 'kept');
  assert.equal(local.blueprintSystems.cm, 'http://localhost:8787/demo/cm/queue.html', 'never its query or fragment');
  await until(() => byKey('bp-sys-cm-known'), 'known');
  assert.ok(byKey('bp-sys-cm-change') && byKey('bp-sys-cm-forget'));
  await until(() => doc.activeElement === byKey('bp-sys-cm-change'), 'focus on Change, after Use the current page');
  byKey('bp-sys-harbourHomes-forget').click();
  await until(() => byKey('bp-sys-harbourHomes-url'), 'forgotten');
  for (const bad of ['ftp://files.example/x', 'https://me:secret@portal.example/']) {
    type(byKey('bp-sys-harbourHomes-url'), bad);
    byKey('bp-sys-harbourHomes-save').click();
    await until(() => byKey('error-notice'), `refused: ${bad}`);
    assert.equal(local.blueprintSystems.harbourHomes, undefined);
    byKey('error-dismiss').click();
  }
  // The site rules apply as to any address: one they block isn't kept.
  await browser.storage.local.set({ settings: { ...local.settings, siteAccess: { rules: [{ id: 'b1', effect: 'deny', pattern: 'https://blocked.example/*' }] } } });
  await tick(); await tick();
  type(byKey('bp-sys-harbourHomes-url'), 'https://blocked.example/portal');
  byKey('bp-sys-harbourHomes-save').click();
  await until(() => /the site rules block it, so Harbour Homes partner portal can’t be there/.test(text('error-notice')), 'blocked');
  assert.equal(local.blueprintSystems.harbourHomes, undefined);
  byKey('error-dismiss').click();
  // A host and port is no scheme: https:// is added. Save, then Keep, put focus on Change; Forget on the address.
  const save = async (typed, want) => {
    type(byKey('bp-sys-harbourHomes-url'), typed);
    byKey('bp-sys-harbourHomes-save').click();
    await until(() => local.blueprintSystems.harbourHomes === want, `${typed} kept as ${want}: ${local.blueprintSystems.harbourHomes}`);
    await until(() => doc.activeElement === byKey('bp-sys-harbourHomes-change'), 'focus on Change, after Save');
  };
  const forget = async () => {
    byKey('bp-sys-harbourHomes-forget').click();
    await until(() => !local.blueprintSystems.harbourHomes, 'forgotten');
    await until(() => doc.activeElement === byKey('bp-sys-harbourHomes-url'), 'focus on the address, after Forget');
  };
  await save('portal.example:8443/rent', 'https://portal.example:8443/rent');
  byKey('bp-sys-harbourHomes-change').click();
  (await until(() => byKey('bp-sys-harbourHomes-cancel'), 'changing')).click();
  await until(() => doc.activeElement === byKey('bp-sys-harbourHomes-change'), 'focus on Change, after Keep');
  assert.equal(local.blueprintSystems.harbourHomes, 'https://portal.example:8443/rent');
  await forget();
  await save('localhost:8787/demo/hh/tenancy.html', 'https://localhost:8787/demo/hh/tenancy.html');
  await forget();
  await save('partners.harbourhomes.example/tenancy?ref=HH-1', 'https://partners.harbourhomes.example/tenancy');
  // Forget, then set again.
  await forget();
  type(byKey('bp-sys-harbourHomes-url'), 'https://partners.harbourhomes.example/tenancy');
  byKey('bp-sys-harbourHomes-save').click();
  await until(() => local.blueprintSystems.harbourHomes, 'again');
});

test('a removed page puts its steps back; the warning shows them; Not needed and Make it… place them again', async () => {
  byKey('fl-page-p-s28').click();
  await until(() => byKey('fl-page-rm'), 'the page’s editor');
  byKey('fl-page-rm').click();
  await pressConfirm('Remove it');
  await until(() => byKey('bp-panel') && !flowOf().pages.some((p) => p.id === 'p-s28'), 'removed');
  await until(() => /2 not in the flow yet/.test(text('bp-steps-title')), 'two steps back');
  assert.match(text('bp-step-s28'), /Not in the flow yet/);
  assert.match(text('bp-step-s29'), /Not in the flow yet/);
  // The warning, and Show them: only those steps, with focus on them.
  const warn = all('li.notice').find((li) => /2 procedure steps aren’t in the flow yet/.test(li.textContent));
  assert.ok(warn, 'the validateFlow() warning');
  assert.ok(warn.classList.contains('warn'), 'a warning, not a problem');
  byKey('fx-blueprint-missing').click();
  await until(() => byKey('bp-missing-only')?.getAttribute('aria-pressed') === 'true', 'filtered');
  assert.deepEqual(all('[data-key^="bp-step-"]').map((li) => li.dataset.key), ['bp-step-s28', 'bp-step-s29']);
  assert.equal(doc.activeElement, byKey('bp-steps-title'));
  // Not needed: no longer listed among those not in the flow, so focus is on the list; then needed after all.
  byKey('bp-not-needed-s29').click();
  await until(() => flowOf().blueprint.notNeeded.includes('s29'), 'not needed');
  await until(() => /1 procedure step isn’t in the flow yet/.test(doc.querySelector('main').textContent) && !byKey('bp-step-s29'), 'one left');
  assert.equal(doc.activeElement, byKey('bp-steps-title'));
  byKey('bp-missing-only').click();
  await until(() => byKey('bp-needed-s29'), 'all listed');
  assert.match(text('bp-step-s29'), /Not needed/);
  byKey('bp-needed-s29').click();
  await until(() => !flowOf().blueprint.notNeeded.includes('s29'), 'needed again');
  await until(() => /Not in the flow yet/.test(text('bp-step-s29')), 'back');
  assert.equal(doc.activeElement, byKey('bp-step-s29'), 'focus stays on its step');
  // Make it…: what its kind is drafted as is chosen first; a line on a chosen page instead.
  byKey('bp-make-open-s28').click();
  await until(() => byKey('bp-make-s28'), 'Make it…');
  assert.equal(byKey('bp-make-open-s28').getAttribute('aria-expanded'), 'true');
  assert.equal(doc.querySelector('[data-key="bp-make-s28"] input:checked').value, 'guide');
  byKey('bp-make-s28-line').click();
  byKey('bp-make-s28-line').dispatchEvent(new window.Event('change', { bubbles: true }));
  const select = await until(() => byKey('bp-make-s28-page'), 'which page');
  select.value = 'p-s20';
  byKey('bp-make-s28-go').click();
  await until(() => flowOf().pages.find((p) => p.id === 'p-s20').blueprint.includes('s28'), 'a line on that page');
  // A visit on a page to visit is that page’s, as coverage() says.
  await until(() => /Page to visit: Open the Employment/.test(text('bp-step-s28')), `placed: ${text('bp-step-s28')}`);
  assert.equal(doc.activeElement, byKey('bp-step-s28'), 'focus on its step, after Make it');
  assert.ok(byKey('bp-go-s28-p-s20') && byKey('bp-go-s20-p-s20'), 'each step’s link to a page is its own');
  byKey('bp-make-open-s29').click();
  await until(() => byKey('bp-make-s29-go'), 'Make it… for other words');
  assert.equal(doc.querySelector('[data-key="bp-make-s29"] input:checked').value, 'line');
  byKey('bp-make-s29-guide').click();
  byKey('bp-make-s29-guide').dispatchEvent(new window.Event('change', { bubbles: true }));
  await until(() => !byKey('bp-make-s29-page'), 'a page of its own needs no page');
  byKey('bp-make-s29-go').click();
  await until(() => flowOf().pages.some((p) => p.id === 'p-s29'), 'a page of its own');
  await until(() => doc.activeElement === byKey('bp-step-s29'), 'focus on its step');
  await until(() => /all in the flow/.test(text('bp-steps-title')), 'all placed');
  assert.ok(!all('li.notice').some((li) => /procedure steps? (aren’t|isn’t) in the flow/.test(li.textContent)), 'no warning');
  assert.equal(all('[data-key^="bp-step-"]').length, stepCount);
});

test('a step made under a question whose field is gone: always needed, said once under Check these, and dismissed', async () => {
  const flow = flowOf();
  const key = Object.keys(flow.fields).find((k) => flow.fields[k].blueprint === 's10');
  const def = flow.fields[key];
  await updateFlow(flow.id, (f) => { f.pages = f.pages.filter((p) => p.id !== 'p-s11'); f.journey = f.journey.filter((x) => x !== 'p-s11'); delete f.fields[key]; });
  const make = async () => {
    await until(() => byKey('bp-make-open-s11'), 'not in the flow');
    byKey('bp-make-open-s11').click();
    (await until(() => byKey('bp-make-s11-go'), 'Make it…')).click();
    await until(() => byKey('bp-condition-s11'), 'always needed');
  };
  await make();
  assert.equal(text('bp-condition-s11'), 'Always needed: its question’s field is gone');
  assert.equal(doc.activeElement, byKey('bp-step-s11'), 'focus on its step');
  const lost = () => all('[data-key="bp-notes"] li').filter((li) => li.dataset.code === 'condition-lost');
  assert.equal(lost().length, 1);
  assert.match(lost()[0].textContent, /Step s11’s page, .*, is always needed: the flow no longer has the field for a question it is under/);
  // Its page removed: what was said goes with it. Made again: said once.
  byKey('fl-page-p-s11').click();
  (await until(() => byKey('fl-page-rm'), 'the page’s editor')).click();
  await pressConfirm('Remove it');
  await until(() => byKey('bp-panel') && !flowOf().pages.some((p) => p.id === 'p-s11'), 'removed');
  assert.equal(lost().length, 0);
  await make();
  assert.equal(flowOf().blueprint.notes.filter((n) => n.code === 'condition-lost').length, 1);
  // Dismissed: gone, and focus on the next note.
  const notes = all('[data-key="bp-notes"] li').length;
  lost()[0].querySelector('[data-key$="-dismiss"]').click();
  await until(() => !flowOf().blueprint.notes.some((n) => n.code === 'condition-lost') && !lost().length, 'dismissed');
  assert.equal(all('[data-key="bp-notes"] li').length, notes - 1);
  assert.match(doc.activeElement.dataset.key, /^bp-note-\d+-dismiss$/);
  // The field back, with a condition that isn't the blueprint's answer: said so; then the blueprint's.
  await updateFlow(flow.id, (f) => { f.fields[key] = def; f.pages.find((p) => p.id === 'p-s11').step.when = { field: key, is: 'equals', value: 'Yes' }; });
  await until(() => text('bp-condition-s11') === 'Its condition isn’t the procedure’s answer', 'a changed condition');
  await updateFlow(flow.id, (f) => { f.pages.find((p) => p.id === 'p-s11').step.when = { field: key, is: 'equals', value: 'No' }; });
  await until(() => !byKey('bp-condition-s11'), 'conditioned again');
});

test('What changed, between the copy the flow keeps and the library’s; Use this version', async () => {
  // Another source's copy is never offered while the flow's own source has the same copy.
  const imported = local.blueprints;
  await browser.storage.local.set({ blueprints: [...imported, { id: 'rent-support-review', doc: { ...RSR, version: '2027-01-05' }, file: 'rsr.json', importedAt: '2026-12-04T10:00:00.000Z' }] });
  await until(() => local.blueprints.length === imported.length + 1, 'imported');
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(byKey('bp-newer'), null, 'the library has the copy the flow keeps');
  const older = structuredClone(RSR);
  older.version = '2026-11-02';
  older.steps = older.steps.filter((s) => s.id !== 's46');
  older.steps.find((s) => s.id === 's45').text = 'Check the monthly rent';
  older.steps.find((s) => s.id === 's45').check.below = 900;
  older.steps.find((s) => s.id === 's10').answers[1].answer = 'Yes, there is';
  older.values = older.values.filter((v) => v.id !== 'email');
  await updateFlow(flowOf().id, (f) => {
    Object.assign(f.blueprint, { doc: older, version: older.version });
    for (const p of f.pages) if (Array.isArray(p.blueprint)) p.blueprint = p.blueprint.filter((x) => x !== 's46');
  });
  await until(() => byKey('bp-newer'), 'a newer version');
  assert.match(text('bp-newer'), /Your library has version 2026-12-02 of this procedure; this flow keeps version 2026-11-02\./);
  assert.match(text('bp-newer'), /Nothing in the flow changes by itself/);
  // The imported copy, from another source, is a choice of its own.
  assert.match(text('bp-newer-text-file'), /^Also: This computer, imported from a file, has version 2027-01-05 of a procedure with this id\. The flow’s procedure came from your library: use this one only if it is the same procedure\.$/);
  assert.equal(text('bp-use-version-file'), 'Use the imported one');
  byKey('bp-changes').click();
  await until(() => byKey('bp-changes-list'), 'what changed');
  assert.equal(byKey('bp-changes').getAttribute('aria-expanded'), 'true');
  assert.equal(byKey('bp-changes-file').getAttribute('aria-expanded'), 'false');
  const lines = all('[data-key="bp-changes-list"] li').map((li) => li.textContent);
  assert.deepEqual(lines.map((l) => l.split(':')[0]), ['Step s46 is new', 'Step s10’s question has new answers', 'Step s45 has new words', 'Step s45 checks something else', 'Value email is new']);
  assert.match(lines[1], /conditions on its field may not match\. New: “Yes”\. Gone: “Yes, there is”\.$/);
  assert.match(lines[2], /“Check the monthly rent” is now “Check the monthly rent is less than £885\.”/);
  assert.equal(lines[3], 'Step s45 checks something else: Monthly rent is less than 885, was Monthly rent is less than 900. A rule made from it may not match');
  byKey('bp-use-version').click();
  await until(() => !byKey('bp-newer'), 'used: the flow’s own source matches, so the imported one isn’t offered');
  assert.deepEqual(flowOf().blueprint.doc, RSR);
  assert.equal(flowOf().blueprint.version, '2026-12-02');
  await until(() => /Not in the flow yet/.test(text('bp-step-s46')), 'its new step isn’t in the flow yet');
  assert.equal(doc.activeElement, byKey('bp-panel-title'));
  await browser.storage.local.set({ blueprints: imported });
  await until(() => local.blueprints.length === imported.length, 'as it was');
});

test('a flow from a file keeps no copy: the panel says so, and the library’s copy can be used', async () => {
  // The panel's state is the flow's: another flow's panel starts afresh.
  byKey('bp-missing-only').click();
  await until(() => byKey('bp-missing-only').getAttribute('aria-pressed') === 'true', 'only those not in the flow');
  const fromFile = importFlow(exportFlow(flowOf()));
  fromFile.name = 'From a file';
  await browser.storage.local.set({ flows: [...local.flows, fromFile] });
  byKey('fl-back-list').click();
  await until(() => byKey(`fl-open-${fromFile.id}`), 'the list');
  assert.match(text(`fl-blueprint-${fromFile.id}`), /From the procedure Rent support review/);
  byKey(`fl-open-${fromFile.id}`).click();
  await until(() => byKey('bp-no-copy'), 'no copy');
  assert.match(text('bp-newer'), /Your library has version 2026-12-02 of this procedure; this flow keeps no copy of it/);
  assert.equal(byKey('bp-changes'), null, 'nothing to compare');
  byKey('bp-use-version').click();
  await until(() => local.flows.find((f) => f.id === fromFile.id).blueprint.doc, 'the copy kept');
  await until(() => byKey('bp-steps-title'), 'its steps');
  assert.equal(byKey('bp-missing-only').getAttribute('aria-pressed'), 'false', 'another flow: every step listed');
  byKey('fl-back-list').click();
  await until(() => byKey('fl-new'), 'the list');
});

test('the tab redraws when imported blueprints change elsewhere', async () => {
  tabNamed('Procedures').click();
  await until(() => byKey('bp-library'), 'the tab');
  await browser.storage.local.set({ blueprints: [...local.blueprints, { id: 'rough', doc: JSON.parse(read('fixtures/blueprints/valid/rough.json')), file: 'rough.json', importedAt: '2026-12-04T10:00:00.000Z' }] });
  await until(() => byKey('bp-file-rough'), 'drawn');
  byKey('bp-open-library-change-of-circumstances').click();
  await until(() => byKey('bp-detail'), 'the procedure');
  assert.equal(byKey('bp-systems'), null, 'no systems asked for on the tab');
  byKey('bp-back').click();
});

test('the backup has the imported blueprints and where their systems are', async () => {
  tabNamed('Settings').click();
  (await until(() => byKey('backup'), 'Back up')).click();
  await until(() => saved.length, 'saved');
  const backup = JSON.parse(saved.at(-1).text);
  assert.deepEqual(backup.blueprints.map((b) => b.id), ['claim-review', 'rough']);
  assert.deepEqual(backup.blueprintSystems, local.blueprintSystems);
  assert.equal(backup.flows.length, local.flows.length);
  assert.match(doc.querySelector('main').textContent, /Backups include settings, starred flows, your flows, the procedures you imported and where their systems are/);
});

// A library set like the demo's, with its procedures moved: { path in the demo: new path }.
function librarySet(commit, moves, sources) {
  const base = demoSet();
  const files = Object.fromEntries(Object.entries(base.files).map(([p, v]) => [moves[p] ?? p, v]));
  return { ...base, commit, files, manifest: { ...base.manifest, commit, sources, files: base.manifest.files.map((f) => ({ ...f, path: moves[f.path] ?? f.path })) } };
}
const RSR_PATH = 'blueprints/northshire-handbook/rent-support-review.json';
const COC_PATH = 'blueprints/northshire-handbook/change-of-circumstances.json';

test('a flat library: one From your library list, and the tab is Procedures', async () => {
  const was = structuredClone(local.library);
  const flat = librarySet('f1a7000', { [RSR_PATH]: 'blueprints/rent-support-review.json', [COC_PATH]: 'blueprints/change-of-circumstances.json' }, undefined);
  const imported = local.blueprints;
  await browser.storage.local.set({ library: { current: flat.commit, sets: { [flat.commit]: flat } }, blueprints: [] });
  (await until(() => tabNamed('Procedures'), 'the tab with no source')).click();
  await until(() => byKey('bp-library') && /From your library · 2/.test(doc.querySelector('main').textContent), 'one list');
  assert.deepEqual(all('[data-key="bp-library"] > .fcard').map((r) => r.dataset.key), ['bp-library-change-of-circumstances', 'bp-library-rent-support-review']);
  assert.equal(byKey('bp-ungrouped'), null);
  assert.equal(text('bp-title'), 'Procedures');
  assert.match(doc.querySelector('main').textContent, /Start with a procedure\./);
  neverBlueprint();
  await browser.storage.local.set({ library: was, blueprints: imported });
  await until(() => tabNamed('Procedures') && byKey('bp-group-northshire-handbook'), 'as it was');
});

test('a mixed library: a named source’s group, then those with no source under Procedures', async () => {
  const was = structuredClone(local.library);
  const mixed = librarySet('m1c0000', { [COC_PATH]: 'blueprints/change-of-circumstances.json' }, { 'northshire-handbook': { name: 'Northshire Handbook' } });
  const imported = local.blueprints;
  await browser.storage.local.set({ library: { current: mixed.commit, sets: { [mixed.commit]: mixed } }, blueprints: [] });
  (await until(() => tabNamed('Procedures'), 'Procedures: some have no source')).click();
  await until(() => byKey('bp-ungrouped') && byKey('bp-group-northshire-handbook'), 'two groups');
  assert.match(text('bp-group-northshire-handbook'), /^Northshire Handbook · 1commit m1c0000 · read-only.*Rent support review/);
  assert.match(text('bp-ungrouped'), /^Procedures · 1commit m1c0000 · read-only.*Change of circumstances/);
  assert.ok(byKey('bp-group-northshire-handbook').compareDocumentPosition(byKey('bp-ungrouped')) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'those with no source last');
  neverBlueprint();
  await browser.storage.local.set({ library: was, blueprints: imported });
  await until(() => tabNamed('Procedures') && byKey('bp-group-northshire-handbook') && !byKey('bp-ungrouped'), 'as it was');
});
