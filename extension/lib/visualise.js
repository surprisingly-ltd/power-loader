// Visualise: a procedure, a flow or a case's run of it as a graph of nodes and edges (docs/plans/visualise.md).
// The graph is worked out here; ui/visualise.js draws it. Every flow keeps the paths its cases took, without
// values: which steps were done and how, and the answers at its decisions, from the decisions' own answers.
// Pure functions, no browser APIs.

import { casePath, caseWay, conditionsOf } from './journey.js';
import { addDays, compare, compareText, conditionText, isAny, isCompare } from './logic.js';
import { fieldState, settled } from './case.js';
import { flattenSteps, kindOf } from './procedures.js';
import { itemWords } from './lists.js';
import { journeyOf } from './flows.js';

export const PATH_SCHEMA = 'powerloader-path/1';
// How a step of a finished case went: done, done by hand (no automation there yet), not needed (a condition),
// not done.
export const HOWS = ['done', 'byHand', 'notNeeded', 'notDone'];
// An answer that isn't one of its field's options: kept as this, never as what was typed.
export const OTHER = '(other)';
// The words on an edge back to an earlier step.
export const BACK_LABEL = 'Go back';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const condKey = (w) => (isAny(w) || isCompare(w) ? JSON.stringify(w) : `${w.field}\u0000${w.is}\u0000${w.is === 'equals' ? String(w.value) : ''}`);
// The question a condition sits under: its field's, or for an "either … or" its own.
const askOf = (w) => (isAny(w) ? `any\u0000${JSON.stringify(w)}` : w.field);

// ------------------------------------------------------------------ a procedure

/**
 * A procedure's steps as a graph: each step a node, numbered as the procedure lists them; a decision's answers
 * are edges named with their words, and the steps under each lead on to the step after the decision. An answer
 * that goes back ends in an edge back to its step (back: true), and doesn't lead on.
 * { nodes: [{ id, type: 'start' | 'end' | 'step' | 'decision', kind, n, text }], edges: [{ id, source, target, label, back? }] }
 */
export function procedureGraph(procedure) {
  if (isObj(procedure)) flattenSteps(procedure); // a version 1 procedure's kinds, as it reads them
  if (procedure?.schema === 'powerloader-procedure/3') return procedureGraph3(procedure);
  const nodes = [{ id: 'start', type: 'start' }];
  const edges = [];
  let n = 0;
  const link = (preds, target) => { for (const p of preds) edges.push({ id: `e${edges.length + 1}`, source: p.id, target, label: p.label || '' }); };
  const walk = (steps, preds) => {
    let at = preds;
    for (const st of steps || []) {
      if (!isObj(st) || typeof st.id !== 'string') continue;
      const kind = kindOf(st, procedure);
      n += 1;
      nodes.push({ id: st.id, type: kind === 'decide' ? 'decision' : 'step', kind, n, text: String(st.text || '') });
      link(at, st.id);
      if (kind !== 'decide') { at = [{ id: st.id }]; continue; }
      const next = [];
      for (const a of Array.isArray(st.answers) ? st.answers : []) {
        const own = [{ id: st.id, label: String(a?.answer ?? '') }];
        const ends = Array.isArray(a?.steps) && a.steps.length ? walk(a.steps, own) : own;
        if (typeof a?.back !== 'string') { next.push(...ends); continue; }
        // Going back for the next of several: the values read again add a row each time (each, lib/lists.js).
        const rows = rowsAdded(procedure, a.back, st.id);
        for (const p of ends) edges.push({ id: `e${edges.length + 1}`, source: p.id, target: a.back, label: p.label || BACK_LABEL, back: true, ...(rows ? { rows } : {}) });
      }
      at = next.length ? next : [{ id: st.id }];
    }
    return at;
  };
  const last = walk(procedure?.steps, [{ id: 'start' }]);
  nodes.push({ id: 'end', type: 'end' });
  link(last, 'end');
  return { nodes, edges };
}

/**
 * A graph procedure (version 3) as procedureGraph() draws one: as a tree's, but an answer or a top-level step with
 * `next` leads to that step (jump: true) and not to the step after it, and one with `end` leads to the end.
 */
