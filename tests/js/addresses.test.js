// How a flow gets to the right page for a case (stress-runs E3): pages keyed by something other than the case
// reference, a case reference with slashes, a hash route, a query string, two ids in one address, a search, and an
// id written another way. The demo's systems for each are made by tools/build-demo-addresses.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { addressNeeds, addressPattern, idValue, newPageDraft, readdress, suggestPatterns } from '../../extension/lib/drafts.js';
import { addField, addPage, bindPage, mapPick, newFlow, validateFlow } from '../../extension/lib/flows.js';
import { caseVars, fillFetchUrl, fillTemplate, sameForEveryCase, stepUrl } from '../../extension/lib/journey.js';
import { fillNote, parseMarkup } from '../../extension/lib/annotations.js';
import { newCase, setManual } from '../../extension/lib/case.js';
import { buildData } from '../../tools/build-demo-systems.mjs';
import { addressData, statementNo } from '../../tools/build-demo-addresses.mjs';

const B = 'http://localhost:8787/demo/';
const cases = buildData();
const data = addressData(cases);
const at = (no) => { const c = cases.find((x) => x.no === no); return { c, d: data.get(no) }; };
// The values Case Manager's case page and Claims Hub give, as they show them (the NI number spaced).
const shown = (no) => { const { c, d } = at(no); return { caseRef: c.ref, clientId: c.clientId, nino: c.person.nino.replace(/^(..)(..)(..)(..)(.)$/, '$1 $2 $3 $4 $5'), tenancyRef: c.tenancy.ref, claimNo: d.claim.no }; };
// Each kind of address, as the caseworker opened it for case 1004.
const pages = (no) => {
  const { c, d } = at(no);
  return {
    ledger: `ledger/case/${c.ref}/index.html`,
    claims: `claims/app.html#/claims/${c.clientId}`,
    support: `plans/clients/${c.clientId}/claims/${d.claim.no}.html`,
    credits: `credits/record.html?id=${c.person.nino}&tab=income`,
    rents: `rents/statement/${statementNo(c.tenancy.ref)}.html`,
    ctax: `ctax/search.html?nino=${c.person.nino.replace(/^(..)(..)(..)(..)(.)$/, '$1+$2+$3+$4+$5')}`,
    verify: 'verify/index.html',
    harbour: `harbour/tenancy-${c.tenancy.ref}.html`,
  };
};

test('without the case’s values, a page keyed by anything but the case reference gets {ref}, the wrong address (before)', () => {
  const p = pages(1004);
  assert.equal(suggestPatterns(B + p.ledger).urlPattern, `${B}ledger/case/HSG/{ref}/{ref}/index.html`, 'the reference’s slashes become two {ref}s');
  assert.equal(suggestPatterns(B + p.claims).urlPattern, `${B}claims/app.html`, 'the hash route is lost');
  assert.equal(suggestPatterns(B + p.credits).urlPattern, `${B}credits/record.html`, 'the query string is lost');
  assert.equal(suggestPatterns(B + p.support).urlPattern, `${B}plans/clients/{ref}/claims/CL-{ref}.html`);
  assert.equal(suggestPatterns(B + p.harbour).urlPattern, `${B}harbour/tenancy-HH-{ref}.html`);
});

const X = 'https://x.example/';
const pat = (u, v, f) => addressPattern(u, v, f).urlPattern;
// The link pattern made without values, and a link filled as before this work: every value one encoded part.
const plain = (u) => suggestPatterns(u).urlPattern;
const headFill = (tpl, vars) => String(tpl).replace(/\{([A-Za-z]\w*)\}/g, (m, k) => encodeURIComponent(vars[k]));

