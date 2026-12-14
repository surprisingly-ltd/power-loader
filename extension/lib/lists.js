// Lists in one case (docs/plans/lists.md): fields marked `each: "<item>"` (householdMember) hold rows, one for each
// item (each person in the household). Each round of a loop that reads them adds a row instead of replacing the last;
// a page clipped for each item adds that item's row; the caseworker adds, changes and removes rows on the Case tab.
// Pure functions, no browser APIs.
//
// Case:  lists?: { [item]: { rows: [Row], open: rowId | null, seq } }
// Row:   { id, values: { key: value }, from: { key: clipId | 'typed' }, src?: [clip source], clash?: { key: { value, clip } },
//         page?: { key: the page's value a typed one replaced } }
// open: the row a clip goes on adding to (another page of the same person), until the case goes back for the next
// item (journey.js goBack() closes it) or a clip would replace a value another page gave (the next item's page).
// src: the pages (profile|address) clipped into the row, in any round: the same page clipped again goes back into its
// row. clash: a page's value that differs from one the caseworker typed: theirs is kept, and the two are a conflict.
// Case:  listsBefore?: { [item]: rows }, the rows each list had before a wait (lib/bookmarks.js): what is worked out
// from a list waits until it has as many again.
import { norm, validateValue } from './fields.js';

/** The most rows a list holds: one a round, the first and the most rounds a step can go back (journey.js MAX_ROUNDS). */
export const MAX_ROWS = 11;
/** An item's id: as a value's (camelCase, letters and digits). */
export const ITEM = /^[A-Za-z][A-Za-z0-9]{0,39}$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Is the field a list's column (`each`)? */
export const isList = (def) => isObj(def) && typeof def.each === 'string' && ITEM.test(def.each);
/** The item a field is a column of, or null. */
export const itemOf = (lib, key) => (lib?.fields && Object.hasOwn(lib.fields, key) && isList(lib.fields[key]) ? lib.fields[key].each : null);
/** The lists of a set of fields: { item: [keys] }, keys in the fields' order. */
export function listsOf(fields) {
  const out = {};
  for (const [k, d] of Object.entries(fields || {})) if (isList(d)) (out[d.each] ||= []).push(k);
  return out;
}

