// The conversion skill (docs/plans/procedures.md, *Converting procedures*): its kinds table matches KINDS, every
// example in it passes validateProcedure(), the commands and files it names exist; the fictional procedures and
// demo procedures it was used on; and the conversion eval's comparison (tests/tools/procedure-convert-eval.mjs)
// and model settings (tests/tools/eval-model.mjs), which run no model here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KINDS, readProcedure, validateProcedure } from '../../extension/lib/procedures.js';
import { compareProcedures, parseArgs, listSources, report, similarity } from '../tools/procedure-convert-eval.mjs';
import { complete, evalModel, offline } from '../tools/eval-model.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const skill = readFileSync(`${root}.claude/skills/procedure-convert/SKILL.md`, 'utf8');
const blocks = (lang) => [...skill.matchAll(/^( *)```(\w+)\n([\s\S]*?)^\1```$/gm)].filter((m) => m[2] === lang).map((m) => m[3].replace(new RegExp(`^${m[1]}`, 'gm'), ''));
const clone = (x) => structuredClone(x);
const fixture = (sub, f) => JSON.parse(readFileSync(`${root}fixtures/procedures/${sub}/${f}`, 'utf8'));

// ------------------------------------------------------------------ the skill

test('the skill’s kinds table is KINDS: every kind in order, with its label, its own keys and its line', () => {
  const section = skill.split('## The kinds')[1].split('\n## ')[0];
  const rows = section.split('\n').filter((l) => l.startsWith('| `') && !l.startsWith('| `kind`')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  assert.deepEqual(rows.map((r) => r[0]), Object.keys(KINDS).map((k) => `\`${k}\``));
  for (const [cell, label, keys, what] of rows) {
    const kind = cell.slice(1, -1);
    assert.equal(label, KINDS[kind].label, kind);
    assert.deepEqual(keys === 'none' ? [] : keys.split(', ').map((k) => k.slice(1, -1)), Object.keys(KINDS[kind].keys), kind);
    assert.equal(`${kind}: ${what}`, KINDS[kind].prompt, kind);
  }
});

test('every json example in the skill passes validateProcedure() with no warnings', () => {
  const examples = blocks('json');
  assert.ok(examples.length >= 1);
  for (const e of examples) assert.deepEqual(validateProcedure(JSON.parse(e)), { errors: [], warnings: [] });
});

test('the skill says where a library keeps each source’s procedures, and how library.json names the source', async () => {
  const { validateManifest } = await import('../../extension/lib/library-sync.js');
  assert.match(skill, /`procedures\/<source>\/<id>\.json`/);
  const sources = JSON.parse(`{${/`("sources": \{[^`]*\})`/.exec(skill)[1]}}`).sources;
  const manifest = JSON.parse(readFileSync(`${root}demo/library/library.json`, 'utf8'));
  assert.deepEqual(validateManifest({ ...manifest, sources }), [], 'the example is a valid manifest’s sources');
});

test('the commands the skill gives exist: node scripts as files, pnpm scripts in package.json', () => {
  const scripts = JSON.parse(readFileSync(`${root}package.json`, 'utf8')).scripts;
  const lines = blocks('sh').flatMap((b) => b.split('\n')).map((l) => l.trim()).filter(Boolean);
  assert.ok(lines.length >= 3);
  for (const line of lines) {
    const [cmd, arg] = line.split(/\s+/);
    if (cmd === 'node') assert.ok(existsSync(`${root}${arg}`), line);
    else if (cmd === 'pnpm') assert.ok(Object.hasOwn(scripts, arg), line);
    else assert.fail(`not a node or pnpm command: ${line}`);
  }
  // And every file of this repository it names.
  for (const [, p] of skill.matchAll(/`((?:extension|tools|tests|fixtures|docs|\.claude)\/[^`\s]*)`/g)) assert.ok(existsSync(`${root}${p}`), p);
});

// ------------------------------------------------------------------ the converted procedures

test('the three fictional procedures, in HTML, Markdown and plain text, each beside its reviewed procedure and report', async () => {
  const list = await listSources();
  assert.deepEqual(list.map((p) => p.source.split('.').pop()).sort(), ['html', 'md', 'txt']);
  for (const p of list) {
    const { doc, errors } = readProcedure(readFileSync(p.reviewed, 'utf8'));
    assert.deepEqual(errors, [], p.name);
    assert.equal(doc.id, p.name);
    assert.ok(existsSync(p.reviewed.replace(/\.json$/, '.report.md')), p.name);
  }
});

test('the demo procedures are valid, each with its report kept out of the library, and use the same system ids for the same systems', () => {
  // The procedures are in the demo library; their reports and the rough procedure stay under fixtures/.
  const dir = `${root}demo/library/procedures/northshire-handbook/`;
  const reports = `${root}fixtures/procedures/demo/`;
  const files = readdirSync(dir).sort();
  assert.deepEqual(files, ['arrears-chase.json', 'arrears-recovery.json', 'change-of-circumstances.json', 'council-tax-support.json', 'hardship-fund.json', 'housing-costs-check.json', 'rent-support-review.json', 'tenancy-records-check.json', 'tenancy-support-award.json', 'tenancy-sustainment.json']);
  assert.deepEqual(readdirSync(reports).sort(), ['arrears-chase.report.md', 'arrears-recovery.report.md', 'change-of-circumstances.report.md', 'change-of-circumstances.txt', 'council-tax-support.report.md', 'hardship-fund.report.md', 'housing-costs-check.report.md', 'rent-support-review.report.md', 'tenancy-records-check.report.md', 'tenancy-support-award.report.md', 'tenancy-sustainment.report.md', 'tenancy-sustainment.txt']);
  const docs = files.map((f) => {
    const { doc, errors, warnings } = readProcedure(readFileSync(dir + f, 'utf8'));
    // Tenancy sustainment is messy on purpose, and its report says why each warning stands (tests/js/messy-procedure.test.js).
    assert.deepEqual({ errors, warnings: f === 'tenancy-sustainment.json' ? [] : warnings }, { errors: [], warnings: [] }, f);
    assert.ok(existsSync(reports + f.replace(/\.json$/, '.report.md')), f);
    return doc;
  });
  const ids = (d) => d.systems.map((s) => s.id);
  // The landlord portal is one system in each that uses it, by one id (Tenancy records check uses only Tenancy Records).
  // The housing costs check is about the other systems' addresses, and has no landlord portal; the tenancy support
  // award uses only the Tenancy Support Log.
  assert.ok(docs.filter((d) => !['tenancy-records-check', 'housing-costs-check', 'tenancy-support-award'].includes(d.id)).every((d) => ids(d).includes('harbourHomes')), 'the landlord portal is one system in each');
  const portals = docs.flatMap((d) => d.systems.filter((s) => /Harbour Homes/.test(s.name)));
  assert.ok(portals.length >= 4 && portals.every((s) => s.id === 'harbourHomes'), 'the landlord portal has one id');
  // Tenancy records check uses only Tenancy Records, and the tenancy support award only the Tenancy Support Log.
  assert.ok(docs.filter((d) => !['tenancy-records-check', 'tenancy-support-award'].includes(d.id)).every((d) => ids(d).includes('cm')), 'Case Manager is one system in each');
});

// ------------------------------------------------------------------ the eval's comparison

const want = fixture('sources', 'tenancy-ending.json');

test('similarity: shared words over all words, ignoring case and punctuation', () => {
  assert.equal(similarity('Read the rent.', 'read the RENT'), 1);
  assert.equal(similarity('a b', 'c d'), 0);
  assert.equal(similarity('a b c d', 'a b'), 2 * 2 / 6);
});

test('a procedure compared with itself is right everywhere', () => {
  const r = compareProcedures(want, want);
  const t = r.totals;
  assert.deepEqual([t.found, t.kind, t.place, t.system, t.values, t.check, t.extraSteps], [16, 16, 16, 16, 16, 16, 0]);
  assert.deepEqual([t.valueCount, t.valuesFound, t.sameId, t.type, t.extraValues], [5, 5, 5, 5, 0]);
  assert.deepEqual(report('x', r).length, 1, 'only the summary line');
});

test('different ids for the same steps, values and systems are matched by text, name and use', () => {
  const got = clone(want);
  const rename = (steps) => steps.forEach((s) => { s.id = `x${s.id}`; for (const a of s.answers || []) rename(a.steps); });
  rename(got.steps);
  got.systems.forEach((s) => { s.id = `${s.id}2`; });
  const walk = (steps, fn) => steps.forEach((s) => { fn(s); for (const a of s.answers || []) walk(a.steps, fn); });
  walk(got.steps, (s) => { if (s.system) s.system = `${s.system}2`; });
  got.values[0].id = 'endDate'; // same name: matched by name
  got.values[1].id = 'owed'; got.values[1].name = 'Amount owed'; // matched by where steps use it
  walk(got.steps, (s) => {
    for (const k of ['reads', 'fills']) if (s[k]) s[k] = s[k].map((v) => ({ tenancyEndDate: 'endDate', arrears: 'owed' }[v] || v));
  });
  const r = compareProcedures(got, want);
  assert.equal(r.totals.found, 16);
  assert.equal(r.totals.place, 16, 'decisions matched, so places are');
  assert.equal(r.totals.system, 16);
  assert.equal(r.totals.values, 16);
  assert.deepEqual(r.values.slice(0, 2).map((v) => [v.want, v.got, v.sameId]), [['tenancyEndDate', 'endDate', false], ['arrears', 'owed', false]]);
  assert.equal(r.totals.sameId, 3);
});

test('each kind of difference is found and reported', () => {
  const got = clone(want);
  const at = (id) => got.steps.findIndex((s) => s.id === id);
  got.steps[at('s5')].kind = 'other'; // a check → other
  got.steps[at('s4')].reads = ['arrears']; // reads less
  got.steps[at('s2')].system = 'cm'; // on the wrong system
  got.steps[at('s11')].answers[0].answer = 'Over 500'; // s11's Yes: s12 is now under a different answer
  got.steps.splice(at('s14'), 1); // s14 is gone
  got.steps.push({ id: 's99', kind: 'other', text: 'Ring the client to say goodbye' });
  got.values[2].type = 'number'; // monthlyRent
  got.values.push({ id: 'extra', name: 'Something else' });
  const r = compareProcedures(got, want);
  const step = (id) => r.steps.find((s) => s.want === id);
  assert.equal(step('s5').kind, 'other, not check');
  assert.match(step('s4').values, /^reads arrears; wanted /);
  assert.equal(step('s2').system, 'cm, not harbourHomes');
  assert.equal(step('s12').place, false);
  assert.equal(step('s14').got, null);
  assert.deepEqual(r.extraSteps.map((s) => s.got), ['s99']);
  assert.equal(r.values.find((v) => v.want === 'monthlyRent').type, false);
  assert.deepEqual(r.extraValues.map((v) => v.got), ['extra']);
  assert.deepEqual([r.totals.found, r.totals.kind, r.totals.place, r.totals.system, r.totals.values], [15, 14, 14, 14, 14]);
  const lines = report('tenancy-ending', r).join('\n');
  for (const s of ['s5 (as s5) kind: other, not check', 's14 not found', 'extra step s99', 'value monthlyRent as monthlyRent, different type', 'extra value extra']) assert.ok(lines.includes(s), s);
});

test('a step inserted mid-list is extra, and the steps around it still match', () => {
  const got = clone(want);
  got.steps.splice(4, 0, { id: 'new', kind: 'other', text: 'Make a cup of tea before you read the figures' });
  const r = compareProcedures(got, want);
  assert.deepEqual(r.extraSteps.map((s) => s.got), ['new']);
  assert.deepEqual([r.totals.found, r.totals.kind, r.totals.place, r.totals.values], [16, 16, 16, 16]);
  assert.equal(r.steps.find((s) => s.want === 's5').got, 's5');
});

test('two steps merged into one, or swapped, match one of the two', () => {
  const merged = clone(want);
  const i = merged.steps.findIndex((s) => s.id === 's14');
  merged.steps.splice(i, 2, { id: 's14', kind: 'other', text: `${merged.steps[i].text} ${merged.steps[i + 1].text}` });
  let r = compareProcedures(merged, want);
  assert.equal(r.totals.found, 15);
  assert.equal(r.steps.filter((s) => ['s14', 's15'].includes(s.want) && s.got).length, 1);
  assert.equal(r.extraSteps.length, 0);

  const swapped = clone(want);
  const j = swapped.steps.findIndex((s) => s.id === 's6');
  [swapped.steps[j], swapped.steps[j + 1]] = [swapped.steps[j + 1], swapped.steps[j]]; // s6 (ring the client) and s7 (the new address)
  r = compareProcedures(swapped, want);
  assert.equal(r.totals.found, 15, 'matching keeps reading order, so one of the two is out of place');
  assert.equal(r.extraSteps.length, 1);
});

test('a check’s constant is compared, and a step’s values by what it does with them', () => {
  const dhp = fixture('sources', 'discretionary-housing-payment.json');
  const got = clone(dhp);
  const s10 = got.steps.find((s) => s.id === 's10');
  s10.check = { value: 'amountRequested', below: 2500 };
  const r = compareProcedures(got, dhp);
  assert.equal(r.steps.find((s) => s.want === 's10').check, 'below 2500; wanted below 2000');
  assert.equal(r.totals.check, r.totals.found - 1);
});

test('the eval scores procedures in a folder without calling a model', () => {
  const out = execFileSync(process.execPath, ['tests/tools/procedure-convert-eval.mjs', '--from', 'fixtures/procedures/sources'], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, EVAL_OFFLINE: '1' } });
  assert.match(out, /no model is called/);
  assert.match(out, /All: steps 54\/54 found, 54 the right kind, 54 in the right place, 54 on the right system, 54 with the right values, 54 with the right check constant; values 28\/28 found, 28 with the same id, 28 with the same type; 0 not valid/);
});

test('the eval refuses arguments it doesn’t know, and options without a value', () => {
  assert.deepEqual(parseArgs(['--from', 'x', '--only', 'y']), { from: 'x', only: 'y' });
  assert.deepEqual(parseArgs([]), {});
  assert.match(parseArgs(['--from']).problem, /--from needs a value/);
  assert.match(parseArgs(['--from', '--only', 'y']).problem, /--from needs a value/);
  assert.match(parseArgs(['--from=x']).problem, /Unknown argument "--from=x"/);
  assert.match(parseArgs(['--fast']).problem, /Unknown argument/);
  assert.match(parseArgs(['--only', 'a', '--only', 'b']).problem, /given twice/);
  assert.match(parseArgs(['--from', 'x', '--out', 'y']).problem, /--from only scores/);
  for (const args of [['--from'], ['--from=fixtures/procedures/sources'], ['--from', 'fixtures/procedures/sources', 'extra']]) {
    const r = spawnSync(process.execPath, ['tests/tools/procedure-convert-eval.mjs', ...args], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, EVAL_OFFLINE: '1' } });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /Usage:/);
  }
});

