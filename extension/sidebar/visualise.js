// Visualise in the sidebar (docs/plans/visualise.md): a flow in Build, with its grounding and the paths its cases
// took; a case's steps on the Case tab; a procedure's steps. Each a switch away from its Steps, as text (the default). The graph
// is drawn by ui/visualise.js from lib/visualise.js. Nothing here may import sidebar.js or flows.js.
import { h, plural, announce } from '../ui/dom.js';
import { openGraph } from '../lib/pages.js';
import { Button, Paragraph } from '../ui/components.js';
import { tabList } from '../ui/tabs.js';
import { graphView } from '../ui/visualise.js';
import { saveSettings } from '../lib/ai/settings.js';
import { flowGraph, flowItems, pathCounts, pathOf, pathOfFlow, procedureGraph, stepItems } from '../lib/visualise.js';
import { ROLES, isGraphFlow, pageGrounded, routesOfFlow } from '../lib/flows.js';
import { countsAvailable, countsFileErrors, countsOnGraph } from '../lib/counts.js';
import { flattenSteps, isStepUrl, pageSources } from '../lib/procedures.js';
import { sourceButton, sourceLinks } from './sources.js';

// What is chosen on each graph, the route shown on a flow and which cases' paths: by flow id.
// counts: which visit counts are drawn on a graph flow ('', 'here' or 'file'); countsFile: a file loaded, by flow id.
export const visUi = { selected: {}, route: {}, cases: {}, counts: {}, countsFile: {} };

// ------------------------------------------------------------------ a graph in a tab of its own, kept up to date

/**
 * The graphs open in a tab of their own (visualise/visualise.html), by id: { source, title, json } where source
 * says what it shows ({ kind: flow | libflow | proc | case, id, from }) and json is what was last sent it. The
 * sidebar sends each again when it changes (sidebar/shown.js).
 */
export const shownOpen = new Map();
export const shownId = (s) => [s.kind, s.from, s.id].filter(Boolean).join(':');

/** What a tab is sent: the graph, its look and words, with describe() and details() worked out for each node. */
export function snapshot({ title, label, graph, look = {}, legend = [], describe = () => '', details = () => '' }) {
  const each = (fn) => Object.fromEntries(graph.nodes.map((x) => [x.id, fn(x)]).filter(([, w]) => w));
  return { title, label, graph, look, legend, describe: each(describe), details: each(details) };
}

function openShown(source, shown) {
  const id = shownId(source);
  const snap = snapshot(shown);
  shownOpen.set(id, { source, title: snap.title, json: JSON.stringify(snap) });
  openGraph(id, { ...snap, source }).catch(() => announce('Couldn’t open a new tab'));
}

// ------------------------------------------------------------------ Visualise, or the steps as text

/** Are steps shown as text here (the default), rather than visualised? One choice for every place, kept in Settings. */
export const asText = (context) => context.data.settings?.stepsView !== 'visualise';

/** The switch between Steps (as text) and Visualise. */
export function viewSwitch(context, key) {
  return tabList({
    id: `vw-${key}`, label: 'Show the steps as', className: 'seg vis-switch', selected: asText(context) ? 'text' : 'visualise',
    tabs: [{ key: 'text', label: 'Steps' }, { key: 'visualise', label: 'Visualise' }],
    onSelect: async (k) => {
      if ((k === 'text') === asText(context)) return;
      context.data.settings = { ...(context.data.settings || {}), stepsView: k };
      context.act.render();
      await saveSettings({ stepsView: k }).catch(() => {});
    },
  });
}

// ------------------------------------------------------------------ in Build: a flow

const day = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };

// A route by the question that sets it apart and its answer, in the procedure's words.
function routeName(flow, r) {
  if (!r.path.length) return 'Every case';
  const words = new Map(flattenSteps(flow.procedure.doc).map(({ step }) => [step.id, step.text]));
  const last = r.path.at(-1);
  return `${words.get(last.step) || last.step} ${last.answer}`;
}

