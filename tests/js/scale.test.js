// Size (demo/scale/, tools/build-demo-scale.mjs): a procedure near every limit and one just over each, the flow
// drafted from it, and what the assistant is given of a long procedure or page. Timings are bounds far above what
// was measured (stress-runs e7-scale), so only a slow algorithm fails them: flowFiles() took 14 s before it was linear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEAR_LIMITS, OVER } from '../../tools/build-demo-scale.mjs';
import { LIMITS, draftFromProcedure, readProcedure } from '../../extension/lib/procedures.js';
import { validateFlow } from '../../extension/lib/flows.js';
import { flowFiles, flowIndex } from '../../extension/lib/assistant/flowfiles.js';
import { CHARS_PER_TOKEN, START_SHARE, headOf } from '../../extension/lib/assistant/context.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, makeHost, PROMPT, call } from './helpers/assistant.js';
import { agentOnDom } from './helpers/agent.js';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { cleanHtml, parseSnapshot } from '../../extension/lib/ai/snapshot.js';
import { unionCover } from '../../extension/lib/pii.js';
import { detect } from '../../extension/lib/privacy-detect.js';
import { makeRng } from '../../tools/build-demo-systems.mjs';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const dir = new URL('../../demo/scale/procedures/', import.meta.url);
const text = (name) => readFileSync(new URL(name, dir), 'utf8');
const near = readProcedure(text(`${NEAR_LIMITS}.json`));
const systems = Object.fromEntries(near.doc.systems.map((s) => [s.id, `http://localhost:8787/demo/scale/${s.id}/`]));
const flow = () => draftFromProcedure(near.doc, { systems, at: '2026-12-12T00:00:00.000Z' }).flow;
const timed = (fn) => { const t = performance.now(); const r = fn(); return { r, ms: performance.now() - t }; };

test('the procedure near every limit is valid, and each copy just over one limit gives that one plain error', () => {
  assert.deepEqual([near.errors, near.warnings], [[], []]);
  assert.ok(Buffer.byteLength(text(`${NEAR_LIMITS}.json`)) > LIMITS.bytes - 1000);
  const expected = {
    steps: 'The procedure has 1001 steps counting nested ones: at most 1000 (2000 for a graph, version 3)', bytes: 'The file is over 500000 bytes', name: "The procedure's name is over 120 characters",
    systems: 'The procedure has 51 systems: at most 50', values: 'The procedure has 501 values: at most 500', answers: /^Step s\d+ is a decision with 41 answers: it needs 2 to 40$/,
    text: /^Step s\d+ has text over 5000 characters$/, uses: /^Step s\d+ reads 101 values: at most 100$/, intro: "The procedure's intro is over 20000 characters",
  };
  for (const k of OVER) {
    const r = readProcedure(text(`${NEAR_LIMITS}-over-${k}.json`));
    assert.equal(r.errors.length, 1, `${k}: ${r.errors.join('; ')}`);
    if (expected[k] instanceof RegExp) assert.match(r.errors[0], expected[k]); else assert.equal(r.errors[0], expected[k]);
  }
});

test('a flow drafted from it is checked, and its files for the assistant made, in a fraction of a second', () => {
  const f = flow();
  assert.ok(f.pages.length > 300 && Object.keys(f.fields).length >= LIMITS.values);
  const checked = timed(() => validateFlow(f));
  assert.ok(checked.ms < 2000, `validateFlow took ${Math.round(checked.ms)} ms`);
  for (const grounding of [{}, { route: { answers: [] } }]) {
    const files = timed(() => flowFiles(f, { grounding }));
    assert.ok(files.ms < 4000, `flowFiles took ${Math.round(files.ms)} ms`);
    assert.equal(Object.keys(files.r).length, 2 + f.pages.length + Object.keys(f.fields).length, 'the index, /flow/patterns.md, each page and field');
  }
});

