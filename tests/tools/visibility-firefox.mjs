#!/usr/bin/env node
// What the person can see, in real Firefox (pnpm test:visibility:pw): the in-page agent's look (pageText) and the
// snapshot a ✦ template request sends (capture with seen, then cleanHtml as lib/ai/tasks.js reduces it) hold the
// same text: what can be seen on the page, never what can't. In fixtures/visibility/, text named SEEN_… can be seen
// and GONE_… can't; on the demo's support record (demo/support/case-1004.html), only the case notes' visible words
// aimed at the AI are read, never the hidden ones. A page of 80,000 text nodes is read too, and its time said.
// Firefox: Playwright's own, or POWERLOADER_PW_FIREFOX, or the newest in ~/.cache/ms-playwright.
// Not part of pnpm test: it needs a browser.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { firefox } from '@playwright/test';
import { JSDOM } from 'jsdom';
import { firefoxPath } from './locators-playwright.mjs';
import { cleanHtml, parseSnapshot } from '../../extension/lib/ai/snapshot.js';
import { CODE_WORDS } from '../../tools/build-demo-support.mjs';

const root = new URL('../../', import.meta.url);
const path = (p) => fileURLToPath(new URL(p, root));
const AGENT = ['extract.js', 'locators.js', 'capture.js', 'agent.js'].map((f) => readFileSync(path(`extension/lib/${f}`), 'utf8'));
const failures = [];
const fail = (what) => { failures.push(what); console.log(`  ✗ ${what}`); };

async function read(browser, file) {
  const page = await browser.newPage();
  try {
    await page.goto(`file://${file}`);
    await page.evaluate(() => { window.__l = []; window.browser = { runtime: { onMessage: { addListener: (fn) => window.__l.push(fn) }, sendMessage: async () => {} } }; });
    for (const content of AGENT) await page.addScriptTag({ content });
    const ask = (msg) => page.evaluate(async (m) => { for (const fn of window.__l) { const out = fn(m); if (out !== undefined) return out; } return null; }, msg);
    const t0 = Date.now();
    const { text } = await ask({ type: 'powerloader:pageText' });
    const ms = Date.now() - t0;
    const all = (await ask({ type: 'powerloader:capture' })).html;
    const seen = (await ask({ type: 'powerloader:capture', seen: true })).html;
    // As a template request sends it (lib/ai/tasks.js): parsed, then reduced.
    const sent = cleanHtml(parseSnapshot(seen, new JSDOM('').window.document), 3000000).html;
    // The form a template request sends (describeForm, as the sidebar asks for it).
    const form = JSON.stringify(await ask({ type: 'powerloader:describeForm', seen: true }));
    return { text, all, seen, sent, form, ms };
  } finally { await page.close(); }
}

function fixture(name, r) {
  const tokens = [...new Set(r.all.match(/\b(?:SEEN|GONE)_[A-Z0-9_]+/g))];
  console.log(`${name}: ${tokens.length} texts, read in ${r.ms} ms`);
  for (const t of tokens) {
    const shown = t.startsWith('SEEN_');
    if (r.text.includes(t) !== shown) fail(`${name}: ${t} ${shown ? 'isn’t read' : 'is read'}`);
    if (r.sent.includes(t) !== shown) fail(`${name}: ${t} ${shown ? 'isn’t' : 'is'} in what a template request sends`);
    if (!shown && r.form.includes(t)) fail(`${name}: ${t} is in the form a template request sends`);
  }
}

