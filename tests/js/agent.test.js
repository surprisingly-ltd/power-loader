// The in-page agent on the demo pages: pick-mode selectors, label lists and probes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { agentOn, agentOnDom } from './helpers/agent.js';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { eventually } from '../tools/test-time.mjs';

// The on-device model, on a cell's text alone, as the real one reads them (review round 6 alone.mjs): a person or an
// organisation found in "Okafor", "Kwame Green", "Beacon Bakery", a company or a person's name; nothing in "Employment",
// "Universal Credit", "Benefit" or "Rent".
const tagsNames = async (t) => (/Okafor|Kwame|Green|Beacon|Bakery|Patel|Kwesi|Amara|Jordan|Gemma|Jackson|Hotels|Ltd|Group|Care|Cafe/.test(t) ? [{ start: 0, end: t.length, label: 'private_person', score: 0.9 }] : []);

test('pick mode offers readable values with selectors that use labels and structure, not values', async () => {
  const a = agentOn('client-1042.html');
  const { candidates } = await a.ask({ type: 'powerloader:pickStart', selected: [] });
  const by = Object.fromEntries(candidates.map((c) => [c.value, c.selector]));
  assert.equal(by.Maria, 'label(First name)');
  assert.equal(by['QQ 12 34 56 C'], 'label(NI number)');
  assert.equal(by['07700 900123'], '#c-phone');
  assert.match(by['Maria Kowalska'], /h1/);
  for (const c of candidates) assert.ok(!c.selector.includes(c.value) || c.value.length < 4, `selector ${c.selector} contains its value`);
  const probe = await a.ask({ type: 'powerloader:probe', profile: { fields: { firstName: by.Maria, nino: by['QQ 12 34 56 C'] } } });
  assert.deepEqual(probe.firstName, { count: 1, value: 'Maria' });
  assert.equal(a.doc.querySelectorAll('[data-powerloader-pick]').length, candidates.length);
  // Synthetic clicks from page scripts are not trusted, so they can't pick anything.
  a.doc.querySelector('[data-powerloader-pick]').dispatchEvent(new a.w.MouseEvent('click', { bubbles: true }));
  assert.equal(a.sent.length, 0);
  await a.ask({ type: 'powerloader:pickStop' });
  assert.equal(a.doc.querySelectorAll('[data-powerloader-pick]').length, 0);
  assert.equal(a.doc.getElementById('powerloader-pick-style'), null);
});

test('labels on the page can be added without a pointer', async () => {
  const a = agentOn('rent-account-1042.html');
  const labels = await a.ask({ type: 'powerloader:labels' });
  const by = Object.fromEntries(labels.map((l) => [l.label, l]));
  assert.deepEqual(by['Monthly rent'], { label: 'Monthly rent', selector: '#tenancy label(Monthly rent)', value: '£725.00' });
  const { candidates } = await a.ask({ type: 'powerloader:pickStart', selected: ['#tenancy label(Arrears)'] });
  assert.ok(candidates.some((c) => c.selector === '#tenancy label(Arrears)' && c.value === '£1,245.60'));
  assert.equal(a.doc.querySelector('[data-powerloader-pick="on"]').textContent, '£1,245.60');
});

// Site rules (docs/plans/site-access-lists.md at v1.1.0): ask() checks the tab's address and sends it as atUrl. The agent
// refuses when the page has moved on since, so a pushState or redirect between the check and the act fails safe.
test('every message that reads, fills, draws or captures refuses when the address changed after the check', async () => {
  const a = agentOn('client-1042.html');
  const checked = a.w.location.href;
  const profile = { fields: { firstName: 'label(First name)' } };
  const msgs = [
    { type: 'powerloader:applies', profiles: [profile] }, { type: 'powerloader:extract', profile }, { type: 'powerloader:capture' },
    { type: 'powerloader:describeForm' }, { type: 'powerloader:probe', profile }, { type: 'powerloader:values' }, { type: 'powerloader:labels' },
    { type: 'powerloader:pageText' }, { type: 'powerloader:highlightPII', text: '', spans: [] }, { type: 'powerloader:pickStart', selected: [] },
    { type: 'powerloader:pickSelected', selected: [] }, { type: 'powerloader:overrideStart' }, { type: 'powerloader:annotate', notes: [] },
    { type: 'powerloader:pickTarget' }, { type: 'powerloader:selectRegion' }, { type: 'powerloader:fill', plan: { items: [] } },
    { type: 'powerloader:previewShow', id: 'x', text: '', spans: [] }, { type: 'powerloader:previewUpdate', id: 'x', spans: [] },
  ];
  // Checked here, and still here (a fragment doesn't count): answered.
  const ok = await a.ask({ type: 'powerloader:extract', profile, atUrl: `${checked}#top` });
  assert.equal(ok.data.firstName, 'Maria');
  // The page moves on with pushState (a single-page app), as a page script could between check and read.
  a.w.history.pushState({}, '', '/demo/finance/ledger.html');
  for (const m of msgs) await assert.rejects(a.ask({ ...m, atUrl: checked }), /The page changed: try again/, m.type);
  // Messages that need no check still work.
  assert.deepEqual(await a.ask({ type: 'powerloader:scroll' }), { x: 0, y: 0 });
});

test('notes drawn for an address are taken away when a single-page app moves to another one', async () => {
  const a = agentOn('rent-account-1042.html');
  const notes = [{ id: 'n1', selector: '#payments', type: 'expanded', style: '', nodes: ['Check the payments'] }];
  const out = await a.ask({ type: 'powerloader:annotate', notes, atUrl: a.w.location.href });
  assert.deepEqual(out.shown, ['n1']);
  assert.equal(a.doc.querySelectorAll('powerloader-note').length, 1);
  a.w.history.pushState({}, '', '/demo/finance/ledger.html');
  // The agent looks for a new address every 400 ms.
  await eventually(() => assert.equal(a.doc.querySelectorAll('powerloader-note').length, 0));
});