function procedureGraph3(procedure) {
  const nodes = [{ id: 'start', type: 'start' }];
  const edges = [];
  let n = 0;
  const edge = (source, target, label = '', extra = {}) => edges.push({ id: `e${edges.length + 1}`, source, target, label, ...extra });
  const top = (Array.isArray(procedure.steps) ? procedure.steps : []).filter((st) => isObj(st) && typeof st.id === 'string');
  const ids = new Set(top.map((st) => st.id));
  // The ends of a list of steps (an answer's): [{ id, label }], each leading on to wherever the list goes.
  const walk = (steps, preds) => {
    let at = preds;
    for (const st of steps || []) {
      if (!isObj(st) || typeof st.id !== 'string') continue;
      const kind = kindOf(st, procedure);
      n += 1;
      nodes.push({ id: st.id, type: kind === 'decide' ? 'decision' : 'step', kind, n, text: String(st.text || '') });
      for (const p of at) edge(p.id, st.id, p.label || '');
      at = [{ id: st.id }];
      // A plain step that goes back goes back every time: nothing falls through from it.
      if (kind !== 'decide' && typeof st.back === 'string') { edge(st.id, st.back, BACK_LABEL, { back: true }); at = []; continue; }
      if (kind !== 'decide') { at = onward(st, at); continue; }
      const next = [];
      for (const a of Array.isArray(st.answers) ? st.answers : []) {
        const own = [{ id: st.id, label: String(a?.answer ?? '') }];
        const ends = Array.isArray(a?.steps) && a.steps.length ? walk(a.steps, own) : own;
        if (typeof a?.back === 'string') { for (const p of ends) edge(p.id, a.back, p.label || BACK_LABEL, { back: true }); continue; }
        if (typeof a?.next === 'string' && ids.has(a.next)) { for (const p of ends) jumps.push([p.id, a.next, p.label || '']); continue; }
        next.push(...ends);
      }
      at = onward(st, next);
    }
    return at;
  };
  // A step, at any depth, that ends the route or goes on to a later one: nothing falls through from it.
  const onward = (st, at) => {
    if (st.end === true) { for (const p of at) edge(p.id, 'end', p.label || ''); return []; }
    if (typeof st.next === 'string' && ids.has(st.next)) { for (const p of at) jumps.push([p.id, st.next, p.label || '']); return []; }
    return at;
  };
  const jumps = [];
  let at = [{ id: 'start' }];
  for (const st of top) at = walk([st], at);
  nodes.push({ id: 'end', type: 'end' });
  for (const p of at) edge(p.id, 'end', p.label || '');
  for (const [source, target, label] of jumps) edge(source, target, label, { jump: true });
  return { nodes, edges };
}

// The item whose values the steps from a decision's step back to it read, as words ("household member"), or ''.
function rowsAdded(procedure, from, to) {
  const each = new Map((Array.isArray(procedure?.values) ? procedure.values : []).filter((v) => isObj(v) && typeof v.each === 'string').map((v) => [v.id, v.each]));
  if (!each.size) return '';
  const flat = flattenSteps(procedure);
  const i = flat.findIndex((x) => x.step.id === from);
  const j = flat.findIndex((x) => x.step.id === to);
  if (i < 0 || j < i) return '';
  const item = flat.slice(i, j + 1).flatMap((x) => (Array.isArray(x.step.reads) ? x.step.reads : [])).map((id) => each.get(id)).find(Boolean);
  return item ? itemWords(item) : '';
}

// ------------------------------------------------------------------ a flow, or a case's steps

/**
 * A flow's pages (or a case's steps, which are the same with the same ids) as a graph, in their order. A page
 * with conditions sits under a question node for the field the condition is on: one edge for each answer the
 * pages use, and an edge past them (Otherwise) unless the answers cover all the field's options.
 * A step that goes back has an edge back to its target (back: true); under a condition, its branch doesn't lead on.
 * items: [{ id, role, name, text, when, back? }] in order (back: the id it goes back to); fields: { key: { label, options } }.
 * { nodes: [{ id, type: 'start' | 'end' | 'page' | 'question', role, name, text, field, n, back? }],
 *   edges: [{ id, source, target, label, when, back? }] }: an edge's when is the condition it is taken on,
 *   { field, is, value } or { field, not: [condition] } for Otherwise.
 */
