// The page's handle on the privacy model worker. One worker per page: closing the sidebar ends it, and
// the next load reads the files back from the extension's cache (a warm reload). Once the model has been ready,
// each sidebar loads it again as it opens (resumeModel), until the person removes the download.
// State: not-loaded | downloading { loaded, total, retry? } | starting | testing | ready { ms, at, device, from } | failed { reason, message, tried? }
// With more than one address, each state on the way says which is being tried: address { n, of }.
/* global browser */
import { recordFailure } from './diagnostics.js';
import { chunkText } from './pii.js';
import { filesRoot, sourceAddresses, TRY_NEXT_ADDRESS } from './model-fetch.js';

let worker = null;
let nextId = 1;
const pending = new Map();
const listeners = new Set();
export const model = { state: 'not-loaded' };

let stored = 0;
const WANTED = 'modelWanted';
// The folder of the address the model last loaded from, of several: tried first next time, since its files are cached.
const LAST_ADDRESS = 'modelAddress';
function set(patch) {
  const was = model.state;
  // Another model, or none: what the last one found is no answer for it.
  if (patch.state !== 'ready' || was !== 'ready') forgetScans();
  Object.keys(model).forEach((k) => delete model[k]);
  Object.assign(model, patch);
  listeners.forEach((fn) => fn(model));
  // Other pages (readiness check, diagnostics) read the state; it holds no case data. Each write wakes every
  // page listening for storage changes, so download progress is written only every few seconds.
  const now = Date.now();
  if (model.state === 'downloading' && was === 'downloading' && now - stored < 5000) return;
  stored = now;
  // Remembered across restarts: the person wants the model, so the next sidebar loads it without being asked.
  if (model.state === 'ready' && was !== 'ready') void browser.storage.local?.set({ [WANTED]: true }).catch(() => {});
  void browser.storage.session?.set({ modelStatus: { ...model, checkedAt: new Date().toISOString() } }).catch(() => {});
}

export const onModelChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const modelReady = () => model.state === 'ready';

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../privacy/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const p = pending.get(data.id);
    if (!p) return;
    if (data.type === 'progress') { p.onProgress?.(data); return; }
    pending.delete(data.id);
    p.cleanup();
    if (data.type === 'done') p.resolve(data.result);
    else p.reject(Object.assign(new Error(data.message), { name: data.name || 'Error', reason: data.reason }));
  };
  worker.onerror = (e) => {
    const err = Object.assign(new Error(e.message || 'The privacy model worker failed to start'), { reason: 'load' });
    for (const p of pending.values()) { p.cleanup(); p.reject(err); }
    pending.clear();
    worker = null;
  };
  return worker;
}

function call(msg, { onProgress, signal } = {}) {
  signal?.throwIfAborted();
  const id = nextId++;
  const w = ensureWorker();
  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', cancel);
    const cancel = () => {
      if (!pending.delete(id)) return;
      cleanup();
      try { w.postMessage({ type: 'cancel', cancels: id }); } catch { /* The worker may already have stopped. */ }
      reject(signal.reason || new DOMException('Cancelled', 'AbortError'));
    };
    pending.set(id, { resolve, reject, onProgress, scan: msg.type === 'scan', cleanup });
    signal?.addEventListener('abort', cancel, { once: true });
    try { w.postMessage({ ...msg, id }); }
    catch (error) { pending.delete(id); cleanup(); reject(error); }
  });
}

/**
 * Load and test the model from its source ({ layout, baseUrl or filesUrl, modelId, revision, hashes, addresses? }).
 * With several addresses (model-fetch.js modelSource), each is tried in turn until one loads: the one that loaded
 * last time first, then the rest in their order. A failure another address wouldn't mend (no WebGPU, no disk space,
 * a failed test scan) stops there.
 */
