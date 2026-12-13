// The Playwright export (lib/playwright-export.js exportPlaywright()): its files, one test per step, no case data,
// never a click or a submit, a step it can't write said as test.fixme(), and powerloader.ts's address helpers.
// tests/tools/export-playwright.mjs runs an exported demo flow in Playwright Firefox against the demo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { exportPlaywright } from '../../extension/lib/playwright-export.js';
import { convertProfile } from '../../extension/lib/convert-profile.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const engineSource = '/* engine */';
const dhp = JSON.parse(read('demo/library/flows/discretionary-housing-payment.flow.json'));

test('a demo flow exports as a folder: one test per page and form, in order, sharing what was read', () => {
  const out = exportPlaywright(dhp, { engineSource, convertProfile });
  assert.deepEqual(Object.keys(out).sort(), ['README.md', 'case.example.json', 'flow.spec.ts', 'playwright.config.ts', 'powerloader.ts']);
  const spec = out['flow.spec.ts'];
  assert.deepEqual([...spec.matchAll(/^test\("([^"]+)"/gm)].map((m) => m[1]), ['Employment and income', 'Client record', 'Rent account', 'Discretionary housing payment']);
  assert.match(spec, /test\.describe\.configure\(\{ mode: 'serial' \}\)/);
  assert.match(spec, /await page\.goto\(pl\.url\("http:\/\/localhost:8787\/demo\/client-\{clientId\}\.html", vars, data\)\);/);
  assert.match(spec, /data\["dob"\] = \(await pl\.value\(/, 'fields are read into data');
  assert.match(spec, /pl\.caseValue\(page, vars, data, "firstName", \[\]\); if \(x != null\) \{ await pl\.fill\(page\.locator\('#d-first'\), x\)/, 'boxes are filled from what was read, each exactly one box');
  assert.match(spec, /data\["address"\] = \(await pl\.value\(page\.locator\('#c-address'\), null, \["oneline"\]\)\);/);
  assert.match(spec, /await expect\(page\.locator\('form#dhp'\)\)\.not\.toHaveCount\(0\)/, 'a page check');
  // Values only: nothing in the script clicks, presses or submits, and it holds nothing about anyone.
  assert.doesNotMatch(spec, /\.(click|press|dispatchEvent|submit|tap)\(/);
  for (const v of ['Kowalska', 'Maria', 'QQ 12 34 56 C', '1042']) assert.ok(!Object.values(out).some((t) => t.includes(v)), v);
  assert.deepEqual(Object.keys(JSON.parse(out['case.example.json'])).slice(0, 3), ['ref', 'address', 'arrears']);
  assert.ok(out['powerloader.ts'].includes(JSON.stringify(engineSource)), 'the engine is in the helper module');
  assert.match(out['README.md'], /without submitting/);
});

test('a step that can’t be written is a test.fixme() that says why, and the others are still exported', () => {
  const flow = structuredClone(dhp);
  // An old (/1) template whose when uses :has(), which a locator can't: the converter reports it.
  flow.files['profiles/pages/cm/client-record.json'] = { ...JSON.parse(read('fixtures/demo-profiles-v1/pages/cm/client-record.json')), when: 'body:has(#client-header)' };
  delete flow.files['profiles/pages/harbour-homes/rent-account.json'].urlPattern;
  // An old template that converts is exported converted, keeping its old first match.
  flow.files['profiles/pages/biv/employment.json'] = JSON.parse(read('fixtures/demo-profiles-v1/pages/biv/employment.json'));
  const out = exportPlaywright(flow, { engineSource, convertProfile });
  const spec = out['flow.spec.ts'];
  assert.match(spec, /test\.fixme\("Client record", async \(\) => \{\n {2}\/\/ Not exported: its old template can’t be converted: /);
  assert.match(spec, /test\.fixme\("Rent account", async \(\) => \{\n {2}\/\/ Not exported: its template has no address to open \(urlPattern\)/);
  assert.match(spec, /^test\("Employment and income"/m);
  assert.match(spec, /data\["lastName"\] = \(await pl\.value\(\(await pl\.valueFor\(page\.locator\('#person'\)\.first\(\), 'Surname'\)\)\.first\(\), null, \[\]\)\);/);
  assert.match(out['README.md'], /- Client record: its old template can’t be converted/);
});

test('a /2 template exports as written: valueFor, cell, variables and checks, a warning check reads on', () => {
  const flow = { name: 'Rent', files: {
    'steps.json': { steps: [{ id: 'p1', name: 'Rent account', role: 'input', profileId: 'h/rent' }] },
    'profiles/pages/h/rent.json': {
      schema: 'powerloader-profile/2', id: 'h/rent', name: 'Rent', version: 'v1', match: ['https://h.example/*'], urlPattern: 'https://h.example/rent/{tenancyRef}',
      expect: [
        { check: "expect(page.getByRole('heading', { name: 'Rent account' })).toBeVisible()", kind: 'page', message: 'Not a rent account' },
        { check: "expect(page.locator('#tenancy').valueFor('Tenancy reference')).toHaveText(url.tenancyRef)", kind: 'case', message: 'Another tenancy' },
        { check: "expect(page.locator('#payments tbody tr')).not.toHaveCount(0)", kind: 'data', severity: 'warn', message: 'No payments' },
      ],
      fields: {
        rent: "page.locator('#tenancy').valueFor('Monthly rent') | number",
        payments: ["page.locator('#payments tbody tr')", { date: "row.cell({ column: 'Date' }) | date" }],
        lines: ["page.locator('ul li')"],
      },
    },
  } };
  const spec = exportPlaywright(flow, { engineSource, convertProfile })['flow.spec.ts'];
  assert.match(spec, /await test\.step\("Not a rent account", async \(\) => \{ await expect\(page\.getByRole\('heading', \{ name: 'Rent account' \}\)\)\.toBeVisible\(\); \}\);/);
  assert.match(spec, /await pl\.expectValue\(\(await pl\.valueFor\(page\.locator\('#tenancy'\), 'Tenancy reference'\)\), 'toHaveText', pl\.v\(vars, 'url', 'tenancyRef'\), false\)/);
  assert.match(spec, /try \{ await expect\(page\.locator\('#payments tbody tr'\)\)\.not\.toHaveCount\(0\); \} catch \{ test\.info\(\)\.annotations\.push\(\{ type: 'warning', description: "No payments" \}\); \}/);
  assert.match(spec, /for \(const row1 of await page\.locator\('#payments tbody tr'\)\.all\(\)\) out\.push\(/);
  assert.match(spec, /return \{ "date": \(await pl\.value\(\(await pl\.cell\(row1, 'Date', false\)\), null, \["date"\]\)\) \};/);
  assert.match(spec, /return out\.filter\(pl\.notEmpty\);/, 'empty rows are left out, as in Power Loader');
  assert.match(spec, /data\["lines"\] = \(await pl\.values\(page\.locator\('ul li'\), null, \[\]\)\);/);
});

test('powerloader.ts: an address from its pattern and the case, url.x back from it, a value always given', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pl-export-'));
  const file = join(dir, 'powerloader.mjs');
  writeFileSync(file, exportPlaywright(dhp, { engineSource, convertProfile })['powerloader.ts']);
  const pl = await import(pathToFileURL(file).href);
  const vars = { case: { ref: 'C 1', clientId: '1042' }, url: {} };
  assert.equal(pl.url('https://cm.example/clients/{clientId}/notes?x={ref}', vars, {}), 'https://cm.example/clients/1042/notes?x=C%201');
  assert.equal(pl.url('https://h.example/rent-{tenancyRef}.html', vars, { tenancyRef: 'HH-20931' }), 'https://h.example/rent-HH-20931.html', 'a value read earlier');
  assert.throws(() => pl.url('https://h.example/{tenancyRef}', vars, {}), /case\.tenancyRef has no value for this case/);
  assert.deepEqual(pl.urlVars('https://h.example/rent-{tenancyRef}.html', 'https://h.example/rent-HH%2020931.html#top'), { tenancyRef: 'HH 20931' });
  assert.deepEqual(pl.urlVars('https://h.example/a/{x}', 'https://other.example/a/1'), {});
  // Link filters (profile 3), as Power Loader writes them: the value another way; a part so written is no url.x.
  assert.equal(pl.url('https://h.example/s/{tenancyRef|digits|pad:7}.html', vars, { tenancyRef: 'HH-37571' }), 'https://h.example/s/0037571.html');
  assert.equal(pl.url('https://h.example/l/{caseRef|path}/i.html', vars, { caseRef: 'HSG/2026/1042' }), 'https://h.example/l/HSG/2026/1042/i.html');
  assert.equal(pl.url('https://h.example/p?id={n|nospace|upper}', vars, { n: 'qq 12 34 56 c' }), 'https://h.example/p?id=QQ123456C');
  assert.deepEqual(pl.urlVars('https://h.example/l/{caseRef|path}/s/{t|digits|pad:7}.html', 'https://h.example/l/HSG/2026/1042/s/0037571.html'), { caseRef: 'HSG/2026/1042' });
  assert.throws(() => pl.v({ case: { ref: '  ' } }, 'case', 'ref'), /has no value/, 'never an empty value, which matches anything');
  assert.equal(pl.notEmpty({ '@type': 'X', a: null }), false);
  assert.equal(pl.notEmpty({ a: 0 }), true);
});
