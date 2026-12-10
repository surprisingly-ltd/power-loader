#!/usr/bin/env node
// Playwright equivalence (pnpm test:locators:pw): every case in fixtures/locator-cases.json (and, with
// --parity, every top-level field of fixtures/dsl-cases.json, converted from /1 to /2 by lib/convert-profile.js)
// run twice: by Power Loader's engine in jsdom (for --parity, the old /1 engine), and as the exported Playwright
// script in headless Firefox. The elements found
// (compared by the data-pl-id each element is tagged with), the value read and each check's outcome must be
// the same. A case marked "pw" in the fixture is a known, documented difference and is skipped with its reason.
//
// Firefox: Playwright's own, or POWERLOADER_PW_FIREFOX, or the newest in ~/.cache/ms-playwright.
// Not part of pnpm test: it needs a browser.
import { readFileSync, writeFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { firefox, expect as pwExpect } from '@playwright/test';
import { loadCases, runCase, caseDoc } from '../js/helpers/locator-cases.js';
import { helperModule } from '../../extension/lib/playwright-export.js';
import { convertField } from '../../extension/lib/convert-profile.js';
import { JSDOM } from 'jsdom';

const root = new URL('../../', import.meta.url);
const L = globalThis.PowerLoaderLocators;
const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--'));
const verbose = args.includes('--verbose');

export function engineSource() {
  return ['extension/lib/extract.js', 'extension/lib/locators.js'].map((p) => readFileSync(new URL(p, root), 'utf8')).join('\n;\n');
}

export function firefoxPath() {
  if (process.env.POWERLOADER_PW_FIREFOX) return process.env.POWERLOADER_PW_FIREFOX;
  try {
    const own = firefox.executablePath();
    if (own && existsSync(own)) return undefined;
  } catch {
    // not installed: look for another revision
  }
  const dir = join(homedir(), '.cache', 'ms-playwright');
  const revs = existsSync(dir) ? readdirSync(dir).filter((d) => /^firefox-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])) : [];
  for (const r of revs) {
    const p = join(dir, r, 'firefox', 'firefox');
    if (existsSync(p)) return p;
  }
  throw new Error('No Firefox for Playwright: set POWERLOADER_PW_FIREFOX or run npx playwright install firefox');
}

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

export async function openHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'pl-locators-'));
  const helperPath = join(dir, 'powerloader.mjs');
  writeFileSync(helperPath, helperModule(engineSource()));
  const pl = await import(pathToFileURL(helperPath).href);
  const browser = await firefox.launch({ headless: true, executablePath: firefoxPath() });
  const page = await browser.newPage();
  page.setDefaultTimeout(1000);
  const expect = pwExpect.configure({ timeout: 250 });
  return { pl, browser, page, expect };
}

async function ids(loc) {
  if (typeof loc.evaluateAll !== 'function') return ['(page)'];
  return loc.evaluateAll((els) => els.map((e) => e.getAttribute('data-pl-id')));
}

/** One expression in Firefox: { ids, value } or { error }. */
export async function runInFirefox(h, html, expr, { vars = {}, row = null } = {}) {
  const { page, pl } = h;
  await page.setContent(html, { waitUntil: 'load' });
  const ast = L.parse(expr).ast;
  const rowLoc = row ? page.locator(row).first() : null;
  const out = {};
  try {
    const loc = await new AsyncFunction('page', 'row', 'pl', 'vars', `return ${L.chainCode(ast.chain)};`)(page, rowLoc, pl, vars);
    out.ids = await ids(loc);
  } catch (e) {
    return { error: e.message.split('\n')[0] };
  }
  try {
    out.value = await new AsyncFunction('page', 'row', 'pl', 'vars', `return ${L.valueCode(ast)};`)(page, rowLoc, pl, vars);
  } catch (e) {
    out.error = e.message.split('\n')[0];
  }
  return out;
}

export async function checkInFirefox(h, html, check, { vars = {} } = {}) {
  const { page, pl, expect } = h;
  await page.setContent(html, { waitUntil: 'load' });
  const ast = L.parseCheck(check).ast;
  try {
    await new AsyncFunction('page', 'pl', 'vars', 'expect', L.checkCode(ast))(page, pl, vars, expect);
    return { pass: true };
  } catch (e) {
    return { pass: false, reason: e.message.split('\n')[0] };
  }
}