export async function loadModel(source) {
  if (!(source?.baseUrl || source?.filesUrl) || !source.revision || /PLACEHOLDER/.test(source.revision)) {
    set({ state: 'failed', reason: 'config', message: 'No model server address and pinned revision are set yet' });
    return model;
  }
  const all = sourceAddresses(source);
  const keep = all.map(filesRoot);
  const { [LAST_ADDRESS]: last } = (all.length > 1 && await browser.storage.local?.get(LAST_ADDRESS).catch(() => null)) || {};
  const order = [...all].sort((a, b) => (filesRoot(b) === last) - (filesRoot(a) === last));
  const tried = [];
  for (const [i, at] of order.entries()) {
    const address = order.length > 1 ? { n: i + 1, of: order.length, url: filesRoot(at) } : null;
    const tag = (patch) => (address ? { ...patch, address } : patch);
    set(tag({ state: 'starting' }));
    try {
      const r = await call({ type: 'load', source: { ...at, addresses: undefined, keep } }, {
        onProgress: (p) => {
          if (p.phase === 'download') set(tag({ state: 'downloading', loaded: p.loaded, total: p.total }));
          // A dropped or stalled download is being tried again: shown until bytes come again.
          else if (p.phase === 'retry') set(tag({ state: 'downloading', loaded: model.loaded || 0, total: model.total || 0, retry: { attempt: p.attempt, of: p.of } }));
          else if (p.phase === 'test') set(tag({ state: 'testing' }));
        },
      });
      set({ state: 'ready', ...r, from: filesRoot(at) });
      if (address) void browser.storage.local?.set({ [LAST_ADDRESS]: filesRoot(at) }).catch(() => {});
      return model;
    } catch (e) {
      const reason = e.reason || 'load';
      tried.push({ url: filesRoot(at), reason, message: e.message });
      if (i < order.length - 1 && TRY_NEXT_ADDRESS.has(reason)) continue;
      const before = tried.slice(0, -1).map((t) => `${t.url} (${t.message})`).join('; ');
      const message = tried.length > 1 ? `${e.message}. Tried ${tried.length === order.length ? 'all' : `${tried.length} of`} ${order.length} addresses; before it: ${before}` : e.message;
      set({ state: 'failed', reason, message, ...(tried.length > 1 ? { tried } : {}) });
      void recordFailure(`model-${reason}`);
      return model;
    }
  }
  return model;
}

// The scans in progress, each { done, total } in parts of 2,000 characters (lib/pii.js chunkText()): a long page or
// procedure is hundreds of parts, and can take minutes, so the sidebar says how far the check has got.
const scans = new Map();
const scanListeners = new Set();
/**
 * How far the longest scan in progress has got: { done, total }, or null when none is running. One scan's, not all
 * of them added up: a short one alongside doesn't move it.
 */
export function scanProgress() {
  let longest = null;
  for (const p of scans.values()) if (!longest || p.total > longest.total) longest = p;
  return longest && { ...longest };
}
export const onScanProgress = (fn) => { scanListeners.add(fn); return () => scanListeners.delete(fn); };
const scanMoved = () => { const p = scanProgress(); scanListeners.forEach((fn) => fn(p)); };
/**
 * What to say while a long scan runs (5 parts or more): how far it has got, in tens so a screen reader isn't told
 * every part, and 100% once the last part is checked. Null for a short one, or none.
 */
export function scanWords(p = scanProgress()) {
  return p && p.total >= 5 ? `Checking for personal details… ${10 * Math.floor((10 * p.done) / p.total)}%` : null;
}

// What the model found in each part of 2,000 characters it has checked (lib/pii.js chunkText()), by the part's
// text, as spans within the part: a page read again, or the procedure sent with each request, isn't checked
// again (it took about 1.75 s a part on a CPU). In this page's memory only. Forgotten when the model changes, a
// case ends (cancelScans) and the assistant's conversation ends (forgetScans); the oldest go past SCANNED_MAX.
// Past SCANNED_CHARS of text kept, the oldest go too. generation: a scan begun before the last forgetScans() keeps
// nothing it finds (its answer is still the caller's).
const scanned = new Map();
const SCANNED_MAX = 1000;
const SCANNED_CHARS = 500000;
let scannedChars = 0;
let generation = 0;
/** Forget what was checked: the next scan of any text is done afresh. */
export function forgetScans() { scanned.clear(); scannedChars = 0; generation++; }

