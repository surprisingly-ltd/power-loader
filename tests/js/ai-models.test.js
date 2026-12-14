// The organisation's list of models (policy gateway.models) and Claude behind a Bedrock InvokeModel API
// (api bedrock-invoke): the list as the extension reads it, Settings showing only a choice of model and the key,
// the ✦ requests and the tool-calling check in each model's own api, the AWS event stream read back as the
// Messages API's events, and the policy checker.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { getPolicy, resolvePolicy, useBuiltInPolicy } from '../../extension/lib/policy.js';
import {
  AI_ACK, AI_DEFAULTS, NO_ORG_MODEL_TEXT, aiReady, assistantConfig, connectionConfig, endpointPatterns, keyScope, orgModels, toolCallingCheck, withPolicy,
} from '../../extension/lib/ai/settings.js';
import { checkToolCalling, complete } from '../../extension/lib/ai/client.js';
import { asMessagesApi, bedrockBody, bedrockEndpoint, bedrockFetch, eventStreamAsSse, eventStreamReader } from '../../extension/lib/ai/bedrock.js';
import { approve, prepare } from '../../extension/lib/ai/boundary.js';
import { effectiveSettings } from '../../extension/lib/privacy-detect.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { checkPolicy, explainPolicy, trySetting } from '../../tools/policy.mjs';
import { chunkFrame, eventFrame } from '../tools/fake-gateway.mjs';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'moz-extension://x/sidebar/sidebar.html' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node });
const { aiSettingsCard } = await import('../../extension/sidebar/ai-settings.js');
const { draw } = await import('./helpers/draw.js');

const GATEWAY = 'https://ai.example.gov.uk';
const MODELS = [
  { name: 'Claude Sonnet', model: 'bedrock/claude-sonnet', api: 'bedrock-invoke', baseUrl: `${GATEWAY}/bedrock` },
  { name: 'Fast', model: 'openai/fast', api: 'openai-completions', baseUrl: `${GATEWAY}/v1` },
];
const INVOKE = `${GATEWAY}/bedrock/model/bedrock%2Fclaude-sonnet/invoke`;
const STREAM = `${INVOKE}-with-response-stream`;
const org = (policy) => ({ schema: 'powerloader-policy/1', name: 'Example Council', build: { id: 'powerloader@example.gov.uk', updateUrl: 'https://addons.example.gov.uk/u.json' }, policy });
const listed = (gateway = {}, extra = {}) => org({ gateway: { models: MODELS, ...gateway }, ...extra });
const synthetic = (text = 'Call the report tool with the word OK.') => approve(prepare({ purpose: 'test', parts: [{ id: 't', kind: 'text', text }], compose: (s) => [{ role: 'user', content: s.t }] },
  { known: [], patterns: [], settings: effectiveSettings(), model: { ready: true, required: false } }));

// A gateway with an OpenAI API at /v1 and a Bedrock InvokeModel API at /bedrock, as one fronting Bedrock has.
function gateway({ tools = true } = {}) {
  const requests = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, headers: new Headers(init.headers), body, redirect: init.redirect, credentials: init.credentials });
    if (url.endsWith('/v1/chat/completions')) return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
    if (url === INVOKE) {
      const content = body.tools && tools ? [{ type: 'tool_use', id: 't1', name: 'report', input: { word: 'OK' } }] : [{ type: 'text', text: 'OK' }];
      return new Response(JSON.stringify({ type: 'message', role: 'assistant', content, stop_reason: content[0].type === 'tool_use' ? 'tool_use' : 'end_turn' }));
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  return { requests, fetchFn };
}

