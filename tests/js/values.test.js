// Values written another way for their box or read from parts (powerloader-profile/3): a fill item's part, rounding
// rule and map; a value read from parts ($parts); a form of more than one page at one address (pages); questions that
// add boxes when answered. And /2 templates read exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { demoLibrary } from './helpers/library.js';
import { agentOnDom } from './helpers/agent.js';
import { newCase, setManual } from '../../extension/lib/case.js';
import { approvedItems, buildFillPlan, fillRecord, ruleValue, shapeRows } from '../../extension/lib/fill.js';
import { validateLibraryProfile } from '../../extension/lib/library.js';
import {
  SCHEMA, SCHEMA_3, editPicks, newPageDraft, readdress, exportBody, formPageOf, judgeFillTest, judgeTest, newFillDraft, notePassed, pageProbes, passedFor, picksOf, settleSchema, testAddress,
} from '../../extension/lib/drafts.js';
import { addField, applyFormAnswer, applyPageAnswer, bindPage, exportFlow, flowSchemaFor, importFlow, newFlow, pagesOf } from '../../extension/lib/flows.js';
import { exportPlaywright } from '../../extension/lib/playwright-export.js';
import { convertProfile } from '../../extension/lib/convert-profile.js';
import { fillFetchUrl, fillTemplate, templateErrors } from '../../extension/lib/journey.js';
import { display, validateValue } from '../../extension/lib/fields.js';
import { readsSchema } from '../../extension/lib/schemas.js';
import { validateForm } from '../../extension/lib/library.js';

const E = globalThis.PowerLoaderExtract;
const lib = demoLibrary();
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ------------------------------------------------------------------ the rules, as values

test('a part of a value, by the template: a two-word name, a date’s part, pounds and pence', () => {
  assert.deepEqual(ruleValue({ part: 'first' }, 'Megan Fletcher', 'text'), { value: 'Megan', note: 'the first name from Megan Fletcher, as the template says' });
  assert.deepEqual(ruleValue({ part: 'last' }, 'Mr Tom  Price', 'text'), { value: 'Price', note: 'the last name from Mr Tom Price, as the template says' });
  assert.match(ruleValue({ part: 'last' }, 'Mary Anne Smith', 'text').refuse, /3 words/);
  assert.match(ruleValue({ part: 'first' }, 'Smith, Mary', 'text').refuse, /comma/);
  assert.match(ruleValue({ part: 'first' }, 'Cher', 'text').refuse, /one word/);
  assert.deepEqual(ruleValue({ part: 'month' }, '1998-04-06', 'date'), { value: '04', note: 'the month from 1998-04-06, as the template says' });
  assert.equal(ruleValue({ part: 'year' }, '1998-04-06', 'date').value, '1998');
  assert.equal(ruleValue({ part: 'pounds' }, '0813.05', 'money').refuse, undefined);
  assert.equal(ruleValue({ part: 'pounds' }, '813.05', 'money').value, '813');
  assert.equal(ruleValue({ part: 'pence' }, '813.05', 'money').value, '05');
  assert.match(ruleValue({ part: 'pence' }, '-3.50', 'money').refuse, /pounds and pence/);
  // A part the value hasn't: never guessed.
  assert.match(ruleValue({ part: 'day' }, 'Megan Fletcher', 'text').refuse, /has a day/);
  assert.equal(ruleValue({}, 'x', 'text'), null);
});

test('rounding to whole pounds only by the template’s rule: down, nearest (a half up) and up', () => {
  assert.deepEqual(ruleValue({ round: 'down' }, '813.95', 'money'), { value: '813', note: '813.95 rounded down to whole pounds, as the template says' });
  assert.deepEqual(ruleValue({ round: 'up' }, '813.05', 'money'), { value: '814', note: '813.05 rounded up to whole pounds, as the template says' });
  assert.deepEqual(ruleValue({ round: 'nearest' }, '581.05', 'money'), { value: '581', note: '581.05 rounded to the nearest pound, as the template says' });
  assert.equal(ruleValue({ round: 'nearest' }, '0.50', 'money').value, '1');
  assert.equal(ruleValue({ round: 'nearest' }, '2.49', 'money').value, '2');
  assert.deepEqual(ruleValue({ round: 'up' }, '650.00', 'money'), { value: '650', note: '650.00 as whole pounds' });
  assert.match(ruleValue({ round: 'down' }, '-12.50', 'money').refuse, /above nothing/);
  assert.match(ruleValue({ round: 'down' }, '12', 'number').refuse, /isn’t an amount of money/);
});

test('a map gives the box’s words for the case’s value; a value it hasn’t is refused, said plainly', () => {
  const map = { 'Employed (full-time)': 'Yes', 'Not working': 'No' };
  assert.deepEqual(ruleValue({ map }, 'employed  (full-time)', 'choice'), { value: 'Yes', note: 'for employed (full-time), as the template says' });
  assert.equal(ruleValue({ map: { Yes: 'Y', No: 'N' } }, 'No', 'boolean').value, 'N');
  assert.deepEqual(ruleValue({ map }, 'Self-employed', 'choice'), { refuse: 'The template doesn’t say what to put here for “Self-employed”' });
  assert.equal(ruleValue({ map }, 'Employed(full-time)', 'choice').value, 'Yes', 'spacing by a bracket doesn’t count');
});

