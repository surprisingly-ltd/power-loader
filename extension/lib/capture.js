/*
 * Page snapshot for AI profile generation. Injected as a classic content script;
 * sets globalThis.PowerLoaderCapture. Copies live form state into attributes so the
 * local evaluator sees what the caseworker sees, and drops scripts/styles to save bytes.
 *
 * The page is copied as the person sees it: a web component's shadow root (with what its slots show) stands in
 * for the component's own children, as lib/locators.js reads them (a template made from the copy finds them in
 * the page). A frame's page isn't copied: the copy is sent to be read, and what is sent is only what the preview
 * can show on the page. Power Loader's own marks on the page aren't copied.
 */
(function (root) {
  'use strict';
  const L = () => root.PowerLoaderLocators || null;
  const DROP = new Set(['script', 'style', 'noscript', 'svg']);

  function formState(o, c) {
    const tag = o.localName;
    if (tag === 'input') {
      const type = (o.getAttribute('type') || 'text').toLowerCase();
      if (type === 'password') c.setAttribute('value', '');
      else if (type === 'checkbox' || type === 'radio') {
        if (o.checked) c.setAttribute('checked', '');
        else c.removeAttribute('checked');
      } else c.setAttribute('value', o.value);
    } else if (tag === 'textarea') {
      c.textContent = o.value;
    } else if (tag === 'select') {
      Array.from(c.options).forEach((opt, j) => {
        if (o.options[j] && o.options[j].selected) opt.setAttribute('selected', '');
        else opt.removeAttribute('selected');
      });
    }
  }

  const dropped = (el) => {
    const tag = el.localName;
    if (tag === 'script') return el.getAttribute('type') !== 'application/ld+json';
    return DROP.has(tag) || (tag === 'link' && /(^|\s)stylesheet(\s|$)/i.test(el.getAttribute('rel') || ''));
  };

  // A copy of node and what it shows, made in doc (the copy's document). rec: when given, each node of the page's
  // body and its copy, in the order copied, with the node it is copied into (rec.up), for unseenParts().
  function copy(node, doc, rec = null, up = null) {
    const keep = (k) => { if (rec && (rec.on || node === document.body)) { rec.pairs.push([node, k]); rec.up.set(node, up); } return k; };
    if (node.nodeType === 3) return keep(doc.createTextNode(node.data));
    if (node.nodeType !== 1 || dropped(node) || (L() && L().ours(node))) return null;
    const tag = node.localName;
    if (tag === 'template') return doc.importNode(node, true);
    const c = doc.createElementNS(node.namespaceURI || 'http://www.w3.org/1999/xhtml', tag);
    for (const a of Array.from(node.attributes)) {
      try { c.setAttribute(a.name, a.value); } catch (e) { /* a name the copy can't have */ }
    }
    keep(c);
    const was = rec && rec.on;
    if (rec && node === document.body) rec.on = true;
    const add = (n) => { const k = copy(n, doc, rec, node); if (k) c.appendChild(k); };
    const sr = L() && L().shadowOf(node);
    if (tag === 'slot' && node.assignedNodes && node.getRootNode().host) {
      const shown = node.assignedNodes({ flatten: true });
      (shown.length ? shown : Array.from(node.childNodes)).forEach(add);
    } else (sr ? Array.from(sr.childNodes) : Array.from(node.childNodes)).forEach(add);
    if (rec) rec.on = was;
    if (tag === 'input' || tag === 'textarea' || tag === 'select') formState(node, c);
    return c;
  }

  // unseen, box: for a copy sent to the AI, the agent's own tests of what the person can't see (lib/agent.js
  // unseenIn(), boxUnseenIn()); skip: the elements whose text isn't read as text (agent.js PII_SKIP).
  root.PowerLoaderCapture = function capture({ unseen = null, box = null, skip = '' } = {}) {
    const doc = document.implementation.createHTMLDocument('');
    const rec = unseen && box ? { pairs: [], up: new Map(), on: false } : null;
    const clone = copy(document.documentElement, doc, rec);
    if (rec) unseenParts(rec, unseen, box, skip).forEach((fn) => fn());
    return { url: location.href, title: document.title, documentId: root.__powerloaderDocumentId || null, html: '<!DOCTYPE html>\n' + clone.outerHTML };
  };

  // What the person can't see on the page, for a copy sent to the AI, so the copy holds what the look (lib/agent.js
  // pageText) holds: text they can't see comes out, and so does an element they can't see that holds nothing they
  // can (whole, with its attributes: a hidden list's options, a hidden button's value, a hidden picture's alt, a
  // title or test id). A shown picture's alt text comes out too; a broken one shows it, so it stays. A component's
  // shadow root is judged as copied, in the host it is shown in. The copy is walked beside the page before anything
  // in it changes; the changes are made after.
  const SHOWS = 'input, select, textarea, button, img, video, canvas, iframe, object, embed, meter, progress';
  function unseenParts({ pairs, up }, unseen, box, skip) {
    const body = document.body;
    // Elements that hold something the person sees, and all they are copied into.
    const holds = new Set();
    const mark = (el) => { for (let e = el; e && !holds.has(e); e = up.get(e)) holds.add(e); };
    const out = [];
    for (const [x, y] of pairs) {
      if (x.nodeType === Node.TEXT_NODE) {
        if (!x.nodeValue.trim() || x.parentElement?.closest(skip)) continue;
        if (unseen(x)) out.push(() => y.remove());
        else mark(up.get(x));
      } else if (x.matches(SHOWS) && !box(x)) {
        mark(x);
        if (x.localName === 'img' && x.hasAttribute('alt') && x.complete && x.naturalWidth > 0) out.push(() => y.removeAttribute('alt'));
      }
    }
    for (const [x, y] of pairs) {
      // An option hidden from its list (hidden, display: none) isn't one the person can choose or see.
      if (x.nodeType === Node.ELEMENT_NODE && x.localName === 'option' && (x.hidden || getComputedStyle(x).display === 'none')) { out.push(() => y.remove()); continue; }
      // A list's options and a box's words go with their box; an element holding nothing at all carries nothing.
      if (x.nodeType !== Node.ELEMENT_NODE || x === body || x.parentElement?.closest('select, textarea')) continue;
      // One the person can't see that holds something they can (a box with no height around floats) stays, but its
      // title and aria-label don't: the look doesn't say them (lib/agent.js pageText).
      if (holds.has(x)) {
        if ((x.hasAttribute('title') || x.hasAttribute('aria-label')) && !x.matches(SHOWS) && box(x)) out.push(() => { y.removeAttribute('title'); y.removeAttribute('aria-label'); });
        continue;
      }
      if ((x.attributes.length || x.firstChild || (L() && L().shadowOf(x))) && box(x)) out.push(() => y.remove());
    }
    return out;
  }
})(globalThis);
