// Worked out (docs/plans/worked-out-logic.md): decisions on an amount or a date, either … or, values worked out from
// others, and waits; in procedures (version 2), the flows drafted from them (flow 2), a case's values and steps,
// and version 1 files read exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { addDays, ageOn, compare, compareText, conditionText, deriveErrors, todayIso, workOut } from '../../extension/lib/logic.js';
import { KINDS, SCHEMA, SCHEMA_2, deriveWords, draftFromProcedure, flattenSteps, kindOf, messWarnings, procedureFromAnswer, procedureSchemaFor, readProcedure, validateProcedure, whenWords } from '../../extension/lib/procedures.js';
import { FLOW_SCHEMA, FLOW_SCHEMA_2, addWaitPage, addPage, applyPageAnswer, firstWordBool, compileFlow, exportFlow, flowSchemaFor, importFlow, isWaitPage, newFlow, setWait, validateFlow } from '../../extension/lib/flows.js';
import { caseWaiting, goBack, markStep, nextStepAction, startWait, stepNeeded, waitOf, whenErrors } from '../../extension/lib/journey.js';
import { validateValue } from '../../extension/lib/fields.js';
import { buildFillPlan } from '../../extension/lib/fill.js';
import { conditionHolds, conditionWords, fieldState, fromWords, setManual } from '../../extension/lib/case.js';
import { flowGraph, flowItems } from '../../extension/lib/visualise.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { writeSteps } from '../../extension/lib/assistant/tools.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { demoSet } from './helpers/library.js';
import { JSDOM } from 'jsdom';
import { judgeTest, newPageDraft } from '../../extension/lib/drafts.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const HARDSHIP = JSON.parse(read('demo/library/procedures/northshire-handbook/hardship-fund.json'));
const WORKED = JSON.parse(read('fixtures/procedures/valid/worked-out.json'));
const at = '2026-12-12T00:00:00.000Z';
const blank = () => ({ clips: [], manual: {}, excluded: [], decisions: {}, steps: {}, forms: [] });
const caseLib = (flow) => {
  const { files } = compileFlow(flow);
  return { fields: files['fields.json'].fields, steps: files['steps.json'].steps, forms: {}, profiles: [] };
};
const typed = (lib, values) => { const c = blank(); for (const [k, v] of Object.entries(values)) setManual(c, k, v); return c; };

// ------------------------------------------------------------------ lib/logic.js

test('comparisons, ages and dates: whole years, days on, before and after, and the words for each', () => {
  assert.equal(addDays('2026-12-12', 14), '2026-12-26');
  assert.equal(addDays('2026-02-20', 14), '2026-03-06');
  assert.equal(ageOn('1983-07-19', '2026-12-12'), 43);
  assert.equal(ageOn('1960-12-12', '2026-12-12'), 66, 'on the birthday');
  assert.equal(ageOn('1960-12-13', '2026-12-12'), 65, 'the day before it');
  assert.equal(compare(500.01, 'above', 500), true);
  assert.equal(compare(500, 'above', 500), false);
  assert.equal(compare(500, 'atMost', 500), true);
  assert.equal(compare('2026-01-01', 'before', '2026-01-02'), true);
  const fields = { arrears: { label: 'Arrears', type: 'money' }, served: { label: 'Notice served', type: 'date' }, now: { label: 'Arrears now', type: 'money' } };
  const label = (k) => fields[k].label;
  assert.equal(compareText({ field: 'arrears', is: 'above', value: 500 }, fields, label), 'Over £500');
  assert.equal(compareText({ field: 'arrears', is: 'above', value: 500 }, fields, label, { not: true }), '£500 or less');
  assert.equal(compareText({ field: 'served', is: 'before', value: '2026-01-01' }, fields, label), 'Before 1 Jan 2026');
  assert.match(compareText({ field: 'now', is: 'below', value: { field: 'arrears' } }, fields, label), /Arrears now .*Arrears/, 'both named');
  assert.equal(conditionText({ any: [{ field: 'arrears', is: 'above', value: 500 }, { field: 'served', is: 'present' }] }, fields, label), 'either Arrears over £500, or Notice served is there');
});

