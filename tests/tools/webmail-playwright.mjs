// Power Loader's page agent on the demo's web email client (demo/mail/, tools/build-demo-mail.mjs), in a real
// Firefox through Playwright: the habits of a web app that break naive automation, each checked.
//   node tests/tools/webmail-playwright.mjs [--verbose]
// The real lib/extract.js, lib/locators.js and lib/agent.js are put in the page, with a stand-in for the
// extension's messaging, so each check is what the extension asks the page. The demo is served from here.
//   - the app: a one page app whose address changes with no load, a list that draws only the rows in view
//   - picking a value: no locator Power Loader suggests names anything generated, and each still finds its value
//     on another message, and after the app is updated (every class and id changes, and wrappers are added)
//   - reading as a message opens: the read waits for the reading pane to load, not reading it empty
//   - a list the page draws only part of is said to be partial, not read as if whole
//   - the compose window: To, Cc and the message body are editable regions, found by their names and filled, an
//     address in To turning into a recipient; the same boxes are found after an update
//   - what the AI is sent: the page's HTML with every generated name taken out, and names given by reference
//     written out
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { firefox } from '@playwright/test';
import { JSDOM } from 'jsdom';
import { firefoxPath } from './locators-playwright.mjs';
import { serveDemo } from '../../tools/serve-demo.mjs';
import { ensureSystems } from '../../tools/build-demo-systems.mjs';
import { buildData, buildReferrals } from '../../tools/build-demo-systems.mjs';
import { buildMailbox, REFERRAL_LAYOUT } from '../../tools/build-demo-mail.mjs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { cleanHtml } from '../../extension/lib/ai/snapshot.js';

const L = globalThis.PowerLoaderLocators;
const verbose = process.argv.includes('--verbose');
const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const AGENT = ['extension/lib/extract.js', 'extension/lib/locators.js', 'extension/lib/capture.js', 'extension/lib/agent.js'].map(read).join('\n;\n');
const SCHEMA = 'powerloader-profile/2';

await ensureSystems();
const cases = buildData();
const box = buildMailbox(cases, buildReferrals(cases));
// A referral's layout is its organisation's (in brackets after the sender's name).
const layoutOf = (m) => REFERRAL_LAYOUT[(/\(([^()]*)\)$/.exec(m.from.name) || [])[1]];
const referral = (layout, n = 0) => box.filter((m) => m.kind === 'referral' && layoutOf(m) === layout)[n];
const detail = (m, label) => (new RegExp(`${label}(?:</b></td><td>|:</strong> |: )([^<\\n]+)`).exec(m.html) || [])[1]?.trim();

const server = http.createServer((req, res) => serveDemo(req, res));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/demo/mail/`;

const browser = await firefox.launch({ headless: true, executablePath: firefoxPath() });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
page.setDefaultTimeout(5000);
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    process.stdout.write(`✓ ${name}\n`);
  } catch (e) {
    failed++;
    process.stdout.write(`✗ ${name}\n  ${e.message.split('\n').join('\n  ')}\n`);
    if (verbose) process.stdout.write(`${e.stack}\n`);
  }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const equal = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} isn’t ${JSON.stringify(b)}`); };

// The agent, in the page, with the extension's messaging stood in for: ask() sends it a message as the sidebar would.
async function inject() {
  await page.evaluate((src) => {
    if (window.__plAsk) return;
    const handlers = [];
    window.__plSent = [];
    window.browser = { runtime: { onMessage: { addListener: (fn) => handlers.push(fn) }, sendMessage: async (m) => { window.__plSent.push(m); } } };
    window.__plAsk = async (msg) => { for (const h of handlers) { const r = h(msg); if (r !== undefined) return r; } return undefined; };
    (0, eval)(src);
  }, AGENT);
}
const ask = (msg) => page.evaluate((m) => window.__plAsk(m), msg);
const probe = (fields) => ask({ type: 'powerloader:probe', profile: { schema: SCHEMA, name: 't', match: ['*'], fields } });
const update = async (release) => { await page.evaluate((r) => localStorage.setItem('demo-mail-release', r), release); };
async function openAt(path) {
  await page.goto(BASE + path);
  await page.getByRole('option').first().waitFor();
}
async function openMessage(m) {
  await openAt(`inbox/id/${m.id}`);
  await page.getByRole('document', { name: 'Message body' }).waitFor();
  await inject();
}

