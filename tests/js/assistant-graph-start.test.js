// The assistant on a large graph flow (docs/plans/graph-procedures.md, *The assistant*): with no case open it still
// grounds one route a stretch at a time, so the start is the stretch and not the whole process; and a request the
// endpoint turns away as busy (429, a limit on tokens a minute) is sent once more after the wait it asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { buildGraphFixture } from '../../tools/build-graph-fixture.mjs';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { flowIndex } from '../../extension/lib/assistant/flowfiles.js';
import { BUSY_WAIT, CHARS_PER_TOKEN, busyWait, meteredFetch } from '../../extension/lib/assistant/context.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, makeHost, PROMPT } from './helpers/assistant.js';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const large = () => {
  const { doc } = buildGraphFixture('large', 1);
  return { doc, flow: draftFromProcedure(doc, { at: '2026-12-15T00:00:00.000Z' }).flow };
};
const firstMessage = (gw) => gw.requests[0].body.messages[0].content.map((c) => c.text ?? '').join('');

test('with no case open, a graph flow is grounded along a route: the start is the stretch, not the whole process', async () => {
  const { doc, flow } = large();
  const whole = (procedureText(doc).length + flowIndex(flow).length) / CHARS_PER_TOKEN;
  assert.ok(whole > 60000, `whole, the procedure and flow are ${Math.round(whole)} tokens`);
  const gw = scriptedGateway([{ text: 'Which answer does the case take?' }]);
  const host = makeHost({ flow, api: 'anthropic-messages', gateway: gw.fetch, systems: {} });
  const session = createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT });
  const r = await session.start();
  assert.equal(r.ok, true, r.error);
  const first = firstMessage(gw);
  assert.match(first, /one route at a time: no case is open, so ask me which answer to take at each decision/);
  assert.match(first, /## The stretch you are grounding, with a case/);
  assert.match(first, /This flow is a graph of \d+ pages: you see only the stretch/);
  assert.ok(first.length / CHARS_PER_TOKEN < 3000, `the start is ${Math.round(first.length / CHARS_PER_TOKEN)} tokens`);
  // What the person let in is the stretch too: the procedure's steps on it, not all 900.
  const parts = host.previews.find((p) => p.purpose === 'assistant-start').parts;
  assert.ok(parts.find((p) => p.id === 'procedure').text.length < procedureText(doc).length / 20);
});

test('busyWait: Retry-After in seconds or as a date, none or nonsense the default, never past the longest', () => {
  const res = (v) => ({ headers: { get: (k) => (k === 'retry-after' ? v : null) } });
  assert.equal(busyWait(res('20')), 20000);
  assert.equal(busyWait(res(null)), BUSY_WAIT.none);
  assert.equal(busyWait(res('soon')), BUSY_WAIT.none);
  assert.equal(busyWait(res('3600')), BUSY_WAIT.max);
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(busyWait(res('Tue, 15 Dec 2026 12:00:30 GMT'), now), 30000);
});

const reply = (status, headers = {}) => ({ status, ok: status < 300, headers: { get: (k) => headers[k] ?? null }, body: { cancel: async () => {} }, clone() { return { text: async () => '{}' }; } });

test('meteredFetch: a 429 waits as asked, says so, and the same request is sent once more; a second 429 is the answer', async () => {
  const sent = [];
  const answers = [reply(429, { 'retry-after': '20' }), reply(200)];
  const waits = [];
  const slept = [];
  const f = meteredFetch(async (url, init) => { sent.push([url, init.body]); return answers.shift(); }, () => {}, { onWait: (s) => waits.push(s), sleep: async (ms) => { slept.push(ms); } });
  const res = await f('https://ai.example/v1/messages', { method: 'POST', body: '{"a":1}' });
  assert.equal(res.status, 200);
  assert.deepEqual(sent, [['https://ai.example/v1/messages', '{"a":1}'], ['https://ai.example/v1/messages', '{"a":1}']]);
  assert.deepEqual(waits, [20]);
  assert.deepEqual(slept, [20000]);
  const twice = meteredFetch(async () => reply(429), () => {}, { sleep: async () => {} });
  assert.equal((await twice('u', { body: '{}' })).status, 429, 'once more only');
  // A body that can't be sent again isn't.
  let n = 0;
  const stream = meteredFetch(async () => { n++; return reply(429); }, () => {}, { sleep: async () => {} });
  await stream('u', { body: { getReader() {} } });
  assert.equal(n, 1);
});

test('meteredFetch: Stop during the wait ends it, and nothing more is sent', async () => {
  let n = 0;
  const ctl = new AbortController();
  const f = meteredFetch(async () => { n++; return reply(429, { 'retry-after': '30' }); }, () => {}, { onWait: () => ctl.abort(new Error('Stopped')) });
  await assert.rejects(f('u', { body: '{}', signal: ctl.signal }), /Stopped/);
  assert.equal(n, 1);
});

test('a conversation whose endpoint is busy once says so, waits and carries on', async () => {
  const { flow } = large();
  const gw = scriptedGateway([{ text: 'Carried on.' }]);
  let busy = true;
  const gateway = async (url, init) => {
    if (busy && String(url).includes('/messages')) { busy = false; return new Response('token limit exceeded', { status: 429, headers: { 'retry-after': '0' } }); }
    return gw.fetch(url, init);
  };
  const host = makeHost({ flow, api: 'anthropic-messages', gateway, systems: {} });
  const session = createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT });
  const r = await session.start();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(host.events.filter((e) => e.type === 'wait').map((e) => e.seconds), [0]);
  assert.equal(host.events.filter((e) => e.type === 'error').length, 0);
  assert.ok(host.events.some((e) => e.type === 'message' && e.text === 'Carried on.'));
});
