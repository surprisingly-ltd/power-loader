// Local profile drafts: made on this computer, used only here and only after a passing test, and
// published by exporting a file for a library maintainer. Pure functions, no browser APIs.
//
// Draft: { id, kind: 'extract' | 'fill', profile, base: { id, version, commit } | null, from: 'you' | 'ai' | 'local',
//          targets: [formId] (extract drafts: the forms the values are for, chosen first),
//          created, updated, use, tested: Test | null, second: Test | null,
//          exported: { at, hash, version } | null, conflict: { version, hash } | null }
// Test:  { at, url, ok, snapshot, fields: { key: { count, ok, error } }, leaks: [string] } (never page values)
import { canonical } from './hash.js';
import { validateValue } from './fields.js';
import { profileHostsApproved, validateLibraryProfile } from './library.js';
import { convertProfile } from './convert-profile.js';

// What every draft is written in: Playwright-shaped locators (lib/locators.js, docs/plans/local/playwright-locators.md).
// The old DSL (SCHEMA_1) is still read, never written: a draft in it is converted when it is first edited (upgrade()).
export const SCHEMA = 'powerloader-profile/2';
export const SCHEMA_1 = 'powerloader-profile/1';
// /2 with some keys more (lib/schemas.js FORMATS[3]): written only when a template uses one (settleSchema()), so a
// template that doesn't still reads in a Power Loader that knows only /2.
export const SCHEMA_3 = 'powerloader-profile/3';
// /3 and named patterns (FORMATS[5]): written only when a template uses one.
export const SCHEMA_4 = 'powerloader-profile/4';
export const isV2 = (profile) => [SCHEMA, SCHEMA_3, SCHEMA_4].includes(profile?.schema);
/** A locator template's schema set to the lowest version that holds what it uses (lib/extract.js v3Uses()). */
export function settleSchema(profile) {
  const E = globalThis.PowerLoaderExtract;
  if (isV2(profile) && E?.v3Uses) profile.schema = E.v4Uses?.(profile).length ? SCHEMA_4 : E.v3Uses(profile).length ? SCHEMA_3 : SCHEMA;
  return profile;
}
const nextVersion = (v) => `v${Number(String(v || 'v0').slice(1)) + 1}`;
const now = () => new Date().toISOString();
export const randomDraftId = () => `d-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
// A path part that names one record: it has a digit, or is a long opaque id (a web email's message ids, which may
// have none), as pathShape() in lib/ai/snapshot.js reads it.
const idLike = (seg) => (/\d/.test(seg) || seg.length > 24) && /^[\w.~%=-]+$/.test(seg);

// A file name keeps its words: rent-account-1042.html → rent-account-*.html, so it doesn't match every page
// in the folder (a form among them). Any other identifier-like part is a wildcard as a whole.
const fileWild = (p, wild) => { const dot = p.lastIndexOf('.'); const stem = p.slice(0, dot); return /[A-Za-z]{2}/.test(stem) ? `${stem.replace(/\d+/g, wild)}${p.slice(dot)}` : `${wild}${p.slice(dot)}`; };
const partWild = (p, wild) => (!idLike(p) ? p : p.includes('.') ? fileWild(p, wild) : wild);
const pathDecode = (s) => { try { return decodeURIComponent(String(s)); } catch { return String(s); } };
const queryDecode = (s) => pathDecode(String(s).replace(/\+/g, ' '));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A hash that is an app's route (#/claims/NC-1234, #!/…), not a place on the page.
const ROUTE = /^#!?\//;
const NINO = /^[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]$/;
const NOT_ID = [
  /^(19|20)\d\d$/, // a year
  /^[£$€]?-?[\d,]*\.\d+$/, // money, a decimal
  /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/, // a date
  /^[A-Z]{1,2}\d[A-Z\d]?$/i, // a postcode district
  /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i, // a postcode
];
/**
 * A value that can name one record in an address: an NI number, or 5 or more characters with a digit, or 4 or more
 * mixing letters and digits; never a year, an amount, a date, a postcode or a count (which match by chance), nor
 * any value of a number, money or date field (def: the field's definition, when known).
 */
export function idValue(v, def = null) {
  if (['number', 'money', 'date', 'boolean'].includes(def?.type)) return false;
  const s = String(v ?? '').trim();
  if (NINO.test(s)) return true;
  if (NOT_ID.some((re) => re.test(s))) return false;
  return (s.length >= 5 && /\d/.test(s)) || (s.length >= 4 && /\d/.test(s) && /[A-Za-z]/.test(s));
}
// A text with spaces, hyphens and case ignored, for the last check that no value is left in a pattern.
const squashed = (s) => String(s).toLowerCase().replace(/[\s\-_]+/g, '');

/**
 * A page address as a link pattern, with each part that is one of the flow's values as its {key} (values:
 * { key: value }, each exactly as the case keeps it and a link fills it, one encoded part; fields: the flow's field
 * definitions, for their types): a part equal to the value, or the value between separators in a part
 * (tenancy-{tenancyRef}.html). A value with slashes is matched only where it is whole folders of the path, as
 * {key|path} (ledger/case/{caseRef|path}/index.html); else never (a link writes it as %2F, one part). An id written
 * with leading zeros or without its letters (0037571 for HH-37571) is {key|digits|pad:7} or {key|digits}, when its
 * digits are the value's only digits and no other value's; one written without the spaces the case keeps is
 * {key|nospace}.
 * Of the query, only the parameters whose value is a {key} are kept (record.html?id={nino}); a route after # only
 * when a part of it is a {key}, its other route parts plain lower-case words and its own query only {key}s.
 * When any identifier-like part (the query's too) is no value, or more than one, or a name repeats in the query, the
 * pattern is the one made without values (each such part {ref}), so a case never opens a record by a guess.
 * Last, if any value (3 or more characters, spaces and hyphens aside; not a choice's) is still in the pattern: the one made without
 * values if that hasn't it, else none at all (urlPattern '', held: [key]) for the person to set.
 * { urlPattern, unknown: [part], ambiguous: [part], padded: [key], held: [key] } (padded: a value found only with
 * leading zeros or other letters around its digits that no filter writes).
 */
export function addressPattern(url, values = {}, fields = {}) {
  const u = new URL(url);
  const head = plainPattern(u);
  const all = Object.entries(values || {}).filter(([k, v]) => /^[A-Za-z]\w*$/.test(k) && v != null && String(v).trim()).map(([k, v]) => [k, String(v)]);
  const known = all.filter(([k, v]) => !v.includes('/') && idValue(v, fields?.[k]));
  // Values with slashes as folders: no empty or dots part, and an id.
  const slashed = all.filter(([k, v]) => v.includes('/') && idValue(v, fields?.[k]) && v.split('/').every((x) => x && !/^\.+$/.test(x) && !x.includes('\\')));
  const unknown = [];
  const ambiguous = [];
  const padded = new Set();
  // The keys whose value is exactly this text (as a link would write it).
  const keysOf = (text) => [...new Set(known.filter(([, v]) => v === text).map(([k]) => k))];
  const digits = (x) => x.replace(/\D/g, '').replace(/^0+/, '');
  const note = (p) => { unknown.push(p); const d = digits(pathDecode(p)); const n = d && known.find(([, v]) => /\d{3}/.test(v) && digits(v) === d)?.[0]; if (n) padded.add(n); };
  const exact = (text, part) => { const ks = keysOf(text); if (ks.length > 1) { ambiguous.push(part); return null; } return ks.length ? `{${ks[0]}}` : null; };
  // An id written another way: a run of digits that is a value's digits (its only run of them, 3 or more), with
  // zeros in front to a fixed width or as they are: {key|digits|pad:n} or {key|digits}. null when no value's, or
  // more than one value's, digits are these.
  const digitsOnly = (d) => {
    const ks = [...new Set(known.filter(([, v]) => (v.match(/\d+/g) || []).length === 1 && /\d{3}/.test(v) && /\D/.test(v)).filter(([, v]) => { const own = v.replace(/\D/g, ''); return d === own || (d.length > own.length && d === own.padStart(d.length, '0')); }).map(([k]) => k))];
    if (ks.length !== 1) return null;
    const own = known.find(([k]) => k === ks[0])[1].replace(/\D/g, '');
    return `{${ks[0]}|digits${d.length > own.length ? `|pad:${d.length}` : ''}}`;
  };
  // An id the address writes without the spaces the case keeps (QQ865875B for QQ 86 58 75 B): {key|nospace}, when
  // it is one value's only.
  const unspaced = (text) => {
    if (/\s/.test(text)) return null;
    const ks = [...new Set(known.filter(([, v]) => /\s/.test(v) && v.replace(/\s+/g, '') === text).map(([k]) => k))];
    return ks.length === 1 ? `{${ks[0]}|nospace}` : null;
  };
  // A part whose every run of digits is such an id, the rest plain words.
  const writtenOtherwise = (p) => {
    if (pathDecode(p) !== p) return null;
    let ok = true;
    const out = p.replace(/(^|[^A-Za-z0-9])(\d{3,})(?=$|[^A-Za-z0-9])/g, (m, pre, d) => { const k = digitsOnly(d); if (!k) ok = false; return `${pre}${k || d}`; });
    return ok && out !== p && !/\d/.test(out.replace(/\{[^{}]*\}/g, '')) ? out : null;
  };
  const around = (v) => new RegExp(`(^|[^A-Za-z0-9])${escRe(v)}(?=$|[^A-Za-z0-9])`, 'g');
  // A path part: the whole of it a value; else values between separators in it (never two overlapping), the rest
  // plain words; else, if identifier-like, nothing (null).
  const one = (p) => {
    if (!p) return p;
    const whole = exact(pathDecode(p), p);
    if (whole) return whole;
    if (ambiguous.includes(p)) return null;
    if (pathDecode(p) === p) {
      const texts = [...new Set(known.filter(([, v]) => !/\s/.test(v)).map(([, v]) => v))];
      const spans = [];
      for (const v of texts) for (const m of p.matchAll(around(v))) { const at = m.index + m[1].length; spans.push([at, at + v.length, v]); }
      if (spans.length) {
        const overlap = spans.some(([a1, b1, v1], i) => spans.some(([a2, b2, v2], j) => i !== j && v1 !== v2 && a1 < b2 && a2 < b1));
        if (overlap || texts.some((v) => spans.some(([, , x]) => x === v) && keysOf(v).length > 1)) { ambiguous.push(p); return null; }
        let out = '';
        let at = 0;
        for (const [a1, b1, v] of spans.sort((x, y) => x[0] - y[0])) { out += `${p.slice(at, a1)}{${keysOf(v)[0]}}`; at = b1; }
        out += p.slice(at);
        if (/\d/.test(out.replace(/\{\w+\}/g, ''))) { note(p); return null; }
        return out;
      }
    }
    if (partWild(p, '{ref}') !== p) { const w = unspaced(pathDecode(p)) || writtenOtherwise(p); if (w) return w; note(p); return null; }
    return p;
  };
  // The last check, on any pattern given: no value of the case's left in it as it is written (a choice's aside).
  const left = (pattern) => { const rest = squashed(pathDecode(pattern.slice(u.origin.length).replace(/\{\w+(\|[^{}]*)?\}/g, (m, f) => `/${(f || '').split('|').map((x) => x.split(':')[1] || '').join('/')}/`))); return all.filter(([k, v]) => !['choice', 'boolean'].includes(fields?.[k]?.type) && squashed(v).length >= 3 && rest.includes(squashed(v))).map(([k]) => k); };
  // With the case reference among the values, an id-like part that isn't it is {*}, for the caseworker to open the
  // page themselves, rather than {ref} (which would ask for the reference and open no page).
  const ref = all.find(([k]) => k === 'ref')?.[1];
  const fallback = ref ? yourselfPattern(u, ref) : head;
  const failed = () => { const base = ambiguous.length ? head : fallback; const inHead = left(base); return { urlPattern: inHead.length ? '' : base, unknown, ambiguous: [...new Set(ambiguous)], padded: [...padded], held: inHead }; };
  // A value with slashes that is whole folders of the path: those folders are one part, {key|path}.
  const raw = u.pathname.split('/');
  const folders = [];
  for (let i = 0; i < raw.length; i++) {
    const hit = !raw[i] ? null : slashed.map(([k, v]) => [k, v.split('/')]).find(([, vs]) => vs.every((x, j) => pathDecode(raw[i + j] ?? '') === x && raw[i + j] === encodeURIComponent(x)));
    const same = hit && slashed.filter(([, v]) => v === hit[1].join('/')).map(([k]) => k);
    if (same && new Set(same).size > 1) { ambiguous.push(raw[i]); return failed(); }
    if (hit) { folders.push(`{${hit[0]}|path}`); i += hit[1].length - 1; } else folders.push(raw[i]);
  }
  const parts = folders.map((p) => (/^\{\w+\|path\}$/.test(p) ? p : one(p)));
  if (parts.includes(null) || ambiguous.length) return failed();
  // The query: only the parameters that are a value, as the value's {key}; any other (a page number, a session) left
  // out. An id no value fills, or a name twice: the pattern made without values.
  const params = [...u.searchParams.entries()];
  if (new Set(params.map(([n]) => n)).size !== params.length) { unknown.push(u.search); return failed(); }
  const query = [];
  for (const [n, v] of params) {
    const k = exact(queryDecode(v), v);
    const w = k ? null : unspaced(queryDecode(v)) || (/^\d{3,}$/.test(queryDecode(v)) && digitsOnly(queryDecode(v)));
    if (k || w) query.push(`${encodeURIComponent(n)}=${k || w}`);
    else if (idValue(queryDecode(v))) note(v);
  }
  if (unknown.length || ambiguous.length) return failed();
  // A route after #: its path parts each a {key} or a plain lower-case word, its own query only {key}s, and at least
  // one {key}; else no route, as without values.
  let hash = '';
  if (ROUTE.test(u.hash)) {
    const raw = u.hash.slice(1);
    const q = raw.indexOf('?');
    const route = (q < 0 ? raw : raw.slice(0, q)).split('/');
    let keyed = false;
    let ok = true;
    const out = route.map((b, i) => {
      if (!b || (i === 0 && b === '!')) return b;
      const k = exact(queryDecode(b), b);
      if (k) { keyed = true; return k; }
      if (!/^[a-z]+$/.test(b)) { ok = false; if (idValue(queryDecode(b))) note(b); }
      return b;
    });
    const hq = q < 0 ? [] : [...new URLSearchParams(raw.slice(q + 1)).entries()];
    const kept = [];
    for (const [n, v] of hq) { const k = exact(v, v); if (k) { keyed = true; kept.push(`${encodeURIComponent(n)}=${k}`); } else if (idValue(v)) note(v); }
    if (keyed && ok && !ambiguous.length) hash = `#${out.join('/')}${kept.length ? `?${kept.join('&')}` : ''}`;
  }
  const urlPattern = `${u.origin}${parts.join('/')}${query.length ? `?${query.join('&')}` : ''}${hash}`;
  // A value left in it: the pattern made without values, or none (failed()).
  if (left(urlPattern).length) { unknown.push('(a value)'); return failed(); }
  return { urlPattern, unknown, ambiguous: [], padded: [...padded], held: [] };
}

