// Making a template from an example: a finished letter (.docx) or workbook (.xlsx) with a real case's values in it.
// Its text is read here; the values in it found (the open case's own, by their text; and what the library's patterns,
// the on-device privacy model or the ✦ AI say is a name, an address, a date…); and, once the builder has chosen a
// field for each, the example written again with {field} where each was. Pure: the sidebar (sidebar/template-scan.js)
// runs the model and the AI, and shows what is found.
import { zipFiles } from './zip.js';
import { asDocument, escapeXml, packageKind, readZip, unescape, xmlSafe } from './ooxml.js';
import { applyEdits, isTextPart, textGroups } from './docx.js';
import { textCells } from './xlsx.js';
import { dateVariants, display } from './fields.js';
import { fieldState, settled } from './case.js';
import { detect } from './privacy-detect.js';
import { escapeRe, sameValue } from './pii.js';
import { guessType } from './flows.js';

const dec = new TextDecoder();
const enc = new TextEncoder();

// ------------------------------------------------------------------ the example's text

const PART_NAMES = { document: 'Paragraph', header: 'Header', footer: 'Footer', footnotes: 'Footnote', endnotes: 'Endnote' };

// Each sheet's name, by its part: xl/worksheets/sheet1.xml → Sheet1, from the workbook and its relationships.
function sheetNames(files) {
  const text = (n) => dec.decode(files.find((f) => f.name === n)?.data || new Uint8Array());
  const targets = Object.fromEntries([...text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]*)"/.exec(m[0])?.[1], /\bTarget="([^"]*)"/.exec(m[0])?.[1]]));
  const out = {};
  for (const m of text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[0])?.[1];
    const target = targets[/\br:id="([^"]*)"/.exec(m[0])?.[1]];
    if (name && target) out[`xl/${target.replace(/^\/?xl\//, '').replace(/^\//, '')}`] = unescape(name);
  }
  return out;
}

/**
 * An example's text, in order: { kind, files, segments: [{ id, part, where, text }] }. A Word document gives a
 * segment for each paragraph (its runs joined), a workbook one for each cell holding words. Throws, in plain words,
 * on a file that isn't one.
 */
export async function exampleText(bytes) {
  const files = await readZip(bytes);
  const kind = packageKind(files);
  const segments = [];
  if (kind === 'docx') {
    for (const f of files.filter((x) => isTextPart(x.name))) {
      const base = /^word\/([a-z]+)/.exec(f.name)[1];
      let n = 0;
      textGroups(dec.decode(f.data)).forEach((g, i) => {
        if (!g.text.trim()) return;
        n += 1;
        segments.push({ id: `${f.name}#${i}`, part: f.name, index: i, where: base === 'document' ? `Paragraph ${n}` : PART_NAMES[base] || base, text: g.text });
      });
    }
  } else {
    const names = sheetNames(files);
    for (const c of textCells(files)) segments.push({ id: `${c.part}!${c.ref}`, part: c.part, ref: c.ref, where: `${names[c.part] || c.part.replace(/^.*\//, '').replace(/\.xml$/, '')}!${c.ref}`, text: c.text });
  }
  return { kind, files, segments };
}

// ------------------------------------------------------------------ the case's values, as a letter writes them

const MONEY = /^-?\d+(\.\d+)?$/;
const lines = (v) => String(v).split(/\n|,\s*/).map((x) => x.trim()).filter(Boolean);

