// How Power Loader's page agent copes with a very long page (demo/scale/, tools/build-demo-scale.mjs), in a real
// Firefox through Playwright, with timings: reading the page's text, its labelled values, its HTML for a template
// request, highlighting what the privacy check found, and a template that reads values at the bottom.
//   node tests/tools/scale-probe.mjs [--json out.json]
// The real lib/extract.js, lib/locators.js, lib/capture.js and lib/agent.js are put in the page, with a stand-in for
// the extension's messaging, as tests/tools/webmail-playwright.mjs does. Not part of pnpm test: it needs a browser.
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { firefox } from '@playwright/test';
import { JSDOM } from 'jsdom';
import { firefoxPath } from './locators-playwright.mjs';
import { serveDemo } from '../../tools/serve-demo.mjs';
import { buildData, ensureSystems } from '../../tools/build-demo-systems.mjs';
import { scaleCases, scaleValues } from '../../tools/build-demo-scale.mjs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { cleanHtml, parseSnapshot } from '../../extension/lib/ai/snapshot.js';
import { chunkText } from '../../extension/lib/pii.js';
import { detect, patternsFor } from '../../extension/lib/privacy-detect.js';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const AGENT = ['extension/lib/extract.js', 'extension/lib/locators.js', 'extension/lib/capture.js', 'extension/lib/agent.js'].map(read).join('\n;\n');
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

await ensureSystems();
const cases = buildData();
const [first] = scaleCases(cases);
const want = scaleValues(cases)[first.no];
const server = http.createServer((req, res) => serveDemo(req, res));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/demo/scale/`;

const browser = await firefox.launch({ headless: true, executablePath: firefoxPath() });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.setDefaultTimeout(120000);
const out = {};
const ms = (t) => Math.round(performance.now() - t);
const log = (k, v) => { out[k] = v; process.stdout.write(`${k}: ${JSON.stringify(v)}\n`); };

async function open(file) {
  await page.goto(BASE + file);
  await page.evaluate((src) => {
    const handlers = [];
    window.browser = { runtime: { onMessage: { addListener: (fn) => handlers.push(fn) }, sendMessage: async () => {} } };
    window.__plAsk = async (msg) => { for (const h of handlers) { const r = h(msg); if (r !== undefined) return r; } return undefined; };
    (0, eval)(src);
  }, AGENT);
}
// Asked in the page and timed there, so the time is the agent's, not Playwright's.
const ask = (msg) => page.evaluate(async (m) => { const t = performance.now(); const r = await window.__plAsk(m); return { r, ms: Math.round(performance.now() - t) }; }, msg);

try {
  for (const file of [`ledger-${first.tenancy.ref}.html`, `household-${first.clientId}.html`]) {
    const at = file.split('-')[0];
    await open(file);
    const html = (await page.content()).length;
    log(`${at}.html`, html);
    const text = await ask({ type: 'powerloader:pageText' });
    log(`${at}.pageText`, { ms: text.ms, chars: text.r.text.length, lines: text.r.text.split('\n').length });
    const labelled = await ask({ type: 'powerloader:labelledValues' });
    log(`${at}.labelledValues`, { ms: labelled.ms, count: labelled.r.length, distinct: new Set(labelled.r).size });
    const labels = await ask({ type: 'powerloader:labels', schema: 'powerloader-profile/2' });
    log(`${at}.labels`, { ms: labels.ms, count: labels.r?.length ?? Object.keys(labels.r || {}).length });
    const cap = await ask({ type: 'powerloader:capture' });
    log(`${at}.capture`, { ms: cap.ms, chars: cap.r.html.length });

    // The template request's HTML (lib/ai/tasks.js 'profile'): reduced, then cut to the AI settings' maxHtmlChars.
    const dom = new JSDOM('');
    let t = performance.now();
    const doc = parseSnapshot(cap.r.html, dom.window.document);
    const cleaned = cleanHtml(doc, 120000);
    const full = cleanHtml(doc, Infinity).html.length;
    const bottom = at === 'ledger' ? 'Balance carried forward' : 'Total weekly income';
    log(`${at}.cleanHtml`, { ms: ms(t), full, sent: cleaned.html.length, truncated: cleaned.truncated, bottomLabelSent: cleaned.html.includes(bottom) });

    // The privacy check on what a template request sends, with every labelled value treated as personal (askAi()).
    const known = [...new Set(labelled.r.map((v) => String(v).trim()).filter((v) => v.length > 2 && v.length <= 200))].map((x) => ({ category: 'reference', text: x }));
    t = performance.now();
    const found = detect(cleaned.html, { known, patterns: patternsFor(null) });
    log(`${at}.detect(template html, labelled values known)`, { ms: ms(t), known: known.length, findings: found.length });
    t = performance.now();
    const foundText = detect(text.r.text, { patterns: patternsFor(null) });
    log(`${at}.detect(page text, patterns only)`, { ms: ms(t), findings: foundText.length });
    log(`${at}.model chunks (2000 chars)`, chunkText(text.r.text).length);

    // Highlighting the findings on the page (the preview's own highlights).
    const spans = foundText.slice(0, 5000).map((f) => ({ start: f.start, end: f.end, color: '#fde' }));
    const hl = await ask({ type: 'powerloader:highlightPII', text: text.r.text, spans });
    log(`${at}.highlightPII`, { ms: hl.ms, spans: spans.length });
    await ask({ type: 'powerloader:clearPII' });

    // A template that reads the values at the bottom.
    const fields = at === 'ledger'
      ? { balance: "page.valueFor('Balance carried forward')", arrears: "page.valueFor('Arrears at year end')", lastPaymentDate: "page.valueFor('Last payment received')", rows: ["page.locator('table.ledger tbody tr')", { date: "row.cell({ column: 'Date' })", balance: "row.cell({ column: 'Balance' })" }] }
      : { income: "page.valueFor('Total weekly income')", outgoings: "page.valueFor('Total weekly outgoings')", size: "page.valueFor('Household size')" };
    const profile = { schema: 'powerloader-profile/2', id: 'p', name: 'scale', match: ['*'], fields };
    const ex = await ask({ type: 'powerloader:extract', profile });
    const vals = ex.r.data || {};
    log(`${at}.extract`, { ms: ex.ms, values: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, Array.isArray(v) ? `${v.length} rows` : v])), diagnostics: (ex.r.diagnostics || []).slice(0, 5) });
    const pr = await ask({ type: 'powerloader:probe', profile });
    log(`${at}.probe`, { ms: pr.ms, counts: Object.fromEntries(Object.entries(pr.r).map(([k, v]) => [k, v.count])) });
    if (at === 'ledger') log('ledger.expected', want.ledger); else log('household.expected', want.household);
  }
} finally {
  await browser.close();
  server.close();
}
if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify(out, null, 2)}\n`);
