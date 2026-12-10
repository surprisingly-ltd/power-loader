// Export a demo flow as a Playwright script (lib/playwright-export.js exportPlaywright()), run it in Playwright
// Firefox against the demo, and compare what it reads with Power Loader's own reading of the same pages (the
// flow's templates as published, in jsdom). Uses the demo on http://localhost:8787 (pnpm demo), or starts it.
//
//   pnpm test:export:pw [flow] [case JSON]     → dist/export/<flow>/ (the exported folder, case.json and run.json)
//
// Exits 1 when a test fails or a value differs.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { exportPlaywright } from '../../extension/lib/playwright-export.js';
import { convertProfile } from '../../extension/lib/convert-profile.js';
import { engineSource, firefoxPath } from './locators-playwright.mjs';
import { serveDemo } from '../../tools/serve-demo.mjs';
import { ensureSystems } from '../../tools/build-demo-systems.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
// The case each demo flow is run on: its references, as a caseworker's case file would give them.
const CASES = { 'discretionary-housing-payment': { ref: '1042', clientId: '1042', tenancyRef: '1042' } };
const [flowName = 'discretionary-housing-payment', caseArg] = process.argv.slice(2);
const vars = caseArg ? JSON.parse(caseArg) : CASES[flowName];
if (!vars) throw new Error(`Give the case for ${flowName} as JSON, such as '{"ref":"1042"}'`);
// The exported flow's addresses are the demo's, on port 8787: a demo already there is used as it is.
let server = null;
if (!(await fetch('http://localhost:8787/demo/').then((r) => r.ok).catch(() => false))) {
  await ensureSystems();
  server = http.createServer(serveDemo);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(8787, '127.0.0.1', resolve); });
}

const flow = JSON.parse(fs.readFileSync(path.join(root, `demo/library/flows/${flowName}.flow.json`), 'utf8'));
const out = exportPlaywright(flow, { engineSource: engineSource(), convertProfile });
const dir = path.join(root, 'dist/export', flowName);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
for (const [f, text] of Object.entries(out)) fs.writeFileSync(path.join(dir, f), text);
fs.writeFileSync(path.join(dir, 'case.json'), JSON.stringify(vars));
// Playwright's own Firefox, or another revision (as tests/tools/locators-playwright.mjs finds it).
const exe = firefoxPath();
if (exe) {
  fs.writeFileSync(path.join(dir, 'playwright.config.ts'), out['playwright.config.ts']
    .replace("use: { ...devices['Desktop Firefox'] },", `use: { ...devices['Desktop Firefox'], launchOptions: { executablePath: ${JSON.stringify(exe)} } },`));
}
// Not execFileSync: the demo server started above runs in this process and must keep answering.
const passed = await new Promise((resolve) => {
  const child = spawn('npx', ['playwright', 'test', '--config', path.join(dir, 'playwright.config.ts'), '--reporter=line'], {
    cwd: dir, stdio: 'inherit', env: { ...process.env, PL_CASE: path.join(dir, 'case.json'), PL_OUT: path.join(dir, 'run.json') },
  });
  child.on('close', (code) => resolve(code === 0));
  child.on('error', () => resolve(false));
});
const run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));

// Power Loader's own reading is of the demo's page as this checkout has it (what the demo serves on 8787).
await ensureSystems();
const demoDir = path.join(root, 'demo');
function demoPage(url) {
  const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/demo\//, '');
  const file = path.resolve(demoDir, rel);
  if (!file.startsWith(demoDir + path.sep)) throw new Error(`Not a demo page: ${url}`);
  return fs.readFileSync(file, 'utf8');
}
const expected = {};
for (const step of flow.files['steps.json'].steps.filter((s) => s.role === 'input' && s.profileId)) {
  const p = flow.files[`profiles/pages/${step.profileId}.json`];
  const url = p.urlPattern.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(expected[k] ?? vars[k]));
  const doc = new JSDOM(demoPage(url), { url }).window.document;
  const data = globalThis.PowerLoaderExtract.extract(doc, p, { baseUrl: url, url }).data || {};
  for (const [k, v] of Object.entries(data)) if (!k.startsWith('@')) expected[k] = v;
}
const diffs = Object.keys({ ...expected, ...run.data }).filter((k) => JSON.stringify(expected[k] ?? null) !== JSON.stringify(run.data[k] ?? null));
console.log(`\n${passed ? 'Every test passed' : 'A TEST FAILED'}; ${Object.keys(run.data).length} values read, ${Object.keys(run.filled).length} boxes filled; ${diffs.length} different from Power Loader`);
for (const k of diffs) console.log(`  ${k}: Power Loader ${JSON.stringify(expected[k])}, the export ${JSON.stringify(run.data[k])}`);
console.log(`The exported folder: ${dir}`);
server?.close();
process.exit(passed && !diffs.length ? 0 : 1);