// The look of a graph with one or more paths on it: a route (as a path every page on it took), one case, or all.
function pathsLook(graph, paths, { many = false } = {}) {
  const counts = pathCounts(graph, paths);
  const most = Math.max(1, ...Object.values(counts.edges));
  const nodes = {};
  const edges = {};
  for (const x of graph.nodes) {
    const n = counts.nodes[x.id];
    if (!n.cases) nodes[x.id] = { away: true };
    else if (many && x.type === 'page') nodes[x.id] = { note: `${plural(n.cases, 'case')}${n.byHand ? `, ${n.byHand} manually` : ''}` };
  }
  for (const e of graph.edges) {
    const n = counts.edges[e.id];
    edges[e.id] = n ? { route: true, width: many ? 1.5 + (5 * n) / most : 3, ...(many ? { note: String(n) } : {}) } : { away: true };
  }
  return { nodes, edges };
}

// Visit counts on a graph flow (lib/counts.js countsOnGraph()): each page's count, and edges as thick as their share.
function countsLook(graph, flow, doc) {
  const { nodes: n, edges: e } = countsOnGraph(graph, flow, doc);
  const most = Math.max(1, ...Object.values(e));
  const nodes = {};
  const edges = {};
  for (const x of graph.nodes) if (x.type === 'page') nodes[x.id] = n[x.id] ? { note: `${n[x.id].reached} reached${n[x.id].byHand ? `, ${n[x.id].byHand} by hand` : ''}` } : { away: true };
  for (const x of graph.edges) edges[x.id] = e[x.id] ? { route: true, width: 1.5 + (5 * e[x.id]) / most, note: String(e[x.id]) } : { away: true };
  return { nodes, edges };
}

// The visit counts a graph flow can show: this computer's for its procedure, and a file loaded (tools/merge-counts.mjs).
function countsFor(context, flow) {
  if (!isGraphFlow(flow) || typeof flow.procedure?.id !== 'string' || !countsAvailable(context.data.policy)) return null;
  const here = context.data.visitCounts?.procedures?.[flow.procedure.id] || null;
  const file = visUi.countsFile[flow.id] || null;
  const which = visUi.counts[flow.id] || '';
  return { here, file, which, doc: which === 'here' ? here : which === 'file' ? file : null };
}

const merge = (a, b) => {
  const out = { nodes: { ...a.nodes }, edges: { ...a.edges } };
  for (const [k, v] of Object.entries(b.nodes || {})) out.nodes[k] = { ...(out.nodes[k] || {}), ...v };
  for (const [k, v] of Object.entries(b.edges || {})) out.edges[k] = { ...(out.edges[k] || {}), ...v };
  return out;
};

const STATE_WORDS = { grounded: 'Grounded', made: 'Made and tested', notVisited: 'Not visited yet', todo: 'Not made yet', warn: 'Has a warning', problem: 'Needs fixing' };

/**
 * A flow in Build as a graph: each page's state (grounded, not visited yet, needing fixing), a route of a flow made
 * from a procedure, and the paths cases took. openPage(id) opens a page in the Flow builder.
 */
