// How a value is written another way: a fill template's rule for its box (powerloader-profile/3: a part, whole pounds,
// the box's words; /4: a named pattern) and a link's filters ({name|digits|pad:7}, {name|re:niDigits}). Pure, and all
// inside valueRules() with nothing imported, so that the Playwright export ships this very code
// (lib/playwright-export.js puts valueRules.toString() in powerloader.ts): an exported script fills what Power Loader
// fills, and refuses what it refuses.
import { RE2JS } from './regex.js';

/**
 * The rules, made with the date reader to use (lib/extract.js parseDate() in Power Loader; none in an exported
 * script, which then takes dates as YYYY-MM-DD only) and the regex engine (re2js's RE2JS, lib/regex.js: linear time,
 * so no pattern can hang the page; null where there is none, and then no pattern matches).
 */
export function valueRules(parseDate = null, regex = null) {
  const squash = (s) => String(s).trim().replace(/\s+/g, ' ');

  // ---- values as Power Loader keeps them (lib/fields.js validateValue())
  /** Money with two decimals ("813" → "813.00", "£1,234.5" → "1234.50"), or null. */
  function money(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : null;
    const s = squash(v).replace(/^£\s*/, '').replace(/,/g, '');
    return /^-?\d+(\.\d{1,2})?$/.test(s) ? Number(s).toFixed(2) : null;
  }
  /** A date as YYYY-MM-DD, a real day, or null. */
  function isoDate(v) {
    const s = squash(v);
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : parseDate ? parseDate(s) : null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return null;
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? iso : null;
  }
  /** Yes or No for a yes-or-no value, or null. */
  function yesNo(v) {
    const s = squash(v);
    if (/^(yes|true|y)$/i.test(s)) return 'Yes';
    if (/^(no|false|n)$/i.test(s)) return 'No';
    return null;
  }
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** A value as Power Loader keeps it for its type, and as it shows it: { value, shown }. As it is when it isn't one. */
  function asKept(type, raw) {
    const s = squash(raw);
    if (type === 'money') {
      const m = money(raw);
      return m == null ? { value: s, shown: s } : { value: m, shown: `£${Number(m).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
    }
    if (type === 'date') {
      const iso = isoDate(raw);
      if (!iso) return { value: s, shown: s };
      const [y, m, d] = iso.split('-').map(Number);
      return { value: iso, shown: `${d} ${MON[m - 1]} ${y}` };
    }
    if (type === 'boolean') { const b = yesNo(raw); return { value: b || s, shown: b || s }; }
    return { value: s, shown: s };
  }

  // ---- a fill template's rule for its box: only then is a value split, rounded or translated
  const TITLE = /^(mr|mrs|ms|miss|mx|dr|prof|professor|sir|dame|lady|lord|rev|revd|reverend|master)\.?\s+/i;
  const said = 'as the template says';
  const PART_TYPES = { first: ['text', 'longtext'], last: ['text', 'longtext'], day: ['date'], month: ['date'], year: ['date'], pounds: ['money'], pence: ['money'] };
  /** The field types a fill item's part can be taken from. */
  const partFits = (part, type) => !!PART_TYPES[part]?.includes(type);
  // Words compared for a map: case, spacing and spaces next to brackets and punctuation don't count.
  const mapKey = (s) => squash(s).toLowerCase().replace(/\s*([()[\],.:;/-])\s*/g, '$1');

  // A part of the value, as the template names it: { value, note } or { refuse }.
  function partOf(part, value, type) {
    const v = String(value);
    if (!partFits(part, type)) return { refuse: `The template takes the ${part} of it, and this value isn’t one that has a ${part}` };
    if (part === 'first' || part === 'last') {
      let name = squash(v);
      const title = TITLE.exec(name);
      if (title) name = name.slice(title[0].length);
      if (name.includes(',')) return { refuse: 'The name has a comma, so which part is which isn’t clear' };
      const ws = name.split(' ').filter(Boolean);
      if (ws.length < 2) return { refuse: 'The name is one word: whether it is a first or last name isn’t clear' };
      if (ws.length > 2) return { refuse: `The name is ${ws.length} words: which are the ${part} name isn’t clear` };
      return { value: part === 'first' ? ws[0] : ws[1], note: `the ${part} name from ${squash(v)}, ${said}` };
    }
    if (type === 'date') {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
      if (!m) return { refuse: 'Not a whole date' };
      return { value: { day: m[3], month: m[2], year: m[1] }[part], note: `the ${part} from ${v}, ${said}` };
    }
    const m = /^(\d+)\.(\d{2})$/.exec(v);
    if (!m) return { refuse: 'Not an amount in pounds and pence' };
    return part === 'pounds' ? { value: String(Number(m[1])), note: `the pounds of ${v}, ${said}` } : { value: m[2], note: `the pence of ${v}, ${said}` };
  }

  // Whole pounds by the template's rule: down, nearest (a half up) or up.
  function roundOf(rule, value, type) {
    if (type !== 'money') return { refuse: 'The template rounds it, and it isn’t an amount of money' };
    const m = /^(\d+)\.(\d{2})$/.exec(String(value));
    if (!m) return { refuse: 'Not an amount of pounds and pence above nothing' };
    const pence = Number(m[1]) * 100 + Number(m[2]);
    const out = String(rule === 'down' ? Math.floor(pence / 100) : rule === 'up' ? Math.ceil(pence / 100) : Math.floor((pence + 50) / 100));
    if (m[2] === '00') return { value: out, note: `${value} as whole pounds` };
    return { value: out, note: `${value} rounded ${rule === 'nearest' ? 'to the nearest pound' : `${rule} to whole pounds`}, ${said}` };
  }

  // The box's words for the case's value, from the template's map: by the value or as it is shown. A value the map
  // doesn't have is refused: never guessed.
  function mapOf(map, value, shown) {
    const want = [value, shown].map(mapKey);
    const hit = Object.entries(map || {}).find(([k]) => want.includes(mapKey(k)));
    if (!hit) return { refuse: `The template doesn’t say what to put here for “${squash(shown ?? value)}”` };
    return { value: String(hit[1]), note: `for ${squash(shown ?? value)}, ${said}` };
  }

  /**
   * A fill item's rule applied to a value: null (no rule), { value, note } or { refuse }. The value as Power Loader
   * keeps it for its type (money with two decimals, a date as YYYY-MM-DD, Yes or No), and shown as it shows it.
   */
  function ruleValue(item, value, type, shown = value, patterns = {}) {
    if (item.part !== undefined) return partOf(item.part, value, type);
    if (item.round !== undefined) return roundOf(item.round, value, type);
    if (item.map !== undefined) return mapOf(item.map, value, shown);
    if (item.pattern !== undefined) return patternRule(item.pattern, value, shown, patterns);
    return null;
  }

  // ---- named patterns (powerloader-profile/4, a flow's patterns): a regex that a value must match, and what is
  // written from it. { match, write?, examples?: [{ value, out }] }. write is $0 (the whole match), $1 to $9 or
  // $<name> (a group), and at most 6 characters of letters and - _ . between them, as a link's prefix: so a pattern
  // can't add a / ? # or % to an address, or hold a case's value. A value that doesn't match has no result, never
  // itself.
  const PATTERN_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
  const PATTERN_MAX = 200;
  const PATTERNS_MAX = 20;
  const EXAMPLES_MAX = 5;
  const WRITE_PART = /\$(?:(\d)|<([A-Za-z][A-Za-z0-9_]*)>)/g;
  const engine = () => (regex && typeof regex.compile === 'function' ? regex : typeof regex === 'function' ? regex() : null);
  const compiled = new Map();
  /** The pattern's match compiled, or { error } in plain words. */
  function compileMatch(match) {
    const RE = engine();
    if (!RE) return { error: 'patterns can’t run here: the regex engine isn’t loaded' };
    if (compiled.has(match)) return compiled.get(match);
    let out;
    try { out = { re: RE.compile(match) }; } catch (e) { out = { error: `isn’t a pattern: ${String(e?.message || e).replace(/^error parsing regexp:\s*/, '')}` }; }
    if (compiled.size > 200) compiled.clear();
    compiled.set(match, out);
    return out;
  }
  /** The parts of a write: [{ group: n | name } | { text }]. */
  function writeParts(write) {
    const out = [];
    let at = 0;
    for (const m of String(write).matchAll(WRITE_PART)) {
      if (m.index > at) out.push({ text: write.slice(at, m.index) });
      out.push({ group: m[1] !== undefined ? Number(m[1]) : m[2] });
      at = m.index + m[0].length;
    }
    if (at < write.length) out.push({ text: write.slice(at) });
    return out;
  }
  /** Problems with a pattern's write, given its compiled match. */
  function writeErrors(write, re) {
    if (write === undefined) return [];
    if (typeof write !== 'string' || !write) return ['“write” must be text such as $1'];
    const parts = writeParts(write);
    const text = parts.filter((p) => p.text !== undefined).map((p) => p.text).join('');
    const out = [];
    if (!parts.some((p) => p.group !== undefined)) out.push('“write” must use the match: $0, $1 to $9 or $<name>');
    if (text.length > 6 || /[^A-Za-z._-]/.test(text)) out.push('“write” may add only letters and - _ . around the groups, at most 6 in all');
    if (re) {
      const count = re.groupCount();
      const names = re.namedGroups?.() || {};
      for (const p of parts) {
        if (typeof p.group === 'number' && p.group > count) out.push(`“write” uses $${p.group}, and the pattern has ${count ? `only ${count} group${count === 1 ? '' : 's'}` : 'no groups'}`);
        if (typeof p.group === 'string' && !Object.hasOwn(names, p.group)) out.push(`“write” uses $<${p.group}>, which the pattern doesn’t name`);
      }
    }
    return out;
  }
  /** A value through a pattern: what it writes, or null when it doesn't match (or can't run). */
  function applyPattern(def, value) {
    const v = String(value);
    if (!def || typeof def.match !== 'string' || v.length > PATTERN_MAX) return null;
    const c = compileMatch(def.match);
    if (!c.re) return null;
    const m = c.re.matcher(v);
    if (!m.find()) return null;
    const parts = writeParts(def.write === undefined ? '$0' : String(def.write));
    let out = '';
    for (const p of parts) {
      if (p.text !== undefined) { out += p.text; continue; }
      let g = null;
      try { g = m.group(p.group); } catch { return null; }
      out += g ?? '';
    }
    return out;
  }
  /** Problems with one named pattern, [] for none: its name, match, write and made-up examples (run as tests). */
  function patternErrors(name, def) {
    const at = `the pattern ${name}`;
    if (!PATTERN_NAME.test(String(name))) return [`${String(name).slice(0, 40) || 'A pattern'}: a pattern’s name is letters and digits, starting with a letter`];
    if (!def || typeof def !== 'object' || Array.isArray(def)) return [`${at} must be { match, write }`];
    const out = [];
    for (const k of Object.keys(def)) if (!['match', 'write', 'examples'].includes(k)) out.push(`${at}: “${k}” isn’t part of a pattern`);
    if (typeof def.match !== 'string' || !def.match) return out.concat(`${at} needs “match”, the pattern`);
    if (def.match.length > PATTERN_MAX) return out.concat(`${at}: “match” is at most ${PATTERN_MAX} characters`);
    const c = compileMatch(def.match);
    if (c.error) return out.concat(`${at} ${c.error}`);
    out.push(...writeErrors(def.write, c.re).map((e) => `${at}: ${e}`));
    if (def.examples !== undefined) {
      if (!Array.isArray(def.examples) || def.examples.length > EXAMPLES_MAX) out.push(`${at}: “examples” is a list of at most ${EXAMPLES_MAX}`);
      else if (!out.length) {
        def.examples.forEach((x, i) => {
          if (!x || typeof x !== 'object' || typeof x.value !== 'string' || !(typeof x.out === 'string' || x.out === null) || x.value.length > PATTERN_MAX || (x.out || '').length > PATTERN_MAX) {
            out.push(`${at}: example ${i + 1} must be { value, out }, out null for a value it doesn’t match`);
            return;
          }
          const got = applyPattern(def, x.value);
          if (got !== x.out) out.push(`${at}: the example “${x.value}” gives ${got == null ? 'nothing (no match)' : `“${got}”`}, not ${x.out == null ? 'nothing' : `“${x.out}”`}`);
        });
      }
    }
    return out;
  }
  /** Problems with a set of patterns ({ name: def }), [] for none. */
  function patternsErrors(patterns) {
    if (patterns === undefined) return [];
    if (!patterns || typeof patterns !== 'object' || Array.isArray(patterns)) return ['“patterns” must be { name: { match, write } }'];
    const names = Object.keys(patterns);
    if (names.length > PATTERNS_MAX) return [`at most ${PATTERNS_MAX} patterns`];
    return names.flatMap((n) => patternErrors(n, patterns[n]));
  }
  // A fill item's pattern: what it writes from the value, or refused when the value doesn't match.
  function patternRule(name, value, shown, patterns) {
    const def = patterns && Object.hasOwn(patterns, name) ? patterns[name] : null;
    if (!def) return { refuse: `The template’s pattern ${name} is missing` };
    const out = applyPattern(def, value);
    if (out == null || out === '') return { refuse: `${squash(shown ?? value)} doesn’t fit the pattern ${name}` };
    return { value: out, note: `from ${squash(shown ?? value)} by the pattern ${name}, ${said}` };
  }

  // ---- a link's filters
  /**
   * The filters a link's {name|…} may have, each a function of the value as text:
   *   path         slashes as folders: HSG/2026/7 is three parts of the address, each encoded on its own
   *   digits       the digits only: HH-37571 → 37571
   *   pad:n        zeros in front up to n characters: 37571 → 0037571 (n from 1 to 20)
   *   unpad        no zeros in front: 0037571 → 37571
   *   upper, lower the letters' case
   *   nospace      no spaces: AB 12 34 → AB1234
   *   prefix:T     T in front, unless the value already starts with it: 37571 → HH-37571
   *   noprefix:T   without T in front, when it is there: HH-37571 → 37571
   *   re:name      what the named pattern writes from it: QQ123456C → 123456; nothing when it doesn't match
   */
  const LINK_FILTERS = {
    path: null, // applied when the value is encoded (encodeLinkValue)
    digits: (v) => v.replace(/\D/g, ''),
    pad: (v, n) => v.padStart(n, '0'),
    unpad: (v) => v.replace(/^0+(?=.)/, ''),
    upper: (v) => v.toUpperCase(),
    lower: (v) => v.toLowerCase(),
    nospace: (v) => v.replace(/\s+/g, ''),
    prefix: (v, t) => (v.startsWith(t) ? v : `${t}${v}`),
    noprefix: (v, t) => (v.startsWith(t) ? v.slice(t.length) : v),
    re: null, // applied with the flow's patterns (filterSteps)
  };
  const parseLinkFilter = (f) => { const i = f.indexOf(':'); return i < 0 ? { name: f.trim(), arg: null } : { name: f.slice(0, i).trim(), arg: f.slice(i + 1) }; };
  // A value that is only dots is a "." or ".." part of an address once filled in: the URL parser would go up a folder.
  const DOTS = /^\.+$/;

  /**
   * A value through a link's filters, one by one: [{ filter, out }], out null where a filter gives nothing (the rest
   * aren't run), and path: whether the value's slashes are folders. patterns: the flow's, for re:name.
   */
  function filterSteps(value, spec, patterns = {}) {
    let v = String(value);
    let path = false;
    const steps = [];
    for (const f of spec ? spec.split('|').slice(1) : []) {
      const { name, arg } = parseLinkFilter(f);
      if (name === 'path') { path = true; steps.push({ filter: f, out: v }); continue; }
      if (!Object.hasOwn(LINK_FILTERS, name)) { steps.push({ filter: f, out: null }); return { steps, path }; }
      if (name === 're') v = applyPattern(patterns && Object.hasOwn(patterns, arg) ? patterns[arg] : null, v);
      else v = LINK_FILTERS[name](v, name === 'pad' ? Number(arg) : arg);
      steps.push({ filter: f, out: v === '' ? null : v });
      if (v == null || v === '') return { steps, path };
    }
    return { steps, path };
  }

  /**
   * A value for a link's {name|…}: its filters applied and encoded, or null when they can't give one (the link isn't
   * made, as for a value that is missing): nothing left, only dots, a pattern it doesn't match, or with path a part
   * that is empty, only dots or has a backslash (which some servers read as a /).
   */
  function encodeLinkValue(value, spec, patterns = {}) {
    const { steps, path } = filterSteps(value, spec, patterns);
    const last = steps.length ? steps[steps.length - 1].out : String(value);
    if (last == null || last === '') return null;
    const v = last;
    if (!path) return DOTS.test(v) && spec && spec.includes('|') ? null : encodeURIComponent(v);
    const parts = v.split('/');
    if (parts.some((x) => !x || DOTS.test(x) || x.includes('\\'))) return null;
    return parts.map(encodeURIComponent).join('/');
  }

  return {
    money, isoDate, yesNo, asKept, partFits, ruleValue, LINK_FILTERS, parseLinkFilter, DOTS, encodeLinkValue, filterSteps,
    PATTERN_NAME, PATTERN_MAX, PATTERNS_MAX, EXAMPLES_MAX, applyPattern, patternErrors, patternsErrors, writeParts,
  };
}

const rules = valueRules((s) => globalThis.PowerLoaderExtract?.parseDate?.(s) ?? null, () => RE2JS);
export const {
  money, isoDate, yesNo, asKept, partFits, ruleValue, LINK_FILTERS, parseLinkFilter, DOTS, encodeLinkValue, filterSteps,
  PATTERN_NAME, PATTERN_MAX, PATTERNS_MAX, EXAMPLES_MAX, applyPattern, patternErrors, patternsErrors, writeParts,
} = rules;
