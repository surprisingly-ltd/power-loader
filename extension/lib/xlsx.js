// An Excel workbook (.xlsx) filled in from a case: a document step's template, with each {fieldKey} in a cell, or
// in a sheet's header or footer, replaced by the case's value. A cell that holds only {fieldKey} gets the value as
// Excel's own: a number for an amount or a number, a date for a date, so formulas and formats still work; any
// other cell gets its words. No library: a .xlsx is a zip of XML parts (lib/ooxml.js), written again with
// lib/zip.js, and its formulas are worked out again when it opens.
import { zipFiles } from './zip.js';
import { VAR, asDocument, escapeXml, packageKind, readZip, unescape, xmlSafe } from './ooxml.js';
import { TODAY, formatDate, isoDay } from './docx.js';

export { XLSX_TYPE } from './ooxml.js';

const dec = new TextDecoder();
const enc = new TextEncoder();

// An Excel workbook's parts, from its bytes (or the parts already read). Throws on any other file.
export async function excelFiles(input) {
  const files = Array.isArray(input) ? input : await readZip(input);
  if (packageKind(files) !== 'xlsx') throw new Error('This isn’t an Excel workbook (.xlsx)');
  return files;
}

const isSheet = (name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name);
const textOf = (f) => (f ? dec.decode(f.data) : '');

// The words of a string item (<si> or <is>): its <t>s, rich-text runs joined, phonetic guides (<rPh>) left out.
const stringText = (xml) => [...String(xml).replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join('');

/** The shared strings, in their order, as text. */
function sharedStrings(files) {
  const xml = textOf(files.find((f) => f.name === 'xl/sharedStrings.xml'));
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => stringText(m[1] || ''));
}

// A cell: <c r="B3" s="2" t="s"><v>5</v></c>, or <c r="B3"/>. Groups: attributes, inner XML.
const CELL = /<c\b((?:\s+[\w:]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/c>)/g;
const attr = (attrs, n) => new RegExp(`\\s${n}="([^"]*)"`).exec(attrs)?.[1];
const withoutAttrs = (attrs, ...names) => names.reduce((a, n) => a.replace(new RegExp(`\\s${n}="[^"]*"`), ''), attrs);

/** The text of a cell, when it holds words (a shared or inline string, not a formula's); else null. */
function cellText(attrs, inner, strings) {
  if (!inner || /<f[\s>/]/.test(inner)) return null;
  const t = attr(attrs, 't');
  if (t === 's') { const i = Number(/<v>(\d+)<\/v>/.exec(inner)?.[1]); return Number.isInteger(i) ? strings[i] ?? null : null; }
  if (t === 'inlineStr') return stringText(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] || '');
  return null;
}

/** Each text cell of each sheet: [{ part, ref, text }], for a template's names and for finding values in an example. */
export function textCells(files) {
  const strings = sharedStrings(files);
  const out = [];
  for (const f of files.filter((x) => isSheet(x.name))) {
    for (const m of textOf(f).matchAll(CELL)) {
      const text = cellText(m[1], m[2], strings);
      if (text) out.push({ part: f.name, ref: attr(m[1], 'r') || '', text });
    }
  }
  return out;
}

// A sheet's headers and footers: <oddHeader>…</oddHeader> and the like, words with Excel's &-codes in them.
const HEADER = /<(odd|even|first)(Header|Footer)>([\s\S]*?)<\/\1\2>/g;

/** What a template uses: { names: [{name}s], merge: [] }. Throws on a file that isn't a .xlsx. */
export async function templateFields(bytes) {
  const files = await excelFiles(bytes);
  const names = new Set();
  const texts = [...sharedStrings(files), ...textCells(files).map((c) => c.text)];
  for (const f of files.filter((x) => isSheet(x.name))) for (const m of textOf(f).matchAll(HEADER)) texts.push(unescape(m[3]));
  for (const t of texts) for (const m of t.matchAll(VAR)) names.add(m[1]);
  return { names: [...names], merge: [] };
}

// ------------------------------------------------------------------ the merge

// Excel's day number for a date: days since 30 December 1899 (or since 1 January 1904 in a 1904 workbook).
function serial(iso, date1904) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const days = (Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(1899, 11, 30)) / 86_400_000;
  return date1904 ? days - 1462 : days;
}
const NUMBER = /^-?\d+(\.\d+)?$/;

