// The operations behind the assistant's writes to its flow files (docs/plans/procedures.md, *Its tools*;
// flowfiles.js turns a write into them). Each checks its arguments against the procedure and the flow and refuses
// with a reason the model sees; each change is an ordinary flow edit. The pure operations here change a copy of the
// flow; lib/assistant/session.js saves it, registers what the model is told in the ledger, and keeps it for Undo,
// under the operation's name. Never through the assistant: a page's role being `scan` or `fetch`, removing
// anything the person made, selectors, a page's own address, and sending email: no operation takes any of them. A
// step's links (set_links) are the one place it writes an address: a template of the person's sites, with {key}s for
// the case's values, that the person approves on this computer, where it is tried on the values known here.
import { addressesIn, foreignIn } from './addresses.js';
import { DESCRIBED, coverage, draftFromProcedure, flattenSteps, kindOf, makeStep, markExternal, messWarnings, pageNameFrom, procedureFromAnswer } from '../procedures.js';
import { EMAIL_PARTS, ROLES, addLink, cleanDef, patternUses, patternsOf, setPattern as putPattern, externalKeys, externalSystems, guessType, isBackPage, isWaitPage, journeyOf, keysOf, needed, pageOf, pagesOf, removePage, setDocument, setEmail, validateFlow } from '../flows.js';
import { FILENAME_MAX, LINK_VAR, MAX_CONDITIONS, conditionsOf, documentKeys, documentWords, fillTemplate, sameAddress, templateErrors, templateVars, whenErrors } from '../journey.js';
import { MARKDOWN_MAX } from '../markdown-docx.js';
import { TODAY } from '../docx.js';
import { aTemplate } from '../templates.js';
import { exampleResults, linkWords } from '../link-preview.js';
import { PATTERN_NAME, patternErrors } from '../value-rules.js';
import { typeOf } from '../fields.js';
import { conditionFields, deriveSources, waysOf } from '../logic.js';
import { placeholdersIn } from './ledger.js';
import { DEFAULT_PATTERNS, detect } from '../privacy-detect.js';
import { CATEGORIES } from '../pii.js';

/** A refusal the model is told about: a reason in plain words, never quoting what it refused. */
export class Refusal extends Error {
  constructor(why) { super(why); this.name = 'Refusal'; }
}
const refuse = (why) => { throw new Refusal(why); };
// An id or key in what the model is told, marked so the pane can give the person its name (session.js).
export const tag = (x) => `\`${x}\``;
const an = (label) => `${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label.toLowerCase()}`;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// The kinds whose step is a page of a role of its own (as drafting and coverage() have them).
const PAGE_ROLE = { visit: 'guide', read: 'input', fill: 'output', email: 'email', document: 'document' };
const SYSTEM_KINDS = ['visit', 'read', 'fill'];
const TEXT = 5000;
const pathKey = (path) => JSON.stringify(path.map((p) => [p.step, p.answer]));
const canon = (v) => JSON.stringify(v ?? null);

// What the assistant writes into the flow (a label, an email's words, the steps) is kept in it, goes with it into a
// library, and is used for every case: it holds no one's details. What the patterns find in it, by kind (a date is
// left: a step may say "from 1 April 2026"). What the organisation wrote (known: its procedure, the library's files,
// its context) is its own, not someone's: a team's phone number or mailbox written there is never refused. The
// on-device model's check on names is the session's (session.js).
const PERSONAL = DEFAULT_PATTERNS.filter((p) => p.category !== 'date');
const flat = (t) => String(t).toLowerCase().replace(/\s+/g, ' ');
export const personalKinds = (texts, known = []) => {
  const theirs = known.length ? flat(known.filter((t) => typeof t === 'string').join('\n')) : '';
  return [...new Set(texts.filter((t) => typeof t === 'string' && t).flatMap((t) => detect(t, { patterns: PERSONAL }))
    .filter((f) => !theirs || !theirs.includes(flat(f.text)))
    .map((f) => CATEGORIES[f.category].label.replace(/^[A-Z][a-z]/, (m) => m.toLowerCase())))];
};
const noPersonal = (texts, what, known) => {
  const kinds = personalKinds(texts, known);
  if (kinds.length) refuse(`${what} would hold what looks like someone’s details (${kinds.join(', ')}): the flow is used for every case and may be shared, so it holds none. Use {key} for a value from the case; an email address is the person’s to type (ask_user with answerTo)`);
};

function docOf(flow) {
  if (!isObj(flow.procedure?.doc)) refuse('This flow keeps no copy of its procedure, so the assistant can’t work on it');
  return flow.procedure.doc;
}
function stepInfo(flow, stepId) {
  const flat = flattenSteps(docOf(flow));
  const i = flat.findIndex((x) => x.step.id === stepId);
  if (i < 0) refuse('There is no step with that id in the procedure: the steps are in /procedure/procedure.md');
  return { flat, i, ...flat[i], kind: kindOf(flat[i].step), number: i + 1 };
}
// A drafted page's name: its first step's words, cut to 60 characters.
const pageName = (text) => pageNameFrom(text);
function pageNamed(flow, id) {
  const p = pageOf(flow, String(id));
  if (!p) refuse('There is no page with that id in the flow: the pages are in /flow/flow.md');
  if (isBackPage(p)) refuse(`${tag(p.id)} goes back to an earlier step: the person makes and changes it in the Flow builder`);
  return p;
}
// The field the assistant may change for a value: a procedure value's, or one it added while grounding (added: 'ai').
// A field the person added is theirs, and the procedure itself is never changed.
const NO_VALUE = 'There is no value with that id in the procedure, and no field you added with that key: on a page to clip, bind it by a new key in camelCase (such as nationalInsuranceNumber) with the page’s words next to it, and it is added to the flow';
function fieldFor(flow, id) {
  const v = (docOf(flow).values || []).find((x) => x.id === id);
  if (v) {
    const key = fieldOfValue(flow, v.id);
    if (!key) refuse(`The flow has no field for ${tag(v.id)}`);
    return key;
  }
  if (flow.fields[id]?.added === 'ai') return id;
  if (flow.fields[id]) refuse(`${tag(id)} isn’t a procedure value’s field or one you added: the person’s, leave it`);
  refuse(NO_VALUE);
}
// A key for a field the assistant adds: camelCase, starting with a letter, as a procedure value's id is.
const NEW_KEY = /^[a-z][A-Za-z0-9]{1,39}$/;
// The flow's field for a value: keyed by its id, from it.
const fieldOfValue = (flow, vid) => (Object.hasOwn(flow.fields, vid) && flow.fields[vid].procedure === vid ? vid : null);
// The path of each procedure step on a page.
const pathsOn = (flow, page) => {
  const flat = flattenSteps(docOf(flow));
  return (Array.isArray(page.procedure) ? page.procedure : []).map((sid) => flat.find((x) => x.step.id === sid)).filter(Boolean).map((x) => pathKey(x.path));
};
// The system a page is for: its first step on a system names it, as useSystemAddress() decides. null for none.
export const systemOf = (flow, page) => {
  const flat = flattenSteps(docOf(flow));
  for (const sid of page.procedure || []) {
    const s = flat.find((x) => x.step.id === sid)?.step;
    if (s && SYSTEM_KINDS.includes(kindOf(s)) && typeof s.system === 'string' && s.system) return s.system;
  }
  return null;
};
const order = (flow) => new Map(flattenSteps(docOf(flow)).map((x, i) => [x.step.id, i]));
const sortSteps = (flow, ids) => { const o = order(flow); return [...new Set(ids)].sort((a, b) => (o.get(a) ?? Infinity) - (o.get(b) ?? Infinity)); };
// A step's words as a line of a page's instructions, taken out (the first line that is exactly them) or put in.
const dropLine = (page, text) => {
  const lines = String(page.step?.text || '').split('\n');
  const at = lines.indexOf(text);
  if (at >= 0) { lines.splice(at, 1); page.step = { text: '', links: [], ...(page.step || {}), text: lines.join('\n') }; }
};
const addLine = (page, text) => {
  const next = [page.step?.text, text].filter(Boolean).join('\n');
  if (next.length > TEXT) refuse(`That would make ${tag(page.id)}’s instructions over ${TEXT} characters`);
  page.step = { text: '', links: [], ...(page.step || {}), text: next };
};
// Did the person set this page's condition? Not when it is the one drafting gave it (its steps' path) or one the
// assistant proposed.
const draftedWhen = (flow, page) => {
  const flat = flattenSteps(docOf(flow));
  const first = flat.find((x) => (page.procedure || []).includes(x.step.id));
  if (!first) return null;
  const doc = docOf(flow);
  const key = (sid) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === sid && !(k === sid && (doc.values || []).some((v) => v.id === sid)));
  const when = first.path.map((x) => ({ field: key(x.step), is: 'equals', value: x.answer }));
  return when.length === 1 ? when[0] : when.length ? when : null;
};
// The person's choice: one they made in the step's editor (always needed included, whenBy 'person'); any condition
// on a page they changed that the assistant didn't propose; a condition that isn't the one drafting gave.
export const personsCondition = (flow, page) => {
  const by = page.step?.whenBy;
  if (by === 'ai') return false;
  if (by === 'person') return true;
  if (!page.drafted) return conditionsOf(page.step?.when).length > 0 || by !== undefined;
  return conditionsOf(page.step?.when).length > 0 && canon(page.step.when) !== canon(draftedWhen(flow, page));
};

/**
 * place_step(step, page): put a step on a page: an existing one (page id) or a new one ('new'), as its kind makes
 * it. Refused for an unknown step or page; a page whose steps are on another path (a page can't mix branches); a
 * page with a template whose role isn't the one the step's kind needs; a step that isn't on a page (a field or a
 * rule); a step on a page the person changed.
 */
