// Values in the places a record viewer hides them (tools/build-demo-records.mjs, demo/records/): a web component's
// shadow root, a frame from the same site, a table with two heading rows, a tab not open, a part closed, a list
// over several pages, a part still loading. The /2 engine (lib/locators.js), the page's snapshot for a ✦ template
// request (lib/capture.js), the text the assistant and the privacy check see and the values treated as personal
// (lib/agent.js), and what a test says when it finds nothing (lib/drafts.js judgeTest). Firefox reads the demo's
// real pages: tests/tools/records-reading-probe.mjs.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { agentOnDom } from './helpers/agent.js';
import { judgeTest, HINTS } from '../../extension/lib/drafts.js';
import { parseSnapshot, cleanHtml } from '../../extension/lib/ai/snapshot.js';
import { readableFrames } from '../../extension/lib/core.js';
import { clipFromExtract } from '../../extension/lib/case.js';

const E = globalThis.PowerLoaderExtract;
const L = globalThis.PowerLoaderLocators;
const V2 = { schema: 'powerloader-profile/2' };

const PAGE = `<!DOCTYPE html><html><head><title>Record</title></head><body>
<h1>Jane Doe</h1>
<section id="tenancy"><h2>Tenancy</h2><tenancy-summary></tenancy-summary><hidden-card></hidden-card>
  <dl><dt>Date</dt><dd>12/05/2018</dd></dl></section>
<section id="notice"><h2>Notice</h2><dl><dt>Date</dt><dd>26/08/2026</dd></dl></section>
<section id="account"><h2>Rent account</h2><iframe title="Rent account" id="acc"></iframe></section>
<p id="after">After the frame</p>
</body></html>`;

// The frame's page at an address of the page's own site (jsdom gives a frame with no src about:blank).
const FRAME_URL = 'https://records.example/record/1010/account';
function frameAt(frame, url) {
  Object.defineProperty(frame.contentDocument, 'URL', { value: url, configurable: true });
}
// The page with its parts drawn as a browser would: the component's shadow root, the frame's page.
function build({ agent = false, frameUrl = FRAME_URL } = {}) {
  const dom = new JSDOM(PAGE, { url: 'https://records.example/record/1010', runScripts: 'outside-only' });
  const a = agent ? agentOnDom(dom) : null;
  const doc = dom.window.document;
  const sr = doc.querySelector('tenancy-summary').attachShadow({ mode: 'open' });
  sr.innerHTML = '<dl><dt>Tenancy reference</dt><dd>HH-39455</dd><dt>Rent paid to</dt><dd>Tenant</dd></dl><button type="button">Details</button>';
  const hidden = doc.querySelector('hidden-card');
  hidden.style.display = 'none';
  hidden.attachShadow({ mode: 'open' }).innerHTML = '<button type="button">Secret</button>';
  const frame = doc.querySelector('iframe');
  const fw = frame.contentWindow;
  if (agent) fw.HTMLElement.prototype.getClientRects = function () { return [1]; };
  frame.contentDocument.body.innerHTML = '<dl><dt>Statement date</dt><dd>25/11/2026</dd><dt>Arrears</dt><dd>£2,084.66</dd></dl>';
  if (frameUrl) frameAt(frame, frameUrl);
  return { dom, doc, a, frame };
}

const read = (doc, expr) => E.probe(doc, expr, V2);
// Read with the frames the agent was told it may read (lib/agent.js sets this for each message).
function withFrames(rule, fn) {
  L.setFrames(rule);
  try { return fn(); } finally { L.setFrames(null); }
}

test('an open shadow root is read when the page’s own tree has nothing: valueFor, CSS, text and roles', () => {
  const { doc } = build();
  assert.deepEqual(read(doc, "page.valueFor('Tenancy reference')"), { count: 1, value: 'HH-39455', from: 'shadow' });
  assert.deepEqual(read(doc, "page.locator('#tenancy').valueFor('Rent paid to')"), { count: 1, value: 'Tenant', from: 'shadow' });
  assert.deepEqual(read(doc, "page.locator('tenancy-summary dd').first()"), { count: 0, value: null }, 'a CSS combinator doesn’t cross into the shadow root (Playwright’s does: locators.md)');
  assert.deepEqual(read(doc, "page.locator('tenancy-summary').locator('dd').first()"), { count: 0, value: null }, 'a pick by place is never read past the page’s own tree');
  assert.equal(read(doc, "page.getByText('Rent paid to')").count, 1, 'the element in the shadow root, not its host as well');
  assert.equal(read(doc, "page.getByRole('button', { name: 'Details' })").count, 1);
  assert.equal(read(doc, "page.getByRole('button', { name: 'Secret' })").count, 0, 'hidden with its host');
  // The page's own tree has dd elements: they are what is found, as before, and the shadow root isn't looked in.
  assert.deepEqual(read(doc, "page.locator('dd').first()"), { count: 1, value: '12/05/2018' });
  assert.equal(L.all("page.locator('dd')", doc, {}).hits.length, 2);
});

