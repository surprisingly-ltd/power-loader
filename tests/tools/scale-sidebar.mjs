// How the sidebar copes with size, in a real Firefox through Playwright, with tools/preview/stub.js standing in for
// the WebExtension API: the Flow builder on a flow drafted from the procedure near every limit
// (demo/scale/procedures/, tools/build-demo-scale.mjs), and Visualise drawing that procedure and that flow. Times
// are from a click to the page being idle again; screenshots go to --shots <dir>.
//   node tests/tools/scale-sidebar.mjs [--json out.json] [--shots dir]
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { firefox } from '@playwright/test';
import { firefoxPath } from './locators-playwright.mjs';
import { ensureSystems } from '../../tools/build-demo-systems.mjs';
import { NEAR_LIMITS } from '../../tools/build-demo-scale.mjs';
import { draftFromProcedure } from '../../extension/lib/procedures.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : null);
const jsonOut = arg('--json');
const shots = arg('--shots');
await ensureSystems();
const doc = JSON.parse(await fs.readFile(path.join(root, `demo/scale/procedures/${NEAR_LIMITS}.json`), 'utf8'));
const systems = Object.fromEntries(doc.systems.map((s) => [s.id, `http://localhost:8787/demo/scale/${s.id}/`]));
const { flow } = draftFromProcedure(doc, { systems, from: 'file', at: '2026-12-12T00:00:00.000Z' });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.md': 'text/markdown', '.wasm': 'application/wasm' };
const server = http.createServer(async (req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  try { const body = await fs.readFile(file); res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const stub = await fs.readFile(path.join(root, 'tools/preview/stub.js'), 'utf8');
const browser = await firefox.launch({ headless: true, executablePath: firefoxPath() });
const out = {};
const log = (k, v) => { out[k] = v; process.stdout.write(`${k}: ${JSON.stringify(v)}\n`); };
if (shots) await fs.mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false }); };

// Until the page has been idle (no task over 50 ms apart) for a moment: the time a click keeps it busy.
const idle = (page) => page.evaluate(() => new Promise((resolve) => {
  const t0 = performance.now();
  let last = performance.now(); // when the last long task ended
  let prev = last;
  const tick = () => {
    const now = performance.now();
    if (now - prev > 60) last = now; // a long task ran between two ticks
    prev = now;
    if (now - last > 400) resolve(Math.round(last - t0)); else setTimeout(tick, 10);
  };
  setTimeout(tick, 10);
}));
async function timed(page, fn) {
  const t = Date.now();
  await fn();
  await idle(page);
  return Date.now() - t - 400;
}

try {
  const seed = await browser.newPage();
  await seed.addInitScript(({ s, cfg }) => { window.__preview = cfg; (0, eval)(s); }, { s: stub, cfg: {} });
  await seed.goto(`${base}/extension/ui/base.css`);
  const set = await seed.evaluate(() => window.__previewLibrary());
  await seed.close();
  const local = {
    library: { current: set.commit, sets: { [set.commit]: set }, lastSync: { at: new Date().toISOString(), ok: true, commit: set.commit } },
    settings: { welcomed: '2026-11-24T09:00:00.000Z', mode: 'build', schemaVersion: 1, library: { baseUrl: 'http://localhost:8787/demo/library/', branch: 'main' } },
    flows: [flow], procedures: [{ id: doc.id, doc, file: `${NEAR_LIMITS}.json`, importedAt: '2026-12-12T00:00:00.000Z' }], procedureSystems: systems,
  };
  log('stored', { flowsBytes: JSON.stringify(local.flows).length, proceduresBytes: JSON.stringify(local.procedures).length });
  const sb = await browser.newPage({ viewport: { width: 400, height: 900 } });
  const errors = [];
  sb.on('pageerror', (e) => errors.push(e.message));
  await sb.addInitScript(({ s, cfg }) => { window.__preview = cfg; (0, eval)(s); }, { s: stub, cfg: { local, url: 'http://localhost:8787/demo/scale/index.html' } });
  let t = Date.now();
  await sb.goto(`${base}/extension/sidebar/sidebar.html`);
  await sb.locator(`[data-key="fl-open-${flow.id}"]`).waitFor({ timeout: 120000 });
  await idle(sb);
  log('sidebar.load (Build, the flows listed)', Date.now() - t - 400);
  await shot(sb, 'build-flows');

  log('flowBuilder.open', await timed(sb, () => sb.locator(`[data-key="fl-open-${flow.id}"]`).click()));
  log('flowBuilder.domNodes', await sb.evaluate(() => document.querySelectorAll('*').length));
  await shot(sb, 'flow-builder');
  // Typing in the flow's name: each key is a change saved and drawn again.
  const name = sb.locator('input[data-key="fl-name"], input[data-key="flow-name"]').first();
  if (await name.count()) log('flowBuilder.typeOneKey', await timed(sb, () => name.press('End').then(() => name.type('x'))));

  // The flow's Visualise tab, as a person opens it.
  const tab = sb.getByRole('tab', { name: 'Visualise', exact: true });
  if (await tab.count()) {
    const t1 = Date.now();
    await tab.click();
    await sb.locator('.vis-canvas canvas').first().waitFor({ timeout: 300000 });
    await idle(sb);
    log('flowBuilder.visualiseTab', Date.now() - t1 - 400);
    await shot(sb, 'flow-visualise');
  }

  // Visualise, drawn in a page of its own: the procedure, then the flow.
  const vis = await browser.newPage({ viewport: { width: 400, height: 900 } });
  await vis.addInitScript(({ s, cfg }) => { window.__preview = cfg; (0, eval)(s); }, { s: stub, cfg: {} });
  await vis.goto(`${base}/extension/sidebar/sidebar.html`);
  for (const which of ['procedure', 'flow']) {
    const ms = await vis.evaluate(async ({ doc: d, flow: f, which: w }) => {
      const { procedureGraph, flowGraph, flowItems } = await import('/extension/lib/visualise.js');
      const { graphView } = await import('/extension/ui/visualise.js');
      const { rerender } = await import('/extension/ui/dom.js');
      const region = document.createElement('div');
      region.style.width = '380px';
      document.body.replaceChildren(region);
      const t0 = performance.now();
      const graph = w === 'procedure' ? procedureGraph(d) : flowGraph(flowItems(f), f.fields);
      const built = performance.now() - t0;
      rerender(region, graphView({ key: `scale-${w}`, graph, label: 'Scale' }));
      // Drawn once Cytoscape has made its canvas and a frame has gone by after the layout.
      for (let i = 0; i < 12000 && !region.querySelector('canvas'); i++) await new Promise((r) => setTimeout(r, 10));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { ms: Math.round(performance.now() - t0), graphMs: Math.round(built), canvas: !!region.querySelector('canvas'), nodes: graph.nodes.length };
    }, { doc, flow, which });
    log(`visualise.${which}`, ms);
    await shot(vis, `visualise-${which}`);
  }
  if (errors.length) log('pageErrors', errors.slice(0, 5));
} finally {
  await browser.close();
  server.close();
}
if (jsonOut) await fs.writeFile(jsonOut, `${JSON.stringify(out, null, 2)}\n`);
