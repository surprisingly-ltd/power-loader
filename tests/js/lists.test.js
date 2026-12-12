// Lists in one case (docs/plans/lists.md): a value marked `each` (procedure 2, flow 2) holds a row for each item (each
// person in a household). Rounds add rows, a clip for each item adds its row, the caseworker adds, changes and removes
// rows; totals and counts are worked out from them; a form's table is filled a row each; an email line is written
// once a row. And files without `each` read exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { MAX_ROWS, ITEM, addRow, clipIntoRows, closeRows, eachLine, isList, itemOf, itemPlural, itemWords, listsOf, removeRow, rowsOf, setRowValue, typeIntoRow } from '../../extension/lib/lists.js';
import { MAX_ROUNDS, caseVars, emailErrors, emailFor, goBack, templateErrors, whenErrors } from '../../extension/lib/journey.js';
import { addClip, newCase, caseText, fieldState, fillStale, formProgress, removeClip } from '../../extension/lib/case.js';
import { deriveErrors, deriveText, workOut } from '../../extension/lib/logic.js';
import { buildFillPlan, fillTargets, rowTarget } from '../../extension/lib/fill.js';
import { SCHEMA, judgeFillTest, newFillDraft, picksOf, probeTarget, editPicks } from '../../extension/lib/drafts.js';
import { applyFormAnswer, compileFlow, everyRow, exportFlow, formBoxes, flowSchemaFor, FLOW_SCHEMA, FLOW_SCHEMA_2, importFlow, newFlow, validateFlow } from '../../extension/lib/flows.js';
import { validateLibraryProfile } from '../../extension/lib/library.js';
import { SCHEMA as PROCEDURE_1, SCHEMA_2 as PROCEDURE_2, deriveWords, draftFromProcedure, procedureSchemaFor, readProcedure, validateProcedure } from '../../extension/lib/procedures.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { writeSteps } from '../../extension/lib/assistant/tools.js';
import { procedureGraph } from '../../extension/lib/visualise.js';
import { agentOn } from './helpers/agent.js';
import { knownValues } from '../../extension/lib/privacy-detect.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const HARDSHIP = JSON.parse(read('demo/library/procedures/northshire-handbook/hardship-fund.json'));
const LISTS = JSON.parse(read('fixtures/procedures/valid/lists.json'));

const FIELDS = {
  householdSize: { label: 'People in household', type: 'number' },
  memberName: { label: 'Name', each: 'householdMember' },
  memberIncome: { label: 'Weekly income', type: 'money', each: 'householdMember' },
  memberDob: { label: 'Date of birth', type: 'date', each: 'householdMember' },
  householdIncome: { label: 'Household weekly income', type: 'money', derive: { sum: ['memberIncome'] } },
  membersNoted: { label: 'People noted', type: 'number', derive: { count: 'memberName' } },
  highest: { label: 'Highest income', type: 'money', derive: { max: 'memberIncome' } },
  eldest: { label: 'Eldest born', type: 'date', derive: { min: 'memberDob' } },
};
const LIB = {
  fields: FIELDS, fill: [],
  forms: { apply: { id: 'apply', version: '1', name: 'Apply', fields: Object.keys(FIELDS).map((key) => ({ key })) } },
  profiles: [{ id: 'member', match: [], fields: { memberName: {}, memberIncome: {}, memberDob: {} } }, { id: 'case', match: [], fields: { householdSize: {} } }],
  steps: [
    { id: 'cm', role: 'input', name: 'Case', profileId: 'case' },
    { id: 'person', role: 'input', name: 'Person', profileId: 'member' },
    { id: 'more', role: 'guide', name: 'Anyone else?', back: { to: 'person' } },
  ],
};
const blank = () => newCase(LIB, ['apply'], { now: '2026-12-12T10:00:00.000Z' });
let n = 0;
const clip = (values, { profile = 'member', source = `u${++n}` } = {}) => ({ id: `k${n}`, source, name: `Person page ${n}`, kind: 'page', url: `http://localhost/${source}`, profile: { id: profile }, values, capturedAt: '2026-12-12T10:00:00.000Z' });
const people = (c) => rowsOf(c, 'householdMember').map((r) => r.values);

// ------------------------------------------------------------------ lib/lists.js