test('a frame is read only when nothing else has it, only when the agent was told it may be, and only at an address of the page’s own site', () => {
  const { doc, frame } = build();
  const all = () => true;
  assert.deepEqual(read(doc, "page.valueFor('Arrears')"), { count: 0, value: null }, 'no frame rule: no frame');
  assert.deepEqual(withFrames(all, () => read(doc, "page.valueFor('Arrears') | number")), { count: 1, value: 2084.66, from: 'frame' });
  assert.deepEqual(withFrames(all, () => read(doc, "page.locator('#acc').valueFor('Arrears')")), { count: 1, value: '£2,084.66', from: 'frame' });
  assert.deepEqual(withFrames(all, () => read(doc, "page.getByTitle('Rent account').valueFor('Statement date') | date")), { count: 1, value: '2026-11-25', from: 'frame' });
  assert.deepEqual(withFrames((d) => d.URL !== FRAME_URL, () => read(doc, "page.valueFor('Arrears')")), { count: 0, value: null }, 'a frame the rule refuses');
  // The rule is never asked about a frame on another site, nor one with no address of its own (an editor's about:blank).
  for (const url of ['https://other.example/account', 'about:blank']) {
    frameAt(frame, url);
    assert.deepEqual(withFrames(all, () => read(doc, "page.valueFor('Arrears')")), { count: 0, value: null }, url);
  }
  // A deep hit counts only when it is the one match in all the components and frames: here one in each, so nothing.
  frameAt(frame, FRAME_URL);
  frame.contentDocument.body.insertAdjacentHTML('beforeend', '<dl><dt>Tenancy reference</dt><dd>FRAME</dd></dl>');
  assert.deepEqual(withFrames(all, () => read(doc, "page.valueFor('Tenancy reference')")), { count: 0, value: null });
  assert.deepEqual(read(doc, "page.valueFor('Tenancy reference')"), { count: 1, value: 'HH-39455', from: 'shadow' }, 'without the frame: the one');
});

test('which frames may be read: the sidebar checks each frame’s own address against the site rules and the page’s site', async () => {
  const rules = { layers: [] };
  const urls = [`${FRAME_URL}`, 'https://records.example/admin/secret', 'https://other.example/account', 'about:blank', 42];
  globalThis.browser = { tabs: { sendMessage: async (id, msg) => (msg.type === 'powerloader:frames' ? urls : null) } };
  const { accessLayers } = await import('../../extension/lib/access.js');
  const layers = accessLayers({ settings: { siteAccess: { rules: [{ id: 'no-admin', effect: 'deny', pattern: 'https://records.example/admin/*', actions: ['read'] }] } } });
  assert.deepEqual(await readableFrames(1, 'https://records.example/record/1010', layers, ['read']), [FRAME_URL]);
  globalThis.browser = { tabs: { sendMessage: async () => { throw new Error('no agent'); } } };
  assert.deepEqual(await readableFrames(1, 'https://records.example/record/1010', rules), []);
  delete globalThis.browser;
});

