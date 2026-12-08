// The blueprint assistant's settings: how this AI is called (gateway.api), policy turning the assistant off
// (gateway.assistant false), the allowed-address check on the address the chosen api calls, and Test the
// connection's tool-calling check, against a fake gateway that has tool calling and one that doesn't.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { getPolicy, resolvePolicy, useBuiltInPolicy } from '../../extension/lib/policy.js';
import {
  AI_ACK, AI_DEFAULTS, ASSISTANT_OFF_TEXT, apiEndpoint, assistantAllowed, assistantBase, assistantConfig, assistantOffered, connectionConfig, toolCallingCheck, validateAI, withPolicy,
} from '../../extension/lib/ai/settings.js';
import { CHECK_TOOL, checkToolCalling, complete } from '../../extension/lib/ai/client.js';
import { approve, prepare } from '../../extension/lib/ai/boundary.js';
import { assistantFetch } from '../../extension/lib/ai/assistant-fetch.js';
import http from 'node:http';
import { effectiveSettings } from '../../extension/lib/privacy-detect.js';
import { registerStorageWriter } from '../../extension/lib/storage.js';
import { checkPolicy, explainPolicy } from '../../tools/policy.mjs';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'moz-extension://x/sidebar/sidebar.html' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node });
const { aiSettingsCard } = await import('../../extension/sidebar/ai-settings.js');

const org = (policy) => ({ schema: 'powerloader-policy/1', name: 'Example Council', build: { id: 'powerloader@example.gov.uk', updateUrl: 'https://addons.example.gov.uk/u.json' }, policy });
const BASE = 'https://ai.example.gov.uk/v1';
const synthetic = (text = 'Call the report tool with the word OK.') => approve(prepare({ purpose: 'test', parts: [{ id: 't', kind: 'text', text }], compose: (s) => [{ role: 'user', content: s.t }] },
  { known: [], patterns: [], settings: effectiveSettings(), model: { ready: true, required: false } }));
const config = (over = {}) => ({ ...AI_DEFAULTS, baseUrl: BASE, apiKey: 'gateway-key', ...over });

// A gateway that answers chat completions, and the Messages API if it has one, with or without tool calling.
function fakeGateway({ tools = true, messages = true, refuseTools = null } = {}) {
  const requests = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, headers: init.headers, body, redirect: init.redirect, credentials: init.credentials });
    if (body.tools && refuseTools) return new Response('{"error":{"message":"tools not supported gateway-key"}}', { status: refuseTools });
    if (url.endsWith('/chat/completions')) {
      const message = body.tools && tools ? { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'report', arguments: '{"word":"OK"}' } }] } : { content: 'OK' };
      return new Response(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] }));
    }
    if (url.endsWith('/messages?beta=true') && messages) {
      const content = tools ? [{ type: 'tool_use', id: 't1', name: 'report', input: { word: 'OK' } }] : [{ type: 'text', text: 'OK' }];
      return new Response(JSON.stringify({ type: 'message', role: 'assistant', content, stop_reason: tools ? 'tool_use' : 'end_turn' }));
    }
    return new Response('not found', { status: 404 });
  };
  return { requests, fetchFn };
}

function browserWith(settings) {
  const local = { settings }, session = { aiCredential: { baseUrl: settings.ai.baseUrl, key: 'gateway-key' } };
  const area = (d) => ({ get: async (keys) => structuredClone(Object.fromEntries((keys == null ? Object.keys(d) : [keys].flat()).filter((k) => k in d).map((k) => [k, d[k]]))), set: async (p) => Object.assign(d, structuredClone(p)), remove: async (k) => { delete d[k]; } });
  globalThis.browser = {
    storage: { local: area(local), session: area(session), managed: { get: async () => ({}) } },
    permissions: { contains: async () => true, request: async () => false },
    runtime: { id: 'x', getURL: (p) => `moz-extension://x/${p}`, onMessage: { addListener() {} }, sendMessage: async () => true },
  };
  return local;
}
const saved = (ai = {}, extra = {}) => ({ schemaVersion: 1, clipMode: 'manual', aiConsent: AI_ACK, ai: { ...AI_DEFAULTS, baseUrl: BASE, ...ai }, ...extra });

