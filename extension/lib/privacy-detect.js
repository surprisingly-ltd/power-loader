// Finding personal data in a payload, all on this computer: values already in the case, the library's
// patterns (with a date-of-birth context rule), the on-device model's spans and the caseworker's own
// additions. Overlaps cover the union. Pure functions, no browser APIs.
import { CATEGORIES, DEFAULT_GROUPS, MODEL_LABELS, escapeRe, sameValue, unionCover } from './pii.js';
import { display } from './fields.js';

// Built-in patterns, used where the library's privacy.json doesn't define a category.
// Written as people paste them too: an NI number in any case when strictly shaped (prefix letters HMRC issues, six
// digits, A–D; spaced or not), or after "NI" or "national insurance" when its letters aren't, a postcode in
// lower case (not an ordinal: "B1 1st") or with every character spaced ("N S 2 1 A B"), a phone with +44 (0) or its
// area code in brackets or in words from its first "oh" ("oh seven seven double oh, nine hundred…"), an email address
// spelt out ("jo dot bloggs at example dot org"), and a house number and street on one line ("43 kiln close"), not
// a count of something ("3 failed attempts close", "2 missed payments court action"). Every repeat is bounded, so no
// pattern takes long on any text.
const R = String.raw;
const DIGIT_WORD = 'oh|zero|nought|one|two|three|four|five|six|seven|eight|nine|double|triple|hundred';
const DOT = R`(?:dot|\[dot\]|\(dot\))`;
const STREET = 'street|st|road|rd|lane|close|avenue|ave|drive|way|court|crescent|gardens|grove|terrace|mews|parade|quay|wharf';
const NOT_STREET_WORD = 'of|the|to|a|an|in|on|and|or|then|for|at|by|is|was|so|days?|weeks?|months?|years?|hours?|minutes?|times?|attempts?|payments?|missed|failed|letters?|reminders?|calls?|visits?|people|children|adults|per|more|less|rent|arrears|east|west|north|south|wing';
const BEFORE_COUNT = 'room|step|rule|section|page|para|paragraph|item|question|box|line|chapter|unit|week|day|year|over|after|within|wait|give|every|than|about|and|or|to';
const AFTER_STREET = 'the|a|an|it|this|that|them|actions?|orders?|hearings?|cases?|fees?|costs?|dates?|claims?|papers|referral';
export const DEFAULT_PATTERNS = [
  { category: 'nino', pattern: R`\b[A-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b`, score: 0.99 },
  { category: 'nino', pattern: R`\b(?!(?:bg|gb|kn|nk|nt|tn|zz) ?\d)(?!(?:on|at|as|by|in|is|or|an|am|pm|to|of|we|he|me|be|up|so|no|go|do) \d)[a-ceghj-pr-tw-z][a-ceghj-npr-tw-z] ?\d{2} ?\d{2} ?\d{2} ?[a-d]\b(?!\.[a-z])`, score: 0.95, flags: 'i' },
  { category: 'nino', pattern: R`(?<=\b(?:ni|nino|n\.i\.|national insurance)\b[^\n]{0,24})\b[a-z]{2} ?\d{2} ?\d{2} ?\d{2} ?[a-d]\b`, score: 0.95, flags: 'i' },
  { category: 'postcode', pattern: R`\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b`, score: 0.95 },
  { category: 'postcode', pattern: R`\b[a-z]{1,2}\d[a-z\d]? ?(?!\d(?:st|nd|rd|th)\b)\d[abd-hjlnp-uw-z]{2}\b`, score: 0.9, flags: 'i' },
  { category: 'postcode', pattern: R`\b[A-Z](?: [A-Z])? \d(?: [A-Z\d])? \d [A-Z] [A-Z]\b`, score: 0.8 },
  { category: 'phone', pattern: R`(?:\+44\s?(?:\(0\)\s?)?|\b0|\(0)\d{3,4}\)?[\s-]?\d{3}[\s-]?\d{3,4}\b`, score: 0.9 },
  { category: 'email', pattern: R`[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}`, score: 0.99 },
  { category: 'email', pattern: R`\b(?!(?:us|me|him|her|them|we|you|it|is|are|was|were|be|been|work|home|least|most|all|once|first|last)\b)[\w+-]{1,64}(?: {1,3}${DOT} {1,3}[\w+-]{1,64}){0,4} {1,3}(?:at|\[at\]|\(at\)) {1,3}[\w-]{1,63}(?: {1,3}${DOT} {1,3}[\w-]{1,63}){0,4} {1,3}${DOT} {1,3}(?:com|org|net|uk|gov|io|co|info|biz|edu|ac|nhs|me|eu|us|ie|de|fr)\b`, score: 0.9, flags: 'i' },
  { category: 'phone', pattern: R`\b(?:oh|zero|nought)(?:[ ,-]{1,3}(?:${DIGIT_WORD})){8,20}\b`, score: 0.85, flags: 'i' },
  { category: 'address', pattern: R`(?<!\b(?:${BEFORE_COUNT}) )\b\d{1,4}[a-z]?,? {1,2}(?:(?!(?:${NOT_STREET_WORD})\b)[a-z][a-z'’-]{0,30} {1,2}){1,3}(?:${STREET})\b(?! {1,2}(?:${AFTER_STREET})\b)`, score: 0.85, flags: 'i' },
  { category: 'date', pattern: '\\b(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?,?\\s+\\d{4})\\b', score: 0.9, flags: 'i' },
];