// The link pattern made without values: each identifier-like path part {ref}, the query and any hash left out.
const plainPattern = (u) => `${u.origin}${u.pathname.split('/').map((p) => partWild(p, '{ref}')).join('/')}`;
// The same with the case reference known (ref): a part that is it, as a link writes it, {ref}; any other
// identifier-like part {*}, a part no value fills, which the caseworker opens themselves.
const yourselfPattern = (u, ref) => `${u.origin}${u.pathname.split('/').map((p) => { const w = partWild(p, '{ref}'); return w !== p && w.replaceAll('{ref}', encodeURIComponent(ref)) === p ? w : partWild(p, '{*}'); }).join('/')}`;

// A match pattern and an anonymised link pattern from a page address: identifier-like path parts become wildcards.
// With values, a part that is one of them is its {key} in the link pattern (addressPattern()).
export function suggestPatterns(url, values = null, fields = {}) {
  const u = new URL(url);
  const parts = u.pathname.split('/');
  const match = `${u.origin}${parts.map((p) => partWild(p, '*')).join('/')}${u.search ? '*' : ''}`;
  const pattern = values ? addressPattern(url, values, fields).urlPattern : plainPattern(u);
  return { match: match.endsWith('*') ? match : `${match}*`, urlPattern: pattern };
}