export function placeStep(flow, { step, page }, { systems = {} } = {}) {
  const s = stepInfo(flow, step);
  const place = coverage(flow, docOf(flow)).steps[s.i].place;
  const from = place && (place.type === 'page' || place.type === 'instructions') ? pageOf(flow, place.pageId) : null;
  if (place && !from && place.type !== 'notNeeded') refuse(`Step ${s.number} is ${place.type === 'field' ? `the field ${tag(place.key)}` : `a rule on ${tag(place.key)}`}, not on a page`);
  if (from && !from.drafted) refuse(`Step ${s.number} is on ${tag(from.id)}, which the person changed: they can move it themselves`);
  if (page === 'new') {
    const as = PAGE_ROLE[s.kind] || 'guide';
    if (place?.type === 'page' && from.procedure.length === 1) refuse(`Step ${s.number} is already on a page of its own, ${tag(from.id)}`);
    if (from) leave(flow, from, s.step);
    // Its system's address, when this computer has it, as drafting gives one.
    const out = makeStep(flow, s.step.id, as, { systems });
    return `Step ${s.number} is now on a new page, ${tag(out.pageId)} (${ROLES[as]})`;
  }
  const to = pageNamed(flow, page);
  if (from === to) refuse(`Step ${s.number} is already on ${tag(to.id)}`);
  // A wait is a step of its own: on a page of its own, and nothing else on it.
  if (s.kind === 'wait') refuse(`Step ${s.number} is a wait: it is a step of its own, on a page of its own (place it on 'new')`);
  if (isWaitPage(to)) refuse(`${tag(to.id)} is a wait: it is a step of its own, and nothing else goes on its page`);
  if (['scan', 'fetch'].includes(to.role)) refuse(`${tag(to.id)} is ${an(ROLES[to.role])}: the person chooses what those read`);
  if (pathsOn(flow, to).some((k) => k !== pathKey(s.path))) refuse(`${tag(to.id)}’s steps are for other answers than step ${s.number}’s: a page can’t mix branches`);
  const role = PAGE_ROLE[s.kind];
  // A step to clip, fill or email goes only on a page of that role, or on a drafted page to go through that isn't
  // made yet, which then takes it. A visit is a line on any page, as drafting puts it.
  const switches = to.role === 'guide' && to.drafted && !to.draft;
  if (role && role !== 'guide' && role !== to.role && !switches) refuse(`${tag(to.id)} is ${an(ROLES[to.role])}${to.draft ? ' with its template made' : ''}, and step ${s.number} needs ${an(ROLES[role])}`);
  if (from) leave(flow, from, s.step);
  addLine(to, s.step.text);
  to.procedure = sortSteps(flow, [...(to.procedure || []), s.step.id]);
  // A drafted page with no template takes the role a step of its own kind needs, if it had only visits.
  if (!to.draft && to.drafted && role && to.role === 'guide' && role !== 'guide') { to.role = role; delete to.match; }
  flow.procedure.notNeeded = (flow.procedure.notNeeded || []).filter((x) => x !== s.step.id);
  return `Step ${s.number} is now on ${tag(to.id)}`;
}
// A page's template has found values: it is made, and the person's to change.
const foundOn = (p) => !!p.draft && keysOf(p).length > 0;
// The page left behind once steps go from it is what its own steps make it: a page to visit when none of them reads,
// fills or emails (the work queue, once the case page is split off), and named after them when its name was a step
// that went. A page made from the person's tab keeps its role.
function settle(flow, p, gone) {
  const left = (p.procedure || []).map((x) => stepInfo(flow, x));
  if (['input', 'output', 'email', 'document'].includes(p.role) && !p.draft && !left.some((s) => PAGE_ROLE[s.kind] === p.role)) {
    const other = [...new Set(left.map((s) => PAGE_ROLE[s.kind]).filter((r) => r === 'input' || r === 'output'))];
    p.role = other.length === 1 ? other[0] : 'guide';
    if (p.role === 'guide') p.match = '';
    if (p.role !== 'output') p.required = [];
    for (const k of ['email', 'emailBy', 'document', 'documentBy']) delete p[k];
  }
  if (left.length && gone.some((st) => pageName(st.text) === p.name)) p.name = pageName(left[0].step.text);
}
// Take a step off a drafted page: its id and its line. A page left with no steps, drafted and not made, goes.
function leave(flow, page, step) {
  page.procedure = (page.procedure || []).filter((x) => x !== step.id);
  dropLine(page, step.text);
  if (!page.procedure.length && page.drafted && !page.draft) {
    flow.pages = flow.pages.filter((p) => p !== page);
    flow.journey = (flow.journey || []).filter((x) => x !== page.id);
  }
}

/**
 * merge_pages(pages): make drafted pages one, keeping the first's id. Refused for fewer than two; pages of
 * different systems or paths; any with a template, or changed by the person; roles that can't be one page.
 */
export function mergePages(flow, { pages }) {
  const ids = [...new Set((Array.isArray(pages) ? pages : []).map(String))];
  if (ids.length < 2) refuse('Name at least two pages to merge');
  const named = ids.map((id) => pageNamed(flow, id));
  for (const p of named) {
    if (isWaitPage(p)) refuse(`${tag(p.id)} is a wait: it is a step of its own, and can’t share a page`);
    if (foundOn(p)) refuse(`${tag(p.id)}’s template has found values: pages are merged before their values are bound`);
    if (!p.drafted) refuse(`${tag(p.id)} was changed by the person: only pages as drafted can be merged`);
  }
  // A page made from the person's tab (open_page) but with no value found yet can still be merged: it is the one
  // kept, as it is the page in the tab. Only one of them can be.
  const made = named.filter((p) => p.draft);
  if (made.length > 1) refuse(`${made.map((p) => tag(p.id)).join(' and ')} are each made from a page in the tab: they are different pages`);
  const list = made.length ? [made[0], ...named.filter((p) => p !== made[0])] : named;
  const systems = new Set(list.map((p) => systemOf(flow, p)).filter(Boolean));
  const urls = new Set(list.map((p) => p.url).filter(Boolean));
  if (systems.size > 1 || urls.size > 1) refuse('Those pages are on different systems');
  if (new Set(list.flatMap((p) => pathsOn(flow, p))).size > 1) refuse('Those pages are for different answers: a page can’t mix branches');
  const roles = new Set(list.map((p) => p.role).filter((r) => r !== 'guide'));
  if (roles.size > 1 || [...roles].some((r) => !['input', 'output'].includes(r))) refuse('Those pages can’t be one page: it would need two roles');
  if (made.length && [...roles].some((r) => r !== made[0].role)) refuse(`${tag(made[0].id)} is made as ${an(ROLES[made[0].role])}: those pages can’t be one page`);
  const [first, ...rest] = list;
  const role = [...roles][0] || 'guide';
  for (const p of rest) {
    for (const line of String(p.step?.text || '').split('\n').filter(Boolean)) addLine(first, line);
    first.procedure = sortSteps(flow, [...(first.procedure || []), ...(p.procedure || [])]);
    first.required = [...new Set([...(first.required || []), ...(p.required || [])])];
    if (p.form?.rules?.length) first.form = { ...(first.form || {}), rules: [...(first.form?.rules || []), ...p.form.rules] };
    if (!first.url && p.url) first.url = p.url;
    flow.pages = flow.pages.filter((q) => q !== p);
    flow.journey = (flow.journey || []).filter((x) => x !== p.id);
    for (const q of flow.pages) for (const l of q.step?.links || []) if (l.to === p.id) l.to = first.id;
    for (const f of Object.values(flow.fields)) if (isObj(f.bound) && f.bound.page === p.id) f.bound = { ...f.bound, page: first.id };
  }
  if (first.role !== role) { first.role = role; if (role !== 'guide') delete first.match; }
  return `${tag(first.id)} is now one page with ${rest.map((p) => tag(p.id)).join(', ')}${made.length && named[0] !== first ? ` (${tag(first.id)} is kept: it is made from the page in the tab)` : ''}`;
}

/**
 * split_page(page, steps): move steps from a drafted page to a new page after it. Refused for an unknown page or
 * step; a step not on that page; a page with a template; all of the page's steps.
 */
export function splitPage(flow, { page, steps }) {
  const p = pageNamed(flow, page);
  if (isWaitPage(p)) refuse(`${tag(p.id)} is a wait: its step is on a page of its own, and nothing else should be on it (place other steps elsewhere)`);
  if (!p.drafted) refuse(`${tag(p.id)} was changed by the person: only pages as drafted can be split`);
  const ids = [...new Set((Array.isArray(steps) ? steps : []).map(String))];
  if (!ids.length) refuse('Name the steps to move to the new page');
  const moved = ids.map((id) => stepInfo(flow, id));
  for (const s of moved) if (!(p.procedure || []).includes(s.step.id)) refuse(`Step ${s.number} isn’t on ${tag(p.id)}`);
  if (moved.length >= (p.procedure || []).length) refuse(`Leave at least one step on ${tag(p.id)}`);
  // A made page's template stays as it is: steps whose values it finds stay with it. Steps whose values it doesn't
  // (on another tab of the page) can go to a page of their own.
  if (foundOn(p)) {
    const found = [...new Set(moved.flatMap((s) => valuesOfStep(s.step)).map((v) => fieldOfValue(flow, v)).filter((k) => k && keysOf(p).includes(k)))];
    if (found.length) refuse(`${tag(p.id)}’s template finds ${found.map(tag).join(', ')}: a step whose values its template finds stays on it (a page is split before its values are bound)`);
  }
  const sorted = [...moved].sort((a, b) => a.i - b.i);
  // A page made from the person's tab stays that page: a step it is made for stays on it.
  if (p.draft && !p.procedure.some((x) => !ids.includes(x) && PAGE_ROLE[stepInfo(flow, x).kind] === p.role)) refuse(`${tag(p.id)} is made from the page in the tab as ${an(ROLES[p.role])}: leave on it a step that page is for, and move the others`);
  const role = PAGE_ROLE[sorted[0].kind] || 'guide';
  const taken = new Set(flow.pages.map((q) => q.id));
  let id = `p-${sorted[0].step.id}`;
  for (let n = 2; taken.has(id); n++) id = `p-${sorted[0].step.id}-${n}`;
  const next = {
    id, role, name: pageName(sorted[0].step.text), url: p.url || '', required: [], draft: null, ...(role === 'guide' ? { match: '' } : {}),
    step: { text: '', links: [], ...(p.step?.when ? { when: structuredClone(p.step.when) } : {}), ...(p.step?.whenBy ? { whenBy: p.step.whenBy } : {}) }, procedure: [], drafted: true,
  };
  for (const s of sorted) {
    p.procedure = p.procedure.filter((x) => x !== s.step.id);
    dropLine(p, s.step.text);
    addLine(next, s.step.text);
    next.procedure.push(s.step.id);
  }
  // The email goes with its step: its recipients and words are that step's. So does a document's words.
  if (p.role === 'email' && next.role === 'email') {
    for (const k of ['email', 'emailBy']) if (Object.hasOwn(p, k)) { next[k] = p[k]; delete p[k]; }
  }
  if (p.role === 'document' && next.role === 'document') {
    for (const k of ['document', 'documentBy']) if (Object.hasOwn(p, k)) { next[k] = p[k]; delete p[k]; }
  }
  settle(flow, p, sorted.map((s) => s.step));
  flow.pages.push(next);
  const journey = journeyOf(flow).map((q) => q.id).filter((x) => x !== id);
  journey.splice(journey.indexOf(p.id) + 1, 0, id);
  flow.journey = journey;
  return `${sorted.length === 1 ? 'Step' : 'Steps'} ${sorted.map((s) => s.number).join(', ')} ${sorted.length === 1 ? 'is' : 'are'} now on a new page, ${tag(id)} (${ROLES[role]}), after ${tag(p.id)}`;
}

