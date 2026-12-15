// An external application step: a form in an application outside the browser, made in Build without opening it.
// Its values are copied across on the Case tab. It compiles to steps.json and to a fields-only library form with
// `external`, comes back from a library ready to use, exports and imports, and is listed on the Templates tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { demoLibrary } from './helpers/library.js';
import { newCase, setManual } from '../../extension/lib/case.js';
import { indexLibrary, validateForm } from '../../extension/lib/library.js';
import {
  addExternalField, addField, addPage, compileFlow, exportFlow, flowFromLibrary, importFlow, moveExternalField, newFlow, newPage, pagesOf, removeExternalField,
  removeField, setExternal, setRequired, startable, templatesOf, validateFlow,
} from '../../extension/lib/flows.js';
import { externalErrors, nextStepAction, stepStatus, validateSteps } from '../../extension/lib/journey.js';
import { drawBox } from './helpers/draw.js';

const { window } = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://extension.invalid/sidebar/sidebar.html' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node });

function housingFlow() {
  const flow = newFlow({ name: 'Housing update' });
  const name = addField(flow, { label: 'Full name', manual: true });
  const dob = addField(flow, { label: 'Date of birth', type: 'date', manual: true });
  const rent = addField(flow, { label: 'Weekly rent', type: 'money', manual: true });
  // A flow whose only form is outside the browser: no form to fill, no page to clip.
  flow.pages = [];
  const page = addPage(flow, 'external');
  setExternal(page, { system: 'CaseWorks', copy: { format: 'csv', header: true } });
  for (const k of [name, dob, rent, 'ref']) addExternalField(page, k);
  setRequired(page, name, true);
  return { flow, page, keys: { name, dob, rent } };
}

test('a new external step: no address, no draft, its values in order, required, and removed with their field', () => {
  const p = newPage('external');
  assert.equal(p.name, 'External application 1');
  assert.deepEqual(p.external, { system: '', fields: [], copy: { format: 'tsv', header: false } });
  assert.equal(p.draft, null);
  const flow = newFlow({ name: 'x' });
  const a = addField(flow, { label: 'A' });
  const b = addField(flow, { label: 'B' });
  const page = addPage(flow, 'external');
  assert.equal(addExternalField(page, a), true);
  assert.equal(addExternalField(page, a), false, 'once each');
  addExternalField(page, b);
  addExternalField(page, 'ref');
  assert.deepEqual(page.external.fields, [a, b, 'ref']);
  moveExternalField(page, 'ref', -1);
  assert.deepEqual(page.external.fields, [a, 'ref', b]);
  assert.equal(moveExternalField(page, a, -1), false, 'the first can’t go up');
  setRequired(page, b, true);
  removeExternalField(page, b);
  assert.deepEqual(page.required, [], 'its tick goes with it');
  addExternalField(page, b);
  removeField(flow, a);
  assert.deepEqual(page.external.fields, ['ref', b], 'a field taken out of the flow leaves the step');
  setExternal(page, { system: `  ${'x'.repeat(80)}  `, copy: { format: 'nonsense', header: true } });
  assert.equal(page.external.system.length, 60);
  assert.deepEqual(page.external.copy, { format: 'tsv', header: true }, 'an unknown format is ignored');
});

test('flow checks: no fields is a problem, no address never is, and its fields are used', () => {
  const flow = newFlow({ name: 'Checks' });
  flow.pages = [];
  const a = addField(flow, { label: 'A', manual: true });
  const page = addPage(flow, 'external');
  const mine = () => validateFlow(flow).filter((i) => i.pageId === page.id);
  assert.ok(mine().some((i) => i.code === 'external-bad' && /at least one value/.test(i.text)), mine().map((i) => i.text).join('\n'));
  addExternalField(page, a);
  assert.deepEqual(mine(), []);
  assert.ok(!validateFlow(flow).some((i) => /open it on its page|no address/.test(i.text)), 'never asked to open it');
  assert.ok(!validateFlow(flow).some((i) => i.key === a && ['unused', 'not-used'].includes(i.code)), 'its fields are used');
  // A gathered field only the external step uses isn't "gathered, but no form uses it".
  const b = addField(flow, { label: 'B' });
  const scan = addPage(flow, 'scan');
  scan.scan = { reads: [{ key: b, anchor: '', pattern: '' }] };
  assert.ok(validateFlow(flow).some((i) => i.key === b && i.code === 'not-used'));
  addExternalField(page, b);
  assert.ok(!validateFlow(flow).some((i) => i.key === b && i.code === 'not-used'), 'the external step uses it');
});

