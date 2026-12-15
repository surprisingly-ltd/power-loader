// The walk and its checks (docs/plans/one-model.md, Phase 1 items 13 to 17): a bookmark keeps each decision's
// answer, so a case resumed after a wait gets the sets of the answer it gave; end drawn on nested steps; the way
// worked out again when a clip's values change; a decision in conflict stops and asks; and the checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fieldState, setManual } from '../../extension/lib/case.js';
import { SET_TO_MAX, caseWay, currentStep, goBack, markStep, validateSteps, wayQuestion } from '../../extension/lib/journey.js';
import { bookmarkOf, resumeSteps } from '../../extension/lib/bookmarks.js';
import { procedureGraph } from '../../extension/lib/visualise.js';
import { unreachedSteps, validateProcedure } from '../../extension/lib/procedures.js';

const guide = (id, extra = {}) => ({ id, name: id, role: 'guide', ...extra });
// start → ask (route: A its own way, B and C both to b; A and C each set a priority) → a (next: wait) | b → wait → done.
const lib = () => ({
  fields: { route: { label: 'Which route', type: 'text', options: ['A', 'B', 'C'] }, prio: { label: 'Priority', type: 'text' } },
  profiles: [], forms: {}, fill: [],
  steps: [
    guide('start'),
    guide('ask', { go: { field: 'route', to: { B: 'b', C: 'b' } }, sets: [{ field: 'prio', to: 'Low', on: { field: 'route', answer: 'A' } }, { field: 'prio', to: 'High', on: { field: 'route', answer: 'C' } }] }),
    guide('a', { next: 'wait' }),
    guide('b'),
    guide('wait', { wait: { days: 7 } }),
    guide('done', { end: true }),
  ],
});
const blank = () => ({ ref: 'R1', clips: [], steps: {}, filled: {}, submitted: {}, manual: {}, resolved: {}, resolvedOn: {}, excluded: [], forms: [], library: { flow: { id: 'f', name: 'F' } } });
const at = (l, id) => l.steps.find((s) => s.id === id);
const doneAll = (c, ...ids) => ids.forEach((id) => markStep(c, id, true, '2026-12-14T00:00:00.000Z'));
const clip = (id, values) => ({ id, source: `p|${id}`, kind: 'page', profile: { id: 'p', version: 'v1' }, name: 'Page', url: 'https://x.example/', values, records: [], extra: {} });

test('13. a bookmark keeps each decision’s answer by its place: after a Resume the answer’s sets are set again', () => {
  for (const [answer, prio, way] of [['A', 'Low', 'a'], ['C', 'High', 'b'], ['B', null, 'b']]) {
    const l = lib();
    const c = blank();
    setManual(c, 'route', answer);
    doneAll(c, 'start', 'ask', way);
    assert.equal(fieldState(c, l, 'prio').value, prio ?? undefined, `before: ${answer}`);
    const b = bookmarkOf(c, l, at(l, 'wait'), '2026-12-14', 'b-1');
    // Its place among the decision's answers: its own (B, C), then the rest of its field's options (A).
    assert.deepEqual(b.answers, { ask: ['B', 'C', 'A'].indexOf(answer) });
    assert.equal(/"[ABC]"|Low|High/.test(JSON.stringify(b)), false, 'numbers only: no words of the case’s');
    const r = blank();
    resumeSteps(r, l, b, '2026-12-21T00:00:00.000Z');
    assert.equal(r.manual.route, undefined);
    assert.ok(caseWay(r, l).on.has(way));
    assert.equal(fieldState(r, l, 'prio').value, prio ?? undefined, `after a Resume: ${answer}`);
    assert.equal(currentStep(r, l, null).step.id, 'done', 'the wait is done on Resume');
  }
  // A bookmark from before answers were kept still resumes along its path.
  const l = lib();
  const r = blank();
  resumeSteps(r, l, { path: ['start', 'ask', 'b', 'wait'], done: ['start', 'ask', 'b'], step: 'wait' }, '2026-12-21T00:00:00.000Z');
  assert.ok(caseWay(r, l).on.has('b'));
});

