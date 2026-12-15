// Convert a powerloader-profile/1 template (the old DSL, extension/prompts/dsl.md) to powerloader-profile/2
// (Playwright-shaped locators, extension/prompts/locators.md). A library tool: never run on someone's saved
// templates by itself. Anything it can't convert faithfully is reported, never silently changed; the result
// reads the same values as the original (tests/js/locators-parity.test.js runs both on the same pages).
//
// The old DSL takes the first match at every step, so each converted step ends in .first() where the old one
// did: a converted template behaves as the old one did, rather than as a template written fresh would (strict).

const SCHEMA_1 = 'powerloader-profile/1';
const SCHEMA_2 = 'powerloader-profile/2';

const lit = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
const E = () => globalThis.PowerLoaderExtract;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

class Unconvertible extends Error {}

/**
 * The chain for an old locator (the part before the filters). root: 'page' or 'row'. all: a list's locator,
 * whose last CSS step keeps every match. Returns { chain, terminal } (terminal: '.getAttribute(…)' or '').
 */
function convertLocator(loc, root, { all = false } = {}) {
  const p = E().parseLocator(loc);
  let chain = root;
  if (p.prefix) chain += `.locator(${lit(p.prefix)}).first()`;
  if (p.label != null) {
    if (!p.label.trim()) throw new Unconvertible('an empty label()');
    chain += `.valueFor(${lit(p.label)}).first()`;
  }
  if (p.css) chain += `.locator(${lit(p.css)})${all ? '' : '.first()'}`;
  const terminal = p.attr ? `.getAttribute(${lit(p.attr)})` : '';
  const parsed = globalThis.PowerLoaderLocators.parse(chain + terminal);
  if (parsed.error) throw new Unconvertible(`"${loc}" can’t be written as a /2 locator as it is (${parsed.error.message}): rewrite it manually, for example with filter({ has })`);
  return { chain, terminal };
}

function convertExpr(expr, root) {
  if (expr.startsWith('=')) return expr;
  const [loc, ...filters] = E().splitPipes(expr);
  const { chain, terminal } = convertLocator(loc, root);
  return `${chain}${terminal}${filters.filter(Boolean).map((f) => ` | ${f}`).join('')}`;
}

function convertSpec(spec, root, path, report) {
  try {
    if (typeof spec === 'string') return convertExpr(spec, root);
    if (Array.isArray(spec)) {
      if (spec.length && isObj(spec[0])) return spec.map((item, i) => convertSpec(item, root, `${path}[${i}]`, report));
      if (typeof spec[0] !== 'string' || spec.length > 2) throw new Unconvertible('a list spec that isn’t [locator] or [locator, itemSpec]');
      if (spec.length === 1) {
        if (E().splitPipes(spec[0]).length > 1) throw new Unconvertible('filters on a list’s locator, which /1 doesn’t read');
        const { chain, terminal } = convertLocator(spec[0], root, { all: true });
        return [`${chain}${terminal}`];
      }
      const { chain, terminal } = convertLocator(spec[0], root, { all: true });
      if (terminal) throw new Unconvertible('an @attribute on a list’s rows');
      return [chain, convertSpec(spec[1], 'row', `${path}[]`, report)];
    }
    if (isObj(spec)) {
      const out = {};
      let inner = root;
      for (const [k, v] of Object.entries(spec)) {
        if (k === '$scope') {
          const { chain, terminal } = convertLocator(v, root);
          if (terminal) throw new Unconvertible('an @attribute in $scope');
          out.$scope = chain;
          inner = 'page'; // inside a $scope, page is the scope
        }
      }
      for (const [k, v] of Object.entries(spec)) {
        if (k === '$scope') continue;
        if (k.startsWith('@') || k.startsWith('$')) out[k] = v;
        else out[k] = convertSpec(v, inner, path ? `${path}.${k}` : k, report);
      }
      return out;
    }
    throw new Unconvertible('a spec that isn’t a string, list or object');
  } catch (e) {
    if (!(e instanceof Unconvertible)) throw e;
    report.push({ path: path || '(root)', problem: e.message, was: spec });
    return spec;
  }
}

function convertWhen(when, report) {
  try {
    const { chain, terminal } = convertLocator(when, 'page');
    if (terminal) throw new Unconvertible('an @attribute in when');
    return { check: `expect(${chain}).not.toHaveCount(0)`, kind: 'page', message: 'This isn’t the page this template reads' };
  } catch (e) {
    if (!(e instanceof Unconvertible)) throw e;
    report.push({ path: 'when', problem: e.message, was: when });
    return null;
  }
}

function convertFillFields(fields, root, path, report) {
  return Object.entries(fields || {}).map(([target, value]) => {
    try {
      const { chain, terminal } = convertLocator(target, root, { all: true });
      if (terminal) throw new Unconvertible('an @attribute in a box’s selector');
      return { target: chain, value };
    } catch (e) {
      if (!(e instanceof Unconvertible)) throw e;
      report.push({ path: `${path}.${target}`, problem: e.message, was: target });
      return { target, value };
    }
  });
}

/**
 * { profile, report }: the /2 template, and what couldn't be converted ([{ path, problem, was }]). With
 * anything in report the profile is not to be used: it still holds the /1 text where conversion failed.
 * Kinds without locators (map, casetype, document) are returned as they are, with schema /1.
 */
export function convertProfile(profile) {
  const report = [];
  if (!isObj(profile)) return { profile, report: [{ path: '(root)', problem: 'not a template', was: profile }] };
  if ([SCHEMA_2, 'powerloader-profile/3', 'powerloader-profile/4'].includes(profile.schema)) return { profile, report };
  const kind = profile.kind || 'extract';
  if (kind !== 'extract' && kind !== 'fill') return { profile, report };
  const out = { ...profile, schema: SCHEMA_2 };
  delete out.when;
  const expect = [];
  if (profile.when) {
    const c = convertWhen(profile.when, report);
    if (c) expect.push(c);
  }
  if (expect.length) out.expect = [...expect, ...(Array.isArray(profile.expect) ? profile.expect : [])];
  if (kind === 'extract') out.fields = convertSpec(profile.fields, 'page', '', report);
  else {
    if (profile.fields !== undefined) out.fields = convertFillFields(profile.fields, 'page', 'fields', report);
    if (Array.isArray(profile.lists)) {
      out.lists = profile.lists.map((l, i) => {
        const o = { ...l };
        try {
          o.rows = convertLocator(l.rows, 'page', { all: true }).chain;
          if (l.add) o.add = convertLocator(l.add, 'page').chain;
        } catch (e) {
          if (!(e instanceof Unconvertible)) throw e;
          report.push({ path: `lists[${i}]`, problem: e.message, was: l.rows });
        }
        o.fields = convertFillFields(l.fields, 'row', `lists[${i}].fields`, report);
        return o;
      });
    }
  }
  return { profile: out, report };
}

/** One /1 field expression as /2, for the parity tests: { expr } or { problem }. root: 'page' or 'row'. */
export function convertField(spec, root = 'page') {
  const report = [];
  const out = convertSpec(spec, root, '', report);
  return report.length ? { problem: report[0].problem } : { expr: out };
}

export { SCHEMA_1, SCHEMA_2 };
