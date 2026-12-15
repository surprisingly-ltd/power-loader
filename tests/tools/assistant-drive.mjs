// Drives the ✦ Assistant end to end in a real Firefox, as a person would: makes a flow from a demo procedure, with
// no system addresses known, answering the assistant's questions, opening the pages it asks for and using "Use the
// current tab"; then checks every page it made was tested and the flow builder lists no problem or warning, and runs
// a case through the flow on another case, checking each value clipped and each box filled against the demo's data,
// then submits the form as the caseworker would, clips its reference and checks the email holds it.
// It also records what the build cost (<procedure>.metrics.json): the assistant's requests and tokens, its tool calls
// by name, what the person was asked, and the time taken; tests/tools/assistant-drive-compare.mjs compares two sets.
// And the conversation as the model had it (<procedure>.trace.json), to read a run back.
// Real AI throughout: the assistant uses the remote AI tools/try-local.sh sets up (tools/try-local-ai.mjs), and a
// model plays the caseworker, from the scenario's facts (tests/tools/assistant-drive/scenarios/<procedure>.json).
// Not a CI test: the answers vary from run to run. It never sends anything but the demo's fictional records.
//
//   pnpm drive:assistant [procedure…] [--start how] [--watch] [--pace ms] [--no-case] [--headful] [--keep] [--out dir] [--port n] [--runs n]
//
//   procedure   rent-support-review, change-of-circumstances (both when none is named), or arrears-recovery:
//               several cases, one route at a time (runRoutes(): docs/plans/per-case-grounding.md, *The drive*)
//   --watch     Firefox's own sidebar (as when opened from its sidebar menu), a pause between actions, and Firefox
//               left open at the end (closing it, or Ctrl+C, finishes): to see it work, hands off
//   --pace ms   the pause between actions (0; 1500 with --watch)
//   --no-case   make the flow only, without running a case through it
//   --port n    the driver's own port, which the sidebar polls (8799): another for a second run at the same time
//   --demo-port n  the demo's port (8787): another beside a demo already on 8787 (another checkout's), with every
//               address in the demo and the copy of the extension moved there, as tools/try-local.sh --port does
//   --flow file without the procedure, case by case: start from the flow an earlier run built (its report's
//               .json, which keeps it as "built"), skipping the first conversation: to iterate on the cases fast
//   --headful   Firefox's window shown (without --watch it runs headless, as the Firefox suites do: headless
//               Firefox still has WebGPU for the on-device privacy model)
//   --keep      keep the Firefox profile and the copy of the extension (their folder is printed)
//   --out dir   where the report goes (a new folder in the system's temporary folder otherwise)
//   --runs n    run each procedure n times, one after another, into <dir>/run-1/, run-2/…
//   --start how how the flow is begun: procedure (from the library's procedure, the default), or without it, from
//               the scenario's withoutProcedure (the caseworker knows the work, the assistant only what they say):
//               described (New flow, named, ✦ Describe it to the assistant with a short outline) or empty (New
//               flow, named, Build it manually, then the assistant on the empty flow); both, one after the other
//
// Needs: a provider's key in the environment or .env.eval (as for pnpm eval:assistant), Firefox, and the demo
// server's port 8787 (or --demo-port's) free or already serving this checkout's demo (it is started, with the model
// mirror, when it isn't).
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVIDERS, complete, evalModel } from './eval-model.mjs';
import { tabsFor } from './assistant-drive/tabs.mjs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { compileFlow, routesOfFlow, validateFlow } from '../../extension/lib/flows.js';
import { openStep } from '../../extension/lib/journey.js';
import { fieldState } from '../../extension/lib/case.js';
import { flattenSteps } from '../../extension/lib/procedures.js';
import { norm, typeOf } from '../../extension/lib/fields.js';
import { buildData, buildRecovery } from '../../tools/build-demo-systems.mjs';
import { addressData } from '../../tools/build-demo-addresses.mjs';
import { metricsOf } from './assistant-drive/metrics.mjs';
import { movePort, movedManifest } from '../../tools/serve-demo.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const here = path.join(root, 'tests/tools/assistant-drive');
const DEMO_PORT = Number(process.argv.includes('--demo-port') ? process.argv[process.argv.indexOf('--demo-port') + 1] : 8787);
if (!Number.isInteger(DEMO_PORT) || DEMO_PORT < 1024 || DEMO_PORT > 65535) { console.error('--demo-port takes a port, 1024 to 65535'); process.exit(2); }
const DEMO = `http://localhost:${DEMO_PORT}/demo/`;
const ALL = ['rent-support-review', 'change-of-circumstances'];

// ------------------------------------------------------------------ arguments

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name, d) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };
const opts = {
  watch: flag('--watch'),
  headless: !flag('--watch') && !flag('--headful'),
  keep: flag('--keep'),
  noCase: flag('--no-case'),
  pace: Number(value('--pace', flag('--watch') ? 1500 : 0)),
  out: value('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'power-loader-drive-'))),
  runs: argv.includes('--runs') ? Number(value('--runs')) : 0,
  port: Number(value('--port', 8799)),
  start: value('--start', 'procedure'),
  // A flow an earlier run built without the procedure (its report's .json, or the flow's own): its first
  // conversation is skipped, and the run goes on from the cases after the first.
  flow: value('--flow', null),
  // steps: stop once the assistant has written the steps, and check they read what the scenario's `covers` names
  // (a few minutes, for working on how it asks before writing them).
  until: value('--until', null),
};
const STARTS = { procedure: ['procedure'], described: ['described'], empty: ['empty'], both: ['empty', 'described'] };
if (opts.until && opts.until !== 'steps') { console.error('--until takes steps'); process.exit(2); }
if (!STARTS[opts.start]) { console.error('--start takes procedure, described, empty or both'); process.exit(2); }
const CTL_PORT = opts.port; // the bridge's copy is given it (makeCopy)
if (argv.includes('--runs') && !(Number.isInteger(opts.runs) && opts.runs >= 1)) { console.error('--runs takes a whole number, 1 or more'); process.exit(2); }
if (opts.watch && opts.runs > 1) { console.error('--watch and --runs more than 1 don’t go together'); process.exit(2); }
const named = argv.filter((a, i) => !a.startsWith('--') && !['--pace', '--out', '--runs', '--port', '--demo-port', '--start', '--flow', '--until'].includes(argv[i - 1]));
const procedures = named.length ? named : ALL;
for (const p of procedures) if (!fs.existsSync(path.join(here, 'scenarios', `${p}.json`))) { console.error(`No scenario for ${p}: tests/tools/assistant-drive/scenarios/${p}.json`); process.exit(2); }
for (const p of procedures) {
  const sc = JSON.parse(fs.readFileSync(path.join(here, 'scenarios', `${p}.json`), 'utf8'));
  if (opts.start !== 'procedure' && !sc.withoutProcedure) { console.error(`${p} has no withoutProcedure in its scenario: --start ${opts.start} needs one`); process.exit(2); }
}

// The same provider tools/try-local-ai.mjs gives the assistant, unless EVAL_PROVIDER says otherwise.
const has = (k) => typeof process.env[k] === 'string' && process.env[k].trim() !== '';
if (!has('EVAL_PROVIDER')) {
  const first = has('POWERLOADER_AI_PROVIDER') ? process.env.POWERLOADER_AI_PROVIDER : ['anthropic', 'openrouter', 'openai'].find((p) => has(PROVIDERS[p].key));
  if (first) process.env.EVAL_PROVIDER = first;
}
const m = evalModel(process.env);
if (m.problem) { console.error(`The caseworker's model: ${m.problem}`); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pace = () => sleep(opts.pace);
const say = (s) => console.log(s);

// ------------------------------------------------------------------ the control server the sidebar's bridge polls

const queue = [];
let waiter = null;
const pending = new Map();
let lastId = 0;
const consoleLines = [];
const body = async (req) => { let s = ''; for await (const c of req) s += c; return s; };
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/next') {
    if (queue.length) return res.end(JSON.stringify(queue.shift()));
    const t = setTimeout(() => { waiter = null; res.end('null'); }, 20000);
    waiter = (c) => { clearTimeout(t); waiter = null; res.end(JSON.stringify(c)); };
    return undefined;
  }
  if (req.url === '/result') { const r = JSON.parse(await body(req)); pending.get(r.id)?.(r); pending.delete(r.id); return res.end('ok'); }
  if (req.url === '/log') { consoleLines.push(await body(req)); return res.end('ok'); }
  return res.writeHead(404).end();
});
await new Promise((resolve, reject) => server.once('error', reject).listen(CTL_PORT, '127.0.0.1', resolve)).catch((e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.error(`Port ${CTL_PORT} is in use: another driver is running? Wait for it, or give this one another with --port.`);
  process.exit(2);
});

/** One command to the sidebar; resolves with its result, or throws its error. */
function cmd(c, timeout = 60000) {
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`the sidebar didn't answer ${c.op}`)); }, timeout);
    pending.set(id, (r) => { clearTimeout(timer); if (r.error) reject(new Error(r.error)); else resolve(r.result); });
    const full = { ...c, id };
    if (waiter) waiter(full); else queue.push(full);
  });
}

// ------------------------------------------------------------------ the demo server, the copy of the extension, Firefox

const serving = async () => fetch(DEMO).then((r) => r.ok, () => false);
let demoServer = null;
async function startDemo() {
  if (!fs.existsSync(path.join(root, 'demo/cm'))) {
    say('Building the demo systems (tools/build-demo-systems.mjs)…');
    spawnSync(process.execPath, ['tools/build-demo-systems.mjs'], { cwd: root, stdio: 'inherit' });
  }
  if (await serving()) {
    // Another checkout's server (another worktree, another run) serves its own demo: never test against that.
    // On another port the demo is served with its addresses moved, and library.json with the hashes of the files so.
    const asServed = async (file) => { const disk = fs.readFileSync(path.join(root, 'demo', file)); return DEMO_PORT === 8787 ? disk.toString('utf8') : file === 'library/library.json' ? (await movedManifest(disk, DEMO_PORT)).toString('utf8') : movePort(disk.toString('utf8'), DEMO_PORT); };
    const same = async (file) => (await fetch(`${DEMO}${file}`).then((r) => r.text(), () => '')) === await asServed(file);
    if (!(await same('assets/casework.js')) || !(await same('library/library.json'))) {
      throw new Error(`Port ${DEMO_PORT} serves a different copy of the demo (another checkout?): wait until it stops, or give this run another with --demo-port`);
    }
    say(`Using the demo already served on ${DEMO}`);
    return;
  }
  demoServer = spawn(process.execPath, ['tools/serve-demo.mjs'], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, PORT: String(DEMO_PORT), POWERLOADER_MODEL_CACHE: process.env.POWERLOADER_MODEL_CACHE || path.join(os.homedir(), '.cache/power-loader/models') },
  });
  for (let i = 0; i < 100 && !(await serving()); i++) await sleep(100);
  if (!(await serving())) throw new Error(`The demo server didn’t start on port ${DEMO_PORT}`);
}

// The background tools/try-local.sh gives its copy (the remote AI, the model mirror, the demo library), then the
// person's tab on the demo and the sidebar: a background tab beside it, or with --watch Firefox's own sidebar.
function backgroundScript(watch) {
  const sh = fs.readFileSync(path.join(root, 'tools/try-local.sh'), 'utf8');
  const m2 = sh.match(/^cat > "\$dev\/try-local\.js" <<'JS'\n([\s\S]*?)\nJS$/m);
  if (!m2) throw new Error('tools/try-local.sh no longer writes try-local.js as this script expects');
  return `${m2[1]}
if (!(await browser.storage.session.get('driveTabs')).driveTabs) {
  await browser.storage.session.set({ driveTabs: true });
  const [first, ...rest] = await browser.tabs.query({});
  await browser.tabs.update(first.id, { url: ${JSON.stringify(DEMO)}, active: true });
  if (rest.length) await browser.tabs.remove(rest.map((t) => t.id));
  // With --watch the sidebar is Firefox's own, opened as the extension is installed (open_at_install).
  if (${watch}) await browser.windows.update(first.windowId, { state: 'maximized' });
  else {
    const panel = browser.runtime.getURL(\`sidebar/sidebar.html?window=\${first.windowId}\`);
    await browser.tabs.create({ url: panel, active: false, windowId: first.windowId });
  }
}
`;
}

