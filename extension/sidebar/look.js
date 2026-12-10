// The assistant's look at a page, checked on the page itself (docs/plans/procedures.md, *Privacy*). Instead of the
// redaction preview's dialog, the page in the tab shows what the assistant would read of it: everything tinted,
// each value it would get as a placeholder covered by that placeholder's name, each value sent as written outlined
// (lib/agent.js, showPreview()). The pane's card says the same in words, and lets it in or not; Show the exact text
// opens the dialog on the same choices. When the page can't show it (the page changed since it was read, the
// real-time privacy filter is on, the privacy model is required and not ready), the dialog is shown as before.
// Either way lib/ai/boundary.js approves the payload, from the state the person left: the page only draws what
// it is told, and a click on it only asks the pane to switch a value, which the settings may refuse.
import { h, plural, announce, describeError } from '../ui/dom.js';
import { Button, Paragraph, Tag } from '../ui/components.js';
import { CATEGORIES } from '../lib/pii.js';
import { ask as askTab } from '../lib/core.js';
import { filterSettings } from '../lib/page-filter.js';
import { canSwitch, OFF_BY } from './privacy.js';

// The look on the page now, if any: { id, tab, state, review, dialog, page, offset, changed, gone }.
export const lookUi = { current: null };

const noHash = (u) => String(u || '').split('#')[0];
const categoryLabel = (f) => CATEGORIES[f.category]?.label || 'Value';
/** A placeholder as the page and the card name it: its kind and its number in this request (Name 1, Email 2). */
export const placeholderName = (f) => `${categoryLabel(f)} ${String(f.ref || '').split('.').pop()}`;

// The findings on the page, as offsets into its own text (the request's text starts with the address's shape).
function spansOf(look) {
  const r = look.review(look.state);
  const settings = look.state.context.settings;
  const spans = r.parts[0].findings.filter((f) => f.start >= look.offset).map((f) => ({
    key: f.key, start: f.start - look.offset, end: f.end - look.offset, redact: f.redact,
    label: f.redact ? placeholderName(f) : categoryLabel(f), toggle: canSwitch(f, settings),
  }));
  return { r, spans };
}

const tell = (look, msg) => askTab(look.tab.id, { ...msg, id: look.id });
const sync = (look) => tell(look, { type: 'powerloader:previewUpdate', spans: spansOf(look).spans }).catch(() => {});

/**
 * The presenter for a page the assistant would read (previewBeforeSend's present): shown on the page, with the
 * pane's card to decide. tab: the tab it was read from; page: its text as read (pageText()); ask(pending): shows
 * the card and resolves with the person's answer; context(): the sidebar's context now.
 */
export function lookPresenter({ tab, page, ask, context }) {
  return async (state, { review, dialog }) => {
    const part = state.parts.length === 1 ? state.parts[0] : null;
    const offset = part && part.kind === 'text' && typeof page === 'string' ? part.text.length - page.length : -1;
    // The dialog, as before, where the page can't show it: a required model not ready says why, there.
    if (offset < 0 || review(state).blocked || filterSettings(context().data.settings).on) return dialog(state, { review });
    const look = { id: crypto.randomUUID(), tab, state, review, dialog, page, offset, changed: false, gone: false };
    try {
      await tell(look, { type: 'powerloader:previewShow', text: page, spans: spansOf(look).spans });
    } catch {
      return dialog(state, { review });
    }
    lookUi.current = look;
    let ok = false;
    try {
      ok = (await ask({ kind: 'look', look })) === true;
      return ok;
    } finally {
      lookUi.current = null;
      // Said on the page for a moment, then the page is as it was.
      tell(look, { type: 'powerloader:previewEnd', outcome: ok ? 'sent' : 'cancelled' }).catch(() => {});
    }
  };
}

function toggle(look, key, render) {
  const f = spansOf(look).r.parts[0].findings.find((x) => x.key === key);
  if (!f) return;
  if (!canSwitch(f, look.state.context.settings)) { announce('Your organisation doesn’t allow sending this as written', { error: true }); return; }
  look.state.over[key] = !f.redact;
  announce(`${f.text}: ${f.redact ? 'sent as written' : 'redacted'}`);
  void sync(look);
  render();
}

/** A message from the page the look is on: a value clicked, or the page changed. Anything else is ignored. */
export function onLookMessage(msg, sender, render) {
  const look = lookUi.current;
  if (!look || msg?.id !== look.id || sender?.tab?.id !== look.tab.id) return;
  if (msg.type === 'powerloader:previewToggle' && typeof msg.key === 'string') toggle(look, msg.key, render);
  else if (msg.type === 'powerloader:previewChanged') {
    look.changed = true;
    if (msg.gone) look.gone = true;
    render();
  }
}

