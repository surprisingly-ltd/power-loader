// What a flow works out (docs/plans/worked-out-logic.md): a condition comparing an amount or a date, "either … or",
// and values worked out from others (an age, a total, a date some days on, today). The case works them out; the
// caseworker can always change what was worked out. Pure functions, no browser APIs.

import { display, typeOf, validateValue } from './fields.js';
import { isList } from './lists.js';

/** The comparisons: an amount (money, number) is above, below, at least or at most; a date before, after, on or after (atLeast) or on or before (atMost). */
export const COMPARE = ['above', 'below', 'atLeast', 'atMost', 'before', 'after'];
const FOR = { number: ['above', 'below', 'atLeast', 'atMost'], date: ['before', 'after', 'atLeast', 'atMost'] };
/** At most this many reasons in an "either … or". */
export const MAX_ANY = 10;
/** A worked-out value may be a list of ways to work it out, the first that can be: at most this many. */
export const MAX_WAYS = 3;
export const DERIVE_KINDS = ['age', 'sum', 'addDays', 'today', 'choose', 'count', 'min', 'max'];
/** The ways that work a value out from a list's column (lib/lists.js): how many rows have it, the least, the most. */
export const LIST_KINDS = ['count', 'min', 'max'];
export const MAX_SUM = 20;
export const MAX_DAYS = 3660;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');

/** 'number' for money and number, 'date' for a date, else null: what a type can be compared as. */
export const comparedAs = (type) => (['money', 'number'].includes(type) ? 'number' : type === 'date' ? 'date' : null);
/** Can a value of this type be compared this way? */
export const compareFits = (type, is) => (FOR[comparedAs(type)] || []).includes(is);

/** Today on this computer, as an ISO date. */
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** An ISO date n days on (or back, n < 0). */
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
/** Whole years from an ISO date of birth to an ISO date. */
export function ageOn(dob, on) {
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = on.split('-').map(Number);
  const age = Y - y - (M < m || (M === m && D < d) ? 1 : 0);
  // A date of birth after the day, or one no one alive has, is a mistake: no age, so the caseworker is asked.
  return age >= 0 && age <= MAX_AGE ? age : null;
}
/** The oldest age worked out: older, the date of birth is taken to be wrong. */
export const MAX_AGE = 130;

/** Does a hold against b? Both numbers, or both ISO dates. */
export function compare(a, is, b) {
  if (is === 'above' || is === 'after') return a > b;
  if (is === 'below' || is === 'before') return a < b;
  if (is === 'atLeast') return a >= b;
  if (is === 'atMost') return a <= b;
  return false;
}

// ------------------------------------------------------------------ conditions

/** Is it a condition of the new kinds: a comparison, or "either … or"? */
export const isCompare = (w) => isObj(w) && COMPARE.includes(w.is);
export const isAny = (w) => isObj(w) && Array.isArray(w.any);
/** A comparison's other side, when it is another field: its key, else null. */
export const otherField = (w) => (isObj(w?.value) && typeof w.value.field === 'string' ? w.value.field : null);

/** Every field a condition (or a list, or an "either … or") reads, the other side of a comparison included. */
export function conditionFields(when) {
  const out = [];
  for (const w of Array.isArray(when) ? when : when ? [when] : []) {
    if (isAny(w)) out.push(...conditionFields(w.any));
    else if (isObj(w) && typeof w.field === 'string') { out.push(w.field); if (otherField(w)) out.push(otherField(w)); }
  }
  return [...new Set(out)];
}

/**
 * Problems with a comparison or an "either … or" (the other kinds are journey.js whenErrors()'s): a comparison
 * { field, is, value } on a money or number field with a number or another such field, or on a date field with an ISO
 * date, "today" or another date field; { any: [2 to MAX_ANY conditions] }, none of them an "either … or" itself.
 * one(w, at) checks a condition of any other kind.
 */