// Case fields that hold personal data, by key. A library field can say otherwise with "privacy": category.
const FIELD_CATEGORY = { firstName: 'first_name', lastName: 'last_name', dob: 'date_of_birth', nino: 'nino', clientId: 'client_id', phone: 'phone', email: 'email', address: 'address', postcode: 'postcode' };
// A date right after these words is a date of birth, whether or not the case has one yet.
// Just before a date: "born", "birth" or "DOB", then a few words on the same line ("born on"), then any markup and
// whitespace: a label in a table or a list (Date of birth</dt><dd>, or on the line above as a page's text has it).
const DOB_CONTEXT = /(?:born|birth|d\.?o\.?b\.?)\b[^.\n<]{0,14}(?:\s*<[^<>]{0,120}>)*\s*$/i;

export function validatePrivacy(doc) {
  const errors = [];
  if (!doc) return errors;
  if (!Array.isArray(doc.patterns)) return ['privacy.json must have a "patterns" list'];
  if (doc.model !== undefined && doc.model !== null) {
    const m = doc.model;
    // An address, or a list of them tried in turn.
    const address = (v) => v == null || typeof v === 'string' || (Array.isArray(v) && v.length && v.every((u) => typeof u === 'string'));
    if (typeof m !== 'object' || !address(m.baseUrl) || !address(m.filesUrl) || (m.revision != null && typeof m.revision !== 'string')) errors.push('"model" must be { filesUrl or baseUrl (an address, or a list of them), modelId, revision, hashes }');
    if (m.hashes != null && (typeof m.hashes !== 'object' || Object.values(m.hashes).some((x) => !/^[0-9a-f]{64}$/.test(String(x))))) errors.push('"model.hashes" must map file paths to SHA-256 hashes');
  }
  // Whether the on-device model is used: on or off, and whether the caseworker can change it.
  if (doc.use !== undefined && (doc.use === null || typeof doc.use !== 'object' || typeof doc.use.on !== 'boolean' || (doc.use.lock !== undefined && typeof doc.use.lock !== 'boolean'))) {
    errors.push('"use" must be { on: true or false, lock: true or false }');
  }
  doc.patterns.forEach((p, i) => {
    if (!CATEGORIES[p?.category]) errors.push(`patterns[${i}]: unknown category "${p?.category}"`);
    if (typeof p?.pattern !== 'string' || p.pattern.length > 300) errors.push(`patterns[${i}]: pattern must be a string of at most 300 characters`);
    else try { new RegExp(p.pattern, `g${p.flags || ''}`); } catch { errors.push(`patterns[${i}]: invalid regex`); }
    if (!(p?.score > 0 && p.score <= 1)) errors.push(`patterns[${i}]: score must be between 0 and 1`);
  });
  return errors;
}

export function patternsFor(lib) {
  const mine = lib?.privacy?.patterns || [];
  const defined = new Set(mine.map((p) => p.category));
  return [...mine, ...DEFAULT_PATTERNS.filter((p) => !defined.has(p.category))];
}

