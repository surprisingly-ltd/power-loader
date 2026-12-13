// What the in-page agent (lib/agent.js) puts in a box when a form asks for a value in a shape of its own, and what it
// leaves to the person. The rule: a value is shaped only when the box says plainly how; when it doesn't, the box is
// left empty with the reason, never filled with a guess. Each case here was a wrong value filled silently once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { agentOnDom } from './helpers/agent.js';
import { exportPlaywright } from '../../extension/lib/playwright-export.js';

const URL = 'http://localhost/x';
function page(html) {
  const a = agentOnDom(new JSDOM(`<!doctype html><body><form>${html}</form></body>`, { url: URL, runScripts: 'outside-only' }));
  let submitted = 0;
  const navs = [];
  a.doc.addEventListener('submit', (e) => { submitted++; e.preventDefault(); }, true);
  a.doc.addEventListener('click', (e) => { const l = e.target.closest('a[href]'); if (l) { navs.push(l.getAttribute('href')); e.preventDefault(); } }, true);
  return { ...a, $: (s) => a.doc.querySelector(s), pressed: () => ({ submitted, navs }) };
}
const shapeOf = async (html, value, type, field, key) => (await page(html).ask({ type: 'powerloader:shapeFill', plan: { items: [{ target: '#x', value, type, field, key }] } }))['#x'];
const fillOne = (p, item) => p.ask({ type: 'powerloader:fill', url: URL, plan: { items: [{ target: '#x', ...item }] } });