export function logicErrors(w, at, fields, one) {
  if (isAny(w)) {
    if (Object.keys(w).some((k) => k !== 'any') || w.any.length < 2 || w.any.length > MAX_ANY) return [`${at} must be { any: [2 to ${MAX_ANY} conditions] }`];
    return w.any.flatMap((x, i) => (isAny(x) ? [`${at}.any[${i}] can’t be an “either … or” itself`] : one(x, `${at}.any[${i}]`)));
  }
  if (!isObj(w) || typeof w.field !== 'string' || !COMPARE.includes(w.is) || Object.keys(w).some((k) => !['field', 'is', 'value'].includes(k))) return [`${at} must be { field, is: "${COMPARE.join('" | "')}", value }`];
  if (!Object.hasOwn(fields, w.field)) return [`${at} uses ${w.field}, which isn’t a field`];
  if (isList(fields[w.field])) return [listCompared(at, w.field)];
  if (otherField(w) && Object.hasOwn(fields, otherField(w)) && isList(fields[otherField(w)])) return [listCompared(at, otherField(w))];
  const type = typeOf(fields[w.field]);
  if (!compareFits(type, w.is)) return [`${at} compares ${w.field} (${type}) with ${w.is}: ${comparedAs(type) ? `a ${comparedAs(type)} can be ${FOR[comparedAs(type)].join(', ')}` : 'only money, numbers and dates are compared'}`];
  const other = otherField(w);
  if (other) {
    if (!Object.hasOwn(fields, other)) return [`${at} compares with ${other}, which isn’t a field`];
    if (comparedAs(typeOf(fields[other])) !== comparedAs(type)) return [`${at} compares ${w.field} (${type}) with ${other} (${typeOf(fields[other])})`];
    if (other === w.field) return [`${at} compares ${w.field} with itself`];
    return [];
  }
  if (comparedAs(type) === 'number' && !(typeof w.value === 'number' && Number.isFinite(w.value))) return [`${at}: the value must be a number, or { field } of another amount`];
  if (comparedAs(type) === 'date' && !(w.value === 'today' || (typeof w.value === 'string' && ISO.test(w.value) && validateValue({ type: 'date' }, w.value).ok))) return [`${at}: the value must be a date (YYYY-MM-DD), "today", or { field } of another date`];
  return [];
}

/** A list's column compared: a row's value isn't the case's, so compare a value worked out from it. */
export const listCompared = (at, key) => `${at} compares ${key}, a list's value (one for each row): compare a value worked out from it, its sum, count, least or most`;

/**
 * Does a comparison hold for the case? true, false, or null when a side has no settled, valid value yet. get(key)
 * gives a field's state (case.js fieldState()); today an ISO date.
 */
export function compareHolds(w, fields, get, today) {
  const def = fields[w.field];
  const as = comparedAs(typeOf(def));
  const side = (key) => { const st = get(key); return st && st.valid && st.normalised != null ? st.normalised : null; };
  const a = side(w.field);
  const other = otherField(w);
  const b = other ? side(other) : w.value === 'today' ? today : w.value;
  if (a == null || b == null) return null;
  return as === 'number' ? compare(Number(a), w.is, Number(b)) : compare(String(a), w.is, String(b));
}

const WORDS = {
  number: { above: 'Over', below: 'Under', atLeast: 'or more', atMost: 'or less' },
  date: { before: 'Before', after: 'After', atLeast: 'On or after', atMost: 'On or before' },
};
const PHRASE = {
  number: { above: 'over', below: 'under', atLeast: 'at least', atMost: 'at most' },
  date: { before: 'before', after: 'after', atLeast: 'on or after', atMost: 'on or before' },
};
const NOT = { above: 'atMost', below: 'atLeast', atLeast: 'below', atMost: 'above', before: 'atLeast', after: 'atMost' };

/**
 * A comparison in words, as the caseworker reads it: "Over £500", "66 or more", "Before 1 Jan 2026", and against
 * another value "Arrears now under Arrears". not: its opposite ("£500 or less"). label(key) names a field.
 */
export function compareText(w, fields, label, { not = false } = {}) {
  const def = fields[w.field];
  const as = comparedAs(typeOf(def));
  const is = not ? NOT[w.is] : w.is;
  const other = otherField(w);
  // Against another value, both are named: "Arrears now under Arrears".
  if (other) return `${label(w.field)} ${PHRASE[as]?.[is] || is} ${label(other)}`;
  // A whole amount of money without its pence: "Over £500", not "Over £500.00".
  const b = w.value === 'today' ? 'today' : display(def, w.value).replace(/^(£[\d,]+)\.00$/, '$1');
  const word = WORDS[as]?.[is] || is;
  if (as === 'number' && ['atLeast', 'atMost'].includes(is)) return `${b} ${word}`;
  return `${word} ${b}`;
}

