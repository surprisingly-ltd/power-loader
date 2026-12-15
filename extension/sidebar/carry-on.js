// Carrying on by itself in a graph flow (docs/plans/graph-procedures.md, "Auto-advance"): on a grounded stretch the
// open step's Next or Go to runs by itself after a short pause, so the caseworker is asked only where a person is
// needed (lib/journey.js runsByItself()). Each render says what it would run; a timer runs it only if the next
// render still says the same. The same action twice in a case means nothing moved on: it stops, and says so.
import { announce, h } from '../ui/dom.js';
import { Button } from '../ui/components.js';
import { saveSettings } from '../lib/core.js';
import { identityWarnings } from '../lib/case.js';

/** How long the open step shows before it runs by itself: long enough to see, and to press Stop. */
export const CARRY_ON_MS = 1200;

// ran: the actions run by themselves, by case and round (a second round after Go back carries on again).
// stopped: cases stopped in this sidebar until the case's own mark (c.carryOnStopped) is saved. drawn: whether the
// steps card asked to carry on in this render (endDraw() holds it when not). where: what the sidebar shows now
// (setCarryOnWhere()), checked again when the timer fires.
const state = { ran: new Set(), stopped: new Set(), timer: null, key: null, run: null, drawn: false, where: () => ({}) };

/**
 * Is carrying on by itself on for this case: the setting (on unless turned off), not stopped in this case (saved
 * with it, so it holds across a reload or another case), and no "This may be a different person" unconfirmed.
 */
export const carryingOn = (data) => data.settings?.autoAdvance !== false && !!data.case && !stoppedIn(data.case)
  && !identityWarnings(data.case).length;

const stoppedIn = (c) => c.carryOnStopped === true || state.stopped.has(c.id);
const roundOf = (c) => (Array.isArray(c?.rounds) ? c.rounds.length : 0);
const keyOf = (a) => [a.kind, a.stepId, a.nextId || '', a.url || ''].join('|');

/** Forget what is scheduled: the open step no longer runs by itself. */
export function holdCarryOn() {
  clearTimeout(state.timer);
  state.timer = null;
  state.key = null;
}

/** What the sidebar shows now: { caseId, pageId, ended }. Set once by the sidebar; the timer checks it again. */
export function setCarryOnWhere(fn) { state.where = fn; }

/** At the start of a render: nothing has asked to carry on yet. */
export function beginDraw() { state.drawn = false; }

/** At the end of a render: the steps card didn't ask to carry on (not drawn, another tab, no case), so nothing runs. */
export function endDraw() { if (!state.drawn) holdCarryOn(); }

/** The case is gone (finished, discarded, deleted): nothing of it runs, and nothing of it is kept here. */
export function resetCarryOn() {
  holdCarryOn();
  state.ran.clear();
  state.stopped.clear();
}

/**
 * The open step's action runs by itself (called on each render with what it would run): scheduled once, run after
 * CARRY_ON_MS if still the same, in the same case, on the same page, with the case not ended. Returns 'soon', or
 * 'stopped' when the same action came round again in the same round: then stop(c) saves the stop with the case.
 */
export function carryOn(c, a, { stop = () => {} } = {}) {
  state.drawn = true;
  const key = `${roundOf(c)}|${keyOf(a)}`;
  const ranKey = `${c.id}|${key}`;
  state.run = a.run;
  if (state.key === key && state.timer) return 'soon';
  if (state.ran.has(ranKey)) {
    holdCarryOn();
    state.stopped.add(c.id);
    stop(c);
    announce('Stopped carrying on by itself: the same step came round again. Carry on from here yourself.');
    return 'stopped';
  }
  holdCarryOn();
  state.key = key;
  const at = state.where();
  state.timer = setTimeout(() => {
    state.timer = null;
    const now = state.where();
    if (state.key !== key || state.stopped.has(c.id) || now.ended || now.caseId !== c.id || now.pageId !== at.pageId) { state.key = null; return; }
    state.key = null;
    state.ran.add(ranKey);
    announce(`Carrying on by itself: ${a.label}`);
    state.run?.();
  }, CARRY_ON_MS);
  return 'soon';
}

/** The line under the open step while it is about to run by itself, with Stop; or, stopped, a way to start again. */
export function carryOnNotice(context, a, { soon }) {
  const { data, act } = context;
  if (!data.case) return null;
  const id = data.case.id;
  if (stoppedIn(data.case)) {
    return h('div', { class: 'notice', 'data-key': 'carry-on-stopped' },
      'Not carrying on by itself in this case. ',
      Button({
        variant: 'link', size: 's', 'data-key': 'carry-on-resume',
        onclick: () => {
          state.stopped.delete(id);
          for (const k of [...state.ran]) if (k.startsWith(`${id}|`)) state.ran.delete(k);
          announce('Carrying on by itself again');
          void act.update((cs) => { delete cs.carryOnStopped; });
        },
      }, 'Carry on by itself again'));
  }
  if (!soon || !a) return null;
  return h('div', { class: 'notice', 'data-key': 'carry-on', role: 'status' },
    `Grounded: ${a.label} by itself… `,
    Button({
      variant: 'link', size: 's', 'data-key': 'carry-on-stop',
      onclick: () => {
        holdCarryOn();
        state.stopped.add(id);
        announce('Stopped: carry on from here yourself');
        act.render();
        void act.update((cs) => { cs.carryOnStopped = true; });
      },
    }, 'Stop'));
}

/** Settings: the switch, on unless turned off; for graph flows only. */
export function carryOnSetting({ data, act }) {
  const on = data.settings?.autoAdvance !== false;
  return h('label', { class: 'check' }, h('input', {
    type: 'checkbox', 'data-key': 'auto-advance', checked: on,
    onchange: async (e) => { await saveSettings({ autoAdvance: e.target.checked }); announce(e.target.checked ? 'Graph flows carry on by themselves where they are grounded' : 'Graph flows wait for you at every step'); act.refresh(); },
  }), h('span', {}, 'In a flow made from a graph procedure, carry on by itself through steps already grounded'));
}
