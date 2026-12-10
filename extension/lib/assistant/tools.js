// The operations behind the assistant's writes to its flow files (docs/plans/procedures.md, *Its tools*;
// flowfiles.js turns a write into them). Each checks its arguments against the procedure and the flow and refuses
// with a reason the model sees; each change is an ordinary flow edit. The pure operations here change a copy of the
// flow; lib/assistant/session.js saves it, registers what the model is told in the ledger, and keeps it for Undo,
// under the operation's name. Never through the assistant: a page's role being `scan` or `fetch`, removing
// anything the person made, selectors, addresses, and sending email: no operation takes any of them.
import { coverage, flattenSteps, kindOf, makeStep, pageNameFrom } from '../procedures.js';
import { ROLES, cleanDef, journeyOf, keysOf, pageOf } from '../flows.js';
import { MAX_CONDITIONS, conditionsOf, whenErrors } from '../journey.js';
import { typeOf } from '../fields.js';
import { placeholdersIn } from './ledger.js';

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
const PAGE_ROLE = { visit: 'guide', read: 'input', fill: 'output', email: 'email' };
const SYSTEM_KINDS = ['visit', 'read', 'fill'];
const TEXT = 5000;
const pathKey = (path) => JSON.stringify(path.map((p) => [p.step, p.answer]));
const canon = (v) => JSON.stringify(v ?? null);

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
  return p;
}
const valueOf = (flow, id) => {
  const v = (docOf(flow).values || []).find((x) => x.id === id);
  if (!v) refuse('There is no value with that id in the procedure');
  return v;
};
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
  const list = ids.map((id) => pageNamed(flow, id));
  for (const p of list) {
    if (p.draft) refuse(`${tag(p.id)} has its template made: pages are merged before they are made`);
    if (!p.drafted) refuse(`${tag(p.id)} was changed by the person: only pages as drafted can be merged`);
  }
  const systems = new Set(list.map((p) => systemOf(flow, p)).filter(Boolean));
  const urls = new Set(list.map((p) => p.url).filter(Boolean));
  if (systems.size > 1 || urls.size > 1) refuse('Those pages are on different systems');
  if (new Set(list.flatMap((p) => pathsOn(flow, p))).size > 1) refuse('Those pages are for different answers: a page can’t mix branches');
  const roles = new Set(list.map((p) => p.role).filter((r) => r !== 'guide'));
  if (roles.size > 1 || [...roles].some((r) => !['input', 'output'].includes(r))) refuse('Those pages can’t be one page: it would need two roles');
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
  return `${tag(first.id)} is now one page with ${rest.map((p) => tag(p.id)).join(', ')}`;
}

/**
 * split_page(page, steps): move steps from a drafted page to a new page after it. Refused for an unknown page or
 * step; a step not on that page; a page with a template; all of the page's steps.
 */
export function splitPage(flow, { page, steps }) {
  const p = pageNamed(flow, page);
  if (p.draft) refuse(`${tag(p.id)} has its template made: a made page isn’t split`);
  if (!p.drafted) refuse(`${tag(p.id)} was changed by the person: only pages as drafted can be split`);
  const ids = [...new Set((Array.isArray(steps) ? steps : []).map(String))];
  if (!ids.length) refuse('Name the steps to move to the new page');
  const moved = ids.map((id) => stepInfo(flow, id));
  for (const s of moved) if (!(p.procedure || []).includes(s.step.id)) refuse(`Step ${s.number} isn’t on ${tag(p.id)}`);
  if (moved.length >= (p.procedure || []).length) refuse(`Leave at least one step on ${tag(p.id)}`);
  const sorted = [...moved].sort((a, b) => a.i - b.i);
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
  // The page left behind is what its own steps make it: a page to visit when none of them reads or fills (the work
  // queue, once the case page is split off), and named after them when its name was a step that moved.
  const left = p.procedure.map((x) => stepInfo(flow, x));
  if (['input', 'output'].includes(p.role) && !left.some((s) => PAGE_ROLE[s.kind] === p.role)) {
    const other = [...new Set(left.map((s) => PAGE_ROLE[s.kind]).filter((r) => r === 'input' || r === 'output'))];
    p.role = other.length === 1 ? other[0] : 'guide';
    if (p.role === 'guide') p.match = '';
  }
  if (left.length && sorted.some((s) => pageName(s.step.text) === p.name)) p.name = pageName(left[0].step.text);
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
export function bindValue(flow, { value, page, label }, { lookedAt = new Map() } = {}) {
  const v = valueOf(flow, value);
  const p = pageNamed(flow, page);
  const key = fieldOfValue(flow, v.id);
  if (!key) refuse(`The flow has no field for ${tag(v.id)}`);
  const words = String(label ?? '').replace(/\s+/g, ' ').trim();
  if (!words || words.length > 80) refuse('A label is the words on the page next to the value, 1 to 80 characters');
  if (placeholdersIn(words).length || /redacted:/i.test(words)) refuse('A label is the page’s own words, never a redacted value');
  const seen = lookedAt.get(p.id);
  if (!seen) refuse(`Open ${tag(p.id)} first (open_page), or read /tab/${p.id}.txt: a label must be in what the person let in from it`);
  if (!seen.replace(/\s+/g, ' ').toLowerCase().includes(words.toLowerCase())) refuse(`That label isn’t in what the person let in from ${tag(p.id)}`);
  // Read on a page to clip from now on, so no longer typed (a value only a check names is drafted as typed). A form's
  // box for it says nothing about where it is read.
  flow.fields[key] = cleanDef({ ...flow.fields[key], ...(p.role === 'input' ? { manual: false } : {}), bound: { page: p.id, label: words, by: 'ai' } });
  return `${tag(v.id)} is bound to the label you gave on ${tag(p.id)}. Make the page’s template (make_template) to find it`;
}

/** mark_typed(value): the caseworker types this value. Refused for an unknown value, or one with no field. */
export function markTyped(flow, { value }) {
  const v = valueOf(flow, value);
  const key = fieldOfValue(flow, v.id);
  if (!key) refuse(`The flow has no field for ${tag(v.id)}`);
  flow.fields[key] = cleanDef({ ...flow.fields[key], manual: true, bound: 'typed' });
  return `${tag(v.id)} is typed by the caseworker`;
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
  if (whenErrors(when, flow.fields).length) {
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

/** The operations the tools run on a copy of the flow, by tool name. */
export const OPERATIONS = { place_step: placeStep, merge_pages: mergePages, split_page: splitPage, bind_value: bindValue, mark_typed: markTyped, set_rule: setRule, set_condition: setCondition };
