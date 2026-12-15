// Shared logic for the extension pages and the background script: the library, page access and the
// one active case. Every case write goes through lib/storage.js.
/* global browser */
import { assertTool } from './tools.js';
import { flowKey, mutateStorage } from './storage.js';
import { indexLibrary, pageProfiles, fillProfileFor, confirmationFor } from './library.js';
import { addClip, caseVars, clipFromExtract, newCase } from './case.js';
import { logEvent } from './activity.js';
import { flowSet, isFlowCommit, libraryFlow, pageGrounded, routesOfFlow, startable, upgradeFlow } from './flows.js';
import { groundedRoutesToPages, markGrounded } from './procedures.js';
import { contentHash } from './hash.js';
import { Blocked, PAGE_ACTIONS, accessLayers, allowed, originVerdict } from './access.js';
import { getPolicy } from './policy.js';
import { PERSON_COLUMN, plainWords, safeCell } from './privacy-detect.js';
import { escapeRe } from './pii.js';
import { abortInPage, fetchInPage } from './fetch-steps.js';
import { addImported, removeImported, setSystemAddress } from './procedures.js';

export { getSettings, saveSettings } from './ai/settings.js';

// ------------------------------------------------------------------ library

// Indexing is pure, so each stored set is indexed once: by its commit and when it was synced, since Sync now
// fetches a held commit again (a procedure or note a previous copy held another way, say).
const indexed = new Map();
// How many indexes of a commit are cached (for the tests: only the latest is kept).
export const indexedCount = (commit) => [...indexed.keys()].filter((k) => k.startsWith(`${commit}@`)).length;
export function libraryAt(state, commit) {
  const set = state?.sets?.[commit];
  if (!set) return null;
  const key = `${commit}@${set.syncedAt || ''}`;
  if (!indexed.has(key)) {
    // Only the latest copy of a commit is kept.
    for (const k of indexed.keys()) if (k.startsWith(`${commit}@`)) indexed.delete(k);
    indexed.set(key, indexLibrary(set));
  }
  return indexed.get(key);
}

export async function getLibraryState() {
  return (await browser.storage.local.get('library')).library || null;
}

// The current library, or null before the first sync.
export async function getLibrary() {
  const state = await getLibraryState();
  return state ? libraryAt(state, state.current) : null;
}

// The library version a case started with. It keeps using it until it ends, or is updated explicitly.
export function caseLibrary(state, c) {
  const lib = c && libraryAt(state, c.library.commit);
  if (c && !lib) throw new Error('The library version this case started with is no longer on this computer');
  return lib;
}

export async function getStarred() {
  return (await browser.storage.local.get('starred')).starred || [];
}

// Stars are on flows: a library's flow by its path (flows/…), a flow on this computer by its id.
export async function toggleStar(flowKey) {
  return mutateStorage(({ starred = [] }) => {
    const next = starred.includes(flowKey) ? starred.filter((x) => x !== flowKey) : [...starred, flowKey];
    return { patch: { starred: next }, result: next.includes(flowKey) };
  }, ['starred']);
}

// Stars whose flow has gone: dropped when the list of flows is drawn.
export async function dropStars(keep) {
  return mutateStorage(({ starred = [] }) => {
    const next = starred.filter((k) => keep.includes(k));
    return { patch: next.length === starred.length ? null : { starred: next }, result: next };
  }, ['starred']);
}

// ------------------------------------------------------------------ page access

