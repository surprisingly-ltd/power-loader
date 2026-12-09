// The assistant's conversation size and trimming (extension/lib/assistant/context.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meteredFetch, partsOf, trimReads, usageOf } from '../../extension/lib/assistant/context.js';
import { answerBody } from '../tools/fake-gateway.mjs';

test('usage as each api streams it, and as a JSON answer: cached input counted apart', () => {
  assert.deepEqual(usageOf(answerBody('openai-completions', { text: 'Hi', usage: { input: 1200, output: 30 } }, 1)), { input: 1200, output: 30, cached: 0, cacheWrite: 0 });
  assert.deepEqual(usageOf(answerBody('anthropic-messages', { text: 'Hi', usage: { input: 900, output: 12 } }, 1)), { input: 900, output: 12, cached: 0, cacheWrite: 0 });
  assert.deepEqual(usageOf(answerBody('openai-completions', { text: 'Hi', usage: { input: 1200, output: 30, cached: 1000 } }, 1)), { input: 1200, output: 30, cached: 1000, cacheWrite: 0 });
  assert.deepEqual(usageOf(answerBody('anthropic-messages', { text: 'Hi', usage: { input: 900, output: 12, cached: 800 } }, 1)), { input: 900, output: 12, cached: 800, cacheWrite: 0 });
  assert.deepEqual(usageOf('data: {"type":"message_start","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":500,"cache_creation_input_tokens":40}}}\n'),
    { input: 550, output: 0, cached: 500, cacheWrite: 40 }, 'the whole input, cached parts counted within it and apart');
  assert.deepEqual(usageOf(JSON.stringify({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } })), { input: 7, output: 3, cached: 0, cacheWrite: 0 });
  assert.equal(usageOf(answerBody('openai-completions', { text: 'Hi' }, 1)), null, 'none reported');
});

test('the metered fetch hands the answer on untouched, and reports its usage', async () => {
  const body = answerBody('openai-completions', { text: 'Hi', usage: { input: 50, output: 5 } }, 1);
  const seen = [];
  const f = meteredFetch(async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }), (u) => seen.push(u));
  assert.equal(await (await f('https://x.test')).text(), body);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(seen, [{ input: 50, output: 5, cached: 0, cacheWrite: 0 }]);
});

test('parts: between lines, each at most the size, a long line cut', () => {
  assert.deepEqual(partsOf('short', 100), ['short']);
  assert.deepEqual(partsOf('aaaa\nbbbb\ncccc', 9), ['aaaa\nbbbb', 'cccc']);
  assert.deepEqual(partsOf('x'.repeat(10), 4), ['xxxx', 'xxxx', 'xx']);
  assert.equal(partsOf('a\n'.repeat(500), 64).join('\n'), 'a\n'.repeat(500), 'nothing lost');
});

test('trimming: reads of a done page, and earlier reads of a page read again; never the latest of a page in progress, nor errors', () => {
  const call = (id, name, page) => ({ role: 'assistant', content: [{ type: 'toolCall', id, name, arguments: page ? { page } : {} }] });
  const result = (id, text, isError = false) => ({ role: 'toolResult', toolCallId: id, content: [{ type: 'text', text }], isError });
  const messages = [
    { role: 'user', content: 'start' },
    call('1', 'look_at_tab', 'p-a'), result('1', 'page A'),
    call('2', 'look_at_tab', 'p-b'), result('2', 'page B, first'),
    call('3', 'read_page', 'p-b'), result('3', 'page B, part 2'),
    call('4', 'look_at_tab', 'p-c'), result('4', 'nope', true),
    call('5', 'look_at_tab'), result('5', 'unnamed'),
    call('6', 'bind_value', 'p-a'), result('6', 'bound'),
  ];
  const { messages: out, trimmed } = trimReads(messages, new Set(['p-a']), (page, why) => `[${page} ${why}]`);
  assert.equal(trimmed, 2);
  assert.deepEqual(out.filter((m) => m.role === 'toolResult').map((m) => m.content[0].text), ['[p-a done]', '[p-b again]', 'page B, part 2', 'nope', 'unnamed', 'bound']);
  assert.equal(messages[2].content[0].text, 'page A', 'the conversation’s own messages are left as they were');
});