test('with the values read so far, each part of an address that is one of them is its {key}', () => {
  const p = pages(1004);
  const v = shown(1004);
  const pattern = (u) => addressPattern(B + u, v);
  assert.deepEqual(pattern(p.ledger), { urlPattern: `${B}ledger/case/{caseRef|path}/index.html`, unknown: [], ambiguous: [], padded: [], held: [] }, 'a reference with slashes as whole folders: {caseRef|path} (profile 3)');
  assert.equal(pattern(p.claims).urlPattern, `${B}claims/app.html#/claims/{clientId}`, 'a route kept: a value in it, its other parts plain words');
  assert.equal(pattern(p.support).urlPattern, `${B}plans/clients/{clientId}/claims/{claimNo}.html`, 'two ids');
  assert.equal(pattern(p.harbour).urlPattern, `${B}harbour/tenancy-{tenancyRef}.html`, 'a value inside a file name’s words');
  assert.equal(pattern(p.ctax).urlPattern, `${B}ctax/search.html?nino={nino}`, 'a GET search’s results: the NI number as typed, spaced as the case keeps it');
  assert.deepEqual(pattern(p.verify), { urlPattern: `${B}verify/index.html`, unknown: [], ambiguous: [], padded: [], held: [] });
  assert.deepEqual(addressNeeds(pattern(p.verify).urlPattern), { vars: [], ref: false, same: true, yourself: false }, 'a search that never changes the address');
  // The record's NI number is unspaced; the case keeps it spaced: written without its spaces (profile 3).
  assert.deepEqual(pattern(p.credits), { urlPattern: `${B}credits/record.html?id={nino|nospace}`, unknown: [], ambiguous: [], padded: [], held: [] });
  assert.deepEqual(pattern(p.rents), { urlPattern: `${B}rents/statement/{tenancyRef|digits|pad:7}.html`, unknown: [], ambiguous: [], padded: [], held: [] }, 'leading zeros and no letters: written by filters (profile 3)');
  assert.equal(addressPattern(`${B}rent-review-submitted.html?ref=RSR-41004&case=1004`, v).urlPattern, `${B}rent-review-submitted.html`, 'a query of no value: as before');
});
test('a part a value fills only in part (a message’s counter) is never {ref} or a {key}: the pattern as before, and said', () => {
  const v = shown(1004);
  const got = addressPattern(`${B}messages/message/${v.clientId}-3.html`, v);
  assert.equal(got.urlPattern, plain(`${B}messages/message/${v.clientId}-3.html`));
  assert.doesNotMatch(got.urlPattern, /\{clientId\}/);
  assert.deepEqual(got.unknown, [`${v.clientId}-3.html`]);
});

test('no person’s details, session or stray value in a pattern: the query keeps only a {key}, a route only {key}s and plain words (review 1–3)', () => {
  const nino = { nino: 'QQ123456C' };
  assert.equal(pat(`${X}rec.html?id=QQ123456C&sid=abcdefghij&_ts=1702&surname=smith&view=full`, nino), `${X}rec.html?id={nino}`);
  assert.equal(pat(`${X}rec.html?id=QQ123456C&token=deadbeefcafe`, nino), `${X}rec.html?id={nino}`);
  assert.equal(pat(`${X}rec?id=QQ123456C&page=2&lang=en`, nino), `${X}rec?id={nino}`);
  assert.equal(pat(`${X}rec?ID=QQ123456C&Tab=Income`, nino), `${X}rec?ID={nino}`);
  assert.equal(pat(`${X}app#/people/jane-smith/QQ123456C`, nino), `${X}app`, 'a name in the route: no route');
  assert.equal(pat(`${X}app#/search?name=Jane%20Smith&id=QQ123456C`, nino), `${X}app#/search?id={nino}`, 'the name left out');
  assert.equal(pat(`${X}app#/claims/C-1042?sid=abc123`, { c: 'C-1042' }), `${X}app#/claims/{c}`, 'a session in the route’s query: left out');
  assert.equal(pat(`${X}app#/people/jane-smith`, nino), `${X}app`, 'a route with no value: dropped, as before');
  assert.equal(suggestPatterns(`${X}app#/people/jane-smith`, {}).urlPattern, plain(`${X}app#/people/jane-smith`));
  assert.equal(pat(`${X}app#/claims/C-10421`, { c: 'C-10421' }), `${X}app#/claims/{c}`);
  // The last check: a value still in the pattern (a name in a file's words) gives the pattern made without values.
  assert.equal(pat(`${X}people/smith-QQ123456C.html`, { nino: 'QQ123456C', surname: 'Smith' }), '', 'the name is in the pattern made without values too: none');
  assert.equal(pat(`${X}p/jane-smith/C-10421`, { c: 'C-10421', name: 'Jane Smith' }), '', 'spaces and hyphens aside; in the pattern before too: none');
  assert.equal(pat(`${X}app#/people/jane-smith/C-10421`, { c: 'C-10421', name: 'Jane Smith' }), `${X}app`, 'only in the route: the pattern before');
});

