// The drive's case run on a page with tabs (tests/tools/assistant-drive/tabs.mjs): each page of the flow at one
// address is clipped with the tab its template reads open, in the flow's order; one that names none, as it opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tabsFor } from '../tools/assistant-drive/tabs.mjs';

const at = 'http://localhost:8830/demo/records/record-*.html*';
const page = (id, fields, match = at) => ({ id, role: 'input', draft: { profile: { match: [match], fields } } });
// As the tenancy records check drive made them: the record on its Identity tab, its Contact tab, its Summary tab.
const flow = {
  journey: ['p-s2', 'p-s3', 'p-s4', 'p-s14'],
  pages: [
    page('p-s14', { agreementDate: "page.locator('#letters tbody tr')" }, 'http://localhost:8830/demo/records/letters-*-*.html*'),
    page('p-s4', { dob: "page.valueFor('Age').locator('abbr').getAttribute('title')" }),
    page('p-s3', { email: "page.getByRole('tabpanel', { name: 'Contact' }).valueFor('Email')" }),
    page('p-s2', { nino: "page.getByRole('tabpanel', { name: 'Identity' }).valueFor('NI number')", phone: "page.getByRole('button', { name: /^Call/ })" }),
    { id: 'p-form', role: 'output', draft: { profile: { match: [at], fields: {} } } },
  ],
};

test('each page at the address, in the flow’s order, with the tab its template names; none named, as it opens', () => {
  assert.deepEqual(tabsFor(flow, 'http://localhost:8830/demo/records/record-1020.html', ['Identity', 'Contact', 'Summary']), ['Identity', 'Contact', null]);
  assert.deepEqual(tabsFor(flow, 'http://localhost:8830/demo/records/letters-1020-3.html', ['Identity']), [null]);
  assert.deepEqual(tabsFor(flow, 'http://localhost:8830/demo/other.html', ['Identity']), [], 'no page of the flow there');
  // A page not made yet isn't clipped.
  const unmade = { ...flow, pages: [...flow.pages, { id: 'p-x', role: 'input', draft: null }] };
  assert.equal(tabsFor(unmade, 'http://localhost:8830/demo/records/record-1.html', ['Identity']).length, 3);
});