/**
 * bind_value(value, page, label): say which label on a page holds a value. lookedAt is the text the person let
 * in from that page (its snapshot, /tab/<page>.txt). Refused for an unknown value or page; a value with no field; a label that isn't
 * in what the person let in from that page, or is a placeholder.
 */
export function bindValue(flow, { value, page, label }, { lookedAt = new Map(), known = [] } = {}) {
  const p = pageNamed(flow, page);
  // A value the procedure doesn't name, that a page to clip shows (a reference, a name, a date): added to the flow as
  // a field of its own, marked as the assistant's, once its label passes every check below.
  const adding = !!docOf(flow) && !(docOf(flow).values || []).some((x) => x.id === value) && !flow.fields[value];
  if (adding) {
    if (!NEW_KEY.test(String(value))) refuse(NO_VALUE);
    if (p.role !== 'input') refuse(`${tag(value)} isn’t a procedure value: a value the procedure doesn’t name is added only on a page to clip, where it is read`);
  }
  const key = adding ? String(value) : fieldFor(flow, value);
  if (flow.fields[key]?.derive !== undefined) refuse(`${tag(key)} is worked out from other values: no page reads it and nobody types it (the caseworker can change it on a case)`);
  const words = String(label ?? '').replace(/\s+/g, ' ').trim();
  if (!words || words.length > 80) refuse('A label is the words on the page next to the value, 1 to 80 characters');
  if (placeholdersIn(words).length || /redacted:/i.test(words)) refuse('A label is the page’s own words, never a redacted value');
  if (personalKinds([words], known).length) refuse('That label holds what looks like someone’s details, which a template must not carry and no other case’s page has: bind the value by the words around it that every case’s page shows');
  const seen = lookedAt.get(p.id);
  if (!seen) refuse(`Open ${tag(p.id)} first (open_page), or read /tab/${p.id}.txt: a label must be in what the person let in from it`);
  if (!seen.replace(/\s+/g, ' ').toLowerCase().includes(words.toLowerCase())) refuse(`That label isn’t in what the person let in from ${tag(p.id)}`);
  if (adding) {
    // Named by the page's words, which every case's page shows; typed by them, as the Flow builder guesses.
    flow.fields[key] = cleanDef({ label: words.replace(/[:*\s]+$/, '') || key, type: guessType(words), long: false, added: 'ai', bound: { page: p.id, label: words, by: 'ai' } });
    return `${tag(key)} is added to the flow, as a field not from the procedure (the procedure is unchanged), and bound to the label you gave on ${tag(p.id)}. Make the page’s template (make_template) to find it`;
  }
  // Read on a page to clip from now on, so no longer typed (a value only a check names is drafted as typed). A form's
  // box for it says nothing about where it is read.
  flow.fields[key] = cleanDef({ ...flow.fields[key], ...(p.role === 'input' ? { manual: false } : {}), bound: { page: p.id, label: words, by: 'ai' } });
  return `${tag(key)} is bound to the label you gave on ${tag(p.id)}. Make the page’s template (make_template) to find it`;
}

/** mark_typed(value): the caseworker types this value. Refused for an unknown value, or one with no field. */
export function markTyped(flow, { value }) {
  const key = fieldFor(flow, value);
  if (flow.fields[key]?.derive !== undefined) refuse(`${tag(key)} is worked out from other values: no page reads it and nobody types it (the caseworker can change it on a case)`);
  flow.fields[key] = cleanDef({ ...flow.fields[key], manual: true, bound: 'typed' });
  return `${tag(key)} is typed by the caseworker`;
}

/**
 * mark_sometimes(value, sometimes): whether only some cases have this value, as the person said. Its page's test
 * then passes on a case without it, where the page shows something else in its place ("None requested"), and a
 * clip keeps nothing for it there. Refused for an unknown value, one with no field, or one the caseworker types.
 */
export function markSometimes(flow, { value, sometimes }) {
  const key = fieldFor(flow, value);
  if (typeof sometimes !== 'boolean') refuse('sometimes is true (only some cases have it) or false');
  if (sometimes && flow.fields[key].bound === 'typed') refuse(`${tag(key)} is typed by the caseworker: only a value read on a page can be one some cases don’t have`);
  // A yes or no, or one of a list, is on every case (no is an answer): read as anything else, its type is wrong.
  if (sometimes && ['boolean', 'choice'].includes(flow.fields[key].type)) refuse(`${tag(key)} is a ${flow.fields[key].type === 'boolean' ? 'yes or no' : 'choice of answers'}: every case has one, so it can’t be one only some cases have. If the page shows something else, it is another type (a date, say) or a decision the person answers`);
  flow.fields[key] = cleanDef({ ...flow.fields[key], sometimes });
  return sometimes ? `${tag(key)} is on only some cases: a page without it passes its test where it shows something else in its place. Make the page’s template again (make_template) to test it`
    : `${tag(key)} is on every case`;
}

/**
 * set_rule(step): make a check step a rule on the forms that fill its value, from the procedure's check. Refused
 * when the step has no check; the value's field isn't money or number (for below and above); the value isn't
 * gathered by the flow (read on a page); no form fills it; the step is already a rule, or its yes or no field was
 * changed by the person.
 */
export function setRule(flow, { step }) {
  const s = stepInfo(flow, step);
  const c = s.step.check;
  if (s.kind !== 'check' || !isObj(c)) refuse(`Step ${s.number} has no check to make a rule from`);
  const how = ['below', 'above', 'equals'].find((k) => k in c);
  const key = fieldOfValue(flow, c.value);
  if (!key) refuse(`The flow has no field for the value step ${s.number} checks`);
  if (['below', 'above'].includes(how) && !['money', 'number'].includes(typeOf(flow.fields[key]))) refuse(`${tag(key)} isn’t money or a number, so it can’t be ${how} an amount`);
  // Read on a page to clip: as its procedure step says, or found by its template (a value the person had bound there).
  const gathered = flow.pages.some((p) => p.role === 'input' && ((p.procedure || []).some((sid) => (s.flat.find((x) => x.step.id === sid)?.step.reads || []).includes(c.value)) || keysOf(p).includes(key)));
  if (!gathered) refuse(`${tag(key)} isn’t gathered by the flow (read on a page to clip), so a rule can’t check it`);
  const place = coverage(flow, docOf(flow)).steps[s.i].place;
  if (place?.type === 'rule') refuse(`Step ${s.number} is already a rule`);
  if (place?.type === 'field') {
    if (!flow.fields[place.key].drafted) refuse(`Step ${s.number} is the field ${tag(place.key)}, which the person changed`);
    delete flow.fields[place.key];
  } else if (place && place.type !== 'notNeeded') refuse(`Step ${s.number} is in ${tag(place.pageId)}’s instructions: the person can make it a rule with Make it…`);
  let out;
  try { out = makeStep(flow, s.step.id, 'rule'); } catch { refuse(`Step ${s.number} can’t be made a rule: no form of the flow fills ${tag(key)}`); }
  return `Step ${s.number} is now a rule on ${tag(out.key || key)}, on the forms that fill it`;
}

/**
 * set_condition(step, when): propose a step's condition, for the person to review. step: a page's id, or a
 * procedure step whose own page it is. Refused for an unknown step; a condition whenErrors() refuses; a step whose
 * condition the person set.
 */
