// Runs OpenAI Privacy Filter on this computer with Transformers.js, off the page's main thread. The model
// comes only from the chosen model server (Hugging Face by default), at a pinned revision, and each file is
// checked against its expected SHA-256 as it downloads. "Ready" means it loaded on WebGPU and passed a test scan.
// Protocol: { id, type: 'load' | 'scan' | 'cancel' | 'clearCache', ... } in; { id, type: 'progress' | 'done' | 'error', ... } out.
import { env, pipeline } from '../vendor/transformers.min.js';
import { chunkText, locate } from '../lib/pii.js';
import { failure, filesRoot, transformersPaths, verifyingFetch } from '../lib/model-fetch.js';

env.allowLocalModels = false;
// ONNX Runtime's WebGPU backend still loads its WASM runtime; serve it from the extension.
// Outside Chrome the WASM cache re-imports the loader from a blob: URL, which the extension
// CSP (script-src 'self') blocks, so import it straight from the extension instead.
env.useWasmCache = false;
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL('../vendor/ort-wasm-simd-threaded.asyncify.mjs', import.meta.url).href,
  wasm: new URL('../vendor/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href,
};
const CACHE = 'transformers-cache';
// How often download progress goes to the page, at most.
const PROGRESS_MS = 250;
// A fixed sample with known findings: the test scan must find a name and an address in it.
const SAMPLE = 'Maria Kowalska lives at Flat 3, 12 Mill Lane, Northtown.';

let classifier = null;
let loaded = null; // the source the classifier came from
let loading = null;
const cancelled = new Set();

async function checkWebGPU() {
  // Every quantized export of this model needs WebGPU kernels; the unquantized model is too large for WASM.
  if (!globalThis.navigator?.gpu) throw failure('webgpu', 'This browser doesn’t offer WebGPU to extensions, which the model needs');
  const adapter = await navigator.gpu.requestAdapter().catch(() => null);
  if (!adapter) throw failure('webgpu', 'WebGPU is available but found no usable graphics adapter');
  return adapter.info ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture } : {};
}

const sameSource = (a, b) => a && b && filesRoot(a) === filesRoot(b) && a.modelId === b.modelId && a.revision === b.revision;

// Changing the address or revision starts afresh, and the old cached files are deleted. source.keep: the folders of
// every address the model may come from (lib/privacy-client.js), whose files stay while another is tried.
async function dropOtherCache(source) {
  const keep = source.keep?.length ? source.keep : [filesRoot(source)];
  const cache = await caches.open(CACHE).catch(() => null);
  if (!cache) return;
  for (const req of await cache.keys()) if (!keep.some((k) => req.url.startsWith(k))) await cache.delete(req);
}

