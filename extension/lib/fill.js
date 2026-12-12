// The fill plan: what "Fill this form" would put in each box, shown before anything touches the page.
// Only settled, valid values are filled; conflicts, missing and invalid values are skipped and listed.
// Pure functions, no browser APIs.
import { fieldState, settled } from './case.js';
import { display, norm, typeOf } from './fields.js';
import { partFits, ruleValue } from './value-rules.js';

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

// From describeForm too: files, the labels of the page's file uploads, which are the person's to attach; present,
// the template's boxes found on the page now (null: not known).
export function buildFillPlan(c, lib, formId, profile, controls = [], resolved = {}, { files = [], present = null } = {}) {
  const byTarget = new Map(controls.map((ctl) => [ctl.selector, ctl]));
  const boxOf = (target) => byTarget.get(target) || byTarget.get(resolved?.[target]);
  const rows = fillItems(profile.fields).map((item) => {
    const { target, value: path } = item;
    const key = String(path).replace(/^CaseData\./, '');
    const def = lib.fields[key];
    const label = boxOf(target)?.label || def?.label || target;
    const here = !present || present.includes(target);
    if (!def) return { target, label, key, status: 'unknown', reason: 'Not a case field' };
    const st = fieldState(c, lib, key);
    if (st.status === 'conflict') return { target, label, key, status: 'conflict', reason: 'Sources disagree: decide first' };
    if (!settled(st.status)) return { target, label, key, status: 'missing', reason: 'Not in the case yet' };
    if (!st.valid) return { target, label, key, status: 'invalid', reason: `Needs fixing: ${st.error}` };
    const clips = st.status === 'manual' ? [] : st.cands.filter((x) => x.n === norm(def, st.value)).flatMap((x) => x.sources);
    const sources = st.status === 'manual' ? [st.worked ? 'changed by you' : 'typed by you'] : st.status === 'worked' ? ['worked out'] : clips.map((id) => c.clips.find((cl) => cl.id === id)?.name).filter(Boolean);
    const row = { target, label, key, value: st.normalised, display: display(def, st.normalised), type: typeOf(def), field: def.label || key, here, sources: st.status === 'resolved' ? ['your choice', ...sources] : sources, clips, status: 'fill', ...(item.page ? { page: item.page } : {}) };
    // The template's own rule for this box: the value it puts, said, or why it is the person's.
    const rule = ruleValue(item, row.value, row.type, row.display);
    if (rule?.refuse) return { ...row, status: 'yourself', reason: rule.refuse };
    return rule ? { ...row, rule, put: rule.value, note: rule.note } : row;
  });
  const covered = new Set(rows.flatMap((r) => [r.target, resolved?.[r.target]].filter(Boolean)));
  const unmatched = controls.filter((ctl) => !covered.has(ctl.selector)).map((ctl) => ({ target: ctl.selector, label: ctl.label }));
  return {
    formId, profile: { id: profile.id, version: profile.version, ...(profile.schema ? { schema: profile.schema } : {}), ...(profile.draft ? { draft: profile.draft } : {}) },
    rows, unmatched, files, sideEffects: lib.forms[formId]?.sideEffects || [],
  };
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
    items: [...kept, ...plan.rows.filter((r) => done.has(r.target)).map((r) => ({ box: r.target, key: r.key, value: r.value, clips: r.clips }))],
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