test('it compiles to steps.json and a fields-only library form, which the library accepts and a flow gets back', () => {
  const { flow, page, keys } = housingFlow();
  assert.deepEqual(validateFlow(flow).filter((i) => i.level === 'error'), []);
  const { files } = compileFlow(flow);
  const formPath = Object.keys(files).find((f) => f.startsWith('forms/'));
  const form = files[formPath];
  assert.equal(form.url, undefined);
  assert.equal(form.fill, undefined);
  assert.ok(!Object.keys(files).some((f) => f.startsWith('profiles/fill/')), 'no fill profile');
  assert.deepEqual(form.external, { system: 'CaseWorks', copy: { format: 'csv', header: true } });
  assert.deepEqual(form.fields, [{ key: keys.name, required: true }, { key: keys.dob }, { key: keys.rent }], 'the case reference isn’t a library field');
  const step = files['steps.json'].steps.find((s) => s.id === page.id);
  assert.equal(step.role, 'external');
  assert.equal(step.formId, form.id);
  assert.deepEqual(step.external, { system: 'CaseWorks', fields: [keys.name, keys.dob, keys.rent, 'ref'], copy: { format: 'csv', header: true } });
  assert.deepEqual(validateSteps(files['steps.json'], files['fields.json'].fields), []);
  assert.deepEqual(validateForm(form, files['fields.json'].fields), []);

  // The default copy and an empty application name are left out of steps.json.
  setExternal(page, { system: '', copy: { format: 'tsv', header: false } });
  assert.deepEqual(compileFlow(flow).files['steps.json'].steps[0].external, { fields: [keys.name, keys.dob, keys.rent, 'ref'] });
  assert.deepEqual(compileFlow(flow).files[formPath].external, { system: '' }, 'the form always says it is external');
  setExternal(page, { system: 'CaseWorks', copy: { format: 'csv', header: true } });

  // As a team library's form: a flow made from it has the step back, ready to use.
  const lib = indexLibrary({ commit: 'abc', files: { 'fields.json': files['fields.json'], [formPath]: form } }, { approvedHosts: [] });
  assert.deepEqual(lib.problems, []);
  const back = flowFromLibrary(lib, [form.id]);
  const ext = pagesOf(back, 'external')[0];
  assert.ok(ext, 'an external step');
  assert.equal(pagesOf(back, 'output').length, 0);
  assert.deepEqual(ext.external, { system: 'CaseWorks', fields: [keys.name, keys.dob, keys.rent], copy: { format: 'csv', header: true } });
  assert.deepEqual(ext.required, [keys.name]);
  assert.equal(ext.formId, form.id);
  assert.ok(!validateFlow(back).some((i) => i.pageId === ext.id), 'nothing to make');
});

test('a library form with external refuses an address, a fill profile or a confirmation, and a bad format', () => {
  const fields = { a: { label: 'A' } };
  const base = { id: 'x', name: 'X', version: 'v1', fields: [{ key: 'a' }], external: { system: 'CaseWorks' } };
  assert.deepEqual(validateForm(base, fields), []);
  assert.ok(validateForm({ ...base, url: 'https://x.test/' }, fields).some((e) => /"url" can’t be on a form in an external application/.test(e)));
  assert.ok(validateForm({ ...base, fill: 'fill/x' }, fields).some((e) => /"fill" can’t/.test(e)));
  assert.ok(validateForm({ ...base, confirmation: { match: 'https://x.test/*', refPattern: 'x' } }, fields).some((e) => /"confirmation" can’t/.test(e)));
  assert.ok(validateForm({ ...base, external: { system: 'x', copy: { format: 'xml' } } }, fields).some((e) => /external\.copy/.test(e)));
  assert.ok(validateForm({ ...base, external: { system: 'x'.repeat(61) } }, fields).some((e) => /"external" must be/.test(e)));
  assert.ok(validateForm({ ...base, external: 'CaseWorks' }, fields).some((e) => /"external" must be/.test(e)));
});

test('steps.json checks an external step: a bad key, an empty list, a value twice, an unknown format', () => {
  const fields = { a: { label: 'A' } };
  assert.deepEqual(externalErrors({ fields: ['a', 'ref'] }, fields), []);
  assert.ok(externalErrors({ fields: ['nope'] }, fields).some((e) => /nope, which isn’t a field/.test(e)));
  assert.ok(externalErrors({ fields: [] }, fields).some((e) => /at least one/.test(e)));
  assert.ok(externalErrors({ fields: ['a', 'a'] }, fields).some((e) => /twice/.test(e)));
  assert.ok(externalErrors({ fields: ['a'], copy: { format: 'xml' } }, fields).some((e) => /copy must be/.test(e)));
  assert.ok(externalErrors({ fields: ['a'], system: 7 }, fields).some((e) => /application’s name/.test(e)));
  assert.deepEqual(externalErrors(null, fields), ['needs the values it takes']);
  const doc = { schema: 'powerloader-steps/4', steps: [{ id: 's', name: 'S', role: 'external', text: '', external: { fields: ['zz'] } }] };
  assert.ok(validateSteps(doc, fields).some((e) => /the external application step takes zz/.test(e)));
});

