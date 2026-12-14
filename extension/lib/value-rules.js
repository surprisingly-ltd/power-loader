// How a value is written another way: a fill template's rule for its box (powerloader-profile/3: a part, whole pounds,
// the box's words) and a link's filters ({name|digits|pad:7}). Pure, with no imports, and all inside valueRules() so
// that the Playwright export ships this very code (lib/playwright-export.js puts valueRules.toString() in
// powerloader.ts): an exported script fills what Power Loader fills, and refuses what it refuses.

/**
 * The rules, made with the date reader to use (lib/extract.js parseDate() in Power Loader; none in an exported
 * script, which then takes dates as YYYY-MM-DD only).
 */
export function valueRules(parseDate = null) {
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
  function ruleValue(item, value, type, shown = value) {
    if (item.part !== undefined) return partOf(item.part, value, type);
    if (item.round !== undefined) return roundOf(item.round, value, type);
    if (item.map !== undefined) return mapOf(item.map, value, shown);
    return null;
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
  };
  const parseLinkFilter = (f) => { const i = f.indexOf(':'); return i < 0 ? { name: f.trim(), arg: null } : { name: f.slice(0, i).trim(), arg: f.slice(i + 1) }; };
  // A value that is only dots is a "." or ".." part of an address once filled in: the URL parser would go up a folder.
  const DOTS = /^\.+$/;

  /**
   * A value for a link's {name|…}: its filters applied and encoded, or null when they can't give one (the link isn't
   * made, as for a value that is missing): nothing left, only dots, or with path a part that is empty, only dots or
   * has a backslash (which some servers read as a /).
   */
  function encodeLinkValue(value, spec) {
    let v = String(value);
    let path = false;
    for (const f of spec ? spec.split('|').slice(1) : []) {
      const { name, arg } = parseLinkFilter(f);
      if (name === 'path') { path = true; continue; }
      const fn = LINK_FILTERS[name];
      if (!fn) return null;
      v = fn(v, name === 'pad' ? Number(arg) : arg);
    }
    if (v === '') return null;
    if (!path) return DOTS.test(v) && spec && spec.includes('|') ? null : encodeURIComponent(v);
    const parts = v.split('/');
    if (parts.some((x) => !x || DOTS.test(x) || x.includes('\\'))) return null;
    return parts.map(encodeURIComponent).join('/');
  }

  return { money, isoDate, yesNo, asKept, partFits, ruleValue, LINK_FILTERS, parseLinkFilter, DOTS, encodeLinkValue };
}

const rules = valueRules((s) => globalThis.PowerLoaderExtract?.parseDate?.(s) ?? null);
export const { money, isoDate, yesNo, asKept, partFits, ruleValue, LINK_FILTERS, parseLinkFilter, DOTS, encodeLinkValue } = rules;
