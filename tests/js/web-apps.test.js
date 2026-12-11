// Web apps (web email above all): generated names, plain-line emails, lists drawn in part, opaque addresses,
// late content, editable boxes and opening an email in web email. The same on the demo's web email client in a
// real Firefox: tests/tools/webmail-playwright.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { addField, bindPage, fragileKeys, newFlow, validateFlow } from '../../extension/lib/flows.js';
import { suggestPatterns } from '../../extension/lib/drafts.js';
import { composeError, composeLink, emailApp, emailFor } from '../../extension/lib/journey.js';
import { resolvePolicy } from '../../extension/lib/policy.js';
import { agentOnDom } from './helpers/agent.js';

const L = globalThis.PowerLoaderLocators;
const E = globalThis.PowerLoaderExtract;
const SCHEMA = 'powerloader-profile/2';
const doc = (html) => new JSDOM(html).window.document;
const read = (expr, d) => {
  const r = L.evaluate(expr, d, {});
  return r.error ? { error: r.error } : r.value;
};

test('generated names: hashed classes, counters and record numbers are told from names a person chose', () => {
  const made = { class: ['css-128', 'css-1x2y3z', 'x7Kq2', 'jGG6V', 'sc-bdVaJa', 'Button_root__a1B2c', 'QRfEx', 'QWHGLe', 'iFWKFg', 'kqjzv', 'svelte-xyz12'], id: ['id__12', ':r4:', 'case-1001', 'message-3', 'MSG-122091'], value: ['AAQkADk1234567890abcdefghijklmnop'] };
  const chosen = { class: ['table-scroll', 'col-2', 'mt-4', 'step2', 'HTMLView', 'navBarUI', 'toDoList', 'ms-FocusZone', 'btn-primary', 'MsoNormal', 'gmail_quote', 'mw-parser-output', 'unread', 'inOut'], id: ['ReadingPaneContainerId', 'main-content', 'tenancy', 'referral'], value: ['subject', 'message-body'] };
  for (const [kind, names] of Object.entries(made)) for (const n of names) assert.ok(L.generatedName(n, kind), `${kind} ${n} is generated`);
  for (const [kind, names] of Object.entries(chosen)) for (const n of names) assert.ok(!L.generatedName(n, kind), `${kind} ${n} is a person’s`);
  // Strict, for what the AI is sent: a short one-part name with capitals that isn't words is taken as generated too.
  for (const n of ['Razupt', 'pWJmkc', 'Grhboi']) assert.ok(!L.generatedName(n, 'class') && L.generatedName(n, 'class', { strict: true }), n);
  assert.ok(!L.generatedName('MsoNormal', 'class', { strict: true }) && !L.generatedName('table-scroll', 'class', { strict: true }));
});

test('a locator that finds things by a generated name is warned about, wherever the name is in it', () => {
  assert.deepEqual(L.generatedIn("page.locator('#id__12 .x7Kq2 > div')"), ['id__12', 'x7Kq2']);
  assert.deepEqual(L.generatedIn("page.getByRole('main').filter({ has: page.locator('.css-128') })"), ['css-128']);
  assert.deepEqual(L.generatedIn("page.locator('[data-convid=\"AAQkADk1234567890abcdefghijklmnop\"]')"), ['AAQkADk1234567890abcdefghijklmnop']);
  assert.deepEqual(L.generatedIn("page.getByTestId('id__4')"), ['id__4']);
  assert.deepEqual(L.generatedIn("page.locator('#tenancy').valueFor('Monthly rent')"), []);
  assert.deepEqual(L.generatedIn("page.getByRole('document', { name: 'Message body' }).valueFor('Urgency')"), []);
  const warnings = [];
  const errors = E.validateProfile({ schema: SCHEMA, name: 't', match: ['*'], fields: { urgency: "page.locator('.QWHGLe td').nth(1)" } }, { warnings });
  assert.deepEqual(errors, []);
  assert.match(warnings.join(), /“QWHGLe” looks made by the site’s software/);
});

