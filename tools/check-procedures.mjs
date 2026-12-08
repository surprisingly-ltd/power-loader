// Checks procedure files (docs/plans/procedures.md, *Validation*) as Power Loader reads them: the file's size,
// JSON, then validateProcedure(). Give files or folders (every .json under a folder). Prints each file's errors
// and warnings, and exits 1 on any error, 2 when there is nothing to check.
//   node tools/check-procedures.mjs <files or folders>
import fs from 'node:fs/promises';
import path from 'node:path';
import { readProcedure } from '../extension/lib/procedures.js';

async function filesIn(p) {
  const stat = await fs.stat(p);
  if (!stat.isDirectory()) return [p];
  const out = [];
  for (const e of (await fs.readdir(p, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(p, e.name);
    if (e.isDirectory()) out.push(...await filesIn(full));
    else if (e.name.endsWith('.json')) out.push(full);
  }
  return out;
}

const args = process.argv.slice(2);
if (!args.length) { console.error('Usage: node tools/check-procedures.mjs <files or folders>'); process.exit(2) }
const files = [];
for (const a of args) {
  try { files.push(...await filesIn(a)); } catch { console.error(`${a}: not found`); process.exit(2) }
}
if (!files.length) { console.error(`No .json files in ${args.join(', ')}`); process.exit(2) }
let failed = 0;
for (const f of files) {
  const { errors, warnings } = readProcedure(await fs.readFile(f, 'utf8'));
  if (errors.length) failed++;
  console.log(`${f}: ${errors.length ? `${errors.length} error${errors.length === 1 ? '' : 's'}` : 'ok'}${warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : ''}`);
  for (const e of errors) console.log(`  error: ${e}`);
  for (const w of warnings) console.log(`  warning: ${w}`);
}
if (failed) { console.error(`${failed} of ${files.length} procedure${files.length === 1 ? '' : 's'} with errors`); process.exit(1) }
console.log(`${files.length} procedure${files.length === 1 ? '' : 's'}, no errors`);
