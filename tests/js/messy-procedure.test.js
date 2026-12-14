// A messy written procedure (demo/library/procedures/northshire-handbook/tenancy-sustainment.json, converted from
// fixtures/procedures/demo/tenancy-sustainment.txt): what the procedure checks warn about (validateProcedure()'s
// warnings for what written procedures often get wrong) and what the flow builder warns about in the flow drafted
// from it (validateFlow()'s gathered-later).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure, readProcedure, validateProcedure } from '../../extension/lib/procedures.js';
import { applyFormAnswer, importFlow, keysOf, newFlow, validateFlow } from '../../extension/lib/flows.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { Refusal, wordlessEmail, writeEmail, writeSteps } from '../../extension/lib/assistant/tools.js';
import { changesOf, pageFile, pagePath } from '../../extension/lib/assistant/flowfiles.js';
import { OPERATIONS } from '../../extension/lib/assistant/tools.js';
import { setEmail } from '../../extension/lib/flows.js';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const MESSY = JSON.parse(read('demo/library/procedures/northshire-handbook/tenancy-sustainment.json'));
const demoFields = JSON.parse(read('demo/library/fields.json')).fields;
const warningsOf = (doc) => { const { errors, warnings } = validateProcedure(doc); assert.deepEqual(errors, []); return warnings; };
// A small procedure: its values and steps.
const bp = (values, steps, extra = {}) => ({ schema: 'powerloader-procedure/1', id: 'p', name: 'P', systems: [{ id: 'cm', name: 'Case Manager' }], values, steps, ...extra });
const v = (id, name, type) => ({ id, name, ...(type ? { type } : {}) });

test('the messy demo procedure: each thing a hurried conversion leaves is a warning in plain words', () => {
  assert.deepEqual(warningsOf(MESSY), [
    'Step s5 uses tenancyRef and arrears before any step reads them (step s7, later): put the steps in the order they are done',
    'Step s12 reads like work away from the computer (“a PDF”): as a fill step it waits for a page on a system, so make it other if no system has a page for it',
    'Step s13 reads like work away from the computer (“post the client a copy”): as a fill step it waits for a page on a system, so make it other if no system has a page for it',
    'Values nino (“NI number”) and niNumber (“National Insurance no.”) look like the same value: make them one if they are',
  ]);
});

test('a value filled, checked or put in an email before any step reads it or writes it down', () => {
  const values = [v('rent', 'Rent', 'money'), v('reason', 'Reason')];
  const fill = { id: 's1', kind: 'fill', text: 'Fill in the form', fills: ['rent', 'reason'] };
  const readRent = { id: 's2', kind: 'read', system: 'cm', text: 'Read the rent', reads: ['rent'] };
  const noteReason = { id: 's3', kind: 'note', text: 'Write down why', notes: 'reason' };
  assert.deepEqual(warningsOf(bp(values, [fill, readRent, noteReason])), ['Step s1 uses rent and reason before any step reads them (step s2 and s3, later): put the steps in the order they are done']);
  assert.deepEqual(warningsOf(bp(values, [readRent, noteReason, fill])), [], 'in order: nothing to say');
  // A value no step reads or writes down is typed by the caseworker: not out of order.
  assert.deepEqual(warningsOf(bp(values, [fill, { ...readRent, id: 's0' }].reverse())), []);
  const check = { id: 's1', kind: 'check', text: 'Rent under £900', check: { value: 'rent', below: 900 } };
  assert.deepEqual(warningsOf(bp(values.slice(0, 1), [check, readRent])), ['Step s1 uses rent before any step reads it (step s2, later): put the steps in the order they are done']);
  const email = { id: 's1', kind: 'email', text: 'Email the team', email: { subject: 'Rent {rent}', body: 'Case {ref}' } };
  assert.deepEqual(warningsOf(bp(values.slice(0, 1), [email, readRent])), ['Step s1 uses rent before any step reads it (step s2, later): put the steps in the order they are done']);
  // Read on one answer and used after the decision: read first in reading order, so not out of order.
  const decide = { id: 's1', kind: 'decide', text: 'Rent known?', answers: [{ answer: 'Yes', steps: [{ ...readRent, id: 's2' }] }, { answer: 'No', steps: [] }] };
  assert.deepEqual(warningsOf(bp(values.slice(0, 1), [decide, { ...check, id: 's3' }])), []);
});

