// Grounding a graph flow (docs/plans/graph-procedures.md, step 4): each page on its own, wherever a case reaches it
// from, with the date it was first grounded; and what the assistant's files say of a page for a case's answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure, flowRoutes, markGrounded } from '../../extension/lib/procedures.js';
import { exportFlow, flowWay, importFlow, journeyOf, procedureLink, reachOf, routesOfFlow, validateFlow } from '../../extension/lib/flows.js';
import { decisionFieldsOf, routeMark } from '../../extension/lib/assistant/flowfiles.js';

const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const drafted = (f) => draftFromProcedure(fixture(f), { at: '2026-01-01T00:00:00.000Z' }).flow;
const asks = (flow) => journeyOf(flow).find((p) => p.go);

test('a flow’s routes are its pages, each grounded on its own, from a procedure with no joins too', () => {
  const flow = drafted('joins.json');
  const routes = flowRoutes(flow, (p) => p.role === 'guide');
  const top = flow.pages.filter((p) => !p.parent);
  assert.equal(routes.length, top.length);
  for (const r of routes) {
    assert.equal(r.key, `page:${r.page}`);
    assert.deepEqual(r.pages, [r.page]);
    assert.equal(r.grounded, flow.pages.find((p) => p.id === r.page).role === 'guide');
  }
  const tree = draftFromProcedure(JSON.parse(readFileSync(new URL('../../demo/library/procedures/northshire-handbook/hardship-fund.json', import.meta.url), 'utf8')), { at: '2026-01-01T00:00:00.000Z' }).flow;
  assert.ok(flowRoutes(tree, () => true).every((r) => r.page && r.grounded));
  assert.equal(flowRoutes(tree, () => true).length, tree.pages.filter((p) => !p.parent).length);
});

test('markGrounded keeps the date each page was first grounded, and keeps it once the page breaks', () => {
  const flow = drafted('joins.json');
  const [a, b] = flow.pages.filter((p) => !p.parent);
  let ok = new Set([a.id]);
  assert.equal(markGrounded(flow, flowRoutes(flow, (p) => ok.has(p.id)), '2026-12-01'), true);
  assert.deepEqual(flow.procedure.groundedPages, [{ page: a.id, on: '2026-12-01' }]);
  assert.equal(flow.procedure.grounded, undefined);
  ok = new Set([b.id]);
  markGrounded(flow, flowRoutes(flow, (p) => ok.has(p.id)), '2026-12-14');
  assert.deepEqual(flow.procedure.groundedPages, [{ page: a.id, on: '2026-12-01' }, { page: b.id, on: '2026-12-14' }]);
  // A visited page broken later is still visited: a problem, not a page no case has reached.
  const again = flowRoutes(flow, () => false);
  assert.equal(again.find((r) => r.page === a.id).visited, true);
  assert.equal(again.find((r) => r.page === a.id).on, '2026-12-01');
  assert.equal(markGrounded(flow, again, '2026-12-15'), false);
});

test('the pages’ dates go with the flow file and come back on import; nothing else of a case', () => {
  const flow = drafted('joins.json');
  flow.procedure.groundedPages = [{ page: flow.pages[0].id, on: '2026-12-01' }, { page: 7, on: 'x' }, { page: 'p', on: 'yesterday' }];
  assert.deepEqual(procedureLink(flow.procedure).groundedPages, [{ page: flow.pages[0].id, on: '2026-12-01' }]);
  const back = importFlow(JSON.parse(JSON.stringify(exportFlow(flow))));
  assert.deepEqual(back.procedure.groundedPages, [{ page: back.pages[0].id, on: '2026-12-01' }]);
});

test('a case’s way through a graph flow from its answers, and what each page can reach', () => {
  const flow = drafted('joins.json');
  const q = asks(flow);
  const none = flowWay(flow, () => undefined);
  assert.equal(none.stopped.id, q.id);
  const reach = reachOf(flow);
  const order = journeyOf(flow);
  for (const p of order) assert.ok(reach.get(p.id).has(p.id));
  // The first page reaches every page a case can reach; a way for an answer is within it.
  for (const answer of Object.keys(q.go.to)) {
    const way = flowWay(flow, (k) => (k === q.go.field ? answer : 'No'));
    for (const id of way.on) assert.ok(reach.get(order[0].id).has(id), id);
  }
});

test('the assistant’s files: a graph’s decisions are its pages’ go fields; a page is on, if or another way', () => {
  const flow = drafted('joins.json');
  const q = asks(flow);
  assert.ok(decisionFieldsOf(flow).has(q.go.field));
  const order = journeyOf(flow);
  // No answers yet: the pages up to the decision are on the way; those after it are "if" the answer that leads there.
  const before = order.slice(0, order.indexOf(q) + 1);
  for (const p of before) assert.equal(routeMark(flow, p, { route: { answers: [] } }).mark, 'on', p.id);
  const after = order.slice(order.indexOf(q) + 1);
  const marks = after.map((p) => routeMark(flow, p, { route: { answers: [] } }));
  assert.ok(marks.some((m) => m.mark === 'if' && m.open[0].field === q.go.field));
  // An answer: the pages its way takes are on; any other is another way, or past a later decision not answered yet.
  const answer = Object.keys(q.go.to)[0];
  const route = { answers: [{ field: q.go.field, value: answer }] };
  const way = flowWay(flow, (k) => (k === q.go.field ? answer : undefined));
  for (const p of order) {
    const m = routeMark(flow, p, { route }).mark;
    if (way.on.has(p.id)) assert.equal(m, 'on', p.id);
    else assert.ok(['if', 'other'].includes(m), `${p.id} ${m}`);
  }
  // Locked pages are locked whatever the route.
  assert.equal(routeMark(flow, order.at(-1), { route, locked: new Set([order.at(-1).id]) }).mark, 'locked');
});

test('validateFlow on a graph flow: a page is not visited yet until it is grounded, each on its own', () => {
  const flow = drafted('joins.json');
  assert.ok(routesOfFlow(flow).every((r) => r.page));
  const todo = () => new Set(validateFlow(flow).filter((i) => i.level === 'todo').map((i) => i.pageId));
  const before = todo();
  const made = flow.pages.filter((p) => ['input', 'output'].includes(p.role));
  assert.ok(made.length >= 2, 'pages to make');
  for (const p of made) assert.ok(before.has(p.id), p.id);
  // One page grounded once (dated): it isn't "not visited yet" any more; the others still are. On a tree, one route
  // grounded would take every page on it.
  flow.procedure.groundedPages = [{ page: made[0].id, on: '2026-12-01' }];
  const after = todo();
  assert.equal(after.has(made[0].id), false);
  for (const p of made.slice(1)) assert.ok(after.has(p.id), p.id);
});
