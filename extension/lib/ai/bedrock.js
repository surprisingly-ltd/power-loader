// Claude through a Bedrock InvokeModel API (api 'bedrock-invoke'): the Anthropic Messages format, posted to
// {baseUrl}/model/{model}/invoke, or …/invoke-with-response-stream for a streamed answer, with the key as a bearer
// token. A gateway that fronts Bedrock this way (at /bedrock, say) has no /v1/messages, so the Anthropic SDK in
// aquarium can't call it as it is: bedrockFetch() takes the SDK's request to …/v1/messages and sends it as
// InvokeModel, and turns the AWS event stream that comes back into the server-sent events the SDK reads.

// The version Bedrock takes in the body, in place of the anthropic-version header.
export const BEDROCK_VERSION = 'bedrock-2023-05-31';

/** The address of InvokeModel for this model, streamed or not. The model id is one path segment, as AWS sends it. */
export function bedrockEndpoint(baseUrl, model, { stream = true } = {}) {
  return `${String(baseUrl).replace(/\/+$/, '')}/model/${encodeURIComponent(model)}/${stream ? 'invoke-with-response-stream' : 'invoke'}`;
}

/**
 * A Messages API body as InvokeModel takes it: no model (it is in the address) and no stream (the address says
 * that), anthropic_version in the body, and any anthropic-beta header as anthropic_beta.
 */
export function bedrockBody(body, betaHeader = '') {
  const { model: _model, stream: _stream, ...rest } = body;
  const betas = String(betaHeader || '').split(',').map((b) => b.trim()).filter(Boolean);
  return { anthropic_version: BEDROCK_VERSION, ...rest, ...(betas.length ? { anthropic_beta: betas } : {}) };
}

/** The headers InvokeModel is sent with: JSON, and the key as a bearer token. Nothing the SDK adds for itself. */
export function bedrockHeaders(apiKey, { stream = true } = {}) {
  return { 'Content-Type': 'application/json', Accept: stream ? 'application/vnd.amazon.eventstream' : 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) };
}

// ------------------------------------------------------------------ the AWS event stream

const utf8 = new TextDecoder();
// Each header's value length by type (application/vnd.amazon.eventstream): 0 and 1 are true and false, with no value;
// 6 (bytes) and 7 (string) carry a 2-byte length first.
const FIXED = { 0: 0, 1: 0, 2: 1, 3: 2, 4: 4, 5: 8, 8: 8, 9: 16 };

function readHeaders(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = {};
  let at = 0;
  while (at < bytes.length) {
    const nameLength = bytes[at];
    const name = utf8.decode(bytes.subarray(at + 1, at + 1 + nameLength));
    at += 1 + nameLength;
    const type = bytes[at];
    at += 1;
    if (type === 6 || type === 7) {
      const length = view.getUint16(at);
      if (type === 7) out[name] = utf8.decode(bytes.subarray(at + 2, at + 2 + length));
      at += 2 + length;
    } else if (type in FIXED) at += FIXED[type];
    else throw new Error('The AI endpoint sent an event stream Power Loader can’t read');
  }
  return out;
}

/**
 * Reads AWS event stream messages from chunks of bytes as they arrive: push() takes a chunk and returns the whole
 * messages it completes, each { headers, payload } (payload as bytes).
 */
export function eventStreamReader() {
  let buffer = new Uint8Array(0);
  return {
    push(chunk) {
      const joined = new Uint8Array(buffer.length + chunk.length);
      joined.set(buffer);
      joined.set(chunk, buffer.length);
      buffer = joined;
      const messages = [];
      while (buffer.length >= 12) {
        const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        const total = view.getUint32(0);
        const headersLength = view.getUint32(4);
        if (total < 16 + headersLength || total > 16 * 1024 * 1024) throw new Error('The AI endpoint sent an event stream Power Loader can’t read');
        if (buffer.length < total) break;
        messages.push({ headers: readHeaders(buffer.subarray(12, 12 + headersLength)), payload: buffer.subarray(12 + headersLength, total - 4) });
        buffer = buffer.slice(total);
      }
      return messages;
    },
    get pending() { return buffer.length; },
  };
}

