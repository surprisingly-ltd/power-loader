import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { demoLibrary } from './helpers/library.js';
import {
  canUse, carryPassed, diffDraft, draftFromProfile, editPicks, exportBody, exportChecks, exportFileName, guessKey, judgeFillTest, judgeTest,
  literalLeaks, newFillDraft, newPageDraft, notePassed, passedFor, picksOf, recordTest, repoPath, setUse, suggestPatterns, testedNow, togglePick,
} from '../../extension/lib/drafts.js';
import { contentHash } from '../../extension/lib/hash.js';
import { SCHEMA } from '../../extension/lib/drafts.js';

const lib = demoLibrary();
const E = globalThis.PowerLoaderExtract;
const page = (f) => new JSDOM(readFileSync(new URL(`../../demo/${f}`, import.meta.url), 'utf8'), { url: `http://localhost:8787/demo/${f}` }).window.document;
const probe = (doc, d) => Object.fromEntries(Object.entries(d.profile.fields).map(([k, s]) => [k, E.probe(doc, s, { profile: d.profile })]));

test('a new page draft has anonymised patterns and starts "Not tested"', () => {
  assert.deepEqual(suggestPatterns('https://cm.example.gov.uk/clients/C-1042/notes'), { match: 'https://cm.example.gov.uk/clients/*/notes*', urlPattern: 'https://cm.example.gov.uk/clients/{ref}/notes' });
  const d = newPageDraft({ url: 'http://localhost:8787/demo/rent-account-1042.html', title: 'Tenancy HH-20931 – Harbour Homes' });
  assert.equal(d.profile.match[0], 'http://localhost:8787/demo/rent-account-*.html*', 'not every page in the folder');
  assert.equal(d.profile.urlPattern, 'http://localhost:8787/demo/rent-account-{ref}.html');
  assert.equal(suggestPatterns('https://cm.example.gov.uk/docs/20931.pdf').urlPattern, 'https://cm.example.gov.uk/docs/{ref}.pdf');
  assert.equal(d.tested, null);
  assert.throws(() => setUse(d, true), /Test the draft/);
});

test('picking builds locators with regex parts, and any edit resets the test', () => {
  const d = newPageDraft({ url: 'http://localhost:8787/demo/rent-account-1042.html', title: 'Rent' });
  assert.equal(d.profile.schema, SCHEMA);
  togglePick(d, "page.locator('dd.tenant')", guessKey(lib, 'First name'));
  togglePick(d, "page.locator('#tenancy').valueFor('Monthly rent')", guessKey(lib, 'Monthly rent'));
  editPicks(d, (p) => { p.push({ key: 'lastName', selector: "page.locator('dd.tenant')", part: 'last' }); p[0].part = 'first'; });
  assert.deepEqual(d.profile.fields, { firstName: "page.locator('dd.tenant') | regex:^(\\S+)", monthlyRent: "page.locator('#tenancy').valueFor('Monthly rent')", lastName: "page.locator('dd.tenant') | regex:(\\S+)$" });
  assert.equal(E.validateProfile(d.profile).length, 0);
  const doc = page('rent-account-1042.html');
  const t = judgeTest(d, probe(doc, d), { url: 'u1', lib, pageValues: ['Maria Kowalska'] });
  assert.equal(t.ok, true, JSON.stringify(t));
  assert.ok(!JSON.stringify(t).includes('Maria'), 'tests keep no page values');
  recordTest(d, t);
  setUse(d, true);
  assert.equal(canUse(d), true);
  togglePick(d, "page.locator('dd.tenant')");
  assert.equal(d.tested, null);
  assert.equal(d.use, false);
});

test('a test fails on ambiguous, empty or invalid fields and on literal values', () => {
  const d = newPageDraft({ url: 'http://localhost:8787/demo/rent-account-1042.html', title: 'Rent' });
  editPicks(d, (p) => p.push({ key: 'monthlyRent', selector: "page.locator('td')", part: 'all' }, { key: 'dob', selector: "page.locator('#tenancy').valueFor('Landlord')", part: 'all' }, { key: 'phone', selector: "page.valueFor('Nope')", part: 'all' }));
  const t = judgeTest(d, probe(page('rent-account-1042.html'), d), { url: 'u', lib });
  assert.equal(t.ok, false);
  assert.match(t.fields.monthlyRent.error, /Matched 33 elements: a field reads one/);
  assert.equal(t.fields.dob.error, 'Not a date');
  assert.equal(t.fields.phone.error, 'Matches nothing on this page');
  const leaky = newPageDraft({ url: 'http://localhost:8787/demo/x.html', title: 'X' });
  editPicks(leaky, (p) => p.push({ key: 'lastName', selector: "page.getByText('Kowalska')", part: 'all' }));
  assert.deepEqual(literalLeaks(leaky.profile, ['Kowalska', 'Phone']), ['Kowalska']);
  const lt = judgeTest(leaky, { lastName: { count: 1, value: 'Kowalska' } }, { url: 'u', lib });
  assert.deepEqual(lt.leaks, ['1 value from this page']);
  assert.equal(lt.ok, false);
});