function makeCopy(dir) {
  const dev = path.join(dir, 'extension');
  fs.cpSync(path.join(root, 'extension'), dev, { recursive: true });
  const aiFile = path.join(dev, 'try-local.ai.json');
  const out = spawnSync(process.execPath, ['tools/try-local-ai.mjs', aiFile], { cwd: root, encoding: 'utf8', env: process.env });
  say(`  ${out.stdout.trim()}`);
  if (!fs.existsSync(aiFile)) throw new Error('No remote AI for the assistant: set a provider’s key (see tools/try-local-ai.mjs)');
  const ai = JSON.parse(fs.readFileSync(aiFile, 'utf8'));
  fs.writeFileSync(path.join(dev, 'try-local.js'), backgroundScript(opts.watch));
  fs.writeFileSync(path.join(dev, 'sidebar/drive-bridge.js'), fs.readFileSync(path.join(here, 'bridge.js'), 'utf8').replace("'http://127.0.0.1:8799'", `'http://127.0.0.1:${CTL_PORT}'`));
  const html = path.join(dev, 'sidebar/sidebar.html');
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace('</body>', '<script type="module" src="drive-bridge.js"></script></body>'));
  // The sidebar in a window of its own works on the browser window it is given, as the real sidebar does on its own.
  const sb = path.join(dev, 'sidebar/sidebar.js');
  const was = 'ui.windowId = (await browser.windows.getCurrent()).id;';
  const src = fs.readFileSync(sb, 'utf8');
  if (!src.includes(was)) throw new Error(`extension/sidebar/sidebar.js no longer has “${was}”: update tests/tools/assistant-drive.mjs`);
  fs.writeFileSync(sb, src.replace(was, "ui.windowId = Number(new URLSearchParams(location.search).get('window')) || (await browser.windows.getCurrent()).id;"));
  // The assistant's session where the bridge reads what it cost (the metrics op).
  const as = path.join(dev, 'sidebar/assistant.js');
  const kept = 'asUi.session = session;';
  const asSrc = fs.readFileSync(as, 'utf8');
  if (!asSrc.includes(kept)) throw new Error(`extension/sidebar/assistant.js no longer has “${kept}”: update tests/tools/assistant-drive.mjs`);
  fs.writeFileSync(as, asSrc.replace(kept, `${kept} globalThis.driveSession = session;`));
  const manifest = JSON.parse(fs.readFileSync(path.join(dev, 'manifest.json'), 'utf8'));
  manifest.background.scripts = ['try-local.js'];
  // Watched, the sidebar is the real one, as when the person opens it from Firefox's sidebar menu.
  if (opts.watch) manifest.sidebar_action.open_at_install = true;
  manifest.host_permissions = [...(manifest.host_permissions || []), 'http://localhost/*', 'http://127.0.0.1/*', ai.origin];
  fs.writeFileSync(path.join(dev, 'manifest.json'), JSON.stringify(manifest, null, 2));
  // On another port, every address the copy names on 8787 (the setup above, its bundled templates) is moved there.
  if (DEMO_PORT !== 8787) {
    for (const e of fs.readdirSync(dev, { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !/\.(js|json)$/.test(e.name)) continue;
      const file = path.join(e.parentPath, e.name);
      fs.writeFileSync(file, movePort(fs.readFileSync(file, 'utf8'), DEMO_PORT));
    }
  }
  return dev;
}

function startFirefox(dir, dev) {
  const profile = path.join(dir, 'profile');
  fs.mkdirSync(profile, { recursive: true });
  const ff = spawn(process.execPath, [path.join(root, 'node_modules/web-ext/bin/web-ext.js'), 'run', '--source-dir', dev, '--firefox-profile', profile,
    '--profile-create-if-missing', '--keep-profile-changes', '--no-input', '--no-reload', '--pref', 'dom.webgpu.enabled=true', ...(opts.headless ? ['--arg=-headless'] : [])], {
    cwd: root, detached: true, stdio: ['ignore', 'ignore', 'pipe'], env: process.env,
  });
  let err = '';
  ff.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
  return { ff, profile, stderr: () => err };
}

function stopFirefox({ ff, profile }) {
  try { process.kill(-ff.pid, 'SIGTERM'); } catch { /* gone */ }
  // web-ext can leave Firefox behind: anything still running on this profile.
  const left = spawnSync('pgrep', ['-f', '--', `-profile ${profile}`], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  for (const pid of left) { try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ } }
}

// ------------------------------------------------------------------ the caseworker the model plays

// A page's address as the caseworker names it: its url, or with `view` (one page opened in a different state, such as
// another tab clicked) "url (view)", so two entries for one address are told apart.
const pageKey = (p) => (p.view ? `${p.url} (${p.view})` : p.url);
const pageNamed = (s, key) => s.pages.find((p) => pageKey(p) === key) || s.pages.find((p) => p.url === key);
const pageList = (s) => s.pages.map((p) => `- ${pageKey(p)}: ${p.about}`).join('\n');
const systemPrompt = (s) => `You are a caseworker building a Power Loader flow ${s.without ? `for your team's work "${s.without.name}", which has no written procedure: you know the work, and the assistant knows only what you have told it,` : `from your team's procedure "${s.procedure}"`} with its assistant, in the browser. You answer the assistant as the person sitting at the computer would: briefly, from what you know, never inventing what you don't.

What you know:
${s.facts.map((f) => `- ${f}`).join('\n')}

Pages you can open in your tab (the address, and what it is):
${pageList(s)}

${s.without ? `How you answer: as a busy caseworker typing into a chat box. One or two short sentences, at most about 25 words, answering only what was asked, in plain everyday words. Don't list everything you know or explain the work unasked: when a question asks about several things, give the main points and let the assistant ask again. Pick an option only when it is right for your work; otherwise say how it is in a few words.

` : ''}Reply with one JSON object and nothing else, one of:
{"open": "<an address from the list, as written there>"}   to open the page the assistant asks for
{"option": <the number of an option offered>}
{"answer": "<your words>"}
{"skip": true}   when nothing you can open or say fits`;

async function decide(s, look, kind, transcript) {
  const options = kind === 'question' ? look.pending.controls.filter((c) => /^as-option-\d+$/.test(c.key)).map((c) => c.text) : [];
  const ask = [
    `The conversation so far (the latest last):\n${look.log.join('\n---\n')}`,
    `Your tab shows: ${look.tab.title} <${look.tab.url}>`,
    kind === 'open' ? `The assistant asks you to open a page in your tab:\n${look.pending.text}\nReply {"open": …} with the page from your list that fits, or {"skip": true}.`
      : `The assistant asks:\n${look.pending.text}\n${options.length ? `Options:\n${options.map((o, i) => `${i}: ${o}`).join('\n')}\nReply {"option": n} or, when none fits, {"answer": …}.` : 'Reply {"answer": …}.'}`,
  ].join('\n\n');
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text } = await complete(m, process.env, { system: systemPrompt(s), messages: [{ role: 'user', content: ask }], maxTokens: 600 });
    try {
      const d = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      if (d.open && !s.pages.some((p) => pageKey(p) === d.open)) throw new Error('not a listed page');
      if (Number.isInteger(d.option) && !options[d.option]) throw new Error('not an option');
      transcript.push({ asked: look.pending.text, decided: d });
      return d;
    } catch { /* asked again once */ }
  }
  transcript.push({ asked: look.pending.text, decided: { skip: true }, note: 'the caseworker’s model gave no usable answer' });
  return { skip: true };
}

// ------------------------------------------------------------------ without the procedure

// The scenario as a caseworker has it with no written procedure: what they know of the work in place of what the
// procedure says (facts naming the procedure are left out), the flow's name and the outline they type.
// A scenario whose cases ground routes (arrears-recovery.json) gives its own pages and case to run without one: the
// flow is made in one conversation, and one case is run through it as rent-support-review's is.
const withoutProcedure = (s, start) => {
  const { cases, ...rest } = s;
  return {
    ...rest,
    // Grounded one case at a time as a procedure's flow is: the first case is the one the flow is made with.
    cases: s.withoutProcedure.cases,
    start,
    without: s.withoutProcedure,
    // The procedure's facts, and those for grounding one route per case ("your case"), are left out.
    facts: [...s.facts.filter((f) => !/procedure|your case/i.test(f)), ...s.withoutProcedure.facts],
    pages: s.withoutProcedure.pages || s.pages,
    case: s.withoutProcedure.case || s.case,
  };
};

// The flow this run made: from the procedure, the one drafted from it; otherwise the only one (a fresh profile).
const flowOf = (s, flows = []) => (s.without ? flows.at(-1) : flows.find((f) => f.procedure?.id === s.procedure)) || null;

/**
 * New flow, as the person does it with no procedure: named, then Build it manually (empty) and the assistant
 * started from its tab, or ✦ Describe it to the assistant with the outline, which starts it. Leaves the assistant
 * started (build() carries on with { converse: true }); false, with a problem, when it can't be.
 */
async function startWithout(s, report) {
  await welcomed();
  await cmd({ op: 'click', key: 'mode-build' }); await sleep(800);
  await cmd({ op: 'click', key: 'sb-tab-flows' }); await sleep(800);
  await cmd({ op: 'click', key: 'fl-new' }); await sleep(800);
  // Step 1, start from the library: there are procedures, but none for this work.
  if ((await look({ app: true })).controls.some((c) => c.key === 'fl-start-skip')) { await cmd({ op: 'click', key: 'fl-start-skip' }); await sleep(800); }
  await cmd({ op: 'type', key: 'fl-start-name', value: s.without.name }); await sleep(500);
  await pace();
  if (s.start === 'empty') {
    await cmd({ op: 'click', key: 'fl-start-manual' }); await sleep(1500);
    // Anywhere the person could start the assistant on the flow they have: its tab, or a button.
    const l = await look({ app: true });
    const keys = l.controls.map((c) => c.key);
    report.offered = keys.filter((k) => /^(fv-tab-assistant|as-start|proc-assistant|as-resume)$/.test(k));
    if (keys.includes('fv-tab-assistant')) { await cmd({ op: 'click', key: 'fv-tab-assistant' }); await sleep(800); }
    const again = (await look({ app: true })).controls.map((c) => c.key);
    const start = ['as-start', 'proc-assistant'].find((k) => again.includes(k));
    if (!start) {
      report.problems.push('The assistant isn’t offered on an empty flow: Build it manually gives no ✦ Assistant tab and no button to start it');
      report.seen = (l.app || '').slice(0, 2500);
      say('  ✗ no assistant on the empty flow');
      return false;
    }
    await cmd({ op: 'click', key: start });
    return true;
  }
  await cmd({ op: 'click', key: 'fl-start-describe-go' }); await sleep(800);
  await cmd({ op: 'type', key: 'fl-start-describe', value: s.without.outline }); await sleep(500);
  say(`  types the outline:\n${s.without.outline.replace(/^/gm, '    ')}`);
  await pace();
  // Made with the outline as its guidance, and the assistant started on it: the conversation does the rest.
  await cmd({ op: 'click', key: 'fl-start-send' });
  return true;
}

// ------------------------------------------------------------------ one procedure: make the flow, check it, run a case

const look = (extra = {}) => cmd({ op: 'look', ...extra });

async function waitReady() {
  for (let i = 0; i < 60 && !consoleLines.some((l) => l.includes('bridge up')); i++) await sleep(1000);
  if (!consoleLines.some((l) => l.includes('bridge up'))) throw new Error('The sidebar didn’t start (no bridge)');
  // The on-device privacy model, ready before anything is sent.
  for (let i = 0; i < 120; i++) {
    if (/Ready ·/.test((await look({ app: true, max: 4000 })).app || '')) return;
    await sleep(5000);
  }
  throw new Error('The privacy model didn’t get ready');
}

// A page of the scenario: its address, or (with from) the page it is reached from by clicking its then.
const visit = async (s, url) => {
  const page = pageNamed(s, url);
  await cmd({ op: 'go', url: page?.from || page?.url || url });
  await onPage(page);
};
// What the caseworker does once a page is open: types in its boxes (a search: `type`, [label, value] pairs), then
// clicks its `then` links or buttons.
const onPage = async (page) => {
  for (const [label, value] of page?.type || []) await cmd({ op: 'pagetype', label, value }).catch(() => {});
  for (const words of page?.then || []) await cmd({ op: 'pageclick', text: words }).catch(() => {});
};