const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const base64Bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** One event stream message as the Messages API's server-sent event, or '' for one with nothing to pass on. */
export function messageAsSse({ headers, payload }) {
  const text = utf8.decode(payload);
  if (headers[':message-type'] === 'exception' || headers[':message-type'] === 'error') {
    let message = headers[':exception-type'] || headers[':error-code'] || 'The model stopped with an error';
    try { message = JSON.parse(text).message || message; } catch { /* not JSON: the type is enough */ }
    return sse('error', { type: 'error', error: { type: headers[':exception-type'] || 'api_error', message: String(message) } });
  }
  if (headers[':event-type'] !== 'chunk') return '';
  const event = JSON.parse(utf8.decode(base64Bytes(JSON.parse(text).bytes)));
  return typeof event?.type === 'string' ? sse(event.type, event) : '';
}

/** A streamed InvokeModel response's body, as the Messages API's server-sent events. */
export function eventStreamAsSse(body) {
  const reader = body.getReader();
  const stream = eventStreamReader();
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          if (stream.pending) controller.error(new Error('The AI endpoint’s answer stopped part way'));
          else controller.close();
          return;
        }
        const text = stream.push(value).map(messageAsSse).join('');
        if (text) { controller.enqueue(encoder.encode(text)); return; }
      }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}

// ------------------------------------------------------------------ the SDK's fetch

const MESSAGES = /\/v1\/messages$/;

/**
 * The fetch aquarium's Anthropic SDK calls, for a model behind InvokeModel at baseUrl. The SDK's POST to
 * {baseUrl}/v1/messages is sent through `send` (the assistant's own fetch, which checks the real address) to
 * InvokeModel, and a streamed answer comes back as server-sent events. Anything else is refused, sending nothing.
 */
export function bedrockFetch({ baseUrl, model, apiKey }, send) {
  const root = String(baseUrl).replace(/\/+$/, '');
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (`${url.origin}${url.pathname}`.replace(MESSAGES, '') !== root || !MESSAGES.test(url.pathname) || (init.method || 'GET').toUpperCase() !== 'POST') {
      throw new Error('The assistant only sends to the remote AI’s own address');
    }
    const body = JSON.parse(typeof init.body === 'string' ? init.body : await new Response(init.body).text());
    const stream = body.stream === true;
    const beta = new Headers(init.headers).get('anthropic-beta');
    const response = await send(bedrockEndpoint(root, model, { stream }), {
      method: 'POST', headers: bedrockHeaders(apiKey, { stream }), body: JSON.stringify(bedrockBody(body, beta)), signal: init.signal,
    });
    if (!stream || !response.ok || !response.body) return response;
    return new Response(eventStreamAsSse(response.body), { status: response.status, headers: { 'content-type': 'text/event-stream' } });
  };
}

// ------------------------------------------------------------------ the ✦ requests in the Messages format

/** A data: address's picture as a Messages API image block, or by its address. */
function imageBlock(url) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(String(url));
  return m ? { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } } : { type: 'image', source: { type: 'url', url: String(url) } };
}

/**
 * Chat completions messages (as the ✦ requests are composed) in the Messages API's shape: system messages as
 * `system`, image_url parts as image blocks. The words are exactly those approved.
 */
export function asMessagesApi(messages) {
  const system = messages.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join(''))).join('\n\n');
  const rest = messages.filter((m) => m.role !== 'system').map((m) => ({
    role: m.role,
    content: typeof m.content === 'string' ? m.content
      : m.content.map((p) => (p.type === 'image_url' ? imageBlock(p.image_url?.url) : { type: 'text', text: String(p.text ?? '') })),
  }));
  return { ...(system ? { system } : {}), messages: rest };
}
