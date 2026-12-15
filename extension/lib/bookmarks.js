// Waiting cases, as bookmarks (docs/plans/worked-out-logic.md, "Resume from a bookmark"). At a wait the case is
// deleted as Finish deletes it, and only a bookmark is kept: the flow, the case reference, the wait step and the date
// to check again, with the ids of the steps done before it. No value of the case. Opening it starts the case again on
// that flow with that reference; the pages are clipped again and the case carries on after the wait. A bookmark is
// deleted when it is opened, when the caseworker removes it, by Delete everything, and BOOKMARK_KEEP_DAYS after it
// was due. The organisation can switch bookmarks off (policy workstation.waitBookmarks: false): a wait then keeps
// the case open, as the case's own date, and any bookmark kept is deleted.
import { mutateStorage } from './storage.js';
import { addDays, todayIso } from './logic.js';
import { casePath, isGraphSteps, stepStatus, wayAnswers } from './journey.js';
import { canonical } from './hash.js';

/** Days a bookmark is kept after the date to check again, unopened. */
export const BOOKMARK_KEEP_DAYS = 30;
/** The most bookmarks kept: the oldest goes first. */
export const MAX_BOOKMARKS = 200;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Are bookmarks on? Unless the organisation switched them off. */
export const bookmarksOn = (policy) => policy?.values?.workstation?.waitBookmarks !== false;

/** A bookmark as stored: the shape is checked, as storage is read back. */
export const isBookmark = (b) => isObj(b) && typeof b.id === 'string' && isObj(b.flow) && typeof b.flow.id === 'string'
  && typeof b.step === 'string' && ISO.test(b.until || '') && typeof b.ref === 'string';

/** Is it time to check again? */
export const isDue = (b, today = todayIso()) => b.until <= today;
/** The last day it is kept, unopened. */
export const keptUntil = (b) => addDays(b.until, BOOKMARK_KEEP_DAYS);

/**
 * The version of a flow as a case uses it: a hash (FNV-1a, 32 bits) of its steps and fields only, so a change to a
 * library's privacy patterns or site rules, which change its commit, isn't a change to the flow.
 */
export function flowVersion(lib) {
  const text = canonical({ steps: lib?.steps || [], fields: lib?.fields || {} });
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `v-${h.toString(16).padStart(8, '0')}`;
}

/** The roles whose steps gather the case's values (pages clipped, fetched or scanned): gathered again on Resume. */
export const GATHERS = new Set(['input', 'fetch', 'scan']);

/**
 * The bookmark for a case at a wait step: the flow it started from (a library flow by its path) and its version (the
 * set's commit), the reference, the step, its days from today, the steps done before it (by id, with their names:
 * the flow's words, not the case's values; done as the case shows them, so a form submitted is done), and how many
 * times each step has gone back (numbers only), so the most rounds still holds after a Resume.
 */