/** The case's personal values with their usual variants: formatted dates, identifiers with and without spaces, the address without its last part. */
export function knownValues(c, lib) {
  const out = [];
  if (!c) return out;
  const add = (category, v) => { const s = String(v ?? '').trim(); if (s.length > 1 && !out.some((x) => x.category === category && sameValue(x.text) === sameValue(s))) out.push({ category, text: s }); };
  // A list's rows (lib/lists.js), typed or clipped, and the clips of rounds gone back over: the case's values too.
  const rows = Object.values(c.lists && typeof c.lists === 'object' ? c.lists : {}).flatMap((L) => (Array.isArray(L?.rows) ? L.rows : []).flatMap((r) => Object.entries(r.values || {})));
  const rounds = (Array.isArray(c.rounds) ? c.rounds : []).flatMap((r) => [...(r.clips || []).flatMap((cl) => Object.entries(cl.values || {})), ...Object.entries(r.manual || {})]);
  const values = [...c.clips.flatMap((cl) => Object.entries(cl.values)), ...Object.entries(c.manual), ...Object.entries(c.resolved || {}), ...rows, ...rounds];
  for (const [key, v] of values) {
    // A field named as a name (memberName, tenantName) holds a person's name, unless the library says otherwise.
    const category = lib.fields[key]?.privacy || FIELD_CATEGORY[key] || (/^[a-z]\w*Name$/.test(key) ? 'person_name' : undefined);
    if (!category || v == null || v === '') continue;
    const s = String(v);
    add(category, s);
    if (category === 'date_of_birth' && /^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, d] = s.split('-');
      add(category, display({ type: 'date' }, s));
      add(category, `${d}/${m}/${y}`);
      add(category, `${Number(d)}/${Number(m)}/${y}`);
      add(category, new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
    }
    if (['nino', 'postcode', 'phone'].includes(category)) add(category, s.replace(/\s+/g, ''));
    if (category === 'nino' && s.replace(/\s+/g, '').length === 9) { const n = s.replace(/\s+/g, ''); add(category, `${n.slice(0, 2)} ${n.slice(2, 4)} ${n.slice(4, 6)} ${n.slice(6, 8)} ${n.slice(8)}`); }
    if (category === 'address' && s.includes(',')) add(category, s.replace(/,[^,]*$/, '').trim());
    if (category === 'first_name' || category === 'last_name') add('person_name', s);
  }
  // Full names, so "Maria Kowalska" is found as one name as well as its parts.
  const first = values.filter(([k]) => FIELD_CATEGORY[k] === 'first_name').map(([, v]) => v);
  const last = values.filter(([k]) => FIELD_CATEGORY[k] === 'last_name').map(([, v]) => v);
  for (const f of first) for (const l of last) add('person_name', `${f} ${l}`);
  return out;
}

// The words that head a column of dates of birth.
const BIRTH_HEADING = /^\s*(?:date of birth|birth ?date|born|d\.?o\.?b\.?)\s*:?\s*$/i;
/**
 * Whether the value at start is in a column of a table headed "Date of birth": a page's text gives a table's row
 * as a line with its cells between tabs, so the heading is the same cell of a line above, in the same run of lines
 * with tabs in them.
 */
function birthColumn(text, start) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const to = text.indexOf('\n', start);
  if (!text.slice(from, to < 0 ? text.length : to).includes('\t')) return false;
  const col = text.slice(from, start).split('\t').length - 1;
  let end = from - 1;
  for (let n = 0; n < 500 && end > 0; n++) {
    const begin = text.lastIndexOf('\n', end - 1) + 1;
    const cells = text.slice(begin, end).split('\t');
    if (cells.length < 2) return false;
    if (BIRTH_HEADING.test(cells[col] || '')) return true;
    end = begin - 1;
  }
  return false;
}

// Where a whole value starts and ends: at the start or end of the text, a line or a cell (a tab), an element's text
// (> and <) or an attribute's ("), or after a label's colon; with spaces around it.
export const WHOLE_BEFORE = String.raw`(?<=(?:^|[\n\t>"]|:[ \t])[ \t]*)`;
export const WHOLE_AFTER = String.raw`(?=[ \t]*(?:$|[\n\t<"]|[,;.](?:\s|$)))`;
// The words a known value isn't found inside (known's notIn: lib/core.js knownFromLabelled()): each place in the text
// where one of them is, as a whole word.
function within(text, words) {
  const spans = [];
  for (const w of words) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${String(w).trim().split(/\s+/).map(escapeRe).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of text.matchAll(re)) spans.push([m.index, m.index + m[0].length]);
  }
  return spans;
}

