// Procedures: a written procedure in a form Power Loader can read (docs/plans/procedures.md). A procedure is
// text only: steps in plain language, each of a kind, and the values the procedure talks about. It never
// starts a case and adds no hosts or site rules. Pure functions, no browser APIs.

import { TYPES, ruleErrors, typeOf, validateValue } from './fields.js';
import { BACK_NAME, EMAIL_PARTS as EMAIL_LIMITS, FLOW_SCHEMA, ROLES, cleanDef, externalSystems, fieldKey, guessType, journeyOf, libraryDef } from './flows.js';
import { DEFAULT_COPY } from './copy.js';
import { FILENAME_MAX, MAX_CONDITIONS, MAX_SOURCES, MAX_WAIT, SET_TO_MAX, conditionsOf, isAddress, templateVars } from './journey.js';
import { MARKDOWN_MAX } from './markdown-docx.js';
import { TODAY } from './docx.js';
import { COMPARE, LIST_KINDS, MAX_ANY, MAX_DAYS, MAX_SUM, MAX_WAYS, comparedAs, compare as compareValues, compareFits } from './logic.js';
import { ITEM, itemWords } from './lists.js';

export const SCHEMA = 'powerloader-procedure/1';
/**
 * Version 2 (docs/plans/worked-out-logic.md): a step's `url` (read in version 1 too, after 1.5.1), an answer's `when`
 * (the decision worked out from the case's values), a value's `derive` (worked out from others), the kind `wait`, and
 * a value's `each` (one for each item, a list in the case: docs/plans/lists.md).
 * Every file is written as version 3 (docs/plans/one-model.md); a version 1 file is read
 * exactly as before, its version 2 keys and kinds warned about and ignored.
 */
export const SCHEMA_2 = 'powerloader-procedure/2';
/**
 * Version 3 (docs/plans/graph-procedures.md): version 2, and a procedure may be a graph. An answer or a top-level
 * step may say which later top-level step the route goes on to (`next`), and a step may end the route (`end: true`),
 * so steps reached from several places are written once. A version 1 or 2 file is read exactly as before, its
 * version 3 keys warned about and ignored.
 */
export const SCHEMA_3 = 'powerloader-procedure/3';
/**
 * Version 4: version 3, and the kind `document`, a document the caseworker makes from the case (a letter), its
 * words in markdown (`document.markdown`, with {valueId} for a value) or none, for the flow's author to write or give
 * as a Word or Excel template. A version 1 to 3 file is read exactly as before; there a document step is a kind it doesn't
 * know, so other.
 */
export const SCHEMA_4 = 'powerloader-procedure/4';
export const SCHEMAS = [SCHEMA, SCHEMA_2, SCHEMA_3, SCHEMA_4];
/** Does the procedure have what version 2 added (worked-out decisions and values, the wait, lists)? Later versions do too. */
export const hasV2 = (doc) => [SCHEMA_2, SCHEMA_3, SCHEMA_4].includes(doc?.schema);
/** Is the procedure one that may be a graph (version 3, and 4)? */
export const isGraph = (doc) => doc?.schema === SCHEMA_3 || doc?.schema === SCHEMA_4;
// A procedure's version, 1 to 4.
const versionOf = (doc) => SCHEMAS.indexOf(doc.schema) + 1;

// Lengths are in characters (code points), as JSON Schema counts them; bytes is the file's size in UTF-8.
export const LIMITS = {
  // Steps, counting nested ones: a step reached from several places is written once, so a whole large process with
  // its modules inlined fits.
  url: 2000, steps: 2000, depth: 10, answers: [2, 40], text: 5000, name: 120, values: 500, uses: 100, intro: 20000, systems: 50, bytes: 500_000,
};

// The procedure's, its steps' and its systems': never a name an object already has, as ids key maps (lib/counts.js).
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const ID = { test: (x) => ID_RE.test(x) && !RESERVED.has(x) };
const VALUE_ID = /^[a-z][A-Za-z0-9]{0,39}$/; // a value's id becomes a flow field's key
const ID_RULE = '1 to 40 letters, digits, - or _';
const VALUE_ID_RULE = 'a lower-case letter, then up to 39 letters or digits';
const idRule = (id) => (RESERVED.has(id) ? `${ID_RULE}, but not ${id}` : ID_RULE);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && /\S/.test(v);
const chars = (s) => [...s].length;
// Text from the file, for a message: quoted, escaped, then cut to SHOW characters (so escapes can't make it
// longer), never splitting a character. Anything that isn't text is named by its type, never shown: the file
// is untrusted, and a message must stay short and can't fail.
const SHOW = 40;
const show = (s) => {
  const c = [...JSON.stringify(s).slice(1, -1)];
  return `"${c.length > SHOW ? `${c.slice(0, SHOW).join('')}…` : c.join('')}"`;
};
const typeName = (v) => (Array.isArray(v) ? 'a list' : v === null ? 'null' : { object: 'an object', number: 'a number', boolean: 'true or false' }[typeof v] || 'something else');
// "<at> has an id that isn't allowed, "x": rule", or "(it is a list)" for an id that isn't text.
const badId = (at, v, rule) => `${at} has an id that isn't allowed${typeof v === 'string' ? `, ${show(v)}` : ` (it is ${typeName(v)})`}: ${rule}`;
const squash = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
// A step's own address in its source (optional): an http or https address with a host, and no spaces.
const WEB = /^https?:\/\/[^\s/?#]+[^\s]*$/i;
/** Is it an address a step's `url` may have? */
export const isStepUrl = (v) => typeof v === 'string' && chars(v) <= LIMITS.url && WEB.test(v);

// ------------------------------------------------------------------ the kinds

// Checks for a step's own keys. Each gets the key's value, the step's place (`at`) and the walk's context.
const system = (v, at, c) => {
  if (!c.systems.has(v)) c.errors.push(typeof v === 'string' ? `${at} names the system ${show(v)}, which isn't one of the procedure's systems` : `${at} names a system that isn't one of the procedure's systems (it is ${typeName(v)})`);
};
const valueList = (key, verb) => (v, at, c) => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) { c.errors.push(`${at}: ${key} must be a list of value ids`); return; }
  if (v.length > LIMITS.uses) c.errors.push(`${at} ${verb} ${v.length} values: at most ${LIMITS.uses}`);
  for (const id of v) c.use(id, at, verb);
};
const notes = (v, at, c) => {
  if (typeof v !== 'string') { c.errors.push(`${at}: notes must be a value id`); return; }
  c.use(v, at, 'notes');
};
const check = (v, at, c) => {
  if (!isObj(v)) { c.errors.push(`${at}: check must be an object`); return; }
  c.unused(v, ['value', 'below', 'above', 'equals'], `${at}'s check`);
  if (typeof v.value !== 'string') c.errors.push(`${at}'s check has no value`);
  else c.use(v.value, at, 'checks');
  const how = ['below', 'above', 'equals'].filter((k) => k in v);
  if (how.length !== 1) { c.errors.push(`${at}'s check needs exactly one of below, above or equals`); return; }
  if (how[0] === 'equals') {
    if (typeof v.equals !== 'string') c.errors.push(`${at}'s check: equals must be text`);
    return;
  }
  if (typeof v[how[0]] !== 'number' || !Number.isFinite(v[how[0]])) c.errors.push(`${at}'s check: ${how[0]} must be a number`);
  const value = typeof v.value === 'string' ? c.values.get(v.value) : null;
  // A type already refused is one error, not two.
  if (value && (value.type === undefined || TYPES.includes(value.type)) && !['money', 'number'].includes(value.type)) c.errors.push(`${at} checks ${v.value} with ${how[0]}, which needs a value of type money or number`);
};
// Version 3: a plain step or an answer sets values on the route (docs/plans/graph-procedures.md, *Setting a value*):
// [{ value, to }], 1 to MAX_SETS, each a value of the procedure's with a fixed value of its type. Checked once every
// value is known; on: the step (and the answer) that sets them.
export const MAX_SETS = 20;
const setsOf = (v, at, c, on) => {
  if (!Array.isArray(v) || !v.length || v.length > MAX_SETS) { c.errors.push(`${at}: sets must be a list of 1 to ${MAX_SETS} { value, to }`); return; }
  v.forEach((x, i) => {
    const where = `${at}, set ${i + 1},`;
    if (!isObj(x) || typeof x.value !== 'string' || !('to' in x) || Object.keys(x).length !== 2) { c.errors.push(`${where} must be { value, to }`); return; }
    if (typeof x.to === 'string' && x.to.length > SET_TO_MAX) { c.errors.push(`${where} sets a value of more than ${SET_TO_MAX} characters`); return; }
    c.use(x.value, at, 'sets');
    c.sets.push({ where, value: x.value, to: x.to, ...on });
  });
};
const setErrors = (sets, values, gets) => sets.flatMap(({ where, value, to }) => {
  const d = values.get(value);
  if (!d) return [];
  if (d.derive !== undefined || d.each !== undefined) return [`${where} sets ${value}, which is ${d.derive !== undefined ? 'worked out' : 'a value for each item'}: only a plain value can be set`];
  if (gets.has(value)) return [`${where} sets ${value}, which step ${gets.get(value)} reads or writes down: a value is set by the procedure or got from the case, not both`];
  if (!(typeof to === 'string' || (typeof to === 'number' && Number.isFinite(to)))) return [`${where}: to must be text or a number`];
  const ok = validateValue({ type: d.type || 'text' }, String(to));
  return ok.ok ? [] : [`${where} sets ${value} to ${show(String(to))}, which isn't a ${d.type || 'text'} value (${ok.error.toLowerCase()})`];
});

const answers = (v, at, c, step, path, jsonPath) => {
  const index = c.index ? c.index() : 0;
  const list = Array.isArray(v) ? v : [];
  const [min, max] = LIMITS.answers;
  if (!Array.isArray(v) || list.length < min || list.length > max) c.errors.push(`${at} is a decision with ${list.length} answer${list.length === 1 ? '' : 's'}: it needs ${min} to ${max}`);
  if (!Array.isArray(v)) return;
  if (path.length >= LIMITS.depth) { c.errors.push(`${at} is a decision nested ${path.length + 1} deep: at most ${LIMITS.depth}`); return; }
  const seen = new Set();
  let empty = 0;
  list.forEach((a, i) => {
    const where = `${at}, answer ${i + 1},`;
    if (!isObj(a)) { c.errors.push(`${where} isn't an object`); return; }
    c.unused(a, ['answer', 'steps', 'back', ...(c.v2 ? ['when'] : []), ...(c.v3 ? ['next', 'sets'] : [])], where);
    if (c.v3 && 'sets' in a) setsOf(a.sets, where, c, { step: step.id, answer: a.answer });
    if (c.v2 && 'when' in a) whenOf(a.when, `${where} when`, c);
    if (!isText(a.answer)) c.errors.push(`${where} has no text`);
    else {
      if (chars(a.answer) > LIMITS.name) c.errors.push(`${where} is over ${LIMITS.name} characters`);
      if (seen.has(squash(a.answer))) c.errors.push(`${at} has the answer ${show(a.answer.trim())} twice`);
      seen.add(squash(a.answer));
    }
    // Going back (docs/plans/procedure-loops.md): checked once every step's place is known.
    if ('back' in a) {
      if (typeof a.back !== 'string' || !ID.test(a.back)) c.errors.push(`${where} goes back to a step that isn't allowed${typeof a.back === 'string' ? `, ${show(a.back)}` : ` (it is ${typeName(a.back)})`}: a step's id`);
      else c.backs.push({ where, target: a.back, decision: step.id, path });
    }
    // Going on (version 3, docs/plans/graph-procedures.md): checked once every step's place is known.
    if (c.v3 && 'next' in a) {
      if ('back' in a) c.errors.push(`${where} has both back and next: an answer goes back or goes on, not both`);
      else c.jump(a.next, where);
    }
    if (a.steps === undefined || (Array.isArray(a.steps) && !a.steps.length)) { if (!('back' in a) && !(c.v3 && 'next' in a)) empty++; return; }
    if (!Array.isArray(a.steps)) { c.errors.push(`${where} has steps that aren't a list`); return; }
    c.walk(a.steps, [...path, { step: step.id, answer: isText(a.answer) ? a.answer : '' }], `${jsonPath}.answers[${i}].steps`);
  });
  if (list.length && empty === list.length) c.warnings.push(`${at} is a decision whose answers all have no steps`);
  if (c.v2 && list.some((a) => isObj(a) && 'when' in a)) c.decisions.push({ at, step, path, index });
};

// ------------------------------------------------------------------ worked out (procedure 2; lib/logic.js)