function browserWith(settings, credential = { baseUrl: GATEWAY, key: 'my-key' }) {
  const local = { settings }, session = credential ? { aiCredential: credential } : {};
  const area = (d) => ({ get: async (keys) => structuredClone(Object.fromEntries((keys == null ? Object.keys(d) : [keys].flat()).filter((k) => k in d).map((k) => [k, d[k]]))), set: async (p) => Object.assign(d, structuredClone(p)), remove: async (k) => { delete d[k]; } });
  const granted = [];
  globalThis.browser = {
    storage: { local: area(local), session: area(session), managed: { get: async () => ({}) } },
    permissions: { contains: async () => true, request: async ({ origins }) => { granted.push(...origins); return true; } },
    runtime: { id: 'x', getURL: (p) => `moz-extension://x/${p}`, onMessage: { addListener() {} }, sendMessage: async () => true },
  };
  return { local, session, granted };
}
const saved = (ai = {}, extra = {}) => ({ schemaVersion: 1, clipMode: 'manual', aiConsent: AI_ACK, ai: { ...AI_DEFAULTS, baseUrl: `${GATEWAY}/bedrock`, ...ai }, ...extra });

const realFetch = globalThis.fetch;
afterEach(() => { useBuiltInPolicy(null); delete globalThis.browser; globalThis.fetch = realFetch; });

// ------------------------------------------------------------------ the list

test('the list as the extension reads it: chosen by name, the first when the name is gone, a broken entry left out', () => {
  const policy = resolvePolicy(listed({ baseUrl: `${GATEWAY}/v1` }));
  assert.ok(policy.locked.has('gateway.models'));
  assert.deepEqual(orgModels(policy).map((m) => [m.name, m.api, m.baseUrl]), [['Claude Sonnet', 'bedrock-invoke', `${GATEWAY}/bedrock`], ['Fast', 'openai-completions', `${GATEWAY}/v1`]]);
  // The caseworker's own address, model and api are never used: the model chosen is used whole.
  const mine = { ...AI_DEFAULTS, baseUrl: 'https://mine.example/v1', model: 'mine', api: 'anthropic-messages' };
  assert.deepEqual(['baseUrl', 'model', 'api', 'choice'].map((k) => withPolicy({ ...mine, choice: 'Fast' }, policy)[k]), [`${GATEWAY}/v1`, 'openai/fast', 'openai-completions', 'Fast']);
  assert.equal(withPolicy({ ...mine, choice: 'Gone' }, policy).choice, 'Claude Sonnet');
  // Malformed entries narrow: no api, an unknown api, a name given twice, no address; gateway.baseUrl fills one in.
  const odd = resolvePolicy(org({ gateway: { baseUrl: `${GATEWAY}/v1`, models: [{ name: 'A', model: 'a' }, { name: 'B', model: 'b', api: 'responses' }, { name: 'C', model: 'c', api: 'openai-completions' }, { name: 'C', model: 'd', api: 'openai-completions' }, 'x'] } }));
  assert.deepEqual(orgModels(odd).map((m) => [m.name, m.baseUrl]), [['C', `${GATEWAY}/v1`]]);
  const none = resolvePolicy(org({ gateway: { models: [{ name: 'A', model: 'a', api: 'openai-completions' }] } }));
  assert.deepEqual(orgModels(none), []);
  assert.throws(() => withPolicy(mine, none), new RegExp(NO_ORG_MODEL_TEXT));
  assert.equal(aiReady(saved(), none), false, 'nothing usable: the ✦ buttons aren’t offered');
  assert.equal(orgModels(resolvePolicy(org({}))), null, 'no list: the public build’s settings');
  // One key for the gateway; permission for every model at once.
  assert.equal(keyScope(withPolicy(mine, policy)), GATEWAY);
  assert.equal(keyScope(withPolicy(mine, resolvePolicy(org({})))), 'https://mine.example/v1');
  assert.deepEqual(endpointPatterns(mine, policy), ['https://ai.example.gov.uk/*']);
});