// ------------------------------------------------------------------ the plan and the fill

const CTS = { schema: SCHEMA_3, id: 'fill/cts', kind: 'fill', name: 'CTS', version: 'v1', match: ['http://localhost/x*'], fields: [
  { target: '#rent', value: 'CaseData.monthlyRent', round: 'nearest' },
  { target: '#first', value: 'CaseData.firstName', part: 'first' },
  { target: '#working', value: 'CaseData.employmentStatus', map: { 'Not working': 'No' } },
] };
function ctsCase() {
  const c = newCase(lib, ['dhp']);
  setManual(c, 'monthlyRent', '813.05');
  setManual(c, 'firstName', 'Megan Fletcher');
  setManual(c, 'employmentStatus', 'Employed (full-time)');
  return c;
}
const ctsLib = { ...lib, fields: { ...lib.fields, employmentStatus: { label: 'Employment status' } } };

test('the plan shows the value a rule makes before anything is filled, and a value it can’t take is the person’s', () => {
  const plan = buildFillPlan(ctsCase(), ctsLib, 'dhp', CTS);
  const by = Object.fromEntries(plan.rows.map((r) => [r.target, r]));
  assert.equal(by['#rent'].status, 'fill');
  assert.equal(by['#rent'].put, '813');
  assert.equal(by['#rent'].note, '813.05 rounded to the nearest pound, as the template says');
  assert.equal(by['#first'].put, 'Megan');
  assert.equal(by['#working'].status, 'yourself');
  assert.equal(by['#working'].reason, 'The template doesn’t say what to put here for “Employed (full-time)”');
  // The page gets the value the rule made, marked so it isn't reshaped again.
  const items = approvedItems(plan);
  assert.deepEqual(items.find((i) => i.target === '#rent'), { target: '#rent', value: '813', type: 'money', field: by['#rent'].field, key: 'monthlyRent', put: '813', ruled: true });
  // The page's own note joins the rule's; the report shows the value put and why.
  shapeRows(plan, { '#rent': { value: '813' }, '#first': { value: 'Megan', note: 'chose it' } });
  assert.equal(plan.rows.find((r) => r.target === '#first').note, 'the first name from Megan Fletcher, as the template says; chose it');
  const rec = fillRecord(plan, { filled: [{ target: '#rent' }], failed: [], notHere: [] });
  assert.equal(rec.report.filled[0].display, '813 (813.05 rounded to the nearest pound, as the template says)');
  assert.equal(rec.items[0].value, '813.05', 'the record keeps the case’s value, for “check again”');
  assert.match(rec.report.skipped[0].reason, /^Fill it yourself: the template doesn’t say/);
});

function form(html) {
  const a = agentOnDom(new JSDOM(`<!doctype html><body><form>${html}</form></body>`, { url: 'http://localhost/x', runScripts: 'outside-only' }));
  return { ...a, $: (s) => a.doc.querySelector(s) };
}

test('in the page, a ruled value is put as it is: never split or reshaped again, and only if the box takes it', async () => {
  const p = form('<label for=first>First name</label><input id=first><label for=rent>Monthly rent</label><input id=rent pattern="[0-9]+" aria-describedby=h><span id=h>Whole pounds only</span><label for=year>Year</label><input id=year maxlength=2>');
  const shaped = await p.ask({ type: 'powerloader:shapeFill', plan: { items: [
    { target: '#first', value: 'Megan', type: 'text', field: 'Client name', key: 'clientName', ruled: true },
    { target: '#rent', value: '813', type: 'money', field: 'Rent', key: 'rent', ruled: true },
    { target: '#year', value: '1998', type: 'date', field: 'DOB', key: 'dob', ruled: true },
  ] } });
  // Without ruled, one word into First name is refused; ruled, it is the first name the template took.
  assert.deepEqual(shaped['#first'], { value: 'Megan' });
  assert.deepEqual(shaped['#rent'], { value: '813' });
  assert.equal(shaped['#year'].refuse, 'Too long for the box (it takes 2 characters)');
  const unruled = await p.ask({ type: 'powerloader:shapeFill', plan: { items: [{ target: '#first', value: 'Megan', type: 'text', field: 'Client name', key: 'clientName' }] } });
  assert.match(unruled['#first'].refuse, /one word/);
  const report = await p.ask({ type: 'powerloader:fill', url: 'http://localhost/x', plan: { items: [{ target: '#rent', value: '813', type: 'money', field: 'Rent', key: 'rent', put: '813', ruled: true }] } });
  assert.deepEqual(report.failed, []);
  assert.equal(p.$('#rent').value, '813');
});