// A comparison's other side: a number, an ISO date, "today", or another value's id.
// A date as the flow's checks take it: YYYY-MM-DD, and a day the month has.
const DATE = { test: (x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && validateValue({ type: 'date' }, x).ok };
const isValueId = (v) => typeof v === 'string' && VALUE_ID.test(v) && v !== 'today';
// An answer's `when`: { value, <comparison>: x } | { value, equals: text } | { any: [2 to MAX_ANY of them] }, or a
// list of 1 to MAX_CONDITIONS of those (all must hold). Each value one the procedure has, of a type its comparison fits.
function whenOf(when, at, c) {
  if (Array.isArray(when) && (!when.length || when.length > MAX_CONDITIONS)) { c.errors.push(`${at} must be one condition or a list of 1 to ${MAX_CONDITIONS}`); return; }
  const one = (w, where, inAny = false) => {
    if (isObj(w) && 'any' in w) {
      if (inAny || !Array.isArray(w.any) || w.any.length < 2 || w.any.length > MAX_ANY || Object.keys(w).length !== 1) { c.errors.push(`${where}: any must be the only key, a list of 2 to ${MAX_ANY} conditions, none of them an any itself`); return; }
      w.any.forEach((x, i) => one(x, `${where}, either ${i + 1},`, true));
      return;
    }
    const how = isObj(w) ? [...COMPARE, 'equals'].filter((k) => k in w) : [];
    if (!isObj(w) || typeof w.value !== 'string' || how.length !== 1 || Object.keys(w).length !== 2) { c.errors.push(`${where} must be { value, and one of ${[...COMPARE, 'equals'].join(', ')} }, or { any: [conditions] }`); return; }
    c.use(w.value, where.replace(/ when$/, ''), 'decides on');
    const v = c.values.get(w.value);
    if (!v) return;
    const k = how[0];
    if (k === 'equals') { if (typeof w.equals !== 'string' || !w.equals.trim()) c.errors.push(`${where}: equals must be text`); return; }
    const type = v.type || null;
    if (!compareFits(type, k)) { c.errors.push(`${where} compares ${w.value} with ${k}, which needs a value of type ${['before', 'after'].includes(k) ? 'date' : ['above', 'below'].includes(k) ? 'money or number' : 'money, number or date'}${type ? `, and it is ${type}` : ''}`); return; }
    const x = w[k];
    if (isValueId(x)) {
      c.use(x, where.replace(/ when$/, ''), 'decides on');
      const o = c.values.get(x);
      if (o && comparedAs(o.type) !== comparedAs(type)) c.errors.push(`${where} compares ${w.value} (${type}) with ${x}, which isn't of a type it can be compared with${o.type ? ` (${o.type})` : ''}`);
      if (x === w.value) c.errors.push(`${where} compares ${w.value} with itself`);
    } else if (comparedAs(type) === 'number' ? !(typeof x === 'number' && Number.isFinite(x)) : !(x === 'today' || (typeof x === 'string' && DATE.test(x)))) {
      c.errors.push(`${where}: ${k} must be ${comparedAs(type) === 'number' ? 'a number' : 'a date (YYYY-MM-DD) or "today"'}, or another value's id`);
    }
  };
  if (Array.isArray(when)) when.forEach((w, i) => one(w, `${at} ${i + 1}`));
  else one(when, at);
}

// A comparison as a range of the value it compares: { value, lo, loIn, hi, hiIn } (lo/hi null: no end), or null when
// it isn't one on a constant (another value, today, equals).
const rangeOf = (w) => {
  const k = isObj(w) ? COMPARE.find((x) => x in w) : null;
  if (!k || isValueId(w[k]) || w[k] === 'today' || typeof w.value !== 'string') return null;
  const x = w[k];
  const r = { value: w.value, lo: null, loIn: false, hi: null, hiIn: false };
  if (k === 'above' || k === 'after') Object.assign(r, { lo: x });
  if (k === 'atLeast') Object.assign(r, { lo: x, loIn: true });
  if (k === 'below' || k === 'before') Object.assign(r, { hi: x });
  if (k === 'atMost') Object.assign(r, { hi: x, hiIn: true });
  return r;
};
// An answer's when as one range of one value (a comparison, or a list of them on the same value), else null.
const answerRange = (when) => {
  const list = (Array.isArray(when) ? when : [when]).map(rangeOf);
  if (!list.length || list.some((r) => !r) || list.some((r) => r.value !== list[0].value)) return null;
  return list.reduce((a, b) => {
    const lo = a.lo === null ? b : b.lo === null ? a : compareValues(a.lo, 'above', b.lo) ? a : compareValues(b.lo, 'above', a.lo) ? b : { lo: a.lo, loIn: a.loIn && b.loIn };
    const hi = a.hi === null ? b : b.hi === null ? a : compareValues(a.hi, 'below', b.hi) ? a : compareValues(b.hi, 'below', a.hi) ? b : { hi: a.hi, hiIn: a.hiIn && b.hiIn };
    return { value: a.value, lo: lo.lo, loIn: lo.loIn, hi: hi.hi, hiIn: hi.hiIn };
  });
};
// Do two ranges share a value? Does a list of them cover every value?
const overlap = (a, b) => {
  const below = (x, y) => x.hi !== null && y.lo !== null && (compareValues(x.hi, 'below', y.lo) || (x.hi === y.lo && !(x.hiIn && y.loIn)));
  return !below(a, b) && !below(b, a);
};
const covers = (ranges) => {
  const sorted = [...ranges].sort((a, b) => (a.lo === null ? -1 : b.lo === null ? 1 : compareValues(a.lo, 'below', b.lo) ? -1 : compareValues(b.lo, 'below', a.lo) ? 1 : (b.loIn ? 1 : 0) - (a.loIn ? 1 : 0)));
  if (!sorted.length || sorted[0].lo !== null) return false;
  let hi = sorted[0].hi;
  let hiIn = sorted[0].hiIn;
  for (const r of sorted.slice(1)) {
    if (hi === null) return true;
    if (r.lo !== null && (compareValues(r.lo, 'above', hi) || (r.lo === hi && !hiIn && !r.loIn))) return false;
    if (r.hi === null || compareValues(r.hi, 'above', hi) || (r.hi === hi && r.hiIn)) { hi = r.hi; hiIn = r.hiIn; }
  }
  return hi === null;
};
const valuesIn = (when) => [...new Set((Array.isArray(when) ? when : [when]).flatMap((w) => (Array.isArray(w) ? valuesIn(w) : isObj(w) && Array.isArray(w.any) ? valuesIn(w.any) : isObj(w) ? [w.value, ...COMPARE.filter((k) => isValueId(w[k])).map((k) => w[k])] : [])).filter((x) => typeof x === 'string'))];

/**
 * A decision worked out from values (its answers have `when`): at most one answer without when (the answer for every
 * other case); answers on ranges of one value don't overlap and, with no such answer, cover every value; and every
 * value it decides on is read, written down or worked out by a step before it on its path.
 */
function decisionErrors({ at, step, path, index }, flat, values) {
  const errors = [];
  const answers = step.answers.filter(isObj);
  const without = answers.map((a, i) => ('when' in a ? -1 : i + 1)).filter((i) => i > 0);
  if (without.length > 1) errors.push(`${at}'s answers ${without.join(' and ')} have no when: only one answer can be the one for every other case`);
  const ranges = answers.filter((a) => 'when' in a).map((a) => ({ a, r: answerRange(a.when) }));
  if (ranges.length > 1 && ranges.every((x) => x.r && x.r.value === ranges[0].r.value)) {
    for (let i = 0; i < ranges.length; i++) for (let j = i + 1; j < ranges.length; j++) {
      if (overlap(ranges[i].r, ranges[j].r)) errors.push(`${at}'s answers ${show(ranges[i].a.answer)} and ${show(ranges[j].a.answer)} both hold for some ${ranges[0].r.value}: make them not overlap`);
    }
    if (!without.length && !covers(ranges.map((x) => x.r))) errors.push(`${at}'s answers don't cover every ${ranges[0].r.value}: add the missing range, or an answer without when for every other case`);
  }
  // Got before the decision: read or written down by a step before it whose path it is on, or worked out from such.
  const got = new Set();
  flat.slice(0, index).forEach((x) => {
    if (!within(x.path, path)) return;
    const k = kindOf(x.step);
    if (k === 'read' && Array.isArray(x.step.reads)) x.step.reads.forEach((v) => got.add(v));
    if (k === 'note' && typeof x.step.notes === 'string') got.add(x.step.notes);
    // Version 3: set by a step before it, or on an earlier decision's answer.
    for (const st of [x.step, ...(k === 'decide' && Array.isArray(x.step.answers) ? x.step.answers.filter(isObj) : [])]) if (Array.isArray(st.sets)) st.sets.forEach((y) => isObj(y) && got.add(y.value));
  });
  const has = (id, seen = new Set()) => got.has(id) || (!seen.has(id) && values.get(id)?.derive !== undefined && deriveIds(values.get(id).derive).every((s) => has(s, new Set([...seen, id]))));
  // A value for each item has a value a row: the decision is on one worked out from it (a total, a count).
  const lists = answers.flatMap((a) => ('when' in a ? valuesIn(a.when) : [])).filter((v, i, all) => all.indexOf(v) === i && isEach(values.get(v)));
  if (lists.length) errors.push(`${at} decides on ${lists.join(', ')}, a value for each ${itemWords(values.get(lists[0]).each)}: decide on a value worked out from ${lists.length === 1 ? 'it' : 'them'} (derive: sum, count, min or max)`);
  const missing = answers.flatMap((a) => ('when' in a ? valuesIn(a.when) : [])).filter((v, i, all) => all.indexOf(v) === i && values.has(v) && !has(v));
  if (missing.length) errors.push(`${at} decides on ${missing.join(', ')}, which no step before it reads, writes down or works out from what was read: read ${missing.length === 1 ? 'it' : 'them'} first`);
  return errors;
}

// An answer's when as a flow's condition (journey.js): { field, is, value }, { field: id } for another value's.
const flowWhen = (when) => {
  const one = (w) => {
    if (isObj(w) && Array.isArray(w.any)) return { any: w.any.map(one) };
    const k = [...COMPARE, 'equals'].find((x) => x in w);
    return { field: w.value, is: k, value: isValueId(w[k]) && k !== 'equals' ? { field: w[k] } : w[k] };
  };
  return Array.isArray(when) ? (when.length === 1 ? one(when[0]) : when.map(one)) : one(when);
};
// A value's derive as a flow field's (lib/logic.js): the same, its ids the fields' keys.
const flowDerive = (d) => structuredClone(d);

// A value's derive (procedure 2): { age: id } | { sum: [ids] } | { addDays: [id | "today", days] } | { today: true },
// or from a list's value (each): { count: id } | { min: id } | { max: id }, and a sum may add a list's value in every
// row; or a list of 1 to MAX_WAYS of them, the first that can be worked out.
const DERIVE = ['age', 'sum', 'addDays', 'today', ...LIST_KINDS];
const deriveWays = (d) => (Array.isArray(d) ? d : [d]);
const deriveIds = (d) => deriveWays(d).flatMap((x) => (!isObj(x) ? [] : typeof x.age === 'string' ? [x.age] : Array.isArray(x.sum) ? x.sum : Array.isArray(x.addDays) && x.addDays[0] !== 'today' ? [x.addDays[0]]
  : LIST_KINDS.filter((k) => typeof x[k] === 'string').map((k) => x[k]))).filter((x) => typeof x === 'string');
const deriveType = (x, values) => (typeof x.age === 'string' ? 'number' : Array.isArray(x.sum) ? (x.sum.some((k) => values.get(k)?.type === 'money') ? 'money' : 'number')
  : typeof x.count === 'string' ? 'number' : typeof (x.min ?? x.max) === 'string' ? values.get(x.min ?? x.max)?.type || 'number' : 'date');
// A value that names a person: its id ends in Name, or its name says name ("Name of a person in the household").
const nameLike = (v) => /^[a-z]\w*Name$/.test(v.id) || /\bname\b/i.test(String(v.name || ''));
const isEach = (v) => isObj(v) && typeof v.each === 'string' && ITEM.test(v.each);
function deriveCheck(v, at, c) {
  const ways = deriveWays(v.derive);
  if (!ways.length || ways.length > MAX_WAYS) { c.errors.push(`${at}: derive must be a way to work it out, or a list of 1 to ${MAX_WAYS}`); return; }
  ways.forEach((x, i) => {
    const where = Array.isArray(v.derive) ? `${at}'s derive ${i + 1}` : `${at}'s derive`;
    const kind = isObj(x) && Object.keys(x).length === 1 ? DERIVE.find((k) => k in x) : null;
    if (!kind) { c.errors.push(`${where} must be one of { age }, { sum }, { addDays }, { today: true }, { count }, { min }, { max }`); return; }
    const type = (id) => { c.use(id, at, 'is worked out from'); return c.values.get(id)?.type; };
    const listed = (id) => isEach(c.values.get(id));
    // Only a sum, a count, the least and the most read a list's value (one for each row).
    const lists = deriveIds(x).filter(listed);
    if (!['sum', ...LIST_KINDS].includes(kind) && lists.length) { c.errors.push(`${where} reads ${lists.join(', ')}, a value for each item: only a sum, count, min or max reads a list`); return; }
    if (kind === 'age' && (typeof x.age !== 'string' || type(x.age) !== 'date')) c.errors.push(`${where}: an age is worked out from a value of type date`);
    if (kind === 'sum' && (!Array.isArray(x.sum) || x.sum.length < (x.sum.some(listed) ? 1 : 2) || x.sum.length > MAX_SUM || !x.sum.every((id) => typeof id === 'string' && comparedAs(type(id)) === 'number'))) c.errors.push(`${where}: a sum adds 2 to ${MAX_SUM} values of type money or number, or one value for each item (each) in every row`);
    if (LIST_KINDS.includes(kind)) {
      if (typeof x[kind] === 'string') c.use(x[kind], at, 'is worked out from');
      if (typeof x[kind] !== 'string' || !listed(x[kind])) c.errors.push(`${where}: ${kind} is of a value with each (one for each item)`);
      else if (kind !== 'count' && !comparedAs(c.values.get(x[kind]).type)) c.errors.push(`${where}: the ${kind === 'min' ? 'least' : 'most'} is of a value of type money, number or date`);
    }
    if (kind === 'addDays') {
      const [from, n] = Array.isArray(x.addDays) ? x.addDays : [];
      if (!(Array.isArray(x.addDays) && x.addDays.length === 2 && (from === 'today' || (typeof from === 'string' && type(from) === 'date')) && Number.isInteger(n) && Math.abs(n) <= MAX_DAYS)) c.errors.push(`${where}: addDays is [a value of type date or "today", a whole number of days, at most ${MAX_DAYS}]`);
    }
    if (kind === 'today' && x.today !== true) c.errors.push(`${where}: today is { today: true }`);
    const gives = deriveType(x, c.values);
    if (v.type !== undefined && TYPES.includes(v.type) && v.type !== gives) c.errors.push(`${where} gives ${gives}, but ${v.id} is ${v.type}`);
  });
}
// A value worked out from itself, through any number of others.
function deriveCycles(values) {
  const out = [];
  for (const [id, v] of values) {
    if (v.derive === undefined) continue;
    const seen = new Set();
    const stack = deriveIds(v.derive);
    while (stack.length) {
      const k = stack.pop();
      if (k === id) { out.push(`Value ${id} is worked out from itself`); break; }
      if (seen.has(k)) continue;
      seen.add(k);
      const o = values.get(k);
      if (o?.derive !== undefined) stack.push(...deriveIds(o.derive));
    }
  }
  return out;
}
const days = (v, at, c) => {
  if (!Number.isInteger(v) || v < 1 || v > MAX_WAIT) c.errors.push(`${at}: days must be a whole number of days, 1 to ${MAX_WAIT}`);
};
const EMAIL_PARTS = ['to', 'cc', 'subject', 'body'];
const email = (v, at, c) => {
  if (!isObj(v) || EMAIL_PARTS.some((k) => k in v && typeof v[k] !== 'string')) { c.errors.push(`${at}: email must be an object of text (${EMAIL_PARTS.join(', ')})`); return; }
  c.unused(v, EMAIL_PARTS, `${at}'s email`);
  // A value for each item goes in the text, a line for each row: an address or a subject takes one value.
  for (const k of ['to', 'cc', 'subject']) {
    const lists = templateVars(v[k] || '').filter((id) => isEach(c.values.get(id)));
    if (lists.length) c.errors.push(`${at}'s email has ${lists.map((id) => `{${id}}`).join(', ')} in its ${k}: a value for each item goes in the body, where its line is written once for each`);
  }
  // A line of the body is written once for each row of one list: two lists' values on one line can't be paired.
  for (const line of String(v.body || '').split('\n')) {
    const items = [...new Set(templateVars(line).map((id) => c.values.get(id)).filter(isEach).map((x) => x.each))];
    if (items.length > 1) c.errors.push(`${at}'s email has a line with values of ${items.join(' and ')}: a line is written once for each row of one list, so put each list's values on lines of their own`);
  }
};

const DOCUMENT_PARTS = ['markdown', 'filename'];
const documentPart = (v, at, c) => {
  if (!isObj(v) || DOCUMENT_PARTS.some((k) => k in v && typeof v[k] !== 'string')) { c.errors.push(`${at}: document must be an object of text (${DOCUMENT_PARTS.join(', ')})`); return; }
  c.unused(v, DOCUMENT_PARTS, `${at}'s document`);
  if (typeof v.markdown === 'string' && chars(v.markdown) > MARKDOWN_MAX) c.errors.push(`${at}'s document is over ${MARKDOWN_MAX} characters`);
  if (typeof v.filename === 'string' && chars(v.filename) > FILENAME_MAX) c.errors.push(`${at}'s document's filename is over ${FILENAME_MAX} characters`);
  const lists = templateVars(v.filename || '').filter((id) => isEach(c.values.get(id)));
  if (lists.length) c.errors.push(`${at}'s document has ${lists.map((id) => `{${id}}`).join(', ')} in its filename: a value for each item goes in its words, where its line is written once for each`);
  // A line is written once for each row of one list, as an email's body is.
  for (const line of String(v.markdown || '').split('\n')) {
    const items = [...new Set(templateVars(line).map((id) => c.values.get(id)).filter(isEach).map((x) => x.each))];
    if (items.length > 1) c.errors.push(`${at}'s document has a line with values of ${items.join(' and ')}: a line is written once for each row of one list, so put each list's values on lines of their own`);
  }
};

// The drafting rules (*Drafting by rule*), one a kind. Each gets the step and its drafting context (`d`, made by
// draftFromProcedure()) and puts the step in exactly one place: a page (d.join), a field (d.value, d.field) or
// rules (d.rule). Work that needs every page made first waits for its phase (d.later).

// A visit is a page to visit, unless the next step at its path is on the same system, when its words are the
// first line of that step's page (resolved from the last visit back, so a run of visits joins one page).
const draftVisit = (step, d) => d.later('visits', () => {
  const next = d.nextSibling();
  const joins = !d.first && isText(step.system) && next && onSystem(next.step) && next.step.system === step.system;
  d.join(joins ? d.pageOf(next.index) : d.newPage('guide'));
});
// Consecutive reads on the same system at the same path are one page to clip.
const draftRead = (step, d) => {
  for (const id of step.reads || []) d.value(id);
  const prev = d.prevSibling();
  d.join(prev && kindOf(prev.step) === 'read' && prev.step.system === step.system ? d.pageOf(prev.index) : d.newPage('input'));
  if (!step.reads?.length) d.note('read-no-values', `Step ${step.id} reads no values, so its page to clip, ${d.pageOf(d.index).name}, has no fields yet`);
};
const draftNote = (step, d) => {
  if (typeof step.notes === 'string') d.value(step.notes);
  else d.field({ label: nameFrom(step.text, LABEL), type: 'longtext', manual: true });
  // Gone back to (docs/plans/procedure-loops.md): a page of its own, carrying the step, so it shows each round, no
  // form is filled again, and the Go back is tied to it. Its field still places it (a flow drafted before had the
  // page with no steps).
  if (d.goneBackTo) d.join(d.newPage('guide'));
  else d.later('lines', () => d.line(d.pageBefore(), step.text));
};
// The rule a check is drafted as: its value's field, below, above or equal to its constant. null for a check with none.
const checkRule = (step) => {
  const c = isObj(step.check) ? step.check : null;
  const how = c && ['below', 'above', 'equals'].find((k) => k in c);
  return how && typeof c.value === 'string' ? { field: c.value, [how]: c[how], procedure: step.id } : null;
};
const draftCheck = (step, d) => {
  const c = isObj(step.check) ? step.check : null;
  if (c) d.value(c.value);
  const rule = checkRule(step);
  // A rule only on a form at the check's path or under it: a form on another branch isn't one the check is for.
  const filled = c && d.gathered(c.value) ? d.fillers(c.value) : [];
  const forms = filled.filter((j) => d.under(j));
  if (rule && forms.length && !ruleErrors(rule, d.fields).length) {
    d.later('rules', () => { for (const i of forms) d.rule(d.pageOf(i), rule); });
    return;
  }
  if (rule && forms.length) d.note('check-not-rule', `Step ${step.id} checks ${d.fields[c.value].label}, which the library’s field can’t have that rule for, so the caseworker confirms it`);
  else if (rule && filled.length) d.note('check-not-rule', `Step ${step.id} checks ${d.fields[c.value].label}, but no form that fills it is on the step’s branch, so the caseworker confirms it`);
  d.field({ label: nameFrom(step.text, LABEL), type: 'boolean', manual: true });
};
const draftDecide = (step, d) => {
  const label = nameFrom(step.text, LABEL);
  // Worked out from the case's values (procedure 2): the choice is answered from them, the answer without `when` for
  // every other case last. The caseworker answers it while they aren't there, and can change it.
  const worked = step.answers.some((a) => 'when' in a);
  const choose = worked ? [...step.answers.filter((a) => 'when' in a), ...step.answers.filter((a) => !('when' in a))].map((a) => ({ option: a.answer, ...('when' in a ? { when: flowWhen(a.when) } : {}) })) : null;
  if (worked) for (const vid of valuesIn(step.answers.map((a) => a.when).filter(Boolean))) d.value(vid);
  d.field({ label, type: 'choice', options: step.answers.map((a) => a.answer), ...(worked ? { derive: { choose } } : { manual: true }) });
  // Asked before the pages its answers lead to: never on a later page at its path.
  d.later('lines', () => d.line(d.pageBefore({ later: false }), worked ? `“${label}” is worked out from the case’s values: check it, and change it if it’s wrong` : `Answer “${label}”`));
};
const draftFill = (step, d) => {
  for (const id of step.fills || []) d.value(id);
  const page = d.newPage('output');
  // A value read on a page is required by the forms that fill it; one the caseworker types is not.
  page.required = [...new Set((step.fills || []).filter((id) => d.gathered(id)))];
  d.join(page);
};
// An email step's parts as a page keeps them. Recipients are the procedure's words; only a string that is an email
// address, or one of the procedure's values that holds one ({email}), is kept, for the person to check.
const emailOf = (step, values = new Set()) => {
  const e = isObj(step.email) ? step.email : {};
  const text = (k) => (typeof e[k] === 'string' ? e[k] : '');
  const named = (t) => /^\{[A-Za-z]\w*\}$/.test(t) && values.has(t.slice(1, -1));
  const address = (k) => ((isAddress(text(k).trim()) || named(text(k).trim())) && text(k).trim().length <= EMAIL_LIMITS[k] ? text(k).trim() : '');
  return { to: address('to'), cc: address('cc'), subject: cutTo(text('subject'), EMAIL_LIMITS.subject), body: cutTo(text('body'), EMAIL_LIMITS.body) };
};
// What the person must check about an email drafted from a step: the recipients kept, and {names} copied.
const emailNotes = (step, email) => {
  const out = [];
  const kept = ['to', 'cc'].filter((k) => email[k]);
  if (kept.length) out.push({ code: 'email-recipient', step: step.id, text: `Step ${step.id}’s email goes to ${kept.map((k) => email[k]).join(' and ')}, as the procedure says: check ${kept.length > 1 ? 'they are' : 'it is'} who it should go to` });
  // Who the procedure names in words ("the client, at the address on the case"), or as more than one address: left
  // out, so said, or the email would open with no one to send it to and nobody told why.
  const said = isObj(step.email) ? step.email : {};
  const words = ['to', 'cc'].filter((k) => !email[k] && typeof said[k] === 'string' && said[k].trim()).map((k) => `“${cutTo(said[k].trim(), 80)}”`);
  if (words.length) out.push({ code: 'email-who', step: step.id, text: `Step ${step.id}’s email goes to ${words.join(' and ')}, as the procedure says, ${words.length > 1 ? 'neither of them one email address, so they are' : 'which isn’t one email address, so it is'} left out: put in the address, or the field that holds it (such as {email})` });
  const names = [...new Set([email.subject, email.body].flatMap((t) => templateVars(t)))];
  if (names.length) out.push({ code: 'email-placeholder', step: step.id, text: `Step ${step.id}’s email has ${names.map((k) => `{${k}}`).join(', ')} from the procedure: check each is the case reference or one of the flow’s fields` });
  // A blank the procedure leaves for the caseworker ("[first name]"): sent as it is unless it becomes a {name}.
  const blanks = [...new Set([email.subject, email.body].flatMap((t) => [...String(t).matchAll(/\[([^[\]\n]{1,40})\]/g)].map((m) => m[0])))];
  if (blanks.length) out.push({ code: 'email-blank', step: step.id, text: `Step ${step.id}’s email has blanks to fill, ${blanks.slice(0, 6).join(', ')}${blanks.length > 6 ? '…' : ''}: change each to the case reference ({ref}) or one of the flow’s fields ({firstName}), or they are sent as they are` });
  return out;
};
const draftEmail = (step, d) => {
  const page = d.newPage('email');
  page.email = emailOf(step, d.valueIds);
  d.join(page);
  for (const n of emailNotes(step, page.email)) d.note(n.code, n.text);
};
// A document step's words and file name as a page keeps them: the procedure's, or none for the author to write.
const documentOf = (step) => {
  const doc = isObj(step.document) ? step.document : {};
  return { template: null, filename: typeof doc.filename === 'string' ? cutTo(doc.filename.trim(), FILENAME_MAX) : '', ...(isText(doc.markdown) ? { markdown: cutTo(doc.markdown, MARKDOWN_MAX) } : {}) };
};
// What the person must check about a document drafted from a step: words to write, and {names} copied.
const documentNotes = (step, doc) => {
  if (!doc.markdown) return [{ code: 'document-no-words', step: step.id, text: `Step ${step.id} makes a document the procedure gives no words for: write them, or choose a Word or Excel template, in the Flow builder` }];
  const names = [...new Set([doc.markdown, doc.filename].flatMap((t) => templateVars(t)))];
  return names.length ? [{ code: 'document-placeholder', step: step.id, text: `Step ${step.id}’s document has ${names.map((k) => `{${k}}`).join(', ')} from the procedure: check each is the case reference or one of the flow’s fields` }] : [];
};
const draftDocument = (step, d) => {
  const page = d.newPage('document');
  page.document = documentOf(step);
  d.join(page);
  for (const n of documentNotes(step, page.document)) d.note(n.code, n.text);
};
// A line in the instructions of the page of the nearest step before it at its path, or after it, with no decision
// at its path between (its answers' pages come between); with neither, a page to visit of its own, so a branch's
// words show only on that branch. A step an answer goes back to ("Wait 14 days", then check again) is a line on the
// page after it first: going back to the page before would do that page's steps again (send a form again).
// A wait (procedure 2): a page of its own with no address, the case checked again its days on.
const draftWait = (step, d) => {
  if (!Number.isInteger(step.days)) { draftOther(step, d); return; }
  const p = d.newPage('guide');
  delete p.match;
  p.wait = { days: step.days };
  d.join(p);
};
// Gone back to (a wait, "check again after 14 days"): a page of its own, as a note gone back to is.
const draftOther = (step, d) => (d.goneBackTo ? d.join(d.newPage('guide')) : d.later('others', () => d.join(d.samePath(-1) || d.samePath(1) || d.newPage('guide'))));

/**
 * The kinds of step this version knows: the words the panel uses, the step's own keys with their checks, the
 * drafting rule, and the line that describes the kind to the assistant. Adding a kind is a new entry here
 * (*Adding kinds later*).
 */
export const KINDS = {
  visit: { label: 'Go to', keys: { system }, draft: draftVisit, prompt: 'visit: go somewhere, or click something by its name or description, on a system' },
  read: { label: 'Read', keys: { system, reads: valueList('reads', 'reads') }, draft: draftRead, prompt: 'read: take the values in `reads` from what is on screen, on a system' },
  note: { label: 'Write down', keys: { notes }, draft: draftNote, prompt: 'note: the caseworker writes something down or makes a judgement, the value in `notes`' },
  check: { label: 'Check', keys: { check }, draft: draftCheck, prompt: 'check: confirm something holds; `check` gives a value and a constant it must be below, above or equal to' },
  decide: { label: 'Decide', keys: { answers }, draft: draftDecide, prompt: 'decide: a question with two or more answers, and the steps for each answer; an answer may end by going back (`back`) to an earlier step at its level or above, not a decision, to do the steps from there again; in version 2 an answer may say `when` it is the answer, from values known before the decision, and the decision is then worked out' },
  fill: { label: 'Fill in', keys: { system, fills: valueList('fills', 'fills') }, draft: draftFill, prompt: 'fill: put the values in `fills` into a form, on a system' },
  email: { label: 'Email', keys: { email }, draft: draftEmail, prompt: 'email: send an email; `to` and `cc` are who the procedure says, in words' },
  other: { label: 'Other', keys: {}, draft: draftOther, prompt: 'other: a step the conversion did not place; the person decides what it becomes' },
  // Procedure 2: in a version 1 file a wait is a kind this version doesn't know, treated as other.
  wait: { label: 'Wait', keys: { days }, draft: draftWait, since: 2, prompt: 'wait: wait `days` days before the steps after it (a reminder, then check again; work weeks later); the case shows the date to check again' },
  // Procedure 4: in a version 1 to 3 file a document is a kind that version doesn't know, treated as other.
  document: { label: 'Document', keys: { document: documentPart }, draft: draftDocument, since: 4, prompt: 'document: make a document from the case, such as a letter, for the caseworker to check and send; `document.markdown` is its words in markdown, with {valueId} for a value; leave it out when the procedure gives no words' },
};
// A step on a system: of a kind with a system, naming one.
const onSystem = (step) => Object.hasOwn(KINDS[kindOf(step)].keys, 'system') && isText(step.system);

const STEP_KEYS = ['id', 'kind', 'text', 'url'];
const TOP_KEYS = ['schema', 'id', 'name', 'version', 'summary', 'tags', 'source', 'group', 'systems', 'intro', 'values', 'steps'];

/**
 * The kind a step is treated as: its own when this version knows it, otherwise `other`. A kind a later version added
 * (a wait, version 2; a document, version 4) is other in an earlier version's procedure: given the procedure (doc),
 * by its schema, whatever copy of it the step is from; without it, as recorded when the procedure's steps were walked
 * (flattenSteps(), validateProcedure()).
 */
export const kindOf = (step, doc) => {
  if (!Object.hasOwn(KINDS, step.kind)) return 'other';
  const since = KINDS[step.kind].since;
  if (!since) return step.kind;
  if (isObj(doc) && SCHEMAS.includes(doc.schema)) return versionOf(doc) < since ? 'other' : step.kind;
  return (READ_AS.get(step) ?? Infinity) < since ? 'other' : step.kind;
};
// The version of the procedure each step of a kind a later version added was read in: in an earlier one it is a kind
// that version doesn't know, so other, as it was read before. Recorded when its steps are first walked
// (flattenSteps(), validateProcedure()).
const READ_AS = new WeakMap();
// A step is read as the version its document says, each time: one read again as a later version (the same steps) is
// its kind again.
const noteOlder = (doc) => {
  if (!isObj(doc) || !SCHEMAS.includes(doc.schema)) return;
  const version = versionOf(doc);
  const walk = (steps) => (Array.isArray(steps) ? steps : []).forEach((st) => {
    if (!isObj(st)) return;
    if (Object.hasOwn(KINDS, st.kind) && KINDS[st.kind].since) READ_AS.set(st, version); else if (st.kind === 'decide') for (const a of Array.isArray(st.answers) ? st.answers : []) walk(a?.steps);
  });
  walk(doc.steps);
};

// What only version 3 holds, by step: a step's or an answer's next, a step's end.
const v3Uses = (steps) => {
  const decisions = new Set(steps.filter((st) => st.kind === 'decide').map((st) => st.id));
  const answersOf = (st) => (Array.isArray(st.answers) ? st.answers.filter(isObj) : []);
  return [
    steps.some((st) => 'next' in st) ? 'a step’s next' : null,
    steps.some((st) => answersOf(st).some((a) => 'next' in a)) ? 'an answer’s next' : null,
    steps.some((st) => 'end' in st) ? 'a step’s end' : null,
    steps.some((st) => st.kind !== 'decide' && 'back' in st) ? 'a step’s back' : null,
    steps.some((st) => answersOf(st).some((a) => decisions.has(a.back))) ? 'an answer going back to a decision' : null,
    steps.some((st) => 'sets' in st || answersOf(st).some((a) => 'sets' in a)) ? 'sets' : null,
  ].filter(Boolean);
};

// What only version 4 holds: a document step.
const v4Uses = (steps) => (steps.some((st) => st.kind === 'document') ? ['a document step'] : []);

// The newest version a procedure uses something of: version 4 with a document step; version 3 with a step's or an
// answer's next, a step's end, a plain step's back, an answer going back to a decision, or sets; version 2 with a
// step's url, a wait, an answer's when, a value's derive or each; else version 1. Only to say what an older file
// can't hold, and whether a file is written as version 4 (writtenSchema()).
function newestUsed(doc) {
  const steps = isObj(doc) && Array.isArray(doc.steps) ? flattenSteps({ steps: doc.steps.filter(isObj) }).map((x) => x.step) : [];
  if (v4Uses(steps).length) return SCHEMA_4;
  if (v3Uses(steps).length) return SCHEMA_3;
  const v2 = steps.some((st) => st.url !== undefined || st.kind === 'wait' || (Array.isArray(st.answers) && st.answers.some((a) => isObj(a) && 'when' in a)))
    || (Array.isArray(doc?.values) && doc.values.some((v) => isObj(v) && ('derive' in v || 'each' in v)));
  return v2 ? SCHEMA_2 : SCHEMA;
}

// A procedure as this version reads it: what a later version added is ignored (each was warned about). In version
// 1, version 2's keys, and a wait is a kind it doesn't know, so other; in versions 1 and 2, version 3's next and end.
// Drafting reads it so, and a version 1 or 2 file drafts as it did before.
const asRead = (doc) => {
  if (!isObj(doc) || isGraph(doc)) return doc;
  const v1 = doc.schema === SCHEMA;
  // A version 2 file with nothing of version 3's is read as it is, the same object, as before.
  if (!v1 && !v3Uses(flattenSteps({ steps: Array.isArray(doc.steps) ? doc.steps.filter(isObj) : [] }).map((x) => x.step)).length) return doc;
  const out = structuredClone(doc);
  const walk = (steps) => (Array.isArray(steps) ? steps : []).forEach((st) => {
    if (!isObj(st)) return;
    delete st.next; delete st.end; delete st.sets;
    if (st.kind !== 'decide') delete st.back;
    for (const a of Array.isArray(st.answers) ? st.answers : []) if (isObj(a)) { if (v1) delete a.when; delete a.next; delete a.sets; walk(a.steps); }
  });
  walk(out.steps);
  if (v1) for (const v of Array.isArray(out.values) ? out.values : []) if (isObj(v)) { delete v.derive; delete v.each; }
  return out;
};

/** A valid procedure of version 1 or 2 as version 3, read as it says (what a later version added is left out). */
export function upgradeProcedure(doc) {
  if (!isObj(doc) || isGraph(doc) || !SCHEMAS.includes(doc.schema)) return doc;
  const out = { ...structuredClone(asRead(doc)), schema: SCHEMA_3 };
  // A kind a later version added (a wait, a document) is one an older file doesn't know: other, without what only
  // that kind has.
  const version = SCHEMAS.indexOf(doc.schema) + 1;
  const walk = (steps) => (Array.isArray(steps) ? steps : []).forEach((st) => {
    if (!isObj(st)) return;
    if (Object.hasOwn(KINDS, st.kind) && KINDS[st.kind].since > version) {
      // Nothing under its answers was read either: a kind it doesn't know has none.
      for (const k of [...Object.keys(KINDS[st.kind].keys || {}), 'answers']) delete st[k];
      st.kind = 'other';
      return;
    }
    if (st.kind === 'decide') for (const a of Array.isArray(st.answers) ? st.answers : []) walk(a?.steps);
  });
  walk(out.steps);
  return out;
}

/** The version a procedure is written in: 3, or 4 when it has a document step (the one thing version 3 can't hold). */
export const writtenSchema = (doc) => (newestUsed(doc) === SCHEMA_4 ? SCHEMA_4 : SCHEMA_3);

// ------------------------------------------------------------------ validation

// A procedure must not have personal data in it (the conversion takes it out); these are what can be seen by a
// pattern, so check-procedures, the library page and import say so whatever made the file. A National Insurance
// number as lib/privacy-detect.js finds one, and an email address that looks like a person's (first.last@),
// unless a word in it says it is a team's or a role's.
const NI_NUMBER = /\b[A-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/;
const PERSON_EMAIL = /\b([A-Za-z]+[._][A-Za-z]+)@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g;
const ROLE_WORD = /^(team|teams|office|admin|info|support|help|helpdesk|enquiries|contact|service|services|referrals|mailbox|no|noreply|reply|duty|unit|desk|income|housing|benefits|records|payments|finance|accounts|claims|complaints|fraud|repairs|rents|revenues|lettings|customer|customers|general|hr|it)$/i;
const personalIn = (texts) => {
  const all = texts.filter((t) => typeof t === 'string');
  const found = [];
  if (all.some((t) => NI_NUMBER.test(t))) found.push('a National Insurance number');
  if (all.some((t) => [...t.matchAll(PERSON_EMAIL)].some((m) => !m[1].split(/[._]/).some((w) => ROLE_WORD.test(w))))) found.push('an email address that looks like a person’s');
  return found;
};
const personalWarning = (at, found) => `${at} may have personal data in it, ${found.join(' and ')}: a procedure must not have any, so replace it with a description or a team’s address`;

// An answer may go back to a step before its decision, at the decision's own level or one it is nested in, and
// not to a decision: in a flow a decision is asked where its answer is first needed (procedure-loops.md).
// In version 3 (a graph) it may go back to a decision, which is asked again, and a plain step may go back too
// (plain: true): every time, so a decision from the step gone back to up to it must be able to leave the loop.
function backError({ where, target, decision, path, plain = false }, places, v3 = false) {
  const to = places.get(target);
  const from = places.get(decision);
  const who = plain ? 'a step' : 'an answer';
  if (!to) return `${where} goes back to ${show(target)}, which isn't one of the procedure's steps`;
  if (!from || to.index >= from.index) return `${where} goes back to step ${target}, which isn't before ${plain ? 'it' : 'the decision'}: ${who} can only go back to an earlier step`;
  if (!within(to.path, path)) return `${where} goes back to step ${target}, which is on another answer's branch: ${who} can only go back to a step at ${plain ? 'its own' : "its decision's"} level or one it is under`;
  if (to.kind === 'decide' && !v3) return `${where} goes back to step ${target}, a decision: go back to the step before it, and the decision is asked again`;
  if (plain && ![...places.values()].some((x) => x.kind === 'decide' && x.index >= to.index && x.index < from.index)) return `${where} goes back to step ${target} every time, with no decision from there to it: the case could never leave the loop`;
  if (plain && ![...places.values()].some((x) => x.kind === 'decide' && x.index >= to.index && x.index < from.index && leavesLoop(x, from, places))) {
    return `${where} goes back to step ${target} every time, and no answer from there to it leaves: the case could never leave the loop`;
  }
  return '';
}

// Does one of a decision's answers leave a loop that goes back from `from` every time: an answer on another branch
// than `from`'s, one going on past it (next), or one with a step that ends the route or goes on past it.
function leavesLoop(decision, from, places) {
  const past = (id) => typeof id === 'string' && (places.get(id)?.index ?? -1) > from.index;
  const ends = (steps) => (Array.isArray(steps) ? steps : []).some((st) => isObj(st) && (st.end === true || past(st.next)
    || (Array.isArray(st.answers) && st.answers.some((a) => isObj(a) && (past(a.next) || ends(a.steps))))));
  const mine = from.path.find((p) => p.step === decision.step.id);
  return (Array.isArray(decision.step.answers) ? decision.step.answers : []).some((a) => isObj(a)
    && ((mine && (isText(a.answer) ? a.answer : '') !== mine.answer) || past(a.next) || ends(a.steps)));
}

// Version 3: an answer or a top-level step may go on to a later top-level step (docs/plans/graph-procedures.md). Only
// to one later in the list, so the top-level order is an order the routes can be walked in: there is no way round
// except going back, and "the steps before it" means what it always has.
function nextError({ where, target, from }, places) {
  const to = places.get(target);
  if (!to) return `${where} goes on to ${show(target)}, which isn't one of the procedure's steps`;
  if (to.path.length) return `${where} goes on to step ${target}, which is under a decision's answer: next can only name a top-level step`;
  if (to.index <= places.get(from).index) return `${where} goes on to step ${target}, which isn't after it: next can only name a later top-level step (to do steps again, an answer goes back)`;
  return '';
}

/**
 * The steps of a valid version 3 procedure that no route reaches: a top-level step nothing goes on to, and a step
 * after one that ends the route, in its own list. Walked from the first step: a step goes on to its next, else the
 * step after it, unless it ends; a decision's answer, after its own steps, to its next, or back (where the route has
 * been), else on as the decision does. Returns their ids, in reading order.
 */
export function unreachedSteps(doc) {
  const top = doc.steps;
  const at = new Map(top.map((st, i) => [st.id, i]));
  const dead = [];
  // A list of steps walked: the top-level steps it goes on to, and whether the route goes on after it.
  const run = (list) => {
    const to = new Set();
    for (let k = 0; k < list.length; k++) {
      const st = list[k];
      let on = !(kindOf(st, doc) !== 'decide' && typeof st.back === 'string');
      // A decision's answers are walked even when it ends the route: an answer may still go on to a later step.
      if (on && kindOf(st, doc) === 'decide') {
        on = false;
        for (const a of st.answers) {
          const r = run(Array.isArray(a.steps) ? a.steps : []);
          r.to.forEach((n) => to.add(n));
          if (!r.on || 'back' in a) continue;
          if ('next' in a) to.add(at.get(a.next));
          else on = true;
        }
      }
      if (st.end === true) on = false;
      if (!on) { dead.push(...list.slice(k + 1).map((x) => x.id)); return { to, on: false }; }
    }
    return { to, on: true };
  };
  const reached = new Set([0]);
  const queue = [0];
  while (queue.length) {
    const i = queue.shift();
    const r = run([top[i]]);
    const after = r.on ? ('next' in top[i] ? at.get(top[i].next) : i + 1) : null;
    for (const n of [...r.to, ...(after !== null && after < top.length ? [after] : [])]) if (!reached.has(n)) { reached.add(n); queue.push(n); }
  }
  const unreached = new Set([...top.filter((_, i) => !reached.has(i)).map((st) => st.id), ...dead]);
  return flattenSteps(doc).map((x) => x.step.id).filter((id) => unreached.has(id));
}

/**
 * Check a parsed procedure. Returns { errors, warnings }, each a list of sentences; a procedure with errors is
 * left out. Kinds this version doesn't know, and keys nothing uses, are warnings, so a newer conversion never
 * breaks an older Power Loader.
 */
export function validateProcedure(doc) {
  const errors = [];
  const warnings = [];
  if (!isObj(doc)) return { errors: ['A procedure must be a JSON object'], warnings };
  const unused = (obj, keys, at, who = 'this version') => {
    for (const k of Object.keys(obj)) if (!keys.includes(k)) warnings.push(`${at} has a key ${who} doesn't use, ${show(k)}: it is ignored`);
  };
  if (!SCHEMAS.includes(doc.schema)) errors.push(`schema must be ${show(SCHEMA)}${doc.schema === undefined || typeof doc.schema !== 'string' || !/^powerloader-procedure\//.test(doc.schema) ? '' : `, ${show(SCHEMA_2)}, ${show(SCHEMA_3)} or ${show(SCHEMA_4)}`}`);
  const v2 = hasV2(doc);
  const v3 = isGraph(doc);
  noteOlder(doc);
  if (doc.id === undefined) errors.push('The procedure has no id');
  else if (typeof doc.id !== 'string' || !ID.test(doc.id)) errors.push(`The procedure's id ${typeof doc.id === 'string' ? `${show(doc.id)} isn't allowed` : `isn't allowed (it is ${typeName(doc.id)})`}: ${idRule(doc.id)}`);
  if (!isText(doc.name)) errors.push('The procedure has no name');
  else if (chars(doc.name) > LIMITS.name) errors.push(`The procedure's name is over ${LIMITS.name} characters`);
  for (const k of ['version', 'summary', 'intro']) if (doc[k] !== undefined && typeof doc[k] !== 'string') errors.push(`The procedure's ${k} must be text`);
  if (typeof doc.intro === 'string' && chars(doc.intro) > LIMITS.intro) errors.push(`The procedure's intro is over ${LIMITS.intro} characters`);
  if (doc.tags !== undefined && !(Array.isArray(doc.tags) && doc.tags.every((t) => typeof t === 'string'))) errors.push("The procedure's tags must be a list of text");
  if (doc.source !== undefined) {
    if (!isObj(doc.source) || ['url', 'updated'].some((k) => k in doc.source && typeof doc.source[k] !== 'string')) errors.push("The procedure's source must be an object of text (url, updated)");
    else unused(doc.source, ['url', 'updated'], "The procedure's source");
  }
  // The id of the group it is listed in (optional): library.json's groups names it.
  if (doc.group !== undefined && (typeof doc.group !== 'string' || !ID.test(doc.group))) {
    errors.push(`The procedure's group ${typeof doc.group === 'string' ? `${show(doc.group)} isn't allowed` : `isn't allowed (it is ${typeName(doc.group)})`}: a group's id, ${ID_RULE}`);
  }
  unused(doc, TOP_KEYS, 'The procedure');

  const systems = new Set();
  if (doc.systems !== undefined) {
    if (!Array.isArray(doc.systems)) errors.push("The procedure's systems must be a list");
    else {
      if (doc.systems.length > LIMITS.systems) errors.push(`The procedure has ${doc.systems.length} systems: at most ${LIMITS.systems}`);
      doc.systems.forEach((s, i) => {
        if (!isObj(s)) { errors.push(`systems[${i}] isn't an object`); return; }
        let at = `systems[${i}]`;
        if (s.id === undefined) errors.push(`${at} has no id`);
        else if (typeof s.id !== 'string' || !ID.test(s.id)) errors.push(badId(at, s.id, idRule(s.id)));
        else {
          if (systems.has(s.id)) errors.push(`The system id ${s.id} is used more than once`);
          systems.add(s.id);
          at = `System ${s.id}`;
        }
        if (!isText(s.name)) errors.push(`${at} has no name`);
        else if (chars(s.name) > LIMITS.name) errors.push(`${at} has a name over ${LIMITS.name} characters`);
        if (s.hint !== undefined && typeof s.hint !== 'string') errors.push(`${at}: hint must be text`);
        unused(s, ['id', 'name', 'hint'], at);
      });
    }
  }

  const values = new Map();
  if (doc.values !== undefined) {
    if (!Array.isArray(doc.values)) errors.push("The procedure's values must be a list");
    else {
      if (doc.values.length > LIMITS.values) errors.push(`The procedure has ${doc.values.length} values: at most ${LIMITS.values}`);
      doc.values.forEach((v, i) => {
        if (!isObj(v)) { errors.push(`values[${i}] isn't an object`); return; }
        let at = `values[${i}]`;
        if (v.id === undefined) errors.push(`${at} has no id`);
        else if (typeof v.id !== 'string' || !VALUE_ID.test(v.id)) errors.push(badId(at, v.id, VALUE_ID_RULE));
        else {
          if (values.has(v.id)) errors.push(`The value id ${v.id} is used more than once`);
          else values.set(v.id, v);
          at = `Value ${v.id}`;
        }
        if (!isText(v.name)) errors.push(`${at} has no name`);
        else if (chars(v.name) > LIMITS.name) errors.push(`${at} has a name over ${LIMITS.name} characters`);
        if (v.type !== undefined && !TYPES.includes(v.type)) errors.push(typeof v.type === 'string' ? `${at} has the type ${show(v.type)}, which isn't one of ${TYPES.join(', ')}` : `${at} has a type that isn't one of ${TYPES.join(', ')} (it is ${typeName(v.type)})`);
        if (v.note !== undefined && typeof v.note !== 'string') errors.push(`${at}: note must be text`);
        unused(v, ['id', 'name', 'type', 'note', ...(v2 ? ['derive', 'each'] : [])], at);
        // One for each item (procedure 2): what the list is of, an id; it is read or typed, never worked out.
        if (v2 && v.each !== undefined) {
          if (typeof v.each !== 'string' || !ITEM.test(v.each)) errors.push(`${at}: each must be the id of what the value is one of for each, such as householdMember (letters and digits)`);
          else if (v.derive !== undefined) errors.push(`${at} has each and derive: a value for each item is read or written down, and what is worked out from it is a value of its own`);
        }
      });
    }
  }

  const used = new Set();
  const stepIds = new Set();
  // Each step's place, in reading order: its index and path, for checking where an answer goes back to.
  const places = new Map();
  let count = 0;
  const c = {
    errors, warnings, systems, values, unused, backs: [], sets: [], v2, v3, decisions: [], index: () => places.size - 1,
    // Version 3: each next, checked once every step's place is known; from: the top-level step it is on or under.
    nexts: [], top: null,
    use(id, at, verb) {
      used.add(id);
      if (!values.has(id)) errors.push(`${at} ${verb} ${show(id)}, which isn't one of the procedure's values`);
    },
    jump(target, where) {
      if (typeof target !== 'string' || !ID.test(target)) errors.push(`${where} goes on to a step that isn't allowed${typeof target === 'string' ? `, ${show(target)}` : ` (it is ${typeName(target)})`}: a step's id`);
      else if (c.top) c.nexts.push({ where, target, from: c.top });
    },
    walk(list, path, jsonPath) {
      list.forEach((step, i) => {
        count++;
        const p = `${jsonPath}[${i}]`;
        if (!isObj(step)) { errors.push(`${p} isn't an object`); return; }
        let at = p;
        if (step.id === undefined) errors.push(`${p} has no id`);
        else if (typeof step.id !== 'string' || !ID.test(step.id)) errors.push(badId(p, step.id, idRule(step.id)));
        else {
          if (stepIds.has(step.id)) errors.push(`The step id ${step.id} is used more than once`);
          else places.set(step.id, { index: places.size, path, kind: step.kind, step });
          stepIds.add(step.id);
          at = `Step ${step.id}`;
        }
        if (!path.length) c.top = typeof step.id === 'string' && places.get(step.id)?.path === path ? step.id : null;
        if (!isText(step.kind)) errors.push(`${at} has no kind`);
        if (!isText(step.text)) errors.push(`${at} has no text`);
        else if (chars(step.text) > LIMITS.text) errors.push(`${at} has text over ${LIMITS.text} characters`);
        if (step.url !== undefined && !isStepUrl(step.url)) errors.push(typeof step.url === 'string' ? `${at}'s url ${show(step.url)} isn't a web address: it must start http:// or https://, have no spaces and be at most ${LIMITS.url} characters` : `${at}'s url must be a web address (it is ${typeName(step.url)})`);
        // Version 3: a top-level step may go on to a later one, and any step may end the route; not both. Checked
        // whatever the kind, as where the route goes is the procedure's, not the kind's.
        if (v3 && 'end' in step && step.end !== true) errors.push(`${at}: end must be true`);
        if (v3 && 'next' in step) {
          if (path.length) errors.push(`${at} is under a decision's answer and has next: only a top-level step or an answer can go on to another step`);
          else if (step.end === true) errors.push(`${at} has both next and end: a step goes on or ends the route, not both`);
          else c.jump(step.next, at);
        }
        // Version 3: a plain step may go back (a loop), and set values; a decision does both on its answers.
        if (v3 && 'back' in step) {
          if (step.kind === 'decide') errors.push(`${at} is a decision with back: a decision goes back on its answers`);
          else if ('next' in step || step.end === true) errors.push(`${at} has back and ${'next' in step ? 'next' : 'end'}: a step goes back, goes on or ends the route, only one`);
          else if (typeof step.back !== 'string' || !ID.test(step.back)) errors.push(`${at} goes back to a step that isn't allowed${typeof step.back === 'string' ? `, ${show(step.back)}` : ` (it is ${typeName(step.back)})`}: a step's id`);
          else if (typeof step.id === 'string') c.backs.push({ where: at, target: step.back, decision: step.id, path, plain: true });
        }
        if (v3 && 'sets' in step) {
          if (step.kind === 'decide') errors.push(`${at} is a decision with sets: a decision sets values on its answers`);
          else setsOf(step.sets, at, c, { step: step.id });
        }
        if (!isText(step.kind)) return;
        if (kindOf(step) === 'other' && step.kind !== 'other') {
          // Kept, and treated as other. Its keys may mean something to a newer version, so none is checked.
          warnings.push(`${at} is of a kind this version doesn't know, ${show(step.kind)}: it is treated as other`);
          return;
        }
        const own = KINDS[step.kind].keys;
        const allowed = [...STEP_KEYS, ...(v3 ? ['next', 'end', 'back', 'sets'] : []), ...Object.keys(own)];
        if ('answers' in step && step.kind !== 'decide') {
          errors.push(`${at} has answers, but only a decide step has answers`);
          allowed.push('answers'); // reported once, as the error
        }
        unused(step, allowed, at, 'its kind');
        // A wait is its days: it has nothing else to say how long.
        for (const [k, fn] of Object.entries(own)) if (k in step || k === 'answers' || (k === 'days' && step.kind === 'wait')) fn(step[k], at, c, step, path, p);
        const email = step.kind === 'email' && isObj(step.email) ? Object.values(step.email) : [];
        const words = step.kind === 'document' && isObj(step.document) ? Object.values(step.document).filter((x) => typeof x === 'string') : [];
        const found = personalIn([step.text, ...email, ...words, ...(step.kind === 'decide' && Array.isArray(step.answers) ? step.answers.map((a) => a?.answer) : [])]);
        if (found.length) warnings.push(personalWarning(at, found));
        if (step.kind === 'read' && !(step.reads?.length)) warnings.push(`${at} is a read step that reads no values`);
        if (step.kind === 'fill' && !(step.fills?.length)) warnings.push(`${at} is a fill step that fills no values`);
      });
    },
  };
  if (v2) {
    for (const v of values.values()) if (v.derive !== undefined) deriveCheck(v, `Value ${v.id}`, c);
    errors.push(...deriveCycles(values));
  }
  if (!Array.isArray(doc.steps) || !doc.steps.length) errors.push('The procedure has no steps');
  else {
    c.walk(doc.steps, [], 'steps');
    if (count > LIMITS.steps) errors.push(`The procedure has ${count} steps counting nested ones: at most ${LIMITS.steps}`);
    for (const b of c.backs) { const e = backError(b, places, v3); if (e) errors.push(e); }
    if (c.sets.length) {
      const gets = new Map();
      for (const { step } of flattenSteps(doc)) {
        if (!isObj(step)) continue;
        const k = kindOf(step, doc);
        for (const vid of [...(k === 'read' && Array.isArray(step.reads) ? step.reads : []), ...(k === 'note' && typeof step.notes === 'string' ? [step.notes] : [])]) if (!gets.has(vid)) gets.set(vid, step.id);
      }
      errors.push(...setErrors(c.sets, values, gets));
    }
    for (const n of c.nexts) { const e = nextError(n, places); if (e) errors.push(e); }
    // A step no route reaches is a warning: it is kept, and is never part of a case.
    if (v3 && !errors.length) for (const id of unreachedSteps(doc)) warnings.push(`Step ${id} is on no route: no step or answer goes on to it`);
    if (v2 && !errors.length) {
      const flat = flattenSteps(doc);
      for (const dc of c.decisions) errors.push(...decisionErrors(dc, flat, values));
      // A worked-out value is the case's to work out: no step reads it from a page.
      for (const { step } of flat) for (const vid of kindOf(step) === 'read' && Array.isArray(step.reads) ? step.reads : []) if (values.get(vid)?.derive !== undefined) errors.push(`Step ${step.id} reads ${vid}, which is worked out: no step reads a worked-out value`);
    }
  }
  for (const id of values.keys()) if (!used.has(id)) warnings.push(`Value ${id} isn't used by any step`);
  const about = personalIn([doc.name, doc.summary, doc.intro, ...(Array.isArray(doc.tags) ? doc.tags : []),
    ...[...values.values()].flatMap((v) => [v.name, v.note]), ...(Array.isArray(doc.systems) ? doc.systems.flatMap((x) => (isObj(x) ? [x.name, x.hint] : [])) : [])]);
  if (about.length) warnings.push(personalWarning('The procedure’s name, summary, intro, tags, values or systems', about));
  if (!errors.length) warnings.push(...messWarnings(doc));
  // A version 1 or 2 file is read as it says: what a later version added is ignored, and said (version 3 is what is
  // written: docs/plans/one-model.md).
  const need = !errors.length && SCHEMAS.includes(doc.schema) ? newestUsed(doc) : doc.schema;
  if (need !== doc.schema && SCHEMAS.indexOf(need) > SCHEMAS.indexOf(doc.schema)) {
    const n = (s) => SCHEMAS.indexOf(s) + 1;
    {
      const steps = flattenSteps({ steps: doc.steps }).map((x) => x.step);
      const uses = [...(v2 ? [] : [steps.some((st) => st.url !== undefined) ? 'a step’s url' : null, steps.some((st) => st.kind === 'wait') ? 'a wait' : null,
        steps.some((st) => Array.isArray(st.answers) && st.answers.some((a) => isObj(a) && 'when' in a)) ? 'an answer’s when' : null,
        (doc.values || []).some((v) => isObj(v) && 'derive' in v) ? 'a value’s derive' : null,
        (doc.values || []).some((v) => isObj(v) && 'each' in v) ? 'a value’s each' : null]), ...(v3 ? [] : v3Uses(steps)), ...v4Uses(steps)].filter(Boolean);
      warnings.push(`Version ${n(doc.schema)} can’t hold ${uses.join(', ')}: make the schema ${show(need === SCHEMA_4 ? SCHEMA_4 : SCHEMA_3)}`);
    }
  }
  return { errors, warnings };
}

// ------------------------------------------------------------------ what a written procedure often gets wrong

// Words that make a step work away from the computer (a call, a letter, a home visit, a paper form to print or
// sign): on a step of a kind that needs a page on a system, the flow would wait for a page no system has. Each
// warning is a question for the person, so each pattern is work done, not a word about it: a call to a person said
// first in its clause ("Phone the tenant", not "Call the API" or "(phone the tenant / letter)"); a letter or the
// post (not a payment posted to an account); a visit to a person or their home (not "the visit record" or "Visit the
// tenant record"); a form printed or a PDF filled (not the PDF viewer, or print preview); someone signing (not a
// signature recorded, or a declaration signed on screen); meeting in person (not "the in person verification flag").
const PERSON = '(?:the (?:client|tenant|landlord|applicant|customer|claimant)(?![’\'])|them|him|her)';
const AWAY = new RegExp([
  `(?:^|[.;:!?]\\s+|\\b(?:then|and)\\s+)(?:phone|ring|call|telephone) ${PERSON}`,
  '\\b(?:by|in the) (?:post|phone|telephone|letter)\\b|\\b(?:on|over) the (?:phone|telephone)\\b',
  `\\bwrite to ${PERSON}|\\b(?:send|post) (?:a|the) letter\\b|\\bpost(?:ed)? (?:${PERSON} )?(?:it|them|a|the) (?:letter|form|copy|pack)\\b|\\bpost (?:it|them) (?:out|back|to)\\b|\\bpost it\\b(?![\\w ]{0,12}\\b(?:on|to) the (?:account|system|record))`,
  '\\bprint (?:it|them|out|off|the (?:[\\w-]+ )?(?:form|letter|copy|pack|declaration))\\b',
  '\\b(?:a|the|this) (?:[\\w-]+ )?PDF\\b(?! (?:viewer|reader|preview))|\\bPDF form\\b|\\bpaper (?:form|copy)\\b',
  `\\bvisit (?:the|their) (?:property|home|house)\\b|\\bvisit ${PERSON}(?! (?:record|file|page|account|details|notes|screen))\\b|\\bat (?:their )?home\\b`,
  '\\b(?:at|do|make|book|arrange|carry out|during) (?:a|the) home visit\\b',
  `\\b(?:get|ask) ${PERSON} to sign\\b|\\bhave ${PERSON} sign\\b|\\bwet signature\\b`,
  `\\bwait for ${PERSON} to (?:call|ring|phone|reply|write)\\b|\\bmeet ${PERSON}`,
  '\\bin person\\b(?! (?:verification|check|flag|id\\b))',
].join('|'), 'i');
// A value's name as words to compare: synonyms and abbreviations made the same ("NI number", "NINO" and "National
// Insurance no."; "Tel", "Phone number" and "Telephone"; "Post code"; "E-mail"; "Surname"), and a possessive made
// plain. A role word that tells two people apart stays ("Tenant phone" isn't "Client phone"), except before an
// identifier only one person has here: "Client's NI number" is the NI number. "No" or "Ref" alone are left alone.
const SAME_WORDS = [
  [/\be-?mail address\b|\be-mail\b/g, 'email'], [/\bnino\b/g, 'national insurance number'], [/\bn\.?\s?i\.?(?=\s|$)/g, 'national insurance'],
  [/\bref\.?(?=\s+(?:no|num|nr|number)\b)/g, 'reference'], [/(?<=\S\s+)(?:no|num|nr)\.?(?=\s|$)/g, 'number'], [/\bd\.?o\.?b\.?(?=\s|$)/g, 'date of birth'],
  [/(?<=\S\s+)ref\.?(?=\s|$)/g, 'reference'], [/\b(?:telephone|tel)\b/g, 'phone'], [/\bphone number\b/g, 'phone'], [/\bpost code\b/g, 'postcode'],
  [/\bsurname\b|\bfamily name\b/g, 'last name'], [/\bforename\b|\bgiven name\b/g, 'first name'],
];
const ONLY_ONE = /^(?:client|tenant|customer|applicant|claimant) (national insurance number|date of birth)$/;
const nameWords = (name) => {
  const plain = String(name).toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9. -]+/g, ' ').replace(/\s+/g, ' ').trim();
  const w = SAME_WORDS.reduce((t, [re, to]) => t.replace(re, to), plain).replace(/[.-]/g, ' ').replace(/\s+/g, ' ').trim();
  return w.replace(ONLY_ONE, '$1');
};
// Words that start work days or weeks later (a review six weeks after a referral, a reminder to chase in two weeks):
// a case is worked one at a time, so in version 2 a wait step goes before it (in version 1, it may be a procedure of
// its own). Each sentence on its own; one about
// a date ("the date 14 days after the claim", "the 28 days after notice served date") is a value, not a wait.
const N = '(?:\\d+|a|an|one|a few|few|two|three|four|five|six|seven|eight|nine|ten|twelve)';
const SPAN = `${N} (?:working )?(?:days?|weeks?|months?)`;
const LATER = new RegExp([
  `\\b${SPAN} later\\b`,
  `(?:^|\\b(?:then|and)\\s+)${SPAN} (?:after|on)\\b`,
  `\\b(?:after|in|wait|waiting) ${SPAN}\\b`,
  `\\bno (?:reply|answer|response|payment|contact)\\b[^.;:!?]{0,40}\\bwithin ${SPAN}\\b`,
].join('|'), 'i');
const laterIn = (text) => {
  for (const part of String(text).split(/[.;:!?]\s+|,\s*/)) {
    if (/\bdate\b/i.test(part)) continue;
    const m = LATER.exec(part.trim());
    if (m) return m[0];
  }
  return null;
};
const listIds = (ids) => (ids.length === 1 ? ids[0] : `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`);

