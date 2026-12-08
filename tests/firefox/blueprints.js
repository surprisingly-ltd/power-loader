// Blueprints, in real Firefox (docs/plans/blueprints.md, *Tests*): the demo library's blueprints after a real
// sync; a blueprint imported from a real file input; a flow made from the demo's Rent support review by rule, a
// system set from the page in the tab, its form made on the real form page and tested, and a case of it worked
// through a decision both ways, the other branch's step shown as not needed. Then the blueprint assistant on that
// flow, its real bundle in the sidebar against a scripted gateway: the tool-calling check, the start preview
// accepted, a look at the tab refused (nothing of the page sent), a change and a note made.
import { config, test, assert, equal, until, query, click, button, go, state, control, journal } from './harness.js';
import { updateCase } from '../../lib/core.js';
import { AI_ACK } from '../../lib/ai/settings.js';

const inPage = async (tab, func, args = []) => (await browser.scripting.executeScript({ target: { tabId: tab.id }, func, args }))[0].result;
const flowOf = async () => ((await state()).flows || []).find((f) => f.blueprint?.id === 'rent-support-review');
// What a person reads or hears: the sidebar's text, its labels, placeholders and titles, and what is announced.
const seen = () => [document.getElementById('app').textContent, ...[...document.querySelectorAll('#app [aria-label], #app [placeholder], #app [title]')].flatMap((el) => ['aria-label', 'placeholder', 'title'].map((k) => el.getAttribute(k) || '')), document.getElementById('announce')?.textContent || ''].join('\n');
const tabNamed = (name) => [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === name);