// ------------------------------------------------------------------ the format: /3 only when used, /2 as before

test('the new keys are /3 only: a /2 template with one is refused, a /3 one is checked', () => {
  const cts = { ...CTS, fields: CTS.fields.map((f) => ({ ...f, target: `page.locator('${f.target}')` })) };
  assert.ok(E.validateProfile({ ...cts, schema: SCHEMA }).some((e) => /"round" needs a powerloader-profile\/3 template/.test(e)));
  assert.deepEqual(E.validateProfile(cts), []);
  const A = "page.locator('#a')";
  const bad = (fields, extra = {}) => E.validateProfile({ ...cts, ...extra, fields });
  assert.match(bad([{ target: A, value: 'CaseData.x', part: 'middle' }])[0], /part must be one of/);
  assert.match(bad([{ target: A, value: 'CaseData.x', round: 'down', map: { a: 'b' } }])[0], /one of round, map, not 2/);
  assert.match(bad([{ target: A, value: 'CaseData.x', map: {} }])[0], /map must be/);
  assert.match(bad([{ target: A, value: 'CaseData.x', page: 1 }])[0], /needs the template’s "pages"/);
  assert.match(bad([{ target: A, value: 'CaseData.x', page: 3 }], { pages: ["page.getByRole('heading', { name: 'About you' })"] })[0], /1 to 1/);
  assert.match(bad([{ target: A, value: 'CaseData.x', nope: 1 }])[0], /"nope" isn’t part of a fill field/);
  // Against the library's fields: a part the field's type has, and rounding only for money.
  const v = (item) => validateLibraryProfile({ ...CTS, id: 'fill/x', fields: [{ target: "page.locator('#a')", ...item }] }, { fields: lib.fields });
  assert.deepEqual(v({ value: 'CaseData.dob', part: 'day' }).filter((e) => !/host/.test(e)), []);
  assert.ok(v({ value: 'CaseData.dob', part: 'pounds' }).some((e) => /has no pounds part/.test(e)));
  assert.ok(v({ value: 'CaseData.firstName', round: 'down' }).some((e) => /only money is rounded/.test(e)));
});

test('a template is written in the lowest version that holds it: /2 until a new key is used, and /2 again without it', () => {
  const d = newFillDraft(lib.forms.dhp, { url: 'http://localhost:8787/demo/dhp.html' });
  editPicks(d, (p) => p.push({ box: "page.getByLabel('Rent')", key: 'monthlyRent' }));
  assert.equal(d.profile.schema, SCHEMA);
  assert.equal(exportBody(d).schema, SCHEMA);
  // The pick keeps its rule through every rebuild.
  editPicks(d, (p) => { p[0].round = 'down'; });
  assert.equal(d.profile.schema, SCHEMA_3);
  assert.deepEqual(d.profile.fields, [{ target: "page.getByLabel('Rent')", value: 'CaseData.monthlyRent', round: 'down' }]);
  editPicks(d, (p) => p.push({ box: "page.getByLabel('Day')", key: 'dob', part: 'day' }));
  assert.deepEqual(picksOf(d).map((p) => p.round || p.part), ['down', 'day']);
  editPicks(d, (p) => { delete p[0].round; delete p[1].part; });
  assert.equal(d.profile.schema, SCHEMA, 'back to /2 once nothing needs /3');
  // An old template reads exactly as before: no rule, the same plan as ever.
  const old = { schema: SCHEMA, id: 'fill/x', kind: 'fill', name: 'x', version: 'v1', match: ['http://localhost/x*'], fields: [{ target: '#rent', value: 'CaseData.monthlyRent' }] };
  const row = buildFillPlan(ctsCase(), ctsLib, 'dhp', old).rows[0];
  assert.equal(row.put, undefined);
  assert.equal(approvedItems({ rows: [row] })[0].ruled, undefined);
  assert.deepEqual(E.v3Uses(old), []);
  assert.deepEqual(convertProfile(CTS).profile, CTS, 'a /3 template is never “converted”');
  assert.deepEqual(settleSchema(structuredClone(CTS)).schema, SCHEMA_3);
});

// ------------------------------------------------------------------ read from parts (R15)

const record = () => new JSDOM(read('demo/records/record-1020.html'), { url: 'http://localhost:8787/demo/records/record-1020.html' }).window.document;
const HOUSING = { $parts: ["page.valueFor('Housing element').locator('.pounds')", "page.valueFor('Housing element').locator('.pence')"], $join: '.', $filter: 'number' };