// ------------------------------------------------------------------ warnings, as shown

// Kinds of warning that repeat across a large procedure, with words for many of them (n > 1). A kind not here is
// grouped all the same, under the first warning of its kind.
const WARNING_KINDS = [
  [/^Step \S+ is a fill step that fills no values$/, (n) => `${n} fill steps don’t name their values yet: they’re named while grounding`],
  [/^Step \S+ is a read step that reads no values$/, (n) => `${n} read steps don’t name their values yet: they’re named while grounding`],
  [/^Step \S+ is on no route: no step or answer goes on to it$/, (n) => `${n} steps are on no route: no step or answer goes on to them`],
  [/^Step \S+ is a decision whose answers all have no steps$/, (n) => `${n} decisions have no steps on any of their answers`],
  [/^Value \S+ isn't used by any step$/, (n) => `${n} values aren’t used by any step`],
];
// A warning's kind: its words with the step, answer, value and quoted words it names taken out.
const warningKind = (w) => String(w)
  .replace(/\bStep [A-Za-z0-9_-]+(?:, answer \d+,)?(?:’s)?/g, 'Step #')
  .replace(/\bValue [A-Za-z0-9_-]+/g, 'Value #')
  .replace(/“[^”]*”/g, '“…”');

/**
 * A procedure's warnings as the sidebar shows them (display only: validateProcedure() reports each one): those of a
 * kind, differing only in the step, value or quoted words they name, are one group, in the order the kinds first
 * appear. [{ text, warnings }]: a group of one has its warning as its text; a larger one, a line with its count
 * ("206 fill steps don’t name their values yet: …"), and every warning under it.
 */
export function groupWarnings(warnings) {
  const groups = new Map();
  for (const w of Array.isArray(warnings) ? warnings : []) {
    const k = warningKind(w);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(String(w));
  }
  return [...groups.values()].map((list) => {
    if (list.length === 1) return { text: list[0], warnings: list };
    const known = WARNING_KINDS.find(([re]) => re.test(list[0]));
    return { text: known ? known[1](list.length) : `${list.length} warnings like this one: ${list[0]}`, warnings: list };
  });
}

/**
 * Warnings for what written procedures often get wrong, on a valid procedure: a value used (filled, checked or put
 * in an email) before any step reads it or writes it down; two values that are one under different names ("NI
 * number", "National Insurance no."); an email naming a {value} the procedure doesn't have; a step on a system
 * whose words are work away from the computer (a phone call, a letter, a paper form); the first step that starts
 * work days or weeks later (a procedure that is really two).
 */
export function messWarnings(doc) {
  const out = [];
  const flat = flattenSteps(doc);
  const ids = new Set((doc.values || []).map((v) => v.id));
  const gotAt = new Map(); // value id → the first step that reads it or writes it down
  flat.forEach(({ step }) => {
    const kind = kindOf(step);
    for (const vid of [...(kind === 'read' && Array.isArray(step.reads) ? step.reads : []), ...(kind === 'note' && typeof step.notes === 'string' ? [step.notes] : [])]) if (!gotAt.has(vid)) gotAt.set(vid, step.id);
  });
  const seen = new Set();
  let laterSaid = false;
  // A wait inside work done again until something holds (an answer going back to an earlier step, such as a reminder
  // every 14 days until they pay) is how the procedure repeats, not a procedure of its own.
  const at = new Map(flat.map(({ step }, i) => [step.id, i]));
  const loops = flat.flatMap(({ step }, i) => (kindOf(step) === 'decide' && Array.isArray(step.answers) ? step.answers.filter((a) => isText(a?.back) && at.has(a.back)).map((a) => [at.get(a.back), i]) : []));
  const inLoop = (id) => loops.some(([from, to]) => at.get(id) >= from && at.get(id) <= to);
  // A step right after a wait at its path is the work later the wait is for (procedure 2).
  const afterWait = (i) => { for (let j = i - 1; j >= 0; j--) if (JSON.stringify(flat[j].path) === JSON.stringify(flat[i].path)) return kindOf(flat[j].step) === 'wait'; return false; };
  flat.forEach(({ step }, i) => {
    const kind = kindOf(step);
    const uses = [];
    if (kind === 'fill' && Array.isArray(step.fills)) uses.push(...step.fills);
    if (kind === 'check' && isObj(step.check)) uses.push(step.check.value);
    const named = kind === 'email' && isObj(step.email) ? [step.email.subject, step.email.body, step.email.to, step.email.cc].flatMap((t) => templateVars(typeof t === 'string' ? t : ''))
      : kind === 'document' && isObj(step.document) ? [step.document.markdown, step.document.filename].flatMap((t) => templateVars(typeof t === 'string' ? t : '')) : [];
    uses.push(...named.filter((k) => ids.has(k)));
    const early = [...new Set(uses)].filter((vid) => gotAt.has(vid) && !seen.has(gotAt.get(vid)));
    if (early.length) out.push(`Step ${step.id} uses ${listIds(early)} before any step reads ${early.length === 1 ? 'it' : 'them'} (step ${listIds([...new Set(early.map((v) => gotAt.get(v)))])}, later): put the steps in the order they are done`);
    const unknown = [...new Set(named.filter((k) => !ids.has(k) && k !== 'ref' && !(kind === 'document' && k === TODAY)))];
    if (unknown.length) out.push(`Step ${step.id}’s ${kind} has ${unknown.map((k) => `{${k}}`).join(', ')}, which ${unknown.length === 1 ? 'isn’t one' : 'aren’t'} of the procedure’s values: it is ${kind === 'email' ? 'sent' : 'written'} as it is`);
    const away = (kind === 'visit' ? isText(step.system) : ['read', 'fill'].includes(kind)) && typeof step.text === 'string' ? AWAY.exec(step.text) : null;
    if (away) out.push(`Step ${step.id} reads like work away from the computer (“${away[0].replace(/^[.;:!?\s]*(?:(?:then|and)\s+)?/i, '')}”): as a ${kind} step it waits for a page on a system, so make it other if no system has a page for it`);
    const later = typeof step.text === 'string' && !inLoop(step.id) && kind !== 'wait' && !afterWait(i) ? laterIn(step.text) : null;
    if (later && !laterSaid) {
      laterSaid = true;
      const said = `Step ${step.id} starts work later (“${later.replace(/^(?:then|and)\s+/i, '')}”): a case is worked one at a time, so `;
      out.push(hasV2(doc) ? `${said}put a wait step (kind wait, with its days) before it: the case waits, then the steps from here follow` : `${said}the steps from here may be a procedure of their own`);
    }
    seen.add(step.id);
  });
  const byWords = new Map();
  for (const v of doc.values || []) {
    const w = nameWords(v.name);
    if (!w) continue;
    if (byWords.has(w)) out.push(`Values ${byWords.get(w).id} (“${byWords.get(w).name}”) and ${v.id} (“${v.name}”) look like the same value: make them one if they are`);
    else byWords.set(w, v);
  }
  return out;
}

/**
 * Read a procedure file's text, as the library, import and tools/check-procedures.mjs do: its size, then
 * JSON, then validateProcedure(). Returns { doc, errors, warnings }; doc is null when it can't be parsed.
 */
export function readProcedure(text) {
  // A UTF-16 unit is at least one byte of UTF-8, so a longer string is over without encoding it.
  if (text.length > LIMITS.bytes || new TextEncoder().encode(text).length > LIMITS.bytes) return { doc: null, errors: [`The file is over ${LIMITS.bytes} bytes`], warnings: [] };
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { doc: null, errors: [`The file isn't JSON: ${e.message}`], warnings: [] }; }
  return { doc, ...validateProcedure(doc) };
}

