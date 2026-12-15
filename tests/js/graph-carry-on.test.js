// Carrying on by itself (docs/plans/graph-procedures.md, step 5c): in a graph flow, Next and Go to run by
// themselves onto grounded steps only; everything that needs a person stops it; tree flows are unchanged. The
// sidebar runs a scheduled action once, after a pause, holds it when the step changes, and stops when the same
// action comes round again.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { clipsByItself, markStep, runsByItself } from '../../extension/lib/journey.js';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://extension.invalid/sidebar/sidebar.html' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
const { CARRY_ON_MS, carryOn, carryingOn, holdCarryOn, resetCarryOn, setCarryOnWhere } = await import('../../extension/sidebar/carry-on.js');

const step = (id, role, extra = {}) => ({ id, name: `Step ${id}`, role, ...(role === 'input' ? { profileId: `p-${id}` } : {}), ...extra });
// A graph flow: a page to read, grounded; one not grounded yet; a fetch; an instruction; a wait; a stop.
const graph = {
  fields: {},
  steps: [
    step('read', 'input', { next: 'fetch' }),
    step('fetch', 'fetch'),
    step('hand', 'input', { notVisited: true }),
    step('look', 'guide'),
    step('wait', 'guide', { wait: { days: 14 } }),
    step('stop', 'guide', { cut: true }),
    step('last', 'guide', { end: true }),
  ],
};
const tree = { fields: {}, steps: graph.steps.map(({ next, end, cut, ...s }) => s) };
const blank = () => ({ ref: 'R1', clips: [], steps: {}, filled: {}, submitted: {}, manual: {}, resolved: {}, resolvedOn: {}, excluded: [], forms: [], library: { flow: { id: 'f' } } });
const next = (to) => ({ kind: 'next', stepId: 'look', nextId: to });
const go = (at) => ({ kind: 'go', stepId: at, url: `https://example.test/${at}` });

test('Next runs by itself onto a grounded step, never onto one not grounded yet, a wait or a stop', () => {
  const c = blank();
  assert.equal(runsByItself(c, graph, next('read')), true);
  assert.equal(runsByItself(c, graph, next('fetch')), true);
  assert.equal(runsByItself(c, graph, next('hand')), false, 'a step not grounded yet is the caseworker’s');
  assert.equal(runsByItself(c, graph, next('wait')), false);
  assert.equal(runsByItself(c, graph, next('stop')), false);
  assert.equal(runsByItself(c, graph, next('nowhere')), false);
});

test('Go to runs by itself to a page Power Loader then reads, or one already done; never to an instruction to do', () => {
  const c = blank();
  assert.equal(runsByItself(c, graph, go('read')), true);
  assert.equal(runsByItself(c, graph, go('fetch')), true);
  assert.equal(runsByItself(c, graph, go('hand')), false);
  assert.equal(runsByItself(c, graph, go('look')), false, 'the caseworker does it on the page');
  markStep(c, 'look', true, '2026-12-14T09:00:00.000Z');
  assert.equal(runsByItself(c, graph, go('look')), true, 'done already: only passing through');
});

test('nothing else runs by itself; a flow with no jumps carries on the same way', () => {
  const c = blank();
  for (const kind of ['fill', 'clip', 'email', 'wait', 'back', 'carry-on', 'finish', 'fetch', 'on-page', 'needs', 'blocked']) {
    assert.equal(runsByItself(c, graph, { kind, stepId: 'read', nextId: 'fetch' }), false, kind);
  }
  assert.equal(runsByItself(c, graph, null), false);
  assert.equal(runsByItself(c, tree, next('read')), true, 'one model: a flow with no jumps too');
  assert.equal(runsByItself(c, tree, go('read')), true);
  assert.equal(runsByItself(c, tree, next('hand')), false, 'never onto a step not grounded yet');
});

test('a grounded page to read is clipped by itself, in any flow; not one not grounded yet', () => {
  const by = (lib, id) => clipsByItself(lib, lib.steps.find((s) => s.id === id));
  assert.equal(by(graph, 'read'), true);
  assert.equal(by(graph, 'hand'), false);
  assert.equal(by(graph, 'look'), false, 'not a page to read');
  assert.equal(by(tree, 'read'), true);
  assert.equal(clipsByItself(graph, null), false);
});

test('the sidebar runs a scheduled step once after a pause, holds it when the step changes, and stops on a repeat', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  resetCarryOn();
  let where = { caseId: 'case-1', pageId: 1, ended: false };
  setCarryOnWhere(() => where);
  try {
    const ran = [];
    const action = (id) => ({ kind: 'next', stepId: id, nextId: `${id}-next`, label: `Next: ${id}`, run: () => ran.push(id) });
    const case1 = { id: 'case-1', clips: [] };
    const case2 = { id: 'case-2', clips: [] };
    const data = { settings: { autoAdvance: true }, case: case1 };
    assert.equal(carryingOn(data), true, 'on when turned on');
    assert.equal(carryingOn({ ...data, settings: {} }), false, 'off by default');
    assert.equal(carryingOn({ ...data, settings: { autoAdvance: false } }), false);
    // Scheduled, and rendered again with the same action: runs once, after the pause.
    assert.equal(carryOn(case1, action('a')), 'soon');
    carryOn(case1, action('a'));
    mock.timers.tick(CARRY_ON_MS - 1);
    assert.deepEqual(ran, []);
    mock.timers.tick(1);
    assert.deepEqual(ran, ['a']);
    // The step changed before the pause ended (another render): the first never runs.
    carryOn(case1, action('b'));
    carryOn(case1, action('c'));
    mock.timers.tick(CARRY_ON_MS);
    assert.deepEqual(ran, ['a', 'c']);
    // Held (the caseworker left the Case tab): nothing runs.
    carryOn(case1, action('d'));
    holdCarryOn();
    mock.timers.tick(CARRY_ON_MS);
    assert.deepEqual(ran, ['a', 'c']);
    // The same action again in this case: nothing moved on, so it stops, in this case only.
    assert.equal(carryOn(case1, action('a')), 'stopped');
    mock.timers.tick(CARRY_ON_MS);
    assert.deepEqual(ran, ['a', 'c']);
    assert.equal(carryingOn(data), false);
    assert.equal(carryingOn({ ...data, case: case2 }), true, 'another case carries on');
    where = { ...where, caseId: 'case-2' };
    carryOn(case2, action('a'));
    mock.timers.tick(CARRY_ON_MS);
    assert.deepEqual(ran, ['a', 'c', 'a']);
  } finally {
    mock.timers.reset();
  }
});
