// "Fill this form": a dry-run plan first, then values only, then a text report that stays.
import { h, plural, time, announce, describeError } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { ask, checkAccess, currentAccess, pageLogInfo, updateCase } from '../lib/core.js';
import { approvedItems, buildFillPlan, fillPairs, fillProfileForCase, fillRecord, putOf, shapeRows, shownPut } from '../lib/fill.js';
import { fillStale } from '../lib/case.js';
import { logEvent } from '../lib/activity.js';
import { recordFailure } from '../lib/diagnostics.js';
import { Button, Paragraph } from '../ui/components.js';

const STATUS = { conflict: 'Conflict', missing: 'Missing', invalid: 'Needs fixing', unknown: 'Unknown field', yourself: 'Fill it yourself' };

function reportView(record, stale) {
  const r = record.report;
  const list = (title, items, render, open = false) => (items.length ? h('details', { open },
    h('summary', {}, `${title} (${items.length})`),
    h('ul', { class: 'impact' }, items.map((x) => h('li', {}, render(x))))) : null);
  return h('div', { class: 'stack', style: 'gap:6px' },
    h('div', { class: 'diff' },
      h('span', { class: 'pill ok' }, `✓ ${r.filled.length} filled`),
      r.skipped.length ? h('span', { class: 'pill warn' }, `${r.skipped.length} left empty`) : null,
      r.failed.length ? h('span', { class: 'pill bad' }, `✕ ${r.failed.length} failed`) : null,
      r.notHere?.length ? h('span', { class: 'pill warn' }, `${r.notHere.length} on another page`) : null,
      r.unmatched.length ? h('span', { class: 'pill' }, `${r.unmatched.length} not in the template`) : null),
    Paragraph({}, `Filled at ${time(record.at)} with ${record.profile.id} ${record.profile.version}${record.profile.draft ? ' (your draft)' : ''}.`),
    list('Filled', r.filled, (x) => [h('b', {}, x.label), `: ${x.display}`], stale),
    list('Left empty', r.skipped, (x) => [h('b', {}, x.label), `: ${x.reason}`], true),
    list('Failed', r.failed, (x) => [h('b', {}, x.label), `: ${x.reason}`], true),
    list('Not on this page: fill again on the page that has them', r.notHere || [], (x) => x.label, true),
    list('Attach yourself', r.files || [], (x) => x.label, true),
    list('Boxes the template doesn’t fill', r.unmatched, (x) => x.label),
    Paragraph({}, h('b', {}, 'Next: '), 'check the form, complete anything empty, then submit it yourself. Power Loader never submits.'));
}

export function fillBlock(context, form, { main = true } = {}) {
  const { data, lib } = context;
  const c = data.case;
  const record = c.filled[form.id];
  const stale = fillStale(c, lib, form.id);
  return [
    record ? reportView(record, !!stale) : null,
    Button({ class: record || !main ? 'sm' : 'primary big', 'data-key': `fill-${form.id}`, onclick: () => openFillPlan(context, form) }, record ? 'Fill again' : 'Fill this form'),
  ];
}

