// Carrying on by itself kept safe (docs/plans/one-model.md, Phase 1 items 8 to 12): Stop is saved with the case, a
// second round carries on again, nothing runs in another case or tab or once the case has ended or the steps card
// isn't drawn, Stop cancels an auto-clip about to happen, and a possible different person stops it.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://extension.invalid/sidebar/sidebar.html' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
const { CARRY_ON_MS, beginDraw, carryOn, carryingOn, endDraw, resetCarryOn, setCarryOnWhere } = await import('../../extension/sidebar/carry-on.js');

let ran, where;
const action = (id) => ({ kind: 'next', stepId: id, nextId: `${id}-next`, label: `Next: ${id}`, run: () => ran.push(id) });
const kase = (id, more = {}) => ({ id, clips: [], ...more });
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  resetCarryOn();
  ran = [];
  where = { caseId: 'case-1', pageId: 7, ended: false };
  setCarryOnWhere(() => where);
});
afterEach(() => mock.timers.reset());

test('8. Stop is saved with the case: it holds after a reload and when another case carries on', () => {
  const c1 = kase('case-1');
  const stops = [];
  carryOn(c1, action('a'));
  mock.timers.tick(CARRY_ON_MS);
  assert.equal(carryOn(c1, action('a'), { stop: (c) => stops.push(c.id) }), 'stopped');
  assert.deepEqual(stops, ['case-1'], 'the stop is handed on to be saved with the case');
  // Another case carries on meanwhile: case-1 stays stopped.
  where = { ...where, caseId: 'case-2' };
  carryOn(kase('case-2'), action('x'));
  mock.timers.tick(CARRY_ON_MS);
  assert.deepEqual(ran, ['a', 'x']);
  assert.equal(carryingOn({ settings: { autoAdvance: true }, case: c1 }), false);
  // The sidebar reloads: only the case's own mark is left, and it is enough.
  resetCarryOn();
  assert.equal(carryingOn({ settings: { autoAdvance: true }, case: c1 }), true, 'nothing saved: carries on');
  assert.equal(carryingOn({ settings: { autoAdvance: true }, case: kase('case-1', { carryOnStopped: true }) }), false, 'saved with the case: stopped');
  // Stop and its way back are saved by the sidebar's notice.
  const src = readFileSync(new URL('../../extension/sidebar/carry-on.js', import.meta.url), 'utf8');
  assert.match(src, /cs\.carryOnStopped = true/);
  assert.match(src, /delete cs\.carryOnStopped/);
  const steps = readFileSync(new URL('../../extension/sidebar/steps.js', import.meta.url), 'utf8');
  assert.match(steps, /carryOn\(c, main, \{ stop: .*cs\.carryOnStopped = true/);
});

test('9. a second round, after Go back, carries on again through the same steps', () => {
  const c = kase('case-1');
  carryOn(c, action('a'));
  mock.timers.tick(CARRY_ON_MS);
  const again = kase('case-1', { rounds: [{ n: 2, from: 'b', to: 'a' }] });
  assert.equal(carryOn(again, action('a')), 'soon');
  mock.timers.tick(CARRY_ON_MS);
  assert.deepEqual(ran, ['a', 'a']);
  // In the same round, the same action again still stops.
  assert.equal(carryOn(again, action('a')), 'stopped');
});

test('10. nothing runs once the case has changed or ended, on another tab, or with the steps card not drawn', () => {
  const c = kase('case-1');
  for (const change of [{ caseId: 'case-2' }, { ended: true }, { pageId: 8 }]) {
    carryOn(c, action('a'));
    where = { ...where, ...change };
    mock.timers.tick(CARRY_ON_MS);
    where = { caseId: 'case-1', pageId: 7, ended: false };
  }
  assert.deepEqual(ran, []);
  // A render that doesn't draw the steps card (an error, another tab, the case gone) holds what was scheduled.
  beginDraw(); carryOn(c, action('b')); endDraw();
  beginDraw(); endDraw();
  mock.timers.tick(CARRY_ON_MS);
  assert.deepEqual(ran, []);
  // Drawn again and again with the same step: it runs.
  beginDraw(); carryOn(c, action('b')); endDraw();
  beginDraw(); carryOn(c, action('b')); endDraw();
  mock.timers.tick(CARRY_ON_MS);
  assert.deepEqual(ran, ['b']);
  // The case ends: everything is forgotten (sidebar resetCaseViews()).
  carryOn(c, action('c'));
  resetCarryOn();
  mock.timers.tick(CARRY_ON_MS);
  assert.deepEqual(ran, ['b']);
  const sidebar = readFileSync(new URL('../../extension/sidebar/sidebar.js', import.meta.url), 'utf8');
  assert.match(sidebar, /function resetCaseViews\(\) \{\n {2}resetCarryOn\(\);/);
  assert.match(sidebar, /beginDraw\(\);[\s\S]*endDraw\(\);/);
});

test('11. Stop cancels an auto-clip about to happen: the clip’s wait asks again whether it is carrying on', () => {
  const sidebar = readFileSync(new URL('../../extension/sidebar/sidebar.js', import.meta.url), 'utf8');
  const still = /const still = \(\) => ([\s\S]*?);\n/.exec(sidebar)[1];
  assert.match(still, /data\.settings\?\.autoClip \|\| carryingOn\(data\)/);
  // What it asks: stopped in this case, not carrying on.
  assert.equal(carryingOn({ settings: { autoAdvance: true }, case: kase('case-1', { carryOnStopped: true }) }), false);
});

test('12. an unconfirmed “This may be a different person” stops it until it is confirmed', () => {
  const warned = kase('case-1', { clips: [{ id: 'k1', identity: { mismatched: ['dob'] } }] });
  assert.equal(carryingOn({ settings: { autoAdvance: true }, case: warned }), false);
  const confirmed = kase('case-1', { clips: [{ id: 'k1', identity: { mismatched: ['dob'], confirmed: true } }] });
  assert.equal(carryingOn({ settings: { autoAdvance: true }, case: confirmed }), true);
});