test('a choice is worked out from its first entry that holds, and isn’t while one before it can’t be judged', () => {
  const def = { type: 'choice', options: ['Yes', 'No'], derive: { choose: [{ option: 'Yes', when: 'a' }, { option: 'No' }] } };
  const why = (w) => (w ? 'held' : 'none held');
  assert.deepEqual(workOut(def, () => null, () => true, '2026-12-12', why), { value: 'Yes', from: [], reason: 'held' });
  assert.equal(workOut(def, () => null, () => null, '2026-12-12', why), null, 'not judged yet');
  assert.equal(workOut(def, () => null, () => false, '2026-12-12', why).value, 'No');
});

// ------------------------------------------------------------------ procedures

test('a procedure is version 2 only when it uses what version 2 adds; version 1 reads exactly as before', () => {
  const v1 = { schema: SCHEMA, id: 'x', name: 'X', values: [{ id: 'a', name: 'A', type: 'money' }], steps: [{ id: 's1', kind: 'read', text: 'Read A', reads: ['a'] }] };
  assert.equal(procedureSchemaFor(v1), SCHEMA);
  assert.equal(procedureSchemaFor({ ...v1, steps: [{ ...v1.steps[0], url: 'https://p.example/s1' }] }), SCHEMA_2);
  assert.equal(procedureSchemaFor({ ...v1, steps: [...v1.steps, { id: 's2', kind: 'wait', text: 'Wait', days: 3 }] }), SCHEMA_2);
  assert.equal(procedureSchemaFor({ ...v1, values: [...v1.values, { id: 'b', name: 'B', type: 'money', derive: { sum: ['a', 'a'] } }] }), SCHEMA_2);
  assert.equal(procedureSchemaFor(HARDSHIP), SCHEMA_2);
  // Version 1's wait is a kind it doesn't know: other, as it always was; its days aren't checked.
  const old = { ...v1, steps: [...v1.steps, { id: 's2', kind: 'wait', text: 'Wait a fortnight', days: 'two weeks' }] };
  assert.deepEqual(validateProcedure(old).errors, []);
  assert.match(validateProcedure(old).warnings[0], /kind this version doesn't know, "wait": it is treated as other/);
  assert.equal(kindOf(flattenSteps(old)[1].step), 'other');
  assert.equal(KINDS.wait.since, 2);
  // The same step in version 2 is a wait, and its days are checked.
  assert.match(validateProcedure({ ...old, schema: SCHEMA_2 }).errors[0], /days must be a whole number of days, 1 to 365/);
});

test('the demo’s Hardship fund award: its decisions worked out, its values worked out, a check that stops, and the wait', () => {
  assert.deepEqual(validateProcedure(HARDSHIP), { errors: [], warnings: [] });
  const step = (id) => flattenSteps(HARDSHIP).find((x) => x.step.id === id).step;
  assert.deepEqual(step('h5').answers.map((a) => a.when), [undefined, { value: 'arrears', above: 500 }]);
  assert.equal(step('h28').kind, 'wait');
  assert.equal(step('h28').days, 14);
  // E4 F3 / PR-6: the £700 check is a decision with a stop answer, the rest of the route under the answer that goes on.
  assert.equal(step('h19').kind, 'decide');
  assert.deepEqual(step('h19').answers.map((a) => [a.answer, a.steps.length]), [['Under £700', 8], ['£700 or more: write a case note and stop', 0]]);
  const val = (id) => HARDSHIP.values.find((v) => v.id === id)?.name || id;
  assert.equal(whenWords(step('h12').answers.find((a) => a.when).when, val), 'either Employment status is "Not working", or Universal Credit is "Yes"');
  assert.equal(whenWords(step('h31').answers.find((a) => a.when).when, val), 'Arrears now is under Arrears');
  assert.equal(deriveWords(HARDSHIP.values.find((v) => v.id === 'reviewDue').derive, val), '28 days after Date the notice was served, else 28 days after today');
  // The assistant's view of it says what is worked out.
  const md = procedureText(HARDSHIP);
  assert.match(md, /“Yes, over £500” when Arrears \(arrears\) is over 500 \(worked out; the caseworker can change it\)/);
  assert.match(md, /“No, £500 or less” otherwise/);
  assert.match(md, /h28 · wait \[[^\]]*\]: Wait 14 days\.\n\s+waits 14 days; the steps after it are done then/);
  assert.match(md, /- age: Age today \(number\), worked out: the age from Date of birth \(dob\)/);
});

