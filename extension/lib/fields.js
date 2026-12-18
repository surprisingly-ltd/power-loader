// Case fields: types, validation and comparison. The library defines each field once
// (fields.json) and forms list which fields they need. Pure functions, no browser APIs.

import { isoDate, money, yesNo } from './value-rules.js';

export const TYPES = ['text', 'longtext', 'date', 'money', 'number', 'nino', 'postcode', 'phone', 'email', 'choice', 'boolean'];

// Identity fields decide "this may be a different person". A library field can opt in with identity: true.
export const DEFAULT_IDENTITY = ['firstName', 'lastName', 'dob', 'nino', 'clientId'];

// Shape only: the allocation rules would reject QQ, the prefix HMRC reserves for examples and tests.
const NINO = /^[A-Z]{2}\d{6}[A-D]$/;
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const squash = (v) => String(v).trim().replace(/\s+/g, ' ');

export function typeOf(def) {
  return def && TYPES.includes(def.type) ? def.type : def && def.options ? 'choice' : 'text';
}


/**
 * Check a value against its field definition. Returns { ok, value, error }: value is the
 * normalised form (ISO dates, money with two decimals, matched option), or the input when invalid.
 */
export function validateValue(def, raw) {
  if (raw === null || raw === undefined || squash(raw) === '') return { ok: false, value: null, error: 'Empty' };
  const type = typeOf(def);
  const s = squash(raw);
  const bad = (error) => ({ ok: false, value: s, error });
  switch (type) {
    case 'date': {
      const iso = isoDate(s);
      return iso ? { ok: true, value: iso } : bad('Not a date');
    }
    case 'money': {
      const m = money(raw);
      return m === null ? bad('Not an amount of money') : { ok: true, value: m };
    }
    case 'number':
      return /^-?\d+(\.\d+)?$/.test(s.replace(/,/g, '')) ? { ok: true, value: s.replace(/,/g, '') } : bad('Not a number');
    case 'nino': {
      const n = s.replace(/\s+/g, '').toUpperCase();
      return NINO.test(n) ? { ok: true, value: s.toUpperCase() } : bad('Not a National Insurance number');
    }
    case 'postcode': {
      const p = s.replace(/\s+/g, '').toUpperCase();
      return POSTCODE.test(p) ? { ok: true, value: `${p.slice(0, -3)} ${p.slice(-3)}` } : bad('Not a UK postcode');
    }
    case 'phone': {
      const digits = s.replace(/[\s()-]/g, '').replace(/^\+44/, '0');
      return /^0\d{9,10}$/.test(digits) ? { ok: true, value: s } : bad('Not a UK phone number');
    }
    case 'email':
      return EMAIL.test(s) ? { ok: true, value: s } : bad('Not an email address');
    case 'boolean': {
      // A field that reads its first word (flow 2, from a procedure 2's yes/no: yesNoFirst): a page that says when
      // or why after it ("Yes, since 14 Jul 2026") still says yes; one that says it ended ("Yes, until …") is to fix.
      const first = def?.yesNoFirst === true && !/\b(until|ended|expired|stopped)\b/i.test(s) ? (/^yes,\s/i.test(s) ? 'Yes' : /^no,\s/i.test(s) ? 'No' : null) : null;
      const b = yesNo(s) || first;
      return b ? { ok: true, value: b } : bad('Not yes or no');
    }
    case 'choice': {
      // No options to choose from (a procedure's value says it is a choice, and only its note says of what): as written.
      if (!def.options?.length) return { ok: true, value: s };
      const hit = (def.options || []).find((o) => o.toLowerCase() === s.toLowerCase());
      return hit ? { ok: true, value: hit } : bad(`Choose one of: ${(def.options || []).join(', ')}`);
    }
    default:
      return { ok: true, value: typeof raw === 'string' ? raw.trim() : s };
  }
}

// The comparison key for agreement and conflicts: case, spacing and formatting don't count.
export function norm(def, v) {
  if (v === null || v === undefined) return '';
  const type = typeOf(def);
  const checked = validateValue(def, v);
  if (checked.ok && ['date', 'money', 'boolean', 'choice'].includes(type)) return String(checked.value).toLowerCase();
  let s = squash(v).toLowerCase();
  if (['nino', 'postcode', 'phone'].includes(type) || def?.ns) s = s.replace(/\s+/g, '');
  return s;
}