test('the leak check: every text on the page counts, whatever it looks like; only one that is the whole of a heading or label doesn’t (E3 F16)', async () => {
  const d = newPageDraft({ url: 'http://localhost:8787/demo/x.html', title: 'X' });
  editPicks(d, (p) => p.push({ key: 'claimRef', selector: "page.valueFor('Claim number')", part: 'all' }));
  // The heading "Claim", words of the label "Claim number" a template finds a value by: not a leak.
  const ok = judgeTest(d, { claimRef: { count: 1, value: 'CL-30417' } }, { url: 'u', lib: null, pageValues: ['Claim', 'CL-30417'], pageWords: ['Claim', 'Claim number', 'Date'] });
  assert.deepEqual(ok.leaks, []);
  // Anything else on the page is data, one word, lower case or no digit: in a template, a leak.
  for (const [sel, v] of [
    ["page.locator('section:has-text(\"Kowalska\")').valueFor('Claim number')", 'Kowalska'],
    ["page.valueFor('Patel')", 'Patel'],
    ["page.locator('section:has-text(\"Maria de la Cruz\")').valueFor('Claim number')", 'Maria de la Cruz'],
    ["page.locator('section:has-text(\"maria kowalska\")').valueFor('Claim number')", 'maria kowalska'],
    ["page.locator('section:has-text(\"Rose Cottage, Mill Lane\")').valueFor('Claim number')", 'Rose Cottage, Mill Lane'],
  ]) {
    const leaky = newPageDraft({ url: 'http://localhost:8787/demo/x.html', title: 'X' });
    editPicks(leaky, (p) => p.push({ key: 'claimRef', selector: sel, part: 'all' }));
    assert.deepEqual(judgeTest(leaky, { claimRef: { count: 1, value: 'CL-30417' } }, { url: 'u', lib: null, pageValues: [v], pageWords: ['Claim number'] }).leaks, ['1 value from this page'], v);
  }
  // Words inside a heading or label are never exempt (R2-2): the name in "Case: Maria Kowalska", "Household of Ama
  // Mensah"; nor a one-word surname heading the template request redacted.
  const { leakInputsFrom } = await import('../../extension/lib/core.js');
  const headings = ['Case: Maria Kowalska', 'Household of Ama Mensah', 'Kowalska', 'Monthly rent', 'With', 'Detail'];
  const detail = [{ text: 'Patel', label: 'With', cell: true }, { text: 'maria kowalska', label: 'Seen by', cell: true }, { text: 'Muslim', label: 'Religion', cell: true },
    { text: 'Amara', label: 'Who', cell: true }, { text: 'Rose Cottage, Mill Lane', label: 'Where', cell: true }];
  const inputs = leakInputsFrom({ values: ['Patel', 'maria kowalska', 'Muslim', 'Amara', 'Rose Cottage, Mill Lane', 'Maria Kowalska', 'Kowalska', 'Ama Mensah'], words: headings, detail, redacted: ['Kowalska'] });
  for (const lit of ['Patel', 'maria kowalska', 'Muslim', 'Amara', 'Rose Cottage, Mill Lane', 'Maria Kowalska', 'Kowalska', 'Ama Mensah']) {
    const leaky = newPageDraft({ url: 'http://localhost:8787/demo/x.html', title: 'X' });
    editPicks(leaky, (p) => p.push({ key: 'claimRef', selector: `page.locator('tr:has-text("${lit}")').valueFor('Claim number')`, part: 'all' }));
    assert.match(judgeTest(leaky, { claimRef: { count: 1, value: 'CL-30417' } }, { url: 'u', lib: null, ...inputs }).leaks.join(), /values? from this page/, lit);
  }
  // A value beside a label counts even when it is also a label's text.
  const named = newPageDraft({ url: 'http://localhost:8787/demo/x.html', title: 'X' });
  editPicks(named, (p) => p.push({ key: 'claimRef', selector: "page.locator('section:has-text(\"Kwame Green\")').valueFor('Claim number')", part: 'all' }));
  assert.deepEqual(judgeTest(named, { claimRef: { count: 1, value: 'CL-30417' } }, { url: 'u', lib: null, pageValues: ['Kwame Green'], pageWords: ['Kwame Green'], labelled: ['Kwame Green'] }).leaks, ['1 value from this page']);
  // A value the template reads is checked whatever it looks like.
  const read = newPageDraft({ url: 'http://localhost:8787/demo/x.html', title: 'X' });
  editPicks(read, (p) => p.push({ key: 'lastName', selector: "page.getByText('Kowalska')", part: 'all' }));
  assert.deepEqual(judgeTest(read, { lastName: { count: 1, value: 'Kowalska' } }, { url: 'u', lib: null }).leaks, ['1 value from this page']);
});
test('a value only some cases have: found with something else in its place passes, empty; found nowhere still fails', () => {
  const d = newPageDraft({ url: 'http://localhost:8787/demo/x.html', title: 'X' });
  editPicks(d, (p) => p.push({ key: 'dob', selector: "page.valueFor('Date asked')", part: 'all' }));
  const some = { ...lib, fields: { ...lib.fields, dob: { ...lib.fields.dob, sometimes: true } } };
  assert.equal(judgeTest(d, { dob: { count: 1, value: 'None requested' } }, { url: 'u', lib }).fields.dob.error, 'Not a date', 'on every case: a misread');
  const t = judgeTest(d, { dob: { count: 1, value: 'None requested' } }, { url: 'u', lib: some });
  assert.equal(t.ok, true);
  assert.deepEqual(t.fields.dob, { count: 1, ok: true, error: null, absent: true });
  assert.equal(judgeTest(d, { dob: { count: 1, value: '' } }, { url: 'u', lib: some }).ok, true, 'nothing there');
  assert.equal(judgeTest(d, { dob: { count: 1, value: '06/11/2026' } }, { url: 'u', lib: some }).fields.dob.absent, undefined, 'a case that has it: tested as a date');
  assert.equal(judgeTest(d, { dob: { count: 0, value: null } }, { url: 'u', lib: some }).fields.dob.error, 'Matches nothing on this page');
});