test('an email naming a {value} the procedure doesn’t have; {ref} is the case reference', () => {
  const email = { id: 's1', kind: 'email', text: 'Email the team', email: { to: 'the team', subject: 'Case {ref}: {balance}', body: '{balance} owed by {tenant}' } };
  assert.deepEqual(warningsOf(bp([], [email])), ['Step s1’s email has {balance}, {tenant}, which aren’t of the procedure’s values: it is sent as it is']);
  assert.deepEqual(warningsOf(bp([], [{ ...email, email: { subject: 'Case {ref}' } }])), []);
});

test('two values that are one under different names', () => {
  const read = (ids) => [{ id: 's1', kind: 'read', system: 'cm', text: 'Read them', reads: ids }];
  const same = [[v('nino', 'NI number'), v('niNumber', 'National Insurance no.')], [v('dob', 'DOB'), v('birth', 'Date of birth')],
    [v('caseRef', 'Case ref'), v('reference', 'Case reference')], [v('claimNo', 'Claim no.'), v('claimNumber', 'Claim number')]];
  // Synonyms and possessives made the same; a role word before an identifier only one person has is dropped.
  same.push(...[['Phone number', 'Telephone number'], ['Phone', 'Telephone'], ['Tel', 'Telephone number'], ['Client DOB', 'Client date of birth'], ['Postcode', 'Post code'],
    ['Email', 'E-mail'], ['Surname', 'Last name'], ['Client’s NI number', 'NI number'], ['NINO', 'NI number'], ['Ref no', 'Reference number']].map(([a, b]) => [v('a', a), v('b', b)]));
  for (const [a, b] of same) assert.deepEqual(warningsOf(bp([a, b], read([a.id, b.id]))), [`Values ${a.id} (“${a.name}”) and ${b.id} (“${b.name}”) look like the same value: make them one if they are`], `${a.name} / ${b.name}`);
  // Only near-identical names: each warning is a question for the caseworker.
  const apart = [[v('nino', 'NI number'), v('partnerNino', 'Partner’s NI number')], [v('rent', 'Rent'), v('rentNow', 'Rent now')], [v('no', 'No'), v('notes', 'Notes')],
    [v('no', 'No'), v('number', 'Number')], [v('tenantPhone', 'Tenant phone'), v('clientPhone', 'Client phone')], [v('clientName', 'Client name'), v('name', 'Name')],
    [v('clientAddress', 'Client’s address'), v('address', 'Address')], [v('clientNo', 'Client number'), v('customerNo', 'Customer number')],
    [v('ref', 'Ref'), v('refNo', 'Reference number')], [v('rent', 'Rent'), v('rentAmount', 'Rent amount')], [v('date', 'Date'), v('dob', 'DOB')]];
  for (const [a, b] of apart) assert.deepEqual(warningsOf(bp([a, b], read([a.id, b.id]))), [], `${a.name} / ${b.name}`);
});