test('a list’s field, its item and its words; the most rows a list holds is one a round', () => {
  assert.equal(MAX_ROWS, MAX_ROUNDS + 1, 'the first round and every round a step can go back');
  assert.ok(isList(FIELDS.memberName) && !isList(FIELDS.householdSize) && !isList({ each: 'a b' }));
  assert.ok(ITEM.test('householdMember') && !ITEM.test('household member') && !ITEM.test('1st'));
  assert.equal(itemOf(LIB, 'memberIncome'), 'householdMember');
  assert.equal(itemOf(LIB, 'householdIncome'), null);
  assert.deepEqual(listsOf(FIELDS), { householdMember: ['memberName', 'memberIncome', 'memberDob'] });
  assert.equal(itemWords('householdMember'), 'household member');
  assert.equal(itemPlural('householdMember'), 'household members');
  assert.equal(itemPlural('child'), 'childs', 'plain rules, no dictionary');
  assert.equal(itemPlural('property'), 'properties');
});

test('rows added, changed and removed manually; a list holds at most MAX_ROWS', () => {
  const c = blank();
  const a = addRow(c, LIB, 'householdMember', { memberName: 'Gemma Jackson', memberIncome: '603.14', householdSize: '3', memberDob: '' });
  assert.deepEqual(a.values, { memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'only the item’s values, and none empty');
  assert.deepEqual(a.from, { memberName: 'typed', memberIncome: 'typed' });
  const b = addRow(c, LIB, 'householdMember', { memberName: 'Amelia Quinn' });
  setRowValue(c, LIB, 'householdMember', b.id, 'memberIncome', '0');
  setRowValue(c, LIB, 'householdMember', a.id, 'memberIncome', '');
  assert.deepEqual(people(c), [{ memberName: 'Gemma Jackson' }, { memberName: 'Amelia Quinn', memberIncome: '0' }]);
  assert.throws(() => setRowValue(c, LIB, 'householdMember', a.id, 'householdSize', '3'), /isn’t one of the household member’s values/);
  assert.throws(() => setRowValue(c, LIB, 'householdMember', 'row-99', 'memberName', 'x'), /no longer in the case/);
  removeRow(c, 'householdMember', a.id);
  assert.deepEqual(people(c), [{ memberName: 'Amelia Quinn', memberIncome: '0' }]);
  const ids = new Set([b.id]);
  for (let i = 1; i < MAX_ROWS; i++) ids.add(addRow(c, LIB, 'householdMember', { memberName: `P${i}` }).id);
  assert.equal(ids.size, MAX_ROWS, 'a row’s id is never reused');
  assert.throws(() => addRow(c, LIB, 'householdMember', { memberName: 'One more' }), /at most 11 household members/);
});

test('a list field’s state: a row each, its value checked as its type; not a settled value', () => {
  const c = blank();
  assert.equal(fieldState(c, LIB, 'memberIncome').status, 'missing');
  addRow(c, LIB, 'householdMember', { memberName: 'Gemma', memberIncome: '£603.14' });
  addRow(c, LIB, 'householdMember', { memberName: 'Amelia', memberIncome: 'lots' });
  addRow(c, LIB, 'householdMember', { memberName: 'Arthur' });
  const st = fieldState(c, LIB, 'memberIncome');
  assert.equal(st.status, 'list');
  assert.equal(st.list, 'householdMember');
  assert.deepEqual(st.rows.map((r) => [r.value, r.valid, r.normalised ?? r.error ?? null]), [['£603.14', true, '603.14'], ['lots', false, st.rows[1].error], [null, true, null]]);
  assert.equal(st.valid, false, 'one row needs fixing');
  assert.equal(st.value, undefined, 'a list has no one value');
  assert.match(caseText(c, LIB), /Weekly income: 1\. £603\.14; 2\. lots \[NEEDS FIXING\]; 3\. \(missing\)/);
  assert.match(caseText(c, LIB), /Household weekly income: \(missing\)/, 'no total while a row’s income isn’t money');
});

test('a clip adds its item’s row; a second page of the same person fills the open row; the next person’s makes a new one', () => {
  const c = blank();
  const s1 = addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }));
  assert.ok(s1.added.includes('memberName'));
  // Another page of Gemma's: her date of birth, which her row hasn't, so it goes in her row.
  addClip(c, LIB, clip({ memberDob: '1983-07-19' }));
  assert.deepEqual(people(c), [{ memberName: 'Gemma Jackson', memberIncome: '603.14', memberDob: '1983-07-19' }]);
  // The next person's page gives a name the open row has from another page: a new row.
  const amelia = clip({ memberName: 'Amelia Quinn', memberIncome: '0' });
  addClip(c, LIB, amelia);
  assert.equal(people(c).length, 2);
  // The same page clipped again (its values changed) changes its own row, not a new one.
  addClip(c, LIB, { ...amelia, values: { memberName: 'Amelia Quinn', memberIncome: '12.50' } });
  assert.deepEqual(people(c)[1], { memberName: 'Amelia Quinn', memberIncome: '12.50' });
  // A clip removed takes its values with it, and a row with none left.
  removeClip(c, LIB, c.clips.find((x) => x.values.memberName === 'Amelia Quinn').id);
  assert.deepEqual(people(c), [{ memberName: 'Gemma Jackson', memberIncome: '603.14', memberDob: '1983-07-19' }]);
});