test('13. going back past a decision forgets its kept answer, so the decision is asked again', () => {
  const l = { ...lib(), steps: [...lib().steps.slice(0, 4), guide('check', { back: { to: 'ask' } }), ...lib().steps.slice(4)] };
  const r = blank();
  resumeSteps(r, l, { path: ['start', 'ask', 'b', 'check', 'wait'], answers: { ask: 1 }, done: ['start', 'ask', 'b', 'check'], step: 'wait' }, '2026-12-21T00:00:00.000Z');
  assert.equal(fieldState(r, l, 'prio').value, 'High');
  goBack(r, l, 'check', '2026-12-21T01:00:00.000Z');
  assert.deepEqual(r.pathAnswers, {});
  assert.equal(wayQuestion(r, l, at(l, 'ask')), 'route');
});

test('14. a nested step that ends the route is drawn going to the end, and nothing falls through from it', () => {
  const doc = { schema: 'powerloader-procedure/3', id: 'p', name: 'P', steps: [
    { id: 's1', kind: 'decide', text: 'Eligible?', answers: [{ answer: 'No', steps: [{ id: 's2', kind: 'other', text: 'Close it', end: true }] }, { answer: 'Yes' }] },
    { id: 's3', kind: 'other', text: 'Pay' },
  ] };
  const g = procedureGraph(doc);
  const from = (id) => g.edges.filter((e) => e.source === id).map((e) => e.target);
  assert.deepEqual(from('s2'), ['end']);
  assert.deepEqual(from('s1'), ['s2', 's3']);
});

test('15. the way is worked out again when a clip’s values change in place, or a value is left out', () => {
  const l = lib();
  const c = blank();
  c.clips = [clip('k1', { route: 'A' })];
  assert.ok(caseWay(c, l).on.has('a'));
  c.clips[0].values = { route: 'B' };
  c.clips[0].revision = 2;
  assert.ok(caseWay(c, l).on.has('b'), 'clipped again, the same id');
  c.excluded = ['k1:route'];
  assert.equal(caseWay(c, l).stopped, 1, 'left out: the decision is asked');
});

test('16. a decision whose values are in conflict stops the way and asks, even with a path kept', () => {
  const l = lib();
  const c = blank();
  c.clips = [clip('k1', { route: 'A' }), clip('k2', { route: 'B' })];
  c.path = ['start', 'ask', 'a'];
  const way = caseWay(c, l);
  assert.equal(way.stopped, 1);
  assert.equal(way.on.has('a'), false, 'not the default way');
  assert.equal(wayQuestion(c, l, at(l, 'ask')), 'route');
});

test('17. checks: a set value’s length, a typed value never replaced, a loop needs an answer that leaves, no false “on no route”', () => {
  // The length of what a step sets.
  const steps = (to) => ({ schema: 'powerloader-steps/4', steps: [guide('x', { sets: [{ field: 'prio', to }] }), guide('y', { end: true })] });
  const fields = lib().fields;
  assert.deepEqual(validateSteps(steps('High'), fields), []);
  assert.match(validateSteps(steps('x'.repeat(SET_TO_MAX + 1)), fields).join(), /sets\[0\]\.to" must be at most 500/);
  assert.match(validateSteps(steps(7), fields).join(), /must be \{ field, to \}/);
  // A value the caseworker typed is never replaced by one the procedure sets.
  const l = lib();
  const c = blank();
  setManual(c, 'route', 'C');
  setManual(c, 'prio', 'Medium');
  assert.equal(fieldState(c, l, 'prio').status, 'manual');
  assert.equal(fieldState(c, l, 'prio').value, 'Medium');
  // A loop closed by a plain step: a decision in it must have an answer that leaves it.
  const fixture = () => JSON.parse(readFileSync(new URL('../../fixtures/procedures/valid/loops-and-sets.json', import.meta.url), 'utf8'));
  const doc = fixture();
  const s4 = doc.steps.find((s) => s.id === 's4');
  delete s4.answers[0].next;
  assert.match(validateProcedure(doc).errors.join(), /Step s5 goes back to step s3 every time, and no answer from there to it leaves/);
  s4.answers[0].steps = [{ id: 's4a', kind: 'other', text: 'Close it', end: true }];
  assert.deepEqual(validateProcedure(doc).errors, [], 'an answer with a step that ends the route leaves');
  // A decision that ends the route: an answer going on still reaches its step.
  const ends = { schema: 'powerloader-procedure/3', id: 'p', name: 'P', steps: [
    { id: 'a', kind: 'decide', text: 'Go on?', end: true, answers: [{ answer: 'Yes', next: 'c' }, { answer: 'No' }] },
    { id: 'b', kind: 'other', text: 'Never' },
    { id: 'c', kind: 'other', text: 'Carry on' },
  ] };
  assert.deepEqual(unreachedSteps(ends), ['b']);
});
