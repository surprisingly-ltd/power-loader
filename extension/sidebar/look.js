// What the AI would get of the page in the tab, checked on the page itself (docs/plans/procedures.md, *Privacy*).
// Instead of the redaction preview's dialog, the page shows it (lib/agent.js, showPreview()): everything sent
// tinted, each value sent as a placeholder covered by that placeholder's name, each value found but sent as written
// outlined; text the person selects there can be redacted too. The pane's card says the same in words, and lets it
// in or not; Show the exact text opens the dialog on the same choices. Two kinds:
// - a look (the assistant reading the page, open_page or /tab/): the request is the page's text, so each value is
//   drawn exactly where it is;
// - a template request (make_template): the request is the page's reduced HTML, with the procedure step and the
//   page's title and address, so each value is drawn wherever its words are on the page, and the exact HTML is in
//   the dialog.
// A request with exactly the content of one already let in in this conversation isn't asked about again, and nor is
// a template request on a page the person has just let in, unchanged: their choices there carry over, and it goes
// without asking when nothing in it would be sent as written that they didn't see sent as written there. When
// the page can't show it (the page no longer shows what was read, the real-time privacy filter is on, the privacy
// model is required and not ready), the dialog is shown as before. Either way lib/ai/boundary.js approves the
// payload, from the state the person left: the page only draws what it is told, and what it sends back (a value
// clicked, text to redact) the pane checks, and the settings may refuse.
import { h, plural, announce, describeError } from '../ui/dom.js';
import { Button, Paragraph, Tag } from '../ui/components.js';
import { CATEGORIES } from '../lib/pii.js';
import { ask as askTab } from '../lib/core.js';
import { filterSettings } from '../lib/page-filter.js';
import { canSwitch, OFF_BY } from './privacy.js';

// The look on the page now, if any: { id, tab, state, review, dialog, page, offset, match, changed, gone }.
export const lookUi = { current: null };

const noHash = (u) => String(u || '').split('#')[0];
const categoryLabel = (f) => CATEGORIES[f.category]?.label || 'Value';
/** A placeholder as the page and the card name it: its kind and its number in this request (Name 1, Email 2). */
export const placeholderName = (f) => `${categoryLabel(f)} ${String(f.ref || '').split('.').pop()}`;
const textParts = (r) => r.parts.filter((p) => p.kind !== 'image');

