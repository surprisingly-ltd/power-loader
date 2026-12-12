// Flows: authoring the forms a case fills and the pages it clips from, with no library, on the demo pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import {
  addField, addPage, applyFormAnswer, applyPageAnswer, bindJsonPage, bindPage, compileFlow, contract, exportBlocked, exportFlow, fieldKey, flowLib, flowReady,
  guessType, importFlow, mapPick, newFlow, pageOf, pagesOf, removeField, removePage, setField, validateFlow,
  applyStepsAnswer, flowSnapshot, renamePage, setEmail, setStepText, setStepWhen,
} from '../../extension/lib/flows.js';
import { judgeFillTest, judgeTest, picksOf, recordTest, testedNow } from '../../extension/lib/drafts.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { buildRequest, runTask } from '../../extension/lib/ai/tasks.js';
import { registerPresenter } from '../../extension/lib/ai/boundary.js';
import { effectiveSettings } from '../../extension/lib/privacy-detect.js';
import { procedureGuidance, draftFromProcedure } from '../../extension/lib/procedures.js';

const E = globalThis.PowerLoaderExtract;
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const base = 'http://localhost:8787/demo/';
const pageDoc = (file) => new JSDOM(read(`demo/${file}`), { url: base + file }).window.document;
globalThis.browser = { runtime: { getURL: (p) => p } };
globalThis.fetch = async (p) => new Response(read(`extension/${p}`));
const codes = (issues) => issues.map((i) => i.code);

// The DHP form's boxes, as the agent describes them.
const dhp = pageDoc('dhp.html');
// A box or value by CSS, as a /2 locator (what the picker and describeForm give for a box with no label to use).
const at = (css) => `page.locator('${css}')`;
const boxes = [...dhp.querySelectorAll('input:not([type=hidden]), textarea, select')].map((el) => ({ selector: at(`#${el.id}`), label: dhp.querySelector(`label[for="${el.id}"]`)?.textContent.trim(), tag: el.localName }));
const fillProbe = (doc, draft) => Object.fromEntries(picksOf(draft).map(({ box }) => [box, E.probe(doc, box, { profile: draft.profile })]));
const pageProbe = (doc, draft) => Object.fromEntries(Object.entries(draft.profile.fields).map(([k, s]) => [k, E.probe(doc, s, { profile: draft.profile })]));

const files = {};
function rentFlow() {
  const flow = newFlow({ name: 'Rent arrears help', guidance: 'Fill the DHP form with the landlord and arrears from the rent account.' });
  const out = pagesOf(flow, 'output')[0];
  const inp = pagesOf(flow, 'input')[0];
  bindPage(flow, out.id, { url: `${base}dhp.html?x=1`, title: 'Discretionary housing payment' });
  bindPage(flow, inp.id, { url: `${base}rent-account-1042.html`, title: 'Maria Kowalska: rent account', values: ['Maria Kowalska'] });
  Object.assign(files, { [out.id]: 'dhp.html', [inp.id]: 'rent-account-1042.html' });
  const landlord = addField(flow, { label: 'Landlord' });
  const arrears = addField(flow, { label: 'Rent arrears', type: 'money' });
  const reason = addField(flow, { label: 'Reason', manual: true });
  mapPick(out, landlord, at('#d-landlord'));
  mapPick(out, arrears, at('#d-arrears'));
  mapPick(out, reason, at('#d-reason'));
  mapPick(inp, landlord, "page.valueFor('Landlord')");
  mapPick(inp, arrears, "page.valueFor('Arrears')", { filter: 'number' });
  return { flow, out, inp };
}

function testAll(flow) {
  const lib = flowLib(flow);
  for (const p of flow.pages) {
    const file = files[p.id];
    const doc = pageDoc(file);
    const t = p.role === 'output' ? judgeFillTest(p.draft, fillProbe(doc, p.draft), { url: base + file, lib }) : judgeTest(p.draft, pageProbe(doc, p.draft), { url: base + file, lib, pageValues: ['Maria Kowalska', 'Harbour Homes Ltd'] });
    recordTest(p.draft, t);
  }
}

test('a new flow has one form to fill and one page to clip, and keeps at least one of each', () => {
  const flow = newFlow();
  assert.deepEqual(flow.pages.map((p) => p.role), ['output', 'input']);
  assert.throws(() => removePage(flow, flow.pages[0].id), /at least one form to fill/);
  const more = addPage(flow, 'input');
  assert.equal(more.name, 'Page to clip 2');
  assert.ok(removePage(flow, more.id));
  assert.deepEqual(codes(validateFlow(flow)), ['no-name', 'unbound', 'unbound']);
});

test('field keys and types come from the name, and a field is defined once', () => {
  assert.equal(fieldKey('Date of birth'), 'dateOfBirth');
  assert.equal(fieldKey('Date of birth', { dateOfBirth: {} }), 'dateOfBirth2');
  assert.equal(fieldKey('2nd line'), 'f2ndLine');
  assert.deepEqual(['Date of birth', 'NI number', 'Monthly rent (£)', 'Postcode', 'Landlord', 'Current employer', 'Rent arrears', 'Weekly pay'].map(guessType), ['date', 'nino', 'money', 'postcode', 'text', 'text', 'money', 'money']);
  assert.deepEqual(['Award reference', 'Payment ref', 'Award (£)', 'Local reference rent'].map(guessType), ['text', 'text', 'money', 'money'], 'a reference is no amount');
  const flow = newFlow();
  const a = addField(flow, { label: 'Landlord' });
  assert.equal(addField(flow, { label: 'landlord' }), a, 'the same label is the same field');
  assert.throws(() => addField(flow, { label: ' ' }), /needs a name/);
});

