#!/usr/bin/env node
// Reading the demo's Tenancy Records viewer (tools/build-demo-records.mjs) in headless Firefox with Power Loader's
// own engine (lib/extract.js, lib/locators.js, lib/capture.js), as the in-page agent runs it: for each value, the
// locator a template would use, read at a moment after the page loads, and whether the value is in what a ✦
// template request is made from (the page's snapshot, lib/capture.js). Not part of pnpm test: it needs a browser
// and the demo served (PORT=8812 node tools/serve-demo.mjs).
//
// Each value is read as a template's test reads it: through the in-page agent (lib/agent.js), which waits for the
// page to settle, reads a still-empty place again as the page draws into it, and says what may hide a value it
// finds nothing for (why). --click opens the Contact tab and presses Show more first, as the caseworker would.
//
// Usage: node tests/tools/records-reading-probe.mjs [--port 8812] [--case 1010] [--at 1000,8000] [--click] [--json]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { firefox } from '@playwright/test';
import { buildData, buildRecovery, uk } from '../../tools/build-demo-systems.mjs';
import { lettersOf, LETTERS_PAGE } from '../../tools/build-demo-records.mjs';

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const port = Number(opt('port', 8812));
const no = Number(opt('case', 1010));
const moments = String(opt('at', '1000,8000')).split(',').map(Number);
const root = new URL('../../', import.meta.url);
// The files lib/core.js injects, with a stand-in for the extension's messaging: the agent's listener, called directly.
const engine = ['globalThis.browser = { runtime: { onMessage: { addListener: (fn) => { globalThis.__plListener = fn; } } } };',
  ...['extension/lib/extract.js', 'extension/lib/locators.js', 'extension/lib/capture.js', 'extension/lib/agent.js'].map((p) => readFileSync(new URL(p, root), 'utf8'))].join('\n;\n');
const click = args.includes('--click');

function firefoxPath() {
  if (process.env.POWERLOADER_PW_FIREFOX) return process.env.POWERLOADER_PW_FIREFOX;
  const base = join(homedir(), '.cache/ms-playwright');
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => d.startsWith('firefox-')).sort().reverse() : [];
  return dirs.length ? join(base, dirs[0], 'firefox/firefox') : undefined;
}

const cases = buildData();
const c = cases.find((x) => x.no === no);
const r = buildRecovery(cases).get(no);
const agreementAt = Math.floor(lettersOf(c).findIndex((l) => l.title === 'Tenancy agreement signed') / LETTERS_PAGE) + 1;

// Each value: where it is, what it should read, and the locators: `plain` is what a template would first try,
// `best` the one that reads it, if any.
const VALUES = [
  { key: 'nino', where: 'Identity tab (hidden panel)', want: c.person.nino, plain: "page.valueFor('NI number')" },
  { key: 'email', where: 'Contact tab (fetched on click)', want: c.person.email, plain: "page.valueFor('Email')" },
  { key: 'dob', where: 'Age’s title (tooltip)', want: c.person.dob, plain: "page.valueFor('Age') | date", best: "page.valueFor('Age').locator('abbr').getAttribute('title') | regex:([0-9/]{10}) | date" },
  { key: 'phone', where: 'Call button’s aria-label', want: c.person.phone, plain: "page.getByRole('button', { name: /^Call/ })", best: "page.getByRole('button', { name: /^Call/ }).getAttribute('aria-label') | after:Call" },
  { key: 'ucRef', where: 'Linked records cards (no labels)', want: r.uc?.ref, plain: "page.locator('.card--uc .ref')" },
  { key: 'tenancyRef', where: 'open shadow root', want: c.tenancy.ref, plain: "page.valueFor('Tenancy reference')" },
  { key: 'landlord', where: 'closed shadow root', want: 'Harbour Homes Ltd', plain: "page.valueFor('Landlord')" },
  { key: 'tenancyType', where: 'behind Show more (class)', want: c.tenancy.type, plain: "page.valueFor('Tenancy type')" },
  { key: 'noticeServed', where: '“Date” twice (Tenancy, Notice)', want: r.notice?.served, plain: "page.valueFor('Date') | date", best: "page.locator('#notice').valueFor('Date') | date" },
  { key: 'monthlyRent', where: 'merged-cell table', want: c.tenancy.rent, plain: "page.locator('#charges tbody tr').filter({ hasText: 'Rent' }).cell({ column: 'Monthly' }) | number" },
  { key: 'housing', where: 'pounds and pence apart', want: r.uc?.housing, plain: "page.valueFor('Housing element') | number" },
  { key: 'employer', where: 'drawn after 2 s', want: c.income.employer, plain: "page.valueFor('Employer')" },
  { key: 'weekly', where: 'drawn after 6 s (aria-busy)', want: c.income.weekly, plain: "page.valueFor('Weekly income') | number" },
  { key: 'arrears', where: 'same-origin iframe', want: c.tenancy.arrears, plain: "page.valueFor('Arrears') | number" },
];
const LETTERS = { key: 'agreement', where: `letters list, page ${agreementAt}`, want: c.tenancy.start, plain: "page.locator('#letters tbody tr').filter({ hasText: 'Tenancy agreement' }).cell({ column: 'Date' }) | date" };