function load(id, source) {
  if (!(source?.baseUrl || source?.filesUrl) || !source.revision) return Promise.reject(failure('config', 'Set the model server address and revision first'));
  if (classifier && sameSource(loaded, source)) return Promise.resolve(loaded.result);
  if (loading && sameSource(loading.source, source)) return loading.promise;
  classifier = null;
  const promise = (async () => {
    const gpu = await checkWebGPU();
    Object.assign(env, transformersPaths(source));
    const checked = verifyingFetch(source, globalThis.fetch, { onRetry: (r) => postMessage({ id, type: 'progress', phase: 'retry', attempt: r.attempt, of: r.of }) });
    // A file the model needs that the server doesn't have. Transformers.js asks for optional files too, so only these.
    const needed = source.hashes ? Object.keys(source.hashes) : null;
    const root = filesRoot(source);
    let missing = null;
    env.fetch = async (url, init) => {
      const res = await checked(url, init);
      const href = String(url?.url || url);
      // At a server in Hugging Face's layout, Transformers.js asks for some files at "main": verifyingFetch pins them.
      const any = source.layout === 'folder' ? root : `${source.baseUrl}${source.modelId}/resolve/`;
      const file = href.startsWith(root) ? href.slice(root.length).split('?')[0] : href.startsWith(any) ? href.slice(any.length).replace(/^[^/]*\//, '').split('?')[0] : null;
      if (!res.ok && file && !missing && (needed ? needed.includes(file) : file === 'config.json')) missing = { file, status: res.status };
      return res;
    };
    await dropOtherCache(source);
    const files = {};
    let posted = 0;
    const progress_callback = (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files[p.file] = { loaded: p.loaded, total: p.total };
      // Transformers.js reports every chunk it reads, thousands a second from a fast server, and each message
      // re-renders the sidebar: a few a second is enough to show, and the last of each file always goes.
      const now = performance.now();
      if (p.loaded < p.total && now - posted < PROGRESS_MS) return;
      posted = now;
      const all = Object.values(files);
      postMessage({ id, type: 'progress', phase: 'download', loaded: all.reduce((n, f) => n + f.loaded, 0), total: all.reduce((n, f) => n + f.total, 0) });
    };
    let pipe;
    try {
      pipe = await pipeline('token-classification', source.modelId, { device: 'webgpu', dtype: 'q4', revision: source.revision, progress_callback });
    } catch (e) {
      if (e.reason) throw e;
      if (missing) throw failure('missing', `The model server doesn’t have ${missing.file} (HTTP ${missing.status})`);
      if (e.name === 'QuotaExceededError' || /quota|disk/i.test(e.message)) throw failure('disk', 'Not enough disk space for the model');
      throw failure('load', `The model didn’t start: ${e.message}`);
    }
    postMessage({ id, type: 'progress', phase: 'test' });
    const t0 = performance.now();
    const spans = locate(SAMPLE, await pipe(SAMPLE, { aggregation_strategy: 'simple' }));
    const ms = Math.round(performance.now() - t0);
    if (!spans.some((s) => s.label === 'private_person') || !spans.some((s) => s.label === 'private_address')) throw failure('test', 'The test scan didn’t find the name and address it should');
    classifier = pipe;
    const result = { device: 'webgpu', gpu, ms, at: new Date().toISOString(), revision: source.revision };
    loaded = { ...source, result };
    return result;
  })();
  loading = { source, promise };
  promise.finally(() => { if (loading?.promise === promise) loading = null; }).catch(() => {});
  return promise;
}

// A text, cut into parts here: { spans }. Or parts already cut (lib/privacy-client.js, which keeps what each part
// held): { parts: [spans within each part] }.
async function scan(id, text, parts = null) {
  if (!classifier) throw failure('not-loaded', 'The model isn’t loaded');
  const chunks = Array.isArray(parts) ? parts.map((t) => ({ text: String(t), offset: 0 })) : chunkText(text);
  const found = chunks.map(() => []);
  const started = performance.now();
  for (let i = 0; i < chunks.length; i++) {
    if (cancelled.delete(id)) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    postMessage({ id, type: 'progress', phase: 'scan', done: i, total: chunks.length });
    if (!chunks[i].text.trim()) continue;
    const groups = await classifier(chunks[i].text, { aggregation_strategy: 'simple' });
    found[i] = locate(chunks[i].text, groups, chunks[i].offset);
  }
  const ms = Math.round(performance.now() - started);
  return Array.isArray(parts) ? { parts: found, chunks: chunks.length, ms } : { spans: found.flat(), chunks: chunks.length, ms };
}

self.onmessage = async (ev) => {
  // A dedicated worker's messages from the page that made it have no origin (""): ignore any other.
  if (ev.origin !== '' && ev.origin !== self.location.origin) return;
  const msg = ev.data;
  if (msg.type === 'cancel') { cancelled.add(msg.cancels); return; }
  try {
    let result;
    if (msg.type === 'load') result = await load(msg.id, msg.source);
    else if (msg.type === 'scan') result = await scan(msg.id, msg.text, msg.parts);
    else if (msg.type === 'clearCache') { await caches.delete(CACHE); classifier = null; loaded = null; result = true; }
    postMessage({ id: msg.id, type: 'done', result });
  } catch (e) {
    postMessage({ id: msg.id, type: 'error', name: e?.name, reason: e?.reason || 'error', message: e?.message || String(e) });
  }
};
