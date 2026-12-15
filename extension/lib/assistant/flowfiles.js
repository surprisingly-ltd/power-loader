// The draft flow as files the assistant reads and writes (docs/plans/procedures.md, *Context*): /flow/flow.md, an
// index; /flow/pages/<id>.md, a page; /flow/fields/<key>.md, a field; /flow/patterns.md, the flow's named patterns. A page's and a field's file starts with front
// matter, the keys the assistant may change, one `key: JSON` a line; the rest is read-only. A write is compared
// with the file as the assistant was given it: each key that changed is one of the operations in tools.js, run as
// the tools ran them, with their refusals. Like the flow's view (view.js), the files hold the flow's structure
// only, never an address's ids, an email's words or a template's selectors. Pure functions.
import { DESCRIBED, coverage, flattenSteps, isGraph, routesOf } from '../procedures.js';
import { cutsOf, externalKeys, flowWay, patternUses, patternsOf, isBackPage, isGraphFlow, isWaitPage, journeyOf, keysOf, pageOf, reachOf, roleName, testCurrent } from '../flows.js';
import { conditionText as inWords } from '../logic.js';
import { conditionsOf, documentWords } from '../journey.js';
import { addressShape, checksView } from './view.js';
import { Refusal, linkShape, systemOf, tag, wordlessDocument, wordlessEmail } from './tools.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const quote = (s) => `“${String(s ?? '').replace(/\s+/g, ' ').trim()}”`;
const refuse = (why) => { throw new Refusal(why); };
const docOf = (flow) => (isObj(flow.procedure?.doc) ? flow.procedure.doc : null);
const canon = (v) => JSON.stringify(v ?? null);

export const INDEX = '/flow/flow.md';
export const pagePath = (id) => `/flow/pages/${id}.md`;
export const fieldPath = (key) => `/flow/fields/${key}.md`;
export const PATTERNS_PATH = '/flow/patterns.md';
/** What a path below /flow/ is: { kind: 'index' | 'page' | 'field', id }, or null. */
export function flowPathOf(path) {
  if (path === INDEX) return { kind: 'index' };
  if (path === PATTERNS_PATH) return { kind: 'patterns' };
  const m = /^\/flow\/(pages|fields)\/([^/]+)\.md$/.exec(path);
  return m ? { kind: m[1] === 'pages' ? 'page' : 'field', id: m[2] } : null;
}

const conditionText = (flow, w) => {
  const label = (k) => `${k === 'ref' ? 'the case reference' : flow.fields[k]?.label || k} (${k})`;
  if (!w || typeof w.field !== 'string' || !['equals', 'missing', 'present'].includes(w.is)) return inWords(w, flow.fields, label);
  if (w.is === 'equals' && Array.isArray(w.values)) return `${label(w.field)} is ${w.values.map(quote).join(' or ')}`;
  return w.is === 'equals' ? `${label(w.field)} is ${quote(w.value)}` : `${label(w.field)} is ${w.is}`;
};
// The fields of the procedure's decisions: a condition on one puts a page on some routes only. In a graph, the
// fields its pages' go asks (routesOf() would follow a graph's answers as a tree's).
export const decisionFieldsOf = (flow) => {
  const doc = docOf(flow);
  if (!doc) return new Set();
  if (isGraph(doc)) return new Set(flow.pages.map((p) => (isObj(p.go) && typeof p.go.field === 'string' && p.go.field ? p.go.field : null)).filter(Boolean));
  return new Set(routesOf(doc, flow).flat().map((x) => x.field).filter(Boolean));
};

// A graph's way for a route's answers, and what each page can reach: worked out once for every page of a file.
const graphWays = new WeakMap(); // flow → { key, way, reach }
function graphWay(flow, route) {
  const key = JSON.stringify([route.answers, flow.pages.map((p) => [p.id, p.go, p.next, p.end]), [...cutsOf(flow)]]);
  const memo = graphWays.get(flow);
  if (memo?.key === key) return memo;
  const answers = new Map(route.answers.map((a) => [a.field, a.value]));
  const out = { key, way: flowWay(flow, (k) => answers.get(k)), reach: reachOf(flow), free: reachOf(flow, { stops: false }) };
  graphWays.set(flow, out);
  return out;
}

/**
 * Where a page stands for a conversation grounding one route with a case (docs/plans/per-case-grounding.md):
 * { mark: 'locked' } made and tested (or a visit with its address) before the conversation, so grounded for an
 * earlier route; with a route ({ answers: [{ field, value }] }, the case's answers so far): 'on' this route,
 * 'if' it is on it once the case answers the decisions in `open`, or 'other': another route, not grounded. null
 * otherwise. Only answer words: nothing of the case.
 */
