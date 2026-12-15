// Starting the assistant with a request (✦ Assistant tab's box): the start leads with what the person typed, which
// goes through the start's preview like the rest; no route is grounded and no page is locked, so a flow already built
// can be changed; and a large graph's start stays small.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { CHARS_PER_TOKEN } from '../../extension/lib/assistant/context.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { buildGraphFixture } from '../../tools/build-graph-fixture.mjs';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { bundle, makeHost, PROMPT, draftOf, pageWrite } from './helpers/assistant.js';
import { pageOf } from '../../extension/lib/flows.js';
import { canonical } from '../../extension/lib/hash.js';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const firstMessage = (gw) => JSON.stringify(gw.requests[0].body.messages.find((m) => m.role === 'user').content);
const told = (gw, n) => JSON.stringify(gw.requests[n].body.messages.slice(-3));

const WHEN = { field: 'tenancyRef', is: 'present' };
// Rent support review with its tenancy page made and tested: a flow built, as far as that page goes.
function built() {
  const flow = draftOf();
  const p = pageOf(flow, 'p-s15');
  const profile = { id: 'harbour/p-s15', match: ['http://localhost:8787/demo/harbour/*'], fields: { monthlyRent: '#rent' } };
  p.draft = { kind: 'extract', profile, tested: { ok: true, fields: {}, leaks: [], snapshot: canonical(profile) } };
  flow.fields.monthlyRent.bound = { page: 'p-s15', label: 'Monthly rent (£)' };
  return flow;
}
function conversation(flow, request, script, options = {}) {
  const gw = scriptedGateway(script);
  const host = makeHost({ flow, gateway: gw.fetch, ...options });
  return { gw, host, session: createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT, request }) };
}

test('a request: the start leads with it, shown first in the preview; a page made and tested can be changed', async () => {
  const flow = built();
  const { gw, host, session } = conversation(flow, '  Only show the tenancy page when there is a tenancy reference  ', [
    { calls: [pageWrite('p-s15', { when: WHEN })] },
    { text: 'The tenancy page is shown only with a tenancy reference now.' },
  ]);
  const r = await session.start();
  assert.equal(r.ok, true, r.error);
  const start = host.previews.find((p) => p.purpose === 'assistant-start');
  assert.deepEqual(start.parts[0], { id: 'request', text: 'Only show the tenancy page when there is a tenancy reference' });
  const first = firstMessage(gw);
  assert.match(first, /Do what I ask here, and only that[^"]*\\n\\nOnly show the tenancy page when there is a tenancy reference\\n\\nHere is what I let you see/);
  assert.ok(!/Help me ground this draft flow/.test(first));
  assert.ok(!/locked/.test(first), 'no page marked locked');
  assert.deepEqual(pageOf(host.flowNow, 'p-s15').step.when, WHEN);
  assert.ok(!/locked/.test(told(gw, 1)));
  assert.equal(session.changes.length, 1);
});

test('without a request, the same page is refused as before', async () => {
  const flow = built();
  const { gw, host, session } = conversation(flow, '', [{ calls: [pageWrite('p-s15', { when: WHEN })] }, { text: 'It is locked.' }]);
  assert.equal((await session.start()).ok, true);
  assert.ok(!host.previews.find((p) => p.purpose === 'assistant-start').parts.some((p) => p.id === 'request'));
  assert.match(firstMessage(gw), /Help me ground this draft flow/);
  assert.match(told(gw, 1), /is made and tested for an earlier route, so it is locked|isn’t in the stretch you are grounding/, 'refused');
  assert.equal(canonical(pageOf(host.flowNow, 'p-s15')), canonical(pageOf(flow, 'p-s15')));
});

test('what the person redacts in their request is sent as a placeholder, and stays one in what follows', async () => {
  const { gw, session } = conversation(built(), 'Add a step to email Maria Kowalska about the review', [{ text: 'The procedure can’t be changed.' }], {
    decide: (req) => (req.purpose === 'assistant-start' ? { redact: ['Maria Kowalska'] } : 'accept'),
  });
  assert.equal((await session.start()).ok, true);
  const sent = gw.requests.map((r) => r.raw).join('\n');
  assert.ok(!sent.includes('Maria Kowalska'));
  assert.match(firstMessage(gw), /Add a step to email <redacted:[^>]+> about the review/);
});

test('a request on a large graph: no route grounded, and the start stays small', async () => {
  const { doc } = buildGraphFixture('large', 1);
  const flow = draftFromProcedure(doc, { at: '2026-12-15T00:00:00.000Z' }).flow;
  const { gw, session } = conversation(flow, 'Change step 4’s wording', [{ text: 'Done.' }], { api: 'anthropic-messages', systems: {} });
  assert.equal((await session.start()).ok, true);
  const first = firstMessage(gw);
  assert.ok(!/one route at a time/.test(first));
  assert.ok(!/The stretch you are grounding/.test(first));
  assert.match(first, /The procedure is long/);
  assert.ok(first.length / CHARS_PER_TOKEN < 20000, `the start is ${Math.round(first.length / CHARS_PER_TOKEN)} tokens`);
});

test('a flow with no procedure: the request leads, and no route is grounded', async () => {
  const flow = { ...draftOf(), procedure: null };
  const { gw, session } = conversation(flow, 'Add a step to note the tenancy type', [{ text: 'Which page shows it?' }]);
  assert.equal((await session.start()).ok, true);
  const first = firstMessage(gw);
  assert.match(first, /Do what I ask here[^"]*Add a step to note the tenancy type/);
  assert.ok(!/Help me build this flow/.test(first));
  const tools = JSON.stringify(gw.requests[0].body.tools);
  assert.ok(!/decision: when grounding a route with a case/.test(tools), 'no decision to ask: no route');
});

test('resumed or grounding a route with a case: a request is ignored', async () => {
  const flow = built();
  const gw = scriptedGateway([{ text: 'Carrying on.' }]);
  const host = makeHost({ flow, gateway: gw.fetch });
  const session = createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT, resumed: true, request: 'Rename it' });
  assert.equal((await session.start()).ok, true);
  assert.match(firstMessage(gw), /Help me carry on grounding/);
  assert.ok(!/Rename it/.test(firstMessage(gw)));
});
