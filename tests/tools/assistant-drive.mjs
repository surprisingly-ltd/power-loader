// Drives the ✦ Assistant end to end in a real Firefox, as a person would: makes a flow from a demo procedure, with
// no system addresses known, answering the assistant's questions, opening the pages it asks for and using "Use the
// current tab"; then checks every page it made was tested, and runs a case through the flow on another case.
// Real AI throughout: the assistant uses the remote AI tools/try-local.sh sets up (tools/try-local-ai.mjs), and a
// model plays the caseworker, from the scenario's facts (tests/tools/assistant-drive/scenarios/<procedure>.json).
// Not a CI test: the answers vary from run to run. It never sends anything but the demo's fictional records.
//
//   pnpm drive:assistant [procedure…] [--watch] [--pace ms] [--no-case] [--headful] [--keep] [--out dir]
//
//   procedure   rent-support-review, change-of-circumstances (both when none is named)
//   --watch     the sidebar in a window beside the browser, a pause between actions, and Firefox left open at
//               the end (Ctrl+C closes it): to see it work, hands off
//   --pace ms   the pause between actions (0; 1500 with --watch)
//   --no-case   make the flow only, without running a case through it
//   --headful   Firefox's window shown (without --watch it runs headless, as the Firefox suites do: headless
//               Firefox still has WebGPU for the on-device privacy model)
//   --keep      keep the Firefox profile and the copy of the extension (their folder is printed)
//   --out dir   where the report goes (a new folder in the system's temporary folder otherwise)
//
// Needs: a provider's key in the environment or .env.eval (as for pnpm eval:assistant), Firefox, and the demo
// server's port 8787 free or already serving the demo (it is started, with the model mirror, when it isn't).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVIDERS, complete, evalModel } from './eval-model.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const here = path.join(root, 'tests/tools/assistant-drive');
const DEMO = 'http://localhost:8787/demo/';
const CTL_PORT = 8799; // as tests/tools/assistant-drive/bridge.js has it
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
};
const named = argv.filter((a, i) => !a.startsWith('--') && !['--pace', '--out'].includes(argv[i - 1]));
const procedures = named.length ? named : ALL;
for (const p of procedures) if (!fs.existsSync(path.join(here, 'scenarios', `${p}.json`))) { console.error(`No scenario for ${p}: tests/tools/assistant-drive/scenarios/${p}.json`); process.exit(2); }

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
await new Promise((resolve, reject) => server.once('error', reject).listen(CTL_PORT, '127.0.0.1', resolve));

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
  if (await serving()) { say('Using the demo already served on http://localhost:8787'); return; }
  demoServer = spawn(process.execPath, ['tools/serve-demo.mjs'], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, POWERLOADER_MODEL_CACHE: process.env.POWERLOADER_MODEL_CACHE || path.join(os.homedir(), '.cache/power-loader/models') },
  });
  for (let i = 0; i < 100 && !(await serving()); i++) await sleep(100);
  if (!(await serving())) throw new Error('The demo server didn’t start on port 8787');
}