test('the connections: the ✦ requests and the assistant in the chosen model’s api, with the caseworker’s own key', async () => {
  useBuiltInPolicy(listed());
  browserWith(saved({ choice: 'Claude Sonnet' }));
  const star = await connectionConfig();
  assert.deepEqual([star.api, star.model, star.apiKey], ['bedrock-invoke', 'bedrock/claude-sonnet', 'my-key']);
  const a = await assistantConfig();
  assert.deepEqual([a.api, a.agentApi, a.endpoint, a.apiBase], ['bedrock-invoke', 'anthropic-messages', STREAM, `${GATEWAY}/bedrock`]);
  assert.notEqual(a.fetch, a.send, 'aquarium speaks the Messages API through the InvokeModel adapter');

  browserWith(saved({ choice: 'Fast' }));
  const fast = await assistantConfig();
  assert.deepEqual([fast.api, fast.agentApi, fast.endpoint], ['openai-completions', 'openai-completions', `${GATEWAY}/v1/chat/completions`]);

  browserWith(saved({ choice: 'Claude Sonnet' }), { baseUrl: `${GATEWAY}/v1`, key: 'old' });
  await assert.rejects(connectionConfig(), /Enter an API key/, 'a key saved for one address isn’t the gateway’s');
});

test('allowed.gateway.baseUrl is checked against the InvokeModel address itself', async () => {
  useBuiltInPolicy(listed({}, { allowed: { 'gateway.baseUrl': [`${GATEWAY}/v1/*`] } }));
  browserWith(saved({ choice: 'Claude Sonnet' }));
  await assert.rejects(connectionConfig(), /doesn’t allow this address/);
  await assert.rejects(assistantConfig(), /doesn’t allow this address/);
  useBuiltInPolicy(listed({}, { allowed: { 'gateway.baseUrl': [`${GATEWAY}/bedrock/*`] } }));
  assert.equal((await assistantConfig()).endpoint, STREAM);
});

// ------------------------------------------------------------------ requests

test('a ✦ request to a model behind InvokeModel: the Messages format, a bearer key, unstreamed', async () => {
  const gw = gateway();
  const payload = synthetic('Reply with OK.');
  const config = { ...AI_DEFAULTS, ...MODELS[0], choice: 'Claude Sonnet', apiKey: 'my-key' };
  assert.equal(await complete(payload, config, { fetchFn: gw.fetchFn }), 'OK');
  const [r] = gw.requests;
  assert.equal(r.url, INVOKE);
  assert.deepEqual([r.headers.get('authorization'), r.headers.get('x-api-key'), r.redirect, r.credentials], ['Bearer my-key', null, 'error', 'omit']);
  assert.deepEqual(r.body, { anthropic_version: 'bedrock-2023-05-31', max_tokens: 16000, messages: [{ role: 'user', content: 'Reply with OK.' }] });
  // maxTokens from the list; a model from the list over the Messages API; the public build's ✦ stay chat completions.
  await complete(payload, { ...config, maxTokens: 4096 }, { fetchFn: gw.fetchFn });
  assert.equal(gw.requests[1].body.max_tokens, 4096);
  const plain = gateway();
  await complete(payload, { ...config, choice: '', baseUrl: `${GATEWAY}/v1` }, { fetchFn: plain.fetchFn });
  assert.equal(plain.requests[0].url, `${GATEWAY}/v1/chat/completions`);
});