test('a full list: the clip adds no row and says so', () => {
  const c = blank();
  for (let i = 0; i < MAX_ROWS; i++) addRow(c, LIB, 'householdMember', { memberName: `P${i}` });
  closeRows(c, ['householdMember']);
  assert.deepEqual(clipIntoRows(c, LIB, { id: 'x', values: { memberName: 'One more' } }).full, ['householdMember']);
  const s = addClip(c, LIB, clip({ memberName: 'One more' }));
  assert.deepEqual(s.full, ['householdMember']);
  assert.equal(rowsOf(c, 'householdMember').length, MAX_ROWS);
});

test('going back for the next person closes the row: the next round’s clip is a new row, even of the same values', () => {
  const c = blank();
  addClip(c, LIB, clip({ householdSize: '2' }, { profile: 'case' }));
  addClip(c, LIB, clip({ memberName: 'Sam Lee', memberIncome: '100' }));
  c.steps = { cm: { done: true }, person: { done: true } };
  goBack(c, LIB, 'more', '2026-12-12T10:00:00.000Z');
  assert.equal(c.lists.householdMember.open, null);
  assert.deepEqual(people(c), [{ memberName: 'Sam Lee', memberIncome: '100' }], 'the round’s rows stay');
  // Twins with the same income, from their own page: the next round's clip doesn't replace the first.
  addClip(c, LIB, clip({ memberName: 'Jo Lee', memberIncome: '100' }));
  assert.equal(people(c).length, 2);
  assert.equal(String(fieldState(c, LIB, 'membersNoted').value), '2');
  assert.equal(fieldState(c, LIB, 'householdSize').value, '2', 'a value no round reads is kept');
});

test('typed for a step done manually: into this round’s row, or the next', () => {
  const c = blank();
  typeIntoRow(c, LIB, 'memberName', 'Gemma');
  typeIntoRow(c, LIB, 'memberIncome', '603.14');
  typeIntoRow(c, LIB, 'memberName', 'Amelia');
  assert.deepEqual(people(c), [{ memberName: 'Gemma', memberIncome: '603.14' }, { memberName: 'Amelia' }]);
  closeRows(c, ['householdMember']);
  typeIntoRow(c, LIB, 'memberIncome', '0');
  assert.equal(people(c).length, 3);
  assert.throws(() => typeIntoRow(c, LIB, 'householdSize', '3'), /isn’t a list’s value/);
});

// ------------------------------------------------------------------ worked out from a list

test('a sum, a count, the least and the most of a list, worked out and said', () => {
  const c = blank();
  for (const [name, inc, dob] of [['Gemma', '603.14', '1983-07-19'], ['Amelia', '0', '2009-02-01'], ['Arthur', '', '1950-01-01']]) addRow(c, LIB, 'householdMember', { memberName: name, memberIncome: inc, memberDob: dob });
  // A person whose income isn't noted yet: no total, never one that leaves them out.
  assert.equal(fieldState(c, LIB, 'householdIncome').status, 'missing');
  assert.equal(fieldState(c, LIB, 'highest').status, 'missing');
  setRowValue(c, LIB, 'householdMember', rowsOf(c, 'householdMember')[2].id, 'memberIncome', '0');
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '603.14');
  assert.equal(fieldState(c, LIB, 'householdIncome').status, 'worked');
  assert.equal(String(fieldState(c, LIB, 'membersNoted').value), '3');
  assert.equal(fieldState(c, LIB, 'highest').value, '603.14');
  assert.equal(fieldState(c, LIB, 'eldest').value, '1950-01-01');
  addRow(c, LIB, 'householdMember', { memberName: 'Zed', memberIncome: '50.00' });
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '653.14');
  assert.equal(String(fieldState(c, LIB, 'membersNoted').value), '4');
  // No rows: nothing to count.
  assert.equal(fieldState(blank(), LIB, 'membersNoted').status, 'missing');
  const label = (k) => FIELDS[k].label;
  assert.match(deriveText({ count: 'memberName' }, FIELDS, label), /Name/);
  assert.match(deriveText({ max: 'memberIncome' }, FIELDS, label), /Weekly income/);
  assert.equal(workOut({ type: 'number', derive: { count: 'memberName' } }, (k) => (k === 'memberName' ? fieldState(c, LIB, k) : null), () => null, '2026-12-12')?.value, '4');
  // A decision on the total: £700 limit.
  assert.deepEqual(whenErrors({ field: 'householdIncome', is: 'below', value: 700 }, FIELDS), []);
});

