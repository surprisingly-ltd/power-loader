// Lists in one case, as the review of them found (docs/plans/lists.md): a page clipped again goes back into its row,
// a typed value is never replaced, a row added after a fill makes the fill stale, household names are known values to
// the AI boundary, a Resume waits for the rows noted again, and the smaller things: which row a clip went into, an
// email line of one list, the Playwright export's plain boxes, a box in each row once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { addRow, closeRows, fewerOffered, moveClipRow, rowsOf, setRowValue, usePageValue } from '../../extension/lib/lists.js';
import { emailErrors, goBack } from '../../extension/lib/journey.js';
import { addClip, newCase, fieldState, fillStale } from '../../extension/lib/case.js';
import { buildFillPlan } from '../../extension/lib/fill.js';
import { knownValues } from '../../extension/lib/privacy-detect.js';
import { prepare, review } from '../../extension/lib/ai/boundary.js';
import { effectiveSettings } from '../../extension/lib/privacy-detect.js';
import { draftFromProcedure, readProcedure } from '../../extension/lib/procedures.js';
import { compileFlow, everyRow } from '../../extension/lib/flows.js';
import { bookmarkOf, resumeSteps } from '../../extension/lib/bookmarks.js';
import { exportPlaywright } from '../../extension/lib/playwright-export.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const HARDSHIP = JSON.parse(read('demo/library/procedures/northshire-handbook/hardship-fund.json'));

const FIELDS = {
  householdSize: { label: 'People in household', type: 'number' },
  memberName: { label: 'Name', each: 'householdMember' },
  memberIncome: { label: 'Weekly income', type: 'money', each: 'householdMember' },
  householdIncome: { label: 'Household weekly income', type: 'money', derive: { sum: ['memberIncome'] } },
  membersNoted: { label: 'People noted', type: 'number', derive: { count: 'memberName' } },
};
const LIB = {
  fields: FIELDS, fill: [],
  forms: { apply: { id: 'apply', version: '1', name: 'Apply', fields: Object.keys(FIELDS).map((key) => ({ key })) } },
  profiles: [{ id: 'member', match: [], fields: { memberName: {}, memberIncome: {} } }, { id: 'income', match: [], fields: { memberIncome: {} } }, { id: 'case', match: [], fields: { householdSize: {} } }],
  steps: [
    { id: 'cm', role: 'input', name: 'Case', profileId: 'case' },
    { id: 'person', role: 'input', name: 'Person', profileId: 'member' },
    { id: 'inc', role: 'input', name: 'Income', profileId: 'income' },
    { id: 'more', role: 'guide', name: 'Anyone else?', back: { to: 'person' } },
  ],
};
const blank = () => newCase(LIB, ['apply'], { now: '2026-12-12T10:00:00.000Z' });
const clip = (values, url, profile = 'member') => ({ source: `${profile}|${url}`, name: url, kind: 'page', url, profile: { id: profile }, values, capturedAt: '2026-12-12T10:00:00.000Z' });
const people = (c) => rowsOf(c, 'householdMember').map((r) => r.values);

test('H1: a person’s page clipped again after going back goes back into their row: no second row, the count and total right', () => {
  const c = blank();
  addClip(c, LIB, clip({ householdSize: '3' }, 'http://hf/case', 'case'));
  addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  c.steps = { cm: { done: true }, person: { done: true } };
  goBack(c, LIB, 'more');
  // Round 2: the tab still on Gemma's record, clipped again (the same page, another round).
  const again = addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  assert.equal(again.rows[0].words, 'household member 1 (Gemma Jackson)', 'said: which row it went into');
  addClip(c, LIB, clip({ memberName: 'Amelia Quinn', memberIncome: '0' }, 'http://hf/person/2'));
  assert.deepEqual(people(c).map((p) => p.memberName), ['Gemma Jackson', 'Amelia Quinn']);
  assert.equal(String(fieldState(c, LIB, 'membersNoted').value), '2', 'below 3: "anyone else?" is still Yes');
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '603.14');
});