// ------------------------------------------------------------------ worked-out values

/** A field's ways of being worked out: none, the one, or the list (the first that can be). */
export const waysOf = (derive) => (Array.isArray(derive) ? derive : isObj(derive) ? [derive] : []);
/** The kind of one way: 'age' | 'sum' | 'addDays' | 'today' | 'choose' | 'count' | 'min' | 'max', or null when it isn't exactly one. */
export const wayKind = (d) => { const k = isObj(d) ? DERIVE_KINDS.filter((x) => x in d) : []; return k.length === 1 ? k[0] : null; };

/** The fields one way reads. */
export function waySources(d) {
  const kind = wayKind(d);
  if (kind === 'age') return typeof d.age === 'string' ? [d.age] : [];
  if (kind === 'sum') return Array.isArray(d.sum) ? d.sum.filter((x) => typeof x === 'string') : [];
  if (kind === 'addDays') return Array.isArray(d.addDays) && typeof d.addDays[0] === 'string' && d.addDays[0] !== 'today' ? [d.addDays[0]] : [];
  if (kind === 'choose') return Array.isArray(d.choose) ? [...new Set(d.choose.flatMap((x) => conditionFields(x?.when)))] : [];
  if (LIST_KINDS.includes(kind)) return typeof d[kind] === 'string' ? [d[kind]] : [];
  return [];
}
/** Every field a worked-out field reads, in all its ways. */
export const deriveSources = (derive) => [...new Set(waysOf(derive).flatMap(waySources))];

// The type a way gives: an age is a number, a sum money when any of its parts is, a date a date, a choice one of the
// field's options.
const wayType = (d, fields) => {
  const kind = wayKind(d);
  if (kind === 'age') return 'number';
  if (kind === 'sum') return waySources(d).some((k) => typeOf(fields[k]) === 'money') ? 'money' : 'number';
  if (kind === 'choose') return 'choice';
  if (kind === 'count') return 'number';
  if (kind === 'min' || kind === 'max') return typeOf(fields[d[kind]]);
  return 'date';
};

/**
 * Problems with the fields' worked-out values (`derive`), each a sentence: a way of a kind this version knows, on a
 * field of the type it gives, from fields that are of the type it needs, and no field worked out from itself, even
 * through others. whenErrors(when, at) checks a choice's conditions.
 */