test('headOf: the first lines that fit, the offset read_file starts the rest from, and a first line too long cut', () => {
  assert.deepEqual(headOf('a\nb', 10, '/x'), { text: 'a\nb', more: '' });
  const h = headOf('one\ntwo\nthree\nfour', 9, '/tab/p.txt');
  assert.equal(h.text, 'one\ntwo');
  assert.equal(h.more, '4 lines; lines 1 to 2 here: find what you need in /tab/p.txt with grep, or read the rest with read_file, offset 2');
  const long = headOf(`${'é'.repeat(50)}😀\nnext`, 50, '/tab/p.txt');
  assert.equal(long.text, 'é'.repeat(50), 'never the whole of a line past the limit');
  assert.match(long.more, /^2 lines; the first 50 characters of line 1 here: .*offset 0$/);
  const exact = headOf(`${'x'.repeat(10)}\nnext`, 10, '/tab/p.txt');
  assert.equal(exact.text, 'x'.repeat(10), 'a first line of exactly the limit is shown whole');
  assert.match(exact.more, /^2 lines; lines 1 to 1 here: .*offset 1$/);
  assert.equal(headOf('😀😀', 3, '/x').text, '😀', 'never half a character');
});

test('the assistant starts from the first part of a long procedure and draft, is told where the rest is, and the person sees all of it', async () => {
  const f = flow();
  const procedure = procedureText(near.doc);
  const index = flowIndex(f);
  assert.ok((procedure.length + index.length) / CHARS_PER_TOKEN > 150000, 'whole, the start would be most of a 200k conversation');
  const gw = scriptedGateway([
    { calls: [call('read_file', { file_path: '/procedure/procedure.md', offset: 0, limit: 1 })] },
    { text: 'I have the start of the procedure.' },
  ]);
  const host = makeHost({ flow: f, api: 'anthropic-messages', gateway: gw.fetch, systems });
  const session = createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT });
  const result = await session.start();
  assert.equal(result.ok, true, result.error);
  const start = host.previews.find((p) => p.purpose === 'assistant-start');
  assert.equal(start.parts.find((p) => p.id === 'procedure').text, procedure, 'the person sees the whole procedure');
  const first = gw.requests[0].body.messages[0].content.map((c) => c.text ?? '').join('');
  assert.ok(first.length < 200000 * (START_SHARE.procedure + START_SHARE.flow) * CHARS_PER_TOKEN + 20000, `the start is ${first.length} characters`);
  const m = /\[The procedure is long, (\d+) lines; lines 1 to (\d+) here: find what you need in \/procedure\/procedure\.md with grep, or read the rest with read_file, offset (\d+)\.\]/.exec(first);
  assert.ok(m, 'it says where the rest of the procedure is');
  assert.equal(m[2], m[3], 'the offset is the first line not given');
  assert.match(first, /\[The draft is long, \d+ lines; lines 1 to \d+ here: find what you need in \/flow\/flow\.md with grep/);
  const lines = procedure.split('\n');
  assert.ok(first.includes(lines[Number(m[2]) - 1]) && !first.includes(`\n${lines[Number(m[2])]}\n`), 'the start ends at the line before the offset');
});

// ------------------------------------------------------------------ long pages

// A long ledger in jsdom: rows of a table with a heading row, then a summary at the bottom.
const ledgerHtml = (rows) => `<!DOCTYPE html><html><body><main><h1>Rent ledger</h1>
<table class="ledger"><thead><tr><th>Date</th><th>Description</th><th>Balance</th></tr></thead><tbody>
${Array.from({ length: rows }, (_, i) => `<tr><td>${String(1 + (i % 28)).padStart(2, '0')}/03/2026</td><td>Weekly rent ${i}</td><td>£${(i * 3.5).toFixed(2)}</td></tr>`).join('\n')}
</tbody></table>
${Array.from({ length: 300 }, (_, i) => `<p>Note ${i}: rent statement sent by post.</p>`).join('\n')}
<table class="fields"><tbody><tr><th scope="row">Balance carried forward</th><td>£538.52</td></tr></tbody></table></main></body></html>`;

test('a template request on a long page: long runs shortened, counted, so the summary at the bottom is sent', () => {
  const doc = parseSnapshot(ledgerHtml(2000), new JSDOM('').window.document);
  const { html, truncated } = cleanHtml(doc, 30000);
  assert.equal(truncated, false);
  assert.ok(html.length < 30000, `${html.length} characters`);
  assert.match(html, /Balance carried forward/, 'the summary at the bottom');
  const left = [...html.matchAll(/<!-- (\d+) more (\w+) elements like these, left out -->/g)].map((m) => [m[2], Number(m[1])]);
  const kept = (tag) => (html.match(new RegExp(`<${tag}[ >]`, 'g')) || []).length;
  assert.equal(left.filter(([t]) => t === 'tr').reduce((n, [, k]) => n + k, 0) + kept('tr'), 2002, 'every row kept or counted (two not in the ledger’s body)');
  assert.equal(left.filter(([t]) => t === 'p').reduce((n, [, k]) => n + k, 0) + kept('p'), 300, 'every note kept or counted');
  const small = cleanHtml(parseSnapshot('<table><tr><td>a</td></tr></table><p>x</p>', new JSDOM('').window.document), 30000).html;
  assert.doesNotMatch(small, /left out/, 'a page that fits is sent as it is');
});