export function routeMark(flow, p, { route = null, locked = new Set() } = {}, decisions = null) {
  if (locked.has(p.id)) return { mark: 'locked' };
  if (!route) return null;
  // A graph: on the case's way from its answers; past a decision not answered yet, on it if that decision's answer
  // leads there; else another way.
  if (docOf(flow) && isGraph(docOf(flow))) {
    const { way, reach, free } = graphWay(flow, route);
    if (way.on.has(p.id)) return { mark: 'on' };
    const q = way.stopped;
    // Past where the flow stops for now (reached only through a stop): never grounded, whatever the case answers.
    const first = journeyOf(flow)[0]?.id;
    const past = free.get(first)?.has(p.id) && !reach.get(first)?.has(p.id);
    if (!q || !reach.get(q.id)?.has(p.id)) return { mark: 'other', ...(past ? { cut: true } : {}) };
    const order = journeyOf(flow);
    const i = order.indexOf(q);
    const own = q.end === true ? null : q.next || order[i + 1]?.id || null;
    const options = [...new Set([...Object.keys(q.go.to || {}), ...(flow.fields[q.go.field]?.options || [])])];
    const leads = options.filter((o) => { const to = q.go.to?.[o] || own; return to && reach.get(to)?.has(p.id); });
    return { mark: 'if', open: [{ field: q.go.field, is: 'equals', value: leads[0] ?? '', ...(leads.length > 1 ? { values: leads } : {}) }] };
  }
  // Worked out once for every page of a file by its caller (decisionFieldsOf()), or here.
  decisions ??= decisionFieldsOf(flow);
  const open = [];
  for (const w of conditionsOf(p.step?.when)) {
    if (!decisions.has(w.field)) continue;
    const a = route.answers.find((x) => x.field === w.field);
    if (!a) open.push(w);
    else if (!(w.is === 'equals' && w.value === a.value)) return { mark: 'other' };
  }
  // After a page on this route where the flow stops for now: past the stop, never grounded.
  const cuts = cutsOf(flow);
  if (cuts.size) {
    const order = journeyOf(flow);
    const at = order.indexOf(p);
    if (order.some((q, i) => i < at && cuts.has(q.id) && routeMark(flow, q, { route }, decisions)?.mark === 'on')) return { mark: 'other', cut: true };
  }
  return open.length ? { mark: 'if', open } : { mark: 'on' };
}
const markText = (flow, m) => (!m ? '' : m.mark === 'locked' ? 'grounded for an earlier route: locked'
  : m.mark === 'on' ? 'on this route' : m.mark === 'other' && m.cut ? 'past where the flow stops for now: not grounded'
    : m.mark === 'other' ? 'another route, not grounded'
    : `on this route if the case answers ${m.open.map((w) => conditionText(flow, w)).join(' and ')}`);

/**
 * A page made and tested on another route that is the same page as p (decision B): the same role and system, and
 * steps of the same words (drafting makes the DHP form once under each decision that reaches it). The made one, or
 * null. p starts from it: the same values, made and tested again on this case's page.
 */
export function twinOf(flow, p) {
  if (!['input', 'output'].includes(p.role) || (p.draft && testCurrent(p.draft) && p.draft.tested.ok)) return null;
  const steps = stepsOf(flow);
  const words = (q) => (q.procedure || []).map((id) => String(steps.get(id)?.step.text || '').replace(/\s+/g, ' ').trim()).join('\n');
  const mine = words(p);
  if (!mine) return null;
  return flow.pages.find((q) => q.id !== p.id && q.role === p.role && q.draft && testCurrent(q.draft) && q.draft.tested.ok && words(q) === mine && systemOf(flow, q) === systemOf(flow, p)) || null;
}

// A page's template, in words.
function templateState(p) {
  if (isBackPage(p)) return `goes back to ${p.back.to || 'no step yet'} (the person's: nothing to open or change)`;
  if (isWaitPage(p)) return `waits ${p.wait.days} days; the case shows the date to check again (the person's: nothing to open or change)`;
  if (!['input', 'output'].includes(p.role)) return p.role === 'guide' ? (p.url ? 'its address is set' : 'no address') : 'nothing to make';
  if (!p.draft) return 'template not made yet';
  const t = p.draft.tested;
  const tested = !t ? 'not tested' : !testCurrent(p.draft) ? 'changed since its test' : t.ok ? 'tested OK' : 'its test failed';
  return `template made, ${tested}; finds ${keysOf(p).join(', ') || 'nothing yet'}`;
}
// The procedure's steps, by id. Kept for each copy of a procedure, which is never changed in place (a change is a new
// copy): a page's or a field's file asks for them once a page, and a procedure has up to 2000 steps (a graph).
const stepsKept = new WeakMap();
function stepsOf(flow) {
  const doc = docOf(flow);
  if (!doc) return new Map();
  if (!stepsKept.has(doc)) stepsKept.set(doc, new Map(flattenSteps(doc).map(({ step }, i) => [step.id, { step, number: i + 1 }])));
  return stepsKept.get(doc);
}
// The fields a page is for: bound to it, or read or filled by its steps.
function pageFields(flow, p) {
  const steps = stepsOf(flow);
  const keys = new Set(Object.entries(flow.fields).filter(([, f]) => isObj(f.bound) && f.bound.page === p.id).map(([k]) => k));
  for (const sid of p.procedure || []) for (const v of [...(steps.get(sid)?.step.reads || []), ...(steps.get(sid)?.step.fills || [])]) if (Object.hasOwn(flow.fields, v)) keys.add(v);
  return [...keys];
}
// A page's values in its front matter: each procedure value it reads or fills, with the label it is bound to on this
// page, "typed", or null (not bound here).
const FOUND = 'found by its template';
export function pageValues(flow, p) {
  const ids = new Set((docOf(flow)?.values || []).map((v) => v.id));
  const out = {};
  const finds = new Set(p.draft ? keysOf(p) : []);
  for (const k of pageFields(flow, p)) {
    const f = flow.fields[k];
    // A procedure value's field, or one the assistant added for a value the page shows.
    if (!(ids.has(k) && f.procedure === k) && f.added !== 'ai') continue;
    // A value its template finds stays found when the field is bound elsewhere since (a form fills it): not null,
    // which reads as not bound.
    out[k] = isObj(f.bound) && f.bound.page === p.id ? f.bound.label : f.bound === 'typed' ? 'typed' : finds.has(k) ? FOUND : null;
  }
  return out;
}
const boundText = (f) => (f.bound === 'typed' || (!f.bound && f.manual) ? 'typed by the caseworker' : isObj(f.bound) ? `bound to ${quote(f.bound.label)} on ${f.bound.page}` : 'not bound yet');
// The check steps that are rules on a field, on its forms.
const rulesOn = (flow, key) => [...new Set(flow.pages.flatMap((p) => (p.form?.rules || []).filter((r) => r.field === key && r.procedure).map((r) => r.procedure)))];