test('a template that found something before finds the same now: a component and an editor’s frame on the page change nothing', () => {
  // Frozen from the engine before shadow roots and frames were read (b70449a): these must never change.
  const dom = new JSDOM('<body><x-badge></x-badge><dl><dt>A</dt><dd>one</dd><dt>B</dt><dd>two</dd></dl><table><tr><td>r1</td></tr></table><h1>Case</h1><p class="x">Ref A1</p><label for=n>Notes</label><iframe id=ed></iframe></body>', { url: 'https://x.example/' });
  const doc = dom.window.document;
  doc.querySelector('x-badge').attachShadow({ mode: 'open' }).innerHTML = '<dl><dd>badge</dd></dl><table><tr><td>inner</td></tr></table><h1>Inner</h1>';
  const ed = doc.querySelector('iframe');
  ed.contentDocument.body.innerHTML = '<p class="x">typed note</p><h1>Heading</h1><dd>frame</dd>';
  frameAt(ed, 'https://x.example/editor');
  const frozen = {
    "page.locator('dd').nth(1)": { count: 1, value: 'two' },
    "page.locator('dd').first()": { count: 1, value: 'one' },
    "page.locator('td')": { count: 1, value: 'r1' },
    "page.locator('dl').last().locator('dd').first()": { count: 1, value: 'one' },
    "page.locator('p.x')": { count: 1, value: 'Ref A1' },
    "page.locator('h1')": { count: 1, value: 'Case' },
    "page.getByRole('heading')": { count: 1, value: 'Case' },
    "page.locator('body')": { count: 1, value: 'A\none\nB\ntwo\nr1\nCase\nRef A1\nNotes' },
  };
  for (const [expr, want] of Object.entries(frozen)) {
    assert.deepEqual(read(doc, expr), want, expr);
    assert.deepEqual(withFrames(() => true, () => read(doc, expr)), want, `${expr}, with the editor's frame allowed`);
  }
  assert.equal(L.all("page.locator('dd')", doc, {}).hits.length, 2, 'a list finds what it found');
});

test('Power Loader’s own marks on the page are never read: a note in a cell, its closed shadow root', async () => {
  const html = '<body><main><dl><dt>Arrears</dt><dd>£462.83</dd><dt>Rent</dt><dd>£100</dd></dl><table><tr><td>Rent</td><td>1</td></tr><tr><td>Other</td><td>2</td></tr></table></main></body>';
  const dom = new JSDOM(html, { url: 'https://x.example/', runScripts: 'outside-only' });
  const a = agentOnDom(dom);
  const doc = dom.window.document;
  const host = doc.createElement('powerloader-note');
  host.setAttribute('data-powerloader-ui', 'note');
  // Firefox shows an extension a closed root (openOrClosedShadowRoot); jsdom only an open one, so it is open here.
  host.attachShadow({ mode: 'open' }).innerHTML = '<div role="note">Power Loader<div>Check the Rent is right</div></div>';
  doc.querySelectorAll('td')[3].append(host);
  assert.deepEqual(read(doc, "page.locator('tr').filter({ hasText: 'Rent' })"), { count: 1, value: 'Rent 1' });
  assert.equal(read(doc, "page.getByText('Rent')").count, 2, 'the dt and the cell, as before: not the note');
  assert.deepEqual(read(doc, "page.getByRole('note')"), { count: 0, value: null });
  assert.deepEqual(read(doc, "page.getByText('Check the Rent')"), { count: 0, value: null });
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  assert.doesNotMatch(text, /Power Loader|Check the Rent/);
  assert.ok(!(await a.ask({ type: 'powerloader:labelledValues' })).some((v) => /Check/.test(v)));
  assert.doesNotMatch(dom.window.PowerLoaderCapture().html, /powerloader-note|Check the Rent/);
});

test('the same label twice: an error that says to narrow it, and the part of the page narrows it', () => {
  const { doc } = build();
  assert.match(read(doc, "page.valueFor('Date')").error, /Matched 2 elements/);
  assert.deepEqual(read(doc, "page.locator('#notice').valueFor('Date') | date"), { count: 1, value: '2026-08-26' });
  assert.deepEqual(read(doc, "page.locator('section').filter({ has: page.getByRole('heading', { name: 'Notice' }) }).valueFor('Date') | date"), { count: 1, value: '2026-08-26' });
});