// ------------------------------------------------------------------ reading order

/**
 * Every step of a valid procedure in reading order (a decision, then its answers' steps in order, then the
 * step after it), each with its path: the decisions and answers it is under, outermost first, as
 * [{ step: 's6', answer: 'The fraud team' }]. A step of a kind this version doesn't know is treated as other,
 * so nothing under it is walked.
 */
export function flattenSteps(procedure) {
  noteOlder(procedure);
  const out = [];
  const walk = (steps, path) => {
    for (const step of steps) {
      out.push({ step, path });
      if (kindOf(step) !== 'decide') continue;
      for (const a of step.answers) walk(a.steps || [], [...path, { step: step.id, answer: a.answer }]);
    }
  };
  walk(procedure.steps, []);
  return out;
}

// ------------------------------------------------------------------ drafting by rule

const PAGE_NAME = 80; // a page's name, as renamePage() keeps it (PAGE_NAME_MAX)
const LABEL = 80; // a field's label
const TEXT = 5000; // a step's instructions, and a flow's guidance
// Text cut to at most n UTF-16 units (the flow's own limits count them), never splitting a character.
const cutTo = (s, n) => {
  if (s.length <= n) return s;
  let out = '';
  for (const ch of s) { if (out.length + ch.length > n) break; out += ch; }
  return out;
};
// A name or label from a step's text: one line, cut to n, ending … when it was longer.
const nameFrom = (s, n) => { const one = s.trim().replace(/\s+/g, ' '); return one.length <= n ? one : `${cutTo(one, n - 1).trimEnd()}…`; };
/** A page's name drafted from a step's words, as the draft names it. */
export const pageNameFrom = (text) => nameFrom(String(text), PAGE_NAME);
const pathKey = (path) => JSON.stringify(path.map((p) => [p.step, p.answer]));
// Is inner the same path as outer, or under it?
const within = (outer, inner) => outer.length <= inner.length && outer.every((p, i) => p.step === inner[i].step && p.answer === inner[i].answer);

