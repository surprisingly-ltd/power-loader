/*
 * In-page agent. Injected together with extract.js and capture.js in a single
 * scripting.executeScript({files}) call, then driven by runtime messages. (Firefox runs
 * executeScript({func}) in a separate context, so a func cannot see globals that an
 * earlier file injection created.)
 */
/* global browser */
(function (root) {
  'use strict';
  if (root.__powerloaderAgent) return;
  root.__powerloaderAgent = true;
  root.__powerloaderDocumentId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) => v.toString(16)).join('-');

  // ---------------------------------------------------------------- describing forms

  const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password']);
  const esc = (s) => (root.CSS && root.CSS.escape ? root.CSS.escape(s) : String(s).replace(/[^\w-]/g, (c) => `\\${c}`));
  // A CSS string in double quotes: backslashes and quotes escaped, and line breaks, which can't appear raw.
  const quoted = (s) => `"${String(s).replace(/[\\"]/g, '\\$&').replace(/\r\n?|\n|\f/g, '\\a ')}"`;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function isControl(el) {
    const tag = el.localName;
    if (tag === 'select' || tag === 'textarea') return true;
    return tag === 'input' && !SKIP_TYPES.has((el.getAttribute('type') || 'text').toLowerCase());
  }

  // An editable region that is a box of its own (a web email's To and message body): the element that turns
  // editing on, not a part of one. Filled with its text; never a control's value.
  const editableAttr = (el) => { const v = el && el.getAttribute && el.getAttribute('contenteditable'); return v != null && !/^false$/i.test(v); };
  function isEditable(el) {
    if (!editableAttr(el)) return false;
    const host = el.parentElement && el.parentElement.closest('[contenteditable]');
    return !editableAttr(host);
  }
  // A box a fill can set: a form control, or an editable region.
  const isBox = (el) => isControl(el) || isEditable(el);
  const boxValue = (el) => (isEditable(el) ? clean(el.textContent) : el.value);

  // A name the site's software made (a hashed class, a counter id, a record's number), which changes when the site
  // is updated or on the next record: never what a selector finds things by (lib/locators.js generatedName).
  const madeName = (name, kind) => !!(root.PowerLoaderLocators && root.PowerLoaderLocators.generatedName(name, kind));
  const stableId = (el, scope = document) => (el.id && !madeName(el.id, 'id') && unique(`#${esc(el.id)}`, scope) ? el.id : null);
  // A short aria-label a selector can name the element by: the page's words, never long or with digits (a row's
  // summary, a person's details).
  const ariaName = (el) => { const a = clean(el.getAttribute && el.getAttribute('aria-label')); return a && a.length <= 40 && !/\d/.test(a) ? a : null; };

  // An element's words. While describeForm describes the page for the AI (seen), only the words the person can see
  // (unseenIn()): a label's, legend's, heading's or button's hidden part is never sent.
  let shownOnly = null;
  // A list's options; while describing for the AI, not those hidden from its list (hidden, display: none).
  const choicesOf = (el, seen = !!shownOnly) => Array.from(el.options).filter((o) => !seen || !(o.hidden || getComputedStyle(o).display === 'none'));
  const textOf = (el, skip = null) => {
    if (!shownOnly && !skip) return el.textContent;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let out = '';
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (skip && t.parentElement?.closest(skip) && el.contains(t.parentElement.closest(skip))) continue;
      if (!shownOnly || !shownOnly(t)) out += t.nodeValue;
    }
    return out;
  };

  function ownText(labelEl) {
    return clean(textOf(labelEl, 'input, select, textarea, button'));
  }

  function labelFor(el) {
    if (el.id) {
      const l = document.querySelector(`label[for="${esc(el.id)}"]`);
      if (l && ownText(l)) return ownText(l);
    }
    const wrap = el.closest('label');
    if (wrap && ownText(wrap)) return ownText(wrap);
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((n) => clean(textOf(n))).filter(Boolean).join(' ');
      if (t) return t;
    }
    const cell = el.closest('td');
    const table = cell && cell.closest('table');
    if (cell && table) {
      const th = table.querySelectorAll('thead th')[cell.cellIndex];
      if (th && clean(textOf(th))) return clean(textOf(th));
    }
    if (el.getAttribute('placeholder')) return clean(el.getAttribute('placeholder'));
    if (el.getAttribute('title')) return clean(el.getAttribute('title'));
    return el.getAttribute('name') || el.id || el.localName;
  }

  function unique(sel, scope) {
    try {
      return scope.querySelectorAll(sel).length === 1;
    } catch (e) {
      return false;
    }
  }

  // A short selector that finds exactly this element within scope, by what the page's authors named it: an id,
  // a name, an aria-label, then its place under the nearest of those. Never a generated name.
  function selectorFor(el, scope) {
    const tag = el.localName;
    if (stableId(el, scope)) return `#${esc(el.id)}`;
    const named = (e) => { const a = ariaName(e); const s = a && `${e.localName}[aria-label=${quoted(a)}]`; return s && unique(s, scope) ? s : null; };
    if (named(el)) return named(el);
    const name = el.getAttribute('name');
    if (name && !madeName(name, 'value')) {
      let s = `${tag}[name=${quoted(name)}]`;
      if (unique(s, scope)) return s;
      if (el.getAttribute('type') === 'radio' && el.value) {
        s += `[value=${quoted(el.value)}]`;
        if (unique(s, scope)) return s;
      }
    }
    const parts = [];
    let cur = el;
    while (cur && cur !== scope && cur.nodeType === 1) {
      if (cur !== el && stableId(cur, scope)) {
        parts.unshift(`#${esc(cur.id)}`);
        break;
      }
      if (cur !== el && named(cur)) {
        parts.unshift(named(cur));
        break;
      }
      const same = cur.parentElement ? Array.from(cur.parentElement.children).filter((c) => c.localName === cur.localName) : [];
      parts.unshift(same.length > 1 ? `${cur.localName}:nth-of-type(${same.indexOf(cur) + 1})` : cur.localName);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  // ---------------------------------------------------------------- /2 targets
  // Asked for powerloader-profile/2 (lib/locators.js), the picker and describeForm() give locators, checked here to
  // find exactly the element they were made for: a box by its label (getByLabel), a value by its label
  // (valueFor), else page.locator(css). Never by a value.
  // /3 is /2 with some keys more (lib/schemas.js): its boxes are named the same way.
  const isV2 = (schema) => ['powerloader-profile/2', 'powerloader-profile/3', 'powerloader-profile/4'].includes(schema);
  const L = () => root.PowerLoaderLocators;
  const hitEl = (h) => (h && h.nodeType === 1 ? h : h && h.el) || null;
  function hitsOf(expr, scope = document) {
    try {
      const r = L().all(expr, scope, { page: document, row: scope === document ? null : scope });
      return r.error ? null : r.hits.map(hitEl).filter(Boolean);
    } catch { return null; }
  }
  function findsOnly(expr, el, scope = document) {
    const hits = hitsOf(expr, scope);
    return !!hits && hits.length === 1 && (hits[0] === el || hits[0].contains(el) || el.contains(hits[0]));
  }
  function controlTarget(el, scope = document) {
    const r = scope === document ? 'page' : 'row';
    const label = labelFor(el);
    if (label && label !== el.getAttribute('name') && label !== el.id && label !== el.localName) {
      const t = `${r}.getByLabel(${L().str(label)}, { exact: true })`;
      if (findsOnly(t, el, scope)) return t;
      const role = L().roleOf(el);
      if (role) {
        const byRole = `${r}.getByRole(${L().str(role)}, { name: ${L().str(label)}, exact: true })`;
        if (findsOnly(byRole, el, scope)) return byRole;
      }
    }
    return `${r}.locator(${L().str(selectorFor(el, scope))})`;
  }

  // ---- questions that add boxes when answered ("Are you working?" then Employer): a radio group, drop-down or
  // checkbox that names a part with boxes in it (aria-controls, as a conditional reveal does), or one that, when
  // answered on this page, was followed by boxes appearing or going within a moment. Said in describeForm(), so the
  // boxes it adds can be asked for before a template is made (they aren't on the page until then).
  const revealing = new Set();
  const choiceKey = (el) => (el.type === 'radio' && el.name ? `radio:${el.name}` : el);
  const shownBoxes = () => Array.from(document.querySelectorAll('input, select, textarea')).filter((b) => !SKIP_TYPES.has((b.type || '').toLowerCase()) && b.getClientRects().length).length;
  function namesBoxes(el) {
    const ids = `${el.getAttribute('aria-controls') || ''} ${el.getAttribute('data-aria-controls') || ''}`.split(/\s+/).filter(Boolean);
    return ids.some((id) => document.getElementById(id)?.querySelector('input, select, textarea'));
  }
  function revealsBoxes(el) {
    if (!['radio', 'checkbox', 'select-one', 'select-multiple'].includes(el.type)) return false;
    if (revealing.has(choiceKey(el))) return true;
    const group = el.type === 'radio' && el.name ? Array.from(document.querySelectorAll(`input[type=radio][name=${quoted(el.name)}]`)) : [el];
    return group.some(namesBoxes);
  }
  if (root.document) {
    root.document.addEventListener('change', (e) => {
      const el = e.target;
      if (!el || !['radio', 'checkbox', 'select-one', 'select-multiple'].includes(el.type) || el.closest?.('[data-powerloader-ui]')) return;
      const before = shownBoxes();
      let t = 0;
      const look = () => { if (shownBoxes() !== before) revealing.add(choiceKey(el)); else if (++t < 15) setTimeout(look, 100); };
      setTimeout(look, 100);
    }, true);
  }

  // The heading a person would read this element under: a fieldset legend, or the nearest heading before it.
  function nearestHeading(el) {
    const fs = el.closest('fieldset');
    const legend = fs && fs.querySelector(':scope > legend');
    if (legend && clean(textOf(legend))) return clean(textOf(legend));
    let cur = el;
    for (let depth = 0; cur && depth < 6; depth++, cur = cur.parentElement) {
      let sib = cur.previousElementSibling;
      for (let n = 0; sib && n < 15; n++, sib = sib.previousElementSibling) {
        // A heading the person can't see is passed over, for the one before it.
        if (/^h[1-6]$/.test(sib.localName)) { const t = clean(textOf(sib)); if (t) return t.replace(/^\d+[.)]\s*/, ''); continue; }
        const inner = sib.querySelector && sib.querySelector('h1, h2, h3, h4, h5, h6');
        if (inner && clean(textOf(inner)) && !sib.querySelector('input, select, textarea')) return clean(textOf(inner)).replace(/^\d+[.)]\s*/, '');
      }
    }
    return null;
  }

  function describeControl(el, scope, schema) {
    const d = {
      selector: isV2(schema) ? controlTarget(el, scope) : selectorFor(el, scope),
      label: labelFor(el),
      tag: el.localName,
      type: isEditable(el) ? (el.getAttribute('aria-multiline') === 'true' ? 'textarea' : 'text') : el.localName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : el.localName,
    };
    if (isEditable(el)) d.editable = true;
    if (el.localName === 'select') d.options = choicesOf(el).map((o) => clean(o.text)).filter(Boolean).slice(0, 40);
    if (el.required) d.required = true;
    if (d.type === 'radio' && el.name) d.name = el.name;
    if (revealsBoxes(el)) d.reveals = true;
    const section = scope === document ? nearestHeading(el) : null;
    if (section) d.section = section;
    const v = el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? 'checked' : '') : boxValue(el);
    if (v) d.current = String(v).slice(0, 80);
    return d;
  }

  // Controls, repeating table rows (e.g. household members) and buttons on the page.
  // schema: the template's, so boxes are named as it names them. targets: a template's boxes, each resolved to the
  // selector describeForm gives the box it finds (exactly one), so a template written another way still labels its
  // rows and the boxes it covers.
  // pageBoxes: for a flow's form, each box in a table row also as a box from the page, where it is one (its `page`).
  // seen: for the AI, only the boxes and buttons the person can see (lib/agent.js unseenIn()), as the look shows them:
  // a hidden box's label, options and placeholder are never sent.
  function describeForm({ schema = null, targets = null, pageBoxes = false, seen = false } = {}) {
    if (!seen) return describeAll({ schema, targets, pageBoxes, seen });
    const unseen = unseenIn();
    shownOnly = unseen;
    try { return describeAll({ schema, targets, pageBoxes, seen, hidden: boxUnseenIn(unseen) }); } finally { shownOnly = null; }
  }
  function describeAll({ schema, targets, pageBoxes, seen, hidden = () => false }) {
    const controls = [];
    const groups = new Map();
    const labelCounts = new Map();
    const byEl = new Map();
    for (const el of document.querySelectorAll('input, select, textarea, [contenteditable]')) {
      if (!isBox(el) || el.closest('[data-powerloader-ui]')) continue;
      const unseenBox = hidden(el);
      const tr = el.closest('tbody tr, table > tr');
      // A hidden box isn't described, but one in a table row still counts for the labels below: a page locator by
      // its label would find it too (a hidden template row's "Name").
      if (unseenBox && !(pageBoxes && tr && tr.parentElement)) continue;
      if (tr && tr.parentElement) {
        const body = tr.parentElement;
        const css = `${selectorFor(body, document)} > tr`;
        const key = isV2(schema) ? `page.locator(${L().str(css)})` : css;
        // Its label as the page has it, hidden or not, for a hidden one.
        const was = shownOnly;
        if (unseenBox) shownOnly = null;
        let d;
        try { d = describeControl(el, tr, schema); } finally { shownOnly = was; }
        // Every box's label in the table, each row's: a box from the page is offered only for a label no other has.
        if (pageBoxes) { const n = labelCounts.get(key) || new Map(); n.set(d.label || '', (n.get(d.label || '') || 0) + 1); labelCounts.set(key, n); }
        if (unseenBox) continue;
        if (!groups.has(key)) {
          const heading = nearestHeading(body.closest('table') || body);
          groups.set(key, { rows: key, rowCount: body.querySelectorAll(':scope > tr').length, controls: [], ...(heading ? { heading } : {}) });
        }
        const g = groups.get(key);
        const same = g.controls.find((c) => c.selector === d.selector);
        if (same) same.twice = true;
        // Its row, from 0: a list's box must be in each row once (lib/flows.js everyRow()).
        else g.controls.push({ ...d, rowIndex: Array.prototype.filter.call(body.children, (x) => x.tagName === 'TR').indexOf(tr) });
        continue;
      }
      const d = describeControl(el, document, schema);
      byEl.set(el, d.selector);
      controls.push(d);
    }
    // Asked for a flow's form (which fills boxes, never a list): each box in a table row found by its label, as rows
    // labelled apart ("Person 2: name") are, also as the box from the page, through its rows, when no other box in the
    // table, in any row, has that label. A box found another way (its place in the row) may be in every row: none.
    // One count, no search of the page.
    for (const g of groups.values()) {
      for (const c of g.controls) {
        const byLabel = isV2(schema) && c.label && (c.selector.startsWith('row.getByLabel(') || c.selector.startsWith('row.getByRole('));
        if (pageBoxes && byLabel && !c.twice && labelCounts.get(g.rows)?.get(c.label) === 1) c.page = `${g.rows}${c.selector.slice(3)}`;
        delete c.twice;
      }
    }
    const resolved = {};
    const present = [];
    for (const t of Array.isArray(targets) ? targets : []) {
      let els = null;
      if (isV2(schema)) els = hitsOf(String(t));
      else { try { els = Array.from(document.querySelectorAll(String(t))); } catch { els = null; } }
      if (els && els.length) present.push(String(t));
      if (els && els.length === 1 && byEl.has(els[0])) resolved[t] = byEl.get(els[0]);
    }
    // File uploads: never filled (a file is the person's to attach), said by their labels.
    // Seen: a hidden one is left out, as a hidden box is.
    const files = Array.from(document.querySelectorAll('input[type=file]')).filter((el) => !el.closest('[data-powerloader-ui]') && !el.disabled && !hidden(el)).map((el) => labelFor(el)).slice(0, 20);
    const buttons = Array.from(document.querySelectorAll('button, input[type=button], input[type=submit], [role=button]'))
      .filter((b) => !hidden(b))
      .map((b) => ({ selector: selectorFor(b, document), text: clean(clean(textOf(b)) || b.value || b.getAttribute('aria-label') || b.title) }))
      .filter((b) => b.text)
      .slice(0, 40);
    return { url: location.href, title: document.title, documentId: root.__powerloaderDocumentId, controls, groups: Array.from(groups.values()), buttons, resolved, ...(targets ? { present } : {}), files };
  }

  // ---------------------------------------------------------------- filling

  const TRUE = /^(true|yes|y|1|on|checked|ticked)$/i;
  const FALSE = /^(false|no|n|0|off|unchecked|none)$/i;
  // A yes with when it started, as a record writes it: "Yes, since 8 Feb 2025", "Yes (from March 2024)". Any other
  // words after a yes or no (until, ended, but, no longer…) change what it means: never read as a plain yes or no.
  const SINCE = /^yes\s*[,;:(–-]?\s*(?:since|from)\s+([^()]+?)\)?$/i;
  const DATE_WORDS = /^(\d{1,2}(st|nd|rd|th)?\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+\d{4}$|^\d{4}(-\d{2}(-\d{2})?)?$|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/i;
  // { on, note? } for a plain yes or no or a yes since a date, { refuse } for a yes or no with other words, else null.
  function yesNo(value) {
    if (value === true || value === false) return { on: value };
    const t = clean(String(value));
    if (TRUE.test(t)) return { on: true };
    if (FALSE.test(t)) return { on: false };
    const since = SINCE.exec(t);
    if (since && DATE_WORDS.test(since[1].trim())) return { on: true, note: `a yes: ${t}` };
    if (/^(yes|no)\b/i.test(t)) return { refuse: 'The value says more than yes or no' };
    return null;
  }

  function fire(el) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function highlight(el) {
    el.style.outline = '2px solid #5fa777';
    el.style.outlineOffset = '1px';
    el.dataset.powerloaderFilled = '1';
  }

  // The value as the browser's own setter puts it, as typing would: a site's framework (React, say) that keeps the
  // box's value in its own state and tracks what a script set sees it as a change, and doesn't put its old value back.
  function setNative(el, v) {
    const proto = el.localName === 'textarea' ? root.HTMLTextAreaElement.prototype : el.localName === 'select' ? root.HTMLSelectElement.prototype : root.HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    if (d && d.set) d.set.call(el, v); else el.value = v;
  }
  function setChecked(el, on) {
    const d = Object.getOwnPropertyDescriptor(root.HTMLInputElement.prototype, 'checked');
    if (d && d.set) d.set.call(el, on); else el.checked = on;
  }
  // Text typed into a box, as the browser says it: an input event that carries what was inserted.
  function fireTyped(el, text) {
    let e;
    try { e = new root.InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }); } catch { e = new Event('input', { bubbles: true }); }
    el.dispatchEvent(e);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---- a value in the shape its box asks for
  // A case holds a value once, in one shape (dates as 2026-04-06, money as 813.05, a whole name). A form's box may
  // ask for part of it, or another shape. Only what the box says plainly counts (its label, autocomplete, hint,
  // placeholder, pattern, size): a value is shaped only when the box says how, and a box whose wants aren't clear
  // is left for the person, with the reason, rather than filled with a guess. shape() returns { value, note } (note:
  // exactly what was done, for the person) or { refuse } (why it is theirs to fill).
  const TEXTY = /^(text|search|tel|number|)$/;
  const words = (el) => {
    const hint = (el.getAttribute('aria-describedby') || '').split(/\s+/).map((id) => id && document.getElementById(id)).filter(Boolean).map((n) => clean(n.textContent)).join(' ');
    return { label: labelFor(el).toLowerCase(), keys: `${el.getAttribute('name') || ''} ${el.id || ''}`.toLowerCase().split(/\s+/).filter(Boolean), auto: (el.getAttribute('autocomplete') || '').toLowerCase(), hint: `${hint} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('title') || ''}`.toLowerCase() };
  };
  // A label without what marks it required or optional: "First name(s) *" is "first name(s)".
  const bare = (label) => label.replace(/(\s*(\*|:|\((required|optional)\)))+\s*$/, '').trim();
  // Does the box's pattern attribute take this text? (No pattern: yes.) As the browser checks it, whole.
  // As browsers do: a number box has no pattern, and a pattern that isn't valid (with the v flag) is ignored.
  function patternTakes(el, text) {
    const p = el.getAttribute('pattern');
    if (!p || (el.getAttribute('type') || '').toLowerCase() === 'number') return true;
    try { return new RegExp(`^(?:${p})$`, 'v').test(text); } catch { return true; }
  }

  // A date's part: a box labelled just Day, Month or Year, or autocompleted as a birth date's part. Never by a
  // name or id (a tax-year box isn't a year of a date).
  function datePart(w) {
    for (const part of ['day', 'month', 'year']) if (w.auto === `bday-${part}` || bare(w.label) === part) return part;
    return null;
  }
  const FORMATS = [
    ['DD/MM/YYYY', (y, m, d) => `${d}/${m}/${y}`], ['DD-MM-YYYY', (y, m, d) => `${d}-${m}-${y}`], ['DD.MM.YYYY', (y, m, d) => `${d}.${m}.${y}`],
    ['DD/MM/YY', (y, m, d) => `${d}/${m}/${y.slice(2)}`], ['MM/DD/YYYY', (y, m, d) => `${m}/${d}/${y}`], ['YYYY-MM-DD', (y, m, d) => `${y}-${m}-${d}`],
  ];
  // The format a box says it takes a whole date in, and how it says so: written in its words, shown by an example
  // date that can only be read one way (31/12/1980, 12/31/1980), or the only one its pattern takes. null: it
  // doesn't say.
  function dateFormat(el, w, y, m, d) {
    const said = `${w.hint} ${w.label}`;
    const named = FORMATS.map(([f, fn]) => ({ f, fn, at: said.search(new RegExp(`(^|[^a-z])${f.toLowerCase().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}([^a-z]|$)`)) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
    if (named.length) return { ...named[0], how: 'as its hint says' };
    const ex = /\b(\d{1,2})([/.-])(\d{1,2})\2(\d{4})\b/.exec(said);
    if (ex) {
      const [a, sep, b] = [Number(ex[1]), ex[2], Number(ex[3])];
      const f = a > 12 && b <= 12 ? `DD${sep}MM${sep}YYYY` : b > 12 && a <= 12 && sep === '/' ? 'MM/DD/YYYY' : null;
      const hit = f && FORMATS.find(([g]) => g === f);
      if (hit) return { f, fn: hit[1], how: 'as its example date shows' };
    }
    if (/\b\d{4}-\d{2}-\d{2}\b/.test(said)) return { f: 'YYYY-MM-DD', fn: FORMATS[5][1], how: 'as its example date shows' };
    if (el.getAttribute('pattern')) {
      const takes = FORMATS.filter(([, fn]) => patternTakes(el, fn(y, m, d)));
      if (takes.length === 1) return { f: takes[0][0], fn: takes[0][1], how: 'the only way its pattern takes' };
    }
    return null;
  }

  // A box for a part of a person's name, by its label, autocomplete or name: 'first', 'last', 'other' (a middle
  // name, initials, or signs that disagree), or null.
  const FIRST_LABEL = /^((your|their|the|applicant['’]?s|client['’]?s) )?((first|given|christian) ?names?|forenames?)(\(s\))?$/;
  const LAST_LABEL = /^((your|their|the|applicant['’]?s|client['’]?s) )?((last|family) ?names?|surnames?)(\(s\))?$/;
  const FIRST_KEY = /^(first|given|fore)[-_ ]?names?$|^fname$/;
  const LAST_KEY = /^(last|family|sur)[-_ ]?names?$|^lname$/;
  function namePart(w) {
    const label = bare(w.label);
    if (/middle ?names?|^initials?$/.test(label) || w.auto === 'additional-name') return 'other';
    const said = new Set();
    if (FIRST_LABEL.test(label) || w.auto === 'given-name' || w.keys.some((k) => FIRST_KEY.test(k))) said.add('first');
    if (LAST_LABEL.test(label) || w.auto === 'family-name' || w.keys.some((k) => LAST_KEY.test(k))) said.add('last');
    return said.size > 1 ? 'other' : said.size ? [...said][0] : null;
  }
  // The case field is a person's whole name: its label or key says name, and nothing says it's an organisation's.
  const ORG = /landlord|company|organi[sz]ation|employer|business|agen(t|cy)|provider|council|association|trust|school|bank|firm|ltd|limited|charity|housing|supplier|practice|surgery|lender|insurer/i;
  const personName = (field, key) => (/\bname\b/i.test(field) || /name/i.test(key)) && !ORG.test(`${field} ${key}`);
  const TITLE = /^(mr|mrs|ms|miss|mx|dr|prof|professor|sir|dame|lady|lord|rev|revd|reverend|master)\.?(\s|$)/i;
  // A case field that is itself a part of a name (First name, Surname): never split again.
  const NAME_PART_FIELD = /\b(first|last|given|family|middle|christian)\s*names?\b|\b(surnames?|forenames?)\b/i;
  // Kinds of value written with spaces a short box may leave out (QQ 12 34 56 C, NS1 4AB, 07700 900123).
  const SPACED = new Set(['nino', 'postcode', 'phone']);

  // ruled: the template's own rule already made the value (lib/fill.js ruleValue(): a part, whole pounds, the box's
  // words): it is put as it is, never split or reshaped again, and still only if the box takes it.
  function shape(el, value, { type = null, field = '', key = '', ruled = false } = {}) {
    const text = typeof value === 'string' ? value : String(value);
    const kind = el.localName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : el.localName;
    if (kind === 'checkbox' || kind === 'radio') {
      // A radio whose own value or words are the value is chosen as it is; otherwise only a plain yes or no.
      if (kind === 'radio' && radioFor(el, text)) return { value: text };
      const yn = yesNo(value);
      if (yn?.refuse) return { refuse: yn.refuse };
      if (yn?.note) return { value: yn.on ? 'Yes' : 'No', note: yn.note };
      return { value: text };
    }
    if (el.localName === 'select') {
      // The choice it will get, by its words, shown in the plan: the one whose value or words are the value, else the
      // only one whose words start with it.
      const o = optionFor(el, text);
      if (o.refuse) return o;
      const words2 = clean(o.hit.text);
      return words2 === text ? { value: text } : { value: words2, note: `the choice “${words2}” for ${clean(text)}` };
    }
    if (el.localName !== 'input' || !TEXTY.test(kind)) return { value: text };
    const w = words(el);
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    let out = text;
    let note = null;
    if (ruled) {
      // As the template made it.
    } else if (type === 'date' && iso) {
      const [, y, m, d] = iso;
      const part = datePart(w);
      if (part) { out = { day: d, month: m, year: y }[part]; note = `the ${part} from ${text}`; } else {
        // A whole date in a text box: in the format the box says, else as the case holds it.
        const f = dateFormat(el, w, y, m, d);
        if (f && f.fn(y, m, d) !== text) { out = f.fn(y, m, d); note = `${text} written as ${f.f}, ${f.how}`; }
      }
    } else if (type === 'money' && /^-?\d+(\.\d+)?$/.test(text)) {
      const said = `${w.hint} ${w.label}`;
      if (/\bin pence\b|\bpence only\b|\((pence|p)\)/.test(said)) return { refuse: 'This box takes pence' };
      // Whole pounds: the box says so in words, or its pattern takes no pence and its words are about pounds. Never
      // rounded: a value with pence is the person's to decide.
      const exact = /nearest penny|decimal places|pounds and pence/.test(said);
      const wholeWords = /whole pounds|pounds only|no pence|without pence|nearest (whole )?pound\b/.test(said);
      const patternWhole = !!el.getAttribute('pattern') && !patternTakes(el, '1.50') && patternTakes(el, '1') && /pound|£/.test(said);
      if (!exact && (wholeWords || patternWhole)) {
        const n = Number(text);
        if (!Number.isInteger(n)) return { refuse: 'This box takes whole pounds, and the value has pence' };
        if (String(n) !== text) { out = String(n); note = `${text} as whole pounds`; }
      }
    } else if (!['date', 'money', 'number', 'boolean', 'choice'].includes(type) && !NAME_PART_FIELD.test(field)) {
      // A whole name in the case, and a box for one part of it: split only a plain two-word name of a person.
      const part = namePart(w);
      if (part) {
        const name = clean(text);
        const ws = name.split(' ');
        if (part === 'other') return { refuse: 'This box takes part of a name' };
        if (!personName(field, key)) return { refuse: `This box takes a ${part} name, and ${field || 'the value'} isn’t a person’s name` };
        if (name.includes(',')) return { refuse: 'The name has a comma, so which part is which isn’t clear' };
        if (TITLE.test(name)) return { refuse: 'The name starts with a title' };
        if (ws.length === 1) return { refuse: 'The name is one word: whether it is a first or last name isn’t clear' };
        if (ws.length > 2) return { refuse: `The name is ${ws.length} words: which are the ${part} name isn’t clear` };
        if (ws.some((x) => /\p{Lu}{2}/u.test(x) && x === x.toUpperCase())) return { refuse: 'A word of the name is in capitals, as a surname written first is: which is the first name isn’t clear' };
        out = part === 'first' ? ws[0] : ws[1];
        note = `the ${part} name from ${name}`;
      }
    }
    // A value that doesn't fit the box: written without its spaces when that is how such a value can be written and
    // the box takes it so; else the person's.
    const max = el.maxLength;
    const tight = out.replace(/\s+/g, '');
    if (((max > 0 && out.length > max) || !patternTakes(el, out)) && SPACED.has(type) && tight !== out && (!(max > 0) || tight.length <= max) && patternTakes(el, tight)) {
      note = `${note ? `${note}; ` : ''}written without spaces, as the box takes it`;
      out = tight;
    }
    if (max > 0 && out.length > max) return { refuse: `Too long for the box (it takes ${max} characters)` };
    if (!patternTakes(el, out)) return { refuse: 'The box’s pattern doesn’t take this value' };
    return { value: out, ...(note ? { note } : {}) };
  }

  // A drop-down's option for a value: { hit } or { refuse }.
  function optionFor(el, text) {
    const want = clean(text).toLowerCase();
    const opts = Array.from(el.options).filter((o) => !o.disabled);
    const exact = opts.find((o) => (o.value && o.value.toLowerCase() === want) || clean(o.text).toLowerCase() === want);
    if (exact) return { hit: exact };
    const starts = want ? opts.filter((o) => clean(o.text).toLowerCase().startsWith(want)) : [];
    if (starts.length === 1) return { hit: starts[0] };
    return { refuse: starts.length ? 'More than one of its choices starts with this value' : 'None of its choices is this value' };
  }

  // The radio of el's group whose value or words are the text, if any.
  function radioFor(el, text) {
    const group = el.name ? Array.from((el.form || document).querySelectorAll(`input[type=radio][name=${quoted(el.name)}]`)) : [el];
    const want = clean(text).toLowerCase();
    return group.find((r) => r.value.toLowerCase() === want || labelFor(r).toLowerCase() === want) || null;
  }

  // Returns true if the value was put into the control.
  // An editable region takes text as typing would put it there, so the site's editor sees it (insertText), then
  // loses focus: a recipient box turns what was typed into addresses then.
  function setEditable(el, text) {
    el.focus();
    const sel = document.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    let typed = false;
    try { typed = document.execCommand('insertText', false, text); } catch { typed = false; }
    if (!typed || clean(el.innerText || el.textContent) !== clean(text)) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    highlight(el);
    el.blur();
    return true;
  }

  // Returns { ok: true, changed? } when the value was put into the control (changed: what the form made of it, when
  // that isn't what was put), or { ok: false, reason }.
  function setControl(el, value) {
    if (isEditable(el)) return { ok: setEditable(el, typeof value === 'string' ? value : String(value)) };
    const tag = el.localName;
    const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : tag;
    const text = typeof value === 'string' ? value : String(value);
    if (type === 'checkbox') {
      const yn = yesNo(value);
      if (!yn || yn.refuse) return { ok: false, reason: yn?.refuse && `Fill it yourself: ${yn.refuse.toLowerCase()}` };
      setChecked(el, yn.on);
    } else if (type === 'radio') {
      let hit = radioFor(el, text);
      if (!hit) {
        const yn = yesNo(value);
        if (yn?.refuse) return { ok: false, reason: `Fill it yourself: ${yn.refuse.toLowerCase()}` };
        if (yn) hit = radioFor(el, yn.on ? 'yes' : 'no');
      }
      if (!hit) return { ok: false };
      setChecked(hit, true);
      fire(hit);
      highlight(hit);
      return { ok: true };
    } else if (tag === 'select') {
      // The choice shape() resolved, by its words exactly.
      const hit = Array.from(el.options).find((o) => !o.disabled && clean(o.text) === clean(text));
      if (!hit) return { ok: false };
      setNative(el, hit.value);
    } else if (type === 'date') {
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : root.PowerLoaderExtract.parseDate(text);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return { ok: false };
      setNative(el, iso);
    } else {
      const before = el.value;
      setNative(el, text);
      fireTyped(el, text);
      // The page put its old value back (a framework's state that didn't take the change), or emptied the box.
      if (el.value !== text && (!el.value || el.value === before)) return { ok: false, reason: el.value ? 'The form put its old value back' : 'The form didn’t keep the value' };
      highlight(el);
      // The page wrote it its own way (capitals, spaces, or digits only): said, for the person to check.
      return el.value !== text ? { ok: true, changed: el.value } : { ok: true };
    }
    fire(el);
    highlight(el);
    return { ok: true };
  }

  // ---- a box that offers suggestions to choose from (an ARIA combobox): typing only offers them, and a value counts
  // once one is chosen. Only an option of the box's own list whose words are exactly the value is chosen, as a person
  // would click it, and only when clicking it can do nothing else: never a link, a button or a form's control, nor
  // anything inside one. Otherwise the typed words stay and the person chooses.
  const isCombo = (el) => el.getAttribute('role') === 'combobox' || /^(list|both)$/.test(el.getAttribute('aria-autocomplete') || '');
  // The box's own list: the listbox it names (aria-controls, aria-owns), or the listboxes inside what it names.
  function listsOf(el) {
    const ids = `${el.getAttribute('aria-controls') || ''} ${el.getAttribute('aria-owns') || ''}`.split(/\s+/).filter(Boolean);
    return ids.map((id) => document.getElementById(id)).filter(Boolean)
      .flatMap((n) => (n.getAttribute('role') === 'listbox' ? [n] : Array.from(n.querySelectorAll('[role=listbox]'))));
  }
  const optionsOf = (el) => listsOf(el).flatMap((l) => Array.from(l.querySelectorAll('[role=option]')))
    .filter((o) => o.getClientRects().length && o.getAttribute('aria-disabled') !== 'true');
  const listNow = (el) => listsOf(el).map((l) => l.textContent).join('\u0001');
  const PRESSES = 'a[href], button, input, select, textarea, summary, label, [role=button], [role=link], [onclick], [type=submit]';
  const plainOption = (o) => !o.closest(PRESSES) && !o.querySelector(PRESSES);
  // before: the list's words before the value was typed. A list that hasn't changed since is waited on (it may still
  // show the last search's suggestions) for up to a second.
  async function pickSuggestion(el, text, before) {
    const want = clean(text).toLowerCase();
    let opts = [];
    for (let t = 0; t < 30; t++) {
      await settle(100);
      if (t < 10 && listNow(el) === before) continue;
      opts = optionsOf(el);
      const hits = opts.filter((o) => clean(o.textContent).toLowerCase() === want);
      if (hits.length > 1) return { ok: false, reason: 'More than one of its suggestions is this value: choose it from the list yourself' };
      if (!hits.length) continue;
      if (!plainOption(hits[0])) return { ok: false, reason: 'Its suggestion is a link or button, not a plain choice: choose it from the list yourself' };
      for (const type of ['mousedown', 'mouseup']) hits[0].dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      hits[0].click();
      return { ok: true, picked: clean(hits[0].textContent) };
    }
    if (!listsOf(el).length) return { ok: false, reason: 'It shows no list to choose from, so the box may not keep it as filled: check it' };
    return { ok: false, reason: opts.length ? 'None of its suggestions is exactly this value: choose it from the list yourself' : 'It offered no suggestions: choose it from the list yourself' };
  }

  // ---- what the form itself says is wrong with a box once it is filled: its own error message, or the browser's.
  // wasInvalid: the box was marked invalid before it was filled, so that mark isn't about this value.
  function formSaysWrong(el, wasInvalid = false) {
    if (el.getAttribute('aria-invalid') === 'true' && !wasInvalid) {
      const ids = `${el.getAttribute('aria-errormessage') || ''} ${el.getAttribute('aria-describedby') || ''}`.split(/\s+/).filter(Boolean);
      const msg = ids.map((id) => document.getElementById(id)).filter((n) => n && n.getClientRects().length && !n.hidden && /error|invalid/i.test(`${n.id} ${n.className}`)).map((n) => clean(n.textContent)).find(Boolean);
      return msg || 'The form says this value is wrong';
    }
    const v = el.validity;
    if (v && (v.patternMismatch || v.typeMismatch || v.tooLong || v.rangeOverflow || v.rangeUnderflow || v.stepMismatch || v.badInput)) return el.validationMessage || 'The form says this value is wrong';
    return null;
  }

  // An item as the sidebar sends it: its field's type, label and key are words from the library, never a value.
  // put: the value the person saw in the plan for this box (shapeFill), which is the only value it may be filled with.
  const word = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  const planOf = (msg) => ({
    schema: msg.plan?.schema || null,
    items: (msg.plan?.items || []).map(({ target, value, type, field, key, put, ruled }) => ({ target: String(target), value, type: typeof type === 'string' ? type : null, field: word(field, 120), key: word(key, 60), ...(put !== undefined ? { put: String(put) } : {}), ...(ruled === true ? { ruled: true } : {}) })),
  });
  const findTargets = (target, schema) => {
    if (isV2(schema)) return hitsOf(target) || [];
    try { return Array.from(document.querySelectorAll(target)); } catch (e) { return []; }
  };
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));

  // The value each item would be put in its box as (shape()), for the plan the person sees before filling:
  // { target: { value, note } | { refuse } }, for the boxes found on the page now.
  function shapeItems(plan) {
    const out = {};
    for (const { target, value, type, field, key, ruled } of plan.items || []) {
      const els = findTargets(target, plan.schema);
      if (els.length === 1) out[target] = shape(els[0], value, { type, field, key, ruled });
    }
    return out;
  }

  // Whether a box a fill doesn't find on the page is in one of its frames: said, never filled there.
  function inFrame(target, schema) {
    for (const { doc } of frameDocs()) {
      try {
        const n = isV2(schema) ? root.PowerLoaderLocators.all(String(target), doc, {}).hits.length : doc.querySelectorAll(target).length;
        if (n) return true;
      } catch { /* not a locator this page reads */ }
    }
    return false;
  }

  /**
   * Apply an approved fill plan: { items: [{ target, value, type?, field?, key?, put? }] } (type, field, key: the
   * case field's, so a value is put in the shape its box asks for; put: the value the plan showed for the box).
   * Values only: no button, submit, reset or link is ever pressed; a box that offers suggestions has the one that is
   * exactly its value chosen from its own list. A box is filled only with the value the person saw: one that would
   * now take another shape (a box not on the page when the plan was shown, say) is left, to fill again where it is.
   * A box that appears only once another is answered (or a moment later) is waited for, briefly; one on another
   * page of the form is said to be not on this page.
   * Returns { filled: [{ target, label, put?, note? }], failed: [{ target, label, reason }], notHere: [{ target }] }.
   */
  async function fill(plan) {
    const report = { filled: [], failed: [], notHere: [] };
    const done = [];
    const one = async ({ target, value, type, field, key, put, ruled }, els) => {
      if (els.length !== 1) { report.failed.push({ target, label: target, reason: `${els.length} boxes match` }); return; }
      const el = els[0];
      const label = labelFor(el);
      if (el.localName === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'file') { report.failed.push({ target, label, reason: 'A file: attach it yourself' }); return; }
      if (!isBox(el) || el.disabled || el.readOnly) { report.failed.push({ target, label, reason: 'Not a box Power Loader can fill' }); return; }
      const s = shape(el, value, { type, field, key, ruled });
      if (s.refuse) { report.failed.push({ target, label, reason: `Fill it yourself: ${s.refuse[0].toLowerCase()}${s.refuse.slice(1)}` }); return; }
      if (put !== undefined && s.value !== put) { report.failed.push({ target, label, reason: 'This box takes the value written another way than the plan showed: choose Fill again on this page to see it first' }); return; }
      const wasInvalid = el.getAttribute('aria-invalid') === 'true';
      const before = isCombo(el) ? listNow(el) : null;
      const r = setControl(el, s.value);
      if (!r.ok) { report.failed.push({ target, label, reason: r.reason || 'The box doesn’t accept this value' }); return; }
      let picked = null;
      if (isCombo(el)) {
        const p = await pickSuggestion(el, s.value, before);
        if (!p.ok) { report.failed.push({ target, label, reason: p.reason }); return; }
        picked = p.picked;
      }
      if (r.changed !== undefined) { report.failed.push({ target, label, reason: `The form changed it to “${r.changed}”: check it` }); return; }
      const note = [s.note, picked && picked !== s.value ? `chose “${picked}” from its list` : null].filter(Boolean).join('; ');
      report.filled.push({ target, label, ...(s.value !== String(value) ? { put: s.value } : {}), ...(note ? { note } : {}) });
      done.push({ target, el, label, wasInvalid });
    };
    let waiting = [];
    for (const item of plan.items || []) {
      const els = findTargets(item.target, plan.schema);
      if (!els.length) waiting.push(item); else await one(item, els);
    }
    // Boxes not there yet: one that appears once another is answered is drawn a moment later. Waited for briefly,
    // filled as each appears; the rest are on another page of the form (a Continue away), or not on this form.
    for (let t = 0; waiting.length && done.length && t < 15; t++) {
      await settle(100);
      const still = [];
      for (const item of waiting) {
        const els = findTargets(item.target, plan.schema);
        if (!els.length) still.push(item); else await one(item, els);
      }
      waiting = still;
    }
    // A box in one of the page's frames is said, never filled there.
    for (const item of waiting) {
      if (inFrame(item.target, plan.schema)) report.failed.push({ target: item.target, label: item.target, reason: 'In a part of the page shown from another page (a frame): Power Loader fills only the page itself, so fill this box manually' });
      else report.notHere.push({ target: item.target });
    }
    // What the form says once it has seen the values: a box it marks wrong failed, with its own words.
    if (done.length) await settle(200);
    for (const d of done) {
      const wrong = d.el.isConnected ? formSaysWrong(d.el, d.wasInvalid) : null;
      if (!wrong) continue;
      report.filled = report.filled.filter((f) => f.target !== d.target);
      report.failed.push({ target: d.target, label: d.label, reason: `The form says: ${wrong}` });
    }
    return report;
  }

  // ---------------------------------------------------------------- personal data highlighting

  // Visible text and form field values in reading order, with a line break wherever the
  // enclosing block changes. Offsets into this text are what the privacy model's spans refer to.
  const PII_SKIP = 'script, style, noscript, template, textarea, select, svg';
  // A list to choose from is shown with its choice, then all its options, as a snapshot sent to the AI holds them.
  // A picture that didn't load shows its alt text in its place.
  const fieldText = (el) => {
    if (el.localName === 'img') return el.complete && !el.naturalWidth ? el.alt || '' : '';
    if (el.localName !== 'select') return el.value;
    const all = choicesOf(el, true).map((o) => clean(o.text)).filter(Boolean);
    const chosen = [...el.selectedOptions].map((o) => clean(o.text)).filter(Boolean).join(', ');
    return all.length ? `${chosen}${chosen ? ' ' : ''}(options: ${all.join(', ')})` : '';
  };
  const FIELD_NAMES = new Set(['img', 'select', 'textarea', 'input']);
  const PII_FIELDS = 'img[alt], select, textarea, input:not([type]), input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input[type="search"], input[type="date"], input[type="number"]';
  const PII_ATTR = 'data-powerloader-pii';
  const PII_FIELD_ATTR = 'data-powerloader-pii-field';

  // Whether a piece of text (a text node, or a box's value) can't be seen on the page. A look is shown to the person
  // on the page itself, and what is sent to the AI must be what they were shown there: words they can't see (written
  // for the AI, say) are never sent. Text is left out only when it is sure not to be seen; when unsure it is kept, so
  // it is both shown and sent. Left out: no box (display none, a closed details), hidden (visibility,
  // content-visibility), see-through (opacity, filter: opacity()), a font under 4px, a box of 1px or less (scale(0),
  // a zero-sized box), clipped away (overflow hidden or clip by the box it is in, clip-path: inset(), clip: rect()),
  // off the page where no scrolling reaches (text-indent, left: -9999px), or the colour of a plain background behind
  // it. Not checked: text covered by another box (the person may scroll it out from under a fixed header) and text
  // made tiny by a transform. Without layout (a test's DOM) only the styles count. One call's answers are cached;
  // capture.js uses the same function, so the snapshot holds what the look holds.
  const RGBA = /^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/;
  const HEX = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;
  const parseColour = (c) => {
    const m = RGBA.exec(c);
    if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : m[5] ? m[4] / 100 : +m[4]];
    const h = HEX.exec(c);
    return h ? [0, 2, 4].map((i) => parseInt(h[1].slice(i, i + 2), 16)).concat(h[2] ? parseInt(h[2], 16) / 255 : 1) : null;
  };
  const CLIPS = /^(hidden|clip)$/;
  // A box draws its own background and value: its colours are never a reason to leave it out.
  const FIELD_TAG = /^(input|textarea|select|button)$/;
  // The boxes of a table that content-visibility doesn't apply to: the table and its rows, cells, columns and groups.
  const TABLE_BOXES = /^(?:inline-)?table$|^table-(?:row|cell|column|row-group|header-group|footer-group|column-group)$/;
  function unseenIn() {
    const doc = document;
    // The box an element or text is in, across a shadow root's edge to its host: a component's text is read (pageText),
    // so it is judged in the boxes it is drawn in.
    const up = (n) => n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.nodeType === 11 ? n.parentNode.host : null);
    const top = doc.documentElement;
    const laidOut = top.clientWidth > 0;
    const styles = new Map();
    const css = (el) => { let s = styles.get(el); if (!s) { s = getComputedStyle(el); styles.set(el, s); } return s; };
    const prop = (s, name) => s.getPropertyValue(name);
    // A style a test's DOM doesn't give is as if it were none.
    const none = (v) => !v || v === 'none';
    const memo = (fn) => { const m = new Map(); return (el) => { if (!m.has(el)) m.set(el, fn(el)); return m.get(el); }; };

    // Any CSS colour as [r, g, b, a]: the browser's own colour parser (a canvas) for oklch(), color(), color-mix()
    // and the rest. A canvas that answers with noise (fingerprinting protection) isn't used; an unknown colour is null.
    const colours = new Map();
    let ctx;
    let pixels;
    const canvasColour = (c) => {
      if (ctx === undefined) { try { ctx = laidOut ? doc.createElement('canvas').getContext('2d', { willReadFrequently: true }) : null; } catch { ctx = null; } }
      if (!ctx) return null;
      ctx.fillStyle = '#010203';
      ctx.fillStyle = c;
      const said = parseColour(ctx.fillStyle);
      if (said) return ctx.fillStyle === '#010203' && !/^#010203$/i.test(c) ? null : said;
      const read = (x) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = x; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
      try {
        if (pixels === undefined) pixels = read('rgb(10, 200, 30)').join() === '10,200,30,1';
        return pixels ? read(c) : null;
      } catch { pixels = false; return null; }
    };
    const colour = (c) => {
      let v = colours.get(c);
      if (v === undefined) { const t = String(c || '').trim(); v = parseColour(t) || canvasColour(t); colours.set(c, v); }
      return v;
    };
    // Forced colours or a dark scheme: what is painted isn't what the styles say, so colour never hides text.
    const darkOk = !/dark/.test(prop(css(top), 'color-scheme')) && !doc.querySelector('meta[name="color-scheme" i][content*="dark" i]');
    const colourCounts = darkOk && !globalThis.matchMedia?.('(forced-colors: active)')?.matches;

    const filterOpacity = (f) => { let o = 1; for (const m of String(f).matchAll(/opacity\(\s*([\d.]+)(%?)\s*\)/g)) o *= m[2] ? m[1] / 100 : +m[1]; return o; };

    // Where an element's content can be seen at all, in the window's coordinates: the boxes it is in that cut off
    // what overflows them, and clip-path and clip. null: nothing cuts it. Overflow cuts only what is laid out in
    // the box: a positioned element escapes the boxes between it and the one it is placed by.
    const cut = (a, l, t, r, b) => (a ? { l: Math.max(a.l, l), t: Math.max(a.t, t), r: Math.min(a.r, r), b: Math.min(a.b, b) } : { l, t, r, b });
    const lengths = (v, size) => (/%$/.test(v) ? parseFloat(v) / 100 * size : parseFloat(v) || 0);
    const holdsFixed = (s) => !none(s.transform) || !none(s.filter) || !none(s.perspective) || /paint|layout|strict|content/.test(s.contain || '') || /transform|perspective|filter/.test(s.willChange || '');
    const viewportClips = (axis) => {
      const v = prop(css(top), `overflow-${axis}`);
      return CLIPS.test(v === 'visible' && doc.body ? prop(css(doc.body), `overflow-${axis}`) : v);
    };
    // Cuts an element makes to what is drawn of it and all it holds (clip-path: inset(), clip: rect()).
    const drawnCut = (e, s, area) => {
      let box = null;
      const rect = () => (box ||= e.getBoundingClientRect());
      const inset = /^inset\(([^)]*)\)/.exec(s.clipPath || '');
      if (inset) {
        const r = rect();
        const v = inset[1].split(/\s+round\s+/)[0].trim().split(/\s+/);
        const [it, ir, ib, il] = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
        area = cut(area, r.left + lengths(il, r.width), r.top + lengths(it, r.height), r.right - lengths(ir, r.width), r.bottom - lengths(ib, r.height));
      }
      const clip = /^rect\(([^)]*)\)/.exec(s.clip || '');
      if (clip && (s.position === 'absolute' || s.position === 'fixed')) {
        const r = rect();
        const [ct, cr, cb, cl] = clip[1].split(/\s*,\s*|\s+/);
        const at = (v, from, auto) => (v === 'auto' ? auto : from + parseFloat(v));
        area = cut(area, at(cl, r.left, r.left), at(ct, r.top, r.top), at(cr, r.left, r.right), at(cb, r.top, r.bottom));
      }
      return area;
    };
    const both = (a, b) => (!a ? b : !b ? a : cut(a, b.l, b.t, b.r, b.b));

    // One record for each element, made from the record of the one it is in (each element's styles read once):
    //   op        how see-through it is drawn, with all it is in (opacity, filter: opacity())
    //   skipped   its box isn't drawn: in a closed details (but its summary) or a content-visibility: hidden box
    //   bare      text right in it isn't drawn: skipped, or it is itself such a box
    //   box       where its own box can be seen (the boxes it is in, its own clip-path and clip); null: anywhere
    //   area      where what is laid out in it can be seen: box, cut by its own overflow
    //   scrolls   it is in a box that scrolls on its own, which may hold it further down or right
    const infos = new Map();
    const TOP = { pinned: false, op: 1, skipped: false, closed: false, hides: false, area: null, scrolls: false };
    const info = (el) => {
      let i = infos.get(el);
      if (i) return i;
      const parent = up(el);
      const p = parent ? info(parent) : TOP;
      const s = css(el);
      const so = s.opacity;
      const o = so === '' ? 1 : +so;
      const f = s.filter;
      const op = p.op * (o >= 0 ? o : 1) * (f === 'none' || !f ? 1 : filterOpacity(f));
      const skipped = p.hides || (p.closed && el.localName !== 'summary');
      const pos = s.position;
      // Fixed or sticky, or in a box that is: where it is drawn follows the window as the page scrolls.
      const pinned = p.pinned || pos === 'fixed' || pos === 'sticky';
      const closed = el.localName === 'details' && !el.open;
      const display = s.display;
      // An inline box (not inline-block) or one with no box of its own: overflow and content-visibility don't apply
      // to it, nor content-visibility to a table or its internal boxes (rows, cells, groups), so they aren't read. A
      // table's caption is a box of its own: content-visibility hides it (Firefox).
      const flat = display === 'inline' || display === 'contents';
      const hides = skipped || (!flat && !TABLE_BOXES.test(display) && s.contentVisibility === 'hidden');
      i = { s, display, pinned, op, skipped, closed, hides, bare: hides || closed, box: null, area: null, scrolls: p.scrolls, bg: undefined, hid: undefined };
      if (laidOut) {
        let box = pos === 'absolute' || pos === 'fixed' ? escaped(el, pos) : p.area;
        const cp = s.clipPath;
        if ((cp && cp !== 'none') || ((pos === 'absolute' || pos === 'fixed') && s.clip !== 'auto')) box = drawnCut(el, s, box);
        let area = box;
        // overflow first: one read for the most usual, visible.
        const ov = flat ? 'visible' : s.overflow;
        const ox = ov === 'visible' ? ov : s.overflowX;
        const oy = ov === 'visible' ? ov : s.overflowY;
        const x = ox === 'hidden' || ox === 'clip';
        const y = oy === 'hidden' || oy === 'clip';
        const own = el !== top && el !== doc.body;
        if ((x || y) && own) {
          const r = el.getBoundingClientRect();
          const scaled = !none(s.transform);
          const l = scaled ? r.left : r.left + el.clientLeft;
          const t = scaled ? r.top : r.top + el.clientTop;
          area = cut(area, x ? l : -Infinity, y ? t : -Infinity, x ? (scaled ? r.right : l + el.clientWidth) : Infinity, y ? (scaled ? r.bottom : t + el.clientHeight) : Infinity);
        }
        i.box = box;
        i.area = area;
        if (own && !p.scrolls && (ox === 'auto' || ox === 'scroll' || oy === 'auto' || oy === 'scroll')) i.scrolls = el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth;
      }
      infos.set(el, i);
      return i;
    };
    // Where a positioned element's box can be seen: the clip-path and clip of the boxes between it and the one it
    // is placed by, and what that one's content area allows.
    const escaped = (el, pos) => {
      const placedBy = pos === 'absolute' ? (q) => css(q).position !== 'static' || holdsFixed(css(q)) : (q) => holdsFixed(css(q));
      let area = null;
      let q = up(el);
      for (; q && !placedBy(q); q = up(q)) area = drawnCut(q, css(q), area);
      return q ? both(area, info(q).area) : area;
    };

    // The colour behind an element's text, or null when that isn't sure: a picture, a gradient or a pseudo-element
    // painted behind it, a part see-through background, text clipped to its background, or a box placed over others.
    // The page's own background is white unless it may be dark.
    const pseudoPaints = (el) => anyPseudos() && ['::before', '::after'].some((p) => {
      const s = getComputedStyle(el, p);
      if (s.content === 'none' || s.content === 'normal') return false;
      const bg = colour(s.backgroundColor);
      return !bg || bg[3] > 0 || !none(s.backgroundImage) || !none(s.boxShadow) || lined(s);
    });
    // A border, outline or shadow drawn by a box: what it paints isn't modelled, so text near it is never left out
    // for its colour.
    const lined = (s) => !none(s.boxShadow) || (!none(s.outlineStyle) && parseFloat(s.outlineWidth) > 0) || !none(s.borderImageSource)
      || ['Top', 'Right', 'Bottom', 'Left'].some((side) => !none(s[`border${side}Style`]) && parseFloat(s[`border${side}Width`]) > 0 && (colour(s[`border${side}Color`])?.[3] ?? 1) > 0);
    // A table's columns paint their backgrounds under its cells.
    const columnsPaint = memo((table) => [...table.children].filter((c) => c.localName === 'colgroup' || c.localName === 'col').flatMap((c) => [c, ...c.children]).some((c) => {
      const s = css(c);
      return !none(s.backgroundImage) || (colour(s.backgroundColor)?.[3] ?? 1) > 0;
    }));
    // The colour behind an element's text, from the nearest opaque background; null when that isn't sure.
    const WHITE = [255, 255, 255, 1];
    const behind = (el) => {
      if (!el || el.nodeType !== 1) return WHITE;
      const i = info(el);
      if (i.bg === undefined) i.bg = backOf(el);
      return i.bg;
    };
    const backOf = (el) => {
      const s = css(el);
      const c = s.backgroundColor;
      // Most boxes have no background: transparent, and nothing to read but where it is placed.
      if (c === 'rgba(0, 0, 0, 0)' && s.backgroundImage === 'none') return s.position === 'absolute' || s.position === 'fixed' || s.position === 'sticky' ? null : behind(up(el));
      if (!none(s.backgroundImage)) return null;
      const bg = colour(c);
      if (!bg || (bg[3] > 0.01 && bg[3] < 0.99)) return null;
      if (bg[3] >= 0.99) return bg;
      return s.position === 'absolute' || s.position === 'fixed' || s.position === 'sticky' ? null : behind(up(el));
    };
    // Up to where its background comes from, no box draws a border, outline or shadow, a table's columns paint
    // nothing, and nothing is clipped to text.
    const plainUnder = memo((e) => {
      if (!e || e.nodeType !== 1) return true;
      const s = css(e);
      if (lined(s) || (e.localName === 'table' && columnsPaint(e)) || /text/.test(prop(s, 'background-clip') + prop(s, '-webkit-background-clip'))) return false;
      return (colour(s.backgroundColor)?.[3] ?? 1) >= 0.99 || plainUnder(up(e));
    });
    // Painted as the styles say: no filter but opacity, no blending, no outline or shadow on the letters.
    const plain = memo((el) => {
      if (!el || el.nodeType !== 1) return true;
      const s = css(el);
      if (!none(s.filter) && !/^(\s*opacity\([^)]*\))+$/.test(s.filter)) return false;
      if (s.mixBlendMode && s.mixBlendMode !== 'normal') return false;
      if (/text/.test(prop(s, 'background-clip') + prop(s, '-webkit-background-clip'))) return false;
      return plain(up(el));
    });
    // Other boxes that paint where the text is (a picture, a coloured box, a border or shadow, a pseudo-element),
    // other than those it is in: only looked for when the colour alone would leave the text out. Indexed once by
    // where they are on the page, in squares of 256px, so each text looks only at those near it.
    const CELL = 256;
    let grid = null;
    const reach = (s) => {
      let n = 0;
      for (const m of `${s.boxShadow} ${s.outlineWidth} ${s.outlineOffset}`.matchAll(/-?[\d.]+px/g)) n += Math.abs(parseFloat(m[0]));
      return n;
    };
    const cellsOf = (l, t, r, b, fn) => {
      for (let y = Math.floor(t / CELL); y <= Math.floor(b / CELL); y++) for (let x = Math.floor(l / CELL); x <= Math.floor(r / CELL); x++) fn(`${x},${y}`);
    };
    const painters = () => {
      grid = { cells: new Map(), wide: [] };
      // The page's own boxes and its components' (a shadow root's), as the text read is from both.
      for (const e of [doc.body, ...roots().filter((r) => r !== doc)].flatMap((r) => Array.from(r.querySelectorAll('*')))) {
        const s = css(e);
        const bg = colour(s.backgroundColor);
        const own = /^(img|video|canvas|svg|picture|iframe|object|embed|input|select|textarea|button)$/.test(e.localName)
          || !none(s.backgroundImage) || !bg || bg[3] > 0 || lined(s);
        const pseudo = !own && pseudoPaints(e);
        if (!own && !pseudo) continue;
        // A box pinned to the window may be under any text as the page scrolls.
        if (info(e).pinned) { grid.wide.push({ e, l: -Infinity, t: -Infinity, r: Infinity, b: Infinity }); continue; }
        const b = e.getBoundingClientRect();
        // A shadow or outline reaches out of its box by what the styles say; a pseudo-element may be placed a little
        // way out of it (64px).
        const m = reach(s) + (pseudo ? 64 : 0);
        const box = { e, l: b.left + sx - m, t: b.top + sy - m, r: b.right + sx + m, b: b.bottom + sy + m };
        if ((box.r - box.l) * (box.b - box.t) > 64 * CELL * CELL) { grid.wide.push(box); continue; }
        cellsOf(box.l, box.t, box.r, box.b, (k) => { if (!grid.cells.has(k)) grid.cells.set(k, []); grid.cells.get(k).push(box); });
      }
    };
    const painted = (el, r) => {
      if (!grid) painters();
      const l = r.left + sx;
      const t = r.top + sy;
      const rt = r.right + sx;
      const bt = r.bottom + sy;
      // A box it is in, across shadow roots' edges, is behind it, not over it.
      const holds = (e) => { for (let q = el; q; q = up(q)) if (q === e) return true; return false; };
      const hit = (p) => p.l < rt && p.r > l && p.t < bt && p.b > t && !holds(p.e);
      if (grid.wide.some(hit)) return true;
      let found = false;
      cellsOf(l, t, rt, bt, (k) => { if (!found && grid.cells.get(k)?.some(hit)) found = true; });
      return found;
    };
    const looksLike = (fg, bg) => {
      if (!fg) return false;
      if (!bg) return fg[3] < 0.05;
      const mix = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
      return Math.abs(mix[0] - bg[0]) + Math.abs(mix[1] - bg[1]) + Math.abs(mix[2] - bg[2]) < 24;
    };
    // Whether text in an element is the colour of what is behind it, for sure. The cheap test (its fill colour on the
    // nearest opaque background) first; only then all that could paint something else under it.
    const colourHides = (el) => {
      const i = info(el);
      if (i.hid === undefined) i.hid = colourOf(el);
      return i.hid;
    };
    // The opaque background colours of the boxes an element is in, and the page's own white: text not of one of
    // them can't be hidden by its colour (it is judged on the nearest opaque one, behind()), so nothing more is read.
    const backsOf = (el) => {
      if (!el) return [WHITE];
      const i = info(el);
      if (!i.backs) {
        const list = backsOf(up(el));
        const c = colour(i.s.backgroundColor);
        i.backs = c && c[3] >= 0.99 ? [...list, c] : list;
      }
      return i.backs;
    };
    const colourOf = (el) => {
      if (!colourCounts || FIELD_TAG.test(el.localName)) return false;
      const s = css(el);
      // The letters are painted in their fill colour (most often the colour itself, which the fill then says).
      const fg = colour(s.webkitTextFillColor || s.color);
      if (!fg || (fg[3] >= 0.05 && !backsOf(el).some((b) => looksLike(fg, b))) || !looksLike(fg, behind(el))) return false;
      return none(s.textShadow) && !(parseFloat(prop(s, '-webkit-text-stroke-width')) > 0) && plain(el) && plainUnder(el);
    };
    // A pseudo-element painting under the text, in it or any box it is in.
    // Pseudo-elements come only from style sheets: none that say ::before or ::after (and all readable) means none.
    let pseudos;
    const anyPseudos = () => {
      if (pseudos !== undefined) return pseudos;
      const said = (rules) => [...rules].some((r) => (r.cssRules && said(r.cssRules)) || /:(before|after)\b/i.test(r.selectorText || ''));
      pseudos = [...doc.styleSheets, ...(doc.adoptedStyleSheets || [])].some((sheet) => { try { return said(sheet.cssRules); } catch { return true; } });
      return pseudos;
    };
    const pseudoUnder = memo((el) => !!el && el.nodeType === 1 && (pseudoPaints(el) || pseudoUnder(up(el))));

    const range = laidOut ? doc.createRange() : null;
    const sx = window.scrollX;
    const sy = window.scrollY;
    const wide = viewportClips('x') ? sx + top.clientWidth : Math.max(top.scrollWidth, doc.body?.scrollWidth || 0);
    const tall = viewportClips('y') ? sy + top.clientHeight : Math.max(top.scrollHeight, doc.body?.scrollHeight || 0);
    const unseen = (node) => {
      const field = node.nodeType === Node.ELEMENT_NODE;
      let el = field ? node : up(node);
      if (!el) return true;
      let i = info(el);
      while (el !== top && i.display === 'contents') { el = up(el); i = info(el); }
      const s = i.s;
      // Each style read once: a read costs, and there is one for each text on the page.
      const vis = s.visibility;
      if (vis === 'hidden' || vis === 'collapse' || i.op < 0.05 || (field ? i.skipped : i.bare)) return true;
      const size = s.fontSize;
      if (size.endsWith('px') && parseFloat(size) < 4) return true;
      if (!laidOut) return !el.getClientRects().length || colourHides(el);
      let r;
      if (field) r = node.getBoundingClientRect();
      else { range.selectNodeContents(node); r = range.getBoundingClientRect(); }
      if (r.width <= 1 || r.height <= 1) return true;
      // Off the page where no scrolling reaches; a box that scrolls on its own may hold it further down or right.
      if (r.right + sx <= 0 || r.bottom + sy <= 0 || (!i.scrolls && (r.left + sx >= wide || r.top + sy >= tall))) return true;
      // A text is cut by the box it is in; a box itself (a field, a picture) by the boxes it is in, not by its own overflow.
      const area = field ? i.box : i.area;
      // What is left of it once cut: a sliver under 4px across or down shows nothing that can be read.
      if (area && (Math.min(area.r, r.right) - Math.max(area.l, r.left) < 4 || Math.min(area.b, r.bottom) - Math.max(area.t, r.top) < 4)) return true;
      return colourHides(el) && !pseudoUnder(el) && !painted(el, r);
    };
    // Whether an element is laid out as a block (not inline), as it read it: for the caller's blocks (pageText).
    unseen.block = (el) => !info(el).display.startsWith('inline');
    return unseen;
  }

  // Whether an element can't be seen as a box (lib/agent.js unseenIn() on the element itself). A checkbox, radio or
  // file box drawn by its label instead (made see-through, its label styled) is seen when its label's words are.
  function boxUnseenIn(unseen = unseenIn()) {
    const wordsSeen = (el) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) if (t.nodeValue.trim() && !unseen(t)) return true;
      return false;
    };
    return (el) => {
      if (!unseen(el)) return false;
      if (el.localName === 'input' && /^(checkbox|radio|file)$/i.test(el.type) && el.labels?.length) return ![...el.labels].some(wordsSeen);
      return true;
    };
  }

  const cellOf = (el) => el.closest?.('td, th');
  // The page as the person sees it: a web component's shadow root is part of it (lib/locators.js reads it too),
  // never one of Power Loader's own. A frame isn't: what is read of the page to be sent anywhere (the assistant,
  // a template request) is what the preview can show on the page, and it can't show a frame's text in its place.
  // Without lib/locators.js, the page's own tree.
  const Lx = () => root.PowerLoaderLocators || null;
  const shadowOf = (el) => (Lx() ? Lx().shadowOf(el) : null);
  const upOf = (el) => el.parentElement || (el.parentNode && el.parentNode.nodeType === 11 ? el.parentNode.host : null) || null;
  // closest() across shadow roots' edges: an element in a component inside a <nav> is in the nav.
  const closestDeep = (el, sel) => {
    for (let e = el; e;) {
      const hit = e.closest(sel);
      if (hit) return hit;
      const r = e.getRootNode();
      e = r && r.nodeType === 11 ? r.host : null;
    }
    return null;
  };
  // The nodes under node, in reading order, one level: a host's shadow root (its slots showing what is put in them,
  // or their own content when nothing is) in place of its children. Called for each: fn(child).
  function eachKid(n, fn) {
    const sr = n.nodeType === 1 ? shadowOf(n) : null;
    if (!sr && n.localName === 'slot' && n.assignedNodes && n.getRootNode().host) {
      const put = n.assignedNodes();
      if (put.length) { for (const c of put) fn(c); return; }
    }
    for (let c = (sr || n).firstChild; c; c = c.nextSibling) fn(c);
  }
  // Elements whose text is never read (PII_SKIP): all are tag names. And those a template request leaves out whole
  // (lib/ai/snapshot.js cleanHtml()), whose attributes are never sent.
  const SKIP_TAGS = new Set(PII_SKIP.split(/\s*,\s*/));
  const UNSENT_TAGS = new Set('style noscript svg iframe link meta template canvas object embed video audio source picture base script'.split(' '));
  function pageText() {
    const nodes = [];
    let text = '';
    let lastBlock = null;
    // What the person can't see is left out (unseenIn()), in a component's shadow root too.
    const unseen = unseenIn();
    const blockOf = (el) => {
      for (let e = el; e && e !== document.body; e = upOf(e)) if (unseen.block(e)) return e;
      return document.body;
    };
    let lastCell = null;
    const put = (node, block, value, field) => {
      // A table's cells in one row are joined by a tab, as the browser's own text of a page has them: a value is
      // then in its heading's column (a date of birth in a Date of birth column, privacy-detect.js).
      if (block !== lastBlock) {
        const cell = cellOf(block) || null;
        if (lastBlock) text += cell && lastCell && cell !== lastCell && cell.parentElement === lastCell.parentElement ? '\t' : '\n';
        lastCell = cell;
      }
      lastBlock = block;
      nodes.push(field ? { node, start: text.length, length: value.length, field, value } : { node, start: text.length, length: value.length, field });
      text += value;
    };
    // A seen element's title or aria-label, after its text in brackets ("58 (Born 09/10/1968)", "☎ Call (Call 07700
    // 900037)"): a template request sends them (lib/ai/snapshot.js keeps both, cut as there), so the person sees
    // them in the look too, and the element is drawn as a box is. Not where its own text already says it.
    // from: where the element's own text, as this walk read it (what is seen of it), starts. A list's options'
    // titles are sent with it (cleanHtml keeps them), so they are said after its value. An element judged unseen
    // isn't said: the copy a template request sends has its title and aria-label taken out (lib/capture.js).
    const ATTRS = ['title', 'aria-label'];
    const said = (el, from) => {
      const opts = el.localName === 'select' ? [...el.options].filter((o) => !o.hidden && ATTRS.some((a) => o.hasAttribute(a))) : [];
      if (!opts.length && !ATTRS.some((a) => el.hasAttribute(a))) return;
      const own = clean(text.slice(from)).toLowerCase();
      const words = [...new Set([el, ...opts].flatMap((e) => ATTRS.map((a) => clean(e.getAttribute(a) || ''))).filter(Boolean))]
        .map((t) => (t.length > 120 ? `${t.slice(0, 120)}…` : t)).filter((t) => !own.includes(t.toLowerCase()));
      if (!words.length || unseen(el)) return;
      const block = blockOf(el);
      if (text && !/\s$/.test(text) && lastBlock === block) text += ' ';
      put(el, block, `(${words.join('; ')})`, true);
    };
    // One walk of the page, in reading order. skip: in an element whose text is never read (a script, a list's
    // options, a field's own text). unsent: in one a template request leaves out. A field (a box, a list, a picture
    // shown by its words) is read as its value.
    const walk = (n, skip, unsent) => eachKid(n, (c) => {
      if (c.nodeType === Node.TEXT_NODE) {
        const p = c.parentElement;
        if (!skip && p && c.nodeValue.trim() && !unseen(c)) put(c, blockOf(p), c.nodeValue, false);
        return;
      }
      if (c.nodeType !== Node.ELEMENT_NODE) return;
      const gone = unsent || UNSENT_TAGS.has(c.localName);
      const from = text.length;
      if (FIELD_NAMES.has(c.localName) && c.matches(PII_FIELDS)) {
        // A field is its own block, so its value never runs into the label text.
        if (fieldText(c).trim() && !unseen(c)) put(c, c, fieldText(c), true);
      } else walk(c, skip || SKIP_TAGS.has(c.localName), gone);
      if (!gone) said(c, from);
    });
    walk(document.body, false, false);
    return { text, nodes };
  }

  // The document and the shadow roots in it Power Loader reads (highlights may be in any of them).
  function allRoots() {
    const out = [document];
    if (!Lx()) return out;
    for (let i = 0; i < out.length; i++) {
      for (const el of out[i].querySelectorAll('*')) { const sr = shadowOf(el); if (sr) out.push(sr); }
    }
    return out;
  }
  // Worked out once for each message, and again after a change only on a page that has shadow roots: a busy page
  // is looked at every 50 ms while it settles.
  let rootsNow = null;
  const roots = () => rootsNow || (rootsNow = allRoots());
  const inRoots = (sel) => roots().flatMap((r) => Array.from(r.querySelectorAll(sel)));

  function clearHighlights() {
    const parents = new Set();
    inRoots(`mark[${PII_ATTR}]`).forEach((m) => {
      parents.add(m.parentNode);
      m.replaceWith(document.createTextNode(m.textContent));
    });
    parents.forEach((p) => p.normalize());
    inRoots(`[${PII_FIELD_ATTR}]`).forEach((f) => {
      f.removeAttribute(PII_FIELD_ATTR);
      f.style.removeProperty('box-shadow');
    });
  }

  function highlightPII(expectedText, spans) {
    clearHighlights();
    const { text, nodes } = pageText();
    if (text !== expectedText) throw new Error('The page changed since it was scanned; scan again');
    if (!document.getElementById('powerloader-pii-style')) {
      const style = document.createElement('style');
      style.id = 'powerloader-pii-style';
      style.textContent = `mark[${PII_ATTR}]{color:#111;border-radius:3px;padding:0 1px;box-shadow:0 0 0 1px rgba(0,0,0,.25)}`
        + `mark[${PII_ATTR}].powerloader-flash,[${PII_FIELD_ATTR}].powerloader-flash{outline:3px solid #2f5f8f;outline-offset:2px}`;
      document.head.append(style);
    }
    // Pieces of each span per text node, wrapped right-to-left within a node so earlier offsets stay valid.
    // Form fields cannot contain markup, so a field holding any finding gets a coloured ring instead.
    const pieces = [];
    spans.forEach((s, idx) => {
      for (const { node, ni, from, to, field } of piecesOf(nodes, s.start, s.end)) {
        if (field) {
          const ids = node.getAttribute(PII_FIELD_ATTR);
          node.setAttribute(PII_FIELD_ATTR, ids ? `${ids} ${idx}` : String(idx));
          node.style.setProperty('box-shadow', `0 0 0 3px ${s.color}`, 'important');
          continue;
        }
        pieces.push({ node, ni, from, to, idx, s });
      }
    });
    pieces.sort((a, b) => a.ni - b.ni || b.from - a.from);
    for (const p of pieces) {
      const mid = p.node.splitText(p.from);
      mid.splitText(p.to - p.from);
      const mark = document.createElement('mark');
      mark.setAttribute(PII_ATTR, String(p.idx));
      mark.style.background = p.s.color;
      mark.title = `${p.s.name} (${Math.round(p.s.score * 100)}%)`;
      mid.replaceWith(mark);
      mark.append(mid);
    }
    return { marked: spans.length };
  }

  function focusHighlight(idx) {
    const marks = inRoots(`mark[${PII_ATTR}="${Number(idx)}"], [${PII_FIELD_ATTR}~="${Number(idx)}"]`);
    if (!marks.length) return false;
    marks[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    marks.forEach((m) => m.classList.add('powerloader-flash'));
    setTimeout(() => marks.forEach((m) => m.classList.remove('powerloader-flash')), 1600);
    return true;
  }

  // ---------------------------------------------------------------- what the assistant will read, on the page

  // While the person decides whether to let the assistant read this page (sidebar/look.js): everything it would
  // read is tinted, each value it would get as a placeholder is covered by that placeholder's name, and each value
  // found but sent as written is outlined. The page's own DOM is never changed: the tint is a CSS highlight over
  // its text (or boxes, where highlights can't be set) and the rest is drawn in a closed shadow root over the
  // page, so taking it away puts the page back exactly as it was. A trusted click on a value asks the sidebar to
  // switch it; the sidebar decides, and the page only draws what it is told.
  const PREVIEW_HL = 'powerloader-read';
  const PREVIEW_STYLE = 'powerloader-preview-style';
  const READ_RGB = '76,44,146';
  const READ_ALPHA = 0.17;
  const SWEEP = 850; // ms: the reading sweep, top of the window to the bottom
  const MAX_READ_BOXES = 1500; // the tint drawn as boxes, when highlights can't be set: at most this many
  let preview = null;

  const PREVIEW_CSS = `
:host{all:initial}
.layer{position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden;font:13px/1.35 Arial,sans-serif}
.box{position:absolute;box-sizing:border-box;border-radius:3px}
.read{background:rgba(${READ_RGB},${READ_ALPHA});opacity:0;transition:opacity .3s}
.field{outline:2px solid rgba(${READ_RGB},.55);outline-offset:1px;background:rgba(${READ_RGB},.07);opacity:0;transition:opacity .3s}
.read.on,.field.on{opacity:1}
.cover{pointer-events:auto}
.cover.named{display:flex}
.cover>i{position:absolute;inset:-1px;background:#4c2c92;border-radius:3px;box-shadow:0 1px 3px rgba(0,0,0,.35);clip-path:inset(0 100% 0 0);transition:clip-path .3s cubic-bezier(.2,.7,.3,1)}
.cover>b{position:relative;display:flex;flex:1;align-items:center;justify-content:center;height:100%;padding:0 4px;color:#fff;font:700 var(--fs,12px)/1 Arial,sans-serif;white-space:nowrap;opacity:0;transition:opacity .2s .2s}
.cover.on>i{clip-path:inset(0 0 0 0)}
.cover.on>b{opacity:1}
.cover.sent>i{animation:pulse .5s}
.plain{pointer-events:auto;box-shadow:inset 0 -2px 0 rgba(76,44,146,.55);opacity:0;transition:opacity .3s}
.plain.on{opacity:1}
[data-toggle]{cursor:pointer}
.flash{animation:flash 1.3s}
.now,.now>*{transition:none!important}
.scan{position:absolute;left:0;right:0;top:0;height:3px;background:linear-gradient(90deg,rgba(143,111,216,0),#8f6fd8 20%,#c7b4f2 50%,#8f6fd8 80%,rgba(143,111,216,0));box-shadow:0 0 16px 5px rgba(143,111,216,.45);opacity:0}
.banner{position:absolute;z-index:2;bottom:16px;left:50%;transform:translate(-50%,calc(100% + 24px));transition:transform .35s cubic-bezier(.2,.7,.3,1),opacity .35s;background:#0b0c0c;color:#fff;padding:8px 14px 9px;border-radius:6px;border-left:6px solid #8f6fd8;max-width:min(38em,90vw);box-shadow:0 4px 16px rgba(0,0,0,.3)}
.banner b{display:block;font-size:14px}
.banner span{color:#ddd}
.banner.on{transform:translate(-50%,0)}
.banner.warn{border-left-color:#f47738}
.banner.small{left:12px;bottom:12px;transform:none;padding:5px 10px 6px;border-left-width:4px;opacity:.92}
.banner.small b{font-size:12px}
.banner.small span{display:none}
.out .cover,.out .plain,.out .field,.out .read,.out .banner{opacity:0!important;transition:opacity .4s,clip-path .3s,transform .35s!important}
.out.no .cover>i{clip-path:inset(0 0 0 100%)}
.redact{position:absolute;z-index:3;pointer-events:auto;border:0;border-radius:4px;padding:5px 9px;background:#4c2c92;color:#fff;font:700 13px/1 Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer}
.redact:hover{background:#3d2375}
.calm *{transition:none!important;animation:none!important}
@keyframes flash{0%,100%{box-shadow:0 0 0 0 rgba(47,95,143,0)}25%,60%{box-shadow:0 0 0 4px #2f5f8f}}
@keyframes pulse{0%{transform:scale(1)}40%{transform:scale(1.08);background:#6b46c1}100%{transform:scale(1)}}
`;

  const calm = () => !!root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // The elements whose overflow can hide part of what's inside them: a value scrolled out of a box isn't drawn.
  function clippersOf(el) {
    const out = [];
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = upOf(e)) {
      const s = getComputedStyle(e);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') out.push(e);
    }
    return out;
  }
  function clipRect(r, clippers) {
    let { left, top, right, bottom } = r;
    left = Math.max(left, 0); top = Math.max(top, 0); right = Math.min(right, root.innerWidth); bottom = Math.min(bottom, root.innerHeight);
    for (const c of clippers) {
      const b = c.getBoundingClientRect();
      left = Math.max(left, b.left); top = Math.max(top, b.top); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom);
    }
    return right - left >= 1 && bottom - top >= 1 ? { left, top, width: right - left, height: bottom - top, full: r.height } : null;
  }
  const rangeOf = (node, from, to) => { const r = document.createRange(); r.setStart(node, from); r.setEnd(node, to); return r; };

  // The pieces of a stretch of the page's text: [{ node, from, to, field }], from pageText()'s nodes.
  // The nodes are in the text's order, so the first that reaches the stretch is found by halving, and only those in
  // it are looked at: a long page has thousands of nodes and of findings. ni: the node's index.
  function piecesOf(nodes, start, end) {
    const out = [];
    let lo = 0;
    let hi = nodes.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (nodes[m].start + nodes[m].length <= start) lo = m + 1; else hi = m; }
    for (let ni = lo; ni < nodes.length && nodes[ni].start < end; ni++) {
      const n = nodes[ni];
      const nEnd = n.start + n.length;
      if (nEnd <= start) continue;
      out.push({ node: n.node, ni, from: Math.max(start, n.start) - n.start, to: Math.min(end, nEnd) - n.start, field: n.field });
    }
    return out;
  }

  // What is drawn for each span: a cover (redacted) or an outline (sent as written), over text or over a field.
  // A field can't show markup inside it, so a field holding a redaction is covered whole, with its value as sent.
  function itemsFor(nodes, spans) {
    const items = [];
    const fields = new Map();
    spans.forEach((s, i) => {
      for (const p of piecesOf(nodes, s.start, s.end)) {
        // By the entry, not the element: a box with a title is two entries (its value, then its title, said()).
        if (p.field) {
          if (!fields.has(p.ni)) fields.set(p.ni, []);
          fields.get(p.ni).push(s);
          continue;
        }
        items.push({ kind: s.redact ? 'cover' : 'plain', range: rangeOf(p.node, p.from, p.to), clippers: clippersOf(p.node.parentElement), key: s.key, i, span: s, label: s.label, toggle: s.toggle, first: !items.some((x) => x.i === i) });
      }
    });
    for (const [ni, list] of fields) {
      const n = nodes[ni];
      const el = n.node;
      const covers = list.filter((s) => s.redact);
      const clippers = clippersOf(el.parentElement);
      if (covers.length) {
        let text = '';
        let at = 0;
        for (const s of [...covers].sort((a, b) => a.start - b.start)) {
          const from = Math.max(s.start - n.start, at);
          text += n.value.slice(at, from) + (from < s.end - n.start ? `[${s.label}]` : '');
          at = Math.max(at, s.end - n.start);
        }
        text += n.value.slice(at);
        // One redaction in the field: a click switches it. More: switched in the sidebar, one by one.
        items.push({ kind: 'cover', el, clippers, key: covers.length === 1 ? covers[0].key : null, i: spans.indexOf(covers[0]), span: covers[0], label: text, toggle: covers.length === 1 && covers[0].toggle, first: true, field: true });
      } else {
        for (const s of list) items.push({ kind: 'plain', el, clippers, key: s.key, i: spans.indexOf(s), span: s, label: s.label, toggle: s.toggle, first: true });
      }
    }
    return items;
  }

  function rectsOf(item) {
    const raw = item.el ? [item.el.getBoundingClientRect()] : [...item.range.getClientRects()];
    return raw.map((r) => clipRect(r, item.clippers)).filter(Boolean);
  }

  // Each item's boxes where its text is now: called on scroll, resize and change, at most once a frame.
  function placeItem(item, layer) {
    const rects = rectsOf(item);
    item.boxes ||= [];
    while (item.boxes.length > rects.length) item.boxes.pop().remove();
    while (item.boxes.length < rects.length) {
      const box = document.createElement('div');
      box.className = `box ${item.kind}${item.shown ? ' on now' : ''}`;
      box.setAttribute('aria-hidden', 'true');
      if (item.kind === 'cover') {
        box.append(document.createElement('i'));
        // The placeholder's name on its first box, which grows to fit it: the name is read, not guessed at.
        if (item.first && item.boxes.length === 0) { const b = document.createElement('b'); b.textContent = item.label; box.append(b); box.classList.add('named'); }
      }
      if (item.kind === 'cover' || item.kind === 'plain') {
        box.title = item.kind === 'cover'
          ? `${item.label}: the assistant gets a placeholder here, not what’s written.${item.toggle ? ' Click to send it as written.' : ''}`
          : `${item.label}: sent to the assistant as written.${item.toggle ? ' Click to cover it.' : ''}`;
        if (item.toggle && item.key) {
          box.setAttribute('data-toggle', '');
          box.addEventListener('click', (e) => {
            // Only the person's own click: a page's script can't switch what is sent.
            if (!e.isTrusted || !preview) return;
            e.preventDefault();
            e.stopPropagation();
            browser.runtime.sendMessage({ type: 'powerloader:previewToggle', id: preview.id, key: item.key }).catch(() => {});
          });
          box.addEventListener('mousedown', (e) => { if (e.isTrusted) e.stopPropagation(); });
        }
      }
      layer.append(box);
      item.boxes.push(box);
    }
    rects.forEach((r, k) => {
      const box = item.boxes[k];
      box.style.cssText = `left:${r.left}px;top:${r.top}px;${box.classList.contains('named') ? 'min-width' : 'width'}:${r.width}px;height:${r.height}px;--fs:${Math.max(10, Math.min(14, Math.round(r.full * 0.72)))}px`;
    });
  }

  function placeAll() {
    if (!preview) return;
    preview.frame = 0;
    for (const item of preview.items) placeItem(item, preview.layer);
    for (const item of preview.readBoxes || []) placeItem(item, preview.layer);
    for (const item of preview.fields) placeItem(item, preview.layer);
    if (!preview.redact.hidden) placeRedactButton(preview);
  }
  const schedule = () => { if (preview && !preview.frame) preview.frame = root.requestAnimationFrame(placeAll); };

  function setReadAlpha(a) {
    const style = document.getElementById(PREVIEW_STYLE);
    if (style) style.textContent = `::highlight(${PREVIEW_HL}){background-color:rgba(${READ_RGB},${a});color:inherit}`;
  }

  // The tint over the page's text: a CSS highlight, which changes nothing in the page. Where highlights can't
  // be set, boxes in the overlay, up to a limit. Returns how it was drawn.
  function startTint(p, all) {
    // Text in a shadow root: the document's ::highlight style doesn't reach it, so it is tinted with boxes.
    const inShadow = (r) => r.range.startContainer.getRootNode() !== document;
    const ranges = all.filter((r) => !inShadow(r));
    const shadowed = all.filter(inShadow).slice(0, MAX_READ_BOXES);
    p.readBoxes = shadowed.length ? shadowed.map((r) => ({ kind: 'read', range: r.range, clippers: clippersOf(r.range.startContainer.parentElement) })) : null;
    try {
      const H = root.Highlight;
      const registry = root.CSS?.highlights;
      if (!H || !registry) throw new Error('no highlights');
      const style = document.createElement('style');
      style.id = PREVIEW_STYLE;
      (document.head || document.documentElement).append(style);
      setReadAlpha(READ_ALPHA);
      const hl = new H();
      // Tried at once, so a page where a highlight can't be filled falls back to boxes now, not halfway through.
      if (ranges[0]) { hl.add(ranges[0].range); hl.clear(); }
      registry.set(PREVIEW_HL, hl);
      p.highlight = hl;
      p.reveal(ranges, (r) => hl.add(r.range));
      return 'highlight';
    } catch {
      document.getElementById(PREVIEW_STYLE)?.remove();
      try { root.CSS?.highlights?.delete(PREVIEW_HL); } catch { /* none set */ }
      p.highlight = null;
      if (all.length > MAX_READ_BOXES) { p.readBoxes = null; return 'none'; }
      p.readBoxes = all.map((r) => ({ kind: 'read', range: r.range, clippers: clippersOf(r.range.startContainer.parentElement) }));
      return 'boxes';
    }
  }

  function bannerText(p) {
    p.banner.textContent = '';
    const b = document.createElement('b');
    const s = document.createElement('span');
    if (p.ended) {
      b.textContent = p.ended === 'sent' ? (p.words?.sent || 'Sent: the assistant reads this page now') : 'Not sent: nothing of this page left this computer';
    } else if (p.changed) {
      b.textContent = 'This page changed after it was read';
      s.textContent = 'What would be sent is what was read before. Check it in the Power Loader sidebar.';
    } else {
      b.textContent = p.words?.title || 'Highlighted: what the assistant will read';
      s.textContent = p.words?.note || 'Personal details are covered by what it sees in their place. The page is paused while you check it: click any text to redact it. Decide in the Power Loader sidebar.';
    }
    p.banner.classList.toggle('warn', !!p.changed && !p.ended);
    // Said in full when it changes; a moment later, a small tag in the corner, out of the page's way.
    p.banner.classList.remove('small');
    clearTimeout(p.shrink);
    if (!p.ended) p.shrink = setTimeout(() => { if (preview === p) p.banner.classList.add('small'); }, 4000);
    p.banner.append(b, s);
  }

  function endPreview() {
    const p = preview;
    if (!p) return;
    preview = null;
    if (p.frame) root.cancelAnimationFrame(p.frame);
    p.timers.forEach(clearTimeout);
    clearTimeout(p.shrink);
    clearInterval(p.watch);
    clearTimeout(p.checkTimer);
    p.observer?.disconnect();
    root.removeEventListener('scroll', p.onMove, true);
    root.removeEventListener('resize', p.onMove);
    if (p.onSelect) document.removeEventListener('selectionchange', p.onSelect);
    p.paused?.();
    p.host.remove();
    try { if (root.CSS?.highlights?.get(PREVIEW_HL) === p.highlight) root.CSS.highlights.delete(PREVIEW_HL); } catch { /* gone */ }
    document.getElementById(PREVIEW_STYLE)?.remove();
  }

  // The page as read is no longer the page shown: said once, on the page and to the sidebar.
  function previewChanged(p, gone = false) {
    if (gone) {
      browser.runtime.sendMessage({ type: 'powerloader:previewChanged', id: p.id, gone: true }).catch(() => {});
      endPreview();
      return;
    }
    if (p.changed) return;
    p.changed = true;
    bannerText(p);
    browser.runtime.sendMessage({ type: 'powerloader:previewChanged', id: p.id }).catch(() => {});
  }

  // Text the person selects on the page can be redacted too: a button by the selection asks the sidebar to add it.
  // One line, a few characters to 200, and only on the page's own text: never Power Loader's.
  // In the page's body, or in a shadow root of it Power Loader reads (never one of its own).
  const inPage = (node) => {
    for (let n = node; n;) {
      if (document.body.contains(n)) return true;
      const r = n.getRootNode();
      if (!r || r.nodeType !== 11 || !r.host || shadowOf(r.host) !== r) return false;
      n = r.host;
    }
    return false;
  };
  function selectedText() {
    const sel = root.getSelection?.();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!document.body.contains(range.commonAncestorContainer) && !inPage(range.commonAncestorContainer)) return null;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    return text.length >= 2 && text.length <= 200 ? { text, range } : null;
  }
  // While the page is checked it is paused: nothing on it acts on a click, a key or a form being sent, so nothing is
  // pressed, followed or typed into by mistake. The page's own scripts don't hear the person at all (each event is
  // stopped as it enters the window, before any element's handler; only a listener the page put on the window
  // itself, before this, would still hear it). Scrolling, selecting text and the browser's own shortcuts (copy,
  // find) still work, and so does what Power Loader draws. Returns the function that puts it all back.
  const SCROLL_KEYS = new Set([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Escape']);
  const CONTROL = 'input,textarea,select,option,button,summary,label,[contenteditable]:not([contenteditable=false]),[tabindex],a[href],video,audio,iframe';
  function pausePage(p, host) {
    const ours = (e) => e.composedPath().includes(host);
    const swallow = (e) => { if (!ours(e)) { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); } };
    const quiet = (e) => { if (!ours(e)) e.stopImmediatePropagation(); };
    const handlers = {
      // Clicks: none reaches the page; a click on its text is a redaction.
      click: (e) => { if (ours(e)) return; e.stopImmediatePropagation(); e.preventDefault(); p.onClick(e); },
      auxclick: swallow, dblclick: swallow, submit: swallow, reset: swallow, dragstart: swallow, drop: swallow, beforeinput: swallow,
      // A press: heard by no script; on a control it does nothing (no focus, no menu), elsewhere it can start a selection.
      mousedown: (e) => { if (ours(e)) return; e.stopImmediatePropagation(); if (e.target.closest?.(CONTROL)) e.preventDefault(); },
      pointerdown: quiet, pointerup: quiet, mouseup: quiet, touchstart: quiet, touchend: quiet, contextmenu: quiet,
      mouseover: quiet, mouseout: quiet, mouseenter: quiet, mouseleave: quiet, pointerover: quiet, pointerout: quiet, pointerenter: quiet, pointerleave: quiet,
      input: quiet, change: quiet,
      keydown: (e) => {
        if (ours(e)) return;
        e.stopImmediatePropagation();
        // Scrolling keys away from a control, and the browser's shortcuts (not Enter): as they are. Anything else does nothing.
        const scrolls = SCROLL_KEYS.has(e.key) && !e.target.closest?.(CONTROL);
        const shortcut = (e.ctrlKey || e.metaKey) && e.key !== 'Enter';
        if (!scrolls && !shortcut) e.preventDefault();
      },
      keyup: quiet, keypress: swallow,
      // Focus doesn't settle on a control of the page's while it is paused.
      focusin: (e) => { if (!ours(e) && e.target.closest?.(CONTROL)) e.target.blur?.(); },
    };
    for (const [type, fn] of Object.entries(handlers)) root.addEventListener(type, fn, true);
    // Whatever had focus on the page (a box being typed in) is left: typing goes nowhere.
    const had = document.activeElement;
    if (had && had !== host && had.closest?.(CONTROL)) had.blur?.();
    return () => { for (const [type, fn] of Object.entries(handlers)) root.removeEventListener(type, fn, true); };
  }

  // The text under a click: the words of the text node there, when it is short enough to be a value or a heading.
  function clickedText(e) {
    const pos = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    const node = pos?.offsetNode;
    if (!node || node.nodeType !== 3 || !inPage(node)) return '';
    if (node.parentElement?.closest('input,textarea,select,option,button')) return '';
    const text = node.data.replace(/\s+/g, ' ').trim();
    return text.length >= 2 && text.length <= 200 ? text : '';
  }
  function placeRedactButton(p) {
    const s = p.ended ? null : selectedText();
    if (!s) { p.redact.hidden = true; return; }
    const rects = [...s.range.getClientRects()];
    const r = rects.at(-1) || s.range.getBoundingClientRect();
    p.redact.hidden = false;
    p.redact.style.left = `${Math.max(4, Math.min(root.innerWidth - 90, r.right + 6))}px`;
    p.redact.style.top = `${Math.max(4, Math.min(root.innerHeight - 30, r.top - 2))}px`;
    p.selected = s.text;
  }

  /**
   * Show what would be sent of this page. text: the page's text as it was read (pageText()); it must still be the
   * page's text, or nothing is drawn. spans: [{ key, start, end, redact, label, toggle }], offsets into text.
   */
  function showPreview({ id, text, spans, words = null }) {
    endPreview();
    clearHighlights();
    const { text: now, nodes } = pageText();
    if (now !== text) throw new Error('The page changed since it was read');
    const host = document.createElement('powerloader-preview');
    host.setAttribute('data-powerloader-ui', 'preview');
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = PREVIEW_CSS;
    const layer = document.createElement('div');
    layer.className = `layer${calm() ? ' calm' : ''}`;
    const scan = document.createElement('div');
    scan.className = 'scan';
    // The banner is said to screen readers; the boxes are pictures of what the sidebar lists, so they're hidden.
    const banner = document.createElement('div');
    banner.className = 'banner';
    banner.setAttribute('role', 'status');
    const redact = document.createElement('button');
    redact.type = 'button';
    redact.className = 'redact';
    redact.textContent = 'Redact';
    redact.title = 'Redact what you selected: the assistant gets a placeholder in its place';
    redact.hidden = true;
    layer.append(scan, banner, redact);
    shadow.append(style, layer);
    document.documentElement.append(host);

    const p = {
      id: String(id), text, nodes, host, layer, banner, scan, redact, selected: '',
      // The banner's words, from the sidebar (plain strings, drawn as text): { title, note, sent }.
      words: words && typeof words === 'object' ? { title: String(words.title || ''), note: String(words.note || ''), sent: String(words.sent || '') } : null, items: [], fields: [], timers: [], frame: 0,
      at: noHash(location.href), changed: false, ended: null, highlight: null, readBoxes: null,
      onMove: () => schedule(),
    };
    preview = p;
    const slow = !calm();
    const start = performance.now();
    // When each thing appears: as the sweep passes its place in the window (below the window: at the end).
    const when = (r) => (slow ? Math.round(Math.min(1, Math.max(0, r.top / root.innerHeight)) * SWEEP) : 0);
    p.reveal = (list, show) => {
      if (!slow) { list.forEach(show); return; }
      const timed = list.map((x) => ({ x, t: when(x.range.getBoundingClientRect()) })).sort((a, b) => a.t - b.t);
      let k = 0;
      const step = () => {
        if (preview !== p) return;
        const t = performance.now() - start;
        while (k < timed.length && timed[k].t <= t) show(timed[k++].x);
        if (k < timed.length) root.requestAnimationFrame(step);
      };
      root.requestAnimationFrame(step);
    };
    const textRanges = nodes.filter((n) => !n.field).map((n) => ({ range: rangeOf(n.node, 0, n.length) }));
    p.tint = startTint(p, textRanges);
    p.fields = nodes.filter((n) => n.field).map((n) => ({ kind: 'field', el: n.node, clippers: clippersOf(n.node.parentElement) }));
    p.items = itemsFor(nodes, spans);
    placeAll();
    bannerText(p);
    // In: the banner, the sweep down the window, each box as it passes.
    const on = (item) => { item.shown = true; item.boxes?.forEach((b) => b.classList.add('on')); };
    const at = (item) => (item.el ? item.el.getBoundingClientRect() : item.range.getBoundingClientRect());
    root.requestAnimationFrame(() => banner.classList.add('on'));
    if (slow) scan.animate?.([{ transform: 'translateY(0)', opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { transform: `translateY(${root.innerHeight}px)`, opacity: 0 }], { duration: SWEEP, easing: 'cubic-bezier(.4,.1,.6,.9)' });
    for (const item of [...(p.readBoxes || []), ...p.fields, ...p.items]) {
      const delay = slow ? when(at(item)) + (item.kind === 'cover' || item.kind === 'plain' ? 120 : 0) : 0;
      if (!delay) root.requestAnimationFrame(() => on(item));
      else p.timers.push(setTimeout(() => on(item), delay));
    }

    root.addEventListener('scroll', p.onMove, { capture: true, passive: true });
    root.addEventListener('resize', p.onMove);
    // Selecting text: the Redact button by it. Its press keeps the selection (mousedown), its click is the person's.
    p.onSelect = () => { if (preview === p) root.requestAnimationFrame(() => placeRedactButton(p)); };
    document.addEventListener('selectionchange', p.onSelect);
    redact.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    // A click on the page's own text (not a drag that selected some): that text redacted.
    p.onClick = (e) => {
      if (!e.isTrusted || preview !== p || p.ended || e.button !== 0) return;
      const sel = root.getSelection?.();
      if (sel && !sel.isCollapsed) return;
      const text = clickedText(e);
      if (text) browser.runtime.sendMessage({ type: 'powerloader:previewRedact', id: p.id, text }).catch(() => {});
    };
    p.paused = pausePage(p, host);
    redact.addEventListener('click', (e) => {
      if (!e.isTrusted || preview !== p || !p.selected) return;
      e.preventDefault();
      e.stopPropagation();
      browser.runtime.sendMessage({ type: 'powerloader:previewRedact', id: p.id, text: p.selected }).catch(() => {});
      root.getSelection?.()?.removeAllRanges();
      redact.hidden = true;
    });
    // A page that changes underneath: the boxes follow its text, and a change to the text itself is said.
    if (root.MutationObserver) {
      p.observer = new MutationObserver(() => {
        schedule();
        clearTimeout(p.checkTimer);
        p.checkTimer = setTimeout(() => { if (preview === p && pageText().text !== p.text) previewChanged(p); }, 300);
      });
      const what = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'value'] };
      for (const r of roots()) p.observer.observe(r === document ? document.body : r, what);
    }
    // A single-page app that moves to another address: the site rules may block it, so nothing is left drawn.
    p.watch = setInterval(() => { if (noHash(location.href) !== p.at) previewChanged(p, true); }, 400);
    return { shown: p.items.length, tint: p.tint };
  }

  // A value switched in the sidebar: only the boxes that changed are drawn again, and they animate.
  function updatePreview({ id, spans }) {
    const p = preview;
    if (!p || p.id !== String(id)) return false;
    const was = new Map(p.items.map((x) => [`${x.key}\u0000${x.span.start}`, x.kind]));
    p.items.forEach((x) => x.boxes?.forEach((b) => b.remove()));
    p.items = itemsFor(p.nodes, spans);
    for (const item of p.items) {
      const same = was.get(`${item.key}\u0000${item.span.start}`) === item.kind;
      item.shown = same;
      placeItem(item, p.layer);
      if (!same) root.requestAnimationFrame(() => root.requestAnimationFrame(() => { item.shown = true; item.boxes.forEach((b) => b.classList.add('on')); }));
    }
    return true;
  }

  function focusPreview({ id, key }) {
    const p = preview;
    if (!p || p.id !== String(id)) return false;
    const item = p.items.find((x) => x.key === key);
    if (!item) return false;
    const target = item.el || item.range.startContainer.parentElement;
    target.scrollIntoView?.({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
    setTimeout(() => { if (preview === p) { placeAll(); item.boxes?.forEach((b) => { b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); }); } }, calm() ? 0 : 350);
    return true;
  }

  // Let in or not: said on the page for a moment, then the page is put back as it was.
  function finishPreview({ id, outcome }) {
    const p = preview;
    if (!p || (id !== undefined && p.id !== String(id))) return false;
    if (calm()) { endPreview(); return true; }
    p.ended = outcome === 'sent' ? 'sent' : 'cancelled';
    p.observer?.disconnect();
    clearInterval(p.watch);
    bannerText(p);
    if (p.ended === 'sent') p.items.forEach((x) => x.boxes?.forEach((b) => b.classList.add('sent')));
    const fade = p.ended === 'sent' ? 650 : 900;
    p.timers.push(setTimeout(() => {
      if (preview !== p) return;
      p.layer.classList.add('out');
      if (p.ended !== 'sent') p.layer.classList.add('no');
      p.banner.classList.remove('on');
      if (p.highlight) {
        const t0 = performance.now();
        const step = () => {
          if (preview !== p) return;
          const k = Math.min(1, (performance.now() - t0) / 400);
          setReadAlpha((READ_ALPHA * (1 - k)).toFixed(3));
          if (k < 1) root.requestAnimationFrame(step);
        };
        root.requestAnimationFrame(step);
      }
    }, fade));
    p.timers.push(setTimeout(() => { if (preview === p) endPreview(); }, fade + 500));
    return true;
  }

  // ---------------------------------------------------------------- picking values for a draft profile
  // Every value the page shows is outlined. A value can be clicked (or reached with Tab and Space), which
  // selects it for the sidebar, or dragged onto a field in the sidebar. Values in the draft are solid and carry
  // their field's name. The override tool lets any other element be chosen, and it then works the same way.

  const PICK = 'data-powerloader-pick';
  const FIELD = 'data-powerloader-field';
  const DRAG_TYPE = 'application/x-powerloader-pick';
  const PICK_SKIP = 'script, style, noscript, template, nav, dt, th, label, legend, button, option, [data-powerloader-ui]';
  let picking = null;
  let override = null;

  const directText = (el) => clean(Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.data).join(' '));
  const quoteLabel = (t) => clean(t).replace(/[:*]+$/, '').trim();

  function scopeOf(el) {
    for (let cur = el.parentElement; cur && cur !== document.body; cur = cur.parentElement) {
      if (stableId(cur)) return `#${esc(cur.id)}`;
    }
    return '';
  }

  // The part of the page a value is in, as a /2 locator: the nearest part with an id a person gave it, or a
  // landmark or region the page names (the reading pane, a message body, a dialog), found by its role and name.
  // Only a name the page's authors wrote (aria-label): one taken from the content (aria-labelledby pointing at a
  // message's subject) is a value, and would find this one message only.
  const NAMED_PARTS = new Set(['main', 'region', 'document', 'dialog', 'alertdialog', 'form', 'complementary', 'navigation', 'article', 'tabpanel', 'group', 'search', 'listbox', 'list', 'tree', 'grid', 'table', 'toolbar']);
  function scopeLocator(el) {
    for (let cur = el.parentElement; cur && cur !== document.body; cur = cur.parentElement) {
      if (stableId(cur)) return { css: `#${esc(cur.id)}`, loc: `page.locator(${L().str(`#${esc(cur.id)}`)})` };
      const role = cur.getAttribute('role');
      const name = role && NAMED_PARTS.has(role) && !cur.hasAttribute('aria-labelledby') ? ariaName(cur) : null;
      if (name) {
        const loc = `page.getByRole(${L().str(role)}, { name: ${L().str(name)}, exact: true })`;
        if (findsOnly(loc, cur)) return { css: null, loc, el: cur };
      }
    }
    return null;
  }

  // The label a value is read by: a dt, a row's th, or "Client ID: NC-1042" (a bold or span label followed by the
  // value as text). null when it has none.
  function valueLabel(el) {
    const dd = el.closest('dd');
    if (dd && dd.previousElementSibling?.localName === 'dt') return quoteLabel(dd.previousElementSibling.textContent);
    const td = el.closest('td');
    const rowHead = td && td.parentElement.querySelector(':scope > th');
    if (td && rowHead) return quoteLabel(rowHead.textContent);
    const lead = Array.from(el.children).find((c) => /:\s*$/.test(c.textContent) && c.nextSibling?.nodeType === 3 && c.nextSibling.data.trim());
    return lead ? quoteLabel(lead.textContent) : null;
  }

  // A selector that finds this value by its label or the page structure, never by the value itself. With /2, a
  // locator that finds only this value; a label that doesn't (the same label twice) falls back to the structure.
  function pickSelector(el, schema = picking?.schema) {
    const scope = scopeOf(el);
    const within = (s) => (scope ? `${scope} ${s}` : s);
    const v2 = isV2(schema);
    if (isControl(el)) return v2 ? controlTarget(el) : selectorFor(el, document);
    const label = valueLabel(el);
    if (label && !v2) return within(`label(${label})`);
    if (v2) {
      // By its label, in the page or the part of it the value is in; then by its role (a heading) in that part.
      const part = scopeLocator(el);
      const base = part ? part.loc : 'page';
      // The label: as valueLabel() reads it, or the words just before the value (a two-column table whose label
      // cell is a td, a span before a span), if valueFor() finds this value by them.
      const before = el.closest('td')?.previousElementSibling || el.previousElementSibling;
      const near = before ? quoteLabel(before.textContent) : '';
      for (const l of [...new Set([label, near && near.length <= 40 && !/\d|:\s*\S/.test(near) ? near : null].filter(Boolean))]) {
        for (const b of [...new Set(['page', base])]) {
          const t = `${b}.valueFor(${L().str(l)})`;
          if (findsOnly(t, el)) return t;
        }
      }
      const role = L().roleOf(el);
      if (role === 'heading') {
        const level = Number(el.getAttribute('aria-level')) || Number((/^h([1-6])$/.exec(el.localName) || [])[1]) || null;
        const t = `${base}.getByRole('heading'${level ? `, { level: ${level} }` : ''})`;
        if (findsOnly(t, el)) return t;
      }
      const testId = el.getAttribute('data-testid');
      if (testId && !madeName(testId, 'value') && findsOnly(`page.getByTestId(${L().str(testId)})`, el)) return `page.getByTestId(${L().str(testId)})`;
      if (part && !part.css) {
        // Its place within that part, by tags alone: the part's own name holds it, never a generated one.
        const path = [];
        for (let cur = el; cur && cur.parentElement && cur !== part.el; cur = cur.parentElement) {
          const same = Array.from(cur.parentElement.children).filter((c) => c.localName === cur.localName);
          path.unshift(same.length > 1 ? `${cur.localName}:nth-of-type(${same.indexOf(cur) + 1})` : cur.localName);
        }
        const t = `${part.loc}.locator(${L().str(path.join(' > '))})`;
        if (findsOnly(t, el)) return t;
      }
    }
    const css = (s) => (v2 ? `page.locator(${L().str(s)})` : s);
    if (stableId(el)) return css(`#${esc(el.id)}`);
    const parts = [];
    let cur = el;
    const stop = scope ? document.querySelector(scope) : document.body;
    while (cur && cur.parentElement && cur !== stop && cur !== document.body) {
      const same = Array.from(cur.parentElement.children).filter((c) => c.localName === cur.localName);
      parts.unshift(same.length > 1 ? `${cur.localName}:nth-of-type(${same.indexOf(cur) + 1})` : cur.localName);
      cur = cur.parentElement;
    }
    return css(within(parts.join(' > ')));
  }

  // What a person would read as this value's label, and whether it sits in a repeating row (a household
  // member, a note) rather than being the record's own value.
  // What describeValue() asks of a table, or of a parent's children, kept while the page is unchanged: it is asked
  // for every cell of a table, and a 2,000-row table asked again for each cell took seconds. Dropped when the page
  // changes (seen at once with takeRecords(), so a box filled earlier in the same task that redrew the page counts),
  // and once the task that asked is done.
  let kept = null;
  function keep(el, what, fn) {
    const doc = el.ownerDocument;
    if (kept && (kept.doc !== doc || (kept.watch && kept.watch.takeRecords().length))) dropKept();
    if (!kept) {
      const MO = doc.defaultView && doc.defaultView.MutationObserver;
      const watch = MO ? new MO(() => {}) : null;
      if (watch) watch.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
      kept = { doc, watch, by: new Map(), roots: new Set() };
      queueMicrotask(dropKept);
    }
    // With nothing to watch the page with, nothing is kept.
    if (!kept.watch) return fn();
    // An element in a component's shadow root: the document's watch doesn't see into it, so its root is watched too.
    const root = el.getRootNode();
    if (root && root.nodeType === 11 && !kept.roots.has(root)) {
      kept.roots.add(root);
      kept.watch.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    }
    if (!kept.by.has(what)) kept.by.set(what, new WeakMap());
    const m = kept.by.get(what);
    if (!m.has(el)) m.set(el, fn());
    return m.get(el);
  }
  function dropKept() {
    if (kept && kept.watch) kept.watch.disconnect();
    kept = null;
  }

  // An element's className when it is text. An SVG element's is an object, never equal to another's, so an SVG
  // element is a kind of its own (null): counted as itself alone.
  const classOf = (el) => (typeof el.className === 'string' ? el.className : null);

  function describeValue(el) {
    if (isControl(el)) return { label: labelFor(el), repeat: false };
    const dd = el.closest('dd');
    if (dd && dd.previousElementSibling?.localName === 'dt') return { label: quoteLabel(dd.previousElementSibling.textContent), repeat: false };
    const td = el.closest('td');
    if (td) {
      const rowHead = td.parentElement.querySelector(':scope > th');
      if (rowHead) return { label: quoteLabel(rowHead.textContent), repeat: false };
      const table = td.closest('table');
      const th = table && keep(table, 'heads', () => table.querySelectorAll('thead th'))[td.cellIndex];
      const rows = table ? keep(table, 'rows', () => table.querySelectorAll('tbody > tr').length) : 0;
      return { label: th ? quoteLabel(th.textContent) : null, repeat: rows > 1 };
    }
    const lead = Array.from(el.children).find((c) => /:\s*$/.test(c.textContent) && c.nextSibling?.nodeType === 3 && c.nextSibling.data.trim());
    if (lead) return { label: quoteLabel(lead.textContent), repeat: false };
    const aria = el.getAttribute('aria-label');
    if (aria) return { label: clean(aria), repeat: false };
    // Three or more siblings with the same tag and class: a list of things, not one value.
    const p = el.parentElement;
    // The children of a parent counted by tag and class, and by class alone.
    const kinds = (parent) => keep(parent, 'kinds', () => {
      const n = new Map();
      for (const c of parent.children) {
        if (classOf(c) === null) continue;
        for (const k of [`${c.localName} ${classOf(c)}`, ` ${classOf(c)}`]) n.set(k, (n.get(k) || 0) + 1);
      }
      return n;
    });
    const count = (parent, key, x) => (classOf(x) === null ? 1 : kinds(parent).get(key) || 0);
    const kin = p ? count(p, `${el.localName} ${classOf(el)}`, el) : 0;
    const host = el.closest('li, .note, article');
    return { label: null, repeat: kin >= 3 || !!(host && host.parentElement && count(host.parentElement, ` ${classOf(host)}`, host) >= 2) };
  }

  // A short, readable path to the element, for the model: main/table.details/tr[3]/td.
  function shortPath(el) {
    const out = [];
    for (let cur = el, n = 0; cur && cur !== document.body && n < 4; cur = cur.parentElement, n++) {
      const same = cur.parentElement ? Array.from(cur.parentElement.children).filter((c) => c.localName === cur.localName) : [];
      const first = cur.classList && Array.from(cur.classList).find((c) => !madeName(c, 'class'));
      const cls = first ? `.${first}` : '';
      const id = cur.id && !madeName(cur.id, 'id') ? cur.id : '';
      out.unshift(id ? `${cur.localName}#${id}` : `${cur.localName}${cls}${same.length > 1 ? `[${same.indexOf(cur) + 1}]` : ''}`);
      if (id) break;
    }
    return out.join('/');
  }

  // Boxes a form fill can set: every visible control, empty or not, except buttons, files and hidden ones.
  const FILLABLE = /^(hidden|submit|button|reset|image|file)$/;
  function controlCandidates() {
    return Array.from(document.querySelectorAll('input, select, textarea, [contenteditable]'))
      .filter((el) => isBox(el) && !el.closest('[data-powerloader-ui]') && el.getClientRects().length && !FILLABLE.test((el.getAttribute('type') || '').toLowerCase()));
  }

  // The page's own words, never what it says about someone: its section headings, labels, a table's headings, a
  // form's legends and buttons, and links within the page (Skip to main content). Not values: kept out of what is
  // treated as personal (and so redacted) when a template is asked for, and out of a template test's leak check.
  // A page's main heading stays a value: it is often whose record it is ("Ioana Green", "Case HSG/2026/1001").
  const PAGE_WORDS = 'h2, h3, h4, h5, h6, th, dt, label, legend, caption, summary, button, a[href^="#"]';
  function candidates(max = 200) {
    const out = [];
    for (const el of (Lx() ? Lx().descendants(document.body, 1) : document.body.querySelectorAll('*'))) {
      if (closestDeep(el, PICK_SKIP) || !el.getClientRects().length) continue;
      if (isControl(el)) { if (el.value && el.type !== 'checkbox' && el.type !== 'radio') out.push(el); continue; }
      const t = directText(el);
      if (t && t.length <= max && !/^[:·|•-]+$/.test(t)) out.push(el);
    }
    return out;
  }

  const valueOf = (el) => (isControl(el) ? el.value : clean(el.textContent));

  // What the profile would read with this selector ("NC-1042" for "Client ID: NC-1042"), or the element's text.
  function readValue(el, selector) {
    try {
      const p = root.PowerLoaderExtract.probe(document, selector, { baseUrl: location.href, schema: picking?.schema || null });
      if (p.count === 1 && p.value != null && p.value !== '') return String(p.value);
    } catch { /* a selector the engine can't read: show the element's text */ }
    return valueOf(el);
  }

  function candidateOf(el, id) {
    const d = describeValue(el);
    const section = nearestHeading(el);
    const selector = picking.sel.get(el);
    return {
      id, selector, value: readValue(el, selector).slice(0, 120), label: d.label || null, tag: el.localName,
      ...(isControl(el) ? { type: el.localName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : el.localName, name: el.getAttribute('name') || null } : {}),
      ...(section ? { section } : {}), path: shortPath(el), repeat: d.repeat,
    };
  }

  // selected: selectors in the draft; fields: { selector: field label } shown as badges; current: the selection.
  function markPicked(selected, fields = {}, current = null) {
    if (!picking) return;
    for (const el of picking.els) {
      const s = picking.sel.get(el);
      el.setAttribute(PICK, s === current ? 'sel' : selected.includes(s) ? 'on' : '');
      if (fields[s]) el.setAttribute(FIELD, fields[s]); else el.removeAttribute(FIELD);
    }
  }

  function send(el, extra = {}) {
    const selector = picking.sel.get(el);
    const d = describeValue(el);
    browser.runtime.sendMessage({ type: 'powerloader:picked', selector, value: readValue(el, selector).slice(0, 200), label: d.label || labelFor(el), ...extra }).catch(() => {});
  }

  function addCandidate(el) {
    if (picking.sel.has(el)) return;
    picking.els.push(el);
    picking.sel.set(el, pickSelector(el));
    picking.tabindex.set(el, el.getAttribute('tabindex'));
    picking.draggable.set(el, el.getAttribute('draggable'));
    el.setAttribute('tabindex', '0');
    if (!isControl(el)) el.setAttribute('draggable', 'true');
    el.setAttribute(PICK, '');
  }

  // mode 'controls' outlines a form's boxes (for mapping a form to fill); otherwise the values on the page.
  function pickStart(selected, fields, mode, schema = null) {
    pickStop();
    // Only the page's own tree is offered to pick: a value inside a component is found by place only from the page
    // (never a pick by place past its own tree, lib/locators.js), and is read, and said to be, by its label alone.
    const els = (mode === 'controls' ? controlCandidates() : candidates()).filter((el) => el.getRootNode() === document);
    picking = { els: [], sel: new Map(), tabindex: new Map(), draggable: new Map(), mode, schema };
    if (!document.getElementById('powerloader-pick-style')) {
      const style = document.createElement('style');
      style.id = 'powerloader-pick-style';
      style.textContent = `[${PICK}]{outline:2px dashed #2f5f8f!important;outline-offset:2px;cursor:pointer}`
        + `[${PICK}="on"]{outline:3px solid #2f5f8f!important;background:rgba(47,95,143,.10)!important}`
        + `[${PICK}="sel"]{outline:3px solid #ffdd00!important;box-shadow:0 0 0 6px #0b0c0c!important;background:rgba(255,221,0,.25)!important}`
        + `[${PICK}][draggable="true"]{cursor:grab}`
        + `[${FIELD}]::after{content:"→ " attr(${FIELD});display:inline-block;margin-left:6px;padding:0 5px;font:bold 11px/1.6 Arial,sans-serif;color:#fff;background:#2f5f8f;border-radius:3px;vertical-align:middle;pointer-events:none}`
        // Focus, as in the sidebar: yellow between two dark rings, so it shows on any page's colours.
        + `[${PICK}]:focus-visible{outline:3px solid #ffdd00!important;outline-offset:2px!important;box-shadow:0 0 0 2px #0b0c0c,0 0 0 8px #0b0c0c!important}`;
      document.head.append(style);
    }
    for (const el of els) addCandidate(el);
    markPicked(selected || [], fields || {});
    picking.click = (e) => {
      const el = e.target.closest(`[${PICK}]`);
      if (!el || !e.isTrusted || override) return;
      e.preventDefault();
      e.stopPropagation();
      send(el);
    };
    picking.key = (e) => {
      const el = e.target.closest?.(`[${PICK}]`);
      if (!el || !e.isTrusted || (e.key !== ' ' && e.key !== 'Enter') || (isControl(el) && (e.key !== 'Enter' || picking.mode !== 'controls'))) return;
      e.preventDefault();
      send(el);
    };
    // Dragging a value to the sidebar: the sidebar reads the selector from the drag data, or from this
    // message when the drag data doesn't reach it.
    picking.drag = (e) => {
      const el = e.target.closest?.(`[${PICK}]`);
      if (!el || !e.isTrusted || !e.dataTransfer) return;
      const sel = picking.sel.get(el);
      const pick = { selector: sel, value: readValue(el, sel).slice(0, 200), label: describeValue(el).label || labelFor(el) };
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(pick));
      e.dataTransfer.setData('text/plain', pick.value);
      e.dataTransfer.effectAllowed = 'copy';
      browser.runtime.sendMessage({ type: 'powerloader:dragPick', ...pick }).catch(() => {});
    };
    // On a form, pressing a box would focus it or open its drop-down: in this mode it only chooses it.
    picking.down = (e) => {
      if (picking.mode === 'controls' && e.isTrusted && !override && e.target.closest?.(`[${PICK}]`)) e.preventDefault();
    };
    document.addEventListener('mousedown', picking.down, true);
    document.addEventListener('click', picking.click, true);
    document.addEventListener('keydown', picking.key, true);
    document.addEventListener('dragstart', picking.drag, true);
    // The list doubles as a way to add values without pointing at the page.
    return { candidates: picking.els.map((el, i) => candidateOf(el, `c${i}`)) };
  }

  function pickStop() {
    overrideStop();
    if (!picking) return;
    document.removeEventListener('mousedown', picking.down, true);
    document.removeEventListener('click', picking.click, true);
    document.removeEventListener('keydown', picking.key, true);
    document.removeEventListener('dragstart', picking.drag, true);
    for (const el of picking.els) {
      el.removeAttribute(PICK);
      el.removeAttribute(FIELD);
      const t = picking.tabindex.get(el);
      if (t === null) el.removeAttribute('tabindex'); else el.setAttribute('tabindex', t);
      const dg = picking.draggable.get(el);
      if (dg === null) el.removeAttribute('draggable'); else el.setAttribute('draggable', dg);
    }
    document.getElementById('powerloader-pick-style')?.remove();
    picking = null;
  }

  // The override tool: outline whatever is under the pointer; a click chooses it, Esc cancels. The chosen
  // element joins the candidates, so it can be dragged and is marked like the others.
  function overrideStart() {
    overrideStop();
    if (!picking) return Promise.resolve(null);
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.setAttribute('data-powerloader-ui', 'override');
      box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #d4351c;background:rgba(212,53,28,.10);display:none';
      const hint = document.createElement('div');
      hint.setAttribute('data-powerloader-ui', 'override');
      hint.textContent = 'Click the value to use. Esc cancels.';
      hint.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#0b0c0c;color:#fff;padding:6px 11px;font:13px/1.4 Arial,sans-serif;pointer-events:none';
      document.documentElement.append(box, hint);
      let target = null;
      const move = (e) => {
        const el = e.target;
        if (!el || el.nodeType !== 1 || el === document.body || el === document.documentElement || el.closest('[data-powerloader-ui]')) return;
        target = el;
        const r = el.getBoundingClientRect();
        Object.assign(box.style, { display: 'block', left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
      };
      const click = (e) => {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        const el = target || e.target;
        if (!el || el === document.body || !valueOf(el)) return;
        addCandidate(el);
        finish(candidateOf(el, `c${picking.els.indexOf(el)}`));
      };
      const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } };
      const finish = (out) => {
        document.removeEventListener('mouseover', move, true);
        document.removeEventListener('click', click, true);
        document.removeEventListener('keydown', key, true);
        box.remove();
        hint.remove();
        override = null;
        resolve(out);
      };
      document.addEventListener('mouseover', move, true);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key, true);
      override = { cancel: () => finish(null) };
    });
  }

  function overrideStop() { override?.cancel(); }

  // Labels on the page, for "Add a field by label": no pointer needed.
  function pageLabels(schema = null) {
    const out = new Map();
    const add = (labelEl, valueEl) => {
      const label = quoteLabel(labelEl.textContent);
      if (!label || label.length > 60 || out.has(label) || !valueEl) return;
      const value = isControl(valueEl) ? valueEl.value : clean(valueEl.textContent);
      const scope = scopeOf(labelEl);
      const selector = isV2(schema)
        ? (isControl(valueEl) ? controlTarget(valueEl) : `${scope ? `page.locator(${L().str(scope)})` : 'page'}.valueFor(${L().str(label)})`)
        : `${scope ? `${scope} ` : ''}label(${label})`;
      out.set(label, { label, selector, value: value.slice(0, 120) });
    };
    document.querySelectorAll('dt').forEach((dt) => add(dt, dt.nextElementSibling?.localName === 'dd' ? dt.nextElementSibling : null));
    document.querySelectorAll('tr > th:first-child').forEach((th) => add(th, th.nextElementSibling));
    document.querySelectorAll('label[for]').forEach((l) => add(l, document.getElementById(l.getAttribute('for'))));
    return [...out.values()];
  }

  // ---------------------------------------------------------------- selecting a region of the screen

  // Draw a box over the visible page: drag with the pointer, or use the keyboard (arrows move, Shift+arrows
  // resize, Enter captures, Esc cancels). Resolves the box in CSS pixels of the viewport, or null.
  let region = null;
  function selectRegion() {
    region?.cancel();
    return new Promise((resolve) => {
      const vw = root.innerWidth, vh = root.innerHeight;
      const ov = document.createElement('div');
      ov.setAttribute('data-powerloader', 'region');
      ov.tabIndex = 0;
      ov.setAttribute('role', 'application');
      ov.setAttribute('aria-label', 'Select a region to read. Drag a box, or use the arrow keys to move it, Shift and the arrow keys to resize it, Enter to read it and Escape to cancel.');
      ov.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(11,12,12,.28);touch-action:none;outline:none';
      const hint = document.createElement('div');
      hint.textContent = 'Drag a box around what you want to read. Arrow keys move it, Shift+arrows resize it, Enter reads it, Esc cancels.';
      hint.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);background:#0b0c0c;color:#fff;padding:6px 11px;font:13px/1.4 Arial,sans-serif;pointer-events:none;max-width:90vw';
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;border:3px solid #4c2c92;background:rgba(255,255,255,.18);box-shadow:0 0 0 2px #ffdd00;pointer-events:none';
      ov.append(hint, box);
      let r = { x: Math.round(vw * 0.25), y: Math.round(vh * 0.25), w: Math.round(vw * 0.5), h: Math.round(vh * 0.3) };
      let start = null;
      const draw = () => Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      const finish = (out) => {
        ov.remove();
        document.removeEventListener('keydown', onKey, true);
        region = null;
        resolve(out);
      };
      const take = () => finish(r.w >= 12 && r.h >= 12 ? { ...r, vw, vh, dpr: root.devicePixelRatio || 1 } : null);
      function onKey(e) {
        const step = e.altKey ? 1 : 10;
        const k = e.key;
        if (k === 'Escape') { e.preventDefault(); finish(null); return; }
        if (k === 'Enter') { e.preventDefault(); take(); return; }
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
        if (!d) return;
        e.preventDefault();
        if (e.shiftKey) { r.w = Math.max(12, Math.min(vw - r.x, r.w + d[0])); r.h = Math.max(12, Math.min(vh - r.y, r.h + d[1])); }
        else { r.x = Math.max(0, Math.min(vw - r.w, r.x + d[0])); r.y = Math.max(0, Math.min(vh - r.h, r.y + d[1])); }
        draw();
      }
      ov.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; try { ov.setPointerCapture(e.pointerId); } catch { /* not capturable */ } r = { x: e.clientX, y: e.clientY, w: 0, h: 0 }; draw(); });
      ov.addEventListener('pointermove', (e) => { if (!start) return; r = { x: Math.min(start.x, e.clientX), y: Math.min(start.y, e.clientY), w: Math.abs(e.clientX - start.x), h: Math.abs(e.clientY - start.y) }; draw(); });
      ov.addEventListener('pointerup', () => { if (!start) return; start = null; take(); });
      document.addEventListener('keydown', onKey, true);
      document.documentElement.append(ov);
      draw();
      ov.focus();
      region = { cancel: () => finish(null) };
    });
  }

  // ---------------------------------------------------------------- notes from a flow

  // Each note is a host element with a closed shadow root, so the page's styles don't reach in and the page's
  // scripts can't reach the note's insides. Notes are built from a tree of tags and text made in the sidebar
  // (lib/annotations.js): never from HTML. Each says it is from Power Loader, so it can't pass as the page's own.
  const NOTE_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'br', 'p', 'div', 'span', 'ul', 'ol', 'li', 'code', 'small', 'h3', 'h4', 'hr', 'a']);
  let notes = { list: [], hosts: [], observer: null, timer: null, at: null, watch: null };
  const noHash = (u) => String(u || '').split('#')[0];

  function buildNote(nodes, parent) {
    for (const n of nodes || []) {
      if (typeof n === 'string') { parent.append(document.createTextNode(n)); continue; }
      if (!n || !NOTE_TAGS.has(n.tag)) continue;
      const el = document.createElement(n.tag);
      if (n.tag === 'a' && typeof n.href === 'string' && /^(https?:|mailto:)/i.test(n.href)) {
        el.href = n.href;
        el.target = '_blank';
        el.rel = 'noopener noreferrer';
      }
      buildNote(n.children, el);
      parent.append(el);
    }
  }

  // Where a note goes: inside a cell or list item (so a table keeps its shape), after anything else.
  function placeNote(target, host) {
    if (/^(td|th|dd|li)$/.test(target.localName)) target.append(host);
    else target.after(host);
  }

  // A note goes at its selector; a marker at the row whose attribute has its value (compared, never put in
  // the page), in the row's first cell.
  function noteTarget(note) {
    if (note.at) {
      let rows = [];
      try { rows = [...document.querySelectorAll(String(note.at.row))]; } catch { return null; }
      const row = rows.find((r) => r.getAttribute(String(note.at.attr)) === String(note.at.value));
      return row ? row.querySelector('td, th') || row : null;
    }
    return root.PowerLoaderExtract.locate(document, note.selector)[0];
  }

  function drawMarker(note, target) {
    const host = document.createElement('powerloader-note');
    host.setAttribute('data-powerloader-ui', 'note');
    host.setAttribute('data-note', note.id);
    host.style.cssText = 'display:inline-block;margin-left:6px;vertical-align:middle';
    const shadow = host.attachShadow({ mode: 'closed' });
    const badge = document.createElement('span');
    badge.setAttribute('role', 'note');
    badge.setAttribute('aria-label', `Note from Power Loader: ${note.nodes.filter((n) => typeof n === 'string').join(' ')}`);
    badge.style.cssText = 'all:initial;display:inline-block;font:bold 12px/1.3 Arial,sans-serif;color:#fff;background:#4c2c92;border-radius:3px;padding:1px 6px';
    badge.textContent = note.nodes.filter((n) => typeof n === 'string').join(' ');
    if (note.style && !/url\s*\(|expression|[\\<>{}@]/i.test(note.style)) badge.style.cssText += `;${note.style}`;
    shadow.append(badge);
    placeNote(target, host);
    return host;
  }

  function drawNote(note) {
    const target = noteTarget(note);
    if (!target) return null;
    if (note.type === 'marker') return drawMarker(note, target);
    const host = document.createElement('powerloader-note');
    host.setAttribute('data-powerloader-ui', 'note');
    host.setAttribute('data-note', note.id);
    const compact = note.type === 'compact';
    host.style.cssText = compact ? 'display:inline-block;position:relative;vertical-align:middle;margin-left:4px' : 'display:block;margin:6px 0';
    const shadow = host.attachShadow({ mode: 'closed' });
    const panel = document.createElement('div');
    panel.setAttribute('role', 'note');
    panel.setAttribute('aria-label', 'Note from Power Loader');
    panel.style.cssText = 'all:initial;display:block;box-sizing:border-box;font:14px/1.45 Arial,sans-serif;color:#0b0c0c;background:#f3f2f1;border-left:5px solid #4c2c92;padding:6px 10px;max-width:40em';
    const tag = document.createElement('div');
    tag.textContent = 'Power Loader';
    tag.style.cssText = 'font:bold 11px/1.3 Arial,sans-serif;color:#4c2c92;text-transform:uppercase;letter-spacing:.04em;margin-bottom:2px';
    const body = document.createElement('div');
    buildNote(note.nodes, body);
    panel.append(tag, body);
    // The flow's own look, on top of the default; the sidebar has already limited it to how the note looks.
    if (note.style && !/url\s*\(|expression|[\\<>{}@]/i.test(note.style)) panel.style.cssText += `;${note.style}`;
    if (compact) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'ⓘ';
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-label', 'Note from Power Loader');
      btn.style.cssText = 'all:initial;cursor:pointer;display:inline-block;font:bold 13px/1 Arial,sans-serif;color:#fff;background:#4c2c92;border-radius:50%;width:18px;height:18px;text-align:center;line-height:18px';
      panel.style.cssText += ';position:absolute;z-index:2147483646;left:0;top:22px;min-width:16em;box-shadow:0 2px 6px rgba(0,0,0,.3)';
      panel.hidden = true;
      const toggle = (open) => { panel.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
      btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggle(panel.hidden); });
      btn.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });
      shadow.append(btn, panel);
    } else shadow.append(panel);
    placeNote(target, host);
    return host;
  }

  function clearNotes() {
    notes.observer?.disconnect();
    clearTimeout(notes.timer);
    clearInterval(notes.watch);
    document.querySelectorAll('powerloader-note[data-powerloader-ui="note"]').forEach((n) => n.remove());
    notes = { list: [], hosts: [], observer: null, timer: null, at: null, watch: null };
  }

  // Draw the notes; a page that redraws itself (a single-page app) gets them back where they still fit.
  function annotate(list) {
    clearNotes();
    notes.list = Array.isArray(list) ? list.slice(0, 20) : [];
    const draw = () => {
      notes.hosts.forEach((h) => h.remove());
      notes.hosts = notes.list.map(drawNote);
      return { shown: notes.list.filter((n, i) => notes.hosts[i]).map((n) => n.id), missing: notes.list.filter((n, i) => !notes.hosts[i]).map((n) => n.id) };
    };
    const out = draw();
    // Notes belong to the address they were drawn for. A single-page app that moves on with pushState
    // doesn't reload this script, and the new address may be one the site rules block: take them away.
    notes.at = noHash(location.href);
    if (notes.list.length) notes.watch = setInterval(() => { if (noHash(location.href) !== notes.at) clearNotes(); }, 400);
    if (notes.list.length && root.MutationObserver) {
      notes.observer = new MutationObserver((records) => {
        if (noHash(location.href) !== notes.at) { clearNotes(); return; }
        if (records.every((r) => [...r.addedNodes, ...r.removedNodes].every((n) => n.nodeType === 1 && n.localName === 'powerloader-note'))) return;
        clearTimeout(notes.timer);
        notes.timer = setTimeout(() => {
          if (notes.hosts.every((h, i) => (h ? h.isConnected : !noteTarget(notes.list[i])))) return;
          notes.observer.disconnect();
          draw();
          notes.observer.observe(document.body, { childList: true, subtree: true });
        }, 300);
      });
      notes.observer.observe(document.body, { childList: true, subtree: true });
    }
    return out;
  }

  // Choose where a note goes: outline what's under the pointer; a click gives its selector, Esc cancels.
  function pickTarget() {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.setAttribute('data-powerloader-ui', 'override');
      box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #4c2c92;background:rgba(76,44,146,.10);display:none';
      const hint = document.createElement('div');
      hint.setAttribute('data-powerloader-ui', 'override');
      hint.textContent = 'Click where the note goes. Esc cancels.';
      hint.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#0b0c0c;color:#fff;padding:6px 11px;font:13px/1.4 Arial,sans-serif;pointer-events:none';
      document.documentElement.append(box, hint);
      let target = null;
      const move = (e) => {
        const el = e.target;
        if (!el || el.nodeType !== 1 || el === document.body || el === document.documentElement || el.closest('[data-powerloader-ui]')) return;
        target = el;
        const r = el.getBoundingClientRect();
        Object.assign(box.style, { display: 'block', left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
      };
      const finish = (out) => {
        document.removeEventListener('mouseover', move, true);
        document.removeEventListener('click', click, true);
        document.removeEventListener('keydown', key, true);
        box.remove();
        hint.remove();
        resolve(out);
      };
      const click = (e) => {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        const el = target || e.target;
        if (!el || el === document.body) return;
        // A selector by label or structure, never by what the page shows: a note's place mustn't hold a value.
        // Notes are placed with the old DSL's selectors (lib/extract.js locate()), not a template's locators.
        finish({ selector: pickSelector(el, null), label: describeValue(el).label || el.localName });
      };
      const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } };
      document.addEventListener('mouseover', move, true);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key, true);
    });
  }

  // ---------------------------------------------------------------- messages

  // With the real-time privacy filter on (lib/filter-page.js) the page shows placeholders or made-up values.
  // Everything here reads the page as its site wrote it, so a case is never given one of those.
  const QUIET = new Set(['powerloader:ping', 'powerloader:frames', 'powerloader:scroll', 'powerloader:scrollTo', 'powerloader:filterWake']);
  // ---------------------------------------------------------------- waiting for the page to settle
  // A web app draws a page after it has loaded, and again with no page load (a message opened in the reading
  // pane): its content arrives late, with aria-busy or a progress bar while it does. Reading, testing and filling
  // wait, as Playwright does, until the page says it's no longer busy and nothing has changed for a moment, for
  // at most SETTLE_MAX: a page that never stops changing is read as it is then. A part of the page that says it is
  // loading (aria-busy) is waited for longer, up to SETTLE_BUSY_MAX: a record that takes a few seconds to draw
  // its figures. A progress bar alone isn't (it is often a form's "step 2 of 4").
  const SETTLE_QUIET = 250;
  const SETTLE_MAX = 4000;
  const SETTLE_BUSY_MAX = 10000;
  let lastChange = 0;
  // A change in the page, or in a shadow root in it (each observed once it is seen), that isn't Power Loader's own.
  const watched = new WeakSet();
  const onChange = (records) => {
    if (records.some((r) => !closestDeep(r.target.nodeType === 1 ? r.target : r.target.parentElement || r.target.host || document.documentElement, '[data-powerloader-ui], [data-powerloader-filter-ui], [data-powerloader]'))) {
      lastChange = Date.now();
      if (rootsNow && rootsNow.length > 1) rootsNow = null;
    }
  };
  const OBSERVE = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-busy', 'hidden'] };
  const changes = root.MutationObserver ? new MutationObserver(onChange) : null;
  changes?.observe(document.documentElement, OBSERVE);
  function watchShadows() {
    if (!changes) return;
    for (const r of roots()) if (r !== document && !watched.has(r)) { watched.add(r); changes.observe(r, OBSERVE); }
  }

  // The page's main content: inside its <main> when it has one, and never its navigation or menus.
  const MAIN = 'main, [role="main"]';
  const AROUND = 'nav, [role="navigation"], [role="menu"], [role="menubar"], [role="menuitem"], [role="tree"]';
  const inMain = (el) => (!document.querySelector(MAIN) || !!closestDeep(el, MAIN)) && !closestDeep(el, AROUND);
  const seenEl = (el) => !closestDeep(el, '[data-powerloader-ui], [data-powerloader]') && el.getClientRects().length > 0;
  const deepAll = (sel) => inRoots(sel);
  const shown = (sel) => deepAll(sel).some(seenEl);
  const busy = () => document.readyState === 'loading' || shown('[aria-busy="true"], [role="progressbar"]');
  const busyMain = () => deepAll('[aria-busy="true"]').some((el) => seenEl(el) && inMain(el));
  // long: a read, which waits longer for a part of the main content still loading; filling keeps to SETTLE_MAX.
  async function settled(long = true) {
    watchShadows();
    const start = Date.now();
    const waiting = () => {
      const t = Date.now() - start;
      if (t < SETTLE_MAX) return busy() || Date.now() - lastChange < SETTLE_QUIET;
      return long && t < SETTLE_BUSY_MAX && busyMain();
    };
    while (waiting()) await new Promise((r) => setTimeout(r, 50));
  }

  // ---------------------------------------------------------------- frames
  // The frames of the page the agent can reach (their own addresses on the page's own site): the sidebar checks
  // each against the site rules (lib/core.js) and says, with each read, which may be read.
  const originOf = (u) => { try { const o = new URL(u).origin; return o && o !== 'null' ? o : null; } catch { return null; } };
  function frameDocs() {
    const out = [];
    const site = originOf(location.href);
    const look = (doc) => {
      for (const f of doc.querySelectorAll('iframe, frame')) {
        let d = null;
        try { d = f.contentDocument; } catch { d = null; }
        if (d && d.documentElement && site && originOf(d.URL) === site) { out.push({ frame: f, doc: d }); look(d); }
      }
    };
    look(document);
    return out;
  }
  const filtered = (d) => (Lx() ? Lx().frameFiltered(d) : true);

  // ---------------------------------------------------------------- why a value may not be read
  // What on the page may hide a value a template finds nothing for: never the page's words, only what kind of
  // thing it is, and only in the page's main content. busy: still loading; tabs: a tab not open; closed: a part
  // closed behind a button (that says which part it opens) or a <details>; pages: a list that goes on over other
  // pages; frame: another site's page shown inside this one; filtered: a frame not read while the real-time
  // privacy filter is on.
  function pageHints() {
    const L = Lx();
    const els = L ? L.descendants(document.body, 1) : Array.from(document.body.querySelectorAll('*'));
    const main = (el) => seenEl(el) && inMain(el);
    const out = [];
    if (busy()) out.push('busy');
    if (els.some((el) => el.getAttribute('role') === 'tab' && el.getAttribute('aria-selected') === 'false' && main(el))) out.push('tabs');
    const opens = (el) => {
      if (el.localName === 'details') return !el.open && main(el);
      if (el.getAttribute('aria-expanded') !== 'false' || el.getAttribute('role') === 'combobox' || !main(el)) return false;
      const ids = (el.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean);
      const rootOf = el.getRootNode();
      return ids.some((id) => { const r = rootOf.getElementById ? rootOf.getElementById(id) : document.getElementById(id); return r && inMain(r); });
    };
    if (els.some(opens)) out.push('closed');
    if (els.some((el) => (el.matches('a[rel~="next"], [aria-label*="pagination" i], nav[aria-label*="page" i]')) && seenEl(el) && !closestDeep(el, '[role="menu"], [role="menubar"]'))) out.push('pages');
    const frames = els.filter((el) => (el.localName === 'iframe' || el.localName === 'frame') && main(el) && (() => { const r = el.getBoundingClientRect(); return r.width >= 120 && r.height >= 60; })());
    const site = originOf(location.href);
    const docOf = (f) => { try { return f.contentDocument; } catch { return null; } };
    if (frames.some((f) => { const d = docOf(f); return !(d && d.documentElement && originOf(d.URL) === site); })) out.push('frame');
    if (frames.some((f) => { const d = docOf(f); return d && d.documentElement && originOf(d.URL) === site && filtered(d); })) out.push('filtered');
    return out;
  }
  // A probe that found nothing, or read nothing, says what on the page may be why.
  function withHints(probes) {
    let hints = null;
    for (const p of Object.values(probes)) {
      if (p && !p.error && (p.count === 0 || (p.count === 1 && (p.value == null || p.value === '')))) p.why = hints ||= pageHints();
    }
    return probes;
  }
  // frames: listed once the page has settled, so a frame still loading is listed with the rest.
  const SETTLES = new Set(['applies', 'extract', 'capture', 'describeForm', 'probe', 'values', 'labelledValues', 'pageWords', 'labels', 'pageText', 'fill', 'shapeFill', 'frames'].map((t) => `powerloader:${t}`));

  // A page just loaded may draw a value a moment later into a place already there and empty (a script's timer, a
  // late request, with nothing saying it is coming). A read or a test that finds such a place empty while the page
  // is in its first LATE_MAX reads again if the page changes within LATE_WAIT, each time, until it has it: a value
  // that is empty for good (one only some cases have) costs at most LATE_WAIT, and nothing on a page open longer.
  // A value not found at all isn't waited for, and a part still loading (aria-busy) was waited for already.
  const LATE_MAX = 6000;
  const LATE_WAIT = 1000;
  const LATE = new Set(['powerloader:extract', 'powerloader:probe']);
  function missing(type, out) {
    if (!out || typeof out !== 'object') return false;
    if (type === 'powerloader:probe') return Object.values(out).some((p) => p && !p.error && !p.rows && p.count === 1 && (p.value == null || p.value === ''));
    return (out.diagnostics || []).some((d) => d.message === 'Matched an element but it has no value');
  }
  async function readLate(type, first, run) {
    let out = first;
    while (missing(type, out) && performance.now() < LATE_MAX) {
      watchShadows();
      const seen = lastChange;
      const until = Math.min(Date.now() + LATE_WAIT, Date.now() + LATE_MAX - performance.now());
      while (lastChange === seen && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      if (lastChange === seen) break;
      await settled();
      out = await run();
    }
    return out;
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('powerloader:')) return undefined;
    rootsNow = null;
    const filter = root.PowerLoaderFilter;
    // One read of the page: the frames this message may read (none unless the sidebar said), the page's parts
    // looked for once.
    const read = () => {
      const L = Lx();
      return L ? L.reading(L.framesAllowed(msg.frames), () => handle(msg)) : handle(msg);
    };
    const run = () => (filter && !QUIET.has(msg.type) ? filter.withOriginals(read) : read());
    if (LATE.has(msg.type)) return settled().then(run).then((out) => readLate(msg.type, out, run));
    return SETTLES.has(msg.type) ? settled(msg.type !== 'powerloader:fill' && msg.type !== 'powerloader:shapeFill').then(run) : run();
  });

  function handle(msg) {
    const E = root.PowerLoaderExtract;
    // The moment of acting: the sidebar checked the site rules for atUrl. A page that has moved on since
    // (a redirect, pushState) may be one they block, so nothing is read, filled, drawn or captured.
    if (msg.atUrl !== undefined && noHash(msg.atUrl) !== noHash(location.href)) return Promise.reject(new Error('The page changed: try again.'));
    switch (msg.type) {
      case 'powerloader:ping':
        return Promise.resolve(true);
      case 'powerloader:frames':
        return Promise.resolve(frameDocs().map((f) => f.doc.URL));
      case 'powerloader:applies':
        return Promise.resolve(msg.profiles.map((p) => E.profileApplies(p, location.href, document)));
      case 'powerloader:extract':
        return Promise.resolve({
          ...E.extract(document, msg.profile, { baseUrl: location.href, url: location.href, vars: msg.vars, light: msg.light }),
          url: location.href,
          title: document.title,
        });
      case 'powerloader:capture':
        // For the AI (msg.seen), without what the person can't see on the page, as the look leaves it out.
        return Promise.resolve(root.PowerLoaderCapture(msg.seen ? (() => { const unseen = unseenIn(); return { unseen, box: boxUnseenIn(unseen), skip: PII_SKIP }; })() : {}));
      case 'powerloader:describeForm':
        return Promise.resolve(describeForm({ schema: msg.schema || null, targets: msg.targets || null, pageBoxes: msg.pageBoxes === true, seen: !!msg.seen }));
      case 'powerloader:probe':
        return Promise.resolve(withHints(Object.fromEntries(Object.entries(msg.profile.fields || {}).filter(([k]) => !k.startsWith('@'))
          .map(([k, spec]) => [k, E.probe(document, spec, { baseUrl: location.href, profile: msg.profile, light: (msg.light || []).includes(k) })]))));
      case 'powerloader:pickStart':
        return Promise.resolve(pickStart(msg.selected, msg.fields, msg.mode, msg.schema || null));
      case 'powerloader:pickSelected':
        markPicked(msg.selected || [], msg.fields || {}, msg.current || null);
        return Promise.resolve(true);
      case 'powerloader:overrideStart':
        return overrideStart();
      case 'powerloader:overrideStop':
        overrideStop();
        return Promise.resolve(true);
      case 'powerloader:pickStop':
        pickStop();
        return Promise.resolve(true);
      case 'powerloader:scroll':
        return Promise.resolve({ x: root.scrollX, y: root.scrollY });
      case 'powerloader:scrollTo':
        root.scrollTo(Number(msg.x) || 0, Number(msg.y) || 0);
        return Promise.resolve(true);
      case 'powerloader:values':
        return Promise.resolve(candidates().filter((el) => isControl(el) || !el.closest(PAGE_WORDS)).map((el) => (isControl(el) ? el.value : clean(el.textContent)).slice(0, 200)));
      // Only the values beside a label (a filled box, a cell by its heading, a dd by its dt, text after "Label:"):
      // what is treated as personal while a flow is authored. A title or body text is left to the detectors.
      case 'powerloader:labelledValues':
        // A long text beside a label (a note, a pasted email) is a value too, whole, up to 2,000 characters
        // (LABELLED_VALUE_MAX, lib/core.js): never its first 200 characters, which were redacted alone and the rest
        // sent as written.
        // detail: each { text, label, cell } (cell: in a table's cell, by its column or row heading), for the sidebar
        // to send a table's safe-looking words as written (lib/privacy-detect.js safeCell()).
        return Promise.resolve(candidates(2000).flatMap((el) => {
          if (isControl(el)) return [{ text: el.value, label: labelFor(el) || '', cell: false }];
          if (el.closest(PAGE_WORDS)) return [];
          const { label } = describeValue(el);
          return label ? [{ text: clean(el.textContent), label, cell: !!el.closest('td, [role=cell], [role=gridcell]') }] : [];
        }).filter((v) => v.text.length <= 2000).map((v) => (msg.detail ? v : v.text)));
      // The page's headings and labels, the words a template finds values by (the leak check's exemption, lib/drafts.js
      // judgeTest(); those that look like a person's are taken out, lib/core.js leakInputsFrom()).
      case 'powerloader:pageWords':
        // detail: each { text, heading }: heading, a heading or a table's or list's heading (th, dt), which may be a
        // person's name (a household's rows by first name), unlike a box's label, a legend or a caption.
        return Promise.resolve([...new Map([...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role=heading], th, dt, label, legend, caption, [role=columnheader], [role=rowheader]')]
          .map((el) => ({ text: clean(el.textContent), heading: el.matches('h1, h2, h3, h4, h5, h6, [role=heading], th, dt, [role=columnheader], [role=rowheader]') })).filter((w) => w.text && w.text.length <= 200)
          .map((w) => [w.text, w])).values()].map((w) => (msg.detail ? w : w.text)));
      case 'powerloader:labels':
        return Promise.resolve(pageLabels(msg.schema || null));
      case 'powerloader:pageText':
        clearHighlights();
        return Promise.resolve({ text: pageText().text, url: location.href, title: document.title });
      case 'powerloader:highlightPII':
        try { return Promise.resolve(highlightPII(msg.text, msg.spans)); } catch (e) { return Promise.reject(e); }
      case 'powerloader:clearPII':
        clearHighlights();
        return Promise.resolve(true);
      case 'powerloader:focusPII':
        return Promise.resolve(focusHighlight(msg.index));
      case 'powerloader:previewShow':
        try { return Promise.resolve(showPreview(msg)); } catch (e) { return Promise.reject(e); }
      case 'powerloader:previewUpdate':
        return Promise.resolve(updatePreview(msg));
      case 'powerloader:previewFocus':
        return Promise.resolve(focusPreview(msg));
      case 'powerloader:previewEnd':
        return Promise.resolve(finishPreview(msg));
      case 'powerloader:selectRegion':
        return selectRegion();
      case 'powerloader:cancelRegion':
        region?.cancel();
        return Promise.resolve(true);
      case 'powerloader:annotate':
        return Promise.resolve(annotate(msg.notes));
      case 'powerloader:clearNotes':
        clearNotes();
        return Promise.resolve(true);
      case 'powerloader:pickTarget':
        return pickTarget();
      case 'powerloader:fill':
        if ((msg.documentId && msg.documentId !== root.__powerloaderDocumentId) || (msg.url && msg.url !== location.href)) return Promise.reject(new Error('The page changed before filling; try again'));
        return fill(planOf(msg));
      case 'powerloader:shapeFill':
        if ((msg.documentId && msg.documentId !== root.__powerloaderDocumentId) || (msg.url && msg.url !== location.href)) return Promise.reject(new Error('The page changed before the plan was made; try again'));
        return Promise.resolve(shapeItems(planOf(msg)));
      default:
        return undefined;
    }
  }
})(globalThis);
