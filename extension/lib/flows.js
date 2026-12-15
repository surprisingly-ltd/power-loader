// Flows: what a library author makes in Power Loader, with or without a connected library. A flow is the forms
// a case fills (output pages), the pages it clips from (input pages) and the contract between them: the
// fields, defined once. It compiles to the files of a library, so a maintainer can add it as it is.
// Pure functions, no browser APIs. See docs/plans/flow-authoring.md at v1.1.0.
//
// Flow: { schema, id, name, guidance, created, updated, fields: { key: FieldDef }, pages: [Page],
//         journey?: [pageId] (the order the caseworker takes the pages), timelines?: [Timeline] }
// Page: { id, role: 'output' | 'input' | 'guide' | 'email' | 'scan' | 'fetch' | 'document' | 'external', name, url, required: [key], draft: Draft | null,
//         match? (guide pages and fetch steps), step?: { text, links: [{ id, label, url, to }], when? (a condition or a list: lib/journey.js) },
//         back?: { to: pageId, procedure?: { step, answer } } (a guide page with no address that goes back to an
//         earlier step, to, to do the steps from there again: docs/plans/procedure-loops.md; procedure, the answer it
//         was drafted from),
//         go?: { field, to: { option: pageId } }, next?: pageId, end?: true (a graph flow, powerloader-flow/3: where the
//         case goes on to, by the answer to a choice field, to a page, or nowhere; with none, the page after it; each
//         to a later page: docs/plans/graph-procedures.md),
//         choose?: { label, next: pageId } (a guide page where the caseworker chooses the case: the next page's
//         address, which has {ref} in it, gives the case reference),
//         fetch? { requests: [{ id, name, pageId, url, required, each? }], then: { to, url, open: 'ask' }, show? } (fetch
//         steps). A request with each: { pageId, list, max } fetches every link in the list field `list` that the
//         page each.pageId reads (the trigger page's own profile, a child of the step too), read with pageId.
//         parent?: fetch step id (a page to clip that a fetch step fetches: not a step of its own),
//         email? { to, cc, subject, body } (email steps), scan? { reads: [{ key, anchor, pattern }] } (scan steps),
//         document? { template: Template | null, filename } (document steps; Template as lib/journey.js has it),
//         external? { system, fields: [key], copy: { format, header } } (external application steps: the
//         application's name, may be empty; the fields it takes, in the form's order, a field or ref; Copy all's
//         format, lib/copy.js), with formId? and form? as an output page has them,
//         fromExternal?: role (a page made from one of that role when its system was marked external: markExternal()),
//         annotations?: [{ id, selector, type, style, html }] (notes drawn on the page; see lib/annotations.js),
//         autoClipDelay?: ms (input pages: with auto-clip on, how long to wait after the page loads) }
//   An output page's draft is a fill draft (box → field); an input page's is an extraction draft. A guide
//   page (a case list, a search page) has no draft: it is a step on the way, with its instructions and links.
//   An email step is an email the caseworker sends from their own email app, its parts templated from the
//   case. A scan step reads a screenshot (a desktop system, a letter) with OCR on this computer: it gathers
//   its fields like a page to clip, and can read the case reference (key "ref"). A fetch step fetches pages
//   from its trigger page (url and match, as for a page to visit) when the caseworker presses its button; each
//   request's page is an ordinary page to clip with parent set, so its profile, tests and the contract are reused.
//   A document step is a Word template, kept in the flow as base64, filled in from the case and saved by the
//   caseworker on their computer (lib/docx.js). An external application step is a form in an application outside
//   the browser: made in Build without opening it, its values copied across by the caseworker (lib/copy.js).
// flow.external?: [systemId]: the systems of the procedure the flow was drafted from that are external
//   applications here (markExternal()). On the flow, not the procedure: a procedure is shared, and where a system
//   runs is a fact about this organisation's set-up.
// Timeline: { id, name, series: [{ id, label, kind: 'bar' | 'point', colour, shape, gaps,
//             source: { type: 'page', pageId, rows, label, start, end, at } | { type: 'fields', start, end, at } }] }
import './locators.js';
import { canonical } from './hash.js';
import { TYPES, ruleErrors, typeOf, validateFieldDefs, validateValue } from './fields.js';
import { partFits } from './fill.js';
import { indexLibrary } from './library.js';
import { addressFromSystem, coverage, flattenSteps, flowRoutes, KINDS, kindOf, LIMITS as PROCEDURE_LIMITS, pageSources } from './procedures.js';
import { allowed, globVerdict, isBackgroundRule } from './access.js';
import { LIMITS as NOTE_LIMITS, annotationErrors, noteVars } from './annotations.js';
import { newerMessage, unreadableSchemas } from './schemas.js';
import { CLIP_DELAYS, COLOURS, MAX_CONDITIONS, MAX_LIST, MAX_REQUESTS, MAX_WAIT, SHAPES, STEPS_SCHEMA, STEPS_SCHEMA_2, STEPS_SCHEMA_3, TIMELINES_SCHEMA, WHEN_IS, chooseTemplateErrors, conditionsOf, newerCondition, showErrors, emailErrors, documentErrors, documentKeys, documentWords, isWritten, cleanTemplate, FILENAME_MAX, externalErrors, EXTERNAL_MAX, SYSTEM_MAX, fetchTemplateErrors, scanErrors, templateErrors, templateVars, linkNames, linkPatterns, linkUsesFilters, whenErrors } from './journey.js';
import { COMPARE, LIST_KINDS, MAX_ANY, MAX_SUM, MAX_WAYS, conditionFields, deriveErrors, deriveSources, isAny, waysOf, wayKind } from './logic.js';
import { ITEM, isList, itemWords } from './lists.js';
import { MAX_TEMPLATE } from './docx.js';
import { MARKDOWN_MAX } from './markdown-docx.js';
import { DEFAULT_COPY, isCopyFormat } from './copy.js';
import { EXAMPLES_MAX, PATTERN_MAX, PATTERN_NAME, PATTERNS_MAX, patternErrors } from './value-rules.js';
import {
  editDraft, editPicks, exportBody, isV2, leaksIn, settleSchema, MAX_FORM_PAGES, newFillDraft, pageMarker, newPageDraft, picksOf, randomDraftId, rowPicksOf, SCHEMA as PROFILE_SCHEMA, SCHEMA_1, suggestPatterns,
  elsewhereBoxes,
} from './drafts.js';

export const FLOW_SCHEMA = 'powerloader-flow/1';
// Version 2 adds two things, each written only when a flow uses it (flowSchemaFor()), so a flow that uses neither
// still reads in a Power Loader that knows only /1: an address that writes a value another way ({key|filter}) or
// leaves a part to the caseworker ({*}) (lib/journey.js); and working something out (a comparison, an "either … or",
// a worked-out value) or waiting (lib/logic.js, docs/plans/worked-out-logic.md); and a flow with no form to fill, or no
// page to clip, which a version that knows only /1 would give an empty one and not start.
export const FLOW_SCHEMA_2 = 'powerloader-flow/2';
// Version 3 is version 2, and a graph: pages that say where the case goes on to (go, next, end), drafted from a graph
// procedure (docs/plans/graph-procedures.md). A version that reads only /2 would take such a flow's pages in order,
// every answer's pages one after another, so it refuses the file instead.
export const FLOW_SCHEMA_3 = 'powerloader-flow/3';
// Version 4 is version 3 and named patterns (patterns: a regex that writes a value another way, in a link's
// {key|re:name} or a form's box: lib/value-rules.js), and a document step written in markdown rather than from a
// Word template (document.markdown: lib/markdown-docx.js). It reads every version 3 file, graph or not.
export const FLOW_SCHEMA_4 = 'powerloader-flow/4';
const FLOW_SCHEMAS = [FLOW_SCHEMA, FLOW_SCHEMA_2, FLOW_SCHEMA_3, FLOW_SCHEMA_4];

/**
 * The flow file's schema: the lowest version that holds what it uses. Version 2: a link, a page's address, a fetch's
 * or a template's address with a filter or a part left to the caseworker; a field worked out (`derive`); a condition
 * comparing an amount or a date, an "either … or" or equals on a field without options; a step that waits; a list's
 * value (`each`, lib/lists.js); or no form to fill (and no list of links), or no page to clip.
 */
export function flowSchemaFor(flow) {
  if (usesV4(flow)) return FLOW_SCHEMA_4;
  if (usesV3(flow)) return FLOW_SCHEMA_3;
  if (usesV2Content(flow)) return FLOW_SCHEMA_2;
  // A flow with no page to clip, or no form to fill and no list of links: 1.5.1 would add an empty one and refuse to
  // start it. As version 2, 1.5.1 refuses the file instead.
  if (!pagesOf(flow, 'input').length || (!pagesOf(flow, 'output').length && !hasListRequest(flow))) return FLOW_SCHEMA_2;
  return FLOW_SCHEMA;
}
/** Whether a flow holds what only version 2 can: a link filter, a worked-out or list value, a wait, a newer condition. */
export function usesV2Content(flow) {
  const urls = flow.pages.flatMap((p) => [p.url, p.draft?.profile?.urlPattern, ...(p.step?.links || []).map((l) => l.url), ...(p.fetch?.requests || []).map((r) => r.url), p.fetch?.then?.url]);
  if (urls.some((u) => typeof u === 'string' && linkUsesFilters(u))) return true;
  const fields = flow.fields || {};
  const conds = flow.pages.flatMap((p) => conditionsOf(p.step?.when));
  return Object.values(fields).some((f) => f?.derive !== undefined || f?.yesNoFirst === true || f?.each !== undefined) || flow.pages.some(isWaitPage) || conds.some((w) => newerCondition(w, fields));
}
export const ROLES = { output: 'Form to fill', input: 'Page to clip', guide: 'Page to visit', email: 'Email to send', scan: 'Screenshot to read', fetch: 'Pages to fetch', document: 'Document to make', external: 'External application' };
// Steps that aren't a web page: nothing to bind, read or fill on a page.
export const OFF_PAGE = ['email', 'scan', 'document', 'external'];
// A flow needs a form to fill and a page to clip; pages to visit are optional. A flow that fetches a list of
// links can have no form: its results are rows (an inbox triage), and the page that reads each link is its page.
const NEEDED = ['output', 'input'];
export const isListRequest = (r) => isObj(r?.each);
export const hasListRequest = (flow) => flow.pages.some((p) => p.role === 'fetch' && requestsOf(p).some(isListRequest));
// What a flow ends with: a form it fills, or, with no online form, an email it sends or a note the caseworker writes
// (a page to visit with instructions), or a list of links it fetches (an inbox triage, whose results are rows). A
// flow made from a procedure ends with what the procedure does.
const endsInWords = (flow) => flow.pages.some((p) => p.role === 'email' || p.role === 'document' || (p.role === 'guide' && !isBackPage(p) && !isWaitPage(p) && String(p.step?.text || '').trim()));
// A form in an external application is a form the flow fills too, by hand.
const endsOffForm = (flow) => hasListRequest(flow) || isObj(flow.procedure) || endsInWords(flow) || flow.pages.some((p) => p.role === 'external');
/** Whether a flow needs a page of this role: a form to fill unless it ends off a form; a page to clip unless it ends
 *  with an email, a document or a note (all its work done manually, say). */
export const needed = (flow, role) => (role === 'input' ? !endsInWords(flow) : !endsOffForm(flow));
const now = () => new Date().toISOString();
const rid = (p) => `${p}-${randomDraftId().slice(2)}`;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'page';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function newPage(role, n = 1) {
  return {
    id: rid('p'), role, name: `${ROLES[role]} ${n}`, url: '', required: [], draft: null, ...(role === 'guide' || role === 'fetch' ? { match: '' } : {}),
    ...(role === 'email' ? { email: { to: '', cc: '', subject: '', body: '' } } : {}), ...(role === 'scan' ? { scan: { reads: [] } } : {}),
    ...(role === 'fetch' ? { fetch: { requests: [], then: { to: '', url: '', open: 'ask' } } } : {}),
    ...(role === 'document' ? { document: { template: null, filename: '' } } : {}),
    ...(role === 'external' ? { external: { system: '', fields: [], copy: { ...DEFAULT_COPY } } } : {}),
  };
}

export function newFlow({ name = '', guidance = '' } = {}) {
  return {
    schema: FLOW_SCHEMA, id: rid('f'), name: String(name).trim(), guidance: String(guidance), created: now(), updated: now(),
    fields: {}, pages: [newPage('output'), newPage('input')], journey: [], timelines: [],
  };
}

export const pagesOf = (flow, role) => flow.pages.filter((p) => p.role === role);
/** Pages of a role that are steps of their own: not the pages a fetch step fetches. */
export const stepPagesOf = (flow, role) => pagesOf(flow, role).filter((p) => !p.parent);
export const pageOf = (flow, id) => flow.pages.find((p) => p.id === id) || null;

export function addPage(flow, role) {
  const p = newPage(role, pagesOf(flow, role).length + 1);
  flow.pages.push(p);
  return p;
}

export function removePage(flow, id) {
  const p = pageOf(flow, id);
  if (!p) return false;
  if (NEEDED.includes(p.role) && needed(flow, p.role) && pagesOf(flow, p.role).length <= 1) throw new Error(`A flow needs at least one ${ROLES[p.role].toLowerCase()}`);
  flow.pages.splice(flow.pages.indexOf(p), 1);
  flow.journey = (flow.journey || []).filter((x) => x !== id);
  // A fetch step's pages go with it; a fetched page that goes takes its request with it.
  if (p.role === 'fetch') for (const r of requestsOf(p)) for (const cid of [r.pageId, r.each?.pageId]) { const child = pageOf(flow, cid); if (child) flow.pages.splice(flow.pages.indexOf(child), 1); }
  for (const q of flow.pages) if (q.role === 'fetch') q.fetch.requests = requestsOf(q).filter((r) => r.pageId !== id && r.each?.pageId !== id);
  for (const q of flow.pages) for (const l of q.step?.links || []) if (l.to === id) l.to = '';
  for (const q of flow.pages) if (q.choose?.next === id) delete q.choose;
  for (const q of flow.pages) if (isBackPage(q) && q.back.to === id) q.back.to = '';
  // Its stop and the date it was first grounded go with it.
  for (const k of ['cuts', 'groundedPages']) {
    if (!Array.isArray(flow.procedure?.[k])) continue;
    flow.procedure[k] = flow.procedure[k].filter((x) => x?.page !== id);
    if (!flow.procedure[k].length) delete flow.procedure[k];
  }
  // A graph's jumps to it are left to choose again (a problem the checks name).
  for (const q of flow.pages) {
    if (q.next === id) q.next = '';
    if (isObj(q.go?.to)) for (const k of Object.keys(q.go.to)) if (q.go.to[k] === id) q.go.to[k] = '';
  }
  for (const q of flow.pages) if (q.fetch?.then?.to === id) q.fetch.then.to = '';
  for (const t of flow.timelines || []) for (const s of t.series) if (s.source?.pageId === id) s.source.pageId = '';
  // What a procedure's draft said about the page's steps goes with it: making a step again says it anew.
  if (Array.isArray(flow.procedure?.notes) && Array.isArray(p.procedure)) {
    flow.procedure.notes = flow.procedure.notes.filter((n) => !p.procedure.includes(n?.step));
    if (!flow.procedure.notes.length) delete flow.procedure.notes;
  }
  return true;
}

// ------------------------------------------------------------------ the caseworker's steps

const ROLE_ORDER = { guide: 0, fetch: 0, input: 1, scan: 1, output: 2, external: 2, email: 3, document: 3 };

/**
 * The pages in the order the caseworker takes them: the author's order, then any page not placed yet. A page
 * a fetch step fetches isn't a step of its own.
 */
export function journeyOf(flow) {
  const byId = new Map(flow.pages.filter((p) => !p.parent).map((p) => [p.id, p]));
  const placed = [...new Set(flow.journey || [])].filter((id) => byId.has(id));
  const isPlaced = new Set(placed);
  const rest = [...byId.values()].filter((p) => !isPlaced.has(p.id)).sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  return [...placed.map((id) => byId.get(id)), ...rest];
}

/**
 * Move a page earlier (-1) or later (+1) in the caseworker's steps. In a graph flow every route stays as it was: a page
 * that went on to the page after it goes on to that page still, by next, and a move that would put a page before one
 * that goes on to it is refused (it throws, saying which), so the order stays one the routes can be walked in.
 */
export function moveStep(flow, id, delta) {
  const order = journeyOf(flow).map((p) => p.id);
  const i = order.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return false;
  const was = [...order];
  [order[i], order[j]] = [order[j], order[i]];
  if (isGraphFlow(flow)) keepRoutes(flow, was, order);
  flow.journey = order;
  return true;
}

// A graph flow's routes through a new order of its pages (moveStep()): each page's way on (its next, the end, or the
// page after it in the old order) is checked against the new order, then written as next only where it isn't the page
// after it now. Nothing changes when a way would go to an earlier page: it throws instead.
function keepRoutes(flow, was, order) {
  const at = new Map(order.map((x, n) => [x, n]));
  const way = new Map(was.map((x, n) => { const p = pageOf(flow, x); return [x, p.end === true ? null : typeof p.next === 'string' ? p.next : was[n + 1] ?? null]; }));
  for (const x of order) {
    const p = pageOf(flow, x);
    for (const to of [way.get(x), ...jumpsOf(p)].filter(Boolean)) {
      if (at.has(to) && at.get(to) <= at.get(x)) throw new Error(`${p.name} goes on to ${pageOf(flow, to)?.name || 'a step'}, so ${pageOf(flow, to)?.name || 'it'} has to stay after it`);
    }
  }
  order.forEach((x, n) => {
    const p = pageOf(flow, x);
    const to = way.get(x);
    if (p.end === true || to === '') return;
    if (to === null) { if (n < order.length - 1) p.end = true; return; }
    if (to === order[n + 1]) delete p.next;
    else p.next = to;
  });
}

const stepOf = (page) => { page.step = { text: '', links: [], ...(page.step || {}) }; page.step.links = page.step.links || []; return page.step; };

// A page drafted from a procedure stays marked as drafted until the person changes it: its name, step or profile. So
// does a page changed when its system was marked external: once the person changes it, it stays as it is
// (lib/procedures.js markInBrowser()).
const changed = (page) => { delete page.drafted; delete page.fromExternal; };

export function setStepText(page, text) { stepOf(page).text = String(text || '').slice(0, 5000); changed(page); }

// A condition as a flow keeps it: its shape only. validateFlow() says what's wrong with its field or value. A
// comparison keeps its number, date or { field }; an "either … or" its conditions, none of them one itself.
const cleanCondition = (w) => {
  if (isAny(w)) { const any = w.any.slice(0, MAX_ANY).filter((x) => !isAny(x)).map(cleanCondition).filter(Boolean); return any.length ? { any } : null; }
  if (!isObj(w) || typeof w.field !== 'string' || !w.field) return null;
  if (COMPARE.includes(w.is)) {
    const v = isObj(w.value) && typeof w.value.field === 'string' ? { field: w.value.field.slice(0, 40) } : typeof w.value === 'number' && Number.isFinite(w.value) ? w.value : String(w.value ?? '').slice(0, 10);
    return { field: w.field.slice(0, 40), is: w.is, value: v };
  }
  return WHEN_IS.includes(w.is) ? { field: w.field.slice(0, 40), is: w.is, ...(w.is === 'equals' ? { value: String(w.value ?? '').slice(0, 200) } : {}) } : null;
};

/**
 * When the step is needed: null (always), one condition, or a list of them that must all hold, at most 10:
 * { field, is: 'missing' | 'present' }, field a field key or ref, or { field, is: 'equals', value }, value one of
 * the field's options. One condition is kept on its own, more as a list. The caseworker's Next passes over a step
 * that isn't needed for the case (lib/journey.js stepNeeded()).
 */
/**
 * When a step is needed. by: left out, the person's edit (the page is theirs from then on); 'ai', proposed by an AI
 * request (✦ Write the steps) for the person to check, the page still as drafted; 'person', the person keeping a
 * proposal as it is (Keep it), the page still as drafted.
 */
export function setStepWhen(page, when, { by } = {}) {
  const st = stepOf(page);
  const clean = cleanWhen(when);
  if (clean) st.when = clean;
  else delete st.when;
  if (by === 'ai') { if (clean) st.whenBy = 'ai'; else delete st.whenBy; return; }
  // On a page drafted from a procedure, the person's choice now, always needed included: the assistant
  // never replaces it (its own proposals are whenBy 'ai', set by lib/assistant/tools.js setCondition()).
  if (Array.isArray(page.procedure) || by === 'person') st.whenBy = 'person';
  else delete st.whenBy;
  if (by !== 'person') changed(page);
}

/** Keep what the assistant set from the person's answer to it (an email's recipient or copy), as it is. */
export function keepEmailPart(page, part) {
  if (!isObj(page.emailBy)) return;
  delete page.emailBy[part];
  if (!Object.keys(page.emailBy).length) delete page.emailBy;
}

function cleanWhen(when) {
  const list = conditionsOf(when).slice(0, MAX_CONDITIONS).map(cleanCondition).filter(Boolean);
  return !list.length ? null : list.length === 1 ? list[0] : list;
}

/** Take one condition off a step, by its place in the list; the others stay. */
export function removeCondition(page, index) {
  setStepWhen(page, conditionsOf(page.step?.when).filter((_, i) => i !== index));
}

/** A link the caseworker follows from this step. url is a template: {ref}, or {fieldKey} for a case value. */
export function addLink(page, { label = '', url = '', to = '' } = {}) {
  const link = { id: rid('l'), label: String(label).slice(0, 80), url: String(url).slice(0, 2000), to: String(to) };
  stepOf(page).links.push(link);
  return link;
}

export function setLink(page, linkId, change) {
  const l = stepOf(page).links.find((x) => x.id === linkId);
  if (!l) return;
  for (const k of ['label', 'url', 'to']) if (typeof change[k] === 'string') l[k] = change[k].slice(0, k === 'url' ? 2000 : 80);
}

export function removeLink(page, linkId) { const st = stepOf(page); st.links = st.links.filter((l) => l.id !== linkId); }

// ------------------------------------------------------------------ choosing the case