// How each value is used anywhere in the procedure (flattenSteps()), by the keys its steps' kinds use: uses, value
// id → Set of 'reads' | 'fills' | 'notes' | 'checks'; fillers, value id → the indexes of the fill steps that fill it.
const usesOf = (flat) => {
  const uses = new Map();
  const fillers = new Map();
  const use = (vid, how) => { if (!uses.has(vid)) uses.set(vid, new Set()); uses.get(vid).add(how); };
  flat.forEach(({ step }, i) => {
    const own = KINDS[kindOf(step)].keys;
    for (const k of ['reads', 'fills']) if (Object.hasOwn(own, k) && Array.isArray(step[k])) for (const vid of step[k]) use(vid, k);
    if (Object.hasOwn(own, 'fills') && Array.isArray(step.fills)) for (const vid of new Set(step.fills)) fillers.set(vid, [...(fillers.get(vid) || []), i]);
    if (Object.hasOwn(own, 'notes') && typeof step.notes === 'string') use(step.notes, 'notes');
    if (Object.hasOwn(own, 'check') && isObj(step.check) && typeof step.check.value === 'string') use(step.check.value, 'checks');
  });
  return { uses, fillers };
};

// The field drafted for a value: keyed by its id, labelled with its name, typed by its hint or a guess from its
// name; the library's own field when it has one by that key, with clash saying so when the types differ. Typed by
// the caseworker when it is written down or checked, and never read on a page. { def, clash: text | null }
// v2: a version 2 procedure's: a yes/no value reads "Yes, since …" as yes (fields.js yesNoFirst).
const valueField = (v, how = new Set(), library = {}, v2 = false) => {
  // Worked out (procedure 2): never typed, of the type its way gives when the procedure doesn't say.
  const worked = v.derive !== undefined;
  const typed = !worked && !how.has('reads') && (how.has('notes') || how.has('checks'));
  const type = v.type || (worked ? deriveType(deriveWays(v.derive)[0] || {}, new Map()) : guessType(v.name));
  let def = { label: nameFrom(v.name, LABEL), type, ...(typed ? { manual: true } : {}) };
  let clash = null;
  if (Object.hasOwn(library, v.id) && isObj(library[v.id])) {
    if (typeOf(library[v.id]) !== type) clash = `${v.name} (${v.id}) ${v.type ? `is ${type} in the procedure but` : `looks like ${type} by its name but is`} ${typeOf(library[v.id])} in the library’s fields: the library’s field is used`;
    def = { ...libraryDef(library[v.id]), ...(typed ? { manual: true } : {}) };
  }
  // One for each item (a list in the case, lib/lists.js): its field is a list's column, whatever the library's is.
  // A name of each of them (each person in the household's) is personal data: the AI boundary knows it as a name.
  return { def: cleanDef({ ...def, ...(worked ? { derive: flowDerive(v.derive) } : {}), ...(v2 && typeOf(def) === 'boolean' ? { yesNoFirst: true } : {}), ...(isEach(v) ? { each: v.each } : {}), ...(isEach(v) && !def.privacy && nameLike(v) ? { privacy: 'person_name' } : {}), procedure: v.id, drafted: true }), clash };
};

// A page as drafting makes it: no template, no instructions yet, marked as drafted.
const blankPage = (role, name, id, url) => ({
  id, role, name, url, required: [], draft: null, ...(role === 'guide' ? { match: '', ...(url ? { fromSystem: url } : {}) } : {}),
  ...(role === 'email' ? { email: { to: '', cc: '', subject: '', body: '' } } : {}), ...(role === 'document' ? { document: { template: null, filename: '' } } : {}),
  step: { text: '', links: [] }, procedure: [], drafted: true,
});
// The address this computer has for a page's system, for the roles that have one. A page to visit keeps it as
// fromSystem too: it isn't grounded until a case goes through it (addressFromSystem()).
const addressFor = (role, system, systems) => (['guide', 'input', 'output'].includes(role) && system && Object.hasOwn(systems, system) && typeof systems[system] === 'string' ? systems[system] : '');

/**
 * A draft flow from a valid procedure, by rule (*Drafting by rule*), with no AI: pages, fields, conditions, rules
 * and instructions, none of it tested. Pure: the same input always gives the same draft. fields: the connected
 * library's fields; systems: the addresses this computer has for the procedure's systems (`procedureSystems`);
 * from: where the procedure came from, 'library' or 'file'; id and at: the new flow's id and when it is made.
 * Every step ends up in exactly one place, recorded there as its `procedure` key: a page (`page.procedure`, its
 * own page or a line in another's instructions), a field (`field.procedure`: the value, or the step for a
 * decision or a yes/no check) or rules (`rule.procedure`). Returns { flow, notes }: notes are what the panel
 * says about the draft, each { code, text, step? }.
 */
export function draftFromProcedure(original, { fields: library = {}, systems = {}, from = 'library', id = `f-${original.id}`, at = '', external = [] } = {}) {
  const procedure = asRead(original);
  const flat = flattenSteps(procedure);
  // Where steps share a page: a step's path, and its part of that path's list (graphParts()), so a step another
  // goes on to, or the step after a decision, starts a page of its own.
  const keys = graphParts(procedure, flat);
  const values = new Map((procedure.values || []).map((v) => [v.id, v]));
  const { uses, fillers } = usesOf(flat);
  const notes = [];
  const intro = typeof procedure.intro === 'string' ? procedure.intro : '';
  if (intro.length > TEXT) notes.push({ code: 'intro-cut', text: `The procedure’s intro is over ${TEXT} characters, so the flow’s guidance has only its first ${TEXT}` });
  const flow = {
    schema: FLOW_SCHEMA, id, name: nameFrom(procedure.name, 80), guidance: cutTo(intro, TEXT), created: at, updated: at, fields: {}, pages: [], journey: [], timelines: [],
    procedure: { id: procedure.id, version: procedure.version || '', name: procedure.name, from, doc: structuredClone(original), notNeeded: [] },
  };

  // Fields. A value's key is its id; a step's own field (a decision, a yes/no) gets a key no value or library field has.
  const taken = Object.fromEntries([...Object.keys(library), ...values.keys()].map((k) => [k, true]));
  const value = (vid) => {
    if (Object.hasOwn(flow.fields, vid)) return;
    const { def, clash } = valueField(values.get(vid), uses.get(vid), library, hasV2(original));
    if (clash) notes.push({ code: 'clash', value: vid, text: clash });
    flow.fields[vid] = def;
    // A value worked out from others: they are fields too.
    if (values.get(vid)?.derive !== undefined) for (const src of deriveIds(values.get(vid).derive)) if (values.has(src)) value(src);
  };
  const field = (def, stepId) => {
    const key = fieldKey(def.label, taken);
    taken[key] = true;
    flow.fields[key] = cleanDef({ ...def, procedure: stepId, drafted: true });
    return key;
  };

  // Pages, each with the index and path of the step that made it.
  const entries = [];
  const placed = new Map(); // step index → the page it is on
  const held = new Map(); // step index → the page with its line, for a step whose place is a field
  const lines = new Map(); // page → [{ index, text }]
  const ids = new Set();
  const pageId = (base) => { let pid = base; for (let n = 2; ids.has(pid); n++) pid = `${base}-${n}`; ids.add(pid); return pid; };
  // A page's key: its step's (keys), the first step's for Start, else its path's.
  const keyAt = (index, path) => (Number.isInteger(index) && index >= 0 && index < flat.length ? keys[index] : index === -1 && flat.length ? keys[0] : pathKey(path));
  const page = (role, name, base, index, path, system) => {
    const p = blankPage(role, name, pageId(base), addressFor(role, system, systems));
    entries.push({ page: p, index, path, key: keyAt(index, path) });
    return p;
  };
  const addLine = (p, index, text) => { if (!lines.has(p)) lines.set(p, []); lines.get(p).push({ index, text }); };
  const visits = new Map(); // step index → its placement, waiting for the visits phase
  const pending = { rules: [], others: [], lines: [] };
  const pageOf = (j) => {
    if (!placed.has(j) && visits.has(j)) { const fn = visits.get(j); visits.delete(j); fn(); }
    return placed.get(j) || null;
  };
  let start = null;
  // The flow's first page, when it is always needed; otherwise a page to visit put first, "Start": the first step
  // can't depend on the case. Questions asked before any page are answered there.
  const firstPage = () => {
    const first = [...entries].sort((a, b) => a.index - b.index)[0];
    // A page of the first step's part: the steps the case starts with.
    if (first && first.key === keys[0]) return first.page;
    if (!start) {
      start = page('guide', 'Start', 'p-start', -1, []);
      notes.push({ code: 'start', text: 'The first steps aren’t on a page, so the draft starts with a page to visit, “Start”, that goes on to where they lead' });
    }
    return start;
  };
  // The steps an answer goes back to.
  const goneBackTo = goneBackIds(procedure);
  const ctx = (i) => {
    const { step } = flat[i];
    const sibling = (j) => (j >= 0 && j < flat.length && keys[j] === keys[i] ? { step: flat[j].step, index: j } : null);
    return {
      index: i, first: i === 0, goneBackTo: goneBackTo.has(step.id), fields: flow.fields, valueIds: new Set((procedure.values || []).map((v) => v?.id)),
      value, field: (def) => field(def, step.id),
      gathered: (vid) => !!uses.get(vid)?.has('reads'),
      fillers: (vid) => fillers.get(vid) || [],
      later: (phase, fn) => (phase === 'visits' ? visits.set(i, fn) : pending[phase].push(fn)),
      note: (code, text) => notes.push({ code, step: step.id, text }),
      newPage: (role) => page(role, nameFrom(step.text, PAGE_NAME), `p-${step.id}`, i, flat[i].path, onSystem(step) ? step.system : null),
      join: (p) => { placed.set(i, p); p.procedure.push(step.id); addLine(p, i, step.text); },
      line: (p, text) => addLine(p, i, text),
      rule: (p, rule) => { p.form = p.form || { rules: [] }; p.form.rules.push(structuredClone(rule)); },
      pageOf,
      prevSibling: () => sibling(i - 1),
      nextSibling: () => sibling(i + 1),
      // The page of the nearest step before (dir -1) or after (1) at this path that is on a page.
      // It stops at a decision at this path: a page never has steps on both sides of one.
      samePath: (dir) => {
        for (let j = i + dir; j >= 0 && j < flat.length; j += dir) {
          if (keys[j] !== keys[i]) continue;
          if (placed.has(j)) return placed.get(j);
          if (kindOf(flat[j].step) === 'decide') return null;
        }
        return null;
      },
      // Is step j's path this step's path or under it?
      under: (j) => within(flat[i].path, flat[j].path),
      // A page at this step's path for a line of its own, so it shows only when the step applies: the page of the
      // nearest step before it there; else (later: true) the first page there; else, at the top, the first page,
      // and on a branch a page to visit of its own.
      pageBefore: ({ later = true } = {}) => {
        for (let j = i - 1; j >= 0; j--) if (keys[j] === keys[i] && (placed.has(j) || held.has(j))) return placed.get(j) || held.get(j);
        const there = later ? entries.filter((e) => e.key === keys[i]).sort((a, b) => a.index - b.index)[0] : null;
        const p = there ? there.page : keys[i] !== keys[0] ? page('guide', nameFrom(step.text, PAGE_NAME), `p-${step.id}`, i, flat[i].path, null) : firstPage();
        held.set(i, p);
        return p;
      },
    };
  };

  flat.forEach(({ step }, i) => KINDS[kindOf(step)].draft(step, ctx(i)));
  for (const fn of pending.rules) fn();
  for (const i of [...visits.keys()]) pageOf(i);
  for (const fn of pending.others) fn();
  // A flow needs a page to clip, and a form to fill unless it ends with an email or a note.
  if (!entries.some((e) => e.page.role === 'input')) {
    page('input', 'Page to clip', 'p-clip', Infinity, []);
    notes.push({ code: 'no-read', text: 'The procedure has no step that reads values from a page, so the draft has an empty page to clip, “Page to clip”: a flow needs one' });
  }
  // A procedure that fills no form but sends an email, makes a document or has the caseworker write a note ends with
  // those: it needs no form (lib/flows.js startable()).
  if (!entries.some((e) => ['output', 'email', 'document'].includes(e.page.role)) && !flat.some(({ step }) => kindOf(step) === 'note')) {
    page('output', 'Form to fill', 'p-form', Infinity, []);
    notes.push({ code: 'no-fill', text: 'The procedure has no step that fills in a form, so the draft has an empty form to fill, “Form to fill”: a flow needs one' });
  }
  for (const fn of pending.lines) fn();
  draftBacks(flat, keys, entries, { placed, held, page, notes });
  // Version 3: what a step or an answer sets goes on the page it is on, or the page asking the decision.
  {
    flat.forEach(({ step }, i) => {
      const own = kindOf(step) !== 'decide' && Array.isArray(step.sets) ? [{ sets: step.sets }] : [];
      const answers = kindOf(step) === 'decide' ? step.answers.filter((a) => Array.isArray(a.sets)).map((a) => ({ sets: a.sets, answer: a.answer })) : [];
      if (!own.length && !answers.length) return;
      const p = placed.get(i) || held.get(i);
      const decision = answers.length ? stepFieldFor(flow, procedure, step.id) : null;
      if (!p || (answers.length && !decision)) { notes.push({ code: 'sets-no-page', step: step.id, text: `Step ${step.id} sets values, but ${p ? 'its decision has no question in the flow' : 'it isn’t on a page'}, so they aren’t set` }); return; }
      for (const { sets, answer } of [...own, ...answers]) {
        for (const x of sets) {
          value(x.value);
          (p.sets ||= []).push({ field: x.value, to: String(x.to), ...(answer !== undefined ? { on: { field: decision, answer } } : {}) });
        }
      }
    });
  }
  firstPage();
  // Where each page goes on to: go, next and end, never a condition copied from a decision.
  draftJumps(procedure, flat, keys, entries, { held, notes, field: (sid) => stepFieldFor(flow, procedure, sid) });

  // Instructions in reading order.
  entries.sort((a, b) => a.index - b.index);
  const order = new Map(flat.map(({ step }, i) => [step.id, i]));
  for (const { page: p } of entries) {
    let text = (lines.get(p) || []).sort((a, b) => a.index - b.index).map((l) => l.text).join('\n');
    if (text.length > TEXT) {
      text = cutTo(text, TEXT);
      notes.push({ code: 'text-cut', text: `The instructions for ${p.name} are over ${TEXT} characters, so they are cut short` });
    }
    p.step.text = text;
    p.procedure.sort((a, b) => order.get(a) - order.get(b));
  }
  flow.pages = entries.map((e) => e.page);
  flow.journey = flow.pages.map((p) => p.id);
  // Systems that are external applications here: their pages are drafted as they are done there.
  for (const sid of external) if ((procedure.systems || []).some((x) => x?.id === sid)) markExternal(flow, sid);
  return { flow, notes };
}

/**
 * A page for each answer that goes back (procedure-loops.md, *Drafting*): a page to visit with no address, after the
 * answer's own pages, with `back: { to, procedure: { step, answer } }`. It goes back to a page made before the
 * decision at the target step's own path: the page the step is on or its words are a line on, else the first page
 * after it, else the last page before it; with none, a note says so and the page has no target.
 */
