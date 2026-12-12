// The full case page: Fields, Sources, Matrix and Activity views of the active case, and the calculator and
// timeline at full size. It replaces the sidebar while open, and "Back to the sidebar" returns to the tab,
// scroll position and control the caseworker came from.
/* global browser */
import '../lib/extract.js';
import '../lib/locators.js';
import { h, rerender, announce, copyText, describeError, plural, time, draftInput, clearDraft, drafts } from '../ui/dom.js';
import { tabList, tabPanel } from '../ui/tabs.js';
import { CaseEnded, caseLibrary, currentAccess, updateCase } from '../lib/core.js';
import { allowed } from '../lib/access.js';
import {
  caseKeys, caseLabel, caseText, clipValueState, contribution, decide, excludeValue, fieldState, fillStale, formProgress, isRequired, neededBy,
  restoreValue, setManual, settled, undecide, fromWords,
} from '../lib/case.js';
import { display, norm } from '../lib/fields.js';
import { itemWords } from '../lib/lists.js';
import { ACTIVITIES, allRows, exportRows, logEvent, toCsv } from '../lib/activity.js';
import { returnToSidebar } from '../lib/pages.js';
import { CASE_ENDED } from '../lib/teardown.js';
import { getPolicy } from '../lib/policy.js';
import { settingsUnderPolicy } from '../lib/ai/settings.js';
import { closeNote, guardClose } from '../sidebar/close-warning.js';
import { openFinish, openRemoveClip } from '../sidebar/case-dialogs.js';
import { conflictCard, shortUrl, whereFound } from '../sidebar/caseview.js';
import { installPresenter } from '../sidebar/privacy.js';
import { toolBlock, toolsShown } from '../sidebar/tools/tools.js';
import { Button, Paragraph } from '../ui/components.js';

export const ui = { view: 'fields', form: null, status: 'all', open: null, src: null, realLinks: false, fetched: null, step: null, field: null };
let data = {};

async function load() {
  const s = await browser.storage.local.get(['case', 'teardown', 'library', 'settings']);
  const c = s.case && !s.teardown ? s.case : null;
  let lib = null;
  try { lib = c ? caseLibrary(s.library, c) : null; } catch { lib = null; }
  const policy = await getPolicy().catch(() => ({ values: {}, locked: new Set() }));
  data = { case: c, lib, library: s.library, settings: settingsUnderPolicy(s.settings || {}, policy), policy };
}

export const act = {
  render: () => render(),
  async update(fn, done) {
    if (!data.case) return null;
    try {
      const out = await updateCase(data.case.id, fn);
      if (done) announce(typeof done === 'function' ? done(out) : done);
      return out;
    } catch (e) {
      announce(e instanceof CaseEnded || e.name === 'CaseEnded' ? 'That case has ended, so the change was dropped' : describeError(e));
      return null;
    } finally { await load(); render(); }
  },
  refresh: async () => { await load(); render(); },
  // A fetched source on a conflict card: what was read from it, here.
  openFetched: (clipId, field = null) => { Object.assign(ui, { view: 'fetched', fetched: clipId, step: null, field }); history.replaceState(null, '', '?view=fetched'); render(); showFetched(field); },
};
const VIEWS = ['fields', 'sources', 'fetched', 'matrix', 'activity', 'calc', 'timeline'];
// What the shared case components need. Events logged here are logged against the full case page.
const ctx = () => ({ data, lib: data.lib, act, ui, logPage: () => page });
const label = (k) => data.lib.fields[k]?.label || k;
const clipOf = (id) => data.case.clips.find((x) => x.id === id);
const page = { type: 'case-page' };

// Exclude or restore one source's value for a field, and log it.
function setExcluded(cl, k, on) {
  const d = data.lib.fields[k];
  return act.update((cs, l) => {
    (on ? excludeValue : restoreValue)(cs, cl.id, k);
    logEvent(cs, on ? 'exclude_source_value' : 'restore_source_value', { page, detail: l.fields[k].label });
  }, on ? `Excluded ${d.label} from ${cl.name}` : `${d.label} from ${cl.name} restored`);
}

// Worked out once per render and shared by every view: the case's keys, each field's state, which forms need it.
let view = null;
function viewOf() {
  const c = data.case;
  const lib = data.lib;
  const keys = caseKeys(c, lib);
  const states = Object.fromEntries(keys.map((k) => [k, fieldState(c, lib, k)]));
  const forms = Object.fromEntries(keys.map((k) => [k, neededBy(c, lib, k)]));
  return { keys, keySet: new Set(keys), states, forms, required: new Set(keys.filter((k) => isRequired(c, lib, k))), conflicts: keys.filter((k) => states[k].status === 'conflict') };
}
const inForm = (k) => !ui.form || view.forms[k]?.includes(ui.form);
const contrib = (cl, k) => contribution(data.case, data.lib, cl, k, { keys: view.keySet, state: view.states[k] });

// A link to where a value came from. Opens in a new tab: this page stays as it is.
function srcLink(cl) {
  if (!cl.url || !/^https?:/.test(cl.url)) return h('span', { class: 'muted' }, cl.kind === 'document' ? 'Read from a document' : cl.kind === 'region' ? 'Read from the screen' : '');
  return h('a', { class: 'srclink', href: cl.url, target: '_blank', rel: 'noopener', title: 'Open this source in a new tab' }, `${shortUrl(cl.url)} ↗`);
}
const kindLabel = (cl) => ({ page: `Page profile ${cl.profile?.id || ''} ${cl.profile?.version || ''}${cl.profile?.draft ? ' (your draft)' : ''}`, document: 'Document, read on this computer', region: 'Screen region, read on this computer', ai: 'AI extraction, redacted', fetch: `${cl.format === 'json' ? 'Data' : 'Page'} fetched by a step, page profile ${cl.profile?.id || ''} ${cl.profile?.version || ''}` }[cl.kind] || 'Source');