// --parity: an old (/1) field read by the old engine, against its conversion read in Firefox. Fields whose value
// depends on the page's own address (| abs) are skipped: Playwright's setContent page has none.
async function parity(h) {
  const cases = JSON.parse(readFileSync(new URL('../../fixtures/dsl-cases.json', import.meta.url), 'utf8'));
  let same = 0;
  const differ = [];
  const skipped = [];
  for (const c of cases) {
    if (only && !c.name.includes(only)) continue;
    const doc = new JSDOM(c.html, { url: c.url || 'https://example.org/' }).window.document;
    for (const [key, spec] of Object.entries(c.fields || {})) {
      const name = `${c.name} · ${key}`;
      if (typeof spec !== 'string' || spec.startsWith('=') || key.startsWith('@')) continue;
      if (/\|\s*abs\b/.test(spec)) { skipped.push(`${name}: reads the page's address`); continue; }
      const conv = convertField(spec);
      if (conv.problem) { skipped.push(`${name}: not convertible (${conv.problem})`); continue; }
      const old = globalThis.PowerLoaderExtract.extract(doc, { name: 'x', match: ['*'], fields: { [key]: spec } }, { baseUrl: c.url }).data?.[key] ?? null;
      const theirs = await runInFirefox(h, c.html, conv.expr);
      const ok = !theirs.error && isDeepStrictEqual(old, theirs.value ?? null);
      if (ok) { same++; if (verbose) console.log(`  same  ${name}`); } else differ.push({ name, ours: { expr: spec, value: old }, theirs: { expr: conv.expr, ...theirs } });
    }
  }
  return { same, differ, skipped };
}

async function main() {
  if (args.includes('--parity')) {
    const h = await openHarness();
    let r;
    try { r = await parity(h); } finally { await h.browser.close(); }
    for (const s of r.skipped) console.log(`  skip  ${s}`);
    for (const d of r.differ) console.log(`  DIFF  ${d.name}\n        /1 engine:            ${JSON.stringify(d.ours)}\n        /2 in Playwright:     ${JSON.stringify(d.theirs)}`);
    console.log(`\n${r.same} the same, ${r.differ.length} different, ${r.skipped.length} skipped`);
    process.exitCode = r.differ.length ? 1 : 0;
    return;
  }
  const fx = loadCases();
  const h = await openHarness();
  let same = 0;
  const differ = [];
  const skipped = [];
  try {
    for (const c of fx.cases) {
      if (only && !c.name.includes(only)) continue;
      if (c.pw) {
        skipped.push(`${c.name}: ${c.pw}`);
        continue;
      }
      const parsed = c.check ? L.parseCheck(c.check) : L.parse(c.expr);
      if (parsed.error) {
        skipped.push(`${c.name}: doesn’t parse, nothing to export`);
        continue;
      }
      const ours = runCase(fx, c);
      const { html } = caseDoc(fx, c);
      let theirs;
      let ok;
      if (c.check) {
        theirs = await checkInFirefox(h, html, c.check, { vars: c.vars });
        ok = theirs.pass === ours.pass;
      } else {
        theirs = await runInFirefox(h, html, c.expr, { vars: c.vars, row: c.row });
        if (ours.error && !ours.ids) ok = !!theirs.error; // no locator at all (a missing variable…)
        else ok = isDeepStrictEqual(ours.ids, theirs.ids) && (ours.error ? !!theirs.error : !theirs.error && isDeepStrictEqual(ours.value, theirs.value));
      }
      if (ok) {
        same++;
        if (verbose) console.log(`  same  ${c.name}`);
      } else differ.push({ name: c.name, ours, theirs });
    }
  } finally {
    await h.browser.close();
  }
  for (const s of skipped) console.log(`  skip  ${s}`);
  for (const d of differ) console.log(`  DIFF  ${d.name}\n        Power Loader: ${JSON.stringify(d.ours)}\n        Playwright:   ${JSON.stringify(d.theirs)}`);
  console.log(`\n${same} the same, ${differ.length} different, ${skipped.length} skipped`);
  process.exitCode = differ.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