test('the checks: a list field is never worked out, compared or put in an address; only a sum, count, min or max reads one', () => {
  const errs = (fields) => deriveErrors(fields, whenErrors);
  assert.deepEqual(errs(FIELDS), []);
  assert.ok(errs({ ...FIELDS, memberName: { ...FIELDS.memberName, derive: { today: true } } }).length, 'a list field worked out');
  assert.ok(errs({ ...FIELDS, x: { type: 'number', derive: { age: 'memberDob' } } }).length, 'an age of a list');
  assert.ok(errs({ ...FIELDS, x: { type: 'number', derive: { count: 'householdSize' } } }).length, 'a count of a value that isn’t a list');
  assert.ok(whenErrors({ field: 'memberIncome', is: 'below', value: 700 }, FIELDS).length, 'a comparison on a list');
  assert.ok(whenErrors({ field: 'memberName', is: 'equals', value: 'Sam' }, FIELDS).length, 'equals on a list');
  assert.deepEqual(whenErrors({ field: 'memberName', is: 'present' }, FIELDS), [], 'present is whether a row has it');
  assert.ok(templateErrors('http://localhost/p/{memberName}', FIELDS).length, 'a list in an address');
  assert.ok(emailErrors({ to: '', subject: 'For {memberName}', body: '' }, FIELDS).length, 'a list in a subject');
  assert.deepEqual(emailErrors({ to: '', subject: 'Household', body: '- {memberName}' }, FIELDS), [], 'in the body');
});

// ------------------------------------------------------------------ emails

test('an email’s line with a list in it is written once a row; a row without its value is missing', () => {
  const c = blank();
  c.ref = 'HSG/1';
  addRow(c, LIB, 'householdMember', { memberName: 'Gemma Jackson', memberIncome: '603.14' });
  addRow(c, LIB, 'householdMember', { memberName: 'Amelia Quinn', memberIncome: '0' });
  const email = { to: 'grants@example.org', subject: 'Household {ref}', body: 'Household:\n- {memberName}: {memberIncome} a week\nTotal: {householdIncome}' };
  const e = emailFor(email, caseVars(c, LIB, { text: true, lists: true }));
  assert.equal(e.body, 'Household:\n- Gemma Jackson: £603.14 a week\n- Amelia Quinn: £0.00 a week\nTotal: £603.14');
  assert.deepEqual(e.missing, []);
  assert.match(e.mailto, /^mailto:grants@example\.org\?subject=Household%20HSG%2F1&body=/);
  // Without lists (any other caller), a list is no value: never one row's in place of all.
  assert.equal(caseVars(c, LIB).memberName, undefined);
  addRow(c, LIB, 'householdMember', { memberName: 'Arthur Jackson' });
  assert.deepEqual(emailFor(email, caseVars(c, LIB, { text: true, lists: true })).missing, ['memberIncome', 'householdIncome'], 'Arthur’s income, and so the total');
  assert.deepEqual(emailFor(email, caseVars(blank(), LIB, { text: true, lists: true })).missing, ['ref', 'memberName', 'memberIncome', 'householdIncome']);
  assert.deepEqual(eachLine('a {x}\nb', { x: ['1', '2'] }, (t, v) => ({ text: t.replace('{x}', v.x), missing: [] })), { text: 'a 1\na 2\nb', missing: [] });
});

// ------------------------------------------------------------------ fills