export function originPattern(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    // Firefox match patterns have no port: "http://localhost:8787/*" is stored but never matches.
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

export async function hasPageAccess(url) {
  const origin = originPattern(url);
  if (!origin) return false;
  return browser.permissions.contains({ origins: [origin] });
}

// ------------------------------------------------------------------ site rules (lib/access.js)

/**
 * The site rules now: policy, the open case's pinned library and the synced one, and the caseworker's own,
 * read live so a change in Settings applies at the next action. withHosts adds the open case's approved
 * hosts (or, with no case, the synced library's) as the last layer.
 */
export async function currentAccess({ withHosts = false } = {}) {
  const [{ settings, library, case: c, teardown }, policy] = await Promise.all([
    browser.storage.local.get(['settings', 'library', 'case', 'teardown']), getPolicy().catch(() => null)]);
  const currentLib = library ? libraryAt(library, library.current) : null;
  let caseLib = null;
  if (c && !teardown) { try { caseLib = caseLibrary(library, c); } catch { caseLib = null; } }
  const hostsFrom = c && !teardown ? caseLib : currentLib;
  return accessLayers({ policy, settings, caseLib, currentLib, hosts: withHosts && hostsFrom ? hostsFrom.approvedHosts : undefined });
}

/** Throw Blocked unless the rules allow every one of these actions at this address. */
export function checkAccess(layers, url, actions) {
  for (const a of [actions].flat()) {
    const v = allowed(layers, url, a);
    if (!v.ok) throw new Blocked(a, v.rule);
  }
}

// What each message to the in-page agent does to the page. Messages not listed need no check (they scroll,
// stop a picker or take Power Loader's own marks away). A new message type is checked as a read until listed.
// Outlining what a template reads is part of reading the page (D1 of docs/plans/flow-steps-ux.md at v1.1.0): the site
// rules' read covers it, not annotate, so it can't be turned off by blocking annotate. Listed only to say so.
export const MESSAGE_ACTIONS = {
  'powerloader:fill': ['fill'], 'powerloader:annotate': ['annotate'], 'powerloader:pickTarget': ['read', 'annotate'], 'powerloader:selectRegion': ['capture'],
  'powerloader:showValues': ['read'], 'powerloader:pointValue': ['read'], 'powerloader:gatherValues': ['read'],
  // A reveal rule only shows what is already being read (docs/plans/conflicts-and-fetch-views.md at v1.1.0): a read. A team
  // that would rather it counted as annotate changes these two (and showValues, which applies the rules) here.
  'powerloader:revealBefore': ['read'], 'powerloader:revealAfter': ['read'],
  // A fetch step's box on its trigger page shows, as text, what the page's own site sent: drawn where reading is allowed.
  'powerloader:fetchBox': ['read'],
};
const UNCHECKED = new Set(['ping', 'scroll', 'scrollTo', 'clearPII', 'focusPII', 'pickStop', 'overrideStop', 'cancelRegion', 'clearNotes', 'clearValues'].map((t) => `powerloader:${t}`));
export const messageActions = (type) => (UNCHECKED.has(type) ? [] : MESSAGE_ACTIONS[type] || ['read']);

// Make sure the in-page agent (lib/agent.js) is listening in the tab, injecting it if not. It is never
// injected into a page where the site rules block everything it does.
async function ensureAgent(tabId, url, layers) {
  try {
    if (await browser.tabs.sendMessage(tabId, { type: 'powerloader:ping' }, { frameId: 0 })) return;
  } catch {
    // no agent yet
  }
  const verdicts = PAGE_ACTIONS.map((a) => allowed(layers, url, a));
  if (verdicts.every((v) => !v.ok)) throw new Blocked('read', verdicts[0].rule);
  await browser.scripting.executeScript({ target: { tabId }, files: ['/lib/extract.js', '/lib/locators.js', '/lib/capture.js', '/lib/agent.js', '/lib/gather.js'] });
}

/**
 * Every message to the in-page agent goes through here, from the sidebar and the background. The tab's
 * address is checked against the site rules for what the message does, and sent with it: the agent refuses
 * when the page has moved on since (atUrl), so a redirect or pushState between the check and the act fails safe.
 */
export async function ask(tabId, msg, { layers = null } = {}) {
  const tab = await browser.tabs.get(tabId);
  const rules = layers || await currentAccess();
  const actions = messageActions(msg?.type);
  if (actions.length) checkAccess(rules, tab.url, actions);
  await ensureAgent(tabId, tab.url, rules);
  const frames = FRAME_READS.has(msg?.type) ? await readableFrames(tabId, tab.url, rules, actions) : null;
  return browser.tabs.sendMessage(tabId, actions.length ? { ...msg, atUrl: tab.url, ...(frames ? { frames } : {}) } : msg, { frameId: 0 });
}

// A template's read finds a value in a frame of the page only when nothing in the page itself has it
// (lib/locators.js), and only in a frame whose own address the site rules let be read, on the page's own site
// (compared by address). The agent says which frames it could reach; this says which of them may be read.
// showValues and gatherValues outline what a read reads, so they are given the same frames. A fill never acts in a
// frame (lib/agent.js says so for a box it finds only there).
const FRAME_READS = new Set(['powerloader:extract', 'powerloader:probe', 'powerloader:applies', 'powerloader:showValues', 'powerloader:gatherValues']);
const originOf = (u) => { try { const o = new URL(u).origin; return o && o !== 'null' ? o : null; } catch { return null; } };
export async function readableFrames(tabId, url, rules, actions = ['read']) {
  let urls;
  try {
    urls = await browser.tabs.sendMessage(tabId, { type: 'powerloader:frames', atUrl: url }, { frameId: 0 });
  } catch {
    return [];
  }
  if (!Array.isArray(urls)) return [];
  const site = originOf(url);
  return [...new Set(urls.filter((u) => typeof u === 'string' && site && originOf(u) === site && actions.every((a) => allowed(rules, u, a).ok)))];
}

/**
 * Remove host permissions for origins the rules block entirely, so Firefox's own panel matches them and
 * nothing can be injected there. Housekeeping, not the guard: every action is checked anyway. The library's
 * and the AI gateway's origins are Power Loader's own infrastructure and are kept.
 */
export async function pruneBlockedOrigins({ keep = [] } = {}) {
  const layers = await currentAccess();
  const { origins = [] } = await browser.permissions.getAll();
  const drop = origins.filter((o) => o !== '<all_urls>' && !keep.includes(o) && originVerdict(layers, o) === 'blocked');
  if (drop.length) await browser.permissions.remove({ origins: drop });
  return drop;
}

// The library's profiles that read this page, narrowed in-page by their `when` selectors.
export async function profilesForTab(tabId, url, lib) {
  const candidates = pageProfiles(lib, url);
  if (!candidates.length || !candidates.some((p) => globalThis.PowerLoaderExtract.checksPage(p))) return candidates;
  const ok = await ask(tabId, { type: 'powerloader:applies', profiles: candidates });
  return candidates.filter((_, i) => ok[i]);
}

export const extractFromTab = (tabId, profile) => ask(tabId, { type: 'powerloader:extract', profile });
// seen: only what the person can see on the page, for the AI.
export const captureTab = (tabId, { seen = false } = {}) => ask(tabId, { type: 'powerloader:capture', seen });
// schema: the template's (powerloader-profile/2 names boxes as locators); targets: its boxes, resolved to the form's.
// seen: only the boxes and buttons the person can see, for the AI.
export const describeForm = (tabId, { schema = null, targets = null, pageBoxes = false, seen = false } = {}) => ask(tabId, { type: 'powerloader:describeForm', schema, targets, seen, ...(pageBoxes ? { pageBoxes: true } : {}) });
export const pageTextOf = (tabId) => ask(tabId, { type: 'powerloader:pageText' });

// ------------------------------------------------------------------ the active case

export class CaseEnded extends Error {
  constructor(message = 'That case has ended') { super(message); this.name = 'CaseEnded'; }
}

export async function getCase() {
  const { case: c, teardown } = await browser.storage.local.get(['case', 'teardown']);
  return c && !teardown ? c : null;
}

/**
 * Start a case from a flow, the only way a case starts: the flow, compiled to library files, is stored as a
 * set of its own and the case pins it, as a case pins a library commit. Works with or without a connected
 * library, which lends its privacy patterns. Every form the flow fills is a form of the case.
 */
export async function startFlowCase(flowId, { ref = '', page, windowId, libraryPath = null } = {}) {
  const { library } = await browser.storage.local.get('library');
  // A flow the connected library carries is opened as an import is, then started the same way.
  const flow = libraryPath ? libraryFlow(library ? libraryAt(library, library.current) : null, libraryPath) : await readFlow(flowId);
  if (!flow) throw new Error('That flow is no longer on this computer');
  const can = startable(flow);
  if (!can.ok) throw new Error(can.reason);
  const base = library ? libraryAt(library, library.current) : null;
  // The commit names the content: an unchanged flow gives the same set, a changed one a new set.
  const set = flowSet(flow, { hash: await contentHash(flowSet(flow, { hash: '', base, now: '' }).files), base });
  return mutateStorage(({ case: current, teardown, library: state }) => {
    if (teardown) throw new Error('The last case is still being deleted. Try again in a moment.');
    if (current) throw new Error('Finish or discard the current case first. Power Loader works on one case at a time.');
    const next = { sets: {}, ...(state || {}) };
    // Sets from flows are kept only while a case uses them.
    next.sets = Object.fromEntries(Object.entries(next.sets).filter(([commit]) => !isFlowCommit(commit)));
    next.sets[set.commit] = set;
    const lib = indexLibrary(set);
    // A flow with a list of links to fetch may have no form (an inbox triage): its case has none.
    const c = newCase(lib, Object.keys(lib.forms), { ref, noForms: can.noForms });
    c.library.flow = { id: flow.id, name: flow.name, ...(flow.fromLibrary ? { fromLibrary: flow.fromLibrary } : {}) };
    if (windowId != null) c.windowId = windowId;
    logEvent(c, 'start_case', { detail: `flow · ${c.forms.map((f) => `${f.id}@${f.version}`).join(' + ') || 'no form'}` });
    if (page) logEvent(c, 'visit_page', { page });
    return { patch: { library: next, case: c, receipt: null }, result: c };
  }, ['case', 'teardown', 'library', 'receipt']);
}

/**
 * The open case takes a flow that was changed since it started, when the caseworker asks (D17), never by
 * itself: the flow is compiled as startFlowCase() does, its set added, and the case points at it. The clips,
 * the decisions, the values typed and the reference stay. Steps marked done are kept by step id (a flow's
 * pages keep their ids when it is changed, and when a library's flow is copied); a step that no longer exists
 * drops out. A flow that no longer has a form the case has filled is refused. Logged as update_flow with the
 * flow's name, never its contents.
 */
export async function updateCaseFlow(caseId, flowId) {
  const { library } = await browser.storage.local.get('library');
  const flow = await readFlow(flowId);
  if (!flow) throw new Error('That flow is no longer on this computer');
  const can = startable(flow);
  if (!can.ok) throw new Error(can.reason);
  const base = library ? libraryAt(library, library.current) : null;
  const set = flowSet(flow, { hash: await contentHash(flowSet(flow, { hash: '', base, now: '' }).files), base });
  return mutateStorage(({ case: c, teardown, library: state }) => {
    if (!c || c.id !== caseId || teardown) throw new CaseEnded();
    const lib = indexLibrary(set);
    const lost = c.forms.filter((f) => (c.filled?.[f.id] || c.submitted?.[f.id]) && !lib.forms[f.id]);
    if (lost.length) throw new Error(`The changed flow no longer has ${lost.map((f) => f.id).join(', ')}, which this case has filled. Keep the flow the case started with, or start a new case.`);
    const next = { sets: {}, ...(state || {}) };
    next.sets = Object.fromEntries(Object.entries(next.sets).filter(([commit]) => !isFlowCommit(commit)));
    next.sets[set.commit] = set;
    c.library = { commit: set.commit, flow: { id: flow.id, name: flow.name } };
    c.forms = Object.values(lib.forms).map((f) => ({ id: f.id, version: f.version }));
    const ids = new Set((lib.steps || []).map((s) => s.id));
    c.steps = Object.fromEntries(Object.entries(c.steps || {}).filter(([id]) => ids.has(id)));
    logEvent(c, 'update_flow', { detail: flow.name || 'Flow' });
    return { patch: { library: next, case: c }, result: c };
  }, ['case', 'teardown', 'library']);
}

/**
 * The flow the open case could take instead of its own, changed on this computer since the case started: the
 * case's own flow, or the copy made from its library flow. null when there is none.
 */
export function changedFlowFor(c, flows = [], set = null) {
  const from = c?.library?.flow;
  if (!from) return null;
  const mine = from.fromLibrary ? flows.filter((f) => f.copiedFrom?.path === from.fromLibrary.path).sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0] : flows.find((f) => f.id === from.id);
  if (!mine) return null;
  const since = set?.syncedAt || c.createdAt;
  return String(mine.updated || '') > String(since || '') ? mine : null;
}