test('the ✦ messages in the Messages format: system apart, pictures as image blocks, the words unchanged', () => {
  assert.deepEqual(asMessagesApi([
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: [{ type: 'text', text: 'Read this.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBOR' } }] },
  ]), { system: 'Be brief.', messages: [{ role: 'user', content: [{ type: 'text', text: 'Read this.' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBOR' } }] }] });
  assert.deepEqual(bedrockBody({ model: 'm', stream: true, max_tokens: 5, messages: [] }, 'a-1, b-2'), { anthropic_version: 'bedrock-2023-05-31', max_tokens: 5, messages: [], anthropic_beta: ['a-1', 'b-2'] });
});

test('the tool-calling check through InvokeModel: a tool_use answer, and a gateway without it says so', async () => {
  const config = { ...AI_DEFAULTS, ...MODELS[0], choice: 'Claude Sonnet', apiKey: 'my-key' };
  const gw = gateway();
  assert.deepEqual(await checkToolCalling(synthetic(), config, { fetchFn: gw.fetchFn }), { ok: true });
  assert.equal(gw.requests[0].url, INVOKE);
  assert.equal(gw.requests[0].body.tools[0].name, 'report');
  assert.equal(gw.requests[0].body.model, undefined, 'the model is in the address');
  assert.deepEqual(await checkToolCalling(synthetic(), config, { fetchFn: gateway({ tools: false }).fetchFn }), { ok: false, why: 'The model answered without calling the tool' });
  const missing = async () => new Response('{"message":"Not Found"}', { status: 404 });
  assert.deepEqual(await checkToolCalling(synthetic(), config, { fetchFn: missing }), { ok: false, why: 'This gateway has no Bedrock InvokeModel API for this model at this address' });
});

// ------------------------------------------------------------------ the event stream

const EVENTS = [
  { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 3, output_tokens: 0 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hé 😀' } },
  { type: 'message_stop' },
];
const dripped = (bytes, size) => new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += size) c.enqueue(new Uint8Array(bytes.subarray(i, i + size))); c.close(); } });

test('the AWS event stream as the Messages API’s events, however its bytes arrive', async () => {
  const bytes = Buffer.concat(EVENTS.map(chunkFrame));
  const want = EVENTS.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  for (const size of [1, 5, 64, bytes.length]) assert.equal(await new Response(eventStreamAsSse(dripped(bytes, size))).text(), want, `${size} bytes at a time`);
  // An exception in the stream is the Messages API's error event; a stream cut part way is an error.
  const failed = Buffer.concat([chunkFrame(EVENTS[0]), eventFrame({ ':message-type': 'exception', ':exception-type': 'throttlingException', ':content-type': 'application/json' }, { message: 'Too many requests' })]);
  assert.match(await new Response(eventStreamAsSse(dripped(failed, 9))).text(), /event: error\ndata: \{"type":"error","error":\{"type":"throttlingException","message":"Too many requests"\}\}/);
  await assert.rejects(new Response(eventStreamAsSse(dripped(bytes.subarray(0, bytes.length - 3), 50))).text(), /stopped part way/);
  assert.throws(() => eventStreamReader().push(new Uint8Array([0, 0, 0, 4, 0, 0, 0, 9, 0, 0, 0, 0])), /can’t read/);
});

test('the SDK’s fetch: …/v1/messages sent as InvokeModel through the checked fetch, and nothing else sent', async () => {
  const sent = [];
  const send = async (url, init) => { sent.push({ url, init }); return new Response(Buffer.concat(EVENTS.map(chunkFrame)), { headers: { 'content-type': 'application/vnd.amazon.eventstream' } }); };
  const f = bedrockFetch({ baseUrl: `${GATEWAY}/bedrock`, model: 'bedrock/claude-sonnet', apiKey: 'my-key' }, send);
  const res = await f(`${GATEWAY}/bedrock/v1/messages?beta=true`, { method: 'POST', headers: { 'x-api-key': 'my-key', 'anthropic-version': '2023-06-01', 'anthropic-beta': 'x-1' }, body: JSON.stringify({ model: 'bedrock/claude-sonnet', stream: true, max_tokens: 9, messages: [], tools: [{ name: 't' }] }) });
  assert.equal(sent[0].url, STREAM);
  assert.deepEqual(sent[0].init.headers, { 'Content-Type': 'application/json', Accept: 'application/vnd.amazon.eventstream', Authorization: 'Bearer my-key' });
  assert.deepEqual(JSON.parse(sent[0].init.body), { anthropic_version: 'bedrock-2023-05-31', max_tokens: 9, messages: [], tools: [{ name: 't' }], anthropic_beta: ['x-1'] });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  assert.match(await res.text(), /^event: message_start\n/);
  for (const [url, init] of [[`${GATEWAY}/v1/messages`, { method: 'POST', body: '{}' }], [`${GATEWAY}/bedrock/v1/models`, { method: 'POST', body: '{}' }], [`${GATEWAY}/bedrock/v1/messages`, { method: 'GET' }]]) {
    await assert.rejects(f(url, init), /only sends to the remote AI’s own address/);
  }
  assert.equal(sent.length, 1);
});

// ------------------------------------------------------------------ Settings

test('Settings with the list: a choice of model by name and the key; no address, model or api to see', () => {
  const card = draw(aiSettingsCard({ data: { policy: resolvePolicy(listed()), settings: saved({ choice: 'Fast' }) }, act: {} }));
  assert.deepEqual([...card.querySelector('[data-key=ai-choice]').options].map((o) => [o.value, o.selected]), [['Claude Sonnet', false], ['Fast', true]]);
  for (const k of ['ai-baseUrl', 'ai-model', 'ai-api']) assert.equal(card.querySelector(`[data-key=${k}]`), null, `${k} isn’t shown`);
  assert.ok(card.querySelector('[data-key=ai-key]'));
  assert.doesNotMatch(card.textContent, /bedrock|\/v1|openai\/fast|InvokeModel|Messages API/);
  const one = draw(aiSettingsCard({ data: { policy: resolvePolicy(org({ gateway: { models: [MODELS[0]] } })), settings: {} }, act: {} }));
  assert.equal(one.querySelector('[data-key=ai-choice]'), null);
  assert.match(one.querySelector('[data-key=ai-choice-one]').textContent, /^Model: Claude Sonnet$/);
  const none = draw(aiSettingsCard({ data: { policy: resolvePolicy(org({ gateway: { models: [] } })), settings: {} }, act: {} }));
  assert.match(none.textContent, /None of your organisation’s models can be used/);
});

async function inCard(policyDoc, settings, key, click, { credential = null, gw = gateway() } = {}) {
  useBuiltInPolicy(policyDoc);
  const store = browserWith(settings, credential);
  registerStorageWriter();
  globalThis.fetch = gw.fetchFn;
  const data = { policy: await getPolicy({ fresh: true }), settings };
  let refreshed;
  const done = new Promise((resolve) => { refreshed = resolve; });
  const card = draw(aiSettingsCard({ data, act: { refresh: refreshed, render() {} } }));
  click(card, data);
  card.querySelector(`[data-key=${key}]`).click();
  await done;
  return { ...store, data, gw };
}

test('Settings with the list: Save keeps the choice and the key for the gateway; Test connection checks tool calling through InvokeModel', async () => {
  const fresh = { schemaVersion: 1, clipMode: 'manual', ai: { ...AI_DEFAULTS, baseUrl: '' } };
  const s = await inCard(listed(), fresh, 'ai-save', (card, data) => { data.aiForm.choice = 'Claude Sonnet'; data.aiForm.key = 'my-key'; data.aiForm.consent = true; });
  assert.equal(s.data.aiStatus, 'Saved. ✦ actions use Claude Sonnet, always after the preview.');
  assert.deepEqual(s.granted, ['https://ai.example.gov.uk/*']);
  assert.deepEqual(s.session.aiCredential, { baseUrl: GATEWAY, key: 'my-key' });
  assert.deepEqual(['choice', 'api', 'model'].map((k) => s.local.settings.ai[k]), ['Claude Sonnet', 'bedrock-invoke', 'bedrock/claude-sonnet']);

  const t = await inCard(listed(), s.local.settings, 'ai-test', () => {}, { credential: s.session.aiCredential });
  assert.equal(t.data.aiStatus, 'Claude Sonnet is reachable. Tool calling works, so the assistant is offered.');
  assert.deepEqual(t.gw.requests.map((r) => [r.url, !!r.body.tools]), [[INVOKE, false], [INVOKE, true]]);
  assert.equal(toolCallingCheck(t.local.settings, resolvePolicy(listed())).ok, true);
  // Another model is another connection: its check isn't this one's.
  assert.equal(toolCallingCheck({ ...t.local.settings, ai: { ...t.local.settings.ai, choice: 'Fast' } }, resolvePolicy(listed())), null);
});

// ------------------------------------------------------------------ the policy checker

test('the policy checker: gateway.models’ entries, their addresses against allowed and build.hosts, and explain', () => {
  const doc = listed();
  assert.deepEqual(checkPolicy(doc).errors, []);
  const errors = (gateway, extra = {}, build = {}) => { const d = org({ gateway, ...extra }); Object.assign(d.build, build); return checkPolicy(d); };
  assert.deepEqual(errors({ models: [{ name: 'A', model: 'a', api: 'responses', baseUrl: `${GATEWAY}/v1`, colour: 'red' }] }).errors, [
    'gateway.models[0] key colour isn’t known',
    'gateway.models[0].api must be openai-completions, anthropic-messages, bedrock-invoke',
  ]);
  assert.match(errors({ models: [{ name: 'A', model: 'a', api: 'openai-completions' }] }).errors.join(), /needs a baseUrl, or gateway.baseUrl/);
  assert.match(errors({ models: [{ name: 'A', model: 'a', api: 'anthropic-messages', baseUrl: `${GATEWAY}/anthropic` }] }).errors.join(), /must end in \/v1/);
  assert.match(errors({ models: [MODELS[0], { ...MODELS[1], name: 'Claude Sonnet' }] }).errors.join(), /given twice/);
  assert.match(errors({ models: [{ ...MODELS[0], baseUrl: `${GATEWAY}/v1` }] }).warnings.join(), /ends in \/v1, but InvokeModel is at/);
  assert.match(errors({ models: MODELS, model: 'x' }).warnings.join(), /gateway.model is unused with gateway.models/);
  assert.match(errors({ api: 'bedrock-invoke' }).errors.join(), /only for a model in gateway.models/);
  assert.deepEqual(errors({ models: MODELS }, { allowed: { 'gateway.baseUrl': [`${GATEWAY}/v1/*`], 'gateway.model': ['openai/*'] } }).errors, [
    `The model Claude Sonnet calls ${INVOKE}, which allowed.gateway.baseUrl refuses`,
    `The model Claude Sonnet calls ${STREAM}, which allowed.gateway.baseUrl refuses`,
    'The model Claude Sonnet (bedrock/claude-sonnet) is refused by allowed.gateway.model',
  ]);
  assert.match(errors({ models: MODELS }, {}, { hosts: ['https://*.elsewhere.gov.uk/*'] }).errors.join('\n'), /The model Claude Sonnet \(.*\) is outside build.hosts/);
  assert.match(explainPolicy(doc), /The caseworker chooses one of these models, by name\.[\s\S]*Claude Sonnet: bedrock\/claude-sonnet, at .*invoke-with-response-stream \(the Anthropic Messages API over Bedrock InvokeModel\)/);
  assert.equal(trySetting(doc, 'gateway.model', 'openai/fast').ok, true);
  assert.equal(trySetting(doc, 'gateway.model', 'other').ok, false);
});

test('bedrockEndpoint: the model id is one path segment, as AWS sends it', () => {
  assert.equal(bedrockEndpoint(`${GATEWAY}/bedrock/`, 'arn:aws:bedrock:eu-west-2:1:inference-profile/eu.anthropic.claude', { stream: false }),
    `${GATEWAY}/bedrock/model/arn%3Aaws%3Abedrock%3Aeu-west-2%3A1%3Ainference-profile%2Feu.anthropic.claude/invoke`);
});
