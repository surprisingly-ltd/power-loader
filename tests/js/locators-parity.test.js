// Parity with the old DSL: everything powerloader-profile/1 can select, /2 can too. Each /1 template and field
// is converted (lib/convert-profile.js) and both run on the same document; the data must be the same. Covers
// fixtures/dsl-cases.json (every old construct), fixtures/pages.json's templates on their pages, the fill
// fixtures, and every template under demo/library/profiles/ on the demo pages it matches (pnpm test builds them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import '../../extension/lib/json-dom.js';
import { convertProfile, convertField } from '../../extension/lib/convert-profile.js';

const E = globalThis.PowerLoaderExtract;
const L = globalThis.PowerLoaderLocators;
const root = new URL('../../', import.meta.url);
const rootDir = fileURLToPath(root);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const json = (p) => JSON.parse(read(p));
const parse = (html, url) => new JSDOM(html, { url: url || 'https://example.invalid/' }).window.document;
const v2 = (fields) => ({ schema: 'powerloader-profile/2', fields });

function both(doc, profile, url) {
  const { profile: converted, report } = convertProfile(profile);
  assert.deepEqual(report, [], 'converts without a problem');
  assert.deepEqual(E.validateProfile(converted), [], 'the converted template is valid');
  const a = E.extract(doc, profile, { baseUrl: url });
  const b = E.extract(doc, converted, { baseUrl: url, url });
  return { old: a.data, now: b.data, converted, diagnostics: b.diagnostics };
}

for (const c of json('fixtures/dsl-cases.json')) {
  test(`parity dsl: ${c.name}`, () => {
    const doc = parse(c.html, c.url);
    const r = both(doc, { schema: 'powerloader-profile/1', kind: 'extract', name: 'x', match: '*', fields: c.fields }, c.url);
    assert.deepEqual(r.now, r.old);
    assert.deepEqual(r.now, c.expected);
  });
}

for (const c of json('fixtures/pages.json')) {
  test(`parity page: ${c.name}`, () => {
    const profile = json(`extension/templates/${c.template}.json`);
    const doc = parse(read(`fixtures/${c.page}`), c.url);
    const r = both(doc, profile, c.url);
    assert.ok(E.profileApplies(r.converted, c.url, doc), 'the converted template applies');
    assert.deepEqual(r.now, r.old);
  });
}

test('parity fill: the fill fixtures resolve to the same values', () => {
  for (const c of json('fixtures/fill-pages.json')) {
    const profile = json(`extension/templates/${c.template}.json`);
    const { profile: converted, report } = convertProfile(profile);
    assert.deepEqual(report, []);
    assert.deepEqual(E.validateProfile(converted), []);
    const a = E.resolveFill(profile, c.records);
    const b = E.resolveFill(converted, c.records);
    assert.deepEqual(b.fields.map((f) => f.value), a.fields.map((f) => f.value), c.name);
    assert.deepEqual(b.lists.map((l) => l.items.map((it) => it.map((x) => x.value))), a.lists.map((l) => l.items.map((it) => it.map((x) => x.value))), c.name);
  }
  const unit = json('fixtures/fill-unit.json');
  for (const c of unit.cases) {
    const b = E.resolveFill({ schema: 'powerloader-profile/2', fields: [{ target: "page.locator('#x')", value: c.spec }] }, unit.records);
    assert.deepEqual(b.fields[0].value, c.expected, c.name);
  }
});

// ------------------------------------------------------------------ the demo library on the demo pages

const DEMO = 'http://localhost:8787/demo/';
function demoFiles(dir = join(rootDir, 'demo')) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'library' || name === 'intranet') continue;
    if (statSync(p).isDirectory()) out.push(...demoFiles(p));
    else if (/\.(html|json)$/.test(name)) out.push(p);
  }
  return out;
}

function demoUrl(file) {
  const rel = relative(join(rootDir, 'demo'), file).split('\\').join('/');
  return `${DEMO}${/\.json$/.test(rel) && rel.startsWith('messages/api/') ? rel.replace(/\.json$/, '') : rel}`;
}

