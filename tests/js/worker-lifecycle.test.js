import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { loadModel, scanText, cancelScans, forgetScans, stopWorker, resumeModel, clearModelCache, model, onScanProgress, scanProgress, scanWords } from '../../extension/lib/privacy-client.js';

const workers = [];
const local = {};
globalThis.browser = {
  storage: {
    session: { set: async () => {}, get: async () => ({}) },
    local: { set: async (patch) => { Object.assign(local, patch); }, get: async (k) => (k in local ? { [k]: local[k] } : {}), remove: async (k) => { for (const x of [k].flat()) delete local[x]; } },
  },
};
// Addresses whose load fails, and why: { [folder]: reason }.
const failAt = {};
globalThis.Worker = class {
  constructor() { this.messages = []; workers.push(this); }
  postMessage(message) {
    this.messages.push(message);
    // A running inference kernel may complete after cancellation was requested.
    const root = message.source && (message.source.filesUrl || message.source.baseUrl);
    if (message.type === 'load' && failAt[root]) queueMicrotask(() => this.onmessage?.({ data: { id: message.id, type: 'error', reason: failAt[root], message: `${root} failed` } }));
    else if (message.type === 'load') queueMicrotask(() => this.onmessage?.({ data: { id: message.id, type: 'done', result: { device: 'webgpu', ms: 1 } } }));
    if (message.type === 'clearCache') queueMicrotask(() => this.onmessage?.({ data: { id: message.id, type: 'done', result: {} } }));
    // A long text is checked in parts, each said as it starts.
    if (message.type === 'scan' && message.parts[0].startsWith('long')) for (let i = 0; i < 3; i++) setTimeout(() => this.onmessage?.({ data: { id: message.id, type: 'progress', phase: 'scan', done: i, total: 3 } }), 2 + i);
    // Each part's "Maria Kowalska", as the model finds a name, within its part.
    const names = (t) => [...t.matchAll(/Maria Kowalska/g)].map((m) => ({ start: m.index, end: m.index + 14, label: 'private_person', score: 0.9, text: m[0] }));
    if (message.type === 'scan') setTimeout(() => this.onmessage?.({ data: { id: message.id, type: 'done', result: { parts: message.parts.map(names) } } }), 15);
  }
  terminate() { this.terminated = true; }
};
beforeEach(async () => {
  stopWorker(); workers.length = 0;
  await loadModel({ baseUrl: 'https://model.invalid/', revision: 'synthetic' });
});