test('binding a page records its address and never names it after a person', () => {
  const { flow, out, inp } = rentFlow();
  assert.equal(out.url, `${base}dhp.html`, 'the query is dropped');
  assert.equal(out.name, 'Discretionary housing payment');
  assert.equal(out.draft.kind, 'fill');
  assert.equal(inp.name, 'Page to clip 1', 'the title held a value from the page');
  assert.equal(inp.draft.kind, 'extract');
  assert.equal(inp.url, `${base}rent-account-{ref}.html`, 'the link pattern hides the record');
  assert.ok(!E.matchUrl(inp.draft.profile.match, `${base}dhp.html`), 'the form isn’t taken for a page to clip');
  assert.ok(E.matchUrl(inp.draft.profile.match, `${base}rent-account-2077.html`));
  assert.deepEqual(out.required, ['landlord', 'rentArrears', 'reason'], 'a form’s fields start required');
  assert.ok(flow.fields.reason.manual);
});

test('a flow is checked at each stage: untested pages, ungathered fields, then ready; it compiles to a valid library', () => {
  const { flow, out, inp } = rentFlow();
  let issues = validateFlow(flow);
  assert.deepEqual(codes(issues), ['untested', 'untested']);
  testAll(flow);
  assert.ok(testedNow(out.draft) && testedNow(inp.draft));
  issues = validateFlow(flow);
  assert.deepEqual(issues, []);
  assert.ok(flowReady(issues));
  // A required field no page gathers is an error that the AI can help with; the caseworker typing it fixes it too.
  const nino = addField(flow, { label: 'NI number', type: 'nino' });
  mapPick(out, nino, at('#d-nino'));
  testAll(flow);
  issues = validateFlow(flow);
  const missing = issues.find((i) => i.code === 'not-gathered');
  assert.equal(missing.level, 'error');
  assert.deepEqual(missing.keys, [nino]);
  assert.ok(missing.ai);
  setField(flow, nino, { manual: true });
  assert.deepEqual(validateFlow(flow), []);
  // A page that reads something no form uses gets a warning.
  const tenancy = addField(flow, { label: 'Tenancy type' });
  mapPick(inp, tenancy, "page.valueFor('Tenancy type')");
  testAll(flow);
  assert.deepEqual(codes(validateFlow(flow)), ['not-used']);
  // Unless something other than a form uses it: an email, or a step's condition.
  const mail = addPage(flow, 'email');
  setEmail(mail, { to: 'team@example.org', subject: 'Tenancy', body: 'The tenancy is {tenancyType}.' });
  assert.deepEqual(codes(validateFlow(flow)), [], 'an email uses it');
  removePage(flow, mail.id);
  setField(flow, tenancy, { options: ['Secure', 'Assured'] });
  setStepWhen(out, { field: tenancy, is: 'equals', value: 'Secure' });
  assert.deepEqual(codes(validateFlow(flow)), [], 'a condition uses it');
  setStepWhen(out, null);
  assert.deepEqual(codes(validateFlow(flow)), ['not-used']);
  removeField(flow, tenancy);
  assert.equal(inp.draft.profile.fields.tenancyType, undefined);
  // The compiled files are a library set the library's own checks accept.
  const { files, hosts } = compileFlow(flow);
  assert.deepEqual(hosts, ['localhost:8787']);
  const lib = indexLibrary({ files }, { approvedHosts: hosts });
  assert.deepEqual(lib.problems, []);
  const form = lib.forms['discretionary-housing-payment'];
  assert.deepEqual(form.fields, [{ key: 'landlord', required: true }, { key: 'rentArrears', required: true }, { key: 'reason', required: true }, { key: nino, required: true }]);
  assert.equal(form.fill, 'fill/discretionary-housing-payment');
  assert.equal(lib.fill[0].schema, 'powerloader-profile/2');
  assert.deepEqual(lib.fill[0].fields.find((f) => f.target === at('#d-arrears')), { target: at('#d-arrears'), value: 'CaseData.rentArrears' });
  assert.equal(lib.profiles[0].fields.rentArrears, "page.valueFor('Arrears') | number");
  assert.equal(lib.fields.rentArrears.section, 'Rent arrears help');
  // The extracted value passes the field's validator, as a clip would.
  assert.equal(E.extract(pageDoc('rent-account-1042.html'), lib.profiles[0], { baseUrl: `${base}rent-account-1042.html` }).data.landlord, 'Harbour Homes Ltd');
});

test('a failing field and a profile holding page values are errors; a leak blocks export', () => {
  const { flow, inp } = rentFlow();
  mapPick(inp, 'landlord', "page.getByText('Harbour Homes Ltd')");
  testAll(flow);
  const issues = validateFlow(flow);
  assert.ok(issues.some((i) => i.code === 'leaks'));
  assert.ok(exportBlocked(issues));
  mapPick(inp, 'landlord', at('#nothing-here'));
  testAll(flow);
  const broken = validateFlow(flow).find((i) => i.code === 'broken');
  assert.deepEqual([broken.key, broken.ai], ['landlord', true]);
  assert.match(broken.text, /Matches nothing on this page/);
});

test('export and import: the file carries the flow and its library files, and pages come back untested', () => {
  const { flow } = rentFlow();
  testAll(flow);
  const body = exportFlow(flow);
  assert.equal(body.schema, 'powerloader-flow/1');
  assert.deepEqual(Object.keys(body.files).sort(), ['fields.json', 'forms/discretionary-housing-payment.json', 'profiles/fill/discretionary-housing-payment.json', 'profiles/pages/localhost/page-to-clip-1.json', 'steps.json']);
  assert.deepEqual(body.problems, []);
  assert.doesNotMatch(JSON.stringify(body), /Kowalska/);
  const back = importFlow(JSON.parse(JSON.stringify(body)));
  assert.notEqual(back.id, flow.id);
  assert.equal(back.name, 'Rent arrears help');
  assert.deepEqual(Object.keys(back.fields), Object.keys(flow.fields));
  assert.deepEqual(back.pages.map((p) => p.draft.profile.fields), flow.pages.map((p) => p.draft.profile.fields));
  assert.deepEqual(codes(validateFlow(back)), ['untested', 'untested']);
  assert.throws(() => importFlow({ schema: 'powerloader-profile/1' }), /isn’t a Power Loader flow file/);
});

