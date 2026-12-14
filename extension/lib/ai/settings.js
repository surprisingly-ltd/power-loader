/* global browser */
import { mutateStorage } from '../storage.js';
import { checkAllowed, getPolicy } from '../policy.js';
import { assistantFetch } from './assistant-fetch.js';
import { bedrockEndpoint, bedrockFetch } from './bedrock.js';

export const AI_DEFAULTS = Object.freeze({
  baseUrl: '', model: 'fast', api: 'openai-completions', auth: 'bearer', maxIterations: 3,
  // choice: the name of the model chosen from the organisation's list (policy gateway.models), '' without one.
  // maxTokens: the longest answer asked for, from that list; null leaves it to the default.
  choice: '', maxTokens: null,
  maxHtmlChars: 120000, requestTimeoutMs: 120000, operationDeadlineMs: 300000,
  // The assistant: past this many tokens, its conversation's old page reads are trimmed; a page reaches it in
  // parts of about this many.
  assistantContextTokens: 200000, assistantPageTokens: 8000,
});
// How this AI is called. Chosen in Settings (or fixed by policy gateway.api), it is how the assistant calls it,
// and the ✦ requests always use chat completions: chat completions, or the Anthropic Messages API at the same /v1
// address. A model in the organisation's list (policy gateway.models) has its own, which everything it is asked
// uses, and may also be Claude behind a Bedrock InvokeModel API (lib/ai/bedrock.js).
export const AI_APIS = Object.freeze({ 'openai-completions': 'Chat completions (OpenAI-compatible)', 'anthropic-messages': 'Anthropic Messages API' });
export const MODEL_APIS = Object.freeze({ ...AI_APIS, 'bedrock-invoke': 'Anthropic Messages API over Bedrock InvokeModel' });
/**
 * The exact address a request with this api is sent to, so the allowed patterns are checked against what goes
 * out: the Anthropic SDK (through aquarium) posts the Messages API to /v1/messages?beta=true, and InvokeModel
 * names the model in its address (the assistant's answers are streamed).
 */
export function apiEndpoint(baseUrl, api, model = '') {
  if (api === 'bedrock-invoke') return bedrockEndpoint(baseUrl, model);
  return `${String(baseUrl).replace(/\/+$/, '')}${api === 'anthropic-messages' ? '/messages?beta=true' : '/chat/completions'}`;
}
/** Every address a connection's requests go to: the ✦ requests' and the assistant's (for InvokeModel, two). */
export function connectionEndpoints(ai) {
  if (ai.api === 'bedrock-invoke') return [bedrockEndpoint(ai.baseUrl, ai.model, { stream: false }), bedrockEndpoint(ai.baseUrl, ai.model)];
  return [apiEndpoint(ai.baseUrl, ai.api)];
}
/**
 * The base aquarium takes for the assistant's api. The Anthropic SDK adds /v1/messages to its base, so the
 * Messages API needs the address to end in /v1, and gets it without. For InvokeModel it is the address itself:
 * bedrockFetch() takes the SDK's …/v1/messages there and sends it to InvokeModel.
 */
export function assistantBase(ai) {
  if (ai.api === 'bedrock-invoke') return ai.baseUrl;
  if (ai.api !== 'anthropic-messages') return ai.baseUrl;
  if (!/\/v1$/.test(ai.baseUrl)) throw new Error('For the Anthropic Messages API, the endpoint address must end in /v1');
  return ai.baseUrl.replace(/\/v1$/, '');
}
// The caseworker's acknowledgement, by the date of its wording: a change of wording asks again.
export const AI_ACK = '2026-11-24';
export const AI_ACK_TEXT = 'I understand that the contents of the anonymised page, and anything else I approve in the preview, will be sent to this remote AI; that the anonymisation might not be perfect, so personal data could still be sent; and that before turning this on I must make sure it complies with the relevant laws and my organisation’s policies.';
export const aiAcknowledged = (settings) => settings?.aiConsent === AI_ACK;
export const CREDENTIAL_KEY = 'aiCredential'; // Deliberately outside storage.js KEYS.
const pickAI = (ai = {}) => Object.fromEntries(Object.entries(AI_DEFAULTS).map(([k, v]) => [k, ai[k] ?? v]));

export function normalizeBaseUrl(value) {
  const url = new URL(String(value).trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, ''));
  if (url.username || url.password || url.search || url.hash) throw new Error('Endpoint must not contain credentials, query parameters or a fragment');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Use HTTPS for remote endpoints or HTTP on loopback');
  }
  return url.href.replace(/\/+$/, '');
}