export function deriveErrors(fields, whenErrors) {
  const errors = [];
  for (const [key, f] of Object.entries(fields || {})) {
    if (!isObj(f) || f.derive === undefined) continue;
    const at = `fields.${key}.derive`;
    // A list's column is each row's own value: what is worked out from it is a value of the case.
    if (isList(f)) { errors.push(`${at}: a list's value (each) isn't worked out: work out a value from it instead`); continue; }
    const ways = waysOf(f.derive);
    if (!ways.length || (Array.isArray(f.derive) && ways.length > MAX_WAYS)) { errors.push(`${at} must be a way to work it out, or a list of 1 to ${MAX_WAYS}`); continue; }
    const type = typeOf(f);
    ways.forEach((d, i) => {
      const where = Array.isArray(f.derive) ? `${at}[${i}]` : at;
      const kind = wayKind(d);
      if (!kind || Object.keys(d).length !== 1) { errors.push(`${where} must be one of { age }, { sum }, { addDays }, { today: true }, { count }, { min }, { max } or { choose }`); return; }
      const src = (k) => (Object.hasOwn(fields, k) ? typeOf(fields[k]) : null);
      const listed = (k) => typeof k === 'string' && Object.hasOwn(fields, k) && isList(fields[k]);
      // Only a sum, a count, the least and the most read a list: any other way reads one value.
      if (!['sum', ...LIST_KINDS].includes(kind) && waySources(d).some(listed)) { errors.push(`${where} reads ${waySources(d).filter(listed).join(', ')}, a list's value (one for each row): only a sum, count, min or max reads a list`); return; }
      if (kind === 'choose') {
        if (ways.length > 1) { errors.push(`${where}: a choice is worked out one way only`); return; }
        const list = Array.isArray(d.choose) ? d.choose : [];
        if (!list.length || list.length > 40) { errors.push(`${where}.choose must be a list of 1 to 40 { option, when }`); return; }
        const options = Array.isArray(f.options) ? f.options : [];
        list.forEach((x, j) => {
          const w = `${where}.choose[${j}]`;
          if (!isObj(x) || typeof x.option !== 'string' || Object.keys(x).some((k) => !['option', 'when'].includes(k))) { errors.push(`${w} must be { option, when }`); return; }
          if (!options.includes(x.option)) errors.push(`${w}: ${JSON.stringify(x.option)} isn’t one of ${key}’s options`);
          if (x.when === undefined && j !== list.length - 1) errors.push(`${w} has no condition, so only the last can be without one (otherwise)`);
          if (x.when !== undefined) errors.push(...whenErrors(x.when, `${w}.when`));
        });
      } else if (kind === 'age') {
        if (src(d.age) !== 'date') errors.push(`${where}: an age is worked out from a date field`);
      } else if (kind === 'sum') {
        // A list's column adds every row: on its own, it is a sum.
        if (!Array.isArray(d.sum) || d.sum.length < (d.sum.some(listed) ? 1 : 2) || d.sum.length > MAX_SUM) errors.push(`${where}: a sum adds 2 to ${MAX_SUM} fields, or a list's value in every row`);
        else if (!d.sum.every((k) => typeof k === 'string' && comparedAs(src(k)) === 'number')) errors.push(`${where}: a sum adds money or number fields`);
      } else if (LIST_KINDS.includes(kind)) {
        if (!listed(d[kind])) errors.push(`${where}: ${kind} is of a list's value (a field with each)`);
        else if (kind !== 'count' && !comparedAs(src(d[kind]))) errors.push(`${where}: the ${kind === 'min' ? 'least' : 'most'} is of money, a number or a date`);
      } else if (kind === 'addDays') {
        const [from, n] = Array.isArray(d.addDays) ? d.addDays : [];
        if (!(Array.isArray(d.addDays) && d.addDays.length === 2) || !(from === 'today' || src(from) === 'date') || !Number.isInteger(n) || Math.abs(n) > MAX_DAYS) errors.push(`${where}: addDays is [a date field or "today", a whole number of days, at most ${MAX_DAYS}]`);
      } else if (d.today !== true) errors.push(`${where}: today is { today: true }`);
      const gives = wayType(d, fields);
      if (kind === 'choose' ? !(Array.isArray(f.options) && f.options.length) : gives !== type) errors.push(`${where} gives ${kind === 'choose' ? 'one of the field’s options, and it has none' : gives}, but ${key} is ${type}`);
    });
  }
  // A field worked out from itself, through any number of others.
  const reads = (k) => (Object.hasOwn(fields || {}, k) && isObj(fields[k]) ? deriveSources(fields[k].derive) : []);
  for (const key of Object.keys(fields || {})) {
    const seen = new Set();
    const stack = [...reads(key)];
    while (stack.length) {
      const k = stack.pop();
      if (k === key) { errors.push(`fields.${key}.derive is worked out from itself`); break; }
      if (seen.has(k)) continue;
      seen.add(k);
      stack.push(...reads(k));
    }
  }
  return errors;
}

/**
 * Work a field out for the case. get(key) gives a field's state (case.js fieldState()); holds(when) whether a
 * condition holds (true, false or null); today an ISO date. Returns { value, from: [keys], reason? } or null when
 * the case doesn't have what it needs yet. A choice is the first option whose condition holds; a condition not judged
 * yet, before one that holds, leaves it not worked out. reason: the words for why ("Over £500").
 */
