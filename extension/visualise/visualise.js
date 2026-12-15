// A graph from the sidebar in a tab of its own, to see it larger (lib/pages.js openGraph()). The sidebar keeps it
// up to date while it is open (sidebar/shown.js), and it is drawn again each time, kept where it was zoomed and
// moved to. Choosing a step shows its whole words.
import { h, rerender } from '../ui/dom.js';
import { Paragraph } from '../ui/components.js';
import { graphView, nodeLabel } from '../ui/visualise.js';
import { graphShown } from '../lib/pages.js';

let shown = null;
let selected = null;

function render() {
  if (!shown) return [h('h1', {}, 'Visualise'), Paragraph({}, 'This diagram has gone: open it again from the sidebar.')];
  if (shown.gone) return [h('h1', { 'data-key': 'big-title' }, shown.title || 'Visualise'), Paragraph({ 'data-key': 'big-gone' }, 'This isn’t in the sidebar any more: it was deleted, or its case ended.')];
  const x = selected ? shown.graph.nodes.find((n) => n.id === selected) : null;
  return [
    h('h1', { 'data-key': 'big-title' }, shown.title),
    graphView({
      key: 'big', graph: shown.graph, look: shown.look, selected: x ? selected : null, label: shown.label, legend: shown.legend,
      describe: (n) => shown.describe?.[n.id] || '',
      onSelect: (id) => { selected = id; draw(); },
    }),
    x ? h('section', { class: 'card stack', style: 'gap:4px', 'data-key': 'big-detail' },
      h('b', {}, nodeLabel(x).split('\n')[0]),
      Paragraph({ style: 'white-space:pre-wrap' }, shown.details?.[x.id] || nodeLabel(x).split('\n').slice(1).join('\n') || x.name || ''))
      : Paragraph({ muted: true }, 'Choose a step to see it whole.'),
  ];
}

function draw() {
  if (shown?.title) document.title = `${shown.title} – Power Loader`;
  rerender(document.getElementById('app'), render());
}

shown = await graphShown(new URLSearchParams(location.search).get('g'), (next) => { if (next) { shown = next; draw(); } });
draw();
