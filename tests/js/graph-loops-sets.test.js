// Version 3 loops and values set on the way (docs/plans/graph-procedures.md, *Going back in a graph* and *Setting a
// value*): a plain step may go back, and an answer may go back to a decision; a plain step or an answer may set values,
// which later decisions are worked out from. Trees (versions 1 and 2) are unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { SCHEMA_2, SCHEMA_3, draftFromProcedure, procedureSchemaFor, unreachedSteps, validateProcedure } from '../../extension/lib/procedures.js';
import { compileFlow, validateFlow } from '../../extension/lib/flows.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { fieldState, setManual } from '../../extension/lib/case.js';
import { caseWay, casePath, nextStepAfter, validateSteps } from '../../extension/lib/journey.js';

const fixture = () => JSON.parse(readFileSync(new URL('../../fixtures/procedures/valid/loops-and-sets.json', import.meta.url), 'utf8'));
const errorsOf = (doc) => validateProcedure(doc).errors;
const step = (doc, id) => {
  const find = (list) => { for (const s of list) { if (s.id === id) return s; for (const a of s.answers || []) { const f = find(a.steps || []); if (f) return f; } } return null; };
  return find(doc.steps);
};

test('the fixture is valid, needs version 3, and every step is on a route', () => {
  const doc = fixture();
  assert.deepEqual(validateProcedure(doc), { errors: [], warnings: [] });
  assert.equal(procedureSchemaFor(doc), SCHEMA_3);
  assert.deepEqual(unreachedSteps(doc), []);
});