test('H1: a page that would repeat a row’s values adds no row, and says which row has them', () => {
  const c = blank();
  addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  c.steps = { person: { done: true } };
  goBack(c, LIB, 'more');
  // The same person from another address (a search result's link to her record).
  const s = addClip(c, LIB, clip({ memberName: 'gemma jackson', memberIncome: '£603.14' }, 'http://hf/person/1?from=search'));
  assert.equal(people(c).length, 1);
  assert.equal(s.rows, undefined);
  assert.deepEqual(s.same.map((x) => x.words), ['household member 1 (Gemma Jackson)']);
  assert.deepEqual(s.agreed, ['memberName', 'memberIncome']);
});

test('M2: a value typed in a row is never replaced by a page clipped again: the two are a conflict, the caseworker chooses', () => {
  const c = blank();
  addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  const id = rowsOf(c, 'householdMember')[0].id;
  setRowValue(c, LIB, 'householdMember', id, 'memberIncome', '250.00');
  const s = addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  assert.equal(people(c)[0].memberIncome, '250.00', 'the caseworker’s is kept');
  assert.deepEqual(s.conflicts, ['memberIncome']);
  const st = fieldState(c, LIB, 'memberIncome');
  assert.equal(st.conflict, true);
  assert.equal(st.rows[0].clash, '603.14');
  assert.equal(fieldState(c, LIB, 'householdIncome').status, 'missing', 'no total from a value in conflict');
  // Kept: typed again, the conflict goes.
  setRowValue(c, LIB, 'householdMember', id, 'memberIncome', '250.00');
  assert.equal(fieldState(c, LIB, 'memberIncome').conflict, undefined);
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '250.00');
  // Clipped again, and the page's chosen this time.
  addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  usePageValue(c, 'householdMember', id, 'memberIncome');
  assert.equal(people(c)[0].memberIncome, '603.14');
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '603.14');
  // The same value typed as the page has: no conflict.
  setRowValue(c, LIB, 'householdMember', id, 'memberName', 'Gemma Jackson');
  assert.deepEqual(addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1')).conflicts, []);
});

test('M2: every value of a row retyped, then its page clipped again: the same row, no duplicate', () => {
  const c = blank();
  addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  const id = rowsOf(c, 'householdMember')[0].id;
  setRowValue(c, LIB, 'householdMember', id, 'memberName', 'Gemma Jackson');
  setRowValue(c, LIB, 'householdMember', id, 'memberIncome', '250.00');
  addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/person/1'));
  assert.equal(people(c).length, 1);
  assert.equal(fieldState(c, LIB, 'memberIncome').rows[0].clash, '603.14');
});

test('M3: a person added after the form was filled makes the fill stale; so does one removed or the rows put in another order', () => {
  const c = blank();
  c.manual.householdSize = '2';
  addRow(c, LIB, 'householdMember', { memberName: 'Gemma', memberIncome: '603.14' });
  addRow(c, LIB, 'householdMember', { memberName: 'Amelia', memberIncome: '0' });
  const ROWS = "page.locator('#m > tbody > tr')";
  const P = { schema: 2, id: 'fill/apply', version: 'v1', fields: [], lists: [{ source: 'CaseData.householdMember', rows: ROWS, fields: [{ target: 'row.getByLabel(/^Person \\d+: name$/)', value: '.memberName' }, { target: 'row.getByLabel(/^Person \\d+: income$/)', value: '.memberIncome' }] }] };
  const plan = buildFillPlan(c, LIB, 'apply', P);
  c.filled = { apply: { at: 't', items: plan.rows.filter((r) => r.status === 'fill').map((r) => ({ box: r.target, key: r.key, value: r.value, row: r.row })) } };
  assert.equal(fillStale(c, LIB, 'apply'), null, 'as filled');
  addRow(c, LIB, 'householdMember', { memberName: 'Arthur', memberIncome: '120' });
  assert.deepEqual(fillStale(c, LIB, 'apply'), { reason: 'changed', keys: ['memberName', 'memberIncome'] }, 'Arthur isn’t on the form');
  c.lists.householdMember.rows.pop();
  assert.equal(fillStale(c, LIB, 'apply'), null);
  c.lists.householdMember.rows.reverse();
  assert.ok(fillStale(c, LIB, 'apply'), 'the rows in another order');
});