test('valueFor reads an email’s plain lines: each label’s value stops at the next label, and an address runs on', () => {
  const d = doc(`<div role="document" aria-label="Message body"><p>Good afternoon,</p>
    <div>Client name: Dean Thompson<br>Address: 111 Chapel Hill<br>Westcliff<br>NS8 6QJ<br>Urgency: Routine<br>Respond by: 04/12/2026</div>
    <p><strong>Referrer:</strong> Karen Martin</p></div>`);
  const body = "page.getByRole('document', { name: 'Message body' })";
  assert.equal(read(`${body}.valueFor('Client name')`, d), 'Dean Thompson');
  assert.equal(read(`${body}.valueFor('Address')`, d), '111 Chapel Hill Westcliff NS8 6QJ');
  assert.equal(read(`${body}.valueFor('Urgency')`, d), 'Routine');
  assert.equal(read(`${body}.valueFor('Respond by') | date`, d), '2026-12-04');
  assert.equal(read("page.valueFor('Referrer')", d), 'Karen Martin');
  // As before: a "Label: value" element of its own, and a label on its own line with its value on the next.
  assert.equal(read("page.valueFor('Status')", doc('<ul><li>Status: Open</li></ul>')), 'Open');
  assert.equal(read("page.valueFor('Address')", doc('<p>Address:<br>1 Mill Lane<br>Northtown</p>')), '1 Mill Lane Northtown');
});

test('a list the page draws only part of: the probe says how long it really is, the test fails, a clip warns', () => {
  const d = doc(`<div role="listbox" aria-label="Message list">${[3, 4, 5].map((i) => `<div role="option" aria-setsize="123" aria-posinset="${i}"><span>From ${i}</span></div>`).join('')}</div>`);
  const rows = ["page.getByRole('listbox', { name: 'Message list' }).getByRole('option')", { from: "row.locator('span')" }];
  const probe = E.probe(d, rows, { profile: { schema: SCHEMA } });
  assert.equal(probe.count, 3);
  assert.equal(probe.partial, 123);
  const out = E.extract(d, { schema: SCHEMA, name: 't', match: ['*'], fields: { rows } }, {});
  assert.equal(out.data.rows.length, 3);
  assert.ok(out.diagnostics.some((x) => /shows 3 of its 123 items/.test(x.message)));
  const whole = doc('<ul><li aria-setsize="2">a</li><li aria-setsize="2">b</li></ul>');
  assert.equal(E.probe(whole, ["page.locator('li')"], { profile: { schema: SCHEMA } }).partial, undefined);
});

test('a web email’s message address: its long opaque id is a wildcard, so the page matches every message', () => {
  const at = 'https://mail.example/mail/inbox/id/AAQkADkzZGE1YTVkLWFiODktNGRmYy1hZjQ0LTQ5ZjEwNGNlYzg3ZgAQAKs';
  const { match, urlPattern } = suggestPatterns(at);
  assert.equal(match, 'https://mail.example/mail/inbox/id/*');
  assert.equal(urlPattern, 'https://mail.example/mail/inbox/id/{ref}');
  assert.ok(E.matchUrl([match], 'https://mail.example/mail/inbox/id/AAQkADkxNjc4OGNiLTk1'));
  assert.equal(suggestPatterns('https://mail.example/mail/inbox').match, 'https://mail.example/mail/inbox*');
});