function draftBacks(flat, keys, entries, { placed, held, page, notes }) {
  const index = new Map(flat.map(({ step }, i) => [step.id, i]));
  // The page a step at i goes back to step ti from: made before i at the target's own path (see below).
  const targetOf = (ti, i) => {
    const made = (p) => entries.find((e) => e.page === p);
    const before = (p) => !!p && made(p)?.index < i && made(p).key === keys[ti];
    const at = (from, to) => entries.filter((e) => e.index > from && e.index < to && e.key === keys[ti]).sort((x, y) => x.index - y.index);
    // A step that is a line in an earlier step's page (a note, a check, a step of another kind) is gone back to on
    // the first page after it, so the earlier page's steps aren't done again; failing that, on the page it is on. A
    // decision (version 3) is gone back to on the page that asks it.
    const line = !PAGE_ROLE[kindOf(flat[ti].step)] && kindOf(flat[ti].step) !== 'decide';
    const its = [placed.get(ti), held.get(ti)].find((p) => before(p) && !(line && made(p).index < ti));
    return its || at(ti, i)[0]?.page || [placed.get(ti), held.get(ti)].find(before) || at(-Infinity, ti).at(-1)?.page || null;
  };
  flat.forEach(({ step, path }, i) => {
    // Version 3: a plain step that goes back, every time: its Go back page comes straight after it.
    if (kindOf(step) !== 'decide' && typeof step.back === 'string' && index.has(step.back)) {
      const target = targetOf(index.get(step.back), i);
      const p = page('guide', BACK_NAME, `p-back-${step.id}`, i + 0.5, path);
      delete p.match;
      p.back = { to: target ? target.id : '', procedure: { step: step.id } };
      if (!target) notes.push({ code: 'back-no-page', step: step.id, text: `Step ${step.id} goes back to step ${step.back}, which isn’t on a page, so its Go back step has no step to go back to yet: choose one` });
      return;
    }
    if (kindOf(step) !== 'decide') return;
    // Each answer's steps come after the earlier answers' in reading order: its page goes after the last of them.
    let upTo = i;
    step.answers.forEach((a, n) => {
      const branch = [...path, { step: step.id, answer: a.answer }];
      const own = flat.map((x, j) => (within(branch, x.path) ? j : -1)).filter((j) => j > i);
      const last = own.length ? Math.max(...own) : upTo;
      upTo = Math.max(upTo, last);
      if (typeof a?.back !== 'string' || !index.has(a.back)) return;
      // A page made before the decision, at the target's own path, so going back never re-asks an outer question.
      const target = targetOf(index.get(a.back), i);
      // Named Go back: the step it goes back to is named as it is when the flow is compiled (flows.js stepName()).
      const p = page('guide', BACK_NAME, `p-back-${step.id}-${n + 1}`, last + 0.5, branch);
      delete p.match;
      p.back = { to: target ? target.id : '', procedure: { step: step.id, answer: a.answer } };
      if (!target) notes.push({ code: 'back-no-page', step: step.id, text: `Step ${step.id}’s answer “${a.answer}” goes back to step ${a.back}, which isn’t on a page, so its Go back step has no step to go back to yet: choose one` });
    });
  });
}

// ------------------------------------------------------------------ drafting a graph (docs/plans/graph-procedures.md)

// A graph procedure's steps' keys for drafting: each step's path, and its part of that path's list. A list is cut
// before a step another goes on to (next), after a decision and after a step that goes on or ends, so the steps of one
// part run one after another on every route that takes them, and a page never holds steps from two parts.
function graphParts(procedure, flat) {
  const at = new Map(flat.map(({ step }, i) => [step, i]));
  const targets = new Set(flat.flatMap(({ step }) => [step.next, ...(kindOf(step) === 'decide' ? step.answers.map((a) => a?.next) : [])]).filter((x) => typeof x === 'string'));
  const keys = flat.map(({ path }) => pathKey(path));
  const walk = (list) => {
    let part = 0;
    list.forEach((step, n) => {
      const prev = list[n - 1];
      if (n && (targets.has(step.id) || kindOf(prev) === 'decide' || typeof prev.next === 'string' || prev.end === true || typeof prev.back === 'string')) part++;
      keys[at.get(step)] += `#${part}`;
      if (kindOf(step) === 'decide') for (const a of step.answers) walk(a.steps || []);
    });
  };
  walk(procedure.steps);
  return keys;
}

/**
 * Where each page of a graph procedure's draft goes on to: `go: { field, to: { answer: pageId } }` on the page that
 * asks a decision, for each answer that goes somewhere other than the page itself does; `next: pageId` where the case
 * goes on to a page other than the one after it in the order; `end: true` where the route ends. A page with none of
 * them goes on to the page after it. A Go back page's next is where the case carries on when it doesn't go back. The
 * page that asks a decision is put after the other pages of its part, so its answers are what comes next.
 */
function draftJumps(procedure, flat, keys, entries, { held, notes, field }) {
  const at = new Map(flat.map(({ step }, i) => [step, i]));
  const byId = new Map(flat.map(({ step }, i) => [step.id, i]));
  const END = null;
  const entryOf = (p) => entries.find((e) => e.page === p);
  // Go back pages at the same place (an answer's last step a decision whose answer goes back too): the inner first, as
  // it carries on to the outer.
  for (const e of entries) if (isObj(e.page.back)) e.index -= e.path.length / 1e6;
  // The page asking a decision comes after the rest of its part.
  flat.forEach(({ step }, i) => { const e = kindOf(step) === 'decide' && held.has(i) ? entryOf(held.get(i)) : null; if (e) e.index = Math.max(e.index, i); });
  const parts = new Map(); // key → its pages, in order
  const ofSteps = new Set(keys);
  for (const e of [...entries].sort((a, b) => a.index - b.index)) if (!isObj(e.page.back) && ofSteps.has(e.key)) { if (!parts.has(e.key)) parts.set(e.key, []); parts.get(e.key).push(e.page); }
  const backs = new Map(entries.filter((e) => isObj(e.page.back?.procedure)).map((e) => [`${e.page.back.procedure.step}\u0000${e.page.back.procedure.answer ?? ''}`, e.page]));
  const exits = new Map(); // key → () => where the case goes after the part's last step
  const ending = new Map(); // key → the decision ending the part, with where each answer goes and where the rest go
  const carryOn = new Map(); // Go back page → where the case carries on
  const first = (i) => parts.get(keys[i])?.[0]?.id ?? exits.get(keys[i])();
  const walk = (list, after) => {
    list.forEach((step, n) => {
      const i = at.get(step);
      const onward = () => (step.end === true ? END : typeof step.next === 'string' ? first(byId.get(step.next)) : n + 1 < list.length ? first(at.get(list[n + 1])) : after());
      // A plain step that goes back (version 3) goes on to its Go back page; a case that doesn't go back (its rounds
      // used up) ends there, as nothing after the step is on its route.
      const loop = kindOf(step) !== 'decide' ? backs.get(`${step.id}\u0000`) : null;
      if (loop) { carryOn.set(loop, () => END); exits.set(keys[i], () => loop.id); return; }
      exits.set(keys[i], onward);
      if (kindOf(step) !== 'decide') return;
      const answers = step.answers.map((a) => {
        const back = backs.get(`${step.id}\u0000${a.answer}`);
        if (back) carryOn.set(back, onward);
        const then = back ? () => back.id : typeof a.next === 'string' ? () => first(byId.get(a.next)) : onward;
        walk(a.steps || [], then);
        return { answer: a.answer, to: a.steps?.length ? () => first(at.get(a.steps[0])) : then };
      });
      ending.set(keys[i], { step, answers, onward });
    });
  };
  walk(procedure.steps, () => END);

  // Each page's way on, then written as go, next and end against the order the pages are in.
  const order = [...entries].sort((a, b) => a.index - b.index).map((e) => e.page);
  const after = new Map(order.map((p, n) => [p, order[n + 1]?.id]));
  const goOn = (p, to) => { if (to === END) p.end = true; else if (to !== after.get(p)) p.next = to; };
  for (const [key, pages] of parts) {
    pages.slice(0, -1).forEach((p, n) => goOn(p, pages[n + 1].id));
    const last = pages.at(-1);
    const d = ending.get(key);
    if (!d) { goOn(last, exits.get(key)()); continue; }
    const to = d.answers.map((a) => ({ answer: a.answer, to: a.to() }));
    // The page's own way: the case ends, if an answer ends it; else where the answers that don't go on to another
    // step go, if any do; else where most answers go. The other answers say where by go.
    const count = (x) => to.filter((a) => a.to === x).length;
    const own = to.some((a) => a.to === END) ? END : count(d.onward()) ? d.onward() : to.reduce((m, a) => (count(a.to) > count(m) ? a.to : m), to[0].to);
    goOn(last, own);
    const go = to.filter((a) => a.to !== own);
    if (!go.length) continue;
    const key2 = field(d.step.id);
    if (!key2) { notes.push({ code: 'go-no-field', step: d.step.id, text: `Step ${d.step.id} is a decision with no question in the flow, so its answers can’t say where the case goes on to` }); continue; }
    last.go = { field: key2, to: Object.fromEntries(go.map((a) => [a.answer, a.to])) };
  }
  for (const [p, onward] of carryOn) { const to = onward(); if (to === END) p.end = true; else p.next = to; }
}

// The ids of the steps an answer goes back to.
const goneBackIds =(procedure) => new Set(flattenSteps(procedure).flatMap(({ step }) => (kindOf(step) === 'decide' ? (step.answers || []).map((a) => a?.back) : [step.back])).filter((x) => typeof x === 'string'));

// The kinds whose step is a page of a role of its own; any other step on a page is a line in its instructions.
const PAGE_ROLE = { visit: 'guide', read: 'input', fill: 'output', email: 'email', document: 'document', wait: 'guide' };
// The field drafted for a value, if the flow still has it: keyed by the value's id, with that id as its procedure.
const fieldFor = (flow, vid) => (Object.hasOwn(flow.fields, vid) && flow.fields[vid].procedure === vid ? vid : null);
// The field drafted for a step (a decision, a yes/no), if the flow still has it. A step and a value may share an
// id; a step's own field never has a value's id as its key, so the value's field is not the step's.
const stepFieldFor = (flow, procedure, sid) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === sid && !(k === sid && (procedure.values || []).some((v) => v.id === sid))) || null;
// stepFieldFor() for every step, from one pass over the fields: (step id) → its field's key, or null.
const stepFields = (flow, procedure) => {
  const values = new Set((procedure.values || []).map((v) => v.id));
  const by = new Map();
  for (const [k, f] of Object.entries(flow.fields)) if (typeof f?.procedure === 'string' && !(k === f.procedure && values.has(k)) && !by.has(f.procedure)) by.set(f.procedure, k);
  return (sid) => by.get(sid) ?? null;
};

/**
 * Where each step of the procedure is in the flow, and each value's field: worked out from the flow's
 * `procedure` keys and `flow.procedure.notNeeded`, never stored, so removing a page or field puts its steps back.
 * { steps: [{ id, kind, path, place }], values: [{ id, name, key, bound }], missing }: place is
 * { type: 'page' | 'instructions', pageId, condition? } | { type: 'field', key } | { type: 'rule', key, pageIds } |
 * { type: 'notNeeded' } | null (not in the flow yet); missing counts the nulls.
 */
export function coverage(flow, procedure) {
  const notNeeded = flow.procedure?.notNeeded || [];
  // The first page each step is on, and each step's own field: looked up once, not for every step.
  const pageOfStep = new Map();
  for (const p of flow.pages) for (const id of Array.isArray(p.procedure) ? p.procedure : []) if (!pageOfStep.has(id)) pageOfStep.set(id, p);
  const own = stepFields(flow, procedure);
  const steps = flattenSteps(procedure).map(({ step, path }) => {
    const kind = kindOf(step);
    const page = pageOfStep.get(step.id);
    const key = kind === 'note' && typeof step.notes === 'string' ? fieldFor(flow, step.notes) : own(step.id);
    const rules = flow.pages.filter((p) => (p.form?.rules || []).some((r) => r?.procedure === step.id));
    let place = null;
    // A page of its own under a decision whose field the flow no longer has: on every way (condition: 'lost').
    if (page) place = { type: PAGE_ROLE[kind] === page.role ? 'page' : 'instructions', pageId: page.id, ...(PAGE_ROLE[kind] === page.role && path.some((x) => !own(x.step)) ? { condition: 'lost' } : {}) };
    else if (key) place = { type: 'field', key };
    else if (rules.length) place = { type: 'rule', key: rules[0].form.rules.find((r) => r?.procedure === step.id).field, pageIds: rules.map((p) => p.id) };
    else if (notNeeded.includes(step.id)) place = { type: 'notNeeded' };
    return { id: step.id, kind: step.kind, path, place };
  });
  const values = (procedure.values || []).map((v) => {
    const key = fieldFor(flow, v.id);
    return { id: v.id, name: v.name, key, bound: !!(key && flow.fields[key].bound) };
  });
  return { steps, values, missing: steps.filter((s) => !s.place).length };
}

// ------------------------------------------------------------------ grounding, a page at a time

/**
 * The pages of a flow made from a procedure, each as an entry of its own, and whether it is grounded (grounded(page),
 * lib/flows.js pageGrounded()). Routes multiply at every decision and join, so each page is grounded on its own,
 * wherever a case reaches it from. [{ key: 'page:<id>', page, path: [], pages: [id], grounded, visited, on }]: visited
 * when it is grounded now or was once (flow.procedure.groundedPages keeps the date it first was, `on`), so a page
 * broken later is a problem, not a page not visited yet. null for a flow with no procedure.
 */
export function flowRoutes(flow, grounded) {
  const doc = flow.procedure?.doc;
  if (!isObj(doc)) return null;
  const dates = new Map((Array.isArray(flow.procedure.groundedPages) ? flow.procedure.groundedPages : []).filter((g) => isObj(g) && typeof g.page === 'string').map((g) => [g.page, g.on]));
  return flow.pages.filter((p) => !p.parent).map((p) => {
    const ok = !!grounded(p);
    return { key: `page:${p.id}`, page: p.id, path: [], pages: [p.id], grounded: ok, visited: ok || dates.has(p.id), on: dates.get(p.id) ?? null };
  });
}

/**
 * Keep the date each page was first grounded (flow.procedure.groundedPages: [{ page, on }]): a page grounded now and
 * not yet dated gets today's. A dated page keeps its date while the flow still has it, grounded now or not: it has
 * been visited. Nothing about the case that grounded it. Returns whether anything changed.
 */
export function markGrounded(flow, routes, today) {
  if (!routes || !isObj(flow.procedure)) return false;
  const before = JSON.stringify(flow.procedure.groundedPages ?? []);
  const kept = new Map((Array.isArray(flow.procedure.groundedPages) ? flow.procedure.groundedPages : []).filter((g) => isObj(g) && typeof g.page === 'string' && typeof g.on === 'string').map((g) => [g.page, g.on]));
  const out = routes.filter((r) => r.page && (r.grounded || kept.has(r.page))).map((r) => ({ page: r.page, on: kept.get(r.page) ?? today }));
  if (out.length) flow.procedure.groundedPages = out;
  else delete flow.procedure.groundedPages;
  return JSON.stringify(flow.procedure.groundedPages ?? []) !== before;
}

/**
 * A flow stored before every flow was grounded a page at a time (one-model.md, Phase 4): the dates its routes were
 * first grounded (flow.procedure.grounded: [{ route: "r5=Yes>r8=No", on }]) become its pages' dates. A page grounded
 * now (grounded(page)) is dated by the earliest grounded route it was on: one whose every condition on a decision's
 * field is that decision's answer on the route. Then flow.procedure.grounded goes. Returns whether anything changed.
 */
export function groundedRoutesToPages(flow, grounded) {
  const routes = flow?.procedure?.grounded;
  if (!isObj(flow?.procedure) || routes === undefined) return false;
  delete flow.procedure.grounded;
  if (!Array.isArray(routes)) return true;
  const dated = routes.filter((g) => isObj(g) && typeof g.route === 'string' && typeof g.on === 'string')
    .map((g) => ({ on: g.on, path: g.route ? g.route.split('>').map((x) => { const at = x.indexOf('='); return { step: x.slice(0, at), answer: x.slice(at + 1) }; }) : [] }));
  // A decision's field: the field the flow drafted for its step.
  const fieldOf = (sid) => Object.keys(flow.fields || {}).find((k) => flow.fields[k]?.procedure === sid) || null;
  const decisionFields = new Map();
  for (const r of dated) for (const x of r.path) if (!decisionFields.has(x.step)) decisionFields.set(x.step, fieldOf(x.step));
  const fields = new Set([...decisionFields.values()].filter(Boolean));
  const onRoute = (page, path) => conditionsOf(page.step?.when).every((w) => {
    if (!fields.has(w?.field)) return true;
    const at = path.find((x) => decisionFields.get(x.step) === w.field);
    return !!at && w.is === 'equals' && w.value === at.answer;
  });
  const kept = new Map((Array.isArray(flow.procedure.groundedPages) ? flow.procedure.groundedPages : []).filter((g) => isObj(g) && typeof g.page === 'string' && typeof g.on === 'string').map((g) => [g.page, g.on]));
  for (const p of (flow.pages || []).filter((x) => !x.parent && grounded(x))) {
    const dates = dated.filter((r) => onRoute(p, r.path)).map((r) => r.on);
    if (kept.has(p.id)) dates.push(kept.get(p.id));
    if (dates.length) kept.set(p.id, dates.sort()[0]);
  }
  if (kept.size) flow.procedure.groundedPages = [...kept].map(([page, on]) => ({ page, on }));
  return true;
}

// ------------------------------------------------------------------ the panel: changing where steps are

// What a step that isn't in the flow can be made into (*Make it…*): what its kind is drafted as first, then the
// others that make sense for it. A page of a role of its own, 'field' (one the caseworker types: a note's value,
// a yes or no for a check, a choice for a decision), 'line' (a line in the instructions of a page the flow has),
// or, for a check with a constant, 'rule' when the flow has a form drafting would put the rule on (ruleForms()).
const MAKE = {
  visit: ['guide', 'line', 'input', 'output'],
  read: ['input', 'line', 'guide'],
  note: ['field', 'line'],
  check: ['field', 'line'],
  decide: ['field'],
  fill: ['output', 'line'],
  email: ['email', 'line'],
  document: ['document', 'line'],
  other: ['line', 'guide', 'field'],
  wait: ['guide', 'line'],
};
const MAKE_LABELS = { guide: 'A page to visit', input: 'A page to clip', output: 'A form to fill', email: 'An email to send', document: 'A document to make', line: 'A line in a page’s instructions', rule: 'A rule on the form that fills its value' };
const FIELD_LABELS = { note: 'A field the caseworker fills in', check: 'A yes or no the caseworker answers', decide: 'A choice the caseworker makes', other: 'A field the caseworker fills in' };

const stepAt = (flow, stepId) => {
  const doc = flow.procedure?.doc;
  if (!isObj(doc)) throw new Error('This flow has no copy of its procedure');
  const flat = flattenSteps(doc);
  const i = flat.findIndex((x) => x.step.id === stepId);
  if (i < 0) throw new Error('That step isn’t in the procedure');
  return { doc, flat, i, ...flat[i] };
};

// The forms a check can be a rule on, as drafting finds them: the pages of the fill steps at the check's path or
// under it that fill its value, when that value is read on a page and the flow's field for it can have the rule.
function ruleForms(flow, doc, flat, i) {
  const rule = checkRule(flat[i].step);
  if (!rule || !Object.hasOwn(flow.fields, rule.field) || ruleErrors(rule, flow.fields).length) return [];
  const { uses, fillers } = usesOf(flat);
  if (!uses.get(rule.field)?.has('reads')) return [];
  const places = coverage(flow, doc).steps;
  return [...new Set((fillers.get(rule.field) || []).filter((j) => within(flat[i].path, flat[j].path))
    .map((j) => places[j].place).filter((pl) => pl?.type === 'page').map((pl) => pl.pageId))];
}

/**
 * What a step can be made into, what its kind is drafted as first: [{ as, label }]. Given the flow, a check that
 * can be a rule on its forms (as drafting makes it) has that first.
 */
export function makeOptions(step, flow = null) {
  const kind = kindOf(step);
  let list = MAKE[kind];
  if (kind === 'check' && flow && isObj(flow.procedure?.doc)) {
    const { doc, flat, i } = stepAt(flow, step.id);
    if (ruleForms(flow, doc, flat, i).length) list = ['rule', ...list];
  }
  return list.map((as) => ({ as, label: as === 'field' ? FIELD_LABELS[kind] : MAKE_LABELS[as] }));
}