test('a page’s reveal rules are part of its template: compiled, exported, imported, and checked', () => {
  const { flow, inp } = rentFlow();
  inp.draft.profile.reveal = [{ selector: '#history', addClass: ['acc--open'] }];
  testAll(flow);
  const body = exportFlow(flow);
  const file = Object.entries(body.files).find(([p]) => p.startsWith('profiles/pages/'))[1];
  assert.deepEqual(file.reveal, [{ selector: '#history', addClass: ['acc--open'] }]);
  assert.deepEqual(body.problems, []);
  const back = importFlow(JSON.parse(JSON.stringify(body)));
  assert.deepEqual(back.pages.find((p) => p.role === 'input').draft.profile.reveal, inp.draft.profile.reveal);
  // A rule that would do anything else is a problem in the compiled library, like any bad template.
  inp.draft.profile.reveal = [{ selector: '#history', click: true }];
  testAll(flow);
  assert.match(exportFlow(flow).problems.join(' '), /reveal\[0\]: "click" isn’t allowed/);
});

test('every flow has steps: one with no instructions, links or pages to visit compiles to a step for each page', () => {
  const { flow, out, inp } = rentFlow();
  testAll(flow);
  assert.ok(flow.pages.every((p) => !p.step?.text && !p.step?.links?.length));
  const { steps } = compileFlow(flow).files['steps.json'];
  assert.deepEqual(steps.map((s) => [s.id, s.role, s.text]), [[inp.id, 'input', ''], [out.id, 'output', '']], 'pages in the caseworker’s order, with empty text');
});

test('the AI’s answers: form fields join the contract, own picks stay, unknown boxes are dropped', () => {
  const { flow, out, inp } = rentFlow();
  const r = applyFormAnswer(flow, out.id, { fields: [
    { box: at('#d-landlord'), key: 'landlordName', label: 'Landlord', type: 'text' }, // the author mapped it already
    { box: at('#d-dob'), key: 'dob', label: 'Date of birth', type: 'date' },
    { box: at('#d-postcode'), key: 'post', label: 'rent arrears' }, // same label as a field the flow has
    { box: at('#invented'), key: 'x', label: 'Invented' },
    { box: at('#d-uc'), key: 'uc', label: 'Universal Credit', typed: true, required: false },
  ] }, boxes);
  assert.equal(r.added, 2, 'Date of birth and Universal Credit');
  assert.deepEqual(r.dropped, [at('#d-landlord'), at('#invented')]);
  const picks = out.draft.picks;
  assert.equal(picks.find((p) => p.box === at('#d-landlord')).by, 'you');
  assert.deepEqual(picks.find((p) => p.box === at('#d-dob')), { box: at('#d-dob'), key: 'dob', by: 'ai', check: true });
  assert.equal(picks.find((p) => p.box === at('#d-postcode')).key, 'rentArrears');
  assert.ok(flow.fields.uc.manual);
  assert.ok(!out.required.includes('uc'));
  applyPageAnswer(inp, { landlord: at('h1'), dob: "page.valueFor('Date of birth')" }, { only: ['dob'] });
  assert.equal(inp.draft.profile.fields.landlord, "page.valueFor('Landlord')", 'the author’s pick stays');
  assert.equal(inp.draft.profile.fields.dob, "page.valueFor('Date of birth')");
  assert.ok(contract(flow).find((c) => c.key === 'dob').gathered.length);
});

test('a form’s next page mapped by the AI keeps the boxes made on the page before; parts of one value share its key', () => {
  const { flow, out } = rentFlow();
  const page1 = [{ selector: '#day', label: 'Day' }, { selector: '#month', label: 'Month' }];
  applyFormAnswer(flow, out.id, { fields: [
    { box: '#day', key: 'dob', label: 'Date of birth', type: 'date' }, { box: '#month', key: 'dob', label: 'Date of birth', type: 'date' },
  ] }, page1);
  assert.deepEqual(out.draft.picks.filter((p) => p.by === 'ai').map((p) => [p.box, p.key]), [['#day', 'dob'], ['#month', 'dob']]);
  const employer = { fields: [{ box: '#employer', key: 'employer', label: 'Employer', type: 'text' }] };
  const u1 = `${base}dhp.html?x=1`;
  const u2 = `${base}dhp.html?x=1&page=2`;
  const page2 = [{ selector: '#employer', label: 'Employer' }];
  // Page 2 (after Continue, at another address) has other boxes. Page 1's were never found by a test: replaced.
  let r = applyFormAnswer(flow, out.id, employer, page2, { url: u2 });
  assert.deepEqual(out.draft.picks.filter((p) => p.by === 'ai').map((p) => p.box), ['#employer']);
  assert.deepEqual(r.kept, []);
  const remap = () => applyFormAnswer(flow, out.id, { fields: [{ box: '#day', key: 'dob', label: 'Date of birth', type: 'date' }, { box: '#month', key: 'dob', label: 'Date of birth', type: 'date' }] }, page1);
  remap();
  // Found by page 1's test (at u1, which the template's match takes, and which showed none of page 2's boxes): kept
  // on page 2, and said so (their finds carry over).
  r = applyFormAnswer(flow, out.id, employer, page2, { url: u2, passed: { [u1]: ['#day', '#month'] } });
  assert.deepEqual(out.draft.picks.filter((p) => p.by === 'ai').map((p) => p.box), ['#day', '#month', '#employer']);
  assert.deepEqual(r.kept, ['#day', '#month']);
  // Found only on this same address: not another page of the form, so replaced.
  remap();
  r = applyFormAnswer(flow, out.id, employer, page2, { url: u1, passed: { [u1]: ['#day', '#month'] } });
  assert.deepEqual(out.draft.picks.filter((p) => p.by === 'ai').map((p) => p.box), ['#employer']);
  // Found on an address the template's match doesn't take (another page altogether): replaced.
  remap();
  r = applyFormAnswer(flow, out.id, employer, page2, { url: u2, passed: { [`${base}other.html`]: ['#day', '#month'] } });
  assert.deepEqual(r.kept, []);
  // Found at an address that also showed a box of this page (the same page, or another record of it): replaced.
  remap();
  r = applyFormAnswer(flow, out.id, employer, page2, { url: u2, passed: { [u1]: ['#day', '#month', '#employer'] } });
  assert.deepEqual(r.kept, []);
});