export const CHOOSE_LABEL = 'Choose a case';
/**
 * Make a page to visit the place the caseworker chooses the case, or stop it being one (next: null). The next
 * page is the one whose address gives the reference, such as the case page at …/case-{ref}.html.
 */
export function setChoose(page, next) {
  if (page.role !== 'guide') return;
  if (!next) { delete page.choose; return; }
  page.choose = { label: String(page.choose?.label || CHOOSE_LABEL).slice(0, 80), next: String(next) };
}
/** The page a choose step takes the reference from, if it has one. */
export const choosesFrom = (flow, page) => (page?.role === 'guide' && page.choose?.next ? pageOf(flow, page.choose.next) : null);

// ------------------------------------------------------------------ going back (docs/plans/procedure-loops.md)

export const BACK_NAME = 'Go back';
/** Does the page go back to an earlier step? A page to visit with `back`. */
export const isBackPage = (p) => p?.role === 'guide' && isObj(p.back);
/** The step a back step goes back to, when it is one of the flow's steps before it; null otherwise. */
export function backTarget(flow, page) {
  if (!isBackPage(page) || !page.back.to) return null;
  const order = journeyOf(flow);
  const t = order.findIndex((x) => x.id === page.back.to);
  return t >= 0 && t < order.indexOf(page) ? order[t] : null;
}
/** What kind of step a page is, in words: its role's, or Go back. */
export const roleName = (p) => (isBackPage(p) ? BACK_NAME : isWaitPage(p) ? WAIT_NAME : ROLES[p?.role] || '');
/** The steps a back step can go back to: every step before it in the caseworker's order. */
export const backChoices = (flow, page) => { const order = journeyOf(flow); return order.slice(0, Math.max(0, order.indexOf(page))); };
/** Add a step that goes back, after the page `after` (or last), going back to `to` (or nothing yet). */
export function addBackPage(flow, { after = null, to = '' } = {}) {
  const p = { ...newPage('guide'), name: BACK_NAME, back: { to: String(to || '') } };
  delete p.match;
  flow.pages.push(p);
  const order = journeyOf(flow).map((x) => x.id).filter((x) => x !== p.id);
  const at = after ? order.indexOf(after) : -1;
  order.splice(at < 0 ? order.length : at + 1, 0, p.id);
  flow.journey = order;
  return p;
}
/** A step's name for the caseworker: its page's, and a back step named only Go back says where to, by that page's name now. */
export const stepName = (flow, p) => (isBackPage(p) && p.name === BACK_NAME && backTarget(flow, p) ? `${BACK_NAME} to ${backTarget(flow, p).name}`.slice(0, PAGE_NAME_MAX) : p.name);
/** Choose the step a back step goes back to; a page drafted from a procedure is the person's once changed. */
export function setBack(page, to) {
  if (!isBackPage(page)) return;
  page.back = { ...page.back, to: String(to || '') };
  changed(page);
}

// ------------------------------------------------------------------ graphs: where a page goes on to (docs/plans/graph-procedures.md)

// A flow drafted from a graph procedure says on each page where the case goes on to: a page that asks a decision
// goes to its answer's page (`go: { field, to: { option: pageId } }`), any other to one page (`next: pageId`) or
// nowhere (`end: true`). A back step's next is where it carries on without going back. Each goes only to a page
// later in the caseworker's order, so the order stays one the routes can be walked in. A flow with any of them is a
// graph flow, powerloader-flow/3.

/** Does the page say where it goes on to? */
export const isJumpPage = (p) => isObj(p?.go) || typeof p?.next === 'string' || p?.end === true;
/** Is the flow a graph: does any page say where it goes on to? */
export const isGraphFlow = (flow) => (flow?.pages || []).some(isJumpPage);

/**
 * The pages a flow made from a procedure stops at for now (flow.procedure.cuts: [{ page, on }]): a case that reaches
 * one carries on with the procedure, and the assistant grounds nothing past it. A Set of page ids.
 */
export const cutsOf = (flow) => new Set((Array.isArray(flow?.procedure?.cuts) ? flow.procedure.cuts : []).filter((x) => isObj(x) && typeof x.page === 'string' && (flow.pages || []).some((p) => p.id === x.page)).map((x) => x.page));
/** Stop here for now (on), or Remove the stop, at a page of a flow made from a procedure. today: the date kept. */
export function setCut(flow, pageId, on, today = new Date().toISOString().slice(0, 10)) {
  if (!isObj(flow.procedure)) throw new Error('Only a flow made from a procedure stops part way');
  if (!pageOf(flow, pageId) || pageOf(flow, pageId).parent) throw new Error('That page isn’t a step of the flow');
  const kept = (Array.isArray(flow.procedure.cuts) ? flow.procedure.cuts : []).filter((x) => isObj(x) && x.page !== pageId);
  const out = on ? [...kept, { page: pageId, on: today }] : kept;
  if (out.length) flow.procedure.cuts = out;
  else delete flow.procedure.cuts;
}
// Does the flow need version 3 (flow) and 2 (steps): pages that say where the case goes on to, or a stop.
/** The flow's named patterns, { name: { match, write?, examples? } } (lib/value-rules.js). */
export const patternsOf = (flow) => (isObj(flow?.patterns) ? flow.patterns : {});
const hasPatterns = (flow) => Object.keys(patternsOf(flow)).length > 0;
// A document step written in markdown, which only version 4 (and steps version 3) holds.
const hasWrittenDocument = (flow) => (flow?.pages || []).some((p) => p.role === 'document' && isObj(p.document) && typeof p.document.markdown === 'string' && p.document.markdown !== '');
const usesV4 = (flow) => hasPatterns(flow) || hasWrittenDocument(flow);
const usesV3 = (flow) => isGraphFlow(flow) || cutsOf(flow).size > 0 || (flow?.pages || []).some((p) => setsOfPage(p).length);
/**
 * What a graph flow's page sets as a case passes it (a procedure's sets, version 3): [{ field, to, on? }], on: { field,
 * answer } for a value set only when the page's decision has that answer. to is text, as a value typed is.
 */
export const setsOfPage = (p) => (Array.isArray(p?.sets) ? p.sets.filter((x) => isObj(x) && typeof x.field === 'string' && typeof x.to === 'string' && (x.on === undefined || (isObj(x.on) && typeof x.on.field === 'string' && typeof x.on.answer === 'string'))) : []);
/** The pages a page goes on to (the ids, '' for one not chosen), in its answers' order then its next. */
export const jumpsOf = (p) => [...(isObj(p?.go) && isObj(p.go.to) ? Object.values(p.go.to) : []), ...(typeof p?.next === 'string' ? [p.next] : [])];

// Where a page of a graph flow goes on to by itself: its next, the page after it, or nowhere (end). An index of order.
const ownWay = (order, at, p, i) => (p.end === true ? -1 : p.next && at.has(p.next) ? at.get(p.next) : i + 1 < order.length ? i + 1 : -1);

/**
 * A case's way through a graph flow's pages, from its answers (answerOf(field): the answer, or undefined when not
 * given yet): from the first page, each page's go by its answer, else its own way. { on: Set of page ids,
 * stopped: the page whose decision has no answer yet (the way after it isn't known), or null }.
 */
export function flowWay(flow, answerOf) {
  const order = journeyOf(flow);
  const at = new Map(order.map((p, i) => [p.id, i]));
  const cuts = cutsOf(flow);
  const on = new Set();
  for (let i = 0; i >= 0 && i < order.length;) {
    const p = order[i];
    on.add(p.id);
    // Where the flow stops for now: the way goes no further.
    if (cuts.has(p.id)) return { on, stopped: null, cut: p };
    let to = ownWay(order, at, p, i);
    if (isObj(p.go) && p.go.field) {
      const answer = answerOf(p.go.field);
      if (answer === undefined) return { on, stopped: p };
      if (isObj(p.go.to) && at.has(p.go.to[answer])) to = at.get(p.go.to[answer]);
    }
    if (to !== -1 && to <= i) break;
    i = to;
  }
  return { on, stopped: null };
}

/**
 * For each page of a graph flow, the pages a case can go on to from it, itself included: Map id → Set of ids. A page
 * where the flow stops for now reaches only itself (stops: false, as if it didn't stop).
 */
export function reachOf(flow, { stops = true } = {}) {
  const order = journeyOf(flow);
  const at = new Map(order.map((p, i) => [p.id, i]));
  const cuts = stops ? cutsOf(flow) : new Set();
  const reach = new Map();
  for (let i = order.length - 1; i >= 0; i--) {
    const p = order[i];
    const out = new Set([p.id]);
    if (cuts.has(p.id)) { reach.set(p.id, out); continue; }
    const own = ownWay(order, at, p, i);
    const next = [...(isObj(p.go?.to) ? Object.values(p.go.to).filter((id) => at.has(id)).map((id) => at.get(id)) : []), ...(own === -1 ? [] : [own])];
    for (const j of next) if (j > i) for (const id of reach.get(order[j].id)) out.add(id);
    reach.set(p.id, out);
  }
  return reach;
}

// ------------------------------------------------------------------ waiting (docs/plans/worked-out-logic.md)

/** Is the page a wait: a page to visit with `wait: { days }`, the case checked again that many days on? */
export const isWaitPage = (p) => p?.role === 'guide' && isObj(p.wait) && !isBackPage(p);
export const WAIT_NAME = 'Wait';
/** Add a step that waits, after the page `after` (or last). */
export function addWaitPage(flow, { after = null, days = 14 } = {}) {
  const p = { ...newPage('guide'), name: `Wait ${cleanDays(days)} days`, wait: { days: cleanDays(days) } };
  delete p.match;
  flow.pages.push(p);
  const order = journeyOf(flow).map((x) => x.id).filter((x) => x !== p.id);
  const at = after ? order.indexOf(after) : -1;
  order.splice(at < 0 ? order.length : at + 1, 0, p.id);
  flow.journey = order;
  return p;
}
const cleanDays = (n) => Math.min(MAX_WAIT, Math.max(1, Number.parseInt(n, 10) || 1));
/** Set the days a wait waits; a page drafted from a procedure is the person's once changed. */
export function setWait(page, days) {
  if (!isWaitPage(page)) return;
  page.wait = { days: cleanDays(days) };
  changed(page);
}

// ------------------------------------------------------------------ fetch steps

export const requestsOf = (page) => (Array.isArray(page?.fetch?.requests) ? page.fetch.requests : []);
const fetchOf = (page) => { page.fetch = { requests: requestsOf(page), then: { to: '', url: '', open: 'ask', ...(page.fetch?.then || {}) } }; return page.fetch; };
/** A request's address: its own, or its page's link pattern. */
export const requestUrl = (flow, r) => r.url || (r.pageId ? pageAddress(pageOf(flow, r.pageId)) : '');
/** Where a fetch step goes next: its own address, or the page it opens. */
export const thenUrl = (flow, page) => page.fetch?.then?.url || (page.fetch?.then?.to ? pageAddress(pageOf(flow, page.fetch.then.to)) : '');

/**
 * A request of a fetch step, with its page: a new page to clip whose parent is the step. The author makes
 * that page's profile on the real page, as for any page to clip, then tests it as fetched.
 */
export function addRequest(flow, fetchId, { name = '' } = {}) {
  const step = pageOf(flow, fetchId);
  if (!step || step.role !== 'fetch') throw new Error('That fetch step is no longer in the flow');
  const f = fetchOf(step);
  if (f.requests.length >= MAX_REQUESTS) throw new Error(`A fetch step fetches at most ${MAX_REQUESTS} pages: split it into two steps`);
  const page = newPage('input', f.requests.length + 1);
  page.name = String(name).trim().slice(0, 60) || `Page to fetch ${f.requests.length + 1}`;
  page.parent = step.id;
  flow.pages.push(page);
  const r = { id: rid('r'), name: page.name, pageId: page.id, url: '', required: true };
  f.requests.push(r);
  return { request: r, page };
}

/**
 * A request that fetches every link in a list on the step's own page: two pages, both children of the step.
 * The list's page is the trigger page's profile, with a list field whose rows have an href; the other reads
 * each page the links go to. At most one a step; never required, as a list can be empty.
 */
export function addListRequest(flow, fetchId, { name = '', max = MAX_LIST } = {}) {
  const step = pageOf(flow, fetchId);
  if (!step || step.role !== 'fetch') throw new Error('That fetch step is no longer in the flow');
  const f = fetchOf(step);
  if (f.requests.some(isListRequest)) throw new Error('A fetch step fetches at most one list of links');
  const listPage = newPage('input');
  listPage.name = `${step.name}: the list`;
  listPage.parent = step.id;
  const page = newPage('input');
  page.name = String(name).trim().slice(0, 60) || 'Each linked page';
  page.parent = step.id;
  flow.pages.push(listPage, page);
  const r = { id: rid('r'), name: page.name, pageId: page.id, url: '', required: false, each: { pageId: listPage.id, list: '', max: Math.min(Math.max(1, Math.round(max) || MAX_LIST), MAX_LIST) } };
  f.requests.push(r);
  return { request: r, page, listPage };
}

/** What a fetch step's card lists after a run: { type, where, label, columns, mark? }, or null for none. */
export function setShow(page, show) {
  if (page.role !== 'fetch') return;
  const f = fetchOf(page);
  if (!show) { delete f.show; return; }
  f.show = cleanShow(show);
}
const cleanShow = (s) => ({
  type: String(s.type || '').slice(0, 40), label: String(s.label || '').slice(0, 80),
  where: Object.fromEntries(Object.entries(isObj(s.where) ? s.where : {}).slice(0, 8).map(([k, v]) => [String(k).slice(0, 40), String(v).slice(0, 200)])),
  columns: (Array.isArray(s.columns) ? s.columns : []).slice(0, 8).map((k) => String(k).slice(0, 40)),
  ...(isObj(s.mark) ? { mark: { row: String(s.mark.row || '').slice(0, 200), key: String(s.mark.key || '').slice(0, 40), rowKey: String(s.mark.rowKey || '').slice(0, 60), text: String(s.mark.text || '').slice(0, 40), ...(typeof s.mark.style === 'string' && s.mark.style ? { style: s.mark.style.slice(0, 200) } : {}) } } : {}),
});

/** The list fields of a page to clip whose rows each have an href: the lists a list request can fetch. */
export const linkLists = (page) => Object.entries(page?.draft?.profile?.fields || {}).filter(([, spec]) => Array.isArray(spec) && spec[1] && typeof spec[1] === 'object' && typeof spec[1].href === 'string').map(([k]) => k);

export function setRequest(flow, fetchId, requestId, change) {
  const r = requestsOf(pageOf(flow, fetchId)).find((x) => x.id === requestId);
  if (!r) return;
  if (isListRequest(r)) {
    if (typeof change.list === 'string') r.each.list = change.list.slice(0, 40);
    if (Number.isFinite(change.max)) r.each.max = Math.min(Math.max(1, Math.round(change.max)), MAX_LIST);
    r.required = false;
  }
  if (typeof change.name === 'string') { r.name = change.name.slice(0, 80); const p = pageOf(flow, r.pageId); if (p && r.name.trim()) renamePage(p, r.name); }
  if (typeof change.url === 'string') r.url = change.url.trim().slice(0, 2000);
  if (typeof change.required === 'boolean') r.required = change.required;
}

/**
 * A request as it will be sent, for the author's preview and the maintainer's review: the method, the site
 * written out, the path with each {name}, what it sends from the case and the page that reads the response.
 * { method, site, path, sends: [{ key, label }], page, data } (data: the response is read as JSON)
 */