const named = (pattern) => templateNames(pattern).filter((k) => k !== 'ref').length;
const templateNames = (pattern) => [...String(pattern || '').matchAll(/\{([A-Za-z]\w*)(?:\|[^{}|]*)*\}/g)].map((m) => m[1]);
/**
 * A new page draft's link pattern again, from the address it is tested on and the values known now: changed only
 * when the draft is this computer's own (no base), the address is one its template matches, its pattern is still the
 * one made without values (never changed by hand or before), and more of the address is the flow's values than
 * before. true when it changed. A published template's address is its library's.
 */
export function readdress(d, url, known, fields = {}) {
  if (d.base || d.kind !== 'extract' || !url) return false;
  if (!globalThis.PowerLoaderExtract?.matchUrl(d.profile.match, url)) return false;
  const was = d.profile.urlPattern;
  if (was !== suggestPatterns(url).urlPattern && !(known?.ref && was === yourselfPattern(new URL(url), String(known.ref)))) return false;
  const next = suggestPatterns(url, known, fields).urlPattern;
  if (!next || next === d.profile.urlPattern || named(next) <= named(d.profile.urlPattern)) return false;
  d.profile.urlPattern = next;
  settleSchema(d.profile);
  return true;
}

/**
 * What a page's link pattern means for a case: { vars: [key], ref: bool, same: bool, yourself: bool } (same: no {name}
 * at all; yourself: a part no value fills, {*}, so the caseworker opens it).
 */
export function addressNeeds(pattern) {
  const names = templateNames(pattern);
  const yourself = /\{\*\}/.test(String(pattern || ''));
  return { vars: [...new Set(names.filter((k) => k !== 'ref'))], ref: names.includes('ref'), same: !!pattern && !names.length && !yourself, yourself };
}