test('✦ for a form to fill sends the guidance and the boxes, never typed values, and keeps only real boxes', async () => {
  registerPresenter(async () => true);
  const flow = newFlow({ name: 'Test', guidance: 'Collect the landlord and the arrears.' });
  addField(flow, { label: 'Landlord' });
  const lib = flowLib(flow);
  const form = { controls: boxes.map((b) => ({ ...b, current: 'typed by the caseworker' })), groups: [] };
  const context = { known: [], patterns: [], settings: effectiveSettings(), identifierTypes: {}, model: { ready: true, required: false } };
  const calls = [];
  const completeFn = async (payload) => { calls.push(payload); return JSON.stringify({ name: 'DHP', fields: [
    { box: at('#d-landlord'), key: 'landlord', label: 'Landlord', type: 'text', required: true },
    { box: at('#d-arrears'), key: 'arrears', label: 'Arrears', type: 'money' },
    { box: at('#nope'), key: 'x', label: 'X' },
    { box: at('#d-first'), key: 'firstName', label: `<redacted:first_name|ref:${payload.ns}.1>` },
  ] }); };
  const out = await runTask('flowForm', { form, title: 'DHP', url: `${base}dhp.html`, guidance: flow.guidance }, { lib, context: () => context, config: {}, completeFn });
  const sent = calls[0].messages[1].content;
  assert.match(sent, /^Guidance from the flow's author:\nCollect the landlord and the arrears\./);
  assert.match(sent, /"key":"landlord"/);
  assert.doesNotMatch(JSON.stringify(calls[0].messages), /typed by the caseworker/);
  assert.match(calls[0].messages[0].content, /You help an author build a Power Loader flow/);
  assert.deepEqual(out.fields.map((f) => f.box), [at('#d-landlord'), at('#d-arrears')]);
  assert.deepEqual(out.dropped, [at('#nope'), at('#d-first')]);
  assert.equal(out.fields[1].type, 'money');
  // The page profile request carries the guidance as its own part, so it is previewed and redacted too.
  const req = buildRequest('profile', { html: '<p>x</p>', url: `${base}rent-account-1042.html`, title: 'Rent', document: new JSDOM('').window.document, keys: ['landlord'], guidance: flow.guidance }, { lib, system: '' });
  assert.equal(req.parts[0].id, 'guidance');
});

test('a flow from a library form copies its fill profile and the pages that read its fields, counted as tested', async () => {
  const { demoLibrary } = await import('./helpers/library.js');
  const lib = demoLibrary();
  const { flowFromLibrary, startable, flowSet } = await import('../../extension/lib/flows.js');
  const flow = flowFromLibrary(lib, ['dhp']);
  assert.equal(flow.name, 'Discretionary housing payment');
  const [form] = pagesOf(flow, 'output');
  assert.deepEqual([form.formId, form.form.version, form.url], ['dhp', 'v2', lib.forms.dhp.url]);
  assert.ok(form.required.includes('nino') && !form.required.includes('tenancyStart'));
  assert.deepEqual(pagesOf(flow, 'input').map((p) => p.profileId).sort(), ['biv/employment', 'biv/income', 'cm/case', 'cm/client-record', 'harbour-homes/rent-account', 'harbour-homes/tenancy', 'messages/referral']);
  // The client record reads more than DHP needs, so its copy keeps only DHP's fields and needs a test here.
  const client = pagesOf(flow, 'input').find((p) => p.profileId === 'cm/client-record');
  assert.equal(client.draft.profile.fields.email, undefined);
  assert.equal(client.draft.tested, null);
  assert.ok(flow.fields.nino.identity === 'strong' && flow.fields.nino.accepts.includes('nino'), 'library definitions are kept');
  assert.ok(flow.fields.reason.manual);
  // Its files are a valid library with the form as published; a case can start from it.
  const can = startable(flow);
  assert.ok(can.ok, can.reason);
  assert.deepEqual(can.formIds, ['dhp']);
  assert.deepEqual(can.untested.sort(), ['Case', 'Client record', 'Employment and income', 'Employment and income record', 'Harbour Homes tenancy', 'Referral', 'Rent account']);
  assert.ok(testedNow(form.draft), 'the published fill profile counts as tested until it is changed');
  const set = flowSet(flow, { hash: 'abc123', base: lib });
  assert.match(set.commit, /^flow-[0-9a-f]+-abc123$/);
  const flowLibrary = indexLibrary(set);
  assert.deepEqual(flowLibrary.problems, []);
  assert.equal(flowLibrary.forms.dhp.version, 'v2');
  assert.deepEqual(flowLibrary.forms.dhp.confirmation, lib.forms.dhp.confirmation);
  assert.ok(flowLibrary.fill[0].fields.some((f) => f.target === "page.locator('#d-nino')" && f.value === 'CaseData.nino'));
  assert.ok(flowLibrary.privacy, 'the library’s privacy patterns come along');
  assert.deepEqual([...new Set(validateFlow(flow).filter((i) => i.level === 'error').map((i) => i.code))], ['untested']);
  // A new flow with nothing made can't start a case.
  assert.match(startable(newFlow({ name: 'x' })).reason, /Make a form to fill first/);
});

test('templatesOf: the demo library’s pages and forms, each with the flows that use it, copies gathered and compared', async () => {
  const { templatesOf, libraryFlow, pagesOf: pages } = await import('../../extension/lib/flows.js');
  const { demoLibrary } = await import('./helpers/library.js');
  const lib = demoLibrary();
  const { templates, notInFlow } = templatesOf({ lib });
  const by = (kind, id) => templates.find((t) => t.kind === kind && t.id === id);
  const names = (t) => [...new Set(t.uses.map((u) => u.flowName))].sort();
  assert.deepEqual(templates.filter((t) => t.kind === 'form').map((t) => t.id).sort(), ['coc', 'dhp', 'hsr', 'rsr']);
  assert.deepEqual(names(by('form', 'dhp')), ['Discretionary housing payment']);
  assert.deepEqual(names(by('page', 'cm/client-record')), ['Change of circumstances', 'Discretionary housing payment', 'Housing support referral']);
  // The two rent support review flows share their case, tenancy and income templates, unchanged.
  for (const id of ['cm/case', 'harbour-homes/tenancy', 'biv/income']) {
    assert.deepEqual(names(by('page', id)), ['Rent support review', 'Rent support review (messages as data)'], id);
    assert.equal(by('page', id).differs, false, id);
  }
  assert.equal(by('page', 'cm/case').uses[0].stepNumber, 2);
  // The six messages a fetch step fetches are one template, at the step that fetches them.
  assert.equal(by('page', 'messages/message').uses.length, 6);
  assert.ok(by('page', 'messages/message').uses.every((u) => u.stepNumber === 6));
  // A page to visit, an email and a fetch step aren't templates.
  for (const step of ['Choose a case', 'Ask the client for a missing reference', 'Customer messages', 'Deal with each referral', 'Tell the income team']) assert.ok(!templates.some((t) => t.name === step), step);
  assert.equal(by('page', 'cm/client-record').from, 'library');
  // A copy changed in one flow on this computer differs, and says how.
  const mine = libraryFlow(lib, 'flows/rent-support-review.flow.json');
  mine.id = 'f-mine';
  mine.name = 'My review';
  delete pages(mine, 'input').find((p) => p.profileId === 'cm/case').draft.profile.fields.email;
  const withMine = templatesOf({ lib, flows: [mine] });
  const cs = withMine.templates.find((t) => t.kind === 'page' && t.id === 'cm/case');
  assert.equal(cs.differs, true);
  assert.match(cs.differences.join(' '), /My review differs from .*: the values it reads/);
  // A library form no flow uses is "Not in a flow"; so are pages no flow clips.
  const noCoc = { ...lib, flows: lib.flows.filter((f) => f.name !== 'Change of circumstances') };
  assert.ok(templatesOf({ lib: noCoc }).notInFlow.some((x) => x.kind === 'form' && x.id === 'coc'));
  assert.ok(notInFlow.some((x) => x.kind === 'page' && x.id === 'cm/case-notes'));
  assert.ok(!notInFlow.some((x) => x.id === 'messages/inbox-message'), 'a page only a fetch step reads isn’t offered on its own');
});

test('a step’s condition: written on its page, compiled, exported and imported, and checked', async () => {
  const { setStepWhen, journeyOf: order } = await import('../../extension/lib/flows.js');
  const { flow, out, inp } = rentFlow();
  testAll(flow);
  const key = Object.keys(flow.fields)[0];
  setStepWhen(out, { field: key, is: 'present' });
  assert.deepEqual(out.step.when, { field: key, is: 'present' });
  const step = compileFlow(flow).files['steps.json'].steps.find((s) => s.id === out.id);
  assert.deepEqual(step.when, { field: key, is: 'present' });
  assert.deepEqual(codes(validateFlow(flow)).filter((c) => c === 'when-bad'), []);
  const back = importFlow(JSON.parse(JSON.stringify(exportFlow(flow))));
  assert.deepEqual(back.pages.find((p) => p.role === 'output').step.when, { field: key, is: 'present' });
  // A field the flow doesn't have; the first step; the step that chooses the case: each a problem, with a fix.
  setStepWhen(out, { field: 'nope', is: 'missing' });
  assert.match(validateFlow(flow).find((i) => i.code === 'when-bad').text, /nope, which isn’t a field of this flow/);
  setStepWhen(out, null);
  assert.equal(out.step.when, undefined);
  setStepWhen(order(flow)[0], { field: key, is: 'missing' });
  assert.match(validateFlow(flow).find((i) => i.code === 'when-bad').text, /the first step can’t depend on the case/);
  setStepWhen(order(flow)[0], null);
  const queue = addPage(flow, 'guide');
  bindPage(flow, queue.id, { url: `${base}cases.html`, title: 'Cases' });
  flow.journey = [inp.id, queue.id, out.id];
  queue.choose = { label: 'Choose a case', next: out.id };
  setStepWhen(queue, { field: 'ref', is: 'missing' });
  assert.ok(validateFlow(flow).some((i) => i.code === 'when-bad' && /chooses the case is always needed/.test(i.text) && i.pageId === queue.id));
});

test('a condition on a value, and a list of conditions: kept, compiled to steps.json, exported, imported, and checked', async () => {
  const { setStepWhen, removeCondition, journeyOf: order } = await import('../../extension/lib/flows.js');
  const { validateSteps } = await import('../../extension/lib/journey.js');
  const { flow, out, inp } = rentFlow();
  const risk = addField(flow, { label: 'Risk level', manual: true, options: ['Low', 'Medium', 'High'] });
  testAll(flow);
  const equals = { field: risk, is: 'equals', value: 'High' };
  const list = [{ field: 'landlord', is: 'present' }, equals];
  const roundTrip = (want) => {
    assert.deepEqual(out.step.when, want);
    assert.deepEqual(codes(validateFlow(flow)).filter((c) => c === 'when-bad'), []);
    const { files } = compileFlow(flow);
    assert.deepEqual(files['steps.json'].steps.find((st) => st.id === out.id).when, want, 'steps.json carries it');
    assert.deepEqual(validateSteps(files['steps.json'], files['fields.json'].fields), [], 'and the library’s check accepts it');
    const back = importFlow(JSON.parse(JSON.stringify(exportFlow(flow))));
    assert.deepEqual(back.pages.find((p) => p.role === 'output').step.when, want, 'export and import carry it');
  };
  setStepWhen(out, equals);
  roundTrip(equals);
  setStepWhen(out, list);
  roundTrip(list);
  // One condition is kept on its own, more as a list; an eleventh is dropped, as is a shape that isn't a condition.
  setStepWhen(out, [equals]);
  assert.deepEqual(out.step.when, equals);
  setStepWhen(out, Array.from({ length: 12 }, () => ({ field: 'landlord', is: 'present' })));
  assert.equal(out.step.when.length, 10);
  // Only the first ten are looked at: an eleventh isn't kept even when one before it is dropped.
  setStepWhen(out, [...Array.from({ length: 10 }, () => ({ field: 'landlord', is: 'among' })), { field: 'landlord', is: 'present' }]);
  assert.equal(out.step.when, undefined);
  setStepWhen(out, [{ field: 'landlord', is: 'among' }, { field: '', is: 'present' }, null, { field: 'landlord', is: 'missing', extra: true }]);
  assert.deepEqual(out.step.when, { field: 'landlord', is: 'missing' });
  setStepWhen(out, []);
  assert.equal(out.step.when, undefined);
  // Import keeps only the shape, as setStepWhen() does: an equals value is kept as text, for validateFlow() to judge.
  const doc = JSON.parse(JSON.stringify(exportFlow(flow)));
  doc.pages.find((p) => p.role === 'output').step.when = [{ field: risk, is: 'equals', value: 5, more: 1 }, { field: 'landlord', is: 'sometimes' }];
  assert.deepEqual(importFlow(doc).pages.find((p) => p.role === 'output').step.when, { field: risk, is: 'equals', value: '5' });

  // validateFlow(): an equals value that isn't an option, a field without options, a field the flow doesn't
  // have; each a problem with a fix that takes off that condition only.
  const problems = () => validateFlow(flow).filter((i) => i.code === 'when-bad');
  setStepWhen(out, { field: risk, is: 'equals', value: 'Severe' });
  assert.match(problems()[0].text, /needed only when the case’s Risk level is Severe, which isn’t one of its options \(Low, Medium, High\)/);
  setStepWhen(out, { field: 'landlord', is: 'equals', value: 'Harbour Homes' });
  assert.match(problems()[0].text, /needed only when the case’s Landlord is Harbour Homes, but Landlord has no options to choose from/);
  setStepWhen(out, { field: 'ref', is: 'equals', value: 'CM-1' });
  assert.match(problems()[0].text, /but the case reference has no options/);
  setStepWhen(out, { field: 'constructor', is: 'missing' });
  assert.match(problems()[0].text, /needed only when the case lacks constructor, which isn’t a field of this flow/);
  setStepWhen(out, [{ field: 'landlord', is: 'present' }, { field: 'nope', is: 'equals', value: 'High' }, equals]);
  assert.equal(problems().length, 1);
  assert.match(problems()[0].text, /needed only when the case’s nope is High, which isn’t a field of this flow/);
  assert.equal(problems()[0].when, 1);
  assert.equal(compileFlow(flow).files['steps.json'].steps.find((st) => st.id === out.id).when, undefined, 'a bad condition isn’t compiled');
  removeCondition(out, problems()[0].when);
  assert.deepEqual(out.step.when, [{ field: 'landlord', is: 'present' }, equals]);
  // The first step, or the one that chooses the case, can't have any.
  setStepWhen(order(flow)[0], list);
  assert.match(validateFlow(flow).find((i) => i.code === 'when-bad' && i.pageId === order(flow)[0].id).text, /the first step can’t depend on the case/);
  assert.equal(inp.id, order(flow)[0].id);
});

test('a form’s rules on amounts and values: compiled when they fit the form’s fields, the rest left out', async () => {
  const { flow, out } = rentFlow();
  testAll(flow);
  out.form = { rules: [
    { field: 'rentArrears', below: 100000, message: 'Too much' },
    { field: 'rentArrears', above: 0 },
    { field: 'landlord', equals: 'Harbour Homes Ltd' },
    { field: 'rentArrears', before: 'today' },
    { field: 'landlord', below: 5 },
    { field: 'rentArrears', below: '100' },
    { field: 'rentArrears', below: 5, above: 'x' },
    { field: 'nope', above: 1 },
    { field: 'rentArrears', above: 0, below: 100000, id: 'r1' },
  ] };
  const { files, hosts } = compileFlow(flow);
  const form = Object.entries(files).find(([k]) => k.startsWith('forms/'))[1];
  assert.deepEqual(form.rules, [...out.form.rules.slice(0, 4), out.form.rules.at(-1)], 'kept: what the library’s validateForm() accepts');
  const lib = indexLibrary({ files }, { approvedHosts: hosts });
  assert.deepEqual(lib.problems, [], 'the library’s check accepts what is compiled');
  // Export and import keep the form's rules as they are.
  assert.deepEqual(importFlow(JSON.parse(JSON.stringify(exportFlow(flow)))).pages.find((p) => p.role === 'output').form.rules, out.form.rules);
});

// ------------------------------------------------------------------ flows drafted from a procedure

const claimReview = () => JSON.parse(read('fixtures/procedures/valid/claim-review.json'));
// The claim review drafted by rule, its form and page made on the demo pages.
function draftedFlow() {
  const { flow } = draftFromProcedure(claimReview(), { from: 'file' });
  const out = pageOf(flow, 'p-s9');
  const inp = pageOf(flow, 'p-s3');
  bindPage(flow, out.id, { url: `${base}dhp.html`, title: 'Discretionary housing payment' });
  bindPage(flow, inp.id, { url: `${base}rent-account-1042.html`, title: 'Rent account' });
  mapPick(out, 'claimAmount', at('#d-rent'));
  mapPick(inp, 'claimAmount', "page.valueFor('Monthly rent')");
  flow.fields.claimAmount.bound = { page: inp.id, label: 'Monthly rent' };
  flow.procedure.notNeeded = ['s10'];
  return { flow, out, inp };
}

test('a flow drafted from a procedure keeps its procedure keys through export and import, and the file has no copy of the procedure', () => {
  const { flow } = draftedFlow();
  const file = JSON.parse(JSON.stringify(exportFlow(flow)));
  assert.deepEqual(file.procedure, { id: 'claim-review', version: '4', name: 'Claim review', from: 'file', notNeeded: ['s10'] });
  const back = importFlow(file, { keepIds: true });
  assert.deepEqual(back.procedure, file.procedure, 'the link comes back; the copy stays on the computer that made it');
  for (const p of flow.pages) {
    const q = pageOf(back, p.id);
    assert.deepEqual(q.procedure, p.procedure, p.id);
    assert.equal(q.drafted, p.drafted, p.id);
  }
  assert.equal(pageOf(back, 'p-s1').drafted, true, 'a page not changed since it was drafted');
  assert.equal(pageOf(back, 'p-s9').drafted, undefined, 'made on its page: changed');
  assert.deepEqual(back.fields, flow.fields, 'procedure, drafted and bound on fields');
  assert.deepEqual(pageOf(back, 'p-s9').form.rules, [{ field: 'claimAmount', below: 100000, procedure: 's5' }]);
  // Junk in a file is dropped, not kept.
  const junk = structuredClone(file);
  junk.procedure.notNeeded = ['ok', 3, 'not ok!'];
  junk.pages[0].procedure = ['s1', { x: 1 }, 's1'];
  junk.pages[0].drafted = 'yes';
  junk.fields.claimAmount.bound = { page: 3 };
  junk.fields.claimAmount.procedure = 'not an id!';
  const j = importFlow(junk, { keepIds: true });
  assert.deepEqual(j.procedure.notNeeded, ['ok']);
  assert.deepEqual([j.pages[0].procedure, j.pages[0].drafted], [['s1'], undefined]);
  assert.deepEqual(j.fields.claimAmount, { label: 'Claim amount', type: 'money', drafted: true });
  assert.equal(importFlow({ ...file, procedure: { id: 'no good!' } }).procedure, undefined);
  // The link counts for "changed since it was exported"; the copy doesn't.
  const before = flowSnapshot(flow);
  flow.procedure.notNeeded = [];
  assert.notEqual(flowSnapshot(flow), before);
  flow.procedure.notNeeded = ['s10'];
  flow.procedure.doc.name = 'Changed';
  assert.equal(flowSnapshot(flow), before);
});

test('compileFlow() leaves the procedure keys out of the library files it writes', () => {
  const { flow } = draftedFlow();
  const { files, hosts } = compileFlow(flow);
  const keys = new Set();
  const walk = (v) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); } };
  walk(files);
  for (const k of ['procedure', 'drafted', 'bound']) assert.ok(!keys.has(k), k);
  const form = Object.entries(files).find(([k]) => k.startsWith('forms/'))[1];
  assert.deepEqual(form.rules, [{ field: 'claimAmount', below: 100000 }], 'the rule is compiled, without where it came from');
  assert.deepEqual(files['fields.json'].fields.claimAmount, { section: 'Claim review', label: 'Claim amount', type: 'money' });
  assert.deepEqual(indexLibrary({ files }, { approvedHosts: hosts }).problems, []);
});