test('a slot shows what is put in it, or its own content only when nothing is: in a value read and in the page’s text', async () => {
  const dom = new JSDOM('<body><x-row><span slot="v">£5</span><span slot="l">Arrears</span></x-row><x-c><span>Real</span></x-c></body>', { url: 'https://x.example/', runScripts: 'outside-only' });
  const a = agentOnDom(dom);
  const doc = dom.window.document;
  doc.querySelector('x-row').attachShadow({ mode: 'open' }).innerHTML = '<dl><dt><slot name="l"></slot></dt><dd><slot name="v"></slot></dd></dl>';
  doc.querySelector('x-c').attachShadow({ mode: 'open' }).innerHTML = '<p><slot>Fallback text</slot></p>';
  assert.deepEqual(read(doc, "page.getByText('Fallback text')"), { count: 0, value: null }, 'a slot with something in it doesn’t show its own');
  assert.deepEqual(read(doc, "page.locator('dd')"), { count: 1, value: '£5', from: 'shadow' }, 'in the shadow root: what the slot shows');
  assert.deepEqual(read(doc, "page.locator('dl')"), { count: 1, value: 'Arrears\n£5', from: 'shadow' }, 'in the order the shadow root shows them');
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  assert.match(text, /Arrears\n£5/);
  assert.doesNotMatch(text, /Fallback/);
});

test('the snapshot a template is asked from has the shadow root in its place, never a frame’s page, and a template made from it reads the page', () => {
  const { dom, doc } = build();
  for (const f of ['extract.js', 'locators.js', 'capture.js']) dom.window.eval(readFileSync(new URL(`../../extension/lib/${f}`, import.meta.url), 'utf8'));
  const snap = dom.window.PowerLoaderCapture();
  assert.match(snap.html, /<tenancy-summary><dl><dt>Tenancy reference<\/dt><dd>HH-39455<\/dd>/);
  assert.doesNotMatch(snap.html, /Arrears|Statement date/, 'a frame’s page isn’t sent: the preview can’t show it in its place');
  const copy = parseSnapshot(snap.html, doc);
  cleanHtml(copy, 100000);
  for (const expr of ["page.valueFor('Tenancy reference')", "page.locator('#notice').valueFor('Date') | date"]) {
    assert.deepEqual(read(copy, expr).value, read(doc, expr).value, expr);
  }
});

test('the text the assistant and the privacy check see, and the values treated as personal, include the shadow root, never a frame', async () => {
  const { a } = build({ agent: true });
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  assert.match(text, /Tenancy reference\nHH-39455/);
  assert.doesNotMatch(text, /Arrears|2,084/);
  const values = await a.ask({ type: 'powerloader:labelledValues' });
  assert.ok(values.includes('HH-39455'), values.join('|'));
  assert.ok(!values.includes('£2,084.66'));
});

test('a value marked on the page in a shadow root is taken away again', async () => {
  const { a, dom } = build({ agent: true });
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  const start = text.indexOf('HH-39455');
  await a.ask({ type: 'powerloader:highlightPII', text, spans: [{ start, end: start + 8, color: '#fc0', name: 'Reference', score: 0.9 }] });
  const sr = dom.window.document.querySelector('tenancy-summary').shadowRoot;
  assert.equal(sr.querySelectorAll('mark').length, 1);
  await a.ask({ type: 'powerloader:clearPII' });
  assert.equal(sr.querySelectorAll('mark').length, 0);
  assert.equal(sr.querySelector('dd').textContent, 'HH-39455');
});

test('a frame isn’t read while the real-time privacy filter runs in it, and the test says so', async () => {
  const { a, dom, frame } = build({ agent: true });
  dom.window.performance.now = () => 60000;
  frame.getBoundingClientRect = () => ({ width: 400, height: 200, top: 0, left: 0, right: 400, bottom: 200 });
  const profile = { ...V2, fields: { arrears: "page.valueFor('Arrears') | number" } };
  assert.deepEqual(await a.ask({ type: 'powerloader:frames' }), [FRAME_URL]);
  assert.deepEqual((await a.ask({ type: 'powerloader:probe', frames: [FRAME_URL], profile })).arrears, { count: 1, value: 2084.66, from: 'frame' });
  assert.equal((await a.ask({ type: 'powerloader:probe', profile })).arrears.count, 0, 'not told it may: not read');
  frame.contentDocument.documentElement.setAttribute('data-powerloader-filter', 'on');
  const p = (await a.ask({ type: 'powerloader:probe', frames: [FRAME_URL], profile })).arrears;
  assert.equal(p.count, 0);
  assert.ok(p.why.includes('filtered'), p.why.join());
  assert.ok(!p.why.includes('frame'));
});