function demoDoc(file, format) {
  const text = readFileSync(file, 'utf8');
  if (format === 'json') return globalThis.PowerLoaderJson.jsonToDocument(text, { documentSource: new JSDOM('').window.document }).doc;
  return parse(text, demoUrl(file));
}

function profilesIn(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...profilesIn(p));
    else if (name.endsWith('.json')) out.push(p);
  }
  return out;
}

// The demo library's templates as they were in the old DSL (fixtures/demo-profiles-v1/), each against its
// conversion and against the /2 template the demo library now has in its place.
const V1_DIR = join(rootDir, 'fixtures/demo-profiles-v1');
const demoProfiles = profilesIn(V1_DIR);
let files = [];
try {
  files = demoFiles();
} catch {
  files = [];
}

for (const path of demoProfiles) {
  const profile = JSON.parse(readFileSync(path, 'utf8'));
  const name = relative(V1_DIR, path);
  const now = JSON.parse(readFileSync(join(rootDir, 'demo/library/profiles', name), 'utf8'));
  if (profile.kind !== 'extract' && profile.kind !== 'fill') continue;
  test(`parity demo: ${name}`, () => {
    const { profile: auto, report } = convertProfile(profile);
    // Only a /1 when that uses :has(), which /2 writes with filter({ has }), is left for a person to convert:
    // the demo library's own /2 template is compared alone then.
    const expected = report.filter((r) => !(r.path === 'when' && /:has/.test(r.was)));
    assert.deepEqual(expected, []);
    assert.equal(now.schema, 'powerloader-profile/2', 'the demo library has the /2 template');
    const versions = report.length ? [now] : [auto, now];
    for (const converted of versions) assert.deepEqual(E.validateProfile(converted), [], 'valid');
    const format = profile.format || 'html';
    const pages = files.filter((f) => E.matchUrl(profile.match, demoUrl(f)) && (format === 'json') === f.endsWith('.json'));
    assert.ok(pages.length, `demo pages for ${profile.match}`);
    let compared = 0;
    for (const f of pages.slice(0, 4)) {
      const doc = demoDoc(f, format);
      const url = demoUrl(f);
      const applies = E.profileApplies(profile, url, doc);
      for (const converted of versions) assert.equal(E.profileApplies(converted, url, doc), applies, `applies on ${url}`);
      if (!applies) continue;
      compared++;
      for (const converted of versions) {
        if (profile.kind === 'extract') {
          assert.deepEqual(E.extract(doc, converted, { baseUrl: url, url }).data, E.extract(doc, profile, { baseUrl: url }).data, url);
        } else {
          // A box: the converted target finds exactly the element the CSS selector did.
          for (const { target } of converted.fields) {
            const css = Object.keys(profile.fields)[converted.fields.findIndex((x) => x.target === target)];
            assert.deepEqual(E.locate(doc, target, { profile: converted }), [...doc.querySelectorAll(css)], `${css} on ${url}`);
          }
        }
      }
    }
    assert.ok(compared, `the template applied on a demo page for ${profile.match}`);
  });
}

test('parity: each old construct converts to the /2 form documented in locators.md', () => {
  const cases = [
    ['#a', "page.locator('#a').first()"],
    ['label(Born)', "page.valueFor('Born').first()"],
    ['#two label(Born) .d | date', "page.locator('#two').first().valueFor('Born').first().locator('.d').first() | date"],
    ['label("Phone (home)")', "page.valueFor('Phone (home)').first()"],
    ['a.e @href | remove:mailto:', "page.locator('a.e').first().getAttribute('href') | remove:mailto:"],
    ['@href', "page.getAttribute('href')"],
    ['#s @value', "page.locator('#s').first().getAttribute('value')"],
    ['.', 'page'],
    ['=GB', '=GB'],
    ["label(Bob's)", "page.valueFor('Bob\\'s').first()"],
  ];
  for (const [old, now] of cases) {
    assert.deepEqual(convertField(old), { expr: now }, old);
    assert.ok(L.parse(now).ast || now.startsWith('='), now);
  }
  assert.deepEqual(convertField(['li', '.']), { expr: ["page.locator('li')", 'row'] });
  assert.deepEqual(convertField(['a.l @href']), { expr: ["page.locator('a.l').getAttribute('href')"] });
  assert.match(convertField(['a | abs']).problem, /filters on a list/);
});

