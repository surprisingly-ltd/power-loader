// The fill plan: what "Fill this form" would put in each box, shown before anything touches the page.
// Only settled, valid values are filled; conflicts, missing and invalid values are skipped and listed.
// Pure functions, no browser APIs.
import { fieldState, settled } from './case.js';
import { display, norm, typeOf } from './fields.js';
import { partFits, ruleValue } from './value-rules.js';
import { isList, itemOf, itemPlural, itemWords, listsShort, rowsOf } from './lists.js';

// The fill profile for a form, from the case's library (its flow's set).
export function fillProfileForCase(lib, formId) {
  const form = lib.forms[formId];
  return lib.fill.find((p) => p.id === form?.fill) || lib.fill.find((p) => p.form?.id === formId) || null;
}

/**
 * plan: { formId, profile: { id, version, draft? }, rows: [Row], unmatched: [{ target, label }], files: [label], sideEffects }
 * Row: { target, label, key, value, display, type, field, here, sources: [clip name], status: 'fill' | 'conflict' | 'missing' | 'invalid' | 'unknown' | 'yourself', reason? }
 * here: the box is on the page now (false: on another page of the form, or shown only once another is answered;
 * known only when present is given). shapeRows() adds put and note: the value exactly as its box will take it.
 * controls: the page's boxes (describeForm), to label rows and list boxes the profile doesn't cover. resolved:
 * { target: control selector } from describeForm, for a template that names a box another way than the form does.
 */
// A fill template's fields as [target, value]: an object of them (powerloader-profile/1) or a list of
// { target, value } (powerloader-profile/2), as lib/extract.js fillEntries().
export const fillPairs = (fields) => (Array.isArray(fields) ? fields.filter((f) => f && typeof f === 'object').map((f) => [f.target, f.value]) : Object.entries(fields || {}));
// The same as items: { target, value } and, in a /3 template, how its value goes in (part, round, map) and its page.
export const fillItems = (fields) => (Array.isArray(fields) ? fields.filter((f) => f && typeof f === 'object').map((f) => ({ ...f }))
  : Object.entries(fields || {}).map(([target, value]) => ({ target, value })));

// What the template says about a box's value (powerloader-profile/3): only then is a value split, rounded or
// translated (lib/value-rules.js ruleValue()). Without a rule, the page's own reading of the box decides, and refuses
// what isn't plain (lib/agent.js shape()).
export { partFits, ruleValue };

// ------------------------------------------------------------------ a list's rows (lib/lists.js)
// A template's `lists` (powerloader-profile/2): { source: "CaseData.<item>", rows: a locator for the form's rows,
// fields: [{ target: "row.…", value: ".<key>" }] }. The case's rows of the item go in the form's rows, in order, the
// first in the first: each box is the rows locator's nth row, then the target past its row.

/** The item a template's list fills, from its source. */
export const listItem = (l) => String(l?.source || '').replace(/^CaseData\./, '');
/** A row item's case field: .key (or CaseData.key). */
export const rowKey = (f) => String(f?.value || '').replace(/^(CaseData)?\./, '');
/** A row box in the form's nth row (from 0): the rows locator, that row, and the box within it. */
export const rowTarget = (rows, target, n) => `${rows}.nth(${n})${String(target).replace(/^(row|item)(?=\.)/, '')}`;
const listsOfProfile = (profile) => (Array.isArray(profile?.lists) ? profile.lists.filter((l) => l && typeof l.rows === 'string' && Array.isArray(l.fields)) : []);

/** Every box a template fills for this case: its fields', and its lists' for each of the case's rows. */
export function fillTargets(c, lib, profile) {
  const out = fillPairs(profile.fields).map(([t]) => t);
  for (const l of listsOfProfile(profile)) {
    const n = rowsOf(c, listItem(l)).length;
    for (let i = 0; i < n; i++) for (const f of fillItems(l.fields)) out.push(rowTarget(l.rows, f.target, i));
  }
  return out;
}

