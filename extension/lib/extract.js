/*
 * Power Loader extraction engine (browser + Node).
 *
 * Evaluates a declarative extraction profile (see extension/prompts/dsl.md)
 * against a DOM Document or Element and returns { data, diagnostics }.
 *
 * Behaviour is specified by the hand-written DSL cases and frozen reference fixtures.
 * Both are checked against the shared conformance fixtures in fixtures/.
 *
 * Loaded as a classic script (content-script injection, sidebar, background) or
 * imported for side effects in Node tests; either way it sets globalThis.PowerLoaderExtract.
 */
(function (root) {
  'use strict';

  const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head']);
  const BLOCK_TAGS = new Set([
    'address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
    'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
    'hr', 'legend', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody',
    'tfoot', 'thead', 'tr', 'ul',
  ]);
  const CELL_TAGS = new Set(['td', 'th']);
  const LABEL_SKIP = new Set(['html', 'body', 'head', 'script', 'style', 'noscript', 'template']);
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  class ExtractError extends Error {}
  class TooLong extends Error {}

  // ---------------------------------------------------------------- text

  function cleanText(s) {
    if (s == null) return null;
    return String(s)
      .replace(/ /g, ' ')
      .replace(/[​-‍﻿]/g, '')
      .split('\n')
      .map((line) => line.replace(/[^\S\n]+/g, ' ').trim())
      .filter((line) => line !== '')
      .join('\n');
  }

  function nonWs(s) {
    const m = s.match(/\S/g);
    return m ? m.length : 0;
  }

  const PRE_TAGS = new Set(['pre', 'textarea']);

  // Source line breaks are just whitespace, except inside <pre>/<textarea>.
  function textData(data, pre) {
    return pre ? data : data.replace(/[\r\n]/g, ' ');
  }

  // budget: null, or { left: n } — throws TooLong once more than n non-space chars are seen
  // kids: the nodes a node shows (lib/locators.js, a web component's shadow root); its children otherwise.
  function rawText(node, budget, pre, kids) {
    let out = '';
    for (const child of kids ? kids(node) : node.childNodes) {
      if (child.nodeType === 3) {
        if (budget) {
          budget.left -= nonWs(child.data);
          if (budget.left < 0) throw new TooLong();
        }
        out += textData(child.data, pre);
      } else if (child.nodeType === 1) {
        out += elementText(child, budget, pre, kids);
      }
    }
    return out;
  }

  function elementText(el, budget, pre, kids) {
    const tag = el.localName;
    if (SKIP_TAGS.has(tag)) return '';
    if (tag === 'br') return '\n';
    const inner = rawText(el, budget, pre || PRE_TAGS.has(tag), kids);
    if (BLOCK_TAGS.has(tag)) return '\n' + inner + '\n';
    if (CELL_TAGS.has(tag)) return inner + ' ';
    return inner;
  }

  function getText(node, kids) {
    return cleanText(rawText(node, null, node.nodeType === 1 && PRE_TAGS.has(node.localName), kids));
  }

  function boundedText(node, limit) {
    try {
      return cleanText(rawText(node, { left: limit }, false));
    } catch (e) {
      if (e instanceof TooLong) return null;
      throw e;
    }
  }

  function normLabel(s) {
    return cleanText(s).replace(/\n/g, ' ').toLowerCase().replace(/[\s:*]+$/, '').trim();
  }

  function inputType(el) {
    return (el.getAttribute('type') || 'text').toLowerCase();
  }

  function elementValue(el, kids) {
    const tag = el.localName;
    if (tag === 'input') {
      const type = inputType(el);
      if (type === 'checkbox' || type === 'radio') return el.checked ? 'true' : 'false';
      return el.value;
    }
    if (tag === 'textarea') return el.value;
    if (tag === 'select') {
      const opt = el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
      return opt ? getText(opt) : '';
    }
    return getText(el, kids);
  }

  function attrValue(el, name) {
    const n = name.toLowerCase();
    const tag = el.localName;
    if (n === 'value' && (tag === 'input' || tag === 'textarea' || tag === 'select')) return el.value;
    if (n === 'checked' && tag === 'input') return el.checked ? 'true' : 'false';
    return el.getAttribute(n);
  }

  // ---------------------------------------------------------------- parsing

  function splitPipes(expr) {
    const parts = [];
    let depth = 0;
    let cur = '';
    for (let i = 0; i < expr.length; i++) {
      const ch = expr[i];
      if (ch === '\\' && i + 1 < expr.length) {
        cur += ch + expr[i + 1];
        i++;
        continue;
      }
      if (ch === '(' || ch === '[') depth++;
      else if ((ch === ')' || ch === ']') && depth > 0) depth--;
      if (ch === '|' && depth === 0) {
        parts.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    parts.push(cur);
    return parts.map((p) => p.trim());
  }

  const LABEL_RE = /(?:^|\s)label\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/;
  const ATTR_RE = /(?:^|\s)@([A-Za-z_:][-\w:.]*)\s*$/;

  function parseLocator(loc) {
    let s = (loc || '').trim();
    let prefix = '';
    let label = null;
    let attr = null;
    const lm = s.match(LABEL_RE);
    if (lm) {
      label = lm[1] !== undefined ? lm[1] : lm[2] !== undefined ? lm[2] : lm[3];
      prefix = s.slice(0, lm.index).trim();
      s = s.slice(lm.index + lm[0].length).trim();
    }
    const am = s.match(ATTR_RE);
    if (am) {
      attr = am[1];
      s = s.slice(0, am.index).trim();
    }
    if (s === '.') s = '';
    return { prefix, label, css: s, attr };
  }

  function parseFilter(f) {
    const i = f.indexOf(':');
    if (i < 0) return { name: f.trim(), arg: null };
    return { name: f.slice(0, i).trim(), arg: f.slice(i + 1).trim() };
  }

  // ---------------------------------------------------------------- selection

  function query(base, css, all) {
    if (typeof base === 'string') return all ? [] : null;
    try {
      return all ? Array.from(base.querySelectorAll(css)) : base.querySelector(css);
    } catch (e) {
      throw new ExtractError(`Invalid CSS selector "${css}"`);
    }
  }

  function labelScope(node) {
    return node.nodeType === 9 ? node.documentElement : node;
  }

  function followingText(el) {
    // Inline "label: value" — only when the very next non-blank node is text.
    let n = el.nextSibling;
    while (n && n.nodeType === 3 && n.data.trim() === '') n = n.nextSibling;
    if (!n || n.nodeType !== 3) return null;
    let out = '';
    for (n = el.nextSibling; n && n.nodeType !== 1; n = n.nextSibling) {
      if (n.nodeType === 3) out += textData(n.data, false);
    }
    return cleanText(out) || null;
  }

  function labelValue(el, scope) {
    if (el.localName === 'label') {
      const f = el.getAttribute('for');
      if (f) {
        const t = el.ownerDocument.getElementById(f);
        if (t) return t;
      }
      const c = el.querySelector('input, select, textarea');
      if (c) return c;
    }
    const t = followingText(el);
    if (t) return t;
    let cur = el;
    for (let depth = 0; depth < 4 && cur && cur !== scope; depth++) {
      if (cur.nextElementSibling) return cur.nextElementSibling;
      cur = cur.parentElement;
    }
    return null;
  }

  function findByLabel(node, labelText) {
    const target = normLabel(labelText);
    if (!target) return null;
    const scope = labelScope(node);
    if (!scope) return null;
    const els = Array.from(scope.querySelectorAll('*')).filter((el) => !LABEL_SKIP.has(el.localName));
    const limit = nonWs(target) + 10;

    // Pass 1: an element whose whole text is the label; value is next to it.
    for (const el of els) {
      const txt = boundedText(el, limit);
      if (txt == null || normLabel(txt) !== target) continue;
      const deeper = Array.from(el.children).some((c) => {
        const ct = boundedText(c, limit);
        return ct != null && normLabel(ct) === target;
      });
      if (deeper) continue;
      const v = labelValue(el, scope);
      if (v != null) return v;
    }

    // Pass 2: an element whose text is "Label: value".
    const prefixLimit = nonWs(target) + 200;
    const startsWith = (txt) => {
      const flat = txt.replace(/\n/g, ' ');
      if (flat.slice(0, target.length).toLowerCase() !== target) return null;
      const rest = flat.slice(target.length);
      const m = rest.match(/^\s*:\s*(.*)$/);
      return m && m[1].trim() ? m[1].trim() : null;
    };
    for (const el of els) {
      const txt = boundedText(el, prefixLimit);
      if (txt == null) continue;
      const rest = startsWith(txt);
      if (rest == null) continue;
      const deeper = Array.from(el.children).some((c) => {
        const ct = boundedText(c, prefixLimit);
        return ct != null && startsWith(ct) != null;
      });
      if (deeper) continue;
      return rest;
    }
    return null;
  }

  // Returns Element | string (inline text) | null
  function resolveBase(node, loc) {
    let base = node;
    if (loc.prefix) {
      base = query(base, loc.prefix, false);
      if (base == null) return null;
    }
    if (loc.label != null) {
      if (typeof base === 'string') return null;
      base = findByLabel(base, loc.label);
    }
    return base;
  }

  function resolveOne(node, loc) {
    const base = resolveBase(node, loc);
    if (base == null) return null;
    if (!loc.css) return base;
    return query(base, loc.css, false);
  }

  function resolveAll(node, loc) {
    const base = resolveBase(node, loc);
    if (base == null) return [];
    if (!loc.css) return [base];
    return query(base, loc.css, true);
  }

  // ---------------------------------------------------------------- filters

  function toStr(v) {
    if (typeof v === 'string') return v;
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return String(v);
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) return objectText(v);
    return JSON.stringify(v);
  }

  function monthIndex(name) {
    const i = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
    return i < 0 ? 0 : i + 1;
  }

  function twoDigitYear(y) {
    const cur = new Date().getFullYear() % 100;
    return y <= cur ? 2000 + y : 1900 + y;
  }

  function daysIn(y, m) {
    if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
    return [4, 6, 9, 11].includes(m) ? 30 : 31;
  }

  const pad = (n) => String(n).padStart(2, '0');

  function parseDate(v, arg) {
    const s = v
      .trim()
      .replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i, '')
      .replace(/,?\s+(at\s+)?[0-9]{1,2}:[0-9]{2}.*$/i, '')
      .trim();
    let y;
    let m;
    let d;
    let mm;
    if ((mm = s.match(/^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})/))) {
      y = +mm[1]; m = +mm[2]; d = +mm[3];
    } else if ((mm = s.match(/^([0-9]{1,2})[/.-]([0-9]{1,2})[/.-]([0-9]{4}|[0-9]{2})$/))) {
      d = +mm[1]; m = +mm[2]; y = +mm[3];
      if (arg === 'mdy') [d, m] = [m, d];
      if (mm[3].length === 2) y = twoDigitYear(y);
    } else if ((mm = s.match(/^([0-9]{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,})\.?,?[\s-]+([0-9]{4}|[0-9]{2})$/))) {
      d = +mm[1]; m = monthIndex(mm[2]); y = +mm[3];
      if (mm[3].length === 2) y = twoDigitYear(y);
    } else if ((mm = s.match(/^([A-Za-z]{3,})\.?\s+([0-9]{1,2})(?:st|nd|rd|th)?,?\s+([0-9]{4})$/))) {
      m = monthIndex(mm[1]); d = +mm[2]; y = +mm[3];
    } else if ((mm = s.match(/^([A-Za-z]{3,})\.?,?\s+([0-9]{4})$/))) {
      m = monthIndex(mm[1]); y = +mm[2];
      return m ? `${y}-${pad(m)}` : v;
    } else {
      return v;
    }
    if (!m || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return v;
    return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
  }

  function compileRegex(pattern) {
    try {
      return new RegExp(pattern);
    } catch (e) {
      throw new ExtractError(`Invalid regex "${pattern}"`);
    }
  }

  const TRUE_WORDS = new Set(['true', 'yes', 'y', '1', 'checked', 'on', 'ticked']);
  const FALSE_WORDS = new Set(['false', 'no', 'n', '0', 'off', 'unchecked', 'none']);

  const FILTERS = {
    trim: (v) => v.trim(),
    upper: (v) => v.toUpperCase(),
    lower: (v) => v.toLowerCase(),
    oneline: (v) => v.split('\n').map((s) => s.trim()).filter(Boolean).join(', '),
    number: (v) => {
      const m = v.replace(/,/g, '').match(/-?[0-9]+(?:\.[0-9]+)?/);
      return m ? Number(m[0]) : null;
    },
    int: (v) => {
      const m = v.replace(/,/g, '').match(/-?[0-9]+/);
      return m ? Number(m[0]) : null;
    },
    date: (v, arg) => parseDate(v, arg),
    after: (v, arg) => {
      const i = v.indexOf(arg || '');
      return i < 0 || !arg ? v : v.slice(i + arg.length);
    },
    before: (v, arg) => {
      const i = v.indexOf(arg || '');
      return i < 0 || !arg ? v : v.slice(0, i);
    },
    remove: (v, arg) => (arg ? v.split(arg).join('') : v),
    drop: (v, arg) => (arg ? v.replace(new RegExp(compileRegex(arg).source, 'g'), '') : v),
    regex: (v, arg) => {
      const m = v.match(compileRegex(arg || ''));
      if (!m) return null;
      return m[1] !== undefined ? m[1] : m[0];
    },
    lines: (v) => v.split('\n').map((s) => s.trim()).filter(Boolean),
    split: (v, arg) => v.split(arg || ',').map((s) => s.trim()).filter(Boolean),
    // bool:first (a yes/no field that reads its first word, as the case reads it: lib/fields.js yesNoFirst): "Yes,
    // since 14 Jul 2026" is yes and "No, but applied" no; one that says until, ended, expired or stopped, or anything
    // else, is kept as the page says it, for the caseworker to fix.
    bool: (v, arg) => {
      const k = v.trim().toLowerCase();
      if (TRUE_WORDS.has(k)) return true;
      if (FALSE_WORDS.has(k)) return false;
      if (arg !== 'first') return null;
      if (/\b(until|ended|expired|stopped)\b/i.test(k)) return v;
      if (/^yes,\s/.test(k)) return true;
      if (/^no,\s/.test(k)) return false;
      return v;
    },
    abs: (v, arg, ctx) => {
      if (!ctx.baseUrl) return v;
      try {
        return new URL(v, ctx.baseUrl).href;
      } catch (e) {
        return v;
      }
    },
    json: (v) => {
      try {
        return JSON.parse(v);
      } catch (e) {
        return null;
      }
    },
  };

  function applyFilter(value, name, arg, ctx) {
    if (name === 'default') return value == null ? (arg == null ? '' : arg) : value;
    if (!['join', 'first'].includes(name) && !Object.prototype.hasOwnProperty.call(FILTERS, name)) throw new ExtractError(`Unknown filter "${name}"`);
    if (value == null) return null;
    if (name === 'join') {
      const sep = arg == null || arg === '' ? ', ' : arg.replace(/\\n/g, '\n');
      return Array.isArray(value) ? value.map(fillValue).filter((v) => v !== null).map(toStr).join(sep) || null : value;
    }
    if (name === 'first') return Array.isArray(value) ? (value.length ? value[0] : null) : value;
    if (Array.isArray(value) && name !== 'json') return value.map((v) => applyFilter(v, name, arg, ctx));
    let out = FILTERS[name](toStr(value), arg, ctx);
    if (typeof out === 'string') {
      out = out.trim();
      if (out === '') out = null;
    }
    return out;
  }

  // ---------------------------------------------------------------- evaluation

  function joinPath(path, key) {
    return path ? `${path}.${key}` : key;
  }

  function diag(ctx, level, path, message) {
    ctx.diagnostics.push({ level, path: path || '(root)', message });
  }

  function evalExpr(expr, node, path, ctx) {
    if (expr.startsWith('=')) return expr.slice(1);
    const [locStr, ...filters] = splitPipes(expr);
    const loc = parseLocator(locStr);
    let value = null;
    let matched = false;
    try {
      const target = resolveOne(node, loc);
      matched = target != null;
      if (target == null) value = null;
      else if (typeof target === 'string') value = loc.attr ? null : target;
      else value = loc.attr ? attrValue(target, loc.attr) : elementValue(target);
      value = value == null ? null : cleanText(value) || null;
      for (const f of filters) {
        if (!f) continue;
        const { name, arg } = parseFilter(f);
        value = applyFilter(value, name, arg, ctx);
      }
    } catch (e) {
      if (!(e instanceof ExtractError)) throw e;
      diag(ctx, 'error', path, e.message);
      return null;
    }
    if (value == null) {
      diag(ctx, 'warning', path, matched ? 'Matched an element but it has no value' : 'Selector matched nothing');
    }
    return value;
  }

  function evalList(spec, node, path, ctx) {
    if (spec.length && spec[0] && typeof spec[0] === 'object' && !Array.isArray(spec[0])) {
      // Fixed list: every item is its own spec, evaluated in the current context.
      return spec.map((item, i) => evalSpec(item, node, `${path}[${i}]`, ctx));
    }
    if (spec.length < 1 || spec.length > 2 || typeof spec[0] !== 'string') {
      diag(ctx, 'error', path, 'List spec must be [selector] or [selector, itemSpec]');
      return [];
    }
    const loc = parseLocator(spec[0]);
    let itemSpec = spec.length === 2 ? spec[1] : '';
    if (spec.length === 1 && loc.attr) itemSpec = '@' + loc.attr;
    let nodes;
    try {
      nodes = resolveAll(node, loc);
    } catch (e) {
      if (!(e instanceof ExtractError)) throw e;
      diag(ctx, 'error', path, e.message);
      return [];
    }
    if (!nodes.length) diag(ctx, 'warning', path, 'List selector matched nothing');
    const out = [];
    nodes.forEach((n, i) => {
      const mark = ctx.diagnostics.length;
      const item = evalSpec(itemSpec, n, `${path}[${i}]`, ctx);
      if (isEmpty(item)) ctx.diagnostics.length = mark; // drop empty rows and their warnings
      else out.push(item);
    });
    return out;
  }

  function isEmpty(v) {
    if (v === null) return true;
    if (typeof v !== 'object' || Array.isArray(v)) return false;
    const keys = Object.keys(v).filter((k) => !k.startsWith('@'));
    return keys.length > 0 && keys.every((k) => v[k] === null);
  }

  function evalObject(spec, node, path, ctx) {
    let scope = node;
    if (typeof spec.$scope === 'string') {
      try {
        scope = resolveOne(node, parseLocator(spec.$scope));
      } catch (e) {
        if (!(e instanceof ExtractError)) throw e;
        diag(ctx, 'error', path, e.message);
        return null;
      }
      if (scope == null) {
        diag(ctx, 'warning', path, '$scope matched nothing');
        return null;
      }
    }
    const out = {};
    for (const [key, sub] of Object.entries(spec)) {
      if (key.startsWith('$')) continue;
      if (key.startsWith('@')) {
        out[key] = sub;
        continue;
      }
      out[key] = evalSpec(sub, scope, joinPath(path, key), ctx);
    }
    return out;
  }

  function evalSpec(spec, node, path, ctx) {
    if (typeof spec === 'string') return evalExpr(spec, node, path, ctx);
    if (Array.isArray(spec)) return evalList(spec, node, path, ctx);
    if (spec && typeof spec === 'object') return evalObject(spec, node, path, ctx);
    diag(ctx, 'error', path, 'Invalid spec: expected a string, list or object');
    return null;
  }

  // ---------------------------------------------------------------- fill profiles (the reverse: case data → form)

  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  function splitPath(p) {
    const segs = [];
    let depth = 0;
    let cur = '';
    for (const ch of p) {
      if (ch === '[') depth++;
      else if (ch === ']' && depth > 0) depth--;
      if (ch === '.' && depth === 0) {
        segs.push(cur);
        cur = '';
      } else cur += ch;
    }
    segs.push(cur);
    return segs.map((s) => s.trim()).filter((s) => s !== '');
  }

  function parseSeg(seg) {
    const m = seg.match(/^([^[\]]*)((?:\[[^\]]*\])*)$/);
    if (!m) throw new ExtractError(`Invalid path segment "${seg}"`);
    const sels = (m[2].match(/\[[^\]]*\]/g) || []).map((s) => {
      const inner = s.slice(1, -1).trim();
      if (/^-?[0-9]+$/.test(inner)) return { index: Number(inner) };
      const eq = inner.indexOf('=');
      if (eq < 0) throw new ExtractError(`Invalid selector "${s}" in path`);
      return { key: inner.slice(0, eq).trim(), value: inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '') };
    });
    return { key: m[1].trim(), sels };
  }

  function applySels(v, sels) {
    for (const s of sels) {
      if (v == null) return null;
      const arr = Array.isArray(v) ? v : [v];
      if (s.index !== undefined) v = arr[s.index < 0 ? arr.length + s.index : s.index];
      else v = arr.find((x) => isObj(x) && x[s.key] != null && toStr(x[s.key]).toLowerCase() === s.value.toLowerCase());
      if (v === undefined) v = null;
    }
    return v;
  }

  function getKey(v, key) {
    if (v == null) return null;
    if (Array.isArray(v)) {
      const out = [];
      for (const x of v) {
        const y = getKey(x, key);
        if (Array.isArray(y)) out.push(...y);
        else if (y != null) out.push(y);
      }
      return out.length ? out : null;
    }
    if (isObj(v)) return v[key] === undefined ? null : v[key];
    return null;
  }

  // "Person.address.postalCode", "Person.identifier[propertyID=NI number].value", ".name" (relative to a list item)
  function resolvePath(path, records, item) {
    let p = path.trim();
    const relative = p.startsWith('.');
    if (relative) p = p.slice(1);
    const segs = splitPath(p).map(parseSeg);
    let cur;
    if (relative) {
      cur = item === undefined ? null : item;
    } else {
      if (!segs.length) return null;
      const root = segs.shift();
      const matches = records.filter((r) => isObj(r) && (root.key === '*' || r['@type'] === root.key));
      cur = root.sels.length ? applySels(matches, root.sels) : matches.length ? matches[0] : null;
    }
    for (const s of segs) cur = applySels(getKey(cur, s.key), s.sels);
    return cur;
  }

  function objectText(o) {
    return Object.entries(o)
      .filter(([k]) => !k.startsWith('@'))
      .map(([, v]) => fillValue(v))
      .filter((v) => v !== null && v !== '')
      .map(toStr)
      .join(', ');
  }

  // What actually goes into a form control: scalars stay, lists and objects become text.
  function fillValue(v) {
    if (v === undefined || v === null || v === '') return null;
    if (Array.isArray(v)) {
      const parts = v.map(fillValue).filter((x) => x !== null).map(toStr);
      return parts.length ? parts.join(', ') : null;
    }
    if (isObj(v)) return objectText(v) || null;
    return v;
  }

  const EMPTY = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

  function evalFillValue(spec, records, item, path, ctx) {
    const alts = Array.isArray(spec) ? spec : [spec];
    for (const alt of alts) {
      if (typeof alt !== 'string') {
        diag(ctx, 'error', path, 'Value must be a path expression or a list of them');
        continue;
      }
      if (alt.startsWith('=')) return alt.slice(1);
      try {
        const [p, ...filters] = splitPipes(alt);
        let v = resolvePath(p, records, item);
        for (const f of filters) {
          if (!f) continue;
          const { name, arg } = parseFilter(f);
          v = applyFilter(EMPTY(v) ? null : v, name, arg, ctx);
        }
        if (!EMPTY(v)) return v;
      } catch (e) {
        if (!(e instanceof ExtractError)) throw e;
        diag(ctx, 'error', path, e.message);
      }
    }
    return null;
  }

  function caseRecords(records) {
    return (records || []).map((r) => (isObj(r) && 'data' in r && !('@type' in r) ? r.data : r)).filter(isObj);
  }

  /**
   * Work out what a fill profile would put into the form, without touching the DOM.
   * Returns { fields: [{target, value}], lists: [{rows, add, items: [[{target, value}]]}], diagnostics }.
   */
  function resolveFill(profile, records) {
    const ctx = { baseUrl: null, diagnostics: [] };
    const recs = caseRecords(records);
    const fields = fillEntries(profile.fields).map(([target, spec]) => {
      const value = fillValue(evalFillValue(spec, recs, undefined, `fields.${target}`, ctx));
      if (value === null) diag(ctx, 'warning', `fields.${target}`, 'No value in the case data');
      return { target, value };
    });
    const lists = (profile.lists || []).map((l, i) => {
      let items = null;
      try {
        items = resolvePath(l.source || '', recs, undefined);
      } catch (e) {
        if (!(e instanceof ExtractError)) throw e;
        diag(ctx, 'error', `lists[${i}].source`, e.message);
      }
      items = items == null ? [] : Array.isArray(items) ? items : [items];
      if (!items.length) diag(ctx, 'warning', `lists[${i}].source`, 'No items in the case data');
      return {
        rows: l.rows,
        add: l.add || null,
        items: items.map((item, j) => fillEntries(l.fields).map(([target, spec]) => ({
          target,
          value: fillValue(evalFillValue(spec, recs, item, `lists[${i}][${j}].${target}`, ctx)),
        }))),
      };
    });
    return { fields, lists, diagnostics: ctx.diagnostics };
  }

  /**
   * Map one record onto a case type's data template with a mapping profile (kind "map").
   * Returns { fields: {key: value}, lists: {key: [{subkey: value}]}, diagnostics }. A record usually
   * covers only part of a template, so missing values are not reported.
   */
  function resolveMap(profile, records) {
    const ctx = { baseUrl: null, diagnostics: [] };
    const recs = caseRecords(records);
    const fields = {};
    for (const [key, spec] of Object.entries(profile.fields || {})) {
      fields[key] = fillValue(evalFillValue(spec, recs, undefined, `fields.${key}`, ctx));
    }
    const lists = {};
    (profile.lists || []).forEach((l, i) => {
      let items = null;
      try {
        items = resolvePath(l.source || '', recs, undefined);
      } catch (e) {
        if (!(e instanceof ExtractError)) throw e;
        diag(ctx, 'error', `lists[${i}].source`, e.message);
      }
      items = items == null ? [] : Array.isArray(items) ? items : [items];
      lists[l.key] = items.map((item, j) => {
        const row = {};
        for (const [k, spec] of Object.entries(l.fields || {})) {
          row[k] = fillValue(evalFillValue(spec, recs, item, `lists.${l.key}[${j}].${k}`, ctx));
        }
        return row;
      });
    });
    return { fields, lists, diagnostics: ctx.diagnostics };
  }

  function validateValueMap(obj, path, errors) {
    if (!isObj(obj)) {
      errors.push(`${path} must be an object`);
      return;
    }
    for (const [k, spec] of Object.entries(obj)) {
      const alts = Array.isArray(spec) ? spec : [spec];
      if (!alts.length || alts.some((a) => typeof a !== 'string')) errors.push(`${path}.${k}: value must be a path expression or a list of them`);
      for (const a of alts) if (typeof a === 'string') validateExpr(a, `${path}.${k}`, errors);
    }
  }

  function validateMapProfile(profile) {
    const errors = [];
    if (typeof profile.caseType !== 'string') errors.push('"caseType" must be a case type id');
    if (typeof profile.sourceProfile !== 'string') errors.push('"sourceProfile" must be an extraction profile id');
    if (profile.fields !== undefined) validateValueMap(profile.fields, 'fields', errors);
    if (profile.lists !== undefined) {
      if (!Array.isArray(profile.lists)) errors.push('"lists" must be a list');
      else profile.lists.forEach((l, i) => {
        if (!isObj(l) || typeof l.key !== 'string' || typeof l.source !== 'string') errors.push(`lists[${i}] needs "key" and "source"`);
        else validateValueMap(l.fields, `lists[${i}].fields`, errors);
      });
    }
    if (profile.unsure !== undefined && !isObj(profile.unsure)) errors.push('"unsure" must be an object of {key: reason}');
    return errors;
  }

  const FIELD_TYPES = new Set(['text', 'date', 'email', 'tel', 'number', 'boolean', 'longtext', 'choice', 'list']);

  function validateCaseType(ct) {
    const errors = [];
    if (typeof ct.name !== 'string' || !ct.name.trim()) errors.push('"name" must be a non-empty string');
    if (ct.form != null && (!isObj(ct.form) || (ct.form.url != null && typeof ct.form.url !== 'string'))) errors.push('"form" must be {url, fillProfile}');
    const checkFields = (fields, path) => {
      if (!Array.isArray(fields) || !fields.length) return errors.push(`${path} must be a non-empty list`);
      const seen = new Set();
      fields.forEach((f, i) => {
        if (!isObj(f) || typeof f.key !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(f.key)) return errors.push(`${path}[${i}].key must be an identifier`);
        if (seen.has(f.key)) errors.push(`${path}: duplicate key "${f.key}"`);
        seen.add(f.key);
        if (f.type != null && !FIELD_TYPES.has(f.type)) errors.push(`${path}.${f.key}: unknown type "${f.type}"`);
        if (f.type === 'list') checkFields(f.fields, `${path}.${f.key}.fields`);
        return null;
      });
      return null;
    };
    checkFields(ct.fields, 'fields');
    return errors;
  }

  function validateFillProfile(profile) {
    const errors = [];
    if (typeof profile.name !== 'string' || !profile.name.trim()) errors.push('"name" must be a non-empty string');
    const match = profile.match;
    if (!(typeof match === 'string' || (Array.isArray(match) && match.every((m) => typeof m === 'string')))) {
      errors.push('"match" must be a URL pattern or a list of URL patterns');
    }
    if (profile.when != null && typeof profile.when !== 'string') errors.push('"when" must be a selector string');
    const checkValues = (obj, path) => {
      if (!isObj(obj)) return errors.push(`${path} must be an object of {"css selector": value}`);
      for (const [target, spec] of Object.entries(obj)) {
        const alts = Array.isArray(spec) ? spec : [spec];
        if (!alts.length || alts.some((a) => typeof a !== 'string')) errors.push(`${path}.${target}: value must be a path expression or a list of them`);
        for (const a of alts) if (typeof a === 'string') validateExpr(a, `${path}.${target}`, errors);
      }
      return null;
    };
    if (profile.fields !== undefined) checkValues(profile.fields, 'fields');
    if (profile.lists !== undefined) {
      if (!Array.isArray(profile.lists)) errors.push('"lists" must be a list');
      else {
        profile.lists.forEach((l, i) => {
          if (!isObj(l)) return errors.push(`lists[${i}] must be an object`);
          if (typeof l.source !== 'string') errors.push(`lists[${i}].source must be a path`);
          if (typeof l.rows !== 'string') errors.push(`lists[${i}].rows must be a selector`);
          if (l.add != null && typeof l.add !== 'string') errors.push(`lists[${i}].add must be a selector`);
          checkValues(l.fields, `lists[${i}].fields`);
          return null;
        });
      }
    }
    if (profile.fields === undefined && profile.lists === undefined) errors.push('a fill profile needs "fields" and/or "lists"');
    return errors;
  }

  // ---------------------------------------------------------------- probing (testing drafts)

  // Every element a label locator could mean, not just the first: a label that appears twice is ambiguous.
  function labelHits(node, labelText) {
    const target = normLabel(labelText);
    const scope = labelScope(node);
    if (!target || !scope) return [];
    const els = Array.from(scope.querySelectorAll('*')).filter((el) => !LABEL_SKIP.has(el.localName));
    const limit = nonWs(target) + 10;
    const hits = [];
    for (const el of els) {
      const txt = boundedText(el, limit);
      if (txt == null || normLabel(txt) !== target) continue;
      const deeper = Array.from(el.children).some((c) => {
        const ct = boundedText(c, limit);
        return ct != null && normLabel(ct) === target;
      });
      if (deeper) continue;
      const v = labelValue(el, scope);
      if (v != null) hits.push(v);
    }
    return hits;
  }

  /**
   * How many elements a field's locator matches, and the value it reads. A string spec is one field;
   * a list spec [rows, item] is a row list, counted by rows. Used by "Test and use on this computer".
   */
  function probe(doc, spec, opts) {
    if (isV2(opts && (opts.schema || opts.profile))) return probe2(doc, spec, opts);
    const ctx = { baseUrl: (opts && opts.baseUrl) || null, diagnostics: [] };
    try {
      if (Array.isArray(spec)) {
        const rows = resolveAll(doc, parseLocator(spec[0]));
        const items = evalList(spec, doc, 'probe', ctx);
        return { rows: true, count: rows.length, sample: items.slice(0, 5).flatMap((it) => (it && typeof it === 'object' ? Object.entries(it).filter(([k]) => !k.startsWith('@')).map(([, v]) => v) : [it])).filter((v) => v != null && typeof v !== 'object') };
      }
      if (typeof spec !== 'string') return { count: 0, error: 'Expected a selector' };
      if (spec.startsWith('=')) return { count: 1, value: spec.slice(1) };
      const loc = parseLocator(splitPipes(spec)[0]);
      let bases = loc.prefix ? query(doc, loc.prefix, true) : [doc];
      if (loc.label != null) bases = bases.flatMap((b) => labelHits(b, loc.label));
      let targets = bases;
      if (loc.css) targets = bases.flatMap((b) => (typeof b === 'string' ? [] : query(b, loc.css, true)));
      const value = evalExpr(spec, doc, 'probe', ctx);
      const error = ctx.diagnostics.find((d) => d.level === 'error');
      return error ? { count: 0, error: error.message } : { count: targets.length, value };
    } catch (e) {
      if (!(e instanceof ExtractError)) throw e;
      return { count: 0, error: e.message };
    }
  }


  // ---------------------------------------------------------------- powerloader-profile/2 (lib/locators.js)
  //
  // The schema decides the language: /1 is the DSL above, /2 is Playwright-shaped locators. Never guessed from
  // an expression. Same output shape (objects, lists, fixed lists, $scope, @ keys, =literal); a list item's own
  // element is `row`, and `page` is the page or the $scope around it.

  // /3 is /2 and some keys more (lib/schemas.js FORMATS[3]): read by the same rules, the keys allowed only in it.
  const SCHEMA_2 = 'powerloader-profile/2';
  const SCHEMA_3 = 'powerloader-profile/3';
  // /4 is /3 and named patterns (lib/value-rules.js): "patterns" on the template, a fill item's "pattern", and a
  // link's {key|re:name}. A /3 reader would refuse the link's filter or fill the box without the pattern.
  const SCHEMA_4 = 'powerloader-profile/4';
  const LOCATOR_SCHEMAS = [SCHEMA_2, SCHEMA_3, SCHEMA_4];
  const isV2 = (p) => !!p && (LOCATOR_SCHEMAS.includes(p) || LOCATOR_SCHEMAS.includes(p.schema));
  const isV3 = (p) => !!p && [SCHEMA_3, SCHEMA_4].includes(typeof p === 'string' ? p : p.schema);
  const isV4 = (p) => !!p && (p === SCHEMA_4 || p.schema === SCHEMA_4);
  function Lc() {
    const L = root.PowerLoaderLocators;
    if (!L) throw new ExtractError('This template needs lib/locators.js, which isn’t loaded');
    return L;
  }

  function evalExpr2(expr, roots, path, ctx) {
    if (typeof expr === 'string' && expr.startsWith('=')) return expr.slice(1);
    // A value on its own (not a list's row) may be found inside a web component or an allowed frame when the page
    // itself has nothing (lib/locators.js): said in ctx.from, by its path.
    const r = Lc().evaluate(expr, roots.page, { page: roots.page, row: roots.row, baseUrl: ctx.baseUrl, ctx: ctx.lctx, deep: !roots.row && !ctx.light.includes(path) });
    if (r.from && ctx.from) ctx.from[path] = r.from;
    if (r.error) {
      diag(ctx, 'error', path, r.error);
      return null;
    }
    if (r.warning) diag(ctx, 'warning', path, r.warning);
    return r.value;
  }

  // A list a web app draws only part of (a virtualised list: only the rows in view are in the page) says how
  // long it is: its items by aria-setsize, its grid or table by aria-rowcount (which counts a heading row too).
  // That size, when it is more than the items found; else null.
  function announcedSize(hits) {
    const els = hits.map((h) => (h && h.nodeType === 1 ? h : h && h.el)).filter((e) => e && e.getAttribute);
    if (!els.length) return null;
    let size = 0;
    for (const el of els) size = Math.max(size, parseInt(el.getAttribute('aria-setsize'), 10) || 0);
    const grid = els[0].closest && els[0].closest('[aria-rowcount]');
    const rows = grid ? (parseInt(grid.getAttribute('aria-rowcount'), 10) || 0) - 1 : 0;
    size = Math.max(size, rows);
    return size > els.length ? size : null;
  }
  const partialList = (n, size) => `The page shows ${n} of its ${size} items: the rest are drawn only when scrolled to, so they aren’t read`;

  function evalList2(spec, roots, path, ctx) {
    if (spec.length && spec[0] && typeof spec[0] === 'object' && !Array.isArray(spec[0])) {
      return spec.map((item, i) => evalSpec2(item, roots, `${path}[${i}]`, ctx));
    }
    if (spec.length < 1 || spec.length > 2 || typeof spec[0] !== 'string') {
      diag(ctx, 'error', path, 'List spec must be [locator] or [locator, itemSpec]');
      return [];
    }
    const L = Lc();
    const parsed = L.parse(spec[0]);
    if (parsed.error) {
      diag(ctx, 'error', path, parsed.error.message);
      return [];
    }
    const found = L.all(parsed.ast, roots.page, { page: roots.page, row: roots.row, ctx: ctx.lctx });
    if (found.error) {
      diag(ctx, 'error', path, found.error);
      return [];
    }
    if (!found.hits.length) diag(ctx, 'warning', path, 'List selector matched nothing');
    const size = announcedSize(found.hits);
    if (size) diag(ctx, 'warning', path, partialList(found.hits.length, size));
    const out = [];
    found.hits.forEach((hit, i) => {
      const mark = ctx.diagnostics.length;
      let item;
      if (spec.length === 1) {
        const r = L.read(hit, parsed.ast, { baseUrl: ctx.baseUrl });
        if (r.error) diag(ctx, 'error', `${path}[${i}]`, r.error);
        item = r.value;
      } else item = evalSpec2(spec[1], { page: roots.page, row: hit }, `${path}[${i}]`, ctx);
      if (isEmpty(item)) ctx.diagnostics.length = mark;
      else out.push(item);
    });
    return out;
  }

  // A value the page writes in parts (/3): pounds and pence in two elements, say. { $parts: [locator, …], $join:
  // "text between them" (none by default), $filter: "| filters" for the whole }. Each part is one value, read as
  // a field is; a part that finds nothing leaves the whole value empty, never half of it.
  function evalParts(spec, roots, path, ctx) {
    const parts = [];
    for (const [i, expr] of spec.$parts.entries()) {
      const v = evalExpr2(expr, roots, `${path}.$parts[${i}]`, ctx);
      if (v == null || v === '') {
        diag(ctx, 'warning', path, `Part ${i + 1} of the value reads nothing, so the value is left empty`);
        return null;
      }
      parts.push(String(v));
    }
    let value = parts.join(typeof spec.$join === 'string' ? spec.$join : '');
    const fctx = { baseUrl: ctx.baseUrl, diagnostics: ctx.diagnostics };
    try {
      for (const f of splitPipes(`x${typeof spec.$filter === 'string' && spec.$filter.trim() ? ` | ${spec.$filter.replace(/^\s*\|/, '')}` : ''}`).slice(1)) {
        if (!f) continue;
        const { name, arg } = parseFilter(f);
        value = applyFilter(value, name, arg, fctx);
      }
    } catch (e) {
      if (!(e instanceof ExtractError)) throw e;
      diag(ctx, 'error', path, e.message);
      return null;
    }
    return value;
  }
  const isParts = (spec, ctx) => ctx.v3 && isObj(spec) && Array.isArray(spec.$parts);

  function evalObject2(spec, roots, path, ctx) {
    if (isParts(spec, ctx)) return evalParts(spec, roots, path, ctx);
    let page = roots.page;
    if (typeof spec.$scope === 'string') {
      const found = Lc().all(spec.$scope, roots.page, { page: roots.page, row: roots.row, ctx: ctx.lctx });
      if (found.error || found.hits.length > 1 || (found.hits[0] && found.hits[0].nodeType !== 1)) {
        diag(ctx, 'error', path, found.error || (found.hits.length > 1 ? `$scope matched ${found.hits.length} elements: it needs one` : '$scope found text, not an element'));
        return null;
      }
      if (!found.hits.length) {
        diag(ctx, 'warning', path, '$scope matched nothing');
        return null;
      }
      page = found.hits[0];
    }
    const out = {};
    for (const [key, sub] of Object.entries(spec)) {
      if (key.startsWith('$')) continue;
      if (key.startsWith('@')) {
        out[key] = sub;
        continue;
      }
      out[key] = evalSpec2(sub, { page, row: roots.row }, joinPath(path, key), ctx);
    }
    return out;
  }

  function evalSpec2(spec, roots, path, ctx) {
    if (typeof spec === 'string') return evalExpr2(spec, roots, path, ctx);
    if (Array.isArray(spec)) return evalList2(spec, roots, path, ctx);
    if (spec && typeof spec === 'object') return evalObject2(spec, roots, path, ctx);
    diag(ctx, 'error', path, 'Invalid spec: expected a string, list or object');
    return null;
  }

  // The values a /2 template's variables have here: case.x from opts.vars.case, url.x from its urlPattern.
  function varsFor(profile, opts) {
    const url = (opts && (opts.url || opts.baseUrl)) || '';
    return { case: (opts && opts.vars && opts.vars.case) || {}, url: Lc().urlVars(profile && profile.urlPattern, url) };
  }

  function ctx2(profile, opts) {
    const vars = varsFor(profile, opts);
    return { baseUrl: (opts && opts.baseUrl) || null, diagnostics: [], vars, lctx: Lc().context({ vars }), from: {}, light: Array.isArray(opts && opts.light) ? opts.light : [], v3: isV3(profile) || isV3(opts && opts.schema) };
  }

  /**
   * extract() for /2: the expect checks first (lib/locators.js runChecks()), then the fields. A case check that
   * fails, or a data check that stops, gives no data and says why; a warning check reads the data and says so.
   */
  function extract2(doc, profile, opts) {
    const ctx = ctx2(profile, opts);
    let checks = null;
    if (Array.isArray(profile.expect) && profile.expect.length) {
      checks = Lc().runChecks(profile.expect, doc, { vars: ctx.vars });
      const failed = checks.results.filter((r) => !r.pass);
      for (const r of failed) {
        const level = r.kind === 'data' && r.severity === 'warn' ? 'warning' : 'error';
        diag(ctx, level, `expect[${r.index}]`, r.message || r.reason);
      }
      if (!checks.applies || !checks.sameCase || checks.stop) return { data: null, diagnostics: ctx.diagnostics, checks };
    }
    const fields = Object.prototype.hasOwnProperty.call(profile, 'fields') ? profile.fields : profile;
    const data = evalSpec2(fields, { page: doc, row: null }, '', ctx);
    return { data, diagnostics: ctx.diagnostics, ...(checks ? { checks } : {}), ...(Object.keys(ctx.from).length ? { from: ctx.from } : {}) };
  }

  function probe2(doc, spec, opts) {
    const ctx = ctx2(opts && opts.profile, opts);
    try {
      const L = Lc();
      if (Array.isArray(spec)) {
        const found = typeof spec[0] === 'string' ? L.all(spec[0], doc, { ctx: ctx.lctx }) : { hits: [] };
        if (found.error) return { rows: true, count: 0, error: found.error };
        const items = evalList2(spec, { page: doc, row: null }, 'probe', ctx);
        const error = ctx.diagnostics.find((d) => d.level === 'error');
        const size = announcedSize(found.hits);
        return { rows: true, count: found.hits.length, ...(error ? { error: error.message } : {}), ...(size ? { partial: size } : {}), sample: items.slice(0, 5).flatMap((it) => (it && typeof it === 'object' ? Object.entries(it).filter(([k]) => !k.startsWith('@')).map(([, v]) => v) : [it])).filter((v) => v != null && typeof v !== 'object') };
      }
      if (isParts(spec, ctx)) {
        // A value in parts: found when every part is found once, read as extract() reads it.
        let count = 1;
        for (const expr of spec.$parts) {
          const found = L.all(expr, doc, { ctx: ctx.lctx, deep: !(opts && opts.light === true) });
          if (found.error) return { count: 0, error: found.error };
          if (found.hits.length !== 1) { count = found.hits.length; break; }
        }
        const value = count === 1 ? evalParts(spec, { page: doc, row: null }, 'probe', ctx) : null;
        const error = ctx.diagnostics.find((d) => d.level === 'error');
        return error ? { count, error: error.message } : { count, value };
      }
      if (typeof spec !== 'string') return { count: 0, error: 'Expected a locator' };
      if (spec.startsWith('=')) return { count: 1, value: spec.slice(1) };
      const deep = !(opts && opts.light === true);
      const found = L.all(spec, doc, { ctx: ctx.lctx, deep });
      if (found.error) return { count: 0, error: found.error };
      const r = L.evaluate(spec, doc, { baseUrl: ctx.baseUrl, ctx: ctx.lctx, deep });
      const from = r.from ? { from: r.from } : {};
      // A number read across elements with nothing between them (pounds and pence apart): said, as it reads wrong.
      const split = r.split ? { split: true } : {};
      return r.error ? { count: found.hits.length, error: r.error, ...from } : { count: found.hits.length, value: r.value, ...from, ...split };
    } catch (e) {
      if (!(e instanceof ExtractError)) throw e;
      return { count: 0, error: e.message };
    }
  }

  // Does deciding whether the profile applies need the page itself (a /1 when, or a /2 page check)?
  function checksPage(profile) {
    if (!profile) return false;
    if (isV2(profile)) return Array.isArray(profile.expect) && profile.expect.some((c) => c && (c.kind || 'page') === 'page');
    return !!profile.when;
  }

  // The case.x keys a /2 template uses, anywhere in its fields and checks.
  function caseKeys(profile) {
    if (!isV2(profile)) return [];
    const keys = new Set();
    const scan = (v) => {
      if (typeof v === 'string') {
        if (v.startsWith('=')) return;
        for (const name of Lc().variables(v)) if (name.startsWith('case.')) keys.add(name.slice(5));
      } else if (v && typeof v === 'object') Object.values(v).forEach(scan);
    };
    scan(profile.fields);
    scan(profile.expect);
    return [...keys];
  }

  function validateProfile2(profile, warnings) {
    const L = Lc();
    const errors = [];
    if (profile.when != null) errors.push('"when" is for /1 templates: use an expect check with kind "page"');
    if (profile.expect != null) {
      if (!Array.isArray(profile.expect)) errors.push('"expect" must be a list of checks');
      else profile.expect.forEach((c, i) => L.validateCheck(c, `expect[${i}]`, errors, warnings));
    }
    if (!profile.fields || typeof profile.fields !== 'object' || Array.isArray(profile.fields)) errors.push('"fields" must be an object');
    else {
      checkingV3 = isV3(profile);
      try { validateSpec2(profile.fields, 'fields', errors, warnings, false); } finally { checkingV3 = false; }
    }
    return errors;
  }

  function validateChainOnly(expr, path, errors, warnings, row) {
    const ast = Lc().validateExpr(expr, path, errors, warnings, { row });
    if (ast && (ast.terminal || ast.filters.length)) errors.push(`${path}: must be a locator only, without a value call or | filters`);
    return ast;
  }

  // Set while a /3 template is checked: its fields may be read from parts ($parts).
  let checkingV3 = false;
  // Set while a /4 fill template is checked: its items may name a pattern.
  let checkingV4 = false;
  function validateParts(spec, path, errors, warnings, row) {
    const L = Lc();
    const parts = spec.$parts;
    if (!Array.isArray(parts) || parts.length < 2 || parts.length > 4 || parts.some((p) => typeof p !== 'string' || p.startsWith('='))) errors.push(`${path}.$parts: must be a list of 2 to 4 locators`);
    else parts.forEach((p, i) => L.validateExpr(p, `${path}.$parts[${i}]`, errors, warnings, { row }));
    if (spec.$join !== undefined && (typeof spec.$join !== 'string' || spec.$join.length > 5)) errors.push(`${path}.$join: must be the text between the parts, up to 5 characters`);
    if (spec.$filter !== undefined) {
      if (typeof spec.$filter !== 'string') errors.push(`${path}.$filter: must be filters, such as "number"`);
      else L.validateExpr(`page.locator('x') | ${spec.$filter.replace(/^\s*\|/, '')}`, `${path}.$filter`, errors, warnings, { row: false });
    }
    for (const k of Object.keys(spec)) if (!['$parts', '$join', '$filter'].includes(k)) errors.push(`${path}.${k}: a value from parts has only $parts, $join and $filter`);
  }

  function validateSpec2(spec, path, errors, warnings, row) {
    const L = Lc();
    if (isObj(spec) && spec.$parts !== undefined && checkingV3) return validateParts(spec, path, errors, warnings, row);
    if (typeof spec === 'string') {
      L.validateExpr(spec, path, errors, warnings, { row });
      if (!checkingV3 && usesBoolFirst(spec)) errors.push(`${path}: "bool:first" needs a powerloader-profile/3 template`);
    } else if (Array.isArray(spec) && spec.length && spec[0] && typeof spec[0] === 'object' && !Array.isArray(spec[0])) {
      spec.forEach((item, i) => validateSpec2(item, `${path}[${i}]`, errors, warnings, row));
    } else if (Array.isArray(spec)) {
      if (spec.length < 1 || spec.length > 2 || typeof spec[0] !== 'string') errors.push(`${path}: list spec must be [locator] or [locator, itemSpec]`);
      else {
        const ast = L.validateExpr(spec[0], path, errors, warnings, { row });
        if (spec.length === 2 && ast && (ast.terminal || ast.filters.length)) errors.push(`${path}: a list with an item spec finds rows: no value call or | filters on its locator`);
        if (spec.length === 2) validateSpec2(spec[1], `${path}[]`, errors, warnings, true);
      }
    } else if (spec && typeof spec === 'object') {
      for (const [k, v] of Object.entries(spec)) {
        if (k === '$scope') {
          if (typeof v !== 'string') errors.push(`${path}.$scope: must be a locator string`);
          else validateChainOnly(v, `${path}.$scope`, errors, warnings, row);
        } else if (k.startsWith('@')) {
          if (typeof v !== 'string') errors.push(`${path}.${k}: must be a string`);
        } else if (!k.startsWith('$')) validateSpec2(v, `${path}.${k}`, errors, warnings, row);
      }
    } else errors.push(`${path}: expected a string, list or object`);
  }

  // A /2 fill profile's fields are a list: [{ target: "page.getByLabel('Date of birth')", value: "CaseData.dob" }].
  function fillEntries(fields) {
    if (Array.isArray(fields)) return fields.filter((f) => isObj(f)).map((f) => [f.target, f.value]);
    return Object.entries(fields || {});
  }

  // v3: the template is /3, whose items may also say how their value goes in (FILL_RULES) and their page (pages: how
  // many pages the template names, 0 for none).
  function validateFillFields2(fields, path, errors, warnings, row, v3 = false, pages = 0) {
    if (!Array.isArray(fields)) return errors.push(`${path} must be a list of { target, value }`);
    const seen = new Set();
    fields.forEach((f, i) => {
      const at = `${path}[${i}]`;
      if (!isObj(f)) return errors.push(`${at} must be { target, value }`);
      for (const k of Object.keys(f)) {
        if (k === 'target' || k === 'value') continue;
        if (k === 'pattern' && !checkingV4) errors.push(`${at}: "pattern" needs a powerloader-profile/4 template`);
        else if ([...FILL_RULES, 'page'].includes(k) && !v3) errors.push(`${at}: "${k}" needs a powerloader-profile/3 template`);
        else if (![...FILL_RULES, 'page'].includes(k)) errors.push(`${at}: "${k}" isn’t part of a fill field`);
      }
      if (v3) {
        const rules = FILL_RULES.filter((k) => f[k] !== undefined);
        // A list's rows are filled from the case's list (lib/fill.js), each box by its rule as any other.
        if (rules.length > 1) errors.push(`${at}: one of ${rules.join(', ')}, not ${rules.length}`);
        if (f.part !== undefined && !FILL_PARTS.includes(f.part)) errors.push(`${at}.part must be one of ${FILL_PARTS.join(', ')}`);
        if (f.round !== undefined && !ROUNDS.includes(f.round)) errors.push(`${at}.round must be one of ${ROUNDS.join(', ')}`);
        if (f.pattern !== undefined && !PATTERN_NAME.test(String(f.pattern))) errors.push(`${at}.pattern must be the name of one of the template’s patterns`);
        if (f.map !== undefined) {
          const entries = isObj(f.map) ? Object.entries(f.map) : [];
          if (!entries.length || entries.length > 40 || entries.some(([k, v]) => !k.trim() || typeof v !== 'string' || !v.trim() || v.length > 200 || k.length > 200)) errors.push(`${at}.map must be { "case value": "box value" }: 1 to 40 of them, each words`);
        }
        if (f.page !== undefined) {
          if (row) errors.push(`${at}.page: a list’s row is on the page of its list`);
          else if (!pages) errors.push(`${at}.page needs the template’s "pages"`);
          else if (!Number.isInteger(f.page) || f.page < 1 || f.page > pages) errors.push(`${at}.page must be a page of "pages", 1 to ${pages}`);
        }
      }
      if (typeof f.target !== 'string') errors.push(`${at}.target must be a locator`);
      else {
        validateChainOnly(f.target, `${at}.target`, errors, warnings, row);
        if (seen.has(f.target)) errors.push(`${at}.target: the same box twice`);
        seen.add(f.target);
      }
      const alts = Array.isArray(f.value) ? f.value : [f.value];
      if (!alts.length || alts.some((a) => typeof a !== 'string')) errors.push(`${at}.value must be a path expression or a list of them`);
      for (const a of alts) if (typeof a === 'string') validateExpr(a, `${at}.value`, errors);
      return null;
    });
    return null;
  }

  // A form of more than one page at one address (/3): each page named by a locator that finds something only it
  // shows (its step's heading, say), so a test and a fill know which page is open.
  function validatePages(pages, errors, warnings) {
    if (!Array.isArray(pages) || pages.length < 1 || pages.length > 10 || pages.some((p) => typeof p !== 'string')) {
      errors.push('"pages" must be a list of 1 to 10 locators, one that finds what each page of the form shows');
      return 0;
    }
    pages.forEach((p, i) => validateChainOnly(p, `pages[${i}]`, errors, warnings, false));
    return pages.length;
  }

  function validateFillProfile2(profile, warnings) {
    checkingV4 = isV4(profile);
    try { return validateFillProfile2v(profile, warnings); } finally { checkingV4 = false; }
  }
  function validateFillProfile2v(profile, warnings) {
    const errors = [];
    const v3 = isV3(profile);
    let pages = 0;
    if (profile.pages !== undefined) {
      if (!v3) errors.push('"pages" needs a powerloader-profile/3 template');
      else pages = validatePages(profile.pages, errors, warnings);
    }
    if (typeof profile.name !== 'string' || !profile.name.trim()) errors.push('"name" must be a non-empty string');
    const match = profile.match;
    if (!(typeof match === 'string' || (Array.isArray(match) && match.every((m) => typeof m === 'string')))) errors.push('"match" must be a URL pattern or a list of URL patterns');
    if (profile.when != null) errors.push('"when" is for /1 templates: use an expect check with kind "page"');
    if (profile.expect != null) {
      if (!Array.isArray(profile.expect)) errors.push('"expect" must be a list of checks');
      else profile.expect.forEach((c, i) => Lc().validateCheck(c, `expect[${i}]`, errors, warnings));
    }
    if (profile.fields !== undefined) validateFillFields2(profile.fields, 'fields', errors, warnings, false, v3, pages);
    if (profile.lists !== undefined) {
      if (!Array.isArray(profile.lists)) errors.push('"lists" must be a list');
      else profile.lists.forEach((l, i) => {
        if (!isObj(l)) return errors.push(`lists[${i}] must be an object`);
        if (typeof l.source !== 'string') errors.push(`lists[${i}].source must be a path`);
        if (typeof l.rows !== 'string') errors.push(`lists[${i}].rows must be a locator`);
        else validateChainOnly(l.rows, `lists[${i}].rows`, errors, warnings, false);
        if (l.add != null && typeof l.add !== 'string') errors.push(`lists[${i}].add must be a locator`);
        validateFillFields2(l.fields, `lists[${i}].fields`, errors, warnings, true, v3, pages);
        return null;
      });
    }
    if (profile.fields === undefined && profile.lists === undefined) errors.push('a fill profile needs "fields" and/or "lists"');
    return errors;
  }

  // ---------------------------------------------------------------- /3: what only it has

  // How a fill item's value goes into its box, said by the template (/3): which part of the value, a rounding
  // rule, or a translation of the case's values into the box's words; and the page of the form the box is on.
  const FILL_RULES = ['part', 'round', 'map', 'pattern'];
  const PATTERN_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
  const FILL_PARTS = ['first', 'last', 'day', 'month', 'year', 'pounds', 'pence'];
  const ROUNDS = ['down', 'nearest', 'up'];

  /**
   * What a template uses that /2 doesn't have (lib/schemas.js FORMATS[3]), by name: [] when /2 holds it all, so
   * it is written as /2 (lib/drafts.js settleSchema()).
   */
  const linkUsesV3 = (pattern) => typeof pattern === 'string' && /\{(\*|[A-Za-z_][A-Za-z0-9_]*\|)/.test(pattern);
  // A yes/no read by its first word (| bool:first): /3, as a /2 reader would read it as plain bool.
  const usesBoolFirst = (expr) => typeof expr === 'string' && /\|\s*bool\s*:\s*first\s*(\||$)/.test(expr);
  function v3Uses(profile) {
    const out = new Set();
    if (!isObj(profile)) return [];
    const items = (fields) => (Array.isArray(fields) ? fields.filter(isObj) : []);
    if (profile.kind === 'fill') {
      for (const f of [...items(profile.fields), ...(Array.isArray(profile.lists) ? profile.lists.flatMap((l) => items(l && l.fields)) : [])]) {
        for (const k of [...FILL_RULES, 'page']) if (f[k] !== undefined) out.add(k);
      }
      if (profile.pages !== undefined) out.add('pages');
    } else {
      const scan = (v) => {
        if (Array.isArray(v)) v.forEach(scan);
        else if (isObj(v)) {
          if (v.$parts !== undefined) out.add('$parts');
          Object.entries(v).forEach(([k, x]) => { if (!k.startsWith('@')) scan(x); });
        } else if (usesBoolFirst(v)) out.add('bool:first');
      };
      scan(profile.fields);
    }
    if (linkUsesV3(profile.urlPattern)) out.add('urlPattern');
    return [...out];
  }
  // A link's named pattern ({key|re:name}), /4.
  const linkUsesV4 = (pattern) => typeof pattern === 'string' && /\{[A-Za-z_][A-Za-z0-9_]*(?:\|[^{}|]*)*\|\s*re\s*:/.test(pattern);
  /** What a template uses that /3 doesn't have: named patterns. [] when /3 holds it all. */
  function v4Uses(profile) {
    const out = new Set();
    if (!isObj(profile)) return [];
    if (profile.patterns !== undefined) out.add('patterns');
    if (linkUsesV4(profile.urlPattern)) out.add('urlPattern');
    if (profile.kind === 'fill') {
      const items = (fields) => (Array.isArray(fields) ? fields.filter(isObj) : []);
      for (const f of [...items(profile.fields), ...(Array.isArray(profile.lists) ? profile.lists.flatMap((l) => items(l && l.fields)) : [])]) if (f.pattern !== undefined) out.add('pattern');
    }
    return [...out];
  }

  // ---------------------------------------------------------------- public API

  function extract(doc, profile, opts) {
    if (isV2(profile)) return extract2(doc, profile, opts);
    const ctx = { baseUrl: (opts && opts.baseUrl) || null, diagnostics: [] };
    const fields = profile && Object.prototype.hasOwnProperty.call(profile, 'fields') ? profile.fields : profile;
    const data = evalSpec(fields, doc, '', ctx);
    return { data, diagnostics: ctx.diagnostics };
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }

  function matchUrl(patterns, url) {
    if (!url) return false;
    const u = url.split('#')[0];
    const list = Array.isArray(patterns) ? patterns : patterns ? [patterns] : [];
    return list.some((p) => new RegExp('^' + p.split('*').map(escapeRe).join('.*') + '$').test(u));
  }

  // Does the profile apply to this page? (url patterns, then optional `when` selector)
  function profileApplies(profile, url, doc, opts) {
    if (!matchUrl(profile.match, url)) return false;
    if (isV2(profile)) {
      // /2: its page checks (expect, kind page) say whether it applies.
      const pageChecks = (Array.isArray(profile.expect) ? profile.expect : []).filter((c) => c && (c.kind || 'page') === 'page');
      if (!doc || !pageChecks.length) return true;
      try {
        return Lc().runChecks(pageChecks, doc, { vars: varsFor(profile, { ...opts, url }) }).applies;
      } catch (e) {
        return false;
      }
    }
    if (!profile.when || !doc) return true;
    try {
      return resolveOne(doc, parseLocator(profile.when)) != null;
    } catch (e) {
      return false;
    }
  }

  /** Errors in a template, []: none. opts.warnings, a list, collects what is allowed but likely wrong (/2). */
  function validateProfile(profile, opts) {
    const errors = [];
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return ['Profile must be a JSON object'];
    // One with no schema is /1. A version this one doesn't know is refused, never read as another (lib/schemas.js).
    if (profile.schema != null && profile.schema !== 'powerloader-profile/1' && !LOCATOR_SCHEMAS.includes(profile.schema)) {
      return [`The template is in ${String(profile.schema).slice(0, 60)}, which this version of Power Loader can’t read. Update Power Loader.`];
    }
    const warnings = (opts && opts.warnings) || null;
    // A link that writes a value another way ({key|filter}) or leaves a part to the person ({*}) is /3: a version
    // that reads only /2 would open the pattern as it is written.
    if (profile.schema === SCHEMA_2 && linkUsesV3(profile.urlPattern)) return ['urlPattern: {key|filter} and {*} need a powerloader-profile/3 template'];
    if (!isV4(profile) && v4Uses(profile).length) return [`${v4Uses(profile).join(', ')}: named patterns need a powerloader-profile/4 template`];
    if (profile.patterns !== undefined && (!isObj(profile.patterns) || Object.values(profile.patterns).some((d) => !isObj(d) || typeof d.match !== 'string'))) return ['"patterns" must be { name: { match, write } }'];
    if (profile.kind === 'fill') return isV2(profile) ? validateFillProfile2(profile, warnings) : validateFillProfile(profile);
    if (profile.kind === 'map') return validateMapProfile(profile);
    if (profile.kind === 'casetype') return validateCaseType(profile);
    if (profile.kind != null && profile.kind !== 'extract') return ['"kind" must be "extract", "fill", "map" or "casetype"'];
    if (typeof profile.name !== 'string' || !profile.name.trim()) errors.push('"name" must be a non-empty string');
    const match = profile.match;
    if (!(typeof match === 'string' || (Array.isArray(match) && match.every((m) => typeof m === 'string')))) {
      errors.push('"match" must be a URL pattern or a list of URL patterns');
    }
    if (profile.when != null && typeof profile.when !== 'string') errors.push('"when" must be a selector string');
    if (profile.autoClip != null && typeof profile.autoClip !== 'boolean') errors.push('"autoClip" must be true or false');
    // A profile only a fetch step reads (an inbox's links, a fetched message's row): never offered for a tab.
    if (profile.fetchOnly != null && typeof profile.fetchOnly !== 'boolean') errors.push('"fetchOnly" must be true or false');
    // What the profile reads: a page (the default) or a JSON response as a synthetic document (lib/json-dom.js).
    if (profile.format != null && profile.format !== 'html' && profile.format !== 'json') errors.push('"format" must be "html" or "json"');
    if (profile.reveal != null) validateReveal(profile.reveal, errors);
    if (isV2(profile)) return errors.concat(validateProfile2(profile, warnings));
    if (!profile.fields || typeof profile.fields !== 'object' || Array.isArray(profile.fields)) {
      errors.push('"fields" must be an object');
    } else {
      validateSpec(profile.fields, 'fields', errors);
    }
    return errors;
  }

  /**
   * Reveal rules: how to bring a closed part of the page into view, by class names only (lib/gather.js
   * reveal()). Each rule is { selector, addClass?: [name], removeClass?: [name], open?: true, unhide?: true }
   * and nothing else: no clicks, scripts, styles or other attributes. At most 20 a page, plain CSS selectors
   * (no label() or @attribute), class names as plain tokens.
   */
  const REVEAL_KEYS = ['selector', 'addClass', 'removeClass', 'open', 'unhide'];
  const CLASS_TOKEN = /^-?[A-Za-z_][A-Za-z0-9_-]{0,99}$/;
  function validateReveal(rules, errors) {
    if (!Array.isArray(rules)) { errors.push('"reveal" must be a list of rules'); return; }
    if (rules.length > 20) errors.push('"reveal" can have at most 20 rules');
    rules.slice(0, 20).forEach((r, i) => {
      const at = `reveal[${i}]`;
      if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(`${at}: must be an object`); return; }
      for (const k of Object.keys(r)) if (!REVEAL_KEYS.includes(k)) errors.push(`${at}: "${k}" isn’t allowed: a rule can only add or remove class names, open a <details> or remove hidden`);
      const sel = typeof r.selector === 'string' ? r.selector.trim() : '';
      if (!sel || sel.length > 300) errors.push(`${at}: "selector" must be a CSS selector of up to 300 characters`);
      else {
        const p = parseLocator(sel);
        if (p.label != null || p.attr || /[|{}]/.test(sel)) errors.push(`${at}: "selector" must be plain CSS, without label(), @attributes or filters`);
      }
      for (const k of ['addClass', 'removeClass']) {
        if (r[k] == null) continue;
        if (!Array.isArray(r[k]) || r[k].length > 10 || !r[k].every((c) => typeof c === 'string' && CLASS_TOKEN.test(c))) errors.push(`${at}: "${k}" must be a list of up to 10 plain class names`);
      }
      for (const k of ['open', 'unhide']) if (r[k] != null && r[k] !== true) errors.push(`${at}: "${k}" can only be true`);
      if (!(r.addClass?.length || r.removeClass?.length || r.open || r.unhide)) errors.push(`${at}: the rule changes nothing`);
    });
  }

  function validateExpr(expr, path, errors) {
    if (expr.startsWith('=')) return;
    const [, ...filters] = splitPipes(expr);
    for (const f of filters) {
      const { name, arg } = parseFilter(f);
      if (!['default', 'join', 'first'].includes(name) && !Object.prototype.hasOwnProperty.call(FILTERS, name)) {
        errors.push(`${path}: unknown filter "${name}"`);
      }
      if ((name === 'regex' || name === 'drop') && arg != null) {
        try {
          new RegExp(arg);
        } catch (e) {
          errors.push(`${path}: invalid regex "${arg}"`);
        }
      }
    }
  }

  function validateSpec(spec, path, errors) {
    if (typeof spec === 'string') validateExpr(spec, path, errors);
    else if (Array.isArray(spec) && spec.length && spec[0] && typeof spec[0] === 'object' && !Array.isArray(spec[0])) {
      spec.forEach((item, i) => validateSpec(item, `${path}[${i}]`, errors));
    } else if (Array.isArray(spec)) {
      if (spec.length < 1 || spec.length > 2 || typeof spec[0] !== 'string') {
        errors.push(`${path}: list spec must be [selector] or [selector, itemSpec]`);
      } else if (spec.length === 2) validateSpec(spec[1], `${path}[]`, errors);
    } else if (spec && typeof spec === 'object') {
      for (const [k, v] of Object.entries(spec)) {
        if (k === '$scope') {
          if (typeof v !== 'string') errors.push(`${path}.$scope: must be a selector string`);
        } else if (k.startsWith('@')) {
          if (typeof v !== 'string') errors.push(`${path}.${k}: must be a string`);
        } else if (!k.startsWith('$')) validateSpec(v, `${path}.${k}`, errors);
      }
    } else errors.push(`${path}: expected a string, list or object`);
  }

  // The elements a locator finds (CSS, label(…), or both), for drawing next to them; inline text finds none.
  function locate(doc, selector, opts) {
    if (isV2(opts && (opts.schema || opts.profile))) {
      try {
        const L = Lc();
        return L.all(selector, doc, { deep: !!(opts && opts.deep) }).hits.map((h) => (h instanceof L.TextHit ? h.el : h)).filter((n) => n && n.nodeType === 1);
      } catch (e) {
        return [];
      }
    }
    try {
      return resolveAll(doc, parseLocator(selector)).filter((n) => n && typeof n === 'object' && n.nodeType === 1);
    } catch (e) {
      return [];
    }
  }

  // The part of a field's expression that finds its element: what comes before its first filter.
  const locatorOf = (expr, opts) => (isV2(opts && (opts.schema || opts.profile)) && root.PowerLoaderLocators ? root.PowerLoaderLocators.locatorPart(String(expr)) : String(splitPipes(String(expr))[0] || '').trim());

  root.PowerLoaderExtract = {
    locate,
    locatorOf,
    extract,
    probe,
    validateFillProfile,
    matchUrl,
    profileApplies,
    validateProfile,
    validateReveal: (rules) => { const errors = []; validateReveal(rules, errors); return errors; },
    resolveFill,
    caseRecords,
    resolveMap,
    resolvePath,
    fillValue,
    getText,
    cleanText,
    parseLocator,
    splitPipes,
    parseDate,
    FILTER_NAMES: Object.keys(FILTERS),
    SCHEMA_2,
    SCHEMA_3,
    SCHEMA_4,
    isV2,
    isV3,
    v3Uses,
    v4Uses,
    FILL_PARTS,
    ROUNDS,
    checksPage,
    caseKeys,
    fillEntries,
    // For lib/locators.js (the powerloader-profile/2 language), which reads values by the same rules.
    _internal: { ExtractError, elementValue, attrValue, applyFilter, parseFilter, normLabel, boundedText, labelValue, nonWs, LABEL_SKIP, followingText },
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
