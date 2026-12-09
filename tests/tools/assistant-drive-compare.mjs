// Two sets of assistant driver runs compared (pnpm drive:assistant … --runs n --out <dir>): each metric's median and
// range, before and after, and the change in the median, per procedure, as Markdown.
//
//   node tests/tools/assistant-drive-compare.mjs <before dir> <after dir>
//
// Each dir holds <procedure>.metrics.json files, directly or in its run-1/, run-2/… folders.
import fs from 'node:fs';
import path from 'node:path';
import { compare } from './assistant-drive/metrics.mjs';

/** Every <procedure>.metrics.json in dir and the folders below it. */
export function readRuns(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.metrics.json')) out.push(JSON.parse(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(dir);
  return out;
}

const [before, after] = process.argv.slice(2);
if (!before || !after) { console.error('node tests/tools/assistant-drive-compare.mjs <before dir> <after dir>'); process.exit(2); }
const b = readRuns(before);
const a = readRuns(after);
if (!b.length || !a.length) { console.error(`No metrics found in ${!b.length ? before : after}`); process.exit(2); }
console.log(compare(b, a));