// From describeForm too: files, the labels of the page's file uploads, which are the person's to attach; present,
// the template's boxes found on the page now (null: not known).
export function buildFillPlan(c, lib, formId, profile, controls = [], resolved = {}, { files = [], present = null } = {}) {
  const byTarget = new Map(controls.map((ctl) => [ctl.selector, ctl]));
  const boxOf = (target) => byTarget.get(target) || byTarget.get(resolved?.[target]);
  // Named patterns (/4): the template's own, or the flow's it was made in.
  const patterns = { ...(lib.patterns || {}), ...(profile.patterns || {}) };
  const rows = fillItems(profile.fields).map((item) => {
    const { target, value: path } = item;
    const key = String(path).replace(/^CaseData\./, '');
    const def = lib.fields[key];
    const label = boxOf(target)?.label || def?.label || target;
    const here = !present || present.includes(target);
    if (!def) return { target, label, key, status: 'unknown', reason: 'Not a case field' };
    if (isList(def)) return { target, label, key, status: 'yourself', reason: `It is one for each ${itemWords(def.each)}, and the template fills it as one box` };
    const st = fieldState(c, lib, key);
    if (st.status === 'conflict') return { target, label, key, status: 'conflict', reason: 'Sources disagree: decide first' };
    if (!settled(st.status)) return { target, label, key, status: 'missing', reason: 'Not in the case yet' };
    if (!st.valid) return { target, label, key, status: 'invalid', reason: `Needs fixing: ${st.error}` };
    const clips = st.status === 'manual' ? [] : st.cands.filter((x) => x.n === norm(def, st.value)).flatMap((x) => x.sources);
    const sources = st.status === 'manual' ? [st.worked ? 'changed by you' : 'typed by you'] : st.status === 'worked' ? ['worked out'] : st.status === 'set' ? ['set by the procedure'] : clips.map((id) => c.clips.find((cl) => cl.id === id)?.name).filter(Boolean);
    const row = { target, label, key, value: st.normalised, display: display(def, st.normalised), type: typeOf(def), field: def.label || key, here, sources: st.status === 'resolved' ? ['your choice', ...sources] : sources, clips, status: 'fill', ...(item.page ? { page: item.page } : {}) };
    // The template's own rule for this box: the value it puts, said, or why it is the person's.
    const rule = ruleValue(item, row.value, row.type, row.display, patterns);
    if (rule?.refuse) return { ...row, status: 'yourself', reason: rule.refuse };
    return rule ? { ...row, rule, put: rule.value, note: rule.note } : row;
  });
  for (const l of listsOfProfile(profile)) rows.push(...listRows(c, lib, l, { boxOf, present, patterns }));
  const covered = new Set(rows.flatMap((r) => [r.target, resolved?.[r.target]].filter(Boolean)));
  const unmatched = controls.filter((ctl) => !covered.has(ctl.selector)).map((ctl) => ({ target: ctl.selector, label: ctl.label }));
  return {
    formId, profile: { id: profile.id, version: profile.version, ...(profile.schema ? { schema: profile.schema } : {}), ...(profile.draft ? { draft: profile.draft } : {}) },
    rows, unmatched, files, sideEffects: lib.forms[formId]?.sideEffects || [],
  };
}

// A list's rows as plan rows, one a box of each of the case's rows; all left to the caseworker when the form has fewer
// rows than the case (its last row's boxes aren't on the page).
function listRows(c, lib, l, { boxOf, present, patterns }) {
  const item = listItem(l);
  const rows = rowsOf(c, item);
  const items = fillItems(l.fields);
  // Fewer rows than before a wait: the form waits for all of them, as a total does.
  const short = listsShort(c)[item];
  const out = rows.flatMap((r, i) => items.map((f) => {
    const target = rowTarget(l.rows, f.target, i);
    const key = rowKey(f);
    const def = lib.fields[key];
    const label = boxOf(target)?.label || `${def?.label || key} (${itemWords(item)} ${i + 1})`;
    const base = { target, label, key, row: { item, id: r.id }, here: !present || present.includes(target) };
    if (!def || itemOf(lib, key) !== item) return { ...base, status: 'unknown', reason: `Not a value of each ${itemWords(item)}` };
    if (short) return { ...base, status: 'missing', reason: `Waits until all ${short} ${itemPlural(item)} are noted again` };
    const st = fieldState(c, lib, key).rows.find((x) => x.rowId === r.id);
    if (!st || st.value == null) return { ...base, status: 'missing', reason: 'Not in the case yet' };
    if (!st.valid) return { ...base, status: 'invalid', reason: `Needs fixing: ${st.error}` };
    const clips = st.from && st.from !== 'typed' ? [st.from] : [];
    const sources = st.from === 'typed' ? ['typed by you'] : clips.map((id) => c.clips.find((cl) => cl.id === id)?.name || (c.rounds || []).flatMap((x) => x.clips || []).find((cl) => cl.id === id)?.name).filter(Boolean);
    const row = { ...base, value: st.normalised, display: display(def, st.normalised), type: typeOf(def), field: def.label || key, sources, clips, status: 'fill' };
    const rule = ruleValue(f, row.value, row.type, row.display, patterns);
    if (rule?.refuse) return { ...row, status: 'yourself', reason: rule.refuse };
    return rule ? { ...row, rule, put: rule.value, note: rule.note } : row;
  }));
  // The form has fewer rows than the case: the caseworker fills them, never some people and not others.
  const last = out.slice(-items.length);
  if (present && rows.length && last.some((x) => !present.includes(x.target))) {
    return out.map((x) => ({ ...x, status: 'yourself', reason: `The form has fewer rows than the case’s ${rows.length} ${itemPlural(item)}: fill them yourself` }));
  }
  return out;
}