export function display(def, v) {
  if (v === null || v === undefined || v === '') return '';
  const type = typeOf(def);
  if (type === 'date') {
    const iso = isoDate(v);
    if (!iso) return String(v);
    const [y, m, d] = iso.split('-').map(Number);
    return `${d} ${MON[m - 1]} ${y}`;
  }
  if (type === 'money') {
    const m = money(v);
    return m === null ? String(v) : `£${Number(m).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return String(v);
}

/**
 * The ways a date (YYYY-MM-DD) is written in a letter or on a page: 3 Mar 2026, 03/03/2026, 3/3/2026, 3 March 2026.
 * Shared by the privacy check (lib/privacy-detect.js) and finding a case's values in an example (lib/template-scan.js).
 */
export function dateVariants(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return [];
  const [y, m, d] = String(iso).split('-');
  return [display({ type: 'date' }, iso), `${d}/${m}/${y}`, `${Number(d)}/${Number(m)}/${y}`, new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })];
}

export const RULE_KINDS = ['before', 'after', 'below', 'above', 'equals'];

// A rule's limit in its default message: money with two decimals and commas, as "100,000.00".
const limitText = (def, n) => (typeOf(def) === 'money'
  ? Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : Number(n).toLocaleString('en-GB', { maximumFractionDigits: 10 }));

const own = (obj, k) => obj != null && typeof k === 'string' && Object.hasOwn(obj, k);

/**
 * Library rules on a form's values. Each rule: { field, message?, and one or more of: before | after: a field key
 * or "today" (dates, compared as ISO strings); below | above: a number (money and number fields, compared as
 * numbers: as strings "99.00" would be more than "100000.00"); equals: a string (compared as norm() compares) }.
 * Each kind a rule has is checked: a date between two bounds is { field, after, before }. values: { key:
 * normalised value } for settled, valid fields. A kind with a missing side is skipped. fields: the field
 * definitions, for their names in a rule's default message, as "Claim amount must be less than 100,000.00";
 * a message that isn't text is ignored for the default. Returns [{ field, keys, message }].
 */
export function checkRules(rules, values, today, fields = {}) {
  const out = [];
  const name = (k) => (own(fields, k) && fields[k]?.label) || k;
  for (const r of rules || []) {
    const a = own(values, r?.field) ? values[r.field] : undefined;
    if (!a) continue;
    const def = own(fields, r.field) ? fields[r.field] : undefined;
    const problem = (keys, words) => out.push({ field: r.field, keys, message: typeof r.message === 'string' && r.message ? r.message : `${name(r.field)} must be ${words}` });
    for (const kind of RULE_KINDS.filter((k) => r[k] !== undefined)) {
      const v = r[kind];
      if (kind === 'below' && !(Number(a) < v)) problem([r.field], `less than ${limitText(def, v)}`);
      if (kind === 'above' && !(Number(a) > v)) problem([r.field], `more than ${limitText(def, v)}`);
      if (kind === 'equals' && norm(def, a) !== norm(def, v)) problem([r.field], v);
      if (kind === 'before' || kind === 'after') {
        const b = v === 'today' ? today : own(values, v) ? values[v] : undefined;
        if (b && !(kind === 'before' ? a < b : a > b)) problem([r.field, v].filter((k) => k !== 'today'), `${kind} ${v === 'today' ? 'today' : name(v)}`);
      }
    }
  }
  return out;
}

/**
 * Problems with one rule (checkRules()), against the library's field definitions: a field that isn't one, no
 * kind, or a kind's value that is wrong. Other keys, and a message that isn't text, are ignored.
 */
export function ruleErrors(r, fields) {
  const SHAPE = 'must be { field, before | after | below | above | equals, message? }';
  if (r === null || typeof r !== 'object' || Array.isArray(r) || !own(fields, r.field)) return [SHAPE];
  const kinds = RULE_KINDS.filter((k) => r[k] !== undefined);
  if (!kinds.length) return [SHAPE];
  const def = fields[r.field];
  const type = typeOf(def);
  const errors = [];
  for (const kind of kinds) {
    const v = r[kind];
    if (kind === 'before' || kind === 'after') {
      if (v !== 'today' && !own(fields, v)) errors.push(`"${kind}" must be a field or "today"`);
    } else if (kind === 'equals') {
      if (typeof v !== 'string') errors.push('"equals" must be a string');
      else if (Array.isArray(def.options) && def.options.length && !def.options.includes(v)) errors.push(`"equals": ${JSON.stringify(v)} isn’t one of ${r.field}’s options (${def.options.join(', ')})`);
    } else if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`"${kind}" must be a number`);
    else if (!['money', 'number'].includes(type)) errors.push(`"${kind}" is for money and number fields, and ${r.field} is ${type}`);
  }
  return errors;
}

export function validateFieldDefs(fields) {
  const errors = [];
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return ['"fields" must be an object of field definitions'];
  for (const [key, def] of Object.entries(fields)) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) errors.push(`fields.${key}: key must be an identifier`);
    if (!def || typeof def !== 'object') { errors.push(`fields.${key} must be an object`); continue; }
    if (typeof def.label !== 'string' || !def.label.trim()) errors.push(`fields.${key}.label must be a non-empty string`);
    if (def.type !== undefined && !TYPES.includes(def.type)) errors.push(`fields.${key}: unknown type "${def.type}"`);
    if (def.options !== undefined && !(Array.isArray(def.options) && def.options.every((o) => typeof o === 'string'))) errors.push(`fields.${key}.options must be a list of strings`);
    if (def.accepts !== undefined && !(Array.isArray(def.accepts) && def.accepts.every((o) => typeof o === 'string'))) errors.push(`fields.${key}.accepts must be a list of placeholder categories`);
    // A list's column (lib/lists.js): the item it is one for each of.
    if (def.each !== undefined && !(typeof def.each === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(def.each))) errors.push(`fields.${key}.each must be the id of what the list is of, such as householdMember`);
  }
  return errors;
}