// What the assistant would read, shown on the page (sidebar/look.js): drawn over the page in a closed shadow root,
// and a CSS highlight for the tint, so the page's own DOM never changes; taken away, the page is as it was.
function previewOn(page, { highlights = false } = {}) {
  const a = agentOn(page);
  const { w } = a;
  const rect = { left: 10, top: 20, right: 60, bottom: 36, width: 50, height: 16, x: 10, y: 20 };
  w.Range.prototype.getClientRects = function () { return [rect]; };
  w.Range.prototype.getBoundingClientRect = function () { return rect; };
  w.HTMLElement.prototype.getBoundingClientRect = function () { return rect; };
  w.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  w.cancelAnimationFrame = (id) => clearTimeout(id);
  // Reduced motion: drawn at once, put back at once.
  w.matchMedia = (q) => ({ matches: /reduce/.test(q) });
  const roots = [];
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (o) { const r = attach.call(this, o); roots.push(r); return r; };
  let registry = null;
  if (highlights) {
    w.Highlight = class extends Set {};
    registry = new Map();
    w.CSS = { ...(w.CSS || {}), escape: w.CSS?.escape || ((x) => x), highlights: registry };
  }
  return { ...a, roots, registry, layer: () => roots.at(-1) };
}

test('what the assistant would read is drawn over the page, values covered by their placeholders, and the page put back as it was', async () => {
  const a = previewOn('client-1042.html', { highlights: true });
  const before = a.doc.body.innerHTML;
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  const at = (v) => text.indexOf(v);
  const spans = [
    { key: 'k-name', start: at('Maria Kowalska'), end: at('Maria Kowalska') + 14, redact: true, label: 'Name 1', toggle: true },
    { key: 'k-nino', start: at('QQ 12 34 56 C'), end: at('QQ 12 34 56 C') + 13, redact: false, label: 'NI number', toggle: true },
    { key: 'k-mail', start: at('maria.k@example.org'), end: at('maria.k@example.org') + 19, redact: true, label: 'Email 1', toggle: false },
  ];
  assert.ok(spans.every((x) => x.start >= 0), 'the values are in the page’s text');
  // Only the text as read: a page that changed since isn't drawn on.
  await assert.rejects(a.ask({ type: 'powerloader:previewShow', id: 'p1', text: `${text}!`, spans }), /The page changed since it was read/);
  const out = await a.ask({ type: 'powerloader:previewShow', id: 'p1', text, spans });
  assert.deepEqual(out, { shown: 3, tint: 'highlight' });
  await eventually(() => assert.ok([...a.layer().querySelectorAll('.cover')].every((c) => c.classList.contains('on'))));
  assert.equal(a.doc.body.innerHTML, before, 'the page’s own DOM is unchanged');
  assert.ok(a.registry.get('powerloader-read').size > 10, 'its text tinted by a highlight');
  assert.match(a.doc.getElementById('powerloader-preview-style').textContent, /::highlight\(powerloader-read\)/);
  const layer = a.layer();
  const covers = [...layer.querySelectorAll('.cover')];
  assert.deepEqual(covers.map((c) => c.querySelector('b')?.textContent), ['Name 1', '[Email 1]'], 'text covered by its placeholder; a field by its value as sent');
  assert.ok(covers.every((c) => c.classList.contains('on')));
  assert.equal(layer.querySelectorAll('.plain').length, 1, 'sent as written: outlined');
  // Each filled field read is outlined (a list too, read with its options), and each element whose label is read (a
  // nav's aria-label, "(Case Manager)" in the text).
  const labelled = [...a.doc.querySelectorAll('[aria-label], [title]')].filter((e) => text.includes(`(${e.getAttribute('aria-label') || e.getAttribute('title')})`));
  assert.ok(labelled.length >= 2);
  assert.equal(layer.querySelectorAll('.field').length, a.doc.querySelectorAll('input[value]:not([type=checkbox]), textarea, select').length + labelled.length);
  assert.match(layer.querySelector('.banner').textContent, /Highlighted: what the assistant will read/);
  // Only what can be switched answers a click; a page script's click is never trusted.
  assert.ok(covers[0].hasAttribute('data-toggle'));
  assert.ok(!covers[1].hasAttribute('data-toggle'), 'not switchable: not clickable');
  covers[0].dispatchEvent(new a.w.MouseEvent('click', { bubbles: true }));
  // Nor does a page script's click on the page's own text (the person's redacts it): stopped, as the page is paused.
  const h1Click = new a.w.MouseEvent('click', { bubbles: true, cancelable: true });
  a.doc.querySelector('h1').dispatchEvent(h1Click);
  assert.equal(h1Click.defaultPrevented, true);
  assert.equal(a.sent.length, 0);
  // Switched in the sidebar: drawn again.
  assert.equal(await a.ask({ type: 'powerloader:previewUpdate', id: 'other', spans }), false, 'another look’s update is ignored');
  assert.equal(await a.ask({ type: 'powerloader:previewUpdate', id: 'p1', spans: spans.map((x) => ({ ...x, redact: x.key === 'k-nino' ? true : x.redact, label: x.key === 'k-nino' ? 'NI number 1' : x.label })) }), true);
  await eventually(() => assert.deepEqual([...layer.querySelectorAll('.cover b')].map((b) => b.textContent), ['Name 1', 'NI number 1', '[Email 1]']));
  assert.equal(layer.querySelectorAll('.plain').length, 0);
  assert.equal(await a.ask({ type: 'powerloader:previewFocus', id: 'p1', key: 'k-nino' }), true);
  // Let in: the page as it was, the tint and its style gone.
  assert.equal(await a.ask({ type: 'powerloader:previewEnd', id: 'p1', outcome: 'sent' }), true);
  assert.equal(a.doc.querySelector('powerloader-preview'), null);
  assert.equal(a.registry.has('powerloader-read'), false);
  assert.equal(a.doc.getElementById('powerloader-preview-style'), null);
  assert.equal(a.doc.body.innerHTML, before);
});

