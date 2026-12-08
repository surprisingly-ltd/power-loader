// Runs the packaged aquarium bundle (extension/vendor/aquarium.js) for one turn per api against a scripted fake
// gateway, with no real model: the model calls a host tool with an argument of the wrong type, is told, calls it
// again correctly, and answers. Run it with `node --disallow-code-generation-from-strings`, as the extension's
// content security policy forbids eval and the Function constructor, so validating tool arguments must work
// without them. The fake is passed as aquarium's `fetch` option, as the extension passes its assistant fetch, and
// globalThis.fetch throws, so nothing is sent any other way. Prints one JSON line per api: { api, urls, events,
// results, told }.
//   node --disallow-code-generation-from-strings tests/tools/aquarium-smoke.mjs <bundle>
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const bundle = await import(pathToFileURL(path.resolve(process.argv[2])).href);
const { Type, configureAgent, defineTool, resetAgentForTesting, runTurn, text } = bundle;

const sse = (events) => new Response(events.map((e) => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });

// The model's three answers: a call with a bad argument, a good call, then text.
const SCRIPT = [{ tool: { a: 'two', b: 3 } }, { tool: { a: 2, b: 3 } }, { text: 'It is 5.' }];

function openaiAnswer(step, n) {
  const chunk = (delta, finish = null) => ({ data: { id: `c${n}`, object: 'chat.completion.chunk', created: 0, model: 'test-model', choices: [{ index: 0, delta, finish_reason: finish }] } });
  return sse(step.tool
    ? [chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${n}`, type: 'function', function: { name: 'add', arguments: JSON.stringify(step.tool) } }] }), chunk({}, 'tool_calls'), { data: '[DONE]' }]
    : [chunk({ role: 'assistant', content: step.text }), chunk({}, 'stop'), { data: '[DONE]' }]);
}

function anthropicAnswer(step, n) {
  const block = step.tool ? { type: 'tool_use', id: `toolu_${n}`, name: 'add', input: {} } : { type: 'text', text: '' };
  const delta = step.tool ? { type: 'input_json_delta', partial_json: JSON.stringify(step.tool) } : { type: 'text_delta', text: step.text };
  return sse([
    { event: 'message_start', data: { type: 'message_start', message: { id: `msg_${n}`, type: 'message', role: 'assistant', content: [], model: 'test-model', stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } } },
    { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: block } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta } },
    { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
    { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: step.tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } } },
    { event: 'message_stop', data: { type: 'message_stop' } },
  ]);
}

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the fetch option'); };

for (const api of ['openai-completions', 'anthropic-messages']) {
  const urls = [];
  const sent = [];
  const fakeFetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    urls.push(url);
    sent.push(JSON.parse(init?.body ?? await input.text()));
    const step = SCRIPT[urls.length - 1];
    if (!step) return new Response('no more answers', { status: 500 });
    return api === 'anthropic-messages' ? anthropicAnswer(step, urls.length) : openaiAnswer(step, urls.length);
  };
  const results = [];
  resetAgentForTesting();
  configureAgent({
    model: 'test-model', api, apiKey: 'gateway-key', fetch: fakeFetch,
    apiBase: api === 'anthropic-messages' ? 'https://ai.example.test' : 'https://ai.example.test/v1',
    builtinTools: { js: false, task: false, todos: false, files: false },
    tools: [defineTool({
      name: 'add', label: 'Add', description: 'Add two numbers.',
      parameters: Type.Object({ a: Type.Number(), b: Type.Number() }),
      execute: async (_id, { a, b }) => { results.push(a + b); return text(String(a + b)); },
    })],
  });
  const events = [];
  for await (const event of runTurn([], 'Add 2 and 3.', 'smoke')) events.push(event.type === 'error' ? `error: ${event.message ?? event.error}` : event.type);
  // What the model was told after each call: the second request carries the refusal, the third the sum.
  const told = sent.map((body) => JSON.stringify(body.messages.at(-1)));
  console.log(JSON.stringify({ api, urls, events: [...new Set(events)], results, told }));
}
