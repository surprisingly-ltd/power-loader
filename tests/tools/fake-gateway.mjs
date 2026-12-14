// A scripted fake AI gateway for the assistant's tests: no real model. Each request takes the next answer
// from a script, streamed as the api the request was made for sends it: chat completions (…/chat/completions) or
// the Anthropic Messages API (…/v1/messages), or a Bedrock InvokeModel API (…/model/{id}/invoke-with-response-stream:
// the Messages API's events in AWS event stream frames, as a gateway fronting Bedrock sends them). An answer is { text } or { calls: [{ name, args }] } (one or more
// tool calls, with text before them if text is given too), or { json } for a plain JSON answer (the tool-calling
// check), or a function of the request's body that returns one. An answer's usage: { input, output, cached? } tokens, reported
// as the api reports it in its stream.
// Used by tests/js/assistant*.test.js through scriptedGateway() and by the Firefox suite's server through
// answerFor().

// ------------------------------------------------------------------ AWS event stream frames, as Bedrock sends them

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xFFFFFFFF; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

/** One event stream message: string headers and a JSON payload. */
export function eventFrame(headers, payload) {
  const enc = new TextEncoder();
  const head = Buffer.concat(Object.entries(headers).map(([k, v]) => {
    const name = enc.encode(k);
    const value = enc.encode(v);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(value.length);
    return Buffer.concat([Buffer.from([name.length]), name, Buffer.from([7]), len, value]);
  }));
  const body = enc.encode(JSON.stringify(payload));
  const total = 16 + head.length + body.length;
  const prelude = Buffer.alloc(8);
  prelude.writeUInt32BE(total);
  prelude.writeUInt32BE(head.length, 4);
  const preludeCrc = Buffer.alloc(4);
  preludeCrc.writeUInt32BE(crc32(prelude));
  const msg = Buffer.concat([prelude, preludeCrc, head, body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(msg));
  return Buffer.concat([msg, crc]);
}
/** A Messages API event as InvokeModelWithResponseStream wraps it: a chunk whose bytes are the event's JSON. */
export const chunkFrame = (event) => eventFrame({ ':event-type': 'chunk', ':content-type': 'application/json', ':message-type': 'event' }, { bytes: Buffer.from(JSON.stringify(event)).toString('base64') });

const sse = (events) => events.map((e) => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('');

/** The body of one streamed answer, for an api. */
export function answerBody(api, step, n) {
  const calls = step.calls || [];
  if (api === 'bedrock-invoke') {
    const events = answerBody('anthropic-messages', step, n).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
    return Buffer.concat(events.map(chunkFrame));
  }
  if (api === 'anthropic-messages') {
    const blocks = [...(step.text ? [{ text: step.text }] : []), ...calls];
    const events = [{ event: 'message_start', data: { type: 'message_start', message: { id: `msg_${n}`, type: 'message', role: 'assistant', content: [], model: 'test-model', stop_reason: null, stop_sequence: null, usage: { input_tokens: (step.usage?.input ?? 1) - (step.usage?.cached || 0), output_tokens: 0, ...(step.usage?.cached ? { cache_read_input_tokens: step.usage.cached } : {}) } } } }];
    blocks.forEach((b, i) => {
      const tool = 'name' in b;
      events.push({ event: 'content_block_start', data: { type: 'content_block_start', index: i, content_block: tool ? { type: 'tool_use', id: `toolu_${n}_${i}`, name: b.name, input: {} } : { type: 'text', text: '' } } });
      events.push({ event: 'content_block_delta', data: { type: 'content_block_delta', index: i, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(b.args) } : { type: 'text_delta', text: b.text } } });
      events.push({ event: 'content_block_stop', data: { type: 'content_block_stop', index: i } });
    });
    events.push({ event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: step.usage?.output ?? 1 } } });
    events.push({ event: 'message_stop', data: { type: 'message_stop' } });
    return sse(events);
  }
  const chunk = (delta, finish = null) => ({ data: { id: `c${n}`, object: 'chat.completion.chunk', created: 0, model: 'test-model', choices: [{ index: 0, delta, finish_reason: finish }] } });
  const events = [];
  if (step.text) events.push(chunk({ role: 'assistant', content: step.text }));
  if (calls.length) events.push(chunk({ role: 'assistant', tool_calls: calls.map((c, i) => ({ index: i, id: `call_${n}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }));
  events.push(chunk({}, calls.length ? 'tool_calls' : 'stop'));
  if (step.usage) events.push({ data: { id: `c${n}`, object: 'chat.completion.chunk', created: 0, model: 'test-model', choices: [], usage: { prompt_tokens: step.usage.input, completion_tokens: step.usage.output, total_tokens: step.usage.input + step.usage.output, ...(step.usage.cached ? { prompt_tokens_details: { cached_tokens: step.usage.cached } } : {}) } } });
  events.push({ data: '[DONE]' });
  return sse(events);
}

/** Which api a request was made for, by its address. */
export const apiOf = (url) => {
  const u = new URL(url);
  if (/\/model\/[^/]+\/invoke-with-response-stream$/.test(u.pathname)) return 'bedrock-invoke';
  return /\/v1\/messages(\?|$)/.test(u.pathname + u.search) ? 'anthropic-messages' : 'openai-completions';
};

/** The answer for the nth request (from 1) and its body, or null when the script has run out. */
export function answerFor(script, n, body) {
  const step = script[n - 1];
  if (!step) return null;
  return typeof step === 'function' ? step(body) : step;
}

/**
 * A fetch that answers from the script, recording every request: { fetch, requests: [{ url, body, headers }] }.
 * A request after the script runs out gets HTTP 500.
 */
export function scriptedGateway(script) {
  const requests = [];
  const fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const raw = init.body ?? (typeof input === 'object' && 'text' in input ? await input.text() : '');
    const body = JSON.parse(raw);
    requests.push({ url, body, raw, init });
    const step = answerFor(script, requests.length, body);
    if (!step) return new Response('no more answers', { status: 500 });
    if (step.json) return new Response(JSON.stringify(step.json), { headers: { 'content-type': 'application/json' } });
    const api = apiOf(url);
    return new Response(answerBody(api, step, requests.length), { headers: { 'content-type': api === 'bedrock-invoke' ? 'application/vnd.amazon.eventstream' : 'text/event-stream' } });
  };
  return { fetch, requests };
}
