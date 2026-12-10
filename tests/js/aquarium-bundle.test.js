// The aquarium bundle (tools/aquarium-bundle.mjs, written by pnpm vendor): what counts as code Manifest V3
// forbids, and the packaged bundle running a turn through each api with code generation from strings disallowed,
// as the extension's content security policy does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bundledPackages, forbiddenCode, inputNames } from '../../tools/aquarium-bundle.mjs';
import { limit } from '../tools/test-time.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const packaged = `${root}extension/vendor/aquarium.js`;

test('forbidden code: eval, the Function constructor, import() and imports left in the output', () => {
  assert.deepEqual(forbiddenCode('var a=1;function f(){return a}'), []);
  assert.deepEqual(forbiddenCode('x=eval("1")'), ['1 eval()']);
  assert.deepEqual(forbiddenCode('x=new Function("a","return a")'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode('x=new globalThis.Function(...e)'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode('x=new(self.Function)(e)'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode('x=Function("return this")()'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode('x=import(u)'), ['1 import()']);
  assert.deepEqual(forbiddenCode('x=1', [{ path: 'https://cdn.example/x.js', kind: 'import-statement' }]), ['import of https://cdn.example/x.js']);
  assert.deepEqual(forbiddenCode('x=Function(s)'), ['1 Function constructor'], 'bare Function(), whatever the argument');
  assert.deepEqual(forbiddenCode('x=globalThis.Function(s)'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode('x=Reflect.construct(Function,["return 1"])'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode('x=Function.prototype.constructor("return 1")'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode('x=o["Function"](s)'), ['1 Function constructor']);
  assert.deepEqual(forbiddenCode("x=g[ 'Function' ] (s)"), ['1 Function constructor']);
  // An enum member named Function, as typebox's are compiled (and with a quoted key), isn't a call.
  assert.deepEqual(forbiddenCode('e[e.Function=5]="Function";e[e["Function"]=5]="Function";k={["Function"]:"Function"};o["Function"]'), []);
  for (const indirect of ['(0,eval)(s)', 'globalThis.eval(s)', 'window.eval(s)', 'self.eval(s)', 'g["eval"](s)', "g['eval'](s)"]) {
    assert.deepEqual(forbiddenCode(`x=${indirect}`), ['1 eval()'], indirect);
  }
  for (const timer of ['setTimeout("go()",1)', "setInterval('go()',1)", 'window.setTimeout(`go()`,1)']) {
    assert.deepEqual(forbiddenCode(timer), ['1 string-first setTimeout/setInterval'], timer);
  }
  // Not code that runs: a member called Function or eval, a check that something is a function, a function-first
  // timer, a word that starts with eval, and a message.
  assert.deepEqual(forbiddenCode('b.Function(["context"],s);u.IsFunction(t);r.eval(x);setTimeout(f,1);evaluate(x);window.evaluate;m="set `globalThis.File` to `import(\'node:buffer\').File`"'), []);
});

test('bundled packages: each folder once, two versions of one package both listed', () => {
  const inputs = Object.fromEntries([
    'vendor/aquarium/src/index.ts',
    'vendor/aquarium/node_modules/.pnpm/typebox@1.3.27/node_modules/typebox/build/a.mjs',
    'vendor/aquarium/node_modules/.pnpm/typebox@1.3.27/node_modules/typebox/build/b.mjs',
    'vendor/aquarium/node_modules/.pnpm/x@1.0.0/node_modules/@scope/dep/index.js',
    'vendor/aquarium/node_modules/.pnpm/x@1.0.0/node_modules/@scope/dep/node_modules/typebox/index.js',
  ].map((k) => [k, {}]));
  const found = bundledPackages({ inputs }).map((p) => [p.name, p.root.replace(root, '')]);
  assert.deepEqual(found, [
    ['@scope/dep', 'vendor/aquarium/node_modules/.pnpm/x@1.0.0/node_modules/@scope/dep'],
    ['typebox', 'vendor/aquarium/node_modules/.pnpm/typebox@1.3.27/node_modules/typebox'],
    ['typebox', 'vendor/aquarium/node_modules/.pnpm/x@1.0.0/node_modules/@scope/dep/node_modules/typebox'],
  ]);
});

test('input names: an npm file by its package, version and path (whatever pnpm’s folder), any other by its path', { skip: !fs.existsSync(`${root}vendor/aquarium/node_modules/.pnpm/typebox@1.3.27`) && 'run pnpm install first' }, () => {
  const sdk = fs.readdirSync(`${root}vendor/aquarium/node_modules/.pnpm`).find((d) => d.startsWith('@anthropic-ai+sdk@'));
  const { version } = JSON.parse(fs.readFileSync(`${root}vendor/aquarium/node_modules/.pnpm/${sdk}/node_modules/@anthropic-ai/sdk/package.json`, 'utf8'));
  const inputs = Object.fromEntries([
    'vendor/aquarium/src/index.ts',
    'vendor/aquarium/node_modules/.pnpm/typebox@1.3.27/node_modules/typebox/build/compile/index.mjs',
    `vendor/aquarium/node_modules/.pnpm/${sdk}/node_modules/@anthropic-ai/sdk/core/api-promise.mjs`,
  ].map((k) => [k, {}]));
  assert.deepEqual(inputNames({ inputs }), [
    `@anthropic-ai/sdk@${version}/core/api-promise.mjs`,
    'typebox@1.3.27/build/compile/index.mjs',
    'vendor/aquarium/src/index.ts',
  ], 'sorted');
});

test('the packaged bundle has none, and runs a turn through each api without code generation, through the host’s fetch', { skip: !fs.existsSync(packaged) && 'run pnpm vendor first' }, () => {
  assert.deepEqual(forbiddenCode(fs.readFileSync(packaged, 'utf8')), []);
  const lines = execFileSync(process.execPath, ['--disallow-code-generation-from-strings', `${root}tests/tools/aquarium-smoke.mjs`, packaged], { encoding: 'utf8', timeout: limit(60000) })
    .trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.api), ['openai-completions', 'anthropic-messages']);
  for (const run of lines) {
    assert.equal(run.urls.length, 3, run.api);
    assert.match(run.urls[0], run.api === 'anthropic-messages' ? /^https:\/\/ai\.example\.test\/v1\/messages\?beta=true$/ : /^https:\/\/ai\.example\.test\/v1\/chat\/completions$/, 'the address Settings checks (apiEndpoint), through the fetch option');
    assert.deepEqual(run.results, [5], 'the tool ran once, with the corrected arguments');
    assert.match(run.told[1], /Validation failed for tool \\"add\\"/, 'arguments of the wrong type are refused, without a compiled validator');
    assert.match(run.told[2], /\b5\b/);
    assert.ok(run.events.includes('done') && !run.events.some((e) => e.startsWith('error')), run.events.join(', '));
  }
});