test('parity: the item itself, @attributes on it, @value and @checked, inside lists', () => {
  const doc = parse('<ul><li data-id="1">One</li><li data-id="2">Two</li></ul><input id="c" type="checkbox" checked><input id="t" value="typed">');
  const fields = { items: ['li', { id: '@data-id', text: '.' }], c: '#c @checked | bool', t: '#t @value', ids: ['li @data-id'] };
  const r = both(doc, { schema: 'powerloader-profile/1', name: 'x', match: '*', fields });
  assert.deepEqual(r.old, { items: [{ id: '1', text: 'One' }, { id: '2', text: 'Two' }], c: true, t: 'typed', ids: ['1', '2'] });
  assert.deepEqual(r.now, r.old);
});

test('converted templates keep /1 behaviour: the first match, where a fresh /2 template would be strict', () => {
  const doc = parse('<p class="v">a</p><p class="v">b</p>');
  const r = both(doc, { schema: 'powerloader-profile/1', name: 'x', match: '*', fields: { v: '.v' } });
  assert.equal(r.now.v, 'a');
  assert.match(E.extract(doc, v2({ v: "page.locator('.v')" })).diagnostics[0].message, /Matched 2 elements/);
});

test('a /1 when becomes a page check; one that can’t be converted is reported, not dropped', () => {
  const { profile, report } = convertProfile({ schema: 'powerloader-profile/1', kind: 'extract', name: 'x', match: '*', when: '#client-header', fields: { a: '#a' } });
  assert.deepEqual(report, []);
  assert.equal(profile.when, undefined);
  assert.deepEqual(profile.expect, [{ check: "expect(page.locator('#client-header').first()).not.toHaveCount(0)", kind: 'page', message: 'This isn’t the page this template reads' }]);
  const doc = parse('<div id="client-header"></div><p id="a">x</p>');
  assert.equal(E.profileApplies(profile, 'https://example.invalid/', doc), true);
  assert.equal(E.profileApplies(profile, 'https://example.invalid/', parse('<p id="a">x</p>')), false);
  const bad = convertProfile({ schema: 'powerloader-profile/1', name: 'x', match: '*', fields: { a: ['a | abs'] } });
  assert.equal(bad.report.length, 1);
  assert.deepEqual(bad.profile.fields.a, ['a | abs']);
});

test('JSON pages: locator() reads data; getByRole and getByLabel say they need a web page', () => {
  const { doc } = globalThis.PowerLoaderJson.jsonToDocument('{"person":{"name":"Jane","dob":"1980-03-12"}}', { documentSource: new JSDOM('').window.document });
  const profile = { schema: 'powerloader-profile/2', kind: 'extract', format: 'json', name: 'x', match: '*', fields: {
    name: "page.locator('[key=person] > [key=name]')", dob: "page.locator('[key=dob]') | date", role: "page.getByRole('heading')", label: "page.getByLabel('Name')", vf: "page.valueFor('name')" } };
  assert.deepEqual(E.validateProfile(profile), []);
  const out = E.extract(doc, profile);
  assert.deepEqual(out.data, { name: 'Jane', dob: '1980-03-12', role: null, label: null, vf: null });
  assert.deepEqual(out.diagnostics.map((d) => d.path), ['role', 'label', 'vf']);
  assert.match(out.diagnostics[0].message, /on data, use locator\(\)/);
  assert.equal(globalThis.PowerLoaderJson.jsonQuotes(doc, profile).name, '.person.name: "Jane"');
  assert.equal(globalThis.PowerLoaderJson.probeJson(doc, "page.locator('[key=person]')", { profile }).error, 'Pick a value inside it');
});
