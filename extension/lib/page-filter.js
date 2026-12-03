// The real-time privacy filter: what a page's text becomes before it is shown. The in-page script
// (lib/filter-page.js) sends the page's text in pieces; this finds the personal data in them with the same
// detectors as the redaction preview (the case's values, the library's patterns, the on-device model) and
// gives back each piece with a placeholder or a made-up value in its place. Pure functions, no browser APIs.
import { CATEGORIES, sameValue } from './pii.js';
import { decide, detect, findingKey } from './privacy-detect.js';

export const FILTER_MESSAGE = 'powerloader:filter';
export const FILTER_WAKE = 'powerloader:filterWake';
export const FILTER_DEFAULTS = Object.freeze({ on: false, show: 'placeholder', preserveLinks: true });
export const SHOWS = { placeholder: 'Placeholders', fake: 'Made-up details' };

/** The caseworker's filter settings: { on, show: 'placeholder' | 'fake', preserveLinks }. */
export function filterSettings(settings) {
  const f = settings?.privacyFilter || {};
  return { on: f.on === true, show: f.show === 'fake' ? 'fake' : 'placeholder', preserveLinks: f.preserveLinks !== false };
}

/**
 * What one browser session remembers, in the sidebar's memory only: the number each value's placeholder has,
 * and the values already found, so a name found on one page is found again where it stands alone on the next.
 * salt: made-up details come from it, so the same person keeps the same made-up name until it changes.
 */
export function newSession(salt = '') {
  return { salt: String(salt), numbers: new Map(), seen: new Map() };
}
const SEEN_MAX = 3000;

// One value however it is spaced: an identifier written with and without spaces is the same identifier.
const valueKey = (f) => (CATEGORIES[f.category]?.format ? sameValue(f.text).replace(/\s+/g, '') : sameValue(f.text));

// ------------------------------------------------------------------ made-up details

function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (list, r) => list[Math.floor(r() * list.length)];

const FIRST = ['Alex', 'Sam', 'Jordan', 'Morgan', 'Casey', 'Robin', 'Jamie', 'Taylor', 'Chris', 'Pat', 'Ashley', 'Kim', 'Leslie', 'Frankie', 'Charlie', 'Jo', 'Nicky', 'Drew', 'Lee', 'Hilary', 'Rowan', 'Dana', 'Kerry', 'Val', 'Sandy', 'Terry', 'Bernie', 'Mel', 'Toni', 'Jules'];
const LAST = ['Ashdown', 'Birchall', 'Calloway', 'Denholm', 'Everley', 'Fairbank', 'Garrow', 'Hartwell', 'Inglewood', 'Jessop', 'Kelsall', 'Larkin', 'Merrow', 'Northcott', 'Oakden', 'Penhale', 'Quilter', 'Redfern', 'Stanmore', 'Thornley', 'Underhill', 'Varley', 'Wickham', 'Yarrow', 'Aldous', 'Brackley', 'Coombes', 'Dunmore', 'Elston', 'Farrow'];
const STREETS = ['Mill Lane', 'Station Road', 'Church Street', 'Orchard Close', 'Meadow Way', 'High Street', 'Park Avenue', 'Chapel Row', 'Elm Grove', 'Bridge Street', 'Victoria Road', 'Kiln Lane'];
const TOWNS = ['Northtown', 'Eastbrook', 'Westmere', 'Southfield', 'Ashford Vale', 'Marlow Heath', 'Kingsbrook', 'Oldbridge', 'Fernhill', 'Castleton Cross'];
const TITLES = /^(mr|mrs|ms|miss|mx|dr|prof|sir|dame|lord|lady|rev)\.?$/i;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Capitals and lower case as the original had them.
function likeCase(word, original) {
  if (original.length > 1 && original === original.toUpperCase()) return word.toUpperCase();
  if (original === original.toLowerCase()) return word.toLowerCase();
  return word;
}