export function workOut(def, get, holds, today, why = () => '') {
  for (const d of waysOf(def?.derive)) {
    const kind = wayKind(d);
    const val = (k) => { const st = get(k); return st && st.valid && st.normalised != null ? st.normalised : null; };
    // A list's column (lib/lists.js): every row's value, null while a row hasn't a valid one, or there is no row.
    const column = (k) => { const st = get(k); if (!st?.list || st.status !== 'list' || st.rows.some((r) => !r.valid || r.normalised == null || r.clash != null)) return null; return st.rows.map((r) => r.normalised); };
    if (kind === 'today') return { value: today, from: [] };
    if (kind === 'age') { const dob = val(d.age); const age = dob ? ageOn(dob, today) : null; if (age !== null) return { value: String(age), from: [d.age] }; continue; }
    if (kind === 'addDays') {
      const [from, n] = d.addDays;
      const start = from === 'today' ? today : val(from);
      if (start) return { value: addDays(start, n), from: from === 'today' ? [] : [from] };
      continue;
    }
    if (kind === 'sum') {
      const parts = d.sum.flatMap((k) => (get(k)?.list ? (column(k) ?? [null]) : [val(k)]));
      if (parts.some((x) => x == null)) continue;
      const total = parts.reduce((t, x) => t + Number(x), 0);
      return { value: typeOf(def) === 'money' ? total.toFixed(2) : String(Math.round(total * 1e6) / 1e6), from: [...d.sum] };
    }
    if (kind === 'count') {
      const st = get(d.count);
      const n = st?.list ? st.rows.filter((r) => r.value != null).length : 0;
      if (n) return { value: String(n), from: [d.count] };
      continue;
    }
    if (kind === 'min' || kind === 'max') {
      const col = column(d[kind]);
      if (!col) continue;
      // Dates are ISO, compared as text; amounts as numbers.
      const num = !col.every((x) => ISO.test(String(x)));
      const pick = col.reduce((a, b) => { const less = num ? Number(b) < Number(a) : String(b) < String(a); return (kind === 'min') === less ? b : a; });
      return { value: String(pick), from: [d[kind]] };
    }
    if (kind === 'choose') {
      for (const x of d.choose) {
        if (x.when === undefined) return { value: x.option, from: [...new Set(d.choose.flatMap((y) => conditionFields(y.when)))], reason: why(null, d.choose) };
        const h = holds(x.when);
        if (h === null) return null;
        if (h) return { value: x.option, from: conditionFields(x.when), reason: why(x.when) };
      }
      return null;
    }
  }
  return null;
}

// ------------------------------------------------------------------ in words, without a case

/**
 * A condition in words, as the flow builder and the assistant's files show it: "Arrears over £500", "either
 * Employment status is Not working, or Universal Credit is Yes". label(key) names a field.
 */
export function conditionText(w, fields, label) {
  if (Array.isArray(w)) return w.map((x) => conditionText(x, fields, label)).join(' and ');
  if (isAny(w)) return `either ${w.any.map((x) => conditionText(x, fields, label)).join(', or ')}`;
  if (isCompare(w)) {
    const t = compareText(w, fields, label);
    return otherField(w) ? t : `${label(w.field)} ${t.replace(/^./, (c) => c.toLowerCase())}`;
  }
  if (w?.is === 'equals') return `${label(w.field)} is ${w.value}`;
  return w?.is === 'present' ? `${label(w.field)} is there` : `${label(w.field)} is missing`;
}

/** How a field is worked out, in words: "the age from Date of birth", "28 days after Notice served, else 28 days after today". */
export function deriveText(derive, fields, label) {
  return waysOf(derive).map((d) => {
    const kind = wayKind(d);
    if (kind === 'age') return `the age from ${label(d.age)}`;
    if (kind === 'sum') return `${d.sum.map(label).join(' + ')}`;
    if (kind === 'addDays') return `${Math.abs(d.addDays[1])} days ${d.addDays[1] < 0 ? 'before' : 'after'} ${d.addDays[0] === 'today' ? 'today' : label(d.addDays[0])}`;
    if (kind === 'today') return 'today';
    if (kind === 'count') return `how many ${label(d.count)}`;
    if (kind === 'min') return `the least ${label(d.min)}`;
    if (kind === 'max') return `the most ${label(d.max)}`;
    if (kind === 'choose') return d.choose.map((x) => (x.when === undefined ? `${x.option} otherwise` : `${x.option} when ${conditionText(x.when, fields, label)}`)).join('; ');
    return '';
  }).filter(Boolean).join(', else ');
}
