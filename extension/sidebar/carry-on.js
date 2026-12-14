// Carrying on by itself in a graph flow (docs/plans/graph-procedures.md, "Auto-advance"): on a grounded stretch the
// open step's Next or Go to runs by itself after a short pause, so the caseworker is asked only where a person is
// needed (lib/journey.js runsByItself()). Each render says what it would run; a timer runs it only if the next
// render still says the same. The same action twice in a case means nothing moved on: it stops, and says so.
import { announce, h } from '../ui/dom.js';
import { Button } from '../ui/components.js';
import { saveSettings } from '../lib/core.js';

/** How long the open step shows before it runs by itself: long enough to see, and to press Stop. */
export const CARRY_ON_MS = 1200;

const state = { caseId: null, ran: new Set(), stopped: null, timer: null, key: null, run: null };

/** Is carrying on by itself on for this case: the setting (on unless turned off), and not stopped in it. */
export const carryingOn = (data) => data.settings?.autoAdvance !== false && !!data.case && state.stopped !== data.case.id;

const keyOf = (a) => [a.kind, a.stepId, a.nextId || '', a.url || ''].join('|');

/** Forget what is scheduled: the open step no longer runs by itself. */
export function holdCarryOn() {
  clearTimeout(state.timer);
  state.timer = null;
  state.key = null;
}

/**
 * The open step's action runs by itself (called on each render with what it would run): scheduled once, run after
 * CARRY_ON_MS if still the same. Returns 'soon', or 'stopped' when the same action came round again.
 */
export function carryOn(caseId, a) {
  if (state.caseId !== caseId) Object.assign(state, { caseId, ran: new Set(), stopped: null });
  const key = keyOf(a);
  state.run = a.run;
  if (state.key === key) return 'soon';
  if (state.ran.has(key)) {
    holdCarryOn();
    state.stopped = caseId;
    announce('Stopped carrying on by itself: the same step came round again. Carry on from here yourself.');
    return 'stopped';
  }
  holdCarryOn();
  state.key = key;
  state.timer = setTimeout(() => {
    if (state.key !== key || state.stopped === caseId) return;
    state.key = null;
    state.ran.add(key);
    announce(`Carrying on by itself: ${a.label}`);
    state.run?.();
  }, CARRY_ON_MS);
  return 'soon';
}

/** The line under the open step while it is about to run by itself, with Stop; or, stopped, a way to start again. */
export function carryOnNotice(context, a, { soon }) {
  const { data, act } = context;
  if (!data.case) return null;
  if (state.stopped === data.case.id) {
    return h('div', { class: 'notice', 'data-key': 'carry-on-stopped' },
      'Not carrying on by itself in this case. ',
      Button({ variant: 'link', size: 's', 'data-key': 'carry-on-resume', onclick: () => { Object.assign(state, { stopped: null, ran: new Set() }); announce('Carrying on by itself again'); act.render(); } }, 'Carry on by itself again'));
  }
  if (!soon || !a) return null;
  return h('div', { class: 'notice', 'data-key': 'carry-on', role: 'status' },
    `Grounded: ${a.label} by itself… `,
    Button({ variant: 'link', size: 's', 'data-key': 'carry-on-stop', onclick: () => { holdCarryOn(); state.stopped = data.case.id; announce('Stopped: carry on from here yourself'); act.render(); } }, 'Stop'));
}

/** Settings: the switch, on unless turned off; for graph flows only. */
export function carryOnSetting({ data, act }) {
  const on = data.settings?.autoAdvance !== false;
  return h('label', { class: 'check' }, h('input', {
    type: 'checkbox', 'data-key': 'auto-advance', checked: on,
    onchange: async (e) => { await saveSettings({ autoAdvance: e.target.checked }); announce(e.target.checked ? 'Graph flows carry on by themselves where they are grounded' : 'Graph flows wait for you at every step'); act.refresh(); },
  }), h('span', {}, 'In a flow made from a graph procedure, carry on by itself through steps already grounded'));
}