test('a flow whose template finds a value by a generated name has a warning the AI can fix', () => {
  const flow = newFlow({ name: 'Referral' });
  const page = flow.pages.find((p) => p.role === 'input');
  bindPage(flow, page.id, { url: 'https://mail.example/mail/inbox/id/AAQkADkzZGE1YTVkLWFiODktNGRmYy1hZjQ0', title: 'Mail' });
  const key = addField(flow, { label: 'Urgency' });
  page.draft.profile.fields = { [key]: "page.locator('.QWHGLe td').nth(1)" };
  assert.deepEqual(fragileKeys(page), [key]);
  const issue = validateFlow(flow).find((i) => i.code === 'fragile');
  assert.equal(issue.level, 'warn');
  assert.ok(issue.ai && issue.pageId === page.id);
  assert.match(issue.text, /Urgency is found by names the site’s software made/);
  page.draft.profile.fields = { [key]: "page.getByRole('document', { name: 'Message body' }).valueFor('Urgency')" };
  assert.equal(validateFlow(flow).find((i) => i.code === 'fragile'), undefined);
});

// A web app's page: generated classes and ids, a reading pane named by the page, a message named by its subject
// by reference, and a compose window of editable regions.
const APP = `<!DOCTYPE html><html><body><div class="css-385 iFWKFg" id="MainModule">
  <div role="listbox" aria-label="Message list" class="x7Kq2"><div role="option" id="id__3"><span class="QWHGLe">Housing referral: urgent</span></div></div>
  <div role="main" aria-label="Reading pane" class="css-120">
    <div role="region" aria-labelledby="id__9" class="DgRz6b"><div role="heading" aria-level="2" id="id__9" class="css-777">Housing referral: urgent</div>
      <div role="document" aria-label="Message body" class="alCN0b"><table><tbody>
        <tr><td class="css-501"><b>Urgency</b></td><td class="css-502">Urgent</td></tr>
        <tr><td class="css-501"><b>Respond by</b></td><td class="css-502">27/11/2026</td></tr></tbody></table></div></div></div></div>
  <div role="main" aria-label="Compose" class="jGG6V" id="id__20">
    <div class="xbnrt"><span id="id__21">To</span><div contenteditable="true" role="textbox" aria-labelledby="id__21" aria-label="To" class="Razupt"></div></div>
    <input id="id__22" aria-label="Add a subject" class="css-900">
    <div contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message body" class="pWJmkc"><p>old</p></div>
  </div></body></html>`;