// { converse: true }: the conversation only, already started (grounding a route from the Case tab).
async function build(s, report, { converse = false } = {}) {
  if (!converse) {
    await cmd({ op: 'click', key: 'mode-build' }); await sleep(800);
    await cmd({ op: 'click', text: 'Northshire Handbook' }); await sleep(800);
    await cmd({ op: 'click', key: `proc-open-library-${s.procedure}` }); await sleep(800);
    await pace();
    await cmd({ op: 'click', text: '✦ Make a flow from this procedure' });
  }
  const started = Date.now();
  let idle = 0;
  for (let turn = 0; turn < 400 && Date.now() - started < 60 * 60000; turn++) {
    const l = await look();
    // The person's part: from seeing what they are asked to having answered it, not the assistant's time.
    const asked = Date.now();
    const answered = () => { report.personMs += Date.now() - asked; };
    if (l.dialogs.length) {
      const d = l.dialogs.at(-1);
      // A note the assistant rewrites that an earlier conversation kept (an earlier case's route): kept.
      if (/^Keep the assistant’s note /.test(d.text)) {
        (report.keptNotes ||= []).push(`${d.text.split('\n')[0].replace(/^Keep the assistant’s note |\?$/g, '')}`);
        say(`  ▸ keeps the note ${d.text.split('\n')[0].replace(/^Keep the assistant’s note |\?$/g, '')}`);
        await pace();
        await cmd({ op: 'click', text: 'Keep the note', dialog: true });
        answered(); idle = 0; continue;
      }
      if (/Welcome to Power Loader/.test(d.text)) { say(`  the welcome again (the sidebar started ${consoleLines.filter((x) => x.includes('bridge up')).length} times)`); await welcomed(); continue; }
      if (!d.controls.some((c) => c.key === 'px-send')) { report.problems.push(`An unexpected dialog: ${d.text.slice(0, 300)}`); return; }
      const unredacted = d.controls.filter((c) => !c.key && c.text && !/redacted:|What the|Original|^Add$|Cancel|Copy what|Show the HTML/.test(c.text)).map((c) => c.text);
      report.previews.push({ what: d.text.split('\n')[1] || d.text.slice(0, 120), redacted: (d.text.match(/(\d+) values? redacted/) || [])[1] || '0', unredacted });
      report.asked.previews++;
      say(`  ▸ sends: ${(d.text.split('\n')[1] || '').slice(0, 90)}`);
      await pace();
      await cmd({ op: 'click', key: 'px-send', dialog: true });
      answered();
      idle = 0;
      await sleep(1500);
      continue;
    }
    if (l.pending) {
      idle = 0;
      const keys = l.pending.controls.map((c) => c.key);
      if (keys.includes('as-look-send')) {
        // A page the assistant would read, shown on the page (sidebar/look.js): let in from the card, or, when the
        // page changed after it was read, from the exact text (the dialog, next time round).
        const t = l.pending.text;
        const unredacted = l.pending.controls.filter((c) => c.key === 'as-look-plain-value').map((c) => c.text);
        report.previews.push({ what: 'What the assistant would read of the page in the tab (shown on the page)', redacted: (t.match(/(\d+) values? redacted/) || [])[1] || '0', unredacted });
        report.asked.previews++;
        say(`  ▸ lets in the page in the tab${unredacted.length ? `; sent as written: ${unredacted.join(', ')}` : ''}`);
        await pace();
        if (/changed after it was read|tab has moved on/.test(t)) { report.asked.previews--; report.previews.pop(); await cmd({ op: 'click', key: 'as-look-exact' }); } else await cmd({ op: 'click', key: 'as-look-send' });
        answered();
        await sleep(1500);
        continue;
      }
      if (keys.includes('as-open-done')) {
        // A system's first page: the person's tab, once it is open, also says where the system is.
        if (/This tells the assistant where .+ is/.test(l.pending.text)) report.asked.systems++;
        report.asked.opens++;
        const d = await decide(s, l, 'open', report.transcript);
        say(`  ? ${l.pending.text.split('\n')[1]?.slice(0, 100) || 'Open a page'}  → ${d.open ? `opens ${d.open}` : 'skips'}`);
        if (d.open) {
          await visit(s, d.open); await pace(); await cmd({ op: 'click', key: 'as-open-done' });
          // Making the page reads it first, which waits for a page still loading (aria-busy) for a few seconds:
          // the card stays until then, and isn't a second request.
          for (let i = 0; i < 40 && ((await look()).pending?.controls || []).some((x) => x.key === 'as-open-done'); i++) await sleep(500);
        } else await cmd({ op: 'click', key: 'as-pending-skip' });
      } else {
        report.asked.questions++;
        const d = await decide(s, l, 'question', report.transcript);
        say(`  ? ${l.pending.text.split('\n')[1]?.slice(0, 100) || ''}  → ${JSON.stringify(d)}`);
        await pace();
        // The card's GOV.UK choices: an option, then Answer; or Something else, its box, then Answer (a question
        // without options is the box alone).
        if (Number.isInteger(d.option)) { await cmd({ op: 'click', key: `as-option-${d.option}` }); await cmd({ op: 'click', key: 'as-answer-send' }); } else if (d.answer) {
          if (keys.includes('as-option-other')) { await cmd({ op: 'click', key: 'as-option-other' }); await sleep(200); }
          await cmd({ op: 'type', key: keys.includes('as-answer') ? 'as-answer' : 'as-other', value: d.answer });
          await cmd({ op: 'click', key: 'as-answer-send' });
        } else await cmd({ op: 'click', key: 'as-pending-skip' });
      }
      answered();
      await sleep(1500);
      continue;
    }
    if (opts.until === 'steps' && turn % 3 === 0 && (await storedFlow(s))?.procedure?.doc?.steps?.length) { report.summary = 'stopped once the steps were written (--until steps)'; return; }
    if (l.busy) { idle = 0; await sleep(2000); continue; }
    // Neither asking nor working, twice running: the assistant has finished.
    if (++idle >= 3) { report.summary = (await look({ last: 1 })).log.at(-1) || ''; return; }
    await sleep(2000);
  }
  report.problems.push('The assistant didn’t finish within an hour or 400 turns');
}

// The flows as stored: each under its own key (flow:<id>, in flowIds' order), or under the old single key.
async function storedFlows() {
  const { flowIds = [], flows = [] } = await cmd({ op: 'stored', keys: ['flowIds', 'flows'] });
  const own = flowIds.length ? await cmd({ op: 'stored', keys: flowIds.map((id) => `flow:${id}`) }) : {};
  return [...flowIds.map((id) => own[`flow:${id}`]).filter(Boolean), ...flows.filter((f) => !flowIds.includes(f.id))];
}

async function check(s, report) {
  const flows = await storedFlows();
  const flow = flowOf(s, flows);
  if (!flow) { report.problems.push('No flow was made'); return null; }
  const journey = new Set(flow.journey || flow.pages.map((p) => p.id));
  // A flow grounded a case at a time: the pages on no grounded route.
  const onGrounded = new Set((routesOfFlow(flow) || []).filter((r) => r.grounded).flatMap((r) => r.pages));
  const notVisited = new Set(routesOfFlow(flow) ? flow.pages.filter((p) => !onGrounded.has(p.id)).map((p) => p.id) : []);
  for (const p of flow.pages.filter((x) => journey.has(x.id) && ['input', 'output'].includes(x.role))) {
    const t = p.draft?.tested;
    const keys = p.draft?.profile?.fields ? Object.keys(p.draft.profile.fields) : (p.draft?.picks || []).filter((x) => x.key).map((x) => x.key);
    const state = !p.draft ? 'not made' : !t ? 'made, not tested' : t.ok ? 'tested OK' : `test failed (${Object.entries(t.fields || {}).filter(([, v]) => !v.ok).map(([k, v]) => `${k}: ${v.error}`).concat(t.leaks || []).join('; ')})`;
    // The template itself, for the .json report: the demo's records are fictional, and a failed one needs reading.
    report.pages.push({ id: p.id, role: p.role, name: p.name, state, values: keys.length, profile: p.draft?.profile || null });
    if (state !== 'tested OK' && !(notVisited.has(p.id) && !p.draft)) report.problems.push(`${p.role === 'output' ? 'Form' : 'Page'} “${p.name}”: ${state}`);
    if (notVisited.has(p.id) && !p.draft) report.pages.at(-1).state = 'not visited yet (a route no case has taken)';
  }
  // The flow builder's checks, as the person sees them: a flow made from the procedure leaves none. Pages not
  // visited yet are flagged quietly there, never as problems.
  for (const i of validateFlow(flow).filter((x) => x.level !== 'todo')) {
    report.checks.push(`${i.level === 'error' ? 'problem' : 'warning'} ${i.code}: ${i.text}`);
    report.problems.push(`Check: ${i.level === 'error' ? 'problem' : 'warning'}: ${i.text}`);
  }
  report.notes = (flow.procedure?.notes || []).map((n) => n.text);
  // The steps the assistant wrote, without the procedure: each, indented under its decision's answer.
  if (s.without && flow.procedure?.doc) {
    const lines = [];
    const walk = (steps, depth) => { for (const x of steps || []) { lines.push(`${'  '.repeat(depth)}${x.id} [${x.kind}] ${x.text}`); for (const a of x.answers || []) { lines.push(`${'  '.repeat(depth + 1)}→ ${a.answer}`); walk(a.steps, depth + 2); } } };
    walk(flow.procedure.doc.steps, 0);
    report.drafted = lines.join('\n');
  }
  // Each email: who it goes to and who set that (the person's answer, or the assistant as {key} of a field).
  report.emails = flow.pages.filter((p) => p.role === 'email').map((p) => `“${p.name}”: to ${p.email?.to ? `${p.email.to}${/^\{\w+\}$/.test(p.email.to) ? ' (set by the assistant)' : p.emailBy?.to === 'ai' ? ' (from the caseworker’s answer)' : ''}` : 'NOT SET'}${p.email?.cc ? `, cc ${p.email.cc}` : ''}; subject “${p.email?.subject || ''}”${p.emailBy?.body === 'ai' || p.emailBy?.subject === 'ai' ? ' (words written by the assistant)' : ''}`);
  report.fields = Object.entries(flow.fields).map(([k, f]) => `${k} (${f.label || k}${f.type ? `, ${f.type}` : ''})`);
  report.unbound = Object.entries(flow.fields).filter(([, f]) => f.drafted && !f.manual && !f.bound).map(([k]) => k);
  return flow;
}

// What the case should give: the scenario's paths into the demo's own record of the case (tools/build-demo-systems.mjs).
function expected(s) {
  const c = s.case;
  if (!c.no || !c.expect) return {};
  const all = buildData();
  const found = all.find((x) => x.no === c.no);
  if (!found) throw new Error(`The demo has no case ${c.no}`);
  // The arrears recovery's legal action, Universal Credit and consent: recovery.notice.served, recovery.uc.ref…
  const record = { ...found, recovery: buildRecovery(all).get(c.no), addresses: addressData(all).get(c.no) };
  // A path, or a list of them joined with spaces (a whole name: ["person.firstName", "person.lastName"]).
  const at = (path) => path.split('.').reduce((o, k) => o?.[k], record);
  return Object.fromEntries(Object.entries(c.expect).map(([key, path]) => [key, Array.isArray(path) ? path.map(at).join(' ') : at(path)]));
}

// What a form's box should hold, from the scenario's spec for it: a key ("dob"), a part of one's value for a box
// that holds only that part ("dob.day", "dob.month", "dob.year", "tenantName.first", "tenantName.last", and
// "monthlyRent.pounds", whole pounds, rounded as a form's hint asks a person to), or "=words": the box's value exactly
// (a radio's or checkbox's value when it is chosen). { key, part, exact }. A form's "yourself" names boxes Power
// Loader should leave empty for the caseworker, by the same specs: what they type there.
function boxSpec(spec) {
  if (spec.startsWith('=')) return { exact: spec.slice(1) };
  const [key, part = null] = spec.split('.');
  return { key, part };
}
function partOf(value, part) {
  const v = String(value ?? '');
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (part === 'day' || part === 'month' || part === 'year') return d ? String(Number(d[{ year: 1, month: 2, day: 3 }[part]])) : '';
  if (part === 'first') return v.trim().split(/\s+/)[0] || '';
  if (part === 'last') return v.trim().split(/\s+/).slice(1).join(' ');
  if (part === 'pounds') return /^-?\d+(\.\d+)?$/.test(v) ? String(Math.round(Number(v))) : '';
  return v;
}
function boxRight(flow, spec, value, want, seen, s) {
  const { key, part, exact } = boxSpec(spec);
  if (exact !== undefined) return { right: value === exact, wanted: exact };
  const w = Object.hasOwn(want, key) ? want[key] : seen[key];
  if (part) {
    const p = partOf(w, part);
    return { right: !!p && String(value).trim().replace(/^0+(?=\d)/, '') === p, wanted: p };
  }
  return { right: s.without ? loose(value, w) : same(flow.fields[key] || {}, value, w), wanted: w };
}
// A value as clipped or filled against the one wanted: the same as its field compares them, or, for words (an
// address the page writes on one line), the wanted words within it.
function same(def, got, want) {
  if (got == null || String(got).trim() === '') return false;
  if (norm(def, got) === norm(def, want)) return true;
  const squash = (v) => String(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return ['text', 'longtext'].includes(typeOf(def)) && squash(got).includes(squash(want));
}

// Does an email's words hold a value, as a person would write it: money with or without £ and commas, a date as
// 2026-11-06, 06/11/2026, 6 November 2026 or 6 Nov 2026.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function holds(words, want) {
  const plain = String(words).replace(/£|(?<=\d),(?=\d{3})/g, '');
  const v = String(want);
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  const month = d ? MONTHS[Number(d[2]) - 1] : '';
  const forms = d ? [v, `${d[3]}/${d[2]}/${d[1]}`, ...[month, month.slice(0, 3)].flatMap((mo) => [`${Number(d[3])} ${mo} ${d[1]}`, `${d[3]} ${mo} ${d[1]}`])]
    : /^\d+(\.\d+)?$/.test(v) ? [v, Number(v).toFixed(2)] : [v];
  return forms.some((f) => plain.includes(f));
}