test('a second passing record is kept alongside the first', () => {
  const d = draftFromProfile(lib.profiles.find((p) => p.id === 'cm/client-record'), lib.commit);
  const t1 = judgeTest(d, probe(page('client-1042.html'), d), { url: 'http://localhost:8787/demo/client-1042.html', lib });
  recordTest(d, t1);
  const t2 = judgeTest(d, probe(page('client-2077.html'), d), { url: 'http://localhost:8787/demo/client-2077.html', lib });
  assert.equal(t2.fields.phone.ok, false, 'client 2077 has no phone: this is what a second record catches');
  recordTest(d, t2);
  assert.equal(d.tested.url, 'http://localhost:8787/demo/client-1042.html');
  assert.equal(d.second.ok, false);
});

test('a new version records its base, and the diff covers fields and metadata', () => {
  const base = lib.profiles.find((p) => p.id === 'harbour-homes/rent-account');
  const d = draftFromProfile(base, lib.commit);
  assert.deepEqual(d.base, { id: base.id, version: 'v1', commit: lib.commit });
  assert.equal(d.profile.version, 'v2');
  assert.equal(d.profile.schema, SCHEMA, 'an old template is converted for its new version');
  editPicks(d, (p) => { p.splice(p.findIndex((x) => x.key === 'phone'), 1); p.find((x) => x.key === 'landlord').selector = "page.locator('#tenancy dd:nth-of-type(4)')"; p.push({ key: 'tenancyType', selector: "page.locator('h1')", part: 'all' }); });
  d.profile.urlPattern = 'http://localhost:8787/demo/rent-{tenancyRef}.html';
  d.profile.fields.payments = ["page.locator('#payments tr')", d.profile.fields.payments[1]];
  const x = diffDraft(d, base);
  assert.deepEqual(x.removed, ['phone']);
  assert.deepEqual(x.remapped.map((r) => r.key).sort(), ['landlord', 'payments', 'tenancyType']);
  assert.equal(x.remapped.find((r) => r.key === 'payments').rows, true);
  assert.deepEqual(x.meta.map((m) => m.what), ['urlPattern']);
});

