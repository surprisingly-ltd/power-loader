// A document step's template, Word or Excel: which kind a file is, the names it uses, and filling it in from a case.
// lib/docx.js and lib/xlsx.js do the work; this says which one.
import { DOCX_TYPE, XLSX_TYPE, packageKind, readZip } from './ooxml.js';
import { mergeDocx, templateFields as wordFields } from './docx.js';
import { excelFiles, mergeXlsx, templateFields as excelFields } from './xlsx.js';

/** The kinds of template: the file it makes, its type, and what people call it. */
export const KINDS = {
  docx: { ext: '.docx', type: DOCX_TYPE, name: 'Word document', app: 'Word' },
  xlsx: { ext: '.xlsx', type: XLSX_TYPE, name: 'Excel workbook', app: 'Excel' },
};
/** What a file picker for a template offers: Word and Excel documents, and their templates. */
export const TEMPLATE_ACCEPT = `.docx,.dotx,.xlsx,.xltx,${DOCX_TYPE},${XLSX_TYPE}`;

/** A template record's kind: one kept before Excel templates has none, and is Word's. */
export const kindOf = (t) => (t?.kind === 'xlsx' ? 'xlsx' : 'docx');
/** A template record in words, with its article: "a Word template" or "an Excel template". */
export const aTemplate = (t) => (kindOf(t) === 'xlsx' ? 'an Excel template' : 'a Word template');

/** Which kind of template a file is, and the names it uses: { kind, names, merge }. Throws, in plain words, on any other file. */
export async function templateInfo(bytes) {
  const files = await readZip(bytes);
  const kind = packageKind(files);
  const { names, merge } = kind === 'xlsx' ? await excelFields(files) : await wordFields(files);
  return { kind, names, merge };
}

/**
 * Fill a template in from a case: values as a person reads them (caseVars() as text), raw as the case holds
 * them (caseVars() without text), for dates written another way and Excel's numbers and dates.
 * Returns { kind, bytes, missing: [name] }.
 */
export async function mergeTemplate(bytes, values, fields = {}, { now = new Date(), raw = {} } = {}) {
  const files = await readZip(bytes);
  const kind = packageKind(files);
  if (kind === 'xlsx') return { kind, ...(await mergeXlsx(await excelFiles(files), values, fields, { now, raw })) };
  const dates = Object.fromEntries(Object.keys(raw).filter((k) => fields[k]?.type === 'date').map((k) => [k, raw[k]]));
  return { kind, ...(await mergeDocx(files, values, fields, { now, dates })) };
}
