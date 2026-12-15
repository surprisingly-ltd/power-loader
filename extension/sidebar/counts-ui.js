// Visit counts in the sidebar (lib/counts.js, docs/plans/graph-procedures.md "Visit counts"): the caseworker's choice
// to count, with what it is for and what it never holds, and each export shown whole before it is saved.
import { announce, h, plural } from '../ui/dom.js';
import { Button, Paragraph } from '../ui/components.js';
import { openDialog } from '../ui/dialog.js';
import { saveFile } from '../ui/download.js';
import { saveSettings } from '../lib/core.js';
import { mutateStorage } from '../lib/storage.js';
import { KEEP_MONTHS, MIN_COUNT, countsAvailable, countsOn, exportCounts, newCountsId, withoutSaved } from '../lib/counts.js';

/** What counting is for, and what it never holds: said where the caseworker chooses, and in each export. */
export const COUNTS_ABOUT = [
  'For each graph procedure you work through, Power Loader counts how often each of its steps is reached, and whether it was done with Power Loader or by hand. Exported beside the flows you ground, and added up with other people’s, the counts show which routes, steps and systems are used most, and where automation would help most.',
  `Never counted: any value, case reference, address, time or anything you type, or which case did what. Only finished cases are counted, only the month is kept, and anything counted fewer than ${MIN_COUNT} times is left out of what you export. Nothing is sent anywhere: you choose when to save a file, and you see all of it first. Each file has a random name, new each time. Counts not saved within ${KEEP_MONTHS} months, and all of them when you stop counting, are deleted.`,
];

/**
 * The counts file, every procedure's, shown whole; saved if the caseworker chooses, and then what it held is taken off
 * this computer, so the next file has only the cases after it and no case is counted twice.
 */
export function exportCountsDialog(counts) {
  const snapshot = structuredClone(counts || null);
  const id = newCountsId();
  const doc = exportCounts(snapshot, id);
  if (!doc) { announce(`Nothing to save yet: a procedure needs ${MIN_COUNT} finished cases`); return; }
  const procs = Object.values(doc.procedures);
  const months = [...new Set(procs.flatMap((p) => p.months))].sort();
  const name = `power-loader-counts-${id}.json`;
  const text = JSON.stringify(doc, null, 2);
  openDialog({
    title: 'Save visit counts', wide: true,
    body: (dlg) => [
      Paragraph({}, `${plural(procs.reduce((n, p) => n + p.cases, 0), 'finished case')} of ${plural(procs.length, 'procedure')}, in ${months.join(', ')}. This is the whole file, saved as `, h('b', {}, name), '. Read it before you share it.'),
      Paragraph({ muted: true }, COUNTS_ABOUT[1]),
      Paragraph({ muted: true }, 'Once it is saved, these counts are taken off this computer: the next file holds only the cases after this one, so no case is counted twice. Counts left out as too few go with them, so a file a month keeps more than a file a week.'),
      h('pre', { class: 'json', tabindex: '0', 'aria-label': 'File contents', 'data-key': 'counts-preview' }, text.slice(0, 50000)),
      h('div', { class: 'actions' },
        Button({ icon: 'close', onclick: () => dlg.close() }, 'Close'),
        Button({
          icon: 'download', variant: 'primary', 'data-key': 'counts-save',
          onclick: async () => {
            try {
              await saveFile(name, text, 'application/json');
            } catch { announce('Not saved: the counts are kept'); return; }
            await mutateStorage(({ visitCounts }) => ({ patch: { visitCounts: withoutSaved(visitCounts, snapshot) } }), ['visitCounts']);
            dlg.close();
            announce(`Saved ${name}; those counts are taken off this computer`);
          },
        }, 'Save file')),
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
      onchange: async (e) => {
        const on = e.target.checked;
        await saveSettings({ visitCounts: on });
        // Off: the counts kept on this computer go too.
        if (!on) await mutateStorage(() => ({ patch: { visitCounts: null } }), ['visitCounts']);
        announce(on ? 'Counting the steps you take' : 'Not counting the steps you take; counts kept are deleted');
        act.refresh();
      },
    }), h('span', {}, 'Count the steps I take, to help improve the process')),
    COUNTS_ABOUT.map((t) => Paragraph({ muted: true }, t)),
    procs.length ? h('ul', { class: 'plain stack', style: 'gap:4px', 'data-key': 'counts-kept' }, procs.map(([id, p]) => h('li', {}, `${p.name || id}: ${plural(p.cases, 'case')} since the last file`))) : null,
    procs.length ? Button({ icon: 'download', size: 's', 'data-key': 'counts-export', style: 'align-self:flex-start', onclick: () => { exportCountsDialog(data.visitCounts); } }, 'Save counts…') : null);
}