test('a value the page writes in two elements is read from its parts, joined (/3)', () => {
  const profile = { schema: SCHEMA_3, name: 'Record', match: ['http://localhost:8787/*'], fields: { housingElement: HOUSING } };
  assert.deepEqual(E.validateProfile(profile), []);
  assert.deepEqual(E.v3Uses(profile), ['$parts']);
  const out = E.extract(record(), profile, { baseUrl: 'http://localhost:8787/demo/' });
  assert.equal(out.data.housingElement, 658.61);
  const probe = E.probe(record(), HOUSING, { profile });
  assert.deepEqual(probe, { count: 1, value: 658.61 });
  // A part that finds nothing leaves the whole value empty, never half of it.
  const gone = E.extract(record(), { ...profile, fields: { x: { ...HOUSING, $parts: [HOUSING.$parts[0], "page.locator('.no-such')"] } } }, {});
  assert.equal(gone.data.x, null);
  assert.ok(gone.diagnostics.some((d) => /Part 2 of the value reads nothing/.test(d.message)));
  // Checked: 2 to 4 locators, a short join, filters that exist, nothing else.
  const errs = (spec) => E.validateProfile({ ...profile, fields: { x: spec } });
  assert.match(errs({ $parts: ["page.locator('a')"] })[0], /2 to 4 locators/);
  assert.match(errs({ ...HOUSING, $join: 'a long join' })[0], /up to 5 characters/);
  assert.match(errs({ ...HOUSING, $filter: 'nonsense' }).join(), /nonsense/);
  assert.match(errs({ ...HOUSING, extra: "page.locator('a')" })[0], /only \$parts, \$join and \$filter/);
  // In a /2 template the object is read as it always was: an object of its non-$ keys.
  const two = E.extract(record(), { ...profile, schema: SCHEMA }, {});
  assert.deepEqual(two.data.housingElement, {});
  assert.deepEqual(E.validateProfile({ ...profile, schema: SCHEMA }), []);
});

test('a number read across two elements is no longer a silent wrong value: the test fails and says why', () => {
  const profile = { schema: SCHEMA, name: 'Record', match: ['http://localhost:8787/*'], fields: { housingElement: "page.valueFor('Housing element') | number" } };
  const probe = E.probe(record(), profile.fields.housingElement, { profile });
  assert.equal(probe.split, true);
  assert.equal(probe.value, 65861, 'the misread it would have been');
  const t = judgeTest({ profile }, { housingElement: probe }, { url: 'u', lib: { fields: { housingElement: { label: 'UC housing element', type: 'money' } } } });
  assert.equal(t.ok, false);
  assert.match(t.fields.housingElement.error, /writes this number in two parts/);
  const out = E.extract(record(), profile, {});
  assert.ok(out.diagnostics.some((d) => d.level === 'warning' && /two parts/.test(d.message)));
  // Read with no filter, as a money field may be, it is the same misread (£65861): flagged too.
  const lone = new JSDOM('<dl><dt>Housing element</dt><dd><span>£658</span><sup>61</sup></dd></dl>').window.document;
  const bare = E.probe(lone, "page.valueFor('Housing element')", { profile });
  assert.equal(bare.value, '£65861');
  assert.equal(bare.split, true);
  // A point elsewhere in the element (another amount, a date) doesn't hide it.
  for (const html of ['<dl><dt>H</dt><dd><span>£658</span><sup>61</sup> (was £600.00)</dd></dl>', '<dl><dt>H</dt><dd><span>£658</span><sup>61</sup> from 01.04.2026</dd></dl>', '<dl><dt>H</dt><dd><span>£658</span><sup>61</sup> 600.00</dd></dl>']) {
    assert.equal(E.probe(new JSDOM(html).window.document, "page.valueFor('H') | number", { profile }).split, true, html);
  }
  assert.equal(judgeTest({ profile: { ...profile, fields: { housingElement: "page.valueFor('Housing element')" } } }, { housingElement: bare }, { url: 'u', lib: { fields: { housingElement: { label: 'UC housing element', type: 'money' } } } }).ok, false);
  // A number in one element, one whose point says where the pence start, or text with its parts apart, isn't flagged.
  const plain = new JSDOM('<dl><dt>Rent</dt><dd>£725.00 a month</dd><dt>Ref</dt><dd><b>HH</b>-<b>1234</b></dd><dt>Total</dt><dd><span>1</span><span>234</span>.<span>56</span></dd><dt>Year</dt><dd><b>2026</b> <i>500</i></dd></dl>').window.document;
  for (const f of ["page.valueFor('Rent') | number", "page.valueFor('Ref') | number", "page.valueFor('Ref')", "page.valueFor('Total') | number", "page.valueFor('Total')", "page.valueFor('Year')"]) assert.equal(E.probe(plain, f, { profile }).split, undefined, f);
  assert.equal(E.probe(plain, "page.valueFor('Total') | number", { profile }).value, 1234.56);
});

