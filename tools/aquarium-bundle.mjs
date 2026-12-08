// aquarium (vendor/aquarium, a git subtree: the owner's own agent harness) bundled into one ESM file for the
// extension, with its pi dependencies and the Anthropic SDK. tools/vendor.mjs writes it to
// extension/vendor/aquarium.js; tools/check-vendor.mjs rebuilds it and compares. Nothing in aquarium or its
// dependencies is patched. Two defines let esbuild drop code a browser never runs, so the bundle has no eval,
// no Function constructor and no import() of a computed address (Manifest V3 forbids them; web-ext lint flags
// them):
//   - `process` is undefined, as it is in an extension page: pi-ai's Node-only import() of node:fs, node:os
//     and node:path (env-api-keys.js), which sits behind a `typeof process` test, goes.
//   - `globalThis.Function` is undefined: typebox's validator compiler (system/environment/evaluate.mjs) tries
//     `new globalThis.Function(...)` and, when that throws, validates without compiling, which is what the
//     extension's content security policy makes it do anyway.
// aquarium's js sandbox (SES, its worker) is reachable only from its `./worker` entry, so it isn't bundled.
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
export const AQUARIUM = path.join(root, 'vendor/aquarium');
export const AQUARIUM_FILE = 'aquarium.js';

export const AQUARIUM_OPTIONS = Object.freeze({
  absWorkingDir: root,
  entryPoints: ['vendor/aquarium/src/index.ts'],
  bundle: true, format: 'esm', platform: 'browser', target: 'firefox140',
  minify: true, legalComments: 'eof', metafile: true, logLevel: 'warning',
  define: { process: 'undefined', 'globalThis.Function': 'undefined' },
});

/** The bundle as bytes, with esbuild's metafile. Fails if aquarium's own dependencies aren't installed. */
export async function bundleAquarium() {
  if (!(await fs.stat(path.join(AQUARIUM, 'node_modules')).catch(() => null))) {
    throw new Error('vendor/aquarium/node_modules is missing: run pnpm install --frozen-lockfile (its postinstall installs aquarium’s dependencies)');
  }
  const result = await build({ ...AQUARIUM_OPTIONS, outfile: path.join(root, 'extension/vendor', AQUARIUM_FILE), write: false });
  const [file] = result.outputFiles;
  const output = Object.values(result.metafile.outputs)[0];
  const problems = forbiddenCode(file.text, output.imports);
  if (problems.length) throw new Error(`The aquarium bundle has code Manifest V3 forbids: ${problems.join('; ')}`);
  return { bytes: file.contents, metafile: result.metafile };
}

/**
 * An early warning, at build time, of code in a bundle that Manifest V3 and AMO forbid: eval (direct or
 * indirect), the Function constructor (however it is reached), string-first setTimeout and setInterval, and any
 * import left in the output (a remote module, or import() of an address worked out at run time). `imports` is
 * esbuild's list of the output's remaining imports. It reads minified text, so it can't see everything; what
 * enforces the rule is the extension's content security policy at run time and web-ext lint in CI. A member
 * call such as `b.Function(` (typebox's code builder) or a quoted `import(` in a message isn't counted.
 */
export function forbiddenCode(text, imports = []) {
  const found = [];
  const count = (re) => [...text.matchAll(re)].length;
  const G = '(?:globalThis|window|self)\\s*\\.\\s*';
  const checks = [
    ['eval()', new RegExp(`(?<![\\w$.])eval\\s*\\(|\\(\\s*0\\s*,\\s*eval\\s*\\)|${G}eval\\b|\\[\\s*["'\`]eval["'\`]\\s*\\]`, 'g')],
    ['Function constructor', new RegExp(`\\bnew\\s*\\(?\\s*(?:${G})?Function\\s*\\)?\\s*\\(|(?<![\\w$.])(?:${G})?Function\\s*\\(|Reflect\\s*\\.\\s*construct\\s*\\(\\s*(?:${G})?Function\\b|Function\\s*\\.\\s*prototype\\s*\\.\\s*constructor\\b|\\[\\s*["'\`]Function["'\`]\\s*\\]\\s*\\(`, 'g')],
    ['string-first setTimeout/setInterval', new RegExp(`(?<![\\w$.])(?:${G})?set(?:Timeout|Interval)\\s*\\(\\s*["'\`]`, 'g')],
    ['import()', /(?<![\w$.'"`])import\s*\(/g],
  ];
  for (const [what, re] of checks) {
    const n = count(re);
    if (n) found.push(`${n} ${what}`);
  }
  for (const i of imports) found.push(`import of ${i.path}`);
  return found;
}

/**
 * A bundle's inputs as BUNDLE.json records them, the same on any machine: a file in an npm package as
 * <package>@<version>/<path in the package> (not pnpm's store folder, whose name carries peer hashes), and any
 * other file by its path from the repository root.
 */
export function inputNames(metafile) {
  return Object.keys(metafile.inputs).map((input) => {
    const m = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\/(.*)$/.exec(input);
    if (!m) return input;
    const { version } = JSON.parse(readFileSync(path.join(root, m[1], 'package.json'), 'utf8'));
    return `${m[2]}@${version}/${m[3]}`;
  }).sort();
}

/** The npm packages in a bundle, from its metafile: [{ name, root }], each package's folder once. */
export function bundledPackages(metafile) {
  const roots = new Map();
  for (const input of Object.keys(metafile.inputs)) {
    const m = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(input);
    if (m) roots.set(m[1], m[2]);
  }
  return [...roots].map(([dir, name]) => ({ name, root: path.join(root, dir) })).sort((a, b) => a.name.localeCompare(b.name) || a.root.localeCompare(b.root));
}