// [what, box, value, type, case field, what it becomes: { value, note? } or { refuse }]
const CASES = [
  // Dates: a format only when the box says it; date parts only from a label of just Day, Month or Year.
  ['a date box that shows YYYY-MM-DD', '<label for=x>Date</label><input id=x placeholder="YYYY-MM-DD">', '2026-04-06', 'date', 'Start date', { value: '2026-04-06' }],
  ['a US example date', '<label for=x>Date of birth</label><input id=x aria-describedby=h><span id=h>For example, 12/31/1980</span>', '2026-04-06', 'date', 'DOB', { value: '04/06/2026', note: '2026-04-06 written as MM/DD/YYYY, as its example date shows' }],
  ['a UK example date', '<label for=x>Date of birth</label><input id=x aria-describedby=h><span id=h>For example, 31/12/1980</span>', '2026-04-06', 'date', 'DOB', { value: '06/04/2026', note: '2026-04-06 written as DD/MM/YYYY, as its example date shows' }],
  ['an example date that reads both ways', '<label for=x>Date</label><input id=x placeholder="01/02/1980">', '2026-04-06', 'date', 'Start', { value: '2026-04-06' }],
  ['a date box that says nothing (as the case holds it)', '<label for=x>Start date</label><input id=x>', '2026-04-06', 'date', 'Start', { value: '2026-04-06' }],
  ['DD/MM/YY in 8 characters', '<label for=x>Start</label><input id=x placeholder="DD/MM/YY" maxlength=8>', '2026-04-06', 'date', 'Start', { value: '06/04/26', note: '2026-04-06 written as DD/MM/YY, as its hint says' }],
  ['a tax-year box is not a date’s year', '<label for=x>Tax year starting</label><input id=x name="tax-year">', '2026-04-06', 'date', 'Tax year start', { value: '2026-04-06' }],
  ['a Days box named _dd is not a date’s day', '<label for=x>Days</label><input id=x name="notice_dd">', '2026-04-06', 'date', 'Notice', { value: '2026-04-06' }],
  ['a Day box', '<label for=x>Day *</label><input id=x>', '2026-04-06', 'date', 'DOB', { value: '06', note: 'the day from 2026-04-06' }],
  ['a birth date’s month by autocomplete', '<label for=x>MM</label><input id=x autocomplete="bday-month">', '2026-04-06', 'date', 'DOB', { value: '04', note: 'the month from 2026-04-06' }],
  ['a pattern that takes one format only', '<label for=x>Start</label><input id=x pattern="[0-9]{4}/[0-9]{2}/[0-9]{2}|[0-9]{2}-[0-9]{2}-[0-9]{4}">', '2026-04-06', 'date', 'Start', { value: '06-04-2026', note: '2026-04-06 written as DD-MM-YYYY, the only way its pattern takes' }],
  ['a pattern that takes DD/MM and MM/DD alike', '<label for=x>Start</label><input id=x pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}">', '2026-04-06', 'date', 'Start', { refuse: 'The box’s pattern doesn’t take this value' }],
  // Money: never rounded; whole pounds only when the box says so.
  ['round to the nearest penny', '<label for=x>Rent</label><input id=x placeholder="Round to the nearest penny">', '650.50', 'money', 'Rent', { value: '650.50' }],
  ['rounded to 2 decimal places', '<label for=x>Rent</label><input id=x aria-describedby=h><span id=h>Amounts are rounded to 2 decimal places</span>', '650.57', 'money', 'Rent', { value: '650.57' }],
  ['inputmode numeric alone', '<label for=x>Rent (£)</label><input id=x inputmode=numeric>', '650.50', 'money', 'Rent', { value: '650.50' }],
  ['whole pounds, and the value has pence', '<label for=x>Rent</label><input id=x placeholder="whole pounds">', '650.50', 'money', 'Rent', { refuse: 'This box takes whole pounds, and the value has pence' }],
  ['whole pounds, and the value has none', '<label for=x>Rent</label><input id=x aria-describedby=h><span id=h>Round to the nearest pound</span>', '650.00', 'money', 'Rent', { value: '650', note: '650.00 as whole pounds' }],
  ['a box in pence', '<label for=x>Rent in pence</label><input id=x pattern="\\d+">', '650.50', 'money', 'Rent', { refuse: 'This box takes pence' }],
  ['digits only and pounds in its label', '<label for=x>Rent (£)</label><input id=x pattern="[0-9]+">', '650.00', 'money', 'Rent', { value: '650', note: '650.00 as whole pounds' }],
  ['digits only, and the value has pence', '<label for=x>Rent</label><input id=x pattern="[0-9]+">', '650.49', 'money', 'Rent', { refuse: 'The box’s pattern doesn’t take this value' }],
  // A person's whole name, split only when it is plainly two words into a plain first or last name box.
  ['Smith, Mary into First name', '<label for=x>First name</label><input id=x>', 'Smith, Mary', 'text', 'Client name', { refuse: 'The name has a comma, so which part is which isn’t clear' }],
  ['one word into First name', '<label for=x>First name</label><input id=x>', 'Fletcher', 'text', 'Client name', { refuse: 'The name is one word: whether it is a first or last name isn’t clear' }],
  ['one word into Last name', '<label for=x>Last name</label><input id=x>', 'Fletcher', 'text', 'Client name', { refuse: 'The name is one word: whether it is a first or last name isn’t clear' }],
  ['a title', '<label for=x>First name</label><input id=x>', 'Mrs. Smith', 'text', 'Client name', { refuse: 'The name starts with a title' }],
  ['a hyphenated last name', '<label for=x>Last name</label><input id=x>', 'Mary Smith-Jones', 'text', 'Client name', { value: 'Smith-Jones', note: 'the last name from Mary Smith-Jones' }],
  ['three words', '<label for=x>Surname</label><input id=x>', 'Mary Anne Smith', 'text', 'Client name', { refuse: 'The name is 3 words: which are the last name isn’t clear' }],
  ['First name(s)', '<label for=x>First name(s)</label><input id=x>', 'Megan Fletcher', 'text', 'Client name', { value: 'Megan', note: 'the first name from Megan Fletcher' }],
  ['First name *', '<label for=x>First name *</label><input id=x>', 'Megan Fletcher', 'text', 'Client name', { value: 'Megan', note: 'the first name from Megan Fletcher' }],
  ['Your first name, name=firstName', '<label for=x>Your first name</label><input id=x name=firstName>', 'Megan Fletcher', 'text', 'Client name', { value: 'Megan', note: 'the first name from Megan Fletcher' }],
  ['Last name:', '<label for=x>Last name:</label><input id=x>', 'Megan Fletcher', 'text', 'Client name', { value: 'Fletcher', note: 'the last name from Megan Fletcher' }],
  ['a box named lastName under another label', '<label for=x>Applicant</label><input id=x name=lastName>', 'Megan Fletcher', 'text', 'Tenant name', { value: 'Fletcher', note: 'the last name from Megan Fletcher' }],
  ['a middle name box', '<label for=x>Middle name(s)</label><input id=x>', 'Megan Fletcher', 'text', 'Client name', { refuse: 'This box takes part of a name' }],
  ['a company into First name', '<label for=x>First name</label><input id=x>', 'Harbour Homes', 'text', 'Landlord', { refuse: 'This box takes a first name, and Landlord isn’t a person’s name' }],
  ['a landlord’s name into First name', '<label for=x>First name</label><input id=x>', 'Harbour Homes', 'text', 'Landlord name', { refuse: 'This box takes a first name, and Landlord name isn’t a person’s name' }],
  ['a field that isn’t a name (“before” isn’t “forename”)', '<label for=x>Last name</label><input id=x>', 'Mary Smith', 'text', 'Contact before tenancy', { refuse: 'This box takes a last name, and Contact before tenancy isn’t a person’s name' }],
  ['a first name field into First name', '<label for=x>First name</label><input id=x>', 'Mary Ann', 'text', 'First name', { value: 'Mary Ann' }],
  // A value too long for its box: without its spaces when that is a way to write it and the box takes it.
  ['a postcode that fits', '<label for=x>Postcode</label><input id=x maxlength=7>', 'LS1 4AB', 'postcode', 'Postcode', { value: 'LS1 4AB' }],
  ['a postcode that fits without its space', '<label for=x>Postcode</label><input id=x maxlength=7>', 'SW1A 1AA', 'postcode', 'Postcode', { value: 'SW1A1AA', note: 'written without spaces, as the box takes it' }],
  ['an NI number whose box takes no spaces', '<label for=x>NI number</label><input id=x pattern="[A-Z]{2}[0-9]{6}[A-D]">', 'QQ 12 34 56 C', 'nino', 'NI number', { value: 'QQ123456C', note: 'written without spaces, as the box takes it' }],
  ['an NI number whose box asks for its spaces', '<label for=x>NI number</label><input id=x maxlength=9 pattern="[A-Z]{2} [0-9]{2} [0-9]{2} [0-9]{2} [A-D]">', 'QQ 12 34 56 C', 'nino', 'NI number', { refuse: 'Too long for the box (it takes 9 characters)' }],
  ['words too long for the box', '<label for=x>Ref</label><input id=x maxlength=4>', 'ABCDE', 'text', 'Reference', { refuse: 'Too long for the box (it takes 4 characters)' }],
  ['a surname written first in capitals', '<label for=x>First name</label><input id=x>', 'SMITH Mary', 'text', 'Client name', { refuse: 'A word of the name is in capitals, as a surname written first is: which is the first name isn’t clear' }],
  // Patterns as browsers read them: none on a number box, and one that isn't valid is ignored.
  ['a number box’s pattern', '<label for=x>Children</label><input id=x type=number pattern="[0-9]{1}">', '12', 'text', 'Children', { value: '12' }],
  ['a pattern invalid with the v flag', '<label for=x>Ref</label><input id=x pattern="[a-z-_]+">', 'ABC', 'text', 'Ref', { value: 'ABC' }],
  ['a sort code with dashes, digits only', '<label for=x>Sort code</label><input id=x pattern="[0-9]{6}">', '12-34-56', 'text', 'Sort code', { refuse: 'The box’s pattern doesn’t take this value' }],
  ['a phone written +44, a box for 0…', '<label for=x>Phone</label><input id=x type=tel pattern="0[0-9]{10}">', '+44 7700 900123', 'phone', 'Phone', { refuse: 'The box’s pattern doesn’t take this value' }],
  ['an NI number, a pattern of either case', '<label for=x>NI</label><input id=x pattern="[A-Za-z]{2}[0-9]{6}[A-Da-d]">', 'QQ 12 34 56 C', 'nino', 'NI number', { value: 'QQ123456C', note: 'written without spaces, as the box takes it' }],
  // Drop-downs: the choice it will get is the value the plan shows; a start of its words only when one choice has it.
  ['a drop-down choice by the start of its words', '<label for=x>Status</label><select id=x><option value="">Choose</option><option value=pt>Employed (part-time)</option></select>', 'Employed', 'choice', 'Employment status', { value: 'Employed (part-time)', note: 'the choice “Employed (part-time)” for Employed' }],
  ['a drop-down choice by its value', '<label for=x>Status</label><select id=x><option value=pt>Employed (part-time)</option></select>', 'pt', 'choice', 'Employment status', { value: 'Employed (part-time)', note: 'the choice “Employed (part-time)” for pt' }],
  ['two drop-down choices start with it', '<label for=x>Status</label><select id=x><option>Employed (part-time)</option><option>Employed (full-time)</option></select>', 'Employed', 'choice', 'Employment status', { refuse: 'More than one of its choices starts with this value' }],
  ['no drop-down choice is it', '<label for=x>Status</label><select id=x><option>Retired</option></select>', 'Employed full time since 2020', 'choice', 'Employment status', { refuse: 'None of its choices is this value' }],
  // Yes or no: plain, or a yes since a date; any other words after it are the person's.
  ['a yes since a date', '<label><input type=checkbox id=x> Gets Universal Credit</label>', 'Yes, since 8 Feb 2025', 'text', 'UC', { value: 'Yes', note: 'a yes: Yes, since 8 Feb 2025' }],
  ['a yes from a month', '<label><input type=checkbox id=x> Gets Universal Credit</label>', 'Yes (from March 2024)', 'text', 'UC', { value: 'Yes', note: 'a yes: Yes (from March 2024)' }],
  ['a yes until a date', '<label><input type=checkbox id=x> Currently receives Universal Credit</label>', 'Yes, until March 2024', 'text', 'UC', { refuse: 'The value says more than yes or no' }],
  ['a yes that ended', '<label><input type=checkbox id=x> Currently receives UC</label>', 'Yes - ended 2024', 'text', 'UC', { refuse: 'The value says more than yes or no' }],
  ['a yes, but', '<label><input type=checkbox id=x> Works</label>', 'Yes, but not this month', 'text', 'Works', { refuse: 'The value says more than yes or no' }],
  ['a no since a date', '<label><input type=checkbox id=x> Works</label>', 'No, since 2024', 'text', 'Works', { refuse: 'The value says more than yes or no' }],
];

