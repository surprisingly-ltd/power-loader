// Small DOM helpers shared by every Power Loader page: element creation, and re-rendering that keeps
// focus, unsaved typing and scroll position.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

// Typing that hasn't been saved yet, by input key. Inputs created with draftInput() read and write it,
// so re-rendering a region never loses what someone is typing.
export const drafts = new Map();

export function draftInput(key, attrs = {}, tag = 'input') {
  const el = h(tag, { ...attrs, 'data-key': key, oninput: (e) => { drafts.set(key, e.target.value); attrs.oninput?.(e); } });
  el.value = drafts.has(key) ? drafts.get(key) : attrs.value ?? '';
  return el;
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

/**
 * Replace a region's contents, then put focus, selection and scroll back where they were. Elements are
 * matched by data-key (or id), so give every focusable control in a re-rendered region a stable one. When
 * that control isn't there any more, focus goes to the region's fallback (focusFallback()), and only while
 * this document has focus: never away from a web page the person is on.
 */
export function rerender(region, ...children) {
  const active = document.activeElement;
  const inside = active && region.contains(active) && active !== region;
  const hadFocus = inside && (typeof document.hasFocus !== 'function' || document.hasFocus());
  const key = inside ? active.getAttribute('data-key') || active.id : null;
  const selection = inside && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  const scrollers = [region, ...region.querySelectorAll('[data-scroll]')].map((el) => [el.getAttribute('data-scroll') || '', el.scrollTop]);
  region.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  for (const [name, top] of scrollers) {
    const el = name ? region.querySelector(`[data-scroll="${CSS.escape(name)}"]`) : region;
    if (el) el.scrollTop = top;
  }
  const next = key && (region.querySelector(`[data-key="${CSS.escape(key)}"]`) || (active.id && region.querySelector(`#${CSS.escape(active.id)}`)));
  if (next) {
    next.focus({ preventScroll: true });
    if (selection && typeof next.setSelectionRange === 'function') { try { next.setSelectionRange(...selection); } catch { /* not a text input */ } }
  }
  if (!hadFocus || region.contains(document.activeElement)) return;
  fallbacks.get(region)?.()?.focus();
}

let liveTimer;
let repeatTimer;
let shownError = null; // an error's words, kept on the page until the next action (errorNotice())
let errorPut = false;
let onErrorChange = null;

/**
 * Announce a short message to screen readers and show it briefly. With { error: true } it also stays on the
 * page, in errorNotice(), until the next action or Dismiss: 4 seconds is too short to read for many, and a
 * screen reader user may want to hear it again.
 */
export function announce(text, { error = false } = {}) {
  let region = document.getElementById('announce');
  if (!region) {
    region = h('div', { id: 'announce', class: 'toast', role: 'status', 'aria-live': 'polite' });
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
    h('p', { class: 'grow' }, shownError),
    h('button', { type: 'button', class: 'link sm', 'data-key': 'error-dismiss', onclick: () => clearError() }, 'Dismiss'));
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
