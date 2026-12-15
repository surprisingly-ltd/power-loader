// A case through a graph flow (docs/plans/graph-procedures.md, step 3): the case's way from its answers, steps off it
// not needed, the decision asked on its own step, going back, and a bookmark keeping the way so a case resumed after a
// wait (with none of its values) carries on along it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setManual } from '../../extension/lib/case.js';
import { NOT_ON_WAY, caseWay, casePath, currentStep, goBack, isGraphSteps, markStep, nextStepAction, nextStepAfter, notNeededWhy, onCaseWay, stepStatus, wayQuestion } from '../../extension/lib/journey.js';
import { bookmarkOf, resumeSteps } from '../../extension/lib/bookmarks.js';

// start → ask (route: A goes on in order, B to b) → a (next: join) | b → join → check (back to ask) → done (end) ; after: never on a way.
const guide = (id, extra = {}) => ({ id, name: id, role: 'guide', ...extra });
const lib = () => ({
  fields: { route: { label: 'Which route', type: 'text', options: ['A', 'B'] } },
  profiles: [], forms: {}, fill: [],
  steps: [
    guide('start'),
    guide('ask', { go: { field: 'route', to: { B: 'b' } } }),
    guide('a', { next: 'join' }),
    guide('b'),
    guide('join'),
    guide('check', { back: { to: 'ask' }, next: 'done' }),
    guide('after'),
    guide('done', { end: true }),
  ],
});
const blank = () => ({ ref: 'R1', clips: [], steps: {}, filled: {}, submitted: {}, manual: {}, resolved: {}, resolvedOn: {}, excluded: [], forms: [], library: { flow: { id: 'f', name: 'F' } } });
const at = (l, id) => l.steps.find((s) => s.id === id);
const doneAll = (c, ...ids) => ids.forEach((id) => markStep(c, id, true, '2026-12-14T00:00:00.000Z'));
const statuses = (c, l) => Object.fromEntries(l.steps.map((s) => [s.id, stepStatus(c, s, l)]));

test('a library of steps is a graph when a step says where the case goes on to', () => {
  assert.equal(isGraphSteps(lib()), true);
  assert.equal(isGraphSteps({ steps: [guide('x'), guide('y')] }), false);
  // Not a graph: every step on the way, as before.
  const tree = { steps: [guide('x'), guide('y')] };
  assert.equal(onCaseWay(blank(), tree, tree.steps[1]), true);
});

test('before the decision is answered, the way stops at its step, which asks it', () => {
  const l = lib();
  const c = blank();
  doneAll(c, 'start', 'ask');
  assert.deepEqual([...caseWay(c, l).on], ['start', 'ask']);
  assert.equal(onCaseWay(c, l, at(l, 'a')), null);
  assert.equal(onCaseWay(c, l, at(l, 'join')), null);
  assert.equal(wayQuestion(c, l, at(l, 'ask')), 'route');
  assert.equal(wayQuestion(c, l, at(l, 'start')), null);
  // Nothing past it is next, and the open step is the decision's.
  assert.equal(nextStepAfter(c, l, at(l, 'ask')), null);
  assert.equal(currentStep(c, l, null).step.id, 'ask');
  assert.equal(nextStepAction(c, l, {}), null);
  // Steps whose way isn't known yet are still to do, not "not needed".
  assert.equal(stepStatus(c, at(l, 'b'), l), 'todo');
});

test('answer A goes on in order, then by next to the join; the other branch and the step after check are off the way', () => {
  const l = lib();
  const c = blank();
  doneAll(c, 'start', 'ask');
  setManual(c, 'route', 'A');
  assert.deepEqual(casePath(c, l), ['start', 'ask', 'a', 'join', 'check', 'done']);
  assert.deepEqual(statuses(c, l), { start: 'done', ask: 'done', a: 'todo', b: 'skipped', join: 'todo', check: 'todo', after: 'skipped', done: 'todo' });
  assert.equal(notNeededWhy(c, l, at(l, 'b'), (k) => k), 'This case answered A at “ask”.');
  assert.equal(notNeededWhy(c, l, at(l, 'start'), (k) => k), '', 'on the way: no reason');
  assert.equal(notNeededWhy(blank(), { ...l, steps: [guide('x', { end: true }), guide('y')] }, guide('y'), (k) => k), NOT_ON_WAY, 'past an end: no answer to name');
  assert.equal(wayQuestion(c, l, at(l, 'ask')), null);
  assert.equal(nextStepAfter(c, l, at(l, 'ask')).id, 'a');
  doneAll(c, 'a');
  assert.equal(nextStepAfter(c, l, at(l, 'a')).id, 'join');
  assert.equal(currentStep(c, l, null).step.id, 'join');
});

test('answer B goes to its own step; a value that is neither answer goes the decision step’s own way', () => {
  const l = lib();
  const c = blank();
  setManual(c, 'route', 'B');
  assert.deepEqual(casePath(c, l), ['start', 'ask', 'b', 'join', 'check', 'done']);
  assert.equal(stepStatus(c, at(l, 'a'), l), 'skipped');
  setManual(c, 'route', 'something else');
  assert.deepEqual(casePath(c, l), ['start', 'ask', 'a', 'join', 'check', 'done']);
  // Changing the answer changes the way at once.
  setManual(c, 'route', 'B');
  assert.equal(stepStatus(c, at(l, 'b'), l), 'todo');
});