// Without the procedure the flow's fields are named its own way: a value wanted is looked for among every value
// clipped, compared as a date, money, an NI number or words.
function loose(got, want) {
  if (got == null || want == null || String(got).trim() === '') return false;
  return ['date', 'money', 'nino', 'postcode', 'text'].some((type) => same({ type }, got, want));
}

async function runCase(s, flow, report) {
  const c = s.case;
  const want = expected(s);
  const seen = {};
  await cmd({ op: 'click', key: 'mode-casework' }); await sleep(800);
  await cmd({ op: 'go', url: c.start });
  await pace();
  // A flow that can't start a case says why on its card (a page failed its test, a form not made…): that is the
  // problem, not every page after it.
  const card = await look({ app: true, max: 20000 });
  const startButton = card.controls.find((x) => x.key === `start-flow-${flow.id}`);
  if (startButton?.disabled) {
    // This flow's reason, on its own Start button: the app's text has every card's, another flow's first.
    const why = startButton.title ? `Can’t start yet: ${startButton.title}` : 'Can’t start yet';
    report.case.push({ url: c.start, ok: false, said: why });
    report.problems.push(`Case: the flow can’t start a case. ${why}`);
    return;
  }
  await cmd({ op: 'click', key: `start-flow-${flow.id}` }); await sleep(1500);
  const l = await look();
  if (l.dialogs.some((d) => /Start case/.test(d.text))) await cmd({ op: 'click', text: 'Start case', dialog: true });
  await sleep(1000);
  // Clip the page in the tab, as the case's step for it, and check what the clip kept against the demo's data.
  const clipHere = async (url) => {
    await sleep(1200);
    await pace();
    const before = await look({ app: true });
    const offered = before.controls.find((x) => x.key === 'clip' && !x.disabled);
    if (!offered) { report.case.push({ url, ok: false, said: 'no Clip this page offered' }); report.problems.push(`Case: no clip offered on ${url}`); return; }
    // What the page's template reads, and what the clip kept: read from the case itself, as the clip may go to
    // a later step than the one showing (a page that two steps share).
    const full = new URL(url, DEMO).href;
    const page = flow.pages.find((p) => p.role === 'input' && (p.draft?.profile?.match || []).some((g) => new RegExp(`^${g.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(full)));
    const clipsNow = async () => ((await cmd({ op: 'stored', keys: ['case'] })).case?.clips || []);
    const had = (await clipsNow()).length;
    await cmd({ op: 'click', key: 'clip' });
    let clip = null;
    for (let t = 0; t < 30 && !clip; t++) { await sleep(500); const all = await clipsNow(); if (all.length > had) clip = all.at(-1); }
    if (clip) { await sleep(1500); clip = (await clipsNow()).at(-1); }
    const made = flow.pages.find((p) => clip?.profile?.id && p.draft?.profile?.id === clip.profile.id) || page;
    const reads = Object.keys(made?.draft?.profile?.fields || {});
    const values = clip?.values || {};
    const got = reads.filter((k) => values[k] != null && String(values[k]).trim() !== '');
    const ok = !!clip && reads.length > 0 && got.length === reads.length;
    const missing = reads.filter((k) => !got.includes(k));
    for (const k of got) seen[k] = values[k];
    const wrong = s.without ? [] : got.filter((k) => Object.hasOwn(want, k) && !same(flow.fields[k], values[k], want[k]));
    report.case.push({ url, ok: ok && !wrong.length, said: `${got.length} of ${reads.length} values${missing.length ? ` (missing ${missing.join(', ')})` : ''}${wrong.length ? `; wrong: ${wrong.join(', ')}` : ''}`, values: got.map((k) => `${k}: ${values[k]}`) });
    if (!ok) report.problems.push(`Case: ${url} clipped ${got.length} of ${reads.length} values${missing.length ? `, not ${missing.join(', ')}` : ''}`);
    for (const k of wrong) report.problems.push(`Case: ${url} clipped ${k} as “${values[k]}”, not “${want[k]}”`);
    say(`  ✂ ${url}: ${got.length} of ${reads.length} values${wrong.length ? `, ${wrong.length} wrong` : ''}`);
  };
  // A page to clip: its address, or { url, then, tabs }: links or buttons clicked once it is open (a closed section);
  // tabs: the tabs of a page clipped with one open at a time, a page of the flow for each (tabsFor()).
  for (const entry of c.clip) {
    const url = typeof entry === 'string' ? entry : entry.url;
    // open: 'steps': each page is opened as the caseworker would, with its step's own Go to button on the Case tab,
    // and where it lands is checked against the case's own page for it (the flow's address for this case).
    const byStep = c.open === 'steps' && entry.byStep !== false;
    if (!byStep || !(await openByStep(flow, url, entry, report))) await visit(s, url);
    if (typeof entry !== 'string') await onPage(entry);
    if (typeof entry === 'string' || !entry.tabs?.length) { await clipHere(url); continue; }
    // { tabs }: a page clipped with one tab open at a time (Power Loader never opens a tab), so each page of the flow
    // at this address is clipped with the tab its template reads (named in its selectors), as the caseworker opens it.
    // A template that names no tab reads the page as it opens: opened again for it, when another tab was opened before.
    let moved = false;
    for (const tab of tabsFor(flow, new URL(url, DEMO).href, entry.tabs)) {
      if (tab) { await cmd({ op: 'pageclick', text: tab }).catch(() => {}); await sleep(1500); moved = true; }
      else if (moved) { await visit(s, url); await onPage(entry); moved = false; }
      await clipHere(url);
    }
  }
  if (c.form) {
    await cmd({ op: 'go', url: c.form.from });
    await cmd({ op: 'pageclick', text: c.form.link });
    await sleep(1500);
    await pace();
    // A form of more than one page: each is filled as it is on screen, then its button (Continue) shows the next.
    const pages = [c.form];
    for (let n = c.form.next; n; n = n.next) pages.push(n);
    for (const [i, part] of pages.entries()) {
      const where = i ? `${c.form.link} (after ${part.button})` : c.form.link;
      if (i) { await pace(); await cmd({ op: 'pageclick', text: part.button }).catch(() => {}); await sleep(1500); }
      // No Fill button: the form's page wasn't made, so the case can't fill it (a problem, not a stopped drive).
      const fillable = await cmd({ op: 'click', keyPrefix: 'fill-' }).then(() => true, (e) => { if (!/no control/.test(e.message)) throw e; return false; });
      if (!fillable) {
        report.case.push({ url: where, ok: false, said: 'no Fill button: the form’s page isn’t made' });
        report.problems.push(`Case: no Fill button on ${where}: the form’s page isn’t made`);
        say(`  ✎ ${where}: no Fill button`);
        return;
      }
      await sleep(2500);
      const d = (await look()).dialogs.at(-1);
      const n = Number((d?.text.match(/Fill (\d+) box/) || [])[1] || 0);
      if (n) { await pace(); await cmd({ op: 'click', text: `Fill ${n} box`, dialog: true }); await sleep(2500); }
      const filled = Number(((await look()).announce.match(/Filled (\d+) box/) || [])[1] || 0);
      const ok = filled >= (part.atLeast || 1);
      report.case.push({ url: where, ok, said: `filled ${filled} boxes${part.atLeast ? ` (at least ${part.atLeast} expected)` : ''}` });
      if (!ok) report.problems.push(`Case: ${where} filled ${filled} boxes, not at least ${part.atLeast || 1}`);
      say(`  ✎ ${where}: filled ${filled} boxes`);
      // Each box the scenario names, as the form now shows it, against the demo's value for the case.
      const boxes = await cmd({ op: 'formvalues' });
      for (const [label, spec] of Object.entries(part.boxes || {})) {
        const box = boxes.find((b) => b.label === label);
        const value = box?.value ?? '';
        const { right: r, wanted } = boxRight(flow, spec, value, want, seen, s);
        const right = !!box && r;
        report.case.push({ url: `${where}: ${label}`, ok: right, said: box ? `“${value}”${right ? '' : `, not “${wanted ?? ''}”`}` : 'no such box on the form' });
        if (!right) report.problems.push(`Case: the form’s ${label} box ${!box ? 'isn’t on the form' : value ? `has “${value}”, not “${wanted}”` : 'wasn’t filled'}`);
      }
      // Boxes Power Loader should leave to the person (whole pounds, and the case's value has pence): left empty,
      // then typed by the caseworker as the form's hint asks.
      for (const [label, spec] of Object.entries(part.yourself || {})) {
        const box = boxes.find((b) => b.label === label);
        const left = !!box && !String(box.value ?? '').trim();
        const { wanted } = boxRight(flow, spec, '', want, seen, s);
        report.case.push({ url: `${where}: ${label}`, ok: left, said: !box ? 'no such box on the form' : left ? `left for the caseworker, who types “${wanted}”` : `filled with “${box.value}”, not left for the caseworker` });
        if (!left) report.problems.push(`Case: the form’s ${label} box ${!box ? 'isn’t on the form' : `was filled with “${box.value}”, not left for the caseworker`}`);
        if (box && wanted) await cmd({ op: 'pagefill', label, value: wanted }).catch(() => {});
      }
    }
  }
  // The caseworker submits the form, as they would, and copies its reference off the confirmation screen.
  if (c.submit) {
    await pace();
    // What the caseworker does on the form before sending it, by the words they click (a declaration to tick).
    for (const words of c.submit.before || []) await cmd({ op: 'pageclick', text: words }).catch(() => {});
    await cmd({ op: 'pageclick', text: c.submit.button });
    await sleep(1500);
    const shown = await cmd({ op: 'pagetext' });
    const ref = (shown.text.match(new RegExp(c.submit.ref)) || [])[0];
    report.case.push({ url: c.submit.button, ok: !!ref, said: ref ? `submitted: the confirmation screen shows ${ref}` : `no reference on ${shown.url}` });
    if (!ref) report.problems.push(`Case: after ${c.submit.button}, ${shown.url} shows no reference`);
    else want[c.submit.into] = ref;
    say(`  ➤ ${c.submit.button}: ${ref || 'no reference'}`);
    await clipHere(shown.url.replace(DEMO, ''));
  }
  // The email: it opens in an email app only once every {name} in it is filled, and it has each expected value.
  if (c.email) {
    // The email the scenario means: the one that names every value it should have (a flow may have more than one).
    const emails = flow.pages.filter((p) => p.role === 'email');
    // Without the procedure the email's {names} are the flow's own: each email is shown, and the one holding the most
    // of the values wanted is the one checked.
    const shown = async (page) => { if (page) { await stepsAsText(); await cmd({ op: 'click', key: `step-go-${page.id}` }).catch(() => {}); await sleep(800); } return cmd({ op: 'email' }); };
    let e = null;
    if (s.without) {
      let best = -1;
      for (const page of emails) {
        const got = await shown(page);
        if (!got) continue;
        const q = new URLSearchParams((got.mailto || '').split('?')[1] || '');
        const n = c.email.has.filter((k) => Object.hasOwn(want, k) && holds(`${q.get('subject') || ''}\n${q.get('body') || got.body}`, want[k])).length;
        if (n > best) { best = n; e = got; }
      }
    } else e = await shown(emails.find((p) => c.email.has.every((k) => Object.values(p.email || {}).some((t) => String(t).includes(`{${k}}`)))) || emails[0]);
    if (!e) { report.case.push({ url: 'Email', ok: false, said: 'the email step isn’t shown' }); report.problems.push('Case: the email step isn’t shown'); }
    else {
      const q = new URLSearchParams((e.mailto || '').split('?')[1] || '');
      const words = `${q.get('subject') || ''}\n${q.get('body') || e.body}`;
      // Money as a person reads it (£1,833.36) is compared as a number.
      const plain = words.replace(/£|(?<=\d),(?=\d{3})/g, '');
      const asMoney = (k) => (s.without ? /^\d+(\.\d+)?$/.test(String(want[k])) : flow.fields[k]?.type === 'money');
      // An NI number, postcode or phone number as the case keeps it may be spaced either way: compared without spaces or case.
      const bare = (x) => String(x).replace(/\s+/g, '').toLowerCase();
      const spaced = (k) => ['nino', 'postcode', 'phone'].includes(typeOf(flow.fields[k] || {}));
      const lacking = c.email.has.filter((k) => !Object.hasOwn(want, k) || !(s.without ? holds(words, want[k])
        : (plain.includes(String(want[k])) || (asMoney(k) && plain.includes(Number(want[k]).toFixed(2))) || (spaced(k) && bare(plain).includes(bare(want[k]))))));
      const ok = !!e.mailto && !lacking.length;
      report.case.push({ url: 'Email', ok, said: `${e.mailto ? 'opens in the email app' : `can’t open (${e.title || 'no link'})`}${lacking.length ? `; doesn’t have ${lacking.join(', ')}` : ''}`, values: [words.replace(/\s+/g, ' ').slice(0, 300)] });
      if (!e.mailto) report.problems.push(`Case: the email can’t open: ${e.title || 'no link'}`);
      for (const k of lacking) report.problems.push(`Case: the email doesn’t have ${flow.fields[k]?.label || k}${Object.hasOwn(want, k) ? ` (${want[k]})` : ''}`);
      say(`  ✉ email: ${ok ? 'OK' : 'not right'}`);
    }
  }
  // Every value the scenario expects was clipped somewhere.
  if (s.without) {
    for (const [k, v] of Object.entries(want)) if (!Object.values(seen).some((x) => loose(x, v))) report.problems.push(`Case: no page clipped ${k} (${v})`);
  } else for (const k of Object.keys(want)) if (!Object.hasOwn(seen, k)) report.problems.push(`Case: no page clipped ${flow.fields[k]?.label || k}`);
}

// ------------------------------------------------------------------ what the build cost

const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' }).stdout.trim();
const PROMPT_HASH = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'extension/prompts/assistant.md'))).digest('hex').slice(0, 12);
const COMMIT = `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain', '--', 'extension') ? '+changes' : ''}`;

// ------------------------------------------------------------------ several cases, one route at a time

// A scenario with cases (arrears-recovery.json; docs/plans/per-case-grounding.md, *The drive*): the flow made from the
// procedure with the assistant closed at once; each case started from its case page, its answers given in the
// case's values, and at the first step on a route not grounded, grounded with the assistant from the Case tab
// (do: "ground") or carried on alone (do: "alone"); then every case run again, with no AI: no step of a grounded
// case's route is left to do by hand, each page made on it clips on the case's own pages, and the case carried on
// alone still meets its stretch by hand.
const caseScenario = (s, c) => ({
  ...s,
  facts: [...s.facts, s.without
    ? `The case you have in front of you is ${c.no} (HSG/2026/${c.no}): ${c.situation} When the assistant asks which way your case goes at a decision, answer from that. When it asks you to open a page for a step your case doesn't take, skip it.`
    : `Your case is ${c.no} (HSG/2026/${c.no}). Its answers at the procedure's decisions: ${Object.entries(c.answers).map(([id, a]) => (Array.isArray(a) ? `${questionOf(s, id)} ${a.join(', then ')} (one answer each time it is asked, in order: the case goes back and is asked again; it ends on ${a.at(-1)})` : `${questionOf(s, id)} ${a}`)).join('; ')}.${c.story ? ` ${c.story}` : ''}`],
  pages: c.pages,
});
// Without the procedure the decisions are the assistant's own words: the caseworker picks its case's answer, as
// the person reading the Case tab would.
async function chooseAnswer(s, c, question, options) {
  const ask = `The case you are working is ${c.no}: ${c.situation}\n\nThe Case tab asks: “${question}”\nIts answers: ${options.map((o) => `“${o}”`).join(', ')}.\nReply with exactly one of the answers, as written, in plain words (not JSON), and nothing else.`;
  // An empty reply now and then: asked again, up to three times.
  let said = '';
  let got = null;
  for (let i = 0; i < 3 && !got; i++) {
    const { text } = await complete(m, process.env, { system: systemPrompt(caseScenario(s, c)), messages: [{ role: 'user', content: ask }], maxTokens: 400 });
    said = String(text || '').trim();
    // The caseworker's usual reply shape, now and then: {"answer": "…"} or {"option": n} (0-based).
    try { const j = JSON.parse(said); said = typeof j.answer === 'string' ? j.answer : Number.isInteger(j.option) && options[j.option] ? options[j.option] : said; } catch { /* plain words */ }
    said = said.replace(/^[“"']|[”"'.]$/g, '');
    got = options.find((o) => o === said) || [...options].sort((a, b) => b.length - a.length).find((o) => said.toLowerCase().includes(o.toLowerCase())) || null;
  }
  if (!got) say(`  ? “${question}” (${options.join(' | ')}): the caseworker said “${said}”, not one of them`);
  return got;
}
let procedureDoc = null;
const questionOf = (s, id) => {
  procedureDoc ||= JSON.parse(fs.readFileSync(path.join(root, `demo/library/procedures/northshire-handbook/${s.procedure}.json`), 'utf8'));
  const find = (steps) => { for (const x of steps || []) { if (x.id === id) return x; for (const a of x.answers || []) { const f = find(a.steps); if (f) return f; } } return null; };
  return find(procedureDoc.steps)?.text || id;
};
const storedFlow = async (s) => flowOf(s, await storedFlows());
const fieldOf = (flow, step) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === step);
// A case that goes back (docs/plans/procedure-loops.md) answers a decision once a round it is asked in: a list, in
// order. Its route is its last round's: each decision's answer in that round, if it is asked in it.
const routeKeyOf = (c) => {
  const rounds = Math.max(1, ...Object.values(c.answers).map((a) => (Array.isArray(a) ? a.length : 1)));
  return Object.entries(c.answers).map(([id, a]) => [id, Array.isArray(a) ? a[rounds - 1] : a]).filter(([, a]) => a != null).map(([id, a]) => `${id}=${a}`).join('>');
};

// A route's key (decisions outermost first) is one the case takes when each of its answers is the case's.
const routeTaken = (key, caseKey) => { const has = new Set(caseKey.split('>')); return key === '' || key.split('>').every((x) => has.has(x)); };

/**
 * Open the case's page for a clip with its step's own button, as the caseworker would: the step whose page's
 * template matches the page, its Go to button, and the address it opens against the case's own (url, or the
 * entry's `lands`: where a search page is opened, before the caseworker searches). Notes a problem when the step
 * has no button (its address needs a value the case lacks, or it is the same for every case) or opens another
 * page. true when it opened the right page.
 */
async function openByStep(flow, url, entry, report) {
  const want = new URL(typeof entry === 'string' ? url : entry.lands || url, DEMO).href;
  const page = flow.pages.find((p) => p.role === 'input' && urlMatches(p, new URL(url, DEMO).href));
  if (!page) { report.problems.push(`Case: no page of the flow is for ${url}`); return false; }
  await stepsAsText();
  await cmd({ op: 'click', key: `step-go-${page.id}` }).catch(() => {});
  await sleep(600);
  const l = await look({ app: true });
  const go = l.controls.find((x) => x.key === 'step-open' && !x.disabled);
  if (!go) {
    const needs = (l.app || '').match(/To go on, Power Loader needs[^\n]*/)?.[0] || '';
    report.case.push({ url: `${page.name}: opened by its step`, ok: false, said: needs || 'no Go to button' });
    report.problems.push(`Case: ${page.name} has no Go to button for this case${needs ? ` (${needs})` : ''}`);
    return false;
  }
  await cmd({ op: 'click', key: 'step-open' });
  await sleep(2000);
  const at = (await look()).tab.url;
  const right = at === want;
  report.case.push({ url: `${page.name}: opened by its step`, ok: right, said: right ? at : `opened ${at}, not ${want}` });
  if (!right) report.problems.push(`Case: ${page.name}’s Go to opened ${at}, not ${want}`);
  say(`  ${right ? '→' : '✗'} ${page.name}: ${at}`);
  return right;
}

async function startCase(s, c, flow) {
  await cmd({ op: 'click', key: 'mode-casework' }); await sleep(800);
  await cmd({ op: 'go', url: `cm/case-${c.no}.html` });
  await pace();
  await cmd({ op: 'click', key: `start-flow-${flow.id}` }); await sleep(1500);
  if ((await look()).dialogs.some((d) => /Start case/.test(d.text))) await cmd({ op: 'click', text: 'Start case', dialog: true });
  await sleep(1000);
}
async function endCase() {
  if (!(await cmd({ op: 'stored', keys: ['case'] })).case) return;
  await cmd({ op: 'click', key: 'discard' }); await sleep(800);
  await cmd({ op: 'click', text: 'Discard case', dialog: true });
  for (let i = 0; i < 30 && (await cmd({ op: 'stored', keys: ['case'] })).case; i++) await sleep(500);
  await sleep(800);
}
// The case's open step, as the Case tab has it, from the flow as stored and the case.
/**
 * A case's lists against the scenario's: rows { item: [{ key: value }] }, in order, each value compared as its field's
 * type; worked { key: value }, worked out from them (a total, a count). The scenario names keys by the procedure's
 * value ids, which a flow made from it keeps as its fields' keys. { said: [line], problems: [line] }.
 */
function listsCheck(flow, now, c) {
  const lib = { fields: flow.fields, steps: [], profiles: [], forms: {} };
  const said = [];
  const problems = [];
  // A procedure's value id as the flow's field key (the same, or the library's key it was drafted to).
  const keyOf = (id) => (flow.fields[id] ? id : Object.keys(flow.fields).find((k) => flow.fields[k].procedure === id) || id);
  for (const [item, want] of Object.entries(c.rows || {})) {
    const rows = Array.isArray(now?.lists?.[item]?.rows) ? now.lists[item].rows : [];
    said.push(`${item}: ${rows.length} rows (${rows.map((r) => Object.entries(r.values || {}).map(([k, v]) => `${k} ${v}`).join(', ')).join(' | ')})`);
    if (rows.length !== want.length) problems.push(`${rows.length} ${item} rows, not ${want.length}`);
    want.forEach((w, i) => {
      for (const [id, v] of Object.entries(w)) {
        const k = keyOf(id);
        const g = rows[i]?.values?.[k];
        if (!flow.fields[k]) problems.push(`no field ${k}`);
        else if (!same(flow.fields[k], g, v)) problems.push(`${item} ${i + 1}'s ${k} is “${g ?? ''}”, not “${v}”`);
      }
    });
  }
  for (const [id, v] of Object.entries(c.worked || {})) {
    const k = keyOf(id);
    const st = flow.fields[k] && now ? fieldState(now, lib, k) : null;
    said.push(`${k}: ${st?.value ?? '(none)'} (${st?.status || 'no field'})`);
    if (!st || !['worked', 'manual', 'resolved', 'ok'].includes(st.status) || !same(flow.fields[k], st.value, v)) problems.push(`${k} is “${st?.value ?? ''}”, not “${v}”`);
    else if (st.status !== 'worked') problems.push(`${k} wasn’t worked out (${st.status})`);
  }
  return { said, problems };
}

async function openNow(flow) {
  const { case: c } = await cmd({ op: 'stored', keys: ['case'] });
  const steps = compileFlow(flow).files['steps.json'].steps;
  const lib = { steps, fields: flow.fields, profiles: [], forms: {} };
  return { c, step: c ? openStep(c, lib, {})?.step || null : null };
}
const urlMatches = (page, u) => [page?.draft?.profile?.match].flat().filter(Boolean).some((g) => new RegExp(`^${g.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(new URL(u, DEMO).href));

/**
 * Work the case on the Case tab, step by step, as the caseworker would: each decision answered where the step
 * asks it, from the case's answers; with clip, each page made clipped on the case's own page for it; any other
 * step marked done. Stops at "No automation for this case from here yet" unless alone (then carried on alone,
 * typing what the stretch would clip), or when every step is done. { byHand: step id met by hand, or null; clips }.
 */
async function walk(flow, c, { clip = false, alone = false, choose = null, emails = null } = {}) {
  const out = { byHand: null, clips: [], decided: [], steps: 0, rounds: 1 };
  let opened = null;
  // How many times each decision has been answered: a case that goes back answers it again, with its next answer.
  const asked = {};
  // Set aside at a wait and resumed from its bookmark (docs/plans/worked-out-logic.md), the case asks again the
  // decisions before the wait: given the answers they had, not the next ones.
  const last = {};
  let again = -1;
  const order = (id) => flow.pages.findIndex((p) => p.id === id);
  const pick = (proc, given) => {
    if (again >= 0 && proc in last) return last[proc];
    const n = asked[proc] || 0;
    asked[proc] = n + 1;
    last[proc] = Array.isArray(given) ? given[Math.min(n, given.length - 1)] : given;
    return last[proc];
  };
  await stepsAsText();
  for (let i = 0; i < 90; i++) {
    const { step } = await openNow(flow);
    if (!step) return out;
    if (again >= 0 && order(step.id) > again) again = -1;
    // The step opened from the list: choosing the open one again would close it.
    if (opened !== step.id) { await cmd({ op: 'click', key: `step-go-${step.id}` }); opened = step.id; }
    await sleep(500);
    const keys = new Set(((await look({ app: true })).controls || []).map((x) => x.key));
    // A decision worked out from the case's values (docs/plans/worked-out-logic.md) shows its answer on the step:
    // the case's own answer is chosen once a time it is asked, changing it only when they differ.
    const fieldOf = (k) => Object.keys(flow.fields).find((f) => k.startsWith(`step-answer-${f}-`));
    let changed = false;
    for (const field of new Set([...keys].filter((k) => k?.startsWith('step-answer-')).map(fieldOf).filter((f) => flow.fields[f]?.derive))) {
      const proc = flow.fields[field].procedure;
      const seen = `${field}@${step.id}#${out.rounds}${again >= 0 ? '#again' : ''}`;
      if (asked[seen]) continue;
      asked[seen] = true;
      const want = pick(proc, c.answers?.[proc]);
      if (!want) continue;
      const now = (await cmd({ op: 'stored', keys: ['case'] })).case?.manual?.[field];
      if (now !== want) { await cmd({ op: 'click', key: `step-answer-${field}-${want}` }); await sleep(900); changed = true; }
      out.decided.push(`${proc}=${want} (worked out)`);
    }
    // Changed, the case may take another way: look again at the step open now.
    if (changed) continue;
    // A decision the step waits on.
    const ask = [...keys].find((k) => k?.startsWith('step-answer-') && !flow.fields[fieldOf(k)]?.derive);
    if (ask) {
      const field = Object.keys(flow.fields).find((k) => ask.startsWith(`step-answer-${k}-`));
      const question = flow.procedure?.doc ? (function find(steps) { for (const x of steps || []) { if (x.id === flow.fields[field]?.procedure) return x.text; for (const a of x.answers || []) { const f = find(a.steps); if (f) return f; } } return null; })(flow.procedure.doc.steps) : null;
      // The answers as the Case tab offers them: its buttons, step-answer-<field>-<answer>.
      const offered = [...keys].filter((k) => k?.startsWith(`step-answer-${field}-`)).map((k) => k.slice(`step-answer-${field}-`.length));
      const proc = flow.fields[field]?.procedure;
      const want = choose && !(again >= 0 && proc in last) ? (last[proc] = await choose(question || flow.fields[field]?.label || field, offered)) : pick(proc, c.answers?.[proc]);
      if (!want) throw new Error(`Case ${c.as} has no answer for ${field}`);
      await cmd({ op: 'click', key: `step-answer-${field}-${want}` });
      for (let t = 0; t < 20 && (await cmd({ op: 'stored', keys: ['case'] })).case?.manual?.[field] !== want; t++) await sleep(250);
      await sleep(500);
      out.decided.push(`${flow.fields[field].procedure}=${want}`);
      continue;
    }
    // No automation from here: its Carry on alone (the notice itself isn't a control).
    if (keys.has('step-by-hand-go')) {
      out.byHand ||= step.id;
      if (!alone) return out;
      await cmd({ op: 'click', key: 'step-by-hand-go' }); await sleep(900);
      continue;
    }
    // A step that goes back: Go back, as the caseworker would (Carry on once it has gone back the most times).
    if (keys.has('step-back-go') || keys.has('step-carry-on')) {
      const back = keys.has('step-back-go');
      await cmd({ op: 'click', key: back ? 'step-back-go' : 'step-carry-on' }); await sleep(1000);
      if (back) { out.rounds++; out.decided.push(`↺ round ${out.rounds}`); say(`  ↺ ${step.name}: round ${out.rounds}`); }
      opened = null;
      out.steps++;
      continue;
    }
    // A wait: the case set aside with a bookmark (no case reference clipped: one typed first), then resumed from it
    // at once, as on its date; nobody waits in a drive. Resumed, its pages are clipped again and the decisions
    // before the wait asked again. With bookmarks switched off, the wait starts and the step is done (Carry on now).
    if (keys.has('step-wait-go')) {
      if (keys.has('step-wait-no-ref')) {
        await cmd({ op: 'type', key: 'choose-ref', value: `DRIVE/${c.as}` }); await cmd({ op: 'click', key: 'choose-ref-use' }); await sleep(700);
      }
      const had = new Set(((await cmd({ op: 'stored', keys: ['bookmarks'] })).bookmarks || []).map((b) => b.id));
      // The case as it was before its first wait: a list's rows go with it (lib/bookmarks.js keeps their number only).
      if (!out.beforeWait) out.beforeWait = (await cmd({ op: 'stored', keys: ['case'] })).case || null;
      await cmd({ op: 'click', key: 'step-wait-go' }); await sleep(900);
      const b = ((await cmd({ op: 'stored', keys: ['bookmarks'] })).bookmarks || []).find((x) => !had.has(x.id));
      if (b) {
        say(`  ⏸ ${step.name}: set aside until ${b.until}; resumed`);
        for (let t = 0; t < 20 && !(await look({ app: true })).controls?.some((x) => x.key === `bookmark-resume-${b.id}` && !x.disabled); t++) await sleep(250);
        await cmd({ op: 'click', key: `bookmark-resume-${b.id}` });
        for (let t = 0; t < 40 && !(await cmd({ op: 'stored', keys: ['case'] })).case?.steps?.[step.id]?.done; t++) await sleep(250);
        await sleep(700);
        out.decided.push(`${step.id} set aside, resumed`);
        again = order(step.id);
        opened = null;
        out.steps++;
        continue;
      }
      out.decided.push(`${step.id} waited`);
    }
    if (step.notVisited) out.byHand ||= step.id;
    // An email's words as the case fills them in, for checking against the case's own values.
    if (emails && step.role === 'email') emails.push(await cmd({ op: 'email' }).catch(() => null));
    for (const [k, v] of Object.entries(c.types || {})) {
      if (!keys.has(`step-var-${k}`)) continue;
      await cmd({ op: 'type', key: `step-var-${k}`, value: v }); await cmd({ op: 'click', key: `step-var-${k}-use` }); await sleep(700);
    }
    const page = step.role === 'input' && step.profileId ? flow.pages.find((p) => p.id === step.id) : null;
    // A page clipped once a round for each of several (each person in a household): the next of its pages each time.
    const fits = clip && page ? c.pages.map((x) => x.url).filter((u) => urlMatches(page, u)) : [];
    const prior = again >= 0 ? out.clips.filter((x) => x.step === step.id && !x.again).at(-1)?.url : null;
    const url = prior || (fits.length ? fits[out.clips.filter((x) => x.step === step.id && !x.again).length % fits.length] : null);
    if (url) {
      await cmd({ op: 'go', url }); await sleep(1500);
      for (const words of c.pages.find((x) => x.url === url)?.then || []) await cmd({ op: 'pageclick', text: words }).catch(() => {});
      const offered = (await look({ app: true })).controls.find((x) => x.key === 'clip' && !x.disabled);
      // A clip new to the case, or a new revision of one (the same template on the same page clipped again).
      const rev = (cl) => `${cl.id}:${cl.revision || 1}`;
      const had = new Set(((await cmd({ op: 'stored', keys: ['case'] })).case?.clips || []).map(rev));
      let got = null;
      if (offered) {
        await cmd({ op: 'click', key: 'clip' });
        for (let t = 0; t < 30 && !got; t++) { await sleep(500); got = ((await cmd({ op: 'stored', keys: ['case'] })).case?.clips || []).find((cl) => !had.has(rev(cl))) || null; }
      }
      const reads = Object.keys(page.draft.profile.fields || {});
      const n = reads.filter((k) => got?.values?.[k] != null && String(got.values[k]).trim() !== '').length;
      // Clipped again after a resume (the same page as before): kept apart from the count of its pages.
      out.clips.push({ step: step.id, round: out.rounds, ...(again >= 0 ? { again: true } : {}), url, ok: !!got && n === reads.length, said: offered ? `${n} of ${reads.length} values` : 'no Clip this page', template: got?.profile?.id || null, revision: got?.revision || null });
      say(`  ✂ ${url}: ${offered ? `${n} of ${reads.length} values` : 'no clip offered'}`);
      if (got) {
        out.steps++;
        // The same step clipped again and again: it isn't the clip the step is done by.
        if (out.clips.filter((x) => x.step === step.id && x.round === out.rounds && !x.again).length >= 3) throw new Error(`Case ${c.as}: ${step.id} isn’t done by its clip on ${url}: the clip used template ${got.profile?.id}, the step wants ${step.profileId}; the Case tab says ${((await look({ app: true })).app || '').split('\n').slice(0, 40).join(' | ').slice(0, 1200)}`);
        continue;
      }
    }
    if (!keys.has('step-done')) throw new Error(`Case ${c.as}: nothing to do at ${step.id} (${step.name}); the step says: ${((await look({ app: true })).app || '').split('\n').slice(-30).join(' | ').slice(0, 1500)}; controls ${[...keys].filter(Boolean).filter((k) => !k.startsWith('step-go-')).join(', ')}`);
    await cmd({ op: 'click', key: 'step-done' }); await sleep(700);
    out.steps++;
  }
  throw new Error(`Case ${c.as}: still not done after 90 steps`);
}

// The first-run welcome, over everything while it shows: Get started.
// The driver opens a case's steps from the list, as Steps (the default) shows it; Visualise chosen before is switched back.
async function stepsAsText() {
  const keys = ((await look({ app: true })).controls || []).map((x) => x.key);
  if (keys.includes('vw-case-tab-text') && !keys.some((k) => k?.startsWith('step-go-'))) { await cmd({ op: 'click', key: 'vw-case-tab-text' }); await sleep(500); }
}

async function welcomed() {
  const l = await look();
  if (!l.dialogs.some((d) => /Welcome to Power Loader/.test(d.text))) return;
  await cmd({ op: 'click', key: 'welcome-done' }).catch((e) => say(`  couldn’t close the welcome: ${e.message}`));
  await sleep(800);
}

async function runRoutes(s, report) {
  report.routes = [];
  await welcomed();
  // The flow, made from the procedure: the assistant it starts is closed at once, to ground from a case instead.
  await cmd({ op: 'click', key: 'mode-build' }); await sleep(800);
  await cmd({ op: 'click', text: 'Northshire Handbook' }); await sleep(800);
  await cmd({ op: 'click', key: `proc-open-library-${s.procedure}` }); await sleep(800);
  await cmd({ op: 'click', text: '✦ Make a flow from this procedure' });
  let flow = null;
  for (let i = 0; i < 60 && !(flow = await storedFlow(s)); i++) await sleep(500);
  for (let i = 0; i < 40 && !(await look()).pane; i++) await sleep(500);
  await sleep(1500);
  await cmd({ op: 'click', key: 'as-close' }).catch(() => {});
  await sleep(1000);
  flow = await storedFlow(s);
  if (!flow) { const l = await look({ app: true }); report.problems.push(`No flow was made: ${l.announce} · ${(l.app || '').slice(0, 600)}`); return; }
  say(`  flow made: ${routesOfFlow(flow).filter((r) => r.grounded).length} of ${routesOfFlow(flow).length} routes grounded`);
  await groundCases(s, report, s.cases);
  await rerun(s, report, s.cases);
}

// The decision answers of a case without the procedure: chosen by the caseworker from its situation.
const chooserFor = (s, c) => (s.without ? (q, options) => chooseAnswer(s, c, q, options) : null);
const groundedCount = (flow) => (routesOfFlow(flow) || []).filter((r) => r.grounded).length;

// Each case on the Case tab: up to its first step on a route not grounded, then grounded with the assistant
// (do: 'ground') or carried on alone.
async function groundCases(s, report, cases) {
  let flow;
  for (const c of cases) {
    const row = { case: c.as, no: c.no, do: c.do, said: [] };
    report.routes.push(row);
    say(`\n  case ${c.as} (${c.no}), ${c.do === 'ground' ? 'grounds its route' : 'carried on alone'}`);
    flow = await storedFlow(s);
    await startCase(s, c, flow);
    const before = groundedCount(flow);
    const w = await walk(flow, c, { alone: c.do === 'alone', choose: chooserFor(s, c) });
    row.said.push(`by hand from ${w.byHand || 'nowhere'} after ${w.steps} steps; answered ${w.decided.join(', ') || 'nothing'}`);
    say(`  ${row.said.at(-1)}; the case has ${JSON.stringify((await openNow(flow)).c?.manual || {})}`);
    // The first conversation may ground more than its own route (pages shared, routes that
    // end in emails): a case finding its route grounded already is good, not a problem.
    const taken = s.without ? [] : (routesOfFlow(flow) || []).filter((r) => routeTaken(r.key, routeKeyOf(c)));
    const groundedAlready = s.without || (taken.length > 0 && taken.every((r) => r.grounded));
    if (!w.byHand) { if (groundedAlready) { row.said.push('its route was grounded already'); row.already = true; } else report.problems.push(`Case ${c.as}: no step on a route not grounded`); await endCase(); continue; }
    if (c.do === 'ground') {
      if (!/No automation for this case from here yet/.test(await appText())) report.problems.push(`Case ${c.as}: no “No automation for this case from here yet” at ${w.byHand}`);
      await cmd({ op: 'click', key: 'step-ground' }); await sleep(1500);
      await welcomed();
      try { await cmd({ op: 'click', key: 'as-start' }); } catch (e) { throw new Error(`Case ${c.as}: no ✦ Start the assistant (${e.message}); the sidebar says: ${(await appText()).slice(0, 800)}`); }
      // The conversation's pane, open and started, before the person's part begins.
      for (let i = 0; i < 60 && !(await look()).pane; i++) await sleep(500);
      if (!(await look()).pane) { const l = await look({ app: true }); report.problems.push(`Case ${c.as}: the assistant didn’t open: ${l.announce} · ${(l.app || '').slice(0, 600)}`); say(`  the assistant didn’t open: ${l.announce}`); await endCase(); continue; }
      for (let i = 0; i < 60 && (await look()).busy && !(await look()).pending && !(await look()).dialogs.length && (await look()).logCount < 2; i++) await sleep(1000);
      const b0 = Date.now();
      const had = report.problems.length;
      await build(caseScenario(s, c), report, { converse: true });
      for (const x of report.problems.slice(had)) say(`  ✗ ${x.slice(0, 600)}`);
      if (!(await look()).logCount) say(`  the pane: ${(await appText()).slice(0, 900)}`);
      const last = (await look({ last: 3 })).log;
      row.lastWords = last.join(' | ').slice(0, 1500);
      say(`  the assistant’s last words: ${row.lastWords.slice(0, 400)}`);
      row.minutes = Math.round((Date.now() - b0) / 6000) / 10;
      // What this case's conversation cost (the report's What it cost is the last conversation's only).
      const mt = await cmd({ op: 'metrics' }).catch(() => null);
      if (mt) row.cost = { requests: mt.requests.length, input: mt.requests.reduce((n, r) => n + (r.input || 0), 0), output: mt.requests.reduce((n, r) => n + (r.output || 0), 0), calls: mt.calls.length };
      await cmd({ op: 'click', key: 'as-back-to-case' }).catch(() => report.problems.push(`Case ${c.as}: no Back to the case`));
      await sleep(2000);
      const after = await storedFlow(s);
      // Decisions one after another are separate routes (lib/procedures.js routesOf()): the case's routes are each
      // one its answers take, and it is grounded when all of them are.
      const mine = s.without ? [] : routesOfFlow(after).filter((r) => routeTaken(r.key, routeKeyOf(c)));
      const route = mine.find((r) => !r.grounded) || mine[0] || null;
      // Without the procedure the route's key is the assistant's: grounded is one more route grounded than before
      // (the rerun checks it is this case's).
      row.grounded = s.without ? groundedCount(after) > before : mine.length > 0 && mine.every((r) => r.grounded);
      row.routes = `${groundedCount(after)} of ${routesOfFlow(after).length}`;
      if (!row.grounded) report.problems.push(`Case ${c.as}: its route isn’t grounded after the assistant (${route ? route.pages.filter((id) => { const p = after.pages.find((x) => x.id === id); return p && !pageMade(p); }).join(', ') : s.without ? `${before} routes grounded before, ${groundedCount(after)} after` : 'no such route'})`);
      say(`  route ${row.grounded ? 'grounded' : 'NOT grounded'}; ${row.routes} routes grounded`);
    } else {
      const { c: now } = await openNow(flow);
      row.typed = Object.fromEntries(Object.keys(c.types || {}).map((k) => [k, now?.manual?.[k] ?? null]));
      if (!s.without) for (const [k, v] of Object.entries(c.types || {})) if (now?.manual?.[k] !== v) report.problems.push(`Case ${c.as}: ${k} wasn’t kept as typed`);
      row.said.push(`carried on alone to the end; ${(now?.log || []).some((e) => e.activity === 'by_hand') ? 'logged' : 'NOT logged'}`);
    }
    await endCase();
  }
}

// Every case again, with no AI: the assistant never opens, and only clips and the Case tab run.
async function rerun(s, report, cases) {
  const flow = await storedFlow(s);
  report.flow = flow;
  report.reruns = [];
  for (const c of cases) {
    say(`\n  again, case ${c.as} (${c.no}), no AI`);
    await startCase(s, c, flow);
    const w = await walk(flow, c, { clip: true, alone: true, choose: chooserFor(s, c) });
    report.reruns.push({ case: c.as, no: c.no, byHand: w.byHand ? [w.byHand] : [], clips: w.clips });
    if (['ground', 'build'].includes(c.do) && w.byHand) report.problems.push(`Again, case ${c.as}: by hand from ${w.byHand}`);
    if (c.do === 'alone' && !w.byHand) report.problems.push(`Again, case ${c.as}: no step by hand, though nobody grounded its route`);
    for (const x of w.clips.filter((y) => !y.ok)) report.problems.push(`Again, case ${c.as}: ${x.url} ${x.said}`);
    // A list's rows (docs/plans/lists.md): every member's values, a row each, and what is worked out from them.
    if (c.rows || c.worked) {
      const { c: now } = await openNow(flow);
      // Set aside at a wait, the rows went with the case: checked as they were before it, and the case resumed must
      // know how many there were, so nothing is worked out from fewer.
      const got = listsCheck(flow, w.beforeWait || now, c);
      if (w.beforeWait) {
        got.said.unshift('before the wait');
        for (const item of Object.keys(c.rows || {})) {
          const had = w.beforeWait.lists?.[item]?.rows?.length || 0;
          const left = now?.lists?.[item]?.rows?.length || 0;
          got.said.push(`after: ${left} ${item} rows, ${now?.listsBefore?.[item] ?? 'no'} before`);
          if (left < had && now?.listsBefore?.[item] !== had) got.problems.push(`resumed with ${left} ${item} rows, but doesn’t know it had ${had}`);
        }
      }
      report.reruns.at(-1).rows = got.said;
      for (const x of got.problems) report.problems.push(`Again, case ${c.as}: ${x}`);
      say(`  rows: ${got.said.join('; ')}`);
    }
    if ((await look()).pane) report.problems.push(`Again, case ${c.as}: the assistant was open during the run`);
    await endCase();
  }
}
/**
 * Without the procedure, a case at a time: the flow is made (named, or described) with the first case in mind, and
 * its conversation grounds that case's route only; the other cases then ground theirs, or carry on alone, from the
 * Case tab, as a procedure's flow does. Then every case again with no AI, the flow's own checks, and a case held
 * out (s.case) run by value: each value it should give clipped, and its email holding the values it should.
 */
let buildTrace = null;
async function runRoutesWithout(s, report) {
  report.routes = [];
  const [first, ...rest] = s.cases;
  const row = { case: first.as, no: first.no, do: 'build', said: [] };
  report.routes.push(row);
  const sc = caseScenario(s, first);
  const b0 = Date.now();
  if (opts.flow) {
    const saved = JSON.parse(fs.readFileSync(opts.flow, 'utf8'));
    const given = saved.built || saved.flow || saved;
    if (!given?.procedure?.doc) throw new Error(`${opts.flow} holds no flow with steps (a report's "built")`);
    say(`\n  case ${first.as} (${first.no}): the flow from ${opts.flow}, its first conversation skipped`);
    await welcomed();
    await cmd({ op: 'store', values: { flowIds: [given.id], [`flow:${given.id}`]: given } });
    await sleep(1500);
  } else {
    say(`\n  case ${first.as} (${first.no}): the flow made with it`);
    if (!(await startWithout(sc, report))) return;
    await build(sc, report, { converse: true });
  }
  row.minutes = Math.round((Date.now() - b0) / 6000) / 10;
  const mt = await cmd({ op: 'metrics' }).catch(() => null);
  if (mt) row.cost = { requests: mt.requests.length, input: mt.requests.reduce((n, r) => n + (r.input || 0), 0), output: mt.requests.reduce((n, r) => n + (r.output || 0), 0), calls: mt.calls.length };
  const flow = await storedFlow(s);
  if (!flow?.procedure?.doc) { report.problems.push('The first conversation wrote no steps'); return; }
  if (opts.until === 'steps') { report.built = structuredClone(flow); covers(s, report, flow); return; }
  // The flow as the first conversation left it, for --flow next time.
  report.built = structuredClone(flow);
  row.grounded = groundedCount(flow) > 0;
  row.routes = `${groundedCount(flow)} of ${routesOfFlow(flow).length}`;
  row.said.push(`the steps written, ${row.routes} routes grounded`);
  if (!row.grounded) report.problems.push(`Case ${first.as}: no route grounded by the first conversation`);
  say(`  ${row.said.at(-1)}`);
  // The first conversation's trace, kept before it is closed (the report's own trace is the last conversation's).
  if (!opts.flow) buildTrace = await cmd({ op: 'trace' }).catch(() => null);
  await cmd({ op: 'click', key: 'as-close' }).catch(() => {});
  await sleep(1000);
  await groundCases(s, report, rest);
  await rerun(s, report, s.cases);
  await check(s, report);
  say(`  ${report.pages.filter((p) => p.state === 'tested OK').length} of ${report.pages.length} pages made and tested OK; ${report.pages.filter((p) => /not visited/.test(p.state)).length} not visited yet`);
  if (s.case && !opts.noCase) await heldOut(s, report);
}

// What the steps must read, by the scenario's withoutProcedure.covers: { what: { label: "regex", type? } }: a value
// a read step reads (from a page), of that type when one is given. A decision the person answers isn't a value.
function covers(s, report, flow) {
  const want = s.withoutProcedure?.covers || {};
  const doc = flow.procedure.doc;
  const read = new Set(flattenSteps(doc).flatMap((x) => (x.step.kind === 'read' ? x.step.reads || [] : [])));
  report.covers = [];
  for (const [what, w] of Object.entries(want)) {
    const re = new RegExp(w.label, 'i');
    const like = (doc.values || []).filter((x) => re.test(x.name || ''));
    const v = like.find((x) => read.has(x.id) && (!w.type || (x.type || 'text') === w.type));
    const near = like.filter((x) => x !== v).map((x) => `${x.id} (${x.type || 'text'}${read.has(x.id) ? '' : ', not read'})`);
    report.covers.push({ what, ok: !!v, as: v ? v.id : null, near });
    if (!v) report.problems.push(`The steps don’t read ${what}${near.length ? `: only ${near.join(', ')}` : ''}`);
    say(`  ${v ? '✓' : '✗'} ${what}${v ? `: ${v.id}` : near.length ? `: only ${near.join(', ')}` : ''}`);
  }
  for (const x of flattenSteps(doc).filter((y) => y.step.kind === 'email')) say(`  ✉ ${x.step.id}: ${[...new Set(String(x.step.email?.body || '').match(/\{\w+\}/g) || [])].join(' ') || 'no words yet'}`);
}

async function heldOut(s, report) {
  const c = { ...s.case, as: 'held out', pages: s.case.clip.map((x) => (typeof x === 'string' ? { url: x } : x)) };
  const flow = await storedFlow(s);
  const want = expected(s);
  say(`\n  held out, case ${c.no}, no AI`);
  await startCase(s, c, flow);
  const emails = [];
  const w = await walk(flow, c, { clip: true, alone: true, choose: chooserFor(s, c), emails });
  if (w.byHand) report.problems.push(`Held out, case ${c.no}: by hand from ${w.byHand}`);
  for (const x of w.clips.filter((y) => !y.ok)) report.problems.push(`Held out, case ${c.no}: ${x.url} ${x.said}`);
  const kept = (await cmd({ op: 'stored', keys: ['case'] })).case;
  const got = [...(kept?.clips || []).flatMap((cl) => Object.values(cl.values || {})), ...Object.values(kept?.manual || {})];
  for (const [k, v] of Object.entries(want)) {
    const ok = got.some((g) => loose(g, v));
    report.case.push({ url: k, ok, said: ok ? `clipped ${v}` : `not clipped (${v})` });
    if (!ok) report.problems.push(`Held out, case ${c.no}: no page clipped ${k} (${v})`);
  }
  // The email the case's route ends with: the one holding most of the values it should.
  const words = (e) => { const q = new URLSearchParams((e?.mailto || '').split('?')[1] || ''); return `${q.get('subject') || ''}\n${q.get('body') || e?.body || ''}`; };
  const best = emails.filter(Boolean).map((e) => ({ e, n: (c.email?.has || []).filter((k) => holds(words(e), want[k])).length })).sort((a, b) => b.n - a.n)[0];
  if (c.email) {
    const lacking = (c.email.has || []).filter((k) => !best || !holds(words(best.e), want[k]));
    report.case.push({ url: 'Email', ok: !!best && !lacking.length, said: best ? words(best.e).replace(/\s+/g, ' ').slice(0, 400) : 'no email on the route' });
    for (const k of lacking) report.problems.push(`Held out, case ${c.no}: the email doesn’t have ${k} (${want[k]})`);
  }
  say(`  ${w.clips.length} pages clipped; ${report.case.filter((x) => x.ok).length} of ${report.case.length} values and email OK`);
  await endCase();
}

const appText = async () => (await look({ app: true })).app || '';
const pageMade = (p) => (p.role === 'guide' ? !!p.url : ['input', 'output'].includes(p.role) ? !!p.draft?.tested?.ok : true);

function metricsLines(x) {
  const k = (n) => n.toLocaleString('en-GB');
  return [
    '## What it cost',
    `- Model requests: ${x.requests}${x.sessionMissing ? ' (the session’s metrics couldn’t be read)' : ''}`,
    `- Input tokens: ${k(x.tokens.input)} (cached ${k(x.tokens.cached)}, cache writes ${k(x.tokens.cacheWrite)}, uncached ${k(x.tokens.uncached)}); output ${k(x.tokens.output)}`,
    `- Context: largest ${k(x.tokens.largestContext)}, median ${k(x.tokens.medianContext)}`,
    `- Tool calls: ${x.calls.total}, ${x.calls.refused} refused; ${Object.entries(x.calls.byName).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ')}`,
    `- File tool calls by folder: ${Object.entries(x.calls.filesByFolder).map(([f, c]) => `${f} ${c}`).join(', ') || 'none'}`,
    `- The person: ${x.person.previews} previews, ${x.person.systems} systems asked, ${x.person.opens} pages to open, ${x.person.questions} questions`,
    `- Minutes: ${x.minutes} in all, ${x.buildMinutes} building, of which the assistant ${x.assistantMinutes}`,
    `- ${x.models.provider} · ${x.models.assistant} (caseworker ${x.models.caseworker}) · commit ${x.commit} · prompt ${x.prompt}`,
    '',
  ];
}

function write(report, dir) {
  const lines = [`# ${report.procedure}: ${report.problems.length ? 'PROBLEMS' : 'OK'}`, '', `${report.started} · ${report.minutes} minutes · assistant: ${report.ai} · caseworker: ${m.model}`, ''];
  if (report.problems.length) lines.push('## Problems', ...report.problems.map((p) => `- ${p}`), '');
  if (report.routes) {
    lines.push('## Cases, one route at a time', ...report.routes.map((r) => `- ${r.case} (${r.no}), ${r.do}: ${r.said.join('; ')}${r.do === 'ground' && !r.already ? `; route ${r.grounded ? 'grounded' : 'NOT grounded'} (${r.routes} routes grounded, ${r.minutes} minutes${r.cost ? `; ${r.cost.requests} requests, ${r.cost.input.toLocaleString('en-GB')} input tokens, ${r.cost.calls} tool calls` : ''})` : ''}`), '');
    lines.push('## Again, with no AI', ...(report.reruns || []).map((r) => `- ${r.case} (${r.no}): ${r.byHand.length ? `${r.byHand.length} steps by hand` : 'no step by hand'}${r.clips.map((x) => `\n  ${x.ok ? '✓' : '✗'} ${x.step}${x.url ? ` on ${x.url}` : ''}: ${x.said}${x.revision > 1 ? ` (template ${x.template}, clipped again)` : ''}`).join('')}`), '');
    if (report.keptNotes?.length) lines.push('## Notes from an earlier case, rewritten and kept', ...report.keptNotes.map((n) => `- ${n}`), '');
  }
  if (report.outline) lines.push('## What the caseworker typed', '```', report.outline, '```', '');
  if (report.drafted) lines.push('## The steps the assistant wrote', '```', report.drafted.slice(0, 6000), '```', '');
  if (report.seen) lines.push('## What the person sees on the empty flow', '```', report.seen, '```', '');
  if (report.emails?.length) lines.push('## Emails', ...report.emails.map((x) => `- ${x}`), '');
  if (report.fields?.length) lines.push(`## Fields (${report.fields.length})`, report.fields.join(' · '), '');
  if (report.pages.length) lines.push('## Pages', ...report.pages.map((p) => `- ${p.role} “${p.name}” (${p.values} values): ${p.state}`), '');
  if (report.case.length) lines.push('## Case', ...report.case.map((x) => `- ${x.ok ? '✓' : '✗'} ${x.url}: ${x.said}${x.values ? `\n  ${x.values.join(' · ')}` : ''}`), '');
  lines.push('## The flow builder’s checks', ...(report.checks.length ? report.checks.map((c) => `- ${c}`) : ['None: no problem and no warning.']), '');
  if (report.notes.length) lines.push('## Check these (the flow’s notes)', ...report.notes.map((n) => `- ${n}`), '');
  if (report.unbound.length) lines.push(`Values not found on a page: ${report.unbound.join(', ')}`, '');
  lines.push('## What the caseworker answered', ...report.transcript.map((t) => `- ${t.asked.replace(/\s+/g, ' ').slice(0, 300)}\n  → ${JSON.stringify(t.decided)}`), '');
  lines.push('## What was sent to the AI', ...report.previews.map((p) => `- ${p.what}: ${p.redacted} redacted${p.unredacted.length ? `; not redacted: ${p.unredacted.join(', ')}` : ''}`), '');
  if (report.metrics) lines.push(...metricsLines(report.metrics));
  if (report.summary) lines.push('## The assistant’s last words', report.summary, '');
  if (report.console.length) lines.push('## Sidebar errors', ...report.console.map((c) => `- ${c}`), '');
  const file = path.join(dir, `${report.procedure}.md`);
  fs.writeFileSync(file, lines.join('\n'));
  fs.writeFileSync(path.join(dir, `${report.procedure}.json`), JSON.stringify(report, null, 2));
  if (report.metrics) fs.writeFileSync(path.join(dir, `${report.procedure}.metrics.json`), JSON.stringify(report.metrics, null, 2));
  return file;
}

// ------------------------------------------------------------------ main

let current = null;
const cleanup = () => {
  if (current && !opts.keep) { stopFirefox(current.ff); fs.rmSync(current.dir, { recursive: true, force: true }); } else if (current) stopFirefox(current.ff);
  // The demo server this driver started, unless another driver is still using it: then it is left serving.
  const others = spawnSync('pgrep', ['-f', 'tests/tools/assistant-drive.mjs'], { encoding: 'utf8' }).stdout.split('\n').map(Number).filter((pid) => pid && pid !== process.pid && pid !== process.ppid);
  if (others.length) { demoServer?.unref(); if (demoServer) say('The demo server is left running: another driver is using it.'); } else demoServer?.kill();
  server.close();
};
process.on('SIGINT', () => { cleanup(); process.exit(130); });

// One run of one procedure into dir: its report, and what it cost.
async function runOne(id, dir, last, start = 'procedure') {
  const base = JSON.parse(fs.readFileSync(path.join(here, 'scenarios', `${id}.json`), 'utf8'));
  const s = start === 'procedure' ? base : withoutProcedure(base, start);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'power-loader-drive-ff-'));
  const dev = makeCopy(work);
  const ai = JSON.parse(fs.readFileSync(path.join(dev, 'try-local.ai.json'), 'utf8'));
  consoleLines.length = 0;
  current = { dir: work, ff: startFirefox(work, dev) };
  const report = {
    procedure: start === 'procedure' ? id : `${id}.${start}`, start, outline: start === 'described' ? s.without.outline : undefined, started: new Date().toISOString(), ai: ai.model, provider: new URL(ai.baseUrl).hostname,
    problems: [], pages: [], checks: [], case: [], notes: [], unbound: [], transcript: [], previews: [], console: [],
    asked: { previews: 0, systems: 0, opens: 0, questions: 0 }, personMs: 0, buildMinutes: 0,
  };
  const t0 = Date.now();
  let session;
  // What the conversation cost, read once the build ends, however it ends.
  let trace;
  const readSession = async () => {
    if (session === undefined) session = await cmd({ op: 'metrics' }).catch(() => null);
    if (trace === undefined) trace = await cmd({ op: 'trace' }).catch(() => null);
  };
  try {
    await waitReady();
    const b0 = Date.now();
    if (s.cases) {
      try { await (s.without ? runRoutesWithout(s, report) : runRoutes(s, report)); } finally { report.buildMinutes = Math.round((Date.now() - b0) / 6000) / 10; }
      await readSession();
    } else {
      let started = true;
      try {
        if (s.without) { started = await startWithout(s, report); if (started) await build(s, report, { converse: true }); } else await build(s, report);
      } finally { report.buildMinutes = Math.round((Date.now() - b0) / 6000) / 10; }
      await readSession();
      const flow = started ? await check(s, report) : null;
      say(`  ${report.pages.filter((p) => p.state === 'tested OK').length} of ${report.pages.length} pages made and tested OK`);
      if (flow && !opts.noCase && s.case) await runCase(s, flow, report);
    }
  } catch (e) {
    report.problems.push(`Stopped: ${e.message}`);
    say(`  stopped: ${String(e.stack).split("\n").slice(0, 4).join(" | ")}`);
    if (/didn’t start/.test(e.message)) report.problems.push(current.ff.stderr().slice(-1500));
    await readSession();
  }
  report.console = consoleLines.filter((l) => !l.includes('bridge up'));
  report.minutes = Math.round((Date.now() - t0) / 6000) / 10;
  report.metrics = metricsOf(report, session, { caseworker: m.model, commit: COMMIT, prompt: PROMPT_HASH });
  say(`  ${report.problems.length ? `✗ ${report.problems.length} problem(s)` : '✓ OK'}: ${write(report, dir)}`);
  // The conversation as the model had it, beside the report for reading a run back (never in the report itself).
  if (trace) fs.writeFileSync(path.join(dir, `${report.procedure}.trace.json`), JSON.stringify(trace, null, 2));
  if (buildTrace) fs.writeFileSync(path.join(dir, `${report.procedure}.first-trace.json`), JSON.stringify(buildTrace, null, 2));
  buildTrace = null;
  say(`  ${report.metrics.requests} requests, ${report.metrics.tokens.input.toLocaleString('en-GB')} input tokens, ${report.metrics.calls.total} tool calls`);
  if (opts.watch && last) {
    say('\nFirefox stays open to look around. Close it, or press Ctrl+C, to finish.');
    // Over when web-ext ends, or when no Firefox runs on this profile any more (the window closed).
    const open = () => spawnSync('pgrep', ['-f', '--', `-profile ${current.ff.profile}`]).status === 0;
    while (current.ff.ff.exitCode === null && open()) await sleep(2000);
  }
  if (opts.keep) say(`  Kept: ${work}`);
  stopFirefox(current.ff);
  if (!opts.keep) fs.rmSync(work, { recursive: true, force: true });
  current = null;
  return report.problems.length === 0;
}

let failed = 0;
try {
  await startDemo();
  // With --runs, each run in a folder of its own: run-1, run-2…
  const runs = opts.runs ? Array.from({ length: opts.runs }, (_, i) => path.join(opts.out, `run-${i + 1}`)) : [opts.out];
  for (const [r, dir] of runs.entries()) {
    fs.mkdirSync(dir, { recursive: true });
    const all = procedures.flatMap((id) => STARTS[opts.start].map((start) => [id, start]));
    for (const [i, [id, start]] of all.entries()) {
      say(`\n${id}${start === 'procedure' ? '' : `, ${start === 'empty' ? 'from an empty flow' : 'described to the assistant'} (no procedure)`}${opts.runs ? `, run ${r + 1} of ${opts.runs}` : ''}`);
      if (!(await runOne(id, dir, r === runs.length - 1 && i === all.length - 1, start))) failed++;
    }
  }
} finally {
  cleanup();
}
say(`\nReports: ${opts.out}`);
process.exit(failed ? 1 : 0);