export async function blueprints() {
  await test('The demo library’s blueprints are listed after a real sync, and one imported from a file', async () => {
    assert(!(await state()).case, 'No case open');
    // On a page no flow has, and once Build has settled: arriving on a page of the open flow opens its editor.
    await go('index.html');
    await click('mode-build');
    await until(async () => document.querySelector('.sb-head.mode-build') && (await state()).settings?.mode === 'build', 'Build mode');
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Named after the demo library's one source of procedures.
    (await until(() => tabNamed('Northshire Handbook'), 'the procedures’ tab, named after its source')).click();
    await until(() => query('bp-library-rent-support-review') && query('bp-library-change-of-circumstances'), 'the demo blueprints');
    assert(!/blueprint/i.test(seen()), `the word blueprint isn’t seen: ${seen().match(/.{0,80}blueprint.{0,40}/is)?.[0]}`);
    // A file chosen in the real file input, read with the real File API.
    const doc = { schema: 'powerloader-blueprint/1', id: 'firefox-check', name: 'Firefox check', version: '1', steps: [{ id: 's1', kind: 'other', text: 'Look at the case' }] };
    const files = new DataTransfer();
    files.items.add(new File([JSON.stringify(doc)], 'firefox-check.json', { type: 'application/json' }));
    const input = document.getElementById('bp-import');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => /Imported Firefox check version 1/.test(query('bp-import-results')?.textContent || ''), 'imported');
    equal(((await state()).blueprints || []).map((b) => b.id), ['firefox-check'], 'kept on this computer');
    await until(() => tabNamed('Procedures'), 'the tab is Procedures with one imported');
    await click('bp-remove-firefox-check');
    button('Remove it', await until(() => document.querySelector('[role=dialog]'), 'remove confirmation')).click();
    await until(async () => !((await state()).blueprints || []).length, 'removed');
    await until(() => tabNamed('Northshire Handbook'), 'named after the source again');
  });

  await test('Make a flow from a demo blueprint by rule, make its form on the real page, and work a case through a decision both ways', async () => {
    // Where Case Manager is, remembered on this computer from before (the procedure's page doesn't ask).
    const cm = await go('cm/case-1001.html');
    const address = (await browser.tabs.get(cm.id)).url.split(/[?#]/)[0];
    await browser.storage.local.set({ blueprintSystems: { ...(await state()).blueprintSystems, cm: address } });
    await new Promise((resolve) => setTimeout(resolve, 500)); // the sidebar's data has it
    // Drafted at once, by rule, and opened at its panel.
    await click('bp-open-library-rent-support-review');
    assert(!query('bp-systems'), 'no systems asked for before the flow is made');
    await click('bp-make-by-rule'); // the remote AI is off here: drafted without the assistant
    const made = await until(flowOf, 'the flow made');
    await until(() => query('bp-panel') && document.activeElement === query('bp-panel-title'), 'the panel, with focus');
    assert(/all in the flow/.test(query('bp-steps-title').textContent), 'every step placed');
    equal(made.pages.find((p) => p.id === 'p-s9').url, address, 'a page on Case Manager starts there');
    // Set again in the panel from the page in the tab: kept as its site and path.
    await click('bp-sys-cm-change');
    await click('bp-sys-cm-here');
    await until(() => query('bp-sys-cm-known'), 'Case Manager’s address kept');
    equal((await state()).blueprintSystems.cm, address);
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

  await test('The blueprint assistant: the check, the start previewed, a look refused sends nothing of the page, a change and a note', async () => {
    const made = await flowOf();
    const gateway = `${config.base}/gateway/v1`;
    const calls = async () => (await journal()).filter((entry) => entry.path.startsWith('/gateway/'));
    const before = (await calls()).length;
    await browser.storage.session.set({ aiCredential: { baseUrl: gateway, key: 'synthetic-key' } });
    const { settings } = await browser.storage.local.get('settings');
    // The remote AI on, and the on-device model off (it isn't downloaded here, and while used it holds every request).
    await browser.storage.local.set({ settings: { ...settings, aiConsent: AI_ACK, ai: { ...settings.ai, baseUrl: gateway, model: 'synthetic', auth: 'bearer', api: 'openai-completions' }, toolCalling: null, privacy: { ...settings.privacy, useModel: false } } });
    await control({
      gateway: 'script', scriptAt: 0,
      gatewayScript: [
        { json: { choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ id: 'c', type: 'function', function: { name: 'report', arguments: '{"word":"OK"}' } }] } }] } },
        { calls: [{ name: 'look_at_tab', args: { page: 'p-s9' } }] },
        { calls: [{ name: 'mark_typed', args: { value: 'tenancyType' } }, { name: 'write_file', args: { file_path: '/memory/systems/cm.md', content: '# Case Manager\n\nA case is at /demo/cm/case-{id}.html.' } }] },
        { text: 'Done for now.' },
      ],
    });
    try {
      await go('cm/case-1001.html');
      // Back in Build after the case: its Flows tab, at the flow. The header may still show what storage no longer
      // says, so it waits for the two to agree before choosing whether to click.
      const mode = (await state()).settings?.mode === 'build' ? 'build' : 'casework';
      await until(() => document.querySelector(`.sb-head.mode-${mode}`), 'the sidebar showing its mode');
      if (mode !== 'build') await click('mode-build');
      await until(async () => document.querySelector('.sb-head.mode-build') && (await state()).settings?.mode === 'build', 'Build mode');
      (await until(() => tabNamed('Flows'), 'the Flows tab')).click();
      if (!query('bp-panel')) await click(`fl-open-${made.id}`);
      await click('bp-assistant');
      const start = await until(() => document.querySelector('[role=dialog]'), 'the start preview');
      assert(/Rent support review \(procedure rent-support-review, version [^)]*, from Northshire Handbook\)/.test(start.textContent), 'the procedure in the preview, named by its source');
      assert(!/blueprint/i.test(start.textContent), 'the word blueprint isn’t in the preview');
      equal(query('as-title').textContent, '✦ Assistant', 'the pane is the Assistant');
      assert(!/blueprint/i.test(seen()), `the word blueprint isn’t seen in the pane: ${seen().match(/.{0,80}blueprint.{0,40}/is)?.[0]}`);
      button(/^✦ Send /, start).click();
      // The look: cancelled, so the page never leaves.
      const look = await until(() => { const d = document.querySelector('[role=dialog]'); return d && d !== start && /this page/.test(d.textContent) && d; }, 'the look preview')
        .catch((e) => { throw new Error(`${e.message}; the conversation: ${query('as-log')?.textContent}`); });
      button('Cancel', look).click();
      // Without the on-device model, the note is shown before it is kept.
      const keep = await until(() => { const d = document.querySelector('[role=dialog]'); return d && /Keep the assistant’s note/.test(d.textContent) && d; }, 'the note, shown first');
      button('Keep the note', keep).click();
      await until(() => /Done for now/.test(query('as-log')?.textContent || ''), 'the conversation done');
      const sent = (await calls()).slice(before);
      equal(sent.length, 4, 'the check and three turns');
      assert(sent.every((r) => r.authorization === 'Bearer synthetic-key' && r.cookie === ''), 'the key, never a cookie');
      assert(!sent.some((r) => r.body.includes('1001')), 'nothing of the page the person didn’t let in');
      assert(/didn’t let you see the page/.test(sent[2].body), 'the model was told');
      equal((await state()).assistantNotes?.['/memory/systems/cm.md'], '# Case Manager\n\nA case is at /demo/cm/case-{id}.html.', 'the note kept');
      equal((await flowOf()).fields.tenancyType.bound, 'typed', 'the change made');
      await click('as-close');
      await until(() => !query('as-pane'), 'closed');
    } finally {
      await control({ gateway: 'ok', gatewayScript: null, scriptAt: 0 });
      await browser.storage.local.set({ settings });
      await browser.storage.session.remove('aiCredential');
    }
  });

  await test('The blueprint assistant makes a form’s template on the real page: its own preview, the real test, the pane kept above the page’s editor', async () => {
    const made = await flowOf();
    const gateway = `${config.base}/gateway/v1`;
    const calls = async () => (await journal()).filter((entry) => entry.path.startsWith('/gateway/'));
    const before = (await calls()).length;
    await browser.storage.session.set({ aiCredential: { baseUrl: gateway, key: 'synthetic-key' } });
    const { settings } = await browser.storage.local.get('settings');
    await browser.storage.local.set({ settings: { ...settings, aiConsent: AI_ACK, ai: { ...settings.ai, baseUrl: gateway, model: 'synthetic', auth: 'bearer', api: 'openai-completions' }, toolCalling: { baseUrl: gateway, model: 'synthetic', api: 'openai-completions', ok: true, at: '2026-12-04T00:00:00.000Z' }, privacy: { ...settings.privacy, useModel: false } } });
    const answer = { fields: [{ box: '#r-rent', label: 'Monthly rent (£)', key: 'monthlyRent', type: 'money' }] };
    await control({
      gateway: 'script', scriptAt: 0,
      gatewayScript: [
        { text: 'Ready.' },
        { calls: [{ name: 'make_template', args: { page: 'p-s36' } }] },
        { json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] } },
        { text: 'Done.' },
      ],
    });
    const testedBefore = made.pages.find((p) => p.id === 'p-s36').draft.tested?.at;
    try {
      await go('cm/case-1001.html');
      // The last check put its settings back, Casework included. Wait for the sidebar to show them: a click
      // on a header still showing Build does nothing, and Casework then arrives.
      const restored = (await state()).settings?.mode === 'build' ? 'build' : 'casework';
      await until(() => document.querySelector(`.sb-head.mode-${restored}`), 'the sidebar showing the settings put back');
      if (restored !== 'build') await click('mode-build');
      await until(async () => document.querySelector('.sb-head.mode-build') && (await state()).settings?.mode === 'build', 'Build mode');
      (await until(() => tabNamed('Flows'), 'the Flows tab')).click();
      if (query('fl-back') && !query('bp-panel')) await click('fl-back');
      if (!query('bp-panel')) await click(`fl-open-${made.id}`);
      await click('bp-assistant');
      button(/^✦ Send /, await until(() => document.querySelector('[role=dialog]'), 'the start preview')).click();
      await until(() => /Ready\./.test(query('as-log')?.textContent || ''), 'started');
      // The form's page in the tab: Build opens its editor, and the pane stays above it.
      await go('rent-review.html');
      await until(() => query('fl-back') && query('as-pane'), 'the page’s editor, with the pane');
      const box = query('as-message');
      box.value = 'Make the form’s template, please.';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await click('as-send');
      button(/^✦ Send /, await until(() => { const d = document.querySelector('[role=dialog]'); return d && /Your message/.test(d.textContent) && d; }, 'the message’s preview')).click();
      button(/^✦ Send /, await until(() => { const d = document.querySelector('[role=dialog]'); return d && /Work out what this form collects/.test(d.textContent) && d; }, 'the template request’s own preview')).click();
      await until(() => /Done\./.test(query('as-log')?.textContent || ''), 'the conversation done');
      const sent = (await calls()).slice(before);
      equal(sent.length, 4, 'start, message, the template request, its result');
      assert(/Template made for `p-s36`: \d+ fields? found\. The test (passed|failed)/.test(sent[3].body), `the model told how it went: ${sent[3].body.slice(-300)}`);
      const tested = (await flowOf()).pages.find((p) => p.id === 'p-s36').draft.tested;
      assert(tested && tested.at !== testedBefore, 'tested again on the real page');
      assert(query('as-pane'), 'the pane still there');
      await click('as-close');
      await until(() => !query('as-pane'), 'closed');
    } finally {
      await control({ gateway: 'ok', gatewayScript: null, scriptAt: 0 });
      await browser.storage.local.set({ settings });
      await browser.storage.session.remove('aiCredential');
    }
  });
}
