// Small DOM helpers shared by every Power Loader page. h() describes an element (a Preact virtual node, not
// the element itself) and rerender() draws a region from those descriptions with Preact, which changes only
// what differs: elements that stay the same are kept, so focus, selection, scroll, a spinner's turn, a text
// selection and an open <details> survive a re-render.
import { h as createElement, render, Component, Fragment, createRef } from '../vendor/preact/preact.mjs';
import { Button, Paragraph } from './components.js';

export { createRef, Fragment };

/**
 * h(tag, attrs, ...children): attributes as in HTML (class, for, aria-*, data-*), on* handlers in lower case
 * (onclick), and DOM properties (value, checked, disabled) as values. A data-key is also the element's Preact
 * key, so an element keeps its identity among its siblings when others come and go. ref: createRef() gives
 * the element itself once it is drawn. Children are strings, numbers, other h() results, or arrays of them;
 * null, undefined and false draw nothing. HTML is never written: dangerouslySetInnerHTML throws.
 */
export function h(tag, attrs, ...children) {
  const props = attrs ? { ...attrs } : {};
  // Preact's one way to write HTML (its only innerHTML, which web-ext lint notes in vendor/preact): never used.
  if ('dangerouslySetInnerHTML' in props) throw new Error('h(): dangerouslySetInnerHTML is not allowed');
  if (props.key === undefined && props['data-key'] != null) props.key = props['data-key'];
  return createElement(tag, props, ...children);
}

class Memo extends Component {
  shouldComponentUpdate(next) { return next.deps !== this.props.deps; }
  render({ draw }) { return draw(); }
}

/**
 * memo(deps, draw): what draw() returns, drawn again only when deps isn't the same value (===) as the last time,
 * so a big part of a page that a redraw seldom changes isn't described and compared again each time. The
 * handlers in it are the ones from when it was last drawn: they mustn't rely on anything deps doesn't cover.
 */
// key: drawn anew (its controls too) when it changes, as after a save that failed.
export const memo = (deps, draw, key = undefined) => createElement(Memo, { deps, draw, key });

// Typing that hasn't been saved yet, by input key. Inputs created with draftInput() read and write it,
// so re-rendering a region never loses what someone is typing.
export const drafts = new Map();

export function draftInput(key, attrs = {}, tag = 'input') {
  const value = drafts.has(key) ? drafts.get(key) : attrs.value ?? '';
  return h(tag, { ...attrs, 'data-key': key, value, oninput: (e) => { drafts.set(key, e.target.value); attrs.oninput?.(e); } });
}

export function clearDraft(key) { drafts.delete(key); }

// Where focus goes in a region when the control that had it is gone after a re-render, by region.
const fallbacks = new WeakMap();

/**
 * Say where focus goes in a region when the focused control isn't there after a re-render (it was removed,
 * or is disabled now): fn() returns the element, or null to leave it. Without one, focus is lost to <body>,
 * and a screen reader is left at the top of the page with nothing said.
 */
export function focusFallback(region, fn) { fallbacks.set(region, fn); }

// Regions Preact has drawn: the first draw empties what the page's HTML put there (a loading message).
const drawn = new WeakSet();

/**
 * Draw a region's contents. Preact keeps the elements that are still there, so focus, typing, selection
 * and scroll stay as they were. When the focused control was replaced by another with the same data-key (or
 * id), focus moves to that one; when it is gone, to the region's fallback (focusFallback()), and only while
 * this document has focus: never away from a web page the person is on.
 */
export function rerender(region, ...children) {
  const active = document.activeElement;
  const inside = active && region.contains(active) && active !== region;
  const hadFocus = inside && (typeof document.hasFocus !== 'function' || document.hasFocus());
  const key = inside ? active.getAttribute('data-key') || active.id : null;
  const selection = inside && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  if (!drawn.has(region)) { region.replaceChildren(); drawn.add(region); }
  render(h(Fragment, null, ...children), region);
  // Focus is fine where it is unless the control it was on has gone, or is disabled now.
  const usable = (el) => el && el.isConnected && region.contains(el) && el !== region && !el.disabled;
  if (!inside || usable(active)) return;
  const next = key && (region.querySelector(`[data-key="${CSS.escape(key)}"]`) || (active.id && region.querySelector(`#${CSS.escape(active.id)}`)));
  if (usable(next)) {
    next.focus({ preventScroll: true });
    if (selection && typeof next.setSelectionRange === 'function') { try { next.setSelectionRange(...selection); } catch { /* not a text input */ } }
  }
  if (!hadFocus || usable(document.activeElement)) return;
  fallbacks.get(region)?.()?.focus();
}