test('the AI’s template for a page may read a value from parts: kept as it is, and the template is /3', () => {
  const flow = newFlow({ name: 'Records' });
  const inp = pagesOf(flow, 'input')[0];
  bindPage(flow, inp.id, { url: 'http://localhost:8787/demo/records/record-1020.html', title: 'Record' });
  addField(flow, { label: 'UC housing element', key: 'housingElement', type: 'money' });
  applyPageAnswer(inp, { housingElement: HOUSING });
  assert.deepEqual(inp.draft.profile.fields.housingElement, HOUSING);
  assert.equal(inp.draft.profile.schema, SCHEMA_3);
  // Found as a locator next time: it replaces the parts, and the template is /2 again.
  applyPageAnswer(inp, { housingElement: "page.valueFor('Housing element')" });
  assert.equal(inp.draft.profile.fields.housingElement, "page.valueFor('Housing element')");
  assert.equal(inp.draft.profile.schema, SCHEMA);
});

// ------------------------------------------------------------------ the AI's form answers

function ctsFlow() {
  const flow = newFlow({ name: 'CTS' });
  const out = pagesOf(flow, 'output')[0];
  bindPage(flow, out.id, { url: 'http://localhost:8787/demo/cts/apply.html', title: 'Apply' });
  addField(flow, { label: 'Monthly rent', key: 'monthlyRent', type: 'money' });
  addField(flow, { label: 'Tenant name', key: 'tenantName' });
  addField(flow, { label: 'Employment status', key: 'employmentStatus', type: 'choice', options: ['Employed (full-time)', 'Not working'] });
  return { flow, out };
}

test('the AI may say how a box takes its value; kept only when it fits the field, and a map only of the field’s own choices', () => {
  const { flow, out } = ctsFlow();
  const boxes = ['#rent', '#first', '#working', '#last'].map((s) => ({ selector: s, label: s.slice(1) }));
  applyFormAnswer(flow, out.id, { fields: [
    { box: '#rent', key: 'monthlyRent', label: 'Monthly rent', type: 'money', round: 'nearest' },
    { box: '#first', key: 'tenantName', label: 'Tenant name', part: 'first' },
    // A case's value in a map (not one of the field's options) is never written into the template.
    { box: '#working', key: 'employmentStatus', label: 'Employment status', map: { 'Not working': 'No', 'Megan Fletcher': 'Yes' } },
    { box: '#last', key: 'tenantName', label: 'Tenant name', round: 'down' },
  ] }, boxes);
  const by = Object.fromEntries(out.draft.profile.fields.map((f) => [f.target, f]));
  assert.equal(by['#rent'].round, 'nearest');
  assert.equal(by['#first'].part, 'first');
  assert.deepEqual(by['#working'].map, { 'Not working': 'No' });
  assert.equal(by['#last'].round, undefined, 'a name isn’t rounded');
  assert.equal(out.draft.profile.schema, SCHEMA_3);
});

// ------------------------------------------------------------------ a form of more than one page at one address (S3)

test('a form whose pages share an address is tested on each: its pages told apart by their headings', () => {
  const { flow, out } = ctsFlow();
  const url = 'http://localhost:8787/demo/cts/apply.html';
  // Page 1, mapped with the heading that names it.
  applyFormAnswer(flow, out.id, { formPage: 'About you', fields: [{ box: '#rent', key: 'monthlyRent', label: 'Monthly rent', type: 'money' }] }, [{ selector: '#rent', label: 'Rent' }], { url });
  const d = out.draft;
  assert.deepEqual(d.profile.pages, ["page.getByRole('heading', { name: 'About you', exact: true })"]);
  assert.equal(d.profile.fields[0].page, 1);
  assert.equal(d.profile.schema, SCHEMA_3);
  assert.deepEqual(E.validateProfile({ ...d.profile, fields: d.profile.fields.map((f) => ({ ...f, target: `page.locator('${f.target}')` })) }), []);
  assert.deepEqual(pageProbes(d), { $page1: d.profile.pages[0] });
  // Its test there: the marker found, so the test is kept as page 1's.
  const memory = {};
  const one = judgeFillTest(d, { '#rent': { count: 1 }, $page1: { count: 1 } }, { url: testAddress(url, formPageOf(d, { $page1: { count: 1 } })), lib: { fields: flow.fields } });
  assert.equal(one.ok, true);
  assert.equal(one.url, `${url}#page-1`);
  notePassed(memory, d, one);
  // Page 2, at the same address: page 1's heading isn't there. Its boxes are mapped, page 1's kept as found there.
  const r = applyFormAnswer(flow, out.id, { formPage: 'Your income', fields: [{ box: '#working', key: 'employmentStatus', label: 'Employment status' }] }, [{ selector: '#working', label: 'Working' }], { url: testAddress(url, 0), passed: passedFor(memory, d) });
  assert.deepEqual(r.kept, ['#rent']);
  assert.equal(d.profile.pages.length, 2);
  assert.deepEqual(d.profile.fields.map((f) => [f.target, f.page]), [['#rent', 1], ['#working', 2]]);
  // Its test on page 2 passes page 1's box as found elsewhere.
  const probes = { '#rent': { count: 0 }, '#working': { count: 1 }, $page1: { count: 0 }, $page2: { count: 1 } };
  assert.equal(formPageOf(d, probes), 2);
  const carried = { snapshot: null, pages: { [`${url}#page-1`]: ['#rent'] } };
  const two = judgeFillTest(d, probes, { url: testAddress(url, 2), lib: { fields: flow.fields }, passed: carried.pages });
  assert.equal(two.ok, true, JSON.stringify(two.fields));
  assert.equal(two.fields['#rent'].elsewhere, true);
  // Without the markers it is one address, and the other page's box fails as before.
  assert.equal(judgeFillTest(d, probes, { url, lib: { fields: flow.fields }, passed: { [url]: ['#rent'] } }).ok, false);
  // Both markers, or none, found: no page known.
  assert.equal(formPageOf(d, { $page1: { count: 1 }, $page2: { count: 1 } }), 0);
  assert.equal(exportBody(d).pages.length, 2);
});