test('a pre-aborted scan is rejected without sending text to the model worker', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(scanText('synthetic secret', { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(workers[0].messages.filter((message) => message.type === 'scan').length, 0);
});

test('cancelling active inference rejects the caller and discards late model results', async () => {
  const controller = new AbortController();
  const pending = scanText('synthetic secret', { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(workers[0].messages.filter((message) => message.type === 'cancel').length, 1);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  // A late completion must not break the next case's scan.
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(await scanText('next synthetic case'), []);
});

test('successful scans release their abort listeners', async () => {
  const controller = new AbortController();
  await scanText('synthetic text', { signal: controller.signal });
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('ending the worker rejects outstanding scans and releases listeners', async () => {
  const controller = new AbortController();
  const pending = scanText('synthetic secret', { signal: controller.signal });
  stopWorker();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(workers[0].terminated, true);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('ending a case cancels all scans while keeping the model usable for the next case', async () => {
  const controllers = [new AbortController(), new AbortController()];
  const pending = controllers.map((controller) => scanText('synthetic case data', { signal: controller.signal }));
  cancelScans();
  for (const scan of pending) await assert.rejects(scan, { name: 'AbortError' });
  for (const controller of controllers) assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  assert.notEqual(workers[0].terminated, true);
  assert.deepEqual(await scanText('next synthetic case'), []);
});

const SOURCE = { baseUrl: 'https://model.invalid/', revision: 'synthetic', use: { on: true } };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a model that has been ready is loaded again as the next sidebar opens, until its download is removed', async () => {
  await settle();
  assert.equal(local.modelWanted, true, 'remembered once ready');
  // A new sidebar: the worker went with the last one.
  stopWorker(); workers.length = 0;
  assert.equal(model.state, 'not-loaded');
  await resumeModel({ ...SOURCE, use: { on: false } });
  assert.equal(workers.length, 0, 'not while the model is switched off');
  await resumeModel(SOURCE);
  assert.equal(model.state, 'ready');
  assert.equal(workers[0].messages.filter((m) => m.type === 'load').length, 1);
  await resumeModel(SOURCE);
  assert.equal(workers[0].messages.filter((m) => m.type === 'load').length, 1, 'once: it is ready');
  // Removed by the person: the next sidebar doesn't download it again by itself.
  await clearModelCache();
  assert.equal(local.modelWanted, undefined);
  stopWorker(); workers.length = 0;
  await resumeModel(SOURCE);
  assert.equal(workers.length, 0, 'not loaded again');
});

test('a long scan says how far it has got, 100% at the end, then nothing; the longest of two at once', async () => {
  const seen = [];
  const stop = onScanProgress((p) => seen.push(p));
  await scanText('long synthetic text');
  assert.deepEqual(seen, [{ done: 0, total: 3 }, { done: 1, total: 3 }, { done: 2, total: 3 }, { done: 3, total: 3 }]);
  await new Promise((resolve) => setTimeout(resolve, 900));
  stop();
  assert.equal(seen.at(-1), null, 'gone a moment after');
  assert.equal(scanProgress(), null);
  assert.equal(scanWords(), null);
  assert.equal(scanWords({ done: 2, total: 3 }), null, 'a short scan is just working');
  assert.equal(scanWords({ done: 0, total: 206 }), 'Checking for personal details… 0%');
  assert.equal(scanWords({ done: 103, total: 206 }), 'Checking for personal details… 50%');
  assert.equal(scanWords({ done: 205, total: 206 }), 'Checking for personal details… 90%');
  assert.equal(scanWords({ done: 206, total: 206 }), 'Checking for personal details… 100%');
  // Two at once: the longer one's progress, not the two added up.
  const both = [];
  const stop2 = onScanProgress((p) => both.push(p && p.total));
  await Promise.all([scanText('long synthetic text, again'), scanText('short synthetic text')]);
  stop2();
  assert.ok(both.filter(Boolean).every((t) => t === 3));
});

test('only what the model hasn’t checked goes to it: a text read again isn’t, a longer one sends only its new parts (E7-11)', async () => {
  const scans = () => workers[0].messages.filter((m) => m.type === 'scan');
  const part = (n) => `${`Part ${n}: Maria Kowalska rang about the rent. `.repeat(40).slice(0, 1990)}\n`;
  const page = part(1) + part(2);
  const first = await scanText(page);
  assert.equal(scans().length, 1);
  assert.equal(scans()[0].parts.length, 2);
  assert.ok(first.length > 2 && first.every((sp) => page.slice(sp.start, sp.end) === 'Maria Kowalska'), 'spans where they are in the whole text');
  assert.deepEqual(await scanText(page), first, 'read again: the same, and nothing sent');
  assert.equal(scans().length, 1);
  // The page again with a part added before it: only the new part is checked.
  const longer = part(3) + page;
  const again = await scanText(longer);
  assert.equal(scans().length, 2);
  assert.deepEqual(scans()[1].parts, [part(3)]);
  assert.ok(again.every((sp) => longer.slice(sp.start, sp.end) === 'Maria Kowalska'));
  assert.equal(again.length, first.length * 3 / 2);
  // The same part twice in one text goes once.
  await scanText(part(4) + part(4));
  assert.deepEqual(scans()[2].parts, [part(4)]);
  // Forgotten: when the conversation ends, the case ends or the model is loaded again.
  forgetScans();
  await scanText(page);
  assert.equal(scans().length, 4);
  cancelScans();
  await scanText(page);
  assert.equal(scans().length, 5);
  await loadModel({ baseUrl: 'https://model.invalid/', revision: 'other' });
  await scanText(page);
  assert.equal(scans().length, 6);
  // A scan that ends after the conversation has: what it found isn't kept for the next (L9).
  const n = scans().length;
  const late = scanText(part(7));
  forgetScans();
  assert.ok((await late).length > 0, 'its caller still gets its answer');
  await scanText(part(7));
  assert.equal(scans().length, n + 2, 'checked again');
  // A text of more parts than are kept loses none of its spans.
  const huge = Array.from({ length: 1100 }, (_, i) => part(`x${i}`)).join('');
  assert.equal((await scanText(huge)).length, (await scanText(huge)).length);
  assert.equal((await scanText(huge)).filter((sp) => huge.slice(sp.start, sp.end) === 'Maria Kowalska').length, first.length / 2 * 1100);
});

const folders = (...urls) => ({ revision: 'synthetic', modelId: 'm', use: { on: true }, layout: 'folder', filesUrl: urls[0], addresses: urls.map((filesUrl) => ({ layout: 'folder', filesUrl, baseUrl: null })) });
const loadsAt = () => workers.flatMap((w) => w.messages.filter((m) => m.type === 'load').map((m) => m.source.filesUrl));

test('with several addresses, each is tried in turn until one loads; the one that worked is tried first next time', async () => {
  stopWorker(); workers.length = 0;
  failAt['https://a.invalid/'] = 'unreachable';
  failAt['https://b.invalid/'] = 'missing';
  const source = folders('https://a.invalid/', 'https://b.invalid/', 'https://c.invalid/');
  await loadModel(source);
  assert.equal(model.state, 'ready');
  assert.equal(model.from, 'https://c.invalid/');
  assert.deepEqual(loadsAt(), ['https://a.invalid/', 'https://b.invalid/', 'https://c.invalid/']);
  // Every load keeps the files of all three in the cache, so moving on doesn't drop a finished download.
  assert.deepEqual(workers[0].messages.find((m) => m.type === 'load').source.keep, ['https://a.invalid/', 'https://b.invalid/', 'https://c.invalid/']);
  await settle();
  stopWorker(); workers.length = 0;
  await loadModel(source);
  assert.deepEqual(loadsAt(), ['https://c.invalid/'], 'the address that worked, first');
  // Removed by the person: forgotten too.
  await clearModelCache();
  assert.equal(local.modelAddress, undefined);
  delete failAt['https://a.invalid/']; delete failAt['https://b.invalid/'];
});

test('every address failing says so; a failure no other address would mend stops at the first', async () => {
  stopWorker(); workers.length = 0;
  failAt['https://a.invalid/'] = 'denied';
  failAt['https://b.invalid/'] = 'hash';
  await loadModel(folders('https://a.invalid/', 'https://b.invalid/'));
  assert.equal(model.state, 'failed');
  assert.equal(model.reason, 'hash');
  assert.match(model.message, /^https:\/\/b\.invalid\/ failed\. Tried all 2 addresses; before it: https:\/\/a\.invalid\/ \(https:\/\/a\.invalid\/ failed\)$/);
  assert.deepEqual(model.tried.map((t) => t.reason), ['denied', 'hash']);
  stopWorker(); workers.length = 0;
  failAt['https://a.invalid/'] = 'webgpu';
  await loadModel(folders('https://a.invalid/', 'https://b.invalid/'));
  assert.equal(model.reason, 'webgpu');
  assert.deepEqual(loadsAt(), ['https://a.invalid/'], 'no WebGPU here is no WebGPU anywhere');
  delete failAt['https://a.invalid/']; delete failAt['https://b.invalid/'];
});