// The background tools/try-local.sh gives its copy (the remote AI, the model mirror, the demo library), then the
// person's tab on the demo and the sidebar: a background tab beside it, or with --watch a window beside the browser.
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
  const panel = browser.runtime.getURL(\`sidebar/sidebar.html?window=\${first.windowId}\`);
  if (${watch}) {
    const W = globalThis.screen?.availWidth || 1600, H = globalThis.screen?.availHeight || 1000, side = Math.max(380, Math.min(520, Math.round(W * 0.3)));
    await browser.windows.update(first.windowId, { state: 'normal' });
    await browser.windows.update(first.windowId, { left: 0, top: 0, width: W - side, height: H });
    await browser.windows.create({ url: panel, type: 'popup', left: W - side, top: 0, width: side, height: H });
  } else {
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
  fs.copyFileSync(path.join(here, 'bridge.js'), path.join(dev, 'sidebar/drive-bridge.js'));
  const html = path.join(dev, 'sidebar/sidebar.html');
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace('</body>', '<script type="module" src="drive-bridge.js"></script></body>'));
  // The sidebar in a window of its own works on the browser window it is given, as the real sidebar does on its own.
  const sb = path.join(dev, 'sidebar/sidebar.js');
  const was = 'ui.windowId = (await browser.windows.getCurrent()).id;';
  const src = fs.readFileSync(sb, 'utf8');
  if (!src.includes(was)) throw new Error(`extension/sidebar/sidebar.js no longer has “${was}”: update tests/tools/assistant-drive.mjs`);
  fs.writeFileSync(sb, src.replace(was, "ui.windowId = Number(new URLSearchParams(location.search).get('window')) || (await browser.windows.getCurrent()).id;"));
  const manifest = JSON.parse(fs.readFileSync(path.join(dev, 'manifest.json'), 'utf8'));
  manifest.background.scripts = ['try-local.js'];
  manifest.host_permissions = [...(manifest.host_permissions || []), 'http://localhost/*', 'http://127.0.0.1/*', ai.origin];
  fs.writeFileSync(path.join(dev, 'manifest.json'), JSON.stringify(manifest, null, 2));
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
  const left = spawnSync('pgrep', ['-f', `-profile ${profile}`], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  for (const pid of left) { try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ } }
}

// ------------------------------------------------------------------ the caseworker the model plays

const pageList = (s) => s.pages.map((p) => `- ${p.url}: ${p.about}`).join('\n');
const systemPrompt = (s) => `You are a caseworker building a Power Loader flow from your team's procedure "${s.procedure}" with its assistant, in the browser. You answer the assistant as the person sitting at the computer would: briefly, from what you know, never inventing what you don't.

What you know:
${s.facts.map((f) => `- ${f}`).join('\n')}

Pages you can open in your tab (the address, and what it is):
${pageList(s)}

Reply with one JSON object and nothing else, one of:
{"open": "<an address from the list>"}   to open the page the assistant asks for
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
      if (d.open && !s.pages.some((p) => p.url === d.open)) throw new Error('not a listed page');
      if (Number.isInteger(d.option) && !options[d.option]) throw new Error('not an option');
      transcript.push({ asked: look.pending.text, decided: d });
      return d;
    } catch { /* asked again once */ }
  }
  transcript.push({ asked: look.pending.text, decided: { skip: true }, note: 'the caseworker’s model gave no usable answer' });
  return { skip: true };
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

const visit = async (s, url) => {
  await cmd({ op: 'go', url });
  for (const words of s.pages.find((p) => p.url === url)?.then || []) await cmd({ op: 'pageclick', text: words }).catch(() => {});
};