test('the fill plan says which page of the form a box not on this page is on', () => {
  const profile = { ...CTS, pages: ["page.getByRole('heading', { name: 'A', exact: true })", "page.getByRole('heading', { name: 'B', exact: true })"], fields: [{ target: '#rent', value: 'CaseData.monthlyRent', page: 2 }] };
  const plan = buildFillPlan(ctsCase(), ctsLib, 'dhp', profile, [], {}, { present: [] });
  assert.equal(plan.rows[0].page, 2);
  assert.equal(plan.rows[0].here, false);
});

// ------------------------------------------------------------------ questions that add boxes (F14)

test('describeForm notes a question that adds boxes when answered: one that names them, or one seen to add them', async () => {
  const p = form(`<fieldset><legend>Are you working?</legend>
    <input type=radio name=work id=w1 value=yes aria-controls=more><label for=w1>Yes</label>
    <input type=radio name=work id=w2 value=no><label for=w2>No</label></fieldset>
    <div id=more hidden><label for=emp>Employer</label><input id=emp></div>
    <label for=kind>Kind of home</label><select id=kind><option>Flat</option><option>House</option></select>
    <label for=n>Name</label><input id=n>`);
  // The demo's way: a box drawn a moment after the answer changes.
  p.$('#kind').addEventListener('change', () => setTimeout(() => { p.$('form').insertAdjacentHTML('beforeend', '<label for=floor>Floor</label><input id=floor>'); }, 150));
  let d = await p.ask({ type: 'powerloader:describeForm', schema: SCHEMA });
  const reveals = (desc) => desc.controls.filter((c) => c.reveals).map((c) => c.label);
  assert.deepEqual(reveals(d), ['Yes', 'No'], 'the radio group that names a part with boxes in it');
  p.$('#kind').value = 'House';
  p.$('#kind').dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 400));
  d = await p.ask({ type: 'powerloader:describeForm', schema: SCHEMA });
  assert.deepEqual(reveals(d), ['Yes', 'No', 'Kind of home']);
});

// ------------------------------------------------------------------ the Playwright export

test('the Playwright export puts a ruled value as Power Loader does', async () => {
  const flow = { name: 'CTS', files: {
    'steps.json': { steps: [{ id: 's1', name: 'Apply', role: 'output', formId: 'cts' }] },
    'forms/cts.json': { id: 'cts', url: 'http://localhost/cts', fill: 'fill/cts' },
    'profiles/fill/cts.json': { ...CTS, fields: [{ target: "page.getByLabel('Rent')", value: 'CaseData.monthlyRent', round: 'nearest' }] },
  } };
  const out = exportPlaywright(flow, { engineSource: '', convertProfile });
  assert.match(out['flow.spec.ts'], /const y = pl\.rule\(x, \{"round":"nearest"\}, "money"\); await pl\.fill\(page\.getByLabel\('Rent'\), y\);/);
  // The helpers, run as the script runs them: Power Loader's own code (lib/value-rules.js), so the same values.
  const src = out['powerloader.ts'];
  const grab = (name) => { const i = src.indexOf(`export function ${name}(`); return src.slice(i, src.indexOf('\n}\n', i) + 2).replace('export function', 'function'); };
  const vr = src.slice(src.indexOf('const VR = '), src.indexOf(');\n', src.indexOf('})(null, ', src.indexOf('const VR = '))) + 2);
  const v = 'function v(vars, scope, name) { const raw = vars[scope][name]; if (raw == null || !String(raw).trim()) throw new Error(`${scope}.${name} has no value`); return String(raw); }';
  const { rule, url } = new Function(`${vr}\n${v}\n${grab('rule')}\n${grab('url')}\nreturn { rule, url };`)();
  // The reviewer's cases: as Power Loader keeps the value first (money with two decimals, Yes or No).
  for (const [raw, r, type] of [['813', { round: 'nearest' }, 'money'], [813.5, { round: 'nearest' }, 'money'], [725, { round: 'down' }, 'money'], ['£1,234.5', { round: 'up' }, 'money'],
    [true, { map: { Yes: 'Y', No: 'N' } }, 'boolean'], ['true', { map: { Yes: 'Y', No: 'N' } }, 'boolean'], ['813.5', { part: 'pence' }, 'money'], ['813.05', { round: 'nearest' }, 'money'],
    ['1998-04-06', { part: 'day' }, 'date'], ['Megan Fletcher', { part: 'last' }, 'text'], ['Not working', { map: { 'not working': 'No' } }, 'choice']]) {
    const kept = validateValue({ type }, raw);
    assert.equal(rule(raw, r, type), ruleValue(r, kept.value, type, display({ type }, kept.value)).value, `${raw} ${JSON.stringify(r)}`);
  }
  assert.equal(rule('813', { round: 'nearest' }, 'money'), '813');
  assert.equal(rule('813.5', { part: 'pence' }, 'money'), '50');
  assert.throws(() => rule('Self-employed', { map: { 'Not working': 'No' } }, 'choice'), /doesn’t say what to put here.*fill it yourself/);
  assert.throws(() => rule('-3.50', { round: 'down' }, 'money'), /fill it yourself/);
  // Links: what the extension refuses, the script refuses; what it makes, the script makes.
  for (const [pat, val] of [['https://x.org/case/{caseRef|path}/', '../admin'], ['https://x.org/case/{caseRef|path}/', 'a//b'], ['https://x.org/s/{caseRef|digits}.html', 'ABC'],
    ['https://x.org/s/{caseRef|noprefix:HH-}.html', 'HH-..'], ['https://x.org/s/{caseRef|nospace}.html', 'QQ 12 34 56 C'], ['https://x.org/case/{caseRef|path}/', 'HSG/2026/1042'], ['https://x.org/s/{caseRef|digits|pad:7}.html', 'HH-37571']]) {
    const ext = fillTemplate(pat, { caseRef: val }).url;
    let pw; try { pw = url(pat, { case: { caseRef: val } }); } catch { pw = null; }
    assert.equal(pw, ext, `${pat} ${val}`);
  }
});