test('L6 (R4): a page clipped late for an earlier person says which row it went into, and moves to theirs', () => {
  const c = blank();
  addClip(c, LIB, clip({ memberName: 'Gemma' }, 'http://hf/person/1'));
  addClip(c, LIB, clip({ memberIncome: '603.14' }, 'http://hf/income/1', 'income'));
  c.steps = { person: { done: true }, inc: { done: true } };
  goBack(c, LIB, 'more');
  addClip(c, LIB, clip({ memberName: 'Amelia' }, 'http://hf/person/2'));
  c.steps = { person: { done: true } };
  goBack(c, LIB, 'more');
  addClip(c, LIB, clip({ memberName: 'Arthur' }, 'http://hf/person/3'));
  // Amelia's income page, forgotten in round 2, clipped now: it goes into the open row, Arthur's, and says so.
  const s = addClip(c, LIB, clip({ memberIncome: '45.00' }, 'http://hf/income/2', 'income'));
  assert.deepEqual(s.rows.map((x) => x.words), ['household member 3 (Arthur)']);
  const k = c.clips.find((x) => x.source === 'income|http://hf/income/2');
  const amelia = rowsOf(c, 'householdMember')[1].id;
  moveClipRow(c, LIB, 'householdMember', k.id, k.source, amelia);
  assert.deepEqual(people(c), [{ memberName: 'Gemma', memberIncome: '603.14' }, { memberName: 'Amelia', memberIncome: '45.00' }, { memberName: 'Arthur' }]);
  // Clipped again, it stays in Amelia's row.
  addClip(c, LIB, clip({ memberIncome: '45.00' }, 'http://hf/income/2', 'income'));
  assert.deepEqual(people(c)[1], { memberName: 'Amelia', memberIncome: '45.00' });
  assert.equal(people(c)[2].memberIncome, undefined);
  // A row with that value already refuses it; a row of its own takes it.
  assert.throws(() => moveClipRow(c, LIB, 'householdMember', k.id, k.source, rowsOf(c, 'householdMember')[0].id), /Household member 1 \(Gemma\) has a Weekly income already/);
  moveClipRow(c, LIB, 'householdMember', k.id, k.source, 'new');
  assert.deepEqual(people(c).map((p) => p.memberIncome), ['603.14', undefined, undefined, '45.00']);
});

test('M4: household members’ names are known values, so the AI boundary masks them; a drafted list name says it is a name', () => {
  const c = blank();
  addRow(c, LIB, 'householdMember', { memberName: 'Amelia Quinn', memberIncome: '0' });
  addRow(c, LIB, 'householdMember', { memberName: 'Arthur Jackson', memberIncome: '0' });
  const known = knownValues(c, LIB);
  assert.ok(known.some((k) => k.category === 'person_name' && k.text === 'Amelia Quinn'));
  assert.ok(known.some((k) => k.text === 'Arthur Jackson'));
  assert.ok(!known.some((k) => k.text === '0'), 'an income isn’t a name');
  const state = prepare({ purpose: 'test', parts: [{ id: 't', kind: 'text', text: 'Spoke to Amelia Quinn about the rent; Arthur Jackson was out.' }], compose: (s) => [{ role: 'user', content: s.t }] },
    { known, patterns: [], settings: effectiveSettings(), identifierTypes: {}, model: { ready: true, required: false } });
  const sent = review(state).parts[0].sent;
  assert.doesNotMatch(sent, /Amelia|Quinn|Arthur/);
  assert.match(sent, /<redacted:person_name/);
  // Drafted from the hardship procedure: the name has its privacy category.
  const { flow } = draftFromProcedure(HARDSHIP, { at: '2026-12-12T00:00:00.000Z' });
  assert.equal(flow.fields.memberName.privacy, 'person_name');
  assert.equal(flow.fields.memberIncome.privacy, undefined);
});