test('the checks on a decision worked out: types, overlap, cover, one otherwise, values known before it', () => {
  const errors = (fix) => { const d = structuredClone(WORKED); fix(d); return validateProcedure(d).errors; };
  const step = (d, id) => flattenSteps(d).find((x) => x.step.id === id).step;
  assert.deepEqual(errors(() => {}), []);
  assert.match(errors((d) => { step(d, 's4').answers[1].when = { value: 'age', atMost: 66 }; })[0], /both hold for some age: make them not overlap/);
  assert.match(errors((d) => { step(d, 's4').answers[1].when = { value: 'age', below: 60 }; })[0], /don't cover every age/);
  assert.match(errors((d) => { step(d, 's7').answers[0].when = { value: 'noticeServed', above: 5000 }; })[0], /needs a value of type money or number, and it is date/);
  assert.match(errors((d) => { step(d, 's12').answers[0].when = { value: 'outcome', equals: 'Paid' }; })[0], /decides on outcome, which no step before it reads/);
  assert.match(errors((d) => { d.values.find((v) => v.id === 'monthlyCharge').derive = { sum: ['rentDue', 'monthlyCharge'] }; })[0], /monthlyCharge is worked out from itself/);
  assert.match(errors((d) => { step(d, 's1').reads.push('age'); })[0], /no step reads a worked-out value/);
});

test('later work: after a wait it is this procedure’s; without one, version 2 says to put a wait before it', () => {
  const doc = (kind) => ({ schema: SCHEMA_2, id: 'p', name: 'P', values: [], steps: [{ id: 's1', kind: 'other', text: 'Refer them' }, { id: 's2', kind, text: 'Six weeks after the referral, review the case', ...(kind === 'wait' ? { days: 42 } : {}) }, { id: 's3', kind: 'other', text: 'Review it' }] });
  assert.deepEqual(messWarnings(doc('wait')), []);
  assert.deepEqual(messWarnings(doc('other')), ['Step s2 starts work later (“Six weeks after”): a case is worked one at a time, so put a wait step (kind wait, with its days) before it: the case waits, then the steps from here follow']);
  // The demo's messy procedure keeps its mess; its review now follows a 42-day wait.
  const ts = JSON.parse(read('demo/library/procedures/northshire-handbook/tenancy-sustainment.json'));
  assert.deepEqual(flattenSteps(ts).find((x) => x.step.id === 's15').step, { id: 's15', kind: 'wait', text: 'Six weeks after the referral, set yourself a reminder in your calendar to review the case.', days: 42, url: 'http://localhost:8787/demo/handbook/tenancy-sustainment/s15.html' });
  assert.ok(!messWarnings(ts).some((w) => /starts work later/.test(w)));
});

// ------------------------------------------------------------------ flows

test('drafted from it: decisions are choices worked out, values worked out, the wait a page; the flow is version 2', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const byStep = (id) => Object.entries(flow.fields).find(([, f]) => f.procedure === id);
  const [k5, f5] = byStep('h5');
  assert.deepEqual(f5.derive, { choose: [{ option: 'Yes, over £500', when: { field: 'arrears', is: 'above', value: 500 } }, { option: 'No, £500 or less' }] });
  assert.equal(f5.manual, undefined, 'not the caseworker’s to type: worked out, and theirs to change');
  assert.deepEqual(flow.fields.age.derive, { age: 'dob' });
  assert.deepEqual(byStep('h31')[1].derive.choose[0].when, { field: 'arrearsNow', is: 'below', value: { field: 'arrears' } });
  const wait = flow.pages.find((p) => p.procedure.includes('h28'));
  assert.ok(isWaitPage(wait));
  assert.deepEqual(wait.wait, { days: 14 });
  assert.equal(flowSchemaFor(flow), FLOW_SCHEMA_2);
  assert.deepEqual(validateFlow(flow).filter((i) => i.level === 'error'), []);
  // Exported and imported again: the same.
  const back = importFlow(exportFlow(flow));
  assert.equal(exportFlow(flow).schema, FLOW_SCHEMA_2);
  assert.deepEqual(back.fields[k5].derive, f5.derive);
  assert.deepEqual(back.pages.find(isWaitPage).wait, { days: 14 });
  // A flow with none of it stays version 1; a newer version is refused, as before.
  const plain = newFlow({ name: 'Plain' });
  assert.equal(flowSchemaFor(plain), FLOW_SCHEMA);
  assert.equal(exportFlow(plain).schema, FLOW_SCHEMA);
  assert.throws(() => importFlow({ ...exportFlow(flow), schema: 'powerloader-flow/5' }), /newer Power Loader/);
});