// ------------------------------------------------------------------ the eval's model

test('the eval model is the provider the developer set up, and a key is never part of what is returned', () => {
  const key = 'made-up-key-0000';
  assert.deepEqual(evalModel({ ANTHROPIC_API_KEY: key }), { provider: 'anthropic', api: 'anthropic-messages', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5', keyName: 'ANTHROPIC_API_KEY' });
  assert.equal(evalModel({ ANTHROPIC_API_KEY: key, EVAL_MODEL: 'claude-opus-5-5' }).model, 'claude-opus-5-5');
  assert.match(evalModel({ OPENAI_API_KEY: key }).problem, /EVAL_MODEL is needed for openai/);
  assert.deepEqual(evalModel({ OPENROUTER_API_KEY: key, EVAL_MODEL: 'm' }), { provider: 'openrouter', api: 'openai-completions', baseUrl: 'https://openrouter.ai/api/v1', model: 'm', keyName: 'OPENROUTER_API_KEY' });
  assert.match(evalModel({}).problem, /^No eval model is set up/);
  assert.match(evalModel({ ANTHROPIC_API_KEY: key, OPENAI_API_KEY: key }).problem, /Keys for anthropic and openai are set/);
  assert.equal(evalModel({ ANTHROPIC_API_KEY: key, OPENAI_API_KEY: key, EVAL_PROVIDER: 'anthropic' }).provider, 'anthropic');
  assert.match(evalModel({ EVAL_PROVIDER: 'anthropic' }).problem, /ANTHROPIC_API_KEY isn't set/);
  assert.match(evalModel({ EVAL_PROVIDER: 'other' }).problem, /isn't one of/);
  const custom = { EVAL_PROVIDER: 'custom', EVAL_API_KEY: key, EVAL_MODEL: 'm', EVAL_API: 'anthropic-messages', EVAL_BASE_URL: 'https://gateway.example/' };
  assert.deepEqual(evalModel(custom), { provider: 'custom', api: 'anthropic-messages', baseUrl: 'https://gateway.example', model: 'm', keyName: 'EVAL_API_KEY' });
  assert.match(evalModel({ ...custom, EVAL_API: 'x' }).problem, /EVAL_API must be/);
  assert.match(evalModel({ ...custom, EVAL_BASE_URL: '' }).problem, /EVAL_BASE_URL/);
  for (const env of [{ ANTHROPIC_API_KEY: key }, custom, { OPENAI_API_KEY: key }]) assert.ok(!JSON.stringify(evalModel(env)).includes(key));
});

test('EVAL_OFFLINE set to anything but 0: no model whatever keys are set, and no request', async (t) => {
  for (const v of ['1', 'true', 'yes']) {
    const env = { EVAL_OFFLINE: v, ANTHROPIC_API_KEY: 'made-up-key-0000' };
    assert.ok(offline(env), v);
    assert.match(evalModel(env).problem, /EVAL_OFFLINE is set/);
  }
  for (const v of [undefined, '', '0']) assert.equal(offline({ EVAL_OFFLINE: v }), false, String(v));
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  const m = evalModel({ ANTHROPIC_API_KEY: 'made-up-key-0000' });
  await assert.rejects(complete(m, { EVAL_OFFLINE: 'yes', ANTHROPIC_API_KEY: 'made-up-key-0000' }, { system: 's', messages: [] }), /EVAL_OFFLINE is set/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a key that isn’t printable ASCII without spaces is refused, without showing it', () => {
  for (const key of ['made up', 'made-up\n', 'måde-up']) {
    const r = evalModel({ ANTHROPIC_API_KEY: key });
    assert.match(r.problem, /ANTHROPIC_API_KEY has characters a key can't have/);
    assert.ok(!r.problem.includes(key.trim()), JSON.stringify(key));
  }
});

test('a custom EVAL_BASE_URL is https, or http only for localhost and 127.0.0.1', () => {
  const custom = { EVAL_PROVIDER: 'custom', EVAL_API_KEY: 'k', EVAL_MODEL: 'm', EVAL_API: 'openai-completions' };
  for (const url of ['https://gateway.example/v1', 'http://localhost:8080/v1', 'http://127.0.0.1', 'http://localhost']) assert.equal(evalModel({ ...custom, EVAL_BASE_URL: url }).problem, undefined, url);
  for (const url of ['http://gateway.example/v1', 'http://localhost.example.com', 'ftp://x', 'gateway.example']) assert.match(evalModel({ ...custom, EVAL_BASE_URL: url }).problem, /EVAL_BASE_URL must be the https address/, url);
});

test('an error from a request never carries the key', async (t) => {
  const key = 'made-up-key-0000';
  const m = evalModel({ ANTHROPIC_API_KEY: key });
  const env = { ANTHROPIC_API_KEY: key };
  t.mock.method(globalThis, 'fetch', async () => { throw new Error(`connect failed for ${key} (${key})`); });
  await assert.rejects(complete(m, env, { system: 's', messages: [] }), (e) => e.message === 'connect failed for [key] ([key])');
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: { message: `bad key ${key}` } }), { status: 401 }));
  await assert.rejects(complete(m, env, { system: 's', messages: [] }), (e) => e.message === 'anthropic answered 401: bad key [key]');
});