test('a step on a system that reads like work away from the computer; a visit with no system, or other, is words already', () => {
  const at = (kind, text, more = {}) => warningsOf(bp([v('x', 'X')], [{ id: 's0', kind: 'note', text: 'Note it', notes: 'x' }, { id: 's1', kind, text, ...more }]));
  assert.match(at('fill', 'Print the form and get the client to sign it', { fills: ['x'] })[0], /^Step s1 reads like work away from the computer \(“Print the form”\): as a fill step/);
  assert.match(at('read', 'Phone the tenant and ask their rent', { system: 'cm', reads: ['x'] })[0], /^Step s1 reads like work away from the computer \(“Phone the tenant”\): as a read step/);
  assert.match(at('visit', 'Do a home visit', { system: 'cm' })[0], /\(“Do a home visit”\): as a visit step/);
  assert.deepEqual(at('visit', 'Visit the property within 10 days'), [], 'no system: drafted as words for the caseworker');
  assert.deepEqual(at('other', 'Post the client a letter'), []);
  assert.deepEqual(at('read', 'Read the phone number and the postcode', { system: 'cm', reads: ['x'] }), [], 'a phone number is not a call');
  assert.match(at('read', 'Read the rent, then ring the client to check it', { system: 'cm', reads: ['x'] })[0], /\(“ring the client”\)/);
  assert.match(at('fill', 'Send it by post', { fills: ['x'] })[0], /\(“by post”\)/);
  const away = ['Print the referral form', 'Fill in the TS1 PDF', 'Visit the client at home', 'Visit the tenant and note the risk', 'Have the client sign the consent form',
    'Ask the client to sign the declaration', 'Wait for the client to call back', 'Meet the client in person and note their income', 'Telephone the client',
    'Contact the client by phone', 'Speak to the client on the phone', 'Write to the client', 'Send a letter to the tenant'];
  for (const text of away) for (const [kind, more] of [['fill', { fills: ['x'] }], ['read', { system: 'cm', reads: ['x'] }]]) assert.match(at(kind, text, more)[0] || '', /reads like work away from the computer/, `${kind}: ${text}`);
  // Words on the computer, or a date or a record about the work: no warning, as each warning is a question.
  const fills = ['Post the payment to the rent account', 'Post the adjustment on the account', 'Fill in the visit record for the home visit', 'Record that the client signed the agreement',
    'Sign the declaration on screen', 'Print preview the form then submit it', 'Record whether the tenant was phoned back: call back requested'];
  for (const text of fills) assert.deepEqual(at('fill', text, { fills: ['x'] }), [], text);
  const reads = ['Call the API to fetch the balance', 'Read the date of the home visit', 'Open the PDF viewer and read the claim', 'Read the in person verification flag',
    'Download the statement and read the balance', 'Read the client’s preferred contact (phone the tenant / letter)'];
  for (const text of reads) assert.deepEqual(at('read', text, { system: 'cm', reads: ['x'] }), [], text);
  assert.deepEqual(at('visit', 'Visit the tenant record', { system: 'cm' }), []);
});

test('the first step that starts work days or weeks later: really a procedure of its own', () => {
  const step = (id, text) => ({ id, kind: 'other', text });
  assert.deepEqual(warningsOf(bp([], [step('s1', 'Refer them'), step('s2', 'Two weeks later, review the case'), step('s3', 'Three months after that, close it')])),
    ['Step s2 starts work later (“Two weeks later”): a case is worked one at a time, so the steps from here may be a procedure of their own'], 'said once');
  assert.deepEqual(warningsOf(bp([], [step('s1', 'Visit within 10 working days'), step('s2', 'Check the date 3 days before the hearing')])), []);
  assert.deepEqual(warningsOf(bp([], [step('s1', 'Refer them.  In 6 weeks after that, review it')])), ['Step s1 starts work later (“In 6 weeks”): a case is worked one at a time, so the steps from here may be a procedure of their own']);
  for (const text of ['Review the case six weeks later', 'Fill the form, then six weeks later review', 'After 28 days, check the account', 'Review after 6 weeks', 'In six weeks, review the arrears',
    'Check again a month later', 'Wait 14 days then check the account', 'Set a reminder to chase in 2 weeks', 'If no reply within 14 days, close the case'])
    assert.match(warningsOf(bp([], [step('s1', text)]))[0] || '', /^Step s1 starts work later/, text);
  // A wait in work done again until something holds (back to an earlier step) is how the procedure repeats.
  const loop = [step('s1', 'Remind them'), step('s2', 'Wait 14 days for them to reply'), { id: 's3', kind: 'decide', text: 'Have they paid?', answers: [{ answer: 'Yes', steps: [] }, { answer: 'No', steps: [], back: 's1' }] }];
  assert.deepEqual(warningsOf(bp([], loop)), []);
  // A date some days after something is a value, not work later.
  for (const text of ['Read the 28 days after notice served date', 'Note the date 14 days after the claim', 'Read the arrears two weeks after the due date', 'Enter the date six weeks after the start'])
    assert.deepEqual(warningsOf(bp([], [step('s1', text)])), [], text);
});