/**
 * Change the active case. fn(case, library) must be synchronous and replay-safe. It throws CaseEnded when
 * that case is no longer active, so results that arrive after Finish or Discard drop themselves.
 */
// Why a /2 template's checks gave no clip: its own message for the check that failed, never a value.
export function checkProblem(res) {
  const failed = (res.checks?.results || []).filter((r) => !r.pass && !(r.kind === 'data' && r.severity === 'warn'));
  const first = failed.find((r) => r.kind === 'case') || failed.find((r) => r.kind === 'page') || failed[0];
  const lead = first?.kind === 'case' ? 'This looks like a different case' : first?.kind === 'page' ? 'This isn’t the page the template is for' : 'The page doesn’t have what the template needs';
  return first?.message ? `${lead}: ${first.message}` : lead;
}

export async function updateCase(caseId, fn) {
  return mutateStorage(({ case: c, teardown, library }) => {
    if (!c || c.id !== caseId || teardown) throw new CaseEnded();
    const result = fn(c, caseLibrary(library, c));
    // For the idle check: a case left open too long asks for confirmation on return.
    c.touchedAt = new Date().toISOString();
    return { patch: { case: c }, result };
  }, ['case', 'teardown', 'library']);
}

// The page type and link pattern the log may keep for a page, from the case's library.
export function pageLogInfo(lib, { url, profile, formId, confirm }) {
  if (profile) return { type: `${profile.id}@${profile.version}${profile.draft ? '+draft' : ''}`, pattern: profile.urlPattern, url };
  if (formId) {
    const f = lib.forms[formId];
    const fp = fillProfileFor(lib, formId);
    return { type: `${confirm ? 'confirm' : 'form'}:${formId}@${f?.version || ''}`, pattern: confirm ? undefined : fp?.urlPattern, url };
  }
  return { type: '', url };
}

