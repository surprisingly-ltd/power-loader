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
export const isV2 = (profile) => profile?.schema === SCHEMA;
const nextVersion = (v) => `v${Number(String(v || 'v0').slice(1)) + 1}`;
const now = () => new Date().toISOString();
export const randomDraftId = () => `d-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
// A path part that names one record: it has a digit, or is a long opaque id (a web email's message ids, which may
// have none), as pathShape() in lib/ai/snapshot.js reads it.
const idLike = (seg) => (/\d/.test(seg) || seg.length > 24) && /^[\w.~%=-]+$/.test(seg);

// A match pattern and an anonymised link pattern from a page address: identifier-like path parts become wildcards.
export function suggestPatterns(url) {
  const u = new URL(url);
  const parts = u.pathname.split('/');
  // A file name keeps its words: rent-account-1042.html → rent-account-*.html, so it doesn't match every page
  // in the folder (a form among them). Any other identifier-like part is a wildcard as a whole.
  const file = (p, wild) => { const dot = p.lastIndexOf('.'); const stem = p.slice(0, dot); return /[A-Za-z]{2}/.test(stem) ? `${stem.replace(/\d+/g, wild)}${p.slice(dot)}` : `${wild}${p.slice(dot)}`; };
  const part = (p, wild) => (!idLike(p) ? p : p.includes('.') ? file(p, wild) : wild);
  const match = `${u.origin}${parts.map((p) => part(p, '*')).join('/')}${u.search ? '*' : ''}`;
  const pattern = `${u.origin}${parts.map((p) => part(p, '{ref}')).join('/')}`;
  return { match: match.endsWith('*') ? match : `${match}*`, urlPattern: pattern };
}

export function newPageDraft({ url, title, from = 'you', targets = null }) {
  const host = new URL(url).hostname.split('.')[0];
  const name = String(title || 'New page').split(/ [–|-] /)[0].trim().slice(0, 60) || 'New page';
  const { match, urlPattern } = suggestPatterns(url);
  return {
    id: randomDraftId(), kind: 'extract', base: null, from, created: now(), updated: now(), use: false, tested: null, second: null, exported: null, conflict: null,
    ...(targets ? { targets: [...targets] } : {}),
    profile: { schema: SCHEMA, id: `${host}/${slug(name)}`, kind: 'extract', name, version: 'v1', match: [match], urlPattern, fields: {} },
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
    profile: { schema: SCHEMA, id: `fill/${form.id}`, kind: 'fill', name: form.name, version: 'v1', form: { id: form.id, version: form.version }, match: [match], urlPattern, fields: {} },
  };
}

// Any edit sets the draft back to "Not tested" and out of use. An old (/1) draft is converted first.
export function editDraft(d, change) {
  upgrade(d);
  change(d.profile);
  Object.assign(d, { updated: now(), tested: null, second: null, use: false });
  return d;
}

// ------------------------------------------------------------------ picks: what the editor shows
// An extraction draft's simple fields are picks: { key, selector, part, filter?, by?, score?, check? }. part
// narrows an element that holds several words with the DSL's regex filter (there is no "part" filter in the
// engine); filter is one the field's type needs (date, oneline). by/score/check say how a pick was matched
// (label, type, model, derived, you) and whether the caseworker should check it. Row lists and other
// structures from a base profile stay as they are; picking can't author them yet.
// A fill draft's picks are { box, key, by?, check? }: form box (a locator, as describeForm names it) → case field.
// Selectors and boxes are /2 locators (SCHEMA); only a /1 draft not yet edited has the old DSL's.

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
    const pairs = Array.isArray(fields) ? fields.filter((f) => f && typeof f === 'object').map((f) => [f.target, f.value]) : Object.entries(fields);
    return pairs.map(([box, path]) => ({ box, key: String(path).replace(/^CaseData\./, '') }));
  }
  return Object.entries(fields).filter(([, spec]) => typeof spec === 'string').map(([key, selector]) => ({ key, selector, part: 'all' }));
}

function rebuild(d) {
  const picks = picksOf(d);
  if (d.kind === 'fill') {
    const mapped = picks.filter((p) => p.key);
    d.profile.fields = isV2(d.profile) ? mapped.map((p) => ({ target: p.box, value: `CaseData.${p.key}` })) : Object.fromEntries(mapped.map((p) => [p.box, `CaseData.${p.key}`]));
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
export function judgeFillTest(d, probes, { url, lib, at = now() }) {
  const fields = {};
  for (const p of picksOf(d).filter((x) => x.key)) {
    const pr = probes[p.box] || { count: 0 };
    const ok = pr.count === 1 && !!lib?.fields[p.key];
    fields[p.box] = { count: pr.count, ok, error: ok ? null : !lib?.fields[p.key] ? 'Choose a case field' : pr.count ? `Matches ${pr.count} elements, not one` : 'No such box on this page' };
  }
  const ok = Object.keys(fields).length > 0 && Object.values(fields).every((f) => f.ok);
  return { at, url, ok, fields, leaks: [], snapshot: canonical(d.profile) };
}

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
export function judgeTest(d, probes, { url, lib, pageValues = [], at = now() }) {
  const fields = {};
  for (const [key, p] of Object.entries(probes)) {
    let ok = true;
    let error = null;
    if (p.error) { ok = false; error = p.error; }
    else if (p.rows) {
      ok = p.count > 0 && !p.partial;
      if (!p.count) error = 'Finds no rows';
      else if (p.partial) error = `Finds ${p.count} of the list’s ${p.partial} rows: the page draws only those in view, so the rest would be missed`;
    }
    else if (p.count !== 1) { ok = false; error = p.count ? `Matches ${p.count} elements, not one` : 'Matches nothing on this page'; }
    // A value only some cases have: found where it would be, with nothing there or something else ("None
    // requested"), is this case not having it. Still one element: a template that finds nothing fails.
    else if (lib?.fields[key]?.sometimes && !validateValue(lib.fields[key], p.value).ok) { fields[key] = { count: p.count, ok: true, error: null, absent: true }; continue; }
    else if (p.value == null || p.value === '') { ok = false; error = 'Reads nothing'; }
    else if (lib?.fields[key]) {
      const check = validateValue(lib.fields[key], p.value);
      if (!check.ok) { ok = false; error = check.error; }
    } else if (key !== '@type') { ok = false; error = 'Choose a case field'; }
    // No page values are stored: drafts outlive the case.
    fields[key] = { count: p.count, ok, error };
  }
  const values = [...pageValues, ...Object.values(probes).flatMap((p) => (p.rows ? p.sample || [] : [p.value]))].filter((v) => v != null).map(String);
  // Reported as a count only, for the same reason.
  const leaked = literalLeaks(d.profile, values);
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

export function exportBody(d) {
  const p = d.profile;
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
    fields: p.fields,
  };
  return body;
}

export const exportFileName = (d) => `${d.profile.id.replace(/\//g, '--')}.${d.profile.version}.json`;
export const repoPath = (d) => (d.kind === 'fill' ? `profiles/fill/${d.profile.id.replace(/^fill\//, '')}.json` : `profiles/pages/${d.profile.id}.json`);

/**
 * Checks before export: at least one field, the engine's own validator plus library rules, a passing test
 * of exactly this content, and no case or page value anywhere in the file.
 */
export function exportChecks(d, { lib, values = [] }) {
  const body = exportBody(d);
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