test('a flow’s worked-out values are checked: types, sources, cycles; and so are a library’s', () => {
  const fields = { a: { label: 'A', type: 'money' }, d: { label: 'D', type: 'date' }, x: { label: 'X', type: 'money', derive: { sum: ['a', 'x'] } }, y: { label: 'Y', type: 'number', derive: { age: 'a' } } };
  const errs = deriveErrors(fields, (w, where) => whenErrors(w, fields, where));
  assert.ok(errs.some((e) => /x/.test(e) && /itself/.test(e)), errs.join('\n'));
  assert.ok(errs.some((e) => /age/.test(e) && /date/.test(e)), errs.join('\n'));
  // A flow's own set (its compiled files) has them; a library's own fields.json (powerloader-fields/1) never: a version
  // that reads only that would read the field as one to gather. Refused, and so is a yes/no read by its first word.
  const set = demoSet();
  const bad = structuredClone(set.files['fields.json']);
  bad.fields.monthlyRent = { ...bad.fields.monthlyRent, derive: { sum: ['firstName', 'lastName'] } };
  bad.fields.firstName = { ...bad.fields.firstName, yesNoFirst: true };
  const lib = indexLibrary({ ...set, files: { ...set.files, 'fields.json': bad } });
  const errors = lib.problems.find((p) => p.path === 'fields.json')?.errors || [];
  assert.deepEqual(errors, [
    'fields.firstName: yesNoFirst is for a flow’s own values, not the library’s fields.json: put it in the flow',
    'fields.monthlyRent: derive (a value worked out) is for a flow’s own values, not the library’s fields.json: put it in the flow',
  ].sort((a, b) => errors.indexOf(a) - errors.indexOf(b)));
  assert.equal(errors.length, 2);
  // In a flow's own set, a worked-out value is checked as the flow is.
  const own = indexLibrary({ files: { ...set.files, 'fields.json': { ...bad, fields: { ...bad.fields, monthlyRent: { ...bad.fields.monthlyRent, derive: { sum: ['monthlyRent'] } }, firstName: set.files['fields.json'].fields.firstName } } } });
  assert.ok(own.problems.some((p) => p.path === 'fields.json' && p.errors.some((e) => /itself/.test(e))), JSON.stringify(own.problems));
});

test('a wait made in the flow builder: a page with its days, no address, nothing to make', () => {
  const flow = newFlow({ name: 'Chase' });
  const p = addWaitPage(flow, { days: 14 });
  assert.ok(isWaitPage(p));
  assert.equal(p.name, 'Wait 14 days');
  setWait(p, '21');
  assert.deepEqual(p.wait, { days: 21 });
  setWait(p, '999');
  assert.equal(p.wait.days, 365, 'at most a year');
  assert.equal(flowSchemaFor(flow), FLOW_SCHEMA_2);
  assert.deepEqual(validateFlow(flow).filter((i) => i.pageId === p.id && i.level === 'error'), []);
  assert.deepEqual(compileFlow(flow).files['steps.json'].steps.find((s) => s.id === p.id).wait, { days: 365 });
});

// ------------------------------------------------------------------ a case