export function bookmarkOf(c, lib, step, today = todayIso(), id = `b-${Math.random().toString(36).slice(2, 10)}`) {
  const flow = c.library?.flow || {};
  const doneSteps = (lib.steps || []).filter((s) => s.id !== step.id && stepStatus(c, s, lib) === 'done');
  const submitted = Object.keys(isObj(c.submitted) ? c.submitted : {}).filter((f) => isObj(c.submitted[f]));
  const rounds = {};
  for (const r of Array.isArray(c.rounds) ? c.rounds : []) if (typeof r?.from === 'string') rounds[r.from] = { to: r.to, n: (rounds[r.from]?.n || 0) + 1 };
  // A case resumed and set aside again before its rows were all noted again keeps the number it had before.
  const before = isObj(c.listsBefore) ? c.listsBefore : {};
  const lists = Object.fromEntries([...new Set([...Object.keys(isObj(c.lists) ? c.lists : {}), ...Object.keys(before)])]
    .map((item) => [item, Math.max(Array.isArray(c.lists?.[item]?.rows) ? c.lists[item].rows.length : 0, Number.isInteger(before[item]) ? before[item] : 0)]).filter(([, n]) => n > 0));
  return {
    id, flow: { id: flow.id || '', name: flow.name || '', ...(flow.fromLibrary?.path ? { path: flow.fromLibrary.path } : {}), version: flowVersion(lib) },
    ref: String(c.ref || ''), step: step.id, stepName: step.name || '', days: step.wait.days, until: addDays(today, step.wait.days), made: today,
    done: doneSteps.map((s) => s.id), names: Object.fromEntries(doneSteps.map((s) => [s.id, s.name || ''])),
    ...(Object.keys(rounds).length ? { rounds } : {}),
    // In a graph, the case's way to here (step ids), and each decision's answer on it by its place among the
    // decision's answers (numbers only): its values go with the case, so on Resume the way it went is followed to the
    // same place, with what each answer set.
    ...(isGraphSteps(lib) ? { path: casePath(c, lib), answers: wayAnswers(c, lib) } : {}),
    // How many rows each list had (lib/lists.js), numbers only: after a Resume, what is worked out from a list waits
    // until it has as many again.
    ...(Object.keys(lists).length ? { lists } : {}),
    // The forms submitted before the wait (by form id, and how it was known): still submitted after a Resume.
    ...(submitted.length ? { submitted: Object.fromEntries(submitted.map((f) => [f, c.submitted[f].how || 'reported'])) } : {}),
  };
}

/** Due ones first, each group by its date. */
export const sortBookmarks = (list, today = todayIso()) => [...list].sort((a, b) => (isDue(b, today) - isDue(a, today)) || a.until.localeCompare(b.until) || a.made.localeCompare(b.made));

/** The bookmarks still kept today: well formed, and not past BOOKMARK_KEEP_DAYS after their date. */
export const keptBookmarks = (list, today = todayIso()) => (Array.isArray(list) ? list : []).filter((b) => isBookmark(b) && keptUntil(b) >= today);

/** Keep a bookmark: one for the same flow and reference takes the place of the one before. Resolves { bookmark, replaced }. */
export function addBookmark(b) {
  return mutateStorage(({ bookmarks }) => {
    const kept = keptBookmarks(bookmarks);
    const same = (x) => x.flow.id === b.flow.id && x.ref && x.ref === b.ref;
    const replaced = kept.find(same) || null;
    return { patch: { bookmarks: [...kept.filter((x) => !same(x)), b].slice(-MAX_BOOKMARKS) }, result: { bookmark: b, replaced } };
  }, ['bookmarks']);
}

/** Put back a bookmark just removed (Undo), unless one for the same flow and reference was kept since. */
export function restoreBookmark(b) {
  return mutateStorage(({ bookmarks }) => {
    const kept = keptBookmarks(bookmarks);
    if (!isBookmark(b) || kept.some((x) => x.id === b.id || (x.flow.id === b.flow.id && x.ref && x.ref === b.ref))) return { result: false };
    return { patch: { bookmarks: [...kept, b].slice(-MAX_BOOKMARKS) }, result: true };
  }, ['bookmarks']);
}

export function removeBookmark(id) {
  return mutateStorage(({ bookmarks }) => ({ patch: { bookmarks: (Array.isArray(bookmarks) ? bookmarks : []).filter((b) => b?.id !== id) }, result: true }), ['bookmarks']);
}

/** The bookmarks of a flow on this computer (not one from the library, kept by its path). */
export const bookmarksOfFlow = (list, flowId) => (Array.isArray(list) ? list : []).filter((b) => isBookmark(b) && b.flow.id === flowId && !b.flow.path);

