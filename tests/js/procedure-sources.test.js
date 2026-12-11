// Where a procedure's steps are written (a step's optional `url`): a flow made from the procedure works out each
// page's addresses from its copy of the procedure (pageSources()), steps.json carries them to the Case tab
// (`sources`), and validateSteps() checks them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { draftFromProcedure, isStepUrl, pageSources } from '../../extension/lib/procedures.js';
import { compileFlow } from '../../extension/lib/flows.js';
import { MAX_SOURCES, validateSteps } from '../../extension/lib/journey.js';

const root = new URL('../../', import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const doc = readJson('fixtures/procedures/valid/step-urls.json');
const U = 'https://procedures.example/rent-check/';
const { flow } = draftFromProcedure(doc, {});
const page = (id) => flow.pages.find((p) => p.id === id);

test('isStepUrl() takes http and https addresses with a host, and nothing else', () => {
  for (const ok of ['https://a.example/x', 'http://localhost:8787/demo/handbook/x/s1.html', 'HTTPS://A.EXAMPLE', 'https://a.example/x?y=1#z']) assert.ok(isStepUrl(ok), ok);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://a.example/', 'https://', 'https:///x', 'a.example/x', 'https://a.example/a b', ` https://a.example/`, 42, null, `https://a.example/${'x'.repeat(2000)}`]) assert.ok(!isStepUrl(bad), String(bad).slice(0, 40));
});

test('a page’s sources are its steps’ addresses, the checks on its form, and the decision it is under, in the procedure’s order', () => {
  assert.deepEqual(pageSources(flow, page('p-s1')), [{ step: 's1', text: 'Open the case in Case Manager', url: `${U}s1` }]);
  // The form under the decision's Yes: the check that is its rule (s3), the decision (s4), its own step (s5).
  assert.deepEqual(pageSources(flow, page('p-s5')).map((x) => x.step), ['s3', 's4', 's5']);
  assert.deepEqual(pageSources(flow, page('p-s6')).map((x) => x.url), [`${U}s4`, 'http://localhost:8787/demo/handbook/rent-check/s6.html#what-to-say']);
  assert.deepEqual(pageSources(flow, page('p-s7')), [], 'a step with no address has none');
});

test('pageSources() is worked out from the procedure the flow keeps, never stored on the page', () => {
  const f = structuredClone(flow);
  f.procedure.doc.steps[0].url = 'https://procedures.example/moved/s1';
  assert.equal(pageSources(f, f.pages[0])[0].url, 'https://procedures.example/moved/s1', 'a newer copy brings its addresses');
  delete f.procedure.doc.steps[0].url;
  assert.deepEqual(pageSources(f, f.pages[0]), []);
  // One address for several steps is offered once.
  f.procedure.doc.steps[3].url = `${U}s5`;
  assert.deepEqual(pageSources(f, f.pages.find((p) => p.id === 'p-s5')).map((x) => x.step), ['s3', 's4']);
  // A flow from no procedure, or a page from none, has none.
  assert.deepEqual(pageSources({ pages: [] }, { id: 'p', procedure: ['s1'] }), []);
  assert.deepEqual(pageSources(f, { id: 'p' }), []);
  // At most MAX_SOURCES.
  const many = { procedure: { doc: { steps: Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, kind: 'other', text: `Step ${i}`, url: `${U}${i}` })) } } };
  assert.equal(pageSources(many, { procedure: many.procedure.doc.steps.map((s) => s.id) }).length, MAX_SOURCES);
});

test('steps.json carries each page’s sources as { text, url }, and validateSteps() accepts them', () => {
  const steps = compileFlow(flow).files['steps.json'];
  const of = (id) => steps.steps.find((s) => s.id === id);
  assert.deepEqual(of('p-s1').sources, [{ text: 'Open the case in Case Manager', url: `${U}s1` }]);
  assert.equal(of('p-s7').sources, undefined, 'no key when there is no address');
  assert.deepEqual(validateSteps(steps, flow.fields), []);
});

test('validateSteps() refuses sources that aren’t a short list of { text, url } with web addresses', () => {
  const one = (sources) => validateSteps({ schema: 'powerloader-steps/1', steps: [{ id: 'a', name: 'A', role: 'guide', text: '', links: [], sources }] });
  assert.deepEqual(one([{ text: 'Open it', url: 'https://a.example/s1' }]), []);
  for (const bad of ['https://a.example', [{ text: 'x', url: 'javascript:alert(1)' }], [{ url: 'https://a.example' }], [{ text: 'x', url: 'https://a.example/a b' }], Array.from({ length: MAX_SOURCES + 1 }, () => ({ text: 'x', url: 'https://a.example' }))]) {
    assert.equal(one(bad).length, 1, JSON.stringify(bad).slice(0, 60));
  }
});

test('sourceLinks(): one address is one button; more are folded, each step’s words whole with its own button', async () => {
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM('<!DOCTYPE html><body></body>');
  Object.assign(globalThis, { window, document: window.document, Node: window.Node });
  const { sourceLinks } = await import('../../extension/sidebar/sources.js');
  const { rerender } = await import('../../extension/ui/dom.js');
  const region = window.document.body;
  const draw = (v) => { rerender(region, v); return region.firstElementChild; };
  const opened = [];
  const context = { act: { openReference: (url) => opened.push(url), openUrl: () => assert.fail('a reference opens in a new tab') } };
  assert.equal(sourceLinks(context, [], 'k'), null);
  const one = draw(sourceLinks(context, [{ text: 'Open the case', url: `${U}s1` }], 'k'));
  assert.equal(one.tagName, 'BUTTON');
  assert.equal(one.textContent, 'Open in the procedure');
  one.click();
  assert.deepEqual(opened, [`${U}s1`]);
  const long = 'Word '.repeat(300).trim();
  const many = draw(sourceLinks(context, [{ text: 'Check the rent', url: `${U}s3` }, { text: long, url: `${U}s5` }], 'k'));
  assert.equal(many.tagName, 'DETAILS');
  assert.equal(many.querySelector('summary').textContent, 'In the procedure · 2 steps');
  assert.equal(many.querySelectorAll('li')[1].querySelector('span').textContent, long, 'the step’s words whole, never on the button');
  many.querySelector('[data-key="k-1"]').click();
  assert.deepEqual(opened, [`${U}s1`, `${U}s5`]);
  // Where the sidebar has no openReference (a full page), it opens the address as other links do.
  const plain = [];
  draw(sourceLinks({ act: { openUrl: (url) => plain.push(url) } }, [{ text: 'x', url: `${U}s1` }], 'k')).click();
  assert.deepEqual(plain, [`${U}s1`]);
});