test('a case: decisions and values worked out from what it has, with the reason; changed by the caseworker, and marked', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const lib = caseLib(flow);
  const key = (id) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === id);
  const today = todayIso();
  const c = typed(lib, { arrears: '1623.55', dob: '1959-01-02', employmentStatus: 'Employed (full-time)', universalCredit: 'Yes, since 14 Jul 2026' });
  // Over £500, from the arrears.
  const s5 = fieldState(c, lib, key('h5'));
  assert.equal(s5.status, 'worked');
  assert.equal(s5.value, 'Yes, over £500');
  assert.equal(s5.worked.reason, 'Over £500');
  assert.equal(fromWords(c, lib, s5.worked.from), 'Arrears £1,623.55');
  // The age from the date of birth, then 66 or older from the age.
  const age = fieldState(c, lib, 'age');
  assert.equal(age.status, 'worked');
  assert.equal(age.value, String(ageOn('1959-01-02', today)));
  assert.deepEqual(age.worked.from, ['dob']);
  assert.equal(fieldState(c, lib, key('h8')).value, 'Yes, 66 or older');
  // Either … or: which one held. "Yes, since …" is yes.
  const s12 = fieldState(c, lib, key('h12'));
  assert.equal(s12.value, 'Yes');
  assert.equal(s12.worked.reason, 'Universal Credit is Yes');
  // The otherwise: why none held.
  const c2 = typed(lib, { arrears: '320', employmentStatus: 'Employed (full-time)', universalCredit: 'No' });
  assert.equal(fieldState(c2, lib, key('h5')).value, 'No, £500 or less');
  assert.equal(fieldState(c2, lib, key('h5')).worked.reason, '£500 or less');
  assert.equal(fieldState(c2, lib, key('h12')).worked.reason, 'Employment status isn’t Not working and Universal Credit isn’t Yes');
  // Not judged while a value it needs isn't there: the caseworker is asked, as before.
  assert.equal(fieldState(blank(), lib, key('h5')).status, 'missing');
  assert.equal(stepNeeded(blank(), lib, lib.steps.find((s) => s.id === 'p-h7')), null);
  // Changed by the caseworker: theirs, and what was worked out is kept to show.
  setManual(c, key('h5'), 'No, £500 or less');
  const changed = fieldState(c, lib, key('h5'));
  assert.equal(changed.status, 'manual');
  assert.equal(changed.value, 'No, £500 or less');
  assert.equal(changed.worked.value, 'Yes, over £500');
  // The review date: 28 days after the notice, else from today.
  assert.equal(fieldState(c, lib, 'reviewDue').value, addDays(today, 28));
  setManual(c, 'noticeServed', '2026-08-13');
  assert.equal(fieldState(c, lib, 'reviewDue').value, '2026-09-10');
  // A comparison with another value: the arrears now under the arrears.
  setManual(c, 'arrearsNow', '1400');
  assert.equal(fieldState(c, lib, key('h31')).value, 'Yes');
  assert.equal(conditionHolds(c, lib, { field: 'arrearsNow', is: 'below', value: { field: 'arrears' } }), true);
  assert.match(conditionWords(c, lib, { any: [{ field: 'arrears', is: 'below', value: 100 }, { field: 'arrearsNow', is: 'above', value: 1000 }] }), /Over £1,000/, 'the one that held');
});

test('a wait in a case: started, the date to check again, still open; then carry on; going back starts it again', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const lib = caseLib(flow);
  const wait = lib.steps.find((s) => s.wait);
  const c = blank();
  // Every step before it done or not needed, so the wait is the open step.
  const { markStep } = { markStep: (cs, id) => { cs.steps[id] = { done: true }; } };
  for (const s of lib.steps) { if (s.id === wait.id) break; markStep(c, s.id); }
  const a = nextStepAction(c, lib);
  assert.equal(a.kind, 'wait');
  assert.equal(a.stepId, wait.id);
  assert.match(a.label, /^Wait until \d+ [A-Z][a-z]+ \d{4}$/);
  const w = startWait(c, wait, '2026-12-12T10:00:00.000Z', '2026-12-12');
  assert.deepEqual(w, { at: '2026-12-12T10:00:00.000Z', on: '2026-12-12', until: '2026-12-26' });
  assert.deepEqual(waitOf(c, wait), w);
  assert.deepEqual(caseWaiting(c, lib, '2026-12-12'), { step: wait, until: '2026-12-26' });
  assert.equal(caseWaiting(c, lib, '2026-12-26'), null, 'the date has come');
  // Waiting until a date still to come (the real today is before 2099): Check again on it.
  startWait(c, wait, at, '2099-01-01');
  assert.deepEqual(nextStepAction(c, lib), { kind: 'waiting', label: '', text: 'Check again on 15 Jan 2099.', until: '2099-01-15', stepId: wait.id });
  // Over: Carry on.
  startWait(c, wait, at, '2000-01-01');
  assert.equal(nextStepAction(c, lib).kind, 'carry-on');
  // Not paid at the check: going back to the wait opens it again, to start again.
  c.steps[wait.id] = { done: true };
  const back = lib.steps.find((s) => s.back?.to === wait.id);
  goBack(c, lib, back.id);
  assert.equal(waitOf(c, wait), null);
  assert.equal(nextStepAction(c, lib).kind, 'wait');
});

// ------------------------------------------------------------------ the assistant and Visualise

