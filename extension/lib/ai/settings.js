/* global browser */
import { mutateStorage } from '../storage.js';
import { checkAllowed, getPolicy } from '../policy.js';
import { assistantFetch } from './assistant-fetch.js';

export const AI_DEFAULTS = Object.freeze({
  baseUrl: '', model: 'fast', api: 'openai-completions', auth: 'bearer', maxIterations: 3,
  maxHtmlChars: 120000, requestTimeoutMs: 120000, operationDeadlineMs: 300000,
  // The assistant: past this many tokens, its conversation's old page reads are trimmed; a page reaches it in
  // parts of about this many.
  assistantContextTokens: 200000, assistantPageTokens: 8000,
});
// How this AI is called (policy gateway.api). The ✦ requests always use chat completions; the assistant
// uses the one chosen: chat completions, or the Anthropic Messages API at the same /v1 address.
export const AI_APIS = Object.freeze({ 'openai-completions': 'Chat completions (OpenAI-compatible)', 'anthropic-messages': 'Anthropic Messages API' });
/**
 * The exact address a request with this api is sent to, so the allowed patterns are checked against what goes
 * out: the Anthropic SDK (through aquarium) posts the Messages API to /v1/messages?beta=true.
 */
export function apiEndpoint(baseUrl, api) {
  return `${String(baseUrl).replace(/\/+$/, '')}${api === 'anthropic-messages' ? '/messages?beta=true' : '/chat/completions'}`;
}
/**
 * The base aquarium takes for the assistant's api. The Anthropic SDK adds /v1/messages to its base, so the
 * Messages API needs the address to end in /v1, and gets it without. Only the assistant asks: the ✦ requests
 * work whatever the api.
 */
export function assistantBase(ai) {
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
  if (!Object.hasOwn(AI_APIS, ai.api)) throw new Error('Choose how this AI is called: chat completions or the Anthropic Messages API');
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

/**
 * The saved connection with what policy locks laid over it. Policy is applied on every request, not only
 * when Settings is saved: an endpoint saved before the organisation set gateway.baseUrl is never used.
 */
export function withPolicy(ai, policy) {
  const g = policy?.values?.gateway || {};
  const locked = (k) => (policy?.locked instanceof Set ? policy.locked.has(k) : Array.isArray(policy?.locked) && policy.locked.includes(k));
  return {
    ...ai, ...(locked('gateway.baseUrl') && g.baseUrl ? { baseUrl: g.baseUrl } : {}), ...(locked('gateway.model') && g.model ? { model: g.model } : {}),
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
  // The ✦ requests always call chat completions, so the assistant's api never stops them.
  const config = validateAI({ ...withPolicy(settings.ai, policy), ...(assistant ? {} : { api: 'openai-completions' }) });
  // A built-in policy file may constrain the address and model by pattern: checked here, on every request,
  // against the address this request goes to.
  checkAllowed(policy, 'gateway.baseUrl', endpoint(config));
  checkAllowed(policy, 'gateway.model', config.model);
  if (!(await browser.permissions.contains({ origins: [endpointPattern(config.baseUrl)] }))) {
    throw new Error('Allow access to the AI endpoint in Settings');
  }
  const credential = await getCredential(config.baseUrl);
  if (config.auth === 'bearer' && !credential) throw new Error('Enter an API key in Settings');
  return { ...config, apiKey: config.auth === 'bearer' ? credential.key : '' };
}

/** The connection for the ✦ requests, which always call chat completions. */
export const connectionConfig = () => connection((c) => apiEndpoint(c.baseUrl, 'openai-completions'));

/**
 * The connection for the assistant, which calls the api chosen in Settings (or fixed by policy
 * gateway.api): `endpoint` is the address its requests go to, and `apiBase` the base aquarium takes (for the
 * Messages API, the root the Anthropic SDK adds /v1/messages to). `fetch` is the one aquarium must send with
 * (lib/ai/assistant-fetch.js): no redirects, no cookies, this endpoint's origin, each address checked.
 */
export async function assistantConfig() {
  const config = await connection((c) => apiEndpoint(c.baseUrl, c.api), { assistant: true });
  const endpoint = apiEndpoint(config.baseUrl, config.api);
  return { ...config, endpoint, apiBase: assistantBase(config), fetch: assistantFetch(endpoint, await getPolicy()) };
}

export function endpointPattern(baseUrl) {
  const url = new URL(normalizeBaseUrl(baseUrl));
  return `${url.protocol}//${url.hostname}/*`; // Firefox patterns have no port.
}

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
export const aiReady = (settings, policy = null) => !!(aiAcknowledged(settings) && settings?.ai?.baseUrl && aiAllowed(policy));