// A note is one a (code, step, value): one said again replaces the one there.
const noteKey = (n) => JSON.stringify([n?.code ?? '', n?.step ?? '', n?.value ?? '']);
// The draft's notes (flow.procedure.notes) without those drop() says to take out, then add's, each once.
function putNotes(flow, add, drop = () => false) {
  const keys = new Set(add.map(noteKey));
  const out = [...(Array.isArray(flow.procedure.notes) ? flow.procedure.notes : []).filter((n) => !drop(n) && !keys.has(noteKey(n))), ...add];
  if (out.length) flow.procedure.notes = out;
  else delete flow.procedure.notes;
}

/** Take a note the person has dealt with out of the draft's notes. Returns whether it was there. */
export function dismissNote(flow, note) {
  const before = Array.isArray(flow.procedure?.notes) ? flow.procedure.notes.length : 0;
  if (!before) return false;
  putNotes(flow, [], (n) => noteKey(n) === noteKey(note) && n?.text === note.text);
  return (flow.procedure.notes || []).length < before;
}

/**
 * Put a step that isn't in the flow yet (or is marked not needed) into it, as `as` (makeOptions()): a page of its
 * own, after the pages of the steps before it, with a condition for each decision it is under whose field the flow
 * still has; a field the caseworker types; a line in the instructions of the page pageId; or a check's rule on the
 * forms drafting would put it on. Values it reads or fills get their fields as drafting makes them (a field the
 * flow already has by a value's key becomes that value's). Changes the flow; returns { text, pageId?, key? }. What
 * the draft's notes said about the step is replaced by what is said about it now (flow.procedure.notes).
 */
export function makeStep(flow, stepId, as, { fields: library = {}, systems = {}, pageId = null } = {}) {
  const { doc, flat, i, step, path } = stepAt(flow, stepId);
  const kind = kindOf(step);
  if (!makeOptions(step, flow).some((o) => o.as === as)) throw new Error(`Step ${i + 1} can’t be made into that`);
  const place = coverage(flow, doc).steps[i].place;
  if (place && place.type !== 'notNeeded') throw new Error(`Step ${i + 1} is already in the flow`);
  const { uses } = usesOf(flat);
  const values = new Map((doc.values || []).map((v) => [v.id, v]));
  const notes = [];
  const value = (vid) => {
    if (!values.has(vid)) return null;
    if (Object.hasOwn(flow.fields, vid)) flow.fields[vid] = { ...flow.fields[vid], procedure: vid };
    else {
      const { def, clash } = valueField(values.get(vid), uses.get(vid), library, hasV2(doc));
      if (clash) notes.push({ code: 'clash', value: vid, text: clash });
      flow.fields[vid] = def;
    }
    return vid;
  };
  const finish = (out) => {
    flow.procedure.notNeeded = (flow.procedure.notNeeded || []).filter((x) => x !== step.id);
    putNotes(flow, notes, (n) => n?.step === step.id);
    return out;
  };
  const label = nameFrom(step.text, LABEL);
  if (as === 'line') {
    const p = flow.pages.find((x) => x.id === pageId);
    if (!p) throw new Error('Choose a page the flow has for its words');
    const text = [p.step?.text, step.text].filter(Boolean).join('\n');
    if (text.length > TEXT) throw new Error(`Step ${i + 1}’s words would make ${p.name}’s instructions over ${TEXT} characters: choose another page, or make it a page of its own`);
    const order = new Map(flat.map((x, j) => [x.step.id, j]));
    p.procedure = [...(Array.isArray(p.procedure) ? p.procedure : []), step.id].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    p.step = { text: '', links: [], ...(p.step || {}), text };
    delete p.drafted;
    return finish({ text: `Step ${i + 1} is now in ${p.name}’s instructions`, pageId: p.id });
  }
  if (as === 'rule') {
    const rule = checkRule(step);
    const forms = ruleForms(flow, doc, flat, i).map((id) => flow.pages.find((p) => p.id === id));
    for (const p of forms) p.form = { ...(p.form || {}), rules: [...(p.form?.rules || []), structuredClone(rule)] };
    return finish({ text: `Step ${i + 1} is now a rule on ${flow.fields[rule.field].label}, on ${forms.map((p) => p.name).join(', ')}`, key: rule.field, pageId: forms[0].id });
  }
  if (as === 'field') {
    if (kind === 'note' && typeof step.notes === 'string') {
      const key = value(step.notes);
      return finish({ text: `Step ${i + 1} is now the field ${flow.fields[key].label}`, key });
    }
    if (kind === 'check' && isObj(step.check)) value(step.check.value);
    const worked = kind === 'decide' && hasV2(doc) && step.answers.some((a) => 'when' in a);
    if (worked) for (const vid of valuesIn(step.answers.map((a) => a.when).filter(Boolean))) value(vid);
    const def = kind === 'decide' ? { label, type: 'choice', options: step.answers.map((a) => a.answer), ...(worked ? { derive: { choose: [...step.answers.filter((a) => 'when' in a), ...step.answers.filter((a) => !('when' in a))].map((a) => ({ option: a.answer, ...('when' in a ? { when: flowWhen(a.when) } : {}) })) } } : { manual: true }) }
      : kind === 'check' ? { label, type: 'boolean', manual: true } : { label, type: 'longtext', manual: true };
    const taken = Object.fromEntries([...Object.keys(library), ...values.keys(), ...Object.keys(flow.fields)].map((k) => [k, true]));
    const key = fieldKey(def.label, taken);
    flow.fields[key] = cleanDef({ ...def, procedure: step.id, drafted: true });
    return finish({ text: `Step ${i + 1} is now the field ${def.label}, which the caseworker fills in`, key });
  }
  const ids = new Set(flow.pages.map((p) => p.id));
  let id = `p-${step.id}`;
  for (let n = 2; ids.has(id); n++) id = `p-${step.id}-${n}`;
  const p = blankPage(as, nameFrom(step.text, PAGE_NAME), id, addressFor(as, onSystem(step) ? step.system : null, systems));
  p.procedure = [step.id];
  p.step.text = cutTo(step.text, TEXT);
  if (as === 'guide' && kind === 'wait' && hasV2(doc) && Number.isInteger(step.days)) { delete p.match; p.wait = { days: step.days }; }
  if (as === 'input' && kind === 'read') for (const vid of step.reads || []) value(vid);
  if (as === 'output' && kind === 'fill') {
    for (const vid of step.fills || []) value(vid);
    p.required = [...new Set((step.fills || []).filter((vid) => uses.get(vid)?.has('reads') && Object.hasOwn(flow.fields, vid)))];
  }
  if (as === 'email' && kind === 'email') { p.email = emailOf(step, new Set(values.keys())); notes.push(...emailNotes(step, p.email)); }
  if (as === 'document' && kind === 'document') { p.document = documentOf(step); notes.push(...documentNotes(step, p.document)); }
  // In the caseworker's order after the last page with a step before it in the procedure.
  const order = journeyOf(flow).map((q) => q.id);
  const before = new Set(flat.slice(0, i).map((x) => x.step.id));
  let at = 0;
  order.forEach((qid, n) => { if ((flow.pages.find((q) => q.id === qid)?.procedure || []).some((s) => before.has(s))) at = n + 1; });
  order.splice(at, 0, p.id);
  flow.pages.push(p);
  flow.journey = order;
  // Where the case goes, as drafting has it: the page's own go, next or end, and the jumps that led to it.
  rejoin(flow, doc, step.id, p);
  // A decision it is under whose field the flow no longer has can't send a case past it: it is on every way, which
  // the notes keep saying until the step is made again.
  const lost = path.filter((x) => !stepFieldFor(flow, doc, x.step)).length;
  const lostText = lost ? `the flow no longer has the field for ${lost === 1 ? 'a question' : `${lost} questions`} it is under` : '';
  if (lost) notes.push({ code: 'condition-lost', step: step.id, text: `Step ${step.id}’s page, ${p.name}, is always needed: ${lostText}. Ask the question again on the page before it if it is only for some answers` });
  // On a system that is an external application here: made as it is done there.
  const sys = onSystem(step) && externalSystems(flow).includes(step.system) ? (doc.systems || []).find((x) => x?.id === step.system) : null;
  const ext = sys ? toExternal(flow, p, sys.name) : null;
  return finish({ text: `Step ${i + 1} is now ${(ext ? ROLES[ext] : ROLES[as]).toLowerCase()}, ${p.name}${lost ? `. It is always needed: ${lostText}` : ''}`, pageId: p.id });
}

/**
 * A page made again for a step (makeStep()) put back on the way as drafting has it: from a fresh draft of the
 * procedure, the page's own go, next or end, and each jump to it from a page the flow still has. Only when the fresh
 * draft's page for the step is not a page the flow still has (a step drafted on a page with others, made again on its
 * own, is reached from the page before it). A target or a field the flow no longer has is left out.
 */
function rejoin(flow, doc, sid, p) {
  const fresh = draftFromProcedure(doc, {}).flow;
  const fp = fresh.pages.find((q) => !q.parent && (q.procedure || []).includes(sid));
  if (!fp || (fp.id !== p.id && flow.pages.some((q) => q.id === fp.id))) return;
  const has = new Set(flow.pages.map((q) => q.id));
  const id = (x) => (x === fp.id ? p.id : has.has(x) ? x : null);
  const field = (k) => { const d = fresh.fields[k]?.procedure; return typeof d === 'string' ? stepFieldFor(flow, doc, d) : null; };
  if (isObj(fp.go) && field(fp.go.field)) {
    const to = Object.fromEntries(Object.entries(fp.go.to).map(([k, x]) => [k, id(x)]).filter(([, x]) => x));
    if (Object.keys(to).length) p.go = { field: field(fp.go.field), to };
  }
  if (typeof fp.next === 'string' && id(fp.next)) p.next = id(fp.next);
  else if (fp.end === true) p.end = true;
  for (const fq of fresh.pages) {
    const q = fq.id === fp.id ? null : flow.pages.find((x) => x.id === fq.id);
    if (!q) continue;
    if (fq.next === fp.id) { q.next = p.id; delete q.end; }
    if (isObj(fq.go) && Object.values(fq.go.to).includes(fp.id) && isObj(q.go) && q.go.field === field(fq.go.field)) {
      for (const [k, x] of Object.entries(fq.go.to)) if (x === fp.id) q.go.to[k] = p.id;
    }
  }
}

/** Mark a step that isn't in the flow as not needed, or (on false) as needed after all. */
export function setNotNeeded(flow, stepId, on) {
  const { doc, i } = stepAt(flow, stepId);
  const place = coverage(flow, doc).steps[i].place;
  const rest = (flow.procedure.notNeeded || []).filter((x) => x !== stepId);
  if (on && place && place.type !== 'notNeeded') throw new Error(`Step ${i + 1} is in the flow: take it out there first`);
  flow.procedure.notNeeded = on ? [...rest, stepId] : rest;
}

/**
 * A system's address, set on this computer: each page of the flow drafted for that system (its first step on a
 * system names it) that has no address gets it. Returns the ids of the pages set. A page to visit given it this way
 * keeps it as fromSystem too: it opens the system's start, not the page itself, so it isn't grounded until a case
 * goes through it (confirmVisits()) or the address is set on the page itself (docs/plans/visualise.md).
 */
export function useSystemAddress(flow, systemId, address) {
  const doc = flow.procedure?.doc;
  if (!isObj(doc) || !address) return [];
  const steps = new Map(flattenSteps(doc).map(({ step }) => [step.id, step]));
  const set = [];
  for (const p of flow.pages) {
    if (!['guide', 'input', 'output'].includes(p.role) || p.url || !Array.isArray(p.procedure)) continue;
    const first = p.procedure.map((sid) => steps.get(sid)).find((s) => s && onSystem(s));
    if (first?.system === systemId) {
      p.url = address;
      if (p.role === 'guide') p.fromSystem = address;
      set.push(p.id);
    }
  }
  return set;
}

// ------------------------------------------------------------------ systems that are external applications

/** What an external application is, in one place: the ⓘ on the assistant's open-page card and on Build's systems list. */
export const EXTERNAL_INFO = 'An application outside the browser, such as a desktop app. Power Loader can’t see into it or fill it. The caseworker snips its screen to read values, and copies values from the sidebar to type or paste into it.';

/** The system a page drafted from a procedure is for: its first step on a system names it. null for none. */
export function pageSystem(flow, p) {
  const doc = flow.procedure?.doc;
  if (!isObj(doc) || !Array.isArray(p?.procedure)) return null;
  const steps = new Map(flattenSteps(doc).map(({ step }) => [step.id, step]));
  return p.procedure.map((sid) => steps.get(sid)).find((st) => st && onSystem(st))?.system || null;
}

// A page of an external system not made yet: a form, a page to clip with no template, a visit with no address of
// its own (none, or only its system's start). One made from a tab is the person's.
const notMade = (p) => (['input', 'output'].includes(p.role) ? !p.draft : p.role === 'guide' && !isObj(p.back) && !isObj(p.wait) && (!p.url || addressFromSystem(p)));

// The values a page's procedure steps of a kind name, in the procedure's order: a form's fills, a page's reads.
const stepValues = (flow, p, key) => {
  const steps = new Map(flattenSteps(flow.procedure.doc).map(({ step }) => [step.id, step]));
  return [...new Set((p.procedure || []).flatMap((sid) => (Array.isArray(steps.get(sid)?.[key]) ? steps.get(sid)[key] : [])))].filter((k) => Object.hasOwn(flow.fields, k));
};

/**
 * A page not made yet, of a system that is an external application, as it is done there: a form to fill becomes an
 * external step taking its fills in order (required kept), a page to clip a screenshot to read reading the same
 * values (found next to each value's name, for the person to refine), a page to visit words only. Its id, name,
 * procedure steps, condition and place in the order stay. Marked fromExternal, so markInBrowser() can turn it back
 * while the person hasn't changed it. The new role, or null when the page is left as it is.
 */
function toExternal(flow, p, systemName) {
  if (!notMade(p)) return null;
  const from = p.role;
  if (from === 'output') {
    Object.assign(p, { role: 'external', url: '', draft: null, external: { system: String(systemName || '').slice(0, 60), fields: stepValues(flow, p, 'fills'), copy: { ...DEFAULT_COPY } } });
    p.required = (p.required || []).filter((k) => p.external.fields.includes(k));
  } else if (from === 'input') {
    Object.assign(p, { role: 'scan', url: '', draft: null, required: [], scan: { reads: stepValues(flow, p, 'reads').map((key) => ({ key, anchor: '', pattern: '' })) } });
    delete p.autoClipDelay;
    delete p.annotations;
  } else {
    p.url = '';
    p.match = '';
    delete p.fromSystem;
  }
  p.fromExternal = from;
  return p.role;
}

/**
 * Mark one of the procedure's systems as an external application (an application outside the browser) in this flow:
 * flow.external has it, and every page of that system not made yet is changed to be done there (toExternal()). A
 * page already made from a tab is left as it is. { pages: [{ id, from, to }], kept: [pageId] }. Throws for a system
 * the procedure doesn't have.
 */
export function markExternal(flow, systemId) {
  const sys = (Array.isArray(flow.procedure?.doc?.systems) ? flow.procedure.doc.systems : []).find((x) => isObj(x) && x.id === systemId);
  if (!sys) throw new Error('The flow’s procedure has no such system');
  flow.external = [...new Set([...externalSystems(flow), systemId])];
  const out = { pages: [], kept: [] };
  for (const p of flow.pages) {
    if (p.parent || pageSystem(flow, p) !== systemId || p.fromExternal) continue;
    const from = p.role;
    const to = toExternal(flow, p, sys.name);
    if (to) out.pages.push({ id: p.id, from, to });
    else if (['input', 'output', 'guide'].includes(from)) out.kept.push(p.id);
  }
  return out;
}

/**
 * Undo markExternal(): the system is in the browser again, and each page it changed that the person hasn't changed
 * since goes back to what it was, not made yet, to make from a tab. A page they changed stays as it is.
 * { pages: [{ id, from, to }], kept: [pageId] }.
 */
export function markInBrowser(flow, systemId) {
  const was = externalSystems(flow);
  if (was.includes(systemId)) {
    flow.external = was.filter((x) => x !== systemId);
    if (!flow.external.length) delete flow.external;
  }
  const out = { pages: [], kept: [] };
  for (const p of flow.pages) {
    if (pageSystem(flow, p) !== systemId) continue;
    const back = p.fromExternal;
    if (!back) { if (['external', 'scan'].includes(p.role) || (p.role === 'guide' && !p.url)) out.kept.push(p.id); continue; }
    const from = p.role;
    if (back === 'output') { delete p.external; p.role = 'output'; p.url = ''; p.draft = null; }
    else if (back === 'input') { delete p.scan; p.role = 'input'; p.url = ''; p.draft = null; }
    else { p.role = 'guide'; p.url = ''; p.match = ''; }
    delete p.fromExternal;
    out.pages.push({ id: p.id, from, to: p.role });
  }
  return out;
}

/** In one line, what marking a system external (or back) changed: "2 steps are copied by hand, 1 is read from a screenshot". */
export function externalWords({ pages = [], kept = [] } = {}) {
  const n = (to) => pages.filter((x) => x.to === to).length;
  // A visit is words only on the way out, and a page to visit in the browser on the way back.
  const back = pages.some((x) => x.from === 'external' || x.from === 'scan');
  const parts = [
    n('external') ? `${n('external')} ${n('external') === 1 ? 'step is' : 'steps are'} copied by hand` : '',
    n('scan') ? `${n('scan')} ${n('scan') === 1 ? 'is' : 'are'} read from a screenshot` : '',
    n('guide') ? `${n('guide')} ${back ? (n('guide') === 1 ? 'page is to visit in the browser' : 'pages are to visit in the browser') : n('guide') === 1 ? 'is words only' : 'are words only'}` : '',
    n('output') ? `${n('output')} ${n('output') === 1 ? 'form is' : 'forms are'} to fill in the browser` : '',
    n('input') ? `${n('input')} ${n('input') === 1 ? 'page is' : 'pages are'} to clip in the browser` : '',
    kept.length ? `${kept.length} already made ${kept.length === 1 ? 'stays' : 'stay'} as ${kept.length === 1 ? 'it is' : 'they are'}` : '',
  ].filter(Boolean);
  return parts.join(', ') || 'no steps change';
}

/** Is a page's address only its system's start, given by useSystemAddress() and not yet gone through by a case? */
export const addressFromSystem = (p) => p?.role === 'guide' && !!p.url && p.fromSystem === p.url;

/**
 * A case has gone through these pages to visit (a route grounded with it): their system's address is theirs now.
 * Returns the ids of the pages confirmed.
 */
export function confirmVisits(flow, pageIds) {
  const out = [];
  for (const p of flow.pages) {
    if (!pageIds.includes(p.id) || !('fromSystem' in p)) continue;
    if (addressFromSystem(p)) out.push(p.id);
    delete p.fromSystem;
  }
  return out;
}

// Text for comparing: the same whatever order an object's keys were written in.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : String(JSON.stringify(v)));
// The parts of a step What changed names, besides where it is ('place') and anything else ('other').
const ASPECTS = ['kind', 'text', 'answers', 'check', 'system', 'reads', 'fills', 'notes', 'email', 'document'];
const answerWords = (step) => (Array.isArray(step.answers) ? step.answers.map((a) => (isObj(a) ? a.answer : a)) : []);
// A step as What changed compares it: its own keys, a decision's answers as their words in any order (the steps
// under them are compared as steps of their own).
const shapeOf = (step) => ({ ...step, answers: Array.isArray(step.answers) ? answerWords(step).map(canon).sort() : step.answers });
const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/**
 * *What changed* between the copy of a procedure a flow keeps and another version of it, by id: steps and values
 * added and removed; steps that differ in any key, with what: the ASPECTS that differ, 'place' when it is under
 * another answer, 'other' for any other key, and answers: { added, removed } (by their words) when a decision's
 * answers differ; values whose name or type differs.
 * { steps: { added, removed, changed: [{ was, now, what, answers? }] }, values: { added, removed, changed }, count }
 */
