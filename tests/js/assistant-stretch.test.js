// The assistant on a graph (docs/plans/graph-procedures.md, step 6): while grounding with a case it sees the stretch,
// not the whole flow: the pages on the case's way from the first not grounded to the next grounded one, the decision
// the way stops at with where each answer goes, their fields, checks and procedure steps. A tree is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { STRETCH_MAX, flowFiles, flowIndex, graphScope } from '../../extension/lib/assistant/flowfiles.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { buildGraphFixture } from '../../tools/build-graph-fixture.mjs';

const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const drafted = (doc) => draftFromProcedure(doc, { at: '2026-01-01T00:00:00.000Z' }).flow;
const joins = drafted(fixture('joins.json'));
const asks = Object.keys(joins.fields).find((k) => joins.pages.some((p) => p.go?.field === k));
const grounding = (answers = [], locked = []) => ({ route: { answers: answers.map((value) => ({ field: asks, value })), caseId: 'c1' }, locked: new Set(locked) });

test('the stretch: the way from the first page not grounded, up to a decision not answered, with where each answer goes', () => {
  const s = graphScope(joins, grounding());
  assert.deepEqual(s.stretch, ['p-s1']);
  assert.equal(s.stopped.id, 'p-s1');
  assert.deepEqual([...s.ahead], [['No', 'p-s3'], ['', 'p-s5']], 'No jumps; any other answer goes the page’s own way');
  assert.deepEqual([...s.pages].sort(), ['p-s1', 'p-s3', 'p-s5']);
  assert.ok(s.steps.has('s2'), 'the decision’s own step');
});

test('answered, the stretch goes on along the way; grounded pages before it are left out and counted', () => {
  assert.deepEqual(graphScope(joins, grounding(['Yes'])).stretch, ['p-s1', 'p-s5', 'p-s8', 'p-s9']);
  assert.deepEqual(graphScope(joins, grounding(['No'])).stretch, ['p-s1', 'p-s3', 'p-s9']);
  const s = graphScope(joins, grounding(['Yes'], ['p-s1', 'p-s5']));
  assert.deepEqual(s.stretch, ['p-s8', 'p-s9']);
  assert.equal(s.before, 2);
  assert.equal(s.stopped, null);
  // It ends at the next grounded page.
  assert.deepEqual(graphScope(joins, grounding(['Yes'], ['p-s8'])).stretch, ['p-s1', 'p-s5']);
});

test('a page grounded as it is but never locked (an email, a look at a page, a visit) doesn’t start the stretch', () => {
  // Case B of the arrears drive: the way's first pages were grounded by an earlier case, some of them not locked, and
  // the stretch began at the first of those, short of the page the case was doing by hand.
  const flow = structuredClone(joins);
  flow.pages.find((p) => p.id === 'p-s1').url = 'https://cm.example/case';
  const s = graphScope(flow, grounding(['Yes']));
  assert.deepEqual(s.stretch, ['p-s5', 'p-s8', 'p-s9']);
  assert.equal(s.before, 1);
});

test('the files are the stretch’s only: its pages with their steps’ words, its fields, and the index says so', () => {
  const files = flowFiles(joins, { grounding: grounding() });
  assert.deepEqual(Object.keys(files).filter((k) => k.includes('/pages/')).sort(), ['/flow/pages/p-s1.md', '/flow/pages/p-s3.md', '/flow/pages/p-s5.md']);
  assert.ok(files['/flow/flow.md'].includes('This flow has '));
  assert.ok(files['/flow/flow.md'].includes('Where the way stops'));
  assert.match(files['/flow/pages/p-s1.md'], /Step 1 \(s1\) is on it: visit, “Open the case”/);
  assert.ok(Object.keys(files).includes(`/flow/fields/${asks}.md`));
});

test('a procedure with no joins is grounded a stretch at a time too; a flow not being grounded is shown whole', () => {
  const tree = drafted(fixture('claim-review.json'));
  assert.ok(graphScope(tree, { route: { answers: [] }, locked: new Set() }).stretch.length, 'one model: a stretch of its way');
  assert.equal(graphScope(joins, {}), null);
  assert.equal(graphScope(tree, {}), null);
  assert.match(flowIndex(tree, { route: { answers: [] }, locked: new Set() }), /This flow has \d+ pages: you see only the stretch/);
  assert.ok(Object.keys(flowFiles(joins)).length > Object.keys(flowFiles(joins, { grounding: grounding() })).length);
});

test('the procedure the start gives: only the stretch’s steps, numbered as in the whole; next and end said', () => {
  const doc = fixture('joins.json');
  const whole = procedureText(doc);
  assert.match(whole, /“Yes” then goes on to s5/);
  assert.match(whole, /the route ends after it/);
  const part = procedureText(doc, { only: graphScope(joins, grounding()).steps });
  assert.match(part, /Only the steps of the stretch being grounded: 4 of/);
  assert.ok(part.includes('s5 · read'));
  assert.equal(part.includes('s8 ·'), false);
  assert.ok(part.length < whole.length);
});

test('a large process: the start and the files stay small, and quick', () => {
  for (const shape of ['large', 'wide']) {
    const flow = drafted(buildGraphFixture(shape, 1).doc);
    const g = { route: { answers: [], caseId: 'c1' }, locked: new Set() };
    const t0 = performance.now();
    const files = flowFiles(flow, g.route ? { grounding: g } : {});
    const ms = performance.now() - t0;
    const chars = Object.values(files).reduce((n, t) => n + t.length, 0);
    console.log(`${shape}: ${flow.pages.length} pages, the stretch's files ${chars} characters in ${Math.round(ms)} ms`);
    assert.ok(files['/flow/flow.md'].length < 20000, 'the index under about 5000 tokens');
    assert.ok(Object.keys(files).length <= 3 * STRETCH_MAX);
    assert.ok(ms < 3000);
  }
});