export function newPageDraft({ url, title, from = 'you', targets = null, known = null, fields = {} }) {
  const host = new URL(url).hostname.split('.')[0];
  const name = String(title || 'New page').split(/ [–|-] /)[0].trim().slice(0, 60) || 'New page';
  const { match, urlPattern } = suggestPatterns(url, known, fields);
  return {
    id: randomDraftId(), kind: 'extract', base: null, from, created: now(), updated: now(), use: false, tested: null, second: null, exported: null, conflict: null,
    ...(targets ? { targets: [...targets] } : {}),
    profile: settleSchema({ schema: SCHEMA, id: `${host}/${slug(name)}`, kind: 'extract', name, version: 'v1', match: [match], ...(urlPattern ? { urlPattern } : {}), fields: {} }),
  };
}

// A page title often holds a value from the page ("Client NC-1042: Maria Kowalska"), which must never be in a
// profile. Rename a new draft when its name does: after its target forms, or plainly "New page".
export function nameWithout(d, values, lib) {
  if (!literalLeaks({ name: d.profile.name }, values).length) return false;
  const host = d.profile.id.split('/')[0];
  const names = (d.targets || []).map((id) => lib?.forms?.[id]?.short || id);
  d.profile.name = names.length ? `Page for ${names.join(', ')}` : 'New page';
  d.profile.id = `${host}/${slug(d.profile.name)}`;
  return true;
}

/**
 * A /1 template as /2 (lib/convert-profile.js), for a draft about to be edited: { profile } or, when the converter
 * reports something it can't convert faithfully, { error } with its first reason. A /2 template is returned as it is.
 */
export function upgradeProfile(profile) {
  if (isV2(profile)) return { profile };
  const { profile: out, report } = convertProfile({ ...profile, schema: SCHEMA_1 });
  if (report.length) return { error: `This template is in the old format, and part of it can’t be converted: ${report[0].problem}` };
  return { profile: out };
}

/** Upgrade a draft in place before an edit: its picks are made again from the converted fields. Throws { error }. */
export function upgrade(d) {
  if (isV2(d.profile)) return d;
  const r = upgradeProfile(d.profile);
  if (r.error) throw new Error(r.error);
  d.profile = r.profile;
  delete d.picks;
  return d;
}

// "Make a new version": a copy of the published profile with the next version, remembering its base. An old
// template is converted to /2 when it can be, and kept as it is otherwise (it still reads; editing it says why not).
export function draftFromProfile(published, commit) {
  const { path, draft, ...was } = structuredClone(published); // eslint-disable-line no-unused-vars
  delete was.exported;
  const up = upgradeProfile(was);
  const profile = up.profile || { ...was, schema: was.schema || SCHEMA_1 };
  return {
    id: randomDraftId(), kind: profile.kind === 'fill' ? 'fill' : 'extract', from: 'you', created: now(), updated: now(),
    use: false, tested: null, second: null, exported: null, conflict: null,
    base: { id: profile.id, version: profile.version, commit },
    profile: { ...profile, version: nextVersion(profile.version) },
  };
}

export function newFillDraft(form, { url, from = 'you' } = {}) {
  const { match, urlPattern } = url ? suggestPatterns(url) : { match: form.url ? `${form.url}*` : '', urlPattern: form.url || '' };
  return {
    id: randomDraftId(), kind: 'fill', base: null, from, created: now(), updated: now(), use: false, tested: null, second: null, exported: null, conflict: null,
    profile: { schema: SCHEMA, id: `fill/${form.id}`, kind: 'fill', name: form.name, version: 'v1', form: { id: form.id, version: form.version }, match: [match], ...(urlPattern ? { urlPattern } : {}), fields: {} },
  };
}

// Any edit sets the draft back to "Not tested" and out of use. An old (/1) draft is converted first.
export function editDraft(d, change) {
  upgrade(d);
  change(d.profile);
  settleSchema(d.profile);
  Object.assign(d, { updated: now(), tested: null, second: null, use: false });
  return d;
}

// ------------------------------------------------------------------ picks: what the editor shows
// An extraction draft's simple fields are picks: { key, selector, part, filter?, by?, score?, check? }. part
// narrows an element that holds several words with the DSL's regex filter (there is no "part" filter in the
// engine); filter is one the field's type needs (date, oneline). by/score/check say how a pick was matched
// (label, type, model, derived, you) and whether the caseworker should check it. Row lists and other
// structures from a base profile stay as they are; picking can't author them yet.
// A fill draft's picks are { box, key, by?, check?, part?, round?, map?, page? }: form box (a locator, as describeForm
// names it) → case field, and the template's own rule for the value (lib/fill.js ruleValue()) and the box's page.
// A pick of a list's value (lib/lists.js) is a box in every row of a table: { box: "row.…", key, list: the rows'
// locator, each: the item }, kept in the template's `lists`, one a table (lib/fill.js fills it a row for each item).
// Selectors and boxes are /2 locators (SCHEMA); only a /1 draft not yet edited has the old DSL's.

// A fill pick's or item's own rule for its value and its page (powerloader-profile/3), as it has them.
export const FILL_ITEM_KEYS = ['part', 'round', 'map', 'pattern', 'page'];
export const ruleOf = (x) => Object.fromEntries(FILL_ITEM_KEYS.filter((k) => x?.[k] !== undefined).map((k) => [k, structuredClone(x[k])]));

export const PARTS = { all: 'Whole text', first: 'First word', last: 'Last word', postcode: 'The postcode' };
const FILTERS = new Set(['date', 'oneline', 'trim', 'number']);

export function partFilter(part) {
  if (!part || part === 'all') return '';
  if (part === 'first') return ' | regex:^(\\S+)';
  if (part === 'last') return ' | regex:(\\S+)$';
  if (part === 'postcode') return ' | regex:([A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2})';
  const n = Number(part);
  return Number.isInteger(n) && n > 1 ? ` | regex:^(?:\\S+\\s+){${n - 1}}(\\S+)` : '';
}