// status: false draws the steps plain, for a flow only looked at (a library's): whether its pages are made and tested
// is about a copy on this computer, so it isn't shown.
export function flowShown(context, flow, issues, { status = true } = {}) {
  const graph = flowGraph(flowItems(flow), flow.fields);
  const routes = routesOfFlow(flow);
  const proc = !!routes;
  const of = (level) => new Set(issues.filter((i) => i.level === level && i.pageId).map((i) => i.pageId));
  const [todo, errors, warns] = [of('todo'), of('error'), of('warn')];
  const stateOf = (p) => (todo.has(p.id) ? 'notVisited' : errors.has(p.id) ? 'problem' : warns.has(p.id) ? 'warn' : pageGrounded(flow, p) ? 'grounded' : 'todo');
  const states = Object.fromEntries(flow.pages.map((p) => [p.id, stateOf(p)]));
  let look = { nodes: status ? Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { state }])) : {}, edges: {} };
  // A route chosen: its pages, and the way through the questions it answers.
  // A graph's pages are grounded one by one: no route to choose.
  const byRoute = proc && routes.length > 1 && !routes.some((r) => r.page);
  const route = byRoute ? routes.find((r) => r.key === visUi.route[flow.id]) : null;
  if (route) look = merge(look, pathsLook(graph, [{ answers: route.path.map((x) => ({ field: x.field, value: x.answer })), steps: route.pages.map((id) => ({ id, how: 'done' })) }]));
  // Cases: every case's path kept on this computer for this flow, or one of them.
  const kept = (context.data.processLog || []).filter((l) => pathOfFlow(l.path, flow));
  const which = visUi.cases[flow.id] || '';
  const shown = which === 'all' ? kept : kept.filter((l) => l.case_id === which);
  if (shown.length) look = merge(look, pathsLook(graph, shown.map((l) => l.path), { many: which === 'all' }));
  const counts = countsFor(context, flow);
  if (counts?.doc) look = merge(look, countsLook(graph, flow, counts.doc));
  return {
    graph, look, label: `${flow.name || 'The flow'} as a graph`, title: flow.name || 'Untitled flow',
    describe: (x) => (status && x.type === 'page' ? STATE_WORDS[states[x.id]] || '' : ''),
    details: (x) => flow.pages.find((p) => p.id === x.id)?.step?.text || '',
    // What the colours mean: those the flow shows.
    legend: !status ? [] : [['grounded', proc ? 'Grounded' : 'Made'], ['notVisited', 'Not visited yet'], ['todo', 'Not made yet'], ['warn', 'Has a warning'], ['problem', 'Needs fixing']]
      .filter(([st]) => Object.values(states).includes(st)).map(([st, words]) => [`s-${st}`, words]),
    states, routes, route, kept, which, counts,
  };
}

/**
 * A flow in Build as a graph (flowShown()), with a route and the cases to show on it, and the step chosen under it.
 * status: false for a library's flow (see flowShown()).
 */
export function flowVisual(context, flow, issues, { openPage, status = true }) {
  const { act } = context;
  const shown = flowShown(context, flow, issues, { status });
  const { graph, states, routes, route, kept, which, counts } = shown;
  const proc = !!routes;
  const selected = graph.nodes.some((x) => x.id === visUi.selected[flow.id]) ? visUi.selected[flow.id] : null;
  const select = (id) => { visUi.selected[flow.id] = id; act.render(); };
  const grounded = proc ? routes.filter((r) => r.grounded).length : 0;
  const byRoute = proc && routes.length > 1 && !routes.some((r) => r.page);
  return h('div', { class: 'stack', style: 'gap:8px', 'data-key': 'vis-flow' },
    byRoute ? h('label', { class: 'field' }, `Routes: ${grounded} of ${routes.length} grounded`,
      h('select', { 'data-key': 'vis-route', value: route?.key || '', onchange: (e) => { visUi.route[flow.id] = e.target.value || null; act.render(); } },
        h('option', { value: '' }, 'Show every route'),
        routes.map((r) => h('option', { value: r.key }, `${r.grounded ? '✓' : '○'} ${routeName(flow, r)}`)))) : null,
    kept.length ? h('label', { class: 'field' }, 'Cases that used it',
      h('select', { 'data-key': 'vis-cases', value: which, onchange: (e) => { visUi.cases[flow.id] = e.target.value; act.render(); } },
        h('option', { value: '' }, 'Don’t show cases'),
        h('option', { value: 'all' }, `All ${plural(kept.length, 'case')}`),
        [...kept].reverse().map((l) => h('option', { value: l.case_id }, `${day(l.ended)} · ${l.outcome}${l.path.grounding ? ' · grounded a route' : ''}${l.path.steps.some((s) => s.how === 'byHand') ? ' · manually' : ''}`)))) : null,
    counts ? countsChoice(context, flow, counts) : null,
    graphView({ key: `flow-${flow.id}`, ...shown, selected, onSelect: select, onOpen: () => openShown(status ? { kind: 'flow', id: flow.id } : { kind: 'libflow', id: flow.id }, shown) }),
    selected ? flowNodeCard(context, flow, graph, selected, status ? states : {}, { openPage }) : Paragraph({ muted: true }, 'Choose a step to see it whole.'));
}