test('a value a test finds nothing for says what on the page may hide it, by kind, never by its words; only the main content counts', async () => {
  const dom = new JSDOM(`<body>
    <nav><button aria-expanded="false">Menu</button><button aria-expanded="false" aria-controls="sub">Services</button><ul id="sub" hidden></ul></nav>
    <main>
    <div role="tablist"><button role="tab" aria-selected="true">Summary</button><button role="tab" aria-selected="false">Contact</button></div>
    <button aria-expanded="false" aria-controls="more">Show more</button><div id="more" hidden><dl><dt>Type</dt><dd>Starter</dd></dl></div>
    <nav aria-label="Pages of letters"><a href="?p=2" rel="next">Next page</a></nav>
    <dl><dt>Employer</dt><dd></dd></dl></main></body>`, { url: 'https://records.example/record/1010', runScripts: 'outside-only' });
  dom.window.performance.now = () => 60000; // a page open a minute: read as it is, nothing waited for
  const a = agentOnDom(dom);
  const probes = await a.ask({ type: 'powerloader:probe', profile: { ...V2, fields: { email: "page.valueFor('Email')", employer: "page.valueFor('Employer')", type: "page.valueFor('Type')" } } });
  assert.deepEqual(probes.email.why, ['tabs', 'closed', 'pages']);
  assert.deepEqual(probes.employer.why, ['tabs', 'closed', 'pages'], 'found, with nothing in it yet');
  assert.equal(probes.type.why, undefined, 'read: nothing to say');
  const t = judgeTest({ profile: { ...V2, name: 'x', match: ['https://records.example/*'], fields: {} } }, probes, { url: 'https://records.example/record/1010', lib: null });
  assert.equal(t.fields.email.error, `Matches nothing on this page: ${HINTS.tabs}; ${HINTS.closed}; ${HINTS.pages}`);
  assert.match(t.fields.employer.error, /^Reads nothing: it may be on a tab/);
  assert.deepEqual(t.fields.email.why, ['tabs', 'closed', 'pages']);
  assert.doesNotMatch(JSON.stringify(t), /Contact|Starter|letters/, 'the page’s words aren’t in it');
  // Only the menus closed, a small or hidden frame of another site: nothing to say.
  const quiet = new JSDOM(`<body><nav><button aria-expanded="false" aria-controls="sub">Services</button><ul id="sub" hidden></ul></nav><main><button aria-expanded="false">Open</button><iframe src="https://ads.example/x"></iframe><dl><dt>A</dt><dd>1</dd></dl></main></body>`, { url: 'https://records.example/record/1010', runScripts: 'outside-only' });
  quiet.window.performance.now = () => 60000;
  const q = await agentOnDom(quiet).ask({ type: 'powerloader:probe', profile: { ...V2, fields: { email: "page.valueFor('Email')" } } });
  assert.deepEqual(q.email.why, []);
});

test('a part of the main content still loading (aria-busy) is waited for, past the usual few seconds, when reading', async () => {
  const dom = new JSDOM('<body><main><div id="w" aria-busy="true"><p>Loading…</p></div></main></body>', { url: 'https://records.example/record/1010', runScripts: 'outside-only' });
  const a = agentOnDom(dom);
  const w = dom.window.document.getElementById('w');
  setTimeout(() => { w.innerHTML = '<dl><dt>Weekly income</dt><dd>£136.54</dd></dl>'; w.setAttribute('aria-busy', 'false'); }, 5000);
  const started = Date.now();
  const probes = await a.ask({ type: 'powerloader:probe', profile: { ...V2, fields: { weekly: "page.valueFor('Weekly income') | number" } } });
  assert.ok(Date.now() - started >= 4900, 'waited for it');
  assert.deepEqual(probes.weekly, { count: 1, value: 136.54 });
});

test('filling, and a busy part outside the main content, keep to the usual few seconds', async () => {
  const dom = new JSDOM('<body><nav><div aria-busy="true">Loading menu…</div></nav><main><div id="w" aria-busy="true">Loading…</div></main></body>', { url: 'https://records.example/record/1010', runScripts: 'outside-only' });
  dom.window.performance.now = () => 60000;
  const a = agentOnDom(dom);
  let started = Date.now();
  await a.ask({ type: 'powerloader:fill', plan: { items: [] } });
  const fill = Date.now() - started;
  assert.ok(fill >= 3900 && fill < 5000, `fill waited ${fill} ms`);
  dom.window.document.getElementById('w').removeAttribute('aria-busy');
  started = Date.now();
  await a.ask({ type: 'powerloader:probe', profile: { ...V2, fields: { x: "page.valueFor('X')" } } });
  const probe = Date.now() - started;
  assert.ok(probe >= 3900 && probe < 5000, `a busy menu: read after ${probe} ms`);
});