async function openFillPlan(context, form) {
  const { ui, data, lib, act } = context;
  const profile = fillProfileForCase(lib, form.id);
  if (!profile) { announce('The flow has no template for this form’s boxes'); return; }
  let described;
  try {
    // The site rules and the case's approved hosts, before the form is read and for the address it was read at.
    const layers = await currentAccess({ withHosts: true });
    checkAccess(layers, ui.page.url, 'fill');
    described = await ask(ui.page.id, { type: 'powerloader:describeForm', schema: profile.schema || null, targets: fillPairs(profile.fields).map(([t]) => t) }, { layers });
    checkAccess(layers, described.url, 'fill');
  } catch (e) {
    if (e.name === 'Blocked') await act.blocked?.(e.action, e.rule);
    announce(`Couldn’t read the form: ${describeError(e)}`, { error: true });
    return;
  }
  const controls = [...described.controls, ...described.groups.flatMap((g) => g.controls)];
  const plan = buildFillPlan(data.case, lib, form.id, profile, controls, described.resolved || {}, { files: described.files || [], present: described.present || null });
  // Each value as its box asks for it (a date's day, a name's first name, whole pounds), worked out on the page.
  shapeRows(plan, await ask(ui.page.id, { type: 'powerloader:shapeFill', url: described.url, documentId: described.documentId, plan: { schema: profile.schema || null, items: approvedItems(plan) } }).catch(() => ({})));
  const fillRows = plan.rows.filter((r) => r.status === 'fill' && r.here);
  const later = plan.rows.filter((r) => r.status === 'fill' && !r.here);
  const skipped = plan.rows.filter((r) => r.status !== 'fill');
  const target = { tabId: ui.page.id, url: described.url, documentId: described.documentId, caseId: data.case.id };
  openDialog({
    title: `Fill ${form.name}`, wide: true,
    body: (dlg) => [
      Paragraph({}, `Nothing is put into the page until you choose “Fill ${plural(fillRows.length, 'box', 'boxes')}”. Each box gets exactly the value shown. In a box that offers a list, the item with exactly that value is chosen. Power Loader presses no button or link and never submits.`),
      plan.sideEffects.length ? h('div', { class: 'notice warn' }, h('b', {}, 'This form reacts when boxes change: '), plan.sideEffects.join(' ')) : null,
      fillRows.length ? h('table', { class: 'grid' },
        h('caption', { class: 'sr' }, 'Boxes that will be filled'),
        h('thead', {}, h('tr', {}, h('th', {}, 'Box'), h('th', {}, 'Value'), h('th', {}, 'From'))),
        h('tbody', {}, fillRows.map((r) => h('tr', {}, h('td', {}, r.label), h('td', {}, putOf(r) === r.display ? r.display : [h('b', {}, putOf(r)), ` (${r.note || `from ${r.display}`})`]), h('td', {}, r.sources.join(', ') || '—')))))
        : Paragraph({ class: 'notice warn' }, later.length ? 'None of its boxes is on this page.' : 'Nothing can be filled yet.'),
      later.length ? h('details', {}, h('summary', {}, `Not on this page (${later.length})`),
        Paragraph({ muted: true }, 'Filled with the value shown if they appear once other boxes are answered and take it as it is. Otherwise choose Fill again on the page that has them, to see their values first.'),
        h('ul', { class: 'impact' }, later.map((r) => h('li', {}, h('b', {}, r.label), `${r.page ? ` (page ${r.page})` : ''}: ${shownPut(r)}`)))) : null,
      plan.files.length ? h('div', {}, h('b', {}, 'Attach yourself: '), plan.files.join(', ')) : null,
      skipped.length ? h('div', {}, h('b', {}, `Left empty (${skipped.length})`), h('ul', { class: 'impact' }, skipped.map((r) => h('li', {}, h('b', {}, r.label), `: ${STATUS[r.status]}. ${r.reason}`)))) : null,
      plan.unmatched.length ? h('details', {}, h('summary', {}, `Boxes on the page the template doesn’t fill (${plan.unmatched.length})`), h('ul', { class: 'impact' }, plan.unmatched.map((u) => h('li', {}, u.label)))) : null,
      h('div', { class: 'actions' },
        Button({ onclick: () => dlg.close() }, 'Cancel'),
        Button({
          variant: 'primary', disabled: !fillRows.length,
          onclick: async () => {
            dlg.close();
            await applyPlan(form, plan, target, act);
            act.refresh();
          },
        }, `Fill ${plural(fillRows.length, 'box', 'boxes')}`)),
    ],
  });
}

// The rules are read again when the plan is applied: a change in Settings since the plan was made applies.
async function applyPlan(form, plan, target, act) {
  try {
    const layers = await currentAccess({ withHosts: true });
    checkAccess(layers, target.url, 'fill');
    const report = await ask(target.tabId, { type: 'powerloader:fill', url: target.url, documentId: target.documentId, plan: { schema: plan.profile.schema || null, items: approvedItems(plan) } }, { layers });
    let record;
    await updateCase(target.caseId, (c, l) => {
      // A form of more than one page keeps what was filled on its other pages.
      record = fillRecord(plan, report, undefined, c.filled[form.id] || null);
      c.filled[form.id] = record;
      logEvent(c, 'fill_form', { page: pageLogInfo(l, { url: target.url, formId: form.id }), detail: `${form.id} · ${record.report.filled.length} filled, ${record.report.skipped.length} left empty${record.report.failed.length ? `, ${record.report.failed.length} failed` : ''}` });
    });
    const here = report.filled.length;
    const later = record.report.notHere.length;
    announce(`Filled ${plural(here, 'box', 'boxes')}${record.report.failed.length ? `; ${record.report.failed.length} failed` : ''}${later ? `; ${later} on another page: fill again there` : ''}. Check the form before you submit it.`);
  } catch (e) {
    if (e.name === 'Blocked') await act?.blocked?.(e.action, e.rule);
    else if (e.name !== 'CaseEnded') void recordFailure('fill');
    announce(e.name === 'CaseEnded' ? 'That case has ended' : `Filling failed: ${describeError(e)}`, { error: true });
  }
}
