// The Flows tab: author a flow (the forms a case fills, the pages it clips from, and the fields between
// them) on the real pages, with or without a connected library. Output pages come first, because the forms
// say what the flow has to collect. Each page's profile is made with the remote AI, by hand, or both: type
// a field's name, then click its box or value on the page. The flow is checked on every render, and every
// problem says how to fix it. A flow can also guide the caseworker: pages to visit (a case list, a search
// page), what to do on each page with templated links to the next, and timelines drawn from its dates.
// See docs/plans/flow-authoring.md at v1.1.0 and lib/flows.js.
/* global browser, DOMParser */
import { openSection } from './settings.js';
import { h, memo, plural, time, announce, describeError, draftInput, clearDraft } from '../ui/dom.js';
import { bookmarksOfFlow, removeFlowBookmarks } from '../lib/bookmarks.js';
import { confirmDialog } from '../ui/dialog.js';
import { saveFile } from '../ui/download.js';
import { contentHash } from '../lib/hash.js';
import { exportPlaywright } from '../lib/playwright-export.js';
import { convertProfile } from '../lib/convert-profile.js';
import { zipFiles } from '../lib/zip.js';
import { TYPES, validateValue } from '../lib/fields.js';
import { addRowField, addressNeeds, addressPattern, guessKey, carryPassed, formPageOf, judgeFillTest, pageProbes, testAddress, judgeTest, leaksIn, notePassed, passedFor, picksOf, probeTarget, readdress, recordTest, removeRowField, rowPicksOf, SCHEMA as PROFILE_SCHEMA, settleSchema, testedNow } from '../lib/drafts.js';
import {
  addField, isAddedField, addLink, addPage, addSeries, addTimeline, applyFormAnswer, applyPageAnswer, applyStepsAnswer, bindPage, contract, exportBlocked, exportedNow, exportFlow, flowFileName, flowLib,
  choosesFrom, setChoose, copyLibraryFlow, libraryFlow, flowFromLibrary, flowReady, flowSnapshot, guessType, importFlow, journeyOf, startable, keysOf, linkUrl, linkVars, mapPick, moveStep, newFlow, pageAddress, pageMatches, pageOf, pagesOf,
  boundChecked, failedKeys, keepDocumentWords, keepEmailPart, removeCondition, removeField, removeLink, removePage, removeSeries, removeTimeline, renamePage, ROLES, SERIES_KINDS, seriesSpec, setField, setLink, setRequired, setSeries, setStepText, setStepWhen,
  addRead, readsOf, removeRead, setDocument, setEmail, setRead, addNote, notable, notesOf, removeNote, setNote, setAutoClipDelay,
  splitRowSelector, testCurrent, timelineOf, unmapKey, validateFlow, routesOfFlow, cutsOf, setCut,
  addRequest, addListRequest, isListRequest, linkLists, setShow, fetchedNow, recordFetchedTest, removeRequest, requestPreview, requestUrl, requestsOf, setRequest, setThen, stepPagesOf, thenUrl,
  bindJsonPage, readsJson, addBackPage, backChoices, backTarget, isBackPage, roleName, setBack, flowForm, formBoxes, isBox, tablesNotApart,
  addWaitPage, isWaitPage, setWait,
  addExternalField, externalKeys, moveExternalField, removeExternalField, setExternal, OFF_PAGE, patternLeaks, patternsOf, setPickPattern,
} from '../lib/flows.js';
import { DEFAULT_PATTERNS, detect } from '../lib/privacy-detect.js';
import { CATEGORIES } from '../lib/pii.js';
import { COPY_FORMATS } from '../lib/copy.js';
import { FETCH_LIMITS, FORMATS, failureText, formatOf, judgeDocument, judgeFetched, keyIsPersonal, listAddresses, planRequest } from '../lib/fetch-steps.js';
import { jsonTree } from './json-tree.js';
import { hostsLayer } from '../lib/access.js';
import { DESCRIBED, addressFromSystem, confirmVisits, flattenSteps, pageSources, procedureGuidance } from '../lib/procedures.js';
import { CLIP_DELAYS, COLOURS, MAX_CONDITIONS, MAX_REQUESTS, MAX_WAIT, SHAPES, WHEN_IS, caseVars, colourOf, conditionsOf, documentUnknown, documentWords, REF_LABEL, linkNames, PATTERNS } from '../lib/journey.js';
import { conditionText, deriveText, isAny, isCompare } from '../lib/logic.js';
import { itemWords } from '../lib/lists.js';
import { DOCX_TYPE, MAX_TEMPLATE, TODAY, mergeKey, templateFields, toBase64 } from '../lib/docx.js';
import { markdownDocx } from '../lib/markdown-docx.js';
import { ANNOTATION_TYPES, STYLE_PRESETS } from '../lib/annotations.js';
import { noteState } from './annotate.js';
import { parseSnapshot } from '../lib/ai/snapshot.js';
import {
  ask, captureTab, changedFlowFor, currentAccess, describeForm, fetchFromTab, readListFromTab, pageValues, pageTextOf, pickAnyElement, pickNoteTarget, probeTab, readFlow, readFlows, showPicked, startPicking, stopPickAny, stopPicking, updateFlow, updateFlows, labelledKnown, leakInputsFrom, flowWords,
} from '../lib/core.js';
import { aiReady } from '../lib/ai/settings.js';
import { runAi, scanStatus } from './privacy.js';
import { modelReady, scanText } from '../lib/privacy-client.js';
import { blockedCard } from './caseview.js';
import { openTemplate } from './templates.js';
import { procedurePanel, emailNotes, showMissingSteps } from './procedures.js';
import { assistantTabShown, flowTabs, groundWith, showFlowTab } from './assistant.js';
import { asText, flowVisual, procedureVisual, viewSwitch } from './visualise.js';
import { sourceLinks } from './sources.js';
import { pressNewFlow, startView } from './start-flow.js';
import { Refusal } from '../lib/assistant/tools.js';
import { decisionFieldsOf } from '../lib/assistant/flowfiles.js';
import { countsOn } from '../lib/counts.js';
import { exportCountsDialog } from './counts-ui.js';
import { Button, Info, Paragraph, Section, Tag } from '../ui/components.js';
import { icon as drawIcon } from '../ui/icons.js';
import { filterInfo, filterMenu, linkPreview, patternsCard, rulePreview, startNewPattern } from './link-preview.js';

const E = globalThis.PowerLoaderExtract;
const TYPE_LABELS = { text: 'Text', longtext: 'Long text', date: 'Date', money: 'Money', number: 'Number', nino: 'NI number', postcode: 'Postcode', phone: 'Phone', email: 'Email', choice: 'Choice', boolean: 'Yes or no' };

export const flowUi = {
  open: null, // the flow being edited
  page: null, // the page of it open in the page editor
  dragging: null, // a value being dragged from the page, if its drag data doesn't reach the sidebar
  addAfter: null, // Build from a case: the page a page added from the tab goes after (the step that was open)
  addSometimes: false, // …and whether to say it can be a step that is only sometimes needed
  arrivedAt: null, // the address the tab last arrived at in Build, so arriving opens a page once
  manual: false, // the manual tool is shown even before anything is mapped
  target: null, // the field waiting for its box or value on the page
  selected: null, // an element clicked on the page with no field waiting: { selector, value, label }
  aiKeys: null, // the fields a "Fix with AI" asked about, for the page's next ✦ request
  timeline: null, // the timeline open in the timeline editor
  seriesTest: {}, // series id → what a test on the page found: { at, rows: [{ label, start, end, at }], count } | { error }
  picking: false, tabId: null, url: null, candidates: [], form: null, probes: {}, overriding: false,
  // Test as fetched: sample values for a request's {names}, in memory only (never saved or exported), and
  // the last result, per field: { pageId, ok, fields, code?, text? }.
  samples: {}, fetchTest: null,
  // A page that reads data (JSON): the sample response as a document, in memory only for this editor session
  // ({ pageId, doc, url, at }), the tree's folds, and the value selected in it (lib/json-dom.js pickFor()).
  jsonSample: null, jsonTree: { open: new Set(), more: {} }, jsonPick: null, jsonResult: null,
  // Recording a reveal rule: { pageId, key, step: 'pick' | 'opening' | 'offer', offer? } (lib/gather.js recordAfter()).
  reveal: null,
};

export async function loadFlowEditing() {
  const { editingFlow } = await browser.storage.session.get('editingFlow').catch(() => ({}));
  Object.assign(flowUi, { open: editingFlow?.open || null, page: editingFlow?.page || null });
}

async function openAt(open, page = null) {
  // What's typed in the flow's name and guidance is saved first.
  if (flowUi.open) await flushText(flowUi.open);
  if (open !== flowUi.open) { clearDraft('fl-name'); clearDraft('fl-guidance'); flowUi.samples = {}; flowUi.fetchTest = null; }
  // A sample response is dropped when its page's editor closes.
  if (flowUi.jsonSample && (open !== flowUi.open || page !== flowUi.jsonSample.pageId)) Object.assign(flowUi, { jsonSample: null, jsonTree: { open: new Set(), more: {} }, jsonPick: null, jsonResult: null });
  Object.assign(flowUi, { open, page, timeline: null, manual: false, target: null, selected: null, aiKeys: page === flowUi.page ? flowUi.aiKeys : null, probes: {} });
  await browser.storage.session.set({ editingFlow: { open, page } }).catch(() => {});
}

/**
 * Open the Flows tab at a page of a flow (from the Templates tab): a flow on this computer in its editor, a
 * library's flow in its read-only view.
 */
export async function openFlowAt(context, { flowId, pageId = null, library = null }) {
  if (library) { await openAt(null); flowUi.libView = library; } else await openAt(flowId, pageId);
  context.act.setTab('flows');
}

const currentFlow = (data) => (data.flows || []).find((f) => f.id === flowUi.open) || null;
const currentPage = (data) => { const f = currentFlow(data); return f && flowUi.page ? pageOf(f, flowUi.page) : null; };
const isWeb = (url) => /^https?:/.test(url || '');
export const flowPicking = () => flowUi.picking;

// Is the tab showing this page of the flow? A page to visit (or a fetch step's page) by its address pattern,
// the others by their template's.
const onPage = (page, url) => !!url && (page.role === 'guide' || page.role === 'fetch' ? !!(page.match && E.matchUrl(page.match, url)) : pageMatches(page, url, E.matchUrl));

/** The notes to preview on the tab: the page open in the editor, when the tab shows it. */
export function flowNotePreview(context) {
  const { ui, data } = context;
  if (ui.tab !== 'flows') return null;
  const flow = currentFlow(data);
  const page = currentPage(data);
  if (!flow || assistantTabShown(context, flow) || !page || !notable(page) || !notesOf(page).length || !onPage(page, ui.page?.url)) return null;
  return { flow, notes: notesOf(page) };
}

// ------------------------------------------------------------------ the page: picking

const badgesOf = (flow, page) => Object.fromEntries((page.draft ? picksOf(page.draft) : []).filter((p) => p.key)
  .map((p) => [page.role === 'output' ? probeTarget(p) : p.selector, flow.fields[p.key]?.label || p.key]));
const selectorsOf = (page) => (page.draft ? picksOf(page.draft).map((p) => (page.role === 'output' ? probeTarget(p) : p.selector)) : []);

/**
 * Keep the page's pick mode in step with the flow page being edited and the tab in view. A start still on its way
 * when the view moves on (to the assistant's tab) is followed by a sync for the view as it is now, so pick mode
 * isn't left on after it was left.
 */
let pickSync = 0;
let pickLatest = null;
export async function syncFlowPicking(context) {
  const n = ++pickSync;
  pickLatest = context;
  await syncPicking(context);
  if (n !== pickSync && flowUi.picking) await syncPicking(pickLatest);
}
async function syncPicking(context) {
  const { ui, data } = context;
  const flow = currentFlow(data);
  const page = currentPage(data);
  // A page that reads data is picked in the tree view of its sample, never on a tab.
  // Only while the flow builder shows the page: never under the assistant's tab (what it read or tested stays unmarked).
  const here = !!(flow && page && !readsJson(page) && ui.tab === 'flows' && ui.info?.access && pageMatches(page, ui.page?.url, E.matchUrl) && !assistantTabShown(context, flow));
  const want = here ? ui.page.id : null;
  if (flowUi.picking && (flowUi.tabId !== want || flowUi.url !== ui.page?.url || flowUi.mode !== page?.role)) {
    await stopPicking(flowUi.tabId);
    Object.assign(flowUi, { picking: false, overriding: false, selected: null, target: null });
  }
  if (!want) return;
  if (page.role === 'output' && flowUi.url !== ui.page.url) flowUi.form = await describeForm(want, { schema: PROFILE_SCHEMA, pageBoxes: true }).then(flowForm).catch(() => null);
  if (!flowUi.picking) {
    // Picks are written as /2 locators (lib/agent.js); an old draft is converted when the first one is added.
    const out = await startPicking(want, selectorsOf(page), badgesOf(flow, page), page.role === 'output' ? 'controls' : 'values', PROFILE_SCHEMA).catch(() => null);
    if (!out) return;
    Object.assign(flowUi, { picking: true, tabId: want, url: ui.page.url, mode: page.role, candidates: out.candidates, probes: {} });
  } else {
    await showPicked(want, selectorsOf(page), badgesOf(flow, page), flowUi.selected?.selector || null).catch(() => {});
  }
}

export async function stopFlowPicking() {
  if (flowUi.picking) await stopPicking(flowUi.tabId);
  Object.assign(flowUi, { picking: false, overriding: false, url: null });
}

// A save that fails draws the flow again from what is stored, with nothing kept from before (factsOf()), so a control
// changed on screen goes back to the true value.
const change = (context, fn, done) => updateFlow(flowUi.open, fn).then(async (out) => { await context.act.reload(); if (done) announce(typeof done === 'function' ? done(out) : done); context.act.refresh(); return out; }, (e) => { announce(describeError(e)); factsKept.delete(flowUi.open); failedSaves++; context.act.refresh(); });
let failedSaves = 0; // the fields table's controls are drawn anew after each, showing what is stored
const changePage = (context, fn, done) => change(context, (f) => fn(f, pageOf(f, flowUi.page)), done);

// A value dragged from the page: remembered for a moment, in case its drag data doesn't reach the sidebar.
export function onFlowDragPick(msg, sender) {
  if (!flowUi.picking || sender.tab?.id !== flowUi.tabId) return;
  flowUi.dragging = { selector: msg.selector, value: msg.value, label: msg.label, at: Date.now() };
}

const DRAG_TYPE = 'application/x-powerloader-pick';
// A field's row is a drop zone: a value dragged from the page onto it is that field's.
function dropZone(context, key) {
  const read = (e) => {
    const raw = e.dataTransfer?.getData(DRAG_TYPE);
    if (raw) { try { return JSON.parse(raw); } catch { /* not ours */ } }
    return flowUi.dragging && Date.now() - flowUi.dragging.at < 60000 ? flowUi.dragging : null;
  };
  return {
    ondragover: (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; e.currentTarget.classList.add('over'); },
    ondragleave: (e) => e.currentTarget.classList.remove('over'),
    ondrop: (e) => {
      e.preventDefault();
      e.currentTarget.classList.remove('over');
      const got = read(e);
      flowUi.dragging = null;
      if (got?.selector) void place(context, key, flowUi.candidates.find((c) => c.selector === got.selector) || { selector: got.selector, value: got.value || '', label: got.label || null });
    },
  };
}

// An element clicked on the page: it goes to the field waiting for it, or waits for a field.
export function onFlowPicked(context, msg, sender) {
  const { ui, data } = context;
  const flow = currentFlow(data);
  const page = currentPage(data);
  if (!flow || !page || sender.tab?.id !== ui.page?.id) return;
  const cand = flowUi.candidates.find((c) => c.selector === msg.selector) || { selector: msg.selector, value: msg.value || '', label: msg.label || null };
  if (flowUi.target) { void place(context, flowUi.target, cand); return; }
  flowUi.selected = { selector: msg.selector, value: msg.value ?? cand.value ?? '', label: msg.label || cand.label || null };
  announce(`Selected ${page.role === 'output' ? 'the box' : `‘${String(flowUi.selected.value).slice(0, 40)}’`}${flowUi.selected.label ? ` (${flowUi.selected.label})` : ''}. Choose its field.`);
  context.act.refresh();
}

async function place(context, key, cand) {
  const flow = currentFlow(context.data);
  const output = currentPage(context.data)?.role === 'output';
  const f = flow?.fields[key];
  const filter = output ? '' : f?.type === 'date' ? 'date' : f?.type === 'money' ? 'number' : f?.long && /\n/.test(cand.value || '') ? 'oneline' : '';
  Object.assign(flowUi, { target: null, selected: null });
  await changePage(context, (fl, p) => mapPick(p, key, cand.selector, { filter }),
    output ? `${f?.label || key} goes in ${cand.label ? `the ${cand.label} box` : 'that box'}` : `${f?.label || key} reads ‘${String(cand.value || '').slice(0, 40)}’`);
}

async function pickAnything(context) {
  if (flowUi.overriding) { await stopPickAny(flowUi.tabId); flowUi.overriding = false; context.act.render(); return; }
  flowUi.overriding = true;
  context.act.render();
  announce('Click the value on the page. Esc cancels.');
  const got = await pickAnyElement(flowUi.tabId).catch(() => null);
  flowUi.overriding = false;
  if (got) {
    if (!flowUi.candidates.some((c) => c.selector === got.selector)) flowUi.candidates.push(got);
    onFlowPicked(context, got, { tab: { id: context.ui.page.id } });
    return;
  }
  context.act.refresh();
}

// ------------------------------------------------------------------ the typeahead

// What the typeahead offers: the flow's fields, the connected library's, and (on a form) its boxes' labels.
function suggestions(context, flow, page) {
  const mapped = new Set(keysOf(page));
  const out = new Map();
  for (const [key, f] of Object.entries(flow.fields)) if (!mapped.has(key) && !(page.role === 'input' && f.manual)) out.set(f.label.toLowerCase(), { label: f.label, key, from: 'flow' });
  if (page.role === 'output') {
    for (const c of formBoxes(flowUi.form)) {
      const label = String(c.label || '').replace(/\s*\(£\)\s*$/, '').replace(/[:*?]+$/, '').trim();
      if (label && !out.has(label.toLowerCase()) && !picksOf(page.draft).some((p) => isBox(p.box, c))) out.set(label.toLowerCase(), { label, box: c.selector, from: 'form' });
    }
    for (const [key, f] of Object.entries(context.data.lib?.fields || {})) if (!out.has(f.label.toLowerCase())) out.set(f.label.toLowerCase(), { label: f.label, key, def: f, from: 'library' });
  }
  return [...out.values()];
}

// The typed name becomes a field: the flow's own, a library field, or a new one. Then the page says where.
async function addTyped(context, text) {
  const flow = currentFlow(context.data);
  const page = currentPage(context.data);
  const label = String(text || '').trim();
  if (!flow || !page || !label) return;
  const hit = suggestions(context, flow, page).find((s) => s.label.toLowerCase() === label.toLowerCase());
  if (page.role === 'input' && !hit && !Object.values(flow.fields).some((f) => f.label.toLowerCase() === label.toLowerCase())) {
    if (!await confirmDialog({ title: `Add ${label} to the flow?`, text: 'No form in this flow uses it yet. Fields usually start on a form to fill, so the flow only gathers what a form needs.', confirm: 'Add it' })) return;
  }
  const box = hit?.box || null;
  const key = await updateFlow(flow.id, (f) => addField(f, hit?.def ? { ...hit.def, label: hit.label, key: hit.key } : { label: hit?.label || label, key: hit?.key, type: guessType(label), long: false }));
  const input = document.querySelector('[data-key="fl-add"]');
  if (input) input.value = '';
  const sel = flowUi.selected;
  if (sel || box) { await place(context, key, sel || { selector: box, label: hit.label }); return; }
  flowUi.target = key;
  announce(`Now click ${page.role === 'output' ? 'the box' : 'the value'} for ${flow.fields[key]?.label || label} on the page.`);
  context.act.refresh();
}

function typeahead(context, flow, page) {
  const list = suggestions(context, flow, page);
  const submit = () => addTyped(context, document.querySelector('[data-key="fl-add"]')?.value);
  return h('div', { class: 'stack', style: 'gap:4px' },
    h('label', { class: 'field', for: 'fl-add' }, page.role === 'output' ? 'Add a field this form collects' : 'Add a field to find on this page',
      h('span', { class: 'hint' }, page.role === 'output' ? 'Type its name and choose it, or add a new one. Then click its box on the page.' : 'Choose one of the flow’s fields, then click its value on the page.')),
    h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('input', {
        type: 'text', id: 'fl-add', 'data-key': 'fl-add', list: 'fl-add-list', autocomplete: 'off', placeholder: page.role === 'output' ? 'e.g. Date of birth' : 'Start typing a field name',
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } },
        onchange: (e) => { if (list.some((s) => s.label === e.target.value)) submit(); },
      }),
      Button({ size: 's', 'data-key': 'fl-add-go', onclick: submit }, 'Add')),
    h('datalist', { id: 'fl-add-list' }, list.map((s) => h('option', { value: s.label }, { flow: 'In this flow', form: 'A box on this form', library: 'From your library' }[s.from]))));
}

// ------------------------------------------------------------------ the AI

function toAiSettings(context) {
  openSection(context, 'ai-setup');
  announce('The ✦ Remote AI is off. Turn it on under ✦ Remote AI here in Settings, then come back to the Flows tab.');
}

function aiUnavailable(context) {
  return aiReady(context.data.settings) ? null : Paragraph({ muted: true }, 'The ✦ Remote AI is off. ',
    Button({ variant: 'link', size: 's', 'data-key': 'fl-ai-settings', onclick: () => toAiSettings(context) }, 'Turn it on in Settings'), ', or make it manually.');
}

/**
 * Ask the remote AI for this page's profile: for a form, the fields it collects; for a page, where they are.
 * Resolves how many fields the answer had, or null when nothing was sent or the answer wasn't used.
 */
// presentFor(pageText): another way to show the request (the assistant's, on the page), given the page's text now.
// viewsFor(pageText): the other views of this page the person let in (the assistant's looks: another tab open),
// each { html } as it was captured then, sent with a page to clip's request so its template reads across them.
async function askAi(context, keys = flowUi.aiKeys, { presentFor = null, viewsFor = null, newFields = true } = {}) {
  let found = null;
  let left = [];
  const { ui, data } = context;
  const flow = currentFlow(data);
  const page = currentPage(data);
  if (!flow || !page?.draft) return null;
  const lib = flowLib(flow, data.lib);
  // With no case there are no known values, so every value beside a label on the page is treated as personal: the
  // AI needs the page's layout and labels, never what it says about someone. A title or body text is left to the
  // detectors (the privacy model), and to the person, who can redact more in the preview.
  const extraKnown = await labelledKnown(ui.page.id, { modelReady: modelReady(), scan: (t) => scanText(t) });
  const ai = { ...context, lib, extraKnown };
  const now = presentFor || viewsFor ? (await pageTextOf(ui.page.id).catch(() => null))?.text ?? null : null;
  const present = presentFor ? presentFor(now) : null;
  if (page.role === 'output') {
    // The boxes the person can see, as the look shows them (lib/agent.js unseenIn()), each as a flow fills it.
    const form = flowForm(await describeForm(ui.page.id, { schema: PROFILE_SCHEMA, pageBoxes: true, seen: true }));
    const boxes = formBoxes(form);
    // The page of the form open, when its pages share an address (lib/drafts.js pageProbes()).
    const markers = pageProbes(page.draft);
    const formPage = Object.keys(markers).length ? formPageOf(page.draft, await probeTab(ui.page.id, { schema: page.draft.profile.schema, fields: markers }).catch(() => ({}))) : 0;
    await runAi(ai, 'flowForm', { form, title: ui.page.title, url: ui.page.url, guidance: flow.guidance, procedure: procedureGuidance(flow, page) }, async (out) => {
      const at = `${flow.id}:${page.id}`;
      const r = await updateFlow(flow.id, (f) => {
        const p = pageOf(f, page.id);
        const passed = passedFor(boxesPassed.get(at), p.draft);
        if (out.name && /^Form to fill \d+$/.test(p.name)) renamePage(p, out.name);
        const res = applyFormAnswer(f, page.id, out, boxes, { passed, url: testAddress(ui.page.url, formPage), newFields });
        // The boxes kept from the form's other page keep what their test found there; the rest is tested again.
        boxesPassed.set(at, carryPassed(passed, p.draft, res.kept));
        return res;
      });
      flowUi.manual = true;
      found = r.mapped;
      left = r.left.map((b) => b.label);
      announce(`The AI found ${plural(r.mapped, 'field')} on this form${r.added ? `, ${r.added} new to the flow` : ''}${r.dropped.length ? `; ${r.dropped.length} suggestions weren’t boxes on it` : ''}${r.left.length ? `. Left empty, as no step has a value for ${r.left.length === 1 ? 'it' : 'them'}: ${r.left.slice(0, 5).map((b) => b.label).join(', ')}${r.left.length > 5 ? ` and ${r.left.length - 5} more` : ''}` : ''}. Check them, then test.`);
    }, { present });
    // Questions on the form that add boxes once answered (lib/agent.js revealsBoxes()), by their words: the boxes
    // they add aren't on the page until then.
    const reveals = [...new Set([...form.controls, ...form.groups.flatMap((g) => g.controls)].filter((c) => c.reveals).map((c) => c.section || c.label).filter(Boolean))];
    return newFields && !reveals.length ? found : { found, left, reveals };
  }
  const want = (keys?.length ? keys : Object.keys(flow.fields)).filter((k) => flow.fields[k] && !flow.fields[k].manual);
  if (!want.length) { announce('The flow has no fields to find yet. Make a form to fill first: its fields are what the pages gather.'); return null; }
  // What the person can see, as the look shows them (lib/agent.js unseenIn()).
  const snap = await captureTab(ui.page.id, { seen: true });
  const targets = pagesOf(flow, 'output').map((p) => p.name);
  // Not the view open now again (the page moved on only a little since it was let in, a clock on it).
  const views = viewsFor && typeof now === 'string' ? viewsFor(now).filter((v) => v.html !== snap.html) : [];
  await runAi(ai, 'profile', { html: snap.html, views, url: ui.page.url, title: ui.page.title, document, keys: want, targets, guidance: flow.guidance, procedure: procedureGuidance(flow, page) }, async (out) => {
    redactedFor.set(`${flow.id}:${page.id}`, { texts: out.redacted || [], names: out.redactedNames || [], kinds: out.redactedKinds || null, labelWords: extraKnown.labelWords || [], modelReady: modelReady(), caseId: caseNow(context), url: ui.page.url });
    await updateFlow(flow.id, (f) => applyPageAnswer(pageOf(f, page.id), out.fields, { only: keys?.length ? keys : null, defs: f.fields }));
    Object.assign(flowUi, { manual: true, aiKeys: null, probes: {} });
    found = Object.keys(out.fields).length;
    announce(`The AI found ${plural(Object.keys(out.fields).length, 'field')} on this page${out.dropped.length ? `; ${out.dropped.length} left out` : ''}${out.problems?.length ? `; ${plural(out.problems.length, 'problem')} reading it` : ''}. Check them, then test.`);
  }, { present });
  return found;
}

// What the leak check needs of the page in the tab (lib/drafts.js judgeTest()): its values; its labels and a table's
// safe-looking words (privacy-detect.js safeCell(), the rows a template finds a value by: "Tenancy agreement
// signed", "Rent"), which aren't a person's; and the values beside a label, always counted.
// What the last template request on each page redacted, by flow and page, with the case and the address it was made
// on: in this sidebar's memory only, as the leak check's data (never exempt as a heading). Used only on that
// address for that case (another record's test doesn't take its model's word), replaced by the next request on the
// page, and forgotten when the case changes, the flow is deleted or the assistant's conversation ends.
const redactedFor = new Map();
export function forgetRedacted(flowId = null) { for (const k of [...redactedFor.keys()]) if (!flowId || k.startsWith(`${flowId}:`)) redactedFor.delete(k); }
async function leakInputs(tabId, at = '', { caseId = null, url = '', knownWords = [] } = {}) {
  const values = (await pageValues(tabId).catch(() => [])) || [];
  const words = (await ask(tabId, { type: 'powerloader:pageWords', detail: true }).catch(() => [])) || [];
  const detail = (await ask(tabId, { type: 'powerloader:labelledValues', detail: true }).catch(() => [])) || [];
  const kept = redactedFor.get(at);
  const last = kept && kept.caseId === caseId && kept.url === url ? kept : null;
  return leakInputsFrom({ values, words, detail, redacted: last?.texts || [], names: last?.names || [], labelWords: last?.labelWords || [], knownWords, modelReady: !!last?.modelReady });
}

// ------------------------------------------------------------------ the values read while a flow is made
// Each page's values as its last test here read them, by flow and page: in this sidebar's memory only, never
// stored (drafts outlive the case), and only the flow's own fields, as the case would store them. Forgotten when the
// case open then ends (or another opens) and when the flow is deleted. A page made later uses them to tell which part
// of its address is which value.
const valuesRead = new Map();
const caseNow = (context) => context.data.case?.id || null;
/**
 * Forget, at once, what was read while another case was open (the case ended, was discarded or changed) and what
 * was read for a flow that's gone. Called whenever the sidebar loads what is stored (sidebar.js load()), and here.
 */
