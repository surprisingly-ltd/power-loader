// The Templates tab, in Build: every page and form the flows use (a template is what Power Loader knows about
// one page or one form: where it is, and which values it reads from it or puts into it), what each reads or
// fills, and which flows use it, with links both ways. Read-only: a template is changed in a flow's page editor,
// where its links go. Each flow carries its own copy of a template; the tab gathers the copies that are the same
// one and says when two flows' copies differ. See lib/flows.js templatesOf().
import { h, plural, announce, describeError } from '../ui/dom.js';
import { allowed } from '../lib/access.js';
import { ROLES, flowFromLibrary, flowFromLibraryPage, templatesOf } from '../lib/flows.js';
import { updateFlows } from '../lib/core.js';
import { flowPageHere, openFlowAt } from './flows.js';
import { Button, Paragraph } from '../ui/components.js';

export const templateUi = { open: null, search: '' };

const keyOf = (t) => `${t.kind}:${t.id}`;
const safe = (s) => String(s).replace(/[^\w-]+/g, '_').slice(0, 80);

/** Open the Templates tab at a template: a page of a flow by its page, or a template's own id. */
export function openTemplate(context, { flow, page }) {
  const { templates } = templatesOf({ lib: context.data.lib, flows: context.data.flows });
  const t = templates.find((x) => x.uses.some((u) => u.flowId === flow.id && u.pageId === page.id));
  templateUi.open = t ? keyOf(t) : null;
  context.act.setTab('templates');
}

// The flows that use a template, once each, with the step they use it at.
const flowsOf = (t) => {
  const seen = new Map();
  for (const u of t.uses) if (!seen.has(u.flowId)) seen.set(u.flowId, u);
  return [...seen.values()];
};

function useLink(context, u) {
  const label = `${u.stepNumber ? `Step ${u.stepNumber} of ` : ''}${u.flowName}`;
  return Button({
    variant: 'link', size: 's', 'data-key': `tpl-use-${safe(u.flowId)}-${safe(u.pageId)}`,
    onclick: () => openFlowAt(context, u),
  }, label, u.library ? h('span', { class: 'muted' }, ' (library)') : null);
}

function row(context, t, here) {
  const n = t.values.length;
  const uses = flowsOf(t).map((u) => useLink(context, u));
  return h('div', { class: 'fcard flow', 'data-key': `tpl-${safe(keyOf(t))}` },
    h('span', { class: 'nm' },
      Button({ variant: 'link', 'data-key': `tpl-open-${safe(keyOf(t))}`, onclick: () => { templateUi.open = keyOf(t); context.act.render(); } }, t.name),
      here ? h('span', { class: 'pill acc', style: 'margin-left:6px', 'data-key': 'tpl-here' }, 'This page') : null),
    h('span', { class: 'meta' }, t.system !== undefined
      // A form in an external application: copied across by hand, nothing to test.
      ? `${ROLES.external} · copies ${plural(n, 'value')}${t.required ? `, ${t.required} required` : ''}${t.differs ? ' · flows’ copies differ' : ''}`
      : `${t.kind === 'form' ? `Fills ${plural(n, 'box', 'boxes')}${t.required ? `, ${t.required} required` : ''}` : `Reads ${plural(n, 'value')}`} · ${t.tested ? 'tested on this computer' : 'not tested on this computer'}${t.differs ? ' · flows’ copies differ' : ''}`),
    // One use to a line when there are more: the links are long, and a comma between them would start a line.
    uses.length > 1
      ? h('div', { class: 'meta stack', style: 'gap:0;align-items:flex-start' }, 'Used in', uses)
      : h('span', { class: 'meta' }, 'Used in ', uses));
}

function grouped(context, list, here) {
  const hosts = [...new Set(list.map((t) => t.host || 'No address'))];
  return hosts.map((host) => [
    h('h4', { class: 'fsec' }, host),
    h('div', { class: 'stack', style: 'gap:6px' }, list.filter((t) => (t.host || 'No address') === host).map((t) => row(context, t, here === keyOf(t)))),
  ]);
}

async function makeFlowFrom(context, x) {
  try {
    const flow = x.kind === 'form' ? flowFromLibrary(context.data.lib, [x.id]) : flowFromLibraryPage(context.data.lib, x.id);
    await updateFlows((list) => { list.push(flow); });
    await context.act.reload();
    announce(`Made the flow ${flow.name} from ${x.name}. Change it here.`);
    await openFlowAt(context, { flowId: flow.id, pageId: null });
  } catch (e) { announce(describeError(e)); }
}