const realFetch = globalThis.fetch;
afterEach(() => { useBuiltInPolicy(null); delete globalThis.browser; globalThis.fetch = realFetch; });

test('how this AI is called: chat completions by default, or the Anthropic Messages API at the same /v1 address', () => {
  assert.equal(validateAI({ baseUrl: BASE }).api, 'openai-completions');
  assert.equal(validateAI({ baseUrl: BASE, api: 'anthropic-messages' }).api, 'anthropic-messages');
  assert.throws(() => validateAI({ baseUrl: BASE, api: 'responses' }), /Choose how this AI is called/);
  // Only the assistant uses the api, so only it needs the /v1 address: the ✦ requests don't.
  const elsewhere = validateAI({ baseUrl: 'https://ai.example.gov.uk/anthropic', api: 'anthropic-messages' });
  assert.throws(() => assistantBase(elsewhere), /must end in \/v1/);
  assert.equal(assistantBase(validateAI({ baseUrl: BASE, api: 'anthropic-messages' })), 'https://ai.example.gov.uk');
  assert.equal(assistantBase(validateAI({ baseUrl: 'https://ai.example.gov.uk/openai' })), 'https://ai.example.gov.uk/openai');
  assert.equal(apiEndpoint(BASE, 'openai-completions'), `${BASE}/chat/completions`);
  assert.equal(apiEndpoint(`${BASE}/`, 'anthropic-messages'), `${BASE}/messages?beta=true`);
});

test('policy gateway.api fixes it, and gateway.assistant false turns the assistant off and nothing else', async () => {
  const fixed = resolvePolicy(org({ gateway: { api: 'anthropic-messages' } }));
  assert.ok(fixed.locked.has('gateway.api'));
  assert.equal(withPolicy({ ...AI_DEFAULTS, baseUrl: BASE }, fixed).api, 'anthropic-messages');
  assert.equal(withPolicy({ ...AI_DEFAULTS, baseUrl: BASE, api: 'anthropic-messages' }, resolvePolicy(org({}))).api, 'anthropic-messages', 'unset, the caseworker’s choice stands');
  const defaults = resolvePolicy(org({}));
  assert.equal(defaults.values.gateway.api, null);
  assert.equal(defaults.values.gateway.assistant, true);
  assert.equal(assistantAllowed(defaults), true);
  assert.equal(assistantAllowed(resolvePolicy(org({ gateway: { enabled: false } }))), false, 'no remote AI, no assistant');

  useBuiltInPolicy(org({ gateway: { assistant: false } }));
  browserWith(saved());
  const off = await getPolicy({ fresh: true });
  assert.ok(off.locked.has('gateway.assistant'));
  await assert.rejects(assistantConfig(), new RegExp(ASSISTANT_OFF_TEXT));
  assert.equal((await connectionConfig()).baseUrl, BASE, 'the ✦ requests still work');
  assert.equal(assistantOffered(saved(), off), false);
  assert.equal(assistantOffered(saved(), defaults), true);

  useBuiltInPolicy(org({ gateway: { api: 'anthropic-messages' } }));
  browserWith(saved());
  await getPolicy({ fresh: true });
  const assistant = await assistantConfig();
  assert.deepEqual([assistant.api, assistant.endpoint, assistant.apiBase, assistant.apiKey], ['anthropic-messages', `${BASE}/messages?beta=true`, 'https://ai.example.gov.uk', 'gateway-key']);
});