/** The most pages a graph's stretch shows; past them the index says how many more follow. */
export const STRETCH_MAX = 60;

/**
 * What the assistant sees of a graph flow while grounding it with a case (docs/plans/graph-procedures.md, "The
 * assistant"): not the whole flow, which for a large process is tens of thousands of tokens, but the **stretch**: the
 * pages on the case's way (its answers so far) from the first not grounded to the next grounded page, a stop or the
 * end; the decision the way stops at, if it does, and the page each of its answers goes on to. null for a tree, or
 * when not grounding. { stretch: [ids], before: grounded pages on the way before it, more: pages past STRETCH_MAX,
 * stopped: the page that asks the decision, or null, ahead: Map answer → page id, pages: Set of every id shown,
 * steps: Set of their procedure step ids }
 */
export function graphScope(flow, grounding = {}) {
  if (!grounding?.route || !isGraphFlow(flow)) return null;
  const answers = new Map((grounding.route.answers || []).map((a) => [a.field, a.value]));
  const locked = grounding.locked instanceof Set ? grounding.locked : new Set();
  const way = flowWay(flow, (f) => answers.get(f));
  const order = [...way.on];
  const first = order.findIndex((id) => !locked.has(id));
  const stretch = [];
  if (first >= 0) for (const id of order.slice(first)) { if (locked.has(id)) break; stretch.push(id); }
  const shown = stretch.slice(0, STRETCH_MAX);
  const stopped = way.stopped && (!stretch.length || stretch.at(-1) === way.stopped.id) ? way.stopped : null;
  const ahead = new Map();
  if (stopped) {
    const pages = journeyOf(flow);
    const i = pages.findIndex((p) => p.id === stopped.id);
    for (const [answer, to] of Object.entries(stopped.go?.to || {})) if (pageOf(flow, to)) ahead.set(answer, to);
    // Any other answer: the page's own way (its next, or the page after it), unless it ends.
    const own = typeof stopped.next === 'string' ? stopped.next : stopped.end === true ? null : pages[i + 1]?.id || null;
    if (own) ahead.set('', own);
  }
  const pages = new Set([...shown, ...(stopped ? [stopped.id] : []), ...ahead.values()]);
  const steps = new Set();
  for (const id of pages) for (const sid of pageOf(flow, id)?.procedure || []) steps.add(sid);
  for (const id of pages) { const f = pageOf(flow, id)?.go?.field; if (f && typeof flow.fields[f]?.procedure === 'string') steps.add(flow.fields[f].procedure); }
  return { stretch: shown, before: order.slice(0, Math.max(first, 0)).length, more: stretch.length - shown.length, stopped, ahead, pages, steps };
}

// The fields a scope's pages are for, and the decisions they ask.
function scopeFields(flow, scope) {
  const keys = new Set();
  for (const id of scope.pages) {
    const p = pageOf(flow, id);
    if (!p) continue;
    for (const k of pageFields(flow, p)) keys.add(k);
    if (p.go?.field && Object.hasOwn(flow.fields, p.go.field)) keys.add(p.go.field);
  }
  return keys;
}