export function flowGraph(items, fields = {}) {
  if (items.some((it) => isObj(it.go) || typeof it.next === 'string' || it.end === true || it.cut === true)) return graphFlowGraph(items, fields);
  const nodes = [{ id: 'start', type: 'start' }];
  const edges = [];
  let questions = 0;
  let n = 0;
  const conds = (it) => conditionsOf(it.when).filter((w) => isObj(w) && (typeof w.field === 'string' || isAny(w)));
  const link = (preds, target) => { for (const p of preds) edges.push({ id: `e${edges.length + 1}`, source: p.id, target, label: p.label || '', ...(p.when ? { when: p.when } : {}) }); };
  const label = (key) => (key === 'ref' ? 'Case reference' : fields[key]?.label || key);
  const condText = (w) => (isAny(w) ? 'Yes' : isCompare(w) ? compareText(w, fields, label) : w.is === 'equals' ? String(w.value) : w.is === 'present' ? `Has a ${label(w.field)}` : `No ${label(w.field)}`);
  // Do these conditions, all on one field, cover every case? Every option equalled, or both missing and present.
  const covers = (field, ws) => {
    const is = new Set(ws.map((w) => w.is));
    if (is.has('missing') && is.has('present')) return true;
    const opts = Array.isArray(fields[field]?.options) ? fields[field].options.map(String) : [];
    if (opts.length > 0 && opts.every((o) => ws.some((w) => w.is === 'equals' && String(w.value) === o))) return true;
    // Comparisons with amounts, or with dates, that between them hold for every value ("over 500" and "500 or less").
    if (!ws.length || !ws.every((w) => isCompare(w) && (typeof w.value === 'number' || /^\d{4}-\d{2}-\d{2}$/.test(String(w.value))))) return false;
    const dates = typeof ws[0].value === 'string';
    if (!ws.every((w) => (typeof w.value === 'string') === dates)) return false;
    const vs = [...new Set(ws.map((w) => w.value))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const near = (v, d) => (dates ? addDays(v, d) : v + d * 1e-6);
    const points = [...vs.flatMap((v) => [near(v, -1), v, near(v, 1)]), dates ? '0001-01-01' : -1e15, dates ? '9999-12-31' : 1e15];
    return points.every((x) => ws.some((w) => compare(x, w.is, w.value)));
  };
  const walk = (list, depth, preds) => {
    let at = preds;
    for (let i = 0; i < list.length;) {
      const it = list[i];
      const cs = conds(it);
      if (cs.length <= depth) {
        n += 1;
        nodes.push({ id: it.id, type: 'page', role: it.role, name: String(it.name || ''), text: String(it.text || ''), n, ...(it.back ? { back: true } : {}), ...(it.wait ? { wait: it.wait } : {}) });
        link(at, it.id);
        at = [{ id: it.id }];
        i += 1;
        if (it.back && nodes.some((x) => x.id === it.back)) {
          edges.push({ id: `e${edges.length + 1}`, source: it.id, target: it.back, label: BACK_LABEL, back: true });
          if (cs.length) at = [];
        }
        continue;
      }
      // The pages after this one under a condition on the same field, at this depth: one question.
      const ask = askOf(cs[depth]);
      const field = isAny(cs[depth]) ? null : cs[depth].field;
      let j = i;
      while (j < list.length && conds(list[j]).length > depth && askOf(conds(list[j])[depth]) === ask) j += 1;
      const groups = new Map();
      for (const x of list.slice(i, j)) {
        const w = conds(x)[depth];
        const k = condKey(w);
        if (!groups.has(k)) groups.set(k, { w: isAny(w) || isCompare(w) ? w : { field: w.field, is: w.is, ...(w.is === 'equals' ? { value: w.value } : {}) }, items: [] });
        groups.get(k).items.push(x);
      }
      questions += 1;
      const q = `q${questions}`;
      // An "either … or" is its own question, in words; a comparison's question is its field.
      nodes.push({ id: q, type: 'question', field, name: field ? label(field) : `${conditionText(cs[depth], fields, label).replace(/^./, (ch) => ch.toUpperCase())}?` });
      link(at, q);
      const next = [];
      for (const g of groups.values()) next.push(...walk(g.items, depth + 1, [{ id: q, label: condText(g.w), when: g.w }]));
      const ws = [...groups.values()].map((g) => g.w);
      if (!field || !covers(field, ws)) next.push({ id: q, label: field ? 'Otherwise' : 'No', when: { field, not: ws } });
      at = next;
      i = j;
    }
    return at;
  };
  const last = walk(items, 0, [{ id: 'start' }]);
  nodes.push({ id: 'end', type: 'end' });
  link(last, 'end');
  return { nodes, edges };
}

/**
 * A graph flow's pages (or a graph's steps) as a graph: each page a node, in order; an edge for each answer its go
 * names (when: the answer), one for its own way (the answer left, or Otherwise, when its answers don't cover the field's options), and a
 * next or an end in place of the page after it. A page that goes back has its edge back (back: true) and carries on
 * by its next. A page where the flow stops for now (cut) leads nowhere.
 */
function graphFlowGraph(items, fields) {
  const nodes = [{ id: 'start', type: 'start' }];
  const edges = [];
  const ids = new Set(items.map((it) => it.id));
  const edge = (source, target, label = '', extra = {}) => edges.push({ id: `e${edges.length + 1}`, source, target, label, ...extra });
  items.forEach((it, i) => {
    nodes.push({ id: it.id, type: 'page', role: it.role, name: String(it.name || ''), text: String(it.text || ''), n: i + 1, ...(it.back ? { back: true } : {}), ...(it.wait ? { wait: it.wait } : {}), ...(it.cut ? { cut: true } : {}) });
    if (i === 0) edge('start', it.id);
  });
  nodes.push({ id: 'end', type: 'end' });
  items.forEach((it, i) => {
    if (it.back && ids.has(it.back)) edge(it.id, it.back, BACK_LABEL, { back: true });
    if (it.cut) return;
    const own = it.end === true ? 'end' : typeof it.next === 'string' && ids.has(it.next) ? it.next : items[i + 1]?.id || 'end';
    const jump = (to) => (to !== 'end' && to !== items[i + 1]?.id ? { jump: true } : {});
    if (!isObj(it.go) || !isObj(it.go.to)) { edge(it.id, own, '', jump(own)); return; }
    const answers = Object.entries(it.go.to).filter(([, to]) => ids.has(to));
    for (const [answer, to] of answers) edge(it.id, to, answer, { when: { field: it.go.field, is: 'equals', value: answer }, ...jump(to) });
    const opts = Array.isArray(fields[it.go.field]?.options) ? fields[it.go.field].options.map(String) : [];
    const covered = opts.length > 0 && opts.every((o) => answers.some(([a]) => a === o));
    // Its own way, by the one answer left when only one is (No, past a Yes that jumps), else Otherwise.
    const left = opts.filter((o) => !answers.some(([a]) => a === o));
    if (!covered) edge(it.id, own, !answers.length ? '' : left.length === 1 ? left[0] : 'Otherwise', { when: { field: it.go.field, not: answers.map(([a]) => ({ field: it.go.field, is: 'equals', value: a })) }, ...jump(own) });
  });
  return { nodes, edges };
}

// What a page says of where the case goes on to, for flowGraph(): a graph's go, next, end and stop.
const wayOf = (x, { cut = false } = {}) => ({
  ...(isObj(x.go) && isObj(x.go.to) && typeof x.go.field === 'string' ? { go: { field: x.go.field, to: { ...x.go.to } } } : {}),
  ...(typeof x.next === 'string' && x.next ? { next: x.next } : {}), ...(x.end === true ? { end: true } : {}), ...(cut ? { cut: true } : {}),
});

/**
 * A flow's steps as flowGraph() takes them: in the caseworker's order (journeyOf()), as the Flow builder and Steps
 * as text number them. The pages a fetch step fetches are part of that step, not steps of their own.
 */
export const flowItems = (flow) => {
  const cuts = new Set((Array.isArray(flow?.procedure?.cuts) ? flow.procedure.cuts : []).map((x) => x?.page));
  return (flow?.pages ? journeyOf(flow) : []).map((p) => ({ id: p.id, role: p.role, name: p.name, text: p.step?.text || '', when: p.step?.when, ...(p.role === 'guide' && isObj(p.back) && p.back.to ? { back: p.back.to } : {}), ...(p.role === 'guide' && isObj(p.wait) ? { wait: p.wait.days } : {}), ...wayOf(p, { cut: cuts.has(p.id) }) }));
};

/** A case's steps (its library's, lib.steps) as flowGraph() takes them. */
export const stepItems = (lib) => (lib?.steps || []).map((s) => ({ id: s.id, role: s.role, name: s.name, text: s.text || '', when: s.when, ...(isObj(s.back) && s.back.to ? { back: s.back.to } : {}), ...(isObj(s.wait) ? { wait: s.wait.days } : {}), ...wayOf(s, { cut: s.cut === true }) }));

// ------------------------------------------------------------------ paths: how a case went through a flow

/** Every field a step's condition is on: { key: { equals: bool } }. */
function conditionFields(lib) {
  const out = {};
  // A comparison keeps only whether its field is there: never the value it was compared on. An "either … or"
  // keeps nothing of its own.
  for (const s of lib?.steps || []) for (const w of conditionsOf(s.when)) if (isObj(w) && typeof w.field === 'string') out[w.field] = { equals: !!out[w.field]?.equals || w.is === 'equals' };
  // A graph's decisions: the field each go asks, compared with its answers.
  for (const s of lib?.steps || []) if (isObj(s.go) && typeof s.go.field === 'string') out[s.go.field] = { equals: true };
  return out;
}

/**
 * The answers a case gave at its flow's conditions, with no value in them: for a field a condition compares,
 * one of its options (or what the conditions compare it with) or OTHER; for a field a condition only asks is
 * there, whether it is. [{ field, value } | { field, present }], fields not answered left out.
 */
export function caseAnswers(c, lib) {
  const out = [];
  for (const [field, { equals }] of Object.entries(conditionFields(lib))) {
    if (field === 'ref') { out.push({ field, present: !!String(c.ref || '').trim() }); continue; }
    const def = lib.fields?.[field];
    const st = def ? fieldState(c, lib, field) : { status: 'missing' };
    if (!equals) { out.push({ field, present: st.status !== 'missing' }); continue; }
    if (!settled(st.status)) continue;
    const known = new Set([...(Array.isArray(def?.options) ? def.options : []), ...(lib.steps || []).flatMap((s) => conditionsOf(s.when)).filter((w) => w?.field === field && w.is === 'equals').map((w) => w.value), ...(lib.steps || []).flatMap((s) => (s.go?.field === field && isObj(s.go.to) ? Object.keys(s.go.to) : []))].map(String));
    const v = String(st.normalised ?? st.value);
    out.push({ field, value: known.has(v) ? v : OTHER });
  }
  return out;
}

/**
 * A case's path through its flow, to keep when the case ends: the flow (its id, and its library path for a flow
 * from a library), each step and how it went, and the answers at its conditions (caseAnswers()). Nothing the case
 * holds: no value, no reference, no address. status(step) is the case's status for it (journey.js stepStatus()).
 * grounding: a route of the flow was grounded with this case.
 */
export function pathOf(c, lib, status, { grounding = false } = {}) {
  const byHand = new Set(Array.isArray(c.byHand) ? c.byHand : []);
  let handFrom = false;
  const steps = (lib?.steps || []).map((s) => {
    const st = status(s);
    if (s.notVisited && byHand.has(s.id)) handFrom = true;
    const how = st === 'skipped' ? 'notNeeded' : st === 'done' ? (s.notVisited && handFrom ? 'byHand' : 'done') : 'notDone';
    return { id: s.id, how };
  });
  const flow = c.library?.flow || {};
  // A graph: its steps in the order of the case's way (those off it left out), the route by the answers at the
  // decisions it met, in that order, and the stop it ended at, if it did.
  const graph = graphPath(c, lib, steps);
  return {
    schema: PATH_SCHEMA,
    flow: typeof flow.id === 'string' ? flow.id : '',
    ...(isObj(flow.fromLibrary) && typeof flow.fromLibrary.path === 'string' ? { libraryPath: flow.fromLibrary.path } : {}),
    grounding: !!grounding,
    answers: caseAnswers(c, lib),
    steps: graph ? graph.steps : steps,
    ...(graph ? { route: graph.route, ...(graph.cut ? { cut: graph.cut } : {}) } : {}),
    // Each time a step went back: the two steps, no values.
    ...(Array.isArray(c.rounds) && c.rounds.length ? { back: c.rounds.map((r) => ({ from: String(r.from), to: String(r.to) })) } : {}),
  };
}

function graphPath(c, lib, steps) {
  const how = new Map(steps.map((s) => [s.id, s.how]));
  const way = casePath(c, lib);
  const answers = new Map(caseAnswers(c, lib).filter((a) => 'value' in a).map((a) => [a.field, a.value]));
  const byId = new Map((lib.steps || []).map((s) => [s.id, s]));
  // The route as [step, answer] pairs: an answer's words may hold any character.
  const route = way.map((id) => byId.get(id)).filter((s) => isObj(s?.go) && answers.has(s.go.field)).map((s) => [s.id, String(answers.get(s.go.field))]);
  const last = byId.get(way.at(-1));
  return { steps: way.map((id) => ({ id, how: how.get(id) || 'notDone' })), route, cut: last?.cut === true && caseWay(c, lib).on.has(last.id) ? last.id : null };
}

/** Is a kept path one of this flow's? By its id, or a library flow's path (a copy keeps its pages' ids). */
export const pathOfFlow = (path, flow) => isObj(path) && !!flow && (path.flow === flow.id || (!!path.libraryPath && path.libraryPath === flow.fromLibrary?.path));

/** Does a path take an edge's condition? An edge with none is taken whenever both its ends are. */
function takes(path, when) {
  if (!when) return true;
  // A comparison or an "either … or": the path doesn't keep what it was compared on, so taken when its ends are.
  if (isAny(when) || isCompare(when)) return true;
  if (Array.isArray(when.not) && when.not.some((w) => isAny(w) || isCompare(w))) return true;
  const a = path.answers.find((x) => x.field === when.field);
  if (Array.isArray(when.not)) return when.not.every((w) => !holds(a, w));
  return holds(a, when);
}
function holds(a, w) {
  if (!a) return false;
  if (w.is === 'equals') return 'value' in a && String(a.value) === String(w.value);
  const present = 'present' in a ? a.present : true;
  return w.is === 'present' ? present : !present;
}

/**
 * How many of the paths went through each node and along each edge of a flowGraph(). A page counts when its step
 * was done (by hand counted too, and apart); a question when a page after it was, or a path went past it; start
 * and end always. { cases, nodes: { id: { cases, byHand } }, edges: { id: cases } }.
 */
export function pathCounts(graph, paths) {
  const nodes = Object.fromEntries(graph.nodes.map((x) => [x.id, { cases: 0, byHand: 0 }]));
  const edges = Object.fromEntries(graph.edges.map((e) => [e.id, 0]));
  const type = new Map(graph.nodes.map((x) => [x.id, x.type]));
  for (const path of paths) {
    const how = new Map(path.steps.map((s) => [s.id, s.how]));
    const seen = new Set(['start', 'end']);
    for (const [id, h] of how) if (h === 'done' || h === 'byHand') seen.add(id);
    // A question is passed when an edge out of it is taken to a node passed: worked back from the end.
    for (let changed = true; changed;) {
      changed = false;
      for (const e of graph.edges) {
        if (type.get(e.source) === 'question' && !seen.has(e.source) && seen.has(e.target) && takes(path, e.when)) { seen.add(e.source); changed = true; }
      }
    }
    for (const id of seen) {
      if (!nodes[id]) continue;
      nodes[id].cases += 1;
      if (how.get(id) === 'byHand') nodes[id].byHand += 1;
    }
    // An edge back is counted once for each time the case went back along it.
    const back = Array.isArray(path.back) ? path.back : [];
    // A path is in the order walked: an edge between two pages counts when the case went from one straight to the
    // other. One to or from a question (a page's condition) counts when both its ends were passed.
    const went = path.steps.filter((s) => s.how === 'done' || s.how === 'byHand');
    const finished = went.length && went.at(-1).id === path.steps.filter((s) => s.how !== 'notNeeded').at(-1)?.id && !path.cut;
    const walked = new Set(['start', ...went.map((s) => s.id), ...(finished ? ['end'] : [])].flatMap((id, i, all) => (i ? [`${all[i - 1]}\u0000${id}`] : [])));
    const question = (id) => type.get(id) === 'question';
    for (const e of graph.edges) {
      if (e.back) edges[e.id] += back.filter((b) => b?.from === e.source && b?.to === e.target).length;
      else if (question(e.source) || question(e.target)) edges[e.id] += seen.has(e.source) && seen.has(e.target) && takes(path, e.when) ? 1 : 0;
      else edges[e.id] += walked.has(`${e.source}\u0000${e.target}`) && takes(path, e.when) ? 1 : 0;
    }
  }
  return { cases: paths.length, nodes, edges };
}
