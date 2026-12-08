// A caching mirror of Hugging Face for trying the extension locally (tools/try-local.sh): serves
// /hf/{owner}/{model}/resolve/{commit}/{file}, Hugging Face's layout, so it is a model server the extension
// can be pointed at (Settings → Privacy → another server). The first request for a file downloads it from
// huggingface.co into the cache folder; every later one, in any Firefox profile, is served from disk.
// Only pinned commits (40 hex digits), so a cached file never goes stale. The files of the built-in pins are
// kept only if they match their SHA-256; the extension checks every file again as it downloads it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DEFAULT_ASSIST_MODEL, DEFAULT_MODEL } from '../extension/lib/model-fetch.js';

const UPSTREAM = 'https://huggingface.co/';
const ROUTE = /^\/hf\/([\w.-]+\/[\w.-]+)\/resolve\/([0-9a-f]{40})\/((?:[\w.-]+\/)*[\w.-]+)$/;
const pins = [DEFAULT_MODEL, DEFAULT_ASSIST_MODEL];
const expectedHash = (model, revision, file) => pins.find((p) => p.modelId === model && p.revision === revision)?.hashes[file] ?? null;
const downloads = new Map(); // one download per file, however many ask for it at once

// Downloads a file into the cache. When `res` is given, the file goes on to it as it arrives, so the extension
// shows real progress on the first run; the extension checks its hash too.
async function download(url, target, expected, res) {
  const up = await fetch(url);
  if (!up.ok || !up.body) throw Object.assign(new Error(`${url}: HTTP ${up.status}`), { status: up.status });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const partial = `${target}.${process.pid}.partial`;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(partial);
  if (res) res.writeHead(200, { 'Content-Type': 'application/octet-stream', ...(up.headers.get('content-length') ? { 'Content-Length': up.headers.get('content-length') } : {}) });
  try {
    for await (const chunk of Readable.fromWeb(up.body)) {
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      // A client that went away stops getting the file, but the cache still gets all of it.
      if (res && !res.destroyed && !res.write(chunk)) await new Promise((r) => { res.once('drain', r); res.once('close', r); });
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
    const got = hash.digest('hex');
    if (expected && got !== expected) throw new Error(`${url}: SHA-256 ${got}, expected ${expected}`);
    fs.renameSync(partial, target);
    res?.end();
  } catch (e) {
    res?.destroy(e);
    throw e;
  } finally { out.destroy(); fs.rmSync(partial, { force: true }); }
}

// A run stopped mid-download leaves its partial file behind: no other process is writing it.
function dropStalePartials(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { recursive: true })) {
    if (String(entry).endsWith('.partial') && !String(entry).endsWith(`.${process.pid}.partial`)) fs.rmSync(path.join(dir, entry), { force: true });
  }
}

/** A request handler for /hf/…, caching into dir; anything else gets 404. */
export function modelMirror(dir) {
  dropStalePartials(dir);
  return async (req, res) => {
    const match = ROUTE.exec(new URL(req.url, 'http://localhost').pathname);
    if (!match || match[3].split('/').some((part) => part === '..' || part === '.')) { res.writeHead(404); res.end('Not found'); return; }
    const [, model, revision, file] = match;
    const target = path.join(dir, model, revision, file);
    try {
      if (!fs.existsSync(target)) {
        if (!downloads.has(target)) {
          process.stdout.write(`model mirror: downloading ${model} ${file} (once; cached in ${dir})\n`);
          // The first plain GET gets the file as it downloads; anyone else waits for it to be cached.
          const streamTo = req.method === 'GET' && !req.headers.range ? res : null;
          const done = download(`${UPSTREAM}${model}/resolve/${revision}/${file}`, target, expectedHash(model, revision, file), streamTo).finally(() => downloads.delete(target));
          downloads.set(target, done);
          if (streamTo) { await done; return; }
        }
        await downloads.get(target);
      }
      const size = fs.statSync(target).size;
      // "Test connection" asks for one byte of each file.
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      res.writeHead(range ? 206 : 200, headers);
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(target, { start, end }).pipe(res);
    } catch (e) {
      process.stderr.write(`model mirror: ${e.message}\n`);
      if (!res.headersSent) { res.writeHead(e.status === 404 ? 404 : 502); res.end(e.message); }
    }
  };
}