function statusPill(k, st) {
  if ((settled(st.status) || st.list) && !st.valid) return h('span', { class: 'pill bad' }, 'Needs fixing');
  // A list's value (lib/lists.js): how many rows have it.
  if (st.status === 'list') return h('span', { class: 'pill ok' }, plural(st.rows.filter((r) => r.value != null).length, 'row'));
  const req = view.required.has(k);
  const [cls, text] = { ok: ['ok', 'Gathered'], worked: ['ok', 'Worked out'], resolved: ['acc', 'You chose'], manual: ['acc', st.worked ? 'Changed by you' : 'Edited by you'], conflict: ['bad', 'Conflict'], missing: ['warn', req ? 'Missing, required' : 'Missing'] }[st.status];
  return h('span', { class: `pill ${cls}` }, text);
}

function bucket(st) {
  if (st.status === 'missing') return 'missing';
  if (st.status === 'conflict') return 'conflict';
  if (!st.valid) return 'fix';
  return st.status === 'manual' || st.status === 'resolved' ? 'edited' : 'done';
}

function formChips() {
  const c = data.case;
  return h('div', { class: 'chips', role: 'group', 'aria-label': 'Form' }, [['', 'All forms'], ...c.forms.map((f) => [f.id, data.lib.forms[f.id]?.name || f.id])].map(([id, l]) => Button({
    'data-key': `fc-${id || 'all'}`, 'aria-pressed': String((ui.form || '') === id), onclick: () => { ui.form = id || null; render(); },
  }, l)));
}

// ------------------------------------------------------------------ fields

function curatePanel(k, st) {
  const c = data.case;
  const d = data.lib.fields[k];
  const key = `cp-${k}`;
  const save = (value) => act.update((cs, l) => { setManual(cs, k, value); logEvent(cs, value ? 'edit_value' : 'clear_my_value', { page, detail: l.fields[k].label }); }, value ? `${d.label} saved` : `${d.label} cleared`);
  const choose = (value) => act.update((cs, l) => { decide(cs, l, k, value); logEvent(cs, st.status === 'conflict' ? 'resolve_conflict' : 'choose_value', { page, detail: l.fields[k].label }); }, `${d.label} decided`);
  const inUse = (cd) => settled(st.status) && cd.n === norm(d, st.value);
  const excludedHere = c.clips.filter((cl) => k in cl.values && c.excluded.includes(`${cl.id}:${k}`));
  const where = whereFound(data.lib, k);
  const own = d.options
    ? h('div', { class: 'row', role: 'group', 'aria-label': d.label }, d.options.map((o) => Button({ class: `sm${st.status === 'manual' && st.value === o ? ' primary' : ''}`, 'data-key': `${key}-${o}`, 'aria-pressed': String(st.status === 'manual' && st.value === o), onclick: () => save(o) }, o)))
    : h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      (() => { const el = draftInput(`${key}-own`, { type: 'text', id: `${key}-own`, 'aria-label': `Your value for ${d.label}`, value: c.manual[k] ?? (st.status === 'resolved' ? st.value : ''), 'aria-describedby': settled(st.status) && !st.valid ? `${key}-err` : undefined }, d.long ? 'textarea' : 'input'); if (d.long) el.rows = 3; return el; })(),
      Button({
        variant: 'primary', size: 's', 'data-key': `${key}-save`,
        onclick: () => { const v = (drafts.get(`${key}-own`) ?? c.manual[k] ?? '').trim(); clearDraft(`${key}-own`); return st.status === 'conflict' ? (v && choose(v)) : save(v); },
      }, st.status === 'conflict' ? 'Use' : 'Save'));
  return h('div', { class: 'curate' },
    h('div', { class: 'stack' },
      h('h4', {}, 'Found in sources'),
      st.reopened ? Paragraph({ class: 'notice warn' }, h('b', {}, 'The sources changed since you decided. '), `You chose ${display(d, st.previous)}. Decide again.`) : null,
      st.cands.map((cd, i) => h('div', { class: `cand${inUse(cd) ? ' on' : ''}` },
        h('div', { class: 'row between' }, h('b', {}, display(d, cd.value)),
          inUse(cd) ? h('span', { class: 'pill ok' }, 'In use') : Button({ size: 's', 'data-key': `${key}-use-${i}`, onclick: () => choose(cd.value) }, 'Use this value')),
        cd.sources.map((id) => clipOf(id)).filter(Boolean).map((cl) => h('div', { class: 'srcrow' },
          h('span', {}, `${cl.name} · clipped ${time(cl.capturedAt)}`), srcLink(cl),
          cl.quotes?.[k] ? h('q', {}, cl.quotes[k]) : null,
          Button({ variant: 'link', size: 's', 'data-key': `${key}-ex-${cl.id}`, onclick: () => setExcluded(cl, k, true) }, 'Exclude'))))),
      st.worked ? Paragraph({ 'data-key': `${key}-worked` }, `Worked out: ${display(d, st.worked.value)}${st.worked.reason ? `, ${st.worked.reason.replace(/^./, (ch) => ch.toLowerCase())}` : ''}${st.worked.from.length ? ` (from ${fromWords(c, data.lib, st.worked.from)})` : ''}`) : null,
      !st.cands.length && !st.worked ? Paragraph({ muted: true }, where.length ? `No source has this yet. It’s usually on ${where.join(' or ')}.` : 'No source has this yet.') : null,
      excludedHere.length ? [h('h4', { style: 'margin-top:4px' }, 'Excluded'), excludedHere.map((cl) => h('div', { class: 'srcrow ex' },
        h('s', {}, display(d, cl.values[k])), h('span', {}, `from ${cl.name}`), srcLink(cl),
        Button({ variant: 'link', size: 's', 'data-key': `${key}-re-${cl.id}`, onclick: () => setExcluded(cl, k, false) }, 'Restore')))] : null),
    h('div', { class: 'stack' },
      h('h4', {}, 'Your value'), own,
      settled(st.status) && !st.valid ? Paragraph({ class: 'error-text', id: `${key}-err` }, `Needs fixing: ${st.error}. It won’t be filled until it’s fixed.`) : null,
      Paragraph({ muted: true }, 'Your value overrides the sources and is marked “Edited by you”.'),
      st.status === 'manual' ? Button({ icon: 'trash', size: 's', 'data-key': `${key}-back`, style: 'align-self:flex-start', onclick: () => { clearDraft(`${key}-own`); save(''); } }, 'Remove my value') : null,
      st.status === 'resolved' ? Button({ icon: 'undo', size: 's', 'data-key': `${key}-change`, style: 'align-self:flex-start', onclick: () => act.update((cs) => undecide(cs, k), `${d.label} is open again`) }, 'Undo my choice') : null));
}