/** The ways a value is written in a letter: dates, amounts and identifiers several ways; an address on its lines. */
export function valueVariants(def, value) {
  const v = String(value ?? '').trim();
  if (!v) return [];
  const out = [v, display(def, v)];
  const type = def?.type;
  if (type === 'date') out.push(...dateVariants(v));
  if (type === 'money' && MONEY.test(v)) {
    const n = Number(v);
    const fixed = n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    out.push(`£${fixed}`, fixed, n.toFixed(2), `£${n.toFixed(2)}`);
    if (Number.isInteger(n)) out.push(`£${n.toLocaleString('en-GB')}`, `£${n}`);
  }
  if (['nino', 'postcode', 'phone'].includes(type) || /^[A-Z0-9 -]+$/i.test(v)) out.push(v.replace(/\s+/g, ''));
  if (type === 'nino' && v.replace(/\s+/g, '').length === 9) { const n = v.replace(/\s+/g, '').toUpperCase(); out.push(`${n.slice(0, 2)} ${n.slice(2, 4)} ${n.slice(4, 6)} ${n.slice(6, 8)} ${n.slice(8)}`); }
  return [...new Set(out.filter((x) => x && x.length > 1))];
}

const NAME_PARTS = { title: /^(title|salutation|honorific)$/i, first: /^(first_?name|forename|given_?name)s?$/i, last: /^(last_?name|surname|family_?name)$/i };
const partKey = (fields, which) => Object.keys(fields).find((k) => NAME_PARTS[which].test(k) || NAME_PARTS[which].test(String(fields[k]?.label || '').replace(/\s+/g, '_')));

/**
 * The open case's values, as an example letter may write them: [{ replace, label, texts: [string], lines?: [string],
 * sources: [{ name, url, capturedAt }] }], replace being the placeholder to put in, {key} or, for a full name,
 * {firstName} {lastName}. Each settled value of the case's flow, and its reference; where each came from.
 */
export function caseValues(c, lib) {
  if (!c || !lib) return [];
  const out = [];
  const clips = Object.fromEntries((c.clips || []).map((cl) => [cl.id, cl]));
  const values = {};
  const sourceOf = (st) => {
    const ids = [...new Set((st.cands || []).filter((x) => st.normalised == null || x.n === st.normalised || x.value === st.value).flatMap((x) => x.sources || []))];
    const found = ids.map((id) => clips[id]).filter(Boolean).map((cl) => ({ name: cl.name || cl.title || 'a page', url: cl.url || '', capturedAt: cl.capturedAt || '' }));
    if (found.length) return found;
    return [{ name: st.status === 'manual' ? 'typed in' : st.status === 'worked' ? 'worked out' : 'the case' }];
  };
  if (c.ref) out.push({ replace: '{ref}', label: 'Case reference', texts: valueVariants({}, c.ref), sources: [{ name: 'the case reference' }] });
  for (const [k, def] of Object.entries(lib.fields || {})) {
    let st;
    try { st = fieldState(c, lib, k); } catch { continue; }
    if (st.list || !settled(st.status) || st.valid === false || st.value == null || st.value === '') continue;
    values[k] = String(st.normalised ?? st.value);
    const texts = valueVariants(def, values[k]);
    const ls = def.type === 'longtext' || /address/i.test(`${k} ${def.label}`) ? lines(st.value) : [];
    out.push({ replace: `{${k}}`, key: k, label: def.label || k, texts, ...(ls.length > 1 ? { lines: ls } : {}), sources: sourceOf(st) });
  }
  // A person's name as a letter writes it: Anna Kowalska, Ms Kowalska, Ms Anna Kowalska.
  const [t, f, l] = ['title', 'first', 'last'].map((w) => partKey(lib.fields || {}, w));
  const name = (keys) => keys.every((k) => k && values[k]) && out.push({
    replace: keys.map((k) => `{${k}}`).join(' '), label: keys.map((k) => lib.fields[k].label || k).join(' + '), texts: [keys.map((k) => values[k]).join(' ')],
    sources: out.find((x) => x.key === keys[keys.length - 1])?.sources || [],
  });
  name([t, f, l]);
  name([f, l]);
  name([t, l]);
  return out;
}

// ------------------------------------------------------------------ finding them in the example

// A value found in a text, as a whole word: not the 12 in 123, nor Ann in Anna. Spaces match any run of them.
const wordRe = (text) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(text.trim()).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
const same = (a, b) => sameValue(a).replace(/[,.;:]+$/, '') === sameValue(b).replace(/[,.;:]+$/, '');