export function picksOf(d) {
  if (d.picks) return d.picks;
  const fields = d.profile.fields || {};
  if (d.kind === 'fill') {
    const items = Array.isArray(fields) ? fields.filter((f) => f && typeof f === 'object') : Object.entries(fields).map(([target, value]) => ({ target, value }));
    const lists = Array.isArray(d.profile.lists) ? d.profile.lists.filter((l) => l && typeof l.rows === 'string' && Array.isArray(l.fields)) : [];
    return [...items.map((f) => ({ box: f.target, key: String(f.value).replace(/^CaseData\./, ''), ...ruleOf(f) })),
      ...lists.flatMap((l) => l.fields.filter((f) => f && typeof f === 'object').map((f) => ({ box: f.target, key: String(f.value).replace(/^(CaseData)?\./, ''), list: l.rows, each: String(l.source || '').replace(/^CaseData\./, ''), ...ruleOf(f) })))];
  }
  return Object.entries(fields).filter(([, spec]) => typeof spec === 'string').map(([key, selector]) => ({ key, selector, part: 'all' }));
}

function rebuild(d) {
  const picks = picksOf(d);
  if (d.kind === 'fill') {
    const mapped = picks.filter((p) => p.key && !p.list);
    d.profile.fields = isV2(d.profile) ? mapped.map((p) => ({ target: p.box, value: `CaseData.${p.key}`, ...ruleOf(p) })) : Object.fromEntries(mapped.map((p) => [p.box, `CaseData.${p.key}`]));
    // A list's boxes, a table each: the rows' locator, and each row's boxes.
    const lists = [];
    for (const p of picks.filter((x) => x.key && x.list && isV2(d.profile))) {
      let l = lists.find((x) => x.rows === p.list && x.source === `CaseData.${p.each}`);
      if (!l) lists.push((l = { source: `CaseData.${p.each}`, rows: p.list, fields: [] }));
      l.fields.push({ target: p.box, value: `.${p.key}`, ...ruleOf(p) });
    }
    if (lists.length) d.profile.lists = lists;
    else delete d.profile.lists;
    return;
  }
  const kept = Object.fromEntries(Object.entries(d.profile.fields || {}).filter(([, spec]) => typeof spec !== 'string'));
  const spec = (p) => `${p.selector}${partFilter(p.part)}${FILTERS.has(p.filter) ? ` | ${p.filter}` : ''}`;
  d.profile.fields = { ...Object.fromEntries(picks.filter((p) => p.key).map((p) => [p.key, spec(p)])), ...kept };
}

// Change the picks; the profile is rebuilt and the draft goes back to "Not tested".
export function editPicks(d, change) {
  upgrade(d);
  const picks = structuredClone(picksOf(d));
  change(picks);
  d.picks = picks;
  return editDraft(d, () => rebuild(d));
}

export function togglePick(d, selector, key = '') {
  return editPicks(d, (picks) => {
    const i = picks.findIndex((p) => p.selector === selector);
    if (i >= 0) picks.splice(i, 1);
    else picks.push({ key: picks.some((p) => p.key === key) ? '' : key, selector, part: 'all' });
  });
}

// ------------------------------------------------------------------ rows picks
// A rows pick reads every item of a list as a row: a list spec [rows, { field: item }] under a group key, which
// clipFromExtract() turns into records (group-1, group-2, …) for the tools. The JSON tree view makes them
// (Every payment); HTML can use them later. They live in the profile's fields beside the picks, which
// rebuild() keeps as they are.

/** The rows picks of an extraction draft: [{ group, rows, items: { field: selector } }]. */
export function rowPicksOf(d) {
  return Object.entries(d.profile.fields || {}).filter(([, spec]) => Array.isArray(spec) && typeof spec[0] === 'string' && (spec.length === 1 || (spec[1] && typeof spec[1] === 'object' && !Array.isArray(spec[1]))))
    .map(([group, spec]) => ({ group, rows: spec[0], items: Object.fromEntries(Object.entries(spec[1] || {}).filter(([k, v]) => !k.startsWith('@') && !k.startsWith('$') && typeof v === 'string')) }));
}

const GROUP = /^[A-Za-z][A-Za-z0-9]{0,39}$/;

/**
 * Add a field to the rows read from rows (a list's items), as group: one more item field, or a new list. A
 * group that is already a single-value pick's key, or a list of other rows, gets a name of its own. Returns
 * the group used. The draft goes back to "Not tested".
 */
export function addRowField(d, { group, rows, field, item }) {
  upgrade(d);
  if (!GROUP.test(field)) throw new Error('A row’s field name is letters and digits, starting with a letter');
  let g = GROUP.test(group) ? group : 'rows';
  const taken = (k) => picksOf(d).some((p) => p.key === k) || (d.profile.fields?.[k] !== undefined && !(Array.isArray(d.profile.fields[k]) && d.profile.fields[k][0] === rows));
  for (let n = 2; taken(g); n++) g = `${GROUP.test(group) ? group : 'rows'}${n}`;
  editDraft(d, (p) => {
    p.fields = p.fields || {};
    const cur = Array.isArray(p.fields[g]) && p.fields[g][0] === rows ? p.fields[g] : [rows, {}];
    cur[1] = { ...(cur[1] || {}), [field]: item };
    p.fields[g] = cur;
  });
  return g;
}

/** Remove one item field from a rows pick; the list goes when its last field does. */
export function removeRowField(d, group, field) {
  editDraft(d, (p) => {
    const spec = p.fields?.[group];
    if (!Array.isArray(spec)) return;
    const items = { ...(spec[1] || {}) };
    delete items[field];
    if (Object.keys(items).some((k) => !k.startsWith('@'))) p.fields[group] = [spec[0], items];
    else delete p.fields[group];
  });
}

// The case field a page label most likely means, by the library's field labels.
export function guessKey(lib, label) {
  const want = String(label || '').toLowerCase().replace(/[:*]+$/, '').trim();
  if (!want) return '';
  const hit = Object.entries(lib?.fields || {}).find(([k, f]) => !f.manual && (f.label.toLowerCase() === want || k.toLowerCase() === want.replace(/\s+/g, '')));
  return hit ? hit[0] : '';
}

/** Test a fill draft by a dry run: every mapped box must be exactly one control on the form page. */
// A form of more than one page (Continue shows the next at another address): a box on another page of it isn't on
// this one. It passes, marked elsewhere, only when a test of this same template found it on another page of the form
// (passed, from passedFor(): elsewhereBoxes() says which), and this page has boxes of the form: a page with none of
// them isn't the form. A test on a second record of a draft already tested (recordTest()'s second) never gives that
// credit: there, every box must be on the page.
/** What a test probes for a pick: its box, or a list's box in the form's first row. */
export const probeTarget = (p) => (p.list ? `${p.list}.first()${String(p.box).replace(/^(row|item)(?=\.)/, '')}` : p.box);

