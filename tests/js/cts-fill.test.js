// The Council Tax Support form (demo/cts/, tools/build-demo-cts.mjs): every awkward kind of box a real form has,
// filled by the real in-page agent with the form's own script running, as a case holds the values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { agentOnDom } from './helpers/agent.js';
import { approvedItems, fillRecord, shapeRows } from '../../extension/lib/fill.js';

const demo = (f) => readFileSync(new URL(`../../demo/${f}`, import.meta.url), 'utf8');
const URL_1 = 'http://localhost:8787/demo/cts/apply.html';
// The form with its script, at page 1 or (?page=2) page 2.
function form(url = URL_1) {
  const dom = new JSDOM(demo('cts/apply.html').replace(/<script src="[^"]*cts\.js"><\/script>/, ''), { url, runScripts: 'dangerously' });
  dom.window.scrollTo = () => {};
  dom.window.eval(demo('assets/cts.js'));
  const a = agentOnDom(dom);
  const fill = (items) => a.ask({ type: 'powerloader:fill', url, plan: { items } });
  return { ...a, fill, $: (s) => a.doc.querySelector(s) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Page 1's boxes as a fill template maps them, with the case's values as fields.js keeps them (an ISO date,
// money with pence, a whole name from the landlord's record).
const PAGE_1 = [
  { target: '#first-name', value: 'Megan Fletcher', type: 'text', field: 'Tenant’s name' },
  { target: '#last-name', value: 'Megan Fletcher', type: 'text', field: 'Tenant’s name' },
  { target: '#dob-day', value: '1998-04-06', type: 'date', field: 'Date of birth' },
  { target: '#dob-month', value: '1998-04-06', type: 'date', field: 'Date of birth' },
  { target: '#dob-year', value: '1998-04-06', type: 'date', field: 'Date of birth' },
  { target: '#nino', value: 'QQ 12 34 56 C', type: 'nino', field: 'NI number' },
  { target: '#landlord', value: 'Harbour Homes Ltd', type: 'text', field: 'Landlord' },
  { target: '#tenancy-start', value: '2025-08-14', type: 'date', field: 'Tenancy start' },
  { target: '#rent', value: '813.05', type: 'money', field: 'Monthly rent' },
];
const PAGE_2 = [
  { target: '#work-ft', value: 'Employed (full-time)', type: 'text', field: 'Employment status' },
  { target: '#employer', value: 'Gullwing Hotels', type: 'text', field: 'Current employer' },
  { target: '#weekly-pay', value: '581.05', type: 'money', field: 'Weekly income' },
  { target: '#benefit-uc', value: 'Yes, since 8 Feb 2025', type: 'text', field: 'Universal Credit' },
  { target: '#proof', value: 'payslip.pdf', type: 'text', field: 'Proof' },
];

test('page 1: each box takes the case’s value in the shape it asks for, and the form accepts them', async () => {
  const f = form();
  const shaped = await f.ask({ type: 'powerloader:shapeFill', plan: { items: PAGE_1 } });
  assert.deepEqual(Object.fromEntries(Object.entries(shaped).map(([k, v]) => [k, v.value ?? v.refuse])), {
    '#first-name': 'Megan', '#last-name': 'Fletcher', '#dob-day': '06', '#dob-month': '04', '#dob-year': '1998',
    '#nino': 'QQ 12 34 56 C', '#landlord': 'Harbour Homes Ltd', '#tenancy-start': '14/08/2025',
    '#rent': 'This box takes whole pounds, and the value has pence',
  });
  assert.equal(shaped['#first-name'].note, 'the first name from Megan Fletcher');
  assert.equal(shaped['#dob-day'].note, 'the day from 1998-04-06');
  assert.equal(shaped['#tenancy-start'].note, '2025-08-14 written as DD/MM/YYYY, as its hint says');
  // Filled with exactly what the plan showed (put); the rent, which has pence, is never rounded: the person's.
  const report = await f.fill(PAGE_1.map((i) => ({ ...i, ...(shaped[i.target].value ? { put: shaped[i.target].value } : {}) })));
  assert.deepEqual(report.failed, [{ target: '#rent', label: 'Monthly rent', reason: 'Fill it yourself: this box takes whole pounds, and the value has pence' }]);
  assert.equal(report.filled.length, 8);
  assert.equal(f.$('#rent').value, '');
  f.$('#rent').value = '813';
  // The controlled NI number box kept it (set as the browser sets a typed value), and the landlord was chosen from
  // the combobox's own suggestions.
  assert.equal(f.$('#nino').value, 'QQ 12 34 56 C');
  assert.equal(f.$('#landlord-id').value, 'harbour-homes-ltd');
  f.$('#next').click();
  assert.deepEqual([...f.doc.querySelectorAll('#error-summary li')].map((l) => l.textContent), []);
  assert.ok(f.$('#work-ft'), 'Continue drew page 2');
});

test('page 2: a radio by its words, boxes that appear only after it, a yes said with more, and the file left to the person', async () => {
  const f = form(`${URL_1}?page=2`);
  // Page 1's boxes aren't on this page: said so, not failed.
  // Each with the value the plan shows (put): for the boxes not on the page yet, the case's value as it is.
  const shaped = await f.ask({ type: 'powerloader:shapeFill', plan: { items: PAGE_2 } });
  assert.deepEqual(shaped['#benefit-uc'], { value: 'Yes', note: 'a yes: Yes, since 8 Feb 2025' });
  assert.equal(shaped['#employer'], undefined, 'not on the page when the plan is made');
  const report = await f.fill([...PAGE_2, PAGE_1[0]].map((i) => ({ ...i, put: shaped[i.target]?.value ?? i.value })));
  assert.deepEqual(report.notHere, [{ target: '#first-name' }]);
  assert.deepEqual(report.failed, [
    { target: '#proof', label: 'Proof of income (optional)', reason: 'A file: attach it yourself' },
    { target: '#weekly-pay', label: 'Weekly take-home pay', reason: 'Fill it yourself: this box takes whole pounds, and the value has pence' },
  ].sort((a, b) => report.failed.findIndex((x) => x.target === a.target) - report.failed.findIndex((x) => x.target === b.target)));
  assert.equal(f.$('#work-ft').checked, true);
  assert.equal(f.$('#employer').value, 'Gullwing Hotels', 'filled once it appeared, after the work answer: it needs no reshaping');
  assert.equal(f.$('#weekly-pay').value, '');
  assert.equal(f.$('#benefit-uc').checked, true);
  assert.equal(f.$('#declare').checked, false, 'the declaration is the person’s');
  const desc = await f.ask({ type: 'powerloader:describeForm', targets: ['#proof', '#first-name', '#employer'] });
  assert.deepEqual(desc.files, ['Proof of income (optional)']);
  assert.deepEqual(desc.present, ['#proof', '#employer']);
});

test('a box a script sets without the browser’s own setter is put back by the form, and a fill that doesn’t stick fails', async () => {
  const f = form();
  const box = f.$('#nino');
  box.value = 'QQ123456C';
  box.dispatchEvent(new f.w.Event('input', { bubbles: true }));
  assert.equal(box.value, '', 'the demo behaves as React does');
  // A box whose page empties it again whatever is set: the fill says so rather than reporting it filled.
  f.$('#first-name').addEventListener('input', (e) => { e.target.value = ''; });
  const report = await f.fill([{ target: '#first-name', value: 'Megan', type: 'text', field: 'First name' }]);
  assert.deepEqual(report.failed.map((x) => x.reason), ['The form didn’t keep the value']);
});

test('what the form says is wrong fails the box, in its words; values a box can’t take are refused', async () => {
  const f = form();
  // A box whose pattern doesn't take the value is the person's, before anything is put in it.
  const patterned = await f.fill([{ target: '#rent', value: '813.05' }]);
  assert.deepEqual(patterned.failed.map((x) => x.reason), ['Fill it yourself: the box’s pattern doesn’t take this value']);
  // Without its pattern, money not known as money (no type) goes in as it is, and the form's own check refuses the
  // pence.
  f.$('#rent').removeAttribute('pattern');
  const report = await f.fill([{ target: '#rent', value: '813.05' }]);
  assert.deepEqual(report.failed, [{ target: '#rent', label: 'Monthly rent', reason: 'The form says: Enter whole pounds only, like 650, without a £ sign or pence' }]);
  const shaped = await f.ask({ type: 'powerloader:shapeFill', plan: { items: [
    { target: '#first-name', value: 'Mary Ann Smith', type: 'text', field: 'Client name' },
    { target: '#first-name', value: 'Megan', type: 'text', field: 'First name' },
    { target: '#dob-year', value: '1998-04-06', type: 'text', field: 'Notes' },
  ] } });
  assert.deepEqual(shaped['#first-name'], { value: 'Megan' }, 'a first name field goes in as it is (the last item for the box wins)');
  assert.deepEqual(shaped['#dob-year'], { refuse: 'Too long for the box (it takes 4 characters)' });
  const three = await f.ask({ type: 'powerloader:shapeFill', plan: { items: [{ target: '#last-name', value: 'Mary Ann Smith', type: 'text', field: 'Client name' }] } });
  assert.deepEqual(three['#last-name'], { refuse: 'The name is 3 words: which are the last name isn’t clear' });
  // A box that would take another shape than the plan showed (it wasn't on the page then): left, never filled unseen.
  const unseen = await f.fill([{ target: '#tenancy-start', value: '2025-08-14', type: 'date', field: 'Tenancy start', put: '2025-08-14' }]);
  assert.deepEqual(unseen.failed.map((x) => x.reason), ['This box takes the value written another way than the plan showed: choose Fill again on this page to see it first']);
  assert.equal(f.$('#tenancy-start').value, '');
});

test('a combobox with no suggestion that is the value fails, and nothing else is clicked', async () => {
  const f = form();
  let clicks = 0;
  f.doc.addEventListener('click', (e) => { if (e.target.getAttribute('role') !== 'option') clicks++; }, true);
  const report = await f.fill([{ target: '#landlord', value: 'Harbour', type: 'text', field: 'Landlord' }]);
  assert.deepEqual(report.failed.map((x) => x.reason), ['None of its suggestions is exactly this value: choose it from the list yourself'], 'two start Harbour: never guessed');
  assert.equal(f.$('#landlord-id').value, '');
  assert.equal(clicks, 0);
});

test('a form of two pages filled on each is one record; a value its box can’t take is left empty', () => {
  const rows = (targets) => targets.map((t) => ({ target: t, label: t, key: t.slice(1), value: 'v', display: 'v', clips: [], status: 'fill', here: true }));
  const plan = { profile: { id: 'fill/cts', version: 'v1' }, rows: rows(['#a', '#b']), unmatched: [], files: [] };
  const first = fillRecord(plan, { filled: [{ target: '#a' }], failed: [], notHere: [{ target: '#b' }] });
  assert.deepEqual(first.report.notHere, [{ label: '#b' }]);
  const second = fillRecord(plan, { filled: [{ target: '#b', put: 'w', note: 'written as the box asks' }], failed: [], notHere: [{ target: '#a' }] }, undefined, first);
  assert.deepEqual(second.items.map((i) => i.box), ['#a', '#b']);
  assert.deepEqual(second.report.filled.map((x) => x.display), ['v', 'w (written as the box asks)']);
  assert.deepEqual(second.report.notHere, []);
  const shaped = shapeRows({ ...plan, rows: rows(['#a', '#b']) }, { '#a': { refuse: 'The name is 3 words' }, '#b': { value: 'w', note: 'n' } });
  assert.equal(shaped.rows[0].status, 'yourself');
  assert.equal(shaped.rows[0].reason, 'The name is 3 words');
  assert.equal(shaped.rows[1].put, 'w');
  // Each item goes to the page with the value the plan shows; the person's boxes are listed as theirs.
  assert.deepEqual(approvedItems(shaped).map((i) => [i.target, i.put]), [['#b', 'w']]);
  assert.deepEqual(fillRecord(shaped, { filled: [], failed: [], notHere: [] }).report.skipped, [{ label: '#a', reason: 'Fill it yourself: the name is 3 words' }]);
});
