// Where a step is written in its procedure: the address each procedure step has in its source (its `url`), for a
// caseworker or an author to refer back to. Opened in a new tab beside the one in use (act.openReference), which
// keeps the page they're working on. Nothing here may import sidebar.js or flows.js.
import { h } from '../ui/dom.js';
import { Button } from '../ui/components.js';

const opener = (act) => (url) => (act.openReference || act.openUrl)(url);

/** One button that opens a step's place in the procedure. key: its data-key. */
export function sourceButton(context, url, key) {
  return Button({
    icon: 'external', variant: 'link', size: 's', 'data-key': key, style: 'align-self:flex-start', title: url,
    onclick: () => opener(context.act)(url),
  }, 'Open in the procedure');
}

/**
 * Where a page's or a step's procedure steps are written: sources, [{ text, url }]. One address is one button. More
 * are folded under *In the procedure*, each with its step's words whole and its own button. null with none.
 */
export function sourceLinks(context, sources, key) {
  if (!Array.isArray(sources) || !sources.length) return null;
  if (sources.length === 1) return sourceButton(context, sources[0].url, key);
  return h('details', { class: 'sources', 'data-key': key },
    h('summary', {}, `In the procedure · ${sources.length} steps`),
    h('ol', { class: 'plain stack', style: 'gap:6px;margin-top:6px' }, sources.map((x, i) => h('li', { class: 'stack', style: 'gap:2px' },
      h('span', { style: 'white-space:pre-wrap' }, x.text),
      sourceButton(context, x.url, `${key}-${i}`)))));
}