export function setCondition(flow, { step, when }) {
  let page = pageOf(flow, String(step));
  if (!page) {
    const s = stepInfo(flow, step);
    const place = coverage(flow, docOf(flow)).steps[s.i].place;
    if (place?.type !== 'page') refuse(`Step ${s.number} has no page of its own to give a condition to`);
    page = pageOf(flow, place.pageId);
  }
  // Why a condition can't be used, in field keys and numbers only: never the flow's options, never the arguments.
  // The assistant proposes the conditions a person reads at a glance: missing, present, or one of a field's options.
  // A comparison or an "either … or" comes from the steps' decisions (write_steps `when`), worked out by the flow.
  const plain = (w) => isObj(w) && ['missing', 'present', 'equals'].includes(w.is) && !(w.is === 'equals' && !flow.fields[w.field]?.options?.length);
  if (whenErrors(when, flow.fields).length || !conditionsOf(when).every(plain)) {
    const why = Array.isArray(when) && (!when.length || when.length > MAX_CONDITIONS) ? `when is one condition or a list of 1 to ${MAX_CONDITIONS}`
      : conditionsOf(when).map((w, i) => {
        const n = Array.isArray(when) ? `condition ${i + 1}` : 'the condition';
        if (!isObj(w) || typeof w.field !== 'string' || !['missing', 'present', 'equals'].includes(w.is)) return `${n} must be { field, is: "missing" | "present" } or { field, is: "equals", value }`;
        if (w.field !== 'ref' && !Object.hasOwn(flow.fields, w.field)) return `${n} names no field of the flow`;
        if (w.is === 'equals' && !flow.fields[w.field]?.options?.length) return `${n} compares ${tag(w.field)}, which has no options`;
        if (w.is === 'equals') return `${n}’s value isn’t one of ${tag(w.field)}’s options`;
        return `${n} has keys it can’t have`;
      }).filter(Boolean).join('; ');
    refuse(`That condition can’t be used: ${why}`);
  }
  if (personsCondition(flow, page)) refuse(`When ${tag(page.id)} is needed was chosen by the person: the assistant never replaces it`);
  const list = conditionsOf(when).map((w) => (w.is === 'equals' ? { field: w.field, is: 'equals', value: w.value } : { field: w.field, is: w.is }));
  page.step = { text: '', links: [], ...(page.step || {}), when: list.length === 1 ? list[0] : list, whenBy: 'ai' };
  return `${tag(page.id)} is now needed only when ${list.map((w) => `${tag(w.field)} ${w.is === 'equals' ? 'equals the value you gave' : `is ${w.is}`}`).join(' and ')}. The person reviews it`;
}

// A page as New flow makes it, with nothing in it yet: no template, address, instructions, email, document or rule.
const blank = (p) => !p.draft && !p.url && !String(p.step?.text || '').trim() && !Object.values(p.email || {}).some((v) => String(v || '').trim())
  && !p.document?.template && !documentWords(p.document).trim() && !p.form?.rules?.length && !p.parent;
// A page as the steps drafted it, not made yet, or a blank one: written over when the steps are written again.
const unmade = (p) => (p.drafted ? !p.draft : blank(p));
// What of the steps written before a later write must keep: each step, by id, of the same kind with the same words
// and answers; each value, by id, of the same type. The words of a step are on its page already.
function keptFrom(was, now) {
  const before = flattenSteps(was);
  const after = new Map(flattenSteps(now).map((x) => [x.step.id, x.step]));
  const values = new Map((now.values || []).map((v) => [v.id, v]));
  const lost = [];
  for (const { step } of before) {
    const n = after.get(step.id);
    if (!n) { lost.push(`step ${tag(step.id)} is gone`); continue; }
    if (kindOf(n) !== kindOf(step) || n.text !== step.text) lost.push(`step ${tag(step.id)} isn’t the same kind with the same words`);
    else if (kindOf(step) === 'decide' && canon(step.answers.map((x) => x.answer)) !== canon(n.answers.map((x) => x.answer))) lost.push(`step ${tag(step.id)}’s answers changed`);
  }
  for (const v of was.values || []) if (!values.has(v.id) || (values.get(v.id).type ?? null) !== (v.type ?? null)) lost.push(`value ${tag(v.id)} is gone or of another type`);
  return lost;
}

// The words of a step that ends the route, in its last sentence: a sentence of its own ("Close the case.", "That ends
// the review."), the end of one ("Advise them, then stop.") or an order opening one ("Stop: the fund can't help.",
// "Stop here, the client is not eligible."). Never words that only mention an end ("Stop the direct debit", "the
// nearest bus stop", "The process ends when they pay", "no further action letters"), or an end with work after it
// ("Stop. Then email the client.").
const ENDING = String.raw`(?:stop|stop here|stop there|end|end here|ends here|finish here|done|close the case(?: on the (?:system|\w+ system))?|end the (?:review|process|procedure|case|work)(?: here)?|go no further|do not (?:proceed|go on|continue)(?: further)?|don't (?:proceed|go on|continue)|nothing (?:more|else) to do|(?:take )?no further action(?: (?:is )?(?:needed|required))?|that ends the (?:review|process|procedure|case|work)|that is the end of the (?:review|process|procedure|work|route)|the (?:review|process|procedure|work|route) (?:ends|stops)(?: here)?|the (?:case|review) is (?:closed|finished|over|complete))`;
const WHOLE = new RegExp(`^(?:then |and )?${ENDING}$`, 'i');
const CLAUSE_END = new RegExp(`(?:,|;|\\bthen|\\band)\\s+${ENDING}$`, 'i');
const OPENING = /^(?:stop|stop here|do not proceed|go no further)\s*[:\u2014\u2013-]|^stop here,(?!\s*(?:then|and)\b)/i;
export const endsRoute = (text) => {
  const last = String(text || '').split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean).at(-1) || '';
  const t = last.replace(/[.!?]+$/, '').trim();
  return OPENING.test(last) || WHOLE.test(t) || CLAUSE_END.test(t);
};
// An answer whose last step reads like the route ends there, though steps still follow it (after its decision, at its
// level or one it is under): a flow can't stop, so if it does end, the steps that go on belong in the other answers.
function stopsFollowed(doc) {
  const out = [];
  const walk = (steps, more) => (steps || []).forEach((step, i) => {
    const then = (steps || []).slice(i + 1).map((x) => x.id);
    const follow = then.length ? then : more;
    for (const a of step.answers || []) {
      const last = (a.steps || []).at(-1);
      if (!a.back && last && endsRoute(last.text) && follow.length) {
        out.push(`${tag(last.id)} reads like the route ends, but ${follow.slice(0, 3).map(tag).join(', ')}${follow.length > 3 ? '…' : ''} still follow${follow.length === 1 ? 's' : ''} its answer “${a.answer}”`);
      }
      walk(a.steps, follow);
    }
  });
  walk(doc.steps, []);
  return out;
}
// Said after the steps are written, never a refusal: the assistant fixes it, or leaves it when the route goes on. Once
// pages are made, the steps written before stay as they are (keptFrom()), so it can't nest them: the person can.
const endsSaid = (doc, { made = false } = {}) => {
  const stops = stopsFollowed(doc);
  if (!stops.length) return '';
  return `. ${stops.slice(0, 5).join('; ')}: ${made ? 'pages are made, so those steps stay where they are, and the route’s later steps still follow; tell the person, who can change it in the Flow builder' : 'if the route ends there, nest the steps that go on under the other answers and write the steps again'}`;
};

/**
 * write_steps({ summary?, intro?, systems?, values, steps }): the flow's steps, written by the assistant from what the
 * person said, for a flow that has no procedure (or steps it wrote before). Checked as an imported procedure is
 * (validateProcedure(), through procedureFromAnswer()): refused with each problem, for the assistant to fix. While
 * nothing of the flow is made (its pages as the steps drafted them, or blank), the flow is drafted from the steps
 * again, keeping its name and the person's guidance; once a page is made, the steps written before must all be
 * kept (keptFrom()), and the new ones are placed as any step not in the flow is (the check `procedure-missing`).
 * Refused for a flow made from a library's or a file's procedure: its steps are the organisation's.
 */
