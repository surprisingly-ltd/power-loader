#!/usr/bin/env node
// Add up visit counts files (powerloader-counts/1, lib/counts.js): caseworkers' files, and a total made before, and
// report the most walked routes, steps and systems of each procedure. Anything counted fewer than lib/counts.js
// MIN_COUNT times is left out of the total, as it is of each file. A file already in the total (its id is listed
// there) is refused, so no case is counted twice. Keep the total, not the files: who sent a file is known, and counts
// per person are workload data (docs/plans/graph-procedures.md, "Visit counts").
//   node tools/merge-counts.mjs total.json new-a.json new-b.json … [--procedure p.json …] [--out total.json]
// --procedure (any number): procedure files, for each step's words and system (the totals per system come from them).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mergeCounts } from '../extension/lib/counts.js';

/** The report for one procedure of a total (mergeCounts()) and, if given, the procedure: lines of text. */
export function countsReport(id, counts, procedure = null, { top = 10, minimum = 5 } = {}) {
  const steps = new Map();
  const walk = (list) => { for (const s of list || []) { steps.set(s.id, s); for (const a of s.answers || []) walk(a.steps); } };
  walk(procedure?.steps);
  const words = (sid) => { const s = steps.get(sid); return s ? `${sid} (${String(s.text || '').slice(0, 60)})` : sid; };
  const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
  const lines = [
    `${counts.name || id}: ${counts.cases} finished cases, ${counts.months.join(', ') || 'no month'}. Counts under ${minimum} left out.`,
    '', 'Routes taken most:',
    ...Object.entries(counts.routes).sort((a, b) => b[1] - a[1]).slice(0, top).map(([r, n]) => `  ${n}  ${r || '(no decision met)'}`),
    '', 'Steps reached most:',
    ...Object.entries(counts.steps).sort((a, b) => b[1].reached - a[1].reached).slice(0, top).map(([sid, c]) => `  ${c.reached}  ${words(sid)}  by hand ${pct(c.byHand || 0, c.reached)}`),
    '', 'Steps done by hand most (where automation would help most):',
    ...Object.entries(counts.steps).filter(([, c]) => c.byHand).sort((a, b) => b[1].byHand - a[1].byHand).slice(0, top).map(([sid, c]) => `  ${c.byHand}  ${words(sid)}`),
  ];
  if (procedure) {
    const systems = new Map((procedure.systems || []).map((x) => [x.id, x.name]));
    const by = {};
    for (const [sid, c] of Object.entries(counts.steps)) { const sys = steps.get(sid)?.system; if (sys) { by[sys] ||= { reached: 0, byHand: 0 }; by[sys].reached += c.reached; by[sys].byHand += c.byHand || 0; } }
    lines.push('', 'Systems, by steps reached on them:', ...Object.entries(by).sort((a, b) => b[1].reached - a[1].reached).map(([sys, c]) => `  ${c.reached}  ${systems.get(sys) || sys}  by hand ${pct(c.byHand, c.reached)}`));
  }
  return lines;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  const take = (name) => { const out = []; for (let i = args.indexOf(`--${name}`); i >= 0; i = args.indexOf(`--${name}`)) out.push(...args.splice(i, 2).slice(1)); return out; };
  const procFiles = take('procedure');
  const [out] = take('out');
  if (!args.length) { console.error('Usage: node tools/merge-counts.mjs counts.json … [--procedure procedure.json …] [--out total.json]'); process.exit(2); }
  try {
    const total = mergeCounts(args.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))));
    const procedures = new Map(procFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).map((p) => [p.id, p]));
    console.log(`${total.ids.length} files added up.`);
    for (const [id, counts] of Object.entries(total.procedures)) console.log(['', ...countsReport(id, counts, procedures.get(id) || null, { minimum: total.minimum })].join('\n'));
    if (out) { fs.writeFileSync(out, `${JSON.stringify(total, null, 2)}\n`); console.error(`Total saved as ${out}: keep it, and delete the files added to it`); }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