/** Spans in text: [{ start, end, label, score, text }]. Empty when the model isn't ready. */
export async function scanText(text, { signal } = {}) {
  if (!modelReady() || !text) return [];
  signal?.throwIfAborted();
  const parts = chunkText(text);
  // Only the parts not checked yet go to the model, each once.
  const fresh = [...new Set(parts.map((p) => p.text).filter((t) => !scanned.has(t)))];
  // What is kept already, taken now: the scan below may outlast a forgetScans().
  const got = new Map(parts.map((p) => [p.text, scanned.get(p.text)]));
  const began = generation;
  const found = fresh.length ? await scanParts(fresh, { signal }) : [];
  fresh.forEach((t, i) => {
    got.set(t, found[i] || []);
    if (began !== generation || t.length > SCANNED_CHARS) return;
    while (scanned.size && (scanned.size >= SCANNED_MAX || scannedChars + t.length > SCANNED_CHARS)) {
      const old = scanned.keys().next().value;
      scannedChars -= old.length;
      scanned.delete(old);
    }
    scanned.set(t, found[i] || []);
    scannedChars += t.length;
  });
  return parts.flatMap((p) => (got.get(p.text) || []).map((sp) => ({ ...sp, start: sp.start + p.offset, end: sp.end + p.offset })));
}

// The model's spans in each part, by part: [[span]].
async function scanParts(parts, { signal } = {}) {
  const key = {};
  // The worker says which part it starts on: done counts the parts before it.
  const onProgress = (p) => { if (p.phase === 'scan') { scans.set(key, { done: p.done, total: p.total }); scanMoved(); } };
  let r;
  try {
    r = await call({ type: 'scan', parts }, { signal, onProgress });
  } catch (e) {
    if (scans.delete(key)) scanMoved();
    throw e;
  }
  // All checked: 100% for a moment, then gone.
  const p = scans.get(key);
  if (p) {
    p.done = p.total;
    scanMoved();
    setTimeout(() => { if (scans.delete(key)) scanMoved(); }, DONE_SHOWN_MS);
  }
  return r.parts;
}
const DONE_SHOWN_MS = 800;

/**
 * Sidebar start: load the model again when it has been ready before on this computer (or tools/try-local.sh says
 * it's wanted), so closing and opening the sidebar, or Firefox, doesn't leave it unloaded. Not while it's off.
 */
export async function resumeModel(source) {
  if (!source?.use?.on || model.state !== 'not-loaded') return model;
  const { [WANTED]: wanted } = await browser.storage.local.get(WANTED).catch(() => ({}));
  return wanted && model.state === 'not-loaded' ? loadModel(source) : model;
}

export async function clearModelCache() {
  // Removed by the person: it isn't loaded again by itself, which would download it again.
  await browser.storage.local?.remove([WANTED, LAST_ADDRESS]).catch(() => {});
  await call({ type: 'clearCache' }).catch(() => {});
  set({ state: 'not-loaded' });
}

// Teardown: scans in progress for an ended case are cancelled; the loaded model stays for the next case.
export function cancelScans() {
  forgetScans();
  for (const [id, p] of pending) {
    if (!p.scan) continue;
    worker?.postMessage({ type: 'cancel', cancels: id });
    pending.delete(id);
    p.cleanup();
    p.reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
  }
}

// Ending the worker altogether (Delete all Power Loader data).
export function stopWorker() {
  if (!worker) return;
  worker.terminate();
  worker = null;
  for (const p of pending.values()) { p.cleanup(); p.reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' })); }
  pending.clear();
  if (model.state !== 'ready') set({ state: 'not-loaded' });
  else set({ state: 'not-loaded', note: 'Stopped when the case ended; it reloads from the cache.' });
}

export function describeModel(m = model) {
  if (m.state === 'ready') return `Ready · ${m.device === 'webgpu' ? 'WebGPU' : m.device} · test scan ${(m.ms / 1000).toFixed(1)} s at ${new Date(m.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  // Past the first of several addresses, which one is being tried.
  const at = m.address?.n > 1 ? ` · address ${m.address.n} of ${m.address.of}` : '';
  if (m.state === 'downloading') return `Downloading ${Math.round((m.loaded || 0) / 1e6)} of ${Math.round((m.total || 0) / 1e6)} MB${m.retry ? ` · retrying (${m.retry.attempt} of ${m.retry.of})` : ''}${at}`;
  if (m.state === 'starting') return `Starting on WebGPU…${at}`;
  if (m.state === 'testing') return `Running the test scan…${at}`;
  if (m.state === 'failed') {
    const why = { missing: 'Files missing', blocked: 'Blocked', denied: 'Refused (401/403)', hash: 'Wrong hash', webgpu: 'No WebGPU adapter', disk: 'Out of disk space', test: 'Test scan failed', config: 'Not set up', unreachable: 'Can’t reach the server' }[m.reason] || 'Failed';
    return `${why}: ${m.message}`;
  }
  return 'Not loaded';
}