test('a look on a page that changes: said to the sidebar; a page that moves to another address is put back at once', async () => {
  const a = previewOn('client-1042.html');
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  const out = await a.ask({ type: 'powerloader:previewShow', id: 'p2', text, spans: [] });
  assert.equal(out.tint, 'boxes', 'no highlights here: the tint drawn as boxes');
  assert.ok(a.layer().querySelectorAll('.read').length > 10);
  a.doc.querySelector('h1').textContent = 'Someone else';
  const sent = () => JSON.parse(JSON.stringify(a.sent));
  await eventually(() => assert.deepEqual(sent(), [{ type: 'powerloader:previewChanged', id: 'p2' }]));
  assert.match(a.layer().querySelector('.banner').textContent, /This page changed after it was read/);
  a.w.history.pushState({}, '', '/demo/finance/ledger.html');
  await eventually(() => assert.deepEqual(sent().at(-1), { type: 'powerloader:previewChanged', id: 'p2', gone: true }));
  assert.equal(a.doc.querySelector('powerloader-preview'), null);
});

test('values beside a label are what is treated as personal while authoring; a title or body text is left to the detectors', async () => {
  const a = agentOn('client-1042.html');
  const all = await a.ask({ type: 'powerloader:values' });
  const labelled = await a.ask({ type: 'powerloader:labelledValues' });
  for (const v of ['Maria', 'QQ 12 34 56 C', '07700 900123', 'maria.k@example.org']) assert.ok(labelled.includes(v), v);
  assert.ok(all.includes('Maria Kowalska') && !labelled.includes('Maria Kowalska'), 'the page’s title: left to the detectors');
  assert.ok(labelled.length < all.length);
});

test('while a look is on the page, the page is paused: its buttons, links, forms and keys do nothing, and come back after', async () => {
  const a = previewOn('client-1042.html');
  const said = [];
  const button = a.doc.createElement('button');
  button.textContent = 'Delete case';
  button.addEventListener('click', () => said.push('button'));
  const form = a.doc.createElement('form');
  form.addEventListener('submit', (e) => { e.preventDefault(); said.push('submit'); });
  a.doc.body.append(button, form);
  a.doc.addEventListener('keydown', () => said.push('key'));
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  await a.ask({ type: 'powerloader:previewShow', id: 'p3', text, spans: [] });
  const fire = () => {
    button.dispatchEvent(new a.w.MouseEvent('click', { bubbles: true, cancelable: true }));
    form.dispatchEvent(new a.w.Event('submit', { bubbles: true, cancelable: true }));
    a.doc.body.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  };
  fire();
  assert.deepEqual(said, [], 'nothing on the page heard or did anything');
  await a.ask({ type: 'powerloader:previewEnd', id: 'p3', outcome: 'cancelled' });
  fire();
  assert.deepEqual(said, ['button', 'submit', 'key'], 'put back as it was');
});

// What isn't seen isn't read, its labels with it: in Firefox, tests/tools/visibility-firefox.mjs (jsdom has no layout).
test('a control’s title and aria-label that a request sends are in the text the look shows: an age reads with its date of birth', async () => {
  const { JSDOM } = await import('jsdom');
  const { cleanHtml, parseSnapshot } = await import('../../extension/lib/ai/snapshot.js');
  const flat = (s) => String(s).replace(/\s+/g, ' ').trim();
  for (const page of ['records/record-1010.html', 'client-1042.html']) {
    const a = agentOn(page);
    const { text } = await a.ask({ type: 'powerloader:pageText' });
    const snap = await a.ask({ type: 'powerloader:capture', seen: true });
    const sent = new JSDOM(cleanHtml(parseSnapshot(snap.html, new JSDOM('').window.document), 500000).html).window.document;
    let said = 0;
    for (const el of sent.querySelectorAll('[title],[aria-label]')) {
      for (const at of ['title', 'aria-label']) {
        const v = flat(el.getAttribute(at) || '');
        if (!v) continue;
        said++;
        assert.ok(flat(text).includes(v.replace(/…$/, '')), `${page}: ${el.tagName.toLowerCase()} ${at}="${v}" is sent, so shown`);
      }
    }
    if (page.startsWith('records/')) {
      assert.ok(said > 0);
      assert.match(text, /58 \(Born 09\/10\/1968\)/, 'the age with its date of birth');
      assert.match(text, /\(Call 07700 900037\)/, 'the Call button’s number');
    }
  }
});