// Visit counts to draw: none, this computer's, or a file of counts (one caseworker's, or added up). A file is read
// here and kept only while the sidebar is open.
function countsChoice(context, flow, counts) {
  const { act } = context;
  const load = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    f.text().then((t) => {
      const doc = JSON.parse(t);
      const errors = countsFileErrors(doc);
      if (errors.length) throw new Error(errors[0]);
      const mine = doc.procedures[flow.procedure.id];
      if (!mine) throw new Error('it has no counts for this flow’s procedure');
      visUi.countsFile[flow.id] = { ...mine, files: doc.ids.length };
      visUi.counts[flow.id] = 'file';
      announce(`Showing ${plural(mine.cases, 'case')} of visit counts`);
      act.render();
    }).catch((err) => announce(`Couldn’t read that file: ${err.message}`));
  };
  return h('div', { class: 'stack', style: 'gap:4px', 'data-key': 'vis-counts' },
    h('label', { class: 'field' }, 'Visit counts',
      h('select', { 'data-key': 'vis-counts-which', value: counts.which, onchange: (e) => { visUi.counts[flow.id] = e.target.value; act.render(); } },
        h('option', { value: '' }, 'Don’t show counts'),
        counts.here ? h('option', { value: 'here' }, `This computer, since the last file: ${plural(counts.here.cases, 'case')}`) : null,
        counts.file ? h('option', { value: 'file' }, `The file loaded: ${plural(counts.file.cases, 'case')} from ${plural(counts.file.files, 'file')}`) : null)),
    h('label', { class: 'field' }, 'Load a counts file',
      h('input', { type: 'file', accept: '.json,application/json', 'data-key': 'vis-counts-file', onchange: load })));
}

function flowNodeCard(context, flow, graph, id, states, { openPage }) {
  const x = graph.nodes.find((n) => n.id === id);
  if (x.type === 'question') {
    const out = graph.edges.filter((e) => e.source === id);
    return h('section', { class: 'card stack', style: 'gap:4px', 'data-key': 'vis-detail' },
      h('b', {}, x.name),
      h('ul', { class: 'plain stack', style: 'gap:2px' }, out.map((e) => h('li', {}, h('b', {}, e.label), ' → ', nameOf(graph, e.target)))));
  }
  const p = flow.pages.find((q) => q.id === id);
  return h('section', { class: 'card stack', style: 'gap:6px', 'data-key': 'vis-detail' },
    h('div', { class: 'ctx-head' }, h('span', { class: 'pill' }, ROLES[p.role]), h('strong', {}, p.name), !states[id] ? null : h('span', { class: `pill ${states[id] === 'grounded' ? 'ok' : states[id] === 'problem' ? 'bad' : states[id] === 'warn' ? 'warn' : ''}`.trim() }, (flow.procedure && STATE_WORDS[states[id]]) || (states[id] === 'grounded' ? 'Made' : STATE_WORDS[states[id]]))),
    p.step?.text ? Paragraph({ style: 'white-space:pre-wrap' }, p.step.text) : null,
    sourceLinks(context, pageSources(flow, p), 'vis-sources'),
    openPage ? Button({ size: 's', 'data-key': 'vis-open-page', style: 'align-self:flex-start', onclick: () => openPage(id) }, 'Open in the Flow builder') : null);
}

const nameOf = (graph, id) => { const x = graph.nodes.find((n) => n.id === id); return x?.type === 'end' ? 'the end' : x?.type === 'question' ? x.name : x?.name || id; };

// ------------------------------------------------------------------ on the Case tab: a case's steps

/**
 * A case's steps as a graph: done, not needed, by hand, the open one, and the way the case has gone so far. The
 * open step's card goes under it, as it does in the list. status: { id: stepStatus() }.
 */