// Every place a value's words are in the page's text, without overlaps: the longer value first.
function wherever(page, findings) {
  const taken = [];
  const out = [];
  for (const f of [...findings].sort((a, b) => b.text.length - a.text.length)) {
    for (let at = page.indexOf(f.text); at >= 0 && f.text; at = page.indexOf(f.text, at + f.text.length)) {
      const end = at + f.text.length;
      if (taken.some(([a, b]) => at < b && end > a)) continue;
      taken.push([at, end]);
      out.push({ f, start: at, end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

// The findings on the page, as offsets into its own text: exactly (a look's text starts with the address's shape),
// or by their words (a template request).
function spansOf(look) {
  const r = look.review(look.state);
  const settings = look.state.context.settings;
  const placed = look.match
    ? wherever(look.page, [...new Map(textParts(r).flatMap((p) => p.findings).map((f) => [f.key, f])).values()])
    : r.parts[0].findings.filter((f) => f.start >= look.offset).map((f) => ({ f, start: f.start - look.offset, end: f.end - look.offset }));
  const spans = placed.map(({ f, start, end }) => ({
    key: f.key, start, end, redact: f.redact, label: f.redact ? placeholderName(f) : categoryLabel(f), toggle: canSwitch(f, settings),
  }));
  return { r, spans };
}

const tell = (look, msg) => askTab(look.tab.id, { ...msg, id: look.id });
const sync = (look) => tell(look, { type: 'powerloader:previewUpdate', spans: spansOf(look).spans }).catch(() => {});
// What a request would send, exactly: the same content let in once isn't asked about again in a conversation. Each
// request's placeholders carry a namespace of its own, so they are compared without it.
const sentKey = (state, r) => JSON.stringify([state.purpose, r.parts.map((p) => [p.id, String(p.sent).split(`ref:${state.ns}.`).join('ref:.')])]);

/**
 * The presenter for a request built from the page in the tab (previewBeforeSend's present): shown on the page,
 * with the pane's card to decide. tab: the tab; page: its text as pageText() gives it, now; ask(pending): shows the
 * card and resolves with the person's answer; context(): the sidebar's context now; match: a template request
 * (its values drawn by their words); approved: a Set, for the conversation, of what has been let in; pages: a Map,
 * for the conversation, of the pages let in from the tab (address → { page, decided, extra }).
 */
export function lookPresenter({ tab, page, ask, context, match = false, approved = null, pages = null }) {
  return async (state, { review, dialog }) => {
    const where = noHash(tab.url);
    const before = match && typeof page === 'string' ? pages?.get(where) : null;
    // The same page as the person let in, unchanged: what they chose there, here too.
    if (before && before.page === page) {
      for (const x of before.extra) if (!state.extra.some((y) => y.text === x.text)) state.extra.push({ ...x });
      for (const f of textParts(review(state)).flatMap((p) => p.findings)) {
        if (before.decided.has(f.text) && before.decided.get(f.text) !== f.redact) state.over[f.key] = before.decided.get(f.text);
      }
    }
    const r0 = review(state);
    const part = state.parts.length === 1 ? state.parts[0] : null;
    const offset = match ? 0 : part && part.kind === 'text' && typeof page === 'string' ? part.text.length - page.length : -1;
    const shows = typeof page === 'string' && offset >= 0 && !r0.blocked && !r0.images && !filterSettings(context().data.settings).on;
    // Exactly what was let in before: not asked again (a required model not ready still says why, in the dialog).
    if (approved?.has(sentKey(state, r0)) && !r0.blocked && !r0.needsAck) return true;
    const look = { id: crypto.randomUUID(), tab, state, review, dialog, page, offset, match, changed: false, gone: false };
    const decide = async (ok) => {
      if (!ok) return ok;
      const r = review(state);
      approved?.add(sentKey(state, r));
      // What the person let in of this page: their choices, for a template request on it next.
      if (pages && typeof page === 'string') {
        const decided = new Map(pages.get(where)?.page === page ? pages.get(where).decided : []);
        for (const f of textParts(r).flatMap((p) => p.findings)) decided.set(f.text, f.redact);
        pages.set(where, { page, decided, extra: state.extra.map((x) => ({ ...x })) });
      }
      return ok;
    };
    // Nothing new to see: everything sent as written here was seen sent as written on this page.
    if (before && before.page === page && !r0.blocked && !r0.needsAck && !r0.images
      && textParts(r0).flatMap((p) => p.findings).every((f) => f.redact || before.decided.get(f.text) === false)) return decide(true);
    // The dialog, as before, where the page can't show it.
    if (!shows) return decide(await dialog(state, { review }));
    try {
      const words = match ? { title: 'Highlighted: what the AI gets to make the template', note: 'Personal details are covered by what it gets in their place. The page is paused while you check it: click any text to redact it. Decide in the Power Loader sidebar.', sent: 'Sent: the AI makes the template now' } : null;
      await tell(look, { type: 'powerloader:previewShow', text: page, spans: spansOf(look).spans, words });
    } catch {
      return decide(await dialog(state, { review }));
    }
    lookUi.current = look;
    let ok = false;
    try {
      ok = (await ask({ kind: 'look', look })) === true;
      return decide(ok);
    } finally {
      lookUi.current = null;
      // Said on the page for a moment, then the page is as it was.
      tell(look, { type: 'powerloader:previewEnd', outcome: ok ? 'sent' : 'cancelled' }).catch(() => {});
    }
  };
}

const findingOf = (look, key) => textParts(look.review(look.state)).flatMap((p) => p.findings).find((x) => x.key === key);

function toggle(look, key, render) {
  const f = findingOf(look, key);
  if (!f) return;
  // Something the person redacted themselves, sent as written again: simply not redacted, as before they chose it.
  if (f.by === 'you' && f.redact) {
    look.state.extra = look.state.extra.filter((x) => x.text !== f.text);
    delete look.state.over[key];
    announce(`${f.text}: not redacted`);
    void sync(look);
    render();
    return;
  }
  if (!canSwitch(f, look.state.context.settings)) { announce('Your organisation doesn’t allow sending this as written', { error: true }); return; }
  look.state.over[key] = !f.redact;
  announce(`${f.text}: ${f.redact ? 'sent as written' : 'redacted'}`);
  void sync(look);
  render();
}

// Text the person selected on the page, to redact: added as the dialog's Redact something else adds it.
function addRedaction(look, text, render) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length < 2 || t.length > 200) return;
  if (!look.state.extra.some((x) => x.text === t)) look.state.extra.push({ text: t, category: 'reference' });
  // Redacted, even where the settings would have sent it as written.
  const f = textParts(look.review(look.state)).flatMap((p) => p.findings).find((x) => x.text === t && x.by === 'you');
  if (f && !f.redact) look.state.over[f.key] = true;
  announce(`${t}: redacted`);
  void sync(look);
  render();
}

/** A message from the page the look is on: a value clicked, text to redact, or the page changed. Anything else is ignored. */
export function onLookMessage(msg, sender, render) {
  const look = lookUi.current;
  if (!look || msg?.id !== look.id || sender?.tab?.id !== look.tab.id) return;
  if (msg.type === 'powerloader:previewToggle' && typeof msg.key === 'string') toggle(look, msg.key, render);
  else if (msg.type === 'powerloader:previewRedact' && typeof msg.text === 'string') addRedaction(look, msg.text, render);
  else if (msg.type === 'powerloader:previewChanged') {
    look.changed = true;
    if (msg.gone) look.gone = true;
    render();
  }
}

/** The card's heading, by the kind of request. */
export const lookHeading = (look) => (look.match ? 'Check what the AI gets to make the template' : 'Check what the assistant will read');

/** The pane's card for a look: what the page shows, in words, and the choice. said(text): the person's answer, logged. */
export function lookCard(context, p, { card, title, said }) {
  const look = p.look;
  const render = () => context.act.render();
  const { r, spans } = spansOf(look);
  const s = look.state.context.settings;
  const model = look.state.context.model;
  const onPage = new Set(spans.map((x) => x.key));
  const unique = new Map();
  for (const f of textParts(r).flatMap((x) => x.findings)) { const u = unique.get(f.key); if (u) u.n++; else unique.set(f.key, { ...f, n: 1 }); }
  const all = [...unique.values()];
  const covered = all.filter((f) => f.redact);
  const plain = all.filter((f) => !f.redact);
  const here = context.ui.page;
  const moved = look.gone || !here || here.id !== look.tab.id || noHash(here.url) !== noHash(look.tab.url);
  const answer = (ok) => { said(ok ? (look.match ? 'Sent the template request.' : 'Sent it the page in my tab.') : (look.match ? 'Didn’t send the template request.' : 'Didn’t send it the page.')); p.resolve(ok); };
  const exact = async () => {
    const sent = await look.dialog(look.state, { review: look.review });
    if (sent) { answer(true); return; }
    void sync(look);
    render();
  };
  const show = (f) => tell(look, { type: 'powerloader:previewFocus', key: f.key }).then((ok) => { if (!ok) announce('It isn’t on the page as it is now'); }, (e) => announce(describeError(e)));
  const kind = (f) => h('select', {
    'aria-label': `Kind of value: ${f.text}`, class: 'as-look-kind',
    onchange: (e) => { const x = look.state.extra.find((y) => y.text === f.text); if (x) { x.category = e.target.value; void sync(look); render(); } },
  }, Object.entries(CATEGORIES).map(([k, c]) => h('option', { value: k, selected: k === f.category }, c.label)));
  const row = (f) => h('li', { class: 'as-look-item' },
    onPage.has(f.key) && !moved
      ? Button({ variant: 'link', size: 's', class: 'as-look-value', 'data-key': f.redact ? undefined : 'as-look-plain-value', title: 'Show it on the page', onclick: () => show(f) }, f.text)
      : h('b', { class: 'as-look-value', 'data-key': f.redact ? undefined : 'as-look-plain-value' }, f.text),
    f.n > 1 ? h('span', { class: 'muted' }, ` ×${f.n}`) : null,
    h('span', { class: 'muted' }, f.redact ? ` → ${placeholderName(f)}` : ` · ${categoryLabel(f)}`),
    // What the person redacted from the page: which kind of value it is, for its placeholder's name.
    f.by === 'you' ? [' ', kind(f)] : null,
    canSwitch(f, s) ? Button({ variant: 'link', size: 's', 'data-key': `as-look-switch-${f.key}`, onclick: () => toggle(look, f.key, render) }, f.redact ? 'Send as written' : 'Redact') : null);
  const list = (key, heading, items, open) => (items.length ? h('details', { 'data-key': key, open },
    h('summary', {}, `${heading} (${items.length})`), h('ul', { class: 'as-look-list' }, items.map(row))) : null);
  const address = look.match ? null : r.parts[0].sent.split('\n')[0].replace(/^The page at /, '');
  const others = look.match ? textParts(r).filter((x) => x.kind !== 'html' && x.id !== 'form').map((x) => (x.label || x.id).replace(/\s*\(.*\)$/, '').toLowerCase()) : [];
  const live = !moved && !look.changed;
  return card(
    title,
    look.match
      ? Paragraph({ class: 'as-ask-text' }, `To make this ${r.parts.some((x) => x.kind === 'html') ? 'page’s template, the AI gets its structure and words' : 'form’s template, the AI gets its boxes’ labels and options, not what’s typed in'}, highlighted in your tab. Personal details are covered by the placeholder it gets in their place, and Power Loader puts the real value back on this computer.`)
      : Paragraph({ class: 'as-ask-text' }, 'What the assistant would read of this page is highlighted in your tab. Personal details are covered by the placeholder it gets in their place, and Power Loader puts the real value back on this computer.'),
    address ? Paragraph({ muted: true, size: 's', 'data-key': 'as-look-address' }, 'It also sees the page’s address as its shape: ', h('code', {}, address)) : null,
    others.length ? Paragraph({ muted: true, size: 's', 'data-key': 'as-look-also' }, `With it: ${others.join(', ')}. Show the exact ${r.parts.some((x) => x.kind === 'html') ? 'HTML' : 'text'} to read it all.`) : null,
    h('div', { class: 'row', style: 'gap:6px' },
      Tag({ colour: 'purple' }, `${plural(r.counts.redacted, 'value')} redacted`),
      plain.length ? Tag({ colour: 'yellow' }, `${plain.length} sent as written`) : null),
    moved ? h('div', { class: 'notice warn', 'data-key': 'as-look-moved' }, 'Your tab has moved on, so the highlights are gone. Show the exact text to check what would be sent, and send it from there.')
      : look.changed ? h('div', { class: 'notice warn', 'data-key': 'as-look-changed' }, 'This page changed after it was read. What would be sent is what was read before: show the exact text to check it, and send it from there.') : null,
    model.off ? h('div', { class: 'notice warn' }, `The on-device privacy model is switched off ${OFF_BY[model.offBy] || ''}. Names and addresses that aren’t in the case may be missed: look through the page.`)
      : !model.ready ? h('div', { class: 'notice warn' }, 'The on-device model isn’t ready, so names and addresses that aren’t in the case may be missed: look through the page.') : null,
    list('as-look-plain', 'Sent as written', plain, true),
    list('as-look-covered', 'Redacted', covered, false),
    live ? Paragraph({ muted: true, size: 's', 'data-key': 'as-look-hint' }, `The page is paused while you check it, so nothing on it is pressed by mistake. Click any text on it to redact it, or select part of it.${all.some((f) => canSwitch(f, s)) ? ' Click a covered value to send it as written.' : ''}`) : null,
    h('div', { class: 'row' },
      // Let in only what was seen: when the page no longer shows it, from the exact text.
      Button({ variant: 'magic', size: 's', 'data-key': 'as-look-send', disabled: !live, title: live ? undefined : 'Show the exact text to check it first', onclick: () => answer(true) }, 'Send it'),
      Button({ size: 's', 'data-key': 'as-look-exact', onclick: exact }, look.match && r.parts.some((x) => x.kind === 'html') ? 'Show the exact HTML' : 'Show the exact text'),
      Button({ variant: 'link', size: 's', 'data-key': 'as-look-cancel', onclick: () => answer(false) }, 'Don’t send it')));
}