for (const [what, html, value, type, field, want] of CASES) {
  test(`shaping: ${what}`, async () => {
    assert.deepEqual(await shapeOf(html, value, type, field), want);
  });
}

test('a yes with other words ticks nothing and chooses no radio; a plain yes or a yes since a date does', async () => {
  const box = '<label><input type=checkbox id=x> Gets UC</label>';
  for (const v of ['Yes, until March 2024', 'Yes - ended 2024', 'Yes, no longer']) {
    const p = page(box);
    const r = await fillOne(p, { value: v, type: 'text', field: 'UC' });
    assert.deepEqual(r.failed.map((x) => x.reason), ['Fill it yourself: the value says more than yes or no'], v);
    assert.equal(p.$('#x').checked, false);
  }
  const p = page(box);
  assert.equal((await fillOne(p, { value: 'Yes, since 8 Feb 2025', type: 'text', field: 'UC', put: 'Yes' })).filled.length, 1);
  assert.equal(p.$('#x').checked, true);
  const radios = '<label><input type=radio name=uc id=x value=y> Yes</label><label><input type=radio name=uc id=n value=n> No</label>';
  const r1 = page(radios);
  assert.equal((await fillOne(r1, { value: 'Yes, since 8 Feb 2025', type: 'text', field: 'UC' })).filled.length, 1);
  assert.equal(r1.$('#x').checked, true);
  const r2 = page(radios);
  assert.equal((await fillOne(r2, { value: 'No (ended 2024)', type: 'text', field: 'UC' })).failed.length, 1);
  assert.equal(r2.$('#x').checked || r2.$('#n').checked, false);
});