test('a place on a page just loaded that is still empty is read again when the page draws into it, in a shadow root too; an empty value costs at most a second', async () => {
  const dom = new JSDOM('<body><dl><dt>Employer</dt><dd id="e"></dd></dl><x-income></x-income></body>', { url: 'https://records.example/record/1010', runScripts: 'outside-only' });
  const a = agentOnDom(dom);
  const sr = dom.window.document.querySelector('x-income').attachShadow({ mode: 'open' });
  sr.innerHTML = '<dl><dt>Weekly income</dt><dd></dd></dl>';
  setTimeout(() => { dom.window.document.getElementById('e').textContent = 'Riverside Care Homes'; }, 800);
  const profile = { ...V2, fields: { employer: "page.valueFor('Employer')" } };
  assert.deepEqual(await a.ask({ type: 'powerloader:probe', profile }), { employer: { count: 1, value: 'Riverside Care Homes' } });
  setTimeout(() => { sr.querySelector('dd').textContent = '£136.54'; }, 300);
  assert.deepEqual(await a.ask({ type: 'powerloader:probe', profile: { ...V2, fields: { weekly: "page.valueFor('Weekly income') | number" } } }), { weekly: { count: 1, value: 136.54, from: 'shadow' } }, 'a change in a shadow root counts');
  const out = await a.ask({ type: 'powerloader:extract', profile: { ...profile, name: 'x', match: ['https://records.example/*'] } });
  assert.equal(out.data.employer, 'Riverside Care Homes');
  let started = Date.now();
  const none = await a.ask({ type: 'powerloader:probe', profile: { ...V2, fields: { email: "page.valueFor('Email')" } } });
  assert.equal(none.email.count, 0);
  assert.ok(Date.now() - started < 1000, 'not found at all: not waited for');
  // Empty for good, on a page just loaded: at most a second more; on a page open a while: nothing more.
  dom.window.document.getElementById('e').textContent = '';
  started = Date.now();
  await a.ask({ type: 'powerloader:probe', profile });
  assert.ok(Date.now() - started < 1700, `${Date.now() - started} ms`);
  dom.window.performance.now = () => 60000;
  started = Date.now();
  await a.ask({ type: 'powerloader:probe', profile });
  assert.ok(Date.now() - started < 600, `${Date.now() - started} ms`);
});

// The reviewer's cases (a second review of the fallback): what the page's own tree finds is as before; past it,
// only a value read on its own, the one match there, never by place, never a row of a list or a page check, never a
// value only some cases have, and said.
const mk = (html) => new JSDOM(html, { url: 'https://x.example/rec/1' }).window.document;

