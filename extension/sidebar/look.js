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
import { Button, Info, Paragraph, Tag } from '../ui/components.js';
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

// The views of a page kept for a template request: its looks let in (another of its tabs open), most recent last.
export const VIEWS_KEPT = 4;

// A record's reference, as a system shows it: letters, then digits (HH-39455, CL-30417, UC-5025902).
const RECORD_REF = /^[A-Z]{1,4}[-/]?\d{3,}$/;
// The values beside a label a look knew of, by label: those beside one label only once ({ label: text }).
function labelledPairs(known = []) {
  const by = new Map();
  for (const k of known) if (k.label) by.set(k.label, by.has(k.label) ? null : k.text);
  return Object.fromEntries([...by].filter(([, t]) => t !== null));
}
// Labels of who is using the system, not whose record it is: the values beside them are the site's, on every page.
const STAFF_LABEL = /\b(?:signed in|logged in|log(?:ged)? on|user(?:name)?|officer|worker|caseworker|staff|team|assigned to|allocated to)\b/i;
// The same words as the label just before a value on its line.
const STAFF_BEFORE = new RegExp(`${STAFF_LABEL.source}(?:\\s+(?:as|by|to|in))?\\s*[:\\-–]?\\s*$`, 'i');
const staffOf = (known = []) => new Set(known.filter((k) => k.label && STAFF_LABEL.test(k.label)).map((k) => k.text));
// The values redacted in looks at the system's other addresses: its own words on every page (who is signed in, the
// team, today's date), which say nothing of whose record a page is.
function furnitureOf(pages, where) {
  const out = new Set();
  for (const [at, e] of pages || []) if (at !== where) for (const v of [e, ...(e.views || [])]) for (const x of v.redacted || []) out.add(x.text);
  return out;
}
/**
 * Whether an earlier view and a new look at one address are of the same record. When both show a record's reference,
 * they share one. Otherwise no label beside one value in both has different values ("Tenant": another name), the first
 * name on each that isn't staff is the same (a heading with the record's name), and they share a redacted value that
 * isn't the system's own words on every page (furnitureOf(), and what is beside a label of who is signed in).
 */
function sameRecord(v, now, furniture) {
  const refs = (list) => new Set(list.map((x) => x.text).filter((t) => RECORD_REF.test(t)));
  const [a, b] = [refs(v.redacted || []), refs(now.redacted)];
  if (a.size && b.size) return [...a].some((t) => b.has(t));
  if (Object.entries(v.pairs || {}).some(([l, t]) => Object.hasOwn(now.pairs, l) && now.pairs[l] !== t)) return false;
  if (v.name && now.name && v.name !== now.name) return false;
  const mine = new Set(now.redacted.map((x) => x.text).filter((t) => !furniture.has(t)));
  return (v.redacted || []).some((x) => mine.has(x.text));
}

/**
 * The presenter for a request built from the page in the tab (previewBeforeSend's present): shown on the page,
 * with the pane's card to decide. tab: the tab; page: its text as pageText() gives it, now; ask(pending): shows the
 * card and resolves with the person's answer; context(): the sidebar's context now; match: a template request
 * (its values drawn by their words); approved: a Set, for the conversation, of what has been let in; pages: a Map,
 * for the conversation, of the pages let in from the tab (address → { page, decided, extra, views }: views, each
 * look of the page at that address let in, { page, decided, extra }, most recent last).
 */