// Built-in number formats that show a date (Excel's numFmtId 14 to 22, 27 to 36, 45 to 47, 50 to 58).
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateCode = (code) => /[dmy]/i.test(String(code).replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));

/**
 * The workbook's styles, so a date cell can be given a date format: for each cell style (an <xf> of <cellXfs>),
 * whether it shows a date; and a way to add a copy of one that does.
 */
function stylesOf(xml) {
  let styles = xml;
  const codes = Object.fromEntries([...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map((m) => [m[1], unescape(m[2])]));
  const xfsOf = () => /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const list = () => [...xfsOf().matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]);
  const showsDate = (i) => {
    const xf = list()[i];
    if (!xf) return false;
    const id = Number(attr(xf, 'numFmtId') || 0);
    return DATE_IDS.has(id) || (id >= 164 && isDateCode(codes[id] || ''));
  };
  const made = new Map();
  let fmtId = null;
  // A copy of cell style i that shows a date as 3 Mar 2026, as Power Loader writes one: its index.
  const dated = (i) => {
    if (made.has(i)) return made.get(i);
    if (!styles || !/<cellXfs\b/.test(styles)) return null;
    if (fmtId === null) {
      fmtId = Math.max(163, ...Object.keys(codes).map(Number)) + 1;
      const fmt = `<numFmt numFmtId="${fmtId}" formatCode="d mmm yyyy"/>`;
      styles = /<numFmts\b[^>]*>/.test(styles)
        ? styles.replace(/<numFmts\b([^>]*)>([\s\S]*?)<\/numFmts>/, (all, a, inner) => `<numFmts${a.replace(/\scount="\d+"/, ` count="${(inner.match(/<numFmt\b/g) || []).length + 1}"`)}>${inner}${fmt}</numFmts>`)
        : styles.replace(/(<styleSheet\b[^>]*>)/, `$1<numFmts count="1">${fmt}</numFmts>`);
    }
    const all = list();
    const base = all[i] || all[0] || '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
    const copy = base.replace(/\snumFmtId="\d+"/, '').replace(/\sapplyNumberFormat="\w+"/, '').replace(/^<xf\b/, `<xf numFmtId="${fmtId}" applyNumberFormat="1"`);
    const at = all.length;
    styles = styles.replace(/<cellXfs\b([^>]*)>([\s\S]*?)<\/cellXfs>/, (m, a, inner) => `<cellXfs${a.replace(/\scount="\d+"/, ` count="${at + 1}"`)}>${inner}${copy}</cellXfs>`);
    made.set(i, at);
    return at;
  };
  return { showsDate, dated, xml: () => styles };
}

// The workbook's formulas worked out again when it opens: a filled cell may be used by one, whose saved
// result is the template's. calcPr goes after the parts the schema puts before it.
function recalculate(xml) {
  if (/<calcPr\b/.test(xml)) return xml.replace(/<calcPr\b([^>]*?)(\/?)>/, (m, a, close) => `<calcPr${a.replace(/\sfullCalcOnLoad="\w+"/, '')} fullCalcOnLoad="1"${close}>`);
  let at = -1;
  for (const tag of ['sheets', 'functionGroups', 'externalReferences', 'definedNames']) {
    const m = new RegExp(`</${tag}>|<${tag}\\b[^>]*/>`).exec(xml);
    if (m) at = Math.max(at, m.index + m[0].length);
  }
  return at < 0 ? xml : `${xml.slice(0, at)}<calcPr fullCalcOnLoad="1"/>${xml.slice(at)}`;
}

/**
 * The parts without the calculation chain, Excel's record of the order it last worked formulas out in: it is
 * made again, and a stale one can make Excel say the file needs repairing.
 */