test('only an id-like value becomes a {key}: never a year, an amount, a date, a postcode or a count (review 4)', () => {
  for (const v of ['2026', '51.49', '£1,833.36', '2026-01-07', '01/04/2026', 'NS1', 'NS1 4AB', '10', '1042', 'Live', 'HB1']) assert.equal(idValue(v), false, v);
  for (const v of ['HB1042', 'C-1042', '12345', 'QQ 12 34 56 C', 'QQ123456C', 'HSG/2026/1042', 'NC-7497']) assert.equal(idValue(v), true, v);
  assert.equal(pat(`${X}claims/2026/HB1042`, { ref: 'HB1042', taxYear: '2026' }), `${X}claims/{*}/{ref}`, 'the year is no value: with the case reference known, the part no value fills is {*}, for the caseworker (F11)');
  assert.equal(pat(`${X}claims/2026/HB1042`, { r: 'HB1042', taxYear: '2026' }), plain(`${X}claims/2026/HB1042`), 'without the case reference: as before');
  assert.equal(pat(`${X}statement-2026-12.html`, { weeks: '12', ref: 'HB1' }), `${X}statement-{*}-{*}.html`, 'the case reference known: {*}, never {ref}');
  assert.equal(pat(`${X}statement-2026-12.html`, { weeks: '12' }), plain(`${X}statement-2026-12.html`));
  assert.equal(pat(`${X}api/v2/people/10`, { children: '10' }), plain(`${X}api/v2/people/10`));
  assert.equal(pat(`${X}ward/ns1/x`, { postcodeDistrict: 'NS1' }), plain(`${X}ward/ns1/x`));
  assert.equal(pat(`${X}people/NS14AB`, { postcode: 'NS1 4AB' }), plain(`${X}people/NS14AB`));
  assert.equal(pat(`${X}diary/01/04/2026/view`, { dob: '01/04/2026' }), plain(`${X}diary/01/04/2026/view`));
  assert.equal(pat(`${X}a/137571`, { t: '37571' }), `${X}a/{ref}`, 'never inside a longer number');
  assert.equal(pat(`${X}claims/live`, { status: 'Live' }, { status: { label: 'Status', type: 'choice', options: ['Live'] } }), `${X}claims/live`, 'a choice is nobody’s details');
  assert.equal(pat(`${X}claims/live`, { status: 'Live' }), '', 'a text value that is a word of the address: none saved (when unsure, none)');
});

test('two values that are one part: not templated, and said (review 5)', () => {
  const got = addressPattern(`${X}rec/12345`, { claimNo: '12345', tenancyNo: '12345' });
  assert.equal(got.urlPattern, `${X}rec/{ref}`);
  assert.deepEqual(got.ambiguous, ['12345']);
  assert.deepEqual(addressPattern(`${X}rec?id=12345`, { claimNo: '12345', tenancyNo: '12345' }).ambiguous, ['12345']);
});

test('an id matches only as a link would write it: an NI number in lower case, or unspaced for a spaced one, isn’t it (review 8, 11)', () => {
  assert.equal(pat(`${X}p/qq123456c`, { nino: 'QQ123456C' }), `${X}p/{ref}`);
  assert.equal(pat(`${X}p/QQ123456C`, { nino: 'QQ 12 34 56 C' }), `${X}p/{nino|nospace}`, 'the case keeps it spaced: the link says to write it without (profile 3)');
  assert.equal(pat(`${X}p/QQ123456C`, { nino: 'QQ 12 34 56 C', other: 'QQ 1234 56C' }), `${X}p/{ref}`, 'two values unspaced alike: neither');
  assert.equal(pat(`${X}p/QQ123456C`, { nino: 'QQ123456C' }), `${X}p/{nino}`);
  // As before: a case's NI number goes into a link as the case keeps it.
  const lib = { fields: { nino: { label: 'NI number', type: 'nino' } }, profiles: [], steps: [], forms: {} };
  const c = newCase(lib, [], { noForms: true });
  setManual(c, 'nino', 'QQ 12 34 56 C');
  assert.equal(caseVars(c, lib).nino, 'QQ 12 34 56 C');
});