test('past the page’s own tree: one match or nothing, never by place, and said', () => {
  const doc = mk('<body><section id="tenancy"><dl><dt>Start date</dt><dd>01/01/2020</dd></dl></section><account-summary></account-summary><other-summary></other-summary></body>');
  doc.querySelector('account-summary').attachShadow({ mode: 'open' }).innerHTML = '<dl><dt>Arrears</dt><dd>£999 (last year)</dd><dt>Status</dt><dd>Closed</dd></dl>';
  doc.querySelector('other-summary').attachShadow({ mode: 'open' }).innerHTML = '<dl><dt>Status</dt><dd>Open</dd></dl>';
  assert.deepEqual(read(doc, "page.valueFor('Arrears')"), { count: 1, value: '£999 (last year)', from: 'shadow' }, 'the one: read, and said to be from a component');
  assert.deepEqual(read(doc, "page.valueFor('Status')"), { count: 0, value: null }, 'two components with it: nothing, never a guess');
  assert.deepEqual(read(doc, "page.locator('#tenancy').valueFor('Arrears')"), { count: 0, value: null }, 'narrowed to a part of the page without it');
  assert.deepEqual(read(doc, "page.locator('dd').nth(2)"), { count: 0, value: null }, 'by place: never past the page’s own tree');
  assert.deepEqual(read(doc, "page.locator('dd').last()"), { count: 1, value: '01/01/2020' }, 'as before');
  assert.deepEqual(read(doc, "page.locator('account-summary').locator('dd').last()"), { count: 0, value: null }, 'by place, in the component: nothing');
  // A list's rows and a page check: the page's own tree only.
  assert.equal(L.all("page.locator('account-summary dd, dd')", doc, {}).hits.length, 1);
  assert.equal(E.extract(doc, { ...V2, name: 'x', match: ['https://x.example/*'], fields: { rows: ["page.locator('dt')", { name: "row.textContent()" }] } }).data.rows.length, 1, 'a list: the light dt only');
  assert.equal(L.runChecks([{ kind: 'page', expect: "expect(page.getByText('Closed')).toBeVisible()" }], doc, {}).applies, false, 'a page check: as before');
  // extract says where a value came from, by its field.
  const out = E.extract(doc, { ...V2, name: 'x', match: ['https://x.example/*'], fields: { arrears: "page.valueFor('Arrears')", start: "page.valueFor('Start date')" } });
  assert.deepEqual(out.from, { arrears: 'shadow' });
  // Asked to keep to the page itself (a value only some cases have): nothing past it.
  assert.equal(E.extract(doc, { ...V2, name: 'x', match: ['https://x.example/*'], fields: { arrears: "page.valueFor('Arrears')" } }, { light: ['arrears'] }).data.arrears, null);
  assert.deepEqual(E.probe(doc, "page.valueFor('Arrears')", { ...V2, light: true }), { count: 0, value: null });
});

test('the reviewer’s probe: wherever the engine before found something, it finds the same', () => {
  const r = (doc, x) => read(doc, x);
  let doc = mk('<body><dl><dt>Arrears</dt><dd>£462.83</dd></dl><table><tr><td>Rent</td><td>1</td></tr><tr><td>Other</td><td>2</td></tr></table></body>');
  const h = doc.createElement('powerloader-note');
  h.setAttribute('data-powerloader-ui', 'note');
  h.attachShadow({ mode: 'open' }).innerHTML = '<div role="note">Power Loader<div>Check the Rent is right</div></div>';
  doc.querySelectorAll('td')[3].append(h);
  assert.deepEqual(r(doc, "page.locator('tr').filter({ hasText: 'Rent' })"), { count: 1, value: 'Rent 1' });
  assert.deepEqual(r(doc, "page.getByText('Rent')"), { count: 1, value: 'Rent' });
  assert.deepEqual(r(doc, "page.getByRole('note')"), { count: 0, value: null });
  assert.deepEqual(r(doc, "page.getByText('Check the Rent')"), { count: 0, value: null });
  doc = mk('<body><h1>Case</h1><p class="x">Ref A1</p><iframe></iframe></body>');
  doc.querySelector('iframe').contentDocument.body.innerHTML = '<p class="x">typed</p><h1>H</h1>';
  assert.deepEqual(r(doc, "page.locator('p.x')"), { count: 1, value: 'Ref A1' });
  assert.deepEqual(r(doc, "page.locator('h1')"), { count: 1, value: 'Case' });
  assert.deepEqual(r(doc, "page.getByRole('heading')"), { count: 1, value: 'Case' });
  doc = mk('<body><x-nav></x-nav><main><p>No arrears</p></main></body>');
  doc.querySelector('x-nav').attachShadow({ mode: 'open' }).innerHTML = '<ul><li class="count">3</li></ul>';
  assert.deepEqual(r(doc, "page.locator('main .count')"), { count: 0, value: null });
  assert.deepEqual(r(doc, "page.locator('main').locator('.count')"), { count: 0, value: null });
  doc = mk('<body><table><thead><tr><th>Week</th><th>Day</th><th>Hours</th></tr></thead><tbody><tr><td rowspan="2">1</td><td>Mon</td><td>7</td></tr><tr><td>Tue</td><td>8</td></tr></tbody></table></body>');
  assert.deepEqual(r(doc, "page.locator('tbody tr').nth(1).cell({ column: 'Day' })"), { count: 1, value: 'Tue' });
  assert.deepEqual(r(doc, "page.locator('tbody tr').nth(1).cell({ column: 'Week' })"), { count: 1, value: '1' }, 'the week the row is in (the engine before: nothing)');
});

