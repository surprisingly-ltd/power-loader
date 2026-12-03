/*
 * The real-time privacy filter, in the page. Registered to run before the page is built (background.js) while
 * the filter is on. Nothing the page writes is shown as it arrives: each piece of text is covered in the same
 * turn it is added (before Firefox can paint it), sent to the sidebar, which finds the personal data on this
 * computer (lib/page-filter.js), and then shown with a placeholder or a made-up value in its place.
 *
 * - Text, the page title and what people read in attributes (tooltips, picture descriptions, hints) are rewritten.
 * - Boxes on a form and text being edited are never rewritten: the page sends what they hold. They are covered
 *   (lib/filter-page.css) while they hold something the filter found.
 * - Addresses of links and data attributes are left alone unless "keep links" is off.
 * - Pictures, canvases and embedded documents are not read.
 *
 * Power Loader's own reading of the page (lib/agent.js, lib/gather.js) goes through withOriginals(), so a case
 * is never given a placeholder or a made-up value.
 */
/* global browser */
(function (root) {
  'use strict';
  if (root.PowerLoaderFilter) { root.PowerLoaderFilter.restart(); return; }

  const doc = root.document;
  const STATE = 'data-powerloader-filter'; // on <html>: "off" uncovers the form boxes
  const CLEAR = 'data-powerloader-clear'; // on a form box the filter found nothing in
  const UI = 'data-powerloader-filter-ui';
  const MASK = '▒';
  const SKIP = 'script, style, noscript, template, textarea, [contenteditable]:not([contenteditable="false" i])';
  const FIELDS = 'textarea, input:not([type]), input[type="text" i], input[type="email" i], input[type="tel" i], input[type="url" i], input[type="search" i], input[type="date" i], input[type="number" i]';
  const EDITABLE = '[contenteditable]:not([contenteditable="false" i])';
  const READ_ATTRS = ['title', 'alt', 'placeholder', 'aria-label'];
  const LINK_ATTRS = ['href', 'action', 'formaction'];
  const BUDGET = 6000; // characters in one request: a few of the model's chunks
  const MAX_SEGMENTS = 300;
  const WORD = /[\p{L}\p{N}]/u;
  const SHADOW_CSS = `:is(${FIELDS}, ${EDITABLE}):not([${CLEAR}]), ${EDITABLE}:not([${CLEAR}]) * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; }`;

  let opts = null; // { show, preserveLinks }: null until the settings are read
  let stopped = null; // why this page isn't filtered: 'off' | 'shown' | 'rules'
  let recs = new WeakMap(); // text node → rec
  let attrRecs = new WeakMap(); // element → Map(attribute → rec)
  let fieldRecs = new WeakMap(); // form box → rec
  let live = new Set(); // every rec whose page text is tracked
  let fields = new Set(); // form boxes being watched
  let pending = new Set(); // recs waiting for the sidebar
  let cache = new Map(); // text → what it became (null: shown as it is)
  let blocks = new WeakMap();
  let pre = new WeakMap();
  let shadows = new Set();
  let observer = null;
  let busy = false;
  let timer = null;
  let frame = null;
  let waiting = null; // what the page is waiting for: 'sidebar' | 'model' | 'model-failed'
  let banner = null;
  const nextFrame = (fn) => (root.requestAnimationFrame ? root.requestAnimationFrame(fn) : root.setTimeout(fn, 100));

  const mask = (s) => s.replace(/\S/g, MASK);
  const collapse = (s) => s.replace(/\s+/g, ' ');
  const parentOf = (node) => node.parentElement || node.parentNode?.host || null;

  // ---------------------------------------------------------------- text

  function write(rec, text) {
    rec.shown = text;
    if (rec.kind === 't') { if (rec.node.nodeValue !== text) rec.node.nodeValue = text; } else if (rec.el.getAttribute(rec.name) !== text) rec.el.setAttribute(rec.name, text);
  }

  // The words of a text node, apart from the white space around them, which is put back as it was.
  function shape(rec) {
    const p = rec.kind === 't' ? parentOf(rec.node) : null;
    let keep = false;
    if (p) {
      if (!pre.has(p)) pre.set(p, /^(pre|break-spaces)/.test(root.getComputedStyle(p).whiteSpace));
      keep = pre.get(p);
    }
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(rec.orig);
    rec.lead = m[1];
    rec.trail = m[3];
    rec.core = keep || rec.kind !== 't' ? m[2] : collapse(m[2]);
    rec.key = `${rec.kind}|${rec.core}`;
  }

  function settle(rec, out) {
    pending.delete(rec);
    write(rec, out == null ? rec.orig : rec.lead + out + rec.trail);
  }

  function queue(rec) {
    shape(rec);
    if (!WORD.test(rec.core)) return settle(rec, null);
    if (cache.has(rec.key)) return settle(rec, cache.get(rec.key));
    pending.add(rec);
    // An address isn't shown, so it stays as it is until it has been read.
    if (rec.kind !== 'l') write(rec, mask(rec.orig));
  }

  function seeText(node) {
    const value = node.nodeValue;
    let rec = recs.get(node);
    if (rec) {
      if (value === rec.shown) return;
      // The parser adds to a text node it is still reading. Anything else has replaced the text.
      const added = doc.readyState === 'loading' && rec.shown && value.startsWith(rec.shown);
      rec.orig = added ? rec.orig + value.slice(rec.shown.length) : value;
    } else {
      const p = parentOf(node);
      if (!value.trim() || !p || p.closest(SKIP) || p.closest(`[${UI}]`)) {
        // Text being edited is the box's, checked as a whole.
        const box = p?.closest(EDITABLE);
        if (box) seeField(box);
        return;
      }
      rec = { kind: 't', node, orig: value, shown: null };
      recs.set(node, rec);
      live.add(rec);
      // An option without a value sends its text: it keeps sending the text the page gave it.
      if (p.localName === 'option' && !p.hasAttribute('value')) p.setAttribute('value', collapse(value).trim());
    }
    queue(rec);
  }

  function seeAttr(el, name) {
    const read = READ_ATTRS.includes(name);
    if (!read && (opts?.preserveLinks !== false || !(LINK_ATTRS.includes(name) || name.startsWith('data-')) || name.startsWith('data-powerloader'))) return;
    const value = el.getAttribute(name);
    let map = attrRecs.get(el);
    let rec = map?.get(name);
    if (value == null) { if (rec) { live.delete(rec); pending.delete(rec); map.delete(name); } return; }
    if (rec && value === rec.shown) return;
    if (!rec) {
      if (!WORD.test(value)) return;
      rec = { kind: read ? 'a' : 'l', el, name, orig: value, shown: value };
      if (!map) attrRecs.set(el, map = new Map());
      map.set(name, rec);
      live.add(rec);
    } else rec.orig = value;
    queue(rec);
  }

  // ---------------------------------------------------------------- boxes on a form

  const valueOf = (el) => (el.matches(FIELDS) ? el.value : el.textContent) || '';

  function seeField(el) {
    let rec = fieldRecs.get(el);
    const value = valueOf(el);
    if (rec && rec.orig === value && !rec.typing) return;
    if (!rec) { rec = { kind: 'f', el }; fieldRecs.set(el, rec); fields.add(el); }
    rec.orig = value;
    rec.typing = false;
    rec.core = value.trim();
    rec.key = `f|${rec.core}`;
    if (!WORD.test(rec.core)) { pending.delete(rec); el.setAttribute(CLEAR, ''); return; }
    if (cache.has(rec.key)) { pending.delete(rec); el.toggleAttribute(CLEAR, cache.get(rec.key) !== true); return; }
    el.removeAttribute(CLEAR);
    pending.add(rec);
  }

  // What you type yourself is shown while you type it, and checked when you leave the box.
  function onInput(e) {
    const el = e.target?.closest?.(`${FIELDS}, ${EDITABLE}`);
    if (!el || stopped) return;
    // Set by the page, by Power Loader's own filling or by Firefox filling a form in: checked like any other value.
    if (!e.isTrusted || !el.matches(':focus')) { seeField(el); schedule(); return; }
    const rec = fieldRecs.get(el) || (seeField(el), fieldRecs.get(el));
    rec.typing = true;
    pending.delete(rec);
    el.setAttribute(CLEAR, '');
  }
  function onLeave(e) {
    const el = e.target?.closest?.(`${FIELDS}, ${EDITABLE}`);
    if (!el || stopped || !fieldRecs.get(el)?.typing) return;
    seeField(el);
    schedule();
  }

  // A page can set a box's value without telling anyone. Checked before each paint, so it is covered first.
  function watchFields() {
    frame = null;
    if (stopped) return;
    let changed = false;
    for (const el of fields) {
      if (!el.isConnected) { fields.delete(el); continue; }
      const rec = fieldRecs.get(el);
      if (!rec.typing && valueOf(el) !== rec.orig) { seeField(el); changed = true; }
    }
    if (changed) schedule();
    if (fields.size) frame = nextFrame(watchFields);
  }

  // ---------------------------------------------------------------- finding what is on the page

  function seeElement(el) {
    if (el.hasAttribute(UI)) return false;
    for (const name of READ_ATTRS) if (el.hasAttribute(name)) seeAttr(el, name);
    if (opts && !opts.preserveLinks) for (const a of Array.from(el.attributes)) if (LINK_ATTRS.includes(a.name) || a.name.startsWith('data-')) seeAttr(el, a.name);
    if (el.matches(`${FIELDS}, ${EDITABLE}`)) seeField(el);
    const shadow = el.openOrClosedShadowRoot || el.shadowRoot;
    if (shadow && !shadows.has(shadow)) watchShadow(shadow);
    return true;
  }

  function scan(node) {
    if (node.nodeType === 3) { seeText(node); return; }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    if (node.nodeType === 1 && !seeElement(node)) return;
    const walker = doc.createTreeWalker(node, 5 /* elements and text */, { acceptNode: (n) => (n.nodeType === 1 && n.hasAttribute(UI) ? 2 : 1) });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 3) seeText(n);
      else seeElement(n);
    }
  }

  function watchShadow(shadow) {
    shadows.add(shadow);
    const style = doc.createElement('style');
    style.setAttribute(UI, '');
    style.textContent = SHADOW_CSS;
    shadow.append(style);
    observer.observe(shadow, observing());
    scan(shadow);
  }

  // Custom elements make their own part of the page after they are added, without saying so.
  function findShadows() {
    if (stopped) return;
    for (const el of doc.querySelectorAll('*')) {
      if (!el.localName.includes('-')) continue;
      const shadow = el.openOrClosedShadowRoot || el.shadowRoot;
      if (shadow && !shadows.has(shadow)) watchShadow(shadow);
    }
    schedule();
  }

  const observing = () => ({
    subtree: true, childList: true, characterData: true, attributes: true,
    ...(opts && !opts.preserveLinks ? {} : { attributeFilter: READ_ATTRS }),
  });

  function onMutations(list) {
    if (stopped) return;
    for (const m of list) {
      if (m.type === 'childList') {
        for (const n of m.addedNodes) scan(n);
        if (m.target.nodeType === 1 && m.target.closest?.(EDITABLE)) seeField(m.target.closest(EDITABLE));
      } else if (m.type === 'characterData') seeText(m.target);
      else if (m.attributeName !== CLEAR && m.attributeName !== STATE) seeAttr(m.target, m.attributeName);
    }
    if (fields.size && frame == null) frame = nextFrame(watchFields);
    if (live.size > 4000) for (const rec of live) if (!(rec.node || rec.el).isConnected) { live.delete(rec); pending.delete(rec); }
    showBanner();
    schedule();
  }

  // ---------------------------------------------------------------- asking the sidebar

  function blockOf(rec) {
    let el = parentOf(rec.node);
    const first = el;
    while (el && el !== doc.body && el.nodeType === 1) {
      if (blocks.has(el)) { el = blocks.get(el); break; }
      if (!root.getComputedStyle(el).display.startsWith('inline')) break;
      el = el.parentElement;
    }
    if (first) blocks.set(first, el);
    return el;
  }

  function inView(rec) {
    const el = rec.kind === 't' ? parentOf(rec.node) : rec.el;
    if (!el || el.closest('head')) return true;
    const r = el.getBoundingClientRect();
    const h = root.innerHeight || 0;
    return r.bottom > -h / 2 && r.top < h * 1.5 && (r.width > 0 || r.height > 0);
  }

  // What is on screen first; the rest of the page stays covered until it has been read.
  function pick() {
    const seen = [];
    const rest = [];
    let n = 0;
    for (const rec of pending) {
      if (!(rec.node || rec.el).isConnected) { pending.delete(rec); live.delete(rec); continue; }
      if (++n > 1500) break;
      (inView(rec) ? seen : rest).push(rec);
    }
    const batch = [];
    let size = 0;
    for (const rec of [...seen, ...rest]) {
      if (batch.length && (size + rec.core.length > BUDGET || batch.length >= MAX_SEGMENTS)) break;
      batch.push(rec);
      size += rec.core.length;
    }
    return batch;
  }

  function segments(batch) {
    let last = null;
    return batch.map((rec) => {
      rec.sent = rec.key;
      if (rec.kind !== 't') return { k: rec.kind, t: rec.core };
      const block = blockOf(rec);
      const j = last && last.block === block ? (last.rec.trail || rec.lead ? ' ' : '') : '\n';
      last = { rec, block };
      return { k: 't', t: rec.core, j };
    });
  }

  function apply(batch, out) {
    batch.forEach((rec, i) => {
      // Changed while it was being read: it is still covered, and is asked about again.
      if (rec.sent !== rec.key || !pending.has(rec)) return;
      const o = out?.[i] ?? null;
      if (cache.size > 5000) cache.clear();
      cache.set(rec.key, o);
      if (rec.kind === 'f') { pending.delete(rec); rec.el.toggleAttribute(CLEAR, o !== true); } else settle(rec, typeof o === 'string' ? o : null);
    });
  }

  function schedule(delay = 20) {
    if (timer != null || busy || stopped || !opts || !pending.size || doc.hidden) return;
    timer = root.setTimeout(flush, delay);
  }

  async function flush() {
    timer = null;
    if (busy || stopped || !opts || doc.hidden) return;
    const batch = pick();
    if (!batch.length) { showBanner(); return; }
    busy = true;
    let reply = null;
    try { reply = await browser.runtime.sendMessage({ type: 'powerloader:filter', url: root.location.href, segments: segments(batch) }); } catch { /* no sidebar is open */ }
    busy = false;
    if (stopped) return;
    if (reply?.skip) { stop(reply.skip); return; }
    if (!reply?.out) {
      waiting = reply?.wait || 'sidebar';
      showBanner();
      schedule(2500);
      return;
    }
    waiting = null;
    apply(batch, reply.out);
    showBanner();
    schedule(0);
  }

  // ---------------------------------------------------------------- what the page says about it

  const SAYS = {
    sidebar: 'Open the Power Loader sidebar in this window to show this page’s text.',
    model: 'The privacy model is loading. The page’s text is shown once it has been read.',
    'model-failed': 'The privacy model isn’t working, so this page’s text can’t be read. See the Privacy tab in the Power Loader sidebar.',
    rules: 'Not filtered: your site rules stop Power Loader reading this page.',
    shown: 'Not filtered: you chose to show this page as it is.',
  };

  function showBanner() {
    if (root.top !== root || !doc.documentElement) return;
    const key = stopped === 'off' ? null : stopped || waiting || (pending.size ? 'working' : opts?.show === 'fake' ? 'fake' : 'on');
    if (banner?.key === key) return;
    if (!key) { banner?.host.remove(); banner = null; return; }
    if (!banner) {
      const host = doc.createElement('div');
      host.setAttribute(UI, '');
      host.style.cssText = 'all:initial;position:fixed;right:10px;bottom:10px;z-index:2147483647;';
      const shadow = host.attachShadow({ mode: 'closed' });
      const style = doc.createElement('style');
      style.textContent = '.b{font:13px/1.35 system-ui,sans-serif;color:#fff;background:#1f3d5c;border-radius:6px;padding:6px 10px;max-width:340px;box-shadow:0 1px 6px rgba(0,0,0,.35);display:flex;gap:8px;align-items:center}'
        + '.b.warn{background:#7a4a00}.b.small{opacity:.85;font-size:12px;padding:3px 8px}button{font:inherit;color:#1f3d5c;background:#fff;border:0;border-radius:4px;padding:3px 8px;cursor:pointer;white-space:nowrap}';
      const box = doc.createElement('div');
      box.setAttribute('role', 'status');
      shadow.append(style, box);
      banner = { host, box };
    }
    banner.key = key;
    const stuck = key in SAYS;
    banner.box.className = `b${stuck ? ' warn' : ' small'}`;
    banner.box.textContent = stuck ? `Privacy filter: ${SAYS[key]}` : key === 'working' ? 'Privacy filter: reading this page…' : key === 'fake' ? 'Privacy filter on: personal details here are made up' : 'Privacy filter on';
    if (['sidebar', 'model', 'model-failed'].includes(key)) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = 'Show it as it is';
      b.addEventListener('click', () => stop('shown'));
      banner.box.append(b);
    }
    if (!banner.host.isConnected) doc.documentElement.append(banner.host);
  }

  // ---------------------------------------------------------------- stopping and starting

  /** Everything back as the page wrote it, and nothing more is covered. */
  function stop(why) {
    stopped = why;
    observer?.disconnect();
    if (timer != null) root.clearTimeout(timer);
    timer = null;
    for (const rec of live) if (rec.kind !== 'f' && (rec.node || rec.el).isConnected && rec.shown !== rec.orig) write(rec, rec.orig);
    for (const shadow of shadows) shadow.querySelector(`style[${UI}]`)?.remove();
    doc.documentElement?.setAttribute(STATE, 'off');
    recs = new WeakMap(); attrRecs = new WeakMap(); fieldRecs = new WeakMap(); blocks = new WeakMap(); pre = new WeakMap();
    live = new Set(); fields = new Set(); pending = new Set(); cache = new Map(); shadows = new Set();
    waiting = null;
    showBanner();
  }

  function start() {
    stopped = null;
    doc.documentElement?.setAttribute(STATE, 'on');
    observer = new root.MutationObserver(onMutations);
    observer.observe(doc, observing());
    scan(doc);
    if (fields.size && frame == null) frame = nextFrame(watchFields);
    showBanner();
    schedule(0);
  }

  // The settings changed what is shown: everything is covered and read again.
  function again() {
    if (stopped) return;
    cache = new Map();
    for (const rec of live) {
      if (!(rec.node || rec.el).isConnected) { live.delete(rec); continue; }
      if (rec.kind !== 'f') { if (rec.kind === 'l' && rec.shown !== rec.orig) write(rec, rec.orig); queue(rec); }
    }
    for (const el of fields) { const rec = fieldRecs.get(el); if (rec) { rec.orig = null; seeField(el); } }
    observer.disconnect();
    observer.observe(doc, observing());
    for (const shadow of shadows) observer.observe(shadow, observing());
    scan(doc);
    showBanner();
    schedule(0);
  }

  const settingsOf = (s) => {
    const f = s?.privacyFilter || {};
    return { on: f.on === true, show: f.show === 'fake' ? 'fake' : 'placeholder', preserveLinks: f.preserveLinks !== false, privacy: JSON.stringify(s?.privacy || null) };
  };

  function useSettings(settings) {
    const next = settingsOf(settings);
    const was = opts;
    if (!next.on) { opts = null; if (stopped !== 'off') stop('off'); return; }
    opts = next;
    if (stopped === 'off') start();
    else if (!was) {
      // The first read of the settings: addresses are read too when links aren't kept.
      if (!stopped && !next.preserveLinks) { observer.disconnect(); observer.observe(doc, observing()); for (const shadow of shadows) observer.observe(shadow, observing()); }
      if (!stopped) { scan(doc); showBanner(); schedule(0); }
    } else if (!stopped && (was.show !== next.show || was.preserveLinks !== next.preserveLinks || was.privacy !== next.privacy)) again();
  }

  /**
   * Run fn with the page as its site wrote it, then cover it again, all in one turn so nothing is painted in
   * between. For Power Loader's own reading of the page: what it clips is what the page says.
   */
  function withOriginals(fn) {
    if (stopped) return fn();
    const put = [];
    for (const rec of live) {
      if (rec.kind === 'f' || rec.shown === rec.orig || !(rec.node || rec.el).isConnected) continue;
      const now = rec.kind === 't' ? rec.node.nodeValue : rec.el.getAttribute(rec.name);
      if (now !== rec.shown) continue;
      const shown = rec.shown;
      write(rec, rec.orig);
      rec.shown = shown;
      put.push(rec);
    }
    try { return fn(); } finally {
      // Anything fn changed is new text to the observer, which covers it before the next paint.
      for (const rec of put) {
        const now = rec.kind === 't' ? rec.node.nodeValue : rec.el.getAttribute(rec.name);
        if (now === rec.orig) write(rec, rec.shown);
      }
    }
  }

  root.PowerLoaderFilter = {
    withOriginals,
    get filtering() { return !stopped; },
    // Run again in a tab that was open when the filter was turned on (background.js).
    restart() { browser.storage.local.get('settings').then((s) => useSettings(s.settings), () => {}); },
  };

  // Covered from the first moment, before the settings are read: the script only runs while the filter is on.
  start();
  browser.storage.local.get('settings').then((s) => useSettings(s.settings), () => {});
  browser.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.settings) useSettings(changes.settings.newValue); });
  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'powerloader:filterWake' && !stopped) { if (timer != null) { root.clearTimeout(timer); timer = null; } schedule(0); }
    return undefined;
  });
  doc.addEventListener('input', onInput, true);
  doc.addEventListener('change', onInput, true);
  doc.addEventListener('focusout', onLeave, true);
  doc.addEventListener('visibilitychange', () => schedule(0));
  doc.addEventListener('DOMContentLoaded', findShadows);
  root.addEventListener('load', findShadows);
  root.addEventListener('scroll', () => { if (pending.size) schedule(60); }, { passive: true, capture: true });
})(globalThis);
