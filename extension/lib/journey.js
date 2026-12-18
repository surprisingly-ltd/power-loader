// What a flow (or a library) tells a case beyond its fields: the steps the caseworker takes, page by page,
// with templated links to the next page, and the timelines its dates are drawn on. Both are library files,
// steps.json and timelines.json, so they are validated like any other library input. Pure functions.
//
// steps.json      { schema: 'powerloader-steps/1', steps: [Step] }, in the order the caseworker takes them
//   Step          { id, name, role: 'guide' | 'input' | 'output' | 'email' | 'scan' | 'fetch' | 'document' | 'external', text, links: [{ label, url, to? }],
//                   url?, match? (guide pages, and a fetch step's trigger page), profileId? (input), formId? (output),
//                   choose? { label, next, url } (guide: the caseworker chooses the case here, and the next page's
//                   address, url, a template with {ref} in it once, gives the case reference),
//                   fetch? { requests: [Request], then?: { url, to?, open: 'ask' } } (fetch),
//                   email? { to, cc?, subject, body } (email), scan? { fields: { key: { anchor?, pattern? } } } (scan),
//                   document? { template: Template, filename? } or { markdown, filename? } (document; markdown
//                   is powerloader-steps/3 only),
//                   external? { system?, fields: [key], copy?: { format, header? } } (external; formId too, its form),
//                   annotations? [Annotation] (notes drawn on the step's page; see lib/annotations.js),
//                   sources? [{ text, url }] (where the procedure steps it came from are written, to refer back to),
//                   autoClipDelay? ms (input: with auto-clip on, wait this long after the page loads, for pages that load their data),
//                   when? Condition | [Condition] (the step is needed only when the condition holds, or all of a list
//                   of 1 to 10 do; Next passes over a step that isn't needed),
//                   back? { to } (guide: a step that goes back to an earlier step, to, and does the steps from there
//                   again: a new round, goBack(); docs/plans/procedure-loops.md),
//                   wait? { days } (guide: wait this many days, then check again; the case shows the date: waitOf()),
//                   go? { field, to: { option: stepId } }, next? stepId, end? true (powerloader-steps/2 and /3 only: where the
//                   case goes on to, each a later step; with none, the step after it: docs/plans/graph-procedures.md) }
//   Condition     { field, is: 'missing' | 'present' }: the case lacks, or has, a value; field is a field key or ref,
//                 the case reference. Or { field, is: 'equals', value }: the case's value of a field with options
//                 is that option (value, one of them), or of any other field is value as norm() compares them.
//                 Or { field, is: 'above' | 'below' | 'atLeast' | 'atMost' | 'before' | 'after', value }: an amount or
//                 a date compared with a number, a date, "today" or { field } (lib/logic.js). Or { any: [Condition] }:
//                 either … or, one of 2 to 10 holds. A flow using the last three is powerloader-flow/2.

//   Request       { id, name, url (a template, host fixed), method: 'GET', profileId, required }: a page fetched
//                 from the trigger page when the caseworker presses the step's button, read with its page profile.
//                 Or a list request, { id, name, each: { profileId, list, max }, method: 'GET', profileId, required:
//                 false }: the addresses are the links in the list field `list` that the trigger page's own profile
//                 (each.profileId) reads, at most max of them, each read with profileId. One a step at most.
//   Show          { type, where: { key: value }, label, columns: [key], mark? } (fetch, optional): the rows of type
//                 the step card lists after a run, those whose values equal where's, exactly.
//   Mark          { row, key, rowKey: '@attribute', text, style? }: a marker on each row of the trigger page
//                 (row, a selector) whose attribute equals a shown row's key value; fixed text, no case value.
//   A link's url is a template: {ref} is the case reference, {fieldKey} the case's value for that field.
//   An email's parts are templates too; the caseworker opens it in their email app with a mailto: link.
//   Template      { name, kind?: 'docx' | 'xlsx', data (the file, base64, at most 2 MB), size, uses: [name],
//                 merge: [name] }: a Word document (kind docx, or none) whose {fieldKey}s (uses) and merge fields
//                 (merge, matched to fields by key or label), or an Excel workbook (kind xlsx) whose {fieldKey}s
//                 in its cells (lib/xlsx.js), are filled in from the case; filename, a text template, names the document it makes. The
//                 caseworker saves it on their computer; Power Loader sends it nowhere (lib/docx.js). Or the
//                 document's words, markdown (at most MARKDOWN_MAX characters) with {fieldKey}s, written by the
//                 ✦ assistant or the flow's author and made into a .docx when the caseworker makes it
//                 (lib/markdown-docx.js); a line with a list's value is written once for each row.
//   A scan step reads a screenshot or document with OCR on this computer: each field (or ref) is the text
//   after its anchor, or the first text that matches its pattern, else what follows the field's label.
//   An external step is a form in an application outside the browser (system, its name): the caseworker copies its
//   fields' values, in their order, from the sidebar into it (lib/copy.js; copy, Copy all's format, default tsv
//   with no header), then marks the step done.
// timelines.json  { schema: 'powerloader-timelines/1', timelines: [{ id, name, series: [Series] }] }
//   Series        { id, label, kind: 'bar' | 'point', colour, shape?, gaps?,
//                   source: { profile, group } (rows a page profile reads) | { start, end? } | { at } (date fields) }
import { conditionHolds, conditionWords, fieldState, settled } from './case.js';
import { display } from './fields.js';
import { COMPARE, addDays, isAny, isCompare, listCompared, logicErrors, todayIso } from './logic.js';
import { annotationErrors } from './annotations.js';
import { literalOrigin } from './access.js';
import { MAX_TEMPLATE, isBase64, mergeKey, TODAY, isoDay } from './docx.js';
import { KINDS, kindOf } from './templates.js';
import { MARKDOWN_MAX } from './markdown-docx.js';
import { DOTS, encodeLinkValue, LINK_FILTERS, PATTERN_NAME, parseLinkFilter, patternsErrors } from './value-rules.js';
import { closeRows, eachLine, isList, itemOf, itemWords, listsShort } from './lists.js';
import { isCopyFormat } from './copy.js';

export { LINK_FILTERS };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 200) => typeof v === 'string' && v.trim() && v.length <= max;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
// Version 4 (library format 5, docs/plans/one-model.md): every flow is one model. A step may say where the case goes
// on to, go { field, to: { option: stepId } } (by the answer to a choice field), next (a step) or end; each goes to a
// later step, so the file's order stays one the routes can be walked in, and a step with none goes on to the step
// after it. The flow's named patterns (patterns, for a link's {name|re:pattern}: lib/value-rules.js) are beside
// them, and a document step may hold its words (document.markdown). Versions 1 to 3 (one in a tree, the jumps of
// version 2, the patterns and words of version 3) aren't read: a library keeps them in older/<n>/ for the versions of
// Power Loader that read them.
export const STEPS_SCHEMA = 'powerloader-steps/4';
/** The longest value a step sets (a procedure's sets, version 3). */
export const SET_TO_MAX = 500;
export const TIMELINES_SCHEMA = 'powerloader-timelines/1';
export const STEP_ROLES = ['guide', 'input', 'output', 'email', 'scan', 'fetch', 'document', 'external'];
// Steps done away from any web page: nothing to open, clip or fill in the browser.
export const OFF_PAGE_STEPS = ['email', 'scan', 'document', 'external'];
// A fetch step's requests, at most, so a mistaken flow can't hammer a system (docs/plans/fetch-steps.md).
export const MAX_REQUESTS = 6;
// A list request's addresses, at most: one page of a list (docs/plans/system-homepages-and-inbox-triage.md at v1.1.0, D1).
export const MAX_LIST = 25;
// How long auto-clip can wait after a page loads, for a page that fetches its data after loading.
export const CLIP_DELAYS = [0, 500, 1000, 2000, 5000];
export const MAX_CLIP_DELAY = 10000;
// A step's addresses in the procedure it came from (sources), at most: lib/procedures.js pageSources() keeps to it.
export const MAX_SOURCES = 20;

/** How long auto-clip waits on a page this profile reads: its step's delay, or none. */
export const autoClipDelay = (lib, profileId) => {
  const d = (lib?.steps || []).find((s) => s.role === 'input' && s.profileId === profileId)?.autoClipDelay;
  return Number.isInteger(d) ? Math.min(Math.max(d, 0), MAX_CLIP_DELAY) : 0;
};