test('a table’s safe-looking words go as written with the model ready (R18): the Letters list’s letter names; its dates, and every cell without the model, redacted', async () => {
  const { knownFromLabelled } = await import('../../extension/lib/core.js');
  const { safeCell } = await import('../../extension/lib/privacy-detect.js');
  const a = agentOn('records/letters-1010-2.html');
  const got = await a.ask({ type: 'powerloader:labelledValues', detail: true });
  assert.ok(got.some((v) => v.text === 'Tenancy agreement signed' && v.label === 'Letter' && v.cell));
  const known = (ready) => knownFromLabelled(got, { modelReady: ready }).map((k) => k.text);
  assert.ok(!known(true).includes('Tenancy agreement signed') && !known(true).includes('Offer of tenancy'), 'the letter names: sent as written');
  assert.ok(known(true).includes('12/05/2018'), 'a date: redacted');
  assert.ok(known(false).includes('Tenancy agreement signed'), 'without the model, every cell redacted');
  // The leak check: a template finding the row by its letter's name is no leak; by its date it is.
  const { leakInputsFrom } = await import('../../extension/lib/core.js');
  const { judgeTest, newPageDraft, editPicks } = await import('../../extension/lib/drafts.js');
  const inputs = leakInputsFrom({ values: await a.ask({ type: 'powerloader:values' }), words: await a.ask({ type: 'powerloader:pageWords', detail: true }), detail: got });
  const judge = (sel) => {
    const d = newPageDraft({ url: 'http://localhost:8787/demo/records/letters-1010-2.html', title: 'Letters' });
    editPicks(d, (p) => p.push({ key: 'agreementDate', selector: sel, part: 'all' }));
    return judgeTest(d, { agreementDate: { count: 1, value: '12/05/2018' } }, { url: 'u', lib: null, ...inputs }).leaks;
  };
  assert.deepEqual(judge("page.locator('#letters tbody tr').filter({ hasText: 'Tenancy agreement signed' }).cell({ column: 'Date' })"), []);
  assert.deepEqual(judge("page.locator('#letters tbody tr').filter({ hasText: '28/04/2018' }).cell({ column: 'Date' })"), ['1 value from this page']);
  // A heading that is someone's name isn't one of the page's words; nor is what the template request redacted.
  assert.deepEqual(leakInputsFrom({ values: ['Maria Kowalska', 'Letters'], words: ['Maria Kowalska', 'Letters'] }).pageWords, ['Letters']);
  assert.deepEqual(leakInputsFrom({ words: ['Kowalska'], redacted: ['Kowalska'] }).labelled, ['Kowalska']);
  // Without the model on the template request, a heading isn't the page's word at all; a label still is.
  assert.deepEqual(leakInputsFrom({ words: [{ text: 'Kowalska', heading: true }, { text: 'Rent due', heading: false }], modelReady: false }).pageWords, ['Rent due']);
  // A table's row heading (a household's first names) is a heading too (R3-4).
  const kin = agentOnDom(new JSDOM('<table><tr><th>Amara</th><td>12</td></tr></table><label for="x">Rent due</label><input id="x">', { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' }));
  const kinWords = await kin.ask({ type: 'powerloader:pageWords', detail: true });
  assert.deepEqual(leakInputsFrom({ words: kinWords, modelReady: false }).pageWords, ['Rent due']);
  // Plain strings, as before, are all known.
  assert.deepEqual(knownFromLabelled(['Tenancy agreement signed'], { modelReady: true }).map((k) => k.text), ['Tenancy agreement signed']);
  // Only under a heading for a kind of document or record, and a short phrase: never a free-text or person's
  // column, health, religion, immigration or a safeguarding note (R2-1), whatever the model finds in it.
  for (const [t, l] of [['Offer of tenancy', 'Letter'], ['Rent', 'Charge'], ['Notice to quit', 'Document type'], ['Housing benefit claim', 'Form']]) assert.equal(safeCell(t, l), true, t);
  // Not under a heading that can say what happened to someone (R3-1); a sensitive phrase under none of the headings.
  const SENSITIVE = ['Sectioned', 'HIV positive', 'Domestic abuse', 'Asylum seeker', 'Admitted to ward', 'Refer to social services', 'Child protection', 'Evicted', 'Mental health',
    'Methadone prescription', 'Drug treatment referral', 'Hate crime report', 'Court summons', 'Bankruptcy order', 'Debt relief order', 'Benefit sanction notice', 'Food bank voucher',
    'Eviction notice', 'Possession order', 'CCJ', 'Probation report', 'Police report'];
  for (const l of ['Status', 'Category', 'Type', 'Kind', 'Item', 'Action', 'Stage', 'Outcome']) assert.equal(safeCell('Open', l), false, l);
  const { SAFE_CELL_HEADINGS } = await import('../../extension/lib/privacy-detect.js');
  for (const l of SAFE_CELL_HEADINGS) for (const t of SENSITIVE) assert.equal(safeCell(t, l), false, `${t} / ${l}`);
  for (const [t, l] of [['Flat 3', 'Letter'], ['jo@example.org', 'Letter'], ['Maria Kowalska', 'Letter'], ['Maria de la Cruz', 'Letter'], ['MARIA KOWALSKA', 'Letter'],
    ['Schizophrenia, takes clozapine', 'Detail'], ['Muslim', 'Religion'], ['No recourse to public funds', 'Immigration'], ['Uses a wheelchair', 'Notes'],
    ['Attends Kiln Primary', 'Notes'], ['Lives with violent ex partner, do not visit alone', 'Details'], ['Patel', 'With'], ['maria kowalska', 'Seen by'], ['Amara', 'Who'],
    ['Rose Cottage, Mill Lane', 'Where'], ['Sean', 'Visited'], ['Patel', ''], ['Kiln Primary School', 'School'], ['pending', 'Reason'], ['kitchen', 'Description'],
    ['Do not visit alone, see the note.', 'Letter'], ['a b c d e f g', 'Letter']]) assert.equal(safeCell(t, l), false, `${t} / ${l}`);
});

test('a label whose words are also a table’s cell stays the page’s word: Employment and income, with “Employment” and “Universal Credit” in its History', async () => {
  const { knownFromLabelled, leakInputsFrom, plainAlone } = await import('../../extension/lib/core.js');
  const { detect } = await import('../../extension/lib/privacy-detect.js');
  const { judgeTest, newPageDraft, editPicks } = await import('../../extension/lib/drafts.js');
  const a = agentOn('biv/income-NC-4576.html');
  const got = await a.ask({ type: 'powerloader:labelledValues', detail: true });
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  const words = await a.ask({ type: 'powerloader:pageWords', detail: true });
  // The model on each cell alone (as the real one does: round 6 alone.mjs): nothing in "Employment" or "Universal Credit".
  const alone = await plainAlone(got, { words, scan: tagsNames });
  assert.deepEqual([...alone].sort(), ['Employment', 'Universal Credit'], 'a whole label, or a word of two (not “Benefit”, of “Employer or benefit” only)');
  const knownNow = knownFromLabelled(got, { modelReady: true, words, alone });
  const redactedIn = (modelReady) => detect(text, { known: modelReady ? knownNow : knownFromLabelled(got, { modelReady, words }), patterns: [] }).map((f) => text.slice(text.lastIndexOf('\n', f.start - 1) + 1, text.indexOf('\n', f.end)));
  // With the model ready: the cell "Employment" redacted, never inside the label "Employment status" or the heading;
  // the cell "Universal Credit", also the label of a line, the page's own word. The values beside the labels redacted.
  const ready = redactedIn(true);
  assert.ok(ready.includes('Employment\tBeacon Bakery\t03/11/2023\t07/06/2025'));
  assert.ok(!ready.includes('Employment status') && !ready.includes('Employment and income') && !ready.includes('Universal Credit'), ready.join(' | '));
  assert.ok(ready.includes('Employed (full-time)') && ready.includes('Gemma') && ready.includes('Yes, since 1 Feb 2024'));
  // A first name stays redacted inside a label (a value outside a table).
  const named = knownFromLabelled([{ text: 'Maria', label: 'First name', cell: false }, { text: 'Rent', label: 'Type', cell: true }, { text: '£5', label: 'Maria weekly income', cell: false }], { modelReady: true });
  assert.equal(named.find((k) => k.text === 'Maria').notIn, undefined);
  // Without the model, every value is found wherever it is, as before.
  assert.ok(redactedIn(false).includes('Employment status'));
  // The leak check: the label "Universal Credit" is the page's word, though also a cell; "Employment", a cell the
  // template request redacted, is data; a template id made from the procedure's words ("employment") is no leak.
  const inputs = leakInputsFrom({ values: await a.ask({ type: 'powerloader:values' }), words, detail: got, redacted: ['Employment'], labelWords: knownNow.labelWords });
  const judge = (sel) => {
    const d = newPageDraft({ url: 'http://localhost:8787/demo/biv/income-NC-4576.html', title: 'Note the employment status' });
    editPicks(d, (p) => p.push({ key: 'onUc', selector: sel, part: 'all' }));
    return judgeTest(d, { onUc: { count: 1, value: 'Yes, since 1 Feb 2024' } }, { url: 'u', lib: null, ...inputs }).leaks;
  };
  assert.deepEqual(judge("page.valueFor('Universal Credit')"), []);
  assert.deepEqual(judge("page.valueFor('Employment status')"), []);
  assert.deepEqual(judge("page.locator('#history tr').filter({ hasText: 'Employment' }).first()"), ['1 value from this page']);
  // A label in a name's shape the request redacted (the model took it for a name), or without the model: data.
  for (const opts of [{ redacted: ['Employment', 'Universal Credit'] }, { modelReady: false }]) {
    const d = newPageDraft({ url: 'http://localhost:8787/demo/biv/income-NC-4576.html', title: 'X' });
    editPicks(d, (p) => p.push({ key: 'onUc', selector: "page.valueFor('Universal Credit')", part: 'all' }));
    assert.deepEqual(judgeTest(d, { onUc: { count: 1, value: 'Yes' } }, { url: 'u', lib: null, ...leakInputsFrom({ values: await a.ask({ type: 'powerloader:values' }), words, detail: got, labelWords: knownNow.labelWords, ...opts }) }).leaks, ['1 value from this page'], JSON.stringify(opts));
  }
});

test('a cell in a column of people, or that is no label word of the page, is found inside a heading too (R5-2): “Kwesi benefits”, “Amara school”', async () => {
  const { knownFromLabelled, leakInputsFrom } = await import('../../extension/lib/core.js');
  const { detect } = await import('../../extension/lib/privacy-detect.js');
  const cases = [
    { text: 'Kwesi benefits\nMember\tRelationship\nKwesi\tSon\nType\tAmount\nUniversal Credit\t£300.00', got: [{ text: 'Kwesi', label: 'Member', cell: true }, { text: 'Son', label: 'Relationship', cell: true }, { text: '£300.00', label: 'Amount', cell: true }], words: ['Kwesi benefits', 'Member', 'Relationship', 'Type', 'Amount'], name: 'Kwesi' },
    { text: 'Amara school\nMember\tRelationship\nAmara\tDaughter', got: [{ text: 'Amara', label: 'Member', cell: true }, { text: 'Daughter', label: 'Relationship', cell: true }], words: ['Amara school', 'Member', 'Relationship'], name: 'Amara' },
    // A person's column even when the name is also a label word of the page.
    { text: 'Jordan contact\nJordan contact\tyes\nWho\tWhen\nJordan\t01/02/2026', got: [{ text: 'yes', label: 'Jordan contact', cell: false }, { text: 'Jordan', label: 'Who', cell: true }], words: ['Jordan contact', 'Who', 'When'], name: 'Jordan' },
  ];
  for (const c of cases) {
    const known = knownFromLabelled(c.got, { modelReady: true, words: c.words, alone: new Set([c.name]) });
    assert.equal(known.find((k) => k.text === c.name).notIn, undefined, c.name);
    const found = detect(c.text, { known, patterns: [] }).filter((f) => f.text === c.name);
    assert.equal(found.length, c.text.split(c.name).length - 1, `${c.name}: every place, the heading too`);
    assert.deepEqual(leakInputsFrom({ words: c.words, detail: c.got, labelWords: known.labelWords }).inLabels.values, [], c.name);
  }
});

test('a name in a label goes as written nowhere (R6-1): the model on the cell alone, and columns of people and organisations', async () => {
  const { knownFromLabelled, leakInputsFrom, plainAlone } = await import('../../extension/lib/core.js');
  const { detect } = await import('../../extension/lib/privacy-detect.js');
  const { judgeTest, newPageDraft, editPicks } = await import('../../extension/lib/drafts.js');
  // The reviewer's three (round 6 holder.mjs), each also under a column that isn't one of people.
  const cases = [
    { name: 'Kwame Green', text: 'Kwame Green’s weekly income\t£200.00\nAccount holder\tAmount\nKwame Green\t£40.00', label: 'Kwame Green’s weekly income', column: 'Account holder' },
    { name: 'Okafor', text: 'Okafor household\nOkafor household income\t£300.00\nPayee\tAmount\nOkafor\t£40.00', label: 'Okafor household income', column: 'Payee', heading: 'Okafor household' },
    { name: 'Beacon Bakery', text: 'Beacon Bakery pay\t£250.00\nEmployer\tFrom\nBeacon Bakery\t01/02/2024', label: 'Beacon Bakery pay', column: 'Employer' },
  ];
  for (const c of cases) for (const column of [c.column, 'Type']) {
    const got = [{ text: c.text.split('\t')[1].split('\n')[0], label: c.label, cell: false }, { text: c.name, label: column, cell: true }];
    const words = [c.label, column, ...(c.heading ? [{ text: c.heading, heading: true }] : [])];
    const alone = await plainAlone(got, { words, scan: tagsNames });
    assert.ok(!alone.has(c.name), `${c.name}: the model finds it alone`);
    const known = knownFromLabelled(got, { modelReady: true, words, alone });
    const found = detect(c.text, { known, patterns: [] }).filter((f) => f.text === c.name);
    assert.equal(found.length, c.text.split(c.name).length - 1, `${c.name} under ${column}: every place, the label too`);
    // Even were it taken as a label word, its column says it is someone's.
    if (column === c.column) assert.equal(knownFromLabelled(got, { modelReady: true, words, alone: new Set([c.name]) }).find((k) => k.text === c.name).notIn, undefined, column);
  }
  // The leak check (round 6 leak6.mjs): a text the template request redacted is never the page's word.
  const detail = [{ text: '£300.00', label: 'Okafor household income', cell: false }, { text: 'Okafor', label: 'Payee', cell: true }, { text: '£40.00', label: 'Amount', cell: true }];
  const words = [{ text: 'Okafor household', heading: true }, { text: 'Payee', heading: true }, { text: 'Amount', heading: true }];
  for (const redacted of [['£300.00', 'Okafor', '£40.00'], ['£300.00', '£40.00']]) {
    const d = newPageDraft({ url: 'http://x/', title: 'X' });
    editPicks(d, (p) => p.push({ key: 'inc', selector: "page.valueFor('Okafor household income')", part: 'all' }));
    assert.deepEqual(judgeTest(d, { inc: { count: 1, value: '£300.00' } }, { url: 'u', lib: null, ...leakInputsFrom({ values: ['£300.00', 'Okafor', '£40.00'], words, detail, redacted, modelReady: true }) }).leaks, ['1 value from this page'], redacted.join());
  }
  // A word of one label only (round 7): "Tesco" under "Employer or benefit", the model finding nothing in it alone.
  const tesco = [{ text: '£250.00', label: 'Tesco pay', cell: false }, { text: 'Tesco', label: 'Employer or benefit', cell: true }];
  const tescoWords = ['Tesco pay', 'Employer or benefit'];
  const tescoAlone = await plainAlone(tesco, { words: tescoWords, scan: async () => [] });
  assert.equal(tescoAlone.size, 0, 'not a candidate at all');
  const tescoKnown = knownFromLabelled(tesco, { modelReady: true, words: tescoWords, alone: new Set(['Tesco']) });
  assert.equal(tescoKnown.labelWords.length, 0);
  const tescoText = 'Tesco pay\t£250.00\nEmployer or benefit\tFrom\nTesco\t01/02/2024';
  assert.equal(detect(tescoText, { known: tescoKnown, patterns: [] }).filter((f) => f.text === 'Tesco').length, 2, 'in the label too');
  const td = newPageDraft({ url: 'http://x/', title: 'X' });
  editPicks(td, (p) => p.push({ key: 'inc', selector: "page.valueFor('Tesco pay')", part: 'all' }));
  assert.deepEqual(judgeTest(td, { inc: { count: 1, value: '£250.00' } }, { url: 'u', lib: null, ...leakInputsFrom({ values: ['£250.00', 'Tesco'], words: tescoWords, detail: tesco, redacted: ['£250.00', 'Tesco'], labelWords: tescoKnown.labelWords, modelReady: true }) }).leaks, ['1 value from this page']);
  // Without the model, no cell is a label word.
  assert.equal(knownFromLabelled([{ text: 'Employment', label: 'Type', cell: true }, { text: 'x', label: 'Employment status', cell: false }], { modelReady: false, words: [] }).labelWords.length, 0);
});

// The round 2 drives' Harbour Homes templates (stress runs 3a77b2f), each on the demo page its drive tested it on, with
// what its template request redacted: every value beside a label (core.js labelledKnown()), and the label the model,
// reading the page, took for a name ("Arrears" after "Rent account balance", as the rent-support-review look shows,
// and as the model does alone: review round 8). The flow's words are its procedure's values and the library's fields.
const DRIVEN = {
  'rent-support-review': ['harbour/tenancy-HH-44191.html', 'Housing costs summary', 'localhost/note-the-monthly-rent-the-arrears-the-tenancy-start-date-a', 'http://localhost:8830/demo/harbour/tenancy-{tenancyRef}.html', { firstName: "page.valueFor('Tenant') | regex:^(\\S+)", lastName: "page.valueFor('Tenant') | regex:(\\S+)$", address: "page.valueFor('Property')", postcode: "page.valueFor('Property') | regex:([A-Z]{1,2}[0-9][A-Z0-9]? ?[0-9][A-Z]{2})", tenancyRef: "page.valueFor('Tenancy reference')", monthlyRent: "page.valueFor('Monthly rent') | number", arrears: "page.valueFor('Arrears') | number", tenancyStart: "page.valueFor('Tenancy start') | date", tenancyType: "page.valueFor('Tenancy type')" }, ['Arrears']],
  'council-tax-support': ['harbour/tenancy-HH-39455.html', 'Tenancy details', 'localhost/note-the-tenant-s-name-the-tenancy-start-and-the-monthly-re', 'http://localhost:8830/demo/harbour/tenancy-HH-{ref}.html', { tenantName: "page.locator('#tenancy').valueFor('Tenant')", tenancyStart: "page.locator('#tenancy').valueFor('Tenancy start') | date", monthlyRent: "page.locator('#tenancy').valueFor('Monthly rent') | number" }, ['Tenant', 'Tenancy start', 'Monthly rent']],
  'tenancy-sustainment': ['harbour/tenancy-HH-37571.html', 'Balance at referral', 'localhost/note-the-arrears-and-the-landlord-reference-from-the-rent-ac', 'http://localhost:8830/demo/harbour/tenancy-HH-{ref}.html', { arrears: "page.locator('#balance').valueFor('Arrears') | number", tenancyRef: "page.locator('#tenancy').valueFor('Tenancy reference')" }, ['Arrears']],
};
const procedureDoc = (id) => JSON.parse(readFileSync(new URL(`../../demo/library/procedures/northshire-handbook/${id}.json`, import.meta.url), 'utf8'));
for (const [procedure, [page, name, id, urlPattern, fields, misread]] of Object.entries(DRIVEN)) {
  test(`${procedure}: its drive's template passes the leak check on its page, though the model took a label of it for a name`, async () => {
    const { knownFromLabelled, leakInputsFrom, flowWords } = await import('../../extension/lib/core.js');
    const { judgeTest, newPageDraft } = await import('../../extension/lib/drafts.js');
    const { demoLibrary } = await import('./helpers/library.js');
    const a = agentOn(page);
    const got = await a.ask({ type: 'powerloader:labelledValues', detail: true });
    const words = await a.ask({ type: 'powerloader:pageWords', detail: true });
    const values = await a.ask({ type: 'powerloader:values' });
    const known = knownFromLabelled(got, { modelReady: true, words });
    const knownWords = flowWords({ lib: demoLibrary(), flow: { fields: {}, procedure: { from: 'library', doc: procedureDoc(procedure) } } });
    const d = newPageDraft({ url: `http://localhost:8830/demo/${page}`, title: name });
    Object.assign(d.profile, { schema: 'powerloader-profile/2', id, name, urlPattern, match: [`${urlPattern.replace(/\{[^}]+\}/, '*')}*`], fields });
    for (const label of misread) {
      const judge = (kw) => judgeTest(d, {}, { url: 'u', lib: null, ...leakInputsFrom({ values, words, detail: got, redacted: [...known.map((k) => k.text), label], labelWords: known.labelWords, knownWords: kw, modelReady: true }) }).leaks;
      assert.deepEqual(judge(knownWords), [], `${label}: no leak`);
      assert.deepEqual(judge([]), ['1 value from this page'], `${label}: the drive’s failure, without the flow’s words`);
    }
  });
}

test('a label that is a name or an organisation, redacted whole, stays data: the flow knows no field by it (R8-1)', async () => {
  const { leakInputsFrom, flowWords } = await import('../../extension/lib/core.js');
  const { judgeTest, newPageDraft, editPicks } = await import('../../extension/lib/drafts.js');
  const { demoLibrary } = await import('./helpers/library.js');
  // Neither a field the flow alone has nor a procedure the assistant wrote widens the words (R9-1).
  const knownWords = flowWords({ lib: demoLibrary(), flow: { fields: { jordan: { label: 'Jordan' }, rose: { label: 'Rose household' } }, procedure: { from: 'library', doc: procedureDoc('rent-support-review') } } });
  assert.ok(!knownWords.includes('jordan') && !knownWords.includes('rose'));
  const described = flowWords({ lib: null, flow: { fields: {}, procedure: { from: 'described', doc: { values: [{ id: 'hope', name: 'Hope' }, { id: 'jordan', name: 'Jordan pay' }] } } } });
  assert.deepEqual(described, []);
  for (const [label, value] of [['Jordan', 'Son, 14'], ['Rose', 'Daughter, 9'], ['Hope', 'Partner'], ['Harbour Homes', 'Landlord since 2019'], ['Tesco pay', '£250.00'], ['Okafor household income', '£300.00']]) {
    const got = [{ text: value, label, cell: false }];
    const d = newPageDraft({ url: 'http://x/', title: 'X' });
    editPicks(d, (p) => p.push({ key: 'v', selector: `page.valueFor('${label}')`, part: 'all' }));
    assert.deepEqual(judgeTest(d, { v: { count: 1, value } }, { url: 'u', lib: null, ...leakInputsFrom({ values: [value], words: [{ text: label, heading: true }], detail: got, redacted: [label, value], knownWords, modelReady: true }) }).leaks, ['1 value from this page'], label);
  }
});

// The council-tax-support drive at 72a4156 (round 2, final): "Tenancy figures" failed its leak check with every
// template the assistant made for it, even one finding only the monthly rent. Its request is made here as the
// sidebar makes it (sidebar/flows.js), on the page it was made on, with the model's spans in its HTML as WebGPU
// may read them: "Tenancy HH-39455", around the case's "HH-39455", leaves "Tenancy", a word of three labels.
test('council-tax-support: the drive’s templates pass the leak check, though the model’s span left a word of a label redacted (R10)', async () => {
  const { knownFromLabelled, leakInputsFrom, flowWords } = await import('../../extension/lib/core.js');
  const { judgeTest, newPageDraft } = await import('../../extension/lib/drafts.js');
  const { buildRequest } = await import('../../extension/lib/ai/tasks.js');
  const { prepare, approve, redactedIn, forget } = await import('../../extension/lib/ai/boundary.js');
  const { effectiveSettings, patternsFor } = await import('../../extension/lib/privacy-detect.js');
  const { demoLibrary } = await import('./helpers/library.js');
  const lib = demoLibrary();
  const url = 'http://localhost:8830/demo/harbour/tenancy-HH-39455.html';
  const a = agentOn('harbour/tenancy-HH-39455.html');
  const snap = await a.ask({ type: 'powerloader:capture', seen: true });
  const values = await a.ask({ type: 'powerloader:values' });
  const words = await a.ask({ type: 'powerloader:pageWords', detail: true });
  const detail = await a.ask({ type: 'powerloader:labelledValues', detail: true });
  const known = knownFromLabelled(detail, { modelReady: true, words });
  const request = buildRequest('profile', { html: snap.html, views: [], url, title: 'Tenancy HH-39455', document: a.doc, keys: ['tenantName', 'tenancyStart', 'monthlyRent'], targets: [] }, { lib, system: '' });
  const html = request.parts.find((p) => p.id === 'html').text;
  const span = (t, label, score, from = 0) => { const start = html.indexOf(t, from); assert.ok(start >= 0, t); return { start, end: start + t.length, label, score, text: t }; };
  const modelSpans = { html: [span('Tenancy HH-39455', 'account_number', 0.9, html.indexOf('<h1>')), span('Claire Hall', 'private_person', 1)] };
  const payload = approve(prepare(request, { known, patterns: patternsFor(lib), modelSpans, settings: effectiveSettings({}, {}), identifierTypes: lib.identifierTypes, model: { ready: true, required: false } }));
  const redacted = redactedIn(payload);
  forget(payload);
  assert.ok(redacted.includes('Tenancy') && redacted.includes('HH-39455'), redacted.join(' | '));
  // The drive's flow: its library procedure and fields, as the drive's report has them.
  const flow = { procedure: { id: 'council-tax-support', from: 'library', doc: procedureDoc('council-tax-support') }, fields: Object.fromEntries(['dob', 'nino', 'landlord', 'tenantName', 'tenancyStart', 'monthlyRent', 'employmentStatus', 'currentEmployer', 'weeklyIncome', 'ucClaim', 'ctsRef'].map((k) => [k, {}])) };
  const base = { schema: 'powerloader-profile/2', id: 'localhost/note-the-tenant-s-name-the-tenancy-start-and-the-monthly-re', kind: 'extract', version: 'v1', match: ['http://localhost:8830/demo/harbour/tenancy-HH-*.html*'], urlPattern: 'http://localhost:8830/demo/harbour/tenancy-HH-{ref}.html' };
  const made = [
    ['Tenancy figures', { tenantName: "page.locator('#tenancy').valueFor('Tenant')", tenancyStart: "page.locator('#tenancy').valueFor('Tenancy start') | date", monthlyRent: "page.locator('#tenancy').valueFor('Monthly rent') | number" }],
    ['Housing costs record', { tenantName: "page.locator('#tenancy').valueFor('Tenant')", tenancyStart: "page.locator('#tenancy').valueFor('Tenancy start') | date", monthlyRent: "page.locator('#tenancy').valueFor('Monthly rent') | number" }],
    ['Tenancy rent record', { monthlyRent: "page.locator('#tenancy').valueFor('Monthly rent') | number" }],
  ];
  for (const [name, fields] of made) {
    const d = newPageDraft({ url, title: name });
    Object.assign(d.profile, { ...base, name, fields });
    const judge = (knownWords) => judgeTest(d, {}, { url, lib, ...leakInputsFrom({ values, words, detail, redacted, labelWords: known.labelWords, knownWords, modelReady: true }) }).leaks;
    assert.deepEqual(judge(flowWords({ lib, flow })), [], name);
    assert.deepEqual(judge([]), ['1 value from this page'], `${name}: the drive’s failure, without the flow’s words`);
  }
  // A word of a label the library knows is never exempt when it was redacted as a name (R10-2: a client surnamed
  // Ward, where the library has a field "Ward"); a whole label still is ("Arrears", the model's person: R8-2).
  const [name, fields] = made[0];
  const d = newPageDraft({ url, title: name });
  Object.assign(d.profile, { ...base, name, fields });
  const asNames = (names) => judgeTest(d, {}, { url, lib, ...leakInputsFrom({ values, words, detail, redacted, names, labelWords: known.labelWords, knownWords: flowWords({ lib, flow }), modelReady: true }) }).leaks;
  assert.deepEqual(asNames(['Tenancy']), ['1 value from this page']);
  assert.deepEqual(leakInputsFrom({ values, words, detail, redacted: ['Arrears'], names: ['Arrears'], knownWords: flowWords({ lib, flow }), modelReady: true }).labelled.includes('Arrears'), false);
  // A name the model's span leaves is still data: no field is called by it.
  assert.deepEqual(leakInputsFrom({ values, words, detail: [...detail, { text: '£40.00', label: 'Okafor household income', cell: false }], redacted: ['Okafor'], knownWords: flowWords({ lib, flow }), modelReady: true }).labelled.includes('Okafor'), true);
});

test('a box with a title is drawn as two: its value, then its title, each with its own placeholders', async () => {
  const a = previewOn('client-1042.html');
  a.doc.body.insertAdjacentHTML('beforeend', '<p><input id="pl-t1" value="Zed Okafor" title="Born 01/02/1990"></p>');
  const { text } = await a.ask({ type: 'powerloader:pageText' });
  const at = (v) => text.indexOf(v);
  assert.ok(at('Zed Okafor') >= 0 && at('(Born 01/02/1990)') > at('Zed Okafor'));
  const spans = [
    { key: 'k-zed', start: at('Zed Okafor'), end: at('Zed Okafor') + 10, redact: true, label: 'Name 9', toggle: false },
    { key: 'k-dob', start: at('01/02/1990'), end: at('01/02/1990') + 10, redact: true, label: 'Date 9', toggle: false },
  ];
  await a.ask({ type: 'powerloader:previewShow', id: 'p9', text, spans });
  const labels = [...a.layer().querySelectorAll('.cover b')].map((b) => b.textContent);
  assert.ok(labels.includes('[Name 9]'), labels.join(' | '));
  assert.ok(labels.includes('(Born [Date 9])'), labels.join(' | '));
  await a.ask({ type: 'powerloader:previewEnd', id: 'p9', outcome: 'cancelled' });
});
