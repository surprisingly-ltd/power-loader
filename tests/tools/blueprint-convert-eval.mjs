// Opt-in, not in CI: how well the conversion skill (.claude/skills/blueprint-convert/SKILL.md) converts the
// fictional procedures under fixtures/blueprints/procedures/, compared with their reviewed blueprints step by step
// and value by value (docs/plans/blueprints.md, *Converting procedures*, *Evals*).
//   node tests/tools/blueprint-convert-eval.mjs [--only <name>] [--out <folder>]
//       converts each procedure with the model you have set up (tests/tools/eval-model.mjs), following the skill,
//       and writes what it made to --out (or a temporary folder)
//   node tests/tools/blueprint-convert-eval.mjs --from <folder> [--only <name>]
//       scores blueprints already converted (<name>.json, for example by running the skill in a coding agent),
//       and calls no model
// compareBlueprints() is pure and tested in tests/js/blueprint-skill.test.js.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flattenSteps, kindOf, readBlueprint } from '../../extension/lib/blueprints.js';
import { complete, evalEnv, evalModel } from './eval-model.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const PROCEDURES = path.join(root, 'fixtures/blueprints/procedures');

// ------------------------------------------------------------------ comparing

const words = (s) => new Set(String(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}£]+/u).filter(Boolean));
/** How alike two texts are, 0 to 1: shared words over all words (Dice). */
export function similarity(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.size && !y.size) return 1;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return (2 * shared) / (x.size + y.size);
}
const squash = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const SAME_STEP = 0.5; // texts less alike than this are never the same step

// The pairs of two lists, in order, with the greatest total likeness (each pair at least `min`).
function align(a, b, like, min) {
  const n = a.length;
  const m = b.length;
  const best = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  const sim = a.map((x) => b.map((y) => like(x, y)));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], sim[i][j] >= min ? sim[i][j] + best[i + 1][j + 1] : -1);
    }
  }
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (sim[i][j] >= min && best[i][j] === sim[i][j] + best[i + 1][j + 1]) { pairs.push([i, j]); i++; j++; }
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return pairs;
}

// What a step does with values: [[key, valueId]], sorted.
const uses = (step) => {
  const out = [];
  if (Array.isArray(step.reads)) for (const v of step.reads) out.push(['reads', v]);
  if (Array.isArray(step.fills)) for (const v of step.fills) out.push(['fills', v]);
  if (typeof step.notes === 'string') out.push(['notes', step.notes]);
  if (step.check && typeof step.check.value === 'string') out.push(['check', step.check.value]);
  return out;
};
const constant = (step) => (step.check ? ['below', 'above', 'equals'].filter((k) => k in step.check).map((k) => `${k} ${step.check[k]}`).join() : '');

/**
 * Compare a converted blueprint (`got`, valid) with the reviewed one (`want`). Steps are matched in reading order by
 * the likeness of their text; values by id, then by name, then by where matched steps use them; systems by id,
 * then by name. For each reviewed step: whether it was found, and its kind, place (the decisions and answers it
 * is under), system, values and check constant; for each reviewed value: whether it was found, with the same id
 * and type. Returns { steps, values, extraSteps, extraValues, totals }.
 */