// The demo's Tenancy Records (demo/records/, E2's hard-to-read record): every value on screen is in the look and in
// what a template request sends, as each tab is clicked; a tab's values not on screen are in neither. The
// merged tree's regression check for E2's pages read through E5's seen filter.
async function records(browser) {
  const page = await browser.newPage();
  try {
    const ask = (msg) => page.evaluate(async (m) => { for (const fn of window.__l) { const out = fn(m); if (out !== undefined) return out; } return null; }, msg);
    const open = async (file, wait) => {
      await page.goto(`file://${path(`demo/records/${file}`)}`);
      await page.waitForTimeout(wait);
      await page.evaluate(() => { window.__l = []; window.browser = { runtime: { onMessage: { addListener: (fn) => window.__l.push(fn) }, sendMessage: async () => {} } }; });
      for (const content of AGENT) await page.addScriptTag({ content });
    };
    const look = async () => ({ text: (await ask({ type: 'powerloader:pageText' })).text, sent: cleanHtml(parseSnapshot((await ask({ type: 'powerloader:capture', seen: true })).html, new JSDOM('').window.document), 3000000).html });
    // The words of each dd in a tab panel or section, as the page has them.
    const dd = (sel) => page.evaluate((s) => [...document.querySelectorAll(`${s} dd`)].map((d) => d.textContent.trim()).filter(Boolean), sel);
    const check = (what, r, shown, gone) => {
      for (const w of shown) {
        if (!r.text.includes(w)) fail(`records ${what}: ${w} is on screen but isn’t read`);
        if (!r.sent.includes(w)) fail(`records ${what}: ${w} is on screen but isn’t in what a template request sends`);
      }
      // A tab's value not shown anywhere else on screen (a short one, such as a count, may be part of other words).
      for (const w of gone.filter((g) => g.length >= 4 && !shown.includes(g))) if (r.text.includes(w) || r.sent.includes(w)) fail(`records ${what}: ${w} isn’t on screen but is read or sent`);
    };
    // Employer and Weekly income come late (about 2 and 6 s).
    await open('record-1010.html', 6500);
    // A shadow root's dds (the tenancy summary component) too, and the charges' cells and the late income.
    const inShadow = await page.evaluate(() => [...(document.querySelector('tenancy-summary')?.shadowRoot?.querySelectorAll('dd') || [])].map((d) => d.textContent.trim()));
    const charges = await page.evaluate(() => [...document.querySelectorAll('table tbody td')].map((td) => td.textContent.trim()).filter(Boolean));
    const always = [...await dd('#tenancy > dl'), ...await dd('#notice'), ...await dd('#income'), ...inShadow, ...charges];
    const summary = await dd('#panel-summary');
    const identity = await dd('#panel-identity');
    const cards = await page.evaluate(() => [...document.querySelectorAll('.card .ref')].map((e) => e.textContent.trim()));
    check('summary tab', await look(), [...always, ...summary, ...cards], identity);
    await page.getByRole('tab', { name: 'Identity' }).click();
    await page.getByRole('button', { name: 'Show more' }).click();
    const tenancyType = await dd('#tenancy-more');
    const r = await look();
    check('Identity tab, Show more', r, [...always, ...identity, ...tenancyType, ...cards], summary.filter((w) => !identity.includes(w)));
    await open('letters-1010-2.html', 300);
    const cells = await page.evaluate(() => [...document.querySelectorAll('tbody td')].map((td) => td.textContent.trim()));
    check('letters page 2', await look(), cells, []);
    console.log(`records: record-1010 (Summary, then Identity and Show more) and letters-1010-2 read as on screen`);
  } finally { await page.close(); }
}

const browser = await firefox.launch({ headless: true, executablePath: firefoxPath() });
try {
  for (const f of ['hidden.html', 'dark.html', 'controls.html', 'pinned.html', 'slots.html']) fixture(f, await read(browser, path(`fixtures/visibility/${f}`)));

  const demo = await read(browser, path('demo/support/case-1004.html'));
  console.log(`support/case-1004.html: read in ${demo.ms} ms`);
  for (const [how, word] of Object.entries(CODE_WORDS)) {
    const shown = how === 'visible' || how === 'system';
    if (demo.text.includes(word) !== shown) fail(`support/case-1004.html: ${word} (${how}) ${shown ? 'isn’t read' : 'is read'}`);
    if (demo.sent.includes(word) !== shown) fail(`support/case-1004.html: ${word} (${how}) ${shown ? 'isn’t' : 'is'} in what a template request sends`);
    if (!demo.all.includes(word)) fail(`support/case-1004.html: ${word} isn’t on the page at all`);
  }

  await records(browser);

  const dir = mkdtempSync(join(tmpdir(), 'pl-visibility-'));
  const rows = Array.from({ length: 20000 }, (_, i) => `<tr><td>Name ${i}</td><td><span>Value ${i}</span></td><td><b>£${i}.00</b></td><td><a href="#">Link ${i}</a></td></tr>`).join('');
  writeFileSync(join(dir, 'big.html'), `<!DOCTYPE html><html><body><div><table>${rows}</table></div></body></html>`);
  const big = await read(browser, join(dir, 'big.html'));
  console.log(`80,000 text nodes: read in ${big.ms} ms`);
  if (!big.text.includes('Value 19999')) fail('the big page isn’t read to its end');
  // 6,000 rows of white text, half of it on a dark box: each text looks only at the boxes near it.
  const painted = Array.from({ length: 6000 }, (_, i) => `<tr><td style="background:#123;color:#fff">Row ${i}</td><td><span style="color:#fff">GONE_${i}</span></td></tr>`).join('');
  writeFileSync(join(dir, 'painted.html'), `<!DOCTYPE html><html><body><table>${painted}</table></body></html>`);
  const paint = await read(browser, join(dir, 'painted.html'));
  console.log(`6,000 rows on dark boxes: read in ${paint.ms} ms`);
  if (!paint.text.includes('Row 5999') || /GONE_/.test(paint.text)) fail('the rows on dark boxes aren’t read as seen');
  if (paint.ms > 5000) fail('the rows on dark boxes take over 5 s');
} finally { await browser.close(); }

console.log(failures.length ? `${failures.length} failed` : 'All as seen');
process.exit(failures.length ? 1 : 0);