test('a value with slashes is filled exactly as before (%2F, one part), wherever its {key} is (review 9, 10; round 3, 1)', () => {
  const vars = { caseRef: 'HSG/2026/1042', ref: 'HSG/2026/1042', q: 'a/b', other: 'z' };
  for (const tpl of [`${X}{caseRef}`, `${X}a/{caseRef}/b`, `${X}clients/{caseRef}`, `${X}a/{caseRef}.html`, `${X}a/{ref}`, `${X}a?x={caseRef}`, `${X}a#/{caseRef}`, `${X}a/{caseRef}{other}`, `${B}ledger/case/{caseRef}/index.html`]) assert.equal(fillTemplate(tpl, vars).url, headFill(tpl, vars), tpl);
  for (const bad of ['a/./b', 'a/%2e%2e/b', 'a/.../b', 'a/ ../b', 'a\\..\\b/c', 'a//b', '/a/b', '../admin', 'a/ b/c', 'a/b?c#d/e']) assert.equal(fillTemplate(`${X}p/{q}/x`, { q: bad }).url, `${X}p/${encodeURIComponent(bad)}/x`, bad);
  assert.equal(fillFetchUrl(`${B}ledger/case/{caseRef}/index.html`, vars).url, `${B}ledger/case/HSG%2F2026%2F1042/index.html`);
  const note = parseMarkup(`<a href="${X}c/{caseRef}">x</a>`);
  assert.equal(fillNote(note.nodes, vars)[0].href, `${X}c/HSG%2F2026%2F1042`, 'a note’s link as before');
  // So a value with slashes is matched in an address only as whole folders, {key|path} (profile 3); never in a
  // route, inside a part, or as a date.
  assert.equal(pat(`${X}app#/case/HSG/2026/1042`, { caseRef: 'HSG/2026/1042' }), `${X}app`);
  assert.equal(pat(`${X}x/1/2/3/rec`, { r: '1/2/3' }), plain(`${X}x/1/2/3/rec`));
  assert.equal(pat(`${X}HSG/2026/1042/HSG/2026/1042`, { caseRef: 'HSG/2026/1042' }), `${X}{caseRef|path}/{caseRef|path}`);
  assert.equal(pat(`${X}c/xHSG/2026/1042`, { caseRef: 'HSG/2026/1042' }), plain(`${X}c/xHSG/2026/1042`), 'not whole folders');
  assert.equal(pat(`${X}c/HSG/2026/1042`, { caseRef: 'HSG/2026/1042', other: 'HSG/2026/1042' }), plain(`${X}c/HSG/2026/1042`), 'two values: neither');
  assert.equal(pat(`${X}p/Flat%201%2F2`, { addr: 'Flat 1/2' }), plain(`${X}p/Flat%201%2F2`));
});
test('the demo library’s flows: every link fills exactly as before (review 10, principle C)', () => {
  const dir = new URL('../../demo/library/flows/', import.meta.url);
  const vars = new Proxy({}, { get: (t, k) => (typeof k === 'string' ? `HSG/2026/1042 ${k} QQ 12 34 56 C` : undefined) });
  let n = 0;
  const walk = (x) => {
    if (typeof x === 'string') { if (/^https?:\/\/[^{}]+\/.*\{[A-Za-z]\w*\}/.test(x)) { n += 1; assert.equal(fillTemplate(x, vars).url, headFill(x, vars), x); } return; }
    if (x && typeof x === 'object') Object.values(x).forEach(walk);
  };
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) walk(JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
  assert.ok(n > 10, `${n} links`);
});