/**
 * All findings in a text, merged by union cover. modelSpans: from the on-device model (offsets in this text).
 * extra: [{ text, category }] the caseworker added. Each finding: { start, end, text, category, score, by }.
 */
export function detect(text, { known = [], patterns = DEFAULT_PATTERNS, modelSpans = [], extra = [] } = {}) {
  const found = [];
  const push = (m, category, score, by) => found.push({ start: m.index, end: m.index + m[0].length, category, score, by });
  // A date after a birth label is a date of birth, whichever finds it: the model's "date" outscores the pattern.
  const birth = (start) => DOB_CONTEXT.test(text.slice(Math.max(0, start - 300), start)) || birthColumn(text, start);
  // A value is found only where its first word is, whatever its case: looked for first, so a page with thousands of
  // values (each labelled value of a long table, when a template is asked for) isn't searched once for each. Only for
  // a word of ASCII, where the text with its case folded finds all the 'iu' search below would (ſ folds to s; the
  // Kelvin sign lower-cases to k).
  const folded = text.toLowerCase().replaceAll('ſ', 's');
  const absent = (v) => { const w = v.trim().split(/\s+/)[0].toLowerCase(); return /^[\x20-\x7e]+$/.test(w) && !folded.includes(w); };
  for (const { category, text: v, notIn } of known) {
    if (absent(v)) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${v.trim().split(/\s+/).map(escapeRe).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
    // A value beside a label isn't found inside a longer label of the page ("Employment" in "Employment status").
    const skip = notIn?.length ? within(text, notIn) : [];
    for (const m of text.matchAll(re)) if (!skip.some(([a, b]) => m.index >= a && m.index + m[0].length <= b)) push(m, category, 0.99, 'case');
  }
  for (const p of patterns) {
    const re = new RegExp(p.pattern, `g${(p.flags || '').replace('g', '')}`);
    for (const m of text.matchAll(re)) {
      if (!m[0]) continue;
      if (p.category === 'date' && birth(m.index)) push(m, 'date_of_birth', 0.95, 'pattern');
      else push(m, p.category, p.score, 'pattern');
    }
  }
  for (const s of modelSpans) {
    const category = MODEL_LABELS[s.label] || (CATEGORIES[s.label] ? s.label : null);
    if (category) found.push({ start: s.start, end: s.end, category: category === 'date' && birth(s.start) ? 'date_of_birth' : category, score: s.score, by: 'model' });
  }
  for (const x of extra) {
    const v = String(x.text || '').trim();
    if (!v) continue;
    const re = new RegExp(v.split(/\s+/).map(escapeRe).join('\\s+'), 'giu');
    // notIn: a value carried over from another view of the page (sidebar/look.js) that is one of the page's label words
    // there, as a known value is (lib/core.js labelWordCells()): not found inside those labels and headings.
    const skip = x.notIn?.length ? within(text, x.notIn) : [];
    for (const m of text.matchAll(re)) if (!skip.some(([a, b]) => m.index >= a && m.index + m[0].length <= b)) push(m, x.category, 1, 'you');
  }
  return unionCover(text, found);
}

/**
 * Settings after policy: { groups, threshold, format, allowSendAsWritten, lockedGroups }.
 * policy: values.redaction from lib/policy.js.
 */
// The column (or row) headings whose cells the system writes itself, naming a kind of document, charge or form, never
// a person or what happened to one: the only cells sent as written (R18). Status, Type, Category, Outcome, Action and
// the like aren't: they can say what happened to someone ("Sectioned", "Child protection").
export const SAFE_CELL_HEADINGS = ['letter', 'letters', 'letter type', 'document', 'documents', 'document type', 'charge', 'charges', 'charge type',
  'form', 'form type', 'payment type', 'record type'];
// The column (or row) headings of people and organisations: a cell under one is someone's detail, never one of the
// page's own words.
export const PERSON_COLUMN = /\b(?:members?|names?|first names?|forenames?|surnames?|who|with|persons?|people|contacts?|tenants?|clients?|claimants?|applicants?|residents?|occupants?|household|child|children|partners?|relatives?|next of kin|officers?|workers?|caseworkers?|staff|seen by|by|authors?|landlords?|agents?|employees?|referrers?|carers?|parents?|guardians?|dependants?|holders?|account holders?|payees?|payers?|paid to|paid by|recipients?|senders?|employers?|organi[sz]ations?|companies|company|business(?:es)?|schools?|gps?|doctors?|surgery|banks?|agency|agencies|providers?|suppliers?|creditors?)\b/i;
// Words of a person's health, beliefs, status or safety: never sent as written, whatever the column.
const SENSITIVE = /\b(?:health|mental|medical|hiv|aids|pregnan\w*|section(?:ed)?|asylum|refugee|immigration|abuse\w*|violen\w*|disab\w*|wheelchair|religio\w*|muslim|christian|jewish|hindu|sikh|buddhist|police|prison|probation|arrest\w*|evict\w*|child protection|safeguard\w*|social services|admitted|ward|hospital|diagnos\w*|therap\w*|drug\w*|alcohol\w*|suicid\w*|self-harm|sexual\w*|gender|ethnic\w*|race|criminal|offen[cs]e\w*|methadone|prescri\w*|crime\w*|court\w*|summons|conviction\w*|ccj|county court|possession order|eviction\w*|bankrupt\w*|debt relief|insolvenc\w*|iva|sanction\w*|food ?bank\w*|bailiff\w*|enforcement)\b/i;
const headingOf = (label) => String(label || '').toLowerCase().replace(/[^\p{L}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
// A name's shape: two to five words each capitalised (with "de", "van", "la" and the like between), or in capitals.
const NAME_SHAPE = /^\p{Lu}[\p{L}'’.-]*(?:\s+(?:(?:de|del|der|di|da|du|la|le|van|von|den|bin|al|el)\s+)*\p{Lu}[\p{L}'’.-]*){1,4}$|^[\p{Lu}'’.-]{2,}(?:\s+[\p{Lu}'’.-]{2,})+$/u;
/** Words that can't be a person's details by their shape alone: no digit, no @, not a name's shape. */
export const plainWords = (text) => { const t = String(text || '').trim(); return !!t && !/[\d@]/.test(t) && !NAME_SHAPE.test(t); };
/**
 * A table cell's words that may be sent as written (R18): its column (or row) heading is one of SAFE_CELL_HEADINGS,
 * and the words are a short phrase (six words at most, no sentence punctuation) of plain words, none of them a
 * person's health, beliefs, status or safety (SENSITIVE). The on-device model
 * still reads it in its place on the page: anything it finds there is redacted. The caller keeps every cell redacted
 * when the model isn't ready.
 */
export function safeCell(text, label) {
  const t = String(text || '').trim();
  return SAFE_CELL_HEADINGS.includes(headingOf(label)) && plainWords(t) && t.split(/\s+/).length <= 6 && !/[.,;:!?()]/.test(t) && !SENSITIVE.test(t);
}

export function effectiveSettings(mine = {}, policy = {}) {
  const groups = { ...DEFAULT_GROUPS, ...(mine.groups || {}) };
  for (const g of policy.lockedGroups || []) groups[g] = true;
  let threshold = Number.isFinite(mine.threshold) ? mine.threshold : 0.7;
  if (Number.isFinite(policy.maxThreshold)) threshold = Math.min(threshold, policy.maxThreshold);
  return {
    groups, threshold, lockedGroups: policy.lockedGroups || [], maxThreshold: policy.maxThreshold ?? null,
    format: policy.format === 'off' ? 'off' : ['off', 'regex'].includes(mine.format) ? mine.format : 'shape', formatLocked: policy.format === 'off',
    allowSendAsWritten: policy.allowSendAsWritten !== false,
  };
}

export const findingKey = (f) => `${f.category}:${sameValue(f.text)}`;

/**
 * Decide what is redacted. Scored at or above the threshold and in a group that's on: redacted. Below it,
 * or in a group that's off: sent as written, listed so it can be ticked. over: { findingKey: true|false } are
 * the caseworker's switches; un-redacting is refused when policy doesn't allow sending as written.
 */
export function decide(findings, settings, over = {}) {
  return findings.map((f) => {
    const why = f.by === 'you' ? 'you' : !settings.groups[CATEGORIES[f.category]?.group] ? 'off' : f.score < settings.threshold ? 'low' : 'on';
    const auto = why === 'on' || why === 'you';
    const key = findingKey(f);
    let redact = key in over ? over[key] : auto;
    if (!redact && auto && !settings.allowSendAsWritten) redact = true;
    return { ...f, key, why, redact };
  });
}
