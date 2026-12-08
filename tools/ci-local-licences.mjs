// The local stand-in for dependency-review in security.yml (which runs on pull requests only): every npm
// package our lockfile adds compared with the public repo's main must carry a licence on the same allow list.
// vendor/aquarium's lockfile is left out: aquarium is the owner's own software, and the only packages in it
// off the list are lightningcss's (MPL-2.0, used by its test tooling, never bundled), which security.yml lets
// through by name. Vulnerabilities are osv-scanner's job (tools/ci-local.sh runs it over both lockfiles).
//   node tools/ci-local-licences.mjs <owner/repo>      run in a checkout with node_modules installed
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repo = process.argv[2];
const workflow = fs.readFileSync('.github/workflows/security.yml', 'utf8');
const allow = new Set(workflow.match(/allow-licenses:\s*(.+)/)[1].split(',').map((s) => s.trim()));
const LOCKFILES = ['.'];

// Keys of the lockfile's packages: section, e.g. "@scope/name@1.2.3" or "name@1.2.3".
function packages(lock) {
  const out = new Set();
  const section = lock.split(/^packages:\s*$/m)[1]?.split(/^\S/m)[0] ?? '';
  for (const m of section.matchAll(/^ {2}'?([^'\s][^':]*?)'?:\s*$/gm)) out.add(m[1]);
  return out;
}

function onMain(file) {
  try {
    const b64 = execFileSync('gh', ['api', `repos/${repo}/contents/${file}`, '--jq', '.content'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return packages(Buffer.from(b64, 'base64').toString('utf8'));
  } catch (error) {
    if (/HTTP 404/.test(String(error.stderr))) return new Set();
    console.error(`Couldn't read ${repo}'s ${file} (gh auth?): ${error.message}`);
    process.exit(1);
  }
}

const licenceIn = (pkg) => (typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? pkg.licenses?.map((l) => l.type ?? l).join(' OR '));
// From node_modules (a folder named name@version, with a _peer suffix when it has peers), else, for an optional
// dependency for another platform that isn't installed here, from the npm registry, as dependency-review would.
async function licenceOf(dir, key) {
  const at = key.lastIndexOf('@');
  const name = key.slice(0, at), version = key.slice(at + 1);
  const store = path.join(dir, 'node_modules/.pnpm');
  const folder = `${name.replaceAll('/', '+')}@${version}`;
  const hit = fs.readdirSync(store).find((d) => d === folder || d.startsWith(`${folder}_`));
  if (hit) {
    try { return licenceIn(JSON.parse(fs.readFileSync(path.join(store, hit, 'node_modules', name, 'package.json'), 'utf8'))); } catch { /* not unpacked: ask the registry */ }
  }
  const response = await fetch(`https://registry.npmjs.org/${name.replaceAll('/', '%2F')}/${version}`).catch(() => null);
  return response?.ok ? licenceIn(await response.json()) : undefined;
}

// An SPDX expression passes if every AND term has an allowed option, as dependency-review reads them.
const allowed = (expr) => expr.replace(/[()]/g, ' ').split(/\s+AND\s+/i)
  .every((term) => term.split(/\s+OR\s+/i).some((id) => allow.has(id.trim())));

let failed = false;
for (const dir of LOCKFILES) {
  const file = path.posix.join(dir, 'pnpm-lock.yaml');
  const head = packages(fs.readFileSync(file, 'utf8'));
  const base = onMain(file);
  const added = [...head].filter((k) => !base.has(k)).sort();
  const bad = [];
  for (const key of added) {
    const licence = await licenceOf(dir, key);
    if (!licence || !allowed(licence)) bad.push(`${key}: ${licence ?? 'licence not found, here or on the npm registry'}`);
  }
  console.log(`${file}: ${added.length} package(s) added compared with ${repo} main`);
  for (const line of bad) console.log(`  not on the allow list: ${line}`);
  failed ||= bad.length > 0;
}
process.exit(failed ? 1 : 0);