test('no warning for what written procedures get wrong on the fixtures and the other demo procedures', () => {
  const dirs = ['fixtures/procedures/valid/', 'fixtures/procedures/sources/', 'fixtures/procedures/webmail/', 'demo/library/procedures/northshire-handbook/'];
  const NEW = /uses .* before any step reads|look like the same value|reads like work away|’s email has \{|starts work later/;
  for (const dir of dirs) {
    for (const f of readdirSync(new URL(dir, root)).filter((x) => x.endsWith('.json') && x !== 'tenancy-sustainment.json')) {
      const { warnings } = readProcedure(read(dir + f));
      assert.deepEqual(warnings.filter((w) => NEW.test(w)), [], dir + f);
    }
  }
});

test('the flow builder: an email drafted before the page that reads its values says so, and its fix is moving it', () => {
  const { flow } = draftFromProcedure(MESSY, { fields: demoFields });
  const late = validateFlow(flow).filter((i) => i.code === 'gathered-later');
  assert.deepEqual(late.map((i) => [i.level, i.pageId, i.keys]), [['warn', 'p-s5', ['tenancyRef', 'arrears']]]);
  assert.match(late[0].text, /^Email the landlord .* uses Tenancy reference, Rent arrears, which only a later page gathers \(Note the arrears .*\): move it after that page$/);
  // Moved after the page that reads them, it is in order.
  flow.journey = [...flow.journey.filter((id) => id !== 'p-s5').slice(0, 4), 'p-s5', ...flow.journey.filter((id) => id !== 'p-s5').slice(4)];
  assert.ok(flow.journey.indexOf('p-s5') > flow.journey.indexOf('p-s7'));
  assert.deepEqual(validateFlow(flow).filter((i) => i.code === 'gathered-later'), []);
});

test('the flow builder: a value gathered only on another route is said to be, not to move the page after it', () => {
  const doc = { schema: 'powerloader-procedure/1', id: 'routes', name: 'Routes', systems: [{ id: 'hh', name: 'Harbour Homes' }], values: [{ id: 'arrears', name: 'Arrears', type: 'money' }],
    steps: [{ id: 's1', kind: 'decide', text: 'Did they answer the phone?', answers: [
      { answer: 'Yes', steps: [{ id: 's2', kind: 'email', text: 'Email the team', email: { to: 'the team', subject: 'Arrears', body: 'Arrears are {arrears}' } }] },
      { answer: 'No', steps: [{ id: 's3', kind: 'read', system: 'hh', text: 'Note the arrears', reads: ['arrears'] }] }] },
    { id: 's4', kind: 'fill', text: 'Fill in the form', fills: ['arrears'] }] };
  const { flow } = draftFromProcedure(doc, {});
  const late = validateFlow(flow).filter((i) => i.code === 'gathered-later');
  assert.equal(late.length, 1, JSON.stringify(late));
  assert.match(late[0].text, /uses Arrears, which only a page on another route gathers \(.*\): a case on this page’s route doesn’t have it$/);
  assert.doesNotMatch(late[0].text, /move it after/);
});

test('the flow builder: gathered-later says where each value is gathered, one on this route and one on another', () => {
  const doc = { schema: 'powerloader-procedure/1', id: 'mixed', name: 'Mixed', systems: [{ id: 'hh', name: 'Harbour Homes' }],
    values: [{ id: 'arrears', name: 'Arrears', type: 'money' }, { id: 'rent', name: 'Rent', type: 'money' }],
    steps: [{ id: 's1', kind: 'decide', text: 'Did they answer the phone?', answers: [
      { answer: 'Yes', steps: [{ id: 's2', kind: 'email', text: 'Email the team', email: { to: 'the team', subject: 'Arrears', body: 'Arrears {arrears}, rent {rent}' } }, { id: 's3', kind: 'read', system: 'hh', text: 'Note the rent', reads: ['rent'] }] },
      { answer: 'No', steps: [{ id: 's4', kind: 'read', system: 'hh', text: 'Note the arrears', reads: ['arrears'] }] }] },
    { id: 's5', kind: 'fill', text: 'Fill in the form', fills: ['arrears', 'rent'] }] };
  const { flow } = draftFromProcedure(doc, {});
  const late = validateFlow(flow).filter((i) => i.code === 'gathered-later');
  assert.equal(late.length, 1, JSON.stringify(late));
  assert.match(late[0].text, /uses Rent, which only a later page gathers \([^)]*\): move it after that page; and Arrears, which only a page on another route gathers \([^)]*\): a case on this page’s route doesn’t have it$/);
});

