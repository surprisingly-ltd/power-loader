// An Excel workbook filled in from a case (lib/xlsx.js, lib/templates.js): {fieldKey}s in cells, shared or inline,
// rich text or plain; a cell that is only {fieldKey} as Excel's own number or date; headers and footers; formulas
// left alone and worked out again on opening; the file read back, well-formed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { zipFiles } from '../../extension/lib/zip.js';
import { readZip } from '../../extension/lib/ooxml.js';
import { mergeXlsx, templateFields } from '../../extension/lib/xlsx.js';
import { mergeTemplate, templateInfo } from '../../extension/lib/templates.js';
import { documentErrors, documentFor, cleanTemplate } from '../../extension/lib/journey.js';

const { window } = new JSDOM('');
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const SHEET_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const TEMPLATE_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml';

function book({ main = SHEET_CT, cells, strings, styles, calcPr = '', extra = [] } = {}) {
  return zipFiles([
    ['[Content_Types].xml', `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="${main}"/><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>`],
    ['xl/workbook.xml', `<?xml version="1.0"?><workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="x">Sheet1!$A$1</definedName></definedNames>${calcPr}</workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId9" Type="x/calcChain" Target="calcChain.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet ${NS}><sheetData><row r="1">${cells}</row></sheetData><headerFooter><oddHeader>&amp;LCase {ref}</oddHeader></headerFooter></worksheet>`],
    ['xl/sharedStrings.xml', `<?xml version="1.0"?><sst ${NS} count="9" uniqueCount="9">${strings}</sst>`],
    ['xl/styles.xml', styles || `<?xml version="1.0"?><styleSheet ${NS}><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ['xl/calcChain.xml', `<?xml version="1.0"?><calcChain ${NS}><c r="F1" i="1"/></calcChain>`],
    ...extra,
  ]);
}

const FIELDS = { lastName: { label: 'Last name' }, arrears: { label: 'Arrears', type: 'money' }, decided: { label: 'Decided', type: 'date' }, address: { label: 'Address' }, rooms: { label: 'Rooms', type: 'number' } };
const VARS = { ref: 'HSG-1042', lastName: 'Smith & <Jones>', arrears: '£1,234.50', decided: '3 Mar 2026', address: '1 High St\nTown', rooms: '3' };
const RAW = { ref: 'HSG-1042', lastName: 'Smith & <Jones>', arrears: '1234.50', decided: '2026-03-03', address: '1 High St\nTown', rooms: '3' };

const STRINGS = [
  '<si><t>Dear {lastName}</t></si>', // 0, shared by A1 and G1
  '<si><t>{arrears}</t></si>', // 1
  '<si><t>{decided}</t></si>', // 2
  '<si><r><rPr><b/></rPr><t>Ref: {r</t></r><r><t>ef}</t></r><rPh><t>{nope}</t></rPh></si>', // 3: rich text, split
  '<si><t>{missing}</t></si>', // 4
  '<si><t>{today}</t></si>', // 5
  '<si><t>{rooms}</t></si>', // 6
  '<si><t>{lastName}</t></si>', // 7: only a text field
].join('');
const CELLS = [
  '<c r="A1" t="s"><v>0</v></c>',
  '<c r="B1" s="1" t="s"><v>1</v></c>',
  '<c r="C1" t="s"><v>2</v></c>',
  '<c r="D1" t="s"><v>3</v></c>',
  '<c r="E1" t="s"><v>4</v></c>',
  '<c r="F1"><f>B1*2</f><v>0</v></c>',
  '<c r="G1" t="s"><v>0</v></c>',
  '<c r="H1" t="inlineStr"><is><t>At {address}</t></is></c>',
  '<c r="I1" t="s"><v>5</v></c>',
  '<c r="J1" t="s"><v>6</v></c>',
  '<c r="K1" t="s"><v>7</v></c>',
  '<c r="L1"><v>42</v></c>',
].join('');

const parts = async (bytes) => Object.fromEntries((await readZip(bytes)).map((f) => [f.name, new TextDecoder().decode(f.data)]));
const wellFormed = (xml) => !new window.DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length;
const cell = (xml, ref) => new RegExp(`<c r="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`).exec(xml)?.[0];

test('an Excel template’s names: shared strings, rich text joined, inline strings and headers; not phonetic guides', async () => {
  const bytes = book({ cells: CELLS, strings: STRINGS });
  assert.deepEqual((await templateFields(bytes)).names.sort(), ['address', 'arrears', 'decided', 'lastName', 'missing', 'ref', 'rooms', 'today']);
  assert.equal((await templateInfo(bytes)).kind, 'xlsx');
});

test('a workbook is filled in: words as text, an amount, a number and a date as Excel’s own, formulas worked out again', async () => {
  const { bytes, missing } = await mergeXlsx(book({ cells: CELLS, strings: STRINGS }), VARS, FIELDS, { now: new Date(2026, 11, 17), raw: RAW });
  assert.deepEqual(missing, ['missing']);
  const p = await parts(bytes);
  for (const [n, xml] of Object.entries(p)) assert.ok(wellFormed(xml), `${n} is well-formed`);
  const sheet = p['xl/worksheets/sheet1.xml'];
  assert.equal(cell(sheet, 'A1'), '<c r="A1" t="inlineStr"><is><t xml:space="preserve">Dear Smith &amp; &lt;Jones&gt;</t></is></c>');
  assert.equal(cell(sheet, 'G1'), cell(sheet, 'A1').replace('A1', 'G1'), 'a shared string used twice is filled in each cell');
  assert.equal(cell(sheet, 'B1'), '<c r="B1" s="1"><v>1234.5</v></c>', 'an amount is a number, its format kept');
  assert.equal(cell(sheet, 'J1'), '<c r="J1"><v>3</v></c>');
  assert.equal(cell(sheet, 'K1'), '<c r="K1" t="inlineStr"><is><t xml:space="preserve">Smith &amp; &lt;Jones&gt;</t></is></c>', 'a text field alone is words');
  // 3 Mar 2026 is day 46084; the cell gets a style that shows a date, made from its own.
  assert.match(cell(sheet, 'C1'), /^<c r="C1" s="2"><v>46084<\/v><\/c>$/);
  assert.match(cell(sheet, 'I1'), /^<c r="I1" s="2"><v>46373<\/v><\/c>$/, '{today} is a date too, with the same new style');
  assert.match(p['xl/styles.xml'], /<numFmts count="1"><numFmt numFmtId="164" formatCode="d mmm yyyy"\/><\/numFmts>/);
  assert.match(p['xl/styles.xml'], /<cellXfs count="3">.*<xf numFmtId="164" applyNumberFormat="1" fontId="0"/);
  assert.equal(cell(sheet, 'D1'), '<c r="D1" t="inlineStr"><is><t xml:space="preserve">Ref: HSG-1042</t></is></c>', 'rich text split over runs');
  assert.equal(cell(sheet, 'E1'), '<c r="E1" t="s"><v>4</v></c>', 'a name with no value: the cell as it was');
  assert.equal(cell(sheet, 'F1'), '<c r="F1"><f>B1*2</f><v>0</v></c>', 'a formula left alone');
  assert.match(cell(sheet, 'H1'), /At 1 High St\nTown/);
  assert.equal(cell(sheet, 'L1'), '<c r="L1"><v>42</v></c>');
  assert.match(sheet, /<oddHeader>&amp;LCase HSG-1042<\/oddHeader>/);
  assert.match(p['xl/workbook.xml'], /<\/definedNames><calcPr fullCalcOnLoad="1"\/><\/workbook>/, 'calcPr after definedNames');
  assert.ok(!p['xl/calcChain.xml'] && !p['[Content_Types].xml'].includes('calcChain') && !p['xl/_rels/workbook.xml.rels'].includes('calcChain'));
});

test('a cell already showing a date keeps its style; an existing calcPr is told to work formulas out; a 1904 workbook counts from 1904', async () => {
  const styles = `<?xml version="1.0"?><styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="170" formatCode="dd/mm/yyyy"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="170" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  const bytes = book({ cells: '<c r="A1" s="1" t="s"><v>0</v></c>', strings: '<si><t>{decided}</t></si>', styles, calcPr: '<calcPr calcId="191029"/>' });
  const p = await parts((await mergeXlsx(bytes, VARS, FIELDS, { raw: RAW })).bytes);
  assert.equal(cell(p['xl/worksheets/sheet1.xml'], 'A1'), '<c r="A1" s="1"><v>46084</v></c>');
  assert.equal(p['xl/styles.xml'], styles, 'no new style');
  assert.match(p['xl/workbook.xml'], /<calcPr calcId="191029" fullCalcOnLoad="1"\/>/);
  const old = zipFiles((await readZip(bytes)).map((f) => [f.name, f.name === 'xl/workbook.xml' ? new TextDecoder().decode(f.data).replace('<sheets>', '<workbookPr date1904="1"/><sheets>') : f.data]));
  assert.match((await parts((await mergeXlsx(old, VARS, FIELDS, { raw: RAW })).bytes))['xl/worksheets/sheet1.xml'], /<v>44622<\/v>/);
});

test('an Excel template (.xltx) is filled in as a workbook; one with macros is refused', async () => {
  const { kind, bytes } = await mergeTemplate(book({ main: TEMPLATE_CT, cells: CELLS, strings: STRINGS }), VARS, FIELDS, { raw: RAW });
  assert.equal(kind, 'xlsx');
  assert.ok((await parts(bytes))['[Content_Types].xml'].includes(SHEET_CT));
  await assert.rejects(templateInfo(book({ main: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml', cells: CELLS, strings: STRINGS })), /macros/);
});

test('a template record keeps its kind; one with none is Word’s; the file it makes ends as its kind', () => {
  assert.equal(cleanTemplate({ name: 'Rent.xlsx', kind: 'xlsx', data: 'AAAA' }).kind, 'xlsx');
  assert.equal(cleanTemplate({ name: 'Letter.docx', data: 'AAAA' }).kind, undefined);
  assert.equal(cleanTemplate({ name: 'x', kind: 'pdf', data: 'AAAA' }), null);
  assert.equal(documentFor({ template: { name: 'Rent schedule.xlsx', kind: 'xlsx' } }, { ref: 'A1' }).filename, 'Rent schedule A1.xlsx');
  assert.equal(documentFor({ filename: '{ref} letter', template: { name: 'L.docx' } }, { ref: 'A1' }).filename, 'A1 letter.docx');
  assert.equal(documentFor({ template: { name: 'L.docx' } }, { ref: 'A1' }, 'Mine.xltx').filename, 'Mine A1.xlsx', 'a picked template’s kind');
  assert.deepEqual(documentErrors(null, {}), ['needs its words, or a Word or Excel template']);
});