test('M5: Resumed after a wait, the rows are gone but their number isn’t: h18 and h19 wait until the household is noted again', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at: '2026-12-12T00:00:00.000Z' });
  const { files } = compileFlow(flow);
  const lib = { fields: files['fields.json'].fields, steps: files['steps.json'].steps, forms: {}, profiles: [] };
  const anyone = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === 'h18');
  const limit = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === 'h19');
  const c = blank();
  c.library = { flow: { id: flow.id, name: flow.name } };
  c.manual.householdSize = '3';
  for (const [memberName, memberIncome] of [['Gemma Jackson', '603.14'], ['Amelia Quinn', '0'], ['Arthur Jackson', '0']]) addRow(c, lib, 'householdMember', { memberName, memberIncome });
  assert.equal(fieldState(c, lib, anyone).value, 'No');
  const wait = lib.steps.find((s) => s.wait);
  const b = bookmarkOf(c, lib, wait, '2026-12-12', 'b-1');
  assert.deepEqual(b.lists, { householdMember: 3 }, 'a number: no name, no income');
  assert.doesNotMatch(JSON.stringify(b), /Gemma|Amelia|Arthur|603/);
  // Resumed: a case with nothing in it, the household size typed again, one person noted so far.
  const r = blank();
  resumeSteps(r, lib, b, '2026-12-26T09:00:00.000Z');
  assert.deepEqual(r.listsBefore, { householdMember: 3 });
  r.manual.householdSize = '3';
  addRow(r, lib, 'householdMember', { memberName: 'Gemma Jackson', memberIncome: '603.14' });
  assert.equal(fieldState(r, lib, 'membersNoted').status, 'missing', 'not counted from one of three');
  assert.equal(fieldState(r, lib, anyone).status, 'missing', '"Anyone else?" isn’t worked out');
  assert.equal(fieldState(r, lib, limit).status, 'missing', 'nor is "under £700"');
  // Set aside again before the others were noted: the bookmark still says 3.
  assert.deepEqual(bookmarkOf(r, lib, wait, '2026-12-26', 'b-2').lists, { householdMember: 3 });
  for (const [memberName, memberIncome] of [['Amelia Quinn', '0'], ['Arthur Jackson', '120']]) addRow(r, lib, 'householdMember', { memberName, memberIncome });
  assert.equal(fieldState(r, lib, anyone).value, 'No');
  assert.equal(fieldState(r, lib, 'householdIncome').value, '723.14');
  assert.match(fieldState(r, lib, limit).value, /^£700 or more/);
  // A bookmark of another kind of number, or of a list of none, holds nothing to wait for.
  const odd = blank();
  resumeSteps(odd, lib, { ...b, lists: { householdMember: 'three', 'bad key': 2 } });
  assert.equal(odd.listsBefore, undefined);
});