function withoutCalcChain(files) {
  return files.filter((f) => f.name !== 'xl/calcChain.xml').map((f) => {
    if (f.name === '[Content_Types].xml') return { name: f.name, data: enc.encode(textOf(f).replace(/<Override\b[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/g, '')) };
    if (f.name === 'xl/_rels/workbook.xml.rels') return { name: f.name, data: enc.encode(textOf(f).replace(/<Relationship\b[^>]*Target="[^"]*calcChain\.xml"[^>]*\/>/g, '')) };
    return f;
  });
}

const inlineCell = (attrs, text) => `<c${withoutAttrs(attrs, 't')} t="inlineStr"><is><t xml:space="preserve">${escapeXml(xmlSafe(text))}</t></is></c>`;

/**
 * Fill a workbook from a case's values. vars: { ref, fieldKey: value as a person reads it } (caseVars(), as text);
 * fields: the flow's fields, for which are amounts, numbers and dates; raw: { fieldKey: value as the case holds
 * it } (caseVars() without text: 1234.56, 2026-03-03), for a cell that is only that value. now: when it is made,
 * for {today} (unless a field is called today) and the files' times. A name with no value is left as it is and is
 * in missing. Returns { bytes: Uint8Array (.xlsx), missing: [name] }.
 */
export async function mergeXlsx(bytes, values, fields = {}, { now = new Date(), raw = {} } = {}) {
  let files = await excelFiles(bytes);
  const today = Object.hasOwn(fields, TODAY) ? {} : { [TODAY]: formatDate(isoDay(now)) };
  const vars = { ...values, ...today };
  const plain = { ...raw, ...(today[TODAY] ? { [TODAY]: isoDay(now) } : {}) };
  const kindOf = (k) => (k === TODAY && today[TODAY] ? 'date' : fields[k]?.type);
  const strings = sharedStrings(files);
  const book = textOf(files.find((f) => f.name === 'xl/workbook.xml'));
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(book);
  const stylesFile = files.find((f) => f.name === 'xl/styles.xml');
  const styles = stylesOf(textOf(stylesFile));
  const missing = new Set();
  let changed = false;

  // A text with its {name}s filled in; one with no value is left as it is.
  const fill = (text) => text.replace(VAR, (m, k) => {
    const v = vars[k];
    if (v == null || v === '') { missing.add(k); return m; }
    return String(v);
  });
  // A cell that is only {key}, as Excel's own number or date: its new XML, or null to write it as words.
  const typed = (attrs, key) => {
    const kind = kindOf(key);
    const v = plain[key];
    if (v == null || v === '') return null;
    if ((kind === 'money' || kind === 'number') && NUMBER.test(String(v).replace(/,/g, ''))) {
      return `<c${withoutAttrs(attrs, 't')}><v>${Number(String(v).replace(/,/g, ''))}</v></c>`;
    }
    if (kind === 'date') {
      const n = serial(v, date1904);
      if (n === null) return null;
      const s = Number(attr(attrs, 's') || 0);
      const style = styles.showsDate(s) ? s : styles.dated(s);
      const a = withoutAttrs(attrs, 't', 's') + (style === null ? '' : ` s="${style}"`);
      return `<c${a}><v>${n}</v></c>`;
    }
    return null;
  };

  files = files.map((f) => {
    if (!isSheet(f.name)) return f;
    const xml = textOf(f);
    const out = xml.replace(CELL, (all, attrs, inner) => {
      const text = cellText(attrs, inner, strings);
      if (!text || !text.match(VAR)) return all;
      const only = /^\s*\{([A-Za-z][A-Za-z0-9_]*)\}\s*$/.exec(text);
      if (only) {
        const v = vars[only[1]];
        if (v == null || v === '') { missing.add(only[1]); return all; }
        const cell = typed(attrs, only[1]);
        if (cell) return cell;
      }
      const filled = fill(text);
      return filled === text ? all : inlineCell(attrs, filled);
    }).replace(HEADER, (all, which, part, inner) => {
      const filled = fill(unescape(inner));
      return filled === unescape(inner) ? all : `<${which}${part}>${escapeXml(xmlSafe(filled).replace(/\n/g, ' '))}</${which}${part}>`;
    });
    if (out === xml) return f;
    changed = true;
    return { name: f.name, data: enc.encode(out) };
  });

  if (changed) {
    files = withoutCalcChain(files).map((f) => {
      if (f.name === 'xl/workbook.xml') return { name: f.name, data: enc.encode(recalculate(textOf(f))) };
      if (f === stylesFile) return { name: f.name, data: enc.encode(styles.xml()) };
      return f;
    });
  }
  return { bytes: zipFiles(asDocument(files).map((f) => [f.name, f.data]), now), missing: [...missing] };
}