export function caseShown(context, { steps, status, cur }) {
  const { data, lib } = context;
  const c = data.case;
  const graph = flowGraph(stepItems(lib), lib.fields);
  const byHand = new Set(Array.isArray(c.byHand) ? c.byHand : []);
  const nodes = {};
  let hand = false;
  for (const s of steps) {
    const st = status[s.id];
    if (s.notVisited && byHand.has(s.id)) hand = true;
    nodes[s.id] = {
      state: st === 'done' ? (s.notVisited && hand ? 'byHand' : 'done') : st === 'skipped' ? 'notNeeded' : s.notVisited ? 'notVisited' : null,
      current: cur?.step.id === s.id,
    };
  }
  const so = pathsLook(graph, [pathOf(c, lib, (s) => status[s.id])]);
  const look = { nodes, edges: Object.fromEntries(Object.entries(so.edges).filter(([, v]) => v.route).map(([k]) => [k, { route: true, width: 3 }])) };
  return {
    graph, look, label: 'This case’s steps as a graph', title: 'This case’s steps',
    describe: (x) => ({ done: 'done', byHand: 'done manually', notNeeded: 'not needed', notVisited: 'no automation yet' }[nodes[x.id]?.state] || (nodes[x.id] ? 'to do' : '')),
    details: (x) => steps.find((s) => s.id === x.id)?.text || '',
    legend: caseLegend(nodes),
  };
}

/**
 * A case's steps as a graph (caseShown()). The open step's card goes under it, as it does in the list.
 */
export function caseVisual(context, { steps, status, cur, body }) {
  const { ui, data, act } = context;
  const c = data.case;
  const shown = caseShown(context, { steps, status, cur });
  const i = cur ? steps.indexOf(cur.step) : -1;
  return h('div', { class: 'stack', style: 'gap:8px', 'data-key': 'steps-visual' },
    graphView({
      key: `case-${c.id}`, ...shown, centre: cur?.step.id || null,
      onSelect: (id) => { if (!steps.some((s) => s.id === id)) return; ui.view.step = id; act.render(); if (steps.find((s) => s.id === id)?.role === 'input') void act.refresh?.(); },
      onOpen: () => openShown({ kind: 'case', id: c.id }, shown),
    }),
    cur ? h('section', { class: 'vis-step stack', style: 'gap:6px', 'aria-labelledby': 'vis-step-title', 'data-key': 'vis-step' },
      h('h4', { id: 'vis-step-title', style: 'margin:0' }, `${i + 1}. ${cur.step.name}`),
      body) : null);
}

// What the colours mean on the Case tab: only those the case's graph shows.
const CASE_KEYS = [['done', 's-done', 'Done'], ['current', 'current', 'Open'], ['byHand', 's-byHand', 'Manually'], ['notNeeded', 's-notNeeded', 'Not needed'], ['notVisited', 's-notVisited', 'No automation yet']];
function caseLegend(nodes) {
  const shown = new Set(Object.values(nodes).flatMap((n) => [n.state, n.current ? 'current' : null]));
  return CASE_KEYS.filter(([k]) => shown.has(k)).map(([, cls, words]) => [cls, words]);
}

// ------------------------------------------------------------------ a procedure

/**
 * A procedure's steps as a graph, whose nodes show their whole words. A step chosen that has an address in the
 * procedure's source offers it. key names it in the page.
 */
export function procedureShown(doc) {
  return { graph: procedureGraph(doc), look: {}, label: `${doc.name || 'The procedure'} as a graph`, title: doc.name || 'Procedure', legend: [] };
}

/** source: { from, id } of the procedure, to follow it in a tab of its own. */
export function procedureVisual(context, doc, key, source = null) {
  const shown = procedureShown(doc);
  const { graph } = shown;
  const id = visUi.selected[`proc-${key}`];
  const step = id ? flattenSteps(doc).find(({ step: st }) => st.id === id)?.step || null : null;
  const n = step ? graph.nodes.find((x) => x.id === id)?.n : null;
  return h('div', { class: 'stack', style: 'gap:8px', 'data-key': `vis-proc-${key}` },
    graphView({
      key: `proc-${key}`, ...shown, selected: step ? id : null, onSelect: (x) => { visUi.selected[`proc-${key}`] = x; context.act.render(); },
      onOpen: source ? () => openShown({ kind: 'proc', ...source }, shown) : null,
    }),
    step && isStepUrl(step.url) ? h('div', { class: 'row', 'data-key': `vis-proc-source-${key}` }, h('b', {}, `Step ${n}`), sourceButton(context, step.url, 'vis-proc-source')) : null);
}