// What a finding of the patterns or the model probably is: a field of this flow, by its type, key or label.
function suggestFor(category, fields) {
  const byType = (type) => Object.keys(fields).filter((k) => fields[k]?.type === type);
  const byWord = (re) => Object.keys(fields).filter((k) => re.test(`${k} ${fields[k]?.label || ''}`));
  const one = (keys) => (keys.length === 1 ? `{${keys[0]}}` : null);
  switch (category) {
    case 'postcode': return one(byType('postcode')) || one(byWord(/postcode/i));
    case 'nino': return one(byType('nino')) || one(byWord(/nino|national insurance/i));
    case 'email': return one(byType('email'));
    case 'phone': return one(byType('phone'));
    case 'date_of_birth': return one(byWord(/dob|birth/i));
    case 'date': return one(byType('date'));
    case 'address': return one(byWord(/address/i));
    default: return null;
  }
}
// A new field for a finding no field fits: its label and type.
const NEW_FIELD = { postcode: ['Postcode', 'postcode'], nino: ['National Insurance number', 'nino'], email: ['Email', 'email'], phone: ['Phone', 'phone'], date_of_birth: ['Date of birth', 'date'], date: ['Date', 'date'], address: ['Address', 'longtext'], person_name: ['Name', 'text'], first_name: ['First name', 'text'], last_name: ['Last name', 'text'], reference: ['Reference', 'text'], client_id: ['Client ID', 'text'] };
const AS_WORDS = { postcode: 'a postcode', nino: 'a National Insurance number', email: 'an email address', phone: 'a phone number', date_of_birth: 'a date of birth', date: 'a date', address: 'an address', person_name: 'a name', first_name: 'a name', last_name: 'a name', reference: 'a reference', client_id: 'an identifier' };

/**
 * The values found in an example, a row for each text: [{ id, text, occurrences: [{ segId, start, end, span? }],
 * from: 'case' | 'ai' | 'pattern' | 'model', why, sources?, category?, replace (the placeholder chosen to start
 * with, '' for none), suggestNew?: { label, type }, personal }]. span: the paragraphs or cells a value on several
 * lines takes, from segId on. The case's values first, longest first, then the AI's, then the patterns' and the
 * model's; a place found once is found only once.
 * known: caseValues(); patterns, modelSpans ({ segId: spans }): for detect(); ai: [{ text, replace, label?, type?, why? }].
 */