test('the agent on a web app: values are offered by their labels and the page’s own names, never generated ones', async () => {
  const a = agentOnDom(new JSDOM(APP, { url: 'https://mail.example/mail/inbox/id/AAQkADkzZGE1', runScripts: 'outside-only' }));
  const { candidates } = await a.ask({ type: 'powerloader:pickStart', selected: [], schema: SCHEMA });
  await a.ask({ type: 'powerloader:pickStop' });
  for (const c of candidates) assert.deepEqual(L.generatedIn(c.selector), [], `${c.value}: ${c.selector}`);
  const by = Object.fromEntries(candidates.map((c) => [c.value, c.selector]));
  assert.equal(by.Urgent, "page.valueFor('Urgency')");
  assert.equal(by['27/11/2026'], "page.valueFor('Respond by')");
  // The subject in the reading pane is scoped by the pane's name, never by the message's own (its subject).
  const subject = candidates.filter((c) => c.value === 'Housing referral: urgent').map((c) => c.selector);
  assert.ok(subject.includes("page.locator('#MainModule').getByRole('heading', { level: 2 })") || subject.some((s) => /Reading pane/.test(s)), subject.join('\n'));
  assert.ok(subject.every((s) => !/name: 'Housing referral/.test(s)), subject.join('\n'));
});

test('the agent on a web app: editable regions are boxes, found by their names, and filled with their text', async () => {
  const a = agentOnDom(new JSDOM(APP, { url: 'https://mail.example/mail/compose', runScripts: 'outside-only' }));
  const form = await a.ask({ type: 'powerloader:describeForm', schema: SCHEMA });
  const by = Object.fromEntries(form.controls.map((c) => [c.label, c]));
  assert.deepEqual(Object.keys(by).sort(), ['Add a subject', 'Message body', 'To']);
  assert.equal(by.To.selector, "page.getByLabel('To', { exact: true })");
  assert.ok(by.To.editable && by['Message body'].type === 'textarea' && by['Message body'].current === 'old');
  for (const c of form.controls) assert.deepEqual(L.generatedIn(c.selector), [], c.selector);
  let blurred = false;
  a.doc.querySelector('[aria-label="To"]').addEventListener('blur', () => { blurred = true; });
  const out = await a.ask({ type: 'powerloader:fill', plan: { schema: SCHEMA, items: [
    { target: by.To.selector, value: 'referrals@example.org' }, { target: by['Message body'].selector, value: 'Thank you.' }, { target: by['Add a subject'].selector, value: 'Your referral' }] } });
  assert.deepEqual(out.failed, []);
  assert.equal(a.doc.querySelector('[aria-label="To"]').textContent, 'referrals@example.org');
  assert.equal(a.doc.querySelector('[aria-multiline]').textContent, 'Thank you.');
  assert.equal(a.doc.querySelector('input').value, 'Your referral');
  assert.ok(blurred, 'the box lost focus, so a recipient box makes its address a recipient');
});

test('reading waits while the page says it is busy, and reads what has arrived since', async () => {
  const dom = new JSDOM('<div role="main" aria-label="Reading pane" aria-busy="true"><div role="progressbar"></div></div>', { url: 'https://mail.example/mail/inbox/id/AAQkADkzZGE1', runScripts: 'outside-only' });
  const a = agentOnDom(dom);
  setTimeout(() => {
    const pane = a.doc.querySelector('[role=main]');
    pane.innerHTML = '<div role="heading" aria-level="2">Rent statement HH-47689</div>';
    pane.removeAttribute('aria-busy');
  }, 300);
  const out = await a.ask({ type: 'powerloader:extract', profile: { schema: SCHEMA, name: 't', match: ['*'], fields: { subject: "page.getByRole('main', { name: 'Reading pane' }).getByRole('heading', { level: 2 })" } } });
  assert.equal(out.data.subject, 'Rent statement HH-47689');
});

test('an email step opens in web email when there is a compose address: from policy (locked) or Settings', () => {
  const e = emailFor({ to: '{referrerEmail}', cc: 'team@example.org', subject: 'Your referral for {name}', body: 'Thank you.\nWe will call you.' }, { referrerEmail: 'karen.martin@example.org', name: 'Dean Thompson' });
  const template = 'https://mail.example/mail/deeplink/compose?to={to}&cc={cc}&subject={subject}&body={body}';
  assert.equal(composeLink(template, e), 'https://mail.example/mail/deeplink/compose?to=karen.martin%40example.org&cc=team%40example.org&subject=Your%20referral%20for%20Dean%20Thompson&body=Thank%20you.%0AWe%20will%20call%20you.');
  assert.equal(composeLink(template, { ...e, mailto: null }), null, 'an email that can’t be opened has no link either');
  assert.equal(composeError(template), null);
  assert.match(composeError('mail.example/compose?to={to}'), /full address/);
  assert.match(composeError('javascript:alert(1)//{to}'), /web address/);
  assert.match(composeError('https://mail.example/compose?to={recipient}'), /\{recipient\} isn’t a part of an email/);
  assert.match(composeError('https://mail.example/compose'), /\{to\} or \{subject\}/);
  const unset = resolvePolicy({}, {});
  assert.deepEqual(emailApp(unset, {}), { composeUrl: null, locked: false });
  assert.deepEqual(emailApp(unset, { emailCompose: template }), { composeUrl: template, locked: false });
  assert.deepEqual(emailApp(unset, { emailCompose: 'not an address' }), { composeUrl: null, locked: false });
  const org = resolvePolicy({ name: 'Org', policy: { email: { composeUrl: template } } }, {});
  assert.deepEqual(emailApp(org, { emailCompose: 'https://other.example/?to={to}' }), { composeUrl: template, locked: true });
});