export function forgetValuesBut(caseId, flows = null) {
  const ids = flows && new Set(flows.map((f) => f.id));
  for (const [flowId, got] of valuesRead) if (got.caseId !== caseId || (ids && !ids.has(flowId))) valuesRead.delete(flowId);
  for (const [k, got] of redactedFor) if (got.caseId !== caseId || (ids && !ids.has(k.split(':')[0]))) redactedFor.delete(k);
}
const forgetStale = (context) => forgetValuesBut(caseNow(context), context.data.flows || null);
export function forgetValues(flowId) { valuesRead.delete(flowId); forgetRedacted(flowId); }
export function rememberValues(context, flow, pageId, probes) {
  forgetStale(context);
  const got = {};
  for (const [k, p] of Object.entries(probes || {})) {
    const def = flow.fields?.[k];
    if (!def || p.rows || p.count !== 1 || typeof p.value !== 'string' || !p.value.trim()) continue;
    // As a clip keeps it, and so as a link fills it: the value read, if it is one of its field's type.
    if (validateValue(def, p.value).ok) got[k] = p.value;
  }
  if (!valuesRead.has(flow.id)) valuesRead.set(flow.id, Object.assign(new Map(), { caseId: caseNow(context) }));
  valuesRead.get(flow.id).set(pageId, got);
}
// A case of this flow: started from it (its library is the flow's own, flow-<id>-<hash>).
const caseOfFlow = (c, flow) => { const m = /^flow-(.+)-([^-]+)$/.exec(String(c?.library?.commit || '')); return !!m && m[1] === String(flow.id).replace(/^f-/, ''); };
/**
 * The values known while making a flow's page: those its other pages read when tested here, and the open case's if
 * it is a case of this flow, with its reference as ref. Only the flow's own fields, and never one the page itself
 * reads (a page can't be opened by a value found on it). { key: value }.
 */
export function knownValues(context, flowId, pageId) {
  forgetStale(context);
  const flow = (context.data.flows || []).find((f) => f.id === flowId);
  if (!flow) return {};
  const own = new Set(Object.keys(pageOf(flow, pageId)?.draft?.profile?.fields || {}));
  const pages = new Set(flow.pages.map((p) => p.id));
  const out = {};
  for (const [id, got] of valuesRead.get(flowId) || []) if (id !== pageId && pages.has(id)) Object.assign(out, got);
  const c = context.data.case;
  const lib = context.data.caseLib;
  if (caseOfFlow(c, flow) && lib) Object.assign(out, caseVars(c, lib));
  for (const k of Object.keys(out)) if ((k !== 'ref' && !flow.fields?.[k]) || own.has(k)) delete out[k];
  delete out[PATTERNS];
  return out;
}
/**
 * Addresses seen on this computer to try a link on (lib/assistant/tools.js tryLink()), with the values known for each:
 * a page's own address when it was tested in this session (values read then, kept in memory only), and each page of
 * the flow the open case of it visited (the case's values). Real addresses and values: for the approval card only.
 * [{ pageId, url, vars }]
 */