export function requestPreview(flow, r) {
  if (isListRequest(r)) {
    const page = pageOf(flow, r.pageId);
    return {
      method: 'GET', site: '', path: '', sends: [], page: page?.name || null, data: readsJson(page), each: true,
      text: `Up to ${r.each.max} addresses taken from the links in “${r.each.list || 'a list'}” on this page, each one checked against ${page?.name || 'its page'}’s pattern and the site rules.`,
    };
  }
  const url = requestUrl(flow, r);
  const m = /^(https?:\/\/[^/?#]*)(.*)$/i.exec(url);
  return {
    method: 'GET', site: m ? m[1] : '', path: m ? m[2] : url,
    sends: linkNames(url).map((k) => ({ key: k, label: k === 'ref' ? 'Case reference' : flow.fields[k]?.label || k })),
    page: pageOf(flow, r.pageId)?.name || null,
    data: readsJson(pageOf(flow, r.pageId)),
  };
}

/** Remove a request and the page it fetches. */
export function removeRequest(flow, fetchId, requestId) {
  const step = pageOf(flow, fetchId);
  const r = requestsOf(step).find((x) => x.id === requestId);
  if (!r) return;
  step.fetch.requests = requestsOf(step).filter((x) => x.id !== requestId);
  for (const cid of [r.pageId, r.each?.pageId]) { const child = pageOf(flow, cid); if (child) flow.pages.splice(flow.pages.indexOf(child), 1); }
}

/** Where the caseworker goes once the pages are fetched: another page of the flow, or an address template. */
export function setThen(page, change) {
  const t = fetchOf(page).then;
  if (typeof change.to === 'string') t.to = change.to;
  if (typeof change.url === 'string') t.url = change.url.trim().slice(0, 2000);
  t.open = 'ask';
}

/**
 * Has this page to clip passed a test as fetched (fetched as a case would, and read with its profile), with
 * the profile unchanged since? A page that passes in the tab but not as fetched builds itself after it loads.
 */
export const fetchedNow = (draft) => !!(testCurrent(draft) && draft.tested.fetched?.ok && draft.tested.fetched.snapshot === draft.tested.snapshot);

/** Keep a test as fetched with the page's test: { at, ok, url, fields, error? }. It needs a current test on the page. */
export function recordFetchedTest(draft, test) {
  if (!testCurrent(draft)) throw new Error('Test it on the page first, then as fetched');
  draft.tested.fetched = { at: test.at || now(), ok: !!test.ok, snapshot: draft.tested.snapshot, ...(test.error ? { error: String(test.error).slice(0, 200) } : {}) };
  return draft.tested.fetched;
}

// ------------------------------------------------------------------ email and scan steps

export const EMAIL_PARTS = { to: 500, cc: 500, subject: 300, body: 5000 };

/** Change an email step's templates: { to?, cc?, subject?, body? }, each text with {ref} or {fieldKey} in it. */
export function setEmail(page, change) {
  page.email = { to: '', cc: '', subject: '', body: '', ...(page.email || {}) };
  for (const [k, max] of Object.entries(EMAIL_PARTS)) if (typeof change[k] === 'string') page.email[k] = change[k].slice(0, max);
  // A part the person sets is theirs: one set from their answer to the assistant needs no more checking.
  if (isObj(page.emailBy)) {
    for (const k of Object.keys(change)) delete page.emailBy[k];
    if (!Object.keys(page.emailBy).length) delete page.emailBy;
  }
}

/**
 * Set a document step's template, { name, data (base64), uses, merge } from lib/docx.js templateFields(), or
 * null to take it off; its words, markdown (lib/markdown-docx.js), instead of a template; and its file name, a text
 * template. A template takes the place of the words, and words of the template. Throws when the template is too
 * large to keep. The words or file name changed here are the person's (documentBy goes: the assistant's are marked).
 */
export function setDocument(page, { template, markdown, filename } = {}) {
  page.document = { template: null, filename: '', ...(page.document || {}) };
  if (template === null) page.document.template = null;
  else if (template !== undefined) {
    const t = cleanTemplate(template);
    if (!t) throw new Error(`The template must be a Word document (.docx) of at most ${MAX_TEMPLATE / 1_000_000} MB`);
    page.document.template = t;
    delete page.document.markdown;
    delete page.documentBy;
  }
  if (typeof markdown === 'string') {
    page.document.markdown = markdown.replace(/\r\n?/g, '\n').slice(0, MARKDOWN_MAX);
    if (page.document.markdown) page.document.template = null;
    else delete page.document.markdown;
  }
  if (typeof filename === 'string') page.document.filename = filename.slice(0, FILENAME_MAX);
  if (typeof markdown === 'string' || typeof filename === 'string') delete page.documentBy;
}

/** Keep the words the assistant wrote for a document step as they are: the person has checked them. */
export function keepDocumentWords(page) {
  delete page.documentBy;
}

/** The values a scan step reads: { key, anchor, pattern }, key a field of the flow or ref. */
export const readsOf = (page) => (Array.isArray(page.scan?.reads) ? page.scan.reads : []);
// Changing what a screenshot reads makes it the person's (markInBrowser() leaves it as it is).
const scanOf = (page) => { page.scan = { reads: readsOf(page) }; delete page.fromExternal; return page.scan; };

export function addRead(page, key, { anchor = '', pattern = '' } = {}) {
  const sc = scanOf(page);
  if (!key || sc.reads.some((r) => r.key === key)) return;
  sc.reads.push({ key: String(key), anchor: String(anchor).slice(0, 80), pattern: String(pattern).slice(0, 200) });
}

export function setRead(page, key, change) {
  const r = scanOf(page).reads.find((x) => x.key === key);
  if (!r) return;
  if (typeof change.anchor === 'string') r.anchor = change.anchor.slice(0, 80);
  if (typeof change.pattern === 'string') r.pattern = change.pattern.slice(0, 200);
}

export function removeRead(page, key) { const sc = scanOf(page); sc.reads = sc.reads.filter((r) => r.key !== key); }

/** The case fields a scan step gathers (not ref, which is the case's own reference). */
export const scanKeys = (page) => (page.role === 'scan' ? readsOf(page).map((r) => r.key).filter((k) => k !== 'ref') : []);

// ------------------------------------------------------------------ external application steps

/** The systems this flow treats as external applications: ids of its procedure's systems (flow.external). */
export const externalSystems = (flow) => (Array.isArray(flow?.external) ? flow.external.filter((x) => typeof x === 'string') : []);

/** The values an external step takes, in the form's order: fields of the flow, or ref. */
export const externalKeys = (page) => (page?.role === 'external' && Array.isArray(page.external?.fields) ? page.external.fields : []);
const externalOf = (page) => {
  const x = isObj(page.external) ? page.external : {};
  page.external = { system: typeof x.system === 'string' ? x.system : '', fields: externalKeys(page), copy: isObj(x.copy) && isCopyFormat(x.copy.format) ? { format: x.copy.format, header: x.copy.header === true } : { ...DEFAULT_COPY } };
  return page.external;
};

/** Change an external step: { system?: the application's name, copy?: { format?, header? } }. */
export function setExternal(page, { system, copy } = {}) {
  const x = externalOf(page);
  if (typeof system === 'string') x.system = system.trim().slice(0, SYSTEM_MAX);
  if (isObj(copy)) {
    if (isCopyFormat(copy.format)) x.copy.format = copy.format;
    if (typeof copy.header === 'boolean') x.copy.header = copy.header;
  }
  changed(page);
}

/** Add a value to an external step, at the end (or at index): once each, at most EXTERNAL_MAX. */
export function addExternalField(page, key, at = null) {
  const x = externalOf(page);
  if (!key || x.fields.includes(key)) return false;
  if (x.fields.length >= EXTERNAL_MAX) throw new Error(`A form takes at most ${EXTERNAL_MAX} values`);
  if (Number.isInteger(at) && at >= 0 && at < x.fields.length) x.fields.splice(at, 0, String(key));
  else x.fields.push(String(key));
  changed(page);
  return true;
}

export function removeExternalField(page, key) {
  const x = externalOf(page);
  x.fields = x.fields.filter((k) => k !== key);
  page.required = (page.required || []).filter((k) => k !== key);
  changed(page);
}

/** Move a value earlier (-1) or later (+1) in the form's order. */
export function moveExternalField(page, key, delta) {
  const x = externalOf(page);
  const i = x.fields.indexOf(key);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= x.fields.length) return false;
  [x.fields[i], x.fields[j]] = [x.fields[j], x.fields[i]];
  changed(page);
  return true;
}

// ------------------------------------------------------------------ notes on a page

/** Pages a note can go on: the ones with an address. */
export const notable = (page) => !OFF_PAGE.includes(page?.role);
export const notesOf = (page) => (Array.isArray(page.annotations) ? page.annotations : []);

export function addNote(page, { selector = '', type = 'expanded', style = '', html = '' } = {}) {
  if (!notable(page)) throw new Error('Notes go on a page with an address');
  page.annotations = notesOf(page);
  if (page.annotations.length >= NOTE_LIMITS.perStep) throw new Error(`A page has at most ${NOTE_LIMITS.perStep} notes`);
  const note = { id: rid('n'), selector: String(selector).slice(0, NOTE_LIMITS.selector), type: type === 'compact' ? 'compact' : 'expanded', style: String(style).slice(0, NOTE_LIMITS.style), html: String(html).slice(0, NOTE_LIMITS.html) };
  page.annotations.push(note);
  return note;
}

export function setNote(page, id, change) {
  const n = notesOf(page).find((x) => x.id === id);
  if (!n) return;
  if (typeof change.selector === 'string') n.selector = change.selector.trim().slice(0, NOTE_LIMITS.selector);
  if (change.type === 'expanded' || change.type === 'compact') n.type = change.type;
  if (typeof change.style === 'string') n.style = change.style.slice(0, NOTE_LIMITS.style);
  if (typeof change.html === 'string') n.html = change.html.slice(0, NOTE_LIMITS.html);
}

/** With auto-clip on, how long to wait after a page to clip loads: one of CLIP_DELAYS, in milliseconds. */
export function setAutoClipDelay(page, ms) {
  if (page.role !== 'input') return;
  const d = CLIP_DELAYS.includes(Number(ms)) ? Number(ms) : 0;
  if (d) page.autoClipDelay = d; else delete page.autoClipDelay;
}

export function removeNote(page, id) { page.annotations = notesOf(page).filter((x) => x.id !== id); }

const cleanNotes = (list) => (Array.isArray(list) ? list : []).filter(isObj).slice(0, NOTE_LIMITS.perStep).map((n) => ({
  id: typeof n.id === 'string' && n.id ? n.id.slice(0, 40) : rid('n'), selector: String(n.selector || '').slice(0, NOTE_LIMITS.selector),
  type: n.type === 'compact' ? 'compact' : 'expanded', style: String(n.style || '').slice(0, NOTE_LIMITS.style), html: String(n.html || '').slice(0, NOTE_LIMITS.html),
}));

/** Where a page is, as a link template: a form's address, a page to clip's link pattern, a page to visit's address. */
export const pageAddress = (page) => (page ? page.url || '' : '');
/** A link's address: its own, or the page it opens. */
export const linkUrl = (flow, link) => link.url || (link.to ? pageAddress(pageOf(flow, link.to)) : '');
/** The names a link template can use: ref and the flow's fields. */
export const linkVars = (flow) => ['ref', ...Object.keys(flow.fields)];

// ------------------------------------------------------------------ timelines

export const SERIES_KINDS = { bar: 'Bars: a start and an end date', point: 'Pointers: one date each' };
const COLOUR_NAMES = Object.keys(COLOURS);

export function addTimeline(flow, name = '') {
  flow.timelines = flow.timelines || [];
  const t = { id: rid('t'), name: String(name).trim().slice(0, 80) || `Timeline ${flow.timelines.length + 1}`, series: [] };
  flow.timelines.push(t);
  return t;
}

export const timelineOf = (flow, id) => (flow.timelines || []).find((t) => t.id === id) || null;

export function removeTimeline(flow, id) { flow.timelines = (flow.timelines || []).filter((t) => t.id !== id); }

/** A series of bars or pointers. Its dates come from rows on a page to clip, or from the flow's date fields. */
export function addSeries(flow, timelineId, { label = '', kind = 'bar', type = 'page' } = {}) {
  const t = timelineOf(flow, timelineId);
  if (!t) throw new Error('That timeline is no longer in the flow');
  const used = new Set(t.series.map((s) => s.colour));
  const s = {
    id: `s${randomDraftId().slice(2)}`, label: String(label).trim().slice(0, 80) || `Series ${t.series.length + 1}`, kind: kind === 'point' ? 'point' : 'bar',
    colour: COLOUR_NAMES.find((c) => !used.has(c)) || 'grey', shape: 'circle', gaps: kind !== 'point',
    source: type === 'fields' ? { type: 'fields', start: '', end: '', at: '' } : { type: 'page', pageId: pagesOf(flow, 'input')[0]?.id || '', rows: '', label: '', start: '', end: '', at: '' },
  };
  t.series.push(s);
  return s;
}

export function setSeries(flow, timelineId, seriesId, change) {
  const s = timelineOf(flow, timelineId)?.series.find((x) => x.id === seriesId);
  if (!s) return;
  if (typeof change.label === 'string') s.label = change.label.slice(0, 80);
  if (change.kind === 'bar' || change.kind === 'point') s.kind = change.kind;
  if (typeof change.colour === 'string' && (COLOURS[change.colour] || /^#[0-9a-f]{6}$/i.test(change.colour))) s.colour = change.colour;
  if (SHAPES.includes(change.shape)) s.shape = change.shape;
  if (typeof change.gaps === 'boolean') s.gaps = change.gaps;
  if (change.type === 'page' && s.source.type !== 'page') s.source = { type: 'page', pageId: pagesOf(flow, 'input')[0]?.id || '', rows: '', label: '', start: '', end: '', at: '' };
  if (change.type === 'fields' && s.source.type !== 'fields') s.source = { type: 'fields', start: '', end: '', at: '' };
  for (const k of ['pageId', 'rows', 'label', 'start', 'end', 'at']) if (typeof change.source?.[k] === 'string') s.source[k] = change.source[k].trim().slice(0, 300);
}

export function removeSeries(flow, timelineId, seriesId) {
  const t = timelineOf(flow, timelineId);
  if (t) t.series = t.series.filter((s) => s.id !== seriesId);
}

/**
 * A picked element's selector, split into the repeating row and the part within it:
 * "#history > tbody > tr:nth-of-type(2) > td:nth-of-type(3)" → { rows: "#history > tbody > tr", cell: "td:nth-of-type(3)" }.
 */
export function splitRowSelector(selector) {
  const parts = String(selector || '').split(/\s*>\s*/).filter(Boolean);
  const nth = /^([a-z][a-z0-9-]*):nth-of-type\(\d+\)$/;
  // The row is the deepest numbered element that isn't the picked one itself, preferring table rows and list items.
  let at = -1;
  for (let i = parts.length - 2; i >= 0; i--) if (nth.test(parts[i]) && /^(tr|li)\b/.test(parts[i])) { at = i; break; }
  if (at < 0) for (let i = parts.length - 2; i >= 0; i--) if (nth.test(parts[i])) { at = i; break; }
  if (at < 0) return null;
  return { rows: [...parts.slice(0, at), nth.exec(parts[at])[1]].join(' > '), cell: parts.slice(at + 1).join(' > ') };
}

const seriesKey = (s) => `tl_${s.id}`;
const dateExpr = (sel) => (/\|/.test(sel) ? sel : `${sel} | date`);
const seriesComplete = (s) => (s.source.type === 'page'
  ? !!(s.source.pageId && s.source.rows && (s.kind === 'bar' ? s.source.start : s.source.at))
  : !!(s.kind === 'bar' ? s.source.start : s.source.at));

/**
 * The list a page profile reads for a series: one record per row, with its label and dates. The series' rows and
 * cells are CSS (picked, or typed); in a /2 template (schema) they are written as locators: page.locator(rows) and
 * row.locator(cell), any | filter kept.
 */
export function seriesSpec(s, schema = SCHEMA_1) {
  const src = s.source;
  const v2 = isV2({ schema });
  const lit = (x) => globalThis.PowerLoaderLocators.str(x);
  const cell = (sel) => {
    if (!v2) return sel;
    const i = sel.indexOf(' | ');
    return i < 0 ? `row.locator(${lit(sel.trim())})` : `row.locator(${lit(sel.slice(0, i).trim())})${sel.slice(i)}`;
  };
  const row = { '@type': s.kind === 'point' ? 'tlpoint' : 'tlbar', label: src.label ? (src.label.startsWith('=') ? src.label : cell(src.label)) : `=${s.label}` };
  if (s.kind === 'point') row.at = dateExpr(cell(src.at));
  else { row.start = dateExpr(cell(src.start)); if (src.end) row.end = dateExpr(cell(src.end)); }
  return [v2 ? `page.locator(${lit(src.rows)})` : src.rows, row];
}

// The series a page to clip reads, as profile fields.
const seriesFields = (flow, pageId, schema) => Object.fromEntries((flow.timelines || []).flatMap((t) => t.series)
  .filter((s) => s.source.type === 'page' && s.source.pageId === pageId && seriesComplete(s)).map((s) => [seriesKey(s), seriesSpec(s, schema)]));

// ------------------------------------------------------------------ the contract

/** A field key from a label: "Date of birth" → dateOfBirth, made unique among the keys taken. */
export function fieldKey(label, taken = {}) {
  const words = String(label).replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join('').slice(0, 40) || 'field';
  if (!/^[A-Za-z]/.test(base)) base = `f${base}`;
  let key = base;
  for (let n = 2; key in taken; n++) key = `${base}${n}`;
  return key;
}

// A first guess at a new field's type from its name; the author can change it.
export function guessType(label) {
  const l = String(label).toLowerCase();
  if (/national insurance|\bni\b|nino/.test(l)) return 'nino';
  if (/postcode|post code/.test(l)) return 'postcode';
  if (/e-?mail/.test(l)) return 'email';
  if (/phone|mobile|telephone/.test(l)) return 'phone';
  if (/\bdate\b|birth|\bdob\b|\bstart\b|\bend\b|\bfrom\b|\buntil\b/.test(l)) return 'date';
  // A reference to something is its name, not an amount: "Award reference", "Payment ref" (but "Local reference
  // rent" is rent).
  if (/\b(references?|ref|id)\.?$/.test(l.trim()) && !/£/.test(l)) return 'text';
  // Whole words: "current employer" holds "rent" but isn't money.
  if (/\b(rents?|rental|income|arrears|amount|award|salary|wages?|pay|payment|balance|costs?)\b|£/.test(l)) return 'money';
  if (/address/.test(l)) return 'longtext';
  return 'text';
}

// Ids a procedure gives its steps and values (lib/procedures.js), as a flow keeps them.
const PROCEDURE_ID = /^[A-Za-z0-9_-]{1,40}$/;

// A field definition as fields.json has it. Identity, privacy and placeholder categories come from a library
// field and are kept, so a case from the flow checks identity and redacts as the library's would. A field
// drafted from a procedure keeps where it came from (procedure: a value or step id), whether it is still as
// drafted, and where it was found (bound: { page, label } or 'typed'); libraryDef() leaves those out.
export const cleanDef = (d) => {
  const out = { label: String(d.label || '').trim().slice(0, 80) };
  if (d.type && TYPES.includes(d.type) && d.type !== 'text') out.type = d.type;
  if (Array.isArray(d.options) && d.options.length) out.options = d.options.map(String).slice(0, 40);
  if (d.long) out.long = true;
  if (d.manual) out.manual = true;
  // Only some cases have it: where the value would be, a case without it shows something else ("None requested").
  if (d.sometimes && !['boolean', 'choice'].includes(out.type)) out.sometimes = true;
  if (d.identity === true || d.identity === 'strong') out.identity = d.identity;
  if (Array.isArray(d.accepts) && d.accepts.every((a) => typeof a === 'string')) out.accepts = [...d.accepts];
  if (typeof d.privacy === 'string') out.privacy = d.privacy;
  if (typeof d.section === 'string' && d.section.trim()) out.section = d.section.trim().slice(0, 60);
  if (typeof d.procedure === 'string' && PROCEDURE_ID.test(d.procedure)) out.procedure = d.procedure;
  if (d.bound === 'typed') out.bound = 'typed';
  else if (isObj(d.bound) && typeof d.bound.page === 'string' && typeof d.bound.label === 'string') out.bound = { page: d.bound.page.slice(0, 40), label: d.bound.label.slice(0, 80), ...(d.bound.by === 'ai' ? { by: 'ai' } : {}) };
  if (d.drafted === true) out.drafted = true;
  // A field the assistant added while grounding a flow made from a procedure, for a value the procedure doesn't name
  // (one a page shows): not from the procedure, so the procedure stays as it is. A field the person adds has no
  // procedure either, and no mark: it is theirs.
  if (d.added === 'ai') out.added = 'ai';
  // Flow 2: a yes/no that reads its first word ("Yes, since 14 Jul 2026" is yes; fields.js validateValue()).
  if (d.yesNoFirst === true && out.type === 'boolean') out.yesNoFirst = true;
  if (typeof d.each === 'string' && ITEM.test(d.each)) out.each = d.each;
  const derive = cleanDerive(d.derive);
  if (derive) out.derive = derive;
  return out;
};
// How a field is worked out (lib/logic.js), as a flow keeps it: its shape only; validateFlow() says what's wrong.
function cleanDerive(derive) {
  const one = (x) => {
    const kind = wayKind(x);
    if (kind === 'age') return { age: String(x.age).slice(0, 40) };
    if (kind === 'sum') return { sum: (Array.isArray(x.sum) ? x.sum : []).slice(0, MAX_SUM).map((k) => String(k).slice(0, 40)) };
    if (kind === 'addDays') return { addDays: [String((Array.isArray(x.addDays) ? x.addDays : [])[0] ?? '').slice(0, 40), Number((Array.isArray(x.addDays) ? x.addDays : [])[1])] };
    if (kind === 'today') return { today: true };
    if (LIST_KINDS.includes(kind)) return { [kind]: String(x[kind]).slice(0, 40) };
    if (kind === 'choose') return { choose: (Array.isArray(x.choose) ? x.choose : []).filter(isObj).slice(0, 40).map((y) => ({ option: String(y.option ?? '').slice(0, 80), ...(y.when !== undefined && cleanWhen(y.when) ? { when: cleanWhen(y.when) } : {}) })) };
    return null;
  };
  const ways = waysOf(derive).slice(0, MAX_WAYS).map(one).filter(Boolean);
  return !ways.length ? null : Array.isArray(derive) ? ways : ways[0];
}
// A field definition as a library file has it: without what a flow keeps about its procedure.
// A field as a library's fields.json has it: none of what only the flow keeps (its procedure, binding, drafted or added
// mark, sometimes).
export const libraryDef = (d) => { const { procedure, bound, drafted, sometimes, added, ...out } = cleanDef(d); return out; }; // eslint-disable-line no-unused-vars

/**
 * Add a field to the contract, or find the one with the same key or label. Returns its key.
 * def: { label, key?, type?, options?, long?, manual? }
 */
export function addField(flow, def) {
  const label = String(def.label || '').trim();
  if (!label) throw new Error('A field needs a name');
  if (def.key && flow.fields[def.key]) return def.key;
  const same = Object.entries(flow.fields).find(([, f]) => f.label.toLowerCase() === label.toLowerCase());
  if (same) return same[0];
  const key = def.key && /^[A-Za-z][A-Za-z0-9_]*$/.test(def.key) ? def.key : fieldKey(label, flow.fields);
  flow.fields[key] = cleanDef({ ...def, label });
  return key;
}

/** Is a field of a flow made from a procedure one added to it, not from the procedure (by the assistant or the person)? */
export const isAddedField = (flow, key) => !!flow?.procedure && !!flow.fields?.[key] && typeof flow.fields[key].procedure !== 'string';

/** Change a field. It is no longer as drafted from a procedure. */
export function setField(flow, key, change) {
  if (!flow.fields[key]) return;
  flow.fields[key] = cleanDef({ ...flow.fields[key], ...change });
  delete flow.fields[key].drafted;
  // The person has seen to the field: a binding the assistant made is theirs now.
  if (isObj(flow.fields[key].bound)) delete flow.fields[key].bound.by;
}

/**
 * A page's test passed for these keys: a binding the assistant made to this page, for a key the test
 * found, needs no more checking (its *Check this* goes).
 */
/**
 * A page test's results by field key: a form's are by box, mapped to the field each box fills (picksOf); a page to
 * clip's are by key already. A key with more than one box is failed when any of them fails.
 */
export function testByKey(page, test) {
  const boxes = page?.role === 'output' && page.draft ? new Map(picksOf(page.draft).filter((x) => x.box).map((x) => [x.box, x.key])) : new Map();
  const out = {};
  for (const [k, r] of Object.entries(test?.fields || {})) {
    const key = boxes.get(k) ?? k;
    if (!out[key] || out[key].ok) out[key] = r;
  }
  return out;
}

/** The keys a page test failed for, that are fields of the flow. */
export const failedKeys = (flow, page, test) => Object.entries(testByKey(page, test)).filter(([k, r]) => !r?.ok && Object.hasOwn(flow.fields, k)).map(([k]) => k);

export function boundChecked(flow, pageId, test) {
  for (const [key, r] of Object.entries(testByKey(pageOf(flow, pageId), test))) {
    const b = flow.fields[key]?.bound;
    if (r?.ok && isObj(b) && b.by === 'ai' && b.page === pageId) delete b.by;
  }
}

/** Remove a field from the contract and from every page that maps it. */
export function removeField(flow, key) {
  delete flow.fields[key];
  for (const p of flow.pages) {
    p.required = (p.required || []).filter((k) => k !== key);
    if (p.role === 'scan') removeRead(p, key);
    if (p.role === 'external') p.external.fields = externalKeys(p).filter((k) => k !== key);
    if (p.draft && picksOf(p.draft).some((x) => x.key === key)) editPicks(p.draft, (ps) => { for (let i = ps.length - 1; i >= 0; i--) if (ps[i].key === key) ps.splice(i, 1); });
  }
}

export const keysOf = (page) => (page.draft ? [...new Set(picksOf(page.draft).map((p) => p.key).filter(Boolean))] : []);
// A form fills a field: a form to fill whose template maps it, or a form in an external application that takes it.
const formKeys = (p) => (p.role === 'external' ? externalKeys(p) : p.role === 'output' ? keysOf(p) : []);
export const requiredBy = (flow, key) => flow.pages.filter((p) => formKeys(p).includes(key) && (p.required || []).includes(key));
export const neededBy = (flow, key) => flow.pages.filter((p) => formKeys(p).includes(key));
// A field is gathered by a page to clip that reads it, or a screenshot to read that does.
export const gatheredBy = (flow, key) => flow.pages.filter((p) => (p.role === 'input' && keysOf(p).includes(key)) || scanKeys(p).includes(key));

/** The contract as rows: who needs each field and who gathers it. */
export function contract(flow) {
  return Object.entries(flow.fields).map(([key, f]) => ({
    key, ...f, needed: neededBy(flow, key).map((p) => p.id), required: requiredBy(flow, key).map((p) => p.id), gathered: gatheredBy(flow, key).map((p) => p.id),
  }));
}

// The hosts the flow's pages are on. Without a library they are what the flow is allowed to read.
export function flowHosts(flow) {
  const hosts = new Set();
  for (const p of flow.pages) {
    for (const m of [p.url, ...[p.draft?.profile.match].flat(), ...requestsOf(p).map((r) => r.url)].filter(Boolean)) {
      const h = /^(?:https?|\*):\/\/([^/]+)/.exec(String(m))?.[1];
      if (h && !h.includes('*')) hosts.add(h.toLowerCase());
    }
  }
  return [...hosts].sort();
}

/**
 * The flow as a library, for the editor, the AI requests and the validators: its own fields and hosts.
 * A connected library lends its privacy patterns and identifier types, and its approved hosts.
 */
export function flowLib(flow, base = null) {
  return {
    commit: `flow-${flow.id}`, message: flow.name, syncedAt: null,
    approvedHosts: [...new Set([...(base?.approvedHosts || []), ...flowHosts(flow)])],
    fields: structuredClone(flow.fields), identifierTypes: base?.identifierTypes || {}, privacy: base?.privacy || null,
    forms: {}, profiles: [], fill: [], documents: [], problems: [],
  };
}

// ------------------------------------------------------------------ pages

const bareUrl = (url) => { const u = new URL(url); return `${u.origin}${u.pathname}`; };

/**
 * Bind a page of the flow to the web page open now: its address, a name (unless it would hold a value from
 * the page) and an empty draft of the right kind. values: text on the page, which a name must not contain.
 * known: the case's values read so far ({ key: value }, never kept), so a part of the address that is one of them
 * is that value's {key} in a page to clip's link pattern, not {ref} (lib/drafts.js addressPattern()). Only the
 * flow's own fields (and ref) count.
 */
export function bindPage(flow, pageId, { url, title = '', values = [], known: given = null }) {
  const known = given && Object.fromEntries(Object.entries(given).filter(([k]) => k === 'ref' || flow.fields?.[k]));
  const p = pageOf(flow, pageId);
  if (!p) throw new Error('That page is no longer in the flow');
  changed(p);
  const name = String(title).split(/ [–|-] /)[0].trim().slice(0, 60);
  const leaks = name && values.some((v) => String(v).trim().length > 3 && name.includes(String(v).trim()));
  if (name && !leaks && /^(Form to fill|Page to clip|Page to visit|Pages to fetch|Page to fetch) \d+$/.test(p.name)) {
    p.name = name;
    // A fetched page's request is named after it too.
    for (const q of flow.pages) for (const r of requestsOf(q)) if (r.pageId === p.id) r.name = name;
  }
  // Made on its page now: the person's, not a page to turn back when its system is said to be in the browser.
  delete p.fromExternal;
  // A fetch step's trigger page is opened and recognised as a page to visit is.
  if (p.role === 'guide' || p.role === 'fetch') {
    // A page to visit is opened as it is (a case list, a search page) and recognised by its match pattern.
    const u = new URL(url);
    u.hash = '';
    p.url = u.href;
    p.match = suggestPatterns(url).match;
    return p;
  }
  p.url = p.role === 'output' ? bareUrl(url) : suggestPatterns(url, known, flow.fields).urlPattern;
  if (p.role === 'output') {
    p.draft = newFillDraft({ id: slug(p.name), name: p.name, version: 'v1' }, { url, from: 'you' });
  } else {
    p.draft = newPageDraft({ url, title: p.name, from: 'you', known, fields: flow.fields });
    p.draft.profile.name = p.name;
  }
  return p;
}

/**
 * Make a page a fetch step fetches read data (JSON) from an API address the author pasted, such as one from
 * the browser's network panel: a draft with format 'json', whose match and link pattern come from the address
 * with identifier-like parts as wildcards, as for a page. Its profile is made from a sample response in the
 * tree view, never on a tab (docs/plans/json-clips.md).
 */
export function bindJsonPage(flow, pageId, { url }) {
  const p = pageOf(flow, pageId);
  if (!p || p.role !== 'input') throw new Error('That page is no longer in the flow');
  let u;
  try { u = new URL(String(url || '').trim()); } catch { throw new Error('Paste the data’s full address, such as https://cases.example.gov.uk/api/clients/1042'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('The data’s address must start with https:// or http://');
  changed(p);
  u.hash = '';
  p.url = suggestPatterns(u.href).urlPattern;
  p.draft = newPageDraft({ url: u.href, title: p.name, from: 'you' });
  p.draft.profile.name = p.name;
  p.draft.profile.format = 'json';
  return p;
}

/** Does this page read data (JSON) rather than a page? */
export const readsJson = (page) => page?.draft?.profile?.format === 'json';

// The last test was of exactly this profile, passed or not.
export const testCurrent = (draft) => !!(draft?.tested && draft.tested.snapshot === canonical(draft.profile));

export const pageMatches = (page, url, matchUrl) => !!(page?.draft && url && matchUrl(page.draft.profile.match, url));

/** Map a form box to a field (output pages) or a field to a selector (input pages); either replaces the old one. */
export function mapPick(page, key, target, { by = 'you', check = false, filter = '' } = {}) {
  editPicks(page.draft, (ps) => {
    if (page.role === 'output') {
      for (let i = ps.length - 1; i >= 0; i--) if (ps[i].box === target || ps[i].key === key) ps.splice(i, 1);
      ps.push({ box: target, key, by, check });
    } else {
      for (let i = ps.length - 1; i >= 0; i--) if (ps[i].key === key) ps.splice(i, 1);
      ps.push({ key, selector: target, part: 'all', ...(filter ? { filter } : {}), by, check });
    }
  });
  if (page.role === 'output' && !(page.required || []).includes(key)) page.required = [...(page.required || []), key];
}

/**
 * Write a form box's value with a named pattern (name), or as it is (null): its only rule, so a part, rounding or map
 * the box had goes (lib/value-rules.js ruleValue() takes one).
 */
export function setPickPattern(page, key, name) {
  if (!page.draft || page.role !== 'output') return;
  editPicks(page.draft, (ps) => {
    for (const x of ps) {
      if (x.key !== key) continue;
      if (name) { for (const k of ['part', 'round', 'map']) delete x[k]; x.pattern = name; } else delete x.pattern;
    }
  });
}

export function unmapKey(page, key) {
  if (!page.draft) return;
  editPicks(page.draft, (ps) => { for (let i = ps.length - 1; i >= 0; i--) if (ps[i].key === key) ps.splice(i, 1); });
  page.required = (page.required || []).filter((k) => k !== key);
}

export function setRequired(page, key, on) {
  const set = new Set(page.required || []);
  if (on) set.add(key); else set.delete(key);
  page.required = [...set];
}

/** A page's name: at most this many characters. */
export const PAGE_NAME_MAX = 80; // a compiled step's name in steps.json is at most 80 (journey.js)

/** Rename a page: the person's own name from then on (the assistant gives its own in the page's file, and marks it). */
export function renamePage(page, name) {
  page.name = String(name).trim().slice(0, PAGE_NAME_MAX) || page.name;
  delete page.nameBy;
  changed(page);
  if (page.draft) editDraft(page.draft, (pr) => { pr.name = page.name; });
}

// ------------------------------------------------------------------ the AI's answers

const KEY = /^[A-Za-z][A-Za-z0-9]{0,39}$/;

/**
 * A form as a flow fills it (describeForm's): a flow's form fills boxes, never a list, so a box in a repeating table
 * row is offered only as the box from the page that finds it alone ("Person 2: name" in the members table: its
 * `page`). A table whose rows can't be told apart (the same or no labels in each row) offers none of its boxes, and
 * says so (`apart: false`): they are filled manually. Each box offered keeps the row's own selector (`row`), so a box
 * chosen before, as row.…, is still known. row.… is only for a library template's lists.
 */
export function flowForm(form) {
  if (!form || !Array.isArray(form.groups) || form.forFlow) return form;
  const groups = form.groups.map((g) => {
    const all = Array.isArray(g.controls) ? g.controls : [];
    const controls = all.filter((c) => typeof c?.page === 'string' && c.page).map((c) => ({ ...c, selector: c.page, row: c.selector, rows: g.rows, rowCount: g.rowCount }));
    return { ...g, controls, apart: controls.length === all.length };
  });
  return { ...form, groups, forFlow: true };
}

/** A form's boxes, those in its table rows too, as a flow fills them (flowForm). */
export const formBoxes = (form) => {
  const f = flowForm(form);
  return [...(f?.controls || []), ...(f?.groups || []).flatMap((g) => g.controls || [])];
};

/** Is this box the one a pick names: by its selector, or by its row's own (a pick made before, as row.…)? */
export const isBox = (box, c) => !!c && (box === c.selector || (!!c.row && box === c.row));

/** The tables of a form whose rows can't be told apart, so a flow fills them manually: each one's heading, or ''. */
export const tablesNotApart = (form) => (flowForm(form)?.groups || []).filter((g) => g.apart === false).map((g) => g.heading || '');

/**
 * Apply the AI's answer for an output page: the fields the form collects, and the box each goes in. Fields
 * join the contract (an existing one with the same key or label is reused); mappings the author made
 * themselves are kept. With newFields false, a box for a field the flow hasn't is left unmapped (left: { box, label }).
 * Returns { added, mapped, dropped, left, kept: [the boxes kept from another page of the form] }.
 */
// passed and url: the boxes tests of the template as it is now found, by address, and the address of this page
// (lib/drafts.js passedFor()). A box not on this page that was found on another page of the form (a Continue away:
// another address its match takes, which showed none of this page's boxes) is kept: made from that page, it isn't
// in this answer. Any other box the AI made before is replaced.
// The rule an answer gives a box (lib/ai/tasks.js answerRule()), kept only when it fits the field: a part the
// field's type has, rounding for money, a map only of a field's own choices (or Yes and No), so no case value is
// ever written into the template.
function answerRule(f, def) {
  const type = typeOf(def);
  if (f.part && partFits(f.part, type)) return { part: f.part };
  if (f.round && type === 'money') return { round: f.round };
  if (f.map && (type === 'choice' || type === 'boolean')) {
    const choices = type === 'boolean' ? ['Yes', 'No'] : def.options || [];
    const map = Object.entries(f.map).filter(([k]) => choices.some((o) => o.toLowerCase() === k.toLowerCase()));
    if (map.length) return { map: Object.fromEntries(map) };
  }
  return {};
}

// A box in one row of a table, as the box in every row (a list's value, lib/lists.js): its label with each number in
// it any number ("Person 1: name" → /^Person \d+: name$/), when that finds exactly one box in each of the table's rows.
// null when it can't be told so.
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
export function everyRow(box, boxes) {
  if (!box?.rows || !box.label || !/\d/.test(box.label)) return null;
  const src = `^${escapeRe(box.label).replace(/\d+/g, '\\d+')}$`;
  const re = new RegExp(src);
  const same = boxes.filter((b) => b.rows === box.rows && re.test(b.label || ''));
  if (same.length !== box.rowCount) return null;
  // Exactly one in each row, when the boxes say their rows: never two in one row and none in another.
  if (same.every((b) => Number.isInteger(b.rowIndex))) {
    const rows = new Set(same.map((b) => b.rowIndex));
    if (rows.size !== box.rowCount || [...rows].some((i) => i < 0 || i >= box.rowCount)) return null;
  }
  return `row.getByLabel(/${src}/)`;
}

export function applyFormAnswer(flow, pageId, answer, boxes, { passed = {}, url = null, newFields = true } = {}) {
  const page = pageOf(flow, pageId);
  const known = new Map(boxes.map((b) => [b.selector, b]));
  const away = elsewhereBoxes(page.draft, passed, url, [...known.keys()]);
  const elsewhere = (p) => p.box && !known.has(p.box) && away.has(p.box);
  const mine = picksOf(page.draft).filter((p) => p.by === 'you' || elsewhere(p));
  const taken = new Set(mine.map((p) => p.box));
  let added = 0;
  const mapped = [];
  const dropped = [];
  const left = [];
  for (const f of answer.fields || []) {
    const box = known.get(f.box);
    if (!box || taken.has(f.box) || !f.label) { dropped.push(f.box); continue; }
    const before = Object.keys(flow.fields).length;
    const key = addField(flow, {
      label: f.label, key: KEY.test(f.key || '') ? f.key : undefined, type: TYPES.includes(f.type) ? f.type : undefined,
      options: box.options?.length ? box.options.filter((o) => !/^(choose|select|please)/i.test(o)) : undefined, long: box.tag === 'textarea', manual: !!f.typed,
    });
    if (Object.keys(flow.fields).length > before) {
      // A box for no field the flow has, when only its own are wanted (a form made for a procedure's values):
      // left for the caseworker, rather than a field no page gathers.
      if (!newFields) { delete flow.fields[key]; left.push({ box: f.box, label: f.label }); continue; }
      added++;
    }
    taken.add(f.box);
    // A list's value: the box in every row of its table, one row for each item; the other rows' boxes are it too.
    if (isList(flow.fields[key])) {
      const every = everyRow(box, boxes);
      if (!every) { left.push({ box: f.box, label: f.label }); continue; }
      if (!mapped.some((m) => m.key === key && m.list)) mapped.push({ box: every, key, list: box.rows, each: flow.fields[key].each, required: f.required !== false, ...answerRule(f, flow.fields[key]) });
      continue;
    }
    mapped.push({ box: f.box, key, required: f.required !== false, ...answerRule(f, flow.fields[key]) });
  }
  // A form of more than one page at one address: this page is told by its heading (answer.formPage), and its boxes
  // are on it (lib/drafts.js pageMarker()).
  const pages = Array.isArray(page.draft.profile.pages) ? [...page.draft.profile.pages] : [];
  const marker = typeof answer.formPage === 'string' && answer.formPage.trim() ? pageMarker(answer.formPage.trim()) : null;
  if (marker && !pages.includes(marker) && pages.length < MAX_FORM_PAGES) pages.push(marker);
  const on = marker && pages.includes(marker) ? { page: pages.indexOf(marker) + 1 } : {};
  editPicks(page.draft, (ps) => { ps.splice(0, ps.length, ...mine, ...mapped.map(({ required, ...m }) => ({ ...m, ...on, by: 'ai', check: true }))); }); // eslint-disable-line no-unused-vars
  if (pages.length) editDraft(page.draft, (p) => { p.pages = pages; });
  page.required = [...new Set([...(page.required || []).filter((k) => mine.some((p) => p.key === k)), ...mapped.filter((m) => m.required).map((m) => m.key)])];
  return { added, mapped: mapped.length, dropped, left, kept: mine.filter(elsewhere).map((p) => p.box) };
}

/** Apply the AI's selectors for an input page; the author's own picks are kept. */
// A value read from parts ({ $parts }, /3) isn't a pick: it goes into the template's fields as it is, and one the AI
// now finds as a locator replaces it.
const isPartsSpec = (s) => isObj(s) && Array.isArray(s.$parts);
/**
 * A yes/no field that reads its first word (yesNoFirst: "Yes, since 14 Jul 2026" is yes) reads it so on the page
 * too: its locator's `| bool` is `| bool:first` (lib/extract.js), so the template's test, a clip and the case agree.
 * Any other field's locator is as it was.
 */
export const firstWordBool = (spec, def) => (def?.yesNoFirst === true && typeof spec === 'string' ? spec.replace(/\|\s*bool(?=\s*(\||$))/g, '| bool:first') : spec);

export function applyPageAnswer(page, fields, { only = null, defs = null } = {}) {
  if (defs) fields = Object.fromEntries(Object.entries(fields).map(([k, s]) => [k, firstWordBool(s, defs[k])]));
  let taken = new Set();
  const swept = Object.keys(fields).filter((k) => isPartsSpec(page.draft.profile.fields?.[k]));
  if (swept.length) editDraft(page.draft, (p) => { for (const k of swept) delete p.fields[k]; });
  editPicks(page.draft, (ps) => {
    const keep = ps.filter((p) => p.by === 'you' || (only && !only.includes(p.key)));
    taken = new Set(keep.map((p) => p.key));
    ps.splice(0, ps.length, ...keep, ...Object.entries(fields).filter(([k, s]) => !taken.has(k) && typeof s === 'string').map(([key, selector]) => ({ key, selector, part: 'all', by: 'ai', check: true })));
  });
  const parts = Object.entries(fields).filter(([k, s]) => !taken.has(k) && isPartsSpec(s));
  if (parts.length) editDraft(page.draft, (p) => { for (const [k, s] of parts) p.fields[k] = structuredClone(s); });
}

/**
 * Apply the AI's steps (✦ Write the steps from the guidance): instructions for steps that have none, its
 * condition for a step that has none (missing, present, equals, or a list of them, kept only if whenErrors()
 * accepts it against the flow's fields now), and links not already there. The person's own instructions and
 * conditions are never replaced. Returns how many steps got instructions.
 */
export function applyStepsAnswer(flow, steps) {
  let wrote = 0;
  for (const st of steps) {
    const p = pageOf(flow, st.page);
    if (!p) continue;
    if (!p.step?.text?.trim() && st.text) { setStepText(p, st.text); wrote++; }
    // Guidance that says "only if" becomes a condition rather than a sentence.
    if (st.when && !conditionsOf(p.step?.when).length && !whenErrors(st.when, flow.fields).length) setStepWhen(p, st.when, { by: 'ai' });
    for (const l of st.links || []) if (!(p.step?.links || []).some((x) => x.to === l.to && x.url === l.url)) addLink(p, l);
  }
  return wrote;
}

// ------------------------------------------------------------------ validation

const issue = (level, code, text, extra = {}) => ({ level, code, text, ...extra });
// A page on a route no case has taken yet: flagged, never shouted. Its code says what it still needs.
const notVisited = (p) => issue('todo', p.role === 'guide' ? 'guide-unbound' : 'unbound', `${p.name}: not visited yet`, { pageId: p.id, ai: true, notVisited: true });

/**
 * Is a page grounded: nothing more to find on the systems? A page to clip or fill made and tested as it is now; a
 * page to go through with its address, or with words only; an email, a scan or a fetch as they are.
 */
export function pageGrounded(flow, p) {
  if (isBackPage(p) || isWaitPage(p)) return true;
  if (p.role === 'guide') return (!!p.url && !addressFromSystem(p)) || instructionsOnly(flow, p);
  if (p.role !== 'input' && p.role !== 'output') return true;
  return !!(p.draft && testCurrent(p.draft) && p.draft.tested.ok);
}

/** The routes of a flow made from a procedure (lib/procedures.js flowRoutes()), or null for any other flow. */
export const routesOfFlow = (flow) => flowRoutes(flow, (p) => pageGrounded(flow, p));

/**
 * Pages on no route grounded now or before, for a flow made from a procedure: drafted and not made, they aren't
 * problems but "not visited yet", a route no case has taken (docs/plans/per-case-grounding.md). An empty set for
 * other flows.
 */
/** The fields the procedure's steps on pages not visited yet read, fill or note. */
function todoKeys(flow, todo) {
  if (!todo.size || !isObj(flow.procedure?.doc)) return new Set();
  const steps = new Map(flattenSteps(flow.procedure.doc).map(({ step }) => [step.id, step]));
  const keys = new Set();
  for (const p of flow.pages) {
    if (!todo.has(p.id) || !Array.isArray(p.procedure)) continue;
    for (const id of p.procedure) {
      const st = steps.get(id);
      for (const k of [...(Array.isArray(st?.reads) ? st.reads : []), ...(Array.isArray(st?.fills) ? st.fills : []), ...(typeof st?.notes === 'string' ? [st.notes] : [])]) keys.add(k);
    }
  }
  return keys;
}

function unvisited(flow, routes) {
  if (!routes) return new Set();
  const onGrounded = new Set(routes.filter((r) => r.visited).flatMap((r) => r.pages));
  return new Set(flow.pages.filter((p) => !onGrounded.has(p.id) && !pageGrounded(flow, p)).map((p) => p.id));
}

/** The keys of a page's fields whose locators find things by generated names (lib/locators.js generatedIn). */
export function fragileKeys(p) {
  const L = globalThis.PowerLoaderLocators;
  if (!L?.generatedIn || !p?.draft || !isV2(p.draft.profile)) return [];
  const strings = (v, out = []) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
    else if (isObj(v)) Object.values(v).forEach((x) => strings(x, out));
    return out;
  };
  const keys = new Set();
  if (p.role === 'output') {
    for (const x of picksOf(p.draft)) if (x.key && L.generatedIn(x.box).length) keys.add(x.key);
  } else {
    for (const [k, spec] of Object.entries(p.draft.profile.fields || {})) if (!k.startsWith('@') && strings(spec).some((x) => L.generatedIn(x).length)) keys.add(k);
  }
  return [...keys];
}

// What is wrong with where a graph flow's page goes on to (docs/plans/graph-procedures.md): each to a page later in
// the caseworker's order (order: page id → place), a decision's by a choice field and its options, and next or end,
// not both. A back step goes back as well, and its next is where it carries on.
function jumpIssues(flow, p, out, order) {
  const what = p.name;
  const at = (id) => (order.has(id) ? order.get(id) : -1);
  const target = (id, how) => {
    if (!id) out.push(issue('error', 'jump-to', `${what}: choose the step ${how}`, { pageId: p.id }));
    else if (!pageOf(flow, id)) out.push(issue('error', 'jump-to', `${what} goes on to a step the flow doesn’t have ${how}: choose another`, { pageId: p.id }));
    else if (at(id) <= at(p.id)) out.push(issue('error', 'jump-order', `${what} goes on to ${pageOf(flow, id).name} ${how}, which isn’t after it: move ${pageOf(flow, id).name} later, or choose another step`, { pageId: p.id }));
  };
  if (isObj(p.go)) {
    const f = flow.fields?.[p.go.field];
    if (isObj(p.back)) out.push(issue('error', 'jump-go', `${what} goes back, so it can’t go on by an answer too`, { pageId: p.id }));
    else if (!f || typeOf(f) !== 'choice') out.push(issue('error', 'jump-go', `${what} goes on by the answer to a question the flow doesn’t have: choose its field again`, { pageId: p.id }));
    else {
      const options = f.options || [];
      for (const [answer, to] of Object.entries(isObj(p.go.to) ? p.go.to : {})) {
        if (!options.includes(answer)) out.push(issue('error', 'jump-go', `${what} goes on for the answer “${answer}”, which ${f.label} doesn’t have`, { pageId: p.id, key: p.go.field }));
        else target(to, `for “${answer}”`);
      }
    }
  }
  if (typeof p.next === 'string') target(p.next, 'next');
  if (typeof p.next === 'string' && p.end === true) out.push(issue('error', 'jump-end', `${what} goes on and ends the case: choose one`, { pageId: p.id }));
  // What it sets (version 3): a field the flow has, to a value of its type; on an answer its decision has.
  for (const x of setsOfPage(p)) {
    const f = flow.fields?.[x.field];
    if (!f) { out.push(issue('error', 'sets-field', `${what} sets a value the flow doesn’t have, ${x.field}`, { pageId: p.id })); continue; }
    const ok = validateValue(f, x.to);
    if (!ok.ok) out.push(issue('error', 'sets-value', `${what} sets ${f.label} to “${x.to}”, which it can’t be: ${ok.error.toLowerCase()}`, { pageId: p.id, key: x.field }));
    if (x.on) {
      const d = flow.fields?.[x.on.field];
      if (!d || typeOf(d) !== 'choice' || !(d.options || []).includes(x.on.answer)) out.push(issue('error', 'sets-on', `${what} sets ${f.label} for the answer “${x.on.answer}”, which its question doesn’t have`, { pageId: p.id, key: x.field }));
    }
  }
}

/**
 * Everything wrong with the flow now. Each issue: { level: 'error' | 'warn', code, text, pageId?, key?,
 * keys?, ai?: true } where ai says an ✦ request for that page (and keys) can help.
 */
export function validateFlow(flow, { access = null } = {}) {
  const out = [];
  if (access) accessFlowIssues(flow, access, out);
  if (!String(flow.name || '').trim()) out.push(issue('error', 'no-name', 'Give the flow a name'));
  // Systems marked external: the procedure's own, by id.
  const systemIds = new Set((Array.isArray(flow.procedure?.doc?.systems) ? flow.procedure.doc.systems : []).map((x) => x?.id));
  const strays = externalSystems(flow).filter((id) => !systemIds.has(id));
  if (strays.length && isObj(flow.procedure?.doc)) out.push(issue('error', 'external-system', `The flow treats ${strays.join(', ')} as ${strays.length === 1 ? 'an external application, but its procedure has no such system' : 'external applications, but its procedure has no such systems'}`));
  for (const p of flow.pages) for (const e of annotationErrors(notesOf(p), flow.fields)) out.push(issue('error', 'note-bad', `${p.name}: ${e}`, { pageId: p.id }));
  patternIssues(flow, out);
  const lib = flowLib(flow);
  const defErrors = validateFieldDefs(flow.fields);
  const todo = unvisited(flow, routesOfFlow(flow));
  const later = todoKeys(flow, todo);
  for (const e of defErrors) out.push(issue('error', 'field-def', e));
  const first = journeyOf(flow)[0]?.id;
  const graphOrder = isGraphFlow(flow) ? new Map(journeyOf(flow).map((x, i) => [x.id, i])) : null;
  for (const p of flow.pages) {
    const what = `${p.name}`;
    stepIssues(flow, p, out, first);
    if (graphOrder && (isJumpPage(p) || setsOfPage(p).length)) jumpIssues(flow, p, out, graphOrder);
    if (isBackPage(p)) {
      if (!p.back.to) out.push(issue('error', 'back-to', `${what}: choose the step to go back to`, { pageId: p.id }));
      else if (!backTarget(flow, p)) out.push(issue('error', 'back-to', `${what} goes back to ${pageOf(flow, p.back.to)?.name || 'a step the flow doesn’t have'}, which isn’t a step before it: choose another`, { pageId: p.id }));
      continue;
    }
    if (p.role === 'guide') {
      // A wait has no page: the case is checked again on its date.
      if (isWaitPage(p)) continue;
      if (!p.url && !instructionsOnly(flow, p)) out.push(todo.has(p.id) ? notVisited(p) : issue('warn', 'guide-unbound', `${what} has no address yet: open it on its page`, { pageId: p.id }));
      // Only its system's start, on a route a case has taken: it opens, but nobody has checked it is the page.
      else if (addressFromSystem(p) && !instructionsOnly(flow, p)) out.push(todo.has(p.id) ? notVisited(p) : issue('warn', 'guide-system', `${what} opens its system’s start page: check it is the right page`, { pageId: p.id }));
      if (p.choose) {
        const next = choosesFrom(flow, p);
        if (!next) out.push(issue('error', 'choose-bad', `${CHOOSE_LABEL}: ${what} needs the page whose address gives the case reference`, { pageId: p.id }));
        else for (const e of chooseTemplateErrors(pageAddress(next))) out.push(issue('error', 'choose-bad', `${CHOOSE_LABEL}: the next page’s address ${e.replace(/^has no \{ref\} for the case reference$/, 'has no {ref}')}`, { pageId: p.id }));
      }
      continue;
    }
    if (p.role === 'email') {
      for (const e of emailErrors(p.email, flow.fields)) out.push(issue('error', 'email-bad', `${what}: the email ${e}`, { pageId: p.id }));
      if (!String(p.email?.to || '').trim()) out.push(issue('warn', 'email-no-to', `${what} has no address to send to: the caseworker chooses who it goes to in their email app`, { pageId: p.id }));
      continue;
    }
    if (p.role === 'document') {
      for (const e of documentErrors(p.document, flow.fields)) out.push(issue('error', 'document-bad', `${what}: the document ${e}`, { pageId: p.id }));
      continue;
    }
    // Made in Build, never on a page: nothing to open, nothing about an address.
    if (p.role === 'external') {
      for (const e of externalErrors(externalSpec(p, true), flow.fields)) out.push(issue('error', 'external-bad', `${what} ${e}`, { pageId: p.id }));
      continue;
    }
    if (p.role === 'scan') {
      for (const e of scanErrors(scanSpec(p), flow.fields)) out.push(issue('error', 'scan-bad', `${what} ${e}`, { pageId: p.id }));
      continue;
    }
    if (p.role === 'fetch') { fetchIssues(flow, p, out, access); continue; }
    if (!p.draft) { out.push(todo.has(p.id) ? notVisited(p) : issue('error', 'unbound', `${what} isn’t made yet: open it on its page`, { pageId: p.id, ai: true })); continue; }
    const picks = picksOf(p.draft).filter((x) => x.key);
    // A page that reads rows only (a fetched message's row, an inbox's links) maps no fields, and needs none.
    if (!picks.length && !(p.role === 'input' && rowPicksOf(p.draft).length)) { out.push(issue('error', 'empty', `${what} maps no fields yet`, { pageId: p.id, ai: true })); continue; }
    // Found by a name the site's software made (a hashed class, a counter id): it works today, and breaks when the
    // site is next updated. A warning, with the fields it is in, so the template can be made again.
    const fragile = fragileKeys(p);
    if (fragile.length) out.push(issue('warn', 'fragile', `${what}: ${fragile.map((k) => flow.fields[k]?.label || k).join(', ')} ${fragile.length === 1 ? 'is' : 'are'} found by names the site’s software made, which can change when it is updated: make the template again, or pick ${fragile.length === 1 ? 'it' : 'them'} by ${fragile.length === 1 ? 'its' : 'their'} label`, { pageId: p.id, keys: fragile, ai: true }));
    const unknown = picks.filter((x) => !flow.fields[x.key]).map((x) => x.key);
    if (unknown.length) out.push(issue('error', 'unknown-field', `${what} maps ${unknown.join(', ')}, which ${unknown.length === 1 ? 'isn’t a field' : 'aren’t fields'} of this flow`, { pageId: p.id, keys: unknown }));
    // A list's value (lib/lists.js) goes in a box in every row of a table; any other value in one box.
    if (p.role === 'output') {
      for (const x of picks.filter((y) => flow.fields[y.key] && isList(flow.fields[y.key]) !== !!y.list)) {
        const f = flow.fields[x.key];
        out.push(issue('error', 'fill-list', x.list ? `${what}: ${f.label} is one value, but the template fills it in every row of a table: map its box again` : `${what}: ${f.label} is one for each ${itemWords(f.each)}, but the template fills it in one box: map it again, to the box in a row of its table`, { pageId: p.id, key: x.key, keys: [x.key], ai: true }));
      }
    }
    const t = p.draft.tested;
    if (!t) out.push(issue('error', 'untested', `${what} hasn’t been tested ${readsJson(p) ? 'on a sample' : 'on its page'}`, { pageId: p.id }));
    else if (!testCurrent(p.draft)) out.push(issue('error', 'changed', `${what} changed since its test`, { pageId: p.id }));
    else if (!t.ok) {
      const bad = Object.entries(t.fields).filter(([, r]) => !r.ok);
      const keyOf = (k) => (p.role === 'output' ? picks.find((x) => x.box === k)?.key || k : k);
      for (const [k, r] of bad) {
        const key = keyOf(k);
        out.push(issue('error', 'broken', `${what}: ${flow.fields[key]?.label || key}: ${r.error}`, { pageId: p.id, key, keys: [key], ai: true }));
      }
      if (t.leaks.length) out.push(issue('error', 'leaks', `${what}: ${t.leaks[0]} appear in its profile. Selectors must describe the page, never a person.`, { pageId: p.id, leaks: true }));
    }
  }
  const inputs = pagesOf(flow, 'input');
  const elsewhere = usedElsewhere(flow);
  const toDecide = readToDecide(flow);
  for (const e of deriveErrors(flow.fields, (w, at) => whenErrors(w, flow.fields, at))) out.push(issue('error', 'field-def', e));
  // Values a page to clip not made yet reads by its procedure steps: its own check (unbound) says so. An external
  // application step needs its values from the start, where a form not made yet needs none.
  const toRead = todoKeys(flow, new Set(inputs.filter((p) => !p.draft).map((p) => p.id)));
  for (const row of contract(flow)) {
    // Typed by the caseworker, or worked out from other values: no page gathers it.
    if (row.manual || row.derive !== undefined) continue;
    if (!row.gathered.length && row.needed.length && !toRead.has(row.key)) {
      const req = row.required.length > 0;
      out.push(issue(req ? 'error' : 'warn', 'not-gathered', `No page gathers ${row.label}${req ? ', which a form requires' : ''}`, { key: row.key, keys: [row.key], ai: inputs.some((p) => p.draft) }));
    }
    // A field a page not visited yet will gather or fill isn't unused: its route is still to ground.
    if (later.has(row.key)) continue;
    if (row.gathered.length && !row.needed.length && !elsewhere.has(row.key)) {
      out.push(issue('warn', 'not-used', `${row.label} is gathered, but no form or email uses it${toDecide.has(row.key) ? '. If you need it to decide, leave it.' : ''}`, { key: row.key }));
    }
    if (!row.gathered.length && !row.needed.length && !elsewhere.has(row.key)) out.push(issue('warn', 'unused', `${row.label} isn’t used by any page`, { key: row.key }));
  }
  gatheredLater(flow, out);
  timelineIssues(flow, out);
  // A flow made from a procedure: the steps of it the flow has nowhere yet (lib/procedures.js coverage()). A
  // warning, so a half-made flow can still be exported for someone else to finish.
  if (isObj(flow.procedure?.doc)) {
    const { missing } = coverage(flow, flow.procedure.doc);
    if (missing) out.push(issue('warn', 'procedure-missing', `${missing} procedure ${missing === 1 ? 'step isn’t' : 'steps aren’t'} in the flow yet`, { count: missing }));
  }
  // The files the flow becomes must pass the library's own checks.
  if (!out.some((i) => i.level === 'error')) {
    const { files, hosts } = compileFlow(flow);
    const indexed = indexLibrary({ files }, { approvedHosts: hosts });
    for (const pr of indexed.problems) out.push(issue('error', 'library', `${pr.path}: ${pr.errors[0]}`));
  }
  return out;
}

export const flowReady = (issues) => !issues.some((i) => i.level === 'error');

// The flow's named patterns: each a pattern that compiles, writes what a link may hold, and gives its made-up examples;
// and every form box or page address that names one, one the flow has.
function patternIssues(flow, out) {
  if (flow.patterns !== undefined && !isObj(flow.patterns)) { out.push(issue('error', 'pattern-bad', 'The flow’s patterns aren’t readable: delete them and make them again')); return; }
  for (const [name, def] of Object.entries(patternsOf(flow))) for (const e of patternErrors(name, def)) out.push(issue('error', 'pattern-bad', e.replace(/^the pattern/, 'The pattern'), { pattern: name }));
  if (Object.keys(patternsOf(flow)).length > PATTERNS_MAX) out.push(issue('error', 'pattern-bad', `The flow has more than ${PATTERNS_MAX} patterns`));
  for (const p of flow.pages) {
    if (p.role === 'output' && p.draft) {
      for (const x of picksOf(p.draft)) if (x.pattern !== undefined && !Object.hasOwn(patternsOf(flow), x.pattern)) out.push(issue('error', 'pattern-missing', `${p.name}: ${flow.fields[x.key]?.label || x.key} uses the pattern ${x.pattern}, which the flow doesn’t have`, { pageId: p.id, key: x.key }));
    }
    for (const u of [p.url, p.draft?.profile?.urlPattern]) {
      for (const n of linkPatterns(u)) if (!Object.hasOwn(patternsOf(flow), n)) out.push(issue('error', 'pattern-missing', `${p.name}: its address uses the pattern ${n}, which the flow doesn’t have`, { pageId: p.id }));
    }
  }
}

/** Where the flow uses a pattern: [{ pageId, what }], for the Patterns card and before one is deleted. */
export function patternUses(flow, name) {
  const out = [];
  for (const p of flow.pages) {
    for (const l of p.step?.links || []) if (linkPatterns(linkUrl(flow, l)).includes(name)) out.push({ pageId: p.id, what: `${p.name}: ${l.label || 'a link'}` });
    for (const r of requestsOf(p)) if (linkPatterns(requestUrl(flow, r)).includes(name)) out.push({ pageId: p.id, what: `${p.name}: ${r.name || 'a page it fetches'}` });
    if (linkPatterns(thenUrl(flow, p)).includes(name)) out.push({ pageId: p.id, what: `${p.name}: where it goes next` });
    if ([p.url, p.draft?.profile?.urlPattern].some((u) => linkPatterns(u).includes(name))) out.push({ pageId: p.id, what: `${p.name}: its address` });
    if (p.role === 'output' && p.draft) for (const x of picksOf(p.draft)) if (x.pattern === name) out.push({ pageId: p.id, what: `${p.name}: ${flow.fields[x.key]?.label || x.key}` });
  }
  return out;
}

/** Set (def) or delete (null) a named pattern. Its name is checked; its definition by the flow's checks. */
export function setPattern(flow, name, def) {
  if (!PATTERN_NAME.test(String(name))) throw new Error('A pattern’s name is letters and digits, starting with a letter');
  const all = { ...patternsOf(flow) };
  if (def == null) delete all[name];
  else {
    if (!Object.hasOwn(all, name) && Object.keys(all).length >= PATTERNS_MAX) throw new Error(`A flow has at most ${PATTERNS_MAX} patterns`);
    all[name] = cleanPattern(def);
  }
  if (Object.keys(all).length) flow.patterns = all;
  else delete flow.patterns;
  return flow;
}

// A pattern as a flow keeps it: its match, write and examples, nothing else.
function cleanPattern(def) {
  const out = { match: String(def?.match ?? '').slice(0, PATTERN_MAX) };
  if (typeof def?.write === 'string' && def.write !== '' && def.write !== '$0') out.write = def.write.slice(0, 60);
  const xs = Array.isArray(def?.examples) ? def.examples.filter(isObj).slice(0, EXAMPLES_MAX).map((x) => ({ value: String(x.value ?? '').slice(0, PATTERN_MAX), out: x.out == null ? null : String(x.out).slice(0, PATTERN_MAX) })) : [];
  if (xs.length) out.examples = xs;
  return out;
}

/**
 * What in the flow's patterns looks like a person's data: a value from a case or a page on this computer (values), in
 * its match, write or examples, or what the privacy checks find (an NI number, a postcode) in its match or write.
 * Examples are made up, so they look like the real thing by design: only a real value in one counts. [{ name, why }]
 */
export function patternLeaks(flow, values = [], detect = null) {
  const out = [];
  for (const [name, def] of Object.entries(patternsOf(flow))) {
    const rule = `${def.match || ''}\n${def.write || ''}`;
    const examples = (def.examples || []).flatMap((x) => [x.value, x.out]).filter(Boolean).join('\n');
    const hits = leaksIn(`${rule}\n${examples}`, values);
    if (hits.length) { out.push({ name, why: 'a value from a case' }); continue; }
    const found = detect ? detect(rule) : [];
    if (found.length) out.push({ name, why: found[0] });
  }
  return out;
}

const originOf = (tpl) => /^https?:\/\/[^/?#]*/i.exec(String(tpl || ''))?.[0].toLowerCase() || '';
const sampleUrl = (tpl) => String(tpl).replace(/\{[A-Za-z][A-Za-z0-9_]*\}/g, 'sample1');

/** A fetch step's problems: its requests, their pages and addresses, the site rules, and background reading. */
function fetchIssues(flow, p, out, access) {
  const what = p.name;
  const reqs = requestsOf(p);
  if (!p.url) out.push(issue('warn', 'fetch-no-trigger', `${what} has no page of its own yet: it’s shown in order. Open it on the page it starts from.`, { pageId: p.id }));
  if (!reqs.length) { out.push(issue('error', 'fetch-empty', `${what} fetches no pages yet: add one`, { pageId: p.id })); return; }
  const fixed = reqs.filter((r) => !isListRequest(r));
  if (fixed.length > MAX_REQUESTS) out.push(issue('error', 'fetch-too-many', `${what} fetches ${fixed.length} pages: at most ${MAX_REQUESTS}. Split it into two steps.`, { pageId: p.id }));
  if (reqs.length - fixed.length > 1) out.push(issue('error', 'fetch-too-many', `${what} fetches more than one list of links: at most one a step`, { pageId: p.id }));
  if (p.fetch?.show) for (const e of showErrors(p.fetch.show)) out.push(issue('error', 'fetch-show', `${what}: ${e}`, { pageId: p.id }));
  const hosts = flowHosts(flow);
  let offWarned = false;
  for (const r of reqs) {
    const name = `${what}: ${r.name || 'a request'}`;
    const page = pageOf(flow, r.pageId);
    if (!page || page.role !== 'input') { out.push(issue('error', 'fetch-page', `${name} has no page to read it with: make its page`, { pageId: p.id, requestId: r.id })); continue; }
    if (isListRequest(r)) { listIssues(flow, p, r, page, name, out, access); continue; }
    const url = requestUrl(flow, r);
    if (!url) { out.push(issue('error', 'fetch-address', `${name} has no address`, { pageId: p.id, requestId: r.id })); continue; }
    const errs = fetchTemplateErrors(url, flow.fields, patternsOf(flow));
    for (const e of errs) out.push(issue('error', 'fetch-address', `${name}: the address ${e}`, { pageId: p.id, requestId: r.id }));
    if (errs.length) continue;
    const host = /^https?:\/\/([^/?#]+)/i.exec(url)[1].toLowerCase();
    if (!hosts.includes(host)) out.push(issue('error', 'fetch-address', `${name}: ${host} isn’t one of the flow’s systems`, { pageId: p.id, requestId: r.id }));
    if (page.draft && !globalThis.PowerLoaderExtract?.matchUrl(page.draft.profile.match, sampleUrl(url))) out.push(issue('error', 'fetch-address', `${name}: the address doesn’t match its page, ${page.name}. Edit the address.`, { pageId: p.id, requestId: r.id }));
    if (p.url && originOf(url) !== originOf(p.url)) out.push(issue('error', 'fetch-address', `${name}: the address must be on the same site as ${what}’s own page (${originOf(p.url).replace(/^https?:\/\//, '')})`, { pageId: p.id, requestId: r.id }));
    if (page.draft && testCurrent(page.draft) && page.draft.tested.ok && !fetchedNow(page.draft)) {
      out.push(issue('error', 'fetch-untested', page.draft.tested.fetched && !page.draft.tested.fetched.ok
        ? `${name}: its page didn’t read as fetched. It’s probably built after it loads, so it can’t be fetched: make it a page to clip instead.`
        : `${name}: its page hasn’t been tested as fetched`, { pageId: page.id, requestId: r.id }));
    }
    if (access) {
      const v = allowed(access, sampleUrl(url), 'fetch-get');
      if (!v.ok && isBackgroundRule(v.rule)) {
        if (!offWarned) out.push(issue('warn', 'background-off', `${what}: reading pages in the background is turned off, so this step won’t fetch its pages. The caseworker can open each page and clip it.`, { pageId: p.id, rule: v.rule }));
        offWarned = true;
      } else if (!v.ok) out.push(issue('error', 'blocked', `${name}: Power Loader can’t fetch this page: the site rules block ${url}`, { pageId: p.id, requestId: r.id, rule: v.rule }));
    }
  }
  const then = thenUrl(flow, p);
  if (then) for (const e of templateErrors(then, flow.fields, patternsOf(flow))) out.push(issue('error', 'link-bad', `${what}: where it goes next ${e}`, { pageId: p.id }));
}

/** A list request's problems: its list's page and field, its maximum, and the site rules for its pages. */
function listIssues(flow, p, r, page, name, out, access) {
  const listPage = pageOf(flow, r.each.pageId);
  if (!listPage || listPage.role !== 'input' || !listPage.draft) { out.push(issue('error', 'fetch-list', `${name}: make the page with the list of links first`, { pageId: p.id, requestId: r.id })); return; }
  if (!linkLists(listPage).includes(r.each.list)) out.push(issue('error', 'fetch-list', `${name}: ${listPage.name} has no list “${r.each.list || ''}” with an href column`, { pageId: p.id, requestId: r.id }));
  if (!(Number.isInteger(r.each.max) && r.each.max >= 1 && r.each.max <= MAX_LIST)) out.push(issue('error', 'fetch-list', `${name}: a list fetches at most ${MAX_LIST} links`, { pageId: p.id, requestId: r.id }));
  if (r.required) out.push(issue('error', 'fetch-list', `${name}: a list of links can’t be required, as a list can be empty`, { pageId: p.id, requestId: r.id }));
  const first = [page.draft?.profile.match].flat()[0] || '';
  if (p.url && page.draft && originOf(first) !== originOf(p.url)) out.push(issue('error', 'fetch-address', `${name}: the pages it reads must be on the same site as ${p.name}’s own page`, { pageId: p.id, requestId: r.id }));
  if (page.draft && testCurrent(page.draft) && page.draft.tested.ok && !fetchedNow(page.draft)) out.push(issue('error', 'fetch-untested', `${name}: its page hasn’t been tested as fetched`, { pageId: page.id, requestId: r.id }));
  if (access && page.draft) {
    const sample = sampleUrl([page.draft.profile.match].flat()[0] || '').replace(/\*/g, 'sample1');
    const v = allowed(access, sample, 'fetch-get');
    if (!v.ok && isBackgroundRule(v.rule)) out.push(issue('warn', 'background-off', `${p.name}: reading pages in the background is turned off, so this step won’t fetch its pages. The caseworker can open each page and clip it.`, { pageId: p.id, rule: v.rule }));
    else if (!v.ok) out.push(issue('error', 'blocked', `${name}: Power Loader can’t fetch these pages: the site rules block them`, { pageId: p.id, requestId: r.id, rule: v.rule }));
  }
}

// What each kind of page asks of the page it's on.
const PAGE_ACTION = { output: 'fill', input: 'read', guide: 'navigate', fetch: 'navigate' };

/**
 * Pages, profiles' match patterns and links the site rules block: an error each, so a flow made or imported
 * with a page it shouldn't touch says so as soon as it opens. The flow is kept, for its author to correct.
 */
function accessFlowIssues(flow, access, out) {
  for (const p of flow.pages) {
    const action = PAGE_ACTION[p.role];
    if (action) {
      const own = [p.url, ...(p.role === 'guide' || p.role === 'fetch' ? [p.match] : [p.draft?.profile.match].flat())].filter(Boolean);
      for (const addr of [...new Set(own)]) {
        const v = globVerdict(access, addr, action);
        if (v.verdict === 'blocked') { out.push(issue('error', 'blocked', `Power Loader can’t work on ${p.name}: the site rules block ${addr}`, { pageId: p.id, rule: v.rule })); break; }
        if (v.verdict === 'some' && addr !== p.url) out.push(issue('warn', 'blocked-some', `Some pages ${p.name} matches are blocked by the site rules`, { pageId: p.id, rule: v.rule }));
      }
    }
    for (const l of p.step?.links || []) {
      const url = linkUrl(flow, l);
      if (!url || !/^https?:/i.test(url)) continue;
      const v = globVerdict(access, url, 'navigate');
      if (v.verdict === 'blocked') out.push(issue('error', 'blocked', `${p.name}: Power Loader can’t open the link “${l.label || 'a link'}”: the site rules block ${url}`, { pageId: p.id, linkId: l.id, rule: v.rule }));
    }
  }
}

// A procedure's steps by id, kept for each copy of a procedure (a flow's copy is never changed in place: a change is
// a new copy), as the checks ask for them once a page, and a procedure has up to 2000 steps (a graph).
const stepsKept = new WeakMap();
function stepsById(doc) {
  if (!stepsKept.has(doc)) stepsKept.set(doc, new Map(flattenSteps(doc).map(({ step }) => [step.id, step])));
  return stepsKept.get(doc);
}

/**
 * A page to visit drafted from a procedure whose steps are on no system ("speak to your team leader", questions to
 * ask the client): words for the caseworker, shown in order, with no page of its own to open.
 */
function instructionsOnly(flow, p) {
  if (!Array.isArray(p.procedure) || !isObj(flow.procedure?.doc)) return false;
  const steps = stepsById(flow.procedure.doc);
  // A step on an external application is words too: there is no page of it to open.
  const ext = externalSystems(flow);
  return p.procedure.every((id) => { const st = steps.get(id); return !st || !(Object.hasOwn(KINDS[kindOf(st)].keys, 'system') && st.system) || ext.includes(st.system); });
}

// Fields used other than by a form: a timeline, a link, a fetch, an email, a note, a step's condition, or a check of
// the procedure the flow was made from. Not reported as unused, nor as gathered for nothing.
// The values a procedure reads for the caseworker's own judgement: the next step at the read's path, past visits and
// others, is a decision or a note they make from it ("Note the employment status", then "Is the client working?").
// No form uses them, and a flow can't work the decision out: its not-used warning says they may be read to decide from.
function readToDecide(flow) {
  const keys = new Set();
  if (!isObj(flow.procedure?.doc)) return keys;
  const flat = flattenSteps(flow.procedure.doc);
  flat.forEach(({ step, path }, i) => {
    if (kindOf(step) !== 'read' || !Array.isArray(step.reads)) return;
    const same = (x) => JSON.stringify(x.path) === JSON.stringify(path);
    const next = flat.slice(i + 1).find((x) => same(x) && !['visit', 'other'].includes(kindOf(x.step)));
    if (next && ['decide', 'note'].includes(kindOf(next.step))) for (const v of step.reads) if (typeof v === 'string') keys.add(v);
  });
  return keys;
}

function usedElsewhere(flow) {
  const keys = new Set();
  for (const p of flow.pages) for (const k of conditionFields(p.step?.when)) if (k !== 'ref') keys.add(k);
  // A value another is worked out from (an age from the date of birth, a decision from the arrears).
  for (const f of Object.values(flow.fields)) for (const k of deriveSources(f?.derive)) keys.add(k);
  if (isObj(flow.procedure?.doc)) for (const { step } of flattenSteps(flow.procedure.doc)) if (isObj(step.check) && typeof step.check.value === 'string') keys.add(step.check.value);
  for (const t of flow.timelines || []) for (const s of t.series) if (s.source.type === 'fields') ['start', 'end', 'at'].forEach((k) => s.source[k] && keys.add(s.source[k]));
  for (const p of flow.pages) for (const l of p.step?.links || []) linkNames(linkUrl(flow, l)).forEach((v) => keys.add(v));
  // A value in another page's own address (a tenancy page keyed by the tenancy reference) opens that page for the case.
  for (const p of flow.pages) linkNames(p.draft?.profile?.urlPattern || '').forEach((v) => keys.add(v));
  for (const p of pagesOf(flow, 'fetch')) for (const u of [...requestsOf(p).map((r) => requestUrl(flow, r)), thenUrl(flow, p)]) linkNames(u).forEach((v) => keys.add(v));
  for (const p of pagesOf(flow, 'email')) for (const v of Object.values(p.email || {})) templateVars(v).forEach((k) => keys.add(k));
  for (const p of pagesOf(flow, 'document')) documentKeys(p.document, flow.fields).forEach((k) => keys.add(k));
  for (const p of pagesOf(flow, 'external')) externalKeys(p).forEach((k) => keys.add(k));
  for (const p of flow.pages) for (const n of notesOf(p)) noteVars(n).forEach((k) => keys.add(k));
  return keys;
}

// first: the id of the caseworker's first step (journeyOf()).
function stepIssues(flow, p, out, first) {
  const list = conditionsOf(p.step?.when);
  const bad = [];
  list.forEach((w, i) => {
    // The fix takes off this condition only: the others stay.
    const fix = { pageId: p.id, fix: 'remove-when', when: i };
    const def = w.field !== 'ref' && Object.hasOwn(flow.fields, w.field) ? flow.fields[w.field] : null;
    const name = w.field === 'ref' ? 'the case reference' : def?.label;
    const needed = w.is === 'equals' ? `the case’s ${name || w.field} is ${w.value}` : `the case ${w.is === 'missing' ? 'lacks' : 'has'} ${name || w.field}`;
    const options = def?.options;
    if (!name) bad.push(issue('error', 'when-bad', `${p.name}: it is needed only when ${needed}, which isn’t a field of this flow`, fix));
    else if (w.is === 'equals' && !options?.length) bad.push(issue('error', 'when-bad', `${p.name}: it is needed only when ${needed}, but ${name} has no options to choose from`, fix));
    else if (w.is === 'equals' && !options.includes(w.value)) bad.push(issue('error', 'when-bad', `${p.name}: it is needed only when ${needed}, which isn’t one of its options (${options.join(', ')})`, fix));
  });
  out.push(...bad);
  if (list.length && !bad.length) {
    const fix = { pageId: p.id, fix: 'remove-when' };
    if (first === p.id) out.push(issue('error', 'when-bad', `${p.name}: the first step can’t depend on the case: nothing has been looked at yet`, fix));
    else if (choosesFrom(flow, p)) out.push(issue('error', 'when-bad', `${p.name}: the step that chooses the case is always needed`, fix));
  }
  for (const l of p.step?.links || []) {
    const url = linkUrl(flow, l);
    const name = l.label || (l.to ? `Open ${pageOf(flow, l.to)?.name || 'the page'}` : 'a link');
    if (!url) { out.push(issue('error', 'link-empty', `${p.name}: the link “${name}” has no address`, { pageId: p.id, linkId: l.id })); continue; }
    for (const e of templateErrors(url, flow.fields, patternsOf(flow))) out.push(issue('error', 'link-bad', `${p.name}: the link “${name}” ${e}`, { pageId: p.id, linkId: l.id }));
  }
}

// A form or an email that uses a value only a later page gathers (a written procedure that emails the arrears before
// the step that reads them): when a case gets there, the value isn't in it yet. A page gathers a value its template
// reads, its field is bound to, or its procedure steps read; one it fills or names in its email is one it uses. A
// page that fetches pages may gather anything, so nothing after one is said to be early.
function gatheredLater(flow, out) {
  const doc = isObj(flow.procedure?.doc) ? flow.procedure.doc : null;
  const steps = new Map(doc ? flattenSteps(doc).map(({ step }) => [step.id, step]) : []);
  const ofSteps = (p, k) => (p.procedure || []).flatMap((id) => { const s = steps.get(id); return s && kindOf(s) === k && Array.isArray(s[`${k}s`]) ? s[`${k}s`] : []; });
  // Fields bound to each page, and each page's set, worked out once: a flow near the limits has 300 pages and 500 fields.
  const boundTo = new Map();
  for (const [k, f] of Object.entries(flow.fields)) if (isObj(f.bound)) boundTo.set(f.bound.page, [...(boundTo.get(f.bound.page) || []), k]);
  const gathered = new Map();
  const gathers = (p) => {
    if (!gathered.has(p)) gathered.set(p, new Set(p.role === 'input' ? [...keysOf(p), ...ofSteps(p, 'read'), ...(boundTo.get(p.id) || [])] : scanKeys(p)));
    return gathered.get(p);
  };
  const uses = (p) => (p.role === 'output' ? [...keysOf(p), ...(p.required || []), ...ofSteps(p, 'fill')]
    : p.role === 'external' ? externalKeys(p)
    : p.role === 'email' ? Object.keys(EMAIL_PARTS).flatMap((k) => templateVars(p.email?.[k])) : []);
  const order = journeyOf(flow);
  // Whether two pages are on one route a case can take: from the procedure's routes; on a flow with none, pages
  // with no condition are, and one with a condition may not be (null: can't tell).
  const routes = flowRoutes(flow, () => true);
  const conditioned = (p) => conditionsOf(p.step?.when).length > 0;
  // In a graph (its pages each an entry of their own), two pages are on one way when a case can go from one to the other.
  const reach = routes?.some((r) => r.page) || (!routes && isGraphFlow(flow)) ? reachOf(flow) : null;
  const together = (a, b) => (reach ? !!(reach.get(a.id)?.has(b.id) || reach.get(b.id)?.has(a.id)) : routes ? routes.some((r) => r.pages.includes(a.id) && r.pages.includes(b.id)) : !conditioned(a) && !conditioned(b) ? true : null);
  const before = new Set(); // what the pages before this one gather
  let fetched = false; // a page before this one fetches pages
  order.forEach((p, i) => {
    if (i) { for (const k of gathers(order[i - 1])) before.add(k); fetched ||= order[i - 1].role === 'fetch'; }
    if (fetched) return;
    const early = [...new Set(uses(p))].filter((k) => Object.hasOwn(flow.fields, k) && !flow.fields[k].manual && !before.has(k));
    // The later page that gathers each: one on this page's route first.
    const later = early.map((k) => {
      const at = order.slice(i + 1).filter((q) => gathers(q).has(k));
      return [k, at.find((q) => together(p, q) === true) || at.find((q) => together(p, q) === null) || at[0]];
    }).filter(([, q]) => q);
    if (!later.length) return;
    // Said per value: where each is gathered, and whether that page is on this page's route.
    const groups = new Map();
    for (const [k, q] of later) {
      const same = together(p, q);
      const g = groups.get(same) || { labels: [], pages: [] };
      g.labels.push(flow.fields[k].label || k);
      if (!g.pages.includes(q.name)) g.pages.push(q.name);
      groups.set(same, g);
    }
    const said = [true, null, false].filter((x) => groups.has(x)).map((same) => {
      const { labels, pages } = groups.get(same);
      const them = labels.length === 1 ? 'it' : 'them';
      return same === true ? `${labels.join(', ')}, which only a later page gathers (${pages.join(', ')}): move it after ${pages.length === 1 ? 'that page' : 'those pages'}`
        : same === false ? `${labels.join(', ')}, which only a page on another route gathers (${pages.join(', ')}): a case on this page’s route doesn’t have ${them}`
          : `${labels.join(', ')}, which only a later page gathers (${pages.join(', ')}), maybe on another route: a case may not have ${them} here`;
    });
    out.push(issue('warn', 'gathered-later', `${p.name} uses ${said.join('; and ')}`, { pageId: p.id, keys: later.map(([k]) => k) }));
  });
}

function timelineIssues(flow, out) {
  for (const t of flow.timelines || []) {
    if (!t.series.length) { out.push(issue('warn', 'tl-empty', `The timeline ${t.name} has no series yet`, { timelineId: t.id })); continue; }
    for (const s of t.series) {
      const what = `${t.name}: ${s.label}`;
      const src = s.source;
      if (src.type === 'page') {
        const page = pageOf(flow, src.pageId);
        if (!page || page.role !== 'input') { out.push(issue('error', 'tl-page', `${what} needs a page to clip to read its dates from`, { timelineId: t.id })); continue; }
        if (!seriesComplete(s)) out.push(issue('error', 'tl-incomplete', `${what} needs ${!src.rows ? 'the rows to read' : s.kind === 'bar' ? 'a start date' : 'a date'} on ${page.name}`, { timelineId: t.id }));
        else if (!page.draft) out.push(issue('error', 'tl-page', `${what}: ${page.name} isn’t made yet`, { timelineId: t.id, pageId: page.id }));
      } else {
        const keys = s.kind === 'bar' ? [src.start, src.end].filter(Boolean) : [src.at].filter(Boolean);
        if (!keys.length) out.push(issue('error', 'tl-incomplete', `${what} needs ${s.kind === 'bar' ? 'a start date field' : 'a date field'}`, { timelineId: t.id }));
        for (const k of keys) if (flow.fields[k]?.type !== 'date') out.push(issue('error', 'tl-field', `${what}: ${flow.fields[k]?.label || k} isn’t a date field`, { timelineId: t.id, key: k }));
      }
    }
  }
}

// ------------------------------------------------------------------ compiling and export

const uniq = (base, used) => { let id = base; for (let n = 2; used.has(id); n++) id = `${base}-${n}`; used.add(id); return id; };

/** The library files the flow becomes: fields.json, a form and a fill profile per output, a profile per input. */
export function compileFlow(flow, { identifierTypes = null } = {}) {
  const files = {};
  const section = String(flow.name || 'Flow').slice(0, 60);
  const fields = Object.fromEntries(Object.entries(flow.fields).map(([k, f]) => [k, { section, ...libraryDef(f) }]));
  files['fields.json'] = { schema: 'powerloader-fields/1', fields, ...(identifierTypes ? { identifierTypes } : {}) };
  const formIds = new Set();
  const pageIds = new Set();
  const compiled = {}; // flow page id → { formId } | { profileId }
  for (const p of flow.pages) {
    // A form in an external application: fields only, no address and no fill profile. The case reference isn't a
    // field of the library's, so it is the step's only (its fields, below), never the form's.
    if (p.role === 'external') {
      const keys = externalKeys(p).filter((k) => Object.hasOwn(flow.fields, k));
      if (!keys.length) continue;
      const id = uniq(p.formId || slug(p.name), formIds);
      const meta = p.form || {};
      const version = /^v\d+$/.test(meta.version || '') ? meta.version : 'v1';
      const rules = (meta.rules || []).filter((r) => keys.includes(r?.field) && !ruleErrors(r, flow.fields).length).map(({ procedure, ...r }) => r); // eslint-disable-line no-unused-vars
      const { fields: _, ...ext } = externalSpec(p); // eslint-disable-line no-unused-vars
      files[`forms/${id}.json`] = {
        schema: 'powerloader-form/1', id, name: p.name, ...(meta.short ? { short: meta.short } : {}), category: meta.category || section, version,
        fields: keys.map((key) => ({ key, ...((p.required || []).includes(key) ? { required: true } : {}) })),
        ...(rules.length ? { rules } : {}), external: { system: '', ...ext },
      };
      compiled[p.id] = { formId: id };
      continue;
    }
    if (!p.draft || !['input', 'output'].includes(p.role)) continue;
    if (p.role === 'output') {
      // A form that came from a library keeps its id, version, rules and confirmation page.
      const id = uniq(p.formId || slug(p.name), formIds);
      const keys = keysOf(p);
      const body = exportBody(p.draft, patternsOf(flow));
      const meta = p.form || {};
      const version = /^v\d+$/.test(meta.version || '') ? meta.version : 'v1';
      // Rules on this form's fields, as the library's validateForm() accepts them: a date before or after a field
      // or today, an amount below or above a number, a value equal to one.
      const rules = (meta.rules || []).filter((r) => keys.includes(r?.field) && !ruleErrors(r, flow.fields).length).map(({ procedure, ...r }) => r); // eslint-disable-line no-unused-vars
      files[`forms/${id}.json`] = {
        schema: 'powerloader-form/1', id, name: p.name, ...(meta.short ? { short: meta.short } : {}), category: meta.category || section, version, ...(p.url ? { url: p.url } : {}), fill: `fill/${id}`,
        fields: keys.map((key) => ({ key, ...((p.required || []).includes(key) ? { required: true } : {}) })),
        ...(rules.length ? { rules } : {}), ...(meta.confirmation ? { confirmation: meta.confirmation } : {}), ...(meta.sideEffects?.length ? { sideEffects: meta.sideEffects } : {}),
      };
      files[`profiles/fill/${id}.json`] = { ...body, id: `fill/${id}`, name: p.name, version: body.version || 'v1', form: { id, version } };
      compiled[p.id] = { formId: id };
    } else {
      const body = exportBody(p.draft, patternsOf(flow));
      const host = String(body.id || 'page').split('/')[0];
      const id = uniq(p.profileId || `${host}/${slug(p.name)}`, pageIds);
      // Timeline series read on this page are lists in its profile, so a clip carries their rows.
      files[`profiles/pages/${id}.json`] = { ...body, id, name: p.name, version: body.version || 'v1', fields: { ...body.fields, ...seriesFields(flow, p.id, body.schema) } };
      compiled[p.id] = { profileId: id };
    }
  }
  files['steps.json'] = compileSteps(flow, compiled);
  // The flow's patterns go with its steps (a link's re:name), and so the steps are version 3.
  if (hasPatterns(flow)) Object.assign(files['steps.json'], { schema: STEPS_SCHEMA_3, patterns: structuredClone(patternsOf(flow)) });
  // A document written in markdown is version 3 too.
  else if (hasWrittenDocument(flow)) files['steps.json'].schema = STEPS_SCHEMA_3;
  const timelines = compileTimelines(flow, compiled);
  if (timelines) files['timelines.json'] = timelines;
  return { files, hosts: flowHosts(flow) };
}

// steps.json: every flow has steps, one for each page in the caseworker's order, with empty text where the
// author wrote none. A case's steps are always its flow's.
function compileSteps(flow, compiled) {
  const steps = [];
  // Pages on a route no case has taken yet run by hand: marked notVisited, a page to clip or fill not made yet
  // as words to go through, with the values it would clip for the caseworker to type (`types`). A version
  // before 1.6 doesn't know the mark and shows such a step as a page to go through.
  const todo = unvisited(flow, routesOfFlow(flow));
  const reads = isObj(flow.procedure?.doc) ? new Map(flattenSteps(flow.procedure.doc).map(({ step }) => [step.id, Array.isArray(step.reads) ? step.reads : []])) : new Map();
  // Where the page's procedure steps are written, for the caseworker to refer back to. Versions before 1.6 ignore it.
  const sourcesOf = (p) => pageSources(flow, p).map(({ text, url }) => ({ text, url }));
  const cuts = cutsOf(flow);
  for (const p of journeyOf(flow)) {
    const byHand = todo.has(p.id) && !isBackPage(p) && !isWaitPage(p);
    if (['input', 'output'].includes(p.role) && !compiled[p.id] && !byHand) continue;
    const types = byHand && p.role === 'input' ? [...new Set((p.procedure || []).flatMap((id) => reads.get(id) || []))].filter((k) => Object.hasOwn(flow.fields, k)) : [];
    const links = (p.step?.links || []).map((l) => ({ label: l.label.trim() || `Open ${pageOf(flow, l.to)?.name || 'the page'}`, url: linkUrl(flow, l), ...(l.to ? { to: l.to } : {}) })).filter((l) => l.url);
    steps.push({
      id: p.id, name: stepName(flow, p), role: byHand && !compiled[p.id] ? 'guide' : p.role, text: p.step?.text || '', links, ...compiled[p.id],
      ...(byHand ? { notVisited: true, ...(types.length ? { types } : {}) } : {}),
      ...((p.role === 'guide' || p.role === 'fetch') && p.url ? { url: p.url, match: [p.match || `${p.url}*`] } : {}),
      ...(choosesFrom(flow, p) ? { choose: { label: p.choose.label || CHOOSE_LABEL, next: p.choose.next, url: pageAddress(choosesFrom(flow, p)) } } : {}),
      ...(backTarget(flow, p) ? { back: { to: p.back.to } } : {}),
      // A graph: where the case goes on to (docs/plans/graph-procedures.md), steps.json version 2.
      ...(isObj(p.go) && typeof p.go.field === 'string' && isObj(p.go.to) && !isObj(p.back) ? { go: { field: p.go.field, to: { ...p.go.to } } } : {}),
      ...(typeof p.next === 'string' && p.next ? { next: p.next } : p.end === true ? { end: true } : {}),
      ...(setsOfPage(p).length ? { sets: structuredClone(setsOfPage(p)) } : {}),
      // Stop here for now: the case's way ends at this step (steps.json version 2).
      ...(cuts.has(p.id) ? { cut: true } : {}),
      ...(isWaitPage(p) ? { wait: { days: cleanDays(p.wait.days) } } : {}),
      ...(p.role === 'fetch' ? { fetch: fetchSpec(flow, p, compiled) } : {}),
      ...(p.role === 'email' ? { email: emailSpec(p) } : {}), ...(p.role === 'scan' ? { scan: scanSpec(p) } : {}),
      ...(p.role === 'document' ? { document: documentSpec(p) } : {}),
      ...(p.role === 'external' ? { external: externalSpec(p) } : {}),
      ...(notesOf(p).length ? { annotations: structuredClone(notesOf(p)) } : {}),
      ...(sourcesOf(p).length ? { sources: sourcesOf(p) } : {}),
      ...(p.role === 'input' && p.autoClipDelay ? { autoClipDelay: p.autoClipDelay } : {}),
      ...(conditionsOf(p.step?.when).length && !whenErrors(p.step.when, flow.fields).length ? { when: structuredClone(p.step.when) } : {}),
    });
  }
  // A back step's target that isn't a step of its own (a page not made, left out) is the next step that is.
  const order = journeyOf(flow).map((p) => p.id);
  for (const st of steps) {
    if (!st.back) continue;
    const here = steps.indexOf(st);
    const to = steps.find((x, i) => i < here && order.indexOf(x.id) >= order.indexOf(st.back.to));
    if (to) st.back = { to: to.id };
    else delete st.back;
  }
  // A step a graph goes on to that isn't a step of its own is the next step after it that is; with none, the case ends.
  const graph = steps.some((st) => st.go || st.next || st.end || st.cut || st.sets);
  if (graph) {
    const onward = (here, id) => steps.find((x, i) => i > here && order.indexOf(x.id) >= order.indexOf(id))?.id || '';
    steps.forEach((st, here) => {
      if (st.go) {
        st.go.to = Object.fromEntries(Object.entries(st.go.to).map(([k, id]) => [k, id ? onward(here, id) : '']).filter(([, id]) => id));
        if (!Object.keys(st.go.to).length) delete st.go;
      }
      if (st.next) { const to = onward(here, st.next); if (to) st.next = to; else { delete st.next; st.end = true; } }
    });
  }
  return { schema: graph ? STEPS_SCHEMA_2 : STEPS_SCHEMA, steps };
}

// A fetch step as steps.json has it: requests whose page is made, read by that page's profile, GET only.
function fetchSpec(flow, p, compiled) {
  const requests = requestsOf(p).filter((r) => compiled[r.pageId]?.profileId && (!isListRequest(r) || compiled[r.each.pageId]?.profileId)).map((r) => (isListRequest(r)
    ? { id: r.id, name: String(r.name || pageOf(flow, r.pageId)?.name || 'Pages').slice(0, 80), each: { profileId: compiled[r.each.pageId].profileId, list: r.each.list, max: r.each.max }, method: 'GET', profileId: compiled[r.pageId].profileId, required: false }
    : { id: r.id, name: String(r.name || pageOf(flow, r.pageId)?.name || 'Page').slice(0, 80), url: requestUrl(flow, r), method: 'GET', profileId: compiled[r.pageId].profileId, required: r.required !== false }));
  const then = thenUrl(flow, p);
  return { requests, ...(then ? { then: { url: then, ...(p.fetch?.then?.to ? { to: p.fetch.then.to } : {}), open: 'ask' } } : {}), ...(p.fetch?.show ? { show: cleanShow(p.fetch.show) } : {}) };
}

// An email step as steps.json has it: only the parts that are set.
const emailSpec = (p) => Object.fromEntries(Object.keys(EMAIL_PARTS).map((k) => [k, String(p.email?.[k] || '')]).filter(([k, v]) => v || k === 'to'));
// A document step as steps.json has it: its template, or its words when it has no template, and its file name when
// it has one.
const documentSpec = (p) => ({
  ...(isWritten(p.document) ? { markdown: documentWords(p.document) } : { template: cleanTemplate(p.document?.template) }),
  ...(String(p.document?.filename || '').trim() ? { filename: p.document.filename.trim() } : {}),
});
/**
 * An external step as steps.json has it: { system?, fields, copy? }, system left out when empty and copy when it is
 * the default (tab-separated, no header). whole: every part, for the flow's own checks.
 */
function externalSpec(p, whole = false) {
  const x = isObj(p.external) ? p.external : {};
  const system = typeof x.system === 'string' ? x.system.trim() : '';
  const copy = isObj(x.copy) && isCopyFormat(x.copy.format) ? { format: x.copy.format, ...(x.copy.header === true ? { header: true } : {}) } : null;
  const plain = !copy || (copy.format === DEFAULT_COPY.format && !copy.header);
  return { ...(system || whole ? { system } : {}), fields: [...externalKeys(p)], ...(copy && (!plain || whole) ? { copy } : {}) };
}
// A scan step as steps.json has it: { fields: { key: { anchor?, pattern? } } }.
const scanSpec = (p) => ({
  fields: Object.fromEntries(readsOf(p).map((r) => [r.key, { ...(r.anchor?.trim() ? { anchor: r.anchor.trim() } : {}), ...(r.pattern?.trim() ? { pattern: r.pattern.trim() } : {}) }])),
});

function compileTimelines(flow, compiled) {
  const timelines = (flow.timelines || []).map((t) => ({
    id: t.id, name: t.name,
    series: t.series.filter(seriesComplete).filter((s) => s.source.type !== 'page' || compiled[s.source.pageId]?.profileId).map((s) => ({
      id: s.id, label: s.label, kind: s.kind, colour: s.colour, ...(s.kind === 'point' ? { shape: s.shape } : { gaps: s.gaps !== false }),
      source: s.source.type === 'page' ? { profile: compiled[s.source.pageId].profileId, group: seriesKey(s) }
        : s.kind === 'bar' ? { start: s.source.start, ...(s.source.end ? { end: s.source.end } : {}) } : { at: s.source.at },
    })),
  })).filter((t) => t.series.length);
  return timelines.length ? { schema: TIMELINES_SCHEMA, timelines } : null;
}

export const flowFileName = (flow) => `${slug(flow.name || 'flow')}.flow.json`;

// At most MAX_REQUESTS fixed requests and one list of links, in their order.
const capRequests = (list) => { let fixed = 0; let lists = 0; return list.filter((r) => (isObj(r.each) ? ++lists <= 1 : ++fixed <= MAX_REQUESTS)); };

// Where a page came from in a library: the form's id and details, the page profile's id. Kept through export.
function pageExtras(p) {
  const out = {};
  if ((p.role === 'guide' || p.role === 'fetch') && typeof p.match === 'string') out.match = p.match.slice(0, 500);
  // A visit whose address is only its system's start (lib/procedures.js useSystemAddress()): not grounded yet.
  if (p.role === 'guide' && typeof p.fromSystem === 'string' && p.fromSystem && p.fromSystem === p.url) out.fromSystem = p.fromSystem.slice(0, 2000);
  if (p.role === 'input' && typeof p.parent === 'string' && p.parent) out.parent = p.parent.slice(0, 40);
  if (p.role === 'guide' && isObj(p.back)) {
    // A plain step's Go back (version 3) has no answer.
    const from = isObj(p.back.procedure) && typeof p.back.procedure.step === 'string' && ['string', 'undefined'].includes(typeof p.back.procedure.answer) ? { procedure: { step: p.back.procedure.step.slice(0, 40), ...(typeof p.back.procedure.answer === 'string' ? { answer: p.back.procedure.answer.slice(0, 80) } : {}) } } : {};
    out.back = { to: typeof p.back.to === 'string' ? p.back.to.slice(0, 40) : '', ...from };
  }
  if (p.role === 'guide' && isObj(p.wait) && !isObj(p.back)) out.wait = { days: cleanDays(p.wait.days) };
  // A graph: where the page goes on to (docs/plans/graph-procedures.md). A back step's next is where it carries on.
  if (isObj(p.go) && typeof p.go.field === 'string' && isObj(p.go.to) && !isObj(p.back)) {
    out.go = { field: p.go.field.slice(0, 80), to: Object.fromEntries(Object.entries(p.go.to).slice(0, PROCEDURE_LIMITS.answers[1]).map(([k, v]) => [String(k).slice(0, 120), typeof v === 'string' ? v.slice(0, 40) : ''])) };
  }
  if (typeof p.next === 'string') out.next = p.next.slice(0, 40);
  if (p.end === true && typeof p.next !== 'string') out.end = true;
  if (setsOfPage(p).length) out.sets = setsOfPage(p).slice(0, 100).map((x) => ({ field: x.field.slice(0, 80), to: x.to.slice(0, 500), ...(x.on ? { on: { field: x.on.field.slice(0, 80), answer: x.on.answer.slice(0, 120) } } : {}) }));
  if (p.role === 'guide' && isObj(p.choose) && typeof p.choose.next === 'string' && p.choose.next) out.choose = { label: String(p.choose.label || CHOOSE_LABEL).slice(0, 80), next: p.choose.next.slice(0, 40) };
  if (p.role === 'fetch') {
    const f = isObj(p.fetch) ? p.fetch : {};
    const t = isObj(f.then) ? f.then : {};
    out.fetch = {
      requests: capRequests((Array.isArray(f.requests) ? f.requests : []).filter(isObj)).map((r) => ({
        id: typeof r.id === 'string' && r.id ? r.id.slice(0, 40) : rid('r'), name: String(r.name || '').slice(0, 80), pageId: String(r.pageId || '').slice(0, 40), url: String(r.url || '').slice(0, 2000),
        ...(isObj(r.each) ? { required: false, each: { pageId: String(r.each.pageId || '').slice(0, 40), list: String(r.each.list || '').slice(0, 40), max: Math.min(Math.max(1, Number.parseInt(r.each.max, 10) || MAX_LIST), MAX_LIST) } } : { required: r.required !== false }),
      })),
      then: { to: String(t.to || '').slice(0, 40), url: String(t.url || '').slice(0, 2000), open: 'ask' },
      ...(isObj(f.show) ? { show: cleanShow(f.show) } : {}),
    };
  }
  if (notable(p) && Array.isArray(p.annotations) && p.annotations.length) out.annotations = cleanNotes(p.annotations);
  if (p.role === 'input' && CLIP_DELAYS.includes(p.autoClipDelay) && p.autoClipDelay) out.autoClipDelay = p.autoClipDelay;
  if (p.role === 'email') {
    const e = isObj(p.email) ? p.email : {};
    out.email = Object.fromEntries(Object.entries(EMAIL_PARTS).map(([k, max]) => [k, typeof e[k] === 'string' ? e[k].slice(0, max) : '']));
    // The parts set from the person's answer to the assistant, or written by it, for them to check.
    const by = isObj(p.emailBy) ? Object.keys(p.emailBy).filter((k) => Object.hasOwn(EMAIL_PARTS, k) && p.emailBy[k] === 'ai') : [];
    if (by.length) out.emailBy = Object.fromEntries(by.map((k) => [k, 'ai']));
  }
  if (p.role === 'document') {
    const d = isObj(p.document) ? p.document : {};
    out.document = {
      template: cleanTemplate(d.template), ...(typeof d.markdown === 'string' && d.markdown ? { markdown: d.markdown.slice(0, MARKDOWN_MAX) } : {}),
      filename: typeof d.filename === 'string' ? d.filename.slice(0, FILENAME_MAX) : '',
    };
    // Words the assistant wrote, for the person to check.
    if (p.documentBy === 'ai') out.documentBy = 'ai';
  }
  if (p.role === 'external') out.external = cleanExternal(p.external);
  if (typeof p.fromExternal === 'string' && ROLES[p.fromExternal]) out.fromExternal = p.fromExternal;
  if (p.role === 'scan') {
    const reads = Array.isArray(p.scan?.reads) ? p.scan.reads : [];
    out.scan = { reads: reads.filter((r) => isObj(r) && typeof r.key === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(r.key)).slice(0, 40).map((r) => ({ key: r.key, anchor: String(r.anchor || '').slice(0, 80), pattern: String(r.pattern || '').slice(0, 200) })) };
  }
  if (isObj(p.step)) {
    const when = cleanWhen(p.step.when);
    out.step = {
      ...(when ? { when } : {}),
      // Who chose when the step is needed: the assistant (a proposal, for the person to review, only with
      // a condition), or the person (always needed included), which the assistant never replaces.
      ...(when && p.step.whenBy === 'ai' ? { whenBy: 'ai' } : p.step.whenBy === 'person' ? { whenBy: 'person' } : {}),
      text: typeof p.step.text === 'string' ? p.step.text.slice(0, 5000) : '',
      links: (Array.isArray(p.step.links) ? p.step.links : []).filter(isObj).slice(0, 12).map((l) => ({
        id: typeof l.id === 'string' ? l.id.slice(0, 40) : rid('l'), label: String(l.label || '').slice(0, 80), url: String(l.url || '').slice(0, 2000), to: String(l.to || ''),
      })),
    };
  }
  // Where a page drafted from a procedure came from: its steps' ids, and whether the person has changed it.
  if (Array.isArray(p.procedure)) out.procedure = [...new Set(p.procedure.filter((x) => typeof x === 'string' && PROCEDURE_ID.test(x)))].slice(0, PROCEDURE_LIMITS.graphSteps);
  if (p.drafted === true) out.drafted = true;
  if (typeof p.formId === 'string' && /^[A-Za-z0-9][\w-]*$/.test(p.formId)) out.formId = p.formId;
  if (typeof p.profileId === 'string' && /^[\w.-]+(\/[\w.-]+)*$/.test(p.profileId)) out.profileId = p.profileId;
  if (isObj(p.form)) {
    const f = p.form;
    out.form = {
      ...(typeof f.version === 'string' ? { version: f.version } : {}), ...(typeof f.short === 'string' ? { short: f.short.slice(0, 20) } : {}),
      ...(typeof f.category === 'string' ? { category: f.category.slice(0, 60) } : {}), ...(Array.isArray(f.rules) ? { rules: structuredClone(f.rules).filter(isObj) } : {}),
      ...(isObj(f.confirmation) ? { confirmation: structuredClone(f.confirmation) } : {}),
      ...(Array.isArray(f.sideEffects) ? { sideEffects: f.sideEffects.filter((x) => typeof x === 'string') } : {}),
    };
  }
  return out;
}

const KEYLIKE = /^[A-Za-z][A-Za-z0-9_]*$/;
// An external step as a flow file has it: the application's name cut to SYSTEM_MAX, values once each, at most
// EXTERNAL_MAX, an unknown format tab-separated. (Its values are cut to the flow's fields on import.)
function cleanExternal(x) {
  const e = isObj(x) ? x : {};
  const c = isObj(e.copy) ? e.copy : {};
  return {
    system: typeof e.system === 'string' ? e.system.trim().slice(0, SYSTEM_MAX) : '',
    fields: [...new Set((Array.isArray(e.fields) ? e.fields : []).filter((k) => typeof k === 'string' && KEYLIKE.test(k)))].slice(0, EXTERNAL_MAX),
    copy: { format: isCopyFormat(c.format) ? c.format : DEFAULT_COPY.format, header: c.header === true },
  };
}

/**
 * The procedure a flow was made from, as a flow file carries it: { id, version, name, from, notNeeded }, without
 * the copy of the procedure itself (doc), which the flow keeps on this computer. from: 'library', 'file', or
 * 'described' (written by the ✦ request from the person's description). null when it isn't one.
 */
export function procedureLink(b) {
  if (!isObj(b) || typeof b.id !== 'string' || !PROCEDURE_ID.test(b.id)) return null;
  return {
    id: b.id, version: typeof b.version === 'string' ? b.version.slice(0, 200) : '', name: typeof b.name === 'string' ? b.name.slice(0, PROCEDURE_LIMITS.name) : '', from: ['file', 'described'].includes(b.from) ? b.from : 'library',
    notNeeded: (Array.isArray(b.notNeeded) ? [...new Set(b.notNeeded.filter((x) => typeof x === 'string' && PROCEDURE_ID.test(x)))] : []).slice(0, PROCEDURE_LIMITS.graphSteps),
    // The date each route was first grounded: a route key and a date, nothing about the case.
    ...(Array.isArray(b.grounded) && b.grounded.length ? { grounded: b.grounded.filter((g) => isObj(g) && typeof g.route === 'string' && g.route.length <= 2000 && /^\d{4}-\d{2}-\d{2}$/.test(String(g.on))).slice(0, 500).map((g) => ({ route: g.route, on: g.on })) } : {}),
    // Where the flow stops for now, and since when: a page id and a date.
    ...(Array.isArray(b.cuts) && b.cuts.length ? { cuts: b.cuts.filter((g) => isObj(g) && typeof g.page === 'string' && g.page.length <= 80 && /^\d{4}-\d{2}-\d{2}$/.test(String(g.on))).slice(0, PROCEDURE_LIMITS.graphSteps).map((g) => ({ page: g.page, on: g.on })) } : {}),
    // A graph's: the date each page was first grounded, by its id (lib/procedures.js flowRoutes()).
    ...(Array.isArray(b.groundedPages) && b.groundedPages.length ? { groundedPages: b.groundedPages.filter((g) => isObj(g) && typeof g.page === 'string' && g.page.length <= 80 && /^\d{4}-\d{2}-\d{2}$/.test(String(g.on))).slice(0, PROCEDURE_LIMITS.graphSteps).map((g) => ({ page: g.page, on: g.on })) } : {}),
  };
}

/** The export file, without its hash (see contentHash in lib/hash.js). */
export function exportFlow(flow, issues = validateFlow(flow)) {
  const { files, hosts } = compileFlow(flow);
  return {
    schema: flowSchemaFor(flow), id: flow.id, name: flow.name, guidance: flow.guidance || '', hosts, ...(flow.procedure ? { procedure: procedureLink(flow.procedure) } : {}),
    ...(hasPatterns(flow) ? { patterns: structuredClone(patternsOf(flow)) } : {}),
    ...(externalSystems(flow).length ? { external: externalSystems(flow) } : {}),
    fields: structuredClone(flow.fields), journey: journeyOf(flow).map((p) => p.id), timelines: structuredClone(flow.timelines || []),
    pages: flow.pages.map((p) => ({ id: p.id, role: p.role, name: p.name, url: p.url || '', required: [...(p.required || [])], ...pageExtras(p), ...(p.draft ? { kind: p.draft.kind, profile: settleSchema(structuredClone(p.draft.profile)), picks: structuredClone(picksOf(p.draft)) } : {}) })),
    problems: issues.filter((i) => i.level === 'error').map((i) => i.text),
    files,
  };
}

export const exportBlocked = (issues) => issues.find((i) => i.code === 'leaks') || null;

/**
 * Open an exported flow file. Its pages come back untested: tests are made on this computer. keepIds keeps
 * the file's page ids (a library's flow, and a copy of one): a case's steps are its flow's page ids, so a
 * case started from the library's flow and the copy made to change it name their steps the same way.
 */
const PAGE_ID = /^p-[\w-]{1,40}$/;
export function importFlow(doc, { keepIds = false } = {}) {
  // A template, steps or a flow in a version this one can't read would be read wrong: refused, not guessed at.
  const newer = unreadableSchemas(doc);
  if (!isObj(doc) || !(FLOW_SCHEMAS.includes(doc.schema) || newer.includes(doc.schema))) throw new Error('This isn’t a Power Loader flow file');
  if (newer.length) throw new Error(`This flow needs a newer Power Loader. ${newerMessage(newer)}`);
  if (!isObj(doc.fields) || validateFieldDefs(doc.fields).length) throw new Error('The flow’s fields aren’t valid');
  if (!Array.isArray(doc.pages) || !doc.pages.length) throw new Error('The flow has no pages');
  const flow = newFlow({ name: String(doc.name || 'Imported flow').slice(0, 80), guidance: String(doc.guidance || '').slice(0, 5000) });
  const link = procedureLink(doc.procedure);
  if (link) flow.procedure = link;
  flow.fields = Object.fromEntries(Object.entries(doc.fields).map(([k, f]) => [k, cleanDef(f)]));
  // Named patterns: kept as they are written (cleaned), checked by the flow's checks like any other part.
  if (isObj(doc.patterns)) {
    if (doc.schema !== FLOW_SCHEMA_4) throw new Error(`This flow file says ${doc.schema} but has patterns, which only ${FLOW_SCHEMA_4} holds: export it again from the Power Loader it was made in`);
    for (const [name, def] of Object.entries(doc.patterns).slice(0, PATTERNS_MAX)) if (PATTERN_NAME.test(name) && isObj(def)) setPattern(flow, name, def);
  }
  const ids = new Map();
  flow.pages = doc.pages.filter((p) => isObj(p) && ROLES[p.role]).map((p) => {
    const keep = keepIds && typeof p.id === 'string' && PAGE_ID.test(p.id) && ![...ids.values()].includes(p.id);
    const page = { id: keep ? p.id : rid('p'), role: p.role, name: String(p.name || ROLES[p.role]).slice(0, PAGE_NAME_MAX), url: typeof p.url === 'string' ? p.url : '', required: Array.isArray(p.required) ? p.required.filter((k) => flow.fields[k]) : [], draft: null, ...pageExtras(p) };
    if (typeof p.id === 'string') ids.set(p.id, page.id);
    if (isObj(p.profile) && ['input', 'output'].includes(p.role)) {
      const kind = p.role === 'output' ? 'fill' : 'extract';
      page.draft = {
        id: randomDraftId(), kind, base: null, from: 'you', created: now(), updated: now(), use: false, tested: null, second: null, exported: null, conflict: null,
        // Its own schema (one with none is /1): an old template still reads, and is converted when it is first edited.
        profile: settleSchema({ ...structuredClone(p.profile), schema: isV2(p.profile) ? p.profile.schema : SCHEMA_1, kind }),
      };
      if (Array.isArray(p.picks)) page.draft.picks = structuredClone(p.picks).filter(isObj);
    }
    return page;
  });
  for (const role of NEEDED) if (!pagesOf(flow, role).length && needed(flow, role)) flow.pages.push(newPage(role));
  // Page ids are new here: links, the order and timeline series follow them.
  const id = (old) => ids.get(old) || '';
  for (const p of flow.pages) for (const l of p.step?.links || []) l.to = id(l.to);
  // The dates a graph's pages were first grounded follow their pages; one for a page the file doesn't have goes.
  for (const k of ['groundedPages', 'cuts']) {
    if (!flow.procedure?.[k]) continue;
    flow.procedure[k] = flow.procedure[k].filter((g) => ids.has(g.page)).map((g) => ({ page: id(g.page), on: g.on }));
    if (!flow.procedure[k].length) delete flow.procedure[k];
  }
  // A choose step follows the page it reads the reference from, and is dropped if that page is missing.
  for (const p of flow.pages) if (p.choose) { p.choose.next = id(p.choose.next); if (!p.choose.next) delete p.choose; }
  // A back step follows the step it goes back to; one that is missing is left to choose (a problem).
  for (const p of flow.pages) if (isBackPage(p)) p.back.to = id(p.back.to);
  // A graph's jumps follow their pages; one whose page is missing is left to choose (a problem).
  for (const p of flow.pages) {
    if (typeof p.next === 'string') p.next = id(p.next);
    if (isObj(p.go)) for (const k of Object.keys(p.go.to)) p.go.to[k] = id(p.go.to[k]);
  }
  // A fetch step's requests follow their pages; a request whose page is missing is dropped, and a page whose
  // fetch step is missing is an ordinary page to clip.
  for (const p of flow.pages) if (p.parent) p.parent = id(p.parent);
  for (const p of pagesOf(flow, 'fetch')) {
    p.fetch.requests = p.fetch.requests.map((r) => ({ ...r, pageId: id(r.pageId), ...(r.each ? { each: { ...r.each, pageId: id(r.each.pageId) } } : {}) }))
      .filter((r) => pageOf(flow, r.pageId)?.role === 'input' && (!r.each || pageOf(flow, r.each.pageId)?.role === 'input'));
    for (const r of p.fetch.requests) for (const cid of [r.pageId, r.each?.pageId].filter(Boolean)) pageOf(flow, cid).parent = p.id;
    p.fetch.then.to = id(p.fetch.then.to);
  }
  for (const p of flow.pages) if (p.parent && pageOf(flow, p.parent)?.role !== 'fetch') delete p.parent;
  for (const p of flow.pages) if (p.parent && !requestsOf(pageOf(flow, p.parent)).some((r) => r.pageId === p.id || r.each?.pageId === p.id)) delete p.parent;
  // A scan step reads only fields this flow has, and the case reference; an external step takes only those.
  for (const p of pagesOf(flow, 'scan')) p.scan.reads = p.scan.reads.filter((r) => r.key === 'ref' || flow.fields[r.key]);
  for (const p of pagesOf(flow, 'external')) p.external.fields = p.external.fields.filter((k) => k === 'ref' || flow.fields[k]);
  // The systems that are external applications here: ids only, the procedure's own checked with the flow's checks.
  const ext = [...new Set((Array.isArray(doc.external) ? doc.external : []).filter((x) => typeof x === 'string' && PROCEDURE_ID.test(x)))].slice(0, PROCEDURE_LIMITS.systems);
  if (ext.length) flow.external = ext;
  flow.journey = (Array.isArray(doc.journey) ? doc.journey : []).map(id).filter(Boolean);
  flow.timelines = (Array.isArray(doc.timelines) ? doc.timelines : []).filter((t) => isObj(t) && Array.isArray(t.series)).slice(0, 20).map((t) => {
    const out = addTimeline(flow, String(t.name || ''));
    for (const s of t.series.filter(isObj).slice(0, 20)) {
      const src = isObj(s.source) ? s.source : {};
      const made = addSeries(flow, out.id, { label: String(s.label || ''), kind: s.kind, type: src.type === 'fields' ? 'fields' : 'page' });
      setSeries(flow, out.id, made.id, { colour: s.colour, shape: s.shape, gaps: typeof s.gaps === 'boolean' ? s.gaps : undefined, source: { ...Object.fromEntries(['rows', 'label', 'start', 'end', 'at'].map((k) => [k, typeof src[k] === 'string' ? src[k] : ''])), pageId: id(src.pageId) } });
    }
    return out;
  });
  // A file that says version 1 but uses what only version 2 holds (a worked-out value, a wait, a comparison, a link
  // filter) would be read differently by a version that reads only 1: refused, as a file in a newer version is.
  // Only what it holds: a version 1 file with no form or no page to clip (written before such a flow was version 2)
  // reads as it says.
  if (doc.schema === FLOW_SCHEMA && usesV2Content(flow)) throw new Error(`This flow file says ${FLOW_SCHEMA} but uses what only ${FLOW_SCHEMA_2} holds (a worked-out value, a list, a wait, a comparison or a link filter): export it again from the Power Loader it was made in`);
  // A graph (pages that say where the case goes on to) is only version 3: an older file is read as its version says.
  if (![FLOW_SCHEMA_3, FLOW_SCHEMA_4].includes(doc.schema) && usesV3(flow)) throw new Error(`This flow file says ${doc.schema} but has pages that say where the case goes on to or a stop, which only ${FLOW_SCHEMA_3} holds: export it again from the Power Loader it was made in`);
  // A document written in markdown is only version 4.
  if (doc.schema !== FLOW_SCHEMA_4 && hasWrittenDocument(flow)) throw new Error(`This flow file says ${doc.schema} but has a document written in its own words, which only ${FLOW_SCHEMA_4} holds: export it again from the Power Loader it was made in`);
  return flow;
}

// Has the flow changed since it was exported?
// The order and timelines count only once set, so a flow exported before they existed isn't "changed since".
export const flowSnapshot = (flow) => canonical({
  name: flow.name, guidance: flow.guidance, fields: flow.fields, pages: flow.pages.map((p) => ({ ...p, draft: p.draft?.profile || null })),
  ...(externalSystems(flow).length ? { external: externalSystems(flow) } : {}),
  ...(flow.journey?.length ? { journey: flow.journey } : {}), ...(flow.timelines?.length ? { timelines: flow.timelines } : {}),
  ...(flow.procedure ? { procedure: procedureLink(flow.procedure) } : {}),
});
export const exportedNow = (flow) => !!(flow.exported && flow.exported.snapshot === flowSnapshot(flow));

// ------------------------------------------------------------------ from a library

// A draft of a published profile, counted as tested until it is edited: the library's maintainers tested it.
function publishedDraft(profile, commit, kind) {
  const { path, draft, ...body } = structuredClone(profile); // eslint-disable-line no-unused-vars
  return {
    id: randomDraftId(), kind, base: { id: body.id, version: body.version, commit }, from: 'library', created: now(), updated: now(),
    use: false, second: null, exported: null, conflict: null, profile: { ...body, schema: body.schema || SCHEMA_1, kind },
    tested: { at: now(), url: 'library', ok: true, fields: {}, leaks: [], snapshot: canonical({ ...body, schema: body.schema || SCHEMA_1, kind }), library: commit },
  };
}

/**
 * A flow from the library's forms: each form (with its fill profile) is a form to fill, every page profile
 * that reads one of their fields is a page to clip, and the fields come with their library definitions.
 * Page profiles keep only the fields the forms use, and their lists (rows for the tools).
 */
export function flowFromLibrary(lib, formIds) {
  const forms = formIds.map((id) => lib.forms[id]).filter(Boolean);
  if (!forms.length) throw new Error('Choose a form from the library');
  const flow = newFlow({ name: forms.map((f) => f.name).join(' + ').slice(0, 80) });
  flow.pages = [];
  flow.source = { commit: lib.commit, forms: forms.map((f) => `${f.id}@${f.version}`) };
  const keys = new Set(forms.flatMap((f) => f.fields.map((x) => x.key)));
  for (const k of keys) if (lib.fields[k]) flow.fields[k] = libraryDef(lib.fields[k]);
  for (const f of forms) {
    const form = pageExtras({ form: { version: f.version, short: f.short, category: f.category, rules: f.rules, confirmation: f.confirmation, sideEffects: f.sideEffects } }).form;
    // A form in an external application comes back as its step, ready to use: its values in order, nothing to make.
    if (isObj(f.external)) {
      const { confirmation, ...meta } = form; // eslint-disable-line no-unused-vars
      flow.pages.push({
        id: rid('p'), role: 'external', name: f.name, url: '', formId: f.id, form: meta, required: f.fields.filter((x) => x.required).map((x) => x.key), draft: null,
        external: cleanExternal({ system: f.external.system, copy: f.external.copy, fields: f.fields.map((x) => x.key) }),
      });
      continue;
    }
    const fill = lib.fill.find((p) => p.id === f.fill) || lib.fill.find((p) => p.form?.id === f.id) || null;
    flow.pages.push({
      id: rid('p'), role: 'output', name: f.name, url: f.url || '', formId: f.id, form,
      required: f.fields.filter((x) => x.required).map((x) => x.key), draft: fill ? publishedDraft(fill, lib.commit, 'fill') : null,
    });
  }
  for (const p of lib.profiles) {
    const reads = Object.keys(p.fields || {}).filter((k) => keys.has(k));
    if (!reads.length) continue;
    // Its lists come too: rows for the tools (payments for the calculator, periods for the timeline), not fields.
    const lists = Object.keys(p.fields).filter((k) => Array.isArray(p.fields[k]) && !keys.has(k));
    const d = publishedDraft({ ...p, fields: Object.fromEntries([...reads, ...lists].map((k) => [k, p.fields[k]])) }, lib.commit, 'extract');
    // Fewer fields than the library's file: no longer the published profile, so it needs a test here.
    if (reads.length + lists.length !== Object.keys(p.fields).length) d.tested = null;
    flow.pages.push({ id: rid('p'), role: 'input', name: p.name, url: p.urlPattern || '', profileId: p.id, required: [], draft: d });
  }
  if (!pagesOf(flow, 'input').length) flow.pages.push(newPage('input'));
  return flow;
}

// ------------------------------------------------------------------ starting a case from a flow

/**
 * Can a case start from this flow? It needs at least one form with a fill profile, and files that pass the
 * library's checks. Pages not tested on this computer don't stop it: they are listed, for a warning.
 */
export function startable(flow, { access = null } = {}) {
  const { files, hosts } = compileFlow(flow);
  const lib = indexLibrary({ files }, { approvedHosts: hosts });
  const formIds = Object.keys(lib.forms);
  const untested = [
    ...flow.pages.filter((p) => p.draft && !testCurrent(p.draft)).map((p) => p.name),
    ...flow.pages.filter((p) => p.parent && p.draft && testCurrent(p.draft) && p.draft.tested.ok && !fetchedNow(p.draft)).map((p) => `${p.name} (as fetched)`),
  ];
  // The confirmation lists every fetch step and the systems it fetches from, so an imported flow is seen.
  const fetches = pagesOf(flow, 'fetch').map((p) => ({ name: p.name, hosts: [...new Set(requestsOf(p).map((r) => /^https?:\/\/([^/?#]+)/i.exec(isListRequest(r) ? ([pageOf(flow, r.pageId)?.draft?.profile.match].flat()[0] || '') : requestUrl(flow, r))?.[1]).filter(Boolean))] }));
  const failed = flow.pages.filter((p) => p.draft && testCurrent(p.draft) && !p.draft.tested.ok).map((p) => p.name);
  // Pages on a route no case has taken yet aren't unmade: a case that takes it does them by hand.
  const routes = routesOfFlow(flow);
  const todo = unvisited(flow, routes);
  const unmade = flow.pages.filter((p) => ['input', 'output'].includes(p.role) && !todo.has(p.id) && (!p.draft || !keysOf(p).length)).map((p) => p.name);
  let reason = null;
  // A flow that fetches a list of links can start a case with no form: its results are rows. So can a flow made
  // from a procedure: its forms may be on routes no case has taken yet, or the procedure fills none. So can a flow
  // with no form to fill at all, whose end is an email or a note: it starts like any other and ends at its last step.
  // (One with a form not made yet waits for it.)
  const noForms = !formIds.length && (!!routes || (!pagesOf(flow, 'output').length && endsOffForm(flow)) || (lib.steps || []).some((s) => s.role === 'fetch' && (s.fetch?.requests || []).some((r) => r.each)));
  const loose = flow.pages.find((p) => isBackPage(p) && (!p.back.to || !backTarget(flow, p)));
  if (lib.problems.length) reason = `${lib.problems[0].path}: ${lib.problems[0].errors[0]}`;
  // A step that goes back has to have a step before it to go back to: a case would loop nowhere.
  else if (loose) reason = `${loose.name}: choose the step to go back to first`;
  else if (!formIds.length && !noForms) reason = 'Make its form first';
  // (A flow with no form has none for the rules to block: every([]) would say they all are.)
  else if (access && pagesOf(flow, 'output').some((p) => p.draft) && pagesOf(flow, 'output').filter((p) => p.draft).every((p) => [p.url, ...[p.draft.profile.match].flat()].filter(Boolean).some((a) => globVerdict(access, a, 'fill').verdict === 'blocked'))) {
    reason = 'The site rules block every form this flow fills, so Power Loader can’t fill any of them';
  }
  return { ok: !reason, reason, formIds, untested, failed, unmade, fetches, noForms };
}

/**
 * The flow as a stored library set, for a case to pin. Its commit names the flow and its content, so a
 * changed flow is a new set and a case keeps the version it started with. A connected library lends its
 * privacy patterns, identifier types and site rules (access.json).
 */
export function flowSet(flow, { hash, base = null, now: at = now() }) {
  const { files, hosts } = compileFlow(flow, { identifierTypes: base?.identifierTypes && Object.keys(base.identifierTypes).length ? base.identifierTypes : null });
  if (base?.privacy) files['privacy.json'] = structuredClone(base.privacy);
  // The library's site rules come too, so the case pins them. A flow file itself never carries rules.
  if (base?.access?.doc) files['access.json'] = structuredClone(base.access.doc);
  return {
    commit: `flow-${flow.id.replace(/^f-/, '')}-${String(hash).slice(0, 12)}`, message: flow.name || 'Flow', syncedAt: at,
    manifest: { schema: 'powerloader-library/1', approvedHosts: [...new Set([...hosts, ...(base?.approvedHosts || [])])] }, files, flow: { id: flow.id, name: flow.name },
  };
}

export const isFlowCommit = (commit) => /^flow-/.test(String(commit || ''));

// ------------------------------------------------------------------ flows a library carries

/**
 * Problems with a flow file a library carries under flows/: it must open as an import does (importFlow()),
 * and every system it works on must be one of the library's approved hosts. A library flow can do nothing an
 * imported flow can't: it is read through the same path, and site rules apply as to any flow.
 */
export function libraryFlowErrors(doc, approvedHosts = []) {
  let flow;
  try { flow = importFlow(doc); } catch (e) { return [e.message]; }
  const out = [];
  if (typeof doc.id !== 'string' || !/^[\w-]{1,60}$/.test(doc.id)) out.push('"id" must be a short name of letters, digits and hyphens');
  const approved = (h) => approvedHosts.some((a) => a.toLowerCase() === h || (a.startsWith('*.') && h.endsWith(a.slice(1).toLowerCase())));
  for (const h of flowHosts(flow)) if (!approved(h)) out.push(`works on ${h}, which isn’t on the approved systems list`);
  return out;
}

/**
 * A library's flow as a flow to start a case from or to look at: opened as an import is (its pages untested on
 * this computer), with an id of its own that names the library file, so a case from it pins a set of its own.
 */
export function libraryFlow(lib, path) {
  const entry = (lib?.flows || []).find((f) => f.path === path);
  if (!entry) throw new Error('That flow is no longer in the library');
  const flow = withProcedure(importFlow(structuredClone(entry.doc), { keepIds: true }), lib);
  flow.id = `f-lib-${slug(path.replace(/^flows\//, '').replace(/\.flow\.json$|\.json$/, ''))}`;
  flow.fromLibrary = { commit: lib.commit, path };
  return flow;
}

/**
 * A library flow made from one of the same library's procedures takes the procedure itself back from the
 * library (a flow file carries only its id and version), the same version only: its routes, and the pages on
 * routes no case has taken yet, run by hand rather than being left out.
 */
function withProcedure(flow, lib) {
  const link = flow.procedure;
  const proc = link?.from === 'library' ? (lib?.procedures || []).find((b) => b.id === link.id && String(b.version ?? '') === link.version) : null;
  if (proc && isObj(proc.doc)) link.doc = structuredClone(proc.doc);
  return flow;
}

/** A copy of a library's flow to edit on this computer, saying where it came from. Its pages keep their ids. */
export function copyLibraryFlow(lib, path) {
  const entry = (lib?.flows || []).find((f) => f.path === path);
  if (!entry) throw new Error('That flow is no longer in the library');
  const flow = withProcedure(importFlow(structuredClone(entry.doc), { keepIds: true }), lib);
  flow.copiedFrom = { commit: lib.commit, path, name: flow.name };
  return flow;
}

/** A flow made from one of the library's pages: that page to clip, the fields it reads, and a form to make. */
export function flowFromLibraryPage(lib, profileId) {
  const p = lib.profiles.find((x) => x.id === profileId);
  if (!p) throw new Error('That page isn’t in the library');
  const flow = newFlow({ name: p.name });
  flow.pages = [newPage('output')];
  flow.source = { commit: lib.commit, pages: [`${p.id}@${p.version}`] };
  for (const k of Object.keys(p.fields || {})) if (lib.fields[k]) flow.fields[k] = libraryDef(lib.fields[k]);
  flow.pages.push({ id: rid('p'), role: 'input', name: p.name, url: p.urlPattern || '', profileId: p.id, required: [], draft: publishedDraft(p, lib.commit, 'extract') });
  return flow;
}

// ------------------------------------------------------------------ templates

const hostOfAddress = (a) => /^(?:https?|\*):\/\/([^/?#]+)/i.exec(String(a || ''))?.[1].toLowerCase() || '';

/**
 * The templates the flows use: one entry for each page a flow clips (kind 'page', including pages a fetch
 * step fetches) and each form a flow fills (kind 'form'), from the library's flows and the flows on this
 * computer. Copies are the same template when they have the same library id (profileId, formId), or, with
 * none, the same address. Pages to visit, emails and screenshots aren't templates: they belong to one step.
 * Pure: lib is the indexed library (or null), flows the flows on this computer.
 * { templates: [Template], notInFlow: [{ kind, id, name, host }] }
 *   Template { kind, id, name, host, address, version, values: [{ key, label }], required (forms), from:
 *              'library' | 'computer', tested, uses: [{ flowId, flowName, pageId, stepNumber, library }],
 *              differs, differences: [text] }
 */
export function templatesOf({ lib = null, flows = [] } = {}) {
  const all = [
    ...(lib?.flows || []).map((e) => { try { return { flow: libraryFlow(lib, e.path), library: e.path }; } catch { return null; } }).filter(Boolean),
    ...flows.map((flow) => ({ flow, library: null })),
  ];
  const byKey = new Map();
  for (const { flow, library } of all) {
    const order = journeyOf(flow).map((p) => p.id);
    for (const p of flow.pages) {
      if (!['input', 'output', 'external'].includes(p.role)) continue;
      const kind = p.role === 'input' ? 'page' : 'form';
      const external = p.role === 'external';
      // A page copied from the library says so in its draft's base, when the flow doesn't name it.
      const libId = kind === 'form' ? p.formId || p.draft?.profile.form?.id : p.profileId || p.draft?.base?.id;
      const address = external ? '' : (kind === 'page' ? [p.draft?.profile.match].flat()[0] : '') || p.url || '';
      // A form in an external application has no address: with no library id, it is this flow's own.
      const id = libId || address || (external ? `${flow.id}/${p.id}` : '');
      if (!id) continue;
      const key = `${kind}:${id}`;
      const fields = p.draft?.profile.fields || {};
      const values = external
        ? externalKeys(p).map((k) => ({ key: k, label: k === 'ref' ? 'Case reference' : flow.fields[k]?.label || lib?.fields?.[k]?.label || k }))
        : kind === 'form'
          ? keysOf(p).map((k) => ({ key: k, label: flow.fields[k]?.label || lib?.fields?.[k]?.label || k }))
        : Object.keys(fields).filter((k) => !k.startsWith('@')).map((k) => ({ key: k, label: flow.fields[k]?.label || lib?.fields?.[k]?.label || k }));
      const step = order.indexOf(p.parent || p.id);
      const copy = {
        values, address, signature: canonical({ fields: external ? externalKeys(p) : fields, match: p.draft?.profile.match || null, required: kind === 'form' ? [...(p.required || [])].sort() : [] }),
        // Nothing to test: the caseworker copies its values across.
        tested: external || !!(p.draft && testCurrent(p.draft) && p.draft.tested.ok),
      };
      const use = { flowId: flow.id, flowName: flow.name || 'Untitled flow', pageId: p.id, stepNumber: step < 0 ? null : step + 1, library, copy };
      if (!byKey.has(key)) {
        const known = kind === 'form' ? lib?.forms?.[id] : lib?.profiles?.find((x) => x.id === id);
        byKey.set(key, {
          kind, id, name: known?.name || p.name || ROLES.external, ...(external ? { system: String(p.external?.system || known?.external?.system || '').trim() } : {}), host: external ? String(p.external?.system || known?.external?.system || '').trim() || ROLES.external : hostOfAddress(address || known?.urlPattern || known?.url || [known?.match].flat()[0]),
          address: address || known?.urlPattern || known?.url || '', version: known?.version || p.draft?.profile.version || '',
          values, ...(kind === 'form' ? { required: (p.required || []).length } : {}), from: known ? 'library' : 'computer', tested: false, uses: [],
        });
      }
      const t = byKey.get(key);
      t.uses.push(use);
      t.tested = t.tested || copy.tested;
    }
  }
  const templates = [...byKey.values()].map((t) => {
    // Copies that differ: which flows, and what (the values read or filled, the address).
    const sigs = new Set(t.uses.map((u) => u.copy.signature));
    const differences = [];
    if (sigs.size > 1) {
      const first = t.uses[0].copy;
      for (const u of t.uses.slice(1)) {
        const what = [];
        const a = new Set(first.values.map((v) => v.key));
        const b = new Set(u.copy.values.map((v) => v.key));
        if (a.size !== b.size || [...a].some((k) => !b.has(k))) what.push('the values it reads');
        else if (u.copy.signature !== first.signature && u.copy.address === first.address) what.push('how it reads them');
        if (u.copy.address !== first.address) what.push('its address');
        differences.push(`${u.flowName} differs from ${t.uses[0].flowName}: ${what.join(' and ') || 'its template'}`);
      }
    }
    return { ...t, differs: sigs.size > 1, differences, uses: t.uses.map(({ copy, ...u }) => u) }; // eslint-disable-line no-unused-vars
  }).sort((a, b) => a.kind.localeCompare(b.kind) || a.host.localeCompare(b.host) || a.name.localeCompare(b.name));
  const used = new Set(templates.map((t) => `${t.kind}:${t.id}`));
  const notInFlow = [
    ...(lib?.profiles || []).filter((p) => !p.fetchOnly && (p.format || 'html') === 'html' && !used.has(`page:${p.id}`)).map((p) => ({ kind: 'page', id: p.id, name: p.name, host: hostOfAddress(p.urlPattern || [p.match].flat()[0]) })),
    ...Object.values(lib?.forms || {}).filter((f) => !used.has(`form:${f.id}`)).map((f) => ({ kind: 'form', id: f.id, name: f.name, host: hostOfAddress(f.url || fillProfileUrl(lib, f)) })),
  ].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  return { templates, notInFlow };
}

const fillProfileUrl = (lib, f) => [(lib.fill || []).find((p) => p.id === f.fill || p.form?.id === f.id)?.match].flat()[0] || '';