test('write_steps writes a decision worked out, a value worked out and a wait: version 2, drafted as such', () => {
  const flow = newFlow({ name: 'Arrears' });
  flow.pages = [];
  const said = writeSteps(flow, {
    systems: [{ id: 'cm', name: 'Case Manager' }],
    values: [{ id: 'arrears', name: 'Arrears', type: 'money' }, { id: 'dob', name: 'Date of birth', type: 'date' }, { id: 'age', name: 'Age', type: 'number', derive: { age: 'dob' } }],
    steps: [
      { id: 's1', kind: 'read', system: 'cm', text: 'Read the arrears and date of birth', reads: ['arrears', 'dob'] },
      { id: 's2', kind: 'decide', text: 'Over £500 and under 66?', answers: [
        { answer: 'Yes', when: [{ value: 'arrears', above: 500 }, { value: 'age', below: 66 }], steps: [{ id: 's3', kind: 'wait', text: 'Wait 14 days', days: 14 }, { id: 's4', kind: 'read', system: 'cm', text: 'Read the arrears again', reads: ['arrears'] }] },
        { answer: 'No' },
      ] },
    ],
  });
  assert.match(said, /The steps are written/);
  assert.equal(flow.procedure.doc.schema, SCHEMA_2);
  assert.ok(flow.pages.some(isWaitPage));
  assert.deepEqual(flow.fields.age.derive, { age: 'dob' }, 'a value only a decision uses is a field too');
  // A value of a case's in a decision's words is refused, as in the steps' words.
  assert.throws(() => writeSteps(newFlow({ name: 'X' }), { values: [{ id: 'nino', name: 'NI' }], steps: [{ id: 's1', kind: 'read', text: 'Read', reads: ['nino'] }, { id: 's2', kind: 'decide', text: 'Which?', answers: [{ answer: 'Theirs', when: { value: 'nino', equals: 'QQ123456C' } }, { answer: 'Not' }] }] }), /someone’s details/);
  // A procedure answer the assistant writes is checked as a converted one is.
  const { errors } = procedureFromAnswer({ values: [{ id: 'a', name: 'A', type: 'date' }], steps: [{ id: 's1', kind: 'read', text: 'Read A', reads: ['a'] }, { id: 's2', kind: 'decide', text: 'Q', answers: [{ answer: 'Yes', when: { value: 'a', above: 5 } }, { answer: 'No' }] }] }, { name: 'X' });
  assert.match(errors[0], /needs a value of type money or number, and it is date/);
});

test('Visualise: a comparison is a question with its words on the edges, an either … or its own question, a wait says how long', () => {
  const fields = { arrears: { label: 'Arrears', type: 'money' }, a: { label: 'A', options: ['Yes', 'No'] }, b: { label: 'B', options: ['Yes', 'No'] } };
  const items = [
    { id: 'p1', role: 'guide', name: 'Start', text: '' },
    { id: 'p2', role: 'guide', name: 'Big', text: '', when: { field: 'arrears', is: 'above', value: 500 } },
    { id: 'p3', role: 'guide', name: 'Either', text: '', when: { any: [{ field: 'a', is: 'equals', value: 'Yes' }, { field: 'b', is: 'equals', value: 'Yes' }] } },
    { id: 'p4', role: 'guide', name: 'Wait', text: '', wait: 14 },
  ];
  const g = flowGraph(items, fields);
  const q = g.nodes.filter((n) => n.type === 'question');
  assert.deepEqual(q.map((n) => n.name), ['Arrears', 'Either A is Yes, or B is Yes?']);
  assert.deepEqual(g.edges.filter((e) => e.source === q[0].id).map((e) => e.label), ['Over £500', 'Otherwise']);
  assert.deepEqual(g.edges.filter((e) => e.source === q[1].id).map((e) => e.label), ['Yes', 'No']);
  assert.equal(g.nodes.find((n) => n.id === 'p4').wait, 14);
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  assert.equal(flowGraph(flowItems(flow), flow.fields).nodes.find((n) => n.wait).wait, 14);
});

test('a library file a version can’t read is refused, and a version 1 procedure in a library reads as before', () => {
  assert.equal(readProcedure(JSON.stringify({ ...HARDSHIP, schema: 'powerloader-procedure/5' })).errors[0], 'schema must be "powerloader-procedure/1", "powerloader-procedure/2", "powerloader-procedure/3" or "powerloader-procedure/4"');
  const older = JSON.parse(read('demo/library/older/2/procedures/northshire-handbook/rent-support-review.json'));
  assert.equal(older.schema, SCHEMA);
  assert.deepEqual(validateProcedure(older).errors, []);
});