export function validateAI(input) {
  const ai = pickAI(input);
  ai.baseUrl = normalizeBaseUrl(ai.baseUrl);
  ai.model = String(ai.model).trim();
  if (!ai.model) throw new Error('Enter a model identifier');
  if (!['bearer', 'none'].includes(ai.auth)) throw new Error('Choose bearer authentication or no key');
  if (!Object.hasOwn(MODEL_APIS, ai.api)) throw new Error('Choose how this AI is called: chat completions or the Anthropic Messages API');
  ai.choice = String(ai.choice ?? '');
  if (ai.maxTokens !== null) {
    ai.maxTokens = Number(ai.maxTokens);
    if (!Number.isInteger(ai.maxTokens) || ai.maxTokens < 256 || ai.maxTokens > 1000000) throw new Error('maxTokens must be between 256 and 1000000');
  }
  for (const [key, min, max] of [
    ['maxIterations', 1, 6], ['maxHtmlChars', 1000, 500000],
    ['requestTimeoutMs', 100, 300000], ['operationDeadlineMs', 100, 900000],
    ['assistantContextTokens', 10000, 2000000], ['assistantPageTokens', 1000, 200000],
  ]) {
    ai[key] = Number(ai[key]);
    if (!Number.isInteger(ai[key]) || ai[key] < min || ai[key] > max) throw new Error(`${key} must be between ${min} and ${max}`);
  }
  return ai;
}

export function migrateSettings(settings = {}) {
  // An old custom serverUrl is not an inference URL. Never copy it or secrets.
  const { ai, ...rest } = settings;
  delete rest.serverUrl;
  delete rest.apiKey;
  return { ...rest, schemaVersion: 1, clipMode: settings.clipMode || 'manual', ai: pickAI(ai) };
}

export async function getSettings() {
  return mutateStorage(({ settings = {} }) => {
    const migrated = migrateSettings(settings);
    return { result: migrated, ...(JSON.stringify(settings) === JSON.stringify(migrated) ? {} : { patch: { settings: migrated } }) };
  }, ['settings']); // only the settings: not every flow and procedure kept, which can be megabytes
}

export async function saveSettings(patch) {
  return mutateStorage(({ settings = {} }) => {
    const current = migrateSettings(settings);
    const next = migrateSettings({ ...current, ...patch, ai: { ...current.ai, ...patch.ai } });
    if (patch.ai) next.ai = validateAI(next.ai);
    return { patch: { settings: next }, result: next };
  }, ['settings']);
}

/**
 * What a saved key belongs to: its endpoint, or for a model from the organisation's list the gateway's origin, so
 * one key serves every model the organisation offers there (such as …/v1 and …/bedrock on one gateway).
 */
export const keyScope = (ai) => (ai.choice ? new URL(ai.baseUrl).origin : ai.baseUrl);

export async function getCredential(baseUrl) {
  const session = (await browser.storage.session.get(CREDENTIAL_KEY))[CREDENTIAL_KEY];
  const saved = (await browser.storage.local.get(CREDENTIAL_KEY))[CREDENTIAL_KEY];
  const credential = session || saved;
  return credential?.baseUrl === baseUrl ? { key: credential.key, remembered: !session } : null;
}

export async function forgetCredential() {
  const outcomes = await Promise.allSettled([
    browser.storage.session.remove(CREDENTIAL_KEY), browser.storage.local.remove(CREDENTIAL_KEY),
  ]);
  if (outcomes.some((r) => r.status === 'rejected')) throw new Error('Could not fully forget the key; retry before continuing');
}