const combo = (list) => `<label for=x>Landlord</label><input id=x role=combobox aria-controls=l>${list}`;
test('a combobox: only a plain option of its own list whose words are exactly the value is chosen; nothing else is pressed', async () => {
  const cases = [
    ['an option that is a submit button', combo('<div id=l role=listbox><button type=submit role=option>Harbour Homes Ltd</button></div>'), 'Its suggestion is a link or button, not a plain choice: choose it from the list yourself'],
    ['an option that is a link', combo('<ul id=l role=listbox><li><a role=option href="/delete?id=1">Harbour Homes Ltd</a></li></ul>'), 'Its suggestion is a link or button, not a plain choice: choose it from the list yourself'],
    ['an option inside a link', combo('<ul id=l role=listbox><a href="/go"><li role=option>Harbour Homes Ltd</li></a></ul>'), 'Its suggestion is a link or button, not a plain choice: choose it from the list yourself'],
    ['an option with its own onclick', combo('<ul id=l role=listbox><li role=option onclick="x()">Harbour Homes Ltd</li></ul>'), 'Its suggestion is a link or button, not a plain choice: choose it from the list yourself'],
    ['only a longer option', combo('<ul id=l role=listbox><li role=option>Harbour Homes Ltd (closed)</li></ul>'), 'None of its suggestions is exactly this value: choose it from the list yourself'],
    ['two options of the same words', combo('<ul id=l role=listbox><li role=option>Harbour Homes Ltd</li><li role=option>Harbour Homes Ltd</li></ul>'), 'More than one of its suggestions is this value: choose it from the list yourself'],
    ['options outside a listbox', combo('<div id=l><li role=option>Harbour Homes Ltd</li></div>'), 'It shows no list to choose from, so the box may not keep it as filled: check it'],
    ['an empty listbox', combo('<ul id=l role=listbox></ul>'), 'It offered no suggestions: choose it from the list yourself'],
  ];
  for (const [what, html, reason] of cases) {
    const p = page(html);
    const r = await fillOne(p, { value: 'Harbour Homes Ltd', type: 'text', field: 'Landlord' });
    assert.deepEqual(r.failed.map((x) => x.reason), [reason], what);
    assert.deepEqual(p.pressed(), { submitted: 0, navs: [] }, what);
  }
});

