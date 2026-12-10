// Runs fixtures/locator-cases.json through lib/locators.js in jsdom: shared by tests/js/locators.test.js and the
// Playwright equivalence run (tests/tools/locators-playwright.mjs), which compares the same results with Firefox.
// Every element is tagged data-pl-id="n" first, so the elements found can be compared by id across browsers.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../../extension/lib/extract.js';
import '../../../extension/lib/locators.js';
import '../../../extension/lib/json-dom.js';

const L = globalThis.PowerLoaderLocators;
export const JSON_PAGE = '{"person":{"name":"Jane","dob":"1980-03-12","tags":["a","b"]},"ok":true}';

export function loadCases(path = new URL('../../../fixtures/locator-cases.json', import.meta.url)) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** The case's document, tagged; html: the tagged page to load in another browser (null for JSON). */
export function caseDoc(fx, c) {
  if (fx.pages[c.page] === '@json') {
    const host = new JSDOM('').window.document;
    const { doc } = globalThis.PowerLoaderJson.jsonToDocument(JSON_PAGE, { documentSource: host });
    doc.querySelectorAll('*').forEach((el, i) => el.setAttribute('data-pl-id', String(i)));
    return { doc, html: null };
  }
  const dom = new JSDOM(fx.pages[c.page], { url: 'https://example.invalid/case' });
  const doc = dom.window.document;
  doc.querySelectorAll('*').forEach((el, i) => el.setAttribute('data-pl-id', String(i)));
  return { doc, html: `<!DOCTYPE html>${doc.documentElement.outerHTML}` };
}

const idOf = (h) => (h instanceof L.TextHit ? h.el : h).getAttribute('data-pl-id');

/** Our engine's answer for a case: { ids, count, value?, error? } or, for a check, { pass, reason? }. */
export function runCase(fx, c) {
  const { doc } = caseDoc(fx, c);
  const vars = c.vars || {};
  if (c.check) {
    const r = L.check(c.check, doc, { vars });
    return r.error ? { pass: false, error: r.reason } : { pass: r.pass };
  }
  const opts = { vars, baseUrl: 'https://example.invalid/case' };
  if (c.row) opts.row = doc.querySelector(c.row);
  const found = L.all(c.expr, doc, opts);
  if (found.error) return { error: found.error };
  const r = L.evaluate(c.expr, doc, opts);
  const out = { ids: found.hits.map(idOf), count: found.hits.length };
  if (r.error) out.error = r.error;
  else out.value = r.value;
  return out;
}