export async function saveCredential(baseUrl, key, remember = false) {
  const credential = { baseUrl: normalizeBaseUrl(baseUrl), key: String(key).trim() };
  if (!credential.key) throw new Error('Enter an API key');
  // Never broadcast secrets through runtime.sendMessage. Remove the previous
  // mode first so a failure cannot claim session-only while a disk copy remains.
  await forgetCredential();
  const area = remember ? browser.storage.local : browser.storage.session;
  try { await area.set({ [CREDENTIAL_KEY]: credential }); }
  catch { throw new Error('Could not store the key; enter it again'); }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * The organisation's models (policy gateway.models), each { name, model, baseUrl, api, maxTokens }, or null when it
 * gives no list. The caseworker chooses one by name and never sees the rest. An entry that can't be used (no
 * name, model or address, an api Power Loader doesn't know, a name already given) is left out, so a mistake only
 * narrows: a list with none usable offers nothing.
 */
export function orgModels(policy) {
  const g = policy?.values?.gateway || {};
  if (!Array.isArray(g.models)) return null;
  const seen = new Set();
  const out = [];
  for (const m of g.models) {
    if (!isObj(m)) continue;
    const name = text(m.name);
    const model = text(m.model);
    const baseUrl = text(m.baseUrl) || text(g.baseUrl);
    if (!name || !model || !baseUrl || !Object.hasOwn(MODEL_APIS, m.api ?? '') || seen.has(name)) continue;
    let url;
    try { url = normalizeBaseUrl(baseUrl); } catch { continue; }
    seen.add(name);
    out.push({ name, model, baseUrl: url, api: m.api, maxTokens: Number.isInteger(m.maxTokens) ? m.maxTokens : null });
  }
  return out;
}
export const NO_ORG_MODEL_TEXT = 'None of your organisation’s models can be used. Ask IT to check its list.';

/**
 * The saved connection with what policy locks laid over it. Policy is applied on every request, not only
 * when Settings is saved: an endpoint saved before the organisation set gateway.baseUrl is never used. With the
 * organisation's list, the model chosen from it (by name; the first when the name is no longer there) is used
 * whole: its address, model, api and answer length.
 */
export function withPolicy(ai, policy) {
  const list = orgModels(policy);
  if (list) {
    const m = list.find((x) => x.name === ai?.choice) || list[0];
    if (!m) throw new Error(NO_ORG_MODEL_TEXT);
    return { ...ai, baseUrl: m.baseUrl, model: m.model, api: m.api, maxTokens: m.maxTokens, choice: m.name };
  }
  const g = policy?.values?.gateway || {};
  const locked = (k) => (policy?.locked instanceof Set ? policy.locked.has(k) : Array.isArray(policy?.locked) && policy.locked.includes(k));
  return {
    // A choice kept from a list the organisation has since taken away is no longer anything's.
    ...ai, ...(ai?.choice ? { choice: '' } : {}), ...(ai?.maxTokens ? { maxTokens: null } : {}),
    ...(locked('gateway.baseUrl') && g.baseUrl ? { baseUrl: g.baseUrl } : {}), ...(locked('gateway.model') && g.model ? { model: g.model } : {}),
    // A value Power Loader doesn't know is ignored, as policy values it can't use are elsewhere.
    ...(locked('gateway.api') && Object.hasOwn(AI_APIS, g.api ?? '') ? { api: g.api } : {}),
  };
}

// The connection for a request sent to `endpoint(config)`, checked against policy, permission and key.
async function connection(endpoint, { assistant = false } = {}) {
  const settings = await getSettings();
  if (!aiAcknowledged(settings)) throw new Error('Review and enable the remote AI in Settings');
  const policy = await getPolicy();
  if (!aiAllowed(policy)) throw new Error(AI_OFF_TEXT);
  if (assistant && !assistantAllowed(policy)) throw new Error(ASSISTANT_OFF_TEXT);
  // The ✦ requests call chat completions, so the assistant's api never stops them; a model from the
  // organisation's list is called its own way for everything.
  const ai = withPolicy(settings.ai, policy);
  const config = validateAI({ ...ai, ...(assistant || ai.choice ? {} : { api: 'openai-completions' }) });
  // A built-in policy file may constrain the address and model by pattern: checked here, on every request,
  // against the address this request goes to.
  checkAllowed(policy, 'gateway.baseUrl', endpoint(config));
  checkAllowed(policy, 'gateway.model', config.model);
  if (!(await browser.permissions.contains({ origins: [endpointPattern(config.baseUrl)] }))) {
    throw new Error('Allow access to the AI endpoint in Settings');
  }
  const credential = await getCredential(keyScope(config));
  if (config.auth === 'bearer' && !credential) throw new Error('Enter an API key in Settings');
  return { ...config, apiKey: config.auth === 'bearer' ? credential.key : '' };
}

/**
 * The connection for the ✦ requests: chat completions, or the api of the model chosen from the organisation's
 * list (lib/ai/client.js complete() sends each one its way; InvokeModel unstreamed).
 */
export const connectionConfig = () => connection((c) => (c.api === 'bedrock-invoke' ? bedrockEndpoint(c.baseUrl, c.model, { stream: false }) : apiEndpoint(c.baseUrl, c.api)));

/**
 * The connection for the assistant, which calls the api chosen in Settings (or fixed by policy
 * gateway.api): `endpoint` is the address its requests go to, and `apiBase` the base aquarium takes (for the
 * Messages API, the root the Anthropic SDK adds /v1/messages to). `fetch` is the one aquarium must send with
 * (lib/ai/assistant-fetch.js): no redirects, no cookies, this endpoint's origin, each address checked.
 */
export async function assistantConfig() {
  const config = await connection((c) => apiEndpoint(c.baseUrl, c.api, c.model), { assistant: true });
  const endpoint = apiEndpoint(config.baseUrl, config.api, config.model);
  // `send`: the checked fetch itself, for the tool-calling check, which builds its own requests. aquarium speaks the
  // Messages API to InvokeModel through bedrockFetch(), and `agentApi` is the api it is told.
  const send = assistantFetch(endpoint, await getPolicy());
  const bedrock = config.api === 'bedrock-invoke';
  return {
    ...config, endpoint, apiBase: assistantBase(config), send, agentApi: bedrock ? 'anthropic-messages' : config.api,
    fetch: bedrock ? bedrockFetch(config, send) : send,
  };
}

export function endpointPattern(baseUrl) {
  const url = new URL(normalizeBaseUrl(baseUrl));
  return `${url.protocol}//${url.hostname}/*`; // Firefox patterns have no port.
}
/** The host permissions a connection needs: with the organisation's list, every model's, so choosing another asks nothing. */
export const endpointPatterns = (ai, policy) => [...new Set((orgModels(policy)?.length ? orgModels(policy).map((m) => m.baseUrl) : [ai.baseUrl]).map(endpointPattern))];

export async function backupData() {
  const keys = ['settings', 'profiles', 'profileSettings', 'cases', 'activeCaseId'];
  const data = await browser.storage.local.get(keys);
  return { ...data, settings: migrateSettings(data.settings) };
}

// The organisation can turn the remote AI off (policy gateway.enabled false), which also locks it off.
export const aiAllowed = (policy) => policy?.values?.gateway?.enabled !== false;
export const AI_OFF_TEXT = 'Your organisation has turned off the remote AI';
/** The settings as the interface reads them: with the remote AI turned off by the organisation, it isn't agreed to. */
export const settingsUnderPolicy = (settings, policy) => (aiAllowed(policy) || !settings ? settings : { ...settings, aiConsent: null });
// The organisation can turn the assistant off (policy gateway.assistant false); the rest of procedures works.
// It fails closed: on only when the key is true or unset, so a mistaken value ("false", 0) turns it off.
export const assistantAllowed = (policy) => aiAllowed(policy) && [true, null, undefined].includes(policy?.values?.gateway?.assistant);
export const ASSISTANT_OFF_TEXT = 'Your organisation has turned off the assistant';
// The tool-calling check (Test the connection) is saved with the connection it was made on, so it applies until
// the address, model or api changes.
// Compared as validateAI() normalises them (the check was saved from a validated connection), so a policy address
// written with a trailing slash, capitals or :443 is the same connection.
const sameConnection = (check, ai) => !!check && !!ai && check.baseUrl === ai.baseUrl && check.model === ai.model && check.api === ai.api;
/** The last tool-calling check of this connection (policy laid over it): { ok, why?, at } or null. */
export const toolCallingCheck = (settings, policy = null) => {
  let ai = null;
  try { ai = validateAI(withPolicy(pickAI(settings?.ai), policy)); } catch { /* no usable connection: no check applies */ }
  const check = settings?.toolCalling;
  return sameConnection(check, ai) ? check : null;
};
// The assistant is offered with the remote AI, unless the organisation turned it off or the last check of this
// connection found no tool calling.
export const assistantOffered = (settings, policy = null) => aiReady(settings, policy) && assistantAllowed(policy) && toolCallingCheck(settings, policy)?.ok !== false;
// ✦ actions are offered once the gateway is set up and the caseworker has agreed to send what they approve,
// unless the organisation has turned the remote AI off (pass the policy where it's at hand).
export const aiReady = (settings, policy = null) => !!(aiAcknowledged(settings) && settings?.ai?.baseUrl && aiAllowed(policy) && orgModels(policy)?.length !== 0);