// What is sent to the page: only the boxes the plan fills, each with its field's type, label and key, so the page
// puts a value in the shape its box asks for (lib/agent.js shape()), and put: the value the plan shows for it, the
// only value the page fills it with (a box not on the page when the plan was made: its value as the case holds it).
// A value the template's rule made (ruled) is put as it is: the page doesn't reshape it again.
export const approvedItems = (plan) => plan.rows.filter((r) => r.status === 'fill')
  .map((r) => ({ target: r.target, value: r.rule ? r.rule.value : r.value, type: r.type, field: r.field, key: r.key, put: r.put ?? String(r.value), ...(r.rule ? { ruled: true } : {}) }));

// The value a row puts in its box, exactly, and how the person sees it: the case's value when they differ.
export const putOf = (r) => r.put ?? String(r.value);
export const shownPut = (r, note = r.note) => (putOf(r) === r.display ? r.display : `${putOf(r)} (${note || `from ${r.display}`})`);

/**
 * The plan with each value exactly as its box will be filled, from the page (powerloader:shapeFill): { target:
 * { value, note } | { refuse } }. A box that can't take the value as the box asks for it is the person's to fill,
 * with the reason (status 'yourself').
 */
export function shapeRows(plan, shaped) {
  shaped = shaped || {};
  plan.rows = plan.rows.map((r) => {
    const s = r.status === 'fill' ? shaped[r.target] : null;
    if (!s) return r;
    if (s.refuse) return { ...r, status: 'yourself', reason: s.refuse };
    const note = [r.rule?.note, s.note].filter(Boolean).join('; ');
    return { ...r, put: s.value, ...(note ? { note } : {}) };
  });
  return plan;
}

// The kept record of a fill: the text report the sidebar shows, and what went where (for "check again").
// previous: the form's record from an earlier fill with the same template, on another page of the form (a Continue
// away): what it filled there is kept, so a form of two pages, filled on each, is one record.
export function fillRecord(plan, report, at = new Date().toISOString(), previous = null) {
  const failed = new Map(report.failed.map((f) => [f.target, f.reason]));
  const done = new Map(report.filled.map((f) => [f.target, f]));
  const notHere = new Set((report.notHere || []).map((f) => f.target));
  const same = previous && previous.profile?.id === plan.profile.id && previous.profile?.version === plan.profile.version;
  // An earlier page's boxes: filled then, and not on this page now.
  const kept = same ? (previous.items || []).filter((i) => notHere.has(i.box) && !done.has(i.box)) : [];
  const keptBoxes = new Set(kept.map((i) => i.box));
  const keptReport = same ? (previous.report.filled || []).filter((f) => f.box && keptBoxes.has(f.box)) : [];
  const shown = (r) => { const d = done.get(r.target); return shownPut({ ...r, put: d.put ?? (r.rule ? r.rule.value : String(r.value)) }, [r.rule?.note, d.note].filter(Boolean).join('; ') || undefined); };
  return {
    at, profile: plan.profile,
    items: [...kept, ...plan.rows.filter((r) => done.has(r.target)).map((r) => ({ box: r.target, key: r.key, value: r.value, clips: r.clips, ...(r.row ? { row: r.row } : {}) }))],
    report: {
      filled: [...keptReport, ...plan.rows.filter((r) => done.has(r.target)).map((r) => ({ box: r.target, label: r.label, display: shown(r) }))],
      skipped: plan.rows.filter((r) => r.status !== 'fill').map((r) => ({ label: r.label, reason: r.status === 'yourself' ? `Fill it yourself: ${r.reason[0].toLowerCase()}${r.reason.slice(1)}` : r.reason })),
      failed: plan.rows.filter((r) => failed.has(r.target)).map((r) => ({ label: r.label, reason: failed.get(r.target) })),
      notHere: plan.rows.filter((r) => notHere.has(r.target) && !keptBoxes.has(r.target)).map((r) => ({ label: r.label })),
      unmatched: plan.unmatched.map((u) => ({ label: u.label })),
      files: (plan.files || []).map((label) => ({ label })),
    },
  };
}
