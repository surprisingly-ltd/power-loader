// A synthetic graph procedure (powerloader-procedure/3) of a given shape, so tests and drives meet the sizes a large
// process has (docs/plans/graph-procedures.md, "Synthetic procedures of the right shape"). Made from a seed, so the
// same arguments always make the same procedure. Nothing in it is real: made-up systems, values and words.
//   node tools/build-graph-fixture.mjs --shape large|wide|tiny [--seed 1] [--out file.json]
// Shapes: large (about 900 steps, 140 decisions of 2 to 6 answers, 70 steps that routes join at, a few answers that
// go back, about 100 KB of text), wide (about 700 steps, 300 decisions, 150 joins), tiny (a dozen steps).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SHAPES = {
  large: { steps: 900, decisions: 140, joins: 70, backs: 4, words: 16 },
  wide: { steps: 700, decisions: 300, joins: 150, backs: 6, words: 10 },
  tiny: { steps: 12, decisions: 2, joins: 2, backs: 1, words: 6 },
};

// A small seeded random number generator (mulberry32): the same seed, the same procedure.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['check', 'the', 'record', 'against', 'notes', 'form', 'case', 'history', 'and', 'confirm', 'details', 'with', 'team', 'before', 'next', 'review', 'evidence', 'letter', 'period', 'entry', 'update', 'status', 'field', 'reason', 'outcome', 'any', 'open', 'items', 'on', 'screen'];
const ANSWERS = ['Yes', 'No', 'Not known', 'Partly', 'Referred', 'Other route'];

/**
 * The procedure for a shape ({ steps, decisions, joins, backs, words }, or a SHAPES name) and a seed. Its counts are
 * close to the shape's, not exact: buildGraphFixture's `shape` on the result says what it has.
 */
export function buildGraphFixture(shape = 'large', seed = 1) {
  const want = typeof shape === 'string' ? SHAPES[shape] : shape;
  if (!want) throw new Error(`No shape ${shape}: one of ${Object.keys(SHAPES).join(', ')}`);
  const r = rng(seed);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const text = (lead) => `${lead} ${Array.from({ length: want.words }, () => pick(WORDS)).join(' ')}.`;
  const systems = Array.from({ length: 8 }, (_, i) => ({ id: `sys${i + 1}`, name: `System ${i + 1}` }));
  const values = Array.from({ length: 40 }, (_, i) => ({ id: `value${i + 1}`, name: `Value ${i + 1}`, type: i % 5 === 0 ? 'money' : i % 7 === 0 ? 'date' : 'text' }));
  let n = 0;
  const id = () => `t${++n}`;
  // A step that isn't a decision, of a kind a large process has: mostly visits and reads.
  const plain = () => {
    const roll = r();
    const sid = id();
    if (roll < 0.35) return { id: sid, kind: 'visit', system: pick(systems).id, text: text('Open') };
    if (roll < 0.6) return { id: sid, kind: 'read', system: pick(systems).id, text: text('Read'), reads: [pick(values).id] };
    if (roll < 0.7) return { id: sid, kind: 'fill', system: pick(systems).id, text: text('Record'), fills: [pick(values).id] };
    if (roll < 0.76) return { id: sid, kind: 'email', text: text('Write to'), email: { to: 'the team', subject: `Case update ${sid}` } };
    if (roll < 0.78) return { id: sid, kind: 'wait', text: text('Wait for'), days: 1 + Math.floor(r() * 28) };
    return { id: sid, kind: 'other', text: text('Note') };
  };
  // Top-level steps, then decisions placed among them: an answer has up to two steps of its own, then goes on to a
  // later top-level step (a join) or falls through to the step after the decision.
  // An answer has a step of its own now and then (OWN of them): about 4 answers to a decision, so the top level holds
  // the rest of the steps, decisions among them.
  const OWN = 0.15;
  const top = Math.max(want.decisions + 3, want.steps - Math.round(want.decisions * 4 * OWN));
  const slots = Array.from({ length: top }, () => 'plain');
  // Decisions spread out, never first or last (each has a step to fall through to, and one before it to go back to).
  const free = Array.from({ length: top - 3 }, (_, i) => i + 2);
  for (let k = 0; k < want.decisions && free.length; k++) slots[free.splice(Math.floor(r() * free.length), 1)[0]] = 'decide';
  const steps = slots.map((kind) => (kind === 'decide' ? { id: id(), kind: 'decide', text: text('Decide whether to'), answers: [] } : plain()));
  steps.at(-1).end = true;
  const later = (i) => steps[Math.min(steps.length - 1, i + 2 + Math.floor(r() * 12))].id;
  const joins = new Set();
  let backs = 0;
  steps.forEach((s, i) => {
    if (s.kind !== 'decide') return;
    const count = 2 + Math.floor(r() * 5);
    for (let a = 0; a < count; a++) {
      const answer = { answer: ANSWERS[a] };
      if (r() < OWN) answer.steps = [plain()];
      // A few answers go back to the nearest step before the decision that isn't one.
      const before = steps.slice(0, i).findLast((x) => x.kind !== 'decide');
      if (backs < want.backs && a === count - 1 && before && r() < 0.5) { answer.back = before.id; backs++; } else if (joins.size < want.joins && r() < 0.35) {
        answer.next = later(i);
        joins.add(answer.next);
      }
      s.answers.push(answer);
    }
  });
  const doc = {
    schema: 'powerloader-procedure/3', id: `synthetic-${typeof shape === 'string' ? shape : 'graph'}-${seed}`, name: `Synthetic ${typeof shape === 'string' ? shape : 'graph'} procedure ${seed}`,
    summary: 'A made-up procedure of the shape of a large process, for tests: nothing in it is real', systems, values, steps,
  };
  const count = (list) => list.reduce((t, s) => t + 1 + (s.answers || []).reduce((u, a) => u + count(a.steps || []), 0), 0);
  return { doc, shape: { steps: count(steps), decisions: steps.filter((s) => s.kind === 'decide').length, joins: joins.size, backs, bytes: JSON.stringify(doc).length } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
  const { doc, shape } = buildGraphFixture(arg('shape', 'large'), Number(arg('seed', 1)));
  const out = arg('out', null);
  const json = `${JSON.stringify(doc, null, 2)}\n`;
  if (out) { fs.writeFileSync(out, json); console.error(`${out}: ${JSON.stringify(shape)}`); } else process.stdout.write(json);
}
