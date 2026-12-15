// What a link's filters and a form box's pattern do, step by step, for the Preview in the flow builder and the
// assistant's approval card. It runs the real code (lib/value-rules.js filterSteps() and encodeLinkValue(), the
// fillTemplate() a case uses), so what it shows is what a case gets. Pure, no browser APIs.
import { LINK_VAR, fillTemplate, sameAddress } from './journey.js';
import { applyPattern, filterSteps, parseLinkFilter, ruleValue } from './value-rules.js';

/**
 * The filters, each with what it does and an example, for ⓘ Info and the assistant's prompt. One list, so the two
 * never say different things.
 */
export const FILTER_DOCS = [
  { use: 'upper', does: 'capitals', example: ['qq 12 34 56 c', 'QQ 12 34 56 C'] },
  { use: 'lower', does: 'small letters', example: ['HH-37571', 'hh-37571'] },
  { use: 'nospace', does: 'no spaces', example: ['QQ 12 34 56 C', 'QQ123456C'] },
  { use: 'digits', does: 'the digits only', example: ['HH-37571', '37571'] },
  { use: 'pad:7', does: 'zeros in front, up to 7 characters (1 to 20)', example: ['37571', '0037571'] },
  { use: 'unpad', does: 'no zeros in front', example: ['0037571', '37571'] },
  { use: 'prefix:HH-', does: 'HH- in front, unless it is there (up to 6 letters, then - _ or .)', example: ['37571', 'HH-37571'] },
  { use: 'noprefix:HH-', does: 'without HH- in front', example: ['HH-37571', '37571'] },
  { use: 'path', does: 'its slashes as folders of the address', example: ['HSG/2026/7', 'HSG/2026/7'] },
  { use: 're:name', does: 'what the flow’s pattern called name writes from it; nothing when it doesn’t match', example: ['QQ123456C', '123456'] },
];

const WORDS = {
  upper: () => 'in capitals', lower: () => 'in small letters', nospace: () => 'without spaces', digits: () => 'its digits only',
  pad: (n) => `with zeros in front to ${n} characters`, unpad: () => 'without zeros in front', prefix: (t) => `with ${t} in front`,
  noprefix: (t) => `without ${t} in front`, path: () => 'with its slashes as folders', re: (n) => `as the pattern ${n} writes it`,
};
/** A {name|…}'s filters in plain words: "in capitals, without spaces". '' for none. */
export const filterWords = (spec) => (spec || '').split('|').slice(1).map(parseLinkFilter).map(({ name, arg }) => WORDS[name]?.(arg) || `“${name}”`).join(', ');

/** A link in plain words: "the NI number in capitals, without spaces" for each {name|…}. */
export function linkWords(tpl, labels = {}) {
  return [...String(tpl || '').matchAll(LINK_VAR)].filter((m) => m[1]).map((m) => {
    const who = m[1] === 'ref' ? 'the case reference' : `the ${String(labels[m[1]] || m[1]).replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}`;
    const how = filterWords(m[2]);
    return how ? `${who} ${how}` : who;
  });
}

/**
 * A link filled for a sample, part by part: { parts: [{ text } | { name, spec, value, steps, out } | { unknown }],
 * url, missing }. A value part's steps are its filters, one by one (lib/value-rules.js filterSteps()), and out what
 * goes in the address (encoded), null when the filters give nothing or the value is missing.
 */
export function explainLink(tpl, vars = {}, patterns = {}) {
  const parts = [];
  let at = 0;
  const s = String(tpl || '');
  for (const m of s.matchAll(LINK_VAR)) {
    if (m.index > at) parts.push({ text: s.slice(at, m.index) });
    at = m.index + m[0].length;
    if (m[3]) { parts.push({ unknown: true, text: m[0] }); continue; }
    const value = vars[m[1]];
    const has = value != null && value !== '';
    const one = fillTemplate(`https://x.invalid/${m[0]}`, { [m[1]]: value }, patterns);
    parts.push({ name: m[1], spec: m[2] || '', value: has ? String(value) : null, steps: has && m[2] ? filterSteps(value, m[2], patterns).steps : [], out: one.url ? one.url.slice('https://x.invalid/'.length) : null });
  }
  if (at < s.length) parts.push({ text: s.slice(at) });
  const filled = fillTemplate(s, vars, patterns);
  return { parts, url: filled.url, missing: filled.missing, unknown: !!filled.unknown };
}

/**
 * Where a filled address and one opened by hand first differ: -1 when they are the same address (lib/journey.js
 * sameAddress()), else the index in a. Compared as the browser writes them.
 */
export function firstDifference(a, b) {
  const tidy = (u) => { try { return new URL(String(u).trim()).href; } catch { return String(u || '').trim(); } };
  const x = tidy(a);
  const y = tidy(b);
  if (sameAddress(x, y)) return -1;
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  return i;
}

/**
 * A form box's pattern for a value, for its Preview: { value, out, note } or { value, refuse }. type and shown as the
 * case keeps the value (lib/value-rules.js ruleValue()).
 */
export function explainRule(item, value, type = 'text', patterns = {}) {
  const r = ruleValue(item, value, type, value, patterns);
  if (!r) return { value, out: value };
  return r.refuse ? { value, refuse: r.refuse } : { value, out: r.value, note: r.note };
}

/** A pattern's made-up examples run: [{ value, want, got, ok }]. */
export const exampleResults = (def) => (Array.isArray(def?.examples) ? def.examples : []).map((x) => {
  const got = applyPattern(def, x.value);
  return { value: x.value, want: x.out, got, ok: got === x.out };
});