function fieldsView() {
  const c = data.case;
  const lib = data.lib;
  const keys = view.keys.filter(inForm);
  const { states } = view;
  const excluded = new Set(c.excluded);
  const counts = { all: keys.length, missing: 0, conflict: 0, fix: 0, done: 0, edited: 0 };
  keys.forEach((k) => counts[bucket(states[k])]++);
  const filters = [['all', 'All'], ['missing', 'Missing'], ['conflict', 'Conflicts'], ['fix', 'Needs fixing'], ['done', 'From sources'], ['edited', 'Edited by you']].filter(([f]) => f !== 'fix' || counts.fix);
  const shown = keys.filter((k) => ui.status === 'all' || bucket(states[k]) === ui.status);
  const conflicts = view.conflicts.filter(inForm);
  const rows = [];
  let section = null;
  for (const k of shown) {
    const d = lib.fields[k];
    const st = states[k];
    if ((d.section || '') !== section) { section = d.section || ''; rows.push(h('tr', { class: 'sechead' }, h('th', { colspan: '4', scope: 'colgroup' }, section || 'Other'))); }
    const open = ui.open === k;
    const value = st.status === 'list' ? st.rows.map((r, i) => `${i + 1}. ${r.value == null ? '–' : display(d, r.valid ? r.normalised : r.value)}`).join(' · ') : settled(st.status) ? display(d, st.value) : st.status === 'conflict' ? st.cands.map((x) => display(d, x.value)).join(' ≠ ') : d.manual ? 'Not on any page. Enter it here' : 'Missing';
    const multi = st.cands.length > 1;
    let srcs = st.cands.flatMap((cd) => cd.sources.map((id) => clipOf(id)).filter(Boolean).map((cl) => h('div', { class: 'srcref' },
      h('b', {}, cl.name), multi ? h('span', { class: 'muted' }, display(d, cd.value)) : null, srcLink(cl))));
    if (st.status === 'manual') srcs.unshift(h('div', { class: 'srcref' }, h('b', {}, 'Typed by you')));
    const ex = c.clips.filter((cl) => k in cl.values && excluded.has(`${cl.id}:${k}`)).length;
    if (ex) srcs.push(h('div', { class: 'srcref muted' }, `${ex} excluded`));
    if (!srcs.length) { const w = whereFound(lib, k); srcs = [h('span', { class: 'muted' }, w.length ? `Usually on ${w.join(' or ')}` : 'You enter this')]; }
    const cls = settled(st.status) && !st.valid ? 'invalid' : st.status;
    rows.push(h('tr', { class: `s-${cls} frw${open ? ' open' : ''}`, onclick: (e) => { if (e.target.closest('a, button')) return; ui.open = open ? null : k; render(); } },
      h('td', {}, Button({ class: 'rowbtn', 'data-key': `fr-${k}`, 'aria-expanded': String(open), 'aria-controls': `cp-row-${k}`, onclick: () => { ui.open = open ? null : k; render(); } }, d.label),
        view.required.has(k) ? h('span', { class: 'req', 'aria-label': 'required' }, ' *') : null,
        h('div', { class: 'muted' }, view.forms[k].map((id) => lib.forms[id]?.short || id).join(' · '))),
      h('td', { class: 'v' }, value),
      h('td', {}, statusPill(k, st)),
      h('td', {}, srcs)));
    if (open) rows.push(h('tr', { class: 'cur', id: `cp-row-${k}` }, h('td', { colspan: '4' }, st.list
      ? Paragraph({ muted: true, 'data-key': `cp-${k}-list` }, `One for each ${itemWords(st.list)}, a row each. Add, change or remove a row in the sidebar’s Case tab.`)
      : curatePanel(k, st))));
  }
  const workings = c.workings || [];
  return [
    h('div', { class: 'fbar' }, formChips(),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Status' }, filters.map(([f, l]) => Button({ 'data-key': `ff-${f}`, 'aria-pressed': String(ui.status === f), onclick: () => { ui.status = f; render(); } }, `${l} `, h('span', { class: 'num' }, String(counts[f])))))),
    Paragraph({ muted: true }, `Every field the ${ui.form ? `${lib.forms[ui.form]?.name} form expects` : 'case’s forms expect'}. Open a row to see each source, open it, exclude it or set your own value.`),
    conflicts.length ? h('section', { class: 'conflicts', 'aria-labelledby': 'cf-title' },
      h('h3', { id: 'cf-title' }, `⚠ ${plural(conflicts.length, 'conflict')} to decide before filling`),
      h('div', { class: 'cf-grid' }, conflicts.map((k) => conflictCard(ctx(), k)))) : null,
    h('div', { class: 'tbl-wrap' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', style: 'width:22%' }, 'Field'), h('th', { scope: 'col', style: 'width:24%' }, 'Value in case'), h('th', { scope: 'col', style: 'width:14%' }, 'Status'), h('th', { scope: 'col' }, 'Sources'))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: '4', class: 'muted' }, 'No fields match this filter.'))))),
    h('section', { class: 'workings' }, h('h2', { class: 'section' }, 'Workings'),
      workings.length ? workings.map((w) => h('div', { class: 'card' }, h('div', { class: 'row between' }, h('b', {}, w.title), h('span', { class: 'muted' }, time(w.at))), h('pre', { class: 'json' }, w.text)))
        : Paragraph({ muted: true }, 'Results saved from the calculator or timeline appear here and are included when you copy the case.')),
  ];
}

// ------------------------------------------------------------------ sources

function sourcesView() {
  const c = data.case;
  const lib = data.lib;
  if (!c.clips.length) return Paragraph({ muted: true }, 'Nothing clipped yet.');
  const sel = clipOf(ui.src) || c.clips[0];
  const { keys } = view;
  const order = (k) => { const i = keys.indexOf(k); return i < 0 ? 999 : i; };
  const shown = Object.keys(sel.values).filter((k) => !view.keySet.has(k) || inForm(k)).sort((a, b) => order(a) - order(b));
  const visits = sel.url ? c.log.filter((e) => e.activity === 'visit_page' && e.url === sel.url).length : 0;
  const list = c.clips.map((cl) => {
    const st = Object.keys(cl.values).map((k) => contrib(cl, k).s);
    const used = st.filter((x) => x === 'used').length;
    const bad = st.filter((x) => ['conflict', 'excluded', 'over'].includes(x)).length;
    return Button({ class: 'srccard', 'data-key': `src-${cl.id}`, 'aria-current': String(cl.id === sel.id), onclick: () => { ui.src = cl.id; render(); } },
      h('b', {}, cl.name), h('span', { class: 'muted' }, shortUrl(cl.url) || kindLabel(cl)), h('span', { class: 'muted' }, `${kindLabel(cl)} · ${time(cl.capturedAt)}`),
      h('span', { class: 'row', style: 'gap:4px' }, h('span', { class: 'pill ok' }, `${used} used`), bad ? h('span', { class: 'pill warn' }, `${bad} not used`) : null, cl.records?.length ? h('span', { class: 'pill' }, `${cl.records.length} rows`) : null));
  });
  const recTypes = [...new Set((sel.records || []).map((r) => r.type))];
  return [
    h('div', { class: 'fbar' }, formChips()),
    h('div', { class: 'srcs-layout' },
      h('nav', { class: 'stack', 'aria-label': 'Sources' }, list),
      h('div', { class: 'card', style: 'gap:10px' },
        h('div', { class: 'row between' }, h('h3', {}, sel.name), Button({ icon: 'trash', size: 's', 'data-key': `rm-${sel.id}`, onclick: () => openRemoveClip(ctx(), sel.id) }, 'Remove source')),
        sel.identity && !sel.identity.confirmed ? Paragraph({ class: 'notice bad', role: 'alert' }, `This may be a different person: ${sel.identity.mismatched.map(label).join(', ')} don’t match the rest of the case.`) : null,
        h('dl', { class: 'kv' },
          h('dt', {}, 'Link'), h('dd', {}, srcLink(sel)),
          h('dt', {}, 'Read by'), h('dd', {}, kindLabel(sel)),
          h('dt', {}, 'Clipped'), h('dd', {}, `${time(sel.capturedAt)}${visits ? ` · page visited ${plural(visits, 'time')}` : ''}`)),
        h('div', { class: 'tbl-wrap' }, h('table', { class: 'grid', style: 'min-width:560px' },
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Field'), h('th', { scope: 'col' }, 'Value here'), h('th', { scope: 'col' }, 'In the case'), h('th', { scope: 'col' }, 'Forms'), h('th', { scope: 'col' }, h('span', { class: 'sr' }, 'Action')))),
          h('tbody', {}, shown.length ? shown.map((k) => {
            const cs = contrib(sel, k);
            return h('tr', { class: cs.s === 'extra' ? 'xtra' : '' },
              h('td', {}, cs.s === 'extra' ? label(k) : Button({ variant: 'link', 'data-key': `sf-${k}`, onclick: () => { ui.view = 'fields'; ui.open = k; render(); } }, label(k))),
              h('td', { class: 'v' }, display(lib.fields[k], sel.values[k]), sel.quotes?.[k] ? h('div', {}, h('q', {}, sel.quotes[k])) : null),
              h('td', {}, h('span', { class: `pill ${cs.c}` }, cs.t)),
              h('td', {}, view.keySet.has(k) ? view.forms[k].map((id) => lib.forms[id]?.short || id).join(' · ') : '–'),
              h('td', {}, cs.s === 'extra' ? null : cs.s === 'excluded'
                ? Button({ variant: 'link', size: 's', 'data-key': `sx-${k}`, onclick: () => setExcluded(sel, k, false) }, 'Restore')
                : Button({ variant: 'link', size: 's', 'data-key': `sx-${k}`, onclick: () => setExcluded(sel, k, true) }, 'Exclude')));
          }) : h('tr', {}, h('td', { colspan: '5', class: 'muted' }, 'This source has no field values.'))))),
        recTypes.length ? Paragraph({ muted: true }, `Also holds ${recTypes.map((t) => plural(sel.records.filter((r) => r.type === t).length, t === 'money' ? 'payment' : t === 'note' ? 'note' : t === 'period' ? 'dated period' : 'row')).join(', ')} used by the tools.`) : null)),
  ];
}

// ------------------------------------------------------------------ what a fetch step read

const STATE_WORDS = { matched: ['', 'Matched: another page agrees'], new: ['', 'New: only this page has it'], used: ['ok', 'Used: you chose this page’s value'], overridden: ['warn', 'Overridden: the case uses another value'], conflict: ['cf', '⚠ In conflict: decide which is right'], excluded: ['warn', 'Excluded by you'], extra: ['', 'Not needed by these forms'] };

// An excerpt's lines, each value outlined: text nodes and spans, never the response's markup.
function excerptLines(ex, k, state) {
  return h('div', { class: 'fv-lines', 'data-key': `fv-ex-${k}` }, ex.lines.map((l, i) => {
    const marks = ex.marks.filter((m) => m.line === i).sort((a, b) => a.start - b.start);
    const parts = [];
    let at = 0;
    for (const m of marks) {
      if (m.start < at || m.end <= m.start) continue;
      parts.push(l.text.slice(at, m.start), h('mark', { class: `fv-mark ${state === 'conflict' ? 'cf' : ''}`, 'data-field': k }, state === 'conflict' ? '⚠ ' : '', l.text.slice(m.start, m.end)));
      at = m.end;
    }
    parts.push(l.text.slice(at));
    return [i && l.n !== ex.lines[i - 1].n + 1 ? h('div', { class: 'fv-gap', 'aria-hidden': 'true' }, '⋯') : null, h('div', { class: 'fv-line' }, h('span', { class: 'fv-n', 'aria-hidden': 'true' }, String(l.n + 1)), h('span', {}, parts))];
  }));
}

/**
 * The fetched view: what a fetch step read from a page, to look back at. The parts that were read (the clip's
 * excerpts, lib/fetch-view.js), each value outlined and listed with what happened to it, when and where it was
 * fetched and by which request, and Open the page and Fetch again. It is Power Loader's own page: nothing from
 * the response is shown except as text.
 */
function fetchedView() {
  const c = data.case;
  const lib = data.lib;
  const fetched = c.clips.filter((cl) => cl.kind === 'fetch');
  if (!fetched.length) return Paragraph({ muted: true }, 'Nothing has been fetched for this case yet.');
  const inStep = ui.step ? fetched.filter((cl) => cl.via?.stepId === ui.step) : fetched;
  const sel = clipOf(ui.fetched) || inStep[0] || fetched[0];
  const step = (lib.steps || []).find((s) => s.id === sel.via?.stepId);
  const request = (step?.fetch?.requests || []).find((r) => r.id === sel.via?.requestId);
  const order = Object.keys(sel.values).concat([...new Set((sel.records || []).map((r) => r.group))]);
  const excerpts = sel.excerpts || {};
  const shown = order.filter((k) => excerpts[k]);
  const list = (inStep.length ? inStep : fetched).map((cl) => Button({
    class: 'srccard', 'data-key': `fv-${cl.id}`, 'aria-current': String(cl.id === sel.id), onclick: () => { ui.fetched = cl.id; ui.field = null; render(); showFetched(); },
  }, h('b', {}, cl.title || cl.name), h('span', { class: 'muted' }, `${time(cl.capturedAt)} · ${shortUrl(cl.url)}`)));
  const canOpen = /^https?:/.test(sel.url || '');
  return [
    ui.step && inStep.length !== fetched.length ? Paragraph({}, `What ${step?.name || 'the step'} read. `, Button({ variant: 'link', size: 's', 'data-key': 'fv-all', onclick: () => { ui.step = null; render(); } }, 'Show every page fetched')) : null,
    h('div', { class: 'srcs-layout' },
      h('nav', { class: 'stack', 'aria-label': 'Pages fetched' }, list),
      h('div', { class: 'card', style: 'gap:10px', 'data-key': 'fetched-view' },
        h('div', { class: 'row between' }, h('h3', {}, sel.title || sel.name),
          h('div', { class: 'row' },
            canOpen ? Button({ icon: 'external', size: 's', 'data-key': 'fv-open', onclick: () => openFetchedPage(sel) }, 'Open the page') : null,
            step ? Button({ icon: 'refresh', size: 's', 'data-key': 'fv-again', onclick: () => fetchAgain(step) }, 'Fetch again') : null)),
        h('dl', { class: 'kv' },
          h('dt', {}, 'Fetched'), h('dd', {}, `${time(sel.capturedAt)}${sel.format === 'json' ? ', as data' : ''}`),
          h('dt', {}, 'From'), h('dd', {}, sel.url || ''),
          h('dt', {}, 'By'), h('dd', {}, [step?.name, request?.name].filter(Boolean).join(' · ') || 'a fetch step'),
          h('dt', {}, 'Read with'), h('dd', {}, `${sel.name} ${sel.profile?.version || ''}`)),
        Paragraph({ muted: true }, 'Showing the parts that were read. Fetch again to see the whole response.'),
        h('div', { class: 'fv-grid' },
          h('div', { class: 'fv-text', 'data-scroll': 'fetched-text' }, shown.length
            ? shown.map((k) => [h('h4', { class: 'fv-key' }, label(k)), excerptLines(excerpts[k], k, contrib(sel, k)?.s === 'conflict' ? 'conflict' : '')])
            : Paragraph({ muted: true }, 'This page was fetched before Power Loader kept what it read. Fetch again to see it.')),
          h('ul', { class: 'plain fv-vals', 'aria-label': 'Values read' }, order.map((k) => {
            const records = (sel.records || []).filter((r) => r.group === k).length;
            const s = k in sel.values ? clipValueState(c, lib, sel, k, { keys: view.keySet }) : null;
            const [cls, words] = STATE_WORDS[s] || ['', `${plural(records, 'row')} for the tools`];
            return h('li', { class: `fv-val ${s || ''}` },
              Button({ variant: 'link', 'data-key': `fv-go-${k}`, disabled: !excerpts[k], onclick: () => scrollToValue(k) }, label(k)),
              k in sel.values ? h('b', {}, display(lib.fields[k] || {}, sel.values[k])) : null,
              h('span', { class: `pill ${cls === 'cf' ? 'cf' : cls}` }, words),
              s === 'conflict' ? Button({ variant: 'link', size: 's', 'data-key': `fv-decide-${k}`, onclick: () => { ui.view = 'fields'; ui.open = k; history.replaceState(null, '', '?view=fields'); render(); } }, 'Decide') : null);
          }))))),
  ];
}

// The fetched view opens scrolled to the value it was opened for, or the first one read.
function showFetched(field = null) {
  const first = document.querySelector(field ? `.fv-mark[data-field="${CSS.escape(field)}"]` : '.fv-mark') || document.querySelector('.fv-mark');
  if (first) scrollToValue(first.getAttribute('data-field'));
}

function scrollToValue(k) {
  const el = document.querySelector(`.fv-mark[data-field="${CSS.escape(k)}"]`);
  if (!el) return;
  el.scrollIntoView?.({ block: 'center', behavior: typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

/**
 * Open the page: in the tab the case page was opened from, through the site rules' navigate check, then back to
 * the sidebar, which outlines the values when the page is recognised (holding the one this view was opened for).
 */
async function openFetchedPage(cl) {
  const layers = await currentAccess().catch(() => null);
  if (layers && !allowed(layers, cl.url, 'navigate').ok) { announce('Power Loader doesn’t open this address: the site rules block it.'); return; }
  const { fullPage } = await browser.storage.session.get('fullPage');
  const tabId = fullPage?.from?.tabId;
  if (tabId == null) { announce('The tab you came from was closed.'); return; }
  await browser.storage.session.set({ fullPage: { ...fullPage, from: { ...fullPage.from, scroll: null } }, ...(ui.field && cl.values[ui.field] != null ? { follow: { url: cl.url, key: ui.field, value: display(data.lib.fields[ui.field] || {}, cl.values[ui.field]), at: time(cl.capturedAt) } } : {}) });
  await browser.tabs.update(tabId, { url: cl.url }).catch(() => {});
  const r = await returnToSidebar();
  if (!r.ok) announce(r.reason);
}

// Fetch again: back to the sidebar with the step open, where the run starts if the tab is on its page.
async function fetchAgain(step) {
  await browser.storage.session.set({ fetchAgain: step.id });
  const r = await returnToSidebar();
  if (!r.ok) announce(r.reason);
}

// ------------------------------------------------------------------ matrix

function matrixView() {
  const c = data.case;
  const lib = data.lib;
  if (!c.clips.length) return Paragraph({ muted: true }, 'Nothing clipped yet.');
  const keys = view.keys.filter(inForm);
  return [
    h('div', { class: 'fbar' }, formChips(),
      h('div', { class: 'tr-legend', 'aria-hidden': 'true' }, h('span', { class: 'mxl used' }, 'Used'), h('span', { class: 'mxl conflict' }, 'Conflict'), h('span', { class: 'mxl over' }, 'Not used'), h('span', { class: 'mxl excluded' }, 'Excluded'))),
    Paragraph({ muted: true }, 'Rows are the fields the forms expect. Columns are the sources. Choose a field or a source to look at it in detail.'),
    h('div', { class: 'tbl-wrap' }, h('table', { class: 'mxt' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Field'), h('th', { scope: 'col' }, 'In case'),
        c.clips.map((cl) => h('th', { scope: 'col' }, Button({ variant: 'link', size: 's', 'data-key': `mh-${cl.id}`, title: shortUrl(cl.url), onclick: () => { ui.view = 'sources'; ui.src = cl.id; render(); } }, cl.name))))),
      h('tbody', {}, keys.map((k) => {
        const st = view.states[k];
        return h('tr', {},
          h('th', { scope: 'row' }, Button({ class: 'rowbtn', 'data-key': `mf-${k}`, onclick: () => { ui.view = 'fields'; ui.open = k; render(); } }, label(k)), view.required.has(k) ? h('span', { class: 'req' }, ' *') : null),
          h('td', { class: `mxv s-${st.status}` }, settled(st.status) ? display(lib.fields[k], st.value) : st.status === 'conflict' ? 'Conflict' : '–'),
          c.clips.map((cl) => {
            if (!(k in cl.values)) return h('td', { class: 'mx none' }, h('span', { 'aria-hidden': 'true' }, '·'), h('span', { class: 'sr' }, 'Not in this source'));
            const cs = contrib(cl, k);
            return h('td', { class: `mx ${cs.s}`, title: cs.t }, display(lib.fields[k], cl.values[k]), h('span', { class: 'sr' }, ` (${cs.t})`));
          }));
      })))),
  ];
}

// ------------------------------------------------------------------ activity

// A page type as a person reads it: the profile's or form's name from the library.
function typeLabel(t) {
  const lib = data.lib;
  if (!t) return 'Not recognised';
  const [kind, rest] = t.includes(':') ? t.split(':') : ['page', t];
  const id = rest.split('@')[0];
  if (kind === 'form') return `Form: ${lib.forms[id]?.name || id}`;
  if (kind === 'confirm') return `Submitted: ${lib.forms[id]?.name || id}`;
  return lib.profiles.find((p) => p.id === id)?.name || (t === 'case-page' ? 'Full case page' : t === 'document' ? 'Document' : id);
}

function activityView() {
  const c = data.case;
  const log = c.log;
  const visits = log.filter((e) => e.activity === 'visit_page');
  const first = log[0]?.timestamp;
  const mins = first ? Math.max(1, Math.round((Date.now() - Date.parse(first)) / 60000)) : 0;
  const trace = [];
  for (const e of visits) { const t = typeLabel(e.page_type); if (trace[trace.length - 1] !== t) trace.push(t); }
  const decisions = log.filter((e) => ['edit_value', 'resolve_conflict', 'choose_value', 'exclude_source_value'].includes(e.activity)).length;
  // "Until next" for each page visit, from one pass backwards over the log.
  const until = new Array(log.length).fill('');
  let next = null;
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].activity !== 'visit_page') continue;
    const ms = next ? Date.parse(next) - Date.parse(log[i].timestamp) : 0;
    until[i] = next ? `${Math.floor(ms / 60000)}m ${Math.round(ms / 1000) % 60}s` : 'now';
    next = log[i].timestamp;
  }
  const rows = log.map((e, i) => {
    const visit = e.activity === 'visit_page';
    return h('tr', { class: visit ? 'visit' : 'action' },
      h('td', { class: 'num' }, time(e.timestamp, { seconds: true })),
      h('td', {}, visit ? null : h('span', { class: 'muted', 'aria-hidden': 'true' }, '↳ '), ACTIVITIES[e.activity] || e.activity, e.detail ? h('span', { class: 'muted' }, ` · ${e.detail}`) : null, e.note ? h('div', { class: 'lg-notetxt' }, `Note: ${e.note}`) : null),
      h('td', {}, typeLabel(e.page_type)),
      h('td', { style: 'overflow-wrap:anywhere' }, shortUrl(ui.realLinks && e.url ? e.url : e.url_pattern)),
      h('td', { class: 'num' }, until[i]));
  });
  // Downloads follow the organisation's timestamp policy, as on the activity log page.
  const rowsOut = () => exportRows(allRows(c, []), { coarse: !!data.policy.values.activityLog?.coarseTimestamps });
  return [
    h('div', { class: 'stats wide-stats' },
      h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Events'), h('div', { class: 'v' }, String(log.length)), h('div', { class: 'd' }, `since ${first ? time(first) : '–'}`)),
      h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Page visits'), h('div', { class: 'v' }, String(visits.length)), h('div', { class: 'd' }, plural(new Set(visits.map((e) => e.url_pattern)).size, 'different page'))),
      h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Time on case'), h('div', { class: 'v' }, `${mins} min`), h('div', { class: 'd' }, 'so far')),
      h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Sources clipped'), h('div', { class: 'v' }, String(c.clips.length)), h('div', { class: 'd' }, plural(decisions, 'manual decision')))),
    h('div', { class: 'card' }, h('h3', {}, 'Path through the systems'),
      trace.length ? h('div', { class: 'trace' }, trace.map((t, i) => [i ? h('span', { class: 'ar', 'aria-hidden': 'true' }, '→') : null, h('span', { class: 'st' }, t)])) : Paragraph({ muted: true }, 'No approved pages visited yet.'),
      Paragraph({ muted: true }, 'Repeated runs of this path across many cases show which steps can be automated.')),
    h('div', { class: 'row between' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-key': 'real-links', checked: ui.realLinks, onchange: (e) => { ui.realLinks = e.target.checked; render(); } }), h('span', {}, 'Show real links (only while the case is open)')),
      h('span', { class: 'row' },
        Button({ size: 's', 'data-key': 'open-log', onclick: () => { location.href = browser.runtime.getURL('log/log.html'); } }, 'All cases’ log'),
        Button({ size: 's', 'data-key': 'copy-csv', onclick: () => copyText(toCsv(rowsOut()), 'CSV') }, 'Copy as CSV'),
        Button({ icon: 'copy', size: 's', 'data-key': 'copy-json', onclick: () => copyText(JSON.stringify(rowsOut(), null, 2), 'JSON') }, 'Copy as JSON'))),
    h('div', { class: 'tbl-wrap' }, h('table', { class: 'grid logt' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', style: 'width:84px' }, 'Time'), h('th', { scope: 'col' }, 'Activity'), h('th', { scope: 'col', style: 'width:20%' }, 'Page type'),
        h('th', { scope: 'col', style: 'width:30%' }, ui.realLinks ? 'Link' : 'Link pattern'), h('th', { scope: 'col', style: 'width:90px', title: 'Time until the next page visit. Includes calls, breaks and other tabs.' }, 'Until next'))),
      h('tbody', {}, rows))),
    Paragraph({ muted: true }, 'When the case ends, the log is kept without case values or real links. One row per event: case id, activity, timestamp, page type, link pattern. That is the standard event-log shape for process-mining tools.'),
  ];
}

// ------------------------------------------------------------------ page

function progress() {
  const c = data.case;
  return h('div', { class: 'fprog' }, c.forms.map((fv) => {
    const f = data.lib.forms[fv.id];
    const p = formProgress(c, data.lib, fv.id);
    const stale = fillStale(c, data.lib, fv.id);
    return Button({
      class: 'fpc', 'data-key': `fpc-${fv.id}`, 'aria-pressed': String(ui.form === fv.id),
      'aria-label': `${f.name}: ${p.done} of ${p.req} required fields ready. Show only this form’s fields`, onclick: () => { ui.form = ui.form === fv.id ? null : fv.id; render(); },
    },
    h('span', { class: 'row between' }, h('b', {}, f.name), h('span', { class: 'num' }, `${p.done}/${p.req}`)),
    h('span', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `width:${p.req ? (p.done / p.req) * 100 : 0}%` }), h('i', { class: 'c', style: `width:${p.req ? (p.conflicts.length / p.req) * 100 : 0}%` })),
    h('span', { class: 'fp-meta' },
      p.conflicts.length ? h('span', { class: 'c' }, plural(p.conflicts.length, 'conflict')) : null,
      p.invalid.length ? h('span', { class: 'c' }, `${p.invalid.length} need fixing`) : null,
      p.missing.length ? h('span', { class: 'm' }, `Missing: ${p.missing.map(label).join(', ')}`) : null,
      p.ready ? h('span', { class: 'r' }, 'Ready to fill') : null,
      c.submitted[fv.id] ? h('span', { class: 'r' }, c.submitted[fv.id].how === 'observed' ? 'Submitted (seen)' : 'Submitted (you said)')
        : c.filled[fv.id] ? h('span', { class: stale ? 'c' : '' }, stale ? 'Filled · check again' : `Filled ${time(c.filled[fv.id].at)}`) : null));
  }));
}

export function render() {
  const app = document.getElementById('app');
  const c = data.case;
  const back = Button({
    icon: 'back', 'data-key': 'back',
    onclick: async () => { const r = await returnToSidebar(); if (!r.ok) announce(r.reason); },
  }, 'Back to the sidebar');
  if (!c || !data.lib) {
    return rerender(app, h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'No active case')), back),
      Paragraph({}, 'The case has been finished or discarded, so its data has been deleted from this browser.'));
  }
  view = viewOf();
  const n = view.conflicts.length;
  const tabs = [
    { key: 'fields', label: 'Fields', badge: n ? String(n) : null }, { key: 'sources', label: `Sources · ${c.clips.length}` },
    ...(c.clips.some((cl) => cl.kind === 'fetch') ? [{ key: 'fetched', label: `Fetched · ${c.clips.filter((cl) => cl.kind === 'fetch').length}` }] : []), { key: 'matrix', label: 'Matrix' },
    { key: 'activity', label: `Activity · ${c.log.length}` }, ...[{ key: 'calc', label: 'Calculator' }, { key: 'timeline', label: 'Timeline' }].filter((t) => toolsShown(ctx()).includes(t.key)),
  ];
  const body = ui.view === 'sources' ? sourcesView() : ui.view === 'fetched' ? fetchedView() : ui.view === 'matrix' ? matrixView() : ui.view === 'activity' ? activityView()
    : ui.view === 'calc' || ui.view === 'timeline' ? h('div', { class: 'tool' }, toolBlock(ctx(), ui.view, { wide: true })) : fieldsView();
  document.title = `${caseLabel(c, data.lib)} – Power Loader`;
  return rerender(app,
    h('div', { class: 'page-head' },
      h('div', {}, h('div', { class: 'eyebrow' }, 'Active case'), h('h1', {}, caseLabel(c, data.lib)),
        h('div', { class: 'meta' }, `Started ${time(c.createdAt)} · ${c.forms.map((f) => data.lib.forms[f.id]?.name).join(' + ')} · stored only in this browser`),
        closeNote(data)),
      h('div', { class: 'row' }, back,
        Button({ icon: 'copy', 'data-key': 'copy-case', onclick: () => copyText(caseText(c, data.lib), 'Case text') }, 'Copy as text'),
        Button({ icon: 'check', variant: 'primary', 'data-key': 'finish', onclick: () => openFinish(ctx()) }, 'Finish case'))),
    progress(),
    tabList({ id: 'case', label: 'Case views', tabs, selected: ui.view, onSelect: (v) => { ui.view = v; history.replaceState(null, '', `?view=${v}`); render(); } }),
    tabPanel('case', ui.view, body));
}

export async function start() {
  browser.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local' || !['case', 'teardown', 'library', 'settings'].some((k) => k in changes)) return;
    if ('case' in changes && !changes.case.newValue) drafts.clear();
    await load();
    render();
  });
  browser.runtime.onMessage.addListener((msg) => { if (msg?.type === CASE_ENDED) { drafts.clear(); ui.open = null; ui.src = null; } });
  installPresenter(ctx());
  guardClose(() => data);
  // Logged before the first render, so opening the page renders once rather than twice.
  const { case: open } = await browser.storage.local.get('case');
  if (open) await updateCase(open.id, (c) => { logEvent(c, 'open_full_case_view', { page }); }).catch(() => {});
  await load();
  const params = new URLSearchParams(location.search);
  const field = params.get('field');
  if (VIEWS.includes(params.get('view'))) ui.view = params.get('view');
  if (ui.view === 'fetched') Object.assign(ui, { fetched: params.get('clip'), step: params.get('step'), field });
  else if (field) ui.open = field;
  render();
  if (ui.view === 'fetched') showFetched(field);
  else if (field) document.querySelector(`[data-key="fr-${CSS.escape(field)}"]`)?.focus();
}

start();