export function linkSamples(context, flowId) {
  const flow = (context.data.flows || []).find((f) => f.id === flowId);
  if (!flow) return [];
  const out = [];
  const known = knownValues(context, flowId, null);
  const tested = valuesRead.get(flowId) || new Map();
  for (const p of flow.pages) if (tested.has(p.id) && /^https?:\/\//.test(p.url || '') && !p.url.includes('{')) out.push({ pageId: p.id, url: p.url, vars: known });
  const c = context.data.case;
  const lib = context.data.caseLib;
  const E = globalThis.PowerLoaderExtract;
  if (caseOfFlow(c, flow) && lib && E) {
    const vars = caseVars(c, lib);
    const seen = new Set();
    for (const e of c.log || []) {
      if (e.activity !== 'visit_page' || !e.url || seen.has(e.url)) continue;
      seen.add(e.url);
      const p = flow.pages.find((x) => x.draft && E.matchUrl(x.draft.profile.match, e.url));
      if (p) out.push({ pageId: p.id, url: e.url, vars });
    }
  }
  return out.slice(0, 50);
}

/**
 * What a page's address means for a case, for the assistant: the fields it needs, whether part of it is no value
 * known or more than one (left as the case reference), whether it is the same for every case, and the values found
 * there only written another way (leading zeros). Field keys only, never a value.
 */
export function addressNote(context, flowId, page) {
  const pattern = page?.draft?.profile?.urlPattern || '';
  const needs = addressNeeds(pattern);
  const url = page?.draft?.tested?.url;
  const flow = (context.data.flows || []).find((f) => f.id === flowId);
  const got = url ? addressPattern(url, knownValues(context, flowId, page.id), flow?.fields || {}) : null;
  // An id the pattern left out (in the query or a route): not the same for every case, but none a case can give.
  const unknown = !!got?.unknown?.length;
  // shown: a saved address with a query or route, for the person to check it holds nobody's details; held: none
  // saved, as the address held one of the case's values.
  return { ...needs, same: needs.same && !unknown, unknown, padded: got?.padded || [], ambiguous: !!got?.ambiguous?.length, shown: /[?#]/.test(pattern), held: !!page?.draft && !pattern };
}

// ------------------------------------------------------------------ testing

// The form boxes each form page's tests found, with where, for its template now, by flow and page (runTest,
// lib/drafts.js notePassed()): kept while this sidebar is open.
const boxesPassed = new Map();

async function runTest(context) {
  const { ui, data } = context;
  let flow = currentFlow(data);
  let page = currentPage(data);
  if (!flow || !page?.draft) return;
  // A page to clip made here: its address again, now more of the values in it may be known.
  if (page.role === 'input' && !page.draft.base && isWeb(ui.page?.url)) {
    const known = knownValues(context, flow.id, page.id);
    const next = structuredClone(page.draft);
    if (readdress(next, ui.page.url, known, flow.fields)) {
      const saved = await updateFlow(flow.id, (f) => { const q = pageOf(f, page.id); if (q.url === q.draft.profile.urlPattern) q.url = next.profile.urlPattern; q.draft.profile.urlPattern = next.profile.urlPattern; settleSchema(q.draft.profile); return structuredClone(f); });
      flow = saved || flow;
      page = pageOf(flow, page.id) || page;
    }
  }
  const lib = flowLib(flow, data.lib);
  try {
    let test;
    if (page.role === 'output') {
      const boxes = Object.fromEntries(picksOf(page.draft).filter((p) => p.key).map((p) => [probeTarget(p), probeTarget(p)]));
      // A form of two pages is tested on each, with its whole template: a box found on the other page passes here.
      // A form of more than one page at one address: each of its pages is told by its heading, and kept apart.
      const memory = boxesPassed.get(`${flow.id}:${page.id}`) || {};
      const probes = await probeTab(ui.page.id, { schema: page.draft.profile.schema, fields: { ...boxes, ...pageProbes(page.draft) } });
      test = judgeFillTest(page.draft, probes, { url: testAddress(ui.page.url, formPageOf(page.draft, probes)), lib, passed: passedFor(memory, page.draft) });
      boxesPassed.set(`${flow.id}:${page.id}`, notePassed(memory, page.draft, test));
    } else {
      // A value only some cases have is looked for only in the page itself: past it, the fallback could find another.
      const probes = await probeTab(ui.page.id, page.draft.profile, { light: Object.keys(page.draft.profile.fields || {}).filter((k) => lib?.fields[k]?.sometimes) });
      flowUi.probes = probes;
      rememberValues(context, flow, page.id, probes);
      test = judgeTest(page.draft, probes, { url: ui.page.url, lib, ...(await leakInputs(ui.page.id, `${flow.id}:${page.id}`, { caseId: caseNow(context), url: ui.page.url, knownWords: flowWords({ lib, flow }) })) });
    }
    await updateFlow(flow.id, (f) => { recordTest(pageOf(f, page.id).draft, test); boundChecked(f, page.id, test); });
    const failed = Object.values(test.fields).filter((x) => !x.ok).length;
    // A form's boxes missing from a page that has others of it: perhaps another page of the form at the same address.
    const missing = page.role === 'output' && Object.values(test.fields).some((x) => x.ok && x.count) && Object.values(test.fields).some((x) => !x.ok && !x.count);
    announce(test.ok ? 'Test passed on this page.' : `Test failed: ${failed ? plural(failed, 'field') : test.leaks[0] || 'nothing found on the page'}${missing ? '. Another page of the form? Test it on each of its pages: a box found on one passes on the others' : ''}`);
    context.act.refresh();
    return test;
  } catch (e) { announce(`Couldn’t test: ${describeError(e)}`, { error: true }); }
  context.act.refresh();
  return null;
}

/**
 * For the assistant's open_page: the drafted page it asked for, when it isn't made yet and the tab can be
 * made into it (a page to clip or a form, on a site the rules don't block). null otherwise.
 */
export function pageToMakeHere(context, flowId, pageId) {
  const flow = (context.data.flows || []).find((f) => f.id === flowId);
  const page = flow && pageId && pageOf(flow, pageId);
  if (!page || !['input', 'output'].includes(page.role)) return null;
  if (!isWeb(context.ui.page?.url) || context.ui.info?.blocked?.[page.role === 'output' ? 'fill' : 'read']) return null;
  // A page made but never tested, opened again on another page (its values are on the notice, not the tenancy it
  // was first made from): made again from this tab. A page tested OK stays as it is.
  if (page.draft && (page.draft.tested?.ok || pageMatches(page, context.ui.page.url, E.matchUrl))) return null;
  return page;
}

/**
 * The person's "It's open" on the assistant's open_page, for a page not made yet (or made, never tested, and now
 * opened on another page): the tab is made into that page,
 * as Use the current page does (Firefox asks for the site first, in the click). true when it was.
 */
export async function makePageHere(context, flowId, pageId) {
  const page = pageToMakeHere(context, flowId, pageId);
  if (!page) return false;
  const { ui, act } = context;
  if (!ui.info?.access) {
    await act.requestAccess();
    if (!context.ui.info?.access) { announce('Power Loader wasn’t allowed on this site, so it can’t use this page. Choose Allow when Firefox asks.'); return false; }
  }
  const values = await pageValues(ui.page.id).catch(() => []);
  await stopFlowPicking();
  try {
    // Made for the assistant's request, it is still as drafted: until its template finds values, the assistant can
    // still split it or merge another page into it.
    await updateFlow(flowId, (f) => { const drafted = pageOf(f, page.id)?.drafted; const p = bindPage(f, page.id, { url: ui.page.url, title: ui.page.title, values, known: knownValues(context, flowId, page.id) }); if (drafted) p.drafted = true; });
  } catch (e) { announce(describeError(e), { error: true }); return false; }
  announce(`${page.name}: using ${ui.page.title || ui.page.url}`);
  context.act.refresh();
  return true;
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// The fields a page to clip is for: bound to it by the assistant, or read by the procedure steps it holds. null
// (every field) when it has neither.
function pageKeys(flow, page) {
  const steps = isObj(flow.procedure?.doc) ? new Map(flattenSteps(flow.procedure.doc).map(({ step }) => [step.id, step])) : new Map();
  const keys = new Set(Object.entries(flow.fields).filter(([, f]) => f.bound?.page === page.id).map(([k]) => k));
  for (const id of page.procedure || []) for (const v of steps.get(id)?.reads || []) if (flow.fields[v]) keys.add(v);
  return keys.size ? [...keys] : null;
}

/**
 * make_template, for the assistant (lib/assistant/session.js): the page's ✦ template request, with
 * its own preview, then its test, on the page open in the tab. The page must already be made (its form or page in
 * use, which only the person chooses); the assistant never sets an address. { found, test: { ok, failed: [field keys] } }:
 * a form's test is by box, so only the fields' keys are said, never a selector.
 */
export async function templateForAssistant(given, flowId, pageId, { presentFor = null, viewsFor = null } = {}) {
  // The flows as stored now: the assistant has just bound values on this page (its labels go in the request), and
  // the sidebar's copy catches up only when the storage change reaches it. Without this, the request went without
  // them, and the template keyed on the step's words, not the page's ("consent" for a note that says "agreed").
  const stored = await readFlows();
  const context = { ...given, data: { ...given.data, flows: stored } };
  const flow = stored.find((f) => f.id === flowId);
  const page = flow && pageOf(flow, pageId);
  if (!page) throw new Refusal('That page isn’t in the flow');
  // The model is told ids only: a page's name may be words the person typed since the start.
  if (!page.draft) throw new Refusal(`\`${page.id}\` isn’t made yet: ask the person to open it with open_page, naming \`${page.id}\`; their “It’s open” makes it from their tab`);
  if (!pageMatches(page, context.ui.page?.url, E.matchUrl)) throw new Refusal(`\`${page.id}\` isn’t open in the tab: ask the person to open it`);
  Object.assign(flowUi, { open: flowId, page: pageId });
  // What this page is for: the values bound to it and those its procedure steps read, never every field of the flow
  // (a tenancy page shows a phone number too, which the case already has from its own page).
  // A form of a flow made from an organisation's procedure is filled with its values: a box for anything else is
  // left for the caseworker, not made a field no page gathers, which only the person could clear. On a flow whose
  // steps the assistant wrote, or the person's own ✦ request, a box is a new field as before.
  const fromProcedure = isObj(flow.procedure?.doc) && flow.procedure.from !== DESCRIBED;
  const answer = await askAi(context, page.role === 'input' ? pageKeys(flow, page) : null, { presentFor, viewsFor, newFields: page.role !== 'output' || !fromProcedure });
  if (answer === null || answer?.found === null) throw new Refusal('The person didn’t send the template request');
  const found = typeof answer === 'number' ? answer : answer.found;
  const left = typeof answer === 'number' ? [] : answer.left || [];
  const reveals = typeof answer === 'number' ? [] : answer.reveals || [];
  // Tested as the request left it: the context's data is from before its fields were saved.
  const saved = await readFlows();
  const test = await runTest({ ...context, data: { ...context.data, flows: saved } });
  if (!test) throw new Refusal('The page couldn’t be tested');
  // The flow as the test left it: a form's results are by box, given here by the field each box fills.
  const now = (await readFlow(flowId)) || flow;
  // Words from the page in the template (said as yes or no, never which): in the page's name, which the template
  // carries, the assistant can rename it; elsewhere, another request may not repeat them.
  const leaked = !!test.leaks?.length;
  const values = leaked ? await pageValues(context.ui.page.id).catch(() => []) : [];
  const inName = leaked && leaksIn(JSON.stringify(String(pageOf(now, pageId)?.draft?.profile?.name || '')), values).length > 0;
  // Found where the template looks, but not a value of its type ("None requested" for a date): perhaps a value
  // this case hasn't.
  const misread = page.role === 'input' ? Object.entries(test.fields || {}).filter(([, f]) => !f.ok && f.count === 1).map(([k]) => k) : [];
  // What on the page may hide what it found nothing for (a tab not open, a part still loading…): kinds, never words.
  const why = [...new Set(Object.values(test.fields || {}).filter((f) => !f.ok).flatMap((f) => f.why || []))];
  // What its address needs for a case (field keys only), for the assistant to say plainly when a case can't open it.
  const address = page.role === 'input' ? addressNote(context, flowId, pageOf(now, pageId)) : null;
  // What its request redacted, as counts by kind only (never a text), for the driver's metrics.
  const redacted = redactedFor.get(`${flowId}:${pageId}`)?.kinds || null;
  return { found, ...(left.length ? { left } : {}), ...(reveals.length ? { reveals } : {}), ...(redacted ? { redacted } : {}), test: { ok: !!test.ok, failed: failedKeys(now, pageOf(now, pageId), test), misread, leaks: leaked, inName, why }, ...(address ? { address } : {}) };
}

// ------------------------------------------------------------------ problems and their fixes

function fixButtons(context, flow, i) {
  const { act } = context;
  const out = [];
  const open = (pageId, keys = null) => Button({
    variant: 'link', size: 's', 'data-key': `fx-open-${i.code}-${pageId}-${i.key || ''}`,
    onclick: async () => { await openAt(flow.id, pageId); flowUi.aiKeys = keys; act.refresh(); },
  }, `Open ${pageOf(flow, pageId)?.name || 'the page'}`);
  const ai = (pageId, keys, label = '✦ Fix with AI') => Button({
    variant: 'link-magic', size: 's', 'data-key': `fx-ai-${i.code}-${pageId}-${i.key || ''}`, disabled: context.aiBusy,
    onclick: async () => {
      if (!aiReady(context.data.settings)) { toAiSettings(context); return; }
      await openAt(flow.id, pageId);
      flowUi.aiKeys = keys;
      const page = pageOf(flow, pageId);
      if (page?.draft && pageMatches(page, context.ui.page?.url, E.matchUrl) && context.ui.info?.access) await askAi(context, keys);
      else announce(`Go to ${page?.name || 'the page'}, then press ✦ there`);
      act.refresh();
    },
  }, label);
  if (i.code === 'when-bad') {
    // A condition that is wrong in itself is taken off alone; a step that can't have one loses them all.
    const one = i.when !== undefined && conditionsOf(pageOf(flow, i.pageId)?.step?.when).length > 1;
    out.push(Button({
      variant: 'link', size: 's', 'data-key': `fx-when-${i.pageId}${i.when !== undefined ? `-${i.when}` : ''}`,
      onclick: () => change(context, (f) => (one ? removeCondition(pageOf(f, i.pageId), i.when) : setStepWhen(pageOf(f, i.pageId), null)), one ? 'Condition removed' : 'Condition removed: the step is always needed'),
    }, 'Remove the condition'));
  }
  if (i.code === 'procedure-missing') out.push(Button({ variant: 'link', size: 's', 'data-key': 'fx-procedure-missing', onclick: () => showMissingSteps(context) }, 'Show them'));
  if (i.code === 'no-name') out.push(Button({ variant: 'link', size: 's', 'data-key': 'fx-name', onclick: () => document.querySelector('[data-key="fl-name"]')?.focus() }, 'Name it'));
  if (i.pageId) {
    if (flowUi.page !== i.pageId) out.push(open(i.pageId, i.keys || null));
    if (i.ai) out.push(ai(i.pageId, i.keys || null));
    if (['untested', 'changed'].includes(i.code) && flowUi.page === i.pageId) out.push(Button({ variant: 'link', size: 's', 'data-key': `fx-test-${i.pageId}`, onclick: () => runTest(context) }, 'Test it now'));
  }
  if (i.code === 'not-gathered') {
    for (const p of pagesOf(flow, 'input')) {
      if (flowUi.page !== p.id) out.push(open(p.id, i.keys));
      if (p.draft) out.push(ai(p.id, i.keys, `✦ Find it on ${p.name}`));
    }
    out.push(Button({ variant: 'link', size: 's', 'data-key': `fx-typed-${i.key}`, onclick: () => change(context, (f) => setField(f, i.key, { manual: true }), 'Marked as typed by the caseworker') }, 'The caseworker types it'));
  }
  if (i.code === 'not-used') {
    for (const p of pagesOf(flow, 'input').filter((x) => keysOf(x).includes(i.key))) {
      out.push(Button({ variant: 'link', size: 's', 'data-key': `fx-unmap-${p.id}-${i.key}`, onclick: () => change(context, (f) => unmapKey(pageOf(f, p.id), i.key), 'Removed from that page') }, `Stop reading it on ${p.name}`));
    }
  }
  if (i.code === 'unused') out.push(Button({ icon: 'trash', variant: 'link-warning', size: 's', 'data-key': `fx-rm-${i.key}`, onclick: () => change(context, (f) => removeField(f, i.key), 'Field removed') }, 'Remove the field'));
  return out.length ? h('div', { class: 'row', style: 'gap:10px' }, out) : null;
}

// The checks' state in a pill: [tone, words].
function checksPill(flow, all, page = false) {
  const issues = all.filter((i) => i.level !== 'todo');
  const errors = issues.filter((i) => i.level === 'error');
  return errors.length ? ['bad', plural(errors.length, 'problem')] : issues.length ? ['warn', plural(issues.length, 'warning')]
    : all.some((i) => i.level === 'todo') ? ['', page ? 'Not visited yet' : `✓ Ready for ${routesGrounded(flow)}`] : ['ok', page ? '✓ No problems' : '✓ Ready to export'];
}

function problemsList(context, flow, all, { title = 'Checks', page = false, made = true, head = true } = {}) {
  // Pages on a route no case has taken yet are flagged, never shouted: a quiet line, not a problem or a warning.
  const todo = all.filter((i) => i.level === 'todo');
  const issues = all.filter((i) => i.level !== 'todo');
  const quiet = todo.length ? Paragraph({ muted: true, 'data-key': page ? 'fx-not-visited' : 'fl-not-visited' }, page
    ? 'Not visited yet: no case has taken this route. Ground it with a case that does.'
    : `Not visited yet: ${plural(todo.length, 'page')}, on routes no case has taken. Each is grounded with a case that takes its route.`) : null;
  const pill = checksPill(flow, all, page);
  return h('div', { class: 'stack', style: 'gap:6px' },
    head ? h('div', { class: 'sec-title' }, h('span', {}, title), h('span', { class: `pill ${pill[0]}`.trim() }, pill[1])) : null,
    issues.length ? h('ul', { class: 'plain stack', style: 'gap:8px' }, issues.map((i) => h('li', { class: `notice ${i.level === 'error' ? 'bad' : 'warn'} stack`, style: 'gap:4px' },
      h('span', {}, i.text), fixButtons(context, flow, i))))
      : todo.length || !made ? null : Paragraph({ muted: true }, page ? 'This page is made and tested.' : 'Every page is made and tested, and every field a form needs is gathered.'),
    quiet);
}

// "the routes grounded" for the pill of a flow partly grounded: "1 of 9 routes", or "no route yet".
const routesGrounded = (flow) => {
  const routes = routesOfFlow(flow) || [];
  const n = routes.filter((r) => r.grounded).length;
  // A graph's pages are grounded one by one.
  if (routes.some((r) => r.page)) return `${n} of ${plural(routes.length, 'page')}`;
  return n ? `${n} of ${plural(routes.length, 'route')}` : 'no route yet';
};

/**
 * A flow made from a procedure with more than one route: its routes, folded, each by its last question and answer
 * in the procedure's words, grounded (with the date) or not visited yet.
 */
function routesSection(flow, routes = routesOfFlow(flow)) {
  if (!routes || routes.length < 2) return null;
  // A graph: its pages are grounded one by one, wherever a case reaches them from; the count, and each page's state
  // is on the page.
  if (routes.some((r) => r.page)) {
    return Paragraph({ muted: true, 'data-key': 'fl-routes' }, `Pages grounded: ${routes.filter((r) => r.grounded).length} of ${routes.length}. Each page is grounded once, by any case that reaches it.`);
  }
  const doc = flow.procedure.doc;
  const question = new Map(flattenSteps(doc).map(({ step }) => [step.id, step.text]));
  const day = (on) => { const d = new Date(`${on}T00:00:00Z`); return Number.isNaN(d.getTime()) ? on : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };
  const n = routes.filter((r) => r.grounded).length;
  return h('details', { 'data-key': 'fl-routes' },
    h('summary', {}, `Routes: ${n} of ${routes.length} grounded`),
    h('ol', { class: 'stack', style: 'gap:6px;margin-top:6px' }, routes.map((r, i) => h('li', { 'data-key': `fl-route-${i}` },
      // The question that sets the route apart, and its answer: the ones before it are left out, to keep it short.
      r.path.length ? [h('span', {}, `${question.get(r.path.at(-1).step) || r.path.at(-1).step} `), h('b', {}, r.path.at(-1).answer)] : h('span', {}, 'Every case'), ' ',
      h('span', { class: `pill ${r.grounded ? 'ok' : ''}`.trim() }, r.grounded ? (r.on ? `✓ Grounded ${day(r.on)}` : '✓ Grounded') : 'Not visited yet')))));
}

// ------------------------------------------------------------------ the list

async function importFile(context, file) {
  try {
    const flow = importFlow(JSON.parse(await file.text()));
    await updateFlows((list) => { list.push(flow); });
    await context.act.reload();
    await openAt(flow.id);
    announce(`Imported ${flow.name}. Test each page here before you export it again.`);
  } catch (e) { announce(`Couldn’t import: ${describeError(e)}`, { error: true }); }
  context.act.refresh();
}

/** Start a case from a flow: any flow whose files pass the library's checks. Untested pages are a warning. */
export async function startFromFlow(context, flow, { libraryPath = null } = {}) {
  const { data, act } = context;
  if (data.case) { announce('Power Loader works on one case at a time. Finish or discard the open case first: the buttons are at the bottom of the Case tab.'); return; }
  const can = startable(flow, { access: data.access });
  if (!can.ok) { announce(`Can’t start a case from ${flow.name || 'this flow'}: ${can.reason}`, { error: true }); return; }
  const doubts = [
    can.failed.length ? `${can.failed.join(', ')} failed ${can.failed.length === 1 ? 'its' : 'their'} last test.` : '',
    can.untested.length ? `${can.untested.join(', ')} ${can.untested.length === 1 ? 'hasn’t' : 'haven’t'} been tested on this computer.` : '',
    can.unmade.length ? `${can.unmade.join(', ')} ${can.unmade.length === 1 ? 'isn’t' : 'aren’t'} made yet, so ${can.unmade.length === 1 ? 'it' : 'they'} can’t be clipped.` : '',
    // Every fetch step is listed with the systems it reads, so a flow from a file can't fetch unseen.
    ...can.fetches.map((f) => `${f.name} fetches pages in the background from ${f.hosts.join(', ') || 'its page’s system'} when you press its button.`),
  ].filter(Boolean);
  if (doubts.length && !await confirmDialog({
    title: `Start a case from ${flow.name || 'this flow'}?`,
    text: `${doubts.join(' ')} Values are still checked against their fields as you clip.`, confirm: 'Start case',
  })) return;
  await act.startFlow(flow.id, { libraryPath, flow });
}

/** An empty flow, built by hand (Build it by hand, on the start card): name, the name typed there. */
export async function startNewFlow(context, { name = '', guidance = '' } = {}) {
  const flow = newFlow({ name: name.slice(0, 80), guidance });
  await updateFlows((list) => { list.push(flow); });
  await context.act.reload();
  await openAt(flow.id);
  context.ui.tab = 'flows';
  announce(name ? `New flow ${flow.name}. Add guidance if you like, then open the form to fill.` : 'New flow. Name it, add guidance if you like, then open the form to fill.');
  await context.act.refresh();
  document.querySelector('[data-key="fl-name"]')?.focus();
  return flow;
}

/**
 * Make a flow from a library form (New flow, step 1): its fill profile and the page profiles that read its fields,
 * to change or to use as it is. Resolves whether the flow was made.
 */
export async function makeFlowFromForm(context, formId) {
  try {
    const flow = flowFromLibrary(context.data.lib, [formId]);
    await updateFlows((list) => { list.push(flow); });
    await context.act.reload();
    await openAt(flow.id);
    announce(`Made ${flow.name} from the library: ${plural(pagesOf(flow, 'input').length, 'page')} to clip`);
    await context.act.refresh();
    return true;
  } catch (e) { announce(describeError(e)); context.act.refresh(); return false; }
}

/** The connected library's flows, each opened as an import is: [{ path, flow }]. One that won't open is left out. */
export function libraryFlows(context) {
  const lib = context.data.lib;
  return (lib?.flows || []).map((e) => { try { return { path: e.path, flow: libraryFlow(lib, e.path) }; } catch { return null; } }).filter(Boolean);
}

/** A library flow on the Flows tab: read-only. It can be looked at, started, or copied to this computer to edit. */
function libraryFlowCard(context, { path, flow }) {
  const { data } = context;
  const open = flowUi.libView === path;
  const steps = journeyOf(flow);
  return h('div', { class: 'fcard flow', 'data-key': `fl-lib-${flow.id}` },
    h('span', { class: 'nm' }, flow.name || 'Untitled flow'),
    h('span', { class: 'meta' }, `${pagesOf(flow, 'output').map((p) => p.name).join(' + ') || 'No form to fill'} · ${plural(steps.length, 'step')}`),
    h('span', { class: 'acts' },
      Button({ icon: open ? 'eye-off' : 'eye', size: 's', 'data-key': `fl-lib-view-${flow.id}`, 'aria-expanded': String(open), 'aria-label': `${open ? 'Hide' : 'View'} ${flow.name || 'Untitled flow'}`, onclick: () => { flowUi.libView = open ? null : path; context.act.render(); } }, open ? 'Hide' : 'View'),
      Button({
        icon: 'copy', size: 's', 'aria-label': `Edit a copy of ${flow.name || 'Untitled flow'}`, 'data-key': `fl-lib-copy-${flow.id}`,
        onclick: async () => {
          try {
            const copy = copyLibraryFlow(data.lib, path);
            await updateFlows((list) => { list.push(copy); });
            await context.act.reload();
            announce(`Copied ${copy.name} to this computer: edit the copy. The library’s flow isn’t changed.`);
            await openAt(copy.id);
          } catch (e) { announce(describeError(e)); }
          context.act.refresh();
        },
      }, 'Edit a copy'),
      Button({ icon: 'play', variant: 'primary', size: 's', 'data-key': `fl-lib-try-${flow.id}`, 'aria-label': `Try ${flow.name || 'Untitled flow'}`, disabled: !!data.case, title: data.case ? 'Finish or discard the open case first, in Casework' : undefined, onclick: () => context.act.tryFlow(flow, { libraryPath: path }) }, 'Try')),
    open ? h('div', { class: 'stack', style: 'gap:4px', 'data-key': `fl-lib-detail-${flow.id}` },
      flow.guidance ? Paragraph({ style: 'white-space:pre-wrap' }, flow.guidance) : null,
      viewSwitch(context, `lib-${flow.id}`),
      asText(context)
        ? h('ol', { class: 'stack', style: 'gap:2px' }, steps.map((p) => h('li', {}, h('b', {}, p.name), ` · ${ROLES[p.role]}${p.step?.text ? `: ${p.step.text}` : ''}`)))
        : flowVisual(context, flow, [], { openPage: null, status: false })) : null);
}

function listView(context) {
  const starting = startView(context);
  if (starting) return starting;
  const { data } = context;
  const flows = data.flows || [];
  return [
    h('div', { class: 'stack' },
      h('h2', { class: 'start-title' }, 'Flows'),
      Paragraph({ muted: true }, 'A flow is the forms a case fills, the pages it clips from, and the fields that go between them. Make one on the real pages, test it, and export it for your forms library. You don’t need a library connected.')),
    h('div', { class: 'row' },
      Button({ icon: 'plus', variant: 'primary', 'data-key': 'fl-new', onclick: () => pressNewFlow(context) }, 'New flow'),
      Button({ icon: 'upload', 'aria-label': 'Import a flow', 'data-key': 'fl-import-btn', onclick: () => document.getElementById('fl-import')?.click() }, 'Import…'),
      h('input', { type: 'file', id: 'fl-import', accept: '.json,application/json', hidden: true, 'aria-label': 'Flow file to import', onchange: (e) => { const f = e.target.files?.[0]; if (f) importFile(context, f); } })),
    libraryFlows(context).length ? [
      h('div', { class: 'sec-title' }, h('span', {}, 'From your library')),
      h('div', { class: 'stack', 'data-key': 'fl-library-flows' }, libraryFlows(context).map((x) => libraryFlowCard(context, x))),
    ] : null,
    h('div', { class: 'sec-title' }, h('span', {}, 'On this computer'), h('span', {}, 'yours to edit')),
    flows.length ? h('div', { class: 'stack' }, flows.map((f) => {
      const issues = checksOf(f, context.data.access);
      const errors = issues.filter((i) => i.level === 'error').length;
      return h('div', { class: 'fcard flow' },
        h('span', { class: 'nm' }, f.name || 'Untitled flow'),
        f.copiedFrom ? h('span', { class: 'meta', 'data-key': `fl-copied-${f.id}` }, `Copied from your library (commit ${f.copiedFrom.commit})`) : null,
        f.procedure ? h('span', { class: 'meta', 'data-key': `fl-procedure-${f.id}` }, f.procedure.from === 'described' ? 'Drafted with the ✦ assistant from your description' : `From the procedure ${f.procedure.name || f.procedure.id}`) : null,
        h('span', { class: 'meta' }, `${plural(pagesOf(f, 'output').length, 'form')} to fill · ${plural(pagesOf(f, 'input').length, 'page')} to clip${pagesOf(f, 'guide').length ? ` · ${plural(pagesOf(f, 'guide').length, 'page')} to visit` : ''}${pagesOf(f, 'scan').length ? ` · ${plural(pagesOf(f, 'scan').length, 'screenshot')} to read` : ''}${pagesOf(f, 'email').length ? ` · ${plural(pagesOf(f, 'email').length, 'email')}` : ''}${pagesOf(f, 'document').length ? ` · ${plural(pagesOf(f, 'document').length, 'document')}` : ''}${pagesOf(f, 'external').length ? ` · ${plural(pagesOf(f, 'external').length, 'external application')}` : ''}${pagesOf(f, 'fetch').length ? ` · ${plural(pagesOf(f, 'fetch').length, 'fetch step')}` : ''} · ${plural(Object.keys(f.fields).length, 'field')}`),
        h('span', { class: 'acts' },
          h('span', { class: `pill ${errors ? 'bad' : 'ok'}` }, errors ? plural(errors, 'problem') : exportedNow(f) ? '✓ Exported' : '✓ Ready'),
          Button({ icon: 'edit', variant: 'primary', size: 's', 'data-key': `fl-open-${f.id}`, 'aria-label': `Edit ${f.name || 'Untitled flow'}`, onclick: async () => { await openAt(f.id); context.act.refresh(); } }, 'Edit')));
    })) : h('div', { class: 'card' }, Paragraph({ muted: true }, 'No flows on this computer yet.')),
  ];
}

// ------------------------------------------------------------------ the overview

function pageStatus(flow, page, issues) {
  if (issues.some((i) => i.pageId === page.id && i.level === 'todo')) return h('span', { class: 'pill' }, 'Not visited yet');
  const mine = issues.filter((i) => i.pageId === page.id && i.level === 'error');
  if (page.role === 'fetch') return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : requestsOf(page).length ? h('span', { class: 'pill ok' }, `✓ Fetches ${plural(requestsOf(page).length, 'page')}`) : h('span', { class: 'pill warn' }, 'Fetches nothing yet');
  if (page.role === 'email') return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : h('span', { class: 'pill ok' }, '✓ Written');
  if (page.role === 'document') return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : h('span', { class: 'pill ok' }, page.document?.template ? '✓ Template set' : '✓ Written');
  if (page.role === 'external') return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : h('span', { class: 'pill ok' }, '✓ Ready');
  if (page.role === 'scan') return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : h('span', { class: 'pill ok' }, `✓ Reads ${plural(readsOf(page).length, 'value')}`);
  if (isBackPage(page)) return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : h('span', { class: 'pill ok' }, `✓ Goes back to ${backTarget(flow, page)?.name}`);
  if (isWaitPage(page)) return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : h('span', { class: 'pill ok' }, `✓ Waits ${plural(page.wait.days, 'day')}`);
  if (page.role === 'guide') return mine.length ? h('span', { class: 'pill bad' }, plural(mine.length, 'problem')) : issues.some((i) => i.pageId === page.id && i.code === 'guide-system') ? h('span', { class: 'pill warn' }, 'Check its address') : page.url ? h('span', { class: 'pill ok' }, `✓ ${page.step?.text ? 'With instructions' : 'Address set'}`) : h('span', { class: 'pill warn' }, 'No address yet');
  if (!page.draft) return h('span', { class: 'pill warn' }, 'Not made yet');
  if (mine.length) return h('span', { class: 'pill bad' }, plural(mine.length, 'problem'));
  return h('span', { class: 'pill ok' }, `✓ ${plural(keysOf(page).length, 'field')}, tested`);
}

function contractTable(context, flow, rows = contract(flow)) {
  const name = (ids) => ids.map((id) => pageOf(flow, id)?.name).filter(Boolean).join(', ');
  return h('div', { class: 'stack', style: 'gap:6px' },
    Paragraph({ muted: true }, 'What goes from the pages to the forms.'),
    rows.length ? rows.map((r) => {
      const id = `fl-f-${r.key}`;
      const status = r.derive !== undefined ? ['ok', 'Worked out'] : r.manual ? ['', 'Typed by the caseworker'] : r.gathered.length ? ['ok', `✓ From ${name(r.gathered)}`] : r.needed.length ? [r.required.length ? 'bad' : 'warn', 'Not gathered yet'] : ['warn', 'Not used'];
      return h('div', { class: 'stack', style: 'gap:2px;border-top:1px solid var(--border);padding-top:6px' },
        h('div', { class: 'row between', style: 'gap:2px 8px' },
          h('b', {}, r.label, r.required.length ? h('span', { class: 'muted', title: 'Required by a form' }, ' *') : null),
          h('span', { class: `pill ${status[0]}`, style: 'white-space:normal' }, status[1])),
        r.needed.length ? h('span', { class: 'muted' }, `For ${name(r.needed)}`) : null,
        r.derive !== undefined ? h('span', { class: 'muted', 'data-key': `${id}-derive` }, `Worked out: ${deriveText(r.derive, flow.fields, (k) => flow.fields[k]?.label || k)}. The caseworker can change it.`) : null,
        h('div', { class: 'row', style: 'gap:10px' },
          h('label', { class: 'sr', for: `${id}-type` }, `Type of ${r.label}`),
          h('select', { id: `${id}-type`, 'data-key': `${id}-type`, class: 'sm', style: 'width:auto', onchange: (e) => change(context, (f) => setField(f, r.key, { type: e.target.value })) },
            TYPES.map((t) => h('option', { value: t, selected: (r.type || 'text') === t }, TYPE_LABELS[t] || t))),
          h('label', { class: 'row', style: 'flex-wrap:nowrap;gap:4px' },
            h('input', { type: 'checkbox', 'data-key': `${id}-manual`, checked: !!r.manual, onchange: (e) => change(context, (f) => setField(f, r.key, { manual: e.target.checked })) }),
            'The caseworker types it'),
          // Read from a page, but only some cases have it (the assistant marks it, when the person says so): a page
          // without it passes its test. Shown only while marked, to see and undo.
          r.manual || !flow.fields[r.key]?.sometimes ? null : h('label', { class: 'row', style: 'flex-wrap:nowrap;gap:4px' },
            h('input', { type: 'checkbox', 'data-key': `${id}-sometimes`, checked: !!flow.fields[r.key]?.sometimes, onchange: (e) => change(context, (f) => setField(f, r.key, { sometimes: e.target.checked })) }),
            'Only on some cases'),
          Button({
            icon: 'trash', variant: 'link-warning', size: 's', 'data-key': `${id}-rm`,
            onclick: async () => { if (await confirmDialog({ title: `Remove ${r.label}?`, text: 'It’s removed from the flow and from every page that maps it.', confirm: 'Remove it', danger: true })) change(context, (f) => removeField(f, r.key), 'Field removed'); },
          }, 'Remove')));
    }) : Paragraph({ muted: true }, 'No fields yet. They come from the forms to fill: open one and let the AI work out what it collects, or add them manually.'));
}

async function exportNow(context, flow, issues) {
  const blocked = exportBlocked(issues);
  if (blocked) { announce(`Can’t export: ${blocked.text}`); return; }
  const leak = patternLeaksHere(context, flow)[0];
  if (leak) { announce(`Can’t export: the pattern ${leak.name} holds what looks like ${leak.why}. Change it in Patterns.`); return; }
  const errors = issues.filter((i) => i.level === 'error');
  if (errors.length && !await confirmDialog({
    title: `Export ${flow.name || 'this flow'} with ${plural(errors.length, 'problem')}?`,
    text: 'The file lists the problems. You can import it again to carry on, but a library maintainer can’t publish it until they’re fixed.', confirm: 'Export anyway',
  })) return;
  const body = exportFlow(flow, issues);
  body.exported = { from: `Power Loader ${browser.runtime.getManifest?.().version || ''}`.trim(), date: new Date().toISOString().slice(0, 10), contentHash: await contentHash(body) };
  try {
    await saveFile(flowFileName(flow), JSON.stringify(body, null, 2));
    await updateFlow(flow.id, (f) => { f.exported = { at: new Date().toISOString(), hash: body.exported.contentHash, snapshot: flowSnapshot(f) }; });
    announce(errors.length ? 'Exported, with its problems listed' : 'Exported. Send the file to a library maintainer.');
  } catch (e) { announce(`Couldn’t save: ${describeError(e)}`, { error: true }); }
  context.act.refresh();
}

// Advanced: the flow as a Playwright test, a .zip of one folder (lib/playwright-export.js says what is in it).
// It holds the flow's templates and Power Loader's own engine, never a case's values.
async function exportPlaywrightNow(context, flow, issues) {
  const blocked = exportBlocked(issues);
  if (blocked) { announce(`Can’t export: ${blocked.text}`); return; }
  const leak = patternLeaksHere(context, flow)[0];
  if (leak) { announce(`Can’t export: the pattern ${leak.name} holds what looks like ${leak.why}. Change it in Patterns.`); return; }
  try {
    const engine = await Promise.all(['lib/extract.js', 'lib/locators.js'].map(async (p) => (await fetch(browser.runtime.getURL(p))).text()));
    // The regex engine goes beside the script when a template uses named patterns, so it fills as Power Loader does.
    const regexSource = Object.keys(patternsOf(flow)).length ? await (await fetch(browser.runtime.getURL('vendor/re2js/re2js.mjs'))).text() : null;
    const files = exportPlaywright(exportFlow(flow, issues), { engineSource: engine.join('\n;\n'), convertProfile, regexSource });
    const folder = flowFileName(flow).replace(/\.flow\.json$/, '-playwright');
    await saveFile(`${folder}.zip`, zipFiles(Object.entries(files).map(([name, text]) => [`${folder}/${name}`, text])), 'application/zip');
    const left = (files['flow.spec.ts'].match(/^test\.fixme\(/gm) || []).length;
    announce(left ? `Saved. ${plural(left, 'step')} couldn’t be written as a test: its README says why.` : 'Saved. Its README says how to run it.');
  } catch (e) { announce(`Couldn’t save: ${describeError(e)}`, { error: true }); }
}

// The flow's name and guidance save as they're typed (shortly after typing stops) and when you leave the box.
const pending = new Map();
function saveText(context, flowId, field, value, now = false) {
  clearTimeout(pending.get(field));
  const run = () => {
    pending.delete(field);
    updateFlow(flowId, (f) => { f[field] = field === 'name' ? value.trim().slice(0, 80) : value.slice(0, 5000); }).catch((e) => announce(describeError(e)));
  };
  if (now) run(); else pending.set(field, setTimeout(run, 400));
}

// Save what's typed in the name and guidance now, before going somewhere else.
async function flushText(flowId) {
  const typed = Object.fromEntries(['name', 'guidance'].map((k) => [k, document.querySelector(`[data-key="fl-${k}"]`)?.value]).filter(([, v]) => v != null));
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
  if (Object.keys(typed).length) await updateFlow(flowId, (f) => { if (typed.name != null) f.name = typed.name.trim().slice(0, 80); if (typed.guidance != null) f.guidance = typed.guidance.slice(0, 5000); }).catch(() => {});
}

// Back to all flows: over the flow's tabs when it has them, else at the top of its overview.
const backToList = (context) => Button({ icon: 'back', variant: 'link', size: 's', 'data-key': 'fl-back-list', style: 'align-self:flex-start', onclick: async () => { await openAt(null); context.act.refresh(); } }, 'All flows');

// ------------------------------------------------------------------ the flow, as Casework shows a case of it

// A flow is drawn as Casework draws a case of it: its steps in the caseworker's order down a rail, each with its
// state, and the step being changed open in place under its row. Where you are is always in view (the bar under the
// tabs); everything about the flow as a whole is folded under the steps.

// Folded or open, by key, across redraws: what the person opened stays open.
const folds = new Map();
function fold({ key, dataKey, title, status = null, open = false, class: extra }, ...children) {
  return Section({
    'data-key': dataKey, class: ['fold', extra].filter(Boolean).join(' '), title, status,
    open: folds.has(key) ? folds.get(key) : open, ontoggle: (e) => { folds.set(key, e.currentTarget.open); },
  }, ...children);
}

// The step a page is: a page a fetch step fetches is its step's.
const stepIdOf = (page) => (page ? page.parent || page.id : null);
// ok, bad or todo, from the page's status pill.
const toneOf = (pill) => (/\bok\b/.test(pill?.props?.class || '') ? 'ok' : /\bbad\b/.test(pill?.props?.class || '') ? 'bad' : 'todo');
// A step's own status, with the pages it fetches.
function stepPill(flow, page, issues) {
  const kids = flow.pages.filter((p) => p.parent === page.id);
  const own = pageStatus(flow, page, issues);
  const bad = kids.map((k) => pageStatus(flow, k, issues)).find((x) => toneOf(x) === 'bad');
  return bad && toneOf(own) !== 'bad' ? h('span', { class: 'pill bad' }, 'A problem in its pages') : own;
}

// The step opened last, so a newly opened one is brought into view once.
let railOpen = null;

function stepsRail(context, flow, issues, open) {
  const order = journeyOf(flow);
  const here = flowPageHere(flow, context.ui.page?.url);
  const hereId = stepIdOf(here);
  const openId = stepIdOf(open);
  const pills = order.map((p) => stepPill(flow, p, issues));
  const tones = pills.map(toneOf);
  const ready = tones.filter((t) => t === 'ok').length;
  if (openId !== railOpen && openId && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => document.querySelector('.fl-rail .step.open')?.scrollIntoView?.({ block: 'start' }));
  railOpen = openId;
  const toggle = async (p, isOpen) => { await stopFlowPicking(); await openAt(flow.id, isOpen ? null : p.id); context.act.refresh(); };
  return h('div', { class: 'card steps flowux fl-rail', role: 'region', 'aria-label': 'Steps', 'data-key': 'fl-rail' },
    h('div', { class: 'steps-head' },
      h('h3', {}, flow.name || 'Untitled flow'),
      h('span', { class: 'muted', 'data-key': 'fl-ready' }, order.length ? `${ready} of ${plural(order.length, 'step')} ready` : 'No steps yet')),
    order.length ? h('div', { class: 'steps-meter', 'aria-hidden': 'true' }, order.map((p, i) => h('i', { class: p.id === openId ? 'open' : tones[i] === 'ok' ? 'done' : tones[i] === 'bad' ? 'bad' : '' }))) : null,
    h('ol', { class: 'steps-rail plain' }, order.map((p, i) => {
      const isOpen = p.id === openId;
      const isHere = p.id === hereId;
      return h('li', { class: `step${tones[i] === 'ok' ? ' done' : tones[i] === 'bad' ? ' bad' : ''}${isOpen ? ' open' : ''}${isHere ? ' here' : ''}`, 'data-key': `fl-row-${p.id}` },
        h('div', { class: 'step-row' },
          Button({
            class: 'step-name', 'data-key': `fl-page-${p.id}`, 'aria-expanded': String(isOpen), 'aria-current': isOpen ? 'step' : undefined,
            'aria-controls': isOpen ? 'fl-step-body' : undefined, onclick: () => toggle(p, isOpen),
          },
          h('span', { class: 'step-dot', 'aria-hidden': 'true' }, tones[i] === 'ok' ? '✓' : String(i + 1)),
          h('span', { class: 'step-title' }, h('span', { class: 'sr' }, `Step ${i + 1}: `), p.name,
            h('span', { class: 'sr' }, `, ${roleName(p).toLowerCase()}, ${pills[i].props.children}`))),
          isHere ? h('span', { class: 'step-tag here' }, 'This page') : !isOpen && tones[i] !== 'ok' ? h('span', { class: 'step-tag', 'aria-hidden': 'true' }, pills[i]) : null),
        isOpen ? h('div', { class: 'step-body', id: 'fl-step-body', 'data-key': 'fl-step-body' }, stepBody(context, flow, p, open, issues, { at: i, order })) : null);
    }), addRow(context, flow)));
}

// The open step: what it is, its state, moving it, then its editor.
function stepBody(context, flow, step, page, issues, { at, order }) {
  const tested = page.draft && testCurrent(page.draft) && page.draft.tested.ok;
  return [
    h('div', { class: 'row between fl-step-top' },
      h('span', { class: 'step-kind muted' }, page.parent ? `Page ${step.name} fetches` : roleName(step)),
      h('span', { class: 'row', style: 'gap:10px;flex-wrap:nowrap' },
        page.parent ? null : stepPill(flow, step, issues),
        ['input', 'output'].includes(page.role) ? Button({ variant: 'link', size: 's', style: 'white-space:nowrap', 'data-key': 'fl-tpl', onclick: () => openTemplate(context, { flow, page }) }, 'Template') : null)),
    tested ? useChangedButton(context, flow) : null,
    pageEditorBody(context, flow, page, issues),
    page.parent ? null : h('div', { class: 'row', 'data-key': 'fl-move' },
      h('span', { class: 'muted' }, 'Move it'),
      Button({ icon: 'arrow-up', size: 's', 'data-key': `fl-up-${step.id}`, 'aria-label': `Move ${step.name} earlier`, disabled: at === 0, onclick: () => change(context, (f) => moveStep(f, step.id, -1)) }, 'Earlier'),
      Button({ icon: 'arrow-down', size: 's', 'data-key': `fl-down-${step.id}`, 'aria-label': `Move ${step.name} later`, disabled: at === order.length - 1, onclick: () => change(context, (f) => moveStep(f, step.id, 1)) }, 'Later')),
  ];
}

// The rail's last row: Add a step, folded until it's wanted. It says This tab when the tab's page could be added.
function addRow(context, flow) {
  const offer = tabOffer(context, flow) === 'yes';
  const open = addOpen(flow);
  return h('li', { class: `step fl-add-row${open ? ' open' : ''}`, 'data-key': 'fl-add-row' },
    h('details', { open, ontoggle: (e) => { if (e.currentTarget.open !== open) { folds.set(addKey(flow), e.currentTarget.open); if (!e.currentTarget.open) flowUi.addAfter = null; context.act.render(); } } },
      h('summary', { class: 'step-row', 'data-key': 'fl-add-open' },
        h('span', { class: 'step-name' },
          h('span', { class: 'step-dot', 'aria-hidden': 'true' }, drawIcon('plus')),
          h('span', { class: 'step-title' }, 'Add a step')),
        offer ? h('span', { class: 'step-tag here', title: 'The page in this tab isn’t one of the flow’s steps' }, 'This tab') : null),
      h('div', { class: 'step-body' }, addPageCard(context, flow))));
}

// Close the open step: the flow's steps, all folded.
function closeStep(context, flow) {
  return Button({ icon: 'check', size: 's', 'data-key': 'fl-page-done', 'aria-label': 'Close this step', onclick: async () => { await stopFlowPicking(); await openAt(flow.id); context.act.refresh(); } }, 'Close');
}

// Where you are, kept in view under the tabs: the step open, and the ones either side of it.
function whereBar(context, flow, open) {
  const order = journeyOf(flow);
  if (!order.length) return null;
  const at = order.findIndex((p) => p.id === stepIdOf(open));
  const go = async (p) => { await stopFlowPicking(); await openAt(flow.id, p ? p.id : null); context.act.refresh(); };
  const prev = at > 0 ? order[at - 1] : null;
  const next = order[at + 1] || null;
  return h('nav', { class: `fl-where${at >= 0 ? ' on' : ''}`, 'aria-label': 'Where you are in the flow', 'data-key': 'fl-where' },
    Button({ variant: 'icon', icon: 'chevron-left', 'data-key': 'fl-prev', label: prev ? `Previous step: ${prev.name}` : 'No step before this one', disabled: !prev, onclick: () => go(prev) }),
    at >= 0 ? h('span', { class: 'fl-where-text' },
      h('span', { class: 'fl-where-at', 'data-key': 'fl-step-of' }, `Step ${at + 1} of ${order.length}`),
      h('b', {}, open.parent ? `${order[at].name}: ${open.name}` : open.name))
      : h('span', { class: 'fl-where-text muted', 'data-key': 'fl-step-of-none' }, `${plural(order.length, 'step')}. Open one to change it.`),
    Button({ variant: 'icon', icon: 'chevron-right', 'data-key': 'fl-next', label: next ? `Next step: ${next.name}` : 'No step after this one', disabled: !next, onclick: () => go(next) }),
    at >= 0 ? Button({ variant: 'icon', icon: 'close', 'data-key': 'fl-where-close', label: 'Close this step', onclick: () => go(null) }) : null);
}

// A Tag from a status pill's tone and words.
const tagOf = ([tone, text]) => Tag({ colour: { ok: 'green', bad: 'red', warn: 'yellow' }[tone] || 'grey' }, text);

function fieldsTag(rows) {
  const short = rows.filter((r) => r.derive === undefined && !r.manual && !r.gathered.length && r.required.length).length;
  return tagOf(short ? ['bad', `${short} not gathered`] : rows.length ? ['ok', plural(rows.length, 'field')] : ['', 'None yet']);
}

function builder(context, flow, issues, { back = true, add = null, facts = factsOf(flow), page = null } = {}) {
  const rows = facts.rows ??= contract(flow);
  const timelines = flow.timelines || [];
  const id = flow.id;
  return [
    back ? backToList(context) : null,
    add,
    page ? null : useChangedButton(context, flow),
    whereBar(context, flow, page),
    stepsRail(context, flow, issues, page),
    fold({ key: `${id}:about`, dataKey: 'fl-fold-about', title: 'About this flow', open: !String(flow.name || '').trim() || !flow.pages.length, status: flow.guidance?.trim() ? null : Tag({}, 'No guidance') },
      h('label', { class: 'field' }, 'Name',
        draftInput('fl-name', { type: 'text', value: flow.name, placeholder: 'e.g. Discretionary housing payment', oninput: (e) => saveText(context, flow.id, 'name', e.target.value), onchange: (e) => saveText(context, flow.id, 'name', e.target.value, true) })),
      h('label', { class: 'field' }, h('span', { class: 'row', style: 'gap:6px' }, 'Guidance (optional)',
        Info({ label: 'About the guidance' }, 'What the flow is for, which form it fills, which pages hold what, and anything the caseworker types themselves. The AI reads it with each page, after the usual redaction preview.')),
      draftInput('fl-guidance', { rows: 5, value: flow.guidance, oninput: (e) => saveText(context, flow.id, 'guidance', e.target.value), onchange: (e) => saveText(context, flow.id, 'guidance', e.target.value, true) }, 'textarea')),
      flow.guidance?.trim() ? h('div', { class: 'row', style: 'gap:6px' },
        Button({ variant: 'magic', size: 's', 'data-key': 'fl-steps-ai', disabled: context.aiBusy, onclick: () => askSteps(context, flow) }, context.aiBusy ? [h('span', { class: 'spinner' }), scanStatus('Waiting for the AI…')] : '✦ Write the steps from the guidance'),
        Info({ label: 'About writing the steps' }, 'Sends your guidance and the pages’ names and link shapes. Steps you’ve written are kept.')) : null,
      procedurePanel(context, flow)),
    fold({ key: `${id}:fields`, dataKey: 'fl-fold-fields', title: 'Fields', status: fieldsTag(rows) },
      memo(facts, () => contractTable(context, flow, rows), `fx-${failedSaves}`)),
    fold({ key: `${id}:timelines`, dataKey: 'fl-fold-timelines', title: 'Timelines', status: Tag({}, timelines.length ? String(timelines.length) : 'None') },
      timelinesSection(context, flow, issues)),
    patternsCard(context, flow, { save: (fn, done) => change(context, fn, done), open: patternsOpen.has(flow.id) || undefined, ontoggle: (e) => { if (e.target.open) patternsOpen.add(flow.id); else patternsOpen.delete(flow.id); }, leaks: patternLeaksHere(context, flow) }),
    memo(facts, () => routesSection(flow, facts.routes ??= routesOfFlow(flow))),
    fold({ key: `${id}:checks`, dataKey: 'fl-fold-checks', title: 'Checks', status: tagOf(checksPill(flow, issues)) },
      problemsList(context, flow, issues, { head: false })),
    Paragraph({ muted: true }, `Saved on this computer as you go${flow.exported ? `. Exported ${time(flow.exported.at)}${exportedNow(flow) ? '' : ', changed since'}` : ''}.`),
    flowFoot(context, flow, issues),
  ];
}

// The Patterns card's open or folded, by flow, across redraws.
const patternsOpen = new Set();
/**
 * What in the flow's patterns looks like a person's data (lib/flows.js patternLeaks()): a value known here (read
 * while making the flow, or the open case's), or what the privacy checks find in a pattern's match or write.
 */
export function patternLeaksHere(context, flow) {
  if (!Object.keys(patternsOf(flow)).length) return [];
  const values = Object.values(knownValues(context, flow.id, null)).map(String);
  const words = (t) => detect(t, { patterns: DEFAULT_PATTERNS }).map((f) => `personal data (${CATEGORIES[f.category]?.label || 'a value'})`);
  return patternLeaks(flow, values, words);
}

// What to do with the flow, kept in view at the foot of the sidebar as Casework keeps Finish case: Try, Export and
// Done, then More (Playwright, Delete).
function flowFoot(context, flow, issues) {
  const { act } = context;
  const remove = async () => {
    // Its waiting cases' bookmarks go with it: nothing could resume them.
    const waiting = bookmarksOfFlow(context.data.bookmarks, flow.id).length;
    if (!await confirmDialog({ title: `Delete ${flow.name || 'this flow'}?`, text: `${flow.exported ? 'You exported it, so a copy may already be with a maintainer.' : 'It hasn’t been exported.'}${waiting ? ` Its ${plural(waiting, 'waiting case')} ${waiting === 1 ? 'goes' : 'go'} too.` : ''}`, confirm: 'Delete flow', danger: true })) return;
    await updateFlows((list) => { const i = list.findIndex((x) => x.id === flow.id); if (i >= 0) list.splice(i, 1); });
    await removeFlowBookmarks(flow.id).catch(() => {});
    forgetValues(flow.id);
    await act.reload();
    await openAt(null);
    act.refresh();
  };
  return h('footer', { class: 'tray', 'data-key': 'fl-foot', 'aria-label': 'This flow' },
    // The only way from Build to a case: Casework, with a case of this flow.
    Button({ icon: 'play', size: 's', 'data-key': 'fl-try', 'aria-label': 'Try this flow', disabled: !!context.data.case, title: context.data.case ? 'Finish or discard the open case first, in Casework' : undefined, onclick: () => act.tryFlow(flow) }, 'Try'),
    Button({ icon: 'download', size: 's', variant: flowReady(issues) ? 'primary' : 'secondary', 'data-key': 'fl-export', onclick: () => exportNow(context, flow, issues) }, 'Export'),
    Button({ size: 's', 'data-key': 'fl-done', onclick: async () => { await openAt(null); announce('Flow saved on this computer'); act.refresh(); } }, 'Done'),
    h('span', { class: 'grow' }),
    moreMenu('fl-more', 'More for this flow', [
      // Its procedure's visit counts (lib/counts.js), beside the flow: for a caseworker who counts and has some.
      ...(countsOn(context.data.settings, context.data.policy) && context.data.visitCounts?.procedures?.[flow.procedure?.id] ? [{ key: 'fl-export-counts', icon: 'download', text: 'Save visit counts', hint: 'How often the steps of the procedures you work were reached on this computer, and how: counts only, every procedure in one file. You see the whole file first.', run: () => exportCountsDialog(context.data.visitCounts) }] : []),
      { key: 'fl-export-pw', icon: 'download', text: 'Download as a Playwright test', hint: 'For a developer to run outside Power Loader. It never submits, and holds no case data.', run: () => exportPlaywrightNow(context, flow, issues) },
      { key: 'fl-delete', icon: 'trash', text: 'Delete flow', danger: true, run: remove },
    ]));
}

// A More button opening a short list of actions above it. Closed by choosing one, Escape, or a click elsewhere.
function moreMenu(key, label, items) {
  const close = (details) => { if (details?.open) details.open = false; };
  const outside = (details) => (e) => { if (!details.contains(e.target)) close(details); };
  return h('details', {
    class: 'more-menu', 'data-key': key,
    ontoggle: (e) => {
      const d = e.target;
      if (d.open) { d._outside = outside(d); document.addEventListener('pointerdown', d._outside, true); d.querySelector('button')?.focus(); }
      else if (d._outside) { document.removeEventListener('pointerdown', d._outside, true); d._outside = null; }
    },
    onkeydown: (e) => { if (e.key === 'Escape' && e.currentTarget.open) { e.preventDefault(); close(e.currentTarget); e.currentTarget.querySelector('summary')?.focus(); } },
  },
  h('summary', { 'aria-label': label, title: label, 'data-key': `${key}-btn` }, 'More', drawIcon('chevron-up')),
  h('ul', { class: 'plain more-menu-list' }, items.map((x) => h('li', {},
    Button({ icon: x.icon, size: 's', variant: x.danger ? 'link-warning' : 'link', 'data-key': x.key, 'aria-describedby': x.hint ? `${x.key}-hint` : undefined, onclick: (e) => { close(e.currentTarget.closest('details')); x.run(); } }, x.text),
    x.hint ? h('span', { class: 'muted more-menu-hint', id: `${x.key}-hint` }, x.hint) : null))));
}

// ------------------------------------------------------------------ the page editor

function howPill(p) {
  if (!p || p.by === 'you') return null;
  return p.check ? h('span', { class: 'pill warn' }, 'Check this · suggested by the AI') : h('span', { class: 'pill' }, 'Suggested by the AI');
}

const BLOCKED_SITE = 'Power Loader doesn’t work on this site: the site rules block it';

function whereCard(context, flow, page) {
  const { ui, act } = context;
  const onWeb = isWeb(ui.page?.url);
  const here = pageMatches(page, ui.page?.url, E.matchUrl);
  const kind = page.role === 'output' ? 'form' : 'page';
  const bind = async () => {
    const values = await pageValues(ui.page.id).catch(() => []);
    await stopFlowPicking();
    folds.set(`${page.id}:where`, false);
    await change(context, (f) => bindPage(f, page.id, { url: ui.page.url, title: ui.page.title, values, known: knownValues(context, flow.id, page.id) }), `${page.name}: using ${ui.page.title || ui.page.url}`);
  };
  // A page the site rules block can't be part of a flow: the button says why.
  const blocked = onWeb && ui.info?.blocked?.[page.role === 'output' ? 'fill' : 'read'];
  // One click: permission for the site (asked in the click itself, as Firefox requires), then this page.
  const useCurrent = async () => {
    if (!ui.info?.access) {
      await act.requestAccess();
      if (!context.ui.info?.access) { announce('Power Loader wasn’t allowed on this site, so it can’t use this page. Choose Allow when Firefox asks.'); return; }
    }
    if (page.draft && !await confirmDialog({ title: `Use this page for ${page.name}?`, text: 'What you mapped on the other page is cleared.', confirm: 'Use this page' })) return;
    await bind();
  };
  const known = page.url && !page.url.includes('{') ? page.url : '';
  // A pasted address is kept on the page and opened in this tab; then it's the current page.
  const go = async () => {
    const raw = document.getElementById('fl-goto-url')?.value.trim() || known;
    let url;
    try { url = new URL(/^https?:\/\//.test(raw) ? raw : `https://${raw}`).href; } catch { announce('Paste the page’s address, such as https://forms.example.gov.uk/apply'); return; }
    if (!page.draft) await updateFlow(flow.id, (f) => { pageOf(f, page.id).url = url; }).catch(() => {});
    await act.openUrl(url);
    announce(`Opening ${url}. When it has loaded, choose Use this tab.`);
  };
  // Use this tab, or open an address and use it once it has loaded.
  const choices = (again) => h('div', { class: 'stack', style: 'gap:8px', 'data-key': 'fl-where-choices' },
    Button({
      variant: 'primary', icon: 'check', 'data-key': 'fl-bind', style: 'align-self:flex-start', disabled: !onWeb || !!blocked,
      title: blocked ? BLOCKED_SITE : undefined, onclick: useCurrent,
    }, again ? 'Use this tab instead' : 'Use this tab'),
    blocked ? h('span', { 'data-key': 'fl-blocked' }, `${BLOCKED_SITE}.`) : null,
    onWeb ? (ui.info?.access ? null : h('span', { class: 'muted' }, 'Firefox asks you to allow Power Loader on this site.'))
      : h('span', { class: 'muted' }, 'This tab isn’t a web page.'),
    h('label', { class: 'field', for: 'fl-goto-url', style: 'margin-bottom:-4px' }, 'Or open an address'),
    h('div', { class: 'row', style: 'flex-wrap:nowrap;gap:6px' },
        h('input', { type: 'url', id: 'fl-goto-url', 'data-key': 'fl-goto-url', value: known, placeholder: 'https://…', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } } }),
        Button({ icon: 'external', 'data-key': 'fl-goto', onclick: go }, 'Open')),
    page.role === 'input' ? h('span', { class: 'muted' }, 'A real record is fine: nothing from it is kept.') : null);
  // Not made yet: which page it is, with the ways to choose it.
  if (!page.draft) {
    return h('div', { class: 'notice magic stack', style: 'gap:10px' },
      Paragraph({}, h('b', {}, page.role === 'output' ? 'Which form does this flow fill?' : 'Which page has the values?')),
      choices(false));
  }
  // Made: folded, so a page that is the right one but reads wrong for now isn't crowded by the ways to replace it.
  const inTab = here && ui.info?.access;
  return fold({ key: `${page.id}:where`, dataKey: 'fl-fold-where', title: kind === 'form' ? 'Form' : 'Page', status: Tag({ colour: inTab ? 'green' : 'grey' }, inTab ? 'This tab' : `Another ${kind}`) },
    known ? h('div', { class: 'row' }, Paragraph({ muted: true, as: 'span', style: 'min-width:0;overflow-wrap:anywhere' }, h('code', {}, known)),
      inTab ? null : Button({ variant: 'link', size: 's', icon: 'external', 'data-key': 'fl-open-made', onclick: () => act.openUrl(known) }, `Open that ${kind}`)) : null,
    choices(true));
}

function selectedBar(context, flow, page) {
  const s = flowUi.selected;
  if (!s) return null;
  const options = Object.entries(flow.fields).filter(([, f]) => page.role === 'output' || !f.manual);
  const guess = options.find(([, f]) => s.label && f.label.toLowerCase() === String(s.label).toLowerCase().replace(/[:*?]+$/, '').trim())?.[0];
  return h('div', { class: 'notice magic stack', role: 'status', style: 'gap:6px' },
    h('span', {}, 'Selected on the page: ', h('b', {}, page.role === 'output' ? (s.label || s.selector) : `‘${String(s.value).slice(0, 60)}’`), page.role !== 'output' && s.label ? ` (${s.label})` : ''),
    options.length ? h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('label', { class: 'sr', for: 'fl-sel-key' }, 'Field for the selected element'),
      h('select', { id: 'fl-sel-key', 'data-key': 'fl-sel-key' }, options.map(([k, f]) => h('option', { value: k, selected: k === guess }, f.label))),
      Button({ variant: 'primary', size: 's', 'data-key': 'fl-sel-use', onclick: () => place(context, document.getElementById('fl-sel-key').value, s) }, 'Use for this field')) : null,
    h('span', { class: 'muted' }, options.length ? 'Or type a new field’s name in the box above.' : 'Type the field’s name in the box above to add it.'),
    Button({ variant: 'link', size: 's', 'data-key': 'fl-sel-cancel', style: 'align-self:flex-start', onclick: () => { flowUi.selected = null; context.act.refresh(); } }, 'Cancel'));
}

function targetBar(context, flow, page) {
  const key = flowUi.target;
  if (!key) return null;
  return h('div', { class: 'notice magic row', role: 'status' },
    h('span', { class: 'grow' }, `Now click ${page.role === 'output' ? 'the box' : 'the value'} for `, h('b', {}, flow.fields[key]?.label || key), ' on the page.'),
    Button({ variant: 'link', size: 's', 'data-key': 'fl-target-cancel', onclick: () => { flowUi.target = null; context.act.render(); } }, 'Cancel'));
}

// What a form's template does with a box's value (a /3 rule, lib/fill.js ruleValue()) and the form's page it is on.
const RULE_PART = { first: 'the first name', last: 'the last name', day: 'the day', month: 'the month', year: 'the year', pounds: 'the pounds', pence: 'the pence' };
const ruleWords = (p) => [
  p.part ? `Takes ${RULE_PART[p.part] || p.part}` : p.round ? (p.round === 'nearest' ? 'Rounded to the nearest pound' : `Rounded ${p.round} to whole pounds`)
    : p.map ? `Puts ${Object.entries(p.map).map(([k, v]) => `${v} for ${k}`).join(', ')}` : null,
  p.pattern ? `Written by the pattern ${p.pattern}` : null,
  p.page ? `Page ${p.page} of the form` : null,
  p.list ? `In every row of its table, a row for each ${itemWords(p.each)}` : null,
].filter(Boolean).join(' · ');

function fieldRows(context, flow, page) {
  const picks = picksOf(page.draft).filter((p) => p.key);
  const res = testCurrent(page.draft) ? page.draft.tested.fields : {};
  // An input page lists every field the forms need, found or not; a form lists what it collects.
  const wanted = page.role === 'input'
    ? Object.entries(flow.fields).filter(([k, f]) => !f.manual && (pagesOf(flow, 'output').some((o) => keysOf(o).includes(k)) || picks.some((p) => p.key === k))).map(([k]) => k)
    : picks.map((p) => p.key);
  const controls = formBoxes(flowUi.form);
  const patternNames = Object.keys(patternsOf(flow));
  return wanted.map((key) => {
    const f = flow.fields[key] || { label: key };
    const p = picks.find((x) => x.key === key);
    const id = `fl-r-${key}`;
    const r = p ? res[page.role === 'output' ? p.box : key] : null;
    const cand = p && flowUi.candidates.find((c) => c.selector === (p.selector || p.box));
    const probe = flowUi.probes[key];
    const box = p && page.role === 'output' ? controls.find((c) => isBox(p.box, c) || (p.list && isBox(probeTarget(p), c))) : null;
    const elsewhere = page.role === 'input' && !p ? pagesOf(flow, 'input').filter((x) => x.id !== page.id && keysOf(x).includes(key)).map((x) => x.name) : [];
    return h('div', { class: `stack drop${flowUi.target === key ? ' notice magic' : ''}`, 'data-field': key, style: 'gap:3px;border-top:1px solid var(--border);padding-top:6px', ...dropZone(context, key) },
      h('div', { class: 'row between', style: 'flex-wrap:nowrap' },
        h('b', {}, f.label, (page.required || []).includes(key) ? h('span', { class: 'muted', title: 'Required' }, ' *') : null,
          isAddedField(flow, key) ? h('span', { class: 'pill', style: 'margin-left:6px;font-weight:normal', 'data-key': `${id}-added`, title: f.added === 'ai' ? 'The assistant added it while grounding, for a value this page shows. The procedure is unchanged.' : 'You added it. The procedure is unchanged.' }, 'Added: not from the procedure') : null),
        h('span', { class: `row${p ? ' fl-pick-acts' : ''}`, style: 'gap:8px;flex-wrap:nowrap' },
          // Once found: an edit and a delete drawing, each named for screen readers and in its tooltip.
          Button({
            variant: p ? 'icon' : 'link', size: 's', 'data-key': `${id}-map`, disabled: !flowUi.picking,
            ...(p ? { icon: 'edit', label: `Change ${page.role === 'output' ? 'the box' : 'the value'} for ${f.label}` } : {}),
            onclick: () => { flowUi.target = key; flowUi.selected = null; announce(`Click ${page.role === 'output' ? 'the box' : 'the value'} for ${f.label} on the page`); context.act.render(); },
          }, p ? null : page.role === 'output' ? 'Choose its box' : 'Find it'),
          p ? Button({ variant: 'icon', size: 's', icon: 'trash', style: 'color:var(--danger)', label: `Not this: remove ${f.label} from this page`, 'data-key': `${id}-rm`, onclick: () => changePage(context, (fl, pg) => unmapKey(pg, key), `${f.label} removed from this page`) }) : null)),
      p ? h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
        page.role === 'output' ? h('span', {}, 'Box: ', h('b', {}, box?.label || p.box), ruleWords(p) ? h('span', { class: 'muted' }, ` · ${ruleWords(p)}`) : null) : h('span', {}, 'Reads ', h('b', {}, probe && probe.value != null ? String(probe.value) : cand ? `‘${cand.value}’` : '…')),
        howPill(p)) : h('span', { class: 'muted' }, elsewhere.length ? `Found on ${elsewhere.join(', ')}. Find it here too only if this page is another source.` : page.role === 'output' ? 'No box yet' : 'Not found on this page yet'),
      p ? h('code', {}, p.selector || p.box) : null,
      page.role === 'output' ? h('div', { class: 'row', style: 'gap:10px' },
        h('label', { class: 'sr', for: `${id}-type` }, `Type of ${f.label}`),
        h('select', { id: `${id}-type`, 'data-key': `${id}-type`, class: 'sm', style: 'width:auto', onchange: (e) => change(context, (fl) => setField(fl, key, { type: e.target.value })) },
          TYPES.map((t) => h('option', { value: t, selected: (f.type || 'text') === t }, TYPE_LABELS[t] || t))),
        h('label', { class: 'row', style: 'flex-wrap:nowrap;gap:4px' },
          h('input', { type: 'checkbox', 'data-key': `${id}-req`, checked: (page.required || []).includes(key), onchange: (e) => changePage(context, (fl, pg) => setRequired(pg, key, e.target.checked)) }), 'Required'),
        h('label', { class: 'row', style: 'flex-wrap:nowrap;gap:4px' },
          h('input', { type: 'checkbox', 'data-key': `${id}-manual`, checked: !!f.manual, onchange: (e) => change(context, (fl) => setField(fl, key, { manual: e.target.checked })) }), 'The caseworker types it'),
        // A named pattern writes the value another way for the box (powerloader-profile/4): shown once the flow has one.
        p && (patternNames.length || p.pattern) ? [h('label', { class: 'sr', for: `${id}-pattern` }, `Pattern for ${f.label}`),
          h('select', { id: `${id}-pattern`, 'data-key': `${id}-pattern`, class: 'sm', style: 'width:auto', onchange: (e) => changePage(context, (fl, pg) => setPickPattern(pg, key, e.target.value || null), e.target.value ? `${f.label}: written by the pattern ${e.target.value}` : `${f.label}: as it is`) },
            h('option', { value: '', selected: !p.pattern }, 'As the case has it'), [...new Set([...patternNames, ...(p.pattern ? [p.pattern] : [])])].map((n) => h('option', { value: n, selected: p.pattern === n }, `Pattern ${n}`)))] : null) : null,
      p?.pattern ? rulePreview(context, flow, { key: id, item: p, type: f.type || 'text', field: key, known: knownValues(context, flow.id, null) }) : null,
      r ? h('span', { class: `pill ${r.ok ? 'ok' : 'bad'}` }, r.ok ? (page.role === 'output' ? '✓ One box' : `✓ Found once, valid${FROM[r.from] || ''}`) : `✕ ${r.error}`) : null);
  });
}

// A value the page itself doesn't have, read from inside a component or a frame of it (lib/locators.js).
const FROM = { shadow: ', inside a component', frame: ', inside a frame' };

function testLine(page) {
  const t = page.draft.tested;
  const current = testCurrent(page.draft);
  return Paragraph({ role: 'status' },
    !t ? h('span', { class: 'pill warn' }, 'Not tested') : !current ? h('span', { class: 'pill warn' }, 'Changed since its test: not tested')
      : t.ok ? [h('span', { class: 'pill ok' }, `✓ Tested ${time(t.at)}`), page.role === 'input' && !page.draft.second?.ok ? ' Test it on another record too: a selector that only works for one person is the common failure.' : page.draft.second?.ok ? ' Also passed on a second record.' : '']
        : h('span', { class: 'pill bad' }, `✕ Test failed ${time(t.at)}`));
}

// While a case of this flow is open, and the flow has changed since it started: the case can take it (D17).
function useChangedButton(context, flow) {
  const { data, act } = context;
  if (!data.case) return null;
  const changed = changedFlowFor(data.case, data.flows || [], data.library?.sets?.[data.case.library?.commit]);
  if (changed?.id !== flow.id) return null;
  return Button({ variant: 'primary', size: 's', 'data-key': 'fl-use-changed', onclick: () => act.useChangedFlow(flow.id) }, 'Use the changed flow for this case');
}

// A page to clip's saved address, when it keeps more than a plain address (a query, an app's route), for the
// person to check it holds nobody's details; or why none is saved.
function savedAddressLine(page) {
  if (page.role !== 'input' || !page.draft || page.draft.base) return null;
  const pattern = page.draft.profile?.urlPattern || '';
  if (!pattern) return Paragraph({ muted: true, 'data-key': 'fl-address' }, 'No address saved: it held this case’s details. The caseworker opens this page.');
  if (!/[?#]/.test(pattern)) return null;
  return Paragraph({ muted: true, 'data-key': 'fl-address' }, 'Saved address: ', h('code', {}, pattern), '. Check it holds nobody’s details.');
}

function pageEditorBody(context, flow, page, issues) {
  if (isBackPage(page)) return backEditor(context, flow, page, issues);
  if (isWaitPage(page)) return waitEditor(context, flow, page, issues);
  if (page.role === 'guide') return guideEditor(context, flow, page, issues);
  if (page.role === 'email') return offPageEditor(context, flow, page, issues, emailCard(context, flow, page));
  if (page.role === 'scan') return offPageEditor(context, flow, page, issues, scanCard(context, flow, page));
  if (page.role === 'document') return offPageEditor(context, flow, page, issues, documentCard(context, flow, page));
  if (page.role === 'external') return offPageEditor(context, flow, page, issues, externalCard(context, flow, page));
  if (page.role === 'fetch') return fetchEditor(context, flow, page, issues);
  if (readsJson(page)) return jsonEditor(context, flow, page, issues);
  const { ui, act } = context;
  // A page a fetch step fetches goes back to its step.
  const back = async () => { await stopFlowPicking(); await openAt(flow.id, page.parent && pageOf(flow, page.parent) ? page.parent : null); act.refresh(); };
  const here = !!(page.draft && pageMatches(page, ui.page?.url, E.matchUrl) && ui.info?.access);
  const mapped = page.draft ? picksOf(page.draft).filter((p) => p.key).length : 0;
  const showTool = here && (mapped || flowUi.manual);
  const aiKeys = flowUi.aiKeys?.length ? flowUi.aiKeys : null;
  const busy = context.aiBusy;
  const aiLabel = busy ? [h('span', { class: 'spinner' }), scanStatus('Waiting for the AI…')]
    : aiKeys ? `✦ Find ${aiKeys.map((k) => flow.fields[k]?.label || k).join(', ')} with AI` : mapped ? '✦ Ask the AI again' : '✦ Make the template with AI';
  const t = page.draft?.tested;
  return [
    h('div', { class: 'card', style: 'border:2px solid var(--magic)' },
      page.parent ? Paragraph({ muted: true }, `${pageOf(flow, page.parent)?.name || 'A fetch step'} fetches this page without showing it. Make its template here, on the real page, as for any page to clip; then test it as fetched.`) : null,
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': 'fl-page-name', value: page.name, onchange: (e) => changePage(context, (f, p) => renamePage(p, e.target.value)) })),
      whereCard(context, flow, page),
      savedAddressLine(page),
      page.parent && !page.draft ? jsonChoice(context, flow, page) : null,
      here ? h('div', { class: 'stack', style: 'gap:6px' },
        Paragraph({}, page.role === 'output'
          ? 'Work out what this form collects: the fields become what the flow has to gather.'
          : 'Find, on this page, the fields the forms need.'),
        h('div', { class: 'row' },
          Button({ class: `sm magic${mapped ? '' : ' primary'}`, 'data-key': 'fl-ai', disabled: busy, onclick: () => (aiReady(context.data.settings) ? askAi(context) : toAiSettings(context)) }, aiLabel),
          !showTool ? Button({ size: 's', 'data-key': 'fl-manual', onclick: () => { flowUi.manual = true; act.render(); } }, 'Make it manually') : null),
        aiUnavailable(context),
        aiReady(context.data.settings) ? h('span', { class: 'muted' }, `Sends ${page.role === 'output' ? 'the form’s boxes (labels and options, not what’s typed in)' : 'the page’s HTML and the flow’s fields, with every value on the page replaced by a placeholder'}${procedureGuidance(flow, page) ? ', the procedure’s steps for this page' : ''}${flow.guidance ? ', and your guidance' : ''}. You see exactly what will be sent first.`) : null) : null,
      showTool ? [
        typeahead(context, flow, page),
        targetBar(context, flow, page),
        selectedBar(context, flow, page),
        Paragraph({ muted: true }, page.role === 'output'
          ? 'Every box on the form is outlined. Click a box to choose its field, or add a field above and then click its box.'
          : 'Every value Power Loader can read is outlined; found ones show their field. Click a value to choose its field, or choose Find it on a field and then click its value.'),
        Button({ class: flowUi.overriding ? 'primary sm' : 'sm', 'data-key': 'fl-any', 'aria-pressed': String(flowUi.overriding), disabled: !flowUi.picking, style: 'align-self:flex-start', onclick: () => pickAnything(context) },
          flowUi.overriding ? 'Cancel picking' : 'Pick something that isn’t outlined'),
        h('div', { class: 'stack', style: 'gap:6px' }, fieldRows(context, flow, page)),
        page.role === 'output' && tablesNotApart(flowUi.form).length
          ? Paragraph({ muted: true, 'data-key': 'fl-rows-not-apart' }, `${tablesNotApart(flowUi.form).length === 1 ? 'This table’s rows' : 'These tables’ rows'} can’t be told apart: fill them manually.`) : null,
      ] : null,
      page.draft && mapped ? [
        testLine(page),
        h('div', { class: 'row' },
          Button({ variant: 'primary', size: 's', 'data-key': 'fl-test', disabled: !here, onclick: () => runTest(context) }, testedNow(page.draft) && t.ok && t.url !== ui.page?.url ? 'Test on this record too' : 'Test on this page')),
      ] : null),
    page.parent && page.draft && mapped ? fetchedCard(context, flow, page) : null,
    page.role === 'input' && page.draft && mapped ? revealCard(context, flow, page, here) : null,
    page.role === 'input' && !page.parent ? clipDelayCard(context, page) : null,
    page.parent ? null : stepEditor(context, flow, page),
    page.parent ? null : notesEditor(context, flow, page),
    problemsList(context, flow, issues.filter((i) => i.pageId === page.id || (page.role === 'input' && i.code === 'not-gathered')), { title: 'This page’s checks', page: true }),
    h('div', { class: 'row' },
      page.parent ? Button({ icon: 'back', size: 's', 'data-key': 'fl-page-done', onclick: back }, 'Back to the step') : closeStep(context, flow),
      pagesOf(flow, page.role).length > 1 ? Button({
        variant: 'link-warning', size: 's', 'data-key': 'fl-page-rm',
        onclick: async () => {
          if (!await confirmDialog({ title: `Remove ${page.name} from the flow?`, text: 'What you mapped on it is removed too.', confirm: 'Remove it', danger: true })) return;
          await stopFlowPicking();
          await change(context, (f) => removePage(f, page.id), 'Removed from the flow');
          await openAt(flow.id);
          act.refresh();
        },
      }, 'Remove from the flow') : null),
  ];
}

// ------------------------------------------------------------------ fetch steps

const siteOf = (url) => /^https?:\/\/[^/?#]*/i.exec(String(url || ''))?.[0] || '';

/**
 * Test as fetched: fetch the request's address from this tab exactly as a case would (every check, the same
 * request, the same reading), with sample values for its {names}, and judge the profile on the response, not
 * on the tab. The samples stay in memory; only whether the test passed is kept.
 */
async function runFetchedTest(context, flow, page) {
  const { ui, data } = context;
  const step = pageOf(flow, page.parent);
  const r = requestsOf(step).find((x) => x.pageId === page.id);
  if (!r || !page.draft) return;
  const profile = page.draft.profile;
  const lib = flowLib(flow, data.lib);
  if (isListRequest(r)) { await runListTest(context, flow, page, r, lib); return; }
  const tpl = requestUrl(flow, r);
  for (const k of linkNames(tpl)) { const v = document.querySelector(`[data-key="fl-sample-${k}"]`)?.value; if (v != null) flowUi.samples[k] = v.trim(); }
  const say = (out) => { flowUi.fetchTest = { pageId: page.id, at: Date.now(), ...out }; context.act.render(); };
  try {
    const layers = [...await currentAccess(), hostsLayer(lib.approvedHosts)];
    const plan = planRequest({ request: { ...r, url: tpl, method: 'GET', profileId: profile.id }, lib: { profiles: [profile] }, vars: flowUi.samples, layers, tabUrl: ui.page?.url });
    if (plan.problem) {
      const text = plan.problem === 'trigger' ? `Go to a page on ${siteOf(tpl).replace(/^https?:\/\//, '') || 'its system'} first, such as ${step.name}: the test fetches from this tab, as a case fetches from ${step.name}.`
        : plan.problem === 'missing' ? `Give a sample ${plan.missing.map((k) => (k === 'ref' ? REF_LABEL : flow.fields[k]?.label || k)).join(' and ')} first.` : failureText(plan.problem, { name: page.name });
      say({ ok: false, fields: {}, code: plan.problem, text });
      return;
    }
    const res = await fetchFromTab(ui.page.id, plan.url, { accept: FORMATS[formatOf(profile)].accept, timeoutMs: FETCH_LIMITS.timeoutMs, maxBytes: FETCH_LIMITS.maxBytes, atUrl: ui.page.url });
    const out = judgeFetched(page.draft, res, { url: plan.url, layers, lib, DOMParser });
    delete out.doc; // a page's response is never kept
    // A refusal (a redirect, a sign-in, an error) says nothing about the profile: only a read is kept as a verdict.
    if (!out.code || out.code === 'when') await updateFlow(flow.id, (f) => recordFetchedTest(pageOf(f, page.id).draft, { ok: out.ok }));
    say(out);
    announce(out.ok ? 'Test passed as fetched.' : `Test as fetched failed: ${out.text || plural(Object.values(out.fields).filter((x) => !x.ok).length, 'field')}`);
  } catch (e) { say({ ok: false, fields: {}, code: 'error', text: describeError(e) }); }
  context.act.refresh();
}

/**
 * Test as fetched for a list of links: read the list in this tab with the list's page, fetch the first three
 * links exactly as a case would, and judge the page that reads each on every response. It passes when all do.
 */
async function runListTest(context, flow, page, r, lib) {
  const { ui } = context;
  const step = pageOf(flow, page.parent);
  const listPage = pageOf(flow, r.each.pageId);
  const say = (out) => { flowUi.fetchTest = { pageId: page.id, at: Date.now(), ...out }; context.act.render(); };
  try {
    if (!listPage?.draft) { say({ ok: false, fields: {}, code: 'list', text: 'Make the list’s page first.' }); return; }
    const listProfile = { ...listPage.draft.profile, id: listPage.draft.profile.id || 'list' };
    const got = await readListFromTab(ui.page.id, { profiles: [listProfile] }, { each: { ...r.each, profileId: listProfile.id } });
    if (!got) { say({ ok: false, fields: {}, code: 'list', text: `Go to ${step.name} first: the test reads its list of links in this tab.` }); return; }
    const urls = listAddresses(got.hrefs, ui.page.url, 3);
    if (!urls.length) { say({ ok: false, fields: {}, code: 'list', text: `${listPage.name} found no links in “${r.each.list}” on this page.` }); return; }
    const layers = [...await currentAccess(), hostsLayer(lib.approvedHosts)];
    const outs = [];
    for (const url of urls) {
      const plan = planRequest({ request: { ...r, url, method: 'GET', profileId: page.draft.profile.id }, lib: { profiles: [page.draft.profile] }, vars: {}, layers, tabUrl: ui.page.url });
      if (plan.problem) { say({ ok: false, fields: {}, code: plan.problem, text: failureText(plan.problem, { name: page.name }) }); return; }
      const res = await fetchFromTab(ui.page.id, url, { accept: FORMATS[formatOf(page.draft.profile)].accept, timeoutMs: FETCH_LIMITS.timeoutMs, maxBytes: FETCH_LIMITS.maxBytes, atUrl: ui.page.url });
      const out = judgeFetched(page.draft, res, { url, layers, lib, DOMParser });
      delete out.doc;
      outs.push(out);
      if (out.code && out.code !== 'when') { say(out); return; }
    }
    const ok = outs.every((o) => o.ok);
    await updateFlow(flow.id, (f) => recordFetchedTest(pageOf(f, page.id).draft, { ok }));
    say({ ok, fields: outs.find((o) => !o.ok)?.fields || outs[0].fields, text: `Read the first ${plural(outs.length, 'link')} in the list: ${ok ? 'each one passed' : 'not every one passed'}.` });
    announce(ok ? 'Test passed as fetched.' : 'Test as fetched failed.');
  } catch (e) { say({ ok: false, fields: {}, code: 'error', text: describeError(e) }); }
  context.act.refresh();
}

/** The page a fetch step fetches: its test as fetched, with sample values for its address. */
function fetchedCard(context, flow, page) {
  const step = pageOf(flow, page.parent);
  const r = requestsOf(step).find((x) => x.pageId === page.id);
  if (!step || !r) return null;
  const names = isListRequest(r) ? [] : linkNames(requestUrl(flow, r));
  const onPage = testCurrent(page.draft) && page.draft.tested.ok;
  const f = page.draft.tested?.fetched;
  const res = flowUi.fetchTest?.pageId === page.id ? flowUi.fetchTest : null;
  const label = (k) => (k === 'ref' ? REF_LABEL : flow.fields[k]?.label || k);
  return h('div', { class: 'card stack', style: 'gap:8px', 'data-key': 'fl-fetched' },
    h('h3', {}, 'Test as fetched'),
    Paragraph({ muted: true }, isListRequest(r)
      ? `A case fetches every link in the list on ${step.name} without opening them. On ${step.name}, this reads the list in this tab and fetches the first three links exactly as a case would.`
      : `A case fetches this page from ${step.name} without opening it. This fetches it from this tab exactly as a case would, and reads the response, not the page in the tab.`),
    names.length ? h('div', { class: 'stack', style: 'gap:4px' },
      h('span', {}, 'Sample values for its address (kept only while you edit, never saved or exported):'),
      names.map((k) => h('label', { class: 'field' }, label(k),
        h('input', { type: 'text', 'data-key': `fl-sample-${k}`, value: flowUi.samples[k] || '', oninput: (e) => { flowUi.samples[k] = e.target.value; } })))) : null,
    Paragraph({ role: 'status' },
      !onPage ? h('span', { class: 'pill warn' }, 'Test it on the page first')
        : fetchedNow(page.draft) ? h('span', { class: 'pill ok' }, `✓ Tested as fetched ${time(f.at)}`)
          : f && !f.ok && testCurrent(page.draft) && f.snapshot === page.draft.tested.snapshot ? h('span', { class: 'pill bad' }, `✕ Failed as fetched ${time(f.at)}`) : h('span', { class: 'pill warn' }, 'Not tested as fetched')),
    res ? h('div', { class: 'stack', style: 'gap:2px', 'data-key': 'fl-fetched-result' },
      res.text ? Paragraph({ class: `${res.ok ? 'ok' : 'warn'}` }, res.text) : null,
      Object.entries(res.fields || {}).map(([k, x]) => h('span', { class: `${x.ok ? 'ok' : 'bad'}` }, `${x.ok ? '✓' : '✕'} ${flow.fields[k]?.label || k}${x.ok ? '' : `: ${x.error}`}`)),
      !res.ok && !res.code && onPage ? Paragraph({ class: 'notice warn' }, 'This page is built after it loads, so it can’t be fetched. Make it a page to clip instead.') : null) : null,
    Button({ variant: 'primary', size: 's', 'data-key': 'fl-test-fetched', style: 'align-self:flex-start', disabled: !onPage, title: onPage ? undefined : 'Test it on the page first', onclick: () => runFetchedTest(context, flow, page) }, 'Test as fetched'));
}

// ------------------------------------------------------------------ pages that read data (JSON)

/** For a page a fetch step fetches, before it's made: the response may be data from an API address. */
function jsonChoice(context, flow, page) {
  const use = () => {
    const url = document.querySelector('[data-key="fl-json-url"]')?.value.trim();
    change(context, (f) => bindJsonPage(f, page.id, { url }), `${page.name}: reads data from that address`);
  };
  return h('div', { class: 'notice stack', style: 'gap:6px', 'data-key': 'fl-json-choice' },
    Paragraph({}, h('b', {}, 'Or: the response is data (JSON)')),
    Paragraph({ muted: true }, 'Many systems build their pages from their own API. Find the address the page loads its data from in the browser’s network panel and paste it here. Power Loader fetches a sample, and you pick the values from it.'),
    h('label', { class: 'field' }, 'The data’s address',
      h('input', { type: 'text', 'data-key': 'fl-json-url', placeholder: 'https://…/api/clients/1042', spellcheck: 'false' })),
    Button({ size: 's', 'data-key': 'fl-json-bind', style: 'align-self:flex-start', onclick: use }, 'Read data from this address'));
}

const isPersonalFor = (lib) => keyIsPersonal(lib);

/** Record a test of the JSON page on its sample: it was fetched as a case fetches it, so it's the test as fetched too. */
async function recordJsonTest(flow, page, test) {
  await updateFlow(flow.id, (f) => { const d = pageOf(f, page.id).draft; recordTest(d, test); recordFetchedTest(d, { ok: test.ok }); });
}

/**
 * Fetch a sample: the request's address with sample values, from this tab, exactly as a case would fetch it
 * (every check, the same request, the same reading). The response stays in memory as a document for the tree
 * view; if the page maps anything already, it's tested on it.
 */
async function fetchJsonSample(context, flow, page) {
  const { ui, data } = context;
  const step = pageOf(flow, page.parent);
  const r = requestsOf(step).find((x) => x.pageId === page.id);
  if (!r || !page.draft) return;
  const profile = page.draft.profile;
  const lib = flowLib(flow, data.lib);
  if (isListRequest(r)) { await runListTest(context, flow, page, r, lib); return; }
  const tpl = requestUrl(flow, r);
  for (const k of linkNames(tpl)) { const v = document.querySelector(`[data-key="fl-sample-${k}"]`)?.value; if (v != null) flowUi.samples[k] = v.trim(); }
  const say = (out) => { flowUi.jsonResult = { pageId: page.id, at: Date.now(), ...out }; context.act.render(); };
  try {
    const layers = [...await currentAccess(), hostsLayer(lib.approvedHosts)];
    const plan = planRequest({ request: { ...r, url: tpl, method: 'GET', profileId: profile.id }, lib: { profiles: [profile] }, vars: flowUi.samples, layers, tabUrl: ui.page?.url });
    if (plan.problem) {
      const text = plan.problem === 'trigger' ? `Go to a page on ${siteOf(tpl).replace(/^https?:\/\//, '') || 'its system'} first, such as ${step.name}: the sample is fetched from this tab, as a case fetches from ${step.name}.`
        : plan.problem === 'missing' ? `Give a sample ${plan.missing.map((k) => (k === 'ref' ? REF_LABEL : flow.fields[k]?.label || k)).join(' and ')} first.` : failureText(plan.problem, { name: page.name });
      say({ ok: false, text });
      return;
    }
    const res = await fetchFromTab(ui.page.id, plan.url, { accept: FORMATS.json.accept, timeoutMs: FETCH_LIMITS.timeoutMs, maxBytes: FETCH_LIMITS.maxBytes, atUrl: ui.page.url });
    const out = judgeFetched(page.draft, res, { url: plan.url, layers, lib, DOMParser });
    if (out.code) { say({ ok: false, text: out.text }); announce(`Couldn’t fetch a sample: ${out.text}`); return; }
    Object.assign(flowUi, { jsonSample: { pageId: page.id, doc: out.doc, url: out.url, at: Date.now() }, jsonPick: null });
    const mapped = Object.keys(page.draft.profile.fields || {}).length > 0;
    if (mapped) await recordJsonTest(flow, page, out.test);
    say({ ok: true, text: out.text || (mapped ? (out.test.ok ? 'Fetched a sample, and the test passed on it.' : 'Fetched a sample: the test failed on it.') : 'Fetched a sample. Pick the values the forms need.') });
    announce(mapped ? (out.test.ok ? 'Test passed on the sample.' : 'Test failed on the sample.') : 'Fetched a sample.');
  } catch (e) { say({ ok: false, text: describeError(e) }); }
  context.act.refresh();
}

/** Test again on the sample already fetched, after a change: no new request. */
async function testJsonSample(context, flow, page) {
  const sample = flowUi.jsonSample;
  if (!sample || sample.pageId !== page.id || !page.draft) return;
  const test = judgeDocument(page.draft, sample.doc, { url: sample.url, lib: flowLib(flow, context.data.lib) });
  await recordJsonTest(flow, page, test);
  const failed = Object.values(test.fields).filter((x) => !x.ok).length;
  announce(test.ok ? 'Test passed on the sample.' : `Test failed: ${failed ? plural(failed, 'field') : test.leaks[0]}`);
  context.act.refresh();
}

/** What the value selected in the tree can become: a field read from just this value, or a field of every row. */
function jsonPickCard(context, flow, page) {
  const sel = flowUi.jsonPick;
  if (!sel) return Paragraph({ muted: true }, 'Click a value to pick it.');
  const lib = flowLib(flow, context.data.lib);
  const guess = guessKey(lib, globalThis.PowerLoaderJson.humanise(sel.key || '')) || '';
  const keyNow = picksOf(page.draft).find((p) => p.selector === sel.single)?.key || '';
  const useSingle = () => {
    const v = document.querySelector('[data-key="fl-json-field"]')?.value || '';
    if (!v) { announce('Choose its field first'); return; }
    const f = flow.fields[v];
    const filter = f?.type === 'date' ? 'date' : f?.type === 'money' ? 'number' : f?.long && sel.multiline ? 'oneline' : '';
    flowUi.jsonPick = null;
    changePage(context, (fl, p) => {
      const key = v.startsWith('new:') ? addField(fl, { label: v.slice(4), type: guessType(v.slice(4)), long: false }) : v;
      mapPick(p, key, sel.single, { filter: v.startsWith('new:') ? '' : filter });
    }, `${sel.path} picked`);
  };
  const useRows = () => {
    const name = document.querySelector('[data-key="fl-json-rowfield"]')?.value.trim() || sel.rows.field;
    flowUi.jsonPick = null;
    changePage(context, (fl, p) => addRowField(p.draft, { group: sel.rows.group, rows: sel.rows.rows, field: name, item: sel.rows.item }), (g) => `Every item’s ${name} is read, as ${g} rows`);
  };
  return h('div', { class: 'stack', style: 'gap:6px', 'data-key': 'fl-json-pick' },
    Paragraph({}, 'Selected ', h('code', {}, sel.path)),
    sel.why ? Paragraph({ class: 'warn' }, sel.why) : null,
    sel.single ? h('div', { class: 'stack', style: 'gap:4px' },
      sel.rows ? h('span', {}, h('b', {}, 'Just this one'), sel.rows.position != null ? ` picks item ${sel.rows.position + 1} by position: check it’s the right one on another record.` : '') : null,
      h('div', { class: 'row', style: 'flex-wrap:nowrap' },
        h('label', { class: 'sr', for: 'fl-json-field' }, 'Its field'),
        h('select', { id: 'fl-json-field', 'data-key': 'fl-json-field', class: 'sm' },
          h('option', { value: '' }, 'Choose its field…'),
          Object.entries(flow.fields).map(([k, f]) => h('option', { value: k, selected: k === (keyNow || guess) }, f.label)),
          sel.key ? h('option', { value: `new:${globalThis.PowerLoaderJson.humanise(sel.key).replace(/^./, (c) => c.toUpperCase())}` }, `New field: ${globalThis.PowerLoaderJson.humanise(sel.key)}`) : null),
        Button({ variant: 'primary', size: 's', 'data-key': 'fl-json-use', onclick: useSingle }, 'Use it'))) : null,
    sel.rows ? h('div', { class: 'stack', style: 'gap:4px' },
      h('span', {}, h('b', {}, `Every item in ${sel.rows.group}`), ', as rows for the tools'),
      h('div', { class: 'row', style: 'flex-wrap:nowrap' },
        h('label', { class: 'sr', for: 'fl-json-rowfield' }, 'The rows’ field'),
        h('input', { type: 'text', id: 'fl-json-rowfield', 'data-key': 'fl-json-rowfield', class: 'sm', value: sel.rows.field, spellcheck: 'false' }),
        Button({ size: 's', 'data-key': 'fl-json-rows', onclick: useRows }, 'Read every item'))) : null);
}

/** What the page maps, shown as paths: .person.dateOfBirth, not the CSS. */
function jsonPicksList(context, flow, page) {
  const J = globalThis.PowerLoaderJson;
  const t = testCurrent(page.draft) ? page.draft.tested : null;
  const picks = picksOf(page.draft).filter((p) => p.key);
  const rows = rowPicksOf(page.draft);
  if (!picks.length && !rows.length) return Paragraph({ muted: true }, 'Nothing picked yet.');
  const res = (k) => t?.fields?.[k];
  return h('ul', { class: 'plain stack', style: 'gap:4px', 'data-key': 'fl-json-picks' },
    picks.map((p) => h('li', { class: 'row between', style: 'flex-wrap:nowrap' },
      h('span', {}, h('b', {}, flow.fields[p.key]?.label || p.key), ' ', h('code', {}, J.selectorToPath(p.selector) || p.selector)),
      res(p.key) ? h('span', { class: `pill ${res(p.key).ok ? 'ok' : 'bad'}` }, res(p.key).ok ? '✓ Found once, valid' : `✕ ${res(p.key).error}`) : null,
      Button({ icon: 'trash', variant: 'link', size: 's', 'data-key': `fl-json-rm-${p.key}`, onclick: () => changePage(context, (fl, pg) => unmapKey(pg, p.key), `${flow.fields[p.key]?.label || p.key} removed`) }, 'Remove'))),
    rows.map((r) => h('li', { class: 'stack', style: 'gap:2px' },
      h('span', {}, h('b', {}, `${r.group} rows`), ' ', h('code', {}, `${J.selectorToPath(r.rows.replace(/\s*>\s*\*$/, '')) || r.rows}[]`),
        res(r.group) ? h('span', { class: `pill ${res(r.group).ok ? 'ok' : 'bad'}`, style: 'margin-left:6px' }, res(r.group).ok ? `✓ ${plural(res(r.group).count, 'row')}` : `✕ ${res(r.group).error}`) : null),
      Object.entries(r.items).map(([k, item]) => h('span', { class: 'row', style: 'flex-wrap:nowrap;gap:6px;padding-left:12px' },
        h('span', {}, k, ' ', h('code', {}, J.selectorToPath(item) || item)),
        Button({ icon: 'trash', variant: 'link', size: 's', 'data-key': `fl-json-rmrow-${r.group}-${k}`, onclick: () => changePage(context, (fl, pg) => removeRowField(pg.draft, r.group, k), `${k} removed from ${r.group}`) }, 'Remove'))))));
}

/** The editor for a page that reads data: its address, a sample fetched from this tab, the tree, the picks and the test. */
function jsonEditor(context, flow, page, issues) {
  const { act } = context;
  const step = pageOf(flow, page.parent);
  const r = requestsOf(step).find((x) => x.pageId === page.id);
  const back = async () => { await openAt(flow.id, page.parent && pageOf(flow, page.parent) ? page.parent : null); act.refresh(); };
  const tpl = r ? requestUrl(flow, r) : page.url;
  const names = linkNames(tpl);
  const label = (k) => (k === 'ref' ? REF_LABEL : flow.fields[k]?.label || k);
  const sample = flowUi.jsonSample?.pageId === page.id ? flowUi.jsonSample : null;
  const res = flowUi.jsonResult?.pageId === page.id ? flowUi.jsonResult : null;
  const lib = flowLib(flow, context.data.lib);
  const isPersonal = isPersonalFor(lib);
  const picked = new Map(picksOf(page.draft).filter((p) => p.key).map((p) => [p.selector, flow.fields[p.key]?.label || p.key]));
  const onPick = (el) => {
    const pick = globalThis.PowerLoaderJson.pickFor(el, { isPersonal, schema: PROFILE_SCHEMA });
    flowUi.jsonPick = { ...pick, multiline: !!el.querySelector('br') };
    act.render();
  };
  const mapped = Object.keys(page.draft.profile.fields || {}).length > 0;
  return [
    h('div', { class: 'card stack', style: 'border:2px solid var(--magic);gap:8px', 'data-key': 'fl-json' },
      Paragraph({ muted: true }, `${step?.name || 'A fetch step'} fetches this data (JSON) without showing it. Fetch a sample from this tab, then pick the values the forms need from it.`),
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': 'fl-page-name', value: page.name, onchange: (e) => changePage(context, (f, p) => renamePage(p, e.target.value)) })),
      Paragraph({}, 'Address: ', h('code', {}, tpl || 'none yet'), h('br'), h('span', { class: 'muted' }, 'Change it on the step. Sends Accept: application/json, and reads only a response that says it’s JSON.')),
      names.length ? h('div', { class: 'stack', style: 'gap:4px' },
        h('span', {}, 'Sample values for its address (kept only while you edit, never saved or exported):'),
        names.map((k) => h('label', { class: 'field' }, label(k),
          h('input', { type: 'text', 'data-key': `fl-sample-${k}`, value: flowUi.samples[k] || '', oninput: (e) => { flowUi.samples[k] = e.target.value; } })))) : null,
      h('div', { class: 'row' },
        Button({ class: sample ? 'sm' : 'primary sm', 'data-key': 'fl-json-fetch', onclick: () => fetchJsonSample(context, flow, page) }, sample ? (testedNow(page.draft) && page.draft.tested.ok ? 'Try another record' : 'Fetch the sample again') : 'Fetch a sample')),
      res ? Paragraph({ class: `${res.ok ? 'ok' : 'warn'}`, role: 'status', 'data-key': 'fl-json-result' }, res.text) : null),
    sample ? h('div', { class: 'card stack', style: 'gap:8px' },
      h('h3', {}, 'The sample'),
      Paragraph({ muted: true }, 'Only on this computer, until you close this page. Values are shown here for you to pick; none of them goes into the template.'),
      h('div', { 'data-scroll': 'json-tree', style: 'max-height:320px;overflow:auto' },
        jsonTree(sample.doc, { state: flowUi.jsonTree, picked, selected: flowUi.jsonPick?.path || null, isPersonal, onPick, onChange: () => act.render() })),
      jsonPickCard(context, flow, page)) : null,
    h('div', { class: 'card stack', style: 'gap:8px' },
      h('h3', {}, 'What it reads'),
      jsonPicksList(context, flow, page),
      mapped ? [testLine(page),
        h('div', { class: 'row' }, Button({ variant: 'primary', size: 's', 'data-key': 'fl-json-test', disabled: !sample, title: sample ? undefined : 'Fetch a sample first', onclick: () => testJsonSample(context, flow, page) }, 'Test on the sample'))] : null),
    problemsList(context, flow, issues.filter((i) => i.pageId === page.id), { title: 'This page’s checks', page: true }),
    h('div', { class: 'row' }, Button({ size: 's', 'data-key': 'fl-page-done', onclick: back }, 'Back to the step')),
  ];
}

/** A request as it will be sent: the site written out, each {name} named, what it sends, the page that reads it. */
function requestPreviewLine(flow, r) {
  const pv = requestPreview(flow, r);
  if (pv.each) return Paragraph({ 'data-key': `fl-rq-${r.id}-preview` }, h('code', {}, pv.method), ' ', pv.text);
  return Paragraph({ 'data-key': `fl-rq-${r.id}-preview` },
    h('code', {}, pv.method), ' ', h('b', {}, pv.site || 'no site yet'), h('code', {}, pv.path), h('br'),
    `Sends: ${pv.sends.length ? `${pv.sends.map((x) => `${x.label}, from the case`).join('; ')}, in the address` : 'nothing from the case'}`,
    ` · ${pv.data ? 'Reads data (JSON) with' : 'Read with'} ${pv.page || 'no page yet'}`);
}

/** A list of links in the fetch step's editor: the list's page and field, the maximum, and the page that reads each link. */
function listEditorRow(context, flow, page, r, i, issues) {
  const { act } = context;
  const child = pageOf(flow, r.pageId);
  const listPage = pageOf(flow, r.each.pageId);
  const lists = linkLists(listPage);
  const id = `fl-rq-${r.id}`;
  return h('div', { class: 'stack', style: 'gap:4px;border-top:1px solid var(--border);padding-top:6px', 'data-key': id },
    h('div', { class: 'row between', style: 'flex-wrap:nowrap' }, h('b', {}, `${i + 1}. ${r.name || 'Every link in a list'}`), child ? pageStatus(flow, child, issues) : null),
    h('label', { class: 'field' }, 'Name (what the links are, such as Messages)',
      h('input', { type: 'text', 'data-key': `${id}-name`, value: r.name, onchange: (e) => change(context, (f) => setRequest(f, page.id, r.id, { name: e.target.value })) })),
    h('label', { class: 'field' }, 'The list on this page',
      h('span', { class: 'hint' }, `Lists ${listPage?.name || 'the list’s page'} reads that have an href column.`),
      h('select', { 'data-key': `${id}-list`, disabled: !lists.length, onchange: (e) => change(context, (f) => setRequest(f, page.id, r.id, { list: e.target.value })) },
        lists.length ? [h('option', { value: '', selected: !r.each.list }, 'Choose a list'), ...lists.map((k) => h('option', { value: k, selected: r.each.list === k }, k))] : h('option', { value: '' }, 'Make the list’s page first'))),
    h('label', { class: 'field' }, `At most (1 to ${FETCH_LIMITS.perList})`,
      h('input', { type: 'number', min: '1', max: String(FETCH_LIMITS.perList), 'data-key': `${id}-max`, value: String(r.each.max), onchange: (e) => change(context, (f) => setRequest(f, page.id, r.id, { max: Number(e.target.value) })) })),
    requestPreviewLine(flow, r),
    h('div', { class: 'row', style: 'gap:10px' },
      listPage ? Button({ size: 's', 'data-key': `${id}-list-page`, onclick: async () => { await openAt(flow.id, listPage.id); act.refresh(); } }, listPage.draft ? 'Edit the list’s page' : 'Make the list’s page') : null,
      child ? Button({ size: 's', 'data-key': `${id}-page`, onclick: async () => { await openAt(flow.id, child.id); act.refresh(); } }, child.draft ? 'Edit the page each link opens' : 'Make the page each link opens') : null,
      Button({
        icon: 'trash', variant: 'link-warning', size: 's', 'data-key': `${id}-rm`,
        onclick: async () => { if (await confirmDialog({ title: `Stop fetching ${r.name || 'these links'}?`, text: 'Its two pages and what you mapped on them are removed too.', confirm: 'Remove it', danger: true })) change(context, (f) => removeRequest(f, page.id, r.id), 'Removed'); },
      }, 'Remove')));
}

/** What the step's card lists after a run: the rows of a type whose values match, and markers on the page. */
function showEditor(context, flow, page) {
  const sh = page.fetch?.show || null;
  const save = (patch) => changePage(context, (f, p) => setShow(p, { ...(p.fetch?.show || { type: '', where: {}, label: '', columns: [] }), ...patch }), 'Saved');
  const where = Object.entries(sh?.where || {}).map(([k, v]) => `${k} = ${v}`).join('\n');
  return h('div', { class: 'card stack', style: 'gap:6px', 'data-key': 'fl-show' },
    h('h3', {}, 'After a run, list'),
    h('label', { class: 'row', style: 'gap:6px' },
      h('input', { type: 'checkbox', 'data-key': 'fl-show-on', checked: !!sh, onchange: (e) => (e.target.checked ? save({}) : changePage(context, (f, p) => setShow(p, null), 'Saved')) }),
      'List the rows that match, on the step’s card'),
    sh ? [
      h('label', { class: 'field' }, 'Heading, such as Open urgent referrals', h('input', { type: 'text', 'data-key': 'fl-show-label', value: sh.label, onchange: (e) => save({ label: e.target.value }) })),
      h('label', { class: 'field' }, 'Type of row (its @type)', h('input', { type: 'text', 'data-key': 'fl-show-type', value: sh.type, onchange: (e) => save({ type: e.target.value.trim() }) })),
      h('label', { class: 'field' }, 'Rows where (one “field = value” a line, exact matches only)',
        h('textarea', { rows: 3, 'data-key': 'fl-show-where', onchange: (e) => save({ where: Object.fromEntries(e.target.value.split('\n').map((l) => l.split('=').map((x) => x.trim())).filter(([k, v]) => k && v !== undefined)) }) }, where)),
      h('label', { class: 'field' }, 'Columns to show (field names, with commas)', h('input', { type: 'text', 'data-key': 'fl-show-columns', value: (sh.columns || []).join(', '), onchange: (e) => save({ columns: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }) })),
      h('label', { class: 'field' }, 'Marker on each matching row of the page (fixed words, optional)', h('input', { type: 'text', 'data-key': 'fl-show-mark-text', value: sh.mark?.text || '', onchange: (e) => save({ mark: e.target.value.trim() ? { row: sh.mark?.row || '', key: sh.mark?.key || '', rowKey: sh.mark?.rowKey || '', ...(sh.mark || {}), text: e.target.value.trim() } : undefined }) })),
      sh.mark ? h('div', { class: 'row', style: 'gap:6px' },
        h('label', { class: 'field' }, 'Rows on the page', h('input', { type: 'text', 'data-key': 'fl-show-mark-row', value: sh.mark.row, placeholder: '#inbox tbody tr', onchange: (e) => save({ mark: { ...sh.mark, row: e.target.value.trim() } }) })),
        h('label', { class: 'field' }, 'Row’s attribute', h('input', { type: 'text', 'data-key': 'fl-show-mark-rowkey', value: sh.mark.rowKey, placeholder: '@data-id', onchange: (e) => save({ mark: { ...sh.mark, rowKey: e.target.value.trim() } }) })),
        h('label', { class: 'field' }, 'Equals the field', h('input', { type: 'text', 'data-key': 'fl-show-mark-key', value: sh.mark.key, onchange: (e) => save({ mark: { ...sh.mark, key: e.target.value.trim() } }) }))) : null,
    ] : null);
}

/** A fetch step: the page it starts from, the pages it fetches (each a page to clip), and where it goes next. */
function fetchEditor(context, flow, page, issues) {
  const { ui, act } = context;
  const onWeb = isWeb(ui.page?.url);
  const here = !!(page.match && ui.page?.url && E.matchUrl(page.match, ui.page.url));
  const reqs = requestsOf(page);
  const others = journeyOf(flow).filter((p) => p.id !== page.id);
  const fieldOpts = [['ref', REF_LABEL], ...Object.entries(flow.fields).map(([k, f]) => [k, f.label])];
  const use = () => change(context, (f) => bindPage(f, page.id, { url: ui.page.url, title: ui.page.title }), `${page.name}: starts on ${ui.page.title || ui.page.url}`);
  const row = (r, i) => {
    const child = pageOf(flow, r.pageId);
    const id = `fl-rq-${r.id}`;
    if (isListRequest(r)) return listEditorRow(context, flow, page, r, i, issues);
    return h('div', { class: 'stack', style: 'gap:4px;border-top:1px solid var(--border);padding-top:6px', 'data-key': id },
      h('div', { class: 'row between', style: 'flex-wrap:nowrap' }, h('b', {}, `${i + 1}. ${r.name || child?.name || 'Page'}`), child ? pageStatus(flow, child, issues) : h('span', { class: 'pill bad' }, 'No page')),
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': `${id}-name`, value: r.name, onchange: (e) => change(context, (f) => setRequest(f, page.id, r.id, { name: e.target.value })) })),
      h('label', { class: 'field' }, 'Address',
        h('span', { class: 'hint' }, 'Write the site out in full; put values from the case in the path or query with {name}, such as /clients/{clientId}. It must be on the same site as this step’s page.'),
        h('input', { type: 'text', 'data-key': `${id}-url`, value: r.url || '', placeholder: requestUrl(flow, r) || 'https://…', spellcheck: 'false', onchange: (e) => change(context, (f) => setRequest(f, page.id, r.id, { url: e.target.value })) })),
      h('div', { class: 'row', style: 'gap:10px' },
        h('label', { class: 'sr', for: `${id}-ins` }, 'Put a value in the address'),
        h('select', {
          id: `${id}-ins`, 'data-key': `${id}-ins`, class: 'sm', style: 'width:auto',
          onchange: (e) => { const k = e.target.value; if (k) change(context, (f) => setRequest(f, page.id, r.id, { url: `${requestUrl(f, r) || ''}{${k}}` }), `Added {${k}} to the address`); },
        }, h('option', { value: '' }, 'Put a value in it…'), fieldOpts.map(([k, lbl]) => h('option', { value: k }, `${lbl} {${k}}`))),
        h('label', { class: 'row', style: 'flex-wrap:nowrap;gap:4px' },
          h('input', { type: 'checkbox', 'data-key': `${id}-required`, checked: r.required !== false, onchange: (e) => change(context, (f) => setRequest(f, page.id, r.id, { required: e.target.checked })) }),
          'Needed for the step to be done')),
      requestPreviewLine(flow, r),
      h('div', { class: 'row', style: 'gap:10px' },
        child ? Button({ size: 's', 'data-key': `${id}-page`, onclick: async () => { await openAt(flow.id, child.id); act.refresh(); } }, child.draft ? 'Edit its page' : 'Make its page') : null,
        Button({
          icon: 'trash', variant: 'link-warning', size: 's', 'data-key': `${id}-rm`,
          onclick: async () => { if (await confirmDialog({ title: `Stop fetching ${r.name || 'this page'}?`, text: 'Its page and what you mapped on it are removed too.', confirm: 'Remove it', danger: true })) change(context, (f) => removeRequest(f, page.id, r.id), 'Removed'); },
        }, 'Remove')));
  };
  return [
    h('div', { class: 'card stack', style: 'border:2px solid var(--magic);gap:8px' },
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': 'fl-page-name', value: page.name, onchange: (e) => changePage(context, (f, p) => renamePage(p, e.target.value)) })),
      Paragraph({ muted: true }, 'The caseworker presses this step’s button on its page. Power Loader then fetches each page below from the same system, reads it with that page’s template, and adds the values to the case. Nothing is fetched until they press it.'),
      page.url ? Paragraph({}, 'Starts on: ', h('code', {}, page.url), here ? h('span', { class: 'pill ok', style: 'margin-left:6px' }, '✓ This tab') : null) : null,
      here ? null : h('div', { class: 'row' },
        Button({ class: page.url ? 'sm' : 'primary sm', 'data-key': 'fl-bind', disabled: !onWeb || !!ui.info?.blocked?.navigate, title: ui.info?.blocked?.navigate ? BLOCKED_SITE : undefined, onclick: use }, page.url ? 'Start on the current page instead' : 'Use the current page'),
        onWeb ? null : h('span', { class: 'muted' }, 'Go to the page this step starts on.'))),
    h('div', { class: 'card stack', style: 'gap:8px' },
      h('h3', {}, `Pages it fetches · ${reqs.filter((r) => !isListRequest(r)).length} of at most ${MAX_REQUESTS}${reqs.some(isListRequest) ? ', and a list of links' : ''}`),
      reqs.length ? reqs.map(row) : Paragraph({ muted: true }, 'None yet. Add one, then make its page on the real page, as for a page to clip.'),
      h('div', { class: 'row', style: 'gap:10px' },
        reqs.filter((r) => !isListRequest(r)).length < MAX_REQUESTS ? Button({ icon: 'plus', variant: 'link', size: 's', 'data-key': 'fl-rq-add',
          onclick: async () => { const made = await change(context, (f) => addRequest(f, page.id), 'Page to fetch added'); if (made?.page) { await openAt(flow.id, made.page.id); act.refresh(); } },
        }, 'One page') : null,
        reqs.some(isListRequest) ? null : Button({ icon: 'plus', variant: 'link', size: 's', 'data-key': 'fl-rq-add-list',
          onclick: async () => { const made = await change(context, (f) => addListRequest(f, page.id), 'List of links added: make the page with the list first'); if (made?.listPage) { await openAt(flow.id, made.listPage.id); act.refresh(); } },
        }, 'Every link in a list on this page'))),
    reqs.some(isListRequest) ? showEditor(context, flow, page) : null,
    h('div', { class: 'card stack', style: 'gap:6px' },
      h('h3', {}, 'Then'),
      h('label', { class: 'field' }, 'Once the pages are fetched, the caseworker goes to',
        h('select', { 'data-key': 'fl-then-to', onchange: (e) => changePage(context, (f, p) => setThen(p, { to: e.target.value })) },
          h('option', { value: '', selected: !page.fetch?.then?.to }, 'An address, or nowhere'), others.map((p) => h('option', { value: p.id, selected: page.fetch?.then?.to === p.id }, `${p.name} (${ROLES[p.role].toLowerCase()})`)))),
      h('label', { class: 'field' }, 'Address (optional)',
        h('input', { type: 'text', 'data-key': 'fl-then-url', value: page.fetch?.then?.url || '', placeholder: thenUrl(flow, page) || 'https://…', onchange: (e) => changePage(context, (f, p) => setThen(p, { url: e.target.value })) })),
      h('span', { class: 'muted' }, 'The step shows a button to go there once its pages are in the case. It never opens by itself.')),
    stepEditor(context, flow, page),
    problemsList(context, flow, issues.filter((i) => i.pageId === page.id || reqs.some((r) => r.pageId === i.pageId)), { title: 'This step’s checks', page: true }),
    h('div', { class: 'row' },
      closeStep(context, flow),
      Button({
        variant: 'link-warning', size: 's', 'data-key': 'fl-page-rm',
        onclick: async () => {
          if (!await confirmDialog({ title: `Remove ${page.name} from the flow?`, text: 'The pages it fetches, and what you mapped on them, go too.', confirm: 'Remove it', danger: true })) return;
          await change(context, (f) => removePage(f, page.id), 'Removed from the flow');
          await openAt(flow.id);
          act.refresh();
        },
      }, 'Remove from the flow')),
  ];
}

// ------------------------------------------------------------------ pages to visit

function guideEditor(context, flow, page, issues) {
  const { ui, act } = context;
  const onWeb = isWeb(ui.page?.url);
  const here = !!(page.match && ui.page?.url && E.matchUrl(page.match, ui.page.url));
  const use = async () => {
    const values = ui.info?.access ? await pageValues(ui.page.id).catch(() => []) : [];
    folds.set(`${page.id}:where`, false);
    await change(context, (f) => bindPage(f, page.id, { url: ui.page.url, title: ui.page.title, values }), `${page.name}: using ${ui.page.title || ui.page.url}`);
  };
  const go = async () => {
    const raw = document.getElementById('fl-goto-url')?.value.trim() || page.url;
    let url;
    try { url = new URL(/^https?:\/\//.test(raw) ? raw : `https://${raw}`).href; } catch { announce('Paste the page’s address, such as https://cases.example.gov.uk/queue'); return; }
    await change(context, (f) => bindPage(f, page.id, { url, title: '' }));
    await act.openUrl(url);
  };
  return [
    h('div', { class: 'card', style: 'border:2px solid var(--magic)' },
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': 'fl-page-name', value: page.name, onchange: (e) => changePage(context, (f, p) => renamePage(p, e.target.value)) })),
      Paragraph({ muted: true }, 'Power Loader doesn’t read or fill this page. It shows the caseworker what to do here and where to go next.'),
      // No address yet: the ways to choose it. With one: folded under Its page.
      ((choices) => (page.url ? fold({ key: `${page.id}:where`, dataKey: 'fl-fold-where', title: 'Page', status: Tag({ colour: here ? 'green' : 'grey' }, here ? 'This tab' : 'Another page') },
        h('div', { class: 'row' }, Paragraph({ muted: true, as: 'span', style: 'min-width:0;overflow-wrap:anywhere' }, h('code', {}, page.url))), choices) : choices))(h('div', { class: page.url ? 'stack' : 'notice magic stack', style: 'gap:8px', 'data-key': 'fl-where-choices' },
        page.url ? null : Paragraph({}, h('b', {}, 'Which page is it?')),
        Button({ variant: 'primary', icon: 'check', 'data-key': 'fl-bind', style: 'align-self:flex-start', disabled: !onWeb || !!ui.info?.blocked?.navigate, title: ui.info?.blocked?.navigate ? BLOCKED_SITE : undefined, onclick: use }, page.url ? 'Use this tab instead' : 'Use this tab'),
        onWeb && ui.info?.blocked?.navigate ? h('span', { 'data-key': 'fl-blocked' }, `${BLOCKED_SITE}.`) : null,
        onWeb ? null : h('span', { class: 'muted' }, 'This tab isn’t a web page.'),
        h('label', { class: 'field', for: 'fl-goto-url', style: 'margin-bottom:-4px' }, 'Or open an address'),
        h('div', { class: 'row', style: 'flex-wrap:nowrap;gap:6px' },
            h('input', { type: 'url', id: 'fl-goto-url', 'data-key': 'fl-goto-url', value: page.url || '', placeholder: 'https://…', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } } }),
            Button({ icon: 'external', 'data-key': 'fl-goto', onclick: go }, 'Open'))))),
    chooseEditor(context, flow, page),
    stepEditor(context, flow, page),
    notesEditor(context, flow, page),
    problemsList(context, flow, issues.filter((i) => i.pageId === page.id), { title: 'This page’s checks', page: true }),
    h('div', { class: 'row' },
      closeStep(context, flow),
      Button({
        variant: 'link-warning', size: 's', 'data-key': 'fl-page-rm',
        onclick: async () => {
          if (!await confirmDialog({ title: `Remove ${page.name} from the flow?`, text: 'Its instructions and links go too, and links to it from other pages no longer open it.', confirm: 'Remove it', danger: true })) return;
          await change(context, (f) => removePage(f, page.id), 'Removed from the flow');
          await openAt(flow.id);
          act.refresh();
        },
      }, 'Remove from the flow')),
  ];
}

// ------------------------------------------------------------------ going back

/** A step that goes back: its name, the step it goes back to, when it is needed, its words and its checks. */
function backEditor(context, flow, page, issues) {
  const { act } = context;
  const choices = backChoices(flow, page);
  return [
    h('div', { class: 'card stack', style: 'border:2px solid var(--magic);gap:8px', 'data-key': 'fl-back-card' },
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': 'fl-page-name', value: page.name, onchange: (e) => changePage(context, (f, p) => renamePage(p, e.target.value)) })),
      h('label', { class: 'field' }, 'Goes back to',
        h('span', { class: 'hint' }, 'The steps from there to this one open again. What they gave the case is kept as an earlier round.'),
        h('select', { 'data-key': 'fl-back-to', onchange: (e) => changePage(context, (f, p) => setBack(p, e.target.value), 'Saved') },
          h('option', { value: '', selected: !page.back.to }, 'Choose a step…'),
          choices.map((p, i) => h('option', { value: p.id, selected: page.back.to === p.id }, `${i + 1}. ${p.name}`)))),
      choices.length ? null : Paragraph({ class: 'notice warn' }, 'There is no step before this one. Move it later in the flow’s steps.')),
    h('div', { class: 'card stack', style: 'gap:8px' },
      h('h3', {}, 'When it goes back'),
      whenEditor(context, flow, page),
      h('label', { class: 'field' }, 'What the caseworker reads here (optional)',
        draftInput(`fl-step-${page.id}`, { id: `fl-step-${page.id}`, rows: 2, value: page.step?.text || '', placeholder: 'e.g. Wait for their reply first.', onchange: (e) => changePage(context, (f, p) => setStepText(p, e.target.value), 'Instructions saved') }, 'textarea'))),
    problemsList(context, flow, issues.filter((i) => i.pageId === page.id), { title: 'This step’s checks', page: true, made: false }),
    h('div', { class: 'row' },
      closeStep(context, flow),
      Button({
        variant: 'link-warning', size: 's', 'data-key': 'fl-page-rm',
        onclick: async () => {
          if (!await confirmDialog({ title: `Remove ${page.name} from the flow?`, text: 'Cases no longer go back here.', confirm: 'Remove it', danger: true })) return;
          await change(context, (f) => removePage(f, page.id), 'Removed from the flow');
          await openAt(flow.id);
          act.refresh();
        },
      }, 'Remove from the flow')),
  ];
}

// A step that waits: its name, how many days, when it is needed, the caseworker's words. The case shows the date
// to check again; nothing reminds anyone.
function waitEditor(context, flow, page, issues) {
  const { act } = context;
  return [
    h('div', { class: 'card stack', style: 'border:2px solid var(--magic);gap:8px', 'data-key': 'fl-wait-card' },
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': 'fl-page-name', value: page.name, onchange: (e) => changePage(context, (f, p) => renamePage(p, e.target.value)) })),
      h('label', { class: 'field' }, 'Days to wait',
        h('span', { class: 'hint' }, 'The caseworker sets the case aside until the date to check again.'),
        h('input', { type: 'number', min: 1, max: MAX_WAIT, step: 1, 'data-key': 'fl-wait-days', value: page.wait.days, onchange: (e) => changePage(context, (f, p) => setWait(p, e.target.value), 'Saved') }))),
    h('div', { class: 'card stack', style: 'gap:8px' },
      h('h3', {}, 'When it waits'),
      whenEditor(context, flow, page),
      h('label', { class: 'field' }, 'What the caseworker reads here (optional)',
        draftInput(`fl-step-${page.id}`, { id: `fl-step-${page.id}`, rows: 2, value: page.step?.text || '', placeholder: 'e.g. Wait 14 days, then check the rent account again.', onchange: (e) => changePage(context, (f, p) => setStepText(p, e.target.value), 'Instructions saved') }, 'textarea'))),
    problemsList(context, flow, issues.filter((i) => i.pageId === page.id), { title: 'This step’s checks', page: true, made: false }),
    h('div', { class: 'row' },
      closeStep(context, flow),
      Button({
        variant: 'link-warning', size: 's', 'data-key': 'fl-page-rm',
        onclick: async () => {
          if (!await confirmDialog({ title: `Remove ${page.name} from the flow?`, text: 'Cases no longer wait here.', confirm: 'Remove it', danger: true })) return;
          await change(context, (f) => removePage(f, page.id), 'Removed from the flow');
          await openAt(flow.id);
          act.refresh();
        },
      }, 'Remove from the flow')),
  ];
}

// ------------------------------------------------------------------ emails and screenshots

// A step that isn't a web page: its name, its own card, its instructions and links, its checks.
function offPageEditor(context, flow, page, issues, card) {
  const { act } = context;
  return [
    h('div', { class: 'card stack', style: 'border:2px solid var(--magic);gap:8px' },
      h('label', { class: 'field' }, 'Name',
        h('input', { type: 'text', 'data-key': 'fl-page-name', value: page.name, onchange: (e) => changePage(context, (f, p) => renamePage(p, e.target.value)) })),
      card),
    stepEditor(context, flow, page),
    problemsList(context, flow, issues.filter((i) => i.pageId === page.id), { title: 'This step’s checks', page: true, made: !OFF_PAGE.includes(page.role) }),
    h('div', { class: 'row' },
      closeStep(context, flow),
      Button({
        variant: 'link-warning', size: 's', 'data-key': 'fl-page-rm',
        onclick: async () => {
          if (!await confirmDialog({ title: `Remove ${page.name} from the flow?`, text: 'Its instructions and links go too.', confirm: 'Remove it', danger: true })) return;
          await change(context, (f) => removePage(f, page.id), 'Removed from the flow');
          await openAt(flow.id);
          act.refresh();
        },
      }, 'Remove from the flow')),
  ];
}

const fieldChoices = (flow) => [['ref', REF_LABEL], ...Object.entries(flow.fields).map(([k, f]) => [k, f.label])];

const EXTERNAL_LINE = 'A form in an app outside the browser. The caseworker copies the values across.';

// A form in an application outside the browser: its name, the application's, the values it takes in the form's order
// (each Required or not), and how Copy all copies them. Made here, without opening anything.
function externalCard(context, flow, page) {
  const x = page.external || {};
  const keys = externalKeys(page);
  const taken = new Set(keys);
  const choices = fieldChoices(flow).filter(([k]) => !taken.has(k));
  const name = (k) => (k === 'ref' ? REF_LABEL : flow.fields[k]?.label || k);
  const format = COPY_FORMATS[x.copy?.format] ? x.copy.format : 'tsv';
  return h('div', { class: 'stack', style: 'gap:6px' },
    Paragraph({ muted: true }, EXTERNAL_LINE),
    h('label', { class: 'field' }, 'Application',
      h('input', { type: 'text', 'data-key': 'fl-ext-system', value: x.system || '', maxlength: 60, placeholder: 'e.g. CaseWorks', onchange: (e) => changePage(context, (f, p) => setExternal(p, { system: e.target.value }), 'Saved') })),
    keys.length ? h('ol', { class: 'stack', style: 'gap:4px;margin:0;padding-left:20px', 'data-key': 'fl-ext-fields' }, keys.map((k, i) => {
      const id = `fl-ext-${k}`;
      return h('li', { 'data-key': id },
        h('div', { class: 'row', style: 'gap:6px;align-items:center' },
          h('b', { style: 'flex:1;min-width:0;overflow-wrap:anywhere' }, name(k)),
          // The case reference isn't one of the library's fields, so it can't be required by the form.
          k === 'ref' ? null : h('label', { class: 'row', style: 'flex-wrap:nowrap;gap:4px' },
            h('input', { type: 'checkbox', 'data-key': `${id}-req`, checked: (page.required || []).includes(k), onchange: (e) => changePage(context, (fl, pg) => setRequired(pg, k, e.target.checked)) }), 'Required'),
          Button({ variant: 'icon', icon: 'arrow-up', 'data-key': `${id}-up`, label: `Move ${name(k)} up`, disabled: i === 0, onclick: () => changePage(context, (f, p) => moveExternalField(p, k, -1)) }),
          Button({ variant: 'icon', icon: 'arrow-down', 'data-key': `${id}-down`, label: `Move ${name(k)} down`, disabled: i === keys.length - 1, onclick: () => changePage(context, (f, p) => moveExternalField(p, k, 1)) }),
          Button({ icon: 'trash', variant: 'icon', size: 's', class: 'danger', 'data-key': `${id}-rm`, label: `Remove ${name(k)}`, onclick: () => changePage(context, (f, p) => removeExternalField(p, k), `${name(k)} removed`) })));
    })) : null,
    choices.length ? h('div', { class: 'row' },
      h('label', { class: 'sr', for: 'fl-ext-add' }, 'Add a field'),
      h('select', {
        id: 'fl-ext-add', 'data-key': 'fl-ext-add', class: 'sm', style: 'width:auto',
        onchange: (e) => { const k = e.target.value; if (k) changePage(context, (f, p) => addExternalField(p, k), `${name(k)} added`); },
      }, h('option', { value: '' }, '+ Add a field…'), choices.map(([k, lbl]) => h('option', { value: k }, lbl)))) : null,
    h('div', { class: 'row', style: 'gap:8px;align-items:center' },
      h('label', { for: 'fl-ext-format' }, 'Copy all as'),
      h('select', { id: 'fl-ext-format', 'data-key': 'fl-ext-format', class: 'sm', style: 'width:auto', onchange: (e) => changePage(context, (f, p) => setExternal(p, { copy: { format: e.target.value } }), 'Saved') },
        Object.entries(COPY_FORMATS).map(([k, words]) => h('option', { value: k, selected: k === format }, words))),
      Info({ label: 'About Tab-separated' }, 'Tab-separated: the caseworker pastes in the first box, and Tab moves along to the next.'),
      format === 'labelled' ? null : h('label', { class: 'row', style: 'flex-wrap:nowrap;gap:4px' },
        h('input', { type: 'checkbox', 'data-key': 'fl-ext-header', checked: x.copy?.header === true, onchange: (e) => changePage(context, (f, p) => setExternal(p, { copy: { header: e.target.checked } }), 'Saved') }), 'Header row')));
}

// The email's parts, each a template: {ref} or {fieldKey} is filled in from the case when the step is shown.
function emailCard(context, flow, page) {
  const e = page.email || {};
  // Each part: its label for the box, then (outside the label, so the box's name is the part's alone) the mark of a
  // part set from the person's answer to the assistant, with Keep it, and the hint, which describes the box.
  const part = (k, label, hint, attrs = {}, tag) => {
    const id = `fl-em-${page.id}-${k}`;
    return h('div', { class: 'field' },
      h('label', { for: id }, label),
      page.emailBy?.[k] === 'ai' ? h('div', { class: 'row', style: 'gap:6px' },
        h('span', { class: 'pill warn', 'data-key': `fl-em-by-ai-${k}` }, 'Set by the assistant · check this'),
        Button({ variant: 'link', size: 's', 'data-key': `fl-em-keep-${k}`, onclick: () => changePage(context, (f, p) => keepEmailPart(p, k), 'Kept as it is').then(() => document.getElementById(id)?.focus()) }, 'Keep it')) : null,
      hint ? h('span', { class: 'hint', id: `${id}-hint` }, hint) : null,
      draftInput(id, { id, 'aria-describedby': hint ? `${id}-hint` : undefined, value: e[k] || '', ...attrs, onchange: (ev) => changePage(context, (f, p) => setEmail(p, { [k]: ev.target.value }), 'Email saved') }, tag));
  };
  return h('div', { class: 'stack', style: 'gap:6px' },
    emailNotes(flow, page),
    Paragraph({ muted: true }, 'Power Loader doesn’t send it. On the Case tab the caseworker sees it written from the case, and opens it in their email app to check and send.'),
    part('to', 'To', 'Addresses, separated by commas, or {field} for an email address the case holds. Leave it empty for the caseworker to choose.', { type: 'text', placeholder: 'e.g. housing.team@council.gov.uk, {landlordEmail}' }),
    part('cc', 'Cc (optional)', '', { type: 'text' }),
    part('subject', 'Subject', '', { type: 'text', placeholder: 'e.g. Referral {ref}: {lastName}' }),
    part('body', 'Text', '', { rows: 8, placeholder: 'e.g. Dear {landlordName},\n\nWe have received a discretionary housing payment application from your tenant at {address}…' }, 'textarea'),
    h('div', { class: 'row', style: 'gap:10px' },
      h('label', { class: 'sr', for: 'fl-em-ins' }, 'Put a value in the text'),
      h('select', {
        id: 'fl-em-ins', 'data-key': 'fl-em-ins', class: 'sm', style: 'width:auto',
        onchange: (ev) => {
          const k = ev.target.value;
          if (!k) return;
          const typed = document.querySelector(`[data-key="fl-em-${page.id}-body"]`)?.value ?? e.body ?? '';
          clearDraft(`fl-em-${page.id}-body`);
          changePage(context, (f, p) => setEmail(p, { body: `${typed}{${k}}` }), `Added {${k}} to the text`);
        },
      }, h('option', { value: '' }, 'Put a value in the text…'), fieldChoices(flow).map(([k, lbl]) => h('option', { value: k }, `${lbl} {${k}}`)))),
    Paragraph({ muted: true }, `Names it can use: ${VAR_HINT(flow)}. Dates and amounts are written as a person reads them.`));
}

// A document step's Word template, read here for the names it uses, kept in the flow; and its file's name.
async function attachTemplate(context, file) {
  if (!file) return;
  try {
    if (file.size > MAX_TEMPLATE) throw new Error(`${file.name} is over ${MAX_TEMPLATE / 1_000_000} MB. Take large pictures out of it, or make it smaller, and try again`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { names, merge } = await templateFields(bytes);
    await changePage(context, (f, p) => setDocument(p, { template: { name: file.name, data: toBase64(bytes), uses: names, merge } }), `${file.name} is the template`);
  } catch (e) { announce(`Couldn’t use ${file.name}: ${describeError(e)}`, { error: true }); }
}

function documentCard(context, flow, page) {
  const d = page.document || {};
  const t = d.template;
  const nameId = `fl-doc-name-${page.id}`;
  const fileName = h('div', { class: 'field' },
    h('label', { for: nameId }, 'File name'),
    h('span', { class: 'hint', id: `${nameId}-hint` }, `With {field} for a value. Leave it empty for ${t ? 'the template’s name' : 'the step’s name'} and the case reference. Names it can use: ${VAR_HINT(flow)}, and {today} for the day, as 2026-03-03.`),
    draftInput(nameId, { id: nameId, type: 'text', 'aria-describedby': `${nameId}-hint`, value: d.filename || '', placeholder: 'e.g. {ref} {lastName} letter', onchange: (ev) => changePage(context, (f, p) => setDocument(p, { filename: ev.target.value }), 'File name saved') }));
  return h('div', { class: 'stack', style: 'gap:6px' },
    t ? templatePart(context, flow, page) : wordsPart(context, flow, page),
    fileName,
    Paragraph({ muted: true }, 'On the Case tab the caseworker makes it from the case and saves it on their computer. Power Loader doesn’t send it.'));
}

// A document's words, in markdown: written here (or by the ✦ assistant), made into a Word document from each case.
function wordsPart(context, flow, page) {
  const d = page.document || {};
  const id = `fl-doc-words-${page.id}`;
  const inputId = `fl-doc-file-${page.id}`;
  const words = documentWords(d);
  const unknown = documentUnknown({ markdown: words }, flow.fields).names;
  const typed = () => document.querySelector(`[data-key="${id}"]`)?.value ?? words;
  return h('div', { class: 'stack', style: 'gap:6px' },
    h('div', { class: 'field' },
      h('div', { class: 'row', style: 'gap:6px' }, h('label', { for: id }, 'Its words'),
        Info({ label: 'How to write it', 'data-key': 'fl-doc-words-info' },
          Paragraph({}, 'Markdown: # Heading, **bold**, *italic*, - a list, 1. a numbered list, | a | table |, and [a link](https://…).'),
          Paragraph({}, 'Write {field} where a value goes, such as Dear {title} {lastName}. {today} is the day it’s made. Dates and amounts are written as a person reads them, and a value is written as it is, never as markdown.'),
          Paragraph({}, 'A line with a value there is one of for each person or item, such as a table row | {memberName} | {memberIncome} |, is written once for each.'))),
      page.documentBy === 'ai' ? h('div', { class: 'row', style: 'gap:6px' },
        h('span', { class: 'pill warn', 'data-key': 'fl-doc-by-ai' }, 'Written by the assistant · check this'),
        Button({ variant: 'link', size: 's', 'data-key': 'fl-doc-keep', onclick: () => changePage(context, (f, p) => keepDocumentWords(p), 'Kept as it is').then(() => document.getElementById(id)?.focus()) }, 'Keep it')) : null,
      h('span', { class: 'hint', id: `${id}-hint` }, 'In markdown, with {field} for a value.'),
      draftInput(id, { id, rows: 12, 'aria-describedby': `${id}-hint`, value: words, placeholder: 'e.g. # Your rent support\n\nDear {title} {lastName},\n\nWe have decided your claim {ref}…', onchange: (ev) => changePage(context, (f, p) => setDocument(p, { markdown: ev.target.value }), 'Words saved') }, 'textarea')),
    unknown.length ? Paragraph({ class: 'notice warn', 'data-key': 'fl-doc-unknown' }, `${unknown.map((n) => `{${n}}`).join(', ')} ${unknown.length === 1 ? 'isn’t a field' : 'aren’t fields'} of this flow, so ${unknown.length === 1 ? 'it is' : 'they are'} left as written.`) : null,
    h('div', { class: 'row', style: 'gap:10px' },
      h('label', { class: 'sr', for: `fl-doc-ins-${page.id}` }, 'Put a value in the words'),
      h('select', {
        id: `fl-doc-ins-${page.id}`, 'data-key': 'fl-doc-ins', class: 'sm', style: 'width:auto',
        onchange: (ev) => {
          const k = ev.target.value;
          if (!k) return;
          const now = typed();
          clearDraft(id);
          changePage(context, (f, p) => setDocument(p, { markdown: `${now}{${k}}` }), `Added {${k}} to the words`);
        },
      }, h('option', { value: '' }, 'Put a value in…'), [...fieldChoices(flow), [TODAY, 'The day it’s made']].map(([k, lbl]) => h('option', { value: k }, `${lbl} {${k}}`))),
      Button({ size: 's', 'data-key': 'fl-doc-sample', disabled: !words.trim(), onclick: () => sampleDocument(flow, page, typed()) }, 'Make a sample'),
      Button({ variant: 'link', size: 's', 'data-key': 'fl-doc-choose', onclick: () => document.getElementById(inputId)?.click() }, 'Use a Word template instead…'),
      h('input', { type: 'file', id: inputId, accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', hidden: true, 'aria-label': 'Word template', onchange: async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f && words.trim() && !(await confirmDialog({ title: 'Use a Word template instead?', text: 'The words written here go, and the template is used.', confirm: 'Use the template' }))) return;
        attachTemplate(context, f);
      } })));
}

// A sample of a written document, with each value its field's name in brackets: to see it in Word without a case.
async function sampleDocument(flow, page, words) {
  try {
    const names = Object.fromEntries([...linkVars(flow), TODAY].map((k) => [k, `[${k === 'ref' ? REF_LABEL : k === TODAY ? 'Today' : flow.fields[k]?.label || k}]`]));
    const { bytes } = await markdownDocx(words, names, { title: page.name });
    await saveFile(`${(page.name || 'Document').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Document'} (sample).docx`, bytes, DOCX_TYPE, { saveAs: true });
  } catch (e) {
    if (/cancel/i.test(describeError(e))) return;
    announce(`Couldn’t make a sample: ${describeError(e)}`, { error: true });
  }
}

// A document's Word template: the names it fills in, Replace and Remove.
function templatePart(context, flow, page) {
  const d = page.document || {};
  const t = d.template;
  const inputId = `fl-doc-file-${page.id}`;
  const unknown = documentUnknown(d, flow.fields);
  const label = (k) => (k === 'ref' ? REF_LABEL : flow.fields[k]?.label || (k === TODAY ? 'The day it’s made' : k));
  const used = [...t.uses.map((n) => ({ text: `{${n}}`, key: n === 'ref' || n === TODAY || flow.fields[n] ? n : null })), ...t.merge.map((n) => ({ text: `«${n}»`, key: mergeKey(n, flow.fields) }))];
  return h('div', { class: 'stack', style: 'gap:6px' },
    h('div', { class: 'field' },
      h('div', { class: 'row', style: 'gap:6px' }, h('span', {}, 'Word template'),
        Info({ label: 'How to write the template', 'data-key': 'fl-doc-template-info' },
          Paragraph({}, 'In Word, write {field} where a value goes, such as Dear {title} {lastName}, or use Mailings › Insert Merge Field with a field’s name. {today}, or a merge field called Today, is the day the document is made.'),
          Paragraph({}, 'Dates are written as 3 Mar 2026; to write one another way, give its merge field a date format, such as MERGEFIELD Today \\@ "d MMMM yyyy" for 3 March 2026.'))),
      h('div', { class: 'row', style: 'gap:8px' },
        h('b', { 'data-key': 'fl-doc-template' }, t.name), h('span', { class: 'muted' }, `${Math.max(1, Math.round(t.size / 1000))} KB`),
        Button({ size: 's', 'data-key': 'fl-doc-replace', onclick: () => document.getElementById(inputId)?.click() }, 'Replace…'),
        Button({ variant: 'link', size: 's', 'data-key': 'fl-doc-remove', onclick: () => changePage(context, (f, p) => setDocument(p, { template: null }), 'Template taken off: write its words here, or choose another') }, 'Remove')),
      h('input', { type: 'file', id: inputId, accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', hidden: true, 'aria-label': 'Word template', onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; attachTemplate(context, f); } })),
    used.length
      ? h('div', { class: 'stack', style: 'gap:2px', 'data-key': 'fl-doc-uses' },
        h('span', { class: 'muted' }, 'It fills in:'),
        h('ul', { style: 'margin:0;padding-left:18px' }, used.map((u) => h('li', {}, u.text, ' ', u.key ? h('span', { class: 'muted' }, `· ${label(u.key)}`) : h('span', { class: 'pill bad' }, 'not a field')))))
      : Paragraph({ class: 'notice warn', 'data-key': 'fl-doc-none' }, 'The template has no {field} or merge field in it, so every document will be the same. Put {field} where each value goes.'),
    unknown.merge.length || unknown.names.length ? Paragraph({ muted: true }, 'A name that isn’t a field is left in the document as it is. Add the field to the flow, or correct the name in the template and choose it again.') : null);
}

// What a screenshot step reads: each value is the text after its label, or the first text with its shape.
function scanCard(context, flow, page) {
  const reads = readsOf(page);
  const taken = new Set(reads.map((r) => r.key));
  const choices = fieldChoices(flow).filter(([k]) => !taken.has(k) && !flow.fields[k]?.manual);
  return h('div', { class: 'stack', style: 'gap:6px' },
    Paragraph({ muted: true }, 'On the Case tab the caseworker snips the system’s screen (Win+Shift+S) and pastes it, or selects a region of the tab. OCR on this computer reads it, and they check each value before it’s added.'),
    reads.length ? reads.map((r) => {
      const id = `fl-rd-${r.key}`;
      const name = r.key === 'ref' ? REF_LABEL : flow.fields[r.key]?.label || r.key;
      return h('div', { class: 'stack', style: 'gap:4px;border-top:1px solid var(--border);padding-top:6px' },
        h('div', { class: 'row between' }, h('b', {}, name),
          Button({ icon: 'trash', variant: 'link-warning', size: 's', 'data-key': `${id}-rm`, onclick: () => changePage(context, (f, p) => removeRead(p, r.key), `${name} removed`) }, 'Remove')),
        h('div', { class: 'row', style: 'flex-wrap:nowrap' },
          h('label', { class: 'field', style: 'flex:1' }, 'Text before it',
            h('input', { type: 'text', 'data-key': `${id}-anchor`, value: r.anchor || '', placeholder: r.key === 'ref' ? 'e.g. Case ref:' : `e.g. ${name}:`, onchange: (e) => changePage(context, (f, p) => setRead(p, r.key, { anchor: e.target.value })) })),
          h('label', { class: 'field', style: 'flex:1' }, 'Its shape (optional)',
            h('input', { type: 'text', 'data-key': `${id}-pattern`, value: r.pattern || '', placeholder: r.key === 'ref' ? 'e.g. CM-\\d{6}' : 'a regular expression', spellcheck: 'false', onchange: (e) => changePage(context, (f, p) => setRead(p, r.key, { pattern: e.target.value })) }))));
    }) : Paragraph({ muted: true }, 'It reads nothing yet.'),
    choices.length ? h('div', { class: 'row' },
      h('label', { class: 'sr', for: 'fl-rd-add' }, 'Add a value to read'),
      h('select', {
        id: 'fl-rd-add', 'data-key': 'fl-rd-add', class: 'sm', style: 'width:auto',
        onchange: (e) => { const k = e.target.value; if (k) changePage(context, (f, p) => addRead(p, k), 'Added'); },
      }, h('option', { value: '' }, '+ Add a value to read…'), choices.map(([k, lbl]) => h('option', { value: k }, lbl)))) : null,
    Paragraph({ muted: true }, 'With neither, the value is found next to its field’s name. With only a shape, such as CM-\\d{6} for a case number, the first text anywhere with that shape is used; put the part you want in brackets to take only that.'));
}

// ------------------------------------------------------------------ the caseworker's steps

const VAR_HINT = (flow) => linkVars(flow).map((k) => `{${k}}`).join(' ');

/** What the caseworker does on this page and the links that take them on: shown on the Case tab at this step. */
/**
 * A page to visit can be where the caseworker chooses the case, such as a work queue: the page they open
 * next, whose address has {ref} in it, gives the case reference, so nobody types it.
 */
function chooseEditor(context, flow, page) {
  const next = choosesFrom(flow, page);
  const options = flow.pages.filter((p) => p.id !== page.id && !OFF_PAGE.includes(p.role) && !p.parent);
  return h('div', { class: 'card stack', style: 'gap:6px' },
    h('label', { class: 'row', style: 'gap:6px' },
      h('input', {
        type: 'checkbox', 'data-key': 'fl-choose', checked: !!page.choose,
        onchange: (e) => changePage(context, (f, p) => {
          if (!e.target.checked) { setChoose(p, null); return; }
          // The page after this one in the order is the likely one: the case page.
          const order = journeyOf(f);
          const after = order[order.findIndex((x) => x.id === p.id) + 1];
          setChoose(p, (after && !OFF_PAGE.includes(after.role) ? after : options[0])?.id || null);
        }, e.target.checked ? 'This page is where the caseworker chooses the case' : 'Saved'),
      }),
      'This page is where the caseworker chooses the case'),
    page.choose ? h('label', { class: 'field' }, 'Which page’s address holds the case reference?',
      h('span', { class: 'hint' }, 'When the caseworker opens that page, Power Loader takes the reference from its address. The address needs {ref} in it, such as …/case-{ref}.html.'),
      h('select', { 'data-key': 'fl-choose-next', onchange: (e) => changePage(context, (f, p) => setChoose(p, e.target.value), 'Saved') },
        options.map((p) => h('option', { value: p.id, selected: next?.id === p.id }, `${p.name}${pageAddress(p) ? ` (${pageAddress(p).replace(/^https?:\/\//, '')})` : ''}`)))) : null);
}

const WHEN_WORDS = { missing: 'the case has no …', present: 'the case has …', equals: 'the case’s … is …' };

/**
 * This step is needed: always, or only when the case has no (or has a) value of a field or the case reference,
 * or only when a field with options has one of them; with more than one condition, all of them (at most 10).
 */
function whenEditor(context, flow, page) {
  const list = conditionsOf(page.step?.when);
  const choices = fieldChoices(flow);
  const optioned = choices.filter(([k]) => flow.fields[k]?.options?.length);
  const firstField = choices.find(([k]) => k !== 'ref')?.[0] || 'ref';
  // Once the editor is drawn again: focus on what to do next.
  const focus = (key) => context.act.refresh().then(() => document.querySelector(`[data-key="${key}"]`)?.focus());
  const save = (next, said, by) => changePage(context, (f, p) => setStepWhen(p, next, { by }), said);
  const put = (i, w) => save(list.map((x, j) => (j === i ? w : x)), 'Saved: Next passes over it when it isn’t needed');
  // A condition on a value: the field kept if it has options, else the first that does; its first option.
  const equalsOn = (field) => {
    const key = flow.fields[field]?.options?.length ? field : optioned[0]?.[0];
    return key ? { field: key, is: 'equals', value: flow.fields[key].options[0] } : null;
  };
  const setIs = (i, is) => {
    if (is !== 'equals') { put(i, { field: list[i].field, is }); return; }
    const w = equalsOn(list[i].field);
    if (w) put(i, w);
    else { announce('None of this flow’s values has options to choose from: give one options first, in Values.', { error: true }); context.act.refresh(); }
  };
  const row = (w, i) => {
    const id = `fl-when-${page.id}-${i}`;
    const n = list.length > 1 ? ` ${i + 1}` : '';
    // A comparison or an "either … or" (from a file, or a procedure's decision): shown in words, to remove.
    if (isCompare(w) || isAny(w)) {
      return h('div', { class: 'row when-row when-cond', role: 'group', 'aria-label': `Condition${n}`, 'data-key': `fl-when-row-${i}` },
        i ? h('span', {}, 'and') : null,
        h('span', { 'data-key': `fl-when-text-${i}` }, conditionText(w, flow.fields, (k) => flow.fields[k]?.label || k)),
        Button({ variant: 'link-warning', size: 's', 'data-key': `fl-when-rm-${i}`, onclick: () => save(list.filter((_, j) => j !== i), `Condition${n} removed`).then(() => focus('fl-when-is')) }, `Remove condition${n}`));
    }
    const fields = w.is === 'equals' ? optioned : choices;
    const options = w.is === 'equals' ? flow.fields[w.field]?.options || [] : [];
    return h('div', { class: 'row when-row when-cond', role: 'group', 'aria-label': `Condition${n}`, 'data-key': `fl-when-row-${i}` },
      i ? h('span', {}, 'and') : null,
      h('label', { class: 'sr', for: `${id}-is` }, `Condition${n}: what the case must have`),
      h('select', { id: `${id}-is`, 'data-key': `fl-when-is-${i}`, class: 'sm', style: 'width:auto', onchange: (e) => setIs(i, e.target.value) },
        WHEN_IS.map((is) => h('option', { value: is, selected: w.is === is }, WHEN_WORDS[is]))),
      h('label', { class: 'sr', for: `${id}-field` }, `Condition${n}: which value`),
      h('select', { id: `${id}-field`, 'data-key': `fl-when-field-${i}`, class: 'sm', style: 'width:auto', onchange: (e) => put(i, w.is === 'equals' ? equalsOn(e.target.value) : { field: e.target.value, is: w.is }) },
        fields.some(([k]) => k === w.field) ? null : h('option', { value: w.field, selected: true }, `${w.field} (not a value of this flow)`),
        fields.map(([k, lbl]) => h('option', { value: k, selected: w.field === k }, lbl))),
      w.is === 'equals' ? [
        h('span', {}, 'is'),
        h('label', { class: 'sr', for: `${id}-value` }, `Condition${n}: which option`),
        h('select', { id: `${id}-value`, 'data-key': `fl-when-value-${i}`, class: 'sm', style: 'width:auto', onchange: (e) => put(i, { ...w, value: e.target.value }) },
          options.includes(w.value) ? null : h('option', { value: w.value, selected: true }, `${w.value} (not one of its options)`),
          options.map((o) => h('option', { value: o, selected: w.value === o }, o))),
      ] : null,
      list.length > 1 ? Button({
        variant: 'link-warning', size: 's', 'data-key': `fl-when-rm-${i}`,
        onclick: () => save(list.filter((_, j) => j !== i), `Condition${n} removed`).then(() => focus('fl-when-add')),
      }, `Remove condition${n}`) : null);
  };
  return h('div', { class: 'stack when', style: 'gap:6px', 'data-key': 'fl-when', role: 'group', 'aria-label': 'When the step is needed' },
    h('div', { class: 'row when-row' },
      h('label', { for: `fl-when-is-${page.id}` }, 'This step is needed'),
      h('select', {
        id: `fl-when-is-${page.id}`, 'data-key': 'fl-when-is', class: 'sm', style: 'width:auto',
        onchange: (e) => (e.target.value === 'always'
          ? save(null, 'The step is always needed')
          : save({ field: firstField, is: 'missing' }, 'Saved: say when it is needed').then(() => focus('fl-when-is-0'))),
      },
      h('option', { value: 'always', selected: !list.length }, 'always'),
      h('option', { value: 'when', selected: !!list.length }, list.length > 1 ? 'only when all of these hold' : 'only when')),
      // A condition the assistant proposed: the person's to check. Any change here makes it theirs.
      list.length && page.step?.whenBy === 'ai' ? [
        h('span', { class: 'pill warn', 'data-key': 'fl-when-by-ai' }, 'Proposed by the AI · check this'),
        Button({ variant: 'link', size: 's', 'data-key': 'fl-when-keep', onclick: () => save(page.step.when, 'Kept: the condition is yours now', 'person').then(() => focus('fl-when-is')) }, 'Keep it'),
      ] : null),
    list.map(row),
    list.length && list.length < MAX_CONDITIONS ? Button({ icon: 'plus', variant: 'link', size: 's', class: 'when-add', 'data-key': 'fl-when-add', style: 'align-self:flex-start',
      onclick: () => save([...list, { field: firstField, is: 'missing' }], `Condition ${list.length + 1} added: all of them must hold`).then(() => focus(`fl-when-is-${list.length}`)),
    }, 'Add a condition') : null,
    list.length >= MAX_CONDITIONS ? Paragraph({ muted: true }, `A step can have at most ${MAX_CONDITIONS} conditions.`) : null);
}

// Stop here for now (docs/plans/graph-procedures.md): a flow made from a procedure goes no further than this page
// yet; a case that reaches it carries on with the procedure, and the assistant grounds nothing past it.
function stopRow(context, flow, page) {
  if (!flow.procedure) return null;
  const stops = cutsOf(flow).has(page.id);
  const today = new Date().toISOString().slice(0, 10);
  return h('div', { class: `stack${stops ? ' notice warn' : ''}`, style: 'gap:4px', 'data-key': 'fl-cut' },
    stops ? Paragraph({}, 'The flow stops here for now: a case that reaches this step carries on with the procedure, and nothing after it is grounded.') : null,
    Button({
      variant: 'link', size: 's', 'data-key': stops ? 'fl-cut-remove' : 'fl-cut-add', style: 'align-self:flex-start',
      onclick: () => changePage(context, (f, p) => setCut(f, p.id, !stops, today), stops ? 'The stop is removed' : 'The flow stops here for now'),
    }, stops ? 'Remove the stop' : 'Stop here for now'));
}

function stepEditor(context, flow, page) {
  const st = page.step || { text: '', links: [] };
  const others = journeyOf(flow).filter((p) => p.id !== page.id);
  const fieldOpts = [['ref', 'Case reference'], ...Object.entries(flow.fields).map(([k, f]) => [k, f.label])];
  const known = knownValues(context, flow.id, null);
  const labels = Object.fromEntries(Object.entries(flow.fields).map(([k, f]) => [k, f.label]));
  const linkRow = (l, i) => {
    const id = `fl-ln-${l.id}`;
    const url = linkUrl(flow, l);
    return h('div', { class: 'stack', style: 'gap:4px;border-top:1px solid var(--border);padding-top:6px' },
      h('div', { class: 'row', style: 'flex-wrap:nowrap' },
        h('label', { class: 'field', style: 'flex:1' }, 'Words on the button',
          h('input', { type: 'text', 'data-key': `${id}-label`, value: l.label, placeholder: l.to ? `Open ${pageOf(flow, l.to)?.name || 'the page'}` : 'e.g. Search for the tenant', onchange: (e) => changePage(context, (f, p) => setLink(p, l.id, { label: e.target.value })) })),
        h('label', { class: 'field', style: 'flex:1' }, 'Opens',
          h('select', {
            'data-key': `${id}-to`,
            onchange: (e) => changePage(context, (f, p) => { const to = e.target.value; setLink(p, l.id, { to, ...(to && !l.url ? { url: pageAddress(pageOf(f, to)) } : {}) }); }),
          }, h('option', { value: '', selected: !l.to }, 'Another address'), others.map((p) => h('option', { value: p.id, selected: l.to === p.id }, `${p.name} (${ROLES[p.role].toLowerCase()})`))))),
      h('label', { class: 'field' }, 'Address',
        h('span', { class: 'hint' }, l.to && !l.url ? 'The page’s own address. Type one to put a value from the case in it.' : 'Put a value from the case in it with {name}, such as ?q={lastName}.'),
        h('input', { type: 'text', 'data-key': `${id}-url`, value: l.url || '', placeholder: url || 'https://…', onchange: (e) => changePage(context, (f, p) => setLink(p, l.id, { url: e.target.value.trim() })) })),
      h('div', { class: 'row', style: 'gap:10px' },
        h('label', { class: 'sr', for: `${id}-ins` }, 'Put a value in the address'),
        h('select', {
          id: `${id}-ins`, 'data-key': `${id}-ins`, class: 'sm', style: 'width:auto',
          onchange: (e) => { const k = e.target.value; if (!k) return; changePage(context, (f, p) => setLink(p, l.id, { url: `${linkUrl(f, l) || ''}{${k}}` }), `Added {${k}} to the address`); },
        }, h('option', { value: '' }, 'Put a value in it…'), fieldOpts.map(([k, lbl]) => h('option', { value: k }, `${lbl} {${k}}`))),
        filterMenu(flow, `${id}-filter`, l.url || '', (url) => changePage(context, (f, p) => setLink(p, l.id, { url }), 'Address changed'), () => startNewPattern(context, flow)),
        Button({ variant: 'link-warning', size: 's', 'data-key': `${id}-rm`, onclick: () => changePage(context, (f, p) => removeLink(p, l.id), 'Link removed') }, `Remove link ${i + 1}`)),
      linkPreview(context, flow, { key: id, tpl: url, known, labels, onUse: (u) => changePage(context, (f, p) => setLink(p, l.id, { url: u }), 'Address changed') }));
  };
  const said = [st.text?.trim() ? 'Written' : 'Not written', (st.links || []).length ? plural(st.links.length, 'link') : ''].filter(Boolean).join(' · ');
  return fold({ key: `${page.id}:step`, dataKey: 'fl-fold-step', title: 'What the caseworker does here', open: page.role === 'guide' || isBackPage(page) || isWaitPage(page), status: Tag({ colour: st.text?.trim() ? 'green' : 'yellow' }, said) },
    h('span', { class: 'muted' }, 'Shown on the Case tab when they reach this step, with the links. Write it so they don’t need the written guidance again.'),
    h('label', { class: 'sr', for: `fl-step-${page.id}` }, `Instructions for ${page.name}`),
    whenEditor(context, flow, page),
    draftInput(`fl-step-${page.id}`, { id: `fl-step-${page.id}`, rows: 4, value: st.text || '', placeholder: page.role === 'guide' ? 'e.g. Pick the oldest case marked “New”, note its case number, and open the client.' : page.role === 'email' ? 'e.g. Attach the signed form before you send it.' : page.role === 'document' ? 'e.g. Print it on headed paper, sign it and post it.' : page.role === 'scan' ? 'e.g. Open the case in CaseWorks, then snip the header with the case reference.' : page.role === 'input' ? 'e.g. Check the address matches the referral, then clip the page.' : 'e.g. Fill the form, check every box, then submit it.', onchange: (e) => changePage(context, (f, p) => setStepText(p, e.target.value), 'Instructions saved') }, 'textarea'),
    pageSources(flow, page).length ? h('div', { class: 'stack', style: 'gap:4px', 'data-key': 'fl-sources' },
      h('span', { class: 'muted' }, 'Where its procedure steps are written. The Case tab offers it too.'),
      sourceLinks(context, pageSources(flow, page), 'fl-sources-open')) : null,
    stopRow(context, flow, page),
    h('h4', {}, 'Links to the next step'),
    (st.links || []).length ? (st.links || []).map(linkRow) : Paragraph({ muted: true }, 'No links yet. A link can open another page of the flow, or any address with values from the case in it.'),
    Button({ icon: 'plus', variant: 'link', size: 's', 'data-key': 'fl-ln-add', style: 'align-self:flex-start', onclick: () => changePage(context, (f, p) => { const next = journeyOf(f)[journeyOf(f).findIndex((x) => x.id === p.id) + 1]; addLink(p, next ? { to: next.id, url: '' } : {}); }, 'Link added') }, 'Add a link'),
    h('div', { class: 'row', style: 'flex-wrap:nowrap' }, Paragraph({ muted: true, as: 'span' }, `Names an address can use: ${VAR_HINT(flow)}. {ref} is the case reference.`), (st.links || []).length ? filterInfo() : null));
}

// ------------------------------------------------------------------ auto-clip

const DELAY_LABELS = { 0: 'As soon as it loads', 500: 'Half a second after it loads', 1000: '1 second after it loads', 2000: '2 seconds after it loads', 5000: '5 seconds after it loads' };

/** With auto-clip on, how long to wait on this page: for a page that fetches its data after it loads. */
// ------------------------------------------------------------------ closed parts of the page (reveal rules)

/**
 * A value in a closed part of the page (an accordion, a tab not chosen): the author opens it by hand, and the
 * class names that changed are offered as the template's reveal rule. Nobody types a selector. Power Loader
 * only ever adds or removes those class names, opens a <details> or removes hidden; it never clicks.
 */
function revealCard(context, flow, page, here) {
  const { ui, act } = context;
  const rules = page.draft?.profile.reveal || [];
  const picks = picksOf(page.draft).filter((p) => p.key && p.selector);
  const r = flowUi.reveal?.pageId === page.id ? flowUi.reveal : null;
  const ruleWords = (x) => [
    x.addClass?.length ? `add ${x.addClass.join(', ')}` : '', x.removeClass?.length ? `remove ${x.removeClass.join(', ')}` : '',
    x.open ? 'open it' : '', x.unhide ? 'show it' : ''].filter(Boolean).join(' and ');
  const start = async () => {
    const key = (flowUi.reveal?.pageId === page.id && flowUi.reveal.key) || picks[0]?.key;
    const pick = picks.find((p) => p.key === key);
    if (!pick) return;
    try {
      const got = await ask(ui.page.id, { type: 'powerloader:revealBefore', schema: page.draft.profile?.schema, spec: pick.selector });
      if (!got?.found) { announce('That value isn’t on this page'); return; }
      flowUi.reveal = { pageId: page.id, key, step: 'opening' };
      announce('Open that part of the page yourself, then press I’ve opened it');
    } catch (e) { announce(describeError(e)); }
    act.render();
  };
  const after = async () => {
    try {
      const got = await ask(ui.page.id, { type: 'powerloader:revealAfter' });
      flowUi.reveal = { ...r, step: 'offer', offer: got };
    } catch (e) { announce(describeError(e)); flowUi.reveal = null; }
    act.render();
  };
  const use = () => changePage(context, (f, p) => {
    const all = [...(p.draft.profile.reveal || []), ...(r.offer.rules || [])];
    // The same element twice: its class names together, once.
    const merged = [];
    for (const x of all) {
      const same = merged.find((m) => m.selector === x.selector);
      if (!same) { merged.push(structuredClone(x)); continue; }
      for (const k of ['addClass', 'removeClass']) if (x[k]) same[k] = [...new Set([...(same[k] || []), ...x[k]])];
      if (x.open) same.open = true;
      if (x.unhide) same.unhide = true;
    }
    p.draft.profile.reveal = merged.slice(0, 20);
  }, 'Power Loader will open that part when it needs to show the value').then(() => { flowUi.reveal = null; act.render(); });
  return fold({ key: `${page.id}:reveal`, dataKey: 'fl-reveal', title: 'Values in a closed part of the page', open: !!r, status: rules.length ? Tag({}, plural(rules.length, 'rule')) : null },
    rules.length ? h('ul', { class: 'plain stack', style: 'gap:4px' }, rules.map((x, i) => h('li', { class: 'row between', style: 'flex-wrap:nowrap' },
      h('span', { style: 'min-width:0;overflow-wrap:anywhere' }, `To show a value, ${ruleWords(x)} on `, h('code', {}, x.selector)),
      Button({ icon: 'trash', variant: 'link', size: 's', 'data-key': `fl-reveal-rm-${i}`, onclick: () => changePage(context, (f, p) => { p.draft.profile.reveal = (p.draft.profile.reveal || []).filter((_, j) => j !== i); if (!p.draft.profile.reveal.length) delete p.draft.profile.reveal; }, 'Rule removed') }, 'Remove')))) : null,
    !here ? Paragraph({ muted: true }, 'Open this page in the tab to add one.')
      : !r || r.step === 'pick' ? h('div', { class: 'stack', style: 'gap:4px' },
        Paragraph({}, 'Is a value in an accordion or a tab that is closed when the page opens? Choose it, then open that part of the page yourself.'),
        h('div', { class: 'stack', style: 'gap:6px;align-items:flex-start' },
          h('label', { class: 'sr', for: 'fl-reveal-key' }, 'Value'),
          h('select', { id: 'fl-reveal-key', 'data-key': 'fl-reveal-key', class: 'sm', disabled: !picks.length, onchange: (e) => { flowUi.reveal = { pageId: page.id, key: e.target.value, step: 'pick' }; } },
            picks.map((p) => h('option', { value: p.key, selected: r?.key === p.key }, flow.fields[p.key]?.label || p.key))),
          Button({ size: 's', 'data-key': 'fl-reveal-start', disabled: !picks.length, onclick: start }, 'It’s in a closed part')))
        : r.step === 'opening' ? h('div', { class: 'notice magic stack', style: 'gap:6px', role: 'status' },
          Paragraph({}, h('b', {}, `Open the part of the page ${flow.fields[r.key]?.label || r.key} is in, manually. `), 'Power Loader watches only which class names change.'),
          h('div', { class: 'row' },
            Button({ variant: 'primary', size: 's', 'data-key': 'fl-reveal-done', onclick: after }, 'I’ve opened it'),
            Button({ variant: 'link', size: 's', 'data-key': 'fl-reveal-cancel', onclick: () => { flowUi.reveal = null; act.render(); } }, 'Cancel')))
          : r.offer?.rules?.length ? h('div', { class: 'notice stack', style: 'gap:6px', 'data-key': 'fl-reveal-offer' },
            r.offer.rules.map((x) => Paragraph({}, `To show this, Power Loader will ${ruleWords(x)} on `, r.offer.name ? h('i', {}, r.offer.name) : h('code', {}, x.selector), '.')),
            r.offer.shown ? null : Paragraph({ muted: true }, 'The value still has no size on the page: check that part is open.'),
            h('div', { class: 'row' },
              Button({ variant: 'primary', size: 's', 'data-key': 'fl-reveal-use', onclick: use }, 'Use this'),
              Button({ variant: 'link', size: 's', 'data-key': 'fl-reveal-drop', onclick: () => { flowUi.reveal = null; act.render(); } }, 'Don’t use it')))
            : h('div', { class: 'notice warn stack', style: 'gap:6px', 'data-key': 'fl-reveal-none' },
              Paragraph({}, 'No class name changed, so Power Loader can’t open this part by itself. The caseworker will be told to open it.'),
              Button({ variant: 'link', size: 's', style: 'align-self:flex-start', onclick: () => { flowUi.reveal = null; act.render(); } }, 'OK')));
}

function clipDelayCard(context, page) {
  return fold({ key: `${page.id}:delay`, dataKey: 'fl-fold-delay', title: 'Auto-clip', status: Tag({}, DELAY_LABELS[page.autoClipDelay || 0]) },
    h('label', { class: 'field' }, 'With auto-clip on, clip this page',
      h('span', { class: 'hint' }, 'Wait a little if the page fills in its values after it loads (from the system’s own requests), so the clip doesn’t miss them. Auto-clip is in the caseworker’s Settings.'),
      h('select', { 'data-key': 'fl-clip-delay', onchange: (e) => changePage(context, (f, p) => setAutoClipDelay(p, Number(e.target.value)), 'Saved') },
        CLIP_DELAYS.map((ms) => h('option', { value: String(ms), selected: (page.autoClipDelay || 0) === ms }, DELAY_LABELS[ms])))));
}

// ------------------------------------------------------------------ notes on the page

async function chooseNoteTarget(context, noteId) {
  const { ui } = context;
  await stopFlowPicking();
  announce('Click where the note goes on the page. Esc cancels.');
  const got = await pickNoteTarget(ui.page.id).catch(() => null);
  if (got?.selector) await changePage(context, (f, p) => setNote(p, noteId, { selector: got.selector }), `The note goes by ${got.label || 'that element'}`);
  else context.act.refresh();
}

/** Notes the flow draws on this page for the caseworker: where, how, its look and what it says. */
function notesEditor(context, flow, page) {
  const { ui } = context;
  const here = onPage(page, ui.page?.url) && ui.info?.access;
  const list = notesOf(page);
  const result = here && noteState.mode === 'preview' ? noteState.result : null;
  const fieldOpts = [['ref', 'Case reference'], ...Object.entries(flow.fields).map(([k, f]) => [k, f.label])];
  const row = (n, i) => {
    const id = `fl-nt-${n.id}`;
    const found = result ? (result.shown.includes(n.id) ? ['ok', '✓ Shown on this page'] : ['warn', 'Not found on this page']) : null;
    return h('div', { class: 'stack', style: 'gap:4px;border-top:1px solid var(--border);padding-top:6px' },
      h('div', { class: 'row between' }, h('b', {}, `Note ${i + 1}`), found ? h('span', { class: `pill ${found[0]}` }, found[1]) : null),
      h('label', { class: 'field' }, 'Where it goes',
        h('span', { class: 'hint' }, 'Next to what this finds: a CSS selector or label(…), as in a page’s template. Inside a table cell or list item; after anything else.'),
        h('div', { class: 'row', style: 'flex-wrap:nowrap' },
          h('input', { type: 'text', 'data-key': `${id}-sel`, value: n.selector, spellcheck: 'false', placeholder: 'e.g. #person label(Rent arrears)', onchange: (e) => changePage(context, (f, p) => setNote(p, n.id, { selector: e.target.value })) }),
          Button({ size: 's', 'data-key': `${id}-pick`, disabled: !here, title: here ? undefined : 'Open this page in the tab first', onclick: () => chooseNoteTarget(context, n.id) }, 'Choose on the page'))),
      h('div', { class: 'row', style: 'flex-wrap:nowrap' },
        h('label', { class: 'field', style: 'flex:1' }, 'How it shows',
          h('select', { 'data-key': `${id}-type`, onchange: (e) => changePage(context, (f, p) => setNote(p, n.id, { type: e.target.value })) },
            Object.entries(ANNOTATION_TYPES).map(([k, lbl]) => h('option', { value: k, selected: n.type === k }, lbl)))),
        h('label', { class: 'field', style: 'flex:1' }, 'Look',
          h('select', { 'data-key': `${id}-preset`, onchange: (e) => changePage(context, (f, p) => setNote(p, n.id, { style: e.target.value })) },
            Object.entries(STYLE_PRESETS).map(([css, lbl]) => h('option', { value: css, selected: (n.style || '') === css }, lbl)),
            Object.prototype.hasOwnProperty.call(STYLE_PRESETS, n.style || '') ? null : h('option', { value: n.style, selected: true }, 'Your own style')))),
      h('label', { class: 'field' }, 'Style (CSS)',
        h('span', { class: 'hint' }, 'How the note looks, such as color:#d4351c; font-weight:bold. Colours, fonts, borders and spacing only.'),
        h('input', { type: 'text', 'data-key': `${id}-style`, value: n.style || '', spellcheck: 'false', onchange: (e) => changePage(context, (f, p) => setNote(p, n.id, { style: e.target.value })) })),
      h('label', { class: 'field' }, 'What it says',
        h('span', { class: 'hint' }, 'Text with <b>, <i>, <p>, <ul>/<li>, <br> and links (<a href="https://…">). {name} puts in a value from the case, as text.'),
        draftInput(`${id}-html`, { rows: 4, value: n.html || '', spellcheck: 'true', placeholder: 'e.g. <b>Check the arrears:</b> the referral says {arrears}.', onchange: (e) => changePage(context, (f, p) => setNote(p, n.id, { html: e.target.value }), 'Note saved') }, 'textarea')),
      h('div', { class: 'row', style: 'gap:10px' },
        h('label', { class: 'sr', for: `${id}-ins` }, 'Put a value in the note'),
        h('select', {
          id: `${id}-ins`, 'data-key': `${id}-ins`, class: 'sm', style: 'width:auto',
          onchange: (e) => {
            const k = e.target.value;
            if (!k) return;
            const typed = document.querySelector(`[data-key="${id}-html"]`)?.value ?? n.html ?? '';
            clearDraft(`${id}-html`);
            changePage(context, (f, p) => setNote(p, n.id, { html: `${typed}{${k}}` }), `Added {${k}} to the note`);
          },
        }, h('option', { value: '' }, 'Put a value in it…'), fieldOpts.map(([k, lbl]) => h('option', { value: k }, `${lbl} {${k}}`))),
        Button({ variant: 'link-warning', size: 's', 'data-key': `${id}-rm`, onclick: () => changePage(context, (f, p) => removeNote(p, n.id), 'Note removed') }, `Remove note ${i + 1}`)));
  };
  return fold({ key: `${page.id}:notes`, dataKey: 'fl-fold-notes', title: 'Notes on the page', status: Tag({}, list.length ? String(list.length) : 'None') },
    h('span', { class: 'muted' }, 'Shown on this page while a case from the flow is open, filled in from the case: what to check here, a warning, a value to compare. Each note says it’s from Power Loader.'),
    list.length ? list.map(row) : Paragraph({ muted: true }, 'No notes yet.'),
    Button({ icon: 'plus', variant: 'link', size: 's', 'data-key': 'fl-nt-add', style: 'align-self:flex-start', disabled: list.length >= 20, onclick: () => changePage(context, (f, p) => addNote(p), 'Note added') }, 'Add a note to the page'),
    list.length ? Paragraph({ muted: true }, here ? 'Previewed on this page, with the fields’ names in place of values.' : 'Open this page in the tab to see the notes on it.') : null);
}

/** Write the steps with the AI from the guidance and the pages: only steps with no instructions yet are filled. */
async function askSteps(context, flow) {
  if (!aiReady(context.data.settings)) { toAiSettings(context); return; }
  const pages = journeyOf(flow).map((p) => ({ id: p.id, role: ROLES[p.role], name: p.name, url: pageAddress(p) }));
  const ai = { ...context, lib: flowLib(flow, context.data.lib) };
  await runAi(ai, 'flowSteps', { guidance: flow.guidance, pages }, async (out) => {
    const n = await updateFlow(flow.id, (f) => applyStepsAnswer(f, out.steps));
    announce(`The AI wrote instructions for ${plural(n, 'step')}${n < out.steps.length ? '; your own instructions are kept' : ''}. Check each step and its links.`);
  });
}

// ------------------------------------------------------------------ timelines

function timelinesSection(context, flow, issues) {
  const list = flow.timelines || [];
  return h('div', { class: 'stack', style: 'gap:6px' },
    Paragraph({ muted: true }, 'Which dates the case’s timeline shows: periods as bars, single dates as pointers.'),
    list.map((t) => {
      const errors = issues.filter((i) => i.timelineId === t.id && i.level === 'error').length;
      return h('div', { class: 'fcard flow' },
        h('span', { class: 'nm' }, t.name),
        h('span', { class: 'meta' }, t.series.length ? t.series.map((x) => x.label).join(', ') : 'No series yet'),
        h('span', { class: 'acts' },
          h('span', { class: `pill ${errors ? 'bad' : t.series.length ? 'ok' : 'warn'}` }, errors ? plural(errors, 'problem') : t.series.length ? `✓ ${plural(t.series.length, 'series', 'series')}` : 'Empty'),
          Button({ icon: 'edit', size: 's', 'data-key': `fl-tl-${t.id}`, 'aria-label': `Edit ${t.name}`, onclick: () => { flowUi.timeline = t.id; flowUi.seriesTest = {}; context.act.render(); } }, 'Edit')));
    }),
    Button({ icon: 'plus', variant: 'link', size: 's', 'data-key': 'fl-tl-add', style: 'align-self:flex-start',
      onclick: async () => { const t = await change(context, (f) => addTimeline(f)); if (t) { flowUi.timeline = t.id; context.act.render(); } },
    }, 'Add a timeline'));
}

const DATE_PARTS = { rows: 'The rows', label: 'Each row’s name', start: 'Start date', end: 'End date', at: 'Date' };

// Pick a cell on the page: its row becomes the series' rows (if not set yet) and the cell the part within a row.
async function pickPart(context, flow, t, s, part) {
  const { ui } = context;
  const page = pageOf(flow, s.source.pageId);
  if (!pageOnTab(context, page)) { announce(`Go to ${page?.name || 'the page'} in this tab first`); return; }
  try {
    await startPicking(ui.page.id, [], {}, 'values');
    announce(`Click ${part === 'label' ? 'a row’s name' : part === 'rows' ? 'anything in one of the rows' : `a ${DATE_PARTS[part].toLowerCase()}`} on the page. Esc cancels.`);
    const got = await pickAnyElement(ui.page.id);
    if (!got) { announce('Picking cancelled'); return; }
    const split = splitRowSelector(got.selector);
    if (!split) { announce('That isn’t in a repeating row, such as a table row. Pick a cell in the table, or type the selectors.'); return; }
    const change2 = part === 'rows' ? { rows: split.rows } : { ...(s.source.rows ? {} : { rows: split.rows }), [part]: split.cell };
    await change(context, (f) => setSeries(f, t.id, s.id, { source: change2 }), part === 'rows' ? `Rows: ${split.rows}` : `${DATE_PARTS[part]}: ${split.cell}`);
  } catch (e) { announce(`Couldn’t pick: ${describeError(e)}`, { error: true }); } finally { await stopPicking(ui.page.id); context.act.refresh(); }
}

const pageOnTab = ({ ui }, page) => !!(page?.draft && ui.info?.access && pageMatches(page, ui.page?.url, E.matchUrl));

// Read the series on the page open now, as a clip would: how many rows, and the first few.
async function testSeries(context, s) {
  const { ui } = context;
  try {
    const snap = await captureTab(ui.page.id);
    const doc = parseSnapshot(snap.html, document);
    const schema = pageOf(currentFlow(context.data), s.source.pageId)?.draft?.profile?.schema || PROFILE_SCHEMA;
    const out = E.extract(doc, { schema, name: 'Test', match: '*', fields: { rows: seriesSpec(s, schema) } }, { baseUrl: ui.page.url });
    const rows = (out.data.rows || []).filter((r) => r && (r.start || r.at));
    flowUi.seriesTest[s.id] = { at: Date.now(), count: rows.length, rows: rows.slice(0, 4), undated: (out.data.rows || []).length - rows.length };
    announce(rows.length ? `Found ${plural(rows.length, 'dated row')} on this page` : 'No dated rows found on this page');
  } catch (e) { flowUi.seriesTest[s.id] = { error: describeError(e) }; }
  context.act.render();
}

function seriesCard(context, flow, t, s) {
  const id = `fl-s-${s.id}`;
  const set = (ch, done) => change(context, (f) => setSeries(f, t.id, s.id, ch), done);
  const src = s.source;
  const inputs = pagesOf(flow, 'input');
  const dateFields = Object.entries(flow.fields).filter(([, f]) => f.type === 'date');
  const page = src.type === 'page' ? pageOf(flow, src.pageId) : null;
  const onTab = pageOnTab(context, page);
  const test = flowUi.seriesTest[s.id];
  const part = (k) => h('div', { class: 'stack', style: 'gap:2px' },
    h('label', { for: `${id}-${k}` }, DATE_PARTS[k], k === 'end' ? h('span', { class: 'muted' }, ' (optional: empty means ongoing)') : k === 'label' ? h('span', { class: 'muted' }, ` (optional: else “${s.label}”)`) : null),
    h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('input', { type: 'text', id: `${id}-${k}`, 'data-key': `${id}-${k}`, value: src[k] || '', placeholder: k === 'rows' ? 'e.g. #history tbody tr' : 'e.g. td:nth-child(3)', onchange: (e) => set({ source: { [k]: e.target.value } }) }),
      Button({ size: 's', 'data-key': `${id}-${k}-pick`, disabled: !onTab, title: onTab ? undefined : `Go to ${page?.name || 'the page'} to pick`, onclick: () => pickPart(context, flow, t, s, k) }, 'Pick')));
  const fieldSel = (k) => h('label', { class: 'field' }, DATE_PARTS[k],
    h('select', { 'data-key': `${id}-${k}`, onchange: (e) => set({ source: { [k]: e.target.value } }) },
      h('option', { value: '', selected: !src[k] }, k === 'end' ? 'None: ongoing' : 'Choose a date field'),
      dateFields.map(([key, f]) => h('option', { value: key, selected: src[k] === key }, f.label))));
  return h('div', { class: 'card stack', style: `gap:6px;border-left:6px solid ${colourOf(s.colour)}` },
    h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('label', { class: 'field', style: 'flex:1' }, 'Name', h('input', { type: 'text', 'data-key': `${id}-name`, value: s.label, onchange: (e) => set({ label: e.target.value }) })),
      h('label', { class: 'field' }, 'Drawn as', h('select', { 'data-key': `${id}-kind`, onchange: (e) => set({ kind: e.target.value }) }, Object.entries(SERIES_KINDS).map(([k, l]) => h('option', { value: k, selected: s.kind === k }, l))))),
    h('div', { class: 'row', style: 'gap:10px' },
      h('label', { class: 'row', style: 'gap:4px;flex-wrap:nowrap' }, 'Colour',
        h('select', { 'data-key': `${id}-colour`, class: 'sm', style: 'width:auto', onchange: (e) => set({ colour: e.target.value }) },
          Object.keys(COLOURS).map((c) => h('option', { value: c, selected: s.colour === c }, c)), COLOURS[s.colour] ? null : h('option', { value: s.colour, selected: true }, s.colour)),
        h('input', { type: 'color', 'data-key': `${id}-hex`, 'aria-label': 'Your own colour', value: colourOf(s.colour), onchange: (e) => set({ colour: e.target.value }) })),
      s.kind === 'point' ? h('label', { class: 'row', style: 'gap:4px;flex-wrap:nowrap' }, 'Shape',
        h('select', { 'data-key': `${id}-shape`, class: 'sm', style: 'width:auto', onchange: (e) => set({ shape: e.target.value }) }, SHAPES.map((x) => h('option', { value: x, selected: s.shape === x }, x))))
        : h('label', { class: 'row', style: 'gap:4px;flex-wrap:nowrap' }, h('input', { type: 'checkbox', 'data-key': `${id}-gaps`, checked: s.gaps !== false, onchange: (e) => set({ gaps: e.target.checked }) }), 'Count it when finding gaps')),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Where the dates come from' },
      Button({ 'data-key': `${id}-src-page`, 'aria-pressed': String(src.type === 'page'), onclick: () => set({ type: 'page' }) }, 'Rows on a page'),
      Button({ 'data-key': `${id}-src-fields`, 'aria-pressed': String(src.type === 'fields'), onclick: () => set({ type: 'fields' }) }, 'The flow’s date fields')),
    src.type === 'page' ? [
      h('label', { class: 'field' }, 'Page to clip',
        h('select', { 'data-key': `${id}-page`, onchange: (e) => set({ source: { pageId: e.target.value } }) },
          h('option', { value: '', selected: !page }, 'Choose a page'), inputs.map((p) => h('option', { value: p.id, selected: p.id === src.pageId }, p.name)))),
      page ? Paragraph({ muted: true }, onTab ? 'Pick a cell in the table on the page: its row becomes the rows to read. Each row is one period or date.' : `Go to ${page.name} in this tab to pick on it, or type the selectors.`) : null,
      part('rows'), part('label'), s.kind === 'bar' ? [part('start'), part('end')] : part('at'),
      onTab && src.rows ? Button({ size: 's', 'data-key': `${id}-test`, style: 'align-self:flex-start', onclick: () => testSeries(context, s) }, 'Test on this page') : null,
      test ? (test.error ? Paragraph({ class: 'error-text' }, `Test failed: ${test.error}`) : h('div', { class: 'stack', style: 'gap:2px', role: 'status' },
        h('span', { class: `pill ${test.count ? 'ok' : 'bad'}` }, test.count ? `✓ ${plural(test.count, 'dated row')}` : '✕ No dated rows'),
        test.undated ? h('span', { class: 'muted' }, `${plural(test.undated, 'row')} without a date ${test.undated === 1 ? 'is' : 'are'} left out (headers, empty rows).`) : null,
        test.rows.map((r) => h('span', {}, `${r.label || s.label}: ${r.at || `${r.start} – ${r.end || 'ongoing'}`}`)),
        h('span', { class: 'muted' }, 'Shown here only: nothing from the page is kept in the flow.'))) : null,
    ] : (dateFields.length ? (s.kind === 'bar' ? [fieldSel('start'), fieldSel('end')] : fieldSel('at')) : Paragraph({ muted: true }, 'The flow has no date fields yet. Set a field’s type to Date under Fields.')),
    Button({ variant: 'link-warning', size: 's', 'data-key': `${id}-rm`, style: 'align-self:flex-start', onclick: () => change(context, (f) => removeSeries(f, t.id, s.id), 'Series removed') }, `Remove ${s.label}`));
}

function timelineEditor(context, flow, t, issues) {
  const { act } = context;
  const back = () => { flowUi.timeline = null; act.render(); };
  return [
    Button({ icon: 'back', 'aria-label': `Back to ${flow.name || 'the flow'}`, variant: 'link', size: 's', 'data-key': 'fl-tl-back', style: 'align-self:flex-start', onclick: back}, 'Back'),
    h('div', { class: 'card stack' },
      h('div', { class: 'ctx-head' }, h('span', { class: 'pill magic' }, 'Timeline'), h('strong', {}, t.name)),
      h('label', { class: 'field' }, 'Name', h('input', { type: 'text', 'data-key': 'fl-tl-name', value: t.name, onchange: (e) => change(context, (f) => { const x = timelineOf(f, t.id); if (x) x.name = e.target.value.trim().slice(0, 80) || x.name; }) })),
      Paragraph({ muted: true }, 'The case’s timeline offers this one by name. Each series is a lane: bars for periods with a start and an end, pointers for single dates.')),
    t.series.map((s) => seriesCard(context, flow, t, s)),
    h('div', { class: 'row' },
      Button({ icon: 'plus', size: 's', 'data-key': 'fl-s-add-bar', onclick: () => change(context, (f) => addSeries(f, t.id, { kind: 'bar' }), 'Series added') }, 'Add bars'),
      Button({ icon: 'plus', size: 's', 'data-key': 'fl-s-add-point', onclick: () => change(context, (f) => addSeries(f, t.id, { kind: 'point' }), 'Series added') }, 'Add pointers')),
    problemsList(context, flow, issues.filter((i) => i.timelineId === t.id), { title: 'This timeline’s checks', page: true }),
    h('div', { class: 'row' },
      Button({ icon: 'back', 'aria-label': 'Back to the flow', size: 's', 'data-key': 'fl-tl-done', onclick: back }, 'Back'),
      Button({
        variant: 'link-warning', size: 's', 'data-key': 'fl-tl-rm',
        onclick: async () => { if (!await confirmDialog({ title: `Delete ${t.name}?`, text: 'The case’s timeline won’t offer it any more.', confirm: 'Delete timeline', danger: true })) return; await change(context, (f) => removeTimeline(f, t.id), 'Timeline deleted'); back(); },
      }, 'Delete timeline')),
  ];
}

// ------------------------------------------------------------------ the tab

// What the overview works out from the whole flow (its checks, fields and routes), kept until the flow changes in a
// way they read. validateFlow takes about a second on a flow of hundreds of pages, and the flow is drawn again at
// each save: typing its name saves. None of them read the name's words (the checks read only whether it has one),
// the guidance or when it was saved, so typing in those uses what was already worked out, and the parts of the
// overview drawn from them (memo()) aren't drawn again. A new object each time the flow changes, else the same one.
const factsKept = new Map(); // flow id → { key, access, issues, rows, routes }
function factsOf(flow) {
  const { name, guidance, updated, ...rest } = flow;
  const key = JSON.stringify([rest, !!String(name || '').trim()]);
  let facts = factsKept.get(flow.id);
  if (facts?.key !== key) factsKept.set(flow.id, facts = { key });
  return facts;
}

/** The flow's checks (validateFlow), worked out again only when the flow or the site rules have changed. */
export function checksOf(flow, access, facts = factsOf(flow)) {
  const rules = JSON.stringify([access]);
  if (facts.access !== rules) Object.assign(facts, { access: rules, issues: validateFlow(flow, { access }) });
  return facts.issues;
}

export function renderFlows(context) {
  // A deleted flow's facts go with it.
  const ids = new Set((context.data.flows || []).map((f) => f.id));
  for (const id of factsKept.keys()) if (!ids.has(id)) factsKept.delete(id);
  const flow = currentFlow(context.data);
  if (!flow) return [addPageCard(context, null), listView(context)];
  const facts = factsOf(flow);
  const issues = checksOf(flow, context.data.access, facts);
  const page = currentPage(context.data);
  const tl = flowUi.timeline && timelineOf(flow, flowUi.timeline);
  // Where the assistant grounds the flow, its tab and the manual editor's are side by side (flowTabs()): the
  // conversation stays on its tab when one of its tools opens a page's editor.
  const manual = (tabs) => (tl && !page ? [timelineEditor(context, flow, tl, issues)] : builder(context, flow, issues, { back: !tabs, facts, page }));
  const visual = () => flowVisual(context, flow, issues, { openPage: async (id) => { showFlowTab(flow.id, 'manual'); await openAt(flow.id, id); context.act.render(); } });
  return flowTabs(context, flow, () => manual(true), backToList(context), visual) || manual(false);
}

// ------------------------------------------------------------------ Build: the page in view

// The same order and words as the overview's sections.
const ADD_ROLES = ['output', 'input', 'guide'];

/** The flow's page that is the page in view, if any (a page a fetch step fetches counts as its step's). */
export const flowPageHere = (flow, url) => (flow && url ? flow.pages.find((p) => onPage(p, url)) || null : null);

/**
 * Build, with no flow open: a page in view can only be added to a flow, so say so.
 * With a flow open: what goes in the rail's last row, Add a step. Where the new step goes, then what it is: the page
 * in this tab (when the tab is a web page the flow doesn't have), or a step that needs no page yet. The page in view
 * is never pushed at the person: the row says This tab, and the bar offers it.
 */
export function addPageCard(context, flow) {
  const { ui } = context;
  if (!flow) {
    if (!isWeb(ui.page?.url) || ui.info?.kind === 'fullpage') return null;
    return h('div', { class: 'notice magic', 'data-key': 'fl-add-here' },
      Paragraph({}, 'Open a flow, or start a new one, to add this page.'));
  }
  const offer = tabOffer(context, flow);
  const order = journeyOf(flow);
  const after = addAfterOf(flow);
  const roleButton = (role, key, run, label = ROLES[role]) => Button({ size: 's', 'data-key': key, onclick: run }, label);
  return h('div', { class: 'stack fl-add', 'data-key': offer === 'yes' ? 'fl-add-here' : 'fl-add-panel', style: 'gap:12px' },
    order.length ? h('label', { class: 'field' }, 'It goes',
      h('select', { 'data-key': 'fl-add-where', onchange: (e) => { flowUi.addAfter = e.target.value; context.act.render(); } },
        h('option', { value: 'start', selected: after === 'start' }, 'First, before every step'),
        order.map((p, i) => h('option', { value: p.id, selected: after === p.id }, `After step ${i + 1}: ${p.name}`)))) : null,
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', 'data-key': 'fl-add-sometimes', checked: !!flowUi.addSometimes, onchange: (e) => { flowUi.addSometimes = e.target.checked; } }),
      h('span', {}, 'Only for some cases', h('br'), h('span', { class: 'muted' }, 'You say which in the step.'))),
    // Building on a page the rules block is refused as clipping it would be, with the same words.
    offer === 'blocked' ? blockedCard(ui.info) : null,
    offer === 'yes' ? h('div', { class: 'stack', style: 'gap:6px' },
      h('h4', {}, 'The page in this tab, as'),
      h('div', { class: 'fl-add-kinds' }, ADD_ROLES.map((role) => Button({
        size: 's', 'data-key': `fl-add-here-${role}`, 'aria-label': `Add this tab as a ${ROLES[role].toLowerCase()}`,
        disabled: role === 'output' && !!ui.info?.blocked?.fill, title: role === 'output' && ui.info?.blocked?.fill ? BLOCKED_SITE : undefined,
        onclick: () => addPageHere(context, flow, role),
      }, ROLES[role])))) : null,
    h('div', { class: 'stack', style: 'gap:6px' },
      h('h4', { class: 'row', style: 'gap:6px' }, offer === 'yes' ? 'Or a step without this page' : 'What it is',
        Info({ label: 'About the kinds of step' }, 'A form, a page to clip or a page to visit is made on its real page: open it in the tab, or add the step now and go to its page later. The other kinds need no page.')),
      h('div', { class: 'fl-add-kinds' },
        offer === 'yes' ? null : ADD_ROLES.map((role) => roleButton(role, `fl-add-${role}`, () => addStepAt(context, flow, (f) => addPage(f, role)))),
        OTHER_ROLES.map((role) => roleButton(role, `fl-add-${role}`, () => addStepAt(context, flow, (f) => addPage(f, role)))),
        // Going back to an earlier step, to do the steps from there again (docs/plans/procedure-loops.md).
        roleButton('back', 'fl-add-back', () => addStepAt(context, flow, addBackPage), 'Go back to a step'),
        // Waiting some days, then checking again (docs/plans/worked-out-logic.md).
        roleButton('wait', 'fl-add-wait', () => addStepAt(context, flow, addWaitPage), 'Wait, then check again'))),
  );
}

const OTHER_ROLES = ['scan', 'email', 'document', 'external', 'fetch'];

// Whether the page in the tab can be added: 'yes', 'blocked' (the site rules refuse it), or null (not a web page, or
// already a step).
function tabOffer(context, flow) {
  const { ui } = context;
  if (!flow || !isWeb(ui.page?.url) || ui.info?.kind === 'fullpage' || flowPageHere(flow, ui.page.url)) return null;
  return ui.info?.blocked?.read ? 'blocked' : 'yes';
}

// Where a new step goes: as chosen (a step's id, or 'start'), else after the open step, else at the end.
function addAfterOf(flow) {
  const order = journeyOf(flow);
  const want = flowUi.addAfter || stepIdOf(pageOf(flow, flowUi.page));
  return want === 'start' || order.some((p) => p.id === want) ? want : order.at(-1)?.id || 'start';
}

// The Add a step row: open while a step is being added from a case, else as the person left it.
const addKey = (flow) => `${flow.id}:adding`;
const addOpen = (flow) => !!flowUi.addAfter || !!folds.get(addKey(flow));

// A new step made with make(f), placed where Add a step says, then opened.
async function addStepAt(context, flow, make) {
  const after = addAfterOf(flow);
  const made = await change(context, (f) => { const p = make(f); placeAfter(f, p.id, after); return p; }, 'Step added');
  if (made) await opened(context, flow, made);
}

// After a step is added: Add a step folds, and the new step opens, at its condition when it's only for some cases.
async function opened(context, flow, made) {
  const sometimes = flowUi.addSometimes;
  Object.assign(flowUi, { addAfter: null, addSometimes: false });
  folds.set(addKey(flow), false);
  if (sometimes) folds.set(`${made.id}:step`, true);
  await openAt(flow.id, made.id);
  await context.act.refresh();
  // Only needed sometimes: the step's condition is where to go next.
  if (sometimes) document.querySelector('[data-key="fl-when-is"]')?.focus();
}

// A new step placed after the one that was open (or at the end): its id in the caseworker's order.
function placeAfter(f, id, after) {
  const order = journeyOf(f).map((x) => x.id).filter((x) => x !== id);
  const at = after === 'start' ? 0 : after && order.includes(after) ? order.indexOf(after) + 1 : order.length;
  order.splice(at, 0, id);
  f.journey = order;
}

async function addPageHere(context, flow, role) {
  const { ui } = context;
  const values = role !== 'guide' && ui.info?.access ? await pageValues(ui.page.id).catch(() => []) : [];
  const after = addAfterOf(flow);
  const made = await change(context, (f) => {
    const p = addPage(f, role);
    bindPage(f, p.id, { url: ui.page.url, title: ui.page.title, values, known: knownValues(context, flow.id, p.id) });
    // The new step goes after the one that was open, or at the end.
    placeAfter(f, p.id, after);
    return p;
  }, `${ROLES[role]} added to ${flow.name || 'the flow'}`);
  if (made) await opened(context, flow, made);
}

/** Build, arriving on a page of the open flow: that page opens in its editor, as Casework opens its step. */
export async function arriveInBuild(context) {
  const { ui, data } = context;
  const flow = currentFlow(data);
  // Once for each address the tab arrives at, so going back to the overview on the same page stays there.
  if (!isWeb(ui.page?.url) || flowUi.arrivedAt === ui.page.url) return;
  flowUi.arrivedAt = ui.page.url;
  // A timeline being edited stays open: its dates are picked on the page.
  if (ui.tab !== 'flows' || !flow || flowUi.timeline) return;
  const here = flowPageHere(flow, ui.page.url);
  if (!here || here.id === flowUi.page) return;
  // A page a fetch step fetches is made from its step's page (its sample is fetched there): it stays open.
  if (pageOf(flow, flowUi.page)?.parent === here.id) return;
  await stopFlowPicking();
  await openAt(flow.id, here.id);
}

/**
 * Casework → Build, from a step of the open case: the case's flow opens at that step's page. A flow from the
 * library is never changed in place (D18): it is copied to this computer first (or the copy made before is
 * used), and the sidebar says so. The open case stays open; Build never clips into it.
 */
export async function fixInBuild(context, stepId, { after = null, sometimes = false, ground = false } = {}) {
  const { data, act } = context;
  const from = data.case?.library?.flow;
  if (!from) return null;
  let id = from.id;
  if (from.fromLibrary) {
    const mine = (data.flows || []).find((f) => f.copiedFrom?.path === from.fromLibrary.path);
    if (mine) { id = mine.id; announce(`Opened your copy of ${from.name || 'the flow'} on this computer.`); }
    else {
      try {
        const copy = copyLibraryFlow(data.lib, from.fromLibrary.path);
        await updateFlows((list) => { list.push(copy); });
        id = copy.id;
        announce(`${from.name || 'This flow'} is from your library, so a copy is made on this computer for you to change.`);
      } catch (e) { announce(describeError(e)); return null; }
    }
  } else if (!(data.flows || []).some((f) => f.id === id)) { announce('That flow is no longer on this computer'); return null; }
  const flow = await readFlow(id);
  Object.assign(flowUi, { addAfter: after, addSometimes: sometimes });
  // ✦ Ground this route with this case: the assistant's tab, with the case's answers at the procedure's decisions so
  // far (answer words only), on the flow's overview.
  if (ground && flow && data.case) {
    const decisions = [...decisionFieldsOf(flow)];
    const vars = caseVars(data.case, data.caseLib || data.lib);
    const answers = decisions.filter((k) => flow.fields[k]?.options?.includes(String(vars[k] ?? ''))).map((k) => ({ field: k, value: String(vars[k]) }));
    groundWith({ caseId: data.case.id, stepId, flowId: id, answers });
    await openAt(id, null);
    await act.setMode('build', { tab: 'flows' });
    return id;
  }
  await openAt(id, stepId && flow && pageOf(flow, stepId) ? stepId : null);
  await act.setMode('build', { tab: 'flows' });
  return id;
}