export function compareBlueprints(got, want) {
  const g = flattenSteps(got);
  const w = flattenSteps(want);
  const stepOf = new Map(); // want step id → got step id
  for (const [i, j] of align(w, g, (a, b) => similarity(a.step.text, b.step.text), SAME_STEP)) stepOf.set(w[i].step.id, g[j].step.id);
  const gotStep = new Map(g.map((x) => [x.step.id, x]));

  // Values: want id → got id.
  const gv = got.values || [];
  const wv = want.values || [];
  const valueOf = new Map();
  const taken = new Set();
  const pair = (wid, gid) => { valueOf.set(wid, gid); taken.add(gid); };
  for (const v of wv) if (gv.some((x) => x.id === v.id)) pair(v.id, v.id);
  for (const v of wv) {
    if (valueOf.has(v.id)) continue;
    const x = gv.find((y) => !taken.has(y.id) && squash(y.name) === squash(v.name));
    if (x) pair(v.id, x.id);
  }
  for (const { step } of w) {
    const other = gotStep.get(stepOf.get(step.id))?.step;
    if (!other) continue;
    for (const key of ['reads', 'fills', 'notes', 'check']) {
      const left = uses(step).filter(([k, v]) => k === key && !valueOf.has(v));
      const right = uses(other).filter(([k, v]) => k === key && !taken.has(v));
      if (left.length === 1 && right.length === 1) pair(left[0][1], right[0][1]);
    }
  }
  const systemOf = new Map();
  for (const s of want.systems || []) {
    const x = (got.systems || []).find((y) => y.id === s.id) || (got.systems || []).find((y) => squash(y.name) === squash(s.name));
    if (x) systemOf.set(s.id, x.id);
  }

  const steps = w.map(({ step, path: p }) => {
    const gid = stepOf.get(step.id);
    if (!gid) return { want: step.id, got: null, text: step.text };
    const { step: o, path: q } = gotStep.get(gid);
    const place = p.length === q.length && p.every((x, i) => stepOf.get(x.step) === q[i].step && (squash(x.answer) === squash(q[i].answer) || similarity(x.answer, q[i].answer) >= SAME_STEP));
    const mine = uses(step).map(([k, v]) => `${k} ${valueOf.get(v) ?? `(${v})`}`).sort();
    const theirs = uses(o).map(([k, v]) => `${k} ${v}`).sort();
    return {
      want: step.id,
      got: gid,
      text: step.text,
      kind: kindOf(o) === kindOf(step) ? true : `${o.kind}, not ${step.kind}`,
      place,
      system: (step.system === undefined ? undefined : systemOf.get(step.system) ?? null) === o.system ? true : `${o.system ?? 'none'}, not ${step.system ?? 'none'}`,
      values: mine.join() === theirs.join() ? true : `${theirs.join(', ') || 'none'}; wanted ${mine.join(', ') || 'none'}`,
      check: constant(step) === constant(o) ? true : `${constant(o) || 'none'}; wanted ${constant(step) || 'none'}`,
    };
  });
  const matched = new Set(stepOf.values());
  const extraSteps = g.filter((x) => !matched.has(x.step.id)).map((x) => ({ got: x.step.id, kind: x.step.kind, text: x.step.text }));
  const values = wv.map((v) => {
    const gid = valueOf.get(v.id);
    const o = gv.find((x) => x.id === gid);
    return { want: v.id, got: gid ?? null, name: v.name, sameId: gid === v.id, type: o ? (o.type ?? null) === (v.type ?? null) : false };
  });
  const extraValues = gv.filter((x) => !taken.has(x.id)).map((x) => ({ got: x.id, name: x.name }));
  const found = steps.filter((s) => s.got);
  const count = (k) => found.filter((s) => s[k] === true).length;
  return {
    steps, values, extraSteps, extraValues,
    totals: {
      steps: steps.length, found: found.length, kind: count('kind'), place: count('place'), system: count('system'), values: count('values'), check: count('check'),
      extraSteps: extraSteps.length,
      valueCount: values.length, valuesFound: values.filter((v) => v.got).length, sameId: values.filter((v) => v.sameId).length, type: values.filter((v) => v.type).length,
      extraValues: extraValues.length,
    },
  };
}

/** The comparison as lines of text: a summary, then each difference. */
export function report(name, r) {
  const t = r.totals;
  const lines = [
    `${name}: steps ${t.found}/${t.steps} found, kind ${t.kind}, place ${t.place}, system ${t.system}, values ${t.values}, check ${t.check}, ${t.extraSteps} extra; values ${t.valuesFound}/${t.valueCount} found, same id ${t.sameId}, type ${t.type}, ${t.extraValues} extra`,
  ];
  for (const s of r.steps) {
    if (!s.got) { lines.push(`  ${s.want} not found: ${s.text.slice(0, 70)}`); continue; }
    const wrong = ['kind', 'place', 'system', 'values', 'check'].filter((k) => s[k] !== true).map((k) => `${k}: ${s[k] === false ? 'different' : s[k]}`);
    if (wrong.length) lines.push(`  ${s.want} (as ${s.got}) ${wrong.join('; ')}`);
  }
  for (const s of r.extraSteps) lines.push(`  extra step ${s.got} (${s.kind}): ${s.text.slice(0, 70)}`);
  for (const v of r.values) {
    if (!v.got) lines.push(`  value ${v.want} ("${v.name}") not found`);
    else if (!v.sameId || !v.type) lines.push(`  value ${v.want} as ${v.got}${v.type ? '' : ', different type'}`);
  }
  for (const v of r.extraValues) lines.push(`  extra value ${v.got} ("${v.name}")`);
  return lines;
}

// ------------------------------------------------------------------ running

/** The procedures: [{ name, source, reviewed }], each source file beside its reviewed <name>.json. */
export async function procedures(dir = PROCEDURES) {
  const files = (await fs.readdir(dir)).sort();
  return files.filter((f) => !f.endsWith('.json') && !f.endsWith('.report.md') && files.includes(`${path.parse(f).name}.json`))
    .map((f) => ({ name: path.parse(f).name, source: path.join(dir, f), reviewed: path.join(dir, `${path.parse(f).name}.json`) }));
}

const fence = (text, lang) => new RegExp(`\`\`\`${lang}\\s*\\n([\\s\\S]*?)\\n\`\`\``).exec(text)?.[1] ?? null;