test('export and import keep the step, cleaned, and the systems marked external', () => {
  const { flow, page, keys } = housingFlow();
  flow.external = ['caseworks'];
  const doc = JSON.parse(JSON.stringify(exportFlow(flow)));
  assert.deepEqual(doc.external, ['caseworks']);
  const p = doc.pages.find((x) => x.id === page.id);
  p.external.fields.push('notAField', keys.name, '<script>');
  p.external.system = 'y'.repeat(100);
  p.external.copy.format = 'xml';
  const back = importFlow(doc);
  const ext = pagesOf(back, 'external')[0];
  assert.deepEqual(ext.external.fields, [keys.name, keys.dob, keys.rent, 'ref'], 'only the flow’s fields and ref, once each');
  assert.equal(ext.external.system.length, 60);
  assert.deepEqual(ext.external.copy, { format: 'tsv', header: true }, 'an unknown format is tab-separated');
  assert.deepEqual(ext.required, [keys.name]);
  assert.deepEqual(back.external, ['caseworks']);
});

test('the Templates tab lists it as a form, its application where a host would be, nothing to test', () => {
  const { flow, keys } = housingFlow();
  const { templates } = templatesOf({ flows: [flow] });
  const t = templates.find((x) => x.kind === 'form');
  assert.ok(t);
  assert.equal(t.system, 'CaseWorks');
  assert.equal(t.host, 'CaseWorks');
  assert.equal(t.address, '');
  assert.equal(t.tested, true);
  assert.equal(t.required, 1);
  assert.deepEqual(t.values.map((v) => v.key), [keys.name, keys.dob, keys.rent, 'ref']);
});

test('a case: the step is to do, then done once entered, and its form submitted as the caseworker says', async () => {
  const { flow, page, keys } = housingFlow();
  const can = startable(flow);
  assert.equal(can.ok, true, can.reason);
  const { files } = compileFlow(flow);
  const lib = indexLibrary({ files }, { approvedHosts: [] });
  const c = newCase(lib, Object.keys(lib.forms), { ref: 'CM-1' });
  const step = lib.steps.find((s) => s.id === page.id);
  assert.equal(stepStatus(c, step, lib), 'todo');
  assert.deepEqual(nextStepAction(c, lib), { kind: 'external', label: 'Entered in CaseWorks', stepId: page.id });

  const copied = [];
  globalThis.browser = { runtime: { getURL: (p) => p } };
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { copied.push(t); } } }, configurable: true });
  const { renderCaseTab } = await import('../../extension/sidebar/caseview.js');
  const context = { data: { case: c, settings: {}, lib }, lib, ui: { view: {}, page: { url: 'about:blank' }, info: null }, act: { render: () => {}, refresh: () => {}, openUrl: () => {}, update: async (fn) => { fn(c, lib); } } };
  const render = () => drawBox(renderCaseTab(context), document.body);
  let body = render();
  assert.match(body.textContent, /Enter these in CaseWorks/);
  assert.deepEqual([...body.querySelectorAll('[data-key^=ext-row-]')].map((r) => r.dataset.key), [`ext-row-${keys.name}`, `ext-row-${keys.dob}`, `ext-row-${keys.rent}`, 'ext-row-ref'], 'in the form’s order');
  const done = () => body.querySelector('[data-key=step-external-done]');
  assert.equal(done().textContent, 'Entered in CaseWorks');
  assert.equal(done().disabled, true, 'the required name is missing');
  assert.match(body.textContent, /The form needs the Full name/);

  setManual(c, keys.name, 'Ana Kowalska');
  setManual(c, keys.dob, '3 Mar 1990');
  setManual(c, keys.rent, '£1,234.5');
  body = render();
  assert.equal(done().disabled, false);
  assert.equal(body.querySelector(`[data-key=ext-value-${keys.dob}]`).textContent, '03/03/1990', 'shown as it is copied');
  body.querySelector(`[data-key=ext-copy-${keys.rent}]`).click();
  assert.equal(body.querySelector(`[data-key=ext-copy-${keys.rent}]`).getAttribute('aria-label'), 'Copy Weekly rent');
  body.querySelector('[data-key=ext-copy-all]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(copied, ['1234.50', 'Full name,Date of birth,Weekly rent,Case reference\r\nAna Kowalska,03/03/1990,1234.50,CM-1']);
  // Another format for one copy: not saved in the flow.
  const as = body.querySelector('[data-key=ext-copy-as]');
  as.value = 'labelled';
  as.dispatchEvent(new window.Event('change'));
  body = render();
  body.querySelector('[data-key=ext-copy-all]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(copied[2], 'Full name: Ana Kowalska\r\nDate of birth: 03/03/1990\r\nWeekly rent: 1234.50\r\nCase reference: CM-1');
  assert.equal(step.external.copy.format, 'csv');

  done().click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(stepStatus(c, step, lib), 'done');
  assert.equal(c.submitted[step.formId]?.how, 'reported', 'its form is submitted as the caseworker says');
  assert.ok(c.log.some((e) => e.activity === 'enter_in_external' && e.detail === page.name));
  assert.ok(c.log.some((e) => e.activity === 'copy_values' && e.detail === `${page.name}: 4 values`));
  assert.ok(!/Kowalska|1234|1990/.test(JSON.stringify(c.log)), 'the log has no values');
});