test('the allowed-address check covers the address the chosen api calls', async () => {
  useBuiltInPolicy(org({ allowed: { 'gateway.baseUrl': ['https://ai.example.gov.uk/v1/chat/*'] } }));
  browserWith(saved({ api: 'anthropic-messages' }));
  await getPolicy({ fresh: true });
  assert.equal((await connectionConfig()).baseUrl, BASE, 'the ✦ requests call chat completions, which the pattern allows');
  await assert.rejects(assistantConfig(), /Your organisation doesn’t allow this address for the remote AI/);
  browserWith(saved({ api: 'openai-completions' }));
  assert.equal((await assistantConfig()).endpoint, `${BASE}/chat/completions`);

  useBuiltInPolicy(org({ allowed: { 'gateway.baseUrl': ['https://ai.example.gov.uk/v1/*'] } }));
  browserWith(saved({ api: 'anthropic-messages' }));
  await getPolicy({ fresh: true });
  assert.equal((await assistantConfig()).endpoint, `${BASE}/messages?beta=true`);
});

test('the policy checker: gateway.api’s values, its /v1 address and its Messages address against allowed', () => {
  const errors = (policy) => checkPolicy(org(policy)).errors;
  assert.deepEqual(errors({ gateway: { api: 'anthropic-messages', assistant: false, baseUrl: BASE } }), []);
  assert.ok(errors({ gateway: { api: 'responses' } }).some((e) => /gateway\.api must be openai-completions or anthropic-messages/.test(e)));
  assert.ok(errors({ gateway: { assistant: 'no' } }).some((e) => /gateway\.assistant must be a boolean/.test(e)));
  assert.ok(errors({ gateway: { api: 'anthropic-messages', baseUrl: 'https://ai.example.gov.uk/anthropic' } }).some((e) => /must end in \/v1/.test(e)));
  const narrow = { allowed: { 'gateway.baseUrl': ['https://ai.example.gov.uk/v1/chat/*'] } };
  assert.ok(errors({ ...narrow, gateway: { api: 'anthropic-messages', baseUrl: BASE } }).some((e) => /Messages API address .* is refused by allowed\.gateway\.baseUrl/.test(e)));
  assert.deepEqual(errors({ ...narrow, gateway: { api: 'openai-completions', baseUrl: BASE } }), []);
  assert.deepEqual(errors({ ...narrow, gateway: { api: 'anthropic-messages', baseUrl: BASE, assistant: false } }), [], 'with the assistant off, nothing calls the Messages API');
  assert.match(explainPolicy(org({ gateway: { assistant: false } })), /The assistant is off/);
  assert.match(explainPolicy(org({ gateway: { api: 'anthropic-messages' } })), /calls it through the Anthropic Messages API \(…\/v1\/messages\), fixed\. It is hidden once Test the connection finds/);
  assert.match(explainPolicy(org({})), /through chat completions or the Anthropic Messages API \(…\/v1\/messages\), as the caseworker chooses\./);
});

test('the tool-calling check, through chat completions: a tool the model must call, sent as every request is', async () => {
  const gateway = fakeGateway();
  assert.deepEqual(await checkToolCalling(synthetic(), config(), { fetchFn: gateway.fetchFn }), { ok: true });
  const [request] = gateway.requests;
  assert.equal(request.url, `${BASE}/chat/completions`);
  assert.equal(request.headers.Authorization, 'Bearer gateway-key');
  assert.deepEqual([request.redirect, request.credentials], ['error', 'omit']);
  assert.deepEqual(request.body.tools, [{ type: 'function', function: CHECK_TOOL }]);
  assert.equal(request.body.tool_choice, 'auto');
  assert.deepEqual(request.body.messages, [{ role: 'user', content: 'Call the report tool with the word OK.' }]);

  assert.deepEqual(await checkToolCalling(synthetic(), config(), { fetchFn: fakeGateway({ tools: false }).fetchFn }), { ok: false, why: 'The model answered without calling the tool' });
  for (const status of [400, 404, 405, 422, 501]) {
    const result = await checkToolCalling(synthetic(), config(), { fetchFn: fakeGateway({ refuseTools: status }).fetchFn });
    assert.deepEqual(result, { ok: false, why: `The gateway refused a request with a tool (HTTP ${status})` });
  }
  // Can't tell: thrown, never kept as "no tool calling", and the server's text isn't echoed.
  for (const status of [401, 429, 502]) {
    await assert.rejects(checkToolCalling(synthetic(), config(), { fetchFn: fakeGateway({ refuseTools: status }).fetchFn }), (e) => !e.message.includes('gateway-key'));
  }
  await assert.rejects(checkToolCalling({ messages: [{ role: 'user', content: 'not previewed' }] }, config(), { fetchFn: gateway.fetchFn }), /only sends what you approved/);
});

