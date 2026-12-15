// Values copied from the sidebar to paste into an application outside the browser (an external application step,
// role 'external' in lib/flows.js). Pure: copyText() makes the text, the sidebar puts it on the clipboard.
// Values are written as UK applications take them: dates dd/MM/yyyy, money as digits with two decimals and no £
// (applications refuse the £ and the thousands commas), Yes or No. Lines end \r\n, as Windows applications expect.
import { typeOf } from './fields.js';
import { isoDate, money, yesNo } from './value-rules.js';

export const COPY_FORMATS = { lines: 'One a line', labelled: 'Label and value', tsv: 'Tab-separated', csv: 'Comma-separated' };
export const DEFAULT_COPY = Object.freeze({ format: 'tsv', header: false });
export const isCopyFormat = (f) => Object.hasOwn(COPY_FORMATS, f);
const EOL = '\r\n';

/** One value as text to paste: a date dd/MM/yyyy, money 1234.50, Yes or No, anything else as it is kept. */
export function copyValue(def, v) {
  if (v === null || v === undefined || v === '') return '';
  const type = typeOf(def);
  if (type === 'date') {
    const iso = isoDate(String(v));
    return iso ? iso.split('-').reverse().join('/') : String(v);
  }
  if (type === 'money') return money(v) ?? String(v);
  if (type === 'boolean') return yesNo(String(v)) ?? String(v);
  return String(v);
}

// A list's value (one for each person): its rows' values, the empty ones left out.
const rowsOf = (def, v) => (Array.isArray(v) ? v.map((x) => copyValue(def, x)).filter((x) => x !== '') : null);

/** A value as one cell or line: a list's rows joined with "; " in a row (tsv, csv), one a line otherwise. */
function cell(def, v, format) {
  const rows = rowsOf(def, v);
  if (rows) return rows.join(format === 'tsv' || format === 'csv' ? '; ' : EOL);
  return copyValue(def, v);
}

// RFC 4180: a value with a comma, a quote or a new line is quoted, its quotes doubled.
const csvCell = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
// A tab or a new line in a tab-separated value would start a new box or row: a space instead.
const tsvCell = (s) => s.replace(/\r\n|[\t\r\n]/g, ' ');
// New lines in a value are \r\n too. With a header, 'lines' starts with the labels on one line, comma-separated.
const lines = (s) => s.replace(/\r?\n/g, EOL);

/**
 * The text to copy for these fields, in their order: fields [{ key, label, def }], values { key: value or a list's
 * [value] }. format: 'lines' (one value a line), 'labelled' (Label: value), 'tsv' or 'csv' (one row); header puts
 * a line or row of labels first (not for 'labelled', which is labelled already). A missing value is empty.
 */
export function copyText(fields, values = {}, { format = DEFAULT_COPY.format, header = DEFAULT_COPY.header } = {}) {
  const f = isCopyFormat(format) ? format : DEFAULT_COPY.format;
  const list = Array.isArray(fields) ? fields : [];
  const texts = list.map((x) => cell(x.def, values?.[x.key], f));
  const labels = list.map((x) => String(x.label ?? x.key));
  if (f === 'labelled') return list.map((x, i) => `${labels[i]}: ${lines(texts[i])}`).join(EOL);
  if (f === 'lines') return [...(header ? [labels.map((l) => l.replace(/\r?\n/g, ' ')).join(', ')] : []), ...texts.map(lines)].join(EOL);
  const row = (cells) => cells.map(f === 'csv' ? (s) => csvCell(lines(s)) : tsvCell).join(f === 'csv' ? ',' : '\t');
  return [...(header ? [row(labels)] : []), row(texts)].join(EOL);
}