test('the AI’s form answers: a rule by name, a map of words, the page’s heading; anything else left out', async () => {
  const { runTask } = await import('../../extension/lib/ai/tasks.js');
  const { effectiveSettings } = await import('../../extension/lib/privacy-detect.js');
  const { flowLib } = await import('../../extension/lib/flows.js');
  (await import('../../extension/lib/ai/boundary.js')).registerPresenter(async () => true);
  globalThis.browser = { runtime: { getURL: (p) => p } };
  globalThis.fetch = async (p) => new Response(read(`extension/${p}`));
  const { flow } = ctsFlow();
  const form = { controls: ['#rent', '#w', '#n'].map((s) => ({ selector: s, label: s.slice(1) })), groups: [] };
  const context = { known: [], patterns: [], settings: effectiveSettings(), identifierTypes: {}, model: { ready: true, required: false } };
  const answer = (reply) => runTask('flowForm', { form, title: 'CTS', url: 'http://localhost/cts' }, { lib: flowLib(flow), context: () => context, config: {}, completeFn: async (payload) => JSON.stringify(typeof reply === 'function' ? reply(payload) : reply) });
  const out = await answer((payload) => ({ name: 'CTS', formPage: 'About you', fields: [
    { box: '#rent', key: 'monthlyRent', label: 'Monthly rent', type: 'money', round: 'nearest' },
    { box: '#w', key: 'work', label: 'Work', map: { 'Not working': 'No', [`<redacted:first_name|ref:${payload.ns}.1>`]: 'Yes', x: 7 } },
    { box: '#n', key: 'name', label: 'Name', part: 'middle', round: 'sideways' },
  ] }));
  assert.equal(out.formPage, 'About you');
  assert.equal(out.fields[0].round, 'nearest');
  assert.deepEqual(out.fields[1].map, { 'Not working': 'No' });
  assert.deepEqual([out.fields[2].part, out.fields[2].round], [undefined, undefined]);
  // A heading that is a placeholder is left out.
  assert.equal((await answer((payload) => ({ name: 'CTS', formPage: `<redacted:first_name|ref:${payload.ns}.1>`, fields: [] }))).formPage, undefined);
});

// ------------------------------------------------------------------ review fixes