// /flow/flow.md for a graph being grounded: the stretch, where the way stops, and its fields and checks.
function stretchIndex(flow, grounding, scope) {
  const total = flow.pages.length;
  const answered = grounding.route.answers.map((a) => `${flow.fields[a.field]?.label || a.field} (${a.field}): ${quote(a.value)}`);
  const lines = [`# The draft flow ${quote(flow.name)} (flow ${flow.id})`, '',
    '## The stretch you are grounding, with a case', '',
    `This flow is a graph of ${total} pages: you see only the stretch of the case’s way you are grounding, not the whole flow.`,
    answered.length ? `The case answered: ${answered.join('; ')}.` : 'The case hasn’t answered any decision yet.',
    scope.before ? `${scope.before} page${scope.before === 1 ? '' : 's'} on the case’s way before the stretch ${scope.before === 1 ? 'is' : 'are'} grounded: leave ${scope.before === 1 ? 'it' : 'them'} as ${scope.before === 1 ? 'it is' : 'they are'}.` : '',
    'Work only on these pages that aren’t grounded. When the way stops at a decision, ask the person which answer the case takes (ask_user with decision): the stretch then goes on from there, and this file shows the pages it reaches.',
    ''].filter((l, i, a) => l !== '' || a[i - 1] !== '');
  lines.push('## The stretch, in the caseworker’s order: each page is /flow/pages/<id>.md', '');
  const decisions = decisionFieldsOf(flow);
  const line = (p) => {
    const steps = Array.isArray(p.procedure) && p.procedure.length ? ` · steps ${p.procedure.join(', ')}` : '';
    const mark = markText(flow, routeMark(flow, p, grounding, decisions));
    return `- ${p.id} · ${roleName(p) || p.role}: ${quote(p.name)}${steps} · ${templateState(p)}${p.drafted ? '' : ' · changed by the person'}${mark ? ` · ${mark}` : ''}`;
  };
  if (!scope.stretch.length) lines.push(scope.stopped ? 'Every page on the case’s way so far is grounded: the way stops at the decision below.' : 'Every page on the case’s way is grounded: there is nothing to ground on it.');
  for (const id of scope.stretch) lines.push(line(pageOf(flow, id)));
  if (scope.more) lines.push(`- and ${scope.more} more page${scope.more === 1 ? '' : 's'} on the way after these, shown once these are grounded`);
  if (scope.stopped) {
    const field = scope.stopped.go.field;
    lines.push('', '## Where the way stops: a decision the case hasn’t answered', '',
      `${scope.stopped.id} asks ${flow.fields[field]?.label ? quote(flow.fields[field].label) : field} (${field}).${scope.stretch.includes(scope.stopped.id) ? '' : ` ${line(scope.stopped).slice(2)}`}`);
    for (const [answer, to] of scope.ahead) lines.push(`- ${answer ? quote(answer) : 'Any other answer'} goes on to ${line(pageOf(flow, to)).slice(2)}`);
  }
  lines.push('', '## Fields for these pages: each is /flow/fields/<key>.md', '');
  const keys = scopeFields(flow, scope);
  if (!keys.size) lines.push('None.');
  for (const key of keys) lines.push(`- ${key}: ${quote(flow.fields[key].label)} · ${boundText(flow.fields[key])}`);
  lines.push('', '## Checks on these pages (the flow builder lists them all)', '', ...checksView(flow, { pages: scope.pages }));
  return `${lines.join('\n')}\n`;
}

/** /flow/flow.md: the pages in order, the fields, the steps not on a page of their own, and the checks. */
export function flowIndex(flow, grounding = {}) {
  const scope = graphScope(flow, grounding);
  if (scope) return stretchIndex(flow, grounding, scope);
  const doc = docOf(flow);
  const lines = [`# The draft flow ${quote(flow.name)} (flow ${flow.id})`, ''];
  if (grounding.route) {
    const answered = grounding.route.answers.map((a) => `${flow.fields[a.field]?.label || a.field} (${a.field}): ${quote(a.value)}`);
    lines.push('## The route you are grounding, with a case', '', answered.length ? `The case answered: ${answered.join('; ')}.` : 'The case hasn’t answered any decision yet.', 'Each page says whether it is on this route. Work only on pages on this route that aren’t grounded; ask the person which answer the case takes at each decision you reach (ask_user with decision).', '');
  }
  lines.push('## Pages, in the caseworker’s order: each is /flow/pages/<id>.md', '');
  const decisions = grounding.route ? decisionFieldsOf(flow) : null;
  for (const p of journeyOf(flow)) {
    const when = conditionsOf(p.step?.when);
    const steps = Array.isArray(p.procedure) && p.procedure.length ? ` · steps ${p.procedure.join(', ')}` : '';
    const mark = markText(flow, routeMark(flow, p, grounding, decisions));
    lines.push(`- ${p.id} · ${roleName(p) || p.role}: ${quote(p.name)}${steps} · ${templateState(p)}${p.drafted ? '' : ' · changed by the person'}${when.length ? ` · only when ${when.map((w) => conditionText(flow, w)).join(' and ')}` : ''}${mark ? ` · ${mark}` : ''}`);
  }
  lines.push('', '## Fields: each is /flow/fields/<key>.md', '');
  for (const [key, f] of Object.entries(flow.fields)) lines.push(`- ${key}: ${quote(f.label)} · ${boundText(f)}`);
  if (doc) {
    const off = coverage(flow, doc).steps.filter((s) => s.place?.type !== 'page');
    if (off.length) {
      lines.push('', '## Steps not on a page of their own', '');
      for (const s of off) {
        const pl = s.place;
        lines.push(`- ${s.id}: ${!pl ? 'not in the flow yet' : pl.type === 'instructions' ? `a line in ${pl.pageId}’s instructions` : pl.type === 'field' ? `the field ${pl.key}` : pl.type === 'rule' ? `a rule on ${pl.key}, on ${pl.pageIds.join(', ')}` : 'not needed'}`);
      }
    }
  }
  lines.push('', '## Checks (as the flow builder lists them)', '', ...checksView(flow));
  return `${lines.join('\n')}\n`;
}

// An email whose words the assistant writes (write_email). Its subject and body are the assistant's: on a flow whose steps it wrote, or an email its procedure gives no words.
const emailWritable = (flow, p) => p.role === 'email' && (flow.procedure?.from === DESCRIBED || wordlessEmail(flow, p));
// A document whose words the assistant writes (write_document): on a flow whose steps it wrote, or one its procedure
// gives no words; never one made from the person's Word template.
const documentWritable = (flow, p) => p.role === 'document' && !p.document?.template && (flow.procedure?.from === DESCRIBED || wordlessDocument(flow, p));
const front = (pairs) => ['---', ...pairs.map(([k, v]) => `${k}: ${JSON.stringify(v ?? null)}`), '---'].join('\n');