// Colours for bars and pointers: named, so a timeline reads the same everywhere; or a #rrggbb of the author's.
export const COLOURS = {
  blue: '#1d70b8', green: '#00703c', orange: '#f47738', purple: '#4c2c92', red: '#d4351c', teal: '#28a197', pink: '#d53880', brown: '#b58840', grey: '#505a5f',
};
export const SHAPES = ['circle', 'square', 'diamond', 'triangle'];
export const colourOf = (c) => COLOURS[c] || (/^#[0-9a-f]{6}$/i.test(String(c)) ? c : COLOURS.grey);
const colourOk = (c) => c === undefined || c in COLOURS || /^#[0-9a-f]{6}$/i.test(String(c));

// ------------------------------------------------------------------ templated links

// A text's {name}s (an email's parts, a note): the value as it is.
const VAR = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
export const templateVars = (tpl) => [...new Set([...String(tpl || '').matchAll(VAR)].map((m) => m[1]))];

// A link's parts (profile /3, flow /2): {name} as in a text, {name|filter|…} the value written another way for the
// address, and {*} a part no value fills, which the caseworker opens themselves. A link without | or {*} fills
// exactly as before.
export const LINK_VAR = /\{(?:([A-Za-z][A-Za-z0-9_]*)((?:\|[^{}|]*)*)|(\*))\}/g;
/** The names a link uses, filtered or not. */
export const linkNames = (tpl) => [...new Set([...String(tpl || '').matchAll(LINK_VAR)].filter((m) => m[1]).map((m) => m[1]))];
/** Does a link have a part no value fills ({*}), for the caseworker to open themselves? */
export const linkUnknown = (tpl) => /\{\*\}/.test(String(tpl || ''));
/** Does a link use what only profile /3 and flow /2 have: a filter or {*}? */
export const linkUsesFilters = (tpl) => [...String(tpl || '').matchAll(LINK_VAR)].some((m) => m[3] || m[2]);
/** The named patterns a link uses ({name|re:pattern}): profile /4, flow /3. */
export const linkPatterns = (tpl) => [...new Set([...String(tpl || '').matchAll(LINK_VAR)].flatMap((m) => (m[2] || '').split('|').slice(1).map(parseLinkFilter).filter((f) => f.name === 're').map((f) => f.arg)))];
// The flow's named patterns, carried with a case's values (caseVars()) so that a link fills with them wherever it
// is filled. A symbol: never a value's name, and not in Object.keys() or JSON.
export const PATTERNS = Symbol('patterns');

// A filter's text argument: up to 6 characters, letters and one - _ or . at the end (HH-), so it can't add a / ? # or %
// to an address, or hold a case's value (an NI number, a reference).
const FILTER_TEXT = /^(?=.{1,6}$)[A-Za-z]+[._-]?$/;
/** Problems with a {name|…}'s filters (the text after the name), [] for none. patterns: the named patterns there are, to check re:name against (undefined: not checked). */
function linkFilterErrors(spec, patterns) {
  const out = [];
  for (const f of spec.split('|').slice(1)) {
    const { name, arg } = parseLinkFilter(f);
    if (!Object.hasOwn(LINK_FILTERS, name)) out.push(`“${name}” isn’t a link filter (${Object.keys(LINK_FILTERS).join(', ')})`);
    else if (name === 're') {
      if (!PATTERN_NAME.test(arg || '')) out.push('re needs the name of a pattern (re:niDigits)');
      else if (patterns !== undefined && !Object.hasOwn(patterns || {}, arg)) out.push(`there is no pattern named ${arg}`);
    }
    else if (name === 'pad' && !(/^\d{1,2}$/.test(arg || '') && Number(arg) >= 1 && Number(arg) <= 20)) out.push('pad needs a length from 1 to 20 (pad:7)');
    else if (['prefix', 'noprefix'].includes(name) && !FILTER_TEXT.test(arg || '')) out.push(`${name} needs up to 6 letters, and a - _ or . after them (${name}:HH-)`);
    else if (!['pad', 'prefix', 'noprefix', 're'].includes(name) && arg != null) out.push(`${name} takes nothing after a :`);
  }
  return out;
}
/**
 * Problems with a link template: not a web address, a {name} in its scheme or host (a case value could send
 * the link to any site), or a {name} that is neither ref nor a field. patterns: the flow's named patterns, to check a
 * re:name against (undefined: not checked).
 */
export function templateErrors(tpl, fields, patterns) {
  const out = [];
  if (!/^https?:\/\/[^/\s{}]+/i.test(String(tpl || '').replace(LINK_VAR, 'x'))) out.push('must be a web address (http or https)');
  else if (!literalOrigin(tpl)) out.push('must have its site written out: a {name} can go in the path or query, not in https://… before the first /');
  const unknown = linkNames(tpl).filter((v) => v !== 'ref' && !fields[v]);
  if (unknown.length) out.push(`uses ${unknown.map((v) => `{${v}}`).join(', ')}, which ${unknown.length === 1 ? 'isn’t a field' : 'aren’t fields'}`);
  out.push(...listsIn(linkNames(tpl), fields, 'an address takes one value'));
  return out.concat(linkFilterProblems(tpl, patterns));
}

/** Problems with a link's filters alone ({name|…}), [] for none: for a template's urlPattern too. */
export const linkFilterProblems = (tpl, patterns) => [...String(tpl || '').matchAll(LINK_VAR)].flatMap((m) => (m[2] ? linkFilterErrors(m[2], patterns).map((e) => `{${m[1]}${m[2]}}: ${e}`) : []));

// A list's value named where one value goes (lib/lists.js): in an address, or an email's address or subject.
const listsIn = (names, fields, why) => {
  const lists = names.filter((v) => Object.hasOwn(fields || {}, v) && isList(fields[v]));
  return lists.length ? [`uses ${lists.map((v) => `{${v}}`).join(', ')}, a list's value (one for each row), and ${why}: write it in the text, where a line with it is written once for each row`] : [];
};

/** Names in a text template (an email's parts) that are neither ref nor a field. */
export function textTemplateErrors(tpl, fields) {
  const unknown = templateVars(tpl).filter((v) => v !== 'ref' && !fields[v]);
  return unknown.length ? [`uses ${unknown.map((v) => `{${v}}`).join(', ')}, which ${unknown.length === 1 ? 'isn’t a field' : 'aren’t fields'}`] : [];
}

/**
 * The values a link can use: the case reference and every settled, valid case value. With text, values are
 * as a person reads them (dates as 3 Mar 2024, money with its £), for an email's words. With lists, a list's value
 * (lib/lists.js) is a list, each row's (null for a row without a valid one), for an email's text: never in a link.
 */
export function caseVars(c, lib, { text = false, lists = false } = {}) {
  const vars = { ref: String(c.ref || ''), [PATTERNS]: lib.patterns || {} };
  for (const k of Object.keys(lib.fields)) {
    const st = fieldState(c, lib, k);
    if (st.list) {
      // A list with fewer rows than before a wait (lib/lists.js listsShort()): missing until all are noted again.
      if (lists && st.status === 'list' && !listsShort(c)[st.list]) vars[k] = st.rows.map((r) => (r.value != null && r.valid ? (text ? display(lib.fields[k], r.normalised) : String(r.normalised)) : null));
      continue;
    }
    if (settled(st.status) && st.valid !== false && st.value != null && st.value !== '') vars[k] = text ? display(lib.fields[k], st.value) : String(st.value);
  }
  return vars;
}

/**
 * Fill a link template. Every value is URL-encoded. { url: string | null, missing: [name] }. A template with
 * a {name} in its scheme or host gives no address, whatever the values.
 */
// unknown: the link has a part no value fills ({*}): no address, for the caseworker to open the page themselves.
// A value its filters can't write (no digits for digits, a path part that is empty) is missing, as no value is.
// patterns: the named patterns for re:name, by default those the values came with (caseVars()).
export function fillTemplate(tpl, vars, patterns = vars?.[PATTERNS] || {}) {
  const missing = [];
  if (linkNames(tpl).length && !literalOrigin(tpl)) return { url: null, missing: [] };
  if (linkUnknown(tpl)) return { url: null, missing: [], unknown: true };
  const url = String(tpl).replace(LINK_VAR, (m, k, spec) => {
    const v = vars[k];
    if (v == null || v === '') { missing.push(k); return m; }
    if (!spec) return encodeURIComponent(v);
    const out = encodeLinkValue(v, spec, patterns);
    if (out == null) { missing.push(k); return m; }
    return out;
  });
  return { url: missing.length ? null : url, missing: [...new Set(missing)] };
}

/**
 * Problems with a fetch request's address, on top of a link's: it must be a page (a / straight after the
 * site), with no user name. A value is encoded, so it can't add a /, ? or @; and a {name} can't be in the
 * scheme, host or port (templateErrors), so no value can change the site the request goes to.
 */
export function fetchTemplateErrors(tpl, fields, patterns) {
  const out = templateErrors(tpl, fields, patterns);
  if (out.length) return out;
  const m = /^https?:\/\/([^/?#]*)(.*)$/i.exec(String(tpl));
  if (m[1].includes('@')) out.push('can’t have a user name in it');
  if (!m[2].startsWith('/')) out.push('must have a / straight after the site name');
  if (linkUnknown(tpl)) out.push('can’t have {*}: a request needs its whole address');
  return out;
}


/**
 * Fill a fetch request's address. Like fillTemplate(), and then: a value that is only dots is refused, and the
 * filled address must parse with the template's own origin. { url, missing, error: null | 'template' | 'dots' | 'origin' }
 */
export function fillFetchUrl(tpl, vars) {
  if (!literalOrigin(tpl) || linkUnknown(tpl)) return { url: null, missing: [], error: 'template' };
  const used = linkNames(tpl);
  if (used.some((k) => DOTS.test(String(vars[k] ?? '')))) return { url: null, missing: [], error: 'dots' };
  const f = fillTemplate(tpl, vars);
  if (!f.url) return { ...f, error: null };
  let u;
  let origin;
  try { u = new URL(f.url); origin = new URL(`${/^https?:\/\/[^/?#]*/i.exec(String(tpl))[0]}/`).origin; } catch { return { url: null, missing: [], error: 'template' }; }
  if (u.origin !== origin || u.username || u.password) return { url: null, missing: [], error: 'origin' };
  return { url: u.href, missing: [], error: null };
}

/** Fill a text template as it is (no encoding). { text, missing: [name] }; a missing name is left as {name}. */
export function fillText(tpl, vars) {
  const missing = [];
  const text = String(tpl || '').replace(VAR, (m, k) => {
    const v = vars[k];
    if (v == null || v === '') { missing.push(k); return m; }
    return String(v);
  });
  return { text, missing: [...new Set(missing)] };
}

// ------------------------------------------------------------------ the case reference from the case opened

// A case reference taken from an address: a letter or digit, then letters, digits, dots, underscores and
// hyphens, at most 40. No / in it, so the value can't run past its path segment; a reference with a / (such
// as HSG/2026/1042) can't come from an address and is typed instead.
export const REF_VALUE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

/**
 * Problems with the address a "choose a case" step reads the reference from: a web address with its site
 * written out, {ref} exactly once in its path or query and no other {name}, and {ref} not run together with
 * letters or digits (case-{ref}.html and cases?id={ref} are fine; case{ref} or {ref}x isn't, as nothing says
 * where the reference ends).
 */
export function chooseTemplateErrors(tpl) {
  const t = String(tpl || '');
  const out = templateErrors(t, {});
  if (out.length) return out;
  if (linkUsesFilters(t)) return ['can use only {ref}, as it is: no | filters or {*}'];
  const vars = [...t.matchAll(VAR)].map((m) => m[1]);
  if (!vars.includes('ref')) return ['has no {ref} for the case reference'];
  if (vars.filter((v) => v === 'ref').length > 1) out.push('has {ref} more than once');
  if (vars.some((v) => v !== 'ref')) out.push('can use only {ref}');
  if (!/^https?:\/\/[^/?#]*[/?]/i.test(t)) out.push('must have a / straight after the site name');
  const at = t.indexOf('{ref}');
  if (/[A-Za-z0-9]/.test(t[at - 1] || '') || /[A-Za-z0-9]/.test(t[at + 5] || '')) out.push('has {ref} run together with other letters or digits, so the reference’s end can’t be told');
  if (t.slice(0, at).includes('#')) out.push('has {ref} after a #, which is never sent to the site');
  return out;
}

// The part of an address a reference is compared on: no fragment, and no query unless the template has one.
const comparable = (url, withQuery) => { const u = new URL(url); return `${u.origin}${u.pathname}${withQuery ? u.search : ''}`; };
const decoded = (s) => { try { return decodeURIComponent(s); } catch { return null; } };
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The pattern a choose template becomes, for this check only: the literal parts escaped, {ref} a run of the
 * reference's characters or percent-escapes, the scheme, host and port literal. null for a bad template.
 */
export function refPattern(tpl) {
  if (chooseTemplateErrors(tpl).length) return null;
  const base = comparable(String(tpl).replace('{ref}', 'REF'), String(tpl).includes('?')).replace('REF', '{ref}');
  const [before, after] = base.split('{ref}');
  return new RegExp(`^${escapeRe(before)}((?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2}){1,120})${escapeRe(after)}$`);
}

/**
 * The case reference an address gives a "choose a case" step, or null. The value is percent-decoded and
 * trimmed, and must be a reference (REF_VALUE). As a last check, filling the template with it must give the
 * address back (without its fragment, and its query unless the template has one), so the reference always
 * opens the page it was taken from.
 */
export function refFromAddress(step, url) {
  const tpl = step?.choose?.url;
  const re = tpl && refPattern(tpl);
  if (!re) return null;
  const withQuery = String(tpl).includes('?');
  let here;
  try { here = comparable(url, withQuery); } catch { return null; }
  const m = re.exec(here);
  if (!m) return null;
  const ref = decoded(m[1])?.trim();
  if (!ref || !REF_VALUE.test(ref) || DOTS.test(ref)) return null;
  const back = fillTemplate(tpl, { ref }).url;
  let again;
  try { again = comparable(back, withQuery); } catch { return null; }
  return decoded(again) === decoded(here) ? ref : null;
}

/**
 * What arriving at an address means for the case reference: a "choose a case" step whose next page this is
 * gives a reference. With none set yet it's set ('set'); with a different one, the caseworker is warned
 * ('other'), and nothing changes. Only in the case's own window, and only where the site rules allow reading.
 * { kind: 'set' | 'other', ref, step } or null.
 */
export function refOnArrival({ c, lib, url, windowId, canRead }) {
  if (!c || !url || !canRead) return null;
  if (c.windowId != null && windowId !== c.windowId) return null;
  for (const step of lib?.steps || []) {
    if (step.role !== 'guide' || !step.choose) continue;
    const ref = refFromAddress(step, url);
    if (!ref) continue;
    if (!c.ref) return { kind: 'set', ref, step };
    if (ref !== c.ref) return { kind: 'other', ref, step };
    return null;
  }
  return null;
}

/** The flow's "choose a case" step, if it has one. */
export const chooseStep = (lib) => (lib?.steps || []).find((s) => s.role === 'guide' && s.choose) || null;

// ------------------------------------------------------------------ templated emails

export const EMAIL_LIMITS = Object.freeze({ to: 500, subject: 300, body: 5000 });
// Long mailto: links are cut short by some email apps (Outlook's limit is about 2000 characters).
export const MAILTO_SAFE = 2000;
const ADDRESS = /^[^\s@,;<>()"'\\]+@[^\s@,;<>()"'\\]+\.[^\s@,;<>()"'\\]+$/;
export const isAddress = (a) => ADDRESS.test(String(a || ''));
const addresses = (s) => String(s || '').split(/[,;]/).map((a) => a.trim()).filter(Boolean);

/**
 * An email step's email for this case: its parts filled in from the case's values, and the mailto: link that
 * opens it in the caseworker's email app. A value from a page that isn't one email address (a list, or text
 * that would add a recipient or a header) is not used: it is reported in bad, and there is no link.
 * { to: [address], cc: [address], subject, body, missing: [name], bad: [text], mailto: string | null }
 */
// A list's value (caseVars() with lists) goes only in the body, a line for each row (lib/lists.js eachLine()).
export function emailFor(email, vars) {
  const one = Object.fromEntries(Object.entries(vars).filter(([, v]) => !Array.isArray(v)));
  const parts = Object.fromEntries(['to', 'cc', 'subject', 'body'].map((k) => [k, k === 'body' ? eachLine(email?.[k] || '', vars, fillText) : fillText(email?.[k] || '', one)]));
  const missing = [...new Set(Object.values(parts).flatMap((p) => p.missing))];
  const to = addresses(parts.to.text);
  const cc = addresses(parts.cc.text);
  const bad = [...to, ...cc].filter((a) => !isAddress(a) && !/^\{[A-Za-z]\w*\}$/.test(a));
  // A case value is put in an address only when it is one address on its own.
  for (const k of ['to', 'cc']) {
    for (const v of templateVars(email?.[k])) if (vars[v] && !isAddress(vars[v])) bad.push(vars[v]);
  }
  const subject = parts.subject.text.replace(/[\r\n]+/g, ' ').trim();
  const body = parts.body.text.replace(/\r\n?/g, '\n');
  let mailto = null;
  if (!missing.length && !bad.length) {
    const enc = (a) => encodeURIComponent(a).replace(/%40/g, '@');
    const q = [cc.length ? `cc=${cc.map(enc).join(',')}` : '', subject ? `subject=${encodeURIComponent(subject)}` : '', body ? `body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}` : ''].filter(Boolean);
    mailto = `mailto:${to.map(enc).join(',')}${q.length ? `?${q.join('&')}` : ''}`;
  }
  return { to, cc, subject, body, missing, bad: [...new Set(bad)], mailto };
}

/** Problems with an email's templates: unknown names, an address that isn't one, too long. */
export function emailErrors(email, fields) {
  const out = [];
  for (const k of ['to', 'cc', 'subject', 'body']) {
    const v = email?.[k];
    if (v === undefined || v === '') continue;
    if (typeof v !== 'string') { out.push(`"${k}" must be text`); continue; }
    if (v.length > (EMAIL_LIMITS[k] || EMAIL_LIMITS.to)) out.push(`"${k}" must be at most ${EMAIL_LIMITS[k] || EMAIL_LIMITS.to} characters`);
    for (const e of textTemplateErrors(v, fields)) out.push(`the ${k === 'body' ? 'text' : k} ${e}`);
    if (k !== 'body') for (const e of listsIn(templateVars(v), fields, `the ${k} takes one value`)) out.push(`the ${k} ${e}`);
    // A body line is written once for each row of one list (lib/lists.js eachLine()): two lists' rows can't be paired.
    if (k === 'body') {
      for (const line of v.split('\n')) {
        const items = [...new Set(templateVars(line).map((x) => itemOf({ fields }, x)).filter(Boolean))];
        if (items.length > 1) out.push(`the text has a line with values of ${items.map(itemWords).join(' and ')}: put each list's values on lines of their own`);
      }
    }
  }
  for (const k of ['to', 'cc']) {
    for (const a of addresses(email?.[k])) if (!isAddress(a) && !/^\{[A-Za-z]\w*\}$/.test(a)) out.push(`“${a.slice(0, 60)}” in ${k} isn’t an email address or a {field}`);
  }
  if (!String(email?.subject || '').trim() && !String(email?.body || '').trim()) out.push('needs a subject or some text');
  return out;
}

// ------------------------------------------------------------------ document steps

export const FILENAME_MAX = 300;
const NAME_LIST = (v) => Array.isArray(v) && v.length <= 200 && v.every((n) => typeof n === 'string' && n.length <= 120);
/**
 * A template as a flow or steps.json keeps it, or null when it isn't one: its .docx or .xlsx as base64, at most
 * MAX_TEMPLATE. One kept before Excel templates has no kind, and is Word's.
 */
export function cleanTemplate(t) {
  if (!isObj(t) || !isBase64(t.data) || !t.data || t.data.length > Math.ceil(MAX_TEMPLATE / 3) * 4) return null;
  if (t.kind !== undefined && !Object.hasOwn(KINDS, t.kind)) return null;
  const kind = kindOf(t);
  return {
    name: String(t.name || `template${KINDS[kind].ext}`).replace(/[\u0000-\u001f]/g, '').slice(0, 120), ...(kind === 'xlsx' ? { kind } : {}), data: t.data, size: Math.floor(t.data.length / 4) * 3,
    uses: NAME_LIST(t.uses) ? [...new Set(t.uses)] : [], merge: NAME_LIST(t.merge) ? [...new Set(t.merge)] : [],
  };
}

/** A document step's words, when it is written in markdown rather than from a Word or Excel template; else ''. */
export const documentWords = (doc) => (typeof doc?.markdown === 'string' ? doc.markdown : '');
/** Is a document step written in markdown (lib/markdown-docx.js), not a Word or Excel template? */
export const isWritten = (doc) => !doc?.template && documentWords(doc).trim() !== '';

/** The names a document uses that aren't the case reference, today or a field: its {name}s and merge fields. */
export function documentUnknown(doc, fields) {
  const t = doc?.template;
  const names = [...(t?.uses || []), ...templateVars(documentWords(doc)), ...templateVars(doc?.filename)].filter((v) => v !== 'ref' && v !== TODAY && !Object.hasOwn(fields, v));
  const merge = (t?.merge || []).filter((n) => !mergeKey(n, fields));
  return { names: [...new Set(names)], merge: [...new Set(merge)] };
}

/** The fields a document fills in: its {name}s, its merge fields matched to fields, and its file name's. */
export function documentKeys(doc, fields) {
  const t = doc?.template;
  return [...new Set([...(t?.uses || []), ...templateVars(documentWords(doc)), ...templateVars(doc?.filename), ...(t?.merge || []).map((n) => mergeKey(n, fields)).filter(Boolean)])];
}

/**
 * Problems with a document step: neither words nor a template, both, words too long, a template that is too
 * large, names that aren't fields.
 */
export function documentErrors(doc, fields) {
  const out = [];
  if (!isObj(doc)) return ['needs its words, or a Word or Excel template'];
  const words = doc.markdown !== undefined && doc.markdown !== '';
  if (doc.markdown !== undefined && (typeof doc.markdown !== 'string' || doc.markdown.length > MARKDOWN_MAX)) out.push(`words must be text of at most ${MARKDOWN_MAX.toLocaleString('en-GB')} characters`);
  else if (words && !doc.markdown.trim()) out.push('needs its words, or a Word or Excel template');
  if (words && doc.template) out.push('has both its own words and a template: keep one');
  else if (!doc.template && !words) out.push('needs its words, or a Word or Excel template');
  else if (doc.template && !cleanTemplate(doc.template)) out.push(`template must be a .docx or .xlsx of at most ${MAX_TEMPLATE / 1_000_000} MB`);
  if (doc.filename !== undefined && (typeof doc.filename !== 'string' || doc.filename.length > FILENAME_MAX)) out.push(`file name must be text of at most ${FILENAME_MAX} characters`);
  const { names, merge } = documentUnknown(doc, fields);
  if (names.length) out.push(`uses ${names.map((v) => `{${v}}`).join(', ')}, which ${names.length === 1 ? 'isn’t a field' : 'aren’t fields'}`);
  if (merge.length) out.push(`has merge field${merge.length === 1 ? '' : 's'} ${merge.join(', ')}, which ${merge.length === 1 ? 'isn’t a field' : 'aren’t fields'}`);
  return out;
}

// The kind a file's name says it is, or null: a picked template's, which needn't be the flow's.
const nameKind = (name) => (/\.xl[st]x$/i.test(String(name || '')) ? 'xlsx' : /\.do[ct]x$/i.test(String(name || '')) ? 'docx' : null);
// A file name: no folder, nothing a file system refuses, at most 120 characters, ending .docx or .xlsx.
const fileSafe = (s) => s.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');

/**
 * The name of the document a step makes for this case: its file name template filled in (else the template's
 * name and the case reference), made safe to save; {today} is the day, as 2026-03-03, so names sort by date.
 * kind: the template's, 'docx' or 'xlsx', which the name ends with (else as the template's name says).
 * { filename, missing: [name] }.
 */
export function documentFor(doc, vars, templateName = doc?.template?.name, now = new Date(), kind = nameKind(templateName) || kindOf(doc?.template)) {
  const EXT = /\.(docx|dotx|xlsx|xltx)$/i;
  const base = String(templateName || 'document').replace(EXT, '');
  const tpl = String(doc?.filename || '').trim() || `${base} {ref}`;
  const f = fillText(tpl.replace(EXT, ''), { [TODAY]: isoDay(now), ...vars });
  const name = (fileSafe(f.text).slice(0, 115).trim() || fileSafe(base) || 'document');
  return { filename: `${name}${KINDS[kind].ext}`, missing: f.missing };
}

// ------------------------------------------------------------------ external application steps

// An application's name, at most; and the values one form takes, at most.
export const SYSTEM_MAX = 60;
export const EXTERNAL_MAX = 60;

/** Problems with an external step: { system?, fields: [key] (a field or ref, at least one), copy?: { format, header? } }. */
export function externalErrors(ext, fields) {
  if (!isObj(ext)) return ['needs the values it takes'];
  const out = [];
  if (ext.system !== undefined && (typeof ext.system !== 'string' || ext.system.length > SYSTEM_MAX)) out.push(`application’s name must be text of at most ${SYSTEM_MAX} characters`);
  const keys = Array.isArray(ext.fields) ? ext.fields : null;
  if (!keys || !keys.length) out.push('needs at least one value to copy');
  else {
    if (keys.length > EXTERNAL_MAX) out.push(`takes at most ${EXTERNAL_MAX} values`);
    if (keys.some((k) => typeof k !== 'string')) out.push('values must be field names');
    else {
      const unknown = keys.filter((k) => k !== 'ref' && !Object.hasOwn(fields, k));
      if (unknown.length) out.push(`takes ${unknown.join(', ')}, which ${unknown.length === 1 ? 'isn’t a field' : 'aren’t fields'}`);
      if (new Set(keys).size !== keys.length) out.push('takes a value twice');
    }
  }
  if (ext.copy !== undefined && (!isObj(ext.copy) || !isCopyFormat(ext.copy.format) || (ext.copy.header !== undefined && typeof ext.copy.header !== 'boolean'))) out.push('copy must be { format: "lines" | "labelled" | "tsv" | "csv", header? }');
  return out;
}

// ------------------------------------------------------------------ scan steps

export const REF_LABEL = 'Case reference';
/** The fields a scan step reads, with ref as a field, so the reader can match and validate the case reference. */
export const withRefField = (fields) => ({ ...fields, ref: { label: REF_LABEL, synonyms: ['Case ref', 'Case number', 'Case no', 'Reference', 'Our ref', 'Ref'] } });

/** Problems with a scan step's fields: { key: { anchor?, pattern? } }, key a field or ref. */
export function scanErrors(scan, fields) {
  const out = [];
  const reads = scan?.fields;
  if (!isObj(reads) || !Object.keys(reads).length) return ['needs at least one value to read'];
  if (Object.keys(reads).length > 40) out.push('reads at most 40 values');
  for (const [k, r] of Object.entries(reads)) {
    const name = k === 'ref' ? REF_LABEL : fields[k]?.label || k;
    if (k !== 'ref' && !fields[k]) { out.push(`reads ${k}, which isn’t a field`); continue; }
    if (!isObj(r)) { out.push(`${name} must be { anchor, pattern }`); continue; }
    if (r.anchor !== undefined && (typeof r.anchor !== 'string' || r.anchor.length > 80)) out.push(`${name}: the text before it must be at most 80 characters`);
    if (r.pattern !== undefined && r.pattern !== '') {
      if (typeof r.pattern !== 'string' || r.pattern.length > 200) out.push(`${name}: its shape must be at most 200 characters`);
      else { try { new RegExp(r.pattern, 'i'); } catch { out.push(`${name}: its shape isn’t a valid pattern`); } }
    }
  }
  return out;
}

// ------------------------------------------------------------------ validating the files

export const WHEN_IS = ['missing', 'present', 'equals'];
export const MAX_CONDITIONS = 10;
/** The longest wait a step can have, in days. */
export const MAX_WAIT = 365;
/** A step's conditions as a list: none, the one, or the list (all must hold). */
export const conditionsOf = (when) => (Array.isArray(when) ? when : when ? [when] : []);

/**
 * Problems with a step's condition: { field, is: 'missing' | 'present' } on a field or ref, { field, is: 'equals',
 * value } on a field, value one of its options when it has them; a comparison or an "either … or" (lib/logic.js
 * logicErrors()); or a list of 1 to MAX_CONDITIONS (10) of them. at names the condition in a message.
 */
export function whenErrors(when, fields = {}, at = '"when"') {
  if (Array.isArray(when) && (!when.length || when.length > MAX_CONDITIONS)) return [`${at} must be a list of 1 to ${MAX_CONDITIONS} conditions`];
  const one = (w, where) => {
    if (isAny(w) || isCompare(w)) return logicErrors(w, where, fields, one);
    const keys = w?.is === 'equals' ? ['field', 'is', 'value'] : ['field', 'is'];
    if (!isObj(w) || typeof w.field !== 'string' || !WHEN_IS.includes(w.is) || Object.keys(w).some((k) => !keys.includes(k))) {
      return [`${where} must be { field, is: "missing" | "present" }, { field, is: "equals", value }, a comparison { field, is: "${COMPARE.join('" | "')}", value } or { any: [conditions] }`];
    }
    if (w.field !== 'ref' && !Object.hasOwn(fields, w.field)) return [`${where} uses ${w.field}, which isn’t a field`];
    if (w.is !== 'equals') return [];
    if (w.field !== 'ref' && isList(fields[w.field])) return [listCompared(where, w.field)];
    if (w.field === 'ref') return [`${where} compares ref, which has no options to choose from`];
    const options = fields[w.field].options;
    // A field with options: one of them. Any other (flow 2): a value it can have, compared as norm() compares.
    if (Array.isArray(options) && options.length) return options.includes(w.value) ? [] : [`${where}: ${JSON.stringify(w.value ?? null)} isn’t one of ${w.field}’s options (${options.join(', ')})`];
    if (typeof w.value !== 'string' || !w.value.trim() || w.value.length > 200) return [`${where} compares ${w.field} with ${JSON.stringify(w.value ?? null)}: the value must be text`];
    return [];
  };
  return conditionsOf(when).flatMap((w, i) => one(w, Array.isArray(when) ? `${at}[${i}]` : at));
}

/** Does a condition need powerloader-flow/2: a comparison, an "either … or", or equals on a field with no options? */
export const newerCondition = (w, fields = {}) => isCompare(w) || isAny(w) || (w?.is === 'equals' && w.field !== 'ref' && !(fields[w.field]?.options?.length));

export function validateSteps(doc, fields = {}) {
  if (!isObj(doc) || doc.schema !== STEPS_SCHEMA || !Array.isArray(doc.steps)) return [`steps.json must be { schema: "${STEPS_SCHEMA}", steps: [...] }`];
  const errors = [];
  const ids = new Set();
  // The flow's named patterns, for its links' re:name: checked as patterns, run on their examples.
  if (doc.patterns !== undefined) errors.push(...patternsErrors(doc.patterns));
  const patterns = isObj(doc.patterns) ? doc.patterns : {};
  // A step a graph goes on to: one after it (at, its place).
  const later = (to, i) => { const t = doc.steps.findIndex((x) => isObj(x) && x.id === to); return t > i; };
  doc.steps.forEach((s, i) => {
    const at = `steps[${i}]`;
    if (!isObj(s)) { errors.push(`${at} must be an object`); return; }
    if (!str(s.id, 80) || ids.has(s.id)) errors.push(`${at}: "id" must be a unique string`);
    ids.add(s.id);
    if (!str(s.name, 80)) errors.push(`${at}: "name" must be a non-empty string`);
    if (!STEP_ROLES.includes(s.role)) errors.push(`${at}: "role" must be guide, input, output, email, scan, fetch, document or external`);
    if (s.text !== undefined && (typeof s.text !== 'string' || s.text.length > 5000)) errors.push(`${at}: "text" must be a string of at most 5000 characters`);
    if (s.role === 'output' && !str(s.formId, 80)) errors.push(`${at}: a form step needs "formId"`);
    if (s.role === 'input' && !str(s.profileId, 120)) errors.push(`${at}: a page step needs "profileId"`);
    if (s.url !== undefined && !/^https?:\/\//.test(String(s.url))) errors.push(`${at}: "url" must be a web address`);
    if (s.role === 'email') for (const e of emailErrors(s.email, fields)) errors.push(`${at}: the email ${e}`);
    if (s.role === 'document') for (const e of documentErrors(s.document, fields)) errors.push(`${at}: the document ${e}`);
    if (s.role === 'external') for (const e of externalErrors(s.external, fields)) errors.push(`${at}: the external application step ${e}`);
    for (const e of annotationErrors(s.annotations, fields)) errors.push(`${at}: ${e}`);
    if (s.when !== undefined) for (const e of whenErrors(s.when, fields)) errors.push(`${at}: ${e}`);
    if (s.autoClipDelay !== undefined && !(Number.isInteger(s.autoClipDelay) && s.autoClipDelay >= 0 && s.autoClipDelay <= MAX_CLIP_DELAY)) errors.push(`${at}: "autoClipDelay" must be a whole number of milliseconds, at most ${MAX_CLIP_DELAY}`);
    if (s.role === 'scan') for (const e of scanErrors(s.scan, fields)) errors.push(`${at}: ${e}`);
    if (s.role === 'fetch') for (const e of fetchStepErrors(s.fetch, fields)) errors.push(`${at}: ${e}`);
    if (s.back !== undefined) {
      const to = isObj(s.back) ? doc.steps.findIndex((x) => isObj(x) && x.id === s.back.to) : -1;
      if (s.role !== 'guide') errors.push(`${at}: only a page to visit can go back to an earlier step`);
      else if (!isObj(s.back) || !str(s.back.to, 80)) errors.push(`${at}: "back" must be { to }, an earlier step's id`);
      else if (to < 0 || to >= i) errors.push(`${at}: "back.to" must be the id of a step before it`);
    }
    if (s.go !== undefined) {
      const f = fields[s.go?.field];
      if (!isObj(s.go) || !str(s.go.field, 80) || !isObj(s.go.to) || !Object.keys(s.go.to).length) errors.push(`${at}: "go" must be { field, to: { option: step id } }`);
      else if (!f || !Array.isArray(f.options)) errors.push(`${at}: "go.field" must be a field with options`);
      else for (const [k, to] of Object.entries(s.go.to)) {
        if (!f.options.includes(k)) errors.push(`${at}: "go.to" has "${k}", which isn’t one of ${s.go.field}’s options`);
        else if (typeof to !== 'string' || !later(to, i)) errors.push(`${at}: "go.to.${k}" must be the id of a step after it`);
      }
      if (s.back !== undefined) errors.push(`${at}: a step that goes back can’t have "go" as well`);
    }
    if (s.next !== undefined && (typeof s.next !== 'string' || !later(s.next, i))) errors.push(`${at}: "next" must be the id of a step after it`);
    if (s.end !== undefined && s.end !== true) errors.push(`${at}: "end" must be true when it is there`);
    // A stop for now: the flow goes no further than this step yet (docs/plans/graph-procedures.md).
    if (s.cut !== undefined && s.cut !== true) errors.push(`${at}: "cut" must be true when it is there`);
    if (s.next !== undefined && s.end !== undefined) errors.push(`${at}: a step has "next" or "end", not both`);
    // What the step sets as a case passes it (a procedure's sets): fields the flow has; on, an option of a question.
    if (s.sets !== undefined) {
      if (!Array.isArray(s.sets) || !s.sets.length || s.sets.length > 100) errors.push(`${at}: "sets" must be a list of 1 to 100 { field, to, on? }`);
      else s.sets.forEach((x, k) => {
        if (!isObj(x) || !str(x.field, 80) || typeof x.to !== 'string' || !fields[x.field]) errors.push(`${at}: "sets[${k}]" must be { field, to } with a field of the flow's`);
        else if (x.to.length > SET_TO_MAX) errors.push(`${at}: "sets[${k}].to" must be at most ${SET_TO_MAX} characters`);
        else if (x.on !== undefined && (!isObj(x.on) || !str(x.on.field, 80) || !Array.isArray(fields[x.on.field]?.options) || !fields[x.on.field].options.includes(x.on.answer))) errors.push(`${at}: "sets[${k}].on" must be { field, answer }, an option of a question`);
      });
    }
    if (s.wait !== undefined && (s.role !== 'guide' || !isObj(s.wait) || !Number.isInteger(s.wait.days) || s.wait.days < 1 || s.wait.days > MAX_WAIT || s.back !== undefined)) errors.push(`${at}: "wait" must be { days }, 1 to ${MAX_WAIT}, on a page to visit that doesn’t go back`);
    if (s.match !== undefined && !(Array.isArray(s.match) && s.match.every((m) => typeof m === 'string'))) errors.push(`${at}: "match" must be a list of URL patterns`);
    // A step on a route no case has taken yet, run by hand: the values it would clip, for the caseworker to type.
    if (s.notVisited !== undefined && s.notVisited !== true) errors.push(`${at}: "notVisited" must be true when it is there`);
    if (s.types !== undefined && !(s.notVisited === true && Array.isArray(s.types) && s.types.length <= 500 && s.types.every((k) => typeof k === 'string' && Object.hasOwn(fields, k)))) errors.push(`${at}: "types" must be a list of the flow's fields, on a step not visited yet`);
    if (s.choose !== undefined) {
      const ch = s.choose;
      if (s.role !== 'guide') errors.push(`${at}: only a page to visit can be where the caseworker chooses the case`);
      else if (!isObj(ch) || !str(ch.label, 80) || !str(ch.next, 80) || typeof ch.url !== 'string') errors.push(`${at}: "choose" must be { label, next, url }`);
      else {
        if (!doc.steps.some((x) => isObj(x) && x.id === ch.next && x !== s)) errors.push(`${at}: "choose.next" must be another step’s id`);
        for (const e of chooseTemplateErrors(ch.url)) errors.push(`${at}: choose a case: the next page’s address ${e}`);
      }
    }
    if (s.sources !== undefined && !(Array.isArray(s.sources) && s.sources.length <= MAX_SOURCES && s.sources.every((x) => isObj(x) && typeof x.text === 'string' && x.text.length <= 2000 && typeof x.url === 'string' && x.url.length <= 2000 && /^https?:\/\/[^\s/?#]+\S*$/i.test(x.url)))) errors.push(`${at}: "sources" must be a list of at most ${MAX_SOURCES} { text, url }, each url a web address`);
    if (s.links !== undefined) {
      if (!Array.isArray(s.links) || s.links.length > 12) { errors.push(`${at}: "links" must be a list of at most 12`); return; }
      s.links.forEach((l, j) => {
        if (!isObj(l) || !str(l.label, 80) || typeof l.url !== 'string') { errors.push(`${at}.links[${j}] must be { label, url }`); return; }
        for (const e of templateErrors(l.url, fields, patterns)) errors.push(`${at}.links[${j}]: the address ${e}`);
      });
    }
  });
  return errors;
}

/**
 * Problems with a fetch step's requests and where it goes next. Phase 1 builds GET only: POST is designed
 * (fetch-steps.md, Posting) but refused until a real case needs it.
 */
export const isListRequest = (r) => isObj(r?.each);
const ATTR = /^@[A-Za-z_:][-\w:.]*$/;
const KEYISH = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/** Problems with a fetch step's show (and its mark): exact matches only, so it can't do anything else. */
export function showErrors(show) {
  if (!isObj(show)) return ['"show" must be { type, where, label, columns }'];
  const out = [];
  if (!str(show.type, 40)) out.push('"show.type" must be the type of the rows to show');
  if (!isObj(show.where) || Object.keys(show.where).length > 8 || Object.entries(show.where).some(([k, v]) => !KEYISH.test(k) || typeof v !== 'string' || v.length > 200)) out.push('"show.where" must be { field: value }, exact matches only, at most 8');
  if (!str(show.label, 80)) out.push('"show.label" must be a non-empty string');
  if (!Array.isArray(show.columns) || show.columns.length > 8 || !show.columns.every((k) => KEYISH.test(String(k)))) out.push('"show.columns" must be a list of at most 8 field names');
  if (show.mark !== undefined) {
    const m = show.mark;
    if (!isObj(m)) out.push('"show.mark" must be { row, key, rowKey, text }');
    else {
      if (!str(m.row, 200)) out.push('"show.mark.row" must be a selector for the page’s rows');
      if (!KEYISH.test(String(m.key || ''))) out.push('"show.mark.key" must be a field of the shown rows');
      if (!ATTR.test(String(m.rowKey || ''))) out.push('"show.mark.rowKey" must be an attribute of the row, such as @data-id');
      if (!str(m.text, 40)) out.push('"show.mark.text" must be at most 40 characters');
      if (m.style !== undefined && typeof m.style !== 'string') out.push('"show.mark.style" must be text');
    }
  }
  return out;
}

export function fetchStepErrors(f, fields = {}) {
  if (!isObj(f) || !Array.isArray(f.requests) || !f.requests.length) return ['a fetch step needs at least one request'];
  const out = [];
  const fixed = f.requests.filter((r) => !isListRequest(r));
  if (fixed.length > MAX_REQUESTS) out.push(`a fetch step has at most ${MAX_REQUESTS} requests`);
  if (f.requests.length - fixed.length > 1) out.push('a fetch step has at most one list of links to fetch');
  if (f.show !== undefined) for (const e of showErrors(f.show)) out.push(e);
  const ids = new Set();
  f.requests.forEach((r, j) => {
    const at = `requests[${j}]`;
    if (!isObj(r)) { out.push(`${at} must be an object`); return; }
    if (!str(r.id, 80) || ids.has(r.id)) out.push(`${at}: "id" must be a unique string`);
    ids.add(r.id);
    if (!str(r.name, 80)) out.push(`${at}: "name" must be a non-empty string`);
    if (r.method !== undefined && r.method !== 'GET') out.push(`${at}: "method" must be GET (Power Loader doesn’t post forms yet)`);
    if (r.body !== undefined) out.push(`${at}: a GET request has no "body"`);
    if (!str(r.profileId, 120)) out.push(`${at}: needs the "profileId" of the page profile that reads it`);
    if (r.required !== undefined && typeof r.required !== 'boolean') out.push(`${at}: "required" must be true or false`);
    if (isListRequest(r)) {
      const e = r.each;
      if (!str(e.profileId, 120)) out.push(`${at}: "each.profileId" must be the page profile of the page with the links`);
      if (!KEYISH.test(String(e.list || ''))) out.push(`${at}: "each.list" must be the name of a list on that page`);
      if (!(Number.isInteger(e.max) && e.max >= 1 && e.max <= MAX_LIST)) out.push(`${at}: "each.max" must be a whole number from 1 to ${MAX_LIST}`);
      if (r.required === true) out.push(`${at}: a list of links can’t be required: a list can be empty`);
      if (r.url !== undefined) out.push(`${at}: a list of links takes its addresses from the page, so it has no "url"`);
      return;
    }
    if (typeof r.url !== 'string') out.push(`${at}: needs a "url"`);
    else for (const e of fetchTemplateErrors(r.url, fields)) out.push(`${at}: the address ${e}`);
  });
  if (f.then !== undefined) {
    const t = f.then;
    if (!isObj(t)) out.push('"then" must be { url, open }');
    else {
      if (t.open !== undefined && t.open !== 'ask') out.push('"then.open" must be ask (opening the next page by itself isn’t built yet)');
      if (t.url !== undefined) for (const e of templateErrors(t.url, fields)) out.push(`"then": the address ${e}`);
    }
  }
  return out;
}

export function validateTimelines(doc, fields = {}) {
  if (!isObj(doc) || doc.schema !== TIMELINES_SCHEMA || !Array.isArray(doc.timelines)) return [`timelines.json must be { schema: "${TIMELINES_SCHEMA}", timelines: [...] }`];
  const errors = [];
  const isDate = (k) => fields[k]?.type === 'date';
  doc.timelines.forEach((t, i) => {
    const at = `timelines[${i}]`;
    if (!isObj(t) || !str(t.id, 80) || !str(t.name, 80) || !Array.isArray(t.series)) { errors.push(`${at} must be { id, name, series: [...] }`); return; }
    t.series.forEach((s, j) => {
      const sat = `${at}.series[${j}]`;
      if (!isObj(s) || !str(s.id, 80) || !str(s.label, 80)) { errors.push(`${sat} must have an id and a label`); return; }
      if (!['bar', 'point'].includes(s.kind)) errors.push(`${sat}: "kind" must be bar or point`);
      if (!colourOk(s.colour)) errors.push(`${sat}: "colour" must be one of ${Object.keys(COLOURS).join(', ')} or #rrggbb`);
      if (s.shape !== undefined && !SHAPES.includes(s.shape)) errors.push(`${sat}: "shape" must be one of ${SHAPES.join(', ')}`);
      const src = s.source;
      if (!isObj(src)) { errors.push(`${sat}: "source" must be an object`); return; }
      if (src.group !== undefined) {
        if (!str(src.profile, 120) || !/^tl_[A-Za-z0-9]+$/.test(String(src.group))) errors.push(`${sat}: a page source is { profile, group: "tl_…" }`);
      } else if (s.kind === 'bar') {
        if (!isDate(src.start) || (src.end !== undefined && !isDate(src.end))) errors.push(`${sat}: "start" and "end" must be date fields`);
      } else if (!isDate(src.at)) errors.push(`${sat}: "at" must be a date field`);
    });
  });
  return errors;
}

// ------------------------------------------------------------------ steps in a case

const matchUrl = (m, url) => !!globalThis.PowerLoaderExtract?.matchUrl(m, url);

/**
 * The step this page is, if any: a page to visit by its address, a page to clip or a form by its profile. With a
 * case, of the steps this page is (two steps of a procedure can read one page), the first the case hasn't done
 * or skipped, else the first.
 */
export function stepForPage(lib, url, c = null) {
  if (!url) return null;
  const isPage = (s) => {
    if ((s.role === 'guide' || s.role === 'fetch') && s.match?.length && matchUrl(s.match, url)) return true;
    if (s.role === 'input') {
      const p = lib.profiles.find((x) => x.id === s.profileId);
      if (p && matchUrl(p.match, url)) return true;
    }
    if (s.role === 'output') {
      const form = lib.forms[s.formId];
      const fill = lib.fill.find((p) => p.id === form?.fill) || lib.fill.find((p) => p.form?.id === s.formId);
      if ((fill && matchUrl(fill.match, url)) || (form?.url && url.startsWith(form.url))) return true;
    }
    return false;
  };
  const all = (lib.steps || []).filter(isPage);
  return (c && all.find((s) => !['done', 'skipped'].includes(stepStatus(c, s, lib)))) || all[0] || null;
}

/**
 * Is a step with a condition needed for this case? true, false, or null (not judged yet). A value can't be
 * called missing before the pages that give it have been looked at, so a step is judged once every step before
 * it is done or not needed; from then on afresh each time, so a value removed later brings the step back.
 * With a list, every condition must hold: one that doesn't makes the step not needed, one not judged leaves it
 * not judged. A step without a condition is always needed.
 */
export function stepNeeded(c, lib, step) {
  const list = conditionsOf(step?.when);
  if (!list.length) return true;
  const steps = lib?.steps || [];
  const before = steps.slice(0, Math.max(0, steps.indexOf(step)));
  if (!before.every((x) => ['done', 'skipped'].includes(stepStatus(c, x, lib)))) return null;
  const today = todayIso();
  const holds = list.map((w) => conditionHolds(c, lib, w, today));
  return holds.includes(false) ? false : holds.includes(null) ? null : true;
}

// ------------------------------------------------------------------ a graph: the case's way (docs/plans/graph-procedures.md)


const setKeysKept = new WeakMap();
/** The fields a graph's steps set (a procedure's sets): a Set, kept for each copy of the steps. */
export function setKeysOf(lib) {
  if (!lib || typeof lib !== 'object') return new Set();
  if (!setKeysKept.has(lib)) setKeysKept.set(lib, new Set((lib.steps || []).flatMap((s) => (Array.isArray(s?.sets) ? s.sets.map((x) => x?.field) : [])).filter((k) => typeof k === 'string')));
  return setKeysKept.get(lib);
}

// The answers a step's go can have, in order: its own, then its field's options. A bookmark keeps an answer as its
// place in this list (wayAnswers()), never its words.
const optionsOf = (lib, go) => [...new Set([...Object.keys(isObj(go?.to) ? go.to : {}), ...(lib.fields?.[go?.field]?.options || [])])];
// Not settled: the case has a value for the decision, but not one to go by yet (values in conflict).
const UNSETTLED = Symbol('unsettled');
// The answer a step's go is by: the option of its field the case has; '' when the case has a value that is none of
// the step's (the step's own way); null when the case has no value yet; UNSETTLED when its values are in conflict.
function answerFor(c, lib, go) {
  if (conditionHolds(c, lib, { field: go.field, is: 'present' }) !== true) return null;
  const holds = optionsOf(lib, go).map((o) => [o, conditionHolds(c, lib, { field: go.field, is: 'equals', value: o })]);
  const found = holds.find(([, h]) => h === true);
  if (found) return found[0];
  return holds.some(([, h]) => h === null) ? UNSETTLED : '';
}
const known = (a) => (a === UNSETTLED ? null : a);

const ways = new WeakMap(); // case → { lib, key, way }
/**
 * The case's way through a graph's steps: from the first, each step's go by the case's answer, else its next, its end
 * or the step after it. { on: Set of the step ids on it, stopped: the index of a step whose answer the case doesn't
 * have yet (the way after it isn't known), or -1, sets: Map field → value, what the steps on the way set }. A
 * decision whose answer the case no longer has (a case resumed from a bookmark has no values) goes as the case's path
 * says it went (c.path: the ids of the steps on its way), and what it set is worked out again from it.
 */
export function caseWay(c, lib) {
  const steps = lib?.steps || [];
  // The way depends only on the values the case's decisions read, worked out or not: those (clips by their values, as
  // a clip taken again keeps its id), what the caseworker left out, the way a bookmark kept, and today.
  const key = JSON.stringify([c.manual || {}, c.resolved || {}, c.resolvedOn || {}, (c.clips || []).map((x) => [x.id, x.revision || 0, x.values || {}]), c.excluded || [], c.lists || {}, c.listsBefore || {}, c.path || [], c.pathAnswers || {}, todayIso()]);
  const memo = ways.get(c);
  if (memo && memo.lib === lib && memo.key === key) return memo.way;
  const at = new Map(steps.map((s, i) => [s.id, i]));
  const path = Array.isArray(c.path) ? c.path : [];
  // The answers a bookmark kept, by their place among each decision's answers (resumeSteps()).
  const kept = isObj(c.pathAnswers) ? c.pathAnswers : {};
  const on = new Set();
  // The answer each decision on the way was taken by: step id → answer ('' for the step's own way); and by field,
  // for a step's sets that depend on an earlier decision's answer.
  const answers = new Map();
  const byField = new Map();
  let stopped = -1;
  // What the steps on the way have set so far (a procedure's sets, version 3): field → value. Decisions on the way
  // are judged with them, through a view of the case that has them (case.js ownState()).
  const sets = new Map();
  const view = Object.create(c);
  view.setOnWay = sets;
  const setFrom = (s, answerOf) => {
    for (const x of Array.isArray(s.sets) ? s.sets : []) {
      if (!isObj(x) || typeof x.field !== 'string') continue;
      if (x.on && answerOf(x.on.field) !== x.on.answer) continue;
      sets.set(x.field, x.to);
    }
  };
  for (let i = 0; i >= 0 && i < steps.length;) {
    const s = steps[i];
    on.add(s.id);
    // A stop for now: the case's way ends here, and the caseworker carries on with the procedure.
    if (s.cut === true) break;
    const own = s.end === true ? -1 : typeof s.next === 'string' && at.has(s.next) ? at.get(s.next) : i + 1;
    let to = own;
    // The answer this step's own question has, as the case has it or as its path went (null: not known).
    let taken = null;
    if (isObj(s.go) && isObj(s.go.to)) {
      const answer = answerFor(view, lib, s.go);
      // In conflict: the walk stops here and the step asks, rather than take a way the case may not go.
      if (answer === UNSETTLED) { setFrom(s, (f) => known(answerFor(view, lib, { field: f, to: {} })) || byField.get(f) || null); stopped = i; break; }
      const options = optionsOf(lib, s.go);
      const keptAt = Object.hasOwn(kept, s.id) && Number.isInteger(kept[s.id]) ? kept[s.id] : null;
      if (answer === null && keptAt !== null && keptAt >= -1 && keptAt < options.length && path.includes(s.id)) {
        // As the bookmark kept it: the answer itself, so the sets of the answer given are set again.
        taken = keptAt === -1 ? '' : options[keptAt];
        if (Object.hasOwn(s.go.to, taken) && at.has(s.go.to[taken])) to = at.get(s.go.to[taken]);
      } else if (answer === null) {
        // As the case's path went: of the steps this one can go on to, the first the path has after it.
        const from = path.indexOf(s.id);
        const ways2 = [...new Set([...Object.values(s.go.to), own === -1 ? null : steps[own]?.id])].filter((id) => id && path.indexOf(id) > from);
        const went = from < 0 ? null : ways2.sort((a, b) => path.indexOf(a) - path.indexOf(b))[0];
        if (!went) { setFrom(s, (f) => known(answerFor(view, lib, { field: f, to: {} })) || byField.get(f) || null); stopped = i; break; }
        to = at.get(went);
        taken = Object.keys(s.go.to).find((k) => s.go.to[k] === went) ?? null;
      } else {
        taken = answer;
        if (Object.hasOwn(s.go.to, answer) && at.has(s.go.to[answer])) to = at.get(s.go.to[answer]);
      }
      if (taken !== null) { answers.set(s.id, taken); byField.set(s.go.field, taken); }
    }
    setFrom(s, (f) => (isObj(s.go) && f === s.go.field && taken !== null ? taken : known(answerFor(view, lib, { field: f, to: {} })) || byField.get(f) || null));
    // Only ever on to a later step (validateSteps()), so the walk ends.
    if (to !== -1 && to <= i) break;
    i = to;
  }
  const way = { on, stopped, sets, answers };
  ways.set(c, { lib, key, way });
  return way;
}

/**
 * Is a step on the case's way through a graph? true; false (the way has gone past it, or ended); null (not known yet:
 * the way stops at a decision before it, not answered yet). Always true for steps that aren't a graph.
 */
export function onCaseWay(c, lib, step) {
  const way = caseWay(c, lib);
  if (way.on.has(step.id)) return true;
  return way.stopped >= 0 && (lib.steps || []).indexOf(step) > way.stopped ? null : false;
}

/** The ids of the steps on the case's way so far, in order: what a bookmark keeps (c.path) for a graph. */
export const casePath = (c, lib) => (lib?.steps || []).filter((s) => caseWay(c, lib).on.has(s.id)).map((s) => s.id);

/**
 * The answer each decision on the case's way was taken by, as a bookmark keeps it (c.pathAnswers): step id → its
 * place among the decision's answers (optionsOf()), -1 for a value none of them (the step's own way). Numbers only:
 * no words of the case's, and on Resume the sets of the answer given are set again.
 */
export function wayAnswers(c, lib) {
  const byId = new Map((lib.steps || []).map((s) => [s.id, s]));
  const out = {};
  for (const [id, taken] of caseWay(c, lib).answers) {
    const i = taken === '' ? -1 : optionsOf(lib, byId.get(id)?.go).indexOf(taken);
    if (i >= -1 && !(taken !== '' && i === -1)) out[id] = i;
  }
  return out;
}

/**
 * The decision a step asks for the case's way to go on: in a graph, the field of the step the way stops at (its go,
 * which the case has no answer for yet), else null. Asked on the step, done or not.
 */
export function wayQuestion(c, lib, step) {
  if (!isObj(step?.go)) return null;
  return caseWay(c, lib).stopped === (lib.steps || []).indexOf(step) ? step.go.field : null;
}

/** What a step where the flow stops for now says. */
export const CUT_TEXT = 'This flow stops here for now. Carry on with the procedure, from its words here, then finish the case.';
/** Is the step one where the flow stops for now (steps.json `cut: true`)? */
export const isCutStep = (s) => s?.cut === true;

/** What a step not on the case's way says, when no answer of the case's can be named. */
export const NOT_ON_WAY = 'The case’s answers go another way.';

/**
 * Why a step the case's answers went past isn't needed: the last answer before it that took the case another way,
 * "This case answered No at “Eligible?”".
 */
function offWayWhy(c, lib, step) {
  const steps = lib?.steps || [];
  const way = caseWay(c, lib);
  const i = steps.indexOf(step);
  const decision = steps.slice(0, Math.max(0, i)).reverse().find((s) => way.answers.has(s.id));
  if (!decision) return NOT_ON_WAY;
  const answer = way.answers.get(decision.id);
  const name = decision.name || 'a question';
  return answer ? `This case answered ${answer} at “${name}”.` : `This case’s answer at “${name}” goes another way.`;
}

/**
 * Why a step isn't needed, for the caseworker: that the case's answers went another way (the answer, and where), or
 * the first of its conditions that doesn't hold, and what the case has. label(key) names a field or ref.
 */
export function notNeededWhy(c, lib, step, label) {
  if (onCaseWay(c, lib, step) === false) return offWayWhy(c, lib, step);
  const w = conditionsOf(step?.when).find((x) => conditionHolds(c, lib, x) === false);
  if (!w) return '';
  const what = label(w.field);
  if (w.is === 'missing') return `Only when the case has no ${what}. This case has one.`;
  if (w.is === 'present') return `Only when the case has a ${what}. This case has none.`;
  const has = (k) => { const st = fieldState(c, lib, k); return `${label(k)} ${display(lib.fields?.[k], st.normalised ?? st.value)}`; };
  // A comparison, or an "either … or": the words for it, and what the case has.
  if (isCompare(w) || isAny(w)) {
    const keys = isAny(w) ? [...new Set(w.any.flatMap((x) => (x.field ? [x.field] : [])))] : [w.field];
    return `Only when ${isAny(w) ? `either ${w.any.map((x) => conditionWords(c, lib, x).replace(/^./, (ch) => ch.toLowerCase())).join(', or ')}` : `the case’s ${what} is ${conditionWords(c, lib, w).replace(/^./, (ch) => ch.toLowerCase())}`}. This case has ${keys.map(has).join(', ')}.`;
  }
  const st = fieldState(c, lib, w.field);
  return `Only when the case’s ${what} is ${w.value}. This case’s is ${st.normalised ?? st.value}.`;
}

/**
 * 'done' | 'filled' | 'todo' | 'skipped'. A page is done once clipped, a form once submitted, any step once marked
 * done: an email once it's opened in the email app, a scan once what it read is added to the case. With the
 * case's library (lib), a step whose condition says it isn't needed, and that hasn't been done, is 'skipped';
 * one the caseworker chose to do anyway (c.steps[id].wanted) is judged as any other.
 */
export function stepStatus(c, step, lib = null) {
  if (c.steps?.[step.id]?.done) return 'done';
  const own = stepStatusOwn(c, step);
  if (own === 'done' || !lib || c.steps?.[step.id]?.wanted) return own;
  // In a graph, a step not on the case's way isn't needed, as one whose condition doesn't hold.
  if (onCaseWay(c, lib, step) === false) return 'skipped';
  if (!conditionsOf(step.when).length) return own;
  return stepNeeded(c, lib, step) === false ? 'skipped' : own;
}

function stepStatusOwn(c, step) {
  // Choosing the case is done once the case has its reference, from the case opened or typed.
  if (step.role === 'guide' && step.choose) return c.ref ? 'done' : 'todo';
  if (step.role === 'input') return c.clips.some((cl) => cl.profile?.id === step.profileId) ? 'done' : 'todo';
  if (step.role === 'output') return c.submitted?.[step.formId] ? 'done' : c.filled?.[step.formId] ? 'filled' : 'todo';
  if (step.role === 'fetch') {
    // A step with a list of links is done once a run has finished, whatever it found (the runner marks it):
    // an empty list never gives a clip.
    if ((step.fetch?.requests || []).some(isListRequest)) return 'todo';
    // Done once every required request's page is in the case, fetched or clipped by hand; with none required, all of them.
    const reqs = step.fetch?.requests || [];
    const need = reqs.some((r) => r.required !== false) ? reqs.filter((r) => r.required !== false) : reqs;
    return need.length && need.every((r) => c.clips.some((cl) => cl.profile?.id === r.profileId)) ? 'done' : 'todo';
  }
  return 'todo';
}

/** The step to show: the one this page is, else the first not done. { step, index, here } or null. */
export function currentStep(c, lib, url) {
  const steps = lib.steps || [];
  const here = stepForPage(lib, url, c);
  if (here) return { step: here, index: steps.indexOf(here), here: true };
  // The first step on the case's way not done; past a decision not answered yet, that decision's step.
  let i = steps.findIndex((s) => !['done', 'skipped'].includes(stepStatus(c, s, lib)) && onCaseWay(c, lib, s) === true);
  if (i < 0) i = caseWay(c, lib).stopped;
  return i < 0 ? null : { step: steps[i], index: i, here: false };
}

export const sameAddress = (a, b) => !!a && !!b && String(a).split('#')[0] === String(b).split('#')[0];

/**
 * The open step: the one the caseworker chose, else the one this page is, else the first not done.
 * { step, index, here, chosen } or null when every step is done and none is chosen.
 */
export function openStep(c, lib, { url, chosen = null } = {}) {
  const steps = lib.steps || [];
  const auto = currentStep(c, lib, url);
  const pick = chosen && steps.find((s) => s.id === chosen);
  if (pick && pick.id !== auto?.step.id) return { step: pick, index: steps.indexOf(pick), here: false, chosen: true };
  return auto ? { ...auto, chosen: false } : null;
}

/** What a step whose address has a part no value fills ({*}) says. */
export const OPEN_YOURSELF = 'Open this page yourself: its address can’t be made for a case.';

/** Where a step's page is for this case: { url, missing } (url null when it needs a value the case lacks, or has none). */
export function stepUrl(c, lib, step, vars = caseVars(c, lib)) {
  const tpl = stepAddress(lib, step);
  return tpl ? fillTemplate(tpl, vars) : { url: null, missing: [] };
}

/** The step after this one that isn't done, or any step not done; null when there is none. */
export function nextStepAfter(c, lib, step) {
  const steps = lib.steps || [];
  const i = steps.indexOf(step);
  // Only a step known to be on the case's way: one past a decision not answered yet isn't next.
  const open = (x) => !['done', 'skipped'].includes(stepStatus(c, x, lib)) && onCaseWay(c, lib, x) === true;
  return steps.slice(i + 1).find(open) || steps.find((x) => open(x) && x.id !== step.id) || null;
}

/**
 * The open step's one main button, as data: always the next thing to do. A pure function of the case, the
 * library and the page in view (docs/plans/flow-steps-ux.md at v1.1.0, step 4).
 *   info: what the page in view is to the case ({ kind: 'source' | 'form' | 'confirm' | …, profileId?, formId? })
 *   chosen: the step the caseworker opened, if any; blocked(step): its page is one the site rules block
 *   navigable(url): the site rules let Power Loader open it
 * { kind, label, stepId, url?, missing?, text?, linkIndex? } or null for no main button. kind is one of
 * 'go' (to the step's page), 'needs' (its address needs a value the case lacks: no button), 'clip', 'fill',
 * 'on-page' (the step is done on the page: no button, text says what), 'link' (a page to visit's first link),
 * 'email', 'document', 'external', 'fetch', 'yourself' (its address has a part no value fills: no button, text says to open it), 'next' (to the next step not done), 'finish', 'blocked' (no button), 'back' (go back to toId: goBack())
 * 'carry-on' (a step that has gone back the most times, or a wait that is over: mark it done), 'wait' (start a
 * wait: startWait()) and 'waiting' (a wait started, until its date: no button, text says when).
 */
export function nextStepAction(c, lib, { url = null, info = {}, chosen = null, blocked = () => false, navigable = () => true } = {}) {
  const cur = openStep(c, lib, { url, chosen });
  const vars = caseVars(c, lib);
  if (!cur) return info?.kind === 'confirm' ? null : { kind: 'finish', label: 'Finish case', stepId: null };
  const s = cur.step;
  const st = stepStatus(c, s, lib);
  const base = { stepId: s.id };
  // A step that isn't needed counts as done for Next; opened, it has Do it anyway, an ordinary button. Its own
  // page still counts: the page in view is always the open step, and can be clipped or filled.
  if (st === 'done' || (st === 'skipped' && !cur.here)) {
    // Done, and the case's way goes on by its answer, not given yet: the step asks it; no button until then.
    if (wayQuestion(c, lib, s)) return null;
    const next = nextStepAfter(c, lib, s);
    if (!next) return info?.kind === 'confirm' ? null : { kind: 'finish', label: 'Finish case', ...base };
    const at = stepUrl(c, lib, next, vars);
    return { kind: 'next', label: `Next: ${next.name}`, ...base, nextId: next.id, url: at.url && navigable(at.url) && !sameAddress(at.url, url) ? at.url : null };
  }
  // Where the flow stops for now: nothing more to do in Power Loader; the case finishes from here.
  if (isCutStep(s)) return { kind: 'finish', label: 'Finish case', text: CUT_TEXT, cut: true, ...base };
  // A wait: started by the caseworker, then the date to check again; once it has come, Carry on.
  if (isWaitStep(s)) {
    const w = waitOf(c, s);
    if (!w) return { kind: 'wait', label: `Wait until ${display({ type: 'date' }, addDays(todayIso(), s.wait.days))}`, ...base };
    if (w.until > todayIso()) return { kind: 'waiting', label: '', text: `Check again on ${display({ type: 'date' }, w.until)}.`, until: w.until, ...base };
    return { kind: 'carry-on', label: 'Carry on', ...base };
  }
  // A step that goes back, once it is needed: Go back to its target; after the most rounds, Carry on past it.
  if (isBackStep(s)) {
    const range = backRange(lib, s);
    if (!range || stepNeeded(c, lib, s) !== true) return null;
    if (roundsFrom(c, s.id) >= MAX_ROUNDS) return { kind: 'carry-on', label: 'Carry on', ...base };
    return { kind: 'back', label: `Go back to ${range.target.name}`, ...base, toId: range.target.id };
  }
  if (blocked(s)) return { kind: 'blocked', label: '', ...base };
  if (cur.here) {
    if (st === 'skipped' && !['input', 'output'].includes(s.role)) {
      const next = nextStepAfter(c, lib, s);
      return next ? { kind: 'next', label: `Next: ${next.name}`, ...base, nextId: next.id, url: null } : { kind: 'finish', label: 'Finish case', ...base };
    }
    if (s.role === 'input') return info?.kind === 'source' && info.profileId === s.profileId ? { kind: 'clip', label: 'Clip this page', ...base } : null;
    if (s.role === 'output') {
      if (st === 'filled') return { kind: 'on-page', label: '', text: 'On the page: check every box, complete anything empty, then submit it yourself.', ...base };
      return info?.kind === 'form' && info.formId === s.formId ? { kind: 'fill', label: 'Fill this form', ...base } : null;
    }
    if (s.role === 'guide') return { kind: 'on-page', label: '', text: s.choose ? 'On the page: open the case you’re picking up.' : 'This step is done on the page.', ...base };
    if (s.role === 'fetch') return { kind: 'fetch', label: 'Fetch', ...base };
  }
  if (s.role === 'email') return { kind: 'email', label: 'Open in your email app', ...base };
  if (s.role === 'document') return { kind: 'document', label: 'Make the document', ...base };
  if (s.role === 'external') return { kind: 'external', label: enteredLabel(s), ...base };
  if (s.role === 'scan') return null;
  const own = stepUrl(c, lib, s, vars);
  if (own.url) {
    const link = (s.links || []).find((l) => sameAddress(fillTemplate(l.url, vars).url, own.url));
    return navigable(own.url) ? { kind: 'go', label: link?.label || `Go to ${s.name}`, url: own.url, ...base } : { kind: 'blocked', label: '', ...base };
  }
  if (own.missing.length) return { kind: 'needs', label: '', missing: own.missing, ...base };
  // Its address has a part no value fills ({*}): the caseworker opens the page themselves.
  if (own.unknown) return { kind: 'yourself', label: '', text: OPEN_YOURSELF, ...base };
  if (s.role === 'guide' && (s.links || []).length) {
    const f = fillTemplate(s.links[0].url, vars);
    if (f.url) return navigable(f.url) ? { kind: 'link', label: s.links[0].label, url: f.url, linkIndex: 0, ...base } : { kind: 'blocked', label: '', ...base };
    if (f.unknown) return { kind: 'yourself', label: '', text: OPEN_YOURSELF, ...base };
    return { kind: 'needs', label: '', missing: f.missing, ...base };
  }
  return null;
}

/** An external step's main button: Entered in its application. */
export const enteredLabel = (s) => (String(s?.external?.system || '').trim() ? `Entered in ${s.external.system.trim()}` : 'Entered in the application');

// ------------------------------------------------------------------ carrying on by itself (graph flows only)

/** What Power Loader does by itself (docs/plans/graph-procedures.md, "Auto-advance"). */
export const AUTO_KINDS = ['next', 'go'];

/**
 * May the open step's main action (nextStepAction()) run by itself, with no one pressing it? Only Next and Go to,
 * and only onto a step that is grounded: one not visited yet (by hand) is the caseworker's, as are a decision, a
 * form to fill, an email, a document to make, an external application, a wait, going back, a stop and finishing,
 * which are never run by themselves. A page made by hand counts as grounded.
 */
export function runsByItself(c, lib, a) {
  if (!a || !AUTO_KINDS.includes(a.kind)) return false;
  const byId = new Map((lib.steps || []).map((s) => [s.id, s]));
  const to = byId.get(a.kind === 'next' ? a.nextId : a.stepId);
  if (!to || to.notVisited === true || isCutStep(to) || isWaitStep(to) || isBackStep(to)) return false;
  // Go to: only a page Power Loader then reads by itself, or one whose step is already done.
  if (a.kind === 'go' && !['input', 'fetch'].includes(to.role) && stepStatus(c, to, lib) !== 'done') return false;
  return true;
}

/**
 * Is the step one whose page Power Loader clips by itself on arrival, when it carries on by itself: a page to read
 * that is grounded. (Auto-clip, a setting of its own, clips any recognised page.)
 */
export function clipsByItself(lib, s) {
  return !!s && s.role === 'input' && s.notVisited !== true;
}

// ------------------------------------------------------------------ going back: rounds (docs/plans/procedure-loops.md)

// ------------------------------------------------------------------ waiting (docs/plans/worked-out-logic.md)

/** Is the step a wait (steps.json `wait: { days }`)? */
export const isWaitStep = (s) => s?.role === 'guide' && isObj(s.wait) && Number.isInteger(s.wait.days);
/** The case's wait at a step, once started: { at, until } (until an ISO date), else null. */
export const waitOf = (c, s) => (isObj(c?.steps?.[s?.id]?.waiting) && ISO.test(c.steps[s.id].waiting.until) ? c.steps[s.id].waiting : null);
/** Start the wait at a step: the case is to be checked again its days from today. Going back to it starts it again. */
export function startWait(c, step, at = new Date().toISOString(), today = todayIso()) {
  // on: the day it started here, as until is (a time in UTC can be the day before).
  c.steps = { ...(c.steps || {}), [step.id]: { waiting: { at, on: today, until: addDays(today, step.wait.days) } } };
  return c.steps[step.id].waiting;
}
/** The wait the case is in now: the open step's, started and not over. { step, until } or null. */
export function caseWaiting(c, lib, today = todayIso()) {
  const s = (lib?.steps || []).find((x) => isWaitStep(x) && !['done', 'skipped'].includes(stepStatus(c, x, lib)) && waitOf(c, x));
  return s && waitOf(c, s).until > today ? { step: s, until: waitOf(c, s).until } : null;
}

/** The most rounds one step can start: after them, it says so and Next carries on past it. */
export const MAX_ROUNDS = 10;
/** Does the step go back to an earlier one? */
export const isBackStep = (s) => s?.role === 'guide' && isObj(s.back);
/** The case's round now: 1, then one more each time a step went back. */
export const roundOf = (c) => 1 + (Array.isArray(c?.rounds) ? c.rounds.length : 0);
/** How many times this step has gone back in this case. */
export const roundsFrom = (c, id) => (Array.isArray(c?.rounds) ? c.rounds.filter((r) => r?.from === id).length : 0);

/**
 * What going back from a step does: the step gone back to (target) and every step from it to this one, in order
 * (steps). null when the step doesn't go back, or its target isn't a step before it.
 */
export function backRange(lib, step) {
  const steps = lib?.steps || [];
  const i = steps.indexOf(step);
  const t = isBackStep(step) ? steps.findIndex((x) => x.id === step.back.to) : -1;
  return t < 0 || t >= i ? null : { target: steps[t], steps: steps.slice(t, i + 1) };
}

// The pages a step reads with (their profiles), for the clips it gave.
const profilesOf = (s) => (s.role === 'input' ? [s.profileId] : s.role === 'fetch' ? (s.fetch?.requests || []).flatMap((r) => [r.profileId, r.each?.profileId]) : []).filter(Boolean);
// The decision fields a step's conditions compare (it is under them), and in a graph the one its go asks.
const underOf = (s) => conditionsOf(s.when).filter((w) => w?.is === 'equals' && typeof w.field === 'string').map((w) => w.field);
const decisionsOf = (s) => [...underOf(s), ...(isObj(s.go) && typeof s.go.field === 'string' ? [s.go.field] : [])];

/**
 * Go back from a step to its target: a new round. Every step from the target to this one is open again, and what
 * those steps gave the case is kept with the round, as history, no longer counted: their clips, their forms' fills
 * and submissions, their marks, and the typed values of the fields only they give (a value their pages read that
 * no other step's page reads, a value a step not visited yet asks to be typed, and the answer to a decision first
 * asked among them that the target isn't under). Returns the round, { n, at, from, to, steps, clips, manual,
 * filled, submitted, marks }. Throws when the step can't go back.
 */
export function goBack(c, lib, stepId, at = new Date().toISOString()) {
  const step = (lib?.steps || []).find((s) => s.id === stepId);
  const range = step ? backRange(lib, step) : null;
  if (!range) throw new Error('This step has no earlier step to go back to');
  if (roundsFrom(c, step.id) >= MAX_ROUNDS) throw new Error(`This step has gone back ${MAX_ROUNDS} times, the most a step can`);
  const steps = lib.steps;
  const ids = new Set(range.steps.map((s) => s.id));
  const inRange = (s) => ids.has(s.id);
  const profiles = new Set(range.steps.flatMap(profilesOf));
  const clips = c.clips.filter((cl) => profiles.has(cl.profile?.id) || ids.has(cl.via?.stepId) || ids.has(cl.stepId));
  // Typed values of the fields only these steps give.
  const readElsewhere = new Set(steps.filter((s) => !inRange(s)).flatMap(profilesOf).flatMap((pid) => Object.keys(lib.profiles?.find((p) => p.id === pid)?.fields || {})));
  const keys = new Set([...profiles].flatMap((pid) => Object.keys(lib.profiles?.find((p) => p.id === pid)?.fields || {})).filter((k) => !readElsewhere.has(k)));
  for (const s of range.steps) for (const k of Array.isArray(s.types) ? s.types : []) keys.add(k);
  const start = steps.indexOf(range.target);
  const outer = new Set([...steps.slice(0, start).flatMap(decisionsOf), ...underOf(range.target)]);
  for (const s of range.steps) for (const k of decisionsOf(s)) if (!outer.has(k)) keys.add(k);
  const manual = {};
  for (const k of keys) if (c.manual && Object.hasOwn(c.manual, k)) { manual[k] = c.manual[k]; delete c.manual[k]; }
  const forms = new Set(range.steps.filter((s) => s.role === 'output').map((s) => s.formId));
  const filled = {};
  const submitted = {};
  for (const f of forms) {
    if (c.filled && Object.hasOwn(c.filled, f)) { filled[f] = c.filled[f]; delete c.filled[f]; }
    if (c.submitted && Object.hasOwn(c.submitted, f)) { submitted[f] = c.submitted[f]; delete c.submitted[f]; }
  }
  const marks = {};
  for (const id of ids) if (c.steps && Object.hasOwn(c.steps, id)) marks[id] = c.steps[id];
  c.steps = Object.fromEntries(Object.entries(c.steps || {}).filter(([id]) => !ids.has(id)));
  c.clips = c.clips.filter((cl) => !clips.includes(cl));
  // The way a resumed case went (c.path) holds up to the target: from it on, the case's answers in this round say.
  if (Array.isArray(c.path) && c.path.includes(range.target.id)) c.path = c.path.slice(0, c.path.indexOf(range.target.id) + 1);
  // Its answers too: from the target on, each decision is asked again.
  if (isObj(c.pathAnswers)) {
    const before = new Set(Array.isArray(c.path) ? c.path.slice(0, -1) : []);
    c.pathAnswers = Object.fromEntries(Object.entries(c.pathAnswers).filter(([id]) => before.has(id) && id !== range.target.id));
  }
  // A list's values these steps read or ask to be typed (lib/lists.js): kept in their rows, and the next round's go in
  // a new row, the next item's. Nothing else of the case's lists changes.
  const read = [...profiles].flatMap((pid) => Object.keys(lib.profiles?.find((p) => p.id === pid)?.fields || {}));
  closeRows(c, [...new Set([...read, ...range.steps.flatMap((s) => (Array.isArray(s.types) ? s.types : []))].map((k) => itemOf(lib, k)).filter(Boolean))]);
  const round = { n: roundOf(c) + 1, at, from: step.id, to: range.target.id, steps: [...ids], clips, manual, filled, submitted, marks };
  c.rounds = [...(Array.isArray(c.rounds) ? c.rounds : []), round];
  return round;
}

export function markStep(c, id, done, at = new Date().toISOString()) {
  c.steps = { ...(c.steps || {}) };
  // A wait keeps its dates: Not done yet on a wait that is over doesn't start it again from today.
  const waiting = c.steps[id]?.waiting;
  if (done) c.steps[id] = { done: true, at, ...(waiting ? { waiting } : {}) };
  else if (waiting) c.steps[id] = { waiting };
  else delete c.steps[id];
}

/** Do it anyway: a step that isn't needed is opened as a normal step for this case. */
export function wantStep(c, id) {
  c.steps = { ...(c.steps || {}), [id]: { wanted: true } };
}

/** Where a step's own page is, for "Open it": a page to visit's (or a fetch step's trigger) address, a form's, or a page's link pattern. */
/**
 * A page to clip that one case's values are read from, at an address with no {name}: the same page for every case
 * (a search, an app that keeps its place to itself), where the caseworker finds the case. Not a list or inbox page
 * (only rows), and not a step with an address of its own.
 */
export function sameForEveryCase(lib, step) {
  if (step.role !== 'input') return false;
  const p = lib.profiles.find((x) => x.id === step.profileId);
  if (!p?.urlPattern || linkNames(p.urlPattern).length || linkUnknown(p.urlPattern)) return false;
  return Object.entries(p.fields || {}).some(([k, v]) => typeof v === 'string' && lib.fields[k]);
}

export function stepAddress(lib, step) {
  if (step.role === 'guide' || step.role === 'fetch') return step.url || '';
  if (OFF_PAGE_STEPS.includes(step.role)) return '';
  if (step.role === 'output') return lib.forms[step.formId]?.url || '';
  return lib.profiles.find((p) => p.id === step.profileId)?.urlPattern || '';
}

// ------------------------------------------------------------------ timeline series in a case

const dateValue = (c, lib, k) => {
  if (!k || !lib.fields[k]) return null;
  const st = fieldState(c, lib, k);
  return settled(st.status) && st.valid !== false && ISO.test(String(st.value)) ? String(st.value) : null;
};

/**
 * The lanes of a defined timeline for this case: each series with its bars or pointers.
 * { id, label, kind, colour, shape, gaps, bars: [{ id, label, start, end, clipId }], points: [{ id, label, at, clipId }] }
 */
export function seriesLanes(c, lib, def) {
  return def.series.map((s) => {
    const lane = { id: s.id, label: s.label, kind: s.kind, colour: colourOf(s.colour), shape: s.shape || 'circle', gaps: s.kind === 'bar' && s.gaps !== false, bars: [], points: [] };
    const src = s.source || {};
    if (src.group) {
      for (const cl of c.clips) {
        for (const r of cl.records || []) {
          if (r.group !== src.group) continue;
          const label = String(r.label || s.label).slice(0, 80);
          if (s.kind === 'bar' && ISO.test(r.start || '')) lane.bars.push({ id: `${cl.id}:${r.id}`, label, start: r.start, end: ISO.test(r.end || '') ? r.end : null, clipId: cl.id, approx: false });
          if (s.kind === 'point' && ISO.test(r.at || '')) lane.points.push({ id: `${cl.id}:${r.id}`, label, at: r.at, clipId: cl.id });
        }
      }
    } else if (s.kind === 'bar') {
      const start = dateValue(c, lib, src.start);
      if (start) lane.bars.push({ id: `f:${s.id}`, label: s.label, start, end: dateValue(c, lib, src.end), clipId: null, approx: false });
    } else {
      const at = dateValue(c, lib, src.at);
      if (at) lane.points.push({ id: `f:${s.id}`, label: s.label, at, clipId: null });
    }
    lane.bars.sort((a, b) => a.start.localeCompare(b.start));
    lane.points.sort((a, b) => a.at.localeCompare(b.at));
    return lane;
  });
}

/** Every single date the case holds in a date field, as pointers: { id, label, at }. */
export function datePoints(c, lib) {
  return Object.entries(lib.fields).filter(([, f]) => f.type === 'date')
    .map(([k, f]) => ({ id: `f:${k}`, label: f.label, at: dateValue(c, lib, k) })).filter((p) => p.at)
    .sort((a, b) => a.at.localeCompare(b.at));
}