const same = (got, want) => got != null && want != null && (String(got) === String(want) || Number(got) === Number(want) || String(got).includes(String(want)));

const browser = await firefox.launch({ headless: true, executablePath: firefoxPath() });
const page = await browser.newPage();
const results = [];
const run = async (url, values, at) => {
  await page.goto(url);
  // The agent is there from the start, as it is when the sidebar has already read the page once.
  await page.addScriptTag({ content: engine });
  if (click && url.includes('/record-')) { await page.getByRole('tab', { name: 'Contact' }).click(); await page.getByRole('button', { name: 'Show more' }).click(); }
  await page.waitForTimeout(at);
  const want = values.map((v) => ({ ...v, want: v.want == null ? null : String(v.want), uk: typeof v.want === 'string' && /^\d{4}-\d\d-\d\d$/.test(v.want) ? uk(v.want) : null }));
  return page.evaluate(async (list) => {
    const snap = globalThis.PowerLoaderCapture().html;
    const fields = {};
    list.forEach((v, i) => { fields[`p${i}`] = v.plain; if (v.best) fields[`b${i}`] = v.best; });
    const started = Date.now();
    // The frames the agent can reach, all allowed here (the sidebar checks each against the site rules: lib/core.js).
    const frames = await globalThis.__plListener({ type: 'powerloader:frames' });
    const probes = await globalThis.__plListener({ type: 'powerloader:probe', frames, profile: { schema: 'powerloader-profile/2', fields } });
    const took = Date.now() - started;
    const res = (k, expr) => (expr ? { expr, count: probes[k].count, value: probes[k].value ?? null, error: probes[k].error || null, why: probes[k].why || null } : null);
    return list.map((v, i) => ({ key: v.key, where: v.where, want: v.want, took, inSnapshot: !!v.want && (snap.includes(v.want) || (!!v.uk && snap.includes(v.uk)) || snap.includes(Number(v.want).toLocaleString('en-GB', { minimumFractionDigits: 2 }))), plain: res(`p${i}`, v.plain), best: res(`b${i}`, v.best) }));
  }, want);
};
for (const at of moments) {
  for (const x of await run(`http://localhost:${port}/demo/records/record-${no}.html`, VALUES, at)) results.push({ at, ...x });
  const lettersUrl = `http://localhost:${port}/demo/records/letters-${no}.html`;
  for (const x of await run(lettersUrl, [LETTERS], at)) results.push({ at, ...x, where: `${LETTERS.where} (page 1 read)` });
}
await browser.close();

if (args.includes('--json')) process.stdout.write(`${JSON.stringify(results, null, 1)}\n`);
else {
  const show = (p) => (p ? (p.error ? `ERROR ${p.error}` : `${p.count} found → ${JSON.stringify(p.value)}${p.why ? ` (why: ${p.why.join(', ')})` : ''}`) : '');
  for (const x of results) {
    const ok = (p) => p && !p.error && same(p.value, x.want);
    process.stdout.write(`[${x.at} ms, read in ${x.took} ms] ${x.key.padEnd(13)} ${x.where.padEnd(34)} want ${JSON.stringify(x.want)}  snapshot:${x.inSnapshot ? 'yes' : 'NO'}\n   plain ${ok(x.plain) ? 'OK  ' : 'FAIL'} ${x.plain.expr}  ${show(x.plain)}\n${x.best ? `   best  ${ok(x.best) ? 'OK  ' : 'FAIL'} ${x.best.expr}  ${show(x.best)}\n` : ''}`);
  }
}