test('the export matches the DSL and the documented format, and is blocked until every check passes', async () => {
  const base = lib.profiles.find((p) => p.id === 'cm/client-record');
  const d = draftFromProfile(base, lib.commit);
  let checks = exportChecks(d, { lib, values: [] });
  assert.equal(checks[2].ok, false, 'not tested');
  recordTest(d, judgeTest(d, probe(page('client-1042.html'), d), { url: 'u', lib }));
  checks = exportChecks(d, { lib, values: ['Maria'] });
  assert.ok(checks.every((c) => c.ok), JSON.stringify(checks));
  const body = exportBody(d);
  assert.deepEqual(Object.keys(body), ['schema', 'id', 'kind', 'name', 'version', 'basedOn', 'match', 'urlPattern', 'expect', 'fields']);
  assert.equal(body.schema, SCHEMA);
  assert.deepEqual(E.validateProfile(body), []);
  assert.deepEqual(body.basedOn, { version: 'v3', commit: lib.commit });
  assert.equal(exportFileName(d), 'cm--client-record.v4.json');
  assert.equal(repoPath(d), 'profiles/pages/cm/client-record.json');
  editPicks(d, (p) => { p[0].selector = "page.getByText('Maria')"; });
  checks = exportChecks(d, { lib, values: ['Maria'] });
  assert.equal(checks[3].ok, false);
  assert.equal(await contentHash({ ...body, exported: { contentHash: 'x' } }), await contentHash(body), 'the exported block is not hashed');
});

test('fill drafts are tested by a dry run of their boxes', () => {
  const d = newFillDraft(lib.forms.dhp, { url: 'http://localhost:8787/demo/dhp.html' });
  editPicks(d, (p) => p.push({ box: "page.locator('#d-first')", key: 'firstName' }, { box: "page.getByLabel('Last name')", key: 'lastName' }, { box: "page.locator('input')", key: 'dob' }));
  assert.deepEqual(d.profile.fields, [
    { target: "page.locator('#d-first')", value: 'CaseData.firstName' }, { target: "page.getByLabel('Last name')", value: 'CaseData.lastName' }, { target: "page.locator('input')", value: 'CaseData.dob' },
  ]);
  assert.deepEqual(E.validateProfile(d.profile), []);
  const doc = page('dhp.html');
  const probes = Object.fromEntries(picksOf(d).map((p) => [p.box, E.probe(doc, p.box, { profile: d.profile })]));
  const t = judgeFillTest(d, probes, { url: 'u', lib });
  assert.equal(t.fields["page.locator('#d-first')"].ok, true);
  assert.equal(t.fields["page.getByLabel('Last name')"].ok, true, JSON.stringify(t.fields));
  assert.match(t.fields["page.locator('input')"].error, /Matches \d+ elements/);
  assert.equal(t.ok, false);
});

test('a form of two pages: a box found on its own page, with the same template, passes on the other page', () => {
  const d = newFillDraft(lib.forms.dhp, { url: 'http://localhost:8787/demo/dhp.html' });
  editPicks(d, (p) => p.push({ box: '#a', key: 'firstName' }, { box: '#b', key: 'lastName' }));
  const u1 = 'http://localhost:8787/demo/dhp.html';
  const u2 = 'http://localhost:8787/demo/dhp.html?page=2';
  const memory = {};
  // Page 1 has #a only: #b fails there, as it would for any box not on the page.
  const one = judgeFillTest(d, { '#a': { count: 1 }, '#b': { count: 0 } }, { url: u1, lib, passed: passedFor(memory, d) });
  assert.equal(one.fields['#b'].error, 'No such box on this page');
  notePassed(memory, d, one);
  assert.deepEqual(passedFor(memory, d), { [u1]: ['#a'] });
  // Page 2 (another address the template's match takes, showing none of page 1's boxes) has #b; #a is elsewhere.
  const two = judgeFillTest(d, { '#a': { count: 0 }, '#b': { count: 1 } }, { url: u2, lib, passed: passedFor(memory, d) });
  assert.deepEqual(two.fields['#a'], { count: 0, ok: true, error: null, elsewhere: true });
  assert.equal(two.ok, true);
  notePassed(memory, d, two);
  assert.deepEqual(passedFor(memory, d), { [u1]: ['#a'], [u2]: ['#b'] }, 'an elsewhere pass is never noted');
  // Missing from the page it was found on: fails, as before.
  assert.equal(judgeFillTest(d, { '#a': { count: 0 }, '#b': { count: 1 } }, { url: u1, lib, passed: passedFor(memory, d) }).ok, false);
  // An address the template's match doesn't take isn't a page of this form.
  assert.equal(judgeFillTest(d, { '#a': { count: 0 }, '#b': { count: 1 } }, { url: u2, lib, passed: { 'http://localhost:8787/demo/other.html': ['#a'] } }).ok, false);
  // Any change to the template starts the memory again.
  editPicks(d, (p) => p.push({ box: '#c', key: 'dob' }));
  assert.deepEqual(passedFor(memory, d), {});
  assert.equal(judgeFillTest(d, { '#a': { count: 0 }, '#b': { count: 1 }, '#c': { count: 1 } }, { url: u2, lib, passed: passedFor(memory, d) }).ok, false);
  // Unless the change kept boxes found on the other page (the next page mapped): those carry over, nothing else.
  const carried = carryPassed({ [u1]: ['#a'], [u2]: ['#b'] }, d, ['#a']);
  assert.deepEqual(passedFor(carried, d), { [u1]: ['#a'] });
  // A page with none of the form's boxes isn't the form.
  assert.equal(judgeFillTest(d, { '#a': { count: 0 }, '#b': { count: 0 } }, { url: u2, lib, passed: { [u1]: ['#a', '#b'] } }).ok, false);
});