const ROWS = "page.locator('#members > tbody > tr')";
const PROFILE = {
  schema: SCHEMA, id: 'fill/apply', version: 'v1',
  fields: [{ target: "page.getByLabel('People in household')", value: 'CaseData.householdSize' }],
  lists: [{ source: 'CaseData.householdMember', rows: ROWS, fields: [{ target: 'row.getByLabel(/^Person \\d+: name$/)', value: '.memberName' }, { target: 'row.getByLabel(/^Person \\d+: weekly income \\(£\\)$/)', value: '.memberIncome', round: 'pounds' }] }],
};
const twoPeople = () => {
  const c = blank();
  c.manual.householdSize = '2';
  addRow(c, LIB, 'householdMember', { memberName: 'Gemma Jackson', memberIncome: '603.14' });
  addRow(c, LIB, 'householdMember', { memberName: 'Amelia Quinn', memberIncome: '0' });
  return c;
};

test('a form’s table is filled a row each, the case’s rows in order, each box’s rule kept', () => {
  const c = twoPeople();
  const t0 = rowTarget(ROWS, 'row.getByLabel(/^Person \\d+: name$/)', 0);
  assert.equal(t0, "page.locator('#members > tbody > tr').nth(0).getByLabel(/^Person \\d+: name$/)");
  assert.deepEqual(fillTargets(c, LIB, PROFILE).length, 1 + 2 * 2);
  const plan = buildFillPlan(c, LIB, 'apply', PROFILE);
  const rows = plan.rows.filter((r) => r.row);
  assert.deepEqual(rows.map((r) => [r.key, r.status, r.put ?? r.value]), [['memberName', 'fill', 'Gemma Jackson'], ['memberIncome', 'fill', '603'], ['memberName', 'fill', 'Amelia Quinn'], ['memberIncome', 'fill', '0']]);
  assert.equal(rows[0].label, 'Name (household member 1)', 'without the page’s label, the field’s and the row’s number');
  assert.deepEqual(rows[2].row, { item: 'householdMember', id: rowsOf(c, 'householdMember')[1].id });
  assert.equal(rows[2].target, "page.locator('#members > tbody > tr').nth(1).getByLabel(/^Person \\d+: name$/)");
  // The form has fewer rows than the case: every row is the caseworker's, never some people and not others.
  const fewer = buildFillPlan(c, LIB, 'apply', PROFILE, [], {}, { present: [PROFILE.fields[0].target, rows[0].target, rows[1].target] });
  assert.ok(fewer.plan === undefined && fewer.rows.filter((r) => r.row).every((r) => r.status === 'yourself' && /fewer rows than the case’s 2 household members/.test(r.reason)));
  assert.equal(fewer.rows[0].status, 'fill', 'the other boxes are filled');
  // A plain item mapping a list's field: the caseworker's, as one box can't take every row.
  const plain = buildFillPlan(c, LIB, 'apply', { ...PROFILE, lists: [], fields: [{ target: "page.getByLabel('Name')", value: 'CaseData.memberName' }] });
  assert.equal(plain.rows[0].status, 'yourself');
  // A row changed after the fill makes the form stale.
  c.filled = { apply: { at: 't', items: plan.rows.filter((r) => r.status === 'fill').map((r) => ({ target: r.target, key: r.key, value: r.value, ...(r.row ? { row: r.row } : {}) })) } };
  assert.equal(fillStale(c, LIB, 'apply'), null);
  setRowValue(c, LIB, 'householdMember', rowsOf(c, 'householdMember')[1].id, 'memberIncome', '20');
  assert.deepEqual(fillStale(c, LIB, 'apply'), { reason: 'changed', keys: ['memberIncome'] });
  removeRow(c, 'householdMember', rowsOf(c, 'householdMember')[0].id);
  assert.ok(fillStale(c, LIB, 'apply').keys.includes('memberName'), 'a row gone is a change too');
});

test('a template’s list is checked against the library’s fields: its item, its values, one rule a box', () => {
  const ok = validateLibraryProfile(structuredClone(PROFILE), { fields: FIELDS });
  assert.deepEqual(ok.errors || ok, ok.errors ? [] : ok);
  const errorsOf = (p) => { const r = validateLibraryProfile(p, { fields: FIELDS }); return Array.isArray(r) ? r : r.errors; };
  assert.ok(errorsOf({ ...PROFILE, lists: [{ ...PROFILE.lists[0], source: 'CaseData.pet' }] }).length, 'an item no field has');
  assert.ok(errorsOf({ ...PROFILE, lists: [{ ...PROFILE.lists[0], fields: [{ target: 'row.getByLabel(/x/)', value: '.householdSize' }] }] }).length, 'a value that isn’t the item’s');
  assert.ok(errorsOf({ ...PROFILE, fields: [{ target: "page.getByLabel('Name')", value: 'CaseData.memberName' }] }).length, 'a list’s field as one box');
});