test('the tool-calling check, through the Messages API: x-api-key, tool_use, and a gateway without the API', async () => {
  const gateway = fakeGateway();
  assert.deepEqual(await checkToolCalling(synthetic(), config({ api: 'anthropic-messages' }), { fetchFn: gateway.fetchFn }), { ok: true });
  const [request] = gateway.requests;
  assert.equal(request.url, `${BASE}/messages?beta=true`);
  assert.equal(request.headers['x-api-key'], 'gateway-key');
  assert.equal(request.headers['anthropic-version'], '2023-06-01');
  assert.equal(request.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(request.headers.Authorization, undefined);
  assert.deepEqual(request.body.tools, [{ name: 'report', description: CHECK_TOOL.description, input_schema: CHECK_TOOL.parameters }]);
  assert.deepEqual(request.body.tool_choice, { type: 'auto' });
  assert.deepEqual(await checkToolCalling(synthetic(), config({ api: 'anthropic-messages' }), { fetchFn: fakeGateway({ tools: false }).fetchFn }), { ok: false, why: 'The model answered without calling the tool' });
  assert.deepEqual(await checkToolCalling(synthetic(), config({ api: 'anthropic-messages' }), { fetchFn: fakeGateway({ messages: false }).fetchFn }), { ok: false, why: 'This gateway has no Anthropic Messages API at this address' });
  // The key worked for chat completions a moment before; refused as x-api-key on the Messages API, it can't be used there.
  for (const status of [401, 403]) {
    assert.deepEqual(await checkToolCalling(synthetic(), config({ api: 'anthropic-messages' }), { fetchFn: fakeGateway({ refuseTools: status }).fetchFn }),
      { ok: false, why: `The gateway refused the key on its Anthropic Messages API (HTTP ${status})` });
  }
});

test('chat completions to Anthropic set its browser-access header, as a request with an Origin needs; other gateways don’t get it', async () => {
  const header = 'anthropic-dangerous-direct-browser-access';
  const anthropic = fakeGateway();
  await complete(synthetic('Reply with OK.'), config({ baseUrl: 'https://api.anthropic.com/v1' }), { fetchFn: anthropic.fetchFn });
  await checkToolCalling(synthetic(), config({ baseUrl: 'https://api.anthropic.com/v1' }), { fetchFn: anthropic.fetchFn });
  assert.deepEqual(anthropic.requests.map((r) => r.headers[header]), ['true', 'true']);
  const other = fakeGateway();
  await complete(synthetic('Reply with OK.'), config(), { fetchFn: other.fetchFn });
  await checkToolCalling(synthetic(), config(), { fetchFn: other.fetchFn });
  assert.deepEqual(other.requests.map((r) => r.headers[header]), [undefined, undefined]);
});

test('the ✦ requests keep using chat completions whatever the assistant’s api', async () => {
  const gateway = fakeGateway();
  assert.equal(await complete(synthetic('Reply with OK.'), config({ api: 'anthropic-messages' }), { fetchFn: gateway.fetchFn }), 'OK');
  assert.equal(gateway.requests[0].url, `${BASE}/chat/completions`);
  assert.equal(gateway.requests[0].body.tools, undefined);
});

test('a check is kept with its connection: one that found no tool calling stops the assistant being offered until the connection changes', () => {
  const policy = resolvePolicy(org({}));
  const check = { baseUrl: BASE, model: 'fast', api: 'openai-completions', ok: false, why: 'The model answered without calling the tool', at: '2026-12-04T00:00:00Z' };
  assert.equal(toolCallingCheck(saved({}, { toolCalling: check }), policy), check);
  assert.equal(assistantOffered(saved({}, { toolCalling: check }), policy), false);
  assert.equal(assistantOffered(saved({ model: 'bigger' }, { toolCalling: check }), policy), true, 'another model: not checked yet');
  assert.equal(assistantOffered(saved({ api: 'anthropic-messages' }, { toolCalling: check }), policy), true, 'another api: not checked yet');
  assert.equal(assistantOffered(saved({}, { toolCalling: { ...check, ok: true } }), policy), true);
  assert.equal(assistantOffered({ ...saved({}, { toolCalling: { ...check, ok: true } }), aiConsent: null }, policy), false, 'not without the remote AI');
  // Policy fixing the model means a check on the saved model doesn't apply.
  assert.equal(toolCallingCheck(saved({}, { toolCalling: check }), resolvePolicy(org({ gateway: { model: 'fixed' } }))), null);
});

test('Settings: the choice of api beside the model, locked by policy, gone with the assistant off', () => {
  const card = aiSettingsCard({ data: { policy: resolvePolicy(org({})), settings: saved({ api: 'anthropic-messages' }) }, act: {} });
  const select = card.querySelector('[data-key=ai-api]');
  assert.deepEqual([...select.options].map((o) => [o.value, o.selected]), [['openai-completions', false], ['anthropic-messages', true]]);
  assert.equal(select.disabled, false);
  assert.match(card.textContent, /How this AI is called/);
  const locked = aiSettingsCard({ data: { policy: resolvePolicy(org({ gateway: { api: 'anthropic-messages' } })), settings: saved() }, act: {} });
  assert.equal(locked.querySelector('[data-key=ai-api]').disabled, true);
  assert.equal(locked.querySelector('[data-key=ai-api]').value, 'anthropic-messages');
  const off = aiSettingsCard({ data: { policy: resolvePolicy(org({ gateway: { assistant: false } })), settings: saved() }, act: {} });
  assert.equal(off.querySelector('[data-key=ai-api]'), null);
  const check = { baseUrl: BASE, model: 'fast', api: 'openai-completions', ok: false, why: 'The model answered without calling the tool' };
  const said = aiSettingsCard({ data: { policy: resolvePolicy(org({})), settings: saved({}, { toolCalling: check }) }, act: {} });
  assert.match(said.querySelector('[data-key=ai-tool-calling]').textContent, /No tool calling with this connection \(The model answered without calling the tool\): the assistant isn’t offered/);
});

// Test the connection, in the card, against the fake gateway: the status it shows and the check it keeps.
async function testConnection(policyDoc, settings, gateway) {
  useBuiltInPolicy(org(policyDoc));
  const local = browserWith(settings);
  registerStorageWriter();
  globalThis.fetch = gateway.fetchFn;
  const policy = await getPolicy({ fresh: true });
  const data = { policy, settings };
  let refreshed;
  const done = new Promise((resolve) => { refreshed = resolve; });
  aiSettingsCard({ data, act: { refresh: refreshed } }).querySelector('[data-key=ai-test]').click();
  await done;
  return { status: data.aiStatus, kept: local.settings.toolCalling, requests: gateway.requests };
}

test('Test the connection: with tool calling, the assistant is offered', async () => {
  const { status, kept, requests } = await testConnection({}, saved(), fakeGateway());
  assert.match(status, /^Gateway reachable\. Model: fast\. Tool calling works \(Chat completions \(OpenAI-compatible\)\), so the assistant is offered\.$/);
  assert.deepEqual([kept.baseUrl, kept.model, kept.api, kept.ok], [BASE, 'fast', 'openai-completions', true]);
  assert.deepEqual(requests.map((r) => [r.url, !!r.body.tools]), [[`${BASE}/chat/completions`, false], [`${BASE}/chat/completions`, true]]);
  assert.equal(assistantOffered(saved({}, { toolCalling: kept }), resolvePolicy(org({}))), true);
});

test('Test the connection: a gateway without tool calling says so, and the assistant isn’t offered', async () => {
  const { status, kept } = await testConnection({}, saved({ api: 'anthropic-messages' }), fakeGateway({ messages: false }));
  assert.match(status, /Gateway reachable\. Model: fast\. No tool calling: This gateway has no Anthropic Messages API at this address\. The assistant isn’t offered with this connection\./);
  assert.deepEqual([kept.api, kept.ok], ['anthropic-messages', false]);
  assert.equal(assistantOffered(saved({ api: 'anthropic-messages' }, { toolCalling: kept }), resolvePolicy(org({}))), false);

  const plain = await testConnection({}, saved(), fakeGateway({ tools: false }));
  assert.match(plain.status, /No tool calling: The model answered without calling the tool\./);
  assert.equal(plain.kept.ok, false);
});

test('Test the connection: with the assistant off, or its address refused, no tool-calling request is sent', async () => {
  const off = await testConnection({ gateway: { assistant: false } }, saved(), fakeGateway());
  assert.equal(off.status, 'Gateway reachable. Model: fast');
  assert.equal(off.requests.length, 1);
  assert.equal(off.kept, undefined);
  const refused = await testConnection({ allowed: { 'gateway.baseUrl': ['https://ai.example.gov.uk/v1/chat/*'] } }, saved({ api: 'anthropic-messages' }), fakeGateway());
  assert.match(refused.status, /The assistant can’t use it: Your organisation doesn’t allow this address for the remote AI/);
  assert.equal(refused.requests.length, 1);
  assert.equal(refused.kept, undefined);
});

test('Settings: saving the Messages API needs the /v1 address, unless the assistant is off', async () => {
  const save = async (policyDoc, baseUrl) => {
    useBuiltInPolicy(org(policyDoc));
    browserWith(saved());
    const data = { policy: await getPolicy({ fresh: true }), settings: saved() };
    const card = aiSettingsCard({ data, act: { refresh() {} } });
    Object.assign(data.aiForm, { baseUrl, api: 'anthropic-messages', consent: true });
    card.querySelector('[data-key=ai-save]').click();
    return card.querySelector('[role=status]').textContent;
  };
  assert.match(await save({}, 'https://ai.example.gov.uk/anthropic'), /must end in \/v1/);
  assert.doesNotMatch(await save({ gateway: { assistant: false } }, 'https://ai.example.gov.uk/anthropic'), /must end in \/v1/);
});

test('a policy address written differently is the same connection; an unknown policy api or assistant value fails safe', async () => {
  const check = { baseUrl: BASE, model: 'fast', api: 'openai-completions', ok: false, why: 'x' };
  const odd = resolvePolicy(org({ gateway: { baseUrl: 'https://AI.Example.gov.uk:443/v1/', model: ' fast ' } }));
  assert.equal(toolCallingCheck(saved({ baseUrl: 'https://elsewhere.example/v1' }, { toolCalling: check }), odd), check);
  assert.equal(assistantOffered(saved({ baseUrl: 'https://elsewhere.example/v1' }, { toolCalling: check }), odd), false);
  // gateway.api Power Loader doesn't know: ignored, the caseworker's choice stands.
  assert.equal(withPolicy({ ...AI_DEFAULTS, baseUrl: BASE, api: 'anthropic-messages' }, resolvePolicy(org({ gateway: { api: 'responses' } }))).api, 'anthropic-messages');
  // gateway.assistant: on only when true or unset.
  for (const value of ['false', 0, 'no', 'true', 1]) assert.equal(assistantAllowed(resolvePolicy(org({ gateway: { assistant: value } }))), false, String(value));
  assert.equal(assistantAllowed(resolvePolicy(org({ gateway: { assistant: true } }))), true);
  // The ✦ requests always call chat completions: an api the assistant can't use never stops them.
  useBuiltInPolicy(org({}));
  browserWith(saved({ api: 'bogus' }));
  await getPolicy({ fresh: true });
  const plain = await connectionConfig();
  assert.equal(plain.api, 'openai-completions');
  await assert.rejects(assistantConfig(), /Choose how this AI is called/);
});

test('Test the connection: a check that can’t tell is shown and not kept', async () => {
  const { status, kept } = await testConnection({}, saved(), fakeGateway({ refuseTools: 502 }));
  assert.match(status, /^Gateway reachable\. Model: fast\. Tool calling couldn’t be checked: AI endpoint returned HTTP 502$/);
  assert.equal(kept, undefined);
});

test('Settings: saving with the assistant on refuses an address the chosen api would call outside allowed', async () => {
  useBuiltInPolicy(org({ allowed: { 'gateway.baseUrl': ['https://ai.example.gov.uk/v1/chat/*'] } }));
  browserWith(saved());
  const data = { policy: await getPolicy({ fresh: true }), settings: saved() };
  const card = aiSettingsCard({ data, act: { refresh() {} } });
  Object.assign(data.aiForm, { api: 'anthropic-messages', consent: true });
  card.querySelector('[data-key=ai-save]').click();
  assert.match(card.querySelector('[role=status]').textContent, /doesn’t allow this address/);
});

// An exact pattern for …/v1/messages refuses what the assistant really sends (…/v1/messages?beta=true): each check
// that guards the assistant's address says so up front.
test('an allowed pattern for …/messages without the query is refused by every check of the assistant’s address', async () => {
  const exact = { allowed: { 'gateway.baseUrl': [`${BASE}/chat/completions`, `${BASE}/messages`] } };
  assert.equal(apiEndpoint(BASE, 'anthropic-messages'), `${BASE}/messages?beta=true`);
  // Save
  useBuiltInPolicy(org(exact));
  browserWith(saved());
  const data = { policy: await getPolicy({ fresh: true }), settings: saved() };
  const card = aiSettingsCard({ data, act: { refresh() {} } });
  Object.assign(data.aiForm, { api: 'anthropic-messages', consent: true });
  card.querySelector('[data-key=ai-save]').click();
  assert.match(card.querySelector('[role=status]').textContent, /doesn’t allow this address/);
  // assistantConfig()
  browserWith(saved({ api: 'anthropic-messages' }));
  await assert.rejects(assistantConfig(), /doesn’t allow this address/);
  // Test the connection: the ✦ request passes, the tool-calling check isn't sent
  const tested = await testConnection(exact, saved({ api: 'anthropic-messages' }), fakeGateway());
  assert.match(tested.status, /^Gateway reachable\. Model: fast\. The assistant can’t use it: Your organisation doesn’t allow this address/);
  assert.equal(tested.requests.length, 1);
  // The policy checker
  assert.ok(checkPolicy(org({ ...exact, gateway: { api: 'anthropic-messages', baseUrl: BASE } })).errors.some((e) => e.includes(`(${BASE}/messages?beta=true)`)));
  // With the whole /v1 folder allowed, all of them pass.
  const folder = { allowed: { 'gateway.baseUrl': [`${BASE}/*`] } };
  assert.deepEqual(checkPolicy(org({ ...folder, gateway: { api: 'anthropic-messages', baseUrl: BASE } })).errors, []);
  const ok = await testConnection(folder, saved({ api: 'anthropic-messages' }), fakeGateway());
  assert.equal(ok.kept.ok, true);
  assert.equal(ok.requests[1].url, `${BASE}/messages?beta=true`);
});

test('Settings: a policy gateway.api Power Loader doesn’t know is not shown locked and doesn’t block Save', async () => {
  useBuiltInPolicy(org({ gateway: { api: 'openai' } }));
  browserWith(saved());
  const data = { policy: await getPolicy({ fresh: true }), settings: saved() };
  const card = aiSettingsCard({ data, act: { refresh() {} } });
  const select = card.querySelector('[data-key=ai-api]');
  assert.equal(select.disabled, false);
  assert.equal(select.value, 'openai-completions');
  Object.assign(data.aiForm, { consent: true });
  card.querySelector('[data-key=ai-save]').click();
  assert.doesNotMatch(card.querySelector('[role=status]').textContent, /Choose how this AI is called/);
});

// Two local servers on different ports, so different origins: the gateway, and where its redirect points.
async function servers() {
  const hits = { gateway: [], elsewhere: [] };
  const listen = (handler) => new Promise((resolve) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve(s)); });
  const elsewhere = await listen((req, res) => { hits.elsewhere.push({ url: req.url, key: req.headers['x-api-key'] }); req.resume(); res.end('{}'); });
  const there = `http://127.0.0.1:${elsewhere.address().port}`;
  const gateway = await listen((req, res) => {
    hits.gateway.push(req.url);
    req.resume();
    if (req.url.startsWith('/v1/messages')) { res.writeHead(307, { location: `${there}/v1/messages` }); res.end(); return; }
    res.end('{"ok":true}');
  });
  return { hits, base: `http://127.0.0.1:${gateway.address().port}/v1`, there, close: () => { gateway.close(); elsewhere.close(); } };
}

