// Visualise: a graph from lib/visualise.js drawn with Cytoscape.js and its dagre layout (vendor/cytoscape/), in
// any page: the sidebar's Case tab and Build. Drag or scroll to move around it, Ctrl and scroll (or pinch) to zoom,
// and the buttons under it zoom, fit and open it in a tab of its own. Choosing a node calls onSelect(id). Cytoscape is loaded
// the first time a graph is drawn. Beside the canvas, a list of buttons, one for each node, is what a keyboard or
// screen reader moves through: the node of the button focused is shown chosen on the graph.
import { h } from './dom.js';
import { Button } from './components.js';

const graphs = new Map(); // key → { el, cy, shape, look, selected, onSelect }
let loading = null;
const load = () => (loading ||= Promise.all([import('../vendor/cytoscape/cytoscape.esm.min.mjs'), import('../vendor/cytoscape/cytoscape-dagre.min.mjs')]).then(([c, d]) => {
  const cytoscape = c.default;
  cytoscape.use(d.default);
  return cytoscape;
}));

const ROLE_WORDS = { guide: 'Visit', input: 'Clip', output: 'Fill', email: 'Email', document: 'Document', external: 'Copy across', scan: 'Scan', fetch: 'Fetch' };
const KIND_WORDS = { visit: 'Visit', read: 'Read', note: 'Note', check: 'Check', decide: 'Decide', fill: 'Fill', email: 'Email', document: 'Document', wait: 'Wait', other: 'Do' };

/**
 * The words on a node: its number and what it is, then its name; a step of a procedure, or a page named from a
 * procedure's words and not renamed (its name is in its instructions), has the whole words (never cut).
 */
export function nodeLabel(x) {
  if (x.type === 'start') return 'Start';
  if (x.type === 'end') return 'End';
  if (x.type === 'question') return x.name;
  if (x.type === 'decision') return `${x.n} · ${x.text}`;
  if (x.type === 'step') return `${x.n} · ${KIND_WORDS[x.kind] || 'Do'}\n${x.text}`;
  const name = String(x.name || '');
  const cut = name.replace(/…$/, '').trim();
  const words = x.text && cut && x.text.replace(/\s+/g, ' ').includes(cut) ? x.text : name;
  return `${x.n} · ${x.wait ? `Wait ${x.wait} days` : ROLE_WORDS[x.role] || 'Step'}${x.cut ? ' · The flow stops here for now' : ''}\n${words}`;
}

const css = (name, fallback) => {
  const v = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '';
  return v || fallback;
};

function style() {
  const c = {
    text: css('--text', '#0b0c0c'), muted: css('--muted', '#505a5f'), border: css('--border', '#b1b4b6'), bg: css('--panel', '#ffffff'), surface: css('--surface', '#f3f2f1'),
    accent: css('--accent', '#1d70b8'), ok: css('--ok', '#00703c'), okSoft: css('--ok-soft', '#cce2d8'), danger: css('--danger', '#d4351c'), amber: css('--amber', '#f47738'),
    magic: css('--magic', '#4c2c92'), magicSoft: css('--magic-soft', '#dbd5e9'), focus: css('--focus', '#ffdd00'), font: css('--font', 'Helvetica, Arial, sans-serif'),
  };
  return [
    { selector: 'node', style: {
      label: 'data(label)', 'text-wrap': 'wrap', 'text-max-width': 220, 'text-valign': 'center', 'text-halign': 'center', 'font-size': 16, 'font-family': c.font,
      color: c.text, 'background-color': c.bg, 'border-width': 1.5, 'border-color': c.border, shape: 'round-rectangle', width: 240, height: 'label', padding: 10,
    } },
    { selector: 'node.t-start, node.t-end', style: { shape: 'ellipse', width: 64, height: 32, padding: 0, 'background-color': c.surface, color: c.muted } },
    { selector: 'node.t-question, node.t-decision', style: { shape: 'round-diamond', 'background-color': c.magicSoft, 'border-color': c.magic, width: 260, padding: 34, 'text-max-width': 180 } },
    { selector: 'node.r-email, node.r-document, node.r-external', style: { shape: 'round-tag' } },
    { selector: 'node.r-output', style: { 'border-width': 2.5 } },
    { selector: 'node.s-grounded, node.s-done', style: { 'border-color': c.ok, 'background-color': c.okSoft } },
    { selector: 'node.s-todo', style: { 'border-style': 'dashed', 'border-color': c.muted, 'background-color': c.surface, color: c.muted } },
    { selector: 'node.s-notVisited', style: { 'border-style': 'dashed', 'border-color': c.border, 'background-color': c.surface, color: c.muted } },
    { selector: 'node.s-byHand', style: { 'border-style': 'dashed', 'border-color': c.amber, 'border-width': 2 } },
    { selector: 'node.s-warn', style: { 'border-color': c.amber, 'border-width': 2.5 } },
    { selector: 'node.s-problem', style: { 'border-color': c.danger, 'border-width': 2.5 } },
    { selector: 'node.s-notNeeded, node.away', style: { opacity: 0.4 } },
    // Where the flow stops for now (docs/plans/graph-procedures.md): a double border.
    { selector: 'node.cut', style: { 'border-style': 'double', 'border-width': 5 } },
    { selector: 'node.current', style: { 'border-color': c.accent, 'border-width': 4 } },
    { selector: 'node:selected', style: { 'overlay-color': c.focus, 'overlay-opacity': 0.45, 'overlay-padding': 6 } },
    { selector: 'edge', style: {
      width: 'data(width)', 'line-color': c.border, 'target-arrow-color': c.border, 'target-arrow-shape': 'triangle', 'curve-style': 'taxi', 'taxi-direction': 'downward',
      label: 'data(label)', 'font-size': 16, 'font-family': c.font, color: c.text, 'text-background-color': c.bg, 'text-background-opacity': 1, 'text-background-padding': 2, 'text-wrap': 'wrap', 'text-max-width': 180,
    } },
    // Going back: dashed, curving back up beside the steps it goes back over (docs/plans/procedure-loops.md).
    { selector: 'edge.back', style: { 'line-style': 'dashed', 'curve-style': 'unbundled-bezier', 'control-point-distances': 'data(bend)', 'control-point-weights': 0.5 } },
    { selector: 'edge.route', style: { 'line-color': c.accent, 'target-arrow-color': c.accent } },
    { selector: 'edge.away', style: { opacity: 0.35 } },
  ];
}