// The re-review's probe: one form, one page per record (?case=1, ?case=2). A box missing on the second record is
// never passed by the first record's test.
test('a box missing on a second record fails: another record isn’t another page of the form', () => {
  const d = newFillDraft(lib.forms.dhp, { url: 'http://x/f' });
  editPicks(d, (p) => p.push({ box: '#a', key: 'firstName' }, { box: '#b', key: 'lastName' }));
  const memory = {};
  const first = judgeFillTest(d, { '#a': { count: 1 }, '#b': { count: 1 } }, { url: 'http://x/f?case=1', lib, passed: passedFor(memory, d) });
  notePassed(memory, d, first);
  // It shared #a with the first record: the same page again, so #b gets no credit…
  const t = judgeFillTest(d, { '#a': { count: 1 }, '#b': { count: 0 } }, { url: 'http://x/f?case=2', lib, passed: passedFor(memory, d) });
  assert.equal(t.ok, false);
  assert.deepEqual(t.fields['#b'], { count: 0, ok: false, error: 'No such box on this page' });
  // …and a test on a second record of a draft tested OK never gives any (recordTest()'s second).
  recordTest(d, first);
  const second = judgeFillTest(d, { '#a': { count: 0 }, '#b': { count: 1 } }, { url: 'http://x/f?case=2', lib, passed: { 'http://x/f?case=3': ['#a'] } });
  assert.equal(second.ok, false);
  recordTest(d, second);
  assert.equal(d.second.ok, false);
  // A form whose next page keeps the same address can't be tested across its pages (said in FINDINGS).
  const same = {};
  notePassed(same, d, judgeFillTest(d, { '#a': { count: 1 }, '#b': { count: 0 } }, { url: 'http://x/f', lib }));
  assert.equal(judgeFillTest(d, { '#a': { count: 0 }, '#b': { count: 1 } }, { url: 'http://x/f', lib, passed: passedFor(same, d) }).ok, false);
});

// The review's probe: a one-page form whose box went away is never passed again by its own earlier test.
test('a box gone from the only page of a form fails, on every test after', () => {
  const d = newFillDraft(lib.forms.dhp, { url: 'http://x/f' });
  editPicks(d, (p) => p.push({ box: '#a', key: 'firstName' }, { box: '#b', key: 'lastName' }));
  const memory = {};
  const first = judgeFillTest(d, { '#a': { count: 1 }, '#b': { count: 1 } }, { url: 'u', lib, passed: passedFor(memory, d) });
  recordTest(d, first);
  notePassed(memory, d, first);
  assert.equal(testedNow(d), true);
  for (let i = 0; i < 2; i++) {
    const t = judgeFillTest(d, { '#a': { count: 1 }, '#b': { count: 0 } }, { url: 'u', lib, passed: passedFor(memory, d) });
    assert.equal(t.ok, false);
    assert.deepEqual(t.fields['#b'], { count: 0, ok: false, error: 'No such box on this page' });
    recordTest(d, t);
    notePassed(memory, d, t);
  }
  // Nor by the draft's own last test, with no memory given.
  assert.equal(judgeFillTest(d, { '#a': { count: 1 }, '#b': { count: 0 } }, { url: 'u', lib }).ok, false);
});