/**
 * Put words in a status line after it is drawn, as an action goes on: the element with this data-key, drawn
 * with no children (so a re-render leaves its words alone). Nothing happens when it isn't on the page.
 */
export function sayIn(key, text) {
  const el = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (el) el.textContent = text;
}

/** Empty a region drawn with rerender(), so the next rerender() starts afresh. */
export function unmount(region) { render(null, region); drawn.delete(region); }

let liveTimer;
let repeatTimer;
let shownError = null; // an error's words, kept on the page until the next action (errorNotice())
let errorPut = false;
let onErrorChange = null;

// While the assistant works, what its tools do is in its conversation: the toasts they would show are only said.
let quiet = 0;
/** Run fn with toasts only said (errors still shown), for work whose result the page shows elsewhere. */
export async function quietly(fn) {
  quiet += 1;
  try { return await fn(); } finally { quiet -= 1; }
}

// For words already on the page (a conversation's messages): said to screen readers, never shown as a toast.
let quietTimer;
function sayOnly(text) {
  let region = document.getElementById('announce-quiet');
  if (!region) {
    region = Object.assign(document.createElement('div'), { id: 'announce-quiet', className: 'sr' });
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  clearTimeout(quietTimer);
  if (region.textContent === text) { region.textContent = ''; quietTimer = setTimeout(() => { region.textContent = text; }, 100); } else region.textContent = text;
}

/**
 * Announce a short message to screen readers and show it briefly. { toast: false }: only said, for words the page
 * already shows where the work is. With { error: true } it also stays on the
 * page, in errorNotice(), until the next action or Dismiss: 4 seconds is too short to read for many, and a
 * screen reader user may want to hear it again.
 */
export function announce(text, { error = false, toast = true } = {}) {
  if (!toast || (quiet > 0 && !error)) { sayOnly(text); return; }
  let region = document.getElementById('announce');
  if (!region) {
    region = Object.assign(document.createElement('div'), { id: 'announce', className: 'toast' });
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  if (error) { shownError = text; onErrorChange?.(); }
  // The same words again aren't a change, so a screen reader wouldn't say them: emptied first, then set.
  clearTimeout(repeatTimer);
  if (region.textContent === text) { region.textContent = ''; repeatTimer = setTimeout(() => { region.textContent = text; }, 100); } else region.textContent = text;
  region.classList.add('show');
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => region.classList.remove('show'), 4000);
}

/** The error that stays on the page, as a notice with Dismiss, or null. A page puts it where the work is. */
export function errorNotice() {
  if (!shownError) return null;
  errorPut = true;
  return h('div', { class: 'notice bad row between', 'data-key': 'error-notice' },
    Paragraph({ class: 'grow' }, shownError),
    Button({ icon: 'close', variant: 'link', size: 's', 'data-key': 'error-dismiss', onclick: () => clearError() }, 'Dismiss'));
}
/** Whether errorNotice() was put on the page since the last call: a page asks, then puts it elsewhere if not. */
export function errorPlaced() { const put = errorPut; errorPut = false; return put; }
/** The error is over: Dismiss, or the next action. { quiet } doesn't re-render (the action will). */
export function clearError({ quiet = false } = {}) {
  if (!shownError) return;
  shownError = null;
  if (!quiet) onErrorChange?.();
}
/** fn() re-renders the page when an error is shown or dismissed. */
export function watchErrors(fn) { onErrorChange = fn; }

// Copy text to the clipboard and say so.
export async function copyText(text, what = 'Text') {
  try { await navigator.clipboard.writeText(text); announce(`${what} copied`); } catch { announce('Copy was blocked by the browser'); }
}

export const plural = (n, word, many) => `${n} ${n === 1 ? word : many || `${word}s`}`;
export const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');
export const time = (iso, { seconds = false } = {}) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) }) : '');
export const describeError = (e) => (e && e.message ? e.message : String(e));

/** Focus an element, opening any folded section (<details>) it is in first: a closed one can't take focus. */
export function focusIn(el) {
  if (!el) return false;
  for (let d = el.parentElement?.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) d.open = true;
  el.focus();
  return true;
}