/** The pane's card for a look: what the page shows, in words, and the choice. said(text): the person's answer, logged. */
export function lookCard(context, p, { card, title, said }) {
  const look = p.look;
  const render = () => context.act.render();
  const { r } = spansOf(look);
  const s = look.state.context.settings;
  const model = look.state.context.model;
  const unique = new Map();
  for (const f of r.parts[0].findings) { const u = unique.get(f.key); if (u) u.n++; else unique.set(f.key, { ...f, n: 1 }); }
  const all = [...unique.values()];
  const covered = all.filter((f) => f.redact);
  const plain = all.filter((f) => !f.redact);
  const address = r.parts[0].sent.split('\n')[0].replace(/^The page at /, '');
  const here = context.ui.page;
  const moved = look.gone || !here || here.id !== look.tab.id || noHash(here.url) !== noHash(look.tab.url);
  const answer = (ok) => { said(ok ? 'Let it read the page in my tab.' : 'Didn’t let it read the page.'); p.resolve(ok); };
  const exact = async () => {
    const sent = await look.dialog(look.state, { review: look.review });
    if (sent) { answer(true); return; }
    void sync(look);
    render();
  };
  const show = (f) => tell(look, { type: 'powerloader:previewFocus', key: f.key }).then((ok) => { if (!ok) announce('It isn’t on the page as it is now'); }, (e) => announce(describeError(e)));
  const row = (f) => h('li', { class: 'as-look-item' },
    f.start >= look.offset && !moved
      ? Button({ variant: 'link', size: 's', class: 'as-look-value', 'data-key': f.redact ? undefined : 'as-look-plain-value', title: 'Show it on the page', onclick: () => show(f) }, f.text)
      : h('b', { class: 'as-look-value' }, f.text),
    f.n > 1 ? h('span', { class: 'muted' }, ` ×${f.n}`) : null,
    h('span', { class: 'muted' }, f.redact ? ` → ${placeholderName(f)}` : ` · ${categoryLabel(f)}`),
    canSwitch(f, s) ? Button({ variant: 'link', size: 's', 'data-key': `as-look-switch-${f.key}`, onclick: () => toggle(look, f.key, render) }, f.redact ? 'Send as written' : 'Redact') : null);
  const list = (key, heading, items, open) => (items.length ? h('details', { 'data-key': key, open },
    h('summary', {}, `${heading} (${items.length})`), h('ul', { class: 'as-look-list' }, items.map(row))) : null);
  return card(
    title,
    Paragraph({ class: 'as-ask-text' }, 'What the assistant would read of this page is highlighted in your tab. Personal details are covered by the placeholder it gets in their place, and Power Loader puts the real value back on this computer.'),
    Paragraph({ muted: true, size: 's', 'data-key': 'as-look-address' }, 'It also sees the page’s address as its shape: ', h('code', {}, address)),
    h('div', { class: 'row', style: 'gap:6px' },
      Tag({ colour: 'purple' }, `${plural(r.counts.redacted, 'value')} redacted`),
      plain.length ? Tag({ colour: 'yellow' }, `${plain.length} sent as written`) : null),
    moved ? h('div', { class: 'notice warn', 'data-key': 'as-look-moved' }, 'Your tab has moved on, so the highlights are gone. Show the exact text to check what would be sent, and let it in from there.')
      : look.changed ? h('div', { class: 'notice warn', 'data-key': 'as-look-changed' }, 'This page changed after it was read. What would be sent is what was read before: show the exact text to check it, and let it in from there.') : null,
    model.off ? h('div', { class: 'notice warn' }, `The on-device privacy model is switched off ${OFF_BY[model.offBy] || ''}. Names and addresses that aren’t in the case may be missed: look through the page.`)
      : !model.ready ? h('div', { class: 'notice warn' }, 'The on-device model isn’t ready, so names and addresses that aren’t in the case may be missed: look through the page.') : null,
    list('as-look-plain', 'Sent as written', plain, true),
    list('as-look-covered', 'Redacted', covered, false),
    all.some((f) => canSwitch(f, s)) && !moved && !look.changed ? Paragraph({ muted: true, size: 's' }, 'Click a covered value on the page to send it as written, or an outlined one to redact it.') : null,
    h('div', { class: 'row' },
      // Let in only what was seen: when the page no longer shows it, from the exact text.
      Button({ variant: 'magic', size: 's', 'data-key': 'as-look-send', disabled: moved || look.changed, title: moved || look.changed ? 'Show the exact text to check it first' : undefined, onclick: () => answer(true) }, 'Let it in'),
      Button({ size: 's', 'data-key': 'as-look-exact', onclick: exact }, 'Show the exact text'),
      Button({ variant: 'link', size: 's', 'data-key': 'as-look-cancel', onclick: () => answer(false) }, 'Don’t let it in')));
}