test('a template request shortens only the longest runs, only as far as it must: other lists, and what is asked for, are kept', () => {
  const parse = (html) => parseSnapshot(html, new JSDOM('').window.document);
  const rows = (n, label = (i) => `Weekly rent ${i}`) => `<table class="ledger"><tbody>${Array.from({ length: n }, (_, i) => `<tr><td>01/03/2026</td><td>${label(i)}</td><td>£${i}.00</td></tr>`).join('')}</tbody></table>`;
  // 40 like fields and a 60-row record table, each with a big ledger or years of notes after it.
  const fields = Array.from({ length: 40 }, (_, i) => `<div class="field"><span class="label">Household item ${i}</span> <span class="value">Value ${i}</span></div>`).join('\n');
  const one = cleanHtml(parse(`<!DOCTYPE html><html><body><main><h1>Case</h1><section>${fields}</section>${rows(2000)}</main></body></html>`), 120000);
  assert.equal(one.truncated, false);
  assert.ok(one.html.length <= 120000 && one.html.length > 100000, `as much of the ledger as fits: ${one.html.length}`);
  assert.equal(Array.from({ length: 40 }, (_, i) => one.html.includes(`Household item ${i}<`)).filter(Boolean).length, 40);
  const rec = `<table class="fields"><tbody>${Array.from({ length: 60 }, (_, i) => `<tr><th scope="row">Label ${i}</th><td>v${i}</td></tr>`).join('')}</tbody></table>`;
  const notes = Array.from({ length: 3000 }, (_, i) => `<p>Note ${i} some text about the case history here.</p>`).join('');
  const two = cleanHtml(parse(`<!DOCTYPE html><html><body><main>${rec}${notes}</main></body></html>`), 120000);
  assert.equal(two.truncated, false);
  assert.equal(Array.from({ length: 60 }, (_, i) => two.html.includes(`Label ${i}<`)).filter(Boolean).length, 60);
  // A row with what is asked for stays, wherever it is in the run.
  const asked = cleanHtml(parse(`<!DOCTYPE html><html><body><main>${rows(2000, (i) => (i === 1000 ? 'Arrears at year end' : `Weekly rent ${i}`))}</main></body></html>`), 20000, { keep: ['Arrears at year end'] });
  assert.equal(asked.truncated, false);
  assert.match(asked.html, /Arrears at year end/);
  assert.doesNotMatch(cleanHtml(parse(`<!DOCTYPE html><html><body><main>${rows(2000, (i) => (i === 1000 ? 'Arrears at year end' : `Weekly rent ${i}`))}</main></body></html>`), 20000).html, /Arrears at year end/);
  // The cells of a row are never shortened, so a wide table keeps its columns.
  const wide = `<table><tbody>${Array.from({ length: 300 }, (_, r) => `<tr>${Array.from({ length: 40 }, (_, c) => `<td>r${r}c${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const w = cleanHtml(parse(`<!DOCTYPE html><html><body>${wide}</body></html>`), 30000);
  for (const tr of w.html.match(/<tr>.*?<\/tr>/g)) assert.equal((tr.match(/<td>/g) || []).length, 40);
  // A page with no runs to shorten is cut as before, and says so.
  const prose = cleanHtml(parse(`<!DOCTYPE html><html><body><main>${Array.from({ length: 400 }, (_, i) => `<${['p', 'div', 'section'][i % 3]}>Part ${i} ${'words '.repeat(40)}</${['p', 'div', 'section'][i % 3]}>`).join('')}</main></body></html>`), 20000);
  assert.equal(prose.truncated, true);
  assert.equal(prose.html.length, 20000);
});

test('a template request on a page of 1,500 lists, each with what is asked for: shortened in seconds, not minutes', () => {
  // 120 s before the cuts were counted rather than the page measured after each; HEAD's plain cut took 1.6 s here.
  const many = `<!DOCTYPE html><html><body>${Array.from({ length: 1500 }, (_, k) => `<section><h2>S${k}</h2><ul>${Array.from({ length: 30 }, (_, i) => `<li>Item ${i} of list ${k} with some words</li>`).join('')}</ul></section>`).join('')}</body></html>`;
  for (const keep of [[], ['Item 3 of']]) {
    const t = performance.now();
    const r = cleanHtml(parseSnapshot(many, new JSDOM('').window.document), 120000, { keep });
    const ms = performance.now() - t;
    assert.ok(ms < 15000, `${Math.round(ms)} ms`);
    assert.ok(r.html.length <= 120000);
    assert.equal(r.truncated, false);
    assert.match(r.html, /Item 3 of list 1499 /, 'the last list is there');
  }
});

test('a fill whose page redraws its table on each box: every item finds its cell in the table as it is now', async () => {
  const dom = new JSDOM('<!DOCTYPE html><html><body><form><table><thead><tr><th>Name</th><th>Amount</th></tr></thead><tbody></tbody></table></form></body></html>', { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' });
  const d = dom.window.document;
  const vals = [['Rent', ''], ['Council tax', ''], ['Water', '']];
  const draw = () => { d.querySelector('tbody').innerHTML = vals.map(([n, v], i) => `<tr><td>${n}</td><td><input name="a${i}" value="${v}"></td></tr>`).join(''); };
  draw();
  d.addEventListener('input', (e) => { vals[Number(e.target.name.slice(1))][1] = e.target.value; draw(); });
  const a = agentOnDom(dom);
  const items = [0, 1, 2].map((i) => ({ target: `page.locator('tbody tr').nth(${i}).cell({ column: 'Amount' }).locator('input')`, value: String(100 + i) }));
  const r = await a.ask({ type: 'powerloader:fill', plan: { schema: 'powerloader-profile/2', items } });
  assert.deepEqual(r.failed, []);
  assert.deepEqual(vals.map(([, v]) => v), ['100', '101', '102']);
});

test('like siblings: HTML ones of a class repeat; SVG ones never count as one kind', async () => {
  const html = '<!DOCTYPE html><html><body><main><div><span class="v">£1.00</span><span class="v">£2.00</span><span class="v">£3.00</span></div><div><span class="w">£7.00</span><svg class="v"></svg><svg class="x"></svg><svg class="y"></svg></div></main></body></html>';
  const a = agentOnDom(new JSDOM(html, { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' }));
  const r = await a.ask({ type: 'powerloader:pickStart' });
  const by = Object.fromEntries((r.candidates || r).map((c) => [c.value, c.repeat]));
  assert.deepEqual([by['£1.00'], by['£7.00']], [true, false]);
});

test('cell() and labelled values on a 2,000-row table: each table laid out once, not once a row', async () => {
  const { ask } = agentOnDom(new JSDOM(ledgerHtml(2000), { url: 'http://localhost:8787/demo/scale/ledger.html', runScripts: 'outside-only' }));
  let t = performance.now();
  const profile = { schema: 'powerloader-profile/2', id: 'p', name: 'ledger', match: ['*'], fields: { balance: "page.valueFor('Balance carried forward')", rows: ["page.locator('table.ledger tbody tr')", { date: "row.cell({ column: 'Date' })", balance: "row.cell({ column: 'Balance' })" }] } };
  const out = await ask({ type: 'powerloader:extract', profile });
  const extracted = performance.now() - t;
  assert.equal(out.data.balance, '£538.52');
  assert.equal(out.data.rows.length, 2000);
  assert.deepEqual(out.data.rows[1999], { date: '12/03/2026', balance: '£6996.50' });
  assert.ok(extracted < 20000, `extract took ${Math.round(extracted)} ms`);
  t = performance.now();
  const labelled = await ask({ type: 'powerloader:labelledValues' });
  assert.ok(labelled.length >= 6000);
  assert.ok(performance.now() - t < 3000, `labelled values took ${Math.round(performance.now() - t)} ms`);
});

// unionCover as it was: each finding against every one before it. The new one must give the same.
function unionCoverBefore(text, findings) {
  const TRIM = /[\s,.;:()"'“”‘’]/;
  const rank = (f) => f.score + (f.by === 'you' ? 1 : 0);
  const out = [];
  for (const f of [...findings].sort((a, b) => rank(b) - rank(a) || (b.end - b.start) - (a.end - a.start))) {
    let pieces = [[f.start, f.end]];
    for (const r of out) pieces = pieces.flatMap(([a, b]) => (b <= r.start || a >= r.end ? [[a, b]] : [[a, Math.min(b, r.start)], [Math.max(a, r.end), b]].filter(([x, y]) => y > x)));
    for (let [a, b] of pieces) {
      while (a < b && TRIM.test(text[a])) a++;
      while (b > a && TRIM.test(text[b - 1])) b--;
      if (b > a && /[\p{L}\p{N}]/u.test(text.slice(a, b))) out.push({ ...f, start: a, end: b, text: text.slice(a, b) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

test('unionCover gives what it gave before, and thousands of findings in a moment', () => {
  const rng = makeRng(7);
  const text = Array.from({ length: 3000 }, () => rng.pick(['Maria', 'Kowalska', '12/03/1980', 'NS1 4AB', 'rent', 'paid', ',', '(', 'and'])).join(' ');
  for (let run = 0; run < 30; run++) {
    const findings = Array.from({ length: 60 }, () => {
      const start = rng.int(0, text.length - 2);
      return { start, end: Math.min(text.length, start + rng.int(1, 40)), category: rng.pick(['person_name', 'date', 'postcode']), score: rng.pick([0.5, 0.9, 0.99]), by: rng.pick(['case', 'pattern', 'model', 'you']) };
    });
    assert.deepEqual(unionCover(text, findings).map(({ cut, ...f }) => f), unionCoverBefore(text, findings), `run ${run}`);
  }
  const many = Array.from({ length: 8000 }, (_, i) => ({ start: i * 9, end: i * 9 + 5 + (i % 7), category: 'date', score: 0.9, by: 'pattern' }));
  const t = performance.now();
  unionCover(text, many);
  assert.ok(performance.now() - t < 2000, `${Math.round(performance.now() - t)} ms`);
});

test('a value is still found when the page writes it with letters that fold to its own (ſ, the Kelvin sign)', () => {
  const known = [{ category: 'last_name', text: 'Kowalska' }, { category: 'reference', text: 'Mass rent' }, { category: 'reference', text: 'not on the page' }];
  const found = detect('Tenant: Kowalska. Note: Maſs rent due.', { known, patterns: [] });
  assert.deepEqual(found.map((f) => f.text), ['Kowalska', 'Maſs rent']);
});

test('cell() on a table in a component’s shadow root changed within one task: read as it is now, not as it was laid out', () => {
  const L = globalThis.PowerLoaderLocators;
  const T1 = '<table><thead><tr><th>Name</th><th>Amount</th></tr><tr><th>Weekly</th><th>Monthly</th></tr></thead><tbody><tr><td rowspan="2">Ann</td><td>10</td></tr><tr><td>20</td></tr><tr><td>Bob</td><td>30</td></tr></tbody></table>';
  for (const shadow of [false, true]) {
    const doc = new JSDOM(shadow ? '<div id=h></div>' : T1).window.document;
    let at = doc;
    if (shadow) { at = doc.getElementById('h').attachShadow({ mode: 'open' }); at.innerHTML = T1; }
    // The Name cell of the second body row, marked as cell() finds it; all in one task, with no microtask between.
    const name = () => { at.querySelectorAll('[data-pl-cell]').forEach((e) => e.removeAttribute('data-pl-cell')); L.markCell([at.querySelectorAll('tbody tr')[1]], 'Name', false, 1); return [...at.querySelectorAll('[data-pl-cell]')].map((e) => e.textContent).join(); };
    const seen = [name()];
    at.querySelector('td[rowspan]').setAttribute('rowspan', '1');
    seen.push(name());
    const tb = at.querySelector('tbody');
    tb.insertBefore(doc.createElement('tr'), tb.firstChild).innerHTML = '<td rowspan="3">Zed</td><td>5</td>';
    seen.push(name());
    assert.deepEqual(seen, ['Ann', '20', 'Zed'], shadow ? 'in a shadow root' : 'in the page');
  }
});