// ------------------------------------------------------------------ the review's fixes

test('“Yes, since …” is yes only for a flow 2 yes/no drafted from a procedure 2; “Yes, until …” is to fix in any', () => {
  const plain = { label: 'UC', type: 'boolean' };
  const first = { ...plain, yesNoFirst: true };
  assert.equal(validateValue(plain, 'Yes, since 14 Jul 2026').ok, false, 'a flow 1 field reads as before');
  assert.deepEqual(validateValue(first, 'Yes, since 14 Jul 2026'), { ok: true, value: 'Yes' });
  assert.deepEqual(validateValue(first, 'No, but applied 3 Jan'), { ok: true, value: 'No' });
  for (const v of ['Yes, until 01/03/2026 (ended)', 'Yes, ended 3 Jan']) assert.equal(validateValue(first, v).ok, false, v);
  assert.deepEqual(validateValue(first, 'yes'), { ok: true, value: 'Yes' });
  // Drafted: a procedure 2's yes/no has it, and so the flow is version 2; a version 1 procedure's doesn't.
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  assert.equal(flow.fields.universalCredit.yesNoFirst, true);
  const v1 = { ...HARDSHIP, schema: SCHEMA };
  assert.equal(draftFromProcedure(v1, { at }).flow.fields.universalCredit.yesNoFirst, undefined);
  const lone = newFlow({ name: 'Lone' });
  lone.fields.uc = first;
  assert.equal(flowSchemaFor(lone), FLOW_SCHEMA_2);
});

test('an age from a date of birth after today, or one no one has, isn’t worked out: the caseworker is asked', () => {
  assert.equal(ageOn('2030-01-01', '2026-12-12'), null);
  assert.equal(ageOn('1850-01-01', '2026-12-12'), null);
  assert.equal(ageOn('2026-12-12', '2026-12-12'), 0);
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const lib = caseLib(flow);
  const c = typed(lib, { dob: '2099-01-01' });
  assert.notEqual(fieldState(c, lib, 'age').status, 'worked');
});

test('drafted pages say a decision is worked out, to check, not to answer', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const text = flow.pages.map((p) => p.step?.text || '').join('\n');
  assert.match(text, /“Are the arrears over £500\?” is worked out from the case’s values: check it, and change it if it’s wrong/);
  assert.doesNotMatch(text, /Answer “Are the arrears over £500\?”/);
  assert.match(text, /Answer “Has Harbour Homes served a notice/, 'the caseworker’s own decision is still to answer');
});

test('Visualise: comparisons that between them hold for every value have no Otherwise; with a gap, they do', () => {
  const fields = { a: { label: 'A', type: 'money' } };
  const page = (id, when) => ({ id, role: 'guide', name: id, text: '', when });
  const edges = (items) => { const g = flowGraph(items, fields); const q = g.nodes.find((n) => n.type === 'question'); return g.edges.filter((e) => e.source === q.id).map((e) => e.label); };
  assert.deepEqual(edges([page('p1'), page('p2', { field: 'a', is: 'above', value: 500 }), page('p3', { field: 'a', is: 'atMost', value: 500 }), page('p4')]), ['Over £500', '£500 or less']);
  assert.ok(edges([page('p1'), page('p2', { field: 'a', is: 'above', value: 500 }), page('p3', { field: 'a', is: 'below', value: 500 }), page('p4')]).includes('Otherwise'), 'exactly 500 is neither');
});

test('a flow file that says version 1 but uses what only version 2 holds is refused', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const file = JSON.parse(JSON.stringify(exportFlow(flow)));
  assert.equal(file.schema, FLOW_SCHEMA_2);
  assert.throws(() => importFlow({ ...file, schema: FLOW_SCHEMA }), /says powerloader-flow\/1 but uses what only powerloader-flow\/2 holds/);
  assert.ok(importFlow(file).pages.length);
});

test('a worked-out value says so where it is used: the fill’s sources and the case as text', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const lib = { ...caseLib(flow), forms: { f: { id: 'f', name: 'F' } } };
  const c = typed(lib, { dob: '1983-07-19' });
  const plan = buildFillPlan(c, lib, 'f', { id: 'x', fields: { '#age': 'CaseData.age' } });
  assert.deepEqual(plan.rows[0].sources, ['worked out']);
  setManual(c, 'age', '50');
  assert.deepEqual(buildFillPlan(c, lib, 'f', { id: 'x', fields: { '#age': 'CaseData.age' } }).rows[0].sources, ['changed by you']);
});