test('a link pattern that writes a value another way is /3 wherever it is made, and refused in a /2 template', () => {
  const url = 'http://localhost:8787/demo/rents/statement/0031972.html';
  // Made with no values known ({ref}), then tested once the tenancy reference is known: /3 then.
  const d = newPageDraft({ url, title: 'Statement' });
  editPicks(d, (ps) => ps.push({ key: 'rent', selector: "page.valueFor('Rent')" }));
  assert.equal(d.profile.schema, SCHEMA);
  assert.equal(readdress(d, url, { tenancyRef: 'HH-31972', ref: 'NC-1' }, { tenancyRef: { type: 'text' } }), true);
  assert.match(d.profile.urlPattern, /\{tenancyRef\|digits\|pad:7\}/);
  assert.equal(d.profile.schema, SCHEMA_3);
  // Made with the value known: /3 from the start.
  assert.equal(newPageDraft({ url, title: 'Statement', known: { tenancyRef: 'HH-31972' }, fields: { tenancyRef: { type: 'text' } } }).profile.schema, SCHEMA_3);
  // A flow holding one, exported: the template /3, even if the draft was left at /2 somewhere.
  const f = newFlow({ name: 'x' });
  const p = pagesOf(f, 'input')[0];
  p.draft = structuredClone(d);
  p.draft.profile.schema = SCHEMA;
  p.url = 'http://localhost:8787/demo/rents/';
  assert.equal(flowSchemaFor(f), 'powerloader-flow/5');
  const out = exportFlow(f, []);
  assert.equal(out.schema, 'powerloader-flow/5');
  assert.equal(out.pages.find((x) => x.id === p.id).profile.schema, SCHEMA_3);
  // And on the way in.
  const back = structuredClone(out);
  back.pages.find((x) => x.id === p.id).profile.schema = SCHEMA;
  assert.equal(importFlow({ ...back, files: undefined }).pages.find((x) => x.draft?.profile.urlPattern === d.profile.urlPattern).draft.profile.schema, SCHEMA_3);
  // A /2 template with one is refused, so a library check catches any way missed.
  const two = { schema: SCHEMA, name: 'S', match: ['http://localhost:8787/*'], urlPattern: d.profile.urlPattern, fields: {} };
  assert.match(E.validateProfile(two)[0], /need a powerloader-profile\/3 template/);
  assert.match(E.validateProfile({ ...two, urlPattern: 'http://localhost:8787/demo/{*}/x.html' })[0], /need a powerloader-profile\/3/);
  assert.deepEqual(E.validateProfile({ ...two, urlPattern: 'http://localhost:8787/demo/{ref}.html' }), []);
  assert.deepEqual(E.validateProfile({ ...two, schema: SCHEMA_3 }), []);
});

test('a value its filters leave only dots makes no address, in a fetch as in a link', () => {
  for (const [tpl, v] of [['https://x.org/api/{x|noprefix:HH-}/data', 'HH-..'], ['https://x.org/api/{x|nospace}/data', '. .'], ['https://x.org/api/{x|unpad}/data', '0..']]) {
    assert.equal(fillFetchUrl(tpl, { x: v }).url, null, `${tpl} ${v}`);
    assert.equal(fillTemplate(tpl, { x: v }).url, null);
  }
  assert.equal(fillFetchUrl('https://x.org/api/{x}/data', { x: '..' }).error, 'dots');
  // An ordinary value still fills, and a link with no filter fills exactly as before.
  assert.equal(fillTemplate('https://x.org/s/{x|noprefix:HH-}.html', { x: 'HH-37571' }).url, 'https://x.org/s/37571.html');
  assert.equal(fillTemplate('https://x.org/s/{x}.html', { x: 'a b/c' }).url, 'https://x.org/s/a%20b%2Fc.html');
});

test('prefix and noprefix take a few letters and a separator: never a case’s value', () => {
  const f = { x: { label: 'X' } };
  assert.deepEqual(templateErrors('https://x.org/{x|prefix:HH-}', f), []);
  assert.deepEqual(templateErrors('https://x.org/{x|noprefix:CTS}', f), []);
  for (const arg of ['QQ123456C', 'HH-37571', 'ABCDEFG', 'A-B', '-', '12']) assert.match(templateErrors(`https://x.org/{x|prefix:${arg}}`, f).join(), /up to 6 letters/, arg);
});

test('a version this build doesn’t read is refused: form 2 waits for the build that reads it', () => {
  assert.equal(readsSchema('powerloader-form/2'), false);
  assert.equal(readsSchema('powerloader-procedure/2'), true);
  assert.equal(readsSchema('powerloader-flow/2'), false, 'a flow in two models: imported as a file, not read from a library');
  assert.equal(readsSchema('powerloader-flow/5'), true);
  assert.equal(readsSchema('powerloader-profile/3'), true);
  assert.match(validateForm({ schema: 'powerloader-form/2', id: 'a', name: 'A', version: 'v1', fields: [{ key: 'x' }] }, { x: { label: 'x' } })[0], /can’t read/);
  assert.deepEqual(validateForm({ schema: 'powerloader-form/1', id: 'a', name: 'A', version: 'v1', fields: [{ key: 'x' }] }, { x: { label: 'x' } }), []);
});

test('a list’s rows are filled, so a row’s box may have a rule; one only, and never a page of its own', () => {
  const list = (f) => E.validateProfile({ ...CTS, fields: [], lists: [{ source: 'CaseData.member', rows: "page.locator('tr')", fields: [{ target: "row.locator('input')", value: '.x', ...f }] }] });
  assert.deepEqual(list({ round: 'down' }), []);
  assert.ok(list({ round: 'down', part: 'pounds' }).some((e) => /one of part, round, not 2/.test(e)));
  assert.ok(list({ page: 1 }).some((e) => /a list’s row is on the page of its list/.test(e)));
});