test('the assistant’s fetch: a redirect to another origin fails and nothing reaches it', async () => {
  const s = await servers();
  try {
    const send = assistantFetch(`${s.base}/messages`, resolvePolicy(org({})));
    // As the Anthropic SDK sends it: the query is part of the address, and the caller's redirect choice is overridden.
    await assert.rejects(send(`${s.base}/messages?beta=true`, { method: 'POST', redirect: 'follow', headers: { 'x-api-key': 'gateway-key' }, body: '{"messages":[]}' }));
    assert.deepEqual(s.hits.gateway, ['/v1/messages?beta=true']);
    assert.deepEqual(s.hits.elsewhere, [], 'the key and the conversation never left for the other origin');
    // Without the wrapper the global fetch would have followed it, key and all.
    await fetch(`${s.base}/messages`, { method: 'POST', headers: { 'x-api-key': 'gateway-key' }, body: '{}' });
    assert.equal(s.hits.elsewhere[0]?.key, 'gateway-key');
    const ok = await send(`${s.base}/chat/completions`, { method: 'POST', body: '{}' });
    assert.equal(ok.status, 200);
  } finally { s.close(); }
});

test('the assistant’s fetch: another origin, or an address outside allowed, is refused before anything is sent', async () => {
  const sent = [];
  const fetchFn = async (input, init) => {
    sent.push(input instanceof Request ? [input.url, input.redirect, input.credentials] : [input, init.redirect, init.credentials]);
    return new Response('{}');
  };
  const policy = resolvePolicy(org({ allowed: { 'gateway.baseUrl': ['https://ai.example.gov.uk/v1/chat/*'] } }));
  const send = assistantFetch(`${BASE}/chat/completions`, policy, fetchFn);
  await assert.rejects(send('https://elsewhere.example/v1/chat/completions', {}), /only sends to the remote AI’s own address/);
  await assert.rejects(send(`${BASE}/messages?beta=true`, {}), /doesn’t allow this address/);
  await send(new URL(`${BASE}/chat/completions`), { redirect: 'follow', credentials: 'include' });
  await send(new Request(`${BASE}/chat/completions`, { method: 'POST', body: '{}' }));
  assert.deepEqual(sent, [
    [`${BASE}/chat/completions`, 'error', 'omit'], [`${BASE}/chat/completions`, 'error', 'omit'],
  ]);
  // assistantConfig hands phase 8 this fetch, for its endpoint and the organisation's rules.
  useBuiltInPolicy(org({}));
  browserWith(saved());
  await getPolicy({ fresh: true });
  assert.equal(typeof (await assistantConfig()).fetch, 'function');
});