test('the demo’s addresses for every case: a pattern with values is the one before, or one that gives that case’s own page (probe 2)', () => {
  for (const c of cases) {
    const d = data.get(c.no);
    const v = { ref: String(c.no), caseRef: c.ref, clientId: c.clientId, nino: c.person.nino.replace(/^(..)(..)(..)(..)(.)$/, '$1 $2 $3 $4 $5'), tenancyRef: c.tenancy.ref, dob: c.person.dob, postcode: c.person.address.postcode, rent: String(c.tenancy.rent), weekly: String(c.income.weekly), household: String(c.household), phone: c.person.phone, received: c.received, claimNo: d.claim.no };
    for (const u of [`cm/case-${c.no}.html`, `cm/notes-${c.no}.html`, `harbour/tenancy-${c.tenancy.ref}.html`, `biv/income-${c.clientId}.html`, `messages/message/${c.clientId}-1.html`, `messages/api/${c.clientId}.json`, `rents/statement/${statementNo(c.tenancy.ref)}.html`, `plans/clients/${c.clientId}/claims/${d.claim.no}.html`]) {
      const got = suggestPatterns(B + u, v).urlPattern;
      if (got.includes('{*}')) assert.equal(got, plain(B + u).replace(/\{ref\}/g, '{*}'), `${u}: the parts no value fills, for the caseworker`);
      else if (got !== plain(B + u)) assert.equal(fillTemplate(got, v).url, B + u, `${u}: ${got}`);
      if (/message\//.test(u)) assert.match(got, /\{\*\}/, `${u}: a counter no value fills: {*}, as the case reference is known`);
      if (/statement\//.test(u)) assert.match(got, /\{tenancyRef\|digits\|pad:7\}/, `${u}: written by filters`);
    }
  }
});

test('a case opens each page at its own address, the ledger and rent statement by filters; one it can’t is left as before', () => {
  const flow = newFlow({ name: 'Housing costs' });
  const v = shown(1004);
  for (const [key, label, type] of [['caseRef', 'Case reference'], ['clientId', 'Client ID'], ['nino', 'NI number', 'nino'], ['tenancyRef', 'Landlord reference'], ['claimNo', 'Claim number']]) addField(flow, { key, label, ...(type ? { type } : {}) });
  const lib = { fields: flow.fields, profiles: [], steps: [], forms: {} };
  for (const [name, u] of Object.entries(pages(1004))) {
    const p = addPage(flow, 'input');
    bindPage(flow, p.id, { url: B + u, title: name, known: { ...v, other: 'HH-99999' } });
    lib.profiles.push({ id: name, urlPattern: p.draft.profile.urlPattern, match: p.draft.profile.match, fields: { caseRef: 'x' } });
    lib.steps.push({ id: name, role: 'input', profileId: name });
    assert.equal(p.url, p.draft.profile.urlPattern, 'the page’s address is its template’s');
  }
  const c = newCase(lib, [], { noForms: true });
  for (const [k, value] of Object.entries(shown(1002))) setManual(c, k, value);
  const want = pages(1002);
  const opens = (id) => stepUrl(c, lib, lib.steps.find((s) => s.id === id)).url;
  for (const id of ['claims', 'support', 'harbour', 'verify']) assert.equal(opens(id), B + want[id], id);
  assert.equal(opens('ledger'), B + want.ledger, 'the case reference’s slashes as folders');
  assert.equal(opens('ctax'), `${B}ctax/search.html?nino=${encodeURIComponent(shown(1002).nino)}`, 'the search’s results, by the NI number as the case keeps it');
  assert.equal(opens('credits'), `${B}credits/record.html?id=${shown(1002).nino.replace(/ /g, '')}`, 'the record’s NI number unspaced, by its filter');
  assert.equal(opens('rents'), B + want.rents, 'the tenancy number’s digits, padded to 7');
  for (const id of ['ledger', 'support', 'harbour', 'rents']) assert.ok(existsSync(new URL(`../../demo/${want[id]}`, import.meta.url)), `${id}: the demo has the page`);
  // "Same address for every case" only on a page that reads one case's values; never a list.
  assert.equal(sameForEveryCase(lib, lib.steps.find((s) => s.id === 'verify')), true);
  assert.equal(sameForEveryCase(lib, lib.steps.find((s) => s.id === 'ledger')), false);
  lib.profiles.push({ id: 'inbox', urlPattern: `${B}messages/index.html`, fields: { items: ["page.locator('tr')", { '@type': 'x' }] } });
  assert.equal(sameForEveryCase(lib, { id: 'inbox', role: 'input', profileId: 'inbox' }), false);
});

test('only the flow’s own fields name a part of an address (review 6)', () => {
  const flow = newFlow({ name: 'X' });
  const p = addPage(flow, 'input');
  bindPage(flow, p.id, { url: `${B}harbour/tenancy-HH-37571.html`, title: 'T', known: { tenancyRef: 'HH-37571' } });
  assert.equal(p.url, `${B}harbour/tenancy-HH-{ref}.html`, 'tenancyRef isn’t one of this flow’s fields: as before');
  assert.ok(!validateFlow(flow).some((i) => /tenancyRef/.test(JSON.stringify(i))));
});

test('a page made before the values were known gets its address again once they are: only a draft made here, on a page its template matches, never changed by hand (review 7)', () => {
  const v = shown(1004);
  const url = B + pages(1004).support;
  const d = newPageDraft({ url, title: 'Support plan' });
  assert.equal(d.profile.urlPattern, `${B}plans/clients/{ref}/claims/CL-{ref}.html`);
  assert.equal(readdress(d, url, { clientId: v.clientId }), false, 'part of it no value: left as it is');
  assert.equal(readdress(d, B + pages(1004).harbour, { tenancyRef: v.tenancyRef }), false, 'another page: left alone');
  assert.equal(d.profile.urlPattern, `${B}plans/clients/{ref}/claims/CL-{ref}.html`);
  assert.equal(readdress(d, url, v), true);
  assert.equal(d.profile.urlPattern, `${B}plans/clients/{clientId}/claims/{claimNo}.html`);
  assert.equal(readdress(d, url, v), false, 'once only');
  const edited = newPageDraft({ url, title: 'x' });
  edited.profile.urlPattern = `${B}plans/clients/{clientId}/claims/CL-{ref}.html`;
  assert.equal(readdress(edited, url, v), false, 'changed by hand: kept');
  const published = { ...newPageDraft({ url, title: 'x' }), base: { id: 'x', version: 'v1', commit: 'c' } };
  assert.equal(readdress(published, url, v), false, 'a library’s template keeps its address');
});

test('a value read only to open another page (in its address) isn’t “gathered, but no form or email uses it”', () => {
  const flow = newFlow({ name: 'Addresses' });
  flow.pages = [];
  addField(flow, { key: 'tenancyRef', label: 'Landlord reference' });
  addField(flow, { key: 'arrears', label: 'Arrears', type: 'money' });
  const casePage = addPage(flow, 'input');
  bindPage(flow, casePage.id, { url: `${B}cm/case-1004.html`, title: 'Case' });
  mapPick(casePage, 'tenancyRef', "page.locator('#client').valueFor('Landlord reference')");
  const tenancy = addPage(flow, 'input');
  bindPage(flow, tenancy.id, { url: `${B}harbour/tenancy-HH-37571.html`, title: 'Tenancy', known: { tenancyRef: 'HH-37571' } });
  mapPick(tenancy, 'arrears', "page.locator('#balance').valueFor('Arrears')");
  const unused = validateFlow(flow).filter((i) => i.code === 'not-used').map((i) => i.key);
  assert.deepEqual(unused, ['arrears'], 'the tenancy reference opens the tenancy page; the arrears go nowhere');
});

test('round 3: a route’s own query keeps only {key}s; a repeated or unknown query id gives the pattern before; overlapping values are ambiguous', () => {
  const nino = { nino: 'QQ123456C' };
  assert.equal(pat(`${X}app#/claims/QQ123456C?sid=abcdefgh`, nino), `${X}app#/claims/{nino}`);
  assert.equal(pat(`${X}app#/claims?id=QQ123456C&sid=abcdefgh`, nino), `${X}app#/claims?id={nino}`);
  assert.equal(pat(`${X}rec?id=QQ123456C&id=QQ999999A`, nino), plain(`${X}rec`), 'a name twice');
  assert.equal(pat(`${X}rec?id=QQ123456C&claim=CL-10421`, nino), plain(`${X}rec`), 'an id no value fills');
  assert.equal(pat(`${X}rec?id=QQ123456C&page=2`, nino), `${X}rec?id={nino}`, 'a page number is no id: left out');
  assert.deepEqual(addressPattern(`${X}x/AB-12345-CD`, { a: 'AB-12345', b: '12345-CD' }).ambiguous, ['AB-12345-CD']);
  assert.equal(pat(`${X}a/NC-7497-NC-7497.html`, { clientId: 'NC-7497' }), `${X}a/{clientId}-{clientId}.html`);
});

test('round 3: a value left in the pattern: the pattern before if that hasn’t it, else none at all', () => {
  assert.equal(pat(`${X}app#/people/smith/QQ123456C`, { nino: 'QQ123456C', lastName: 'Smith' }), `${X}app`);
  assert.deepEqual(addressPattern(`${X}people/jane-smith/QQ123456C`, { nino: 'QQ123456C', lastName: 'Smith' }), { urlPattern: '', unknown: ['(a value)'], ambiguous: [], padded: [], held: ['lastName'] });
  // A draft made there has no address at all; the flow's page none either.
  const flow = newFlow({ name: 'X' });
  addField(flow, { key: 'nino', label: 'NI number', type: 'nino' });
  addField(flow, { key: 'lastName', label: 'Surname' });
  const p = addPage(flow, 'input');
  bindPage(flow, p.id, { url: `${X}people/jane-smith/QQ123456C`, title: 'P', known: { nino: 'QQ123456C', lastName: 'Smith' } });
  assert.equal(p.draft.profile.urlPattern, undefined);
  assert.equal(p.url, '');
});

test('round 3: values match as the case keeps them, raw; number and money fields never name a record', () => {
  const lib = { fields: { acct: { label: 'Acct', type: 'number' }, nino: { label: 'NI', type: 'nino' }, salary: { label: 'Salary', type: 'money' } }, profiles: [], steps: [], forms: {} };
  const c = newCase(lib, [], { noForms: true });
  setManual(c, 'acct', 'AC12345');
  setManual(c, 'nino', 'qq 12 34 56 c');
  const vars = caseVars(c, lib);
  assert.equal(vars.nino, 'qq 12 34 56 c', 'kept as typed');
  assert.equal(pat(`${X}q?nino=${encodeURIComponent(vars.nino)}`, vars, lib.fields), `${X}q?nino={nino}`, 'the value as a link fills it');
  assert.equal(pat(`${X}q?nino=QQ%2012%2034%2056%20C`, vars, lib.fields), plain(`${X}q`), 'not its normalised form');
  assert.equal(pat(`${X}x/AC12345`, vars, lib.fields), plain(`${X}x/AC12345`), 'a number field');
  assert.equal(pat(`${X}x/case-25000.html`, { salary: '25000' }, lib.fields), plain(`${X}x/case-25000.html`), 'a money field');
  assert.equal(pat(`${X}x/case-25000.html`, { salary: '25000' }), `${X}x/case-{salary}.html`, 'without its type, by shape only');
});

// ------------------------------------------------------------------ link filters and {*} (profile 3, flow 2; E3 F4, F7, F11)

test('a link’s filters write a value another way: folders, digits, zeros, case, spaces and prefixes', async () => {
  const { templateErrors, linkNames, linkUsesFilters } = await import('../../extension/lib/journey.js');
  const vars = { caseRef: 'HSG/2026/1042', tenancyRef: 'HH-37571', nino: 'qq 12 34 56 c', claim: '0012345', n: '37571' };
  for (const [tpl, want] of [
    [`${X}ledger/case/{caseRef|path}/index.html`, `${X}ledger/case/HSG/2026/1042/index.html`],
    [`${X}rents/statement/{tenancyRef|digits|pad:7}.html`, `${X}rents/statement/0037571.html`],
    [`${X}r/{tenancyRef|digits}`, `${X}r/37571`],
    [`${X}r/{tenancyRef|noprefix:HH-}`, `${X}r/37571`],
    [`${X}r/{n|prefix:HH-}`, `${X}r/HH-37571`],
    [`${X}r/{tenancyRef|prefix:HH-}`, `${X}r/HH-37571`],
    [`${X}c/{claim|unpad}`, `${X}c/12345`],
    [`${X}p?id={nino|nospace|upper}`, `${X}p?id=QQ123456C`],
    [`${X}p/{nino|lower}`, `${X}p/qq%2012%2034%2056%20c`],
    [`${X}p/{caseRef|lower}`, `${X}p/hsg%2F2026%2F1042`],
  ]) assert.equal(fillTemplate(tpl, vars).url, want, tpl);
  // A value the filters can't write is missing, as no value is: the link isn't made.
  assert.deepEqual(fillTemplate(`${X}r/{t|digits}`, { t: 'HH-' }), { url: null, missing: ['t'] });
  for (const bad of ['a//b', 'a/../b', 'a/./b', '/a', 'a/', 'a\\b/c']) assert.deepEqual(fillTemplate(`${X}l/{r|path}/x`, { r: bad }), { url: null, missing: ['r'] }, bad);
  assert.equal(fillTemplate(`${X}l/{r|path}/x`, { r: 'a b/c?d#e' }).url, `${X}l/a%20b/c%3Fd%23e/x`, 'each folder encoded');
  // The names and errors.
  assert.deepEqual(linkNames(`${X}a/{caseRef|path}/{nino}/{*}`), ['caseRef', 'nino']);
  assert.equal(linkUsesFilters(`${X}a/{caseRef}`), false);
  assert.equal(linkUsesFilters(`${X}a/{caseRef|path}`), true);
  assert.equal(linkUsesFilters(`${X}a/{*}`), true);
  const fields = { caseRef: {}, t: {} };
  assert.deepEqual(templateErrors(`${X}a/{caseRef|path}/{t|digits|pad:7}/{*}`, fields), []);
  assert.deepEqual(templateErrors(`${X}a/{caseRef|bogus}`, fields), ['{caseRef|bogus}: “bogus” isn’t a link filter (path, digits, pad, unpad, upper, lower, nospace, prefix, noprefix, re)']);
  assert.equal(templateErrors(`${X}a/{t|pad:0}`, fields).length, 1);
  assert.equal(templateErrors(`${X}a/{t|prefix:a/b}`, fields).length, 1, 'a prefix can’t add a /');
  assert.equal(templateErrors(`${X}a/{t|upper:x}`, fields).length, 1);
  assert.deepEqual(templateErrors(`${X}a/{zz|digits}`, fields), ['uses {zz}, which isn’t a field']);
  assert.equal(templateErrors(`https://{t|digits}.example/a`, fields).length, 1, 'never in the site');
});

test('{*}: a part no value fills, so the step says to open the page yourself instead of asking for the case reference (F11)', async () => {
  const { chooseTemplateErrors, fetchTemplateErrors, nextStepAction, OPEN_YOURSELF } = await import('../../extension/lib/journey.js');
  assert.deepEqual(fillTemplate(`${X}rents/{*}.html`, { ref: 'X' }), { url: null, missing: [], unknown: true });
  assert.deepEqual(fillFetchUrl(`${X}rents/{*}.html`, {}), { url: null, missing: [], error: 'template' });
  assert.ok(fetchTemplateErrors(`${X}rents/{*}.html`, {}).some((e) => /\{\*\}/.test(e)));
  assert.deepEqual(chooseTemplateErrors(`${X}case/{ref|digits}`), ['can use only {ref}, as it is: no | filters or {*}']);
  assert.deepEqual(addressNeeds(`${X}rents/{*}.html`), { vars: [], ref: false, same: false, yourself: true });
  const lib = { fields: {}, forms: {}, profiles: [{ id: 'rents', urlPattern: `${X}rents/{*}.html`, fields: {} }], steps: [{ id: 's1', name: 'Rent statement', role: 'input', profileId: 'rents' }] };
  const c = newCase(lib, [], { noForms: true });
  c.ref = 'HSG/2026/1042';
  assert.deepEqual(nextStepAction(c, lib, { url: `${X}elsewhere` }), { kind: 'yourself', label: '', text: OPEN_YOURSELF, stepId: 's1' });
  assert.equal(sameForEveryCase(lib, lib.steps[0]), false, 'not the same page for every case');
});

test('filtered parts read back from an address: {x|path} is the value, a part written another way is no url.x', () => {
  const L = globalThis.PowerLoaderLocators;
  assert.deepEqual(L.urlVars(`${B}ledger/case/{caseRef|path}/index.html`, `${B}ledger/case/HSG/2026/1042/index.html`), { caseRef: 'HSG/2026/1042' });
  assert.deepEqual(L.urlVars(`${B}plans/clients/{clientId}/s/{t|digits|pad:7}.html`, `${B}plans/clients/NC-1/s/0037571.html`), { clientId: 'NC-1' });
  assert.deepEqual(L.urlVars(`${B}x/{*}/{clientId}`, `${B}x/abc/NC-1`), { clientId: 'NC-1' });
  assert.deepEqual(L.urlVars(`${B}x/{clientId}`, `${B}x/NC-1?tab=a`), { clientId: 'NC-1' }, 'as before');
});

test('versions: a template whose address uses a filter or {*} is profile 3; a flow is the one version, whatever its links use', async () => {
  const { exportBody } = await import('../../extension/lib/drafts.js');
  const { exportFlow, importFlow, addPage: add, FLOW_SCHEMA } = await import('../../extension/lib/flows.js');
  const d = newPageDraft({ url: `${B}rents/statement/0037571.html`, title: 'Rent' });
  assert.equal(exportBody(d).schema, 'powerloader-profile/2');
  d.profile.urlPattern = `${B}rents/statement/{tenancyRef|digits|pad:7}.html`;
  assert.equal(exportBody(d).schema, 'powerloader-profile/3');
  d.profile.urlPattern = `${B}rents/statement/{*}.html`;
  assert.equal(exportBody(d).schema, 'powerloader-profile/3');
  const flow = newFlow({ name: 'Links' });
  addField(flow, { key: 'tenancyRef', label: 'Tenancy reference' });
  const g = add(flow, 'guide');
  g.url = `${B}rents/statement/{tenancyRef}.html`;
  assert.equal(exportFlow(flow).schema, FLOW_SCHEMA, 'no filter');
  g.url = `${B}rents/statement/{tenancyRef|digits|pad:7}.html`;
  const doc = exportFlow(flow);
  assert.equal(doc.schema, FLOW_SCHEMA);
  const back = importFlow(doc);
  assert.equal(back.pages.find((p) => p.role === 'guide').url, g.url, 'read back');
  assert.throws(() => importFlow({ ...doc, schema: 'powerloader-flow/6' }), /flow/);
});

test('a library template’s link pattern with a filter it doesn’t know is refused; one without filters is checked as before', async () => {
  const { validateLibraryProfile } = await import('../../extension/lib/library.js');
  const base = { schema: 'powerloader-profile/3', id: 'rents', kind: 'extract', name: 'Rent', version: 'v1', match: [`${B}rents/*`], fields: { balance: "page.valueFor('Statement balance')" } };
  const hosts = { approvedHosts: ['localhost:8787'] };
  assert.deepEqual(validateLibraryProfile({ ...base, urlPattern: `${B}rents/statement/{tenancyRef|digits|pad:7}.html` }, hosts), []);
  assert.deepEqual(validateLibraryProfile({ ...base, urlPattern: `${B}rents/statement/{tenancyRef|zeros}.html` }, hosts), ['"urlPattern" {tenancyRef|zeros}: “zeros” isn’t a link filter (path, digits, pad, unpad, upper, lower, nospace, prefix, noprefix, re)']);
  assert.deepEqual(validateLibraryProfile({ ...base, schema: 'powerloader-profile/2', urlPattern: `${B}rents/statement/{ref}.html` }, hosts), []);
});

test('old files read: the demo library’s flows as format 3 kept them (flow 1) open, and are written in this version', async () => {
  const { exportFlow, importFlow, FLOW_SCHEMA } = await import('../../extension/lib/flows.js');
  const dir = new URL('../../demo/library/older/3/flows/', import.meta.url);
  const files = readdirSync(dir).filter((x) => x.endsWith('.json'));
  assert.ok(files.length);
  for (const f of files) {
    const doc = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    assert.equal(doc.schema, 'powerloader-flow/1', f);
    assert.equal(exportFlow(importFlow(doc, { keepIds: true })).schema, FLOW_SCHEMA, f);
  }
});