try {
  await check('the app: the address changes with no page load, and the list draws only the rows in view', async () => {
    await openAt('');
    equal(new URL(page.url()).pathname.endsWith('/mail/inbox'), true, 'the app goes to the inbox');
    const marker = await page.evaluate(() => { window.__sameDocument = true; return true; });
    assert(marker, 'marked the document');
    const rows = await page.getByRole('option').count();
    const size = Number(await page.getByRole('option').first().getAttribute('aria-setsize'));
    assert(rows < size && size === box.length, `${rows} rows drawn of ${size} (${box.length} messages)`);
    await page.getByRole('option').nth(1).click();
    await page.getByRole('document', { name: 'Message body' }).waitFor();
    assert(/\/mail\/inbox\/id\/AAQkADk[\w-]{89}$/.test(page.url()), `an opaque message address: ${page.url()}`);
    assert(await page.evaluate(() => window.__sameDocument === true), 'opened in the same document');
    await page.reload();
    await page.getByRole('document', { name: 'Message body' }).waitFor();
  });

  await update('1');
  const table = referral('table');
  const lines = referral('lines');
  const bold = referral('bold');
  let picked = {};
  await check('picking: no locator names anything generated, on each layout of a referral', async () => {
    for (const m of [table, lines, bold]) {
      await openMessage(m);
      const { candidates } = await ask({ type: 'powerloader:pickStart', selected: [], fields: {}, mode: 'values', schema: SCHEMA });
      await ask({ type: 'powerloader:pickStop' });
      const made = candidates.filter((c) => L.generatedIn(c.selector).length);
      equal(made.map((c) => c.selector), [], 'locators with generated names');
      const urgency = candidates.find((c) => c.value === detail(m, 'Urgency'));
      const respond = candidates.find((c) => c.value === detail(m, 'Respond by'));
      // The subject in the reading pane, not in the message's row in the list.
      const subject = candidates.find((c) => c.value === m.subject && /ReadingPane|Reading pane/.test(c.selector));
      assert(subject, `the subject is offered (${candidates.map((c) => `${c.value} → ${c.selector}`).join('\n')})`);
      if (layoutOf(m) === 'lines') {
        // Plain lines in one block: no line is an element of its own to point at, so there is nothing to pick.
        // The ✦ template request reads them by their labels, as here (lib/locators.js valueFor).
        assert(!urgency, 'a line of plain text isn’t offered on its own');
        picked.lines = { urgency: "page.getByRole('document', { name: 'Message body' }).valueFor('Urgency')", respondBy: "page.getByRole('document', { name: 'Message body' }).valueFor('Respond by')", subject: subject.selector };
        continue;
      }
      assert(urgency && respond, `the urgency and respond-by date are offered (${candidates.map((c) => `${c.value} → ${c.selector}`).join('\n')})`);
      picked[layoutOf(m)] = { urgency: urgency.selector, respondBy: respond.selector, subject: subject.selector };
    }
    if (verbose) process.stdout.write(`${JSON.stringify(picked, null, 1)}\n`);
  });

  await check('a picked locator reads the next message of the same layout, and is found by its label', async () => {
    for (const layout of ['table', 'lines', 'bold']) {
      const next = referral(layout, 1);
      await openMessage(next);
      const p = await probe(picked[layout]);
      equal([p.urgency.value, p.respondBy.value, p.subject.value], [detail(next, 'Urgency'), detail(next, 'Respond by'), next.subject], `${layout}: read on another message`);
      assert(/valueFor\('Urgency'\)/.test(picked[layout].urgency) && /valueFor\('Respond by'\)/.test(picked[layout].respondBy), `${layout}: by its label (${picked[layout].urgency}, ${picked[layout].respondBy})`);
    }
  });

  await check('after the app is updated (every class and id changed, wrappers added), each picked locator still reads', async () => {
    await update('2');
    for (const layout of ['table', 'lines', 'bold']) {
      const m = referral(layout, 2);
      await openMessage(m);
      const cls = await page.getByRole('option').first().getAttribute('class');
      const p = await probe(picked[layout]);
      equal([p.urgency.value, p.respondBy.value, p.subject.value], [detail(m, 'Urgency'), detail(m, 'Respond by'), m.subject], `${layout}: after the update (classes now ${cls})`);
    }
    await update('1');
  });

  await check('a locator by generated names works today, breaks after an update, and is warned about', async () => {
    await openMessage(table);
    const css = await page.evaluate(() => {
      const td = [...document.querySelectorAll('[aria-label="Message body"] td')].find((x) => x.textContent.trim() === 'Urgency').nextElementSibling;
      return `.${td.closest('[role=document]').className.split(' ')[0]} td:nth-of-type(2)`;
    });
    const brittle = `page.locator('${css}').nth(5)`;
    equal((await probe({ urgency: brittle })).urgency.value, detail(table, 'Urgency'), `works today (${brittle})`);
    const warnings = [];
    globalThis.PowerLoaderExtract.validateProfile({ schema: SCHEMA, name: 't', match: ['*'], fields: { urgency: brittle } }, { warnings });
    assert(warnings.some((w) => /made by the site’s software/.test(w)), `warned about ${brittle}: ${warnings.join("; ")}`);
    await update('2');
    await openMessage(table);
    const after = (await probe({ urgency: brittle })).urgency;
    const release = await page.evaluate(() => localStorage.getItem('demo-mail-release'));
    assert(after.count === 0 || after.value !== detail(table, 'Urgency'), `broken after the update (release ${release}, ${brittle}): ${JSON.stringify(after)}`);
    await update('1');
  });

  await check('reading as a message opens waits for the reading pane, never reading it while it loads', async () => {
    await openAt('inbox');
    await inject();
    const target = box[3];
    await page.getByRole('option').nth(3).click();
    equal(await page.locator('[aria-label="Reading pane"]').getAttribute('aria-busy'), 'true', 'still loading when read');
    const out = await ask({ type: 'powerloader:extract', atUrl: page.url(), profile: { schema: SCHEMA, name: 't', match: ['*'], fields: { subject: "page.getByRole('main', { name: 'Reading pane' }).getByRole('heading', { level: 2 })" } } });
    equal(out.data.subject, target.subject, 'the subject, once loaded');
  });

  await check('a list the page draws only part of is said to be partial, not read as if whole', async () => {
    await openAt('inbox');
    await inject();
    const p = await probe({ rows: ["page.getByRole('listbox', { name: 'Message list' }).getByRole('option')", { from: 'row.locator(\'span\').first()' }] });
    assert(p.rows.count > 0 && p.rows.partial === box.length, `partial: ${JSON.stringify(p.rows)}`);
  });

  let boxes = null;
  await check('the compose window: To, Cc, the subject and the body are offered by their names, none generated', async () => {
    await page.goto(`${BASE}compose`);
    await page.getByRole('textbox', { name: 'Message body' }).waitFor();
    await inject();
    const form = await ask({ type: 'powerloader:describeForm', schema: SCHEMA });
    const by = Object.fromEntries(form.controls.map((c) => [c.label, c.selector]));
    for (const label of ['To', 'Cc', 'Subject', 'Message body']) assert(by[label], `${label} is a box (${Object.keys(by).join(', ')})`);
    equal(form.controls.filter((c) => L.generatedIn(c.selector).length).map((c) => c.selector), [], 'boxes with generated names');
    boxes = by;
    if (verbose) process.stdout.write(`${JSON.stringify(by, null, 1)}\n`);
  });

  await check('filling the compose window: an address in To becomes a recipient, the body keeps its lines', async () => {
    const url = page.url();
    const out = await ask({ type: 'powerloader:fill', url, plan: { schema: SCHEMA, items: [
      { target: boxes.To, value: 'referrals@example.org' }, { target: boxes.Subject, value: 'Your referral' }, { target: boxes['Message body'], value: 'Thank you.\nWe will be in touch.' }] } });
    equal(out.failed, [], 'nothing failed');
    equal(await page.locator('[data-address]').evaluateAll((e) => e.map((x) => x.dataset.address)), ['referrals@example.org'], 'the recipient');
    equal(await page.getByRole('textbox', { name: 'Add a subject' }).inputValue(), 'Your referral', 'the subject');
    equal((await page.getByRole('textbox', { name: 'Message body' }).innerText()).replace(/\n+/g, '\n').trim(), 'Thank you.\nWe will be in touch.', 'the body');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForURL(/sentitems/);
  });

  await check('the compose window after an update: the same boxes are found, and the compose link fills it', async () => {
    await update('2');
    await page.goto(`${BASE}deeplink/compose?to=a%40example.org&subject=Hello&body=One%0ATwo`);
    await page.getByRole('textbox', { name: 'Message body' }).waitFor();
    await inject();
    const p = await probe(Object.fromEntries(Object.entries(boxes).map(([k, v]) => [k, v])));
    for (const [k, r] of Object.entries(p)) equal(r.count, 1, `${k} found once`);
    equal(await page.locator('[data-address]').evaluateAll((e) => e.map((x) => x.dataset.address)), ['a@example.org'], 'the compose link’s recipient');
    await update('1');
  });

  await check('what the AI is sent: no generated name, and names given by reference written out', async () => {
    await openMessage(lines);
    const snap = await ask({ type: 'powerloader:capture' });
    const doc = new JSDOM(snap.html).window.document;
    const { html } = cleanHtml(doc, 200000);
    const clean = new JSDOM(html).window.document;
    const made = [...clean.querySelectorAll('[id], [class]')].flatMap((el) => [...(el.id && L.generatedName(el.id, 'id') ? [el.id] : []), ...[...el.classList].filter((c) => L.generatedName(c, 'class'))]);
    equal(made, [], 'generated names sent');
    const before = [...doc.querySelectorAll('[class]')].flatMap((el) => [...el.classList]).filter((c) => L.generatedName(c, 'class')).length;
    assert(before > 10, `the page had generated names to take out (${before})`);
    assert(clean.querySelector('[role="region"][aria-label]'), 'the message, named by its subject by reference, has its name written out');
    assert(clean.querySelector('#ReadingPaneContainerId'), 'an id a person chose is kept');
  });

  await check('no errors in the app', async () => equal(pageErrors, [], 'page errors'));
} finally {
  await browser.close();
  server.close();
}
process.stdout.write(failed ? `\n${failed} failed\n` : '\nAll passed\n');
process.exitCode = failed ? 1 : 0;