export function judgeFillTest(d, probes, { url, lib, at = now(), passed = {} }) {
  const fields = {};
  const picks = picksOf(d).filter((x) => x.key);
  probes = Object.fromEntries(picks.map((p) => [p.box, probes[probeTarget(p)]]).filter(([, v]) => v));
  const here = picks.filter((p) => (probes[p.box]?.count || 0) > 0).map((p) => p.box);
  const secondRecord = testedNow(d) && d.tested.url !== url;
  const away = here.length && !secondRecord ? elsewhereBoxes(d, passed, url, here) : new Set();
  for (const p of picks) {
    const pr = probes[p.box] || { count: 0 };
    if (!pr.count && away.has(p.box) && lib?.fields[p.key]) { fields[p.box] = { count: 0, ok: true, error: null, elsewhere: true }; continue; }
    const ok = pr.count === 1 && !!lib?.fields[p.key];
    fields[p.box] = { count: pr.count, ok, error: ok ? null : !lib?.fields[p.key] ? 'Choose a case field' : pr.count ? `Matches ${pr.count} elements, not one` : 'No such box on this page' };
  }
  const ok = Object.keys(fields).length > 0 && Object.values(fields).every((f) => f.ok);
  return { at, url, ok, fields, leaks: [], snapshot: canonical(d.profile) };
}

// ---- a form of more than one page at one address (powerloader-profile/3 `pages`): each page is told by a locator
// that finds what only it shows, its heading. Its tests are kept by the address and the page (testAddress()), so a
// box found on one page of the form passes on another as found elsewhere, as for pages at different addresses.
export const MAX_FORM_PAGES = 10;
/** The locator for a form page's heading. */
export const pageMarker = (heading) => `page.getByRole('heading', { name: ${globalThis.PowerLoaderLocators.str(String(heading))}, exact: true })`;
/** The probe keys for a template's page markers, { key: locator }, to probe beside its boxes. */
export const pageProbes = (d) => Object.fromEntries((Array.isArray(d?.profile?.pages) ? d.profile.pages : []).map((m, i) => [`$page${i + 1}`, m]));
/** The page of the form open (1, 2…) by the probes of pageProbes(): the one page whose marker is found, else 0. */
export function formPageOf(d, probes) {
  const found = Object.keys(pageProbes(d)).filter((k) => (probes?.[k]?.count || 0) > 0);
  return found.length === 1 ? Number(found[0].slice(5)) : 0;
}
/** The address a test is kept by: the page's, and the form's page when it has more than one at one address. */
export const testAddress = (url, n) => (n ? `${String(url).split('#')[0]}#page-${n}` : url);

// Does the template's match take this address? (As lib/extract.js matchUrl(): * is anything.)
export function templateMatches(d, url) {
  const list = [].concat(d?.profile?.match || []).filter((m) => typeof m === 'string' && m);
  const u = String(url || '').split('#')[0];
  return !!u && list.some((m) => new RegExp(`^${m.split('*').map(reEsc).join('.*')}$`).test(u));
}

// The boxes found (passed: { url: [boxes] }) on another page of this form, from here (url, and here: the boxes of
// the template on this page now). Another page of the form is another address the template's match takes, where
// none of this page's boxes was found: an address that shares one is this page again, or another record of it.
export function elsewhereBoxes(d, passed, url, here) {
  const mine = new Set(here);
  const out = new Set();
  for (const [u, boxes] of Object.entries(passed || {})) {
    if (u === url || !templateMatches(d, u) || boxes.some((b) => mine.has(b))) continue;
    for (const b of boxes) out.add(b);
  }
  return out;
}

// The boxes a fill draft's tests found on the page (exactly once), by the address they were found at, for its
// template as it is now: memory is kept by the caller, one per draft, and starts again whenever the template
// changes. A box said to be elsewhere is never noted, so it never counts for the next test.
export function notePassed(memory, d, test) {
  const snap = canonical(d.profile);
  if (memory.snapshot !== snap) { memory.snapshot = snap; memory.pages = {}; }
  if (test.snapshot === snap) memory.pages[test.url] = Object.entries(test.fields).filter(([, f]) => f.ok && f.count === 1 && !f.elsewhere).map(([box]) => box);
  return memory;
}
// The memory once the template has changed by keeping these boxes as they were (lib/flows.js applyFormAnswer()'s
// kept: boxes found on another page of the form, made from that page): their finds carry over to the template now,
// and nothing else does.
export function carryPassed(passed, d, boxes) {
  const keep = new Set(boxes);
  const pages = Object.fromEntries(Object.entries(passed || {}).map(([u, bs]) => [u, bs.filter((b) => keep.has(b))]).filter(([, bs]) => bs.length));
  return { snapshot: canonical(d.profile), pages };
}
// { url: [boxes] } from notePassed()'s memory, for the draft's template now ({} once it has changed).
export const passedFor = (memory, d) => (memory && memory.snapshot === canonical(d.profile) ? Object.fromEntries(Object.entries(memory.pages || {}).map(([u, bs]) => [u, [...bs]])) : {});

export const testedNow = (d) => !!(d.tested?.ok && d.tested.snapshot === canonical(d.profile));
export const canUse = testedNow;

export function setUse(d, on) {
  if (on && !canUse(d)) throw new Error('Test the draft on a page first. Only a passing draft is used.');
  d.use = !!on;
}

/**
 * Judge a test of an extraction draft on a page. probes: { key: { count, value, rows? } } from the real
 * engine. Every field must match exactly one element (or at least one row for a row list) and read a
 * value that passes the field's validator. No value read on the page may appear in the profile.
 */
// What on the page may be why a value isn't read (lib/agent.js pageHints()), as the person reads it.
export const HINTS = {
  busy: 'the page was still loading',
  tabs: 'it may be on a tab that isn’t open: test with that tab open, or, if the other values are on the tab open now, clip that tab as a page of its own',
  closed: 'it may be in a part that is closed (such as Show more): open it, then test again',
  pages: 'the list goes on over other pages, and only the page open is read',
  frame: 'part of the page is another site’s page shown inside it, which can’t be read',
  filtered: 'part of the page is another page shown inside it, which isn’t read while the privacy filter is on',
};
const why = (p) => (p.why || []).filter((k) => HINTS[k]).map((k) => HINTS[k]).join('; ');
const withWhy = (error, p) => (why(p) ? `${error}: ${why(p)}` : error);