/** /flow/pages/<id>.md: its name, condition and steps to change; then what it is, read-only. */
export function pageFile(flow, p, { snapshot = false, grounding = {}, decisions = null, scoped = false } = {}) {
  const doc = docOf(flow);
  const when = conditionsOf(p.step?.when);
  const sys = doc ? systemOf(flow, p) : null;
  const system = sys ? (doc.systems || []).find((s) => s.id === sys) : null;
  const steps = stepsOf(flow);
  const lines = [
    front([['name', p.name], ['when', when.length ? p.step.when : null], ['steps', Array.isArray(p.procedure) ? p.procedure : []], ['values', pageValues(flow, p)], ...(emailWritable(flow, p) ? [['email', { subject: p.email?.subject || '', body: p.email?.body || '' }]] : []), ...(documentWritable(flow, p) ? [['document', { markdown: documentWords(p.document), filename: p.document?.filename || '' }]] : []), ...(p.role === 'external' ? [['fields', externalKeys(p)]] : []), ...((p.step?.links || []).length ? [['links', p.step.links.map((l) => ({ label: l.label, to: l.to || '', url: linkShape(l.url) }))]] : [])]),
    `# Page ${p.id} · ${roleName(p) || p.role}`,
    '',
  ];
  if (system) lines.push(`- System: ${system.name} (${system.id})${p.url ? `, at ${addressShape(p.url)}` : ', no address yet'}`);
  else if (p.url) lines.push(`- Address: ${addressShape(p.url) || '(not a web address)'}`);
  lines.push(`- ${p.drafted ? 'As drafted' : 'Changed by the person'}; named by ${p.nameBy === 'ai' ? 'you' : p.drafted ? 'the draft' : 'the person'}`);
  if (when.length) lines.push(`- Needed only when ${when.map((w) => conditionText(flow, w)).join(' and ')} (${p.step?.whenBy === 'ai' ? 'proposed by you' : 'chosen by the person or drafted'})`);
  // A graph's stretch: the procedure's words for each step on it, as the start gave only the stretch's steps.
  for (const sid of p.procedure || []) { const s = steps.get(sid); if (s) lines.push(`- Step ${s.number} (${sid}) is on it${scoped ? `: ${s.step.kind}, ${quote(s.step.text)}` : ''}`); }
  lines.push(`- ${templateState(p)[0].toUpperCase()}${templateState(p).slice(1)}`);
  const mark = markText(flow, routeMark(flow, p, grounding, decisions));
  if (mark) lines.push(`- ${mark[0].toUpperCase()}${mark.slice(1)}`);
  const t = p.draft?.tested;
  if (t && testCurrent(p.draft)) for (const [k, v] of Object.entries(t.fields || {})) if (!v.ok) lines.push(`  - the test didn’t find ${k}`);
  const fields = pageFields(flow, p);
  if (fields.length) lines.push(`- Values for it: ${fields.map((k) => `${k} (${boundText(flow.fields[k])})`).join(', ')}`);
  for (const r of p.form?.rules || []) {
    const how = ['below', 'above', 'equals', 'before', 'after'].find((k) => k in r);
    if (how) lines.push(`- Rule: ${r.field} ${how} ${JSON.stringify(r[how])}${r.procedure ? ` (from ${r.procedure})` : ''}`);
  }
  // Who it goes to is never said, only whether it is set: the person types the addresses.
  if (p.role === 'email') lines.push(`- Recipient: ${String(p.email?.to || '').trim() ? 'set' : 'not set'}${String(p.email?.cc || '').trim() ? '; a copy is set' : ''}${emailWritable(flow, p) ? '; subject and body are in its front matter' : String(p.email?.subject || p.email?.body || '').trim() ? '; subject and body are written (the procedure’s, or the person’s): not yours to change' : ''}`);
  // A document: whose words it has, and whether they are the assistant's to write; never the words themselves
  // when they aren't (the procedure's or the person's can hold anything).
  if (p.role === 'document') lines.push(`- A document the caseworker makes from the case and saves: ${p.document?.template ? 'from a Word template the person gave: not yours to change' : documentWritable(flow, p) ? `its words (markdown) and file name are in its front matter${p.documentBy === 'ai' ? ', written by you' : ''}` : documentWords(p.document).trim() ? 'its words are written (the procedure’s, or the person’s): not yours to change' : 'it has no words yet: the person writes them or gives a Word template'}`);
  // A form in an external application: its values in the order the caseworker copies them, in its front matter.
  if (p.role === 'external') lines.push(`- A form in ${String(p.external?.system || '').trim() || 'an external application'}, outside the browser: the caseworker copies its values across, in the order of its front matter's fields`);
  if (snapshot) lines.push(`- What you saw of it: /tab/${p.id}.txt`);
  return `${lines.join('\n')}\n`;
}

// What each page finds and is for, by page id, worked out once for every field's file: { keys, fields }, each a Set.
const pageFacts = (flow) => new Map(flow.pages.map((p) => [p.id, { keys: new Set(keysOf(p)), fields: new Set(pageFields(flow, p)) }]));

/**
 * /flow/fields/<key>.md: where its value is found and its rules to change, for a procedure value's field; then what
 * it is. facts: pageFacts(flow), when the caller has it.
 */