/** A flow deleted: its bookmarks go with it, as nothing could resume them. Resolves how many went. */
export function removeFlowBookmarks(flowId) {
  return mutateStorage(({ bookmarks }) => {
    const gone = bookmarksOfFlow(bookmarks, flowId);
    return gone.length ? { patch: { bookmarks: bookmarks.filter((b) => !gone.includes(b)) }, result: gone.length } : { result: 0 };
  }, ['bookmarks']);
}

/** Delete the bookmarks past keeping, and every one when the organisation switched them off. Resolves those kept. */
export function pruneBookmarks(policy, today = todayIso()) {
  return mutateStorage(({ bookmarks }) => {
    if (bookmarks === undefined) return { result: [] };
    const kept = bookmarksOn(policy) ? keptBookmarks(bookmarks, today) : [];
    return kept.length === (Array.isArray(bookmarks) ? bookmarks.length : -1) ? { result: kept } : { patch: { bookmarks: kept }, result: kept };
  }, ['bookmarks']);
}

/**
 * A case started again from its bookmark: the steps done before the wait are done again, except those that gather
 * values (GATHERS: their values went with the case, so they are gathered again), and the wait itself is done; its
 * rounds are counted again (as rounds with nothing kept, so the most rounds holds). A step the flow no longer has is
 * left out. Forms submitted before are submitted again. With the flow changed since (its steps or fields), c.resumed says so, with the names of the steps done that it no
 * longer has. Changes c in place; resolves how many steps were marked.
 */
export function resumeSteps(c, lib, b, at = new Date().toISOString()) {
  const steps = new Map((lib.steps || []).map((s) => [s.id, s]));
  c.steps = { ...(c.steps || {}) };
  let n = 0;
  for (const id of [...(b.done || []), b.step]) {
    const s = steps.get(id);
    if (!s || (GATHERS.has(s.role) && id !== b.step)) continue;
    c.steps[id] = { done: true, at };
    n++;
  }
  const rounds = [];
  for (const [from, r] of Object.entries(isObj(b.rounds) ? b.rounds : {})) {
    for (let i = 0; i < Math.min(Number(r?.n) || 0, 100); i++) rounds.push({ n: rounds.length + 2, at, from, to: String(r.to || ''), steps: [], clips: [], manual: {}, filled: {}, submitted: {}, marks: {} });
  }
  if (rounds.length) c.rounds = rounds;
  // A graph's way, as it went before the wait (caseWay() follows it where the case has no answer yet).
  if (Array.isArray(b.path)) c.path = b.path.filter((id) => typeof id === 'string' && steps.has(id)).slice(0, steps.size);
  if (Array.isArray(b.path) && isObj(b.answers)) {
    c.pathAnswers = Object.fromEntries(Object.entries(b.answers).filter(([id, i]) => steps.has(id) && Number.isInteger(i) && i >= -1 && i < 1000).slice(0, steps.size));
  }
  // The lists' rows went with the case: noted again, and nothing is worked out from them until there are as many.
  const lists = Object.fromEntries(Object.entries(isObj(b.lists) ? b.lists : {}).filter(([item, n]) => /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(item) && Number.isInteger(n) && n > 0 && n <= 100));
  if (Object.keys(lists).length) c.listsBefore = lists;
  // Submitted before the wait: still submitted (the form isn't offered again, and Finish doesn't count it unsent).
  const forms = new Set((lib.steps || []).filter((s) => s.role === 'output').map((s) => s.formId));
  for (const [f, how] of Object.entries(isObj(b.submitted) ? b.submitted : {})) {
    if (!forms.has(f)) continue;
    c.submitted = { ...(c.submitted || {}), [f]: { at, how: how === 'observed' ? 'observed' : 'reported' } };
  }
  const changed = !!b.flow?.version && b.flow.version !== flowVersion(lib);
  const gone = [...(b.done || []), b.step].filter((id) => !steps.has(id)).map((id) => b.names?.[id] || (id === b.step ? b.stepName : '') || id);
  if (changed || gone.length) c.resumed = { changed: true, gone };
  return n;
}