// pageValues: the values on the page that must never be in the template (a JSON response's values and data-like
// keys; an HTML page's texts), whatever they look like. pageWords: the page's headings and labels, the words a
// template finds values by (lib/core.js leakInputsFrom()): a page text that is the whole of one isn't counted (E3
// F16: the heading "Claim"), unless it is in labelled: the values beside a label and what was redacted, always data.
export function judgeTest(d, probes, { url, lib, pageValues = [], pageWords = [], labelled = [], inLabels = null, at = now() }) {
  const fields = {};
  for (const [key, found] of Object.entries(probes)) {
    // A value only some cases have is never taken from inside a component or a frame: there it may be another's.
    const p = found.from && lib?.fields[key]?.sometimes ? { count: 0, value: null, why: found.why } : found;
    let ok = true;
    let error = null;
    if (p.error) { ok = false; error = p.error; }
    else if (p.rows) {
      ok = p.count > 0 && !p.partial;
      if (!p.count) error = withWhy('Finds no rows', p);
      else if (p.partial) error = `Finds ${p.count} of the list’s ${p.partial} rows: the page draws only those in view, so the rest would be missed`;
    }
    else if (p.count !== 1) { ok = false; error = p.count ? `Matches ${p.count} elements, not one` : withWhy('Matches nothing on this page', p); }
    // A number the page writes in two parts reads as another number: never passed (lib/locators.js splitDigits()).
    else if (p.split) { ok = false; error = 'The page writes this number in two parts (pounds and pence apart, say), so it reads wrong: read each part and join them'; }
    // A value only some cases have: found where it would be, with nothing there or something else ("None
    // requested"), is this case not having it. Still one element: a template that finds nothing fails.
    else if (lib?.fields[key]?.sometimes && !validateValue(lib.fields[key], p.value).ok) { fields[key] = { count: p.count, ok: true, error: null, absent: true }; continue; }
    else if (p.value == null || p.value === '') { ok = false; error = withWhy('Reads nothing', p); }
    else if (lib?.fields[key]) {
      const check = validateValue(lib.fields[key], p.value);
      if (!check.ok) { ok = false; error = check.error; }
    } else if (key !== '@type') { ok = false; error = 'Choose a case field'; }
    // No page values are stored: drafts outlive the case.
    fields[key] = { count: p.count, ok, error, ...(p.from ? { from: p.from } : {}), ...(!ok && p.why?.length ? { why: p.why.filter((k) => HINTS[k]) } : {}) };
  }
  const norm = (v) => String(v).replace(/\s+/g, ' ').trim().toLowerCase();
  const labels = new Set(pageWords.map(norm));
  const isData = new Set(labelled.map(norm));
  // Only a page text that is the whole of one of its headings or labels, never words inside one.
  const ofLabel = (v) => { const n = norm(v); return !!n && !isData.has(n) && labels.has(n); };
  const values = [...pageValues.filter((v) => !ofLabel(v)), ...labelled, ...Object.values(probes).flatMap((p) => (p.rows ? p.sample || [] : [p.value]))].filter((v) => v != null).map(String);
  // A table cell's words inside a longer label of the page (inLabels, lib/core.js leakInputsFrom()) are the label's:
  // looked for with each such label taken out.
  const inside = new Set((inLabels?.values || []).map(norm));
  const around = (inLabels?.labels || []).filter((l) => [...inside].some((v) => norm(l).length > v.length && norm(l).includes(v)));
  const body = JSON.stringify(exportBody({ profile: d.profile }));
  const without = around.length ? leaksOut(body, around) : body;
  // Reported as a count only, for the same reason.
  const leaked = [...leaksIn(body, values.filter((v) => !inside.has(norm(v)))), ...leaksIn(without, values.filter((v) => inside.has(norm(v))))];
  const leaks = leaked.length ? [`${leaked.length} value${leaked.length === 1 ? '' : 's'} from this page`] : [];
  const ok = Object.keys(fields).length > 0 && Object.values(fields).every((f) => f.ok) && !leaks.length;
  return { at, url, ok, fields, leaks, snapshot: canonical(d.profile) };
}

export function recordTest(d, test) {
  if (d.tested?.ok && d.tested.url !== test.url && d.tested.snapshot === test.snapshot) d.second = test;
  else {
    // A test as fetched (fetch steps) stands while the profile is the one it tested.
    const fetched = d.tested?.fetched && d.tested.snapshot === test.snapshot ? d.tested.fetched : null;
    d.tested = fetched ? { ...test, fetched } : test;
    d.second = null;
  }
  if (!testedNow(d)) d.use = false;
  return d;
}

// Values longer than three characters found anywhere in the profile (selectors, match, link pattern, name),
// as whole tokens with their own capitalisation: "Kowalska" in td:contains("Kowalska") is found, while the
// value "Phone" doesn't match the selector #c-phone.
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function literalLeaks(profile, values) {
  return leaksIn(JSON.stringify(exportBody({ profile })), values);
}


// A text with each of these labels, where it is whole (as written, in JSON), taken out.
function leaksOut(text, labels) {
  const all = [...labels].sort((a, b) => b.length - a.length).map((l) => reEsc(JSON.stringify(l).slice(1, -1)));
  return text.replace(new RegExp(`(?<![A-Za-z0-9])(?:${all.join('|')})(?![A-Za-z0-9])`, 'g'), ' ');
}

/** The values (longer than 3 characters) that appear in a text as whole words, each once. */
export function leaksIn(text, values) {
  const found = new Set();
  for (const v of values) {
    const s = String(v).trim();
    if (s.length <= 3 || found.has(s)) continue;
    const inJson = JSON.stringify(s).slice(1, -1);
    if (new RegExp(`(?<![A-Za-z0-9])${reEsc(inJson)}(?![A-Za-z0-9])`).test(text)) found.add(s);
  }
  return [...found];
}