/** An item's id as words: householdMember → "household member". */
export const itemWords = (item) => String(item || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
/** "household members": more than one. */
export const itemPlural = (item) => { const w = itemWords(item); return /(s|x|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`; };

/** The case's rows of an item, in order. */
export const rowsOf = (c, item) => (Array.isArray(c?.lists?.[item]?.rows) ? c.lists[item].rows : []);

/**
 * A list field's state (case.js fieldState()): status 'list' when a row has a value, else 'missing'; rows: each
 * row's value, { rowId, value, valid, normalised?, error? } (value null when the row hasn't one); valid when every
 * value a row has is.
 */
export function listState(c, lib, key) {
  const def = lib.fields[key];
  const rows = rowsOf(c, def.each).map((r) => {
    const v = r.values?.[key];
    if (v == null || String(v).trim() === '') return { rowId: r.id, value: null, valid: true };
    const check = validateValue(def, v);
    const clash = isObj(r.clash?.[key]) ? { clash: r.clash[key].value } : {};
    return { rowId: r.id, value: v, valid: check.ok, from: r.from?.[key] || null, ...clash, ...(check.ok ? { normalised: check.value } : { error: check.error }) };
  });
  const has = rows.filter((r) => r.value != null);
  return { status: has.length ? 'list' : 'missing', list: def.each, rows, cands: [], valid: has.every((r) => r.valid), ...(rows.some((r) => r.clash != null) ? { conflict: true } : {}) };
}

/**
 * The lists that have fewer rows than before a wait (c.listsBefore, set on Resume): { item: rows before }. What is
 * worked out from them waits until they have as many again (case.js stateOf()).
 */
export function listsShort(c) {
  const out = {};
  for (const [item, n] of Object.entries(isObj(c?.listsBefore) ? c.listsBefore : {})) if (Number(n) > rowsOf(c, item).length) out[item] = Number(n);
  return out;
}

/** A value in words that can tell one item from another (a name, an address): not an amount, date, yes/no or choice. */
export const naming = (def) => !!def && !def.options && !['money', 'number', 'date', 'boolean', 'choice'].includes(def.type || 'text');

/**
 * Two clips of one page that show different items (another person at an address that shows everyone): a value
 * that names them differs (lib/lists.js naming()). The later is a clip of its own, never a replacement.
 */
export function otherItem(lib, a, b) {
  return Object.keys(b?.values || {}).some((k) => {
    const d = lib.fields?.[k];
    if (!isList(d) || !naming(d)) return false;
    const x = a?.values?.[k];
    const y = b.values[k];
    return x != null && y != null && String(x).trim() !== '' && String(y).trim() !== '' && norm(d, x) !== norm(d, y);
  });
}

/** "Fewer now" is offered with rows, and not straight after a clip replaced another (the rows may be one short). */
export const fewerOffered = (n, summary) => n > 0 && !(summary?.replaced && summary.rows?.length);

/** A row in words: "household member 2 (Gemma Jackson)", by its first value that is words. */
export function rowWords(c, lib, item, rowId) {
  const rows = rowsOf(c, item);
  const i = rows.findIndex((r) => r.id === rowId);
  if (i < 0) return itemWords(item);
  const keys = Object.keys(lib.fields || {}).filter((k) => itemOf(lib, k) === item);
  const named = keys.find((k) => ['text', undefined].includes(lib.fields[k].type) && rows[i].values[k] != null);
  return `${itemWords(item)} ${i + 1}${named ? ` (${rows[i].values[named]})` : ''}`;
}

const listFor = (c, item) => {
  c.lists = isObj(c.lists) ? c.lists : {};
  if (!isObj(c.lists[item]) || !Array.isArray(c.lists[item].rows)) c.lists[item] = { rows: [], open: null, seq: 0 };
  return c.lists[item];
};
const newRow = (L) => { L.seq = (Number.isInteger(L.seq) ? L.seq : L.rows.length) + 1; const row = { id: `row-${L.seq}`, values: {}, from: {} }; L.rows.push(row); return row; };
const full = (item) => new Error(`A list holds at most ${MAX_ROWS} ${itemPlural(item)}`);

/** Add a row of an item, typed by the caseworker: values { key: value }. Returns the row. */
export function addRow(c, lib, item, values = {}) {
  const L = listFor(c, item);
  if (L.rows.length >= MAX_ROWS) throw full(item);
  const row = newRow(L);
  for (const [k, v] of Object.entries(values)) if (itemOf(lib, k) === item && v != null && String(v).trim() !== '') { row.values[k] = String(v).trim(); row.from[k] = 'typed'; }
  return row;
}

/** Change one value of a row, typed by the caseworker; empty clears it. */
export function setRowValue(c, lib, item, rowId, key, value) {
  if (itemOf(lib, key) !== item) throw new Error(`${key} isn’t one of the ${itemWords(item)}’s values`);
  const row = rowsOf(c, item).find((r) => r.id === rowId);
  if (!row) throw new Error('That row is no longer in the case');
  // A page's value typed over: kept as the page's (page), so the page is known again when clipped again.
  if (row.from[key] && row.from[key] !== 'typed' && row.values[key] != null) row.page = { ...(row.page || {}), [key]: row.values[key] };
  if (value == null || String(value).trim() === '') { delete row.values[key]; delete row.from[key]; } else { row.values[key] = String(value).trim(); row.from[key] = 'typed'; }
  // Typed: the caseworker has decided, over any page's value.
  if (row.clash) { delete row.clash[key]; if (!Object.keys(row.clash).length) delete row.clash; }
}

/** A conflict in a row decided for the page's value: it replaces the one typed. */
export function usePageValue(c, item, rowId, key) {
  const row = rowsOf(c, item).find((r) => r.id === rowId);
  const x = row?.clash?.[key];
  if (!x) return;
  row.values[key] = x.value;
  row.from[key] = x.clip;
  delete row.clash[key];
  if (!Object.keys(row.clash).length) delete row.clash;
}

/**
 * A clip's values moved to another row (it went into the wrong person's): to rowId, or 'new' for a row of its own.
 * Only the values this clip gave move; a value the other row has already is a reason to refuse. Returns the row.
 */
export function moveClipRow(c, lib, item, clipId, source, to) {
  const L = listFor(c, item);
  const from = L.rows.find((r) => Object.values(r.from || {}).includes(clipId));
  if (!from) throw new Error('That page’s values aren’t in a row');
  const keys = Object.keys(from.from).filter((k) => from.from[k] === clipId);
  let row = to === 'new' ? null : L.rows.find((r) => r.id === to);
  if (to !== 'new' && !row) throw new Error('That row is no longer in the case');
  if (row === from) return row;
  const taken = row ? keys.filter((k) => row.values[k] != null) : [];
  if (taken.length) throw new Error(`${rowWords(c, lib, item, row.id).replace(/^./, (ch) => ch.toUpperCase())} has a ${taken.map((k) => lib.fields[k]?.label || k).join(' and ')} already`);
  if (!row) {
    if (L.rows.length >= MAX_ROWS) throw full(item);
    row = newRow(L);
  }
  for (const k of keys) { row.values[k] = from.values[k]; row.from[k] = clipId; delete from.values[k]; delete from.from[k]; }
  if (source) { from.src = (from.src || []).filter((x) => x !== source); row.src = [...new Set([...(row.src || []), source])]; }
  if (!Object.keys(from.values).length) L.rows = L.rows.filter((r) => r !== from);
  L.open = row.id;
  return row;
}

/**
 * A value of a list typed for a step (the caseworker doing it manually): into the open row when it hasn't this value
 * yet (this round's item), else a new row, which is open then. Throws once the list is full.
 */
export function typeIntoRow(c, lib, key, value) {
  const item = itemOf(lib, key);
  if (!item) throw new Error(`${key} isn’t a list’s value`);
  const L = listFor(c, item);
  let row = L.rows.find((r) => r.id === L.open && r.values[key] == null);
  if (!row) {
    if (L.rows.length >= MAX_ROWS) throw full(item);
    row = newRow(L);
  }
  row.values[key] = String(value).trim();
  row.from[key] = 'typed';
  L.open = row.id;
  return row;
}

/** Remove a row. */
export function removeRow(c, item, rowId) {
  const L = c?.lists?.[item];
  if (!L) return;
  L.rows = L.rows.filter((r) => r.id !== rowId);
  if (L.open === rowId) L.open = null;
}

/**
 * A clip's values of list fields into the rows (case.js addClip()):
 * - the row that page was clipped into before, in any round (src), or that this clip gave values to;
 * - else the open row, when the clip replaces no value another page gave it (another page of the same item's);
 * - else a new row, unless a row has the same values already (the same item clipped from another page): then none.
 * A value the caseworker typed is never replaced: a page's that differs is kept beside it, a conflict (clash).
 * Returns { full: [item], same: [{ item, rowId }], placed: [{ item, rowId }], clash: [key] }.
 */
export function clipIntoRows(c, lib, clip) {
  const byItem = {};
  for (const k of Object.keys(clip.values || {})) { const item = itemOf(lib, k); if (item) (byItem[item] ||= []).push(k); }
  const out = { full: [], same: [], placed: [], clash: [] };
  for (const [item, keys] of Object.entries(byItem)) {
    const L = listFor(c, item);
    const given = keys.filter((k) => clip.values[k] != null && String(clip.values[k]).trim() !== '');
    const n = (k, v) => norm(lib.fields[k], v);
    // A row's value, or the page's it last had there (page: kept when the caseworker typed over it, a spelling put
    // right), is the clip's.
    const same = (r, k) => [r.values[k], r.page?.[k]].some((v) => v != null && n(k, v) === n(k, clip.values[k]));
    // The same person: the words that name them agree (a name), or, with none to compare, every value both have.
    const agrees = (r) => { const ids = given.filter((k) => naming(lib.fields[k]) && r.values[k] != null); return (ids.length ? ids : given.filter((k) => r.values[k] != null)).every((k) => same(r, k)); };
    // This round's clip of the page (its id), or a page clipped into a row in an earlier round, when it still shows
    // that row's item: one address for everyone (an app whose address never changes) shows the next one there.
    // Never a row whose name differs, even the open one: another person at the same address is a row of their own.
    let row = L.rows.find((r) => Object.values(r.from || {}).includes(clip.id) && agrees(r))
      || L.rows.find((r) => clip.source && (r.src || []).includes(clip.source) && agrees(r));
    if (!row) {
      const open = L.rows.find((r) => r.id === L.open);
      if (open && keys.every((k) => open.values[k] == null || open.from[k] === clip.id) && agrees(open)) row = open;
    }
    if (!row) {
      // A twin has every value the clip gives, one of them words that name it: never an amount, date or yes/no alone.
      const twin = given.some((k) => naming(lib.fields[k])) ? L.rows.find((r) => given.every((k) => same(r, k))) : null;
      if (twin) { out.same.push({ item, rowId: twin.id }); continue; }
      if (L.rows.length >= MAX_ROWS) { out.full.push(item); continue; }
      row = newRow(L);
    }
    // What this clip gave before and doesn't now goes.
    for (const [k, from] of Object.entries(row.from)) if (from === clip.id && !keys.includes(k)) { delete row.values[k]; delete row.from[k]; }
    for (const k of keys) {
      if (row.from[k] === 'typed' && row.values[k] != null) {
        const differs = norm(lib.fields[k], row.values[k]) !== norm(lib.fields[k], clip.values[k]);
        if (differs) { row.clash = { ...(row.clash || {}), [k]: { value: clip.values[k], clip: clip.id } }; out.clash.push(k); } else if (row.clash) delete row.clash[k];
        continue;
      }
      row.values[k] = clip.values[k];
      row.from[k] = clip.id;
    }
    // What the page said, kept beside a value typed over it, to know the page again (a name put right).
    for (const k of given) if (row.from[k] === 'typed') row.page = { ...(row.page || {}), [k]: clip.values[k] }; else if (row.page) delete row.page[k];
    if (row.page && !Object.keys(row.page).length) delete row.page;
    if (row.clash && !Object.keys(row.clash).length) delete row.clash;
    if (clip.source) row.src = [...new Set([...(row.src || []), clip.source])];
    L.open = row.id;
    out.placed.push({ item, rowId: row.id });
  }
  return out;
}

/** A clip removed: the values it gave rows go, and a row left with none goes too. */
export function dropClipFromRows(c, clipId) {
  for (const L of Object.values(isObj(c?.lists) ? c.lists : {})) {
    if (!Array.isArray(L?.rows)) continue;
    const emptied = new Set();
    for (const r of L.rows) {
      for (const [k, from] of Object.entries(r.from || {})) if (from === clipId) { delete r.values[k]; delete r.from[k]; if (r.page) delete r.page[k]; emptied.add(r.id); }
      for (const [k, x] of Object.entries(r.clash || {})) if (x?.clip === clipId) delete r.clash[k];
      if (r.clash && !Object.keys(r.clash).length) delete r.clash;
    }
    L.rows = L.rows.filter((r) => !emptied.has(r.id) || Object.keys(r.values || {}).length);
    if (!L.rows.some((r) => r.id === L.open)) L.open = null;
  }
}

/** The next clip or typed value of these items starts a new row (journey.js goBack(): the next item's round). */
export function closeRows(c, items) {
  for (const item of items) if (c?.lists?.[item]) c.lists[item].open = null;
}

/**
 * A text template's lines with list fields in them, one line for each row (an email's body, journey.js emailFor()):
 * "- {memberName}: £{memberIncome}" is written once for each household member. vars: { key: value | [value per row] }.
 * Returns { text, missing: [key] }: a row without a value its line needs is missing, as a value is.
 */
export function eachLine(tpl, vars, fill) {
  const missing = [];
  const lines = String(tpl || '').split('\n').flatMap((line) => {
    const names = [...line.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).filter((k) => Array.isArray(vars[k]));
    if (!names.length) { const f = fill(line, vars); missing.push(...f.missing); return [f.text]; }
    const n = Math.max(...names.map((k) => vars[k].length));
    if (!n) { missing.push(...names); return [line]; }
    return Array.from({ length: n }, (_, i) => {
      const f = fill(line, { ...vars, ...Object.fromEntries(names.map((k) => [k, vars[k][i] ?? null])) });
      missing.push(...f.missing);
      return f.text;
    });
  });
  return { text: lines.join('\n'), missing: [...new Set(missing)] };
}