test('the demo’s hardship form: the first row’s box is the box in every row, and the agent fills each row', async () => {
  const a = agentOn('hardship/apply-NC-3101.html', { scripts: true });
  const d = await a.ask({ type: 'powerloader:describeForm', schema: SCHEMA, pageBoxes: true });
  const list = formBoxes(d);
  const first = list.find((b) => /^Person 1: weekly income/.test(b.label || ''));
  assert.ok(first?.rows, 'a box in a table row knows its table');
  const every = everyRow(first, list);
  assert.equal(every, 'row.getByLabel(/^Person \\d+: weekly income \\(£\\)$/)');
  assert.equal(everyRow({ ...first, rowCount: 6 }, list), null, 'not one box in each row: not every row');
  assert.equal(everyRow({ ...first, label: 'Weekly income' }, list), null, 'no number in its label');
  // Filled a row each.
  const c = twoPeople();
  const profile = { ...PROFILE, lists: [{ source: 'CaseData.householdMember', rows: first.rows, fields: [{ target: everyRow(list.find((b) => /^Person 1: name/.test(b.label || '')), list), value: '.memberName' }, { target: every, value: '.memberIncome' }] }] };
  const desc = await a.ask({ type: 'powerloader:describeForm', schema: SCHEMA, targets: fillTargets(c, LIB, profile) });
  const plan = buildFillPlan(c, LIB, 'apply', profile, desc.controls, desc.resolved, { present: desc.present });
  const items = plan.rows.filter((r) => r.row && r.status === 'fill');
  assert.equal(items.length, 4);
  const report = await a.ask({ type: 'powerloader:fill', url: a.w.location.href, plan: { schema: SCHEMA, items: items.map((r) => ({ target: r.target, value: r.value, type: r.type, field: r.field, key: r.key, put: String(r.value) })) } });
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  const inputs = [...a.doc.querySelectorAll('#members input')];
  const byLabel = (l) => inputs.find((i) => a.doc.querySelector(`label[for="${i.id}"]`)?.textContent.trim() === l || i.getAttribute('aria-label') === l)?.value;
  assert.equal(byLabel('Person 1: name'), 'Gemma Jackson');
  assert.equal(byLabel('Person 2: name'), 'Amelia Quinn');
  assert.equal(byLabel('Person 3: name'), '', 'a row the case hasn’t is left');
});

test('a template’s list picks: read, rebuilt, probed on the first row', () => {
  const d = newFillDraft({ id: 'apply' }, 'http://localhost/apply');
  d.profile.schema = SCHEMA;
  editPicks(d, (ps) => ps.push({ box: 'row.getByLabel(/^Person \\d+: name$/)', key: 'memberName', list: ROWS, each: 'householdMember' }, { box: "page.getByLabel('People in household')", key: 'householdSize' }));
  assert.deepEqual(d.profile.lists, [{ source: 'CaseData.householdMember', rows: ROWS, fields: [{ target: 'row.getByLabel(/^Person \\d+: name$/)', value: '.memberName' }] }]);
  assert.deepEqual(d.profile.fields, [{ target: "page.getByLabel('People in household')", value: 'CaseData.householdSize' }]);
  delete d.picks;
  const picks = picksOf(d);
  assert.deepEqual(picks.find((p) => p.list), { box: 'row.getByLabel(/^Person \\d+: name$/)', key: 'memberName', list: ROWS, each: 'householdMember' });
  assert.equal(probeTarget(picks.find((p) => p.list)), `${ROWS}.first().getByLabel(/^Person \\d+: name$/)`);
  assert.equal(probeTarget(picks.find((p) => !p.list)), "page.getByLabel('People in household')");
  editPicks(d, (ps) => ps.splice(0, ps.length, ps.find((p) => !p.list)));
  assert.equal(d.profile.lists, undefined, 'no list, no lists key');
  assert.equal(typeof judgeFillTest, 'function');
});

// ------------------------------------------------------------------ procedures and flows