// Fields as [key, spec] for extraction drafts, or [box, CaseData path] for fill drafts.
const fieldMap = (p) => (Array.isArray(p?.fields) ? Object.fromEntries(p.fields.filter((f) => f && typeof f === 'object').map((f) => [f.target, f.value])) : p?.fields || {});
const rowSpec = (spec) => (Array.isArray(spec) ? spec : null);

/** Compare a draft with its base: fields added, removed or remapped, and metadata changes. */
export function diffDraft(d, base) {
  if (!base) return null;
  // A draft converted from an old (/1) base is compared with the base converted the same way, so only real changes show.
  if (isV2(d.profile) && !isV2(base)) base = upgradeProfile(base).profile || base;
  const now_ = fieldMap(d.profile);
  const was = fieldMap(base);
  const isFill = d.kind === 'fill';
  // Extraction fields are keyed by case field; fill fields by form box. "Remapped" keeps the other side.
  const added = Object.keys(now_).filter((k) => !(k in was));
  const removed = Object.keys(was).filter((k) => !(k in now_));
  const remapped = Object.keys(now_).filter((k) => k in was && canonical(now_[k]) !== canonical(was[k]))
    .map((k) => ({ key: k, from: was[k], to: now_[k], rows: !isFill && !!(rowSpec(now_[k]) || rowSpec(was[k])) }));
  const meta = [];
  for (const k of ['name', 'format', 'match', 'urlPattern', 'when', 'expect']) {
    if (canonical(d.profile[k] ?? null) !== canonical(base[k] ?? null)) meta.push({ what: k, from: base[k] ?? null, to: d.profile[k] ?? null });
  }
  return { added, removed, remapped, meta, same: !added.length && !removed.length && !remapped.length && !meta.length };
}

// patterns: the flow's named patterns; the template takes its own copy of those it uses (powerloader-profile/4).
export function exportBody(d, patterns = {}) {
  const p = structuredClone(d.profile);
  const used = patternsUsed(p).filter((n) => Object.hasOwn(patterns || {}, n));
  if (used.length) p.patterns = Object.fromEntries(used.map((n) => [n, structuredClone(patterns[n])]));
  else delete p.patterns;
  settleSchema(p);
  const body = {
    schema: p.schema || SCHEMA_1, id: p.id, kind: d.kind === 'fill' ? 'fill' : 'extract', name: p.name, version: p.version,
    ...(d.base ? { basedOn: { version: d.base.version, commit: d.base.commit } } : {}),
    ...(p.form ? { form: p.form } : {}),
    // Only a format other than the default is written, so an HTML profile's file is as it always was.
    ...(p.format && p.format !== 'html' ? { format: p.format } : {}),
    match: p.match, urlPattern: p.urlPattern,
    ...(p.when ? { when: p.when } : {}),
    ...(Array.isArray(p.expect) && p.expect.length ? { expect: p.expect } : {}),
    ...(p.fetchOnly ? { fetchOnly: true } : {}),
    // How to open a closed part of the page (class names only): part of the template, so it travels with it.
    ...(Array.isArray(p.reveal) && p.reveal.length && d.kind !== 'fill' ? { reveal: p.reveal } : {}),
    // A form of more than one page at one address: what tells its pages apart (/3).
    ...(Array.isArray(p.pages) && p.pages.length && d.kind === 'fill' ? { pages: p.pages } : {}),
    ...(p.patterns ? { patterns: p.patterns } : {}),
    fields: p.fields,
  };
  return body;
}

/** The named patterns a template uses: in its address ({key|re:name}) and its fill items (pattern). */
export function patternsUsed(profile) {
  const out = new Set();
  for (const m of String(profile?.urlPattern || '').matchAll(/\{[A-Za-z][A-Za-z0-9_]*((?:\|[^{}|]*)*)\}/g)) for (const f of m[1].split('|').slice(1)) { const x = /^\s*re\s*:(.*)$/.exec(f); if (x) out.add(x[1].trim()); }
  if (profile?.kind === 'fill' || Array.isArray(profile?.fields)) {
    const items = [...(Array.isArray(profile.fields) ? profile.fields : []), ...(Array.isArray(profile.lists) ? profile.lists.flatMap((l) => (Array.isArray(l?.fields) ? l.fields : [])) : [])];
    for (const f of items) if (f && typeof f.pattern === 'string') out.add(f.pattern);
  }
  return [...out];
}

export const exportFileName = (d) => `${d.profile.id.replace(/\//g, '--')}.${d.profile.version}.json`;
export const repoPath = (d) => (d.kind === 'fill' ? `profiles/fill/${d.profile.id.replace(/^fill\//, '')}.json` : `profiles/pages/${d.profile.id}.json`);

/**
 * Checks before export: at least one field, the engine's own validator plus library rules, a passing test
 * of exactly this content, and no case or page value anywhere in the file.
 */
export function exportChecks(d, { lib, values = [] }) {
  const body = exportBody(d, lib?.patterns || {});
  const n = Object.keys(body.fields || {}).filter((k) => !k.startsWith('@')).length;
  const errors = validateLibraryProfile(body, { approvedHosts: lib?.approvedHosts || [], fields: lib?.fields || {} });
  const leaks = [...literalLeaks(d.profile, values), ...(testedNow(d) ? d.tested.leaks : [])];
  const checks = [
    { ok: n > 0, text: n ? `${n} field${n === 1 ? '' : 's'} mapped` : 'No fields mapped' },
    { ok: !errors.length, text: errors.length ? `Fails validation: ${errors[0]}` : 'Passes the extraction engine’s validator and the library rules' },
    { ok: testedNow(d), text: testedNow(d) ? `Passed its test at ${new Date(d.tested.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}${d.second?.ok ? ', and on a second record' : ''}` : d.tested ? 'Changed since its last test, or the test failed' : 'Not tested yet' },
    { ok: !leaks.length, text: leaks.length ? `Contains values from pages or the case: ${leaks.slice(0, 3).join(', ')}` : 'No page or case values anywhere in the file' },
  ];
  return checks;
}

// Host check for a draft's match and link pattern against the library's approved systems.
export const draftHostsApproved = (d, lib) => profileHostsApproved(d.profile, lib?.approvedHosts || []);
