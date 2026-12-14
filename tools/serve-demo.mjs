import http from 'node:http';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureSystems } from './build-demo-systems.mjs';
import { modelMirror } from './model-mirror.mjs';
const root = fileURLToPath(new URL('../demo/', import.meta.url));
const port = Number(process.env.PORT || 8787);

// The demo is written for port 8787: its library's approved hosts, its flows' and profiles' addresses. On another
// port (PORT, for a second copy beside one already on 8787: tools/try-local.sh --port) each text file is served
// with 8787 moved to that port, and library.json's hashes are those of the files as served, so the library still
// checks out. Nothing on disk changes.
const TEXT = /\.(?:json|md|txt|html|js|css)$/;
export const movePort = (text, to) => (to === 8787 ? text : text.replace(/\b(localhost|127\.0\.0\.1):8787\b/g, `$1:${to}`));
/** library.json as served on another port: its addresses moved, and each file's hash that of the file as served. */
export async function movedManifest(manifest, to) {
  const m = JSON.parse(movePort(manifest.toString('utf8'), to));
  for (const f of m.files) {
    const bytes = await fs.readFile(path.join(root, 'library', f.path)).catch(() => null);
    if (bytes) f.sha256 = createHash('sha256').update(TEXT.test(f.path) ? movePort(bytes.toString('utf8'), to) : bytes).digest('hex');
  }
  return Buffer.from(`${JSON.stringify(m, null, 2)}\n`);
}

export async function serveDemo(req, res, { to = 8787 } = {}) {
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/demo') { res.writeHead(302, { Location: '/demo/' }); res.end(); return; }
  if (!url.pathname.startsWith('/demo/')) { res.writeHead(404); res.end(); return; }
  // An encoded slash in a path is refused, as most web servers do by default (Apache's AllowEncodedSlashes Off):
  // a link that put HSG/2026/1042 in one path part as HSG%2F2026%2F1042 doesn't open the case's folder.
  if (/%2f/i.test(url.pathname)) { res.writeHead(404); res.end('Not found'); return; }
  try {
    const relative = decodeURIComponent(url.pathname.slice('/demo/'.length));
    let file = path.resolve(root, relative || 'index.html');
    if (!file.startsWith(root)) throw new Error('Not found');
    // A folder serves its index.html, with or without the trailing slash, as a static host would: the webmail's
    // addresses (mail/inbox/id/<id>) are folders, so a reload or a link to one works.
    if ((await fs.stat(file).catch(() => null))?.isDirectory()) file = path.join(file, 'index.html');
    // Checked and read through one handle, so what is checked is what is served.
    const handle = await fs.open(file);
    let content;
    try {
      if (!(await handle.stat()).isFile()) throw new Error('Not found');
      content = await handle.readFile();
    } finally { await handle.close(); }
    if (to !== 8787 && TEXT.test(file)) content = relative === 'library/library.json' ? await movedManifest(content, to) : Buffer.from(movePort(content.toString('utf8'), to));
    const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8' }[path.extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type }); res.end(req.method === 'HEAD' ? undefined : content);
  } catch { res.writeHead(404); res.end('Not found'); }
}
if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  // The synthetic casework systems are generated, not committed: write them first if they're missing or old.
  const made = await ensureSystems();
  if (made.written) process.stdout.write(`Wrote ${made.written} demo system pages into demo/\n`);
  // With POWERLOADER_MODEL_CACHE set (tools/try-local.sh), /hf/ is a caching mirror of Hugging Face's models.
  const cache = process.env.POWERLOADER_MODEL_CACHE;
  const mirror = cache ? modelMirror(cache) : null;
  const server = http.createServer((req, res) => (mirror && req.url.startsWith('/hf/') ? mirror(req, res) : serveDemo(req, res, { to: port })));
  server.on('error', (error) => { process.stderr.write(`Could not start demo server: ${error.code}\n`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => process.stdout.write(`Demo: http://localhost:${server.address().port}/demo/\n`));
}