// A name, word by word: the same word gets the same made-up word wherever it is, so "Maria Kowalska", "Maria"
// and "Mrs Kowalska" stay the same person. Titles, initials' dots and the punctuation between words are kept.
function fakeName(text, category, salt) {
  const words = text.split(/(\s+|[-,])/);
  const real = words.filter((w) => /[\p{L}]/u.test(w) && !TITLES.test(w));
  return words.map((w) => {
    if (!/[\p{L}]/u.test(w) || TITLES.test(w)) return w;
    const bare = w.replace(/[^\p{L}'’]/gu, '');
    const first = category === 'first_name' || (category !== 'last_name' && real.length > 1 && w === real[0]);
    if (bare.length === 1) return w.replace(bare, pick('ABCDEGHJKLMNPRSTW'.split(''), rng(hash(`${salt}|i|${bare.toLowerCase()}`))));
    const made = pick(first ? FIRST : LAST, rng(hash(`${salt}|${first ? 'f' : 'l'}|${bare.toLowerCase()}`)));
    return w.replace(bare, likeCase(made, bare));
  }).join('');
}

// Letters for letters and digits for digits, so an identifier keeps its shape and nothing else.
function fakeShape(text, r) {
  return text.replace(/[A-Za-z]|\d/g, (ch) => {
    if (/\d/.test(ch)) return String(Math.floor(r() * 10));
    const made = 'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(r() * 23)];
    return ch === ch.toLowerCase() ? made.toLowerCase() : made;
  });
}

// QQ is never issued as a National Insurance prefix.
function fakeNino(text, r) {
  let n = 0;
  return text.replace(/[A-Za-z]|\d/g, (ch) => {
    n++;
    if (n <= 2) return ch === ch.toLowerCase() ? 'q' : 'Q';
    if (/\d/.test(ch)) return String(Math.floor(r() * 10));
    const made = 'ABCD'[Math.floor(r() * 4)];
    return ch === ch.toLowerCase() ? made.toLowerCase() : made;
  });
}

// The start of a phone number says what kind it is; the rest is made up.
function fakePhone(text, r) {
  const keep = /^(\+\d{2}\s?\(?0?\)?\s?\d|\(?0\d)/.exec(text)?.[0].length || 0;
  return text.slice(0, keep) + text.slice(keep).replace(/\d/g, () => String(Math.floor(r() * 10)));
}

const pad = (n, like) => (like.length === 2 ? String(n).padStart(2, '0') : String(n));
// A date moved by up to about two years, written the way the original was. Null when it isn't a date we can read.
function fakeDate(text, r) {
  const t = text.trim();
  const shift = (y, m, d) => {
    const at = new Date(Date.UTC(y, m - 1, d));
    if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
    at.setUTCDate(at.getUTCDate() + (Math.floor(r() * 700) + 30) * (r() < 0.5 ? -1 : 1));
    return at;
  };
  let m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(t);
  if (m) {
    const at = shift(Number(m[4]), Number(m[3]), Number(m[1]));
    return at && `${pad(at.getUTCDate(), m[1])}${m[2]}${pad(at.getUTCMonth() + 1, m[3])}${m[2]}${at.getUTCFullYear()}`;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) {
    const at = shift(Number(m[1]), Number(m[2]), Number(m[3]));
    return at && at.toISOString().slice(0, 10);
  }
  m = /^(\d{1,2})(st|nd|rd|th)?(\s+)([A-Za-z]+)(\.?,?\s+)(\d{4})$/.exec(t);
  if (m) {
    const month = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[4].toLowerCase().slice(0, 3)));
    const at = month < 0 ? null : shift(Number(m[6]), month + 1, Number(m[1]));
    if (!at) return null;
    const day = at.getUTCDate();
    const ord = !m[2] ? '' : day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
    const name = MONTHS[at.getUTCMonth()];
    return `${pad(day, m[1])}${ord}${m[3]}${m[4].length <= 3 ? name.slice(0, 3) : name}${m[5]}${at.getUTCFullYear()}`;
  }
  return null;
}

function fakeAddress(text, r) {
  const town = pick(TOWNS, r);
  // A place on its own, such as a town, stays a place on its own.
  if (!/\d/.test(text) && !/,|\n/.test(text)) return town;
  return `${Math.floor(r() * 98) + 1} ${pick(STREETS, r)}, ${town}`;
}

/** A made-up value for a finding, the same every time for the same value and salt. Null when none can be made. */
export function fakeValue(f, salt = '') {
  const text = String(f.text);
  const r = rng(hash(`${salt}|${f.category}|${valueKey(f)}`));
  switch (f.category) {
    case 'person_name': case 'first_name': case 'last_name': return fakeName(text, f.category, salt);
    case 'email': return `${pick(FIRST, r)}.${pick(LAST, r)}@example.com`.toLowerCase();
    case 'phone': return fakePhone(text, r);
    case 'nino': return fakeNino(text, r);
    case 'postcode': case 'client_id': case 'reference': return fakeShape(text, r);
    case 'date_of_birth': case 'date': return fakeDate(text, r);
    case 'address': return fakeAddress(text, r);
    default: return null;
  }
}

/** The placeholder a value shows as: [Name 1]. The same value has the same number for the whole session. */
export function placeholder(f, session) {
  const key = valueKey(f);
  let numbers = session.numbers.get(f.category);
  if (!numbers) session.numbers.set(f.category, numbers = new Map());
  if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
  return `[${CATEGORIES[f.category]?.label || 'Removed'} ${numbers.get(key)}]`;
}

/** What a finding is replaced with on the page. */
export function replacement(f, show, session) {
  return (show === 'fake' && fakeValue(f, session.salt)) || placeholder(f, session);
}

// ------------------------------------------------------------------ a batch of the page's text

// Segments the detectors read: text ('t'), an attribute people read such as a tooltip ('a') and the value of a
// box on a form ('f'). Addresses and data attributes ('l') are never read by the model: only values already
// found are taken out of them.
const READ = new Set(['t', 'a', 'f']);
const MAX_SEGMENT = 20000;

/**
 * One text for the detectors from a batch of segments [{ k, t, j }]: j is what stands between a text segment
 * and the one before it ('' or ' ' inside a block, a line break between blocks). parts: where each segment is.
 */
export function buildDoc(segments) {
  let text = '';
  const parts = [];
  segments.forEach((s, i) => {
    if (!READ.has(s?.k) || typeof s.t !== 'string') return;
    const t = s.t.slice(0, MAX_SEGMENT);
    if (text) text += s.k === 't' && (s.j === '' || s.j === ' ') ? s.j : '\n';
    parts.push({ i, start: text.length, end: text.length + t.length });
    text += t;
  });
  return { text, parts };
}

const variants = (v) => {
  const enc = encodeURIComponent(v);
  return [...new Set([v, enc, enc.replace(/%20/g, '+')])];
};

// An address or data attribute with the values found on the page, and anything the patterns find, taken out.
function filterLink(raw, { values, known, patterns, settings, show, session }) {
  let out = raw;
  for (const [value, f] of values) {
    if (value.length < 3) continue;
    const to = replacement(f, show, session);
    variants(value).forEach((v, n) => { if (out.includes(v)) out = out.split(v).join(n ? encodeURIComponent(to) : to); });
  }
  const found = decide(detect(out, { known, patterns }), settings).filter((f) => f.redact);
  let cut = '';
  let at = 0;
  for (const f of found) {
    cut += out.slice(at, f.start) + replacement(f, show, session);
    at = f.end;
  }
  out = cut + out.slice(at);
  return out === raw ? null : out;
}

/**
 * Filter one batch. doc: from buildDoc(segments); modelSpans: the on-device model's spans in doc.text.
 * Returns { out, found }: out[i] is the segment's new text, true for a form box that holds something found, or
 * null when it is shown as it is.
 */
export function filterBatch(segments, doc, { known = [], patterns, modelSpans = [], settings, show = 'placeholder', session }) {
  const seen = [...session.seen.values()];
  const findings = decide(detect(doc.text, { known: [...known, ...seen], patterns, modelSpans }), settings).filter((f) => f.redact);
  const out = segments.map(() => null);
  const cuts = new Map(); // segment → [{ from, to, text }]
  const values = new Map();
  for (const f of findings) {
    const to = replacement(f, show, session);
    values.set(f.text, f);
    if (session.seen.size < SEEN_MAX && f.text.length > 2 && (f.by !== 'model' || f.score >= 0.85)) session.seen.set(findingKey(f), { category: f.category, text: f.text });
    let first = true;
    for (const p of doc.parts) {
      if (p.end <= f.start || p.start >= f.end) continue;
      if (segments[p.i].k === 'f') { out[p.i] = true; continue; }
      if (!cuts.has(p.i)) cuts.set(p.i, []);
      // A value that runs across several pieces of the page is written once, in the first.
      cuts.get(p.i).push({ from: Math.max(f.start, p.start) - p.start, to: Math.min(f.end, p.end) - p.start, text: first ? to : '' });
      first = false;
    }
  }
  for (const [i, list] of cuts) {
    const t = segments[i].t.slice(0, MAX_SEGMENT);
    let text = '';
    let at = 0;
    for (const c of list.sort((a, b) => a.from - b.from)) { text += t.slice(at, c.from) + c.text; at = c.to; }
    out[i] = text + t.slice(at) + segments[i].t.slice(MAX_SEGMENT);
  }
  // Values of a kind that isn't being redacted stay in addresses too.
  const wanted = ([, f]) => settings.groups[CATEGORIES[f.category]?.group] !== false;
  const all = [...seen.map((s) => [s.text, s]), ...known.map((k) => [k.text, k]), ...values].filter(wanted);
  const longest = [...new Map(all)].sort((a, b) => b[0].length - a[0].length);
  segments.forEach((s, i) => {
    if (s?.k !== 'l' || typeof s.t !== 'string') return;
    out[i] = filterLink(s.t.slice(0, MAX_SEGMENT), { values: longest, known, patterns, settings, show, session });
  });
  return { out, found: findings.length };
}