export function procedureChanges(was, now) {
  const stepsOf = (doc) => new Map(flattenSteps(doc).map((x) => [x.step.id, x]));
  const valuesOf = (doc) => new Map((doc.values || []).map((v) => [v.id, v]));
  const a = stepsOf(was);
  const b = stepsOf(now);
  // The same place: under the same decisions, each by the same answer, or one renamed (said under its question's
  // answers): the was answer is gone from the decision and the now one is new there.
  const renamed = (d, wa, na) => a.has(d) && b.has(d) && !answerWords(b.get(d).step).includes(wa) && !answerWords(a.get(d).step).includes(na);
  const samePlace = (pa, pb) => pa.length === pb.length && pa.every((p, i) => p.step === pb[i].step && (p.answer === pb[i].answer || renamed(p.step, p.answer, pb[i].answer)));
  const changed = [];
  for (const [id, y] of b) {
    const x = a.get(id);
    if (!x) continue;
    const [sx, sy] = [shapeOf(x.step), shapeOf(y.step)];
    const what = ASPECTS.filter((k) => canon(sx[k]) !== canon(sy[k]));
    if (!samePlace(x.path, y.path)) what.push('place');
    if (canon(without(sx, ASPECTS)) !== canon(without(sy, ASPECTS))) what.push('other');
    if (!what.length) continue;
    const entry = { was: x.step, now: y.step, what };
    if (what.includes('answers')) {
      const [wa, na] = [answerWords(x.step), answerWords(y.step)];
      entry.answers = { added: na.filter((t) => !wa.includes(t)), removed: wa.filter((t) => !na.includes(t)) };
    }
    changed.push(entry);
  }
  const steps = { added: [...b.values()].filter((y) => !a.has(y.step.id)).map((y) => y.step), removed: [...a.values()].filter((x) => !b.has(x.step.id)).map((x) => x.step), changed };
  const [va, vb] = [valuesOf(was), valuesOf(now)];
  const values = {
    added: [...vb.values()].filter((v) => !va.has(v.id)),
    removed: [...va.values()].filter((v) => !vb.has(v.id)),
    changed: [...vb.values()].filter((v) => va.has(v.id) && (va.get(v.id).name !== v.name || (va.get(v.id).type || '') !== (v.type || ''))).map((v) => ({ was: va.get(v.id), now: v })),
  };
  const count = [steps, values].reduce((n, d) => n + d.added.length + d.removed.length + d.changed.length, 0);
  return { steps, values, count };
}

// The most *Procedure steps for this page* has, as the ✦ request's part keeps it (lib/ai/tasks.js).
export const GUIDANCE_CHARS = 20000;

/**
 * *Procedure steps for this page*, for the ✦ requests that make its template (profile, flowForm): the names,
 * keys and types of the values its steps read or fill that the flow has a field for (and the label next to each
 * value bound on this page), then the text of the steps
 * it came from. Within GUIDANCE_CHARS: the longest steps' text is cut, never the values. '' for a page with no
 * procedure steps.
 */
export function procedureGuidance(flow, page) {
  const doc = flow.procedure?.doc;
  const ids = Array.isArray(page?.procedure) ? page.procedure : [];
  if (!isObj(doc) || !ids.length) return '';
  const steps = flattenSteps(doc).map((x) => x.step).filter((s) => ids.includes(s.id));
  if (!steps.length) return '';
  const names = new Map((doc.values || []).map((v) => [v.id, v.name]));
  const used = [...new Set(steps.flatMap((s) => [...(kindOf(s) === 'read' ? s.reads || [] : []), ...(kindOf(s) === 'fill' ? s.fills || [] : [])]))];
  // A value bound to a label on this page (by the assistant, from what the person let it see) says where
  // it is, so the template request finds it there.
  // A label bound by its end ("’s weekly income"), its start a name the person kept back: the words before it differ
  // from case to case, so the template finds it by the part of the page it is in. ("* Date of birth" is whole.)
  const near = (key) => {
    const b = flow.fields[key]?.bound;
    if (!isObj(b) || b.page !== page.id || !b.label) return '';
    return /^['’]s\s/.test(b.label) ? `, next to a label that ends “${b.label}” (the words before it differ from case to case: find it by the part of the page it is in, never with valueFor())` : `, next to “${b.label}”`;
  };
  const boundHere = Object.keys(flow.fields).filter((k) => near(k) && !used.some((vid) => fieldFor(flow, vid) === k));
  const rows = [
    ...used.map((vid) => [vid, fieldFor(flow, vid)]).filter(([, key]) => key).map(([vid, key]) => `- ${names.get(vid)}: key ${key}, ${typeOf(flow.fields[key])}${near(key)}${typeof flow.fields[key].each === 'string' ? `, one for each ${itemWords(flow.fields[key].each)} (on a form, the box in the first row of its table)` : ''}`),
    ...boundHere.map((key) => `- ${flow.fields[key].label}: key ${key}, ${typeOf(flow.fields[key])}${near(key)}`),
  ];
  const head = [...(rows.length ? ['Values, with the key to give each:', ...rows] : []), 'Steps:'];
  const items = steps.map((s, n) => [`${n + 1}. `, s.text]);
  // What's left for the steps' text, shared so a short step keeps all of its text and the longest are cut alike.
  let room = GUIDANCE_CHARS - head.join('\n').length - items.reduce((n, [num]) => n + 1 + num.length, 0);
  let cap = Infinity;
  const lengths = items.map(([, t]) => t.length).sort((a, b) => a - b);
  if (lengths.reduce((a, b) => a + b, 0) > room) {
    cap = null;
    lengths.forEach((len, n) => {
      if (cap !== null) return;
      const share = Math.floor(room / (lengths.length - n));
      if (len > share) cap = share; else room -= len;
    });
  }
  const cut = (t) => (t.length <= cap ? t : cap > 1 ? `${cutTo(t, cap - 1)}…` : '…');
  return cutTo([...head, ...items.map(([num, t]) => num + cut(t))].join('\n'), GUIDANCE_CHARS);
}

// ------------------------------------------------------------------ where each step is in its source

/**
 * Where a page's procedure steps are in their source: each step it came from (its own, the checks that are its
 * form's rules, and the decision whose answer it is under, which the Case tab asks on it) that has a `url`, in the
 * procedure's order, each address once. Worked out from the procedure the flow keeps, never stored on the page, so
 * a newer copy of the procedure brings its addresses with it. [{ step, text, url }]; [] for a page from no
 * procedure or whose steps have no address.
 */
export function pageSources(flow, page) {
  const doc = flow?.procedure?.doc;
  if (!isObj(doc) || !Array.isArray(doc.steps) || !isObj(page)) return [];
  const flat = flattenSteps(doc);
  const own = Array.isArray(page.procedure) ? page.procedure : [];
  const under = flat.find(({ step }) => own.includes(step.id))?.path.at(-1)?.step;
  const ids = new Set([...own, ...(under ? [under] : []), ...(Array.isArray(page.form?.rules) ? page.form.rules.map((r) => r?.procedure) : [])]);
  const seen = new Set();
  const out = [];
  for (const { step } of flat) {
    if (!ids.has(step.id) || !isStepUrl(step.url) || seen.has(step.url)) continue;
    seen.add(step.url);
    out.push({ step: step.id, text: step.text, url: step.url });
  }
  return out.slice(0, MAX_SOURCES);
}

// ------------------------------------------------------------------ search

const fold = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** The text a search looks in: name, summary, tags, value names, and every step's text and answers. */
export function searchText(procedure) {
  const parts = [procedure.name, procedure.summary, ...(procedure.tags || []), ...(procedure.values || []).map((v) => v.name)];
  for (const { step } of flattenSteps(procedure)) {
    parts.push(step.text);
    if (kindOf(step) === 'decide') parts.push(...step.answers.map((a) => a.answer));
  }
  return fold(parts.filter((p) => typeof p === 'string').join('\n'));
}

/**
 * Whether a valid procedure matches a search: every word of the query, ignoring case and accents. No AI. group:
 * the name of its group (groupOf()), which the library gives, searched too.
 */
export function procedureMatches(procedure, query, group = '') {
  const text = group ? `${searchText(procedure)}\n${fold(group)}` : searchText(procedure);
  return fold(query).split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

// ------------------------------------------------------------------ sources: what people call them

// Procedures are named after the library's source of them; with more than one source, or any imported, this.
export const PROCEDURES = 'Procedures';

/**
 * The Build tab's name: the source's name when every library procedure comes from one source (indexLibrary()'s
 * `source`) and none is imported, else *Procedures*. library: lib.procedures; imported: how many are imported.
 */
export function tabName(library, imported) {
  const ids = new Set(library.map((b) => b.source?.id ?? null));
  return !imported && ids.size === 1 && !ids.has(null) ? library[0].source.name : PROCEDURES;
}

// How many sources the start card names before it says "a written procedure" and lists them underneath.
const NAMED_SOURCES = 3;
const SOURCE_CHARS = 40;
const orList = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);

/**
 * The words that offer a procedure when a flow is started, from where the procedures are: { label, more }. The
 * sources are named after "in", so no article has to suit a name nobody here chose: "Start from a procedure in
 * Ocelot or Leopard". With more sources than NAMED_SOURCES, or none named, "Start from a written procedure",
 * and more lists them. library: lib.procedures (each with its source); imported: how many are imported.
 */
export function startLabel(library, imported) {
  const names = bySource(library).filter((g) => g.source).map((g) => [...String(g.source.name).trim()].slice(0, SOURCE_CHARS).join('')).filter(Boolean);
  const unnamed = library.some((b) => !b.source);
  if (!names.length || names.length > NAMED_SOURCES || unnamed) {
    const more = names.length > NAMED_SOURCES ? `From ${names.slice(0, NAMED_SOURCES).join(', ')} and ${names.length - NAMED_SOURCES} more` : '';
    return { label: 'Start from a written procedure', more };
  }
  return { label: `Start from a procedure in ${orList(names)}${imported ? ', or one you imported' : ''}`, more: '' };
}

/**
 * Library procedures grouped by source, in order of the sources' names, then those with no source:
 * [{ source: { id, name } | null, items }]. items: the list's own entries, each with its `source`.
 */
export function bySource(list) {
  const groups = [...Map.groupBy(list, (b) => b.source?.id ?? null)].map(([id, items]) => ({ source: id === null ? null : items[0].source, items }));
  return groups.sort((a, b) => (!a.source) - (!b.source) || (a.source && b.source ? a.source.name.localeCompare(b.source.name) : 0));
}

// ------------------------------------------------------------------ groups: procedures listed together

// A procedure names its group by id; the library names the groups once, in library.json's `groups`:
// { [id]: { name } }, checked by the sync (lib/library-sync.js groupsErrors()).
export const MAX_GROUP_NAME = 120;
/** Is this an id a group may have? The same rule as a procedure's id. */
export const isGroupId = (id) => typeof id === 'string' && ID.test(id);
/** A group's name as library.json gives it, trimmed, or null when it has none it may use. */
export const groupName = (g) => (isObj(g) && isText(g.name) && chars(g.name.trim()) <= MAX_GROUP_NAME ? g.name.trim() : null);

/**
 * A procedure's group, { id, name }, or null when it has none: named by groups (library.json's), or else by its
 * id, as a source folder that isn't named is shown by the folder's name.
 */
export function groupOf(doc, groups = {}) {
  if (!isObj(doc) || !isGroupId(doc.group)) return null;
  const named = isObj(groups) && Object.hasOwn(groups, doc.group) ? groupName(groups[doc.group]) : null;
  return { id: doc.group, name: named ?? doc.group };
}

/**
 * A list of procedures with each group's together: the groups first, in order of their names, each with its
 * procedures in order of theirs; then those with no group, in the list's order. Each entry of the list has its
 * `group` (groupOf()) and its `doc`. [{ group: { id, name }, items } | { group: null, item }], items being the
 * list's own entries.
 */
export function byGroup(list) {
  const name = (b) => String(b.doc?.name ?? '');
  const groups = new Map();
  const rest = [];
  for (const b of list) {
    if (!b.group) rest.push({ group: null, item: b });
    else groups.set(b.group.id, [...(groups.get(b.group.id) || []), b]);
  }
  const sorted = [...groups.values()].map((items) => ({ group: items[0].group, items: [...items].sort((a, b) => name(a).localeCompare(name(b))) }))
    .sort((a, b) => a.group.name.localeCompare(b.group.name) || a.group.id.localeCompare(b.group.id));
  return [...sorted, ...rest];
}

// ------------------------------------------------------------------ on this computer

// How many procedures may be imported on this computer: the library is the place for more.
export const MAX_IMPORTED = 200;
// A file's name as a message shows it.
const fileName = (name) => [...String(name ?? '')].slice(0, 80).join('') || 'The file';
const named = (doc) => `${doc.name}${doc.version ? ` version ${doc.version}` : ''}`;

/**
 * Procedure files opened on this computer (Build, the procedures’ tab, Import a procedure…), added to the imported
 * list, storage's `procedures: [{ id, doc, file, importedAt }]`. files: [{ name, text }]. Each is read with
 * readProcedure(); one with errors says why and isn't kept. One id is kept once: a file whose id is already
 * there replaces it, in its place, and says so. At most MAX_IMPORTED are kept. Pure: returns the new list and, for each file in order,
 * { file, ok, text, id?, warnings? }.
 */
export function addImported(list, files, at) {
  const next = [...list];
  const results = [];
  for (const { name, text } of files) {
    const file = fileName(name);
    const read = typeof text === 'string' ? readProcedure(text) : { errors: ["The file isn't text"] };
    if (read.errors.length) {
      results.push({ file, ok: false, text: `${file} isn't kept: ${read.errors[0]}${read.errors.length > 1 ? ` (and ${read.errors.length - 1} more)` : ''}` });
      continue;
    }
    // Kept as version 3, as every procedure is written (docs/plans/one-model.md): read as it says first.
    const doc = upgradeProcedure(read.doc);
    const { warnings } = read;
    const i = next.findIndex((b) => b.id === doc.id);
    if (i < 0 && next.length >= MAX_IMPORTED) {
      results.push({ file, ok: false, text: `${file} isn't kept: this computer already has ${MAX_IMPORTED} imported procedures, the most it keeps. Remove one first, or ask for it to be put in the library.` });
      continue;
    }
    const said = i < 0 ? `Imported ${named(doc)}` : `Replaced ${named(next[i].doc)} with ${doc.version ? `version ${doc.version}` : `the copy in ${file}`}`;
    const entry = { id: doc.id, doc, file, importedAt: at };
    if (i < 0) next.push(entry); else next[i] = entry;
    results.push({ file, ok: true, id: doc.id, text: said, warnings });
  }
  return { list: next, results };
}

/** The imported list without this procedure. Throws when it isn't there. */
export function removeImported(list, id) {
  if (!list.some((b) => b.id === id)) throw new Error('That procedure is no longer on this computer');
  return list.filter((b) => b.id !== id);
}

/**
 * The address of a procedure's system on this computer, storage's `procedureSystems: { [systemId]: address }`,
 * set by the person (Use the current page, or an address). Only the address's site and path are kept (as a
 * flow's form address is), never its query or fragment, which may hold a case's values. An empty address
 * forgets it. Pure: returns the new map. Throws on a system id a procedure can't have, or an address that isn't
 * http or https or has a user name or password in it.
 */
export function setSystemAddress(map, systemId, address) {
  if (typeof systemId !== 'string' || !ID.test(systemId)) throw new Error(`A system's id is ${ID_RULE}`);
  const rest = Object.fromEntries(Object.entries(map).filter(([k]) => k !== systemId));
  if (address === null || address === undefined || address === '') return rest;
  let url;
  try { url = new URL(address); } catch { throw new Error("That isn't a web address"); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error("A system's address starts with http:// or https://");
  if (url.username || url.password) throw new Error("A system's address must not contain a user name or password");
  const bare = `${url.origin}${url.pathname}`;
  if (bare.length > 2000) throw new Error('That address is too long');
  return { ...rest, [systemId]: bare };
}

/**
 * A system's address from the page in the tab: the site and the path up to the first part with a digit in it, the
 * part that names a record (a case, a tenancy), which isn't the system's but one person's: kept, it would hold
 * their reference on this computer and open their record in every case of the flow. A page with none is kept
 * whole (http://localhost:8787/demo/cm/index.html); /demo/harbour/tenancy-HH-37571.html is /demo/harbour/.
 */
export function systemAddressFromTab(address) {
  let url;
  try { url = new URL(address); } catch { return address; }
  const parts = url.pathname.split('/');
  const at = parts.findIndex((part) => /\d/.test(part));
  return `${url.origin}${at < 0 ? url.pathname : `${parts.slice(0, at).join('/')}/`}`;
}

/** The address kept for a system, or null. */
export const systemAddress = (map, systemId) => (Object.hasOwn(map || {}, systemId) ? map[systemId] : null);

// ------------------------------------------------------------------ written from a description

/** Where a procedure the ✦ request wrote from the person's description came from, as flow.procedure.from keeps it. */
export const DESCRIBED = 'described';
// A placeholder for a value the redaction hid, in the AI's answer: the procedure gets what kind of value it was,
// never the value. A procedure must have no personal data in it.
const PLACEHOLDER = /<redacted:([a-z_]+)\|[^<>]*>/g;
const unhide = (s) => s.replace(PLACEHOLDER, (m, cat) => `[${cat.replace(/_/g, ' ')}]`);
const scrubbed = (v) => (typeof v === 'string' ? unhide(v) : Array.isArray(v) ? v.map(scrubbed) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubbed(x)])) : v);

/** An id for a procedure written from a description, from the flow's name: `described-rent-arrears-help`. */
export function describedId(name) {
  const slug = String(name || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${DESCRIBED}-${slug || 'flow'}`.slice(0, 40).replace(/-+$/, '');
}

// A procedure's answer `when` ({ value, above: 500 }, { any: [ … ] }, a list), in words: val(id) names a value.
const PROC_IS = { above: 'is over', below: 'is under', atLeast: 'is at least', atMost: 'is at most', before: 'is before', after: 'is after', equals: 'is' };
export function whenWords(w, val) {
  if (Array.isArray(w)) return w.map((x) => whenWords(x, val)).join(' and ');
  if (!isObj(w)) return String(w);
  if (Array.isArray(w.any)) return `either ${w.any.map((x) => whenWords(x, val)).join(', or ')}`;
  const is = Object.keys(PROC_IS).find((k) => k in w);
  const to = typeof w[is] === 'string' && !/^\d{4}-\d\d-\d\d$/.test(w[is]) && w[is] !== 'today' && is !== 'equals' ? val(w[is]) : JSON.stringify(w[is]);
  return `${val(w.value)} ${PROC_IS[is] || 'is'} ${to}`;
}
// A value's `derive`, in words: val(id) names a value.
export function deriveWords(d, val) {
  return (Array.isArray(d) ? d : [d]).map((x) => (!isObj(x) ? '' : 'age' in x ? `the age from ${val(x.age)}` : 'sum' in x ? `the sum of ${x.sum.map(val).join(', ')}`
    : 'addDays' in x ? `${x.addDays[1]} days after ${x.addDays[0] === 'today' ? 'today' : val(x.addDays[0])}` : 'today' in x ? 'today'
      : 'count' in x ? `how many ${val(x.count)}` : 'min' in x ? `the least ${val(x.min)}` : 'max' in x ? `the most ${val(x.max)}` : '')).filter(Boolean).join(', else ');
}

/**
 * The procedure the ✦ request wrote from a description (lib/ai/tasks.js, 'procedure'), as a procedure file has
 * it: the answer's systems, values and steps, with the person's name for the flow, an id from it, and a
 * placeholder the AI copied becoming the kind of value it hid. Then validateProcedure(), as an imported file is
 * checked: { doc, errors, warnings }; a doc with errors is never used.
 */
export function procedureFromAnswer(answer, { name }) {
  const a = isObj(answer) ? scrubbed(answer) : {};
  const title = nameFrom(String(name || a.name || 'Described flow'), LIMITS.name);
  const doc = {
    schema: SCHEMA, id: describedId(title), name: title, version: '',
    ...(isText(a.summary) ? { summary: nameFrom(a.summary, 200) } : {}),
    ...(isText(a.intro) ? { intro: cutTo(a.intro.trim(), LIMITS.intro) } : {}),
    ...(Array.isArray(a.systems) && a.systems.length ? { systems: a.systems } : {}),
    ...(Array.isArray(a.values) && a.values.length ? { values: a.values } : {}),
    steps: Array.isArray(a.steps) ? a.steps : [],
  };
  // Written at version 3, as every procedure is, or 4 with a document step.
  doc.schema = writtenSchema(doc);
  const { errors, warnings } = validateProcedure(doc);
  return { doc, errors, warnings };
}