test('a drafted page or field stays marked as drafted until the person changes it', () => {
  const { flow } = draftFromProcedure(claimReview());
  const changes = [
    ['p-s1', (p) => setStepText(p, 'New words')],
    ['p-s7', (p) => setStepWhen(p, null)],
    ['p-s8', (p) => renamePage(p, 'Fraud')],
  ];
  for (const [id, fn] of changes) { fn(pageOf(flow, id)); assert.equal(pageOf(flow, id).drafted, undefined, id); }
  assert.equal(pageOf(flow, 'p-s3').drafted, true, 'the others are as drafted');
  bindPage(flow, 'p-s3', { url: `${base}rent-account-1042.html`, title: 'Rent account' });
  assert.equal(pageOf(flow, 'p-s3').drafted, undefined, 'made on its page');
  const json = draftFromProcedure(claimReview()).flow;
  bindJsonPage(json, 'p-s3', { url: 'https://cases.example/api/claims/1042' });
  assert.equal(pageOf(json, 'p-s3').drafted, undefined, 'made as data from an address');
  setField(flow, 'claimAmount', { label: 'Amount claimed' });
  assert.deepEqual(flow.fields.claimAmount, { label: 'Amount claimed', type: 'money', procedure: 'claimAmount' });
  assert.equal(flow.fields.dateReceived.drafted, true);
});