test('procedure 2: a value with each, and a count, least or most of it; version 1 reads as before', () => {
  assert.deepEqual(validateProcedure(structuredClone(LISTS)), { errors: [], warnings: [] });
  assert.equal(procedureSchemaFor(LISTS), PROCEDURE_2);
  const noEach = structuredClone(LISTS);
  for (const v of noEach.values) { delete v.each; delete v.derive; }
  assert.equal(procedureSchemaFor({ ...noEach, steps: noEach.steps.map((s) => (s.kind === 'decide' ? { ...s, answers: s.answers.map(({ when, ...a }) => a) } : s)) }), PROCEDURE_1, 'without them, the lowest version');
  // A version 1 file with each: a key that version doesn't use, ignored, as before.
  const v1 = { schema: PROCEDURE_1, id: 'p', name: 'P', steps: [{ id: 's1', kind: 'read', text: 'Read each person', reads: ['memberName'] }], values: [{ id: 'memberName', name: 'Name', each: 'householdMember' }] };
  const r = readProcedure(JSON.stringify(v1));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, ['Value memberName has a key this version doesn\'t use, "each": it is ignored', 'Version 1 can’t hold a value’s each: make the schema "powerloader-procedure/2" (read by Power Loader after 1.5.1)']);
  assert.equal(draftFromProcedure(r.doc, {}).flow.fields.memberName.each, undefined, 'drafted as version 1 reads it: one value, as before');
  assert.equal(deriveWords({ count: 'memberName' }, (id) => id), 'how many memberName');
});

test('drafted, a value with each is a flow 2 field with each; the hardship demo’s total and count are worked out from its rows', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at: '2026-12-12T00:00:00.000Z' });
  assert.equal(flow.fields.memberName.each, 'householdMember');
  assert.equal(flow.fields.memberIncome.each, 'householdMember');
  assert.deepEqual(flow.fields.householdIncome.derive, { sum: ['memberIncome'] });
  assert.deepEqual(flow.fields.membersNoted.derive, { count: 'memberName' });
  assert.equal(flowSchemaFor(flow), FLOW_SCHEMA_2);
  assert.equal(flowSchemaFor({ ...flow, fields: { a: { label: 'A' } }, pages: [{ id: 'p1', role: 'input' }, { id: 'p2', role: 'output' }] }), FLOW_SCHEMA);
  assert.deepEqual(validateFlow(flow).filter((i) => i.severity === 'error' && /list|each/.test(`${i.code} ${i.message}`)), []);
  // Exported and imported: each kept.
  const back = importFlow(exportFlow(flow));
  assert.equal((back.flow || back).fields.memberName.each, 'householdMember');
  // A case of it: three people, the total and the count, and "anyone else?" worked out from them.
  const { files } = compileFlow(flow);
  const lib = { fields: files['fields.json'].fields, steps: files['steps.json'].steps, forms: {}, profiles: [] };
  const c = blank();
  c.manual.householdSize = '3';
  addRow(c, lib, 'householdMember', { memberName: 'Gemma Jackson', memberIncome: '603.14' });
  addRow(c, lib, 'householdMember', { memberName: 'Amelia Quinn', memberIncome: '0' });
  const anyone = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === 'h18');
  assert.equal(fieldState(c, lib, anyone).value, 'Yes', 'two noted of three');
  addRow(c, lib, 'householdMember', { memberName: 'Arthur Jackson', memberIncome: '0' });
  assert.equal(fieldState(c, lib, anyone).value, 'No');
  assert.equal(fieldState(c, lib, 'householdIncome').value, '603.14');
  const limit = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === 'h19');
  assert.equal(fieldState(c, lib, limit).value, 'Under £700');
  assert.ok(formProgress, 'a form counts a list as had once a row has it');
});

test('a flow’s form: the AI’s box for a list’s value is mapped in every row, or left when it can’t be', () => {
  const flow = newFlow({ name: 'Apply' });
  flow.fields = { memberName: { label: 'Name', each: 'householdMember' }, householdSize: { label: 'People', type: 'number' } };
  flow.pages = [{ id: 'p1', role: 'output', name: 'Apply', draft: newFillDraft({ id: 'apply' }, 'http://localhost/apply') }];
  flow.pages[0].draft.profile.schema = SCHEMA;
  const rows = ROWS;
  const boxes = [1, 2, 3].map((i) => ({ selector: `${rows}.nth(${i - 1}).getByLabel('Person ${i}: name')`, label: `Person ${i}: name`, rows, rowCount: 3 }))
    .concat({ selector: "page.getByLabel('People in household')", label: 'People in household' });
  const out = applyFormAnswer(flow, 'p1', { fields: [{ box: boxes[0].selector, key: 'memberName', label: 'Name' }, { box: boxes[3].selector, key: 'householdSize', label: 'People' }] }, boxes);
  assert.equal(out.mapped, 2);
  assert.deepEqual(flow.pages[0].draft.profile.lists, [{ source: 'CaseData.householdMember', rows, fields: [{ target: 'row.getByLabel(/^Person \\d+: name$/)', value: '.memberName' }] }]);
  // A table whose rows the label can't tell apart: the caseworker's.
  const flat = boxes.map((b) => ({ ...b, label: b.label.replace(/\d/, '') }));
  const left = applyFormAnswer(flow, 'p1', { fields: [{ box: flat[0].selector, key: 'memberName', label: 'Name' }] }, flat);
  assert.deepEqual(left.left.map((x) => x.box), [flat[0].selector]);
});