test('a combobox’s list is waited on until it changes after typing, and the option chosen is said', async () => {
  const p = page(combo('<ul id=l role=listbox><li role=option>Old Lane Lettings</li></ul>'));
  let chosen = null;
  // The site's list: the last search's suggestions until its answer comes, 300 ms after typing.
  p.$('#x').addEventListener('input', () => setTimeout(() => { p.$('#l').innerHTML = '<li role=option>HARBOUR  Homes Ltd</li><li role=option>Harbour Homes Ltd (closed)</li>'; }, 300));
  p.$('#l').addEventListener('click', (e) => { chosen = e.target.textContent; });
  const r = await fillOne(p, { value: 'Harbour Homes Ltd', type: 'text', field: 'Landlord' });
  assert.deepEqual(r.failed, []);
  assert.equal(chosen, 'HARBOUR  Homes Ltd');
  assert.equal(r.filled[0].note, 'chose “HARBOUR Homes Ltd” from its list');
});

test('a drop-down gets exactly the choice the plan showed', async () => {
  const p = page('<label for=x>Status</label><select id=x><option value="">Choose</option><option value=pt>Employed (part-time)</option></select>');
  const r = await fillOne(p, { value: 'Employed', type: 'choice', field: 'Employment status', put: 'Employed (part-time)' });
  assert.equal(r.filled.length, 1);
  assert.equal(p.$('#x').value, 'pt');
  const q = page('<label for=x>Status</label><select id=x><option value="">Choose</option><option value=pt>Employed (part-time)</option></select>');
  assert.equal((await fillOne(q, { value: 'Employed', type: 'choice', field: 'Employment status', put: 'Employed' })).failed.length, 1, 'never a choice the plan didn’t show');
  assert.equal(q.$('#x').value, '');
});

test('a box the form writes its own way is said, never called filled as it is', async () => {
  const p = page('<label for=x>Rent</label><input id=x>');
  p.$('#x').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, ''); });
  const r = await fillOne(p, { value: '813.05', type: 'money', field: 'Rent' });
  assert.deepEqual(r.filled, []);
  assert.deepEqual(r.failed.map((x) => x.reason), ['The form changed it to “81305”: check it']);
});

test('a box marked invalid before it was filled isn’t failed for that mark; one marked after is', async () => {
  const before = page('<label for=x>Ref</label><input id=x aria-invalid=true>');
  assert.equal((await fillOne(before, { value: 'AB12', type: 'text', field: 'Ref' })).filled.length, 1);
  const after = page('<label for=x>Ref</label><input id=x>');
  after.$('#x').addEventListener('change', (e) => e.target.setAttribute('aria-invalid', 'true'));
  assert.deepEqual((await fillOne(after, { value: 'AB12', type: 'text', field: 'Ref' })).failed.map((x) => x.reason), ['The form says: The form says this value is wrong']);
});

test('the plan’s values are worked out only on the page it was made for', async () => {
  const p = page('<label for=x>Ref</label><input id=x>');
  await assert.rejects(p.ask({ type: 'powerloader:shapeFill', documentId: 'another', plan: { items: [{ target: '#x', value: 'a' }] } }), /page changed/);
  await assert.rejects(p.ask({ type: 'powerloader:shapeFill', url: 'http://localhost/y', plan: { items: [{ target: '#x', value: 'a' }] } }), /page changed/);
});

test('the Playwright export says its values go in as the case holds them, unlike Power Loader in the browser', () => {
  const files = exportPlaywright({ name: 'F', files: { 'steps.json': { steps: [] } } }, { engineSource: '' });
  assert.match(files['powerloader.ts'], /never writes a\s+\* value the way its box asks/);
});