async function build(s, report) {
  await cmd({ op: 'click', key: 'mode-build' }); await sleep(800);
  await cmd({ op: 'click', text: 'Northshire Handbook' }); await sleep(800);
  await cmd({ op: 'click', key: `proc-open-library-${s.procedure}` }); await sleep(800);
  await pace();
  await cmd({ op: 'click', text: '✦ Make a flow from this procedure' });
  const started = Date.now();
  let idle = 0;
  for (let turn = 0; turn < 400 && Date.now() - started < 60 * 60000; turn++) {
    const l = await look();
    if (l.dialogs.length) {
      const d = l.dialogs.at(-1);
      if (!d.controls.some((c) => c.key === 'px-send')) { report.problems.push(`An unexpected dialog: ${d.text.slice(0, 300)}`); return; }
      const unredacted = d.controls.filter((c) => !c.key && c.text && !/redacted:|What the|Original|^Add$|Cancel|Copy what|Show the HTML/.test(c.text)).map((c) => c.text);
      report.previews.push({ what: d.text.split('\n')[1] || d.text.slice(0, 120), redacted: (d.text.match(/(\d+) values? redacted/) || [])[1] || '0', unredacted });
      say(`  ▸ sends: ${(d.text.split('\n')[1] || '').slice(0, 90)}`);
      await pace();
      await cmd({ op: 'click', key: 'px-send', dialog: true });
      idle = 0;
      await sleep(1500);
      continue;
    }
    if (l.pending) {
      idle = 0;
      const keys = l.pending.controls.map((c) => c.key);
      if (keys.includes('as-system-here')) {
        const name = (l.pending.text.match(/Where is (.+?)\?/) || [])[1];
        let url = s.systems[name];
        if (!url) { const d = await decide(s, l, 'open', report.transcript); url = d.open; }
        say(`  ? Where is ${name}?  → opens ${url}, Use the current tab`);
        report.transcript.push({ asked: `Where is ${name}?`, decided: { open: url, useCurrentTab: true } });
        if (url) { await visit(s, url); await pace(); await cmd({ op: 'click', key: 'as-system-here' }); } else await cmd({ op: 'click', key: 'as-pending-skip' });
      } else if (keys.includes('as-open-done')) {
        const d = await decide(s, l, 'open', report.transcript);
        say(`  ? ${l.pending.text.split('\n')[1]?.slice(0, 100) || 'Open a page'}  → ${d.open ? `opens ${d.open}` : 'skips'}`);
        if (d.open) { await visit(s, d.open); await pace(); await cmd({ op: 'click', key: 'as-open-done' }); } else await cmd({ op: 'click', key: 'as-pending-skip' });
      } else {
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
      await sleep(1500);
      continue;
    }
    if (l.busy) { idle = 0; await sleep(2000); continue; }
    // Neither asking nor working, twice running: the assistant has finished.
    if (++idle >= 3) { report.summary = (await look({ last: 1 })).log.at(-1) || ''; return; }
    await sleep(2000);
  }
  report.problems.push('The assistant didn’t finish within an hour or 400 turns');
}

async function check(s, report) {
  const { flows = [] } = await cmd({ op: 'stored', keys: ['flows'] });
  const flow = flows.find((f) => f.procedure?.id === s.procedure);
  if (!flow) { report.problems.push('No flow was made'); return null; }
  const journey = new Set(flow.journey || flow.pages.map((p) => p.id));
  for (const p of flow.pages.filter((x) => journey.has(x.id) && ['input', 'output'].includes(x.role))) {
    const t = p.draft?.tested;
    const keys = p.draft?.profile?.fields ? Object.keys(p.draft.profile.fields) : (p.draft?.picks || []).filter((x) => x.key).map((x) => x.key);
    const state = !p.draft ? 'not made' : !t ? 'made, not tested' : t.ok ? 'tested OK' : `test failed (${Object.entries(t.fields || {}).filter(([, v]) => !v.ok).map(([k, v]) => `${k}: ${v.error}`).concat(t.leaks || []).join('; ')})`;
    report.pages.push({ id: p.id, role: p.role, name: p.name, state, values: keys.length });
    if (state !== 'tested OK') report.problems.push(`${p.role === 'output' ? 'Form' : 'Page'} “${p.name}”: ${state}`);
  }
  report.notes = (flow.procedure.notes || []).map((n) => n.text);
  report.unbound = Object.entries(flow.fields).filter(([, f]) => f.drafted && !f.manual && !f.bound).map(([k]) => k);
  return flow;
}

async function runCase(s, flow, report) {
  const c = s.case;
  await cmd({ op: 'click', key: 'mode-casework' }); await sleep(800);
  await cmd({ op: 'go', url: c.start });
  await pace();
  await cmd({ op: 'click', key: `start-flow-${flow.id}` }); await sleep(1500);
  const l = await look();
  if (l.dialogs.some((d) => /Start case/.test(d.text))) await cmd({ op: 'click', text: 'Start case', dialog: true });
  await sleep(1000);
  for (const url of c.clip) {
    await visit(s, url);
    await sleep(1200);
    await pace();
    const before = await look({ app: true });
    const offered = before.controls.find((x) => x.key === 'clip' && !x.disabled);
    if (!offered) { report.case.push({ url, ok: false, said: 'no Clip this page offered' }); report.problems.push(`Case: no clip offered on ${url}`); continue; }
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
    const want = Object.keys(made?.draft?.profile?.fields || {});
    const values = clip?.values || {};
    const got = want.filter((k) => values[k] != null && String(values[k]).trim() !== '');
    const ok = !!clip && want.length > 0 && got.length === want.length;
    const missing = want.filter((k) => !got.includes(k));
    report.case.push({ url, ok, said: `${got.length} of ${want.length} values${missing.length ? ` (missing ${missing.join(', ')})` : ''}`, values: got.map((k) => `${k}: ${values[k]}`) });
    if (!ok) report.problems.push(`Case: ${url} clipped ${got.length} of ${want.length} values${missing.length ? `, not ${missing.join(', ')}` : ''}`);
    const gives = want.length;
    say(`  ✂ ${url}: ${got.length} of ${gives} values`);
  }
  if (c.form) {
    await cmd({ op: 'go', url: c.form.from });
    await cmd({ op: 'pageclick', text: c.form.link });
    await sleep(1500);
    await pace();
    await cmd({ op: 'click', keyPrefix: 'fill-' });
    await sleep(2500);
    const d = (await look()).dialogs.at(-1);
    const n = Number((d?.text.match(/Fill (\d+) box/) || [])[1] || 0);
    if (n) { await pace(); await cmd({ op: 'click', text: `Fill ${n} box`, dialog: true }); await sleep(1500); }
    const filled = Number(((await look()).announce.match(/Filled (\d+) box/) || [])[1] || 0);
    const ok = filled >= c.form.atLeast;
    report.case.push({ url: c.form.link, ok, said: `filled ${filled} boxes (at least ${c.form.atLeast} expected)` });
    if (!ok) report.problems.push(`Case: the form filled ${filled} boxes, not at least ${c.form.atLeast}`);
    say(`  ✎ ${c.form.link}: filled ${filled} boxes`);
  }
}

function write(report) {
  const lines = [`# ${report.procedure}: ${report.problems.length ? 'PROBLEMS' : 'OK'}`, '', `${report.started} · ${report.minutes} minutes · assistant: ${report.ai} · caseworker: ${m.model}`, ''];
  if (report.problems.length) lines.push('## Problems', ...report.problems.map((p) => `- ${p}`), '');
  lines.push('## Pages', ...report.pages.map((p) => `- ${p.role} “${p.name}” (${p.values} values): ${p.state}`), '');
  if (report.case.length) lines.push('## Case', ...report.case.map((x) => `- ${x.ok ? '✓' : '✗'} ${x.url}: ${x.said}${x.values ? `\n  ${x.values.join(' · ')}` : ''}`), '');
  if (report.notes.length) lines.push('## Check these (the flow’s notes)', ...report.notes.map((n) => `- ${n}`), '');
  if (report.unbound.length) lines.push(`Values not found on a page: ${report.unbound.join(', ')}`, '');
  lines.push('## What the caseworker answered', ...report.transcript.map((t) => `- ${t.asked.replace(/\s+/g, ' ').slice(0, 300)}\n  → ${JSON.stringify(t.decided)}`), '');
  lines.push('## What was sent to the AI', ...report.previews.map((p) => `- ${p.what}: ${p.redacted} redacted${p.unredacted.length ? `; not redacted: ${p.unredacted.join(', ')}` : ''}`), '');
  if (report.summary) lines.push('## The assistant’s last words', report.summary, '');
  if (report.console.length) lines.push('## Sidebar errors', ...report.console.map((c) => `- ${c}`), '');
  const file = path.join(opts.out, `${report.procedure}.md`);
  fs.writeFileSync(file, lines.join('\n'));
  fs.writeFileSync(path.join(opts.out, `${report.procedure}.json`), JSON.stringify(report, null, 2));
  return file;
}

// ------------------------------------------------------------------ main

let current = null;
const cleanup = () => {
  if (current && !opts.keep) { stopFirefox(current.ff); fs.rmSync(current.dir, { recursive: true, force: true }); } else if (current) stopFirefox(current.ff);
  demoServer?.kill();
  server.close();
};
process.on('SIGINT', () => { cleanup(); process.exit(130); });

let failed = 0;
try {
  await startDemo();
  fs.mkdirSync(opts.out, { recursive: true });
  for (const [i, id] of procedures.entries()) {
    const s = JSON.parse(fs.readFileSync(path.join(here, 'scenarios', `${id}.json`), 'utf8'));
    say(`\n${id}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'power-loader-drive-ff-'));
    const dev = makeCopy(dir);
    const ai = JSON.parse(fs.readFileSync(path.join(dev, 'try-local.ai.json'), 'utf8'));
    consoleLines.length = 0;
    current = { dir, ff: startFirefox(dir, dev) };
    const report = { procedure: id, started: new Date().toISOString(), ai: ai.model, problems: [], pages: [], case: [], notes: [], unbound: [], transcript: [], previews: [], console: [] };
    const t0 = Date.now();
    try {
      await waitReady();
      await build(s, report);
      const flow = await check(s, report);
      say(`  ${report.pages.filter((p) => p.state === 'tested OK').length} of ${report.pages.length} pages made and tested OK`);
      if (flow && !opts.noCase && s.case) await runCase(s, flow, report);
    } catch (e) {
      report.problems.push(`Stopped: ${e.message}`);
      if (/didn’t start/.test(e.message)) report.problems.push(current.ff.stderr().slice(-1500));
    }
    report.console = consoleLines.filter((l) => !l.includes('bridge up'));
    report.minutes = Math.round((Date.now() - t0) / 6000) / 10;
    if (report.problems.length) failed++;
    say(`  ${report.problems.length ? `✗ ${report.problems.length} problem(s)` : '✓ OK'}: ${write(report)}`);
    if (opts.watch && i === procedures.length - 1) {
      say('\nFirefox stays open to look around. Ctrl+C closes it.');
      await new Promise(() => {});
    }
    if (opts.keep) say(`  Kept: ${dir}`);
    stopFirefox(current.ff);
    if (!opts.keep) fs.rmSync(dir, { recursive: true, force: true });
    current = null;
  }
} finally {
  cleanup();
}
say(`\nReports: ${opts.out}`);
process.exit(failed ? 1 : 0);