// The skill, run by a model with no tools: it answers with the file and the report, and is shown the checker's
// output (step 8) until there are no errors, at most twice.
async function convert(m, env, skill, fields, proc) {
  const system = `${skill}\n\n---\nYou are running this skill without tools. Convert the procedure you are given. Answer with the blueprint as one \`\`\`json block, then the conversion report as one \`\`\`markdown block. For step 8, you will be shown the checker's output; answer again with both blocks, fixed. There is no previous blueprint.`;
  const messages = [{ role: 'user', content: `The procedure, from ${path.basename(proc.source)}:\n\n${await fs.readFile(proc.source, 'utf8')}\n\nThe library's fields.json:\n\n${fields}` }];
  const usage = { input: 0, output: 0, requests: 0 };
  let last = { doc: null, errors: ['No answer'], warnings: [], text: '', reportText: '' };
  for (let round = 0; round < 3; round++) {
    const answer = await complete(m, env, { system, messages });
    usage.input += answer.usage.input;
    usage.output += answer.usage.output;
    usage.requests++;
    const json = fence(answer.text, 'json');
    last = json === null ? { doc: null, errors: ['The answer has no ```json block'], warnings: [] } : readBlueprint(json);
    last.text = json ?? '';
    last.reportText = fence(answer.text, 'markdown') ?? '';
    if (!last.errors.length) break;
    messages.push({ role: 'assistant', content: answer.text }, { role: 'user', content: `node tools/check-blueprints.mjs printed:\n${[...last.errors.map((e) => `  error: ${e}`), ...last.warnings.map((w) => `  warning: ${w}`)].join('\n')}` });
  }
  return { ...last, usage };
}

/** The command line: --only, --out and --from, each with a value after it. Returns { only, out, from } or { problem }. */
export function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = { '--only': 'only', '--out': 'out', '--from': 'from' }[argv[i]];
    if (!name) return { problem: `Unknown argument ${JSON.stringify(argv[i])}` };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { problem: `${argv[i]} needs a value` };
    if (name in opts) return { problem: `${argv[i]} is given twice` };
    opts[name] = value;
  }
  if (opts.from && opts.out) return { problem: '--out is for converting; --from only scores' };
  return opts;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.problem) { console.error(`${args.problem}. Usage: node tests/tools/blueprint-convert-eval.mjs [--only <name>] [--out <folder> | --from <folder>]`); return 2; }
  const { only, from } = args;
  const list = (await procedures()).filter((p) => !only || p.name === only);
  if (!list.length) { console.error(`No procedure ${only ? `called ${only} ` : ''}in ${path.relative(root, PROCEDURES)}`); return 2; }
  let m;
  let env;
  let out;
  if (from) console.log(`Scoring the blueprints in ${from}; no model is called.`);
  else {
    env = evalEnv();
    m = evalModel(env);
    if (m.problem) { console.log(`Not run: ${m.problem}`); return 0; }
    out = args.out || await fs.mkdtemp(path.join(os.tmpdir(), 'blueprint-convert-'));
    await fs.mkdir(out, { recursive: true });
    console.log(`Converting with ${m.provider}, model ${m.model}; writing to ${out}`);
  }
  const skill = from ? '' : await fs.readFile(path.join(root, '.claude/skills/blueprint-convert/SKILL.md'), 'utf8');
  const fields = from ? '' : await fs.readFile(path.join(root, 'demo/library/fields.json'), 'utf8');
  const sum = { steps: 0, found: 0, kind: 0, place: 0, system: 0, values: 0, check: 0, valueCount: 0, valuesFound: 0, sameId: 0, type: 0 };
  const used = { input: 0, output: 0, requests: 0 };
  let failed = 0;
  for (const proc of list) {
    const want = JSON.parse(await fs.readFile(proc.reviewed, 'utf8'));
    let got;
    if (from) {
      const text = await fs.readFile(path.join(from, `${proc.name}.json`), 'utf8').catch(() => null);
      got = text === null ? { doc: null, errors: [`No ${proc.name}.json`], warnings: [] } : readBlueprint(text);
    } else {
      got = await convert(m, env, skill, fields, proc);
      for (const k of Object.keys(used)) used[k] += got.usage[k];
      if (got.text) await fs.writeFile(path.join(out, `${proc.name}.json`), `${got.text}\n`);
      if (got.reportText) await fs.writeFile(path.join(out, `${proc.name}.report.md`), `${got.reportText}\n`);
    }
    if (got.errors.length) {
      failed++;
      console.log(`${proc.name}: not a valid blueprint\n${got.errors.map((e) => `  error: ${e}`).join('\n')}`);
      sum.steps += flattenSteps(want).length;
      sum.valueCount += (want.values || []).length;
      continue;
    }
    const r = compareBlueprints(got.doc, want);
    for (const k of Object.keys(sum)) sum[k] += r.totals[k];
    console.log(report(proc.name, r).join('\n'));
    for (const w of got.warnings) console.log(`  warning: ${w}`);
  }
  console.log(`All: steps ${sum.found}/${sum.steps} found, ${sum.kind} the right kind, ${sum.place} in the right place, ${sum.system} on the right system, ${sum.values} with the right values, ${sum.check} with the right check constant; values ${sum.valuesFound}/${sum.valueCount} found, ${sum.sameId} with the same id, ${sum.type} with the same type; ${failed} not valid`);
  if (!from) console.log(`${m.provider} ${m.model}: ${used.requests} requests, ${used.input} tokens in, ${used.output} out`);
  return 0;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
