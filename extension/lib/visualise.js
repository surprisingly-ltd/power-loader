// Visualise: a procedure, a flow or a case's run of it as a graph of nodes and edges (docs/plans/visualise.md).
// The graph is worked out here; ui/visualise.js draws it. Every flow keeps the paths its cases took, without
// values: which steps were done and how, and the answers at its decisions, from the decisions' own answers.
// Pure functions, no browser APIs.

import { conditionsOf } from './journey.js';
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
 * A flow's steps as flowGraph() takes them: in the caseworker's order (journeyOf()), as the Flow builder and Steps
 * as text number them. The pages a fetch step fetches are part of that step, not steps of their own.
 */
export const flowItems = (flow) => (flow?.pages ? journeyOf(flow) : []).map((p) => ({ id: p.id, role: p.role, name: p.name, text: p.step?.text || '', when: p.step?.when, ...(p.role === 'guide' && isObj(p.back) && p.back.to ? { back: p.back.to } : {}), ...(p.role === 'guide' && isObj(p.wait) ? { wait: p.wait.days } : {}) }));

/** A case's steps (its library's, lib.steps) as flowGraph() takes them. */
export const stepItems = (lib) => (lib?.steps || []).map((s) => ({ id: s.id, role: s.role, name: s.name, text: s.text || '', when: s.when, ...(isObj(s.back) && s.back.to ? { back: s.back.to } : {}), ...(isObj(s.wait) ? { wait: s.wait.days } : {}) }));

// ------------------------------------------------------------------ paths: how a case went through a flow

/** Every field a step's condition is on: { key: { equals: bool } }. */
function conditionFields(lib) {
  const out = {};
  // A comparison keeps only whether its field is there: never the value it was compared on. An "either … or"
  // keeps nothing of its own.
  for (const s of lib?.steps || []) for (const w of conditionsOf(s.when)) if (isObj(w) && typeof w.field === 'string') out[w.field] = { equals: !!out[w.field]?.equals || w.is === 'equals' };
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
    const known = new Set([...(Array.isArray(def?.options) ? def.options : []), ...(lib.steps || []).flatMap((s) => conditionsOf(s.when)).filter((w) => w?.field === field && w.is === 'equals').map((w) => w.value)].map(String));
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
  return {
    schema: PATH_SCHEMA,
    flow: typeof flow.id === 'string' ? flow.id : '',
    ...(isObj(flow.fromLibrary) && typeof flow.fromLibrary.path === 'string' ? { libraryPath: flow.fromLibrary.path } : {}),
    grounding: !!grounding,
    answers: caseAnswers(c, lib),
    steps,
    // Each time a step went back: the two steps, no values.
    ...(Array.isArray(c.rounds) && c.rounds.length ? { back: c.rounds.map((r) => ({ from: String(r.from), to: String(r.to) })) } : {}),
  };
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
    for (const e of graph.edges) {
      if (e.back) edges[e.id] += back.filter((b) => b?.from === e.source && b?.to === e.target).length;
      else if (seen.has(e.source) && seen.has(e.target) && takes(path, e.when)) edges[e.id] += 1;
    }
  }
  return { cases: paths.length, nodes, edges };
}