// Elements for Cytoscape: each node and edge with its label and the classes that draw its state.
function elements(graph, look) {
  const nodes = graph.nodes.map((x) => {
    const l = look.nodes?.[x.id] || {};
    const label = nodeLabel(x) + (l.note ? `\n${l.note}` : '');
    return { group: 'nodes', data: { id: x.id, label }, classes: [`t-${x.type}`, x.role ? `r-${x.role}` : '', l.state ? `s-${l.state}` : '', l.current ? 'current' : '', l.away ? 'away' : '', x.cut ? 'cut' : ''].filter(Boolean).join(' ') };
  });
  // Where branches join again, the edges into the join are long; the others are kept short (dagre's weight), so a
  // branch's steps sit by the question they answer, not down by the step they rejoin at.
  const into = new Map();
  for (const e of graph.edges) into.set(e.target, (into.get(e.target) || 0) + 1);
  const edges = graph.edges.map((e) => {
    const l = look.edges?.[e.id] || {};
    const label = [e.label, e.rows ? `a row for each ${e.rows}` : '', l.note].filter(Boolean).join(' · ');
    return { group: 'edges', data: { id: e.id, source: e.source, target: e.target, label, width: l.width || 1.5, weight: e.back ? 0 : into.get(e.target) > 1 ? 1 : 8, ...(e.back ? { bend: -120 } : {}) }, classes: [e.back ? 'back' : '', l.route ? 'route' : '', l.away ? 'away' : ''].filter(Boolean).join(' ') };
  });
  return [...nodes, ...edges];
}

const shapeOf = (graph) => JSON.stringify([graph.nodes.map((x) => [x.id, nodeLabel(x)]), graph.edges.map((e) => [e.id, e.source, e.target, e.label, !!e.back]), graph.nodes.filter((x) => x.cut).map((x) => x.id)]);

// Scroll moves around the graph; Ctrl and scroll (a pinch, on a touchpad) zooms where the pointer is. At an edge
// of the graph, scroll goes on to the page, so the sidebar still scrolls past it.
function onWheel(g, e) {
  const { cy } = g;
  if (!cy) return;
  if (e.ctrlKey) {
    e.preventDefault();
    const r = g.el.getBoundingClientRect();
    cy.zoom({ level: cy.zoom() * (e.deltaY < 0 ? 1.1 : 1 / 1.1), renderedPosition: { x: e.clientX - r.left, y: e.clientY - r.top } });
    return;
  }
  const bb = cy.elements().renderedBoundingBox();
  const w = g.el.clientWidth;
  const ht = g.el.clientHeight;
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  const dx = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;
  const room = (d, lo, hi, size) => (d > 0 ? Math.max(0, Math.min(d, hi - size + 16)) : Math.min(0, Math.max(d, lo - 16)));
  const y = room(dy, bb.y1, bb.y2, ht);
  const x = room(dx, bb.x1, bb.x2, w);
  if (!x && !y) return;
  e.preventDefault();
  cy.panBy({ x: -x, y: -y });
}

