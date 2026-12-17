// Making a template from an example (lib/template-scan.js): a real case's values found in a finished letter or
// workbook (whole words, written as a letter writes them, a full name before its parts, an address over several
// lines), with what the patterns say is personal; then the example written again with {field}s, every run's look
// kept, and what personal is left in it said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { demoLibrary } from './helpers/library.js';
import { addClip, newCase, setManual } from '../../extension/lib/case.js';
import { zipFiles } from '../../extension/lib/zip.js';
import { readZip } from '../../extension/lib/ooxml.js';
import { templateFields } from '../../extension/lib/docx.js';
import { templateFields as excelFields } from '../../extension/lib/xlsx.js';
import { caseValues, exampleText, findText, findValues, personalLeft, valueVariants, writeTemplate } from '../../extension/lib/template-scan.js';

const { window } = new JSDOM('');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const run = (t, rPr = '') => `<w:r>${rPr}<w:t xml:space="preserve">${t}</w:t></w:r>`;
const para = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const BOLD = '<w:rPr><w:b/></w:rPr>';
const letter = (...paras) => zipFiles([['word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${paras.join('')}</w:body></w:document>`]]);
const wellFormed = (xml) => !new window.DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length;

function demoCase() {
  const lib = demoLibrary();
  const c = newCase(lib, ['dhp']);
  c.ref = 'HSG-1042';
  setManual(c, 'title', 'Ms');
  addClip(c, lib, { source: 'x', kind: 'page', profile: { id: 'p', version: 'v1' }, name: 'Client record', url: 'https://crm.example/client/1', title: 'x', capturedAt: '2026-12-17T10:02:00Z',
    values: { firstName: 'Anna', lastName: 'Kowalska', address: '12 Mill Lane\nRiverton', postcode: 'RV1 2AB', arrears: '1234.5', tenancyStart: '01/04/2024' }, quotes: {}, records: [], extra: {} });
  return { c, lib };
}

test('a case’s values as a letter writes them: dates, amounts and identifiers several ways, names whole', () => {
  assert.deepEqual(valueVariants({ type: 'money' }, '1234.5'), ['1234.5', '£1,234.50', '1,234.50', '1234.50', '£1234.50']);
  assert.ok(valueVariants({ type: 'date' }, '2024-04-01').includes('1 April 2024'));
  assert.ok(valueVariants({ type: 'nino' }, 'QQ123456C').includes('QQ 12 34 56 C'));
  const { c, lib } = demoCase();
  const vals = caseValues(c, lib);
  const by = (r) => vals.find((v) => v.replace === r);
  assert.equal(by('{lastName}').sources[0].name, 'Client record');
  assert.deepEqual(by('{address}').lines, ['12 Mill Lane', 'Riverton']);
  assert.deepEqual(by('{title} {firstName} {lastName}').texts, ['Ms Anna Kowalska']);
  assert.deepEqual(by('{title} {lastName}').texts, ['Ms Kowalska']);
  assert.ok(by('{ref}'));
});

test('found in a letter: the case’s values (a full name before its parts, an address over lines), then what looks personal', async () => {
  const { c, lib } = demoCase();
  const ex = await exampleText(letter(
    para(run('Ms Anna Kowalska')),
    para(run('12 Mill Lane')),
    para(run('Riverton,')),
    para(run('RV1 2AB')),
    para(run('Our ref: ', BOLD), run('HSG-10'), run('42')),
    para(run('Dear Ms Kowalska, your arrears are £1,234.50 since 1 April 2024. Annabel will call. Phone 07700 900123.')),
    para(run('Yours, Jo Officer')),
  ));
  const rows = findValues(ex.segments, { known: caseValues(c, lib), fields: lib.fields });
  const pick = (t) => rows.find((r) => r.text === t);
  assert.equal(pick('Ms Anna Kowalska').replace, '{title} {firstName} {lastName}');
  assert.equal(pick('Ms Kowalska').replace, '{title} {lastName}');
  assert.equal(pick('12 Mill Lane\nRiverton').replace, '{address}');
  assert.equal(pick('12 Mill Lane\nRiverton').occurrences[0].span, 2, 'the address takes two paragraphs');
  assert.equal(pick('HSG-1042').replace, '{ref}', 'a reference Word split over runs');
  assert.equal(pick('£1,234.50').replace, '{arrears}');
  assert.equal(pick('1 April 2024').replace, '{tenancyStart}');
  assert.equal(pick('RV1 2AB').why, 'Postcode, from Client record');
  assert.ok(!rows.some((r) => /^Anna$/.test(r.text)), 'not Anna in Annabel, nor alone where the full name is');
  const phone = pick('07700 900123');
  assert.equal(phone.from, 'pattern');
  assert.equal(phone.replace, '{phone}', 'a pattern’s finding suggests the flow’s field of its type');
  const added = findText(ex.segments, 'Jo Officer', rows);
  assert.equal(added.occurrences.length, 1);
  assert.equal(findText(ex.segments, 'Kowalska', rows), null, 'every place is already a value');

  // The template: each chosen value its placeholder; the address one paragraph; the bold label kept.
  const chosen = rows.filter((r) => r.replace).concat({ ...added, replace: '{officer}' });
  const bytes = writeTemplate(ex, chosen);
  const xml = new TextDecoder().decode((await readZip(bytes))[0].data);
  assert.ok(wellFormed(xml));
  const again = await exampleText(bytes);
  assert.deepEqual(again.segments.map((s) => s.text), [
    '{title} {firstName} {lastName}', '{address}', '{postcode}', 'Our ref: {ref}',
    'Dear {title} {lastName}, your arrears are {arrears} since {tenancyStart}. Annabel will call. Phone {phone}.', 'Yours, {officer}',
  ]);
  assert.ok(xml.includes(`${BOLD}<w:t xml:space="preserve">Our ref: </w:t>`), 'the bold label as it was');
  assert.deepEqual((await templateFields(bytes)).names.sort(), ['address', 'arrears', 'firstName', 'lastName', 'officer', 'phone', 'postcode', 'ref', 'tenancyStart', 'title']);
  // Left as it was: nothing personal is left but a name nobody chose.
  assert.deepEqual(personalLeft(again.segments, { known: caseValues(c, lib) }), []);
  const partly = await exampleText(writeTemplate(ex, chosen.filter((r) => r.replace !== '{phone}')));
  assert.deepEqual(personalLeft(partly.segments, { known: caseValues(c, lib) }).map((x) => x.text), ['07700 900123']);
});

test('found in a workbook: cells, a sheet’s name for where; written again as {field}s, an address’s cells after its first emptied', async () => {
  const { c, lib } = demoCase();
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const bytes = zipFiles([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['xl/workbook.xml', `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Arrears" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/sharedStrings.xml', `<sst ${NS}><si><t>Tenant: Anna Kowalska</t></si><si><t>12 Mill Lane</t></si><si><t>Riverton</t></si></sst>`],
    ['xl/worksheets/sheet1.xml', `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>£1,234.50</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row><row r="3"><c r="A3" t="s"><v>2</v></c></row></sheetData></worksheet>`],
  ]);
  const ex = await exampleText(bytes);
  assert.deepEqual(ex.segments.map((s) => s.where), ['Arrears!A1', 'Arrears!B1', 'Arrears!A2', 'Arrears!A3']);
  const rows = findValues(ex.segments, { known: caseValues(c, lib), fields: lib.fields });
  const out = writeTemplate(ex, rows);
  const sheet = new TextDecoder().decode((await readZip(out)).find((f) => f.name === 'xl/worksheets/sheet1.xml').data);
  assert.ok(wellFormed(sheet));
  assert.match(sheet, /<c r="A1" t="inlineStr"><is><t xml:space="preserve">Tenant: \{firstName\} \{lastName\}<\/t><\/is><\/c>/);
  assert.match(sheet, /<c r="B1" t="inlineStr"><is><t xml:space="preserve">\{arrears\}<\/t><\/is><\/c>/, 'a cell that is the value is only its placeholder');
  assert.match(sheet, /<c r="A2" t="inlineStr"><is><t xml:space="preserve">\{address\}<\/t><\/is><\/c>/);
  assert.match(sheet, /<c r="A3"\/>/);
  assert.deepEqual((await excelFields(out)).names.sort(), ['address', 'arrears', 'firstName', 'lastName']);
});

test('in Build: an example is picked, its values listed with where they came from, one made a new field, and the template made', async () => {
  const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://extension.invalid/sidebar/sidebar.html' });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node });
  const saved = [];
  globalThis.browser = { runtime: { getURL: (p) => p }, downloads: { download: async (o) => { saved.push(o); return 1; }, onChanged: { addListener() {}, removeListener() {} } } };
  const { drawBox } = await import('./helpers/draw.js');
  const { exampleCard } = await import('../../extension/sidebar/template-scan.js');
  const { addField, addPage, newFlow } = await import('../../extension/lib/flows.js');
  const { c, lib } = demoCase();
  const flow = newFlow({ name: 'Arrears letter' });
  for (const k of ['title', 'firstName', 'lastName', 'address', 'arrears']) addField(flow, { key: k, label: lib.fields[k].label, type: lib.fields[k].type });
  const page = addPage(flow, 'document');
  const announced = [];
  let renders = 0;
  const context = { data: { case: c, caseLib: lib, lib, settings: {} }, act: { render: () => { renders++; } } };
  const help = { caseOf: () => true, flowLib: () => ({ ...lib, fields: flow.fields }), toAiSettings() {},
    changePage: async (ctx, fn, done) => { fn(flow, page); announced.push(done); } };
  const draw = () => drawBox(exampleCard(context, flow, page, { help }), document.body.firstElementChild || undefined);

  let box = draw();
  const input = box.querySelector('input[type=file]');
  const bytes = letter(para(run('Ms Anna Kowalska')), para(run('12 Mill Lane')), para(run('Riverton')), para(run('You owe £1,234.50. From Jo Officer.')));
  Object.defineProperty(input, 'files', { value: [new File([bytes], 'Arrears letter.docx')] });
  input.dispatchEvent(new dom.window.Event('change'));
  for (let i = 0; i < 100 && !document.querySelector('[data-key=fl-doc-ex-rows]'); i++) { await new Promise((r) => setTimeout(r, 10)); box = draw(); }
  const rows = () => [...box.querySelectorAll('[data-key=fl-doc-ex-row]')];
  assert.deepEqual(rows().map((r) => r.querySelector('[data-key=fl-doc-ex-text]').textContent), ['Ms Anna Kowalska', '12 Mill Lane\nRiverton', '£1,234.50']);
  assert.match(rows()[0].textContent, /From the case.*Title \+ First name \+ Last name, from Client record/);
  assert.equal(rows()[2].querySelector('select').value, '{arrears}');

  // Jo Officer, found by hand, as a new field.
  box.querySelector('[data-key=fl-doc-ex-add]').value = 'Jo Officer';
  box.querySelector('[data-key=fl-doc-ex-add-find]').click();
  box = draw();
  const jo = rows()[3];
  const sel = jo.querySelector('select');
  sel.value = 'new';
  sel.dispatchEvent(new dom.window.Event('change'));
  box = draw();
  const label = rows()[3].querySelector('[data-key=fl-doc-ex-new-label]');
  label.value = 'Officer';
  label.dispatchEvent(new dom.window.Event('input'));
  assert.match(box.querySelector('[data-key=fl-doc-ex-make]').textContent, /4 values/);
  box.querySelector('[data-key=fl-doc-ex-make]').click();
  for (let i = 0; i < 100 && !page.document?.template; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(flow.fields.officer.label, 'Officer');
  assert.equal(page.document.template.name, 'Arrears letter template.docx');
  assert.deepEqual(page.document.template.uses.sort(), ['address', 'arrears', 'firstName', 'lastName', 'officer', 'title']);
  assert.match(announced[0], /1 new field/);
  box = draw();
  assert.ok(box.querySelector('[data-key=fl-doc-example-made]'));
  assert.equal(box.querySelector('[data-key=fl-doc-example-still]'), null, 'nothing personal left');
  assert.ok(renders > 0);
});

test('✦ the AI is sent the example’s words, people’s details redacted, and the flow’s fields; its answer is restored and checked', async () => {
  const { buildRequest, parseAnswer } = await import('../../extension/lib/ai/tasks.js');
  const { prepare, approve, forget } = await import('../../extension/lib/ai/boundary.js');
  const { effectiveSettings, knownValues, patternsFor } = await import('../../extension/lib/privacy-detect.js');
  const { c, lib } = demoCase();
  const segments = [{ text: 'Dear Ms Anna Kowalska,' }, { text: 'Your arrears are £1,234.50, since 1 April 2024.' }];
  const request = buildRequest('templateFields', { name: 'Letter.docx', segments }, { lib, system: 'sys' });
  const payload = approve(prepare(request, { known: knownValues(c, lib), patterns: patternsFor(lib), modelSpans: {}, settings: effectiveSettings({}, {}), identifierTypes: lib.identifierTypes, model: { ready: true, required: false } }));
  const sent = payload.messages.map((m) => m.content).join('\n');
  assert.ok(!sent.includes('Kowalska'), 'the name is redacted');
  assert.match(sent, /\[1\] Dear Ms .*\n\[2\] Your arrears are £1,234\.50/);
  assert.match(sent, /"key":"arrears","label":"Rent arrears","type":"money"/);
  const token = /<redacted:[^>]*>/.exec(sent)?.[0];
  assert.ok(token);
  const answer = JSON.stringify({ values: [
    { text: token, key: 'lastName', why: 'the tenant' },
    { text: '£1,234.50', key: 'arrears', why: 'the amount owed' },
    { text: '1 April 2024', label: 'Arrears since', type: 'date', why: 'when the arrears began' },
    { text: 'x', key: 'notAField' },
    { text: '<redacted:person_name|ref:zzzzzz.9|confidence:99%>', key: 'lastName' },
  ], notes: 'ok' });
  const out = parseAnswer('templateFields', payload, answer, { lib, request, input: { segments } });
  forget(payload);
  assert.equal(out.values[0].text.includes('Kowalska'), true, 'the placeholder restored here');
  assert.deepEqual(out.values.slice(1, 4), [
    { text: '£1,234.50', replace: '{arrears}', why: 'the amount owed' },
    { text: '1 April 2024', replace: '', label: 'Arrears since', type: 'date', why: 'when the arrears began' },
    { text: 'x', replace: '', why: '' },
  ]);
  assert.equal(out.values.length, 4, 'a placeholder it made up is dropped');
});