test('a plain step goes back only with a decision in the loop, and not with next or end; a decision goes back on its answers', () => {
  let doc = fixture();
  step(doc, 's5').back = 's4';
  assert.deepEqual(errorsOf(doc), [], 'back to the decision itself: it is the one that leaves the loop');
  step(doc, 's5').back = 's6';
  assert.match(errorsOf(doc).join(), /Step s5 goes back to step s6, which isn't before it/);
  doc = fixture();
  // From s3 back to s3's own place: no decision between.
  doc.steps.splice(3, 0, { id: 's3b', kind: 'other', text: 'Again', back: 's3' });
  assert.match(errorsOf(doc).join(), /Step s3b goes back to step s3 every time, with no decision from there to it/);
  doc = fixture();
  step(doc, 's5').end = true;
  assert.match(errorsOf(doc).join(), /Step s5 has back and end/);
  doc = fixture();
  step(doc, 's4').back = 's3';
  assert.match(errorsOf(doc).join(), /Step s4 is a decision with back: a decision goes back on its answers/);
});

test('in version 3 an answer may go back to a decision; in version 2 it may not, and a plain step’s back is ignored', () => {
  const doc = fixture();
  assert.equal(step(doc, 's9').answers[0].back, 's6');
  assert.deepEqual(errorsOf(doc), []);
  const two = { schema: SCHEMA_2, id: 't', name: 'T', steps: [
    { id: 'a', kind: 'other', text: 'A' },
    { id: 'b', kind: 'decide', text: 'B?', answers: [{ answer: 'Yes' }, { answer: 'No' }] },
    { id: 'c', kind: 'decide', text: 'C?', answers: [{ answer: 'Yes', back: 'b' }, { answer: 'No' }] },
    { id: 'd', kind: 'other', text: 'D', back: 'a' },
  ] };
  const r = validateProcedure(two);
  assert.match(r.errors.join(), /goes back to step b, a decision/);
  assert.match(r.warnings.join(), /Step d has a key its kind doesn't use, "back"/);
});

test('sets: a plain value of the procedure’s, to a value of its type; not on a decision, and not a value read from a page', () => {
  let doc = fixture();
  step(doc, 's6').answers[0].sets = [{ value: 'priority', to: 'High' }, { value: 'amount', to: 'lots' }];
  assert.match(errorsOf(doc).join(), /sets amount, which step s2 reads or writes down/);
  doc = fixture();
  doc.values.push({ id: 'limit', name: 'Limit', type: 'money' });
  step(doc, 's3').sets = [{ value: 'limit', to: 'lots' }];
  assert.match(errorsOf(doc).join(), /sets limit to "lots", which isn't a money value/);
  step(doc, 's3').sets = [{ value: 'limit', to: 500 }];
  assert.deepEqual(errorsOf(doc), []);
  step(doc, 's4').sets = [{ value: 'limit', to: 1 }];
  assert.match(errorsOf(doc).join(), /Step s4 is a decision with sets/);
  doc = fixture();
  step(doc, 's3').sets = [{ value: 'nothing', to: 'x' }];
  assert.match(errorsOf(doc).join(), /sets "nothing", which isn't one of the procedure's values/);
  // A worked-out decision may decide on a value set before it, and on no value nothing gets.
  doc = fixture();
  delete step(doc, 's6').answers[0].sets;
  delete step(doc, 's6').answers[1].sets;
  assert.match(errorsOf(doc).join(), /Step s8 decides on priority, which no step before it reads/);
});

test('drafting: a Go back page after a plain step, back to the page asking a decision, and sets on the decision’s page', () => {
  const { flow, notes } = draftFromProcedure(fixture(), { at: '2026-12-15T00:00:00.000Z' });
  assert.deepEqual(notes, []);
  assert.deepEqual(validateFlow(flow).filter((i) => i.level === 'error').map((i) => i.code), []);
  const page = (id) => flow.pages.find((p) => p.id === id);
  assert.deepEqual(page('p-back-s5').back, { to: 'p-s3', procedure: { step: 's5' } }, 'back to the page that does s3 and asks s4');
  assert.equal(page('p-back-s5').end, true, 'a case that doesn’t go round again ends there');
  assert.equal(page('p-back-s9-1').back.to, 'p-s6', 'back to the page asking s6');
  assert.deepEqual(page('p-s6').sets.map((x) => [x.to, x.on.answer]), [['High', 'Urgent'], ['Low', 'Routine']]);
  const steps = compileFlow(flow).files['steps.json'];
  assert.deepEqual(validateSteps(steps, compileFlow(flow).files['fields.json'].fields), []);
  assert.ok(steps.steps.find((s) => s.id === 'p-s6').sets);
});

test('a case: the value is set by the answer taken, and the later decision works itself out from it', () => {
  const { flow } = draftFromProcedure(fixture(), { at: '2026-12-15T00:00:00.000Z' });
  const files = compileFlow(flow).files;
  const lib = indexLibrary({ files }, { approvedHosts: [] });
  const blank = () => ({ ref: 'R1', clips: [], steps: {}, filled: {}, submitted: {}, manual: {}, resolved: {}, resolvedOn: {}, excluded: [], forms: Object.keys(lib.forms).map((id) => ({ id, version: 'v1' })), library: { flow: { id: 'f', name: 'F' } } });
  const urgent = 'isTheCaseUrgent';
  const senior = 'doesItGoToASeniorCaseworker';

  const c = blank();
  setManual(c, 'haveThePapersArrived', 'Yes');
  assert.equal(fieldState(c, lib, 'priority').status, 'missing', 'not set until the case answers');
  setManual(c, urgent, 'Urgent');
  assert.deepEqual({ ...fieldState(c, lib, 'priority') }, { ...fieldState(c, lib, 'priority'), status: 'set', value: 'High' });
  assert.equal(fieldState(c, lib, senior).value, 'Yes', 'worked out from the value set');
  assert.deepEqual([...caseWay(c, lib).on], ['p-s1', 'p-s2', 'p-s3', 'p-s6', 'p-s8', 'p-s10']);

  const r = blank();
  setManual(r, 'haveThePapersArrived', 'Yes');
  setManual(r, urgent, 'Routine');
  assert.equal(fieldState(r, lib, 'priority').value, 'Low');
  assert.equal(fieldState(r, lib, senior).value, 'No');
  assert.deepEqual([...caseWay(r, lib).on], ['p-s1', 'p-s2', 'p-s3', 'p-s6', 'p-s7', 'p-s8', 'p-s9']);

  // Resumed with no values (after a wait): the way is its path, and what it set is worked out again from it.
  const resumed = { ...blank(), path: casePath(c, lib) };
  assert.equal(fieldState(resumed, lib, 'priority').value, 'High');
  assert.deepEqual([...caseWay(resumed, lib).on], [...caseWay(c, lib).on]);

  // Papers not arrived: the plain step's Go back is next.
  const n = blank();
  setManual(n, 'haveThePapersArrived', 'No');
  assert.equal(nextStepAfter(n, lib, lib.steps.find((s) => s.id === 'p-s5'))?.id, 'p-back-s5');
});