export function fieldFile(flow, key, facts = pageFacts(flow)) {
  const f = flow.fields[key];
  const bound = f.bound === 'typed' ? 'typed' : isObj(f.bound) ? { page: f.bound.page, label: f.bound.label } : null;
  const lines = [
    front([['bound', bound], ['sometimes', !!f.sometimes], ['rules', rulesOn(flow, key)]]),
    `# Field ${key}: ${quote(f.label)}${f.type ? ` (${f.type})` : ''}`,
    '',
    `- ${f.procedure ? `From the procedure’s ${f.procedure}` : f.added === 'ai' ? 'Added by you while grounding, for a value a page shows: not from the procedure, which is unchanged' : 'Not from the procedure: the person’s, read-only'}`,
    `- ${boundText(f)[0].toUpperCase()}${boundText(f).slice(1)}`,
  ];
  if (f.options?.length) lines.push(`- Options: ${f.options.map(quote).join(', ')}`);
  const has = (p) => facts.get(p.id).keys.has(key) || facts.get(p.id).fields.has(key);
  const read = flow.pages.filter((p) => p.role === 'input' && (has(p) || (isObj(f.bound) && f.bound.page === p.id))).map((p) => p.id);
  const filled = flow.pages.filter((p) => p.role === 'output' && has(p)).map((p) => p.id);
  if (read.length) lines.push(`- Read on ${read.join(', ')}`);
  if (filled.length) lines.push(`- Filled on ${filled.join(', ')}`);
  const conditions = flow.pages.filter((p) => conditionsOf(p.step?.when).some((w) => w.field === key)).map((p) => p.id);
  if (conditions.length) lines.push(`- In the conditions of ${conditions.join(', ')}`);
  for (const p of flow.pages.filter((q) => q.draft && testCurrent(q.draft) && q.draft.tested?.fields?.[key])) lines.push(`- Tested on ${p.id}: ${p.draft.tested.fields[key].absent ? 'found its place, with none on that case' : p.draft.tested.fields[key].ok ? 'found' : 'not found'}`);
  return `${lines.join('\n')}\n`;
}

/** Every file below /flow/. snapshots: the pages with a snapshot in /tab/. grounding: { route, locked }, as routeMark() takes them. */
// A graph being grounded: only the stretch's pages and their fields (graphScope()), not the whole flow.
export function flowFiles(flow, { snapshots = new Set(), grounding = {} } = {}) {
  const scope = graphScope(flow, grounding);
  if (scope) {
    const out = { [INDEX]: stretchIndex(flow, grounding, scope) };
    const decisions = decisionFieldsOf(flow);
    for (const id of scope.pages) out[pagePath(id)] = pageFile(flow, pageOf(flow, id), { snapshot: snapshots.has(id), grounding, decisions, scoped: true });
    const keys = scopeFields(flow, scope);
    const facts = pageFacts(flow);
    for (const key of keys) out[fieldPath(key)] = fieldFile(flow, key, facts);
    return out;
  }
  const out = { [INDEX]: flowIndex(flow, grounding), [PATTERNS_PATH]: patternsFile(flow) };
  const decisions = grounding.route ? decisionFieldsOf(flow) : null;
  for (const p of journeyOf(flow)) out[pagePath(p.id)] = pageFile(flow, p, { snapshot: snapshots.has(p.id), grounding, decisions });
  const facts = pageFacts(flow);
  for (const key of Object.keys(flow.fields)) out[fieldPath(key)] = fieldFile(flow, key, facts);
  return out;
}

/**
 * /flow/patterns.md: each named pattern a line of front matter, `name: { match, write?, examples? }`, then where each
 * is used. A link writes one in as {key|re:name}. The examples are made up, never a case's values.
 */
export function patternsFile(flow) {
  const all = patternsOf(flow);
  const names = Object.keys(all);
  const uses = names.map((n) => `- ${n}: ${patternUses(flow, n).map((u) => u.what).join('; ') || 'not used yet'}`);
  return `---\n${names.map((n) => `${n}: ${JSON.stringify(all[n])}`).join('\n')}\n---\n# Named patterns\n\n${names.length ? `Where each is used:\n${uses.join('\n')}` : 'None yet.'}\n\nA pattern is RE2 (no look-arounds or back-references): match finds the value's part, write (optional) puts it together from $1…$9 or $<name>, with up to 6 letters or - _ . of its own. No match gives nothing, never the value as it is. examples: up to 5 made-up { "value", "out" } (out null: no match), each checked. Add or change one with a line; null takes away one no link uses.\n`;
}

/**
 * A file's front matter and the rest: { front: { key: value }, keys: [in order], body }. Front matter is optional;
 * each of its lines is `key: JSON`, or `key: words` for words. Refuses what can't be read.
 */
export function parseFile(text) {
  const s = String(text).replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(s);
  if (!m) return { front: {}, keys: [], body: s };
  const front = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim()) continue;
    const kv = /^([A-Za-z][A-Za-z0-9]*):\s*(.*)$/.exec(line);
    if (!kv) refuse(`The front matter line “${line.slice(0, 40)}” isn’t key: value`);
    if (Object.hasOwn(front, kv[1])) refuse(`${kv[1]} is in the front matter twice`);
    let v = kv[2].trim();
    try { v = JSON.parse(v); } catch { /* words */ }
    front[kv[1]] = v;
  }
  return { front, keys: Object.keys(front), body: s.slice(m[0].length) };
}

