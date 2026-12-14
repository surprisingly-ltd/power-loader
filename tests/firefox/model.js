import { config, test, assert, equal, rejects } from './harness.js';
import { loadModel, scanText, stopWorker } from '../../lib/privacy-client.js';
import { DEFAULT_MODEL, verifyingFetch } from '../../lib/model-fetch.js';

export async function privacyModel() {
  await test('Rebuilt Transformers bundle loads under the real extension CSP', async () => {
    const { env, AutoTokenizer } = await import('../../vendor/transformers.min.js');
    assert(env.backends.onnx.wasm && typeof AutoTokenizer.from_pretrained === 'function', 'Runtime and tokenizer exports load');
  });
  await test('aquarium bundle loads and validates tool calls under the real extension CSP', async () => {
    const { Type, configureAgent, defineTool, resetAgentForTesting, runTurn, text } = await import('../../vendor/aquarium.js');
    // The model's answers, scripted: a call with an argument of the wrong type, the corrected call, then text.
    const answers = [{ a: 'two', b: 3 }, { a: 2, b: 3 }, 'It is 5.'];
    const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    const realFetch = globalThis.fetch;
    const told = [];
    let n = 0;
    globalThis.fetch = async (_url, init) => {
      told.push(JSON.parse(init.body).messages.at(-1));
      const answer = answers[n++];
      const body = typeof answer === 'string' ? chunk({ role: 'assistant', content: answer }) + chunk({}, 'stop')
        : chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${n}`, type: 'function', function: { name: 'add', arguments: JSON.stringify(answer) } }] }) + chunk({}, 'tool_calls');
      return new Response(`${body}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    };
    const sums = [];
    try {
      resetAgentForTesting();
      configureAgent({
        model: 'm', apiBase: 'https://ai.example.test/v1', apiKey: 'k', builtinTools: { js: false, task: false, todos: false, files: false },
        tools: [defineTool({ name: 'add', label: 'Add', description: 'Add two numbers.', parameters: Type.Object({ a: Type.Number(), b: Type.Number() }), execute: async (_id, { a, b }) => { sums.push(a + b); return text(String(a + b)); } })],
      });
      for await (const event of runTurn([], 'Add 2 and 3.', 'firefox')) assert(event.type !== 'error', `No error: ${event.message || ''}`);
    } finally { globalThis.fetch = realFetch; }
    equal(JSON.stringify(sums), '[5]', 'The tool ran once, with the corrected arguments');
    assert(/Validation failed for tool/.test(JSON.stringify(told[1])), 'Arguments of the wrong type were refused without a compiled validator');
  });
  await test('Model files reject unknown paths, bad hashes and an unavailable mirror', async () => {
    const source = { baseUrl: `${config.base}/model/`, modelId: 'synthetic', revision: 'pinned', hashes: { 'config.json': '0'.repeat(64) } };
    // Use actual response streaming and hashing; the server is local and holds no model weights.
    const checked = verifyingFetch(source, async () => new Response('tampered file'));
    await rejects(async () => (await checked(`${source.baseUrl}synthetic/resolve/pinned/config.json`)).text(), /hash|match|AbortError/);
    await rejects(() => checked(`${source.baseUrl}synthetic/resolve/pinned/unknown.json`), /expected hash/);
    // The local mirror always answers 503: tried again, then given up on, never accepted.
    const retries = [];
    const outage = verifyingFetch(source, globalThis.fetch, { attempts: 3, backoffMs: 1, onRetry: (r) => retries.push(r.attempt) });
    await rejects(() => outage(`${source.baseUrl}synthetic/resolve/pinned/config.json`), /HTTP 503\), 3 times in a row, for config\.json/);
    equal(retries.join(), '2,3', 'Mirror outage retried before it failed');
  });
  await test('Privacy worker reports unavailable hardware or model server failure', async () => {
    const result = await loadModel({ ...DEFAULT_MODEL, baseUrl: `${config.base}/model/` });
    equal(result.state, 'failed', 'Unavailable local model cannot become ready');
    assert(['webgpu', 'load', 'unreachable'].includes(result.reason), `Actionable failure reason: ${result.reason}`);
    stopWorker();
  });
  if (config.modelEnabled) {
    await test('Pinned privacy model loads on WebGPU and scans synthetic personal data', async () => {
      const cold = await loadModel(DEFAULT_MODEL);
      equal(cold.state, 'ready', `Privacy model must load on target hardware: ${cold.reason || cold.message || ''}`);
      const text = 'Maria Kowalska lives at Flat 3, 12 Mill Lane, Northtown.';
      const spans = await scanText(text);
      assert(spans.some((span) => span.label === 'private_person'), 'Name detected');
      assert(spans.some((span) => span.label === 'private_address'), 'Address detected');
      for (const span of spans) equal(text.slice(span.start, span.end), span.text, 'Model span aligns with original text');
      stopWorker();
      const warm = await loadModel(DEFAULT_MODEL);
      equal(warm.state, 'ready', 'Worker reload uses verified cached model');
      stopWorker();
    });
  }
}