export function lookPresenter({ tab, page, ask, context, match = false, approved = null, pages = null }) {
  return async (state, { review, dialog }) => {
    const where = noHash(tab.url);
    const caseId = () => context().data?.case?.id || null;
    const before = match && typeof page === 'string' ? pages?.get(where) : null;
    const same = before && before.page === page;
    // The page's other views this request sends (a template request: lib/ai/tasks.js view1…): the card is shown.
    const sendsViews = state.parts.some((x) => /^view\d+$/.test(x.id));
    // What the person chose in the looks at this address and on this page as they let it in, unchanged: here too.
    // Redaction wins: a text redacted in any of them is redacted everywhere in this request, found here or not (a
    // view's labelled value isn't one of the page's now); a text is sent as written only if none redacted it.
    const sources = before ? [...before.views, ...(same ? [before] : [])] : [];
    const redacted = new Map(sources.flatMap((v) => v.redacted || []).map((x) => [x.text, x.category]));
    // Except inside the labels and headings where its look found it as one of the page's label words (notIn: a cell
    // "Employment" in "Employment status"); never a value of a person or a line's (lib/core.js labelWordCells()).
    const notIn = new Map();
    for (const x of sources.flatMap((v) => v.redacted || [])) {
      const was = notIn.has(x.text) ? notIn.get(x.text) : [];
      notIn.set(x.text, x.notIn?.length && was ? [...new Set([...was, ...x.notIn])] : null);
    }
    const plain = new Set(sources.flatMap((v) => [...v.decided].filter(([t, r]) => r === false && !redacted.has(t)).map(([t]) => t)));
    for (const x of sources.flatMap((v) => v.extra)) if (!state.extra.some((y) => y.text === x.text)) state.extra.push({ ...x });
    const found = new Set(textParts(review(state)).flatMap((x) => x.findings).map((f) => f.text));
    for (const [text, category] of redacted) if (!found.has(text) && !state.extra.some((y) => y.text === text)) state.extra.push({ text, category: CATEGORIES[category] ? category : 'reference', ...(notIn.get(text) ? { notIn: notIn.get(text) } : {}) });
    if (before) {
      for (const f of textParts(review(state)).flatMap((x) => x.findings)) {
        if (redacted.has(f.text) && !f.redact) state.over[f.key] = true;
        else if (plain.has(f.text) && f.redact) state.over[f.key] = false;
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
      // What the person let in of this page: their choices, for a template request on it next; a look is a view
      // of the page, which a template request on it sends too.
      if (pages && typeof page === 'string') {
        const prior = pages.get(where);
        const findings = textParts(r).flatMap((x) => x.findings);
        const decided = new Map(prior?.page === page ? prior.decided : []);
        for (const f of findings) decided.set(f.text, f.redact);
        // Each with the labels it isn't found inside, as the page's known value has them (lib/core.js knownFromLabelled()).
        const labelWord = new Map((state.context.known || []).filter((k) => k.notIn?.length).map((k) => [k.text, k.notIn]));
        const redactedNow = [...new Map([...(prior?.page === page ? prior.redacted || [] : []), ...findings.filter((f) => f.redact).map((f) => ({ text: f.text, category: f.category, ...(labelWord.has(f.text) ? { notIn: labelWord.get(f.text) } : {}) }))].map((x) => [x.text, x])).values()];
        const extra = state.extra.map((x) => ({ ...x }));
        let views = (prior?.views || []).filter((v) => match || v.page !== page);
        if (!match) {
          // Another case, or another person, at the same address (an app whose address doesn't change): its earlier
          // views go (sameRecord()).
          const pairs = labelledPairs(state.context.known);
          // Who is using the system: beside a label of it, or after one on its line ("Logged in as A. Worker",
          // "Officer: B. Officer"); never a name the staff word only follows ("Maria Kowalska · Rent team").
          const body = String(state.parts[0]?.text || '');
          const before = (i) => body.slice(body.lastIndexOf('\n', i - 1) + 1, i);
          const staff = new Set([...staffOf(state.context.known), ...findings.filter((f) => f.redact && Number.isFinite(f.start) && STAFF_BEFORE.test(before(f.start))).map((f) => f.text)]);
          const furniture = new Set([...furnitureOf(pages, where), ...staff]);
          // The first name on the page that isn't staff: whose record it is, when no label says so (a heading).
          const name = findings.find((f) => f.redact && f.category === 'person_name' && !furniture.has(f.text))?.text || null;
          views = views.filter((v) => v.caseId === caseId() && sameRecord(v, { redacted: redactedNow, pairs, name }, new Set([...furniture, ...(v.staff || [])])));
          views.push({ page, url: tab.url, caseId: caseId(), at: Date.now(), decided: new Map(decided), extra, redacted: redactedNow, pairs, name, staff: [...staff] });
        }
        pages.set(where, { page, decided, extra, redacted: redactedNow, views: views.slice(-VIEWS_KEPT) });
      }
      return ok;
    };
    // Nothing new to see: everything sent as written here was seen sent as written on this page as it was let in,
    // and no other view goes with it.
    if (same && !sendsViews && !r0.blocked && !r0.needsAck && !r0.images
      && textParts(r0).flatMap((x) => x.findings).every((f) => f.redact || plain.has(f.text))) return decide(true);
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
  const views = look.match ? r.parts.filter((x) => /^view\d+$/.test(x.id)) : [];
  const others = look.match ? textParts(r).filter((x) => x.kind !== 'html' && x.id !== 'form').map((x) => (x.label || x.id).replace(/\s*\(.*\)$/, '').toLowerCase()) : [];
  const live = !moved && !look.changed;
  return card(
    title,
    h('div', { class: 'with-info' },
      // The heading says what it is: here, only where to look and what's hidden.
      Paragraph({ class: 'as-ask-text' }, 'It’s highlighted in your tab. Personal details are swapped for placeholders.'),
      Info({ label: 'About what is sent' },
        look.match ? (r.parts.some((x) => x.kind === 'html') ? 'It gets the page’s structure and words. ' : 'It gets the form’s labels and options, not what’s typed in. ') : '',
        'Power Loader puts the real values back on this computer. ',
        live ? `The page is paused while you check it. Click or select text on it to redact it.${all.some((f) => canSwitch(f, s)) ? ' Click a covered value to send it as written.' : ''} ` : '',
        address ? [h('span', { 'data-key': 'as-look-address' }, 'It also sees the page’s address as its shape: ', h('code', {}, address)), '. '] : null,
        others.length ? h('span', { 'data-key': 'as-look-also' }, `With it: ${others.join(', ')}.`) : null)),
    // The page's other views that go too, which the tab can't show now: each by when it was let in.
    views.length ? Paragraph({ class: 'as-ask-text', 'data-key': 'as-look-views' }, `Also sends ${views.length === 1 ? 'an earlier view' : `${views.length} earlier views`} of this page you let it see${views.every((x) => /\(at [^)]+\)$/.test(x.label || '')) ? ` (${views.map((x) => x.label.replace(/^.*\(at |\)$/g, '')).join(', ')})` : ''}.`) : null,
    h('div', { class: 'row', style: 'gap:6px' },
      Tag({ colour: 'purple' }, `${plural(r.counts.redacted, 'value')} redacted`),
      plain.length ? Tag({ colour: 'yellow' }, `${plain.length} sent as written`) : null),
    moved ? h('div', { class: 'notice warn', 'data-key': 'as-look-moved' }, 'Your tab has moved on, so the highlights are gone. Show the exact text to check what would be sent, and send it from there.')
      : look.changed ? h('div', { class: 'notice warn', 'data-key': 'as-look-changed' }, 'This page changed after it was read. Show the exact text to check what would be sent, and send it from there.') : null,
    model.off ? h('div', { class: 'notice warn' }, `The on-device privacy model is switched off ${OFF_BY[model.offBy] || ''}. Names and addresses that aren’t in the case may be missed: look through the page.`)
      : !model.ready ? h('div', { class: 'notice warn' }, 'The on-device model isn’t ready, so names and addresses that aren’t in the case may be missed: look through the page.') : null,
    list('as-look-plain', 'Sent as written', plain, true),
    list('as-look-covered', 'Redacted', covered, false),
    live ? Paragraph({ muted: true, size: 's', 'data-key': 'as-look-hint' }, 'Click text on the page to redact it.') : null,
    h('div', { class: 'row' },
      // Let in only what was seen: when the page no longer shows it, from the exact text.
      Button({ variant: 'magic', size: 's', 'data-key': 'as-look-send', disabled: !live, title: live ? undefined : 'Show the exact text to check it first', onclick: () => answer(true) }, 'Send it'),
      Button({ size: 's', 'data-key': 'as-look-exact', onclick: exact }, look.match && r.parts.some((x) => x.kind === 'html') ? 'Show the exact HTML' : 'Show the exact text'),
      Button({ variant: 'link', size: 's', 'data-key': 'as-look-cancel', onclick: () => answer(false) }, 'Don’t send it')));
}