export function writeSteps(flow, args, { systems = {}, fields = {}, known = [], hosts = null } = {}) {
  if (flow.procedure && flow.procedure.from !== DESCRIBED) refuse('This flow is made from a procedure: its steps are the procedure’s, in /procedure/procedure.md, and the assistant can’t change them');
  // A system the person says is an external application: the flow keeps that (flow.external), never the procedure,
  // whose systems stay { id, name }.
  const given = isObj(args) && Array.isArray(args.systems) ? args.systems : null;
  const outside = (given || []).filter((x) => isObj(x) && x.external === true && typeof x.id === 'string').map((x) => x.id);
  if (given) args = { ...args, systems: given.map((x) => (isObj(x) ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'external')) : x)) };
  const { doc, errors } = procedureFromAnswer(isObj(args) ? args : {}, { name: flow.name || 'New flow' });
  const ids = new Set((doc?.systems || []).map((x) => x?.id));
  const external = [...new Set([...externalSystems(flow), ...outside])].filter((x) => ids.has(x));
  const was = isObj(flow.procedure?.doc) ? flow.procedure.doc : null;
  // What the checks say about how the steps are written (a value used before it is read, one value under two
  // names, work weeks later…), only what is new since the steps were last written: the steps stand, and the
  // assistant asks the person. Once pages are made the steps written before keep their order, so it doesn't write
  // them again for that: it tells the person, whose moving a page is.
  const before = new Set(was ? messWarnings(was) : []);
  const fresh = errors.length ? [] : messWarnings(doc).filter((w) => !before.has(w));
  const said = fresh.length ? `. The checks on the steps say: ${fresh.slice(0, 6).join('; ')}${fresh.length > 6 ? `; and ${fresh.length - 6} more` : ''}` : '';
  const warnedUnmade = said ? `${said}. Ask the person about each, and write the steps again with what they say` : '';
  const warnedMade = said ? `${said}. Pages are made, so steps written before keep their place: tell the person each, and that moving a page is theirs, in the Flow builder` : '';
  // An email's recipient the assistant writes is never an address (as write_email has it): {key} of a value that holds
  // one (the client's own, from the case), or who it goes to in words, which the person checks. An address is the
  // person's to type, so it stays on this computer.
  const emails = errors.length ? [] : flattenSteps(doc).filter(({ step }) => kindOf(step) === 'email' && isObj(step.email));
  for (const { step } of emails) {
    for (const k of ['to', 'cc']) {
      const v = String(step.email[k] ?? '');
      if (/@/.test(v) || personalKinds([v]).length) refuse(`Step ${tag(step.id)}’s email ${k} is {key} of a value that holds an email address, such as the client’s, or who it goes to in words, never an address: an address is the person’s to type (ask_user with answerTo, once the steps are written). Nothing changed`);
    }
  }
  if (!errors.length) {
    // The words a decision compares with ({ equals: "…" }) are words too: a value of a case's never goes in them.
    const whenWords = (w) => (Array.isArray(w) ? w.flatMap(whenWords) : !isObj(w) ? [] : Array.isArray(w.any) ? w.any.flatMap(whenWords) : typeof w.equals === 'string' ? [w.equals] : []);
    const words = flattenSteps(doc).flatMap(({ step }) => [step.text, step.notes, ...(isObj(step.email) ? [step.email.subject, step.email.body] : []), ...(isObj(step.document) ? [step.document.markdown, step.document.filename] : []), ...(Array.isArray(step.answers) ? step.answers.flatMap((a) => [a?.answer, ...whenWords(a?.when)]) : [])]);
    noPersonal([doc.summary, doc.intro, ...words, ...(doc.values || []).map((v) => v?.name)], 'The steps', known);
    // A step's address, or one in its words, is a site of the person's: the flow's pages, its systems' addresses they
    // set, the organisation's words, or one they named. Words on a page may ask for any other.
    if (hosts) {
      // Every word the steps hold (summary, intro, systems, values and their notes, each step's text, url, answers,
      // email): a step's url first, by itself, then all the rest.
      for (const { step } of flattenSteps(doc)) {
        if (typeof step.url !== 'string') continue;
        const at = addressesIn(step.url)[0] || { text: step.url, host: null };
        if (!hosts.has(at.host)) refuse(`Step ${tag(step.id)} names ${at.text}, which isn’t one of the person’s sites. Ask the person (ask_user) whether it is one of theirs first; else leave it out. Nothing changed`);
      }
      const strings = [];
      const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (isObj(v)) Object.values(v).forEach(walk); };
      walk(args);
      const at = foreignIn(strings.join('\n'), hosts)[0];
      if (at) refuse(`The steps name ${at.text}, which isn’t one of the person’s sites. Ask the person (ask_user) whether it is one of theirs first; else leave it out. Nothing changed`);
    }
  }
  if (errors.length) refuse(`The steps can’t be used, so nothing changed: ${errors.slice(0, 10).join('; ')}${errors.length > 10 ? `; and ${errors.length - 10} more` : ''}. Fix each and write them again`);
  if (flow.pages.every(unmade)) {
    const { flow: drafted, notes } = draftFromProcedure(doc, { fields, systems, from: DESCRIBED, id: flow.id, at: flow.updated || '', external });
    // The person's words for the work stay the flow's guidance; else the steps' intro is.
    const guidance = String(flow.guidance || '').trim() ? flow.guidance : drafted.guidance;
    Object.assign(flow, { fields: drafted.fields, pages: drafted.pages, journey: drafted.journey, guidance, procedure: { ...drafted.procedure, ...(notes.length ? { notes } : {}) } });
    if (external.length) flow.external = external; else delete flow.external;
    const n = flattenSteps(doc).length;
    return `${was ? 'The steps are written again' : 'The steps are written'} (${n} step${n === 1 ? '' : 's'}, /procedure/procedure.md), and the flow is drafted from them: ${flow.pages.length} page${flow.pages.length === 1 ? '' : 's'}, ${journeyOf(flow).map((p) => tag(p.id)).join(', ')}. Read /flow/flow.md, then ground the pages in order${endsSaid(doc)}${warnedUnmade}`;
  }
  const lost = was ? keptFrom(was, doc) : [];
  if (lost.length) refuse(`Pages of the flow are made, so the steps written before must stay as they are, with steps added: ${lost.slice(0, 8).join('; ')}`);
  const added = flattenSteps(doc).filter(({ step }) => !was || !flattenSteps(was).some((x) => x.step.id === step.id)).map(({ step }) => step.id);
  const newly = external.filter((x) => !externalSystems(flow).includes(x));
  if (was && !added.length && !newly.length && canon(was.values) === canon(doc.values)) return 'Nothing changed: the steps are as they were (once pages are made, steps written before keep their place: moving a page is the person’s, in the Flow builder)';
  flow.procedure = { ...(flow.procedure || { id: doc.id, version: '', name: doc.name, from: DESCRIBED, notNeeded: [] }), doc };
  // A system newly said to be external: its pages not made yet are changed to be done there.
  const moved = newly.map((sid) => markExternal(flow, sid).pages.length).reduce((a, b) => a + b, 0);
  const outsideSaid = newly.length ? `. ${newly.map(tag).join(', ')} ${newly.length === 1 ? 'is an external application' : 'are external applications'}: ${moved} of ${newly.length === 1 ? 'its' : 'their'} pages not made yet ${moved === 1 ? 'is' : 'are'} now done there` : '';
  return `The steps are written (/procedure/procedure.md). Pages of the flow are made, so ${added.length ? `add the new steps, ${added.map(tag).join(', ')}, to the \`steps\` of the page each belongs on, or a new page’s file` : 'nothing else changed'}${outsideSaid}${endsSaid(doc, { made: true })}${warnedMade}`;
}

/**
 * Is p an email of a procedure's flow whose step gives it no words (“refer the case to the Income Team by email”),
 * and the person hasn't written them either (its subject and body empty, or the assistant's)? Its subject and body
 * are then the assistant's to write with the person: an email with no words can't be sent, and stops a case
 * starting. Its recipients stay the procedure's or the person's.
 */
export function wordlessEmail(flow, p) {
  if (p?.role !== 'email' || !isObj(flow.procedure?.doc) || flow.procedure.from === DESCRIBED) return false;
  const steps = flattenSteps(flow.procedure.doc).filter(({ step }) => (p.procedure || []).includes(step.id) && kindOf(step) === 'email').map(({ step }) => step);
  return steps.length > 0 && steps.every((st) => !['subject', 'body'].some((k) => typeof st.email?.[k] === 'string' && st.email[k].trim()))
    && ['subject', 'body'].every((k) => !String(p.email?.[k] || '').trim() || p.emailBy?.[k] === 'ai');
}

/**
 * order_fields(page, fields): the order of an external application step's values, as the boxes are on the
 * application's screen. Only their order: the person adds or takes away values, in the Flow builder.
 */
export function orderFields(flow, { page, fields }) {
  const p = pageNamed(flow, page);
  if (p.role !== 'external') refuse(`${tag(p.id)} isn’t a form in an external application: only those have fields in an order`);
  const was = externalKeys(p);
  if (!Array.isArray(fields) || fields.length !== was.length || new Set(fields).size !== fields.length || !fields.every((k) => was.includes(k))) {
    refuse(`fields is the order of ${tag(p.id)}’s values, each once: ${was.map(tag).join(', ')}. The person adds or takes away values, in the Flow builder`);
  }
  if (fields.every((k, i) => k === was[i])) return `${tag(p.id)}’s values are in that order already`;
  p.external = { ...p.external, fields: [...fields] };
  return `${tag(p.id)}’s values are in the order ${fields.map(tag).join(', ')}`;
}

/**
 * write_email(page, to?, cc?, subject?, body?): the words of an email the flow sends, on a flow whose steps the
 * assistant wrote (no organisation's procedure gives them): {ref} for the case reference and {key} for a field's
 * value, filled in from each case. A recipient it writes is only {key} of an email address field (the client's own,
 * from the case): an address is the person's to type (ask_user with answerTo), so addresses stay on this computer. Each part written is marked for the person to check. Refused for
 * a flow from a procedure (its emails are the procedure's); a page that isn't an email; a part the person wrote;
 * a {name} that isn't the case reference or one of the flow's fields; a part too long, or nothing given.
 */
export function writeEmail(flow, { page, to, cc, subject, body }, { known = [] } = {}) {
  const p = pageNamed(flow, page);
  const fromProcedure = flow.procedure?.from !== DESCRIBED;
  if (fromProcedure && !wordlessEmail(flow, p)) refuse(`${p?.role === 'email' ? `${tag(p.id)}’s words are written already, the procedure’s or the person’s: the flow sends them as written, and only the person changes them, in the Flow builder` : 'This flow’s emails are its procedure’s: the person changes their words in the Flow builder'}`);
  if (p.role !== 'email') refuse(`${tag(p.id)} isn’t an email`);
  const parts = Object.entries({ to, cc, subject, body }).filter(([, v]) => v !== undefined);
  if (!parts.length) refuse('Give the email’s subject, its body, or both');
  for (const [k, v] of parts) {
    // A recipient the assistant writes is only the case's own: {key} of an email address field, never an address.
    if (['to', 'cc'].includes(k) && !(typeof v === 'string' && v.split(',').map((x) => x.trim()).every((x) => /^\{[A-Za-z]\w{0,59}\}$/.test(x) && flow.fields[x.slice(1, -1)]?.type === 'email'))) {
      refuse(`${k} is only {key} of the flow’s email address fields, such as the client’s; an address is the person’s to type (ask_user with answerTo)`);
    }
    if (typeof v !== 'string' || !v.trim()) refuse(`${k} is the email’s ${k === 'body' ? 'text' : 'subject'}, in words`);
    if (v.length > EMAIL_PARTS[k]) refuse(`The ${k} is over ${EMAIL_PARTS[k]} characters`);
    if (placeholdersIn(v).length || /redacted:/i.test(v)) refuse('An email’s words hold no redacted value: use {key} for a value from the case');
    if (!['to', 'cc'].includes(k)) noPersonal([v], `The email’s ${k}`, known);
    const unknown = [...new Set([...v.matchAll(/\{([^{}\s]{1,60})\}/g)].map((m) => m[1]).filter((n) => n !== 'ref' && !Object.hasOwn(flow.fields, n)))];
    if (unknown.length) refuse(`${unknown.map((n) => `{${n}}`).join(', ')} ${unknown.length === 1 ? 'isn’t' : 'aren’t'} the case reference ({ref}) or a field of the flow: use the fields’ keys in /flow/flow.md`);
    // A recipient of a procedure's email is the procedure's or the person's: the assistant sets one only while it is empty.
    if (fromProcedure && ['to', 'cc'].includes(k) && String(p.email?.[k] || '').trim()) refuse(`${tag(p.id)}’s ${k === 'to' ? 'recipient' : 'copy'} is the procedure’s or the person’s: write only its subject and body`);
    // A part the person wrote is theirs: written by the assistant, or still empty, it is the assistant's; on a flow
    // whose steps the assistant wrote, so is a part as drafted from them.
    const mine = !String(p.email?.[k] || '').trim() || (!fromProcedure && p.drafted) || p.emailBy?.[k] === 'ai';
    if (!mine) refuse(`The person wrote ${tag(p.id)}’s ${k}: they change it in the Flow builder`);
  }
  setEmail(p, Object.fromEntries(parts));
  p.emailBy = { ...(isObj(p.emailBy) ? p.emailBy : {}), ...Object.fromEntries(parts.map(([k]) => [k, 'ai'])) };
  const names = [...new Set(parts.flatMap(([, v]) => [...v.matchAll(/\{([^{}\s]{1,60})\}/g)].map((m) => m[1])))];
  return `${tag(p.id)}’s ${parts.map(([k]) => ({ to: 'recipient', cc: 'copy' }[k] || k)).join(' and ')} ${parts.length === 1 ? 'is' : 'are'} written${names.length ? `, with ${names.map((n) => `{${n}}`).join(', ')} filled in from each case` : ', with no value from the case in it'}. The person checks it`;
}

/**
 * Is p a document of a procedure's flow whose step gives it no words (“send the decision letter”), with no Word
 * template, and the person hasn't written its words either (empty, or the assistant's)? Its words are then the
 * assistant's to write with the person, as a wordless email's are.
 */
export function wordlessDocument(flow, p) {
  if (p?.role !== 'document' || p.document?.template || !isObj(flow.procedure?.doc) || flow.procedure.from === DESCRIBED) return false;
  const steps = flattenSteps(flow.procedure.doc).filter(({ step }) => (p.procedure || []).includes(step.id) && kindOf(step) === 'document').map(({ step }) => step);
  return steps.length > 0 && steps.every((st) => !(typeof st.document?.markdown === 'string' && st.document.markdown.trim()))
    && (!documentWords(p.document).trim() || p.documentBy === 'ai');
}

/**
 * write_document(page, markdown?, filename?): the words of a document the flow makes, in markdown, and what it is
 * saved as, on a flow whose steps the assistant wrote or a document its procedure gives no words: {ref}, {today} and
 * {key} for a field's value, filled in from each case. Marked for the person to check. Refused for a document with a
 * Word or Excel template (the person's); words the person wrote; a {name} that isn't the case reference, today or a field; a
 * web or email address (the person's to write); words too long, or nothing given.
 */
export function writeDocument(flow, { page, markdown, filename }, { known = [] } = {}) {
  const p = pageNamed(flow, page);
  if (p.role !== 'document') refuse(`${tag(p.id)} isn’t a document to make`);
  if (p.document?.template) refuse(`${tag(p.id)} is made from ${aTemplate(p.document.template)} the person gave: they change it in the Flow builder`);
  const fromProcedure = flow.procedure?.from !== DESCRIBED;
  if (fromProcedure && !wordlessDocument(flow, p)) refuse(`${tag(p.id)}’s words are written already, the procedure’s or the person’s: the flow makes it as written, and only the person changes them, in the Flow builder`);
  const parts = Object.entries({ markdown, filename }).filter(([, v]) => v !== undefined);
  if (!parts.length) refuse('Give the document’s markdown, its filename, or both');
  for (const [k, v] of parts) {
    if (typeof v !== 'string' || (k === 'markdown' && !v.trim())) refuse(`${k} is ${k === 'markdown' ? 'the document’s words, in markdown' : 'what it is saved as, in words'}`);
    if (v.length > (k === 'markdown' ? MARKDOWN_MAX : FILENAME_MAX)) refuse(`The ${k} is over ${k === 'markdown' ? MARKDOWN_MAX : FILENAME_MAX} characters`);
    if (placeholdersIn(v).length || /redacted:/i.test(v)) refuse('A document’s words hold no redacted value: use {key} for a value from the case');
    // A web or email address in a letter is the person's to write, as an address to send to is.
    if (/\b(?:https?:\/\/|www\.|mailto:)|[\w.+-]+@[\w-]+\.[\w.]+/i.test(v)) refuse('A document’s words hold no web or email address: the person adds those in the Flow builder. Write the rest, and tell them where one goes');
    noPersonal([v], `The document’s ${k}`, known);
    const unknown = [...new Set([...v.matchAll(/\{([^{}\s]{1,60})\}/g)].map((m) => m[1]).filter((n) => n !== 'ref' && n !== TODAY && !Object.hasOwn(flow.fields, n)))];
    if (unknown.length) refuse(`${unknown.map((n) => `{${n}}`).join(', ')} ${unknown.length === 1 ? 'isn’t' : 'aren’t'} the case reference ({ref}), today ({today}) or a field of the flow: use the fields’ keys in /flow/flow.md`);
  }
  const mine = !documentWords(p.document).trim() || (!fromProcedure && p.drafted) || p.documentBy === 'ai';
  if (!mine) refuse(`The person wrote ${tag(p.id)}’s words: they change them in the Flow builder`);
  setDocument(p, Object.fromEntries(parts));
  p.documentBy = 'ai';
  const names = [...new Set(parts.flatMap(([, v]) => [...v.matchAll(/\{([^{}\s]{1,60})\}/g)].map((m) => m[1])))];
  return `${tag(p.id)}’s ${parts.map(([k]) => (k === 'markdown' ? 'words' : 'file name')).join(' and ')} ${parts.length === 1 && parts[0][0] === 'filename' ? 'is' : 'are'} written${names.length ? `, with ${names.map((n) => `{${n}}`).join(', ')} filled in from each case` : ', with no value from the case in it'}. The person checks it, and can make a sample in the Flow builder`;
}

// The values a step uses: reads, fills, notes, checks, or names in its email or document.
const valuesOfStep = (step) => [
  ...(Array.isArray(step.reads) ? step.reads : []), ...(Array.isArray(step.fills) ? step.fills : []), ...(typeof step.notes === 'string' ? [step.notes] : []),
  ...(isObj(step.check) && typeof step.check.value === 'string' ? [step.check.value] : []),
  ...(isObj(step.email) ? ['to', 'cc', 'subject', 'body'].flatMap((k) => templateVars(typeof step.email[k] === 'string' ? step.email[k] : '')) : []),
  ...(isObj(step.document) ? ['markdown', 'filename'].flatMap((k) => templateVars(typeof step.document[k] === 'string' ? step.document[k] : '')) : []),
];
export const OFF = { manually: 'manually', notNeeded: 'notNeeded' };

/**
 * Steps the caseworker does manually, or that aren't needed: only with the person's yes to ask_user's `change`
 * (session.js), never through a file, as the person's own Not needed and Make it… do it. steps: procedure step ids;
 * to: 'manually' or 'notNeeded'.
 * - manually: work away from the computer (a call, a home visit, a paper form) or on a system with no page. The page
 *   that is each step's own becomes a page to visit with no address or template, its instructions the steps' words,
 *   so a case shows it and the caseworker marks it done; a value only its steps read is typed by the caseworker. A
 *   step that is a line in another page's instructions, or a field, is the caseworker's already.
 * - notNeeded: each step is taken off its page (a page left with no step goes; one left with steps is what they make
 *   it), its own field goes, and it is marked not needed; a field of a value only those steps used goes too.
 * Refused for an unknown step; a page or field the person changed, or a page whose template has found values; a page
 * also the own page of a step not named (manually); a rule; a page left needing a decision's field that went. The
 * whole change is refused, never half made.
 */
export function stepsOff(flow, change) { return offPlan(flow, change).said; }

/**
 * What stepsOff() does, made on the flow it is given, with what the person is told it changes, built from the change
 * itself (never the model's words): the steps by number and the procedure's words, the pages, the fields that go.
 * Refused whole when it would add a problem to the flow (a step that goes back with nowhere to go), or leave it
 * without a page to clip or a form to fill it needs.
 */
export function offPlan(flow, change) {
  // Each error by what it is about, not its words (a page renamed keeps its errors), counted.
  const errors = (f) => {
    const out = new Map();
    for (const i of validateFlow(f).filter((x) => x.level === 'error')) {
      const about = i.pageId || i.key || i.timelineId ? `${i.pageId || ''}|${i.key || ''}|${i.timelineId || ''}` : i.text;
      const k = `${i.code}|${about}`;
      out.set(k, { n: (out.get(k)?.n || 0) + 1, text: i.text });
    }
    return out;
  };
  const had = errors(flow);
  const roles = ['input', 'output'].filter((r) => pagesOf(flow, r).length);
  // A wait with no work after it (nothing but other waits and steps that go back): it would wait for nothing.
  const idle = (f) => { const j = journeyOf(f); return new Set(j.filter((p, i) => isWaitPage(p) && !j.slice(i + 1).some((q) => !isWaitPage(q) && !isBackPage(q))).map((p) => p.id)); };
  const idleBefore = idle(flow);
  const plan = takeOff(flow, change);
  const waits = [...idle(flow)].filter((id) => !idleBefore.has(id));
  // A wait of the procedure's (a step on it): named too, or the change is refused. One added in the Flow builder (no
  // step) the assistant can't name: the change is made, and the person is told to remove that wait themselves.
  const stepped = waits.filter((id) => (pageOf(flow, id).procedure || []).length);
  if (stepped.length) {
    const n = (id) => pageOf(flow, id).procedure.map((x) => stepInfo(flow, x).number).join(', ');
    refuse(`That would leave ${stepped.map((id) => `the wait (step ${n(id)})`).join(' and ')} with nothing after it: name the wait too, or leave those steps`);
  }
  const own = waits.filter((id) => !stepped.includes(id));
  if (own.length) {
    const note = `${own.map((id) => `the wait ${tag(id)}`).join(' and ')} ${own.length === 1 ? 'is' : 'are'} left with nothing after ${own.length === 1 ? 'it' : 'them'}: the person removes ${own.length === 1 ? 'it' : 'them'} in the Flow builder`;
    plan.changed = [...(plan.changed || []), `${own.map((id) => pageOf(flow, id).name || id).join(', ')}: a wait with nothing after it, for the person to remove in the Flow builder`];
    plan.said = `${plan.said}; ${note}`;
  }
  const added = [...errors(flow)].find(([k, v]) => v.n > (had.get(k)?.n || 0));
  if (added) refuse(`That would leave the flow with a problem: ${added[1].text}. Leave those steps as they are`);
  for (const r of roles) if (!pagesOf(flow, r).length && needed(flow, r)) refuse(`The flow would have no ${ROLES[r].toLowerCase()} left, and it needs one`);
  return plan;
}

function takeOff(flow, { steps, to }) {
  if (!Object.hasOwn(OFF, to)) refuse('to is "manually" or "notNeeded"');
  const ids = [...new Set((Array.isArray(steps) ? steps : []).map(String))];
  if (!ids.length || ids.length > 40) refuse('Name 1 to 40 steps, by id');
  const named = ids.map((id) => stepInfo(flow, id)).sort((a, b) => a.i - b.i);
  const doc = docOf(flow);
  const placeOf = (s) => coverage(flow, doc).steps[s.i].place;
  const said = [];
  const shown = { to, steps: named.map((s) => ({ number: s.number, text: s.step.text })), pages: [], changed: [], fields: [], already: [] };
  const pageFor = (s, place) => {
    const p = pageOf(flow, place.pageId);
    if (!p.drafted) refuse(`Step ${s.number} is on ${tag(p.id)}, which the person changed: the person changes it in the Flow builder`);
    if (foundOn(p)) refuse(`Step ${s.number} is on ${tag(p.id)}, whose template has found values: the person changes it in the Flow builder`);
    if (['scan', 'fetch'].includes(p.role) || p.parent) refuse(`Step ${s.number} is on ${tag(p.id)}, a page that reads by itself: the person changes it`);
    return p;
  };
  if (to === 'manually') {
    const done = new Set();
    for (const s of named) {
      const place = placeOf(s);
      if (!place || place.type === 'notNeeded') refuse(`Step ${s.number} isn’t in the flow: put it on a page first`);
      if (place.type === 'rule') refuse(`Step ${s.number} is a rule on ${tag(place.key)}: the person changes rules in the Flow builder`);
      if (place.type === 'field' || place.type === 'instructions') { said.push(`step ${s.number} is ${place.type === 'field' ? `the field ${tag(place.key)}` : `a line in ${tag(place.pageId)}’s instructions`}, the caseworker’s already`); shown.already.push(s.number); continue; }
      // A wait is the caseworker's already: the case sets it aside until its date, and nothing is done on a page.
      if (place.type === 'page' && isWaitPage(pageOf(flow, place.pageId))) { said.push(`step ${s.number} is a wait, the caseworker’s already`); shown.already.push(s.number); continue; }
      const p = pageFor(s, place);
      if (done.has(p.id)) continue;
      // Every step the page is the own page of goes manually with it.
      const owners = (p.procedure || []).map((x) => stepInfo(flow, x)).filter((x) => PAGE_ROLE[x.kind] === p.role);
      const other = owners.find((x) => !ids.includes(x.step.id));
      if (other) refuse(`${tag(p.id)} is also step ${other.number}’s page: name that step too, or split the page first`);
      // The values its steps read that no other page gathers: the caseworker types them.
      const reads = new Set((p.procedure || []).flatMap((x) => stepInfo(flow, x).step.reads || []));
      const elsewhere = new Set(flow.pages.filter((q) => q !== p).flatMap((q) => [...keysOf(q), ...(q.procedure || []).flatMap((x) => (q.role === 'input' ? stepInfo(flow, x).step.reads || [] : []))]));
      for (const vid of reads) {
        const key = fieldOfValue(flow, vid);
        if (key && !elsewhere.has(key) && !(isObj(flow.fields[key].bound) && flow.fields[key].bound.page !== p.id)) flow.fields[key] = cleanDef({ ...flow.fields[key], manual: true, bound: 'typed' });
      }
      for (const k of ['email', 'emailBy', 'document', 'documentBy', 'form', 'fromSystem', 'choose', 'annotations', 'autoClipDelay', 'formId', 'profileId', 'drafted']) delete p[k];
      Object.assign(p, { role: 'guide', url: '', match: '', required: [], draft: null });
      done.add(p.id);
      shown.pages.push(p.name);
      said.push(`${tag(p.id)} is now a page to visit with no address: the caseworker does its steps manually and marks it done`);
    }
    if (!done.size) refuse(`${named.length === 1 ? 'That step is' : 'Those steps are'} the caseworker’s already: ${said.join('; ')}`);
    return { said: `${said.join('; ')}`, ...shown };
  }
  // Not needed: off their pages and fields first, then checked as a whole.
  const touched = new Map(); // page id → the steps that went from it
  const goneFields = new Set();
  const off = (p, st) => touched.set(p.id, [...(touched.get(p.id) || []), st]);
  for (const s of named) {
    const place = placeOf(s);
    if (place?.type === 'rule') refuse(`Step ${s.number} is a rule on ${tag(place.key)}: the person changes rules in the Flow builder`);
    const lines = [s.step.text];
    if (place?.type === 'page' || place?.type === 'instructions') {
      const p = pageFor(s, place);
      p.procedure = (p.procedure || []).filter((x) => x !== s.step.id);
      dropLine(p, s.step.text);
      off(p, s.step);
    } else if (place?.type === 'field') {
      const f = flow.fields[place.key];
      // A note's field is its value's: it goes below, with the values no step left uses.
      if (s.kind !== 'note') {
        if (!f.drafted) refuse(`Step ${s.number} is the field ${tag(place.key)}, which the person changed: the person removes it in the Flow builder`);
        // A question's line, where the draft asks it.
        if (s.kind === 'decide') lines.push(`Answer “${f.label}”`);
        shown.fields.push(f.label || place.key);
        delete flow.fields[place.key];
        goneFields.add(place.key);
      }
    }
    // The step's words on a drafted page they aren't a step of (a note's instructions under its answer, a question).
    for (const q of flow.pages) {
      if (!q.drafted || q.draft) continue;
      const own = String(q.step?.text || '').split('\n');
      for (const line of lines.filter((l) => own.includes(l) && !(q.procedure || []).includes(s.step.id))) { dropLine(q, line); off(q, s.step); }
    }
    flow.procedure.notNeeded = [...new Set([...(flow.procedure.notNeeded || []), s.step.id])];
  }
  // A page left with no step and no words goes; one left with steps is what they make it.
  const gone = new Set();
  for (const [id, went] of touched) {
    const p = pageOf(flow, id);
    if (!(p.procedure || []).length && !String(p.step?.text || '').trim()) gone.add(id);
    else {
      const was = { name: p.name, role: p.role, email: !!p.email, document: !!p.document };
      settle(flow, p, went);
      // A page that stays but changes: said too.
      if (p.role !== was.role) shown.changed.push(`${was.name}: now ${an(ROLES[p.role])}${was.email && !p.email ? ', and its email goes' : was.document && !p.document ? ', and its document goes' : ''}`);
    }
  }
  for (const id of gone) {
    shown.pages.push(pageOf(flow, id).name);
    try { removePage(flow, id); } catch (e) { refuse(`${tag(id)} can’t go: ${e.message}`); }
  }
  // The fields of values no step left in the flow uses, as drafted and found on no page.
  const notNeeded = new Set(flow.procedure.notNeeded);
  const flat = flattenSteps(doc);
  const used = new Set(flat.filter(({ step }) => !notNeeded.has(step.id)).flatMap(({ step }) => valuesOfStep(step)));
  // The fields a value still in the flow is worked out from (its derive's sources, the fields its choices compare),
  // and those a page's condition compares: kept, as typed when no page is left to gather them.
  const worksOut = new Set([
    ...Object.entries(flow.fields).filter(([k]) => !goneFields.has(k)).flatMap(([, f]) => [...deriveSources(f.derive), ...waysOf(f.derive).flatMap((d) => (Array.isArray(d?.choose) ? d.choose.flatMap((c) => conditionFields(c?.when)) : []))]),
    ...flow.pages.flatMap((q) => conditionFields(q.step?.when)),
  ]);
  for (const vid of new Set(named.flatMap((s) => valuesOfStep(s.step)))) {
    const key = fieldOfValue(flow, vid);
    const f = key ? flow.fields[key] : null;
    if (!key || used.has(vid) || !f.drafted || (isObj(f.bound) && pageOf(flow, f.bound.page))) continue;
    if (flow.pages.some((q) => keysOf(q).includes(key) || Object.values(isObj(q.email) ? q.email : {}).some((t) => templateVars(t).includes(key)) || (q.role === 'document' && documentKeys(q.document, flow.fields).includes(key)))) continue;
    if (worksOut.has(key)) {
      if (!f.manual) { flow.fields[key] = cleanDef({ ...f, manual: true, bound: 'typed' }); shown.changed.push(`${f.label || key}: typed by the caseworker, as a value worked out from it is still needed`); }
      continue;
    }
    shown.fields.push(f.label || key);
    delete flow.fields[key];
    goneFields.add(key);
  }
  // A page left needing a field that went (a decision's answer) can't be: its steps are named too, or none go.
  for (const q of flow.pages) {
    const lost = conditionsOf(q.step?.when).find((w) => goneFields.has(w?.field));
    if (lost) refuse(`${tag(q.id)} is needed only for an answer to a question that would go: name its steps too`);
    // A page that goes on by the answer to a question that would go: the pages its answers lead to go too, and the
    // case then goes on from it its own way.
    if (isObj(q.go) && goneFields.has(q.go.field)) {
      const still = [...new Set(Object.values(isObj(q.go.to) ? q.go.to : {}).filter((id) => id && pageOf(flow, id)))];
      if (still.length) refuse(`${tag(still[0])} is needed only for an answer to a question that would go: name its steps too`);
      delete q.go;
    }
  }
  for (const key of goneFields) for (const q of flow.pages) q.required = (q.required || []).filter((k) => k !== key);
  const numbers = named.map((s) => s.number).join(', ');
  const n = (list, one, many) => (list.length === 1 ? one : many);
  const goneList = [...gone];
  const fieldList = [...goneFields];
  const line = `${n(named, 'Step', 'Steps')} ${numbers} ${n(named, 'is', 'are')} left out${goneList.length ? `; ${n(goneList, 'the page', 'the pages')} ${goneList.map(tag).join(', ')} ${n(goneList, 'goes', 'go')}` : ''}${fieldList.length ? `; ${n(fieldList, 'the field', 'the fields')} ${fieldList.map(tag).join(', ')} ${n(fieldList, 'goes', 'go')}` : ''}`;
  return { ...shown, said: line };
}

/** The operations the tools run on a copy of the flow, by tool name. */
export const OPERATIONS = { set_links: setLinks, set_pattern: setPatternOp, write_steps: writeSteps, write_email: writeEmail, write_document: writeDocument, order_fields: orderFields, place_step: placeStep, merge_pages: mergePages, split_page: splitPage, bind_value: bindValue, mark_typed: markTyped, mark_sometimes: markSometimes, set_rule: setRule, set_condition: setCondition };

// ------------------------------------------------------------------ a step's links (set_links)

/** A step's links at most, as steps.json takes them (lib/journey.js). */
export const MAX_LINKS = 12;
/**
 * What the assistant is told when it may not write filters or patterns: format hints are off (Privacy), so the
 * placeholders it sees say nothing of a value's shape. One line, for it to tell the person as it is.
 */
export const FORMAT_OFF = {
  mine: 'Filters need format hints, which are off in Privacy. Add them in the link editor.',
  locked: 'Filters need format hints, which your organisation has turned off. Add them in the link editor.',
};

/**
 * A link's address as the assistant sees it: its {key|…} parts as they are, and in the rest each word with a digit
 * (an id the person typed in, a record's number) as {part}. So the flow's files never hold an id from an address.
 */
export function linkShape(tpl) {
  const s = String(tpl || '');
  let out = '';
  let at = 0;
  const plain = (t) => t.replace(/[A-Za-z_-]*\d[\w.-]*/g, (m) => (/\.[a-z]{2,5}$/i.test(m) ? `{part}${/\.[a-z]{2,5}$/i.exec(m)[0]}` : '{part}'));
  for (const m of s.matchAll(LINK_VAR)) { out += plain(s.slice(at, m.index)) + m[0]; at = m.index + m[0].length; }
  return out + plain(s.slice(at));
}

/**
 * A link tried on this computer: for each address the flow's pages were seen at here, with the values known for it
 * (samples: [{ pageId, url, vars }], from the sidebar), whether the link fills to it. Counts only, for the assistant:
 * { matched, differs, none } (none: nothing to compare it with: no address seen here for its page, or a value it
 * needs isn't known). rows: each with its real values, for the approval card only, never sent.
 */
export function tryLink(flow, link, samples = []) {
  const rows = [];
  for (const smp of samples.filter((x) => !link.to || x.pageId === link.to)) {
    const f = fillTemplate(link.url, smp.vars || {}, patternsOf(flow));
    rows.push({ seen: smp.url, filled: f.url, missing: f.missing, ok: !!f.url && sameAddress(f.url, smp.url) });
  }
  const matched = rows.filter((r) => r.ok).length;
  const differs = rows.filter((r) => !r.ok && r.filled).length;
  return { matched, differs, none: rows.length ? rows.length - matched - differs : 0, rows };
}
export const triedText = (t) => (!t.rows.length ? 'nothing seen here to try it on' : `matched ${t.matched} of ${t.rows.length} address${t.rows.length === 1 ? '' : 'es'} seen here${t.differs ? `; ${t.differs} differ${t.differs === 1 ? 's' : ''}` : ''}${t.none ? `; ${t.none} without a value it needs` : ''}`);

/**
 * set_links(page, links): a step's links, in order, replacing those it has: each { label, to?, url }. to: the page
 * it opens (an id; url may then be ''), url: a web address of the person's sites, its values as {key} or
 * {key|filter|…}. A url given as the shape the assistant was shown (linkShape()) keeps the link's own address.
 * Refused: an address that isn't one of the person's sites (hosts); one with a filter or re:name while format hints
 * are off (format: { on, locked }); a template the flow builder would refuse; words that hold someone's details.
 */
export function setLinks(flow, { page, links }, { hosts = null, format = { on: true }, known = [] } = {}) {
  const p = pageNamed(flow, page);
  if (!Array.isArray(links)) refuse('links is a list of { "label": "words on the button", "to": "a page id or empty", "url": "https://…/{key}" }');
  if (links.length > MAX_LINKS) refuse(`A step has at most ${MAX_LINKS} links`);
  const before = p.step?.links || [];
  const out = links.map((l, i) => {
    if (!isObj(l) || Object.keys(l).some((k) => !['label', 'to', 'url'].includes(k))) refuse('Each link is { "label", "to", "url" }');
    const label = String(l.label ?? '').trim();
    const to = typeof l.to === 'string' && l.to ? l.to : '';
    if (to && !pageOf(flow, to)) refuse(`${tag(to)} isn’t a page of the flow: the pages are in /flow/flow.md`);
    if (label.length > 80) refuse('A link’s words are at most 80 characters');
    // The address as shown keeps the link's own (one at the same place, or with the same words).
    const was = [before[i], ...before].find((x) => x && (linkShape(x.url) === l.url || x.url === l.url));
    let url = was ? was.url : String(l.url ?? '').trim();
    if (!url && to) url = '';
    else {
      if (/\{part\}/.test(url)) refuse('{part} stands for a part of an address you weren’t shown: give the link’s address as you were shown it, or ask the person (ask_user)');
      if (placeholdersIn(url).length || /redacted:/i.test(url)) refuse('An address holds no redacted value: use {key} for a value from the case');
      if (!was) {
        const errs = templateErrors(url, flow.fields, patternsOf(flow));
        if (errs.length) refuse(`The address ${errs.join('; ')}`);
        let host = '';
        try { host = new URL(url.replace(LINK_VAR, 'x')).hostname.toLowerCase(); } catch { /* checked above */ }
        if (hosts && !hosts.has(host)) refuse(`${host || 'That address'} isn’t one of the person’s sites. Ask the person (ask_user) whether it is one of theirs first. Nothing changed`);
        if (!format.on && /\{[A-Za-z]\w*\|/.test(url)) refuse(`Format hints are off, so you can’t write filters or patterns: write {key} alone, and tell the person, in these words: “${format.locked ? FORMAT_OFF.locked : FORMAT_OFF.mine}”. Nothing changed`);
        noPersonal([url.replace(LINK_VAR, '')], 'The address', known);
      }
    }
    noPersonal([label], 'The link’s words', known);
    return { label, to, url };
  });
  const same = out.length === before.length && out.every((l, i) => l.label === before[i].label && l.to === (before[i].to || '') && l.url === before[i].url);
  if (same) return `${tag(p.id)}’s links are as they were`;
  p.step = { ...(p.step || { text: '' }), links: [] };
  for (const l of out) addLink(p, l);
  p.linksBy = 'ai';
  const labels = Object.fromEntries(Object.entries(flow.fields).map(([k, f]) => [k, f.label]));
  const words = out.map((l) => `“${l.label || 'a link'}”${l.url ? `: ${linkWords(l.url, labels).join('; ') || 'no value from the case'}` : ''}`);
  return `${tag(p.id)}’s links are ${out.length ? words.join(', ') : 'none'}`;
}

/**
 * set_pattern(name, pattern): a named pattern of the flow, { match, write?, examples? }, or null to take away one no
 * link uses. Refused while format hints are off, as a link's filters are; with its problems (it doesn't compile in
 * RE2, its write adds / ? # %, an example fails); and when it holds what looks like someone's details.
 */
export function setPatternOp(flow, { name, pattern }, { format = { on: true }, known = [] } = {}) {
  if (!PATTERN_NAME.test(String(name))) refuse('A pattern’s name is letters and digits, starting with a letter, such as niDigits');
  if (pattern === null) {
    if (!patternsOf(flow)[name]) return `There is no pattern ${tag(name)}`;
    if (patternUses(flow, name).length) refuse(`${tag(name)} is used (${patternUses(flow, name).map((u) => u.what).join('; ')}): take it out of those first`);
    putPattern(flow, name, null);
    return `The pattern ${tag(name)} is taken away`;
  }
  if (!format.on) refuse(`Format hints are off, so you can’t write patterns. Tell the person, in these words: “${format.locked ? FORMAT_OFF.locked : FORMAT_OFF.mine}”. Nothing changed`);
  if (!isObj(pattern) || Object.keys(pattern).some((k) => !['match', 'write', 'examples'].includes(k))) refuse('A pattern is { "match", "write"?, "examples"? }');
  const errs = patternErrors(name, pattern);
  if (errs.length) refuse(errs.join('; '));
  if (!(pattern.examples || []).length) refuse('Give a pattern at least one made-up example, { "value", "out" }, so it is checked');
  noPersonal([pattern.match, pattern.write || ''], 'The pattern', known);
  putPattern(flow, name, pattern);
  const ex = exampleResults(patternsOf(flow)[name]);
  return `The pattern ${tag(name)} is kept: ${ex.length === 1 ? 'its example gives what it says' : `its ${ex.length} examples give what they say`}`;
}
