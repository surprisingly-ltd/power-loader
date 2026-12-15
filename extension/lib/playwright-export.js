// Export page profiles, fill profiles and flows as a Playwright script that runs outside Power Loader and
// finds the same things (the README.md it writes says how to run it). Pure functions, no browser APIs.
//
// The standard locator calls are written out as Playwright calls. The two Power Loader extensions and the
// value reading go through powerloader.ts, which uses only Playwright APIs: it adds Power Loader's own engine
// (lib/extract.js and lib/locators.js, passed in as engineSource) to the page with addScriptTag and asks it,
// through locator.evaluate(), for what Playwright has no call for. So a value is read by the very rules the
// extension uses, and tests/tools/locators-playwright.mjs proves each locator finds the same elements.

import { valueRules } from './value-rules.js';

/**
 * powerloader.ts: the helpers an exported script imports. Plain JavaScript (valid TypeScript with
 * @ts-nocheck), so the same text also runs as an .mjs module (the equivalence harness imports it so).
 */
export function helperModule(engineSource, { regex = false } = {}) {
  return `// @ts-nocheck
// Power Loader helpers for an exported Playwright script. Generated: don't edit by hand.
// Locators are standard Playwright, except valueFor() and cell(), which are Power Loader's (locators.md).
// Values are read in the page by Power Loader's own engine (ENGINE below), so they come out as they do in
// Power Loader: text cleaned, the | filters applied.
${regex ? `// Named patterns run in re2js (re2js.mjs beside this file, as Power Loader has it): RE2's regex, in linear time.
import { RE2JS } from './re2js.mjs';
` : ''}
const ENGINE = ${JSON.stringify(engineSource)};

async function install(page) {
  const has = await page.evaluate(() => !!globalThis.PowerLoaderLocators).catch(() => false);
  if (!has) await page.addScriptTag({ content: ENGINE });
}

const asLocator = (x) => (typeof x.locator === 'function' && typeof x.evaluateAll !== 'function' ? x.locator(':root') : x);
const pageOf = (x) => (typeof x.page === 'function' ? x.page() : x);

let marks = 0;

/** A variable's value: case.x or url.x, which must be there and not empty (never '' that matches anything). */
export function v(vars, scope, name) {
  const raw = vars && vars[scope] ? vars[scope][name] : undefined;
  if (raw === undefined || raw === null || typeof raw === 'object' || !String(raw).trim()) throw new Error(\`\${scope}.\${name} has no value for this case\`);
  return String(raw);
}

/** valueFor(label): the value next to a label, as a Locator (the elements found are marked data-pl-vf). */
export async function valueFor(scope, label, opts = {}) {
  const page = pageOf(scope);
  await install(page);
  const n = ++marks;
  await asLocator(scope).evaluateAll((els, a) => globalThis.PowerLoaderLocators.markValueFor(els, a.label, a.exact, a.n), { label: String(label), exact: !!opts.exact, n });
  return page.locator(\`[data-pl-vf~="\${n}"]\`);
}

/** cell({ column }): the row's cells under that column, merged cells laid out (marked data-pl-cell). */
export async function cell(row, column, exact = false) {
  const page = pageOf(row);
  await install(page);
  const n = ++marks;
  await asLocator(row).evaluateAll((els, a) => globalThis.PowerLoaderLocators.markCell(els, a.column, a.exact, a.n), { column: String(column), exact: !!exact, n });
  return page.locator(\`[data-pl-cell~="\${n}"]\`);
}

/**
 * A field's value: the one element the locator finds (null if none; an error if more than one, as in
 * Playwright's strict mode), read as Power Loader reads it, then the | filters.
 */
export async function value(target, terminal = null, filters = []) {
  const loc = asLocator(target);
  const page = pageOf(target);
  const n = await loc.count();
  if (n > 1) throw new Error(\`strict mode violation: the locator matched \${n} elements\`);
  await install(page);
  // Nothing found is null, which the filters still see: | default gives its value, as in Power Loader.
  const raw = n ? await loc.evaluate((el, t) => globalThis.PowerLoaderLocators.readInPage(el, t), terminal) : null;
  return page.evaluate(([raw, filters, baseUrl]) => {
    const E = globalThis.PowerLoaderExtract;
    let v = raw == null ? null : E.cleanText(raw) || null;
    const ctx = { baseUrl, diagnostics: [] };
    for (const f of filters) {
      const { name, arg } = E._internal.parseFilter(f);
      v = E._internal.applyFilter(v, name, arg, ctx);
    }
    return v;
  }, [raw, filters, page.url()]);
}

/** Every value of a list: one per element the locator finds. */
export async function values(target, terminal = null, filters = []) {
  const loc = asLocator(target);
  const out = [];
  for (const one of await loc.all()) out.push(await value(one, terminal, filters));
  return out;
}

const norm = (s) => String(s).replace(/\\u200b/g, '').trim().replace(/\\s+/g, ' ');

/** toHaveText / toContainText on a valueFor(): compares the text Power Loader reads there. */
export async function expectValue(target, matcher, expected, not = false) {
  const loc = asLocator(target);
  const n = await loc.count();
  if (n > 1) throw new Error(\`strict mode violation: the locator matched \${n} elements\`);
  let ok = false;
  if (n === 1) {
    await install(pageOf(target));
    const actual = norm(await loc.evaluate((el) => globalThis.PowerLoaderLocators.readInPage(el, { name: 'textContent' })));
    if (expected instanceof RegExp) ok = expected.test(actual);
    else ok = matcher === 'toHaveText' ? actual === norm(expected) : actual.includes(norm(expected));
  }
  if (ok === not) throw new Error(\`\${matcher}: expected \${not ? 'not ' : ''}\${expected}\`);
}

/** A list's item is left out when it is empty, as Power Loader leaves it out. */
export const notEmpty = (x) => x != null && !(typeof x === 'object' && !Array.isArray(x) && Object.entries(x).every(([k, v]) => k.startsWith('@') || v == null));

const esc = (s) => s.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');

// How a value is written another way, a box's rule and a link's filters: Power Loader's own code (lib/value-rules.js),
// so a value is filled, and a link made, exactly as Power Loader does it, and refused where it refuses.
const VR = (${valueRules.toString()})(null, ${regex ? 'RE2JS' : 'null'});

/**
 * A page's address from its pattern: {ref} is the case reference, {name} a value read or in the case, {name|filter}
 * that value written another way. A value its filters can't write (no digits, a part only dots) throws, as Power
 * Loader makes no link for it.
 */
export function url(pattern, vars, data = {}, patterns = {}) {
  return pattern.replace(/\\{([A-Za-z][A-Za-z0-9_]*)((?:\\|[^{}|]*)*)\\}/g, (_, name, spec) => {
    const x = name in data && data[name] != null ? String(data[name]) : v(vars, 'case', name);
    if (!spec) return encodeURIComponent(x);
    const out = VR.encodeLinkValue(x, spec, patterns);
    if (out == null) throw new Error(\`\${name} can’t be written into this address: open the page yourself\`);
    return out;
  });
}

/** url.x for checks: the values the page's address has where its pattern has {x}. */
export function urlVars(pattern, address) {
  if (!pattern) return {};
  const names = [];
  const re = new RegExp(\`^\${pattern.split(/(\\{[A-Za-z][A-Za-z0-9_]*(?:\\|[^{}|]*)*\\})/).map((part) => {
    const m = /^\\{([A-Za-z][A-Za-z0-9_]*)(\\|path)?\\}$/.exec(part);
    if (m) { names.push(m[1]); return m[2] ? '([^?#]+?)' : '([^/?#]+)'; }
    // A value written another way ({x|digits}) isn't the value: matched, never a variable.
    if (/^\\{[A-Za-z]/.test(part) && part.includes('|')) return part.includes('|path') ? '(?:[^?#]+?)' : '(?:[^/?#]+)';
    return esc(part);
  }).join('')}(?:[?#].*)?$\`);
  const m = re.exec(address);
  return m ? Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) : {};
}

/** A box's value from what was read (or the case file), with its | filters, as Power Loader fills it. */
export async function caseValue(page, vars, data, key, filters = []) {
  const raw = key in data && data[key] != null ? data[key] : vars.case ? vars.case[key] : undefined;
  if (raw == null || raw === '') return null;
  if (!filters.length) return raw;
  await install(page);
  return page.evaluate(([raw, filters]) => {
    const E = globalThis.PowerLoaderExtract;
    let x = raw;
    for (const f of filters) { const { name, arg } = E._internal.parseFilter(f); x = E._internal.applyFilter(x, name, arg, { baseUrl: null, diagnostics: [] }); }
    return x;
  }, [raw, filters]);
}

const TRUE = /^(true|yes|y|1|on|checked|ticked)$/i;
const FALSE = /^(false|no|n|0|off|unchecked|none)$/i;

/**
 * A value as the template's rule for its box says (a /3 template's part, round or map; lib/value-rules.js
 * ruleValue()), taken as Power Loader keeps a value of its type first (money with two decimals, a date as
 * YYYY-MM-DD, Yes or No). A value the rule can't take throws: the box is the caseworker's.
 */
export function rule(value, r, type, patterns = {}) {
  const kept = VR.asKept(type, value);
  const out = VR.ruleValue(r, kept.value, type, kept.shown, patterns);
  if (!out || out.refuse) throw new Error(\`\${out ? out.refuse : 'No rule'}: fill it yourself\`);
  return out.value;
}

/**
 * Put a value in one box: a checkbox ticked or not, a radio or drop-down option by its value or words, a date box in
 * ISO, anything else as text, exactly as the case holds it. Unlike Power Loader in the browser, it never writes a
 * value the way its box asks (a date's day, DD/MM/YYYY, whole pounds, a name's parts) and never chooses from a box's
 * list of suggestions: check those boxes. Nothing else is clicked and nothing is submitted.
 */
export async function fill(target, value) {
  const loc = asLocator(target);
  const n = await loc.count();
  if (n !== 1) throw new Error(n ? \`\${n} boxes match\` : 'Not on this page');
  const text = String(value);
  const [tag, type] = await loc.evaluate((el) => [el.localName, (el.getAttribute('type') || '').toLowerCase()]);
  if (type === 'checkbox') {
    const want = value === true || TRUE.test(text) ? true : value === false || FALSE.test(text) ? false : null;
    if (want === null) throw new Error('The box doesn’t accept this value');
    return loc.setChecked(want);
  }
  if (type === 'radio' || tag === 'select') {
    await install(pageOf(target));
    // The option chosen by Power Loader's own rule (lib/agent.js setControl()), picked with Playwright.
    const hit = await loc.evaluate((el, want) => {
      const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const w = clean(want);
      if (el.localName === 'select') {
        const opts = Array.from(el.options);
        const o = opts.find((x) => x.value.toLowerCase() === w || clean(x.text) === w) || opts.find((x) => w && clean(x.text).startsWith(w))
          || opts.find((x) => w && x.value && w.startsWith(clean(x.text)) && clean(x.text));
        return o ? o.value : null;
      }
      const group = el.name ? Array.from((el.form || document).querySelectorAll('input[type=radio]')).filter((r) => r.name === el.name) : [el];
      const label = (r) => clean(Array.from(r.labels || []).map((l) => l.textContent).join(' '));
      const i = group.findIndex((r) => r.value.toLowerCase() === w || label(r) === w);
      return i < 0 ? null : i;
    }, text);
    if (hit === null) throw new Error('The box doesn’t accept this value');
    if (tag === 'select') return loc.selectOption(hit);
    const name = await loc.getAttribute('name');
    return pageOf(target).locator(\`input[type=radio][name=\${JSON.stringify(name)}]\`).nth(hit).check();
  }
  if (type === 'date') {
    await install(pageOf(target));
    const iso = /^\\d{4}-\\d{2}-\\d{2}$/.test(text) ? text : await pageOf(target).evaluate((t) => globalThis.PowerLoaderExtract.parseDate(t), text);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(iso || '')) throw new Error('The box doesn’t accept this value');
    return loc.fill(iso);
  }
  return loc.fill(text);
}
`;
}