/**
 * Read a page with a profile and add it to the case. Returns the clip summary. The site rules and the case's
 * approved hosts are checked before reading, and again for the address the agent actually read.
 */
export async function clipTab(caseId, tab, profile, { auto = false } = {}) {
  const layers = await currentAccess({ withHosts: true });
  checkAccess(layers, (await browser.tabs.get(tab.id)).url, 'read');
  // A /2 template's case.x variables: the case's settled values for those keys, and only those.
  const keys = globalThis.PowerLoaderExtract?.caseKeys?.(profile) || [];
  let vars;
  if (keys.length) {
    const { case: open, library } = await browser.storage.local.get(['case', 'library']);
    const lib = open && open.id === caseId ? caseLibrary(library, open) : null;
    vars = { case: open && lib ? caseVars(open, lib, keys) : {} };
  }
  const res = await ask(tab.id, { type: 'powerloader:extract', profile, ...(vars ? { vars } : {}) }, { layers });
  checkAccess(layers, res.url, 'read');
  // Its checks (expect): a page for a different case, or one without the data, gives no clip.
  if (res.data == null && res.checks) throw new Error(checkProblem(res));
  return updateCase(caseId, (c, lib) => {
    const clip = clipFromExtract(lib, profile, res);
    const summary = addClip(c, lib, clip);
    const n = Object.keys(clip.values).length + clip.records.length;
    logEvent(c, auto ? 'auto_clip_page' : 'clip_page', { page: pageLogInfo(lib, { url: res.url, profile }), detail: `${n} item${n === 1 ? '' : 's'}`, clip: summary.clipId });
    return summary;
  });
}

export { fillProfileFor, confirmationFor };

// ------------------------------------------------------------------ fetch steps (lib/fetch-steps.js)

/**
 * Which world of the trigger tab a fetch step's request is made from. 'ISOLATED' is the content script's
 * (way B of docs/plans/fetch-steps.md, preferred: page scripts can't touch it). If the Firefox suite shows a
 * content-script fetch doesn't carry the page's session in Firefox 140 ESR, change this to 'MAIN' (way C: the
 * packaged function runs as the page). Nothing else changes: the response is read in the extension either way.
 */
export const FETCH_WORLD = 'ISOLATED';

/**
 * Send one fetch step request from the trigger tab: the one place a request leaves the extension. The caller
 * (runFetchStep) has checked the address against the site rules; fetchInPage() checks again that the tab is
 * still at atUrl and on the address's site. signal stops the request in the tab too.
 */