test('a wait that is over keeps its dates when marked not done; its day is the local one', () => {
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const lib = caseLib(flow);
  const wait = lib.steps.find((s) => s.wait);
  const c = blank();
  startWait(c, wait, '2026-06-12T23:30:00.000Z', '2026-06-13');
  assert.equal(waitOf(c, wait).on, '2026-06-13', 'the day it started here, not the UTC one');
  markStep(c, wait.id, true);
  markStep(c, wait.id, false);
  assert.deepEqual(waitOf(c, wait), { at: '2026-06-12T23:30:00.000Z', on: '2026-06-13', until: '2026-06-27' });
});

// ------------------------------------------------------------------ yes/no by its first word, on the page too

test('a yes/no read by its first word reads so through its template’s | bool too: the test, the clip and the case agree', () => {
  const E = globalThis.PowerLoaderExtract;
  const doc = new JSDOM('<div id="person"><dl><dt>Universal Credit</dt><dd>Yes, since 1 Feb 2024</dd><dt>Housing Benefit</dt><dd>Yes, until 3 Mar 2025 (ended)</dd><dt>Carer</dt><dd>No</dd></dl></div>').window.document;
  const read = (spec) => E.probe(doc, spec, { schema: 'powerloader-profile/2' });
  const UC = "page.locator('#person').valueFor('Universal Credit') | bool";
  // Without the mark, as before: nothing.
  assert.equal(read(UC).value, null);
  assert.equal(read("page.locator('#person').valueFor('Carer') | bool").value, false);
  // Drafted from Hardship (procedure 2), the Universal Credit question is marked, and its | bool reads the first word.
  const { flow } = draftFromProcedure(HARDSHIP, { at });
  const key = Object.keys(flow.fields).find((k) => /universal credit/i.test(flow.fields[k].label) && flow.fields[k].type === 'boolean');
  assert.equal(flow.fields[key].yesNoFirst, true, key);
  const spec = firstWordBool(UC, flow.fields[key]);
  assert.equal(spec, "page.locator('#person').valueFor('Universal Credit') | bool:first");
  assert.equal(firstWordBool(UC, { type: 'boolean' }), UC, 'a field without the mark: as it was');
  assert.equal(firstWordBool("x | bool | default:No", flow.fields[key]), 'x | bool:first | default:No');
  assert.equal(read(spec).value, true);
  assert.equal(read("page.locator('#person').valueFor('Carer') | bool:first").value, false);
  // Until or ended: kept as the page says it, which the case says needs fixing.
  const ended = read("page.locator('#person').valueFor('Housing Benefit') | bool:first").value;
  assert.equal(ended, 'Yes, until 3 Mar 2025 (ended)');
  assert.equal(validateValue(flow.fields[key], ended).ok, false);
  // The AI's answer applied to a page: its | bool made bool:first for that field only; the template test passes.
  const page = addPage(flow, 'input');
  page.draft = newPageDraft({ url: 'http://localhost:8787/demo/hardship/person.html', title: 'Person' });
  applyPageAnswer(page, { [key]: UC }, { defs: flow.fields });
  const made = page.draft.profile.fields[key];
  assert.match(made, /\| bool:first$/);
  // Written as a /3 template, which a reader of /2 refuses rather than reading it as plain bool.
  assert.equal(page.draft.profile.schema, 'powerloader-profile/3');
  assert.deepEqual(E.v3Uses(page.draft.profile), ['bool:first']);
  assert.deepEqual(E.validateProfile(page.draft.profile), []);
  const as2 = E.validateProfile({ ...page.draft.profile, schema: 'powerloader-profile/2' });
  assert.ok(as2.some((e) => /"bool:first" needs a powerloader-profile\/3 template/.test(e)), JSON.stringify(as2));
  assert.deepEqual(E.v3Uses({ ...page.draft.profile, fields: { [key]: UC } }), [], 'plain bool stays /2');
  const lib = { fields: flow.fields };
  const t = judgeTest(page.draft, { [key]: E.probe(doc, made, { profile: page.draft.profile }) }, { url: 'u', lib });
  assert.equal(t.fields[key].ok, true, JSON.stringify(t.fields[key]));
  assert.deepEqual(validateValue(flow.fields[key], true), { ok: true, value: 'Yes' });
});