test('a value only some cases have is never taken from inside a component or a frame; one that is, is said in the test', () => {
  const lib = { fields: { arrears: { type: 'money', sometimes: true }, ref: { type: 'text' } } };
  const d = { profile: { ...V2, name: 'x', match: ['https://x.example/*'], fields: {} } };
  const t = judgeTest(d, { arrears: { count: 1, value: '£999', from: 'shadow' }, ref: { count: 1, value: 'HH-1', from: 'frame' } }, { url: 'https://x.example/rec/1', lib });
  assert.equal(t.fields.arrears.ok, false);
  assert.match(t.fields.arrears.error, /^Matches nothing/);
  assert.deepEqual([t.fields.ref.ok, t.fields.ref.from], [true, 'frame']);
  const clip = clipFromExtract(lib, { id: 'p', version: '1', name: 'x' }, { data: { arrears: '999', ref: 'HH-1' }, url: 'https://x.example/rec/1', title: 'x', from: { arrears: 'shadow', ref: 'frame' } });
  assert.deepEqual(clip.values, { ref: 'HH-1' });
});

test('outlining what is read finds what a read finds; a fill never acts in a frame, and says so', async () => {
  const { a, dom, frame } = build({ agent: true });
  frame.contentDocument.body.insertAdjacentHTML('beforeend', '<label for="n">Note</label><input id="n">');
  const show = (frames) => a.ask({ type: 'powerloader:showValues', atUrl: dom.window.location.href, frames, schema: V2.schema, fields: { arrears: "page.valueFor('Arrears')" }, state: 'before' });
  assert.deepEqual((await show(undefined)).found, [], 'no frames said: not outlined, as not read');
  assert.deepEqual((await show([FRAME_URL])).found, ['arrears'], 'the frames a read may read: outlined');
  const fill = await a.ask({ type: 'powerloader:fill', plan: { schema: V2.schema, items: [{ target: "page.getByLabel('Note')", value: 'x' }] } });
  assert.match(fill.failed[0].reason, /a frame\): Power Loader fills only the page itself, so fill this box manually/);
  assert.equal(frame.contentDocument.getElementById('n').value, '');
});

test('pick mode on a page with a component holding values: no error, the page’s own values offered, the component’s read by label and said to be', async () => {
  // The integration's repro: pickSelector walked off the top of a shadow root (cur.parentElement is null there).
  for (const schema of [null, 'powerloader-profile/2']) {
    const dom = new JSDOM('<!DOCTYPE html><body><h1>Case HSG/2026/1001</h1><p><b>Status:</b> Open</p><div id="h"></div></body>', { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' });
    const r = dom.window.document.getElementById('h').attachShadow({ mode: 'open' });
    r.innerHTML = '<table><thead><tr><th>Amount</th></tr></thead><tbody><tr><td>£12.00</td></tr><tr><td>£13.00</td></tr></tbody></table><span>Loose £14.00</span>';
    const a = agentOnDom(dom);
    const { candidates } = await a.ask({ type: 'powerloader:pickStart', selected: [], ...(schema ? { schema } : {}) });
    const values = candidates.map((c) => c.value);
    assert.ok(values.includes('Open'), `${schema || 'v1'}: the page’s own value is offered`);
    assert.ok(!values.some((v) => /£1[234]\.00/.test(v)), `${schema || 'v1'}: a component’s value isn’t offered to pick (never by place past the page’s own tree)`);
    assert.ok(candidates.every((c) => typeof c.selector === 'string' && c.selector), `${schema || 'v1'}: each has a selector`);
    await a.ask({ type: 'powerloader:pickStop' });
  }
  // Still read from the component by its label, and said to be (E2's narrowed fallback).
  const dom = new JSDOM('<!DOCTYPE html><body><h1>Case</h1><div id="h"></div></body>', { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' });
  dom.window.document.getElementById('h').attachShadow({ mode: 'open' }).innerHTML = '<dl><dt>Arrears</dt><dd>£250.00</dd></dl>';
  const out = await agentOnDom(dom).ask({ type: 'powerloader:extract', profile: { schema: 'powerloader-profile/2', id: 'p', name: 'p', match: ['*'], fields: { arrears: "page.valueFor('Arrears')" } } });
  assert.equal(out.data.arrears, '£250.00');
  assert.equal(out.from?.arrears, 'shadow');
});