test('L7: an email line with values of two lists is refused, by the flow and by the procedure', () => {
  const fields = { ...FIELDS, petName: { label: 'Pet', each: 'pet' } };
  assert.deepEqual(emailErrors({ subject: 'Household', body: '{memberName}: {memberIncome}' }, fields), []);
  assert.deepEqual(emailErrors({ subject: 'Household', body: '{memberName} has {petName}' }, fields), ['the text has a line with values of household member and pet: put each list\'s values on lines of their own']);
  assert.deepEqual(emailErrors({ subject: 'Household', body: '{memberName}\n{petName}' }, fields), []);
  const doc = {
    schema: 'powerloader-procedure/2', id: 'two', name: 'Two lists', version: '1',
    values: [{ id: 'memberName', name: 'Name of a person', each: 'householdMember' }, { id: 'petName', name: 'Name of a pet', each: 'pet' }],
    steps: [{ id: 's1', kind: 'read', text: 'Note them.', reads: ['memberName', 'petName'] }, { id: 's2', kind: 'email', text: 'Tell the team.', email: { to: 'team@example.org', subject: 'Household', body: '{memberName} and {petName}' } }],
  };
  assert.ok(readProcedure(JSON.stringify(doc)).errors.some((e) => /s2's email has a line with values of householdMember and pet/.test(e)));
});

test('L8: the Playwright export writes a form’s plain boxes, and its rows as a test.fixme() of their own', () => {
  const pages = {
    'steps.json': { steps: [{ id: 'p1', role: 'output', name: 'Apply', formId: 'apply' }] },
    'forms/apply.json': { id: 'apply', name: 'Apply', url: 'http://localhost:8787/demo/hardship/apply.html', fill: 'fill/apply' },
    'profiles/fill/apply.json': { schema: 'powerloader-profile/2', id: 'fill/apply', version: 'v1', fields: [{ target: "page.getByLabel('Client ID')", value: 'CaseData.clientId' }], lists: [{ source: 'CaseData.householdMember', rows: "page.locator('#m > tbody > tr')", fields: [{ target: 'row.getByLabel(/^Person \\d+: name$/)', value: '.memberName' }] }] },
    'fields.json': { fields: { clientId: { label: 'Client ID' }, memberName: { label: 'Name', each: 'householdMember' } } },
  };
  const out = exportPlaywright({ name: 'Hardship', files: pages }, { engineSource: '/* engine */', convertProfile: (x) => x });
  const spec = out['flow.spec.ts'];
  assert.match(spec, /^test\("Apply", async \(\{ page \}\) => \{/m, 'the plain boxes are a test');
  assert.match(spec, /pl\.caseValue\(page, vars, data, "clientId"/);
  assert.match(spec, /test\.fixme\("Apply, its rows", async \(\) => \{\n {2}\/\/ Not exported: the rows of householdMember in its table/);
  assert.match(out['README.md'], /Apply, its rows: the rows of householdMember/);
});

test('L9: a box is in every row only when exactly one is in each row: two in one row and none in another isn’t', () => {
  const rows = "page.locator('#m > tbody > tr')";
  const box = (i, row) => ({ selector: `x${i}`, label: `Person ${i}: name`, rows, rowCount: 3, rowIndex: row });
  const good = [box(1, 0), box(2, 1), box(3, 2)];
  assert.equal(everyRow(good[0], good), 'row.getByLabel(/^Person \\d+: name$/)');
  const bad = [box(1, 0), box(2, 0), box(3, 2)];
  assert.equal(everyRow(bad[0], bad), null);
  // Boxes from before rows were told (an older description): by their number, as before.
  const old = good.map(({ rowIndex, ...b }) => b);
  assert.equal(everyRow(old[0], old), 'row.getByLabel(/^Person \\d+: name$/)');
});

test('sound: money parsed from £ and commas in a sum', () => {
  const c = blank();
  addRow(c, LIB, 'householdMember', { memberName: 'A', memberIncome: '£1,200.50' });
  addRow(c, LIB, 'householdMember', { memberName: 'B', memberIncome: '0' });
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '1200.50');
  closeRows(c, ['householdMember']);
});

// ------------------------------------------------------------------ the review's round 2

test('N1: a system showing every person at one address: the next round’s person is a new row, not the last one’s', () => {
  const c = blank();
  addClip(c, LIB, clip({ householdSize: '3' }, 'http://hf/case', 'case'));
  addClip(c, LIB, clip({ memberName: 'Gemma Jackson', memberIncome: '603.14' }, 'http://hf/member'));
  c.steps = { cm: { done: true }, person: { done: true } };
  goBack(c, LIB, 'more');
  const s = addClip(c, LIB, clip({ memberName: 'Amelia Quinn', memberIncome: '0' }, 'http://hf/member'));
  assert.deepEqual(s.rows.map((x) => x.words), ['household member 2 (Amelia Quinn)']);
  c.steps = { cm: { done: true }, person: { done: true } };
  goBack(c, LIB, 'more');
  addClip(c, LIB, clip({ memberName: 'Arthur Jackson', memberIncome: '0' }, 'http://hf/member'));
  assert.deepEqual(people(c).map((p) => p.memberName), ['Gemma Jackson', 'Amelia Quinn', 'Arthur Jackson']);
  assert.equal(String(fieldState(c, LIB, 'membersNoted').value), '3');
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '603.14');
  // The same person there again, a later round, her income changed: her row, the new income.
  c.steps = { person: { done: true } };
  goBack(c, LIB, 'more');
  addClip(c, LIB, clip({ memberName: 'Amelia Quinn', memberIncome: '12.00' }, 'http://hf/member'));
  assert.equal(people(c).length, 3);
  assert.equal(people(c)[1].memberIncome, '12.00');
  // In the same round, the page clipped again is the same clip: its row changes, as a clip clipped again does.
  addClip(c, LIB, clip({ memberName: 'Amelia Quinn', memberIncome: '13.00' }, 'http://hf/member'));
  assert.equal(people(c)[1].memberIncome, '13.00');
});

test('N2: a page of an amount alone is never a twin: the next person’s £0 income is their row, not the last £0’s', () => {
  const c = blank();
  addClip(c, LIB, clip({ memberName: 'Amelia' }, 'http://hf/person/2'));
  addClip(c, LIB, clip({ memberIncome: '0' }, 'http://hf/income/2', 'income'));
  c.steps = { person: { done: true }, inc: { done: true } };
  goBack(c, LIB, 'more');
  // Arthur's income page first this round (£0 too), then his record.
  const s = addClip(c, LIB, clip({ memberIncome: '0.00' }, 'http://hf/income/3', 'income'));
  assert.equal(s.same, undefined);
  addClip(c, LIB, clip({ memberName: 'Arthur' }, 'http://hf/person/3'));
  assert.deepEqual(people(c), [{ memberName: 'Amelia', memberIncome: '0' }, { memberIncome: '0.00', memberName: 'Arthur' }]);
  // A name and an amount, both a row's: a twin (the same person from another address).
  const t = addClip(c, LIB, clip({ memberName: 'arthur', memberIncome: '0' }, 'http://hf/person/3?via=search'));
  assert.deepEqual(t.same.map((x) => x.words), ['household member 2 (Arthur)']);
});

test('N3: after a Resume, fills and emails wait for the rows too; fewer now is said; the notice only when a step to do uses them', async () => {
  const { caseVars, emailFor } = await import('../../extension/lib/journey.js');
  const { listsShortAhead, rowsAreAll } = await import('../../extension/lib/case.js');
  const c = blank();
  for (const n of ['A', 'B', 'C']) addRow(c, LIB, 'householdMember', { memberName: n, memberIncome: '1' });
  const lib = { ...LIB, steps: [...LIB.steps, { id: 'w', role: 'guide', name: 'Wait', wait: { days: 14 } }, { id: 'tell', role: 'email', name: 'Tell', email: { to: 'x@example.org', subject: 's', body: '- {memberName}' } }] };
  const b = bookmarkOf(c, lib, lib.steps.find((s) => s.id === 'w'), '2026-12-12', 'b1');
  const r = blank();
  resumeSteps(r, lib, b);
  addRow(r, LIB, 'householdMember', { memberName: 'A', memberIncome: '1' });
  addRow(r, LIB, 'householdMember', { memberName: 'B', memberIncome: '1' });
  const mail = () => emailFor({ to: 'x@example.org', subject: 's', body: '- {memberName}' }, caseVars(r, LIB, { text: true, lists: true }));
  assert.deepEqual(mail().missing, ['memberName'], 'the email waits');
  const P = { schema: 2, id: 'fill/apply', version: 'v1', fields: [], lists: [{ source: 'CaseData.householdMember', rows: "page.locator('#m > tbody > tr')", fields: [{ target: 'row.getByLabel(/^Person \\d+: name$/)', value: '.memberName' }] }] };
  assert.deepEqual([...new Set(buildFillPlan(r, LIB, 'apply', P).rows.map((x) => `${x.status}: ${x.reason}`))], ['missing: Waits until all 3 household members are noted again'], 'the form waits');
  // Said, while a step still to do uses the list (the email, and the person step clips it).
  assert.deepEqual(listsShortAhead(r, lib), { householdMember: 3 });
  // Every step that uses it done: not said.
  const done = { ...r, steps: Object.fromEntries(lib.steps.filter((s) => s.id !== 'cm').map((s) => [s.id, { done: true }])) };
  assert.deepEqual(listsShortAhead(done, lib), {});
  // The household is two now: everything follows the rows there are.
  rowsAreAll(r, 'householdMember');
  assert.equal(r.listsBefore, undefined);
  assert.equal(mail().body, '- A\n- B');
  assert.equal(fieldState(r, LIB, 'householdIncome').value, '2.00');
});

// ------------------------------------------------------------------ the review's round 3

test('P1: a name the caseworker put right, then its page clipped again in a later round: the same row, no duplicate', () => {
  const c = blank();
  addClip(c, LIB, clip({ householdSize: '2' }, 'http://cm/case', 'case'));
  addClip(c, LIB, clip({ memberName: 'Gemma Jacksn', memberIncome: '603.14' }, 'http://hf/person/1'));
  const id = rowsOf(c, 'householdMember')[0].id;
  setRowValue(c, LIB, 'householdMember', id, 'memberName', 'Gemma Jackson');
  c.steps = { cm: { done: true }, person: { done: true } };
  goBack(c, LIB, 'more');
  addClip(c, LIB, clip({ memberName: 'Gemma Jacksn', memberIncome: '610.00' }, 'http://hf/person/1'));
  assert.deepEqual(people(c), [{ memberName: 'Gemma Jackson', memberIncome: '610.00' }], 'her spelling kept, the page’s new income');
  assert.equal(String(fieldState(c, LIB, 'membersNoted').value), '1');
  assert.equal(fieldState(c, LIB, 'memberName').conflict, true, 'the page still says otherwise: a conflict, as before');
  // From another address too (a twin by the page's spelling): no row added.
  c.steps = { person: { done: true } };
  goBack(c, LIB, 'more');
  const s = addClip(c, LIB, clip({ memberName: 'Gemma Jacksn', memberIncome: '610.00' }, 'http://hf/person/1?via=search'));
  assert.deepEqual(s.same?.map((x) => x.words), ['household member 1 (Gemma Jackson)']);
});

test('P2: one address for everyone, noted again after a Resume without going back: a row each, and Fewer now not offered after a replace', () => {
  const c = blank();
  c.listsBefore = { householdMember: 3 };
  const said = ['Gemma', 'Amelia', 'Arthur'].map((n) => addClip(c, LIB, clip({ memberName: n, memberIncome: '1' }, 'http://hf/member')));
  assert.deepEqual(people(c).map((p) => p.memberName), ['Gemma', 'Amelia', 'Arthur']);
  assert.deepEqual(said.map((x) => x.replaced), [false, false, false], 'each a clip of its own');
  assert.equal(c.clips.filter((x) => x.source === 'member|http://hf/member').length, 1, 'the page’s clip is the last one’s');
  assert.equal(fieldState(c, LIB, 'householdIncome').value, '3.00', 'all three noted: worked out');
  // The same person's page clipped again: replaces her clip, in her row.
  const again = addClip(c, LIB, clip({ memberName: 'Arthur', memberIncome: '2' }, 'http://hf/member'));
  assert.equal(again.replaced, true);
  assert.deepEqual(people(c)[2], { memberName: 'Arthur', memberIncome: '2' });
  // Undo of an earlier person's clip takes only theirs.
  const amelia = c.clips.find((x) => x.values.memberName === 'Amelia');
  assert.ok(amelia.source.startsWith('member|http://hf/member#'));
  // Fewer now: offered with rows, not straight after a clip replaced another.
  assert.equal(fewerOffered(2, { replaced: false, rows: [{}] }), true);
  assert.equal(fewerOffered(1, again), false);
  assert.equal(fewerOffered(0, null), false);
});