// ------------------------------------------------------------------ the script for a flow

const SCHEMA_2 = 'powerloader-profile/2';
const SCHEMA_3 = 'powerloader-profile/3';
const SCHEMA_4 = 'powerloader-profile/4';
// A template's named patterns (/4), as the script passes them: '' for none.
const patternsArg = (profile) => (isObj(profile.patterns) && Object.keys(profile.patterns).length ? `, ${js(profile.patterns)}` : '');
const L = () => globalThis.PowerLoaderLocators;
const js = (v) => JSON.stringify(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const indent = (text, by) => text.split('\n').map((l) => (l ? by + l : l)).join('\n');

/** Code that can't be written: said in the script, never guessed. */
class NotExported extends Error {}

function parsed(src) {
  const p = L().parse(src);
  if (p.error) throw new NotExported(`${src}: ${p.error.message}`);
  return p.ast;
}

// A field spec as an await-able expression. names: { page, row } (the variables in scope); n: a counter for names.
function specCode(spec, names, n) {
  if (typeof spec === 'string') {
    if (spec.startsWith('=')) return js(spec.slice(1));
    return `(${L().valueCode(parsed(spec), names)})`;
  }
  if (Array.isArray(spec)) {
    if (spec.length && isObj(spec[0])) return `[${spec.map((x) => specCode(x, names, n)).join(', ')}]`;
    const ast = parsed(spec[0]);
    const loc = L().chainCode(ast.chain, names);
    if (spec.length === 1) {
      const t = ast.terminal;
      const term = t ? `{ name: ${js(t.name)}${t.argv.length ? `, arg: ${js(t.argv[0].value)}` : ''} }` : 'null';
      return `(await pl.values(${loc}, ${term}, ${js(ast.filters)}))`;
    }
    const row = `row${++n.i}`;
    return `(await (async () => {\n  const out = [];\n  for (const ${row} of await ${loc}.all()) out.push(${specCode(spec[1], { ...names, row }, n)});\n  return out.filter(pl.notEmpty);\n})())`;
  }
  if (isObj(spec)) {
    const lines = [];
    let inner = names;
    if (typeof spec.$scope === 'string') {
      const scope = `scope${++n.i}`;
      lines.push(`const ${scope} = ${L().chainCode(parsed(spec.$scope).chain, names)};`, `if ((await ${scope}.count()) !== 1) return null;`);
      inner = { ...names, page: scope };
    }
    const props = Object.entries(spec).filter(([k]) => !k.startsWith('$'))
      .map(([k, sub]) => `${js(k)}: ${k.startsWith('@') ? js(sub) : specCode(sub, inner, n)}`);
    return `(await (async () => {\n${indent([...lines, `return { ${props.join(', ')} };`].join('\n'), '  ')}\n})())`;
  }
  throw new NotExported('a field that isn’t a locator, a list or an object');
}

// The /2 template for a profile: a /1 one converted (lib/convert-profile.js), or the reason it can't be.
function asV2(profile, convertProfile) {
  if ([SCHEMA_2, SCHEMA_3, SCHEMA_4].includes(profile.schema)) return { profile };
  const { profile: out, report } = convertProfile(profile);
  return report.length ? { why: `its old template can’t be converted: ${report[0].problem}` } : { profile: out };
}

function checksCode(profile) {
  return (profile.expect || []).map((c) => {
    const stmt = L().checkCode(L().parseCheck(c.check).ast);
    // A warning check reads on, as in Power Loader; any other stops the step with its message.
    return c.severity === 'warn'
      ? `try { ${stmt} } catch { test.info().annotations.push({ type: 'warning', description: ${js(c.message || c.check)} }); }`
      : `await test.step(${js(c.message || c.check)}, async () => { ${stmt} });`;
  });
}

// A template with named patterns needs the regex engine beside the script: without it, the step says so.
const usesPatterns = (profile, regexSource) => (patternsArg(profile) && !regexSource ? { skip: 'its template uses named patterns, and the regex engine (re2js) wasn’t given to the export' } : null);

function readStep(step, profile) {
  const lines = [];
  if (!profile.urlPattern) return { skip: 'its template has no address to open (urlPattern)' };
  if (/\{\*\}/.test(profile.urlPattern)) return { skip: 'part of its address is one the caseworker finds themselves ({*})' };
  lines.push(`await page.goto(pl.url(${js(profile.urlPattern)}, vars, data${patternsArg(profile)}));`);
  lines.push(`vars.url = pl.urlVars(${js(profile.urlPattern)}, page.url());`);
  lines.push(...checksCode(profile));
  const n = { i: 0 };
  for (const [key, spec] of Object.entries(profile.fields || {})) {
    if (key.startsWith('@')) continue;
    lines.push(`data[${js(key)}] = ${specCode(spec, { page: 'page', row: 'row' }, n)};`);
  }
  lines.push(`test.info().annotations.push({ type: 'read', description: ${js(`${step.name}: `)} + Object.keys(data).join(', ') });`);
  return { lines };
}

// A field's type, for a box's rule: the flow's own, or what the rule says it must be.
const RULE_TYPE = { round: 'money', pounds: 'money', pence: 'money', day: 'date', month: 'date', year: 'date', first: 'text', last: 'text' };
const ruleType = (r, def) => def?.type || (def?.options ? 'choice' : null) || RULE_TYPE[r.round ? 'round' : r.part] || 'text';

function fillStep(step, form, profile, fields = {}, worked = new Set()) {
  if (!form?.url) return { skip: 'its form has no address' };
  const lines = [`await page.goto(${js(form.url)});`, ...checksCode(profile)];
  const items = Array.isArray(profile.fields) ? profile.fields : Object.entries(profile.fields || {}).map(([target, value]) => ({ target, value }));
  for (const { target, value, ...item } of items) {
    const [path, ...filters] = String(value).split('|').map((x) => x.trim());
    const key = /^CaseData\.([A-Za-z][A-Za-z0-9_]*)$/.exec(path)?.[1];
    if (!key) throw new NotExported(`${target}: a value that isn’t CaseData.<field>`);
    const loc = L().chainCode(parsed(target).chain, { page: 'page' });
    // The template's own rule for the box (/3): the value made by it, as Power Loader makes it.
    const r = Object.fromEntries(['part', 'round', 'map', 'pattern'].filter((k) => item[k] !== undefined).map((k) => [k, item[k]]));
    const at = js(`${step.name}: ${target}`);
    // A value Power Loader works out (an age, a sum, a date some days on, a decision): this script doesn't work it
    // out; it is given in PL_CASE, as a typed one is, or its box is left empty.
    if (fields[key]?.derive !== undefined) { lines.push(`// ${key} is worked out in Power Loader: give it in PL_CASE, or this box is left empty.`); worked.add(key); }
    lines.push(Object.keys(r).length
      ? `{ const x = await pl.caseValue(page, vars, data, ${js(key)}, ${js(filters)}); if (x != null) { const y = pl.rule(x, ${js(r)}, ${js(ruleType(r, fields[key]))}${r.pattern !== undefined ? patternsArg(profile) : ''}); await pl.fill(${loc}, y); filled[${at}] = y; } }`
      : `{ const x = await pl.caseValue(page, vars, data, ${js(key)}, ${js(filters)}); if (x != null) { await pl.fill(${loc}, x); filled[${at}] = x; } }`);
  }
  lines.push('// Each value goes in as the case holds it, or as its template\'s rule says (a part, whole pounds, the box\'s words).');
  lines.push('// Power Loader, filling in the browser, also writes a value the way its box');
  lines.push('// asks (a date\'s day, DD/MM/YYYY, whole pounds, a name\'s parts) and chooses from a box\'s list of suggestions, or');
  lines.push('// leaves the box to the caseworker; this script doesn\'t: check such boxes.');
  lines.push('// Never submitted: the caseworker checks every box, then submits it.');
  // A table's rows, a row for each of a list (lib/lists.js): not written yet, said as a test.fixme() of their own.
  const lists = (profile.lists || []).map((l) => String(l?.source || '').replace(/^CaseData\./, '')).filter(Boolean);
  return { lines, ...(lists.length ? { rows: `the rows of ${lists.join(' and ')} in its table, which the export doesn’t write yet: the plain boxes are in “${step.name}”` } : {}) };
}

/**
 * A flow as a Playwright script: { 'flow.spec.ts', 'powerloader.ts', 'playwright.config.ts', 'README.md',
 * 'case.example.json' }. flow: a flow file (lib/flows.js exportFlow()) or anything with its name and compiled
 * files ({ name, files: { 'steps.json', 'profiles/…', 'forms/…' } }). engineSource: lib/extract.js and
 * lib/locators.js, as text. convertProfile: lib/convert-profile.js's, for an old (/1) template. One test per step
 * that reads a page or fills a form, in the flow's order, sharing what was read; a step that can't be written is a
 * test.fixme() that says why. The files hold structure and names only: the case's values come from a file given
 * when the script runs (PL_CASE).
 */
export function exportPlaywright(flow, { engineSource, convertProfile, regexSource = null }) {
  const files = flow.files || {};
  const steps = files['steps.json']?.steps || [];
  const tests = [];
  let regex = false;
  const skipped = [];
  const keys = new Set();
  const worked = new Set();
  for (const step of steps) {
    let out;
    try {
      if (step.role === 'input' && step.profileId) {
        const raw = files[`profiles/pages/${step.profileId}.json`];
        const v2 = raw ? asV2(raw, convertProfile) : { why: 'its template isn’t in the flow’s files' };
        out = v2.why ? { skip: v2.why } : usesPatterns(v2.profile, regexSource) || readStep(step, v2.profile);
        if (!out.skip && patternsArg(v2.profile)) regex = true;
        if (v2.profile) Object.keys(v2.profile.fields || {}).filter((k) => !k.startsWith('@')).forEach((k) => keys.add(k));
      } else if (step.role === 'output' && step.formId) {
        const form = files[`forms/${step.formId}.json`];
        const raw = files[`profiles/${form?.fill || `fill/${step.formId}`}.json`];
        const v2 = raw ? asV2(raw, convertProfile) : { why: 'its template isn’t in the flow’s files' };
        out = v2.why ? { skip: v2.why } : usesPatterns(v2.profile, regexSource) || fillStep(step, form, v2.profile, flow.fields || files['fields.json']?.fields || {}, worked);
        if (!out.skip && patternsArg(v2.profile)) regex = true;
      } else continue;
    } catch (e) {
      if (!(e instanceof NotExported)) throw e;
      out = { skip: e.message };
    }
    if (out.skip) {
      skipped.push({ step: step.name, why: out.skip });
      tests.push(`test.fixme(${js(step.name)}, async () => {\n  // Not exported: ${out.skip.replace(/\n/g, ' ')}\n});`);
    } else tests.push(`test(${js(step.name)}, async ({ page }) => {\n${indent(out.lines.join('\n'), '  ')}\n});`);
    if (out.rows) {
      skipped.push({ step: `${step.name}, its rows`, why: out.rows });
      tests.push(`test.fixme(${js(`${step.name}, its rows`)}, async () => {\n  // Not exported: ${out.rows}\n});`);
    }
  }
  const spec = `// ${flow.name || 'Flow'}: exported from Power Loader as a Playwright script. Generated: don't edit by hand.
// One test per page it reads or form it fills, in the flow's order. What a page gives is kept in data and used to
// fill the forms after it, as in Power Loader. Forms are filled, never submitted. The case's values (its reference,
// and anything typed) come from the file PL_CASE names, never from this script.
import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import * as pl from './powerloader';

const vars: { case: Record<string, unknown>, url: Record<string, string> } = {
  case: process.env.PL_CASE ? JSON.parse(readFileSync(process.env.PL_CASE, 'utf8')) : {},
  url: {},
};
const data: Record<string, unknown> = {};
const filled: Record<string, unknown> = {};

test.describe.configure({ mode: 'serial' });
// PL_OUT: a file to write what was read and what was put in each box, to check a run.
test.afterAll(() => { if (process.env.PL_OUT) writeFileSync(process.env.PL_OUT, JSON.stringify({ data, filled }, null, 2)); });

${tests.join('\n\n')}
`;
  const example = { ref: 'the case reference', ...Object.fromEntries([...new Set([...keys, ...worked])].sort().map((k) => [k, null])) };
  const readme = `# ${flow.name || 'Flow'}: a Playwright script

Exported from Power Loader. It does what the flow does: opens each page the flow reads and reads it as Power
Loader would, then fills each form from what it read, **without submitting**.

    npm install -D @playwright/test && npx playwright install firefox
    PL_CASE=case.json npx playwright test
    PL_CASE=case.json PL_OUT=run.json npx playwright test     # and write what was read and filled to run.json

\`case.json\` holds the case: its \`ref\` (the case reference, used in the pages' addresses) and any value the
caseworker types. \`case.example.json\` lists the names. This folder holds no case data.${worked.size ? `

Worked out in Power Loader, not by this script: ${[...worked].sort().map((k) => `\`${k}\``).join(', ')}. Give ${worked.size === 1 ? 'it' : 'them'} in \`case.json\`, or ${worked.size === 1 ? 'its box is' : 'their boxes are'} left empty.` : ''}

- \`flow.spec.ts\`: the steps. Its locators are Playwright's own, except \`valueFor()\` (the value next to a label)
  and \`cell({ column })\` (a table cell under a heading), which are Power Loader's and come from \`powerloader.ts\`.
- \`powerloader.ts\`: the helpers. Values are read in the page by Power Loader's own engine, added with
  \`page.addScriptTag\`, so they come out exactly as they do in Power Loader (text tidied, the \`| filters\` applied).

Differences from Power Loader: Playwright's \`expect\` waits for a page to settle, where Power Loader checks the page
as it is; a step needs the pages it opens to be reachable from this computer, signed in.
${skipped.length ? `\nNot exported (each a \`test.fixme\` in the script):\n\n${skipped.map((x) => `- ${x.step}: ${x.why}`).join('\n')}\n` : ''}`;
  const config = `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testMatch: 'flow.spec.ts',
  outputDir: 'test-results',
  workers: 1,
  use: { ...devices['Desktop Firefox'] },
});
`;
  return {
    'flow.spec.ts': spec,
    'powerloader.ts': helperModule(engineSource, { regex }),
    ...(regex ? { 're2js.mjs': regexSource } : {}),
    'playwright.config.ts': config,
    'README.md': readme,
    'case.example.json': `${JSON.stringify(example, null, 2)}\n`,
  };
}
