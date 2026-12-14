// Minimal Chat Completions transport, and the assistant's tool-calling check. No case storage, browser messages or UI.
// It sends only payloads approved by previewBeforeSend() (lib/ai/boundary.js), exactly as approved.
import { apiEndpoint, validateAI } from './settings.js';
import { isApproved } from './boundary.js';
import { asMessagesApi, bedrockBody, bedrockEndpoint, bedrockHeaders } from './bedrock.js';
export const MAX_RESPONSE_CHARS = 100000;
export const MAX_REQUEST_CHARS = 200000;
// Images count as a fixed cost against the budget, since their size isn't text length.
export const IMAGE_COST = 20000;
// A request from an extension page carries its Origin, and Anthropic's API refuses one with an Origin as a 401
// unless it sets this header (as the Anthropic SDK does with dangerouslyAllowBrowser). Other gateways don't get it.
const browserAccess = (baseUrl) => (new URL(baseUrl).hostname === 'api.anthropic.com' ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {});

export function requestSize(messages) {
  return messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length
    : (m.content || []).reduce((k, part) => k + (part.type === 'text' ? String(part.text).length : part.type === 'image_url' ? IMAGE_COST : 0), 0)), 0);
}

export function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    void Promise.resolve(promise).catch(() => {});
    return Promise.reject(signal.reason || new DOMException('Cancelled', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason || new DOMException('Cancelled', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function readBounded(response, signal) {
  if (!response.body?.getReader) {
    const value = await abortable(response.text(), signal);
    if (value.length > MAX_RESPONSE_CHARS) throw new Error('AI response is too large');
    return value;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let value = '';
  try {
    while (true) {
      const { done, value: chunk } = await abortable(reader.read(), signal);
      if (done) break;
      value += decoder.decode(chunk, { stream: true });
      if (value.length > MAX_RESPONSE_CHARS) throw new Error('AI response is too large');
    }
    return value + decoder.decode();
  } finally { void reader.cancel().catch(() => {}); }
}

// One POST to the gateway, as every request is sent: no cookies, no redirects, the request timeout and the
// caller's signal, a bounded response read as JSON, and errors that never echo the server's text.
async function post(url, ai, headers, body, { signal, fetchFn }) {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  const timer = setTimeout(() => controller.abort(new DOMException('AI request timed out', 'TimeoutError')), ai.requestTimeoutMs);
  try {
    let response;
    controller.signal.throwIfAborted();
    try {
      response = await abortable(fetchFn(url, {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
      }), controller.signal);
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      const failure = new Error('Could not reach the AI endpoint; check its address, permission and connection');
      failure.retryable = true;
      throw failure;
    }
    if (!response.ok) {
      // Do not echo arbitrary server text: it may contain credentials or prompts.
      const labels = { 401: 'API key rejected', 403: 'API access denied', 404: 'Endpoint or model not found', 429: 'AI endpoint rate limit reached' };
      const error = new Error(labels[response.status] || `AI endpoint returned HTTP ${response.status}`);
      error.status = response.status;
      error.retryable = response.status === 429 || response.status >= 500;
      throw error;
    }
    try { return JSON.parse(await readBounded(response, controller.signal)); }
    catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      if (error.message === 'AI response is too large') throw error;
      throw new Error('The AI endpoint did not return a valid JSON response');
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Checks shared by every request: approved in the preview, within the budget, a valid connection with its key.
function checked(payload, config) {
  if (!isApproved(payload)) throw new Error('Power Loader only sends what you approved in the preview');
  if (requestSize(payload.messages) > MAX_REQUEST_CHARS) throw new Error('This request is larger than the AI budget allows; use a smaller page or document');
  const ai = validateAI(config);
  if (ai.auth === 'bearer' && !config.apiKey) throw new Error('Enter an API key in Settings');
  return ai;
}

// The longest answer a ✦ request asks for in the Messages API's format, which needs one: a model in the
// organisation's list may set its own (maxTokens).
export const MESSAGES_MAX_TOKENS = 16000;
const messagesHeaders = (config) => ({ 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', ...(config.auth === 'bearer' ? { 'x-api-key': config.apiKey } : {}) });

/**
 * One unstreamed request in the connection's api: { url, headers, body } for a Messages API body (`messages`, plus
 * system, tools and the rest) or, for chat completions, its own body.
 */
function request(ai, apiKey, messagesBody, completionsBody) {
  const key = ai.auth === 'bearer' ? apiKey : '';
  if (ai.api === 'bedrock-invoke') return { url: bedrockEndpoint(ai.baseUrl, ai.model, { stream: false }), headers: bedrockHeaders(key, { stream: false }), body: bedrockBody(messagesBody) };
  if (ai.api === 'anthropic-messages') return { url: apiEndpoint(ai.baseUrl, ai.api), headers: messagesHeaders({ auth: ai.auth, apiKey: key }), body: { model: ai.model, ...messagesBody } };
  return { url: apiEndpoint(ai.baseUrl, 'openai-completions'), headers: { ...browserAccess(ai.baseUrl), ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: completionsBody };
}

/**
 * A ✦ request: the approved messages, sent as the connection's api takes them (chat completions unless a model from
 * the organisation's list says otherwise), and the answer's text.
 */
export async function complete(payload, config, { signal, fetchFn = globalThis.fetch } = {}) {
  const checkedAi = checked(payload, config);
  // Only a model from the organisation's list (choice) is asked its own way; otherwise the assistant's api is its own.
  const ai = checkedAi.choice ? checkedAi : { ...checkedAi, api: 'openai-completions' };
  const r = request(ai, config.apiKey, { max_tokens: ai.maxTokens || MESSAGES_MAX_TOKENS, ...asMessagesApi(payload.messages) },
    { model: ai.model, messages: payload.messages, stream: false });
  const body = await post(r.url, ai, r.headers, r.body, { signal, fetchFn });
  if (ai.api !== 'openai-completions') {
    if (body.stop_reason === 'refusal') throw new Error('The model declined this request');
    if (body.stop_reason === 'max_tokens') throw new Error('The model response was cut short; reduce the task size or choose another model');
    const text = (Array.isArray(body.content) ? body.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('');
    if (!text.trim()) throw new Error('The AI endpoint returned no text content');
    return text;
  }
  const choice = body.choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') throw new Error('The model declined this request');
  if (choice?.finish_reason === 'length') throw new Error('The model response was cut short; reduce the task size or choose another model');
  if (typeof choice?.message?.content !== 'string' || !choice.message.content.trim()) throw new Error('The AI endpoint returned no text content');
  return choice.message.content;
}

// The one tool the tool-calling check offers, and asks the model to call.
export const CHECK_TOOL = Object.freeze({
  name: 'report', description: 'Report the word you were asked to report.',
  parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] },
});

/**
 * Does this connection do tool calling, through the api the assistant uses (config.api)? Sends the
 * approved payload once, through this module's own transport (no redirects, no cookies), with one tool the
 * prompt asks the model to call (left to the model: some refuse a forced tool_choice with HTTP 400), in the
 * shape the assistant's requests take: chat completions with a bearer key, or the
 * Messages API with the key as x-api-key, to the address the assistant posts to (apiEndpoint). It isn't sent
 * through aquarium, so it isn't byte for byte what the SDKs send (they add their own headers).
 * Resolves { ok: true }, or { ok: false, why } when the gateway or model answers without tool calling; throws
 * when the check can't tell (unreachable, key refused, rate limited, a server error).
 */
export async function checkToolCalling(payload, config, { signal, fetchFn = globalThis.fetch } = {}) {
  const ai = checked(payload, config);
  const messagesApi = ai.api !== 'openai-completions';
  const bedrock = ai.api === 'bedrock-invoke';
  // The browser-access header to any Messages API, as the Anthropic SDK sends it there (browserAccess); InvokeModel
  // takes the key as a bearer token, and the version in the body.
  const r = request(ai, config.apiKey,
    { max_tokens: 256, ...asMessagesApi(payload.messages), tools: [{ name: CHECK_TOOL.name, description: CHECK_TOOL.description, input_schema: CHECK_TOOL.parameters }], tool_choice: { type: 'auto' } },
    { model: ai.model, messages: payload.messages, stream: false, tools: [{ type: 'function', function: CHECK_TOOL }], tool_choice: 'auto' });
  let answer;
  try {
    answer = await post(r.url, ai, r.headers, r.body, { signal, fetchFn });
  } catch (error) {
    // Refused as a request (not as a key or a limit): this gateway or model doesn't take tools here.
    if (error.status === 404 && bedrock) return { ok: false, why: 'This gateway has no Bedrock InvokeModel API for this model at this address' };
    if (error.status === 404 && messagesApi) return { ok: false, why: 'This gateway has no Anthropic Messages API at this address' };
    if ([401, 403].includes(error.status) && bedrock) return { ok: false, why: `The gateway refused the key on its Bedrock InvokeModel API (HTTP ${error.status})` };
    // The key just worked for chat completions (Test the connection sends that first); refused on the Messages
    // API, with the key as x-api-key, it isn't usable there.
    if ([401, 403].includes(error.status) && messagesApi) return { ok: false, why: `The gateway refused the key on its Anthropic Messages API (HTTP ${error.status})` };
    if ([400, 404, 405, 422, 501].includes(error.status)) return { ok: false, why: `The gateway refused a request with a tool (HTTP ${error.status})` };
    throw error;
  }
  const called = messagesApi
    ? (answer.content || []).some((block) => block?.type === 'tool_use' && block.name === CHECK_TOOL.name)
    : (answer.choices?.[0]?.message?.tool_calls || []).some((call) => call?.function?.name === CHECK_TOOL.name);
  return called ? { ok: true } : { ok: false, why: 'The model answered without calling the tool' };
}