export function findValues(segments, { known = [], patterns, modelSpans = {}, ai = [], fields = {} } = {}) {
  const taken = new Map(segments.map((s) => [s.id, []]));
  const free = (segId, start, end) => !(taken.get(segId) || []).some(([a, b]) => start < b && end > a);
  const take = (segId, start, end) => taken.get(segId)?.push([start, end]);
  const rows = new Map();
  const row = (text, init) => {
    const key = sameValue(text);
    if (!rows.has(key)) rows.set(key, { id: `v${rows.size + 1}`, text: text.trim(), occurrences: [], ...init });
    return rows.get(key);
  };
  const findIn = (text, onFound) => {
    for (const s of segments) for (const m of s.text.matchAll(wordRe(text))) {
      if (free(s.id, m.index, m.index + m[0].length)) { take(s.id, m.index, m.index + m[0].length); onFound({ segId: s.id, start: m.index, end: m.index + m[0].length }, m[0]); }
    }
  };

  // The case's values on several lines (an address), as consecutive paragraphs or cells.
  for (const v of known.filter((x) => x.lines)) {
    for (let i = 0; i + v.lines.length <= segments.length; i++) {
      const run = segments.slice(i, i + v.lines.length);
      if (!run.every((s, j) => same(s.text, v.lines[j]) && free(s.id, 0, s.text.length))) continue;
      run.forEach((s) => take(s.id, 0, s.text.length));
      row(v.lines.join('\n'), { from: 'case', why: `${v.label}, from ${v.sources[0]?.name || 'the case'}`, sources: v.sources, replace: v.replace, personal: true })
        .occurrences.push({ segId: run[0].id, start: 0, end: run[0].text.length, span: v.lines.length });
    }
  }
  // The case's values in a line, longest first, so a full name is found before its parts.
  const texts = known.flatMap((v) => v.texts.map((t) => ({ v, t }))).sort((a, b) => b.t.length - a.t.length);
  for (const { v, t } of texts) {
    findIn(t, (occ, seen) => row(seen, { from: 'case', why: `${v.label}, from ${v.sources[0]?.name || 'the case'}`, sources: v.sources, replace: v.replace, personal: true }).occurrences.push(occ));
  }
  // The AI's: each text it quotes, where it is.
  for (const a of ai) {
    if (!a?.text || typeof a.text !== 'string') continue;
    const replace = a.replace || '';
    findIn(a.text, (occ, seen) => row(seen, { from: 'ai', why: a.why || 'The ✦ AI says this is a value', replace, ...(a.label ? { suggestNew: { label: a.label, type: a.type || guessType(a.label) } } : {}), personal: false }).occurrences.push(occ));
  }
  // The patterns' and the model's: what looks like a name, an address, a date…
  for (const s of segments) {
    for (const f of detect(s.text, { patterns, modelSpans: modelSpans[s.id] || [] })) {
      if (!free(s.id, f.start, f.end)) continue;
      take(s.id, f.start, f.end);
      const [label, type] = NEW_FIELD[f.category] || ['Value', 'text'];
      const replace = suggestFor(f.category, fields) || '';
      row(s.text.slice(f.start, f.end), { from: f.by === 'model' ? 'model' : 'pattern', category: f.category, why: `Looks like ${AS_WORDS[f.category] || 'a personal detail'}`, replace, suggestNew: { label, type }, personal: true })
        .occurrences.push({ segId: s.id, start: f.start, end: f.end });
    }
  }
  const order = (r) => Math.min(...r.occurrences.map((o) => segments.findIndex((s) => s.id === o.segId) * 1e6 + o.start));
  return [...rows.values()].filter((r) => r.occurrences.length).sort((a, b) => order(a) - order(b));
}

/** A text the builder adds by hand: every place it is, as a row. */
export function findText(segments, text, rows = []) {
  const t = String(text || '').trim();
  if (!t) return null;
  const busy = rows.flatMap((r) => r.occurrences);
  const occurrences = [];
  for (const s of segments) for (const m of s.text.matchAll(wordRe(t))) {
    const occ = { segId: s.id, start: m.index, end: m.index + m[0].length };
    if (!busy.some((o) => o.segId === occ.segId && occ.start < o.end && occ.end > o.start)) occurrences.push(occ);
  }
  return occurrences.length ? { id: `v${Date.now().toString(36)}`, text: t, occurrences, from: 'you', why: 'Added by you', replace: '', personal: false } : null;
}

// ------------------------------------------------------------------ writing the template

// The cells of a sheet, as lib/xlsx.js reads them.
const CELL = /<c\b((?:\s+[\w:]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/c>)/g;
const refOf = (attrs) => /\sr="([^"]*)"/.exec(attrs)?.[1];

/**
 * The example written again with each chosen value's places as its placeholder: choices [{ occurrences, replace }].
 * A value on several paragraphs or cells is the placeholder in the first; the rest go (a paragraph) or are emptied
 * (a cell). Returns the template's bytes, a .docx or .xlsx as the example was (a .dotx or .xltx as a document).
 */