test('every step on the way done: the case can finish, though steps off it were never done', () => {
  const l = lib();
  const c = blank();
  setManual(c, 'route', 'B');
  doneAll(c, 'start', 'ask', 'b', 'join', 'check', 'done');
  assert.equal(currentStep(c, l, null), null);
  assert.equal(nextStepAction(c, l, {}).kind, 'finish');
});

test('going back opens the decision again: its answer goes with the round, and the way stops there until it is answered again', () => {
  const l = lib();
  const c = blank();
  setManual(c, 'route', 'A');
  doneAll(c, 'start', 'ask', 'a', 'join');
  const round = goBack(c, l, 'check', '2026-12-14T01:00:00.000Z');
  assert.deepEqual(round.manual, { route: 'A' });
  assert.equal(c.manual.route, undefined);
  assert.equal(caseWay(c, l).stopped, 1);
  assert.equal(currentStep(c, l, null).step.id, 'ask');
  setManual(c, 'route', 'B');
  assert.equal(stepStatus(c, at(l, 'b'), l), 'todo');
  assert.equal(stepStatus(c, at(l, 'a'), l), 'skipped');
});

test('a bookmark keeps the way (step ids only); resumed with no values, the case follows it to the same place', () => {
  const l = lib();
  const wait = { ...guide('wait', { wait: { days: 7 } }) };
  l.steps.splice(5, 0, wait); // join → wait → check
  const c = blank();
  setManual(c, 'route', 'B');
  doneAll(c, 'start', 'ask', 'b', 'join');
  const b = bookmarkOf(c, l, wait, '2026-12-14', 'b-1');
  assert.deepEqual(b.path, ['start', 'ask', 'b', 'join', 'wait', 'check', 'done']);
  assert.equal(JSON.stringify(b).includes('"B"'), false, 'no value of the case');
  // Resumed: the answer went with the case, so the way is the path's.
  const r = blank();
  resumeSteps(r, l, b, '2026-12-21T00:00:00.000Z');
  assert.equal(r.manual.route, undefined);
  assert.equal(stepStatus(r, at(l, 'a'), l), 'skipped');
  assert.equal(stepStatus(r, at(l, 'b'), l), 'done');
  assert.equal(currentStep(r, l, null).step.id, 'check');
  // An answer given again after the Resume is the case's own and goes first.
  setManual(r, 'route', 'A');
  assert.equal(stepStatus(r, at(l, 'a'), l), 'todo');
  // Going back after a Resume drops the path from the target on, so the decision is asked again.
  delete r.manual.route;
  goBack(r, l, 'check', '2026-12-21T01:00:00.000Z');
  assert.deepEqual(r.path, ['start', 'ask']);
  assert.equal(wayQuestion(r, l, at(l, 'ask')), 'route');
});

test('a bookmark of steps with no jumps keeps the way too: every step, in order', () => {
  const l = { fields: {}, profiles: [], forms: {}, fill: [], steps: [guide('x'), guide('w', { wait: { days: 1 } })] };
  assert.deepEqual(bookmarkOf(blank(), l, l.steps[1], '2026-12-14', 'b-2').path, ['x', 'w']);
});

test('a flow drafted from a graph procedure: a case answers its first decision, and only that answer’s way is to do', async () => {
  await import('../../extension/lib/extract.js');
  await import('../../extension/lib/locators.js');
  const { readFileSync } = await import('node:fs');
  const { draftFromProcedure } = await import('../../extension/lib/procedures.js');
  const { compileFlow } = await import('../../extension/lib/flows.js');
  const { indexLibrary } = await import('../../extension/lib/library.js');
  const proc = JSON.parse(readFileSync(new URL('../../fixtures/procedures/valid/joins.json', import.meta.url), 'utf8'));
  const { flow } = draftFromProcedure(proc, { at: '2026-12-14T00:00:00.000Z' });
  const files = compileFlow(flow).files;
  // A draft's email has no words yet: the maintainer writes them before it is published.
  for (const s of files['steps.json'].steps) if (s.role === 'email') s.email = { ...s.email, subject: 'Signed form' };
  const l = indexLibrary({ files }, { approvedHosts: [] });
  assert.equal(l.steps.length, files['steps.json'].steps.length);
  assert.equal(isGraphSteps(l), true);
  const ask = l.steps.find((s) => s.go);
  assert.ok(ask, 'a step that asks the first decision');
  const c = { ...blank(), forms: Object.keys(l.forms).map((id) => ({ id, version: 'v1' })) };
  assert.equal(wayQuestion(c, l, ask), ask.go.field);
  const ways = {};
  for (const answer of l.fields[ask.go.field].options) {
    setManual(c, ask.go.field, answer);
    ways[answer] = casePath(c, l);
    assert.equal(wayQuestion(c, l, ask), null);
    // Every step is on the way, off it, or past a decision still to answer; none off it is to do.
    for (const s of l.steps) if (onCaseWay(c, l, s) === false) assert.equal(stepStatus(c, s, l), 'skipped', s.id);
  }
  assert.notDeepEqual(ways.Yes, ways.No);
});