// The canvas fills the window's height below it, down to the tools under it and the sidebar's footer: never less
// than 340px. A page of its own (.big-graph) sizes it in CSS.
const MIN_HEIGHT = 340;
function fill(g) {
  const el = g.el;
  if (el.closest('.big-graph') || typeof window === 'undefined' || !window.innerHeight) return;
  const top = el.getBoundingClientRect().top + window.scrollY;
  const tools = el.nextElementSibling?.offsetHeight || 0;
  const foot = document.querySelector('.sb-foot')?.offsetHeight || 0;
  const height = Math.max(MIN_HEIGHT, Math.floor(window.innerHeight - top - tools - foot - 24));
  if (el.style.height === `${height}px`) return;
  el.style.height = `${height}px`;
  g.cy?.resize();
}
let resizing = false;
function onResize() {
  if (resizing) return;
  resizing = true;
  requestAnimationFrame(() => { resizing = false; for (const g of graphs.values()) if (g.el?.isConnected) fill(g); });
}

function sync(key) {
  const g = graphs.get(key);
  if (!g?.el?.isConnected) return;
  fill(g);
  if (!fill.listening && typeof window !== 'undefined') { fill.listening = true; window.addEventListener('resize', onResize); }
  if (!g.cy) {
    // A page with no canvas to draw on (jsdom, the tests' page): the list of nodes is all there is there.
    if (g.mounting || g.failed || typeof globalThis.CanvasRenderingContext2D === 'undefined') return;
    g.mounting = true;
    load().then((cytoscape) => {
      g.mounting = false;
      if (!g.el?.isConnected || g.cy) return;
      try {
        g.cy = cytoscape({ container: g.el, elements: [], style: style(), userZoomingEnabled: false, boxSelectionEnabled: false, autoungrabify: true, minZoom: 0.15, maxZoom: 2.5 });
      } catch {
        g.failed = true; // no canvas (a test's page): the list of nodes still works
        return;
      }
      g.cy.on('tap', 'node', (ev) => g.onSelect?.(ev.target.id()));
      g.el.addEventListener('wheel', (e) => onWheel(g, e), { passive: false });
      g.drawn = null;
      sync(key);
    }, () => { g.mounting = false; g.failed = true; });
    return;
  }
  const { cy } = g;
  if (g.drawn !== g.shape) {
    // Drawn before, here: the steps changed. Where the person had moved and zoomed to stays.
    const kept = g.drawn ? { zoom: cy.zoom(), pan: { ...cy.pan() } } : null;
    cy.elements().remove();
    cy.add(elements(g.graph, g.look));
    // Laid out without the edges back, so the steps stay in their order; those are drawn over it.
    cy.elements().not('edge.back').layout({ name: 'dagre', rankDir: 'TB', nodeSep: 30, rankSep: 44, edgeSep: 12, fit: false, edgeWeight: (edge) => edge.data('weight') }).run();
    // Readable from the start: as near full size as the window's width lets a step be, at the chosen node, or
    // with the start at the top.
    const first = cy.$id(g.selected || g.centre || '');
    if (kept) { cy.zoom(kept.zoom); cy.pan(kept.pan); }
    else cy.zoom(Math.min(1, Math.max(0.5, (g.el.clientWidth - 24) / 270)));
    g.recentre = false;
    if (kept) { /* left where it was */ } else if (first.length) cy.center(first);
    else {
      const s = cy.$id('start');
      const z = cy.zoom();
      if (s.length) cy.pan({ x: g.el.clientWidth / 2 - s.position('x') * z, y: 16 - (s.position('y') - s.height() / 2) * z });
    }
    g.drawn = g.shape;
    g.lookDrawn = JSON.stringify(g.look);
  } else if (g.lookDrawn !== JSON.stringify(g.look)) {
    for (const el of elements(g.graph, g.look)) {
      const x = cy.$id(el.data.id);
      if (!x.length) continue;
      x.classes(el.classes);
      x.data(el.data);
    }
    g.lookDrawn = JSON.stringify(g.look);
  }
  // The node to keep in view (the open step) moved: brought into view when it is off the graph's window.
  if (g.recentre && g.centre) {
    g.recentre = false;
    const x = cy.$id(g.centre);
    const p = x.length ? x.renderedPosition() : null;
    if (p && (p.x < 0 || p.y < 0 || p.x > g.el.clientWidth || p.y > g.el.clientHeight)) cy.animate({ center: { eles: x }, duration: 200 });
  }
  cy.$(':selected').unselect();
  if (g.selected) {
    const x = cy.$id(g.selected);
    if (x.length) {
      x.select();
      // Bring it into view when it's off the graph's window.
      const p = x.renderedPosition();
      if (p.x < 0 || p.y < 0 || p.x > g.el.clientWidth || p.y > g.el.clientHeight) cy.animate({ center: { eles: x }, duration: 200 });
    }
  }
}

