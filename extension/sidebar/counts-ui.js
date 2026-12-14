// Visit counts in the sidebar (lib/counts.js, docs/plans/graph-procedures.md "Visit counts"): the caseworker's choice
// to count, with what it is for and what it never holds, and each export shown whole before it is saved.
import { announce, h, plural } from '../ui/dom.js';
import { Button, Paragraph } from '../ui/components.js';
import { openDialog } from '../ui/dialog.js';
import { saveFile } from '../ui/download.js';
import { saveSettings } from '../lib/core.js';
import { MIN_COUNT, countsAvailable, countsOn, exportCounts } from '../lib/counts.js';

/** What counting is for, and what it never holds: said where the caseworker chooses, and in each export. */
export const COUNTS_ABOUT = [
  'For each graph procedure you work through, Power Loader counts how often each of its steps is reached, and whether it was done with Power Loader or by hand. Exported beside the flows you ground, and added up with other people’s, the counts show which routes, steps and systems are used most, and where automation would help most.',
  `Never counted: any value, case reference, address, time or anything you type, or which case did what. Only finished cases are counted, only the month is kept, and anything counted fewer than ${MIN_COUNT} times is left out of what you export. Nothing is sent anywhere: you choose when to save a file, and you see all of it first.`,
];

/** The counts file for a procedure, shown whole, then saved if the caseworker chooses. */
export function exportCountsDialog(counts, procedureId) {
  const doc = exportCounts(counts, procedureId);
  if (!doc) { announce('Nothing counted for this procedure yet'); return; }
  const name = `power-loader-counts-${procedureId}-${doc.months.at(-1) || 'none'}.json`;
  const text = JSON.stringify(doc, null, 2);
  openDialog({
    title: 'Save visit counts', wide: true,
    body: (dlg) => [
      Paragraph({}, `${plural(doc.cases, 'finished case')} of ${doc.procedure.name || doc.procedure.id}, in ${doc.months.join(', ') || 'no month'}. This is the whole file, saved as `, h('b', {}, name), '. Read it before you share it.'),
      Paragraph({ muted: true }, COUNTS_ABOUT[1]),
      h('pre', { class: 'json', tabindex: '0', 'aria-label': 'File contents', 'data-key': 'counts-preview' }, text.slice(0, 50000)),
      h('div', { class: 'actions' },
        Button({ icon: 'close', onclick: () => dlg.close() }, 'Close'),
        Button({ icon: 'download', variant: 'primary', 'data-key': 'counts-save', onclick: async () => { await saveFile(name, text, 'application/json'); dlg.close(); announce(`Saved ${name}`); } }, 'Save file')),
    ],
  });
}

/** The Settings card's contents: nothing when the build or the organisation switched counting off. */
export function countsSettings({ data, act }) {
  if (!countsAvailable(data.policy)) return null;
  const on = countsOn(data.settings, data.policy);
  const procs = Object.entries(data.visitCounts?.procedures || {});
  return h('div', { class: 'stack', style: 'gap:6px', 'data-key': 'visit-counts' },
    h('label', { class: 'check' }, h('input', {
      type: 'checkbox', 'data-key': 'visit-counts-on', checked: on,
      onchange: async (e) => { await saveSettings({ visitCounts: e.target.checked }); announce(e.target.checked ? 'Counting the steps you take' : 'Not counting the steps you take'); act.refresh(); },
    }), h('span', {}, 'Count the steps I take, to help improve the process')),
    COUNTS_ABOUT.map((t) => Paragraph({ muted: true }, t)),
    procs.length ? h('ul', { class: 'plain stack', style: 'gap:4px' }, procs.map(([id, p]) => h('li', { class: 'row', style: 'gap:6px' },
      h('span', {}, `${p.name || id}: ${plural(p.cases, 'case')}`),
      Button({ variant: 'link', size: 's', 'data-key': `counts-export-${id}`, onclick: () => exportCountsDialog(data.visitCounts, id) }, 'Save counts…')))) : null);
}