const same = (a, b) => canon(a) === canon(b);
const squash = (s) => String(s).replace(/\s+/g, ' ').trim();

/**
 * What a write to a page's or a field's file does: the operations its changed keys stand for, in order,
 * [{ name, args }]. given: the file as the assistant was given it (null for a new page's file). A key left out
 * is unchanged; the rest of the file, if written, must be as given. Refuses anything else.
 */
export function changesOf(flow, path, text, given) {
  const at = flowPathOf(path);
  if (!at || at.kind === 'index') refuse('/flow/flow.md is read-only: change a page in /flow/pages/ or a field in /flow/fields/');
  const next = parseFile(text);
  const was = given === null ? null : parseFile(given);
  if (at.kind === 'patterns') {
    const before = patternsOf(flow);
    return next.keys.filter((k) => !same(next.front[k], before[k] ?? null)).map((k) => ({ name: 'set_pattern', args: { name: k, pattern: next.front[k] } }));
  }
  if (was && squash(next.body) && squash(next.body) !== squash(was.body)) refuse('Only the front matter can be changed: the rest of the file is read-only');
  const allowed = at.kind === 'page' ? ['name', 'when', 'steps', 'values', 'email', 'document', 'fields', 'links'] : ['bound', 'sometimes', 'rules'];
  for (const k of next.keys) if (!allowed.includes(k)) refuse(`${k} isn’t a key you can set: a ${at.kind}’s are ${allowed.join(', ')}`);
  const changed = (k) => next.keys.includes(k) && (!was || !same(next.front[k], was.front[k]));
  return at.kind === 'page' ? (was ? pageChanges(flow, at.id, next.front, was.front, changed) : newPage(flow, next.front)) : fieldChanges(flow, at.id, next.front, was, changed);
}

function pageChanges(flow, id, now, was, changed) {
  const p = pageOf(flow, id);
  if (!p) refuse('There is no page with that id in the flow: the pages are in /flow/flow.md');
  const ops = [];
  if (changed('name')) {
    if (typeof now.name !== 'string') refuse('name is a page’s name, in words');
    ops.push({ name: 'name_page', args: { page: id, name: now.name } });
  }
  if (changed('steps')) {
    if (!Array.isArray(now.steps) || !now.steps.every((x) => typeof x === 'string')) refuse('steps is a list of procedure step ids, such as ["s14", "s15"]');
    const before = Array.isArray(was.steps) ? was.steps : [];
    const gone = before.filter((x) => !now.steps.includes(x));
    if (gone.length) refuse(`A step leaves a page only by going on another: add ${gone.map(tag).join(', ')} to the steps of the page ${gone.length === 1 ? 'it goes' : 'they go'} on, or to a new page’s file`);
    const added = now.steps.filter((x) => !before.includes(x));
    // Every step of another drafted page, added here in one write: the two pages are one (merge_pages).
    const doc = docOf(flow);
    const placeOf = doc ? new Map(coverage(flow, doc).steps.map((s) => [s.id, s.place])) : new Map();
    const from = new Map();
    for (const sid of added) { const pl = placeOf.get(sid); const pid = pl && ['page', 'instructions'].includes(pl.type) ? pl.pageId : null; if (pid) from.set(pid, [...(from.get(pid) || []), sid]); }
    const merged = [...from].filter(([pid, sids]) => pid !== id && (pageOf(flow, pid)?.procedure || []).length && pageOf(flow, pid).procedure.every((x) => sids.includes(x))).map(([pid]) => pid);
    if (merged.length) ops.push({ name: 'merge_pages', args: { pages: [id, ...merged] } });
    for (const sid of added.filter((x) => !merged.some((pid) => (pageOf(flow, pid)?.procedure || []).includes(x)))) ops.push({ name: 'place_step', args: { step: sid, page: id } });
  }
  if (changed('when')) {
    if (now.when === null) refuse('The assistant never takes a condition away: the person does, in the flow builder');
    ops.push({ name: 'set_condition', args: { step: id, when: now.when } });
  }
  // email: { subject?, body? } of an email whose words the assistant writes (write_email).
  if (changed('email')) {
    if (!isObj(now.email) || Object.keys(now.email).some((k) => !['to', 'cc', 'subject', 'body'].includes(k))) refuse('email is { "subject": "…", "body": "…" }, with {key} for a value from the case, and "to" or "cc" only as {key} of an email address field; an address is the person’s to type (ask_user with answerTo)');
    const before = isObj(was.email) ? was.email : {};
    const args = Object.fromEntries(['to', 'cc', 'subject', 'body'].filter((k) => k in now.email && !same(now.email[k], before[k])).map((k) => [k, now.email[k]]));
    if (Object.keys(args).length) ops.push({ name: 'write_email', args: { page: id, ...args } });
  }
  // document: { markdown?, filename? } of a document whose words the assistant writes (write_document).
  if (changed('document')) {
    if (!isObj(now.document) || Object.keys(now.document).some((k) => !['markdown', 'filename'].includes(k))) refuse('document is { "markdown": "…", "filename": "…" }: its words in markdown, and what it is saved as, with {key} for a value from the case, {ref} for the case reference and {today} for the day it is made');
    const before = isObj(was.document) ? was.document : {};
    const args = Object.fromEntries(['markdown', 'filename'].filter((k) => k in now.document && !same(now.document[k], before[k])).map((k) => [k, now.document[k]]));
    if (Object.keys(args).length) ops.push({ name: 'write_document', args: { page: id, ...args } });
  }
  // fields: an external application step's values, in a new order (order_fields).
  if (changed('fields')) ops.push({ name: 'order_fields', args: { page: id, fields: now.fields } });
  // links: the step's links, all of them in order (set_links), each shown to the person to approve.
  if (changed('links')) ops.push({ name: 'set_links', args: { page: id, links: now.links } });
  // values: each value's label on this page (bind_value), or "typed" (mark_typed); a key left out is unchanged.
  if (changed('values')) {
    if (!isObj(now.values)) refuse('values is { "a value’s key": "the page’s words next to it", … }, or "typed" for one no page shows');
    const before = isObj(was.values) ? was.values : {};
    const ids = new Set((docOf(flow)?.values || []).map((v) => v.id));
    for (const [key, v] of Object.entries(now.values)) {
      if (same(v, before[key])) continue;
      if (!ids.has(key) || flow.fields[key]?.procedure !== key) refuse(`${tag(key)} isn’t a procedure value’s field: only those can be bound`);
      if (v === 'typed') ops.push({ name: 'mark_typed', args: { value: key } });
      else if (typeof v === 'string' && v.trim()) ops.push({ name: 'bind_value', args: { value: key, page: id, label: v } });
      else if (v === null) refuse(`The assistant never unbinds a value: bind ${tag(key)} to another label, or mark it "typed"`);
      else refuse(`${tag(key)}: give the page’s words next to it, or "typed"`);
    }
  }
  return ops;
}