test('the flow builder: no gathered-later on the demo library’s flows, or on flows drafted from its other procedures', () => {
  const dir = 'demo/library/flows/';
  for (const f of readdirSync(new URL(dir, root))) {
    const flow = importFlow(JSON.parse(read(dir + f)));
    assert.deepEqual(validateFlow(flow).filter((i) => i.code === 'gathered-later'), [], f);
  }
  for (const f of readdirSync(new URL('demo/library/procedures/northshire-handbook/', root)).filter((x) => x !== 'tenancy-sustainment.json')) {
    const { flow } = draftFromProcedure(JSON.parse(read(`demo/library/procedures/northshire-handbook/${f}`)), { fields: demoFields });
    assert.deepEqual(validateFlow(flow).filter((i) => i.code === 'gathered-later'), [], f);
  }
});

test('the assistant reads the procedure’s warnings at the end of /procedure/procedure.md, to ask the person about', () => {
  const text = procedureText(MESSY);
  const at = text.indexOf('## Warnings');
  assert.ok(at > text.indexOf('## Values'), 'after the steps and values');
  for (const w of validateProcedure(MESSY).warnings) assert.ok(text.slice(at).includes(`- ${w}`), w);
  assert.doesNotMatch(procedureText(JSON.parse(read('demo/library/procedures/northshire-handbook/rent-support-review.json'))), /## Warnings/, 'none when the checks say nothing');
  // Only how the procedure is written: another library's procedure.md isn't changed by the older warnings.
  const unused = { schema: 'powerloader-procedure/1', id: 'u', name: 'U', systems: [{ id: 'cm', name: 'CM' }], values: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], steps: [{ id: 's1', kind: 'read', system: 'cm', text: 'Read A', reads: ['a'] }] };
  assert.ok(validateProcedure(unused).warnings.length > 0);
  assert.doesNotMatch(procedureText(unused), /## Warnings/);
});

test('write_steps: steps the assistant wrote out of order are written, and its result says what the checks say', () => {
  const steps = {
    systems: [{ id: 'hh', name: 'Harbour Homes' }],
    values: [{ id: 'arrears', name: 'Arrears', type: 'money' }],
    steps: [
      { id: 's1', kind: 'email', text: 'Email the income team', email: { to: 'the income team', body: 'Arrears are {arrears}' } },
      { id: 's2', kind: 'read', system: 'hh', text: 'Note the arrears', reads: ['arrears'] },
    ],
  };
  const said = writeSteps(newFlow({ name: 'Arrears' }), steps);
  assert.match(said, /^The steps are written \(2 steps.*\. The checks on the steps say: Step s1 uses arrears before any step reads it \(step s2, later\): put the steps in the order they are done\. Ask the person about each, and write the steps again with what they say$/);
  assert.doesNotMatch(writeSteps(newFlow({ name: 'Arrears' }), { ...steps, steps: [steps.steps[1], steps.steps[0]] }), /The checks on the steps say/);
  // Older kinds of warning (a value no step uses) aren't the assistant's to ask about here.
  assert.doesNotMatch(writeSteps(newFlow({ name: 'Arrears' }), { ...steps, values: [...steps.values, { id: 'extra', name: 'Extra' }], steps: [steps.steps[1], steps.steps[0]] }), /The checks on the steps say|extra/);
});

test('write_steps says both what the checks say and an answer that reads like the route ends with steps still after it', () => {
  const steps = {
    systems: [{ id: 'hh', name: 'Harbour Homes' }],
    values: [{ id: 'arrears', name: 'Arrears', type: 'money' }, { id: 'advice', name: 'Advice given', type: 'longtext' }],
    steps: [
      { id: 's1', kind: 'email', text: 'Email the income team', email: { to: 'the income team', body: 'Arrears are {arrears}' } },
      { id: 's2', kind: 'read', system: 'hh', text: 'Note the arrears', reads: ['arrears'] },
      { id: 's3', kind: 'decide', text: 'Are the arrears over £500?', answers: [{ answer: 'Over £500', steps: [] }, { answer: '£500 or less', steps: [{ id: 's4', kind: 'note', notes: 'advice', text: 'Give the client advice and write down what you told them, then stop' }] }] },
      { id: 's5', kind: 'other', text: 'Send the application' },
    ],
  };
  const said = writeSteps(newFlow({ name: 'Arrears' }), steps);
  assert.match(said, /^The steps are written/);
  assert.match(said, /`s4` reads like the route ends, but `s5` still follows its answer “£500 or less”: if the route ends there, nest the steps that go on under the other answers and write the steps again\. The checks on the steps say: Step s1 uses arrears before any step reads it \(step s2, later\): put the steps in the order they are done\. Ask the person about each, and write the steps again with what they say$/);
  // The host check (E5) runs on the same steps: a site that isn't the person's is refused before anything changes;
  // once it is one of theirs, both the route's advice and the checks' words are said again.
  const withSite = { ...steps, steps: steps.steps.map((st) => (st.id === 's5' ? { ...st, text: 'Send the application at forms.example.net/apply' } : st)) };
  const flow = newFlow({ name: 'Arrears' });
  assert.throws(() => writeSteps(flow, withSite, { hosts: new Set(['localhost']) }), /The steps name forms\.example\.net\/apply, which isn’t one of the person’s sites\. .*Nothing changed$/);
  assert.equal(flow.procedure, undefined, 'nothing written');
  const ok = writeSteps(flow, withSite, { hosts: new Set(['localhost', 'forms.example.net']) });
  assert.match(ok, /`s4` reads like the route ends, but `s5` still follows/);
  assert.match(ok, /The checks on the steps say: Step s1 uses arrears before any step reads it/);
});

test('write_steps once a page is made: steps written before keep their place, so it isn’t told to write them again for that, and only what is new is said', () => {
  const steps = {
    systems: [{ id: 'hh', name: 'Harbour Homes' }],
    values: [{ id: 'arrears', name: 'Arrears', type: 'money' }, { id: 'nino', name: 'NI number' }],
    steps: [
      { id: 's1', kind: 'email', text: 'Email the income team', email: { to: 'the income team', body: 'Arrears are {arrears}' } },
      { id: 's2', kind: 'read', system: 'hh', text: 'Note the arrears and the NI number', reads: ['arrears', 'nino'] },
    ],
  };
  const flow = newFlow({ name: 'Arrears' });
  writeSteps(flow, steps);
  const inp = flow.pages.find((p) => p.role === 'input');
  inp.draft = { kind: 'extract', profile: { id: 'x', match: ['https://x.example.org/*'], fields: { arrears: '#a' } } };
  // The order only: nothing changes, and it is told whose moving a page is (no loop of writing them again).
  const reordered = writeSteps(flow, { ...steps, steps: [steps.steps[1], steps.steps[0]] });
  assert.match(reordered, /^Nothing changed: the steps are as they were \(once pages are made, steps written before keep their place: moving a page is the person’s, in the Flow builder\)$/);
  assert.deepEqual(flow.procedure.doc.steps.map((s) => s.id), ['s1', 's2']);
  // A new step, and a new value that is the NI number again: only that is said, the out-of-order email isn't again.
  const more = writeSteps(flow, { ...steps, values: [...steps.values, { id: 'niNumber', name: 'National Insurance no.' }], steps: [...steps.steps, { id: 's3', kind: 'read', system: 'hh', text: 'Note the NI number', reads: ['niNumber'] }] });
  assert.match(more, /add the new steps, `s3`.*The checks on the steps say: Values nino \(“NI number”\) and niNumber \(“National Insurance no\.”\) look like the same value: make them one if they are\. Pages are made, so steps written before keep their place: tell the person each, and that moving a page is theirs, in the Flow builder$/);
  assert.doesNotMatch(more, /Step s1 uses|write the steps again/);
});

test('a value the procedure gives no type whose library field differs: the note says the type was guessed from its name', () => {
  const { notes } = draftFromProcedure(MESSY, { fields: demoFields });
  assert.deepEqual(notes.filter((n) => n.code === 'clash').map((n) => n.text), [
    'Whether they consent (consent) looks like text by its name but is choice in the library’s fields: the library’s field is used',
    'Address (address) looks like longtext by its name but is text in the library’s fields: the library’s field is used',
    'Risk level (riskLevel) looks like text by its name but is choice in the library’s fields: the library’s field is used',
  ]);
});

test('an email the procedure gives no words: the assistant writes its subject and body, marked for the person to check', () => {
  const { flow } = draftFromProcedure(MESSY, { fields: demoFields });
  const page = (id) => flow.pages.find((p) => p.id === id);
  assert.equal(validateFlow(flow).some((i) => i.code === 'email-bad' && i.pageId === 'p-s19'), true, 'it can’t be sent as drafted');
  assert.equal(wordlessEmail(flow, page('p-s19')), true);
  assert.equal(wordlessEmail(flow, page('p-s5')), false, 's5 has the procedure’s words');
  assert.match(pageFile(flow, page('p-s19')), /^email: \{"subject":"","body":""\}$/m);
  assert.doesNotMatch(pageFile(flow, page('p-s5')), /^email:/m);
  // The page file and the procedure say whether an email has words, never what they are.
  assert.match(pageFile(flow, page('p-s5')), /^- Recipient: (set|not set).*; subject and body are written \(the procedure’s, or the person’s\): not yours to change$/m);
  assert.match(writeEmail(flow, { page: 'p-s19', subject: 'Arrears not down: {tenancyRef}', body: 'Arrears are now {arrearsNow}.' }), /written, with \{tenancyRef\}, \{arrearsNow\} filled in from each case\. The person checks it$/);
  assert.deepEqual(page('p-s19').emailBy, { subject: 'ai', body: 'ai' });
  assert.equal(validateFlow(flow).some((i) => i.code === 'email-bad'), false);
  assert.throws(() => writeEmail(flow, { page: 'p-s5', subject: 'Other words' }), (e) => e instanceof Refusal && /^`p-s5`’s words are written already, the procedure’s or the person’s: the flow sends them as written/.test(e.message));
  assert.throws(() => writeEmail(flow, { page: 'p-s19', to: 'income.team@example.org' }), Refusal, 'an address is still the person’s to type');
});

// A procedure email with no words, to the Income Team, and the client's email address read on the case.
const INCOME = { schema: 'powerloader-procedure/1', id: 'income', name: 'Income', systems: [{ id: 'cm', name: 'Case Manager' }],
  values: [{ id: 'clientEmail', name: 'Client email', type: 'email' }, { id: 'arrears', name: 'Arrears', type: 'money' }],
  steps: [{ id: 's1', kind: 'read', system: 'cm', text: 'Read the client’s email and the arrears', reads: ['clientEmail', 'arrears'] },
    { id: 's2', kind: 'email', text: 'Refer the case to the Income Team', email: { to: 'income.team@example.org' } },
    { id: 's3', kind: 'email', text: 'Tell the Income Team too' }] };
// What a write to the page's file does, run as the session runs it.
const writePage = (flow, p, change) => {
  const given = pageFile(flow, p);
  const text = given.replace(/^email: .*$/m, `email: ${JSON.stringify(change)}`);
  for (const op of changesOf(flow, pagePath(p.id), text, given)) OPERATIONS[op.name](flow, op.args);
};

test('a wordless procedure email: its recipient stays the procedure’s, by write_email and by its page’s file; one left empty can be the case’s own', () => {
  const { flow } = draftFromProcedure(INCOME, {});
  const p = flow.pages.find((x) => (x.procedure || []).includes('s2'));
  assert.equal(wordlessEmail(flow, p), true);
  assert.equal(p.email.to, 'income.team@example.org');
  assert.throws(() => writeEmail(flow, { page: p.id, to: '{clientEmail}', subject: 'S' }), (e) => e instanceof Refusal && /recipient is the procedure’s or the person’s/.test(e.message));
  assert.throws(() => writePage(flow, p, { to: '{clientEmail}', subject: 'S', body: 'B' }), (e) => e instanceof Refusal && /recipient is the procedure’s or the person’s/.test(e.message));
  assert.equal(p.email.to, 'income.team@example.org');
  writePage(flow, p, { subject: 'Referral {ref}', body: 'Arrears {arrears}' });
  assert.deepEqual([p.email.to, p.email.subject, p.email.body], ['income.team@example.org', 'Referral {ref}', 'Arrears {arrears}']);
  // An email whose step names no one: its recipient is empty, so the case's own address can go there.
  const q = flow.pages.find((x) => (x.procedure || []).includes('s3'));
  assert.equal(String(q.email?.to || ''), '');
  writeEmail(flow, { page: q.id, to: '{clientEmail}' });
  assert.equal(q.email.to, '{clientEmail}');
  assert.throws(() => writeEmail(flow, { page: q.id, to: '{clientEmail}, {clientEmail}' }), Refusal, 'set now: it stays');
});

test('a wordless procedure email the person has written words for is theirs: the assistant neither overwrites them nor reads them', () => {
  const { flow } = draftFromProcedure(INCOME, {});
  const p = flow.pages.find((x) => (x.procedure || []).includes('s2'));
  setEmail(p, { subject: 'My own subject', body: 'My own words' });
  assert.equal(p.drafted, true, 'still as drafted: so the page itself can’t say whose the words are');
  assert.equal(wordlessEmail(flow, p), false);
  assert.throws(() => writeEmail(flow, { page: p.id, subject: 'AI subject' }), (e) => e instanceof Refusal && /words are written already, the procedure’s or the person’s/.test(e.message));
  assert.equal(p.email.subject, 'My own subject');
  assert.doesNotMatch(pageFile(flow, p), /My own|^email:/m, 'the model never sees an email’s words');
  // Only the subject typed: still the person's, body included.
  const { flow: f2 } = draftFromProcedure(INCOME, {});
  const p2 = f2.pages.find((x) => (x.procedure || []).includes('s2'));
  writeEmail(f2, { page: p2.id, subject: 'Referral', body: 'Arrears {arrears}' });
  assert.match(pageFile(f2, p2), /^email: \{"subject":"Referral","body":"Arrears \{arrears\}"\}$/m, 'the assistant’s own words, shown to it');
  setEmail(p2, { subject: 'Typed by the person' });
  assert.equal(wordlessEmail(f2, p2), false);
  assert.throws(() => writeEmail(f2, { page: p2.id, body: 'More' }), Refusal);
  assert.doesNotMatch(pageFile(f2, p2), /Typed by the person|Arrears \{arrears\}/);
});

test('a form made for a procedure’s values: boxes for fields the flow hasn’t are left empty, not new fields no page gathers', () => {
  const answer = { fields: [{ box: '#first', label: 'First name', key: 'firstName' }, { box: '#title', label: 'Title', key: 'title' }, { box: '#case', label: 'Case reference', key: 'caseReference' }] };
  const boxes = [{ selector: '#first', tag: 'input' }, { selector: '#title', tag: 'input' }, { selector: '#case', tag: 'input' }];
  const made = () => {
    const { flow } = draftFromProcedure(MESSY, { fields: demoFields });
    flow.pages.find((p) => p.id === 'p-s13').draft = { kind: 'fill', profile: { schema: 'powerloader-profile/2', kind: 'fill', fields: [] }, picks: [] };
    return flow;
  };
  const only = made();
  const r = applyFormAnswer(only, 'p-s13', answer, boxes, { newFields: false });
  assert.deepEqual([r.mapped, r.added, r.left], [1, 0, [{ box: '#title', label: 'Title' }, { box: '#case', label: 'Case reference' }]]);
  assert.deepEqual(keysOf(only.pages.find((p) => p.id === 'p-s13')), ['firstName']);
  assert.equal(Object.hasOwn(only.fields, 'title') || Object.hasOwn(only.fields, 'caseReference'), false);
  // In the flow builder, the person's own ✦ request still adds a field for every box.
  const all = made();
  assert.deepEqual(applyFormAnswer(all, 'p-s13', answer, boxes), { added: 2, mapped: 3, dropped: [], left: [], kept: [] });
});

test('the procedure the assistant reads says whether each email has words, and which values they use, never the words', () => {
  const rsr = JSON.parse(read('demo/library/procedures/northshire-handbook/rent-support-review.json'));
  const text = procedureText(rsr);
  assert.match(text, /^ +its subject and body are written in the procedure, with .*Review reference \(reviewRef\).*: the flow sends them as written$/m);
  assert.doesNotMatch(text, /Rent support review for|has been submitted/, 'not the words');
  const ts = JSON.parse(read('demo/library/procedures/northshire-handbook/tenancy-sustainment.json'));
  assert.match(procedureText(ts), /^ +the procedure gives it no words: you write its subject and body with the person$/m);
});

test('the email line lists only the procedure’s values and the case reference, never another {name} in its words', () => {
  const doc = { schema: 'powerloader-procedure/1', id: 'mail', name: 'Mail', values: [{ id: 'arrears', name: 'Arrears', type: 'money' }],
    steps: [{ id: 's1', kind: 'email', text: 'Email the team.', email: { to: 'team@example.org', subject: 'Case {ref}', body: 'Arrears {arrears}. {JaneDoe}' } }] };
  const line = procedureText(doc).split('\n').find((l) => /written in the procedure/.test(l));
  assert.equal(line.trim(), 'its subject and body are written in the procedure, with the case reference, Arrears (arrears): the flow sends them as written');
});