function detail(context, t, here) {
  const { act, data } = context;
  const go = t.address && !t.address.includes('*') && !t.address.includes('{') ? t.address : '';
  const can = go && (!data.access || allowed(data.access, go, 'navigate').ok);
  return [
    Button({ icon: 'back', variant: 'link', size: 's', 'data-key': 'tpl-back', style: 'align-self:flex-start', onclick: () => { templateUi.open = null; act.render(); } }, 'All templates'),
    h('div', { class: 'card stack', style: 'gap:6px', 'data-key': 'tpl-detail' },
      h('div', { class: 'ctx-head' }, h('span', { class: 'pill' }, t.kind === 'form' ? 'Form' : 'Page'), h('strong', {}, t.name), here ? h('span', { class: 'pill acc', 'data-key': 'tpl-here' }, 'This page') : null),
      t.system !== undefined ? Paragraph({}, ROLES.external, t.system ? [': ', h('b', {}, t.system)] : null) : Paragraph({}, 'Address: ', h('code', {}, t.address || 'none yet')),
      Paragraph({ muted: true }, `${t.from === 'library' ? `From your library${t.version ? `, ${t.version}` : ''}` : 'Made on this computer'}${t.system !== undefined ? '' : ` · ${t.tested ? 'tested on this computer' : 'not tested on this computer'}`}`),
      go ? Button({ icon: 'external', size: 's', 'data-key': 'tpl-go', style: 'align-self:flex-start', disabled: !can, title: can ? undefined : 'Power Loader doesn’t open this address: the site rules block it', onclick: () => act.openUrl(go) }, 'Go to this page') : null,
      h('h4', {}, t.kind === 'form' ? 'What it fills' : 'What it reads'),
      t.values.length ? h('ul', { class: 'plain', 'data-key': 'tpl-values' }, t.values.map((v) => h('li', {}, v.label, h('span', { class: 'muted' }, ` · ${v.key}`))))
        : Paragraph({ muted: true }, t.system !== undefined ? 'No fields yet.' : t.kind === 'form' ? 'No boxes yet: the flow’s form isn’t made.' : 'Nothing yet.'),
      h('h4', {}, 'The flows that use it'),
      h('ul', { class: 'plain', 'data-key': 'tpl-uses' }, t.uses.map((u) => h('li', {}, useLink(context, u)))),
      t.differs ? h('div', { class: 'notice warn', 'data-key': 'tpl-differs' },
        Paragraph({}, h('b', {}, 'The flows’ copies differ. '), 'Each flow carries its own copy of this template.'),
        h('ul', { class: 'plain' }, t.differences.map((d) => h('li', {}, d)))) : null,
      Paragraph({ muted: true }, 'To change what it reads or fills, open it in a flow: the change is that flow’s.')),
  ];
}

/** The Templates tab. */
export function renderTemplates(context) {
  const { data, ui } = context;
  const { templates, notInFlow } = templatesOf({ lib: data.lib, flows: data.flows });
  // With a case open and the page in view, the template for this page is marked.
  let here = null;
  if (data.case && /^https?:/.test(ui.page?.url || '')) {
    const t = templates.find((x) => x.kind === 'page' && x.id === ui.info?.profile?.id) || templates.find((x) => x.kind === 'form' && x.id === ui.info?.formId);
    if (t) here = keyOf(t);
    else {
      for (const x of templates) {
        const flow = (data.flows || []).find((f) => x.uses.some((u) => u.flowId === f.id));
        if (flow && x.uses.some((u) => flowPageHere(flow, ui.page.url)?.id === u.pageId)) { here = keyOf(x); break; }
      }
    }
  }
  const open = templateUi.open && templates.find((t) => keyOf(t) === templateUi.open);
  if (open) return detail(context, open, here === keyOf(open));
  const q = templateUi.search.trim().toLowerCase();
  const match = (t) => !q || t.name.toLowerCase().includes(q) || (t.host || '').toLowerCase().includes(q);
  const pages = templates.filter((t) => t.kind === 'page' && match(t));
  const forms = templates.filter((t) => t.kind === 'form' && match(t));
  const loose = notInFlow.filter(match);
  return [
    h('div', { class: 'stack' },
      h('h2', { class: 'start-title' }, 'Templates'),
      Paragraph({ muted: true }, 'A template is what Power Loader knows about one page or one form: where it is, and which values it reads from it or puts into it. Flows are made of them. This list is read-only: change a template in the flow that uses it.')),
    h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('label', { class: 'sr', for: 'tpl-search' }, 'Search templates'),
      h('input', { type: 'search', id: 'tpl-search', 'data-key': 'tpl-search', placeholder: 'Search by name or system', value: templateUi.search, oninput: (e) => { templateUi.search = e.target.value; context.act.render(); } })),
    h('div', { class: 'sec-title' }, h('span', {}, `Pages · ${pages.length}`), h('span', {}, 'what a flow reads')),
    pages.length ? grouped(context, pages, here) : Paragraph({ muted: true }, 'No pages.'),
    h('div', { class: 'sec-title' }, h('span', {}, `Forms · ${forms.length}`), h('span', {}, 'what a flow fills')),
    forms.length ? grouped(context, forms, here) : Paragraph({ muted: true }, 'No forms.'),
    loose.length ? [
      h('div', { class: 'sec-title' }, h('span', {}, `Not in a flow · ${loose.length}`), h('span', {}, 'in your library')),
      Paragraph({ muted: true }, 'A case is always a run of a flow, so these can’t be used on their own.'),
      h('div', { class: 'stack', style: 'gap:6px', 'data-key': 'tpl-loose' }, loose.map((x) => h('div', { class: 'fcard flow', 'data-key': `tpl-loose-${safe(`${x.kind}:${x.id}`)}` },
        h('span', { class: 'nm' }, x.name),
        h('span', { class: 'meta' }, `${x.kind === 'form' ? 'Form' : 'Page'}${x.host ? ` · ${x.host}` : ''}`),
        h('span', { class: 'acts' }, Button({ size: 's', 'data-key': `tpl-make-${safe(`${x.kind}:${x.id}`)}`, onclick: () => makeFlowFrom(context, x) }, 'Make a flow from it'))))),
    ] : null,
  ];
}