export async function fetchFromTab(tabId, url, { signal, accept, timeoutMs, maxBytes, atUrl }) {
  const id = `f-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const target = { tabId, frameIds: [0] };
  const onAbort = () => { browser.scripting.executeScript({ target, world: FETCH_WORLD, func: abortInPage, args: [id] }).catch(() => {}); };
  if (signal?.aborted) return { error: 'stopped' };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const [r] = await browser.scripting.executeScript({ target, world: FETCH_WORLD, func: fetchInPage, args: [{ url, atUrl, accept, timeoutMs, maxBytes, id }] });
    return r?.result ?? { error: 'network' };
  } catch {
    return { error: 'network' };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Read a list request's links from the trigger tab, with the trigger page's own profile, as clipping reads a
 * page (the read check, in lib/core.js ask()). Nothing is clipped or kept: only each row's href is returned,
 * for planRun() to check. { url, hrefs } or null when the tab isn't that page (its match and its when).
 */
export async function readListFromTab(tabId, lib, request) {
  const p = lib.profiles.find((x) => x.id === request?.each?.profileId);
  if (!p) return null;
  const tab = await browser.tabs.get(tabId);
  if (!globalThis.PowerLoaderExtract.matchUrl(p.match, tab.url)) return null;
  if (globalThis.PowerLoaderExtract.checksPage(p)) {
    const [ok] = await ask(tabId, { type: 'powerloader:applies', profiles: [p] });
    if (!ok) return null;
  }
  const res = await ask(tabId, { type: 'powerloader:extract', profile: p });
  const rows = res?.data?.[request.each.list];
  return { url: res?.url || tab.url, hrefs: Array.isArray(rows) ? rows.map((r) => r?.href).filter((x) => typeof x === 'string') : [] };
}

// ------------------------------------------------------------------ flows (lib/flows.js)

// Each flow is kept under a key of its own (flow:<id>, in the order flowIds gives: lib/storage.js), so a change to one
// flow reads and writes only it. Flows kept under the single key `flows` before 1.6 are moved there: by
// migrateFlows() at the background's start, and by the first change after it; until then they are read from there.
const RETRY = Symbol('flows changed');
const sameIds = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// The flows in a snapshot: those under their own keys, then any still under the old key.
function flowsIn(snap) {
  const ids = Array.isArray(snap.flowIds) ? snap.flowIds : [];
  const list = ids.map((id) => snap[flowKey(id)]).filter(Boolean);
  const taken = new Set(list.map((f) => f.id));
  const old = [];
  for (const f of Array.isArray(snap.flows) ? snap.flows : []) {
    if (!f?.id) continue;
    // Already moved (a move stopped before the old key went): the same flow. Another flow under a taken id (two in
    // the old key, or one an older version wrote after the move) is kept, under an id of its own.
    if (taken.has(f.id) && JSON.stringify(snap[flowKey(f.id)]) === JSON.stringify(f)) continue;
    const g = taken.has(f.id) ? { ...f, id: freshId(f.id, taken) } : f;
    taken.add(g.id);
    old.push(g);
  }
  return [...list, ...old];
}
const freshId = (id, taken) => { let n = 2; while (taken.has(`${id}-${n}`)) n++; return `${id}-${n}`; };
/** Every flow on this computer, in order. read: what was read already of flowIds and flows, if anything. */
export async function readFlows(read = null) {
  const { flowIds = [], flows } = read || await browser.storage.local.get(['flowIds', 'flows']);
  return flowsIn({ flowIds, flows, ...(flowIds.length ? await browser.storage.local.get(flowIds.map(flowKey)) : {}) });
}
/** One flow, read on its own (from the old key while it is still there), or null. */
export async function readFlow(id) {
  const snap = await browser.storage.local.get([flowKey(id), 'flows']);
  if (snap.flows === undefined) return snap[flowKey(id)] || null;
  // Not moved yet: as readFlows() lists them (a second flow under one id has an id of its own there).
  return (await readFlows()).find((f) => f.id === id) || null;
}
// The patch that keeps `list` as the flows, from a snapshot: only the flows that are new or changed are written, the
// keys of flows gone and the old key are taken away.
function flowsPatch(snap, list) {
  const was = new Map(flowsIn(snap).map((f) => [f.id, f]));
  const ids = [...new Set(list.map((f) => f.id))];
  const patch = {};
  for (const f of list) if (!was.has(f.id) || JSON.stringify(was.get(f.id)) !== JSON.stringify(f) || !snap[flowKey(f.id)]) patch[flowKey(f.id)] = f;
  if (!sameIds(ids, Array.isArray(snap.flowIds) ? snap.flowIds : [])) patch.flowIds = ids;
  const remove = [...[...was.keys()].filter((id) => !ids.includes(id) && snap[flowKey(id)]).map(flowKey), ...(snap.flows !== undefined ? ['flows'] : [])];
  return { patch: Object.keys(patch).length ? patch : null, remove };
}
// A change to the flows: read with the keys flowIds names now; if another change added or took one away since,
// read again.
async function mutateFlows(fn, only = null) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const { flowIds = [] } = await browser.storage.local.get('flowIds');
    const keys = ['flowIds', 'flows', ...(only ? [flowKey(only)] : flowIds.map(flowKey))];
    const out = await mutateStorage((snap) => (sameIds(Array.isArray(snap.flowIds) ? snap.flowIds : [], flowIds) ? fn(snap) : { result: RETRY }), keys);
    if (out !== RETRY) return out;
  }
  throw new Error('Storage is busy; please try again');
}

/** Move flows kept under the old single key to keys of their own. Resolves whether there were any. */
export const migrateFlows = () => mutateFlows((snap) => {
  if (snap.flows === undefined) return { result: false };
  return { ...flowsPatch(snap, flowsIn(snap)), result: true };
});

/**
 * Bring the flows kept here before the one model up to it (lib/flows.js upgradeFlow()), once, at the background's
 * start: they are the person's own, so they are changed in place, never dropped. Resolves how many changed.
 */
export const upgradeFlows = () => updateFlows((list) => list.filter((f) => upgradeFlow(f)).length);

/** Change the list of flows (add, remove, reorder): fn(list) changes it; only what changed is written. */
export async function updateFlows(fn) {
  return mutateFlows((snap) => {
    const list = structuredClone(flowsIn(snap));
    const stored = new Set(list);
    const result = fn(list);
    // A flow added never replaces one stored: one whose id is taken (a list read before another sidebar added it)
    // gets an id of its own.
    const taken = new Set(list.filter((f) => stored.has(f)).map((f) => f.id));
    for (const f of list) {
      if (stored.has(f)) continue;
      if (taken.has(f.id)) f.id = freshId(f.id, taken);
      taken.add(f.id);
    }
    return { ...flowsPatch(snap, list), result };
  });
}

/** Change one flow: only it is read and written (the flows are moved to their own keys first, if they aren't yet). */
const MIGRATE = Symbol('flows under the old key');
export async function updateFlow(id, fn) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const out = await mutateFlows((snap) => {
      if (snap.flows !== undefined) return { result: MIGRATE };
      if (!snap[flowKey(id)] || !(snap.flowIds || []).includes(id)) throw new Error('That flow is no longer on this computer');
      const f = structuredClone(snap[flowKey(id)]);
      const result = fn(f);
      f.updated = new Date().toISOString();
      // A flow made from a procedure keeps the date each of its pages was first grounded.
      groundedRoutesToPages(f, (p) => pageGrounded(f, p));
      markGrounded(f, routesOfFlow(f), f.updated.slice(0, 10));
      return { patch: { [flowKey(id)]: f }, result };
    }, id);
    if (out !== MIGRATE) return out;
    await migrateFlows();
  }
  throw new Error('Storage is busy; please try again');
}

// ------------------------------------------------------------------ procedures on this computer (lib/procedures.js)

/**
 * Keep procedure files opened on this computer: files [{ name, text }]. Resolves a line for each file, in
 * order ({ file, ok, text, id?, warnings? }); one that fails says why and isn't kept, and one whose id is
 * already here replaces it.
 */
export async function importProcedures(files, { now = new Date() } = {}) {
  return mutateStorage(({ procedures = [] }) => {
    const { list, results } = addImported(procedures, files, now.toISOString());
    return { patch: results.some((r) => r.ok) ? { procedures: list } : null, result: results };
  }, ['procedures']);
}

export async function removeProcedure(id) {
  return mutateStorage(({ procedures = [] }) => ({ patch: { procedures: removeImported(procedures, id) } }), ['procedures']);
}

/** Keep (or, with an empty address, forget) the address of a procedure's system on this computer. */
export async function setProcedureSystem(systemId, address) {
  return mutateStorage(({ procedureSystems = {} }) => ({ patch: { procedureSystems: setSystemAddress(procedureSystems, systemId, address) } }), ['procedureSystems']);
}

// light: the fields read only from the page itself, never inside a component or a frame (a value only some cases have).
export const probeTab = (tabId, profile, { light = [] } = {}) => ask(tabId, { type: 'powerloader:probe', profile, ...(light.length ? { light } : {}) });
export const pageValues = (tabId) => ask(tabId, { type: 'powerloader:values' });
/** The page's values that sit beside a label: treated as personal while a flow is authored (no case to know them by). */
// The longest value beside a label the in-page agent gives (lib/agent.js labelledValues), all treated as personal.
export const LABELLED_VALUE_MAX = 2000;
export const pageLabelledValues = (tabId) => ask(tabId, { type: 'powerloader:labelledValues' });
/**
 * The page's values beside a label, as known values to redact while a flow is authored: every one, except a table
 * cell's safe-looking words (privacy-detect.js safeCell()) when the on-device model is ready to read them in place.
 */
export async function labelledKnown(tabId, { modelReady = false, scan = null } = {}) {
  const got = (await ask(tabId, { type: 'powerloader:labelledValues', detail: true }).catch(() => [])) || [];
  const words = modelReady ? (await ask(tabId, { type: 'powerloader:pageWords', detail: true }).catch(() => [])) || [] : [];
  return knownFromLabelled(got, { modelReady, words, alone: modelReady && scan ? await plainAlone(got, { words, scan }) : null });
}
// A word or name as the flow's words are compared: camelCase apart, lower case, single spaces, no brackets or marks.
const asWord = (t) => String(t ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/**
 * The words of the work the flow already knows (for the leak check, leakInputsFrom() knownWords), from the library
 * only: each of its fields' key and label, and each value's id and name in the flow's procedure when the procedure came
 * from the library; with the first word of each such label or name ("Tenant" of "Tenant's name"). Never a field the
 * flow alone has (a template request or the assistant added it), nor the values of a procedure the assistant wrote.
 */
export function flowWords({ lib = null, flow = null } = {}) {
  const out = new Set();
  const add = (t) => { const w = asWord(t); if (w) out.add(w); };
  const label = (t) => { add(t); const first = asWord(t).split(' ')[0]; if (first.length >= 4) out.add(first); };
  for (const [k, f] of Object.entries(lib?.fields || {})) { add(k); label(f?.label); }
  const fromLibrary = flow?.procedure?.from === 'library';
  for (const v of fromLibrary && Array.isArray(flow?.procedure?.doc?.values) ? flow.procedure.doc.values : []) { add(v?.id); label(v?.name); }
  return [...out];
}
// At most this many cells are read by the model on their own, for a page's label words (labelWordCells()).
export const LABEL_WORD_SCANS = 40;
/**
 * The cells that may be the page's label words (labelWordCells()) in which the on-device model, run on the cell's text
 * alone (scan(text) → its spans), finds nothing: "Employment" and "Universal Credit", never "Okafor" or "Beacon Bakery".
 * A cell it can't read stays a value.
 */
export async function plainAlone(got, { words = [], scan }) {
  const { candidates } = labelWordCells(got, { modelReady: true, words, alone: null });
  const out = new Set();
  await Promise.all(candidates.slice(0, LABEL_WORD_SCANS).map(async (t) => { if (!((await scan(t).catch(() => [null])) || [null]).length) out.add(t); }));
  return out;
}
const clean = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
export function knownFromLabelled(got, { modelReady = false, words = [], alone = null } = {}) {
  const all = got.map((v) => (typeof v === 'string' ? { text: v, label: '', cell: false } : v)).map((v) => ({ ...v, text: String(v.text ?? '').trim() }))
    .filter((v) => v.text.length > 2 && v.text.length <= LABELLED_VALUE_MAX);
  // With the model ready (it still reads each in its place), a table cell's text that is itself one of the page's
  // label words is the page's word where a label or heading holds it (labelWordCells()): "Universal Credit", the whole
  // label of a line and a cell of its History, isn't a value; "Employment", a cell, isn't found inside "Employment
  // status" or the heading "Employment and income". Everywhere else it is found as before, and any other value is
  // found anywhere: "Kwesi" (a Member's cell) in the heading "Kwesi benefits", a line's value ("Beacon Bakery") in prose.
  const { exempt, lineLabels, inside } = labelWordCells(got, { modelReady, words, alone });
  // A text that is also somewhere else beside a label, or in a cell that isn't safe, stays redacted everywhere.
  // Each with the label it is beside (the first, when it is beside several), for a look to tell one record from another.
  const kept = new Map();
  for (const v of all.filter((x) => !(modelReady && x.cell && (safeCell(x.text, x.label) || (exempt(x.text) && lineLabels.has(clean(x.text))))))) if (!kept.has(v.text)) kept.set(v.text, v.label || '');
  const known = [...kept].map(([text, label]) => { const notIn = exempt(text) ? inside(text) : []; return { category: 'reference', text, ...(label ? { label } : {}), ...(notIn.length ? { notIn } : {}) }; });
  // The cells taken as the page's label words, for the leak check after the request (leakInputsFrom() labelWords).
  return Object.defineProperty(known, 'labelWords', { value: [...new Set(all.filter((x) => x.cell && exempt(x.text)).map((x) => clean(x.text)))] });
}
/**
 * The table cells whose text is one of the page's label words (got: the agent's labelledValues detail; words: its
 * pageWords), with the model ready: exempt(text) when the text is only ever a cell's, never in a column of people
 * (PERSON_COLUMN: Member, Name, Who, Contact, Tenant…), and is the whole of a label of a value or a whole word of one
 * ("Employment" of "Employment status"). lineLabels: the labels of values outside a table. inside(text): the longer
 * labels and headings that hold it as a whole word, where it isn't found.
 */
export function labelWordCells(got, { modelReady = false, words = [], alone = null } = {}) {
  const items = got.filter((v) => v && typeof v === 'object');
  const values = new Set(items.filter((v) => !v.cell).map((v) => clean(v.text)));
  const fine = (l) => l && !/[\d@]/.test(l) && !values.has(l);
  const ownLabels = modelReady ? [...new Set(items.map((v) => clean(v.label)))].filter(fine) : [];
  const holders = modelReady ? [...new Set([...ownLabels, ...words.map((w) => clean(typeof w === 'string' ? w : w?.text))])].filter(fine) : [];
  const lineLabels = new Set(modelReady ? items.filter((v) => !v.cell).map((v) => clean(v.label)).filter(fine) : []);
  const under = new Map();
  for (const v of items) { const t = clean(v.text); if (!under.has(t)) under.set(t, new Set()); under.get(t).add(clean(v.label)); }
  const wordIn = (t, l) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t.toLowerCase()).replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'u').test(l.toLowerCase());
  const candidate = (text) => {
    const t = clean(text);
    if (!modelReady || !t || values.has(t) || !under.has(t)) return false;
    // A column of either people or something else ("Employer or benefit") isn't one of people: its names are the
    // model's to find, on the cell alone.
    if ([...under.get(t)].some((l) => l.split(/\s+or\s+|\//i).every((x) => PERSON_COLUMN.test(x)))) return false;
    // A whole label of the page ("Universal Credit"), or a word of two or more of its labels and headings ("Employment":
    // "Employment status", "Employment and income"); never one label's only ("Tesco" of "Tesco pay").
    return ownLabels.some((l) => l.toLowerCase() === t.toLowerCase())
      || holders.filter((l) => l.length > t.length && l.toLowerCase().includes(t.toLowerCase()) && wordIn(t, l)).length >= 2;
  };
  // And the model, on the cell's text alone, found nothing in it (alone: those texts, plainAlone()): a name in a label
  // ("Okafor household income", "Beacon Bakery pay") is someone's, whatever its column. Without it, no cell is.
  const exempt = (text) => !!alone?.has(clean(text)) && candidate(text);
  const inside = (text) => {
    const t = clean(text);
    return holders.filter((l) => l.length > t.length && l.toLowerCase().includes(t.toLowerCase()) && wordIn(t, l));
  };
  const candidates = [...new Set(items.filter((v) => v.cell && candidate(v.text)).map((v) => clean(v.text)))];
  return { exempt, lineLabels, inside, candidates };
}
/**
 * The leak check's inputs from what the agent gives (sidebar/flows.js): the page's headings and labels, whole, and a
 * table's safe cells (safeCell()) are words a template may find a value by, unless they look like a person's (a
 * name's shape, a digit, an @: plainWords()); every other value beside a label, and every text the template request
 * on the page redacted (redacted), is always data.
 */
export function leakInputsFrom({ values = [], words = [], detail = [], redacted: asRedacted = [], names = [], labelWords = [], knownWords = [], modelReady = true }) {
  const got = detail.filter((v) => v && typeof v === 'object');
  // A whole label of a value outside a table that the request redacted, though it is a word of the work the flow
  // already knows (knownWords, flowWords(): a field's label or key, a value of the procedure), is a false find: still
  // the page's word ("Arrears", which the model takes for a name beside "Rent account balance"). Never a name, which
  // no field is called ("Jordan", "Harbour Homes"), nor a text that is a value beside a label too, nor one with a
  // digit or an @. Nor a whole word of such a label that the flow knows: "Tenancy" of "Tenancy start", what is left
  // of the model's "Tenancy HH-39455" around the case's "HH-39455" (lib/pii.js unionCover()); never one redacted as
  // a name (names: lib/ai/boundary.js redactedNames()), a client surnamed Ward where the library has a field "Ward".
  const texts = new Set(got.map((v) => clean(v.text)));
  const flowKnows = new Set(knownWords.map(asWord));
  const asName = new Set(names.map(clean));
  const lineLabels = [...new Set(got.filter((v) => !v.cell).map((v) => asWord(v.label)))].filter(Boolean);
  const wholeLabel = (l) => got.some((v) => !v.cell && clean(v.label) === l);
  const ofLabel = (l) => !asName.has(l) && lineLabels.some((x) => ` ${x} `.includes(` ${asWord(l)} `));
  const falseFinds = new Set(asRedacted.map(clean).filter((l) => !texts.has(l) && !/[\d@]/.test(l) && flowKnows.has(asWord(l)) && (wholeLabel(l) || ofLabel(l))));
  const redacted = asRedacted.filter((t) => !falseFinds.has(clean(t)));
  const safe = (v) => v.cell && safeCell(v.text, v.label);
  // A heading (h1–h6, or a table's or list's: th, dt) is the page's own word only when the model read the template
  // request (a one-word heading may be a surname, which only it tells from "Claim"); a box's label always is.
  const kept = words.map((w) => (typeof w === 'string' ? { text: w, heading: false } : w)).filter((w) => plainWords(w.text) && (modelReady || !w.heading));
  // The whole text of a label of a value outside a table (a list's or a form's) stays the page's word when it is also
  // a table's cell ("Universal Credit", a label and a cell of the History table), redacted as one or not; never when it
  // is also a value outside a table, nor a heading that labels nothing, nor a text the request redacted (R6-1). One in
  // a name's shape only when the model read the request.
  // A cell in a column of people (PERSON_COLUMN) never makes its text the page's word (labelWordCells()).
  const line = new Set(got.filter((v) => !v.cell).map((v) => clean(v.text)));
  const hidden = new Set(redacted.map(clean));
  // Only the cells the template request took as the page's label words (knownFromLabelled()'s labelWords: the model
  // found nothing in each alone), and never a text it redacted otherwise.
  const words_ = new Set(labelWords.map(clean));
  const exempt = (t) => modelReady && words_.has(clean(t));
  const cellText = new Set(got.filter((v) => v.cell).map((v) => clean(v.text)));
  const own = new Set(words.map((w) => (typeof w === 'string' ? { text: w, heading: false } : w)).map((w) => ({ ...w, text: clean(w.text) }))
    .filter((w) => !line.has(w.text) && !hidden.has(w.text) && (!cellText.has(w.text) || exempt(w.text)) && got.some((v) => !v.cell && clean(v.label) === w.text) && (modelReady || !w.heading)
      && (plainWords(w.text) || (modelReady && !/[\d@]/.test(w.text))))
    .map((w) => w.text));
  // With the model ready, a table cell's plain words inside a longer label of the page, as the template request sent
  // them (knownFromLabelled()), aren't that cell: "Employment" in valueFor('Employment status'); never a cell of people.
  const inLabels = modelReady ? {
    labels: [...new Set(got.map((v) => clean(v.label)))].filter((l) => l && !/[\d@]/.test(l) && !line.has(l)),
    values: [...new Set(got.filter((v) => v.cell && plainWords(v.text)).map((v) => clean(v.text)))].filter((t) => exempt(t)),
  } : { labels: [], values: [] };
  return {
    pageValues: values,
    inLabels,
    pageWords: [...new Set([...kept.map((w) => w.text), ...own, ...got.filter(safe).map((v) => v.text)])],
    // Always data: every other value beside a label, and whatever the template request on the page redacted.
    labelled: [...new Set([...got.filter((v) => !safe(v)).map((v) => v.text), ...redacted])].filter((t) => !own.has(clean(t))),
  };
}
export const pageWords = (tabId) => ask(tabId, { type: 'powerloader:pageWords' });
export const pageLabels = (tabId, schema = null) => ask(tabId, { type: 'powerloader:labels', schema });
export const startPicking = (tabId, selected, fields = {}, mode = 'values', schema = null) => ask(tabId, { type: 'powerloader:pickStart', selected, fields, mode, schema });
export const showPicked = (tabId, selected, fields = {}, current = null) => ask(tabId, { type: 'powerloader:pickSelected', selected, fields, current });
// The override tool: resolves with the element the caseworker clicked, as a candidate, or null.
export const pickAnyElement = (tabId) => ask(tabId, { type: 'powerloader:overrideStart' });
// Notes a flow draws on a page, and choosing where one goes.
// Refused here, where notes are drawn, when the notes tool is off (lib/tools.js).
export const annotateTab = async (tabId, notes) => { await assertTool('notes'); return ask(tabId, { type: 'powerloader:annotate', notes }); };
export const clearTabNotes = (tabId) => ask(tabId, { type: 'powerloader:clearNotes' }).catch(() => {});
export const pickNoteTarget = (tabId) => ask(tabId, { type: 'powerloader:pickTarget' });
export const stopPickAny = (tabId) => ask(tabId, { type: 'powerloader:overrideStop' }).catch(() => {});
export const stopPicking = (tabId) => ask(tabId, { type: 'powerloader:pickStop' }).catch(() => {});