test('✦ for a drafted page sends its procedure steps as a part of their own, before the guidance', () => {
  const { flow } = draftFromProcedure(claimReview());
  const lib = flowLib(flow);
  const text = procedureGuidance(flow, pageOf(flow, 'p-s3'));
  const profile = buildRequest('profile', { html: '<p>x</p>', url: `${base}rent-account-1042.html`, title: 'Rent', document: new JSDOM('').window.document, keys: ['claimAmount'], guidance: flow.guidance, procedure: text }, { lib, system: '' });
  assert.deepEqual(profile.parts.slice(0, 2).map((p) => [p.id, p.label]), [['procedure', 'Procedure steps for this page'], ['guidance', 'Flow guidance']]);
  assert.equal(profile.parts[0].text, text);
  const sent = profile.compose({ procedure: 'STEPS', guidance: 'GUIDE', meta: 'M', html: 'H' })[1].content;
  assert.match(sent, /^Procedure steps for this page:\nSTEPS\n\nGuidance from the flow's author:\nGUIDE\n\n/);
  const form = buildRequest('flowForm', { form: { controls: boxes, groups: [] }, title: 'Form', url: `${base}dhp.html`, procedure: procedureGuidance(flow, pageOf(flow, 'p-s9')) }, { lib, system: '' });
  assert.equal(form.parts[0].id, 'procedure');
  assert.match(form.parts[0].text, /- Claim amount: key claimAmount, money/);
  assert.match(form.compose({ procedure: 'STEPS', meta: 'M', form: 'F' })[1].content, /^Procedure steps for this page:\nSTEPS\n\nFields the flow already has/);
  // No procedure, no part, and the request is as before.
  assert.equal(buildRequest('flowForm', { form: { controls: boxes, groups: [] }, title: 'Form', url: `${base}dhp.html`, procedure: '' }, { lib, system: '' }).parts[0].id, 'meta');
  // The prompts say what the part is.
  for (const p of ['flow-form', 'profile']) assert.match(read(`extension/prompts/${p}.md`), /procedure steps for this page/, p);
});

test('✦ Write the steps from the guidance may propose equals conditions and lists, checked as whenErrors() checks them, never replacing one', async () => {
  const flow = newFlow({ name: 'Risk', guidance: 'Tell the safeguarding lead only when the risk is High and there is a landlord.' });
  const [out, inp] = [pagesOf(flow, 'output')[0], pagesOf(flow, 'input')[0]];
  const email = addPage(flow, 'email');
  const visit = addPage(flow, 'guide');
  addField(flow, { label: 'Risk level', key: 'riskLevel', options: ['Low', 'High'], manual: true });
  addField(flow, { label: 'Landlord' });
  registerPresenter(async () => true);
  const ctx = { known: [], patterns: [], settings: effectiveSettings(), identifierTypes: {}, model: { ready: true, required: false } };
  const pages = [out, inp, email, visit].map((p) => ({ id: p.id, role: p.role, name: p.name, url: '' }));
  let sent;
  const reply = { steps: [
    { page: email.id, text: 'Tell the lead.', when: [{ field: 'riskLevel', is: 'equals', value: 'High' }, { field: 'landlord', is: 'present' }] },
    { page: visit.id, text: 'Check.', when: { field: 'riskLevel', is: 'equals', value: 'high' } },
    { page: out.id, text: 'Fill.', when: { field: 'riskLevel', is: 'equals', value: 'Low' } },
    { page: inp.id, text: 'Clip.', when: Array.from({ length: 11 }, () => ({ field: 'landlord', is: 'present' })) },
  ] };
  const res = await runTask('flowSteps', { guidance: flow.guidance, pages }, { lib: flowLib(flow), context: () => ctx, config: {}, completeFn: async (payload) => { sent = payload.messages[1].content; return JSON.stringify(reply); } });
  assert.match(sent, /Names with options, for "is": "equals" \(the value must be one of the options exactly\): riskLevel \(Risk level\): "Low", "High"/);
  assert.deepEqual(res.steps.map((s) => s.when ?? null), [
    [{ field: 'riskLevel', is: 'equals', value: 'High' }, { field: 'landlord', is: 'present' }],
    null, // not one of the options exactly
    { field: 'riskLevel', is: 'equals', value: 'Low' },
    null, // more than 10
  ]);
  assert.deepEqual(res.steps.map((s) => s.text), ['Tell the lead.', 'Check.', 'Fill.', 'Clip.'], 'the words are kept when a condition is dropped');
  // Applied: a condition the person set is never replaced, nor are their words.
  setStepWhen(out, { field: 'landlord', is: 'missing' });
  setStepText(inp, 'My own words');
  assert.equal(applyStepsAnswer(flow, res.steps), 3);
  assert.deepEqual(email.step.when, [{ field: 'riskLevel', is: 'equals', value: 'High' }, { field: 'landlord', is: 'present' }]);
  assert.deepEqual(out.step.when, { field: 'landlord', is: 'missing' });
  assert.equal(inp.step.text, 'My own words');
  // A field gone by the time the answer comes is checked again: the condition is left out.
  const flow2 = structuredClone(flow);
  delete flow2.fields.riskLevel;
  const e2 = pageOf(flow2, email.id);
  setStepWhen(e2, null);
  applyStepsAnswer(flow2, res.steps);
  assert.equal(e2.step.when, undefined);
});
