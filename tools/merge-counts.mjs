#!/usr/bin/env node
// Add up visit counts files (powerloader-counts/1, lib/counts.js) of one procedure, from any number of caseworkers,
// and report the most walked routes, steps and systems. Anything counted fewer than lib/counts.js MIN_COUNT times is
// left out of the total, as it is of each file. Keep the total, not the files: who sent a file is known, and counts
// per person are workload data (docs/handover/2026-12-14-email-subjects.md, "Visit counts").
//   node tools/merge-counts.mjs counts-a.json counts-b.json … [--procedure procedure.json] [--out total.json]
// --procedure: the procedure file, for each step's words and system (the totals per system come from it).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mergeCounts } from '../extension/lib/counts.js';

/** The report for a total (mergeCounts()) and, if given, its procedure: lines of text. */
export function countsReport(total, procedure = null, { top = 10 } = {}) {
  const steps = new Map();
  const walk = (list) => { for (const s of list || []) { steps.set(s.id, s); for (const a of s.answers || []) walk(a.steps); } };
  walk(procedure?.steps);
  const words = (id) => { const s = steps.get(id); return s ? `${id} (${String(s.text || '').slice(0, 60)})` : id; };
  const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
  const lines = [
    `${total.procedure.name || total.procedure.id}: ${total.cases} finished cases from ${total.files} files, ${total.months.join(', ') || 'no month'}. Counts under ${total.minimum} left out.`,
    '', 'Routes taken most:',
    ...Object.entries(total.routes).sort((a, b) => b[1] - a[1]).slice(0, top).map(([r, n]) => `  ${n}  ${r || '(no decision met)'}`),
    '', 'Steps reached most (done by hand):',
    ...Object.entries(total.steps).sort((a, b) => b[1].reached - a[1].reached).slice(0, top).map(([id, c]) => `  ${c.reached}  ${words(id)}  by hand ${pct(c.byHand || 0, c.reached)}`),
    '', 'Steps done by hand most (where automation would help most):',
    ...Object.entries(total.steps).filter(([, c]) => c.byHand).sort((a, b) => b[1].byHand - a[1].byHand).slice(0, top).map(([id, c]) => `  ${c.byHand}  ${words(id)}`),
  ];
  if (procedure) {
    const systems = new Map((procedure.systems || []).map((x) => [x.id, x.name]));
    const by = {};
    for (const [id, c] of Object.entries(total.steps)) { const sys = steps.get(id)?.system; if (sys) { by[sys] ||= { reached: 0, byHand: 0 }; by[sys].reached += c.reached; by[sys].byHand += c.byHand || 0; } }
    lines.push('', 'Systems, by steps reached on them:', ...Object.entries(by).sort((a, b) => b[1].reached - a[1].reached).map(([id, c]) => `  ${c.reached}  ${systems.get(id) || id}  by hand ${pct(c.byHand, c.reached)}`));
  }
  return lines;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(`--${name}`); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
  const procFile = opt('procedure');
  const out = opt('out');
  if (!args.length) { console.error('Usage: node tools/merge-counts.mjs counts.json … [--procedure procedure.json] [--out total.json]'); process.exit(2); }
  try {
    const total = mergeCounts(args.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))));
    const procedure = procFile ? JSON.parse(fs.readFileSync(procFile, 'utf8')) : null;
    if (procedure && procedure.id !== total.procedure.id) throw new Error(`${procFile} is procedure ${procedure.id}, but the counts are for ${total.procedure.id}`);
    console.log(countsReport(total, procedure).join('\n'));
    if (out) { fs.writeFileSync(out, `${JSON.stringify(total, null, 2)}\n`); console.error(`Total saved as ${out}`); }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