// A new page's file: its steps, all from one drafted page (split_page), or none on a page yet (place_step on "new").
function newPage(flow, now) {
  if (!Array.isArray(now.steps) || !now.steps.length || !now.steps.every((x) => typeof x === 'string')) refuse('A new page’s file gives its steps: steps: ["s14"], the procedure steps to move to it');
  const doc = docOf(flow);
  if (!doc) refuse('This flow keeps no copy of its procedure, so the assistant can’t work on it');
  const placeOf = new Map(coverage(flow, doc).steps.map((s) => [s.id, s.place]));
  const pages = new Set(now.steps.map((sid) => { const pl = placeOf.get(sid); return pl && ['page', 'instructions'].includes(pl.type) ? pl.pageId : null; }));
  if (pages.size !== 1) refuse('A new page takes its steps from one page (it is split off it), or only steps not on a page yet');
  const [from] = pages;
  const ops = from ? [{ name: 'split_page', args: { page: from, steps: now.steps } }]
    : [{ name: 'place_step', args: { step: now.steps[0], page: 'new' } }, ...now.steps.slice(1).map((sid) => ({ name: 'place_step', args: { step: sid, page: '<new>' } }))];
  if (typeof now.name === 'string') ops.push({ name: 'name_page', args: { page: '<new>', name: now.name } });
  if (now.when !== undefined && now.when !== null) ops.push({ name: 'set_condition', args: { step: '<new>', when: now.when } });
  return ops;
}

function fieldChanges(flow, key, now, was, changed) {
  const f = flow.fields[key];
  if (!f || !was) refuse('There is no field with that key in the flow: the fields are in /flow/flow.md');
  const values = new Set((docOf(flow)?.values || []).map((v) => v.id));
  if (!(values.has(key) && f.procedure === key) && f.added !== 'ai') {
    if (changed('bound') || changed('sometimes') || changed('rules')) refuse(`${tag(key)} isn’t a procedure value’s field or one you added: only those can be changed`);
    return [];
  }
  // A field the assistant added has no rules of the procedure's to set.
  if (f.added === 'ai' && changed('rules')) refuse(`${tag(key)} isn’t from the procedure, so it has no rules of the procedure’s to set`);
  const ops = [];
  if (changed('bound')) {
    const b = now.bound;
    if (b === 'typed') ops.push({ name: 'mark_typed', args: { value: key } });
    else if (isObj(b) && typeof b.page === 'string' && typeof b.label === 'string' && Object.keys(b).every((k) => ['page', 'label'].includes(k))) ops.push({ name: 'bind_value', args: { value: key, page: b.page, label: b.label } });
    else if (b === null) refuse('The assistant never unbinds a value: bind it to another label, or mark it typed');
    else refuse('bound is { "page": a page id, "label": the page’s words next to the value }, or "typed"');
  }
  // sometimes: true when only some cases have the value (the person said so); after bound, so a value bound in the
  // same write can be marked.
  if (changed('sometimes')) ops.push({ name: 'mark_sometimes', args: { value: key, sometimes: now.sometimes } });
  if (changed('rules')) {
    if (!Array.isArray(now.rules) || !now.rules.every((x) => typeof x === 'string')) refuse('rules is a list of check step ids, such as ["s20"]');
    const before = Array.isArray(was.front.rules) ? was.front.rules : [];
    if (before.some((x) => !now.rules.includes(x))) refuse('The assistant never takes a rule away: the person does, in the flow builder');
    for (const sid of now.rules.filter((x) => !before.includes(x))) ops.push({ name: 'set_rule', args: { step: sid } });
  }
  return ops;
}
