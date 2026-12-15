// Writes fixtures/procedures/drafts/<file>: the flow and notes draftFromProcedure() gives for each valid fixture,
// with the inputs the file names (tests/js/procedure-draft.test.js compares them). Run after a change to drafting,
// then review the diff: each file is what a person checked a draft against.
//   node tools/build-procedure-drafts.mjs           write every draft
//   node tools/build-procedure-drafts.mjs --check   fail if any is out of date
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import '../extension/lib/extract.js';
import '../extension/lib/locators.js';
import { draftFromProcedure } from '../extension/lib/procedures.js';

const root = new URL('../', import.meta.url);
const dir = new URL('fixtures/procedures/drafts/', root);
const readJson = (u) => JSON.parse(fs.readFileSync(u, 'utf8'));
const inputsOf = (input = {}) => ({ ...(input.fields ? { fields: readJson(new URL(input.fields, root)).fields } : {}), ...(input.systems ? { systems: input.systems } : {}) });
const about = (f) => `The flow draftFromProcedure() must give for valid/${f} with the inputs below (fields: a library fields.json; systems: this computer’s addresses). flow.procedure.doc, the copy of the procedure, is left out here and checked by the test.`;

const stale = [];
for (const f of fs.readdirSync(new URL('fixtures/procedures/valid/', root)).filter((x) => x.endsWith('.json')).sort()) {
  const at = new URL(f, dir);
  const before = (() => { try { return fs.readFileSync(at, 'utf8'); } catch { return null; } })();
  const was = before === null ? { about: about(f), input: {} } : JSON.parse(before);
  const { flow, notes } = draftFromProcedure(readJson(new URL(`fixtures/procedures/valid/${f}`, root)), inputsOf(was.input));
  delete flow.procedure.doc;
  const text = `${JSON.stringify({ about: was.about ?? about(f), input: was.input ?? {}, flow, notes }, null, 2)}\n`;
  if (before === text) continue;
  stale.push(f);
  if (!process.argv.includes('--check')) fs.writeFileSync(at, text);
}
if (process.argv.includes('--check') && stale.length) {
  process.stderr.write(`fixtures/procedures/drafts is out of date (${stale.join(', ')}): run node tools/build-procedure-drafts.mjs\n`);
  process.exitCode = 1;
} else if (!process.argv.includes('--check')) process.stdout.write(`${stale.length ? `Wrote ${stale.join(', ')}` : 'Every draft is up to date'} in ${fileURLToPath(dir)}\n`);
