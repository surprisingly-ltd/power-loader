// Blueprints, in real Firefox (docs/plans/blueprints.md, *Tests*): the demo library's blueprints after a real
// sync; a blueprint imported from a real file input; a flow made from the demo's Rent support review by rule, a
// system set from the page in the tab, its form made on the real form page and tested, and a case of it worked
// through a decision both ways, the other branch's step shown as not needed.
import { test, assert, equal, until, query, click, button, go, state } from './harness.js';
import { updateCase } from '../../lib/core.js';

const inPage = async (tab, func, args = []) => (await browser.scripting.executeScript({ target: { tabId: tab.id }, func, args }))[0].result;
const flowOf = async () => ((await state()).flows || []).find((f) => f.blueprint?.id === 'rent-support-review');
const tabNamed = (name) => [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === name);

export async function blueprints() {
  await test('The demo library’s blueprints are listed after a real sync, and one imported from a file', async () => {
    assert(!(await state()).case, 'No case open');
    // On a page no flow has, and once Build has settled: arriving on a page of the open flow opens its editor.
    await go('index.html');
    await click('mode-build');
    await until(async () => document.querySelector('.sb-head.mode-build') && (await state()).settings?.mode === 'build', 'Build mode');
    await new Promise((resolve) => setTimeout(resolve, 300));
    (await until(() => tabNamed('Blueprints'), 'the Blueprints tab')).click();
    await until(() => query('bp-library-rent-support-review') && query('bp-library-change-of-circumstances'), 'the demo blueprints');
    // A file chosen in the real file input, read with the real File API.
    const doc = { schema: 'powerloader-blueprint/1', id: 'firefox-check', name: 'Firefox check', version: '1', steps: [{ id: 's1', kind: 'other', text: 'Look at the case' }] };
    const files = new DataTransfer();
    files.items.add(new File([JSON.stringify(doc)], 'firefox-check.json', { type: 'application/json' }));
    const input = document.getElementById('bp-import');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => /Imported Firefox check version 1/.test(query('bp-import-results')?.textContent || ''), 'imported');
    equal(((await state()).blueprints || []).map((b) => b.id), ['firefox-check'], 'kept on this computer');
    await click('bp-remove-firefox-check');
    button('Remove it', await until(() => document.querySelector('[role=dialog]'), 'remove confirmation')).click();
    await until(async () => !((await state()).blueprints || []).length, 'removed');
  });

  await test('Make a flow from a demo blueprint by rule, make its form on the real page, and work a case through a decision both ways', async () => {
    // Where Case Manager is: the page in the tab, kept as its site and path.
    const cm = await go('cm/case-1001.html');
    await click('bp-open-library-rent-support-review');
    await click('bp-sys-cm-here');
    const address = (await browser.tabs.get(cm.id)).url.split(/[?#]/)[0];
    await until(async () => (await state()).blueprintSystems?.cm === address, 'Case Manager’s address kept');
    // Drafted at once, by rule, and opened at its panel.
    await click('bp-make');
    const made = await until(flowOf, 'the flow made');
    await until(() => query('bp-panel') && document.activeElement === query('bp-panel-title'), 'the panel, with focus');
    assert(/all in the flow/.test(query('bp-steps-title').textContent), 'every step placed');
    equal(made.pages.find((p) => p.id === 'p-s9').url, address, 'a page on Case Manager starts there');
    // Its form, made on the real form page: bound, one box mapped from the page, tested.
    await click('fl-page-p-s36');
    const form = await go('rent-review.html');
    (await until(() => query('fl-bind') && /Use the current form/.test(query('fl-bind').textContent) && query('fl-bind'), 'use the form')).click();
    await until(async () => (await flowOf()).pages.find((p) => p.id === 'p-s36').draft, 'form bound');
    await click('fl-manual');
    (await until(() => query('fl-add'), 'typeahead')).value = 'Monthly rent';
    await click('fl-add-go');
    await until(() => /Now click the box for/.test(document.body.textContent), 'waiting for its box');
    await inPage(form, () => browser.runtime.sendMessage({ type: 'powerloader:picked', selector: '#r-rent', value: '', label: 'Monthly rent (£)' }));
    await until(async () => (await flowOf()).pages.find((p) => p.id === 'p-s36').draft.profile.fields['#r-rent'], 'box mapped');
    await click('fl-test');
    await until(async () => (await flowOf()).pages.find((p) => p.id === 'p-s36').draft.tested?.ok, 'form tested');
    await click('fl-page-done');
    // A case of it: a question the caseworker answers decides which branch's steps are needed.
    await go('index.html');
    await click('fl-try');
    button('Start case', await until(() => document.querySelector('[role=dialog]'), 'start confirmation')).click();
    await until(async () => (await state()).case?.library?.flow?.id === made.id, 'a case of the flow');
    const key = Object.keys(made.fields).find((k) => made.fields[k].blueprint === 's3');
    const row = () => [...document.querySelectorAll('[data-key="steps-rail"] .step-row')].find((r) => r.querySelector('.step-name')?.textContent.includes('Deal with it before the queue'));
    await until(() => /If needed/.test(row()?.textContent || ''), 'If needed until the question is answered');
    // A step is judged once the steps before it are done: the first, a page to visit, is marked done.
    const id = (await state()).case.id;
    await updateCase(id, (c) => { c.steps = { ...c.steps, 'p-s1': { ...c.steps?.['p-s1'], done: true } }; c.manual[key] = 'No'; });
    await until(() => /Not needed/.test(row().textContent), 'not needed for No');
    await updateCase(id, (c) => { c.manual[key] = 'Yes'; });
    await until(() => !/Not needed|If needed/.test(row().textContent), 'needed for Yes');
    button('Discard').click();
    button('Discard case', await until(() => document.querySelector('[role=dialog]'), 'discard confirmation')).click();
    await until(async () => (await state()).case === null, 'case discarded');
  });
}