export function writeTemplate(example, choices, now = new Date()) {
  const { kind, files, segments } = example;
  const byId = new Map(segments.map((s) => [s.id, s]));
  // For each segment, its new text; for each segment a value on several lines covers after its first, gone.
  const edits = new Map();
  const gone = new Set();
  for (const ch of choices) {
    for (const o of ch.occurrences) {
      const s = byId.get(o.segId);
      if (!s) continue;
      if (!edits.has(s.id)) edits.set(s.id, []);
      edits.get(s.id).push({ start: o.start, end: o.end, text: ch.replace });
      if (o.span > 1) {
        const i = segments.indexOf(s);
        segments.slice(i + 1, i + o.span).forEach((x) => gone.add(x.id));
      }
    }
  }
  const newText = (s) => (edits.get(s.id) || []).sort((a, b) => b.start - a.start).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), s.text);

  const out = files.map((f) => {
    const own = segments.filter((s) => s.part === f.name && (edits.has(s.id) || gone.has(s.id)));
    if (!own.length) return f;
    let xml = dec.decode(f.data);
    if (kind === 'docx') {
      const groups = textGroups(xml);
      const changes = [];
      for (const s of own) {
        const g = groups[s.index];
        if (!g) continue;
        if (gone.has(s.id)) {
          // The whole paragraph goes: from its <w:p> to its </w:p>.
          const start = Math.max(xml.lastIndexOf('<w:p>', g.items[0].start), xml.lastIndexOf('<w:p ', g.items[0].start));
          const end = xml.indexOf('</w:p>', g.items[g.items.length - 1].end);
          if (start >= 0 && end >= 0) changes.push({ start, end: end + 6, text: '' });
          continue;
        }
        // Each value's place in the paragraph's runs: the placeholder where it starts, the rest of it taken out of
        // the runs after, so every run keeps its look (a bold label, then the value).
        const texts = g.items.map((it) => it.text);
        const starts = [];
        let n = 0;
        for (const t of texts) { starts.push(n); n += t.length; }
        for (const e of (edits.get(s.id) || []).sort((a, b) => b.start - a.start)) {
          texts.forEach((t, j) => {
            const ts = starts[j];
            const te = ts + g.items[j].text.length;
            if (te <= e.start || ts >= e.end) return;
            const a = Math.max(e.start, ts) - ts;
            const b = Math.min(e.end, te) - ts;
            texts[j] = t.slice(0, a) + (e.start >= ts && e.start < te ? e.text : '') + t.slice(b);
          });
        }
        g.items.forEach((it, j) => { if (texts[j] !== it.text) changes.push({ start: it.start, end: it.end, text: `<w:t xml:space="preserve">${escapeXml(xmlSafe(texts[j]))}</w:t>` }); });
      }
      xml = applyEdits(xml, changes)
        // A table cell must keep a paragraph.
        .replace(/(<w:tc\b[^>]*>(?:<w:tcPr>[\s\S]*?<\/w:tcPr>)?)(<\/w:tc>)/g, '$1<w:p/>$2');
    } else {
      const byRef = new Map(own.map((s) => [s.ref, s]));
      xml = xml.replace(CELL, (all, attrs) => {
        const s = byRef.get(refOf(attrs));
        if (!s) return all;
        const a = attrs.replace(/\st="[^"]*"/, '');
        if (gone.has(s.id)) return `<c${a}/>`;
        return `<c${a} t="inlineStr"><is><t xml:space="preserve">${escapeXml(xmlSafe(newText(s)))}</t></is></c>`;
      });
    }
    return { name: f.name, data: enc.encode(xml) };
  });
  return zipFiles(asDocument(out).map((f) => [f.name, f.data]), now);
}

/**
 * The personal values still in a template's text, after the placeholders are in: [{ text, where }], for the builder
 * to see before it is kept in the flow. known: caseValues(); patterns: the library's; modelSpans as findValues().
 */
export function personalLeft(segments, { known = [], patterns, modelSpans = {} } = {}) {
  const rows = findValues(segments.map((s) => ({ ...s, text: s.text.replace(/\{[A-Za-z][A-Za-z0-9_]*\}/g, (m) => ' '.repeat(m.length)) })), { known, patterns, modelSpans });
  return rows.filter((r) => r.personal).map((r) => ({ text: r.text, where: segments.find((s) => s.id === r.occurrences[0].segId)?.where || '' }));
}
