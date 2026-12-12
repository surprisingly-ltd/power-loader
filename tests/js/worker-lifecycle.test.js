import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { loadModel, scanText, cancelScans, stopWorker, resumeModel, clearModelCache, model, onScanProgress, scanProgress, scanWords } from '../../extension/lib/privacy-client.js';

const workers = [];
const local = {};
globalThis.browser = {
  storage: {
    session: { set: async () => {}, get: async () => ({}) },
    local: { set: async (patch) => { Object.assign(local, patch); }, get: async (k) => (k in local ? { [k]: local[k] } : {}), remove: async (k) => { delete local[k]; } },
  },
};
globalThis.Worker = class {
  constructor() { this.messages = []; workers.push(this); }
  postMessage(message) {
    this.messages.push(message);
    // A running inference kernel may complete after cancellation was requested.
    if (message.type === 'load') queueMicrotask(() => this.onmessage?.({ data: { id: message.id, type: 'done', result: { device: 'webgpu', ms: 1 } } }));
    if (message.type === 'clearCache') queueMicrotask(() => this.onmessage?.({ data: { id: message.id, type: 'done', result: {} } }));
    // A long text is checked in parts, each said as it starts.
    if (message.type === 'scan' && message.text.startsWith('long')) for (let i = 0; i < 3; i++) setTimeout(() => this.onmessage?.({ data: { id: message.id, type: 'progress', phase: 'scan', done: i, total: 3 } }), 2 + i);
    if (message.type === 'scan') setTimeout(() => this.onmessage?.({ data: { id: message.id, type: 'done', result: { spans: [] } } }), 15);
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
  await Promise.all([scanText('long synthetic text'), scanText('short synthetic text')]);
  stop2();
  assert.ok(both.filter(Boolean).every((t) => t === 3));
});