// ------------------------------------------------------------------ the assistant and Visualise

test('the assistant’s procedure.md says a round adds a row; Visualise says so on the edge back', () => {
  const text = procedureText(LISTS);
  assert.match(text, /- memberName: Name of a person in the household, one for each household member \(a list: a row each\)/);
  assert.match(text, /each time, a case adds a row of .*memberName.*\(one for each household member\): a list, kept whole/);
  assert.match(text, /membersNoted: People noted so far \(number\), worked out: /);
  const g = procedureGraph(LISTS);
  const back = g.edges.find((e) => e.back);
  assert.equal(back.rows, 'household member');
  assert.equal(procedureGraph(HARDSHIP).edges.filter((e) => e.rows).length, 1, 'the people round only, not the wait’s');
});

// ------------------------------------------------------------------ privacy

test('a list’s rows reach the AI only as other values do: known to the boundary, typed or clipped, this round or an earlier one', () => {
  const lib = { ...LIB, fields: { ...FIELDS, memberName: { ...FIELDS.memberName, privacy: 'person_name' } } };
  const c = blank();
  addClip(c, lib, clip({ householdSize: '2' }, { profile: 'case' }));
  addClip(c, lib, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }));
  c.steps = { cm: { done: true }, person: { done: true } };
  goBack(c, lib, 'more', '2026-12-12T10:00:00.000Z');
  typeIntoRow(c, lib, 'memberName', 'Amelia Quinn');
  const known = knownValues(c, lib).map((x) => x.text);
  assert.ok(known.includes('Gemma Jackson'), 'clipped in a round gone back over');
  assert.ok(known.includes('Amelia Quinn'), 'typed into a row');
  // What the assistant and a flow's files carry: the procedure's words and keys, never a row.
  const { flow } = draftFromProcedure(HARDSHIP, { at: '2026-12-12T00:00:00.000Z' });
  const sent = JSON.stringify([exportFlow(flow), procedureText(HARDSHIP), validateFlow(flow)]);
  assert.doesNotMatch(sent, /Gemma Jackson|Amelia Quinn|603\.14/);
});

test('write_steps: the assistant writes a value with each and a count of it; the flow is drafted with a list', () => {
  const flow = newFlow({ name: 'Household' });
  flow.pages = [];
  const said = writeSteps(flow, {
    systems: [{ id: 'cm', name: 'Case Manager' }],
    values: [
      { id: 'householdSize', name: 'People in household', type: 'number' },
      { id: 'memberName', name: 'Name', each: 'householdMember' },
      { id: 'membersNoted', name: 'People noted', type: 'number', derive: { count: 'memberName' } },
    ],
    steps: [
      { id: 's1', kind: 'read', system: 'cm', text: 'Read the people in the household', reads: ['householdSize'] },
      { id: 's2', kind: 'read', system: 'cm', text: 'Open the next person and read their name', reads: ['memberName'] },
      { id: 's3', kind: 'decide', text: 'Anyone else?', answers: [{ answer: 'Yes', when: { value: 'membersNoted', below: 'householdSize' }, back: 's2' }, { answer: 'No' }] },
    ],
  });
  assert.match(said, /^The steps are written/);
  assert.equal(flow.fields.memberName.each, 'householdMember');
  assert.equal(procedureSchemaFor(flow.procedure.doc), PROCEDURE_2);
  // A decision on the list itself is refused, with what to do instead.
  const bad = newFlow({ name: 'Household' });
  bad.pages = [];
  assert.throws(() => writeSteps(bad, {
    values: [{ id: 'memberIncome', name: 'Income', type: 'money', each: 'householdMember' }],
    steps: [{ id: 's1', kind: 'read', text: 'Read the income', reads: ['memberIncome'] }, { id: 's2', kind: 'decide', text: 'Under £700?', answers: [{ answer: 'Yes', when: { value: 'memberIncome', below: 700 } }, { answer: 'No' }] }],
  }), /decide on a value worked out from it/);
});