/**
 * The graph, with its controls and the list of its nodes. key: names this graph in the page, so it is drawn once
 * and kept across re-renders. graph: from lib/visualise.js. look: { nodes: { id: { state, current, away, note } },
 * edges: { id: { route, away, width, note } } }: state is one of grounded, done, todo, notVisited, byHand, warn,
 * problem, notNeeded. describe(node): what the node's button says to a screen reader, after its words.
 * selected: the chosen node's id, marked. centre: a node to keep in view, unmarked (the open step). onSelect(id). legend: what the colours mean here, as [[class, words]].
 * onOpen: given, a New tab button calls it, to open the graph larger in a tab of its own.
 */
export function graphView({ key, graph, look = {}, selected = null, centre = null, onSelect, label, describe = () => '', legend = [], onOpen = null }) {
  const g = graphs.get(key) || {};
  graphs.set(key, g);
  if (centre !== g.centre) g.recentre = true;
  Object.assign(g, { graph, look, selected, centre, onSelect, shape: shapeOf(graph) });
  queueMicrotask(() => sync(key));
  const ref = (el) => {
    if (!el) return;
    if (g.el !== el) { g.cy?.destroy(); g.cy = null; g.el = el; g.drawn = null; }
    sync(key);
  };
  const zoom = (f) => { if (g.cy) g.cy.zoom({ level: g.cy.zoom() * f, renderedPosition: { x: g.el.clientWidth / 2, y: g.el.clientHeight / 2 } }); };
  const choosable = graph.nodes.filter((x) => x.type !== 'start' && x.type !== 'end');
  return h('div', { class: 'vis stack', style: 'gap:6px', 'data-key': `vis-${key}` },
    h('div', { class: 'vis-canvas', ref, role: 'img', 'aria-label': label, 'data-key': `vis-canvas-${key}` }),
    h('div', { class: 'row vis-tools', style: 'gap:6px' },
      Button({ size: 's', 'data-key': `vis-fit-${key}`, onclick: () => g.cy?.fit(g.cy.elements(), 12) }, 'Fit'),
      Button({ size: 's', 'data-key': `vis-in-${key}`, 'aria-label': 'Zoom in', onclick: () => zoom(1.25) }, '+'),
      Button({ size: 's', 'data-key': `vis-out-${key}`, 'aria-label': 'Zoom out', onclick: () => zoom(0.8) }, '−'),
      onOpen ? Button({ size: 's', icon: 'external', 'data-key': `vis-big-${key}`, onclick: onOpen }, 'New tab') : null,
      legend.length ? h('span', { class: 'vis-legend', 'aria-hidden': 'true' }, legend.map(([cls, words]) => h('span', { class: `vis-key ${cls}` }, words))) : null),
    h('ol', { class: 'sr', 'aria-label': `${label}: its steps` }, choosable.map((x) => h('li', {},
      Button({
        'data-key': `vis-node-${key}-${x.id}`, 'aria-current': x.id === (selected || centre) ? 'true' : undefined,
        onfocus: () => { if (g.cy) { g.cy.$(':selected').unselect(); const n = g.cy.$id(x.id); n.select(); g.cy.animate({ center: { eles: n }, duration: 150 }); } },
        onblur: () => { if (g.cy && g.selected !== x.id) g.cy.$id(x.id).unselect(); },
        onclick: () => onSelect?.(x.id),
      }, nodeLabel(x).replace(/\n/g, ': '), describe(x) ? `, ${describe(x)}` : '')))));
}

/** Forget a graph that isn't drawn any more. */
export function dropGraph(key) {
  const g = graphs.get(key);
  g?.cy?.destroy();
  graphs.delete(key);
}
