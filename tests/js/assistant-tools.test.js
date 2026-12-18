// The assistant's tools (docs/plans/procedures.md, *Its tools*): each with good arguments, and one test for
// each *Refused when*, on a flow drafted by rule from the demo's Rent support review. And, whatever the arguments,
// that no tool sets a `scan` or `fetch` role, a selector or an address, changes an email, or removes the person's work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindValue, markSometimes, markTyped, mergePages, placeStep, Refusal, setCondition, setRule, splitPage, stepsOff, wordlessDocument, writeDocument, writeEmail, writeSteps, OPERATIONS } from '../../extension/lib/assistant/tools.js';
import { DESCRIBED, coverage } from '../../extension/lib/procedures.js';
import { JSDOM } from 'jsdom';
import { MAX_VIEWS, buildRequest } from '../../extension/lib/ai/tasks.js';
import { procedureGuidance } from '../../extension/lib/procedures.js';
import { setDocument } from '../../extension/lib/flows.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { newFlow, applyStepsAnswer, boundChecked, failedKeys, keepEmailPart, testByKey, setEmail, setField, compileFlow, flowLib, pageOf, renamePage, setStepWhen, validateFlow, exportFlow, importFlow } from '../../extension/lib/flows.js';
import { noteProblem } from '../../extension/lib/assistant/notes.js';
import { closedBackend, filesBackend, notesBackend } from '../../extension/lib/assistant/fs.js';
import { draftOf, RSR } from './helpers/assistant.js';

const refused = (fn, pattern) => assert.throws(fn, (e) => e instanceof Refusal && pattern.test(e.message), `refused with ${pattern}`);
const placeOf = (flow, id) => coverage(flow, flow.procedure.doc).steps.find((s) => s.id === id).place;
const made = (flow, id) => { pageOf(flow, id).draft = { kind: 'page', profile: { fields: {} } }; return flow; };
// Made, with a value its template found.
const found = (flow, id) => { pageOf(flow, id).draft = { kind: 'page', profile: { fields: { x: '#x' } }, picks: [{ key: 'x', selector: '#x', part: 'all' }] }; return flow; };

test('place_step: onto an existing page, or a new one as its kind makes it; a page left empty goes', () => {
  const flow = draftOf();
  assert.match(placeStep(flow, { step: 's46', page: 'p-s9' }), /Step 18 is now on `p-s9`/);
  assert.deepEqual(placeOf(flow, 's46'), { type: 'instructions', pageId: 'p-s9' });
  assert.ok(!pageOf(flow, 'p-s15').procedure.includes('s46'), 'taken off the page it was on');
  assert.ok(pageOf(flow, 'p-s9').step.text.endsWith(RSR.steps.find((s) => s.id === 's46').text), 'its words with it');
  assert.ok(pageOf(flow, 'p-s9').drafted, 'still as drafted');
  // A visit that was a line becomes a page to visit of its own.
  assert.match(placeStep(flow, { step: 's14', page: 'new' }), /new page, `p-s14` \(Page to visit\)/);
  assert.equal(placeOf(flow, 's14').type, 'page');
  // A drafted page whose only step goes is gone.
  placeStep(flow, { step: 's20', page: 'p-s28' });
  assert.equal(pageOf(flow, 'p-s20'), null);
  assert.deepEqual(validateFlow(flow).filter((i) => i.level === 'error' && i.code !== 'no-profile' && !/made|template/.test(i.text)).map((i) => i.code).filter((c) => /when|journey|procedure/.test(c)), []);
});

test('place_step refuses: an unknown step or page; mixing branches; a made page of another role; a field; the person’s page', () => {
  const flow = draftOf();
  refused(() => placeStep(flow, { step: 'nope', page: 'p-s9' }), /no step with that id/);
  refused(() => placeStep(flow, { step: 's46', page: 'p-nope' }), /no page with that id/);
  refused(() => placeStep(flow, { step: 's4', page: 'p-s9' }), /can’t mix branches/);
  refused(() => placeStep(made(flow, 'p-s34'), { step: 's15', page: 'p-s34' }), /template made, and step 15 needs a page to clip/);
  // A step to clip onto a form or an email, made or not: refused; onto a drafted page to go through: it switches.
  refused(() => placeStep(draftOf(), { step: 's15', page: 'p-s36' }), /`p-s36` is a form to fill, and step 15 needs a page to clip/);
  refused(() => placeStep(draftOf(), { step: 's9', page: 'p-s41' }), /`p-s41` is an email to send, and step 9 needs a page to clip/);
  refused(() => placeStep(flow, { step: 's3', page: 'p-s9' }), /is the field `doesTheInboxHaveAReferralThatIsUrgentAnd`, not on a page/);
  renamePage(pageOf(flow, 'p-s15'), 'The rent account');
  refused(() => placeStep(flow, { step: 's46', page: 'p-s9' }), /which the person changed/);
});

test('merge_pages: drafted pages of one system and path become the first, a visit taking the other’s role', () => {
  const flow = draftOf();
  assert.match(mergePages(flow, { pages: ['p-s34', 'p-s36'] }), /`p-s34` is now one page with `p-s36`/);
  const p = pageOf(flow, 'p-s34');
  assert.equal(p.role, 'output');
  assert.deepEqual(p.procedure, ['s34', 's36']);
  assert.ok(p.form.rules.some((r) => r.procedure === 's45'), 'the rule comes with it');
  assert.equal(pageOf(flow, 'p-s36'), null);
  assert.ok(!flow.journey.includes('p-s36'));
  assert.equal(placeOf(flow, 's36').type, 'page');
});

test('merge_pages refuses: fewer than two; other systems or paths; a made page; one the person changed; two roles', () => {
  const flow = draftOf();
  refused(() => mergePages(flow, { pages: ['p-s9'] }), /at least two/);
  refused(() => mergePages(flow, { pages: ['p-s9', 'p-s15'] }), /different systems/);
  refused(() => mergePages(flow, { pages: ['p-s4', 'p-s1'] }), /different answers/);
  refused(() => mergePages(flow, { pages: ['p-s1', 'p-s2', 'p-nope'] }), /no page with that id/);
  refused(() => mergePages(flow, { pages: ['p-s9', 'p-s36'] }), /two roles/);
  refused(() => mergePages(found(draftOf(), 'p-s36'), { pages: ['p-s34', 'p-s36'] }), /template has found values/);
  const changed = draftOf();
  setStepWhen(pageOf(changed, 'p-s34'), null);
  refused(() => mergePages(changed, { pages: ['p-s34', 'p-s36'] }), /changed by the person/);
});

test('split_page: steps move to a new page after it, with its condition', () => {
  const flow = draftOf();
  assert.match(splitPage(flow, { page: 'p-s4', steps: ['s5'] }), /^Step 5 is now on a new page, `p-s5` \(Page to visit\), after `p-s4`/);
  const order = flow.journey;
  assert.equal(order[order.indexOf('p-s4') + 1], 'p-s5');
  assert.deepEqual(pageOf(flow, 'p-s5').step.when, pageOf(flow, 'p-s4').step.when);
  assert.deepEqual(pageOf(flow, 'p-s4').procedure, ['s4']);
  assert.equal(placeOf(flow, 's5').pageId, 'p-s5');
});

test('split_page: the page left behind is what its own steps make it, named after them when its name moved', () => {
  const flow = draftOf();
  const was = { ...pageOf(flow, 'p-s9') };
  assert.equal(was.role, 'input');
  splitPage(flow, { page: 'p-s9', steps: ['s9'] });
  // The work queue (steps 6–8, all go-tos) is a page to visit; the case page (step 9) is the page to clip.
  assert.deepEqual([pageOf(flow, 'p-s9').role, pageOf(flow, 'p-s9').match, pageOf(flow, 'p-s9').name], ['guide', '', 'Then open the work queue.']);
  assert.deepEqual([pageOf(flow, 'p-s9-2').role, pageOf(flow, 'p-s9-2').name], ['input', was.name]);
  // A page whose role a remaining step still gives keeps it, and its name.
  const other = draftOf();
  splitPage(other, { page: 'p-s4', steps: ['s5'] });
  assert.equal(pageOf(other, 'p-s4').name, pageOf(draftOf(), 'p-s4').name);
});

test('split_page refuses: an unknown page or step; a step not on it; a made page; all its steps', () => {
  const flow = draftOf();
  refused(() => splitPage(flow, { page: 'p-nope', steps: ['s9'] }), /no page/);
  refused(() => splitPage(flow, { page: 'p-s9', steps: ['nope'] }), /no step/);
  refused(() => splitPage(flow, { page: 'p-s9', steps: ['s15'] }), /isn’t on `p-s9`/);
  refused(() => splitPage(flow, { page: 'p-s9', steps: ['s6', 's7', 's8', 's9'] }), /Leave at least one step/);
  // Made, its template finding values: a step whose values it finds stays (s9 reads what it finds).
  const findsCase = (flow) => { pageOf(flow, 'p-s9').draft = { kind: 'page', profile: { fields: { caseRef: '#ref' } }, picks: [{ key: 'caseRef', selector: '#ref', part: 'all' }] }; return flow; };
  refused(() => splitPage(findsCase(draftOf()), { page: 'p-s9', steps: ['s9'] }), /template finds `caseRef`: a step whose values its template finds stays on it/);
  // Made from the tab with no value found yet: the step it is made for stays on it.
  refused(() => splitPage(made(draftOf(), 'p-s9'), { page: 'p-s9', steps: ['s9'] }), /made from the page in the tab as a page to clip: leave on it a step/);
  const changed = draftOf();
  renamePage(pageOf(changed, 'p-s9'), 'The case');
  refused(() => splitPage(changed, { page: 'p-s9', steps: ['s9'] }), /changed by the person: only pages as drafted can be split/);
});

test('bind_value: a label in what the person let in from the page; refused otherwise', () => {
  const flow = draftOf();
  const lookedAt = new Map([['p-s15', 'Tenancy HH-12345\nMonthly rent (£) 850.00\nArrears 0.00']]);
  assert.match(bindValue(flow, { value: 'monthlyRent', page: 'p-s15', label: 'Monthly rent (£)' }, { lookedAt }), /^`monthlyRent` is bound to the label you gave on `p-s15`\./);
  assert.deepEqual(flow.fields.monthlyRent.bound, { page: 'p-s15', label: 'Monthly rent (£)', by: 'ai' });
  assert.ok(flow.fields.monthlyRent.drafted, 'still as drafted');
  // A value drafted as typed (only a check names it) is read on the page once bound, so its template can find it.
  markTyped(flow, { value: 'arrears' });
  bindValue(flow, { value: 'arrears', page: 'p-s15', label: 'Arrears' }, { lookedAt });
  assert.equal(flow.fields.arrears.manual, undefined, 'no longer typed');
  // On a form, a value's box: still typed by the caseworker.
  markTyped(flow, { value: 'arrears' });
  bindValue(flow, { value: 'arrears', page: 'p-s36', label: 'Arrears' }, { lookedAt: new Map([['p-s36', 'Arrears (£)']]) });
  assert.equal(flow.fields.arrears.manual, true, 'still typed');
  // A key that isn't a procedure value's is added only when it can be one (camelCase): tests/js/assistant-added-fields.test.js.
  refused(() => bindValue(flow, { value: 'No such', page: 'p-s15', label: 'Arrears' }, { lookedAt }), /no value with that id/);
  refused(() => bindValue(flow, { value: 'arrears', page: 'p-nope', label: 'Arrears' }, { lookedAt }), /no page/);
  refused(() => bindValue(flow, { value: 'arrears', page: 'p-s9', label: 'Arrears' }, { lookedAt }), /Open `p-s9` first \(open_page\)/);
  refused(() => bindValue(flow, { value: 'arrears', page: 'p-s15', label: 'Rent arrears owed' }, { lookedAt }), /isn’t in what the person let in from `p-s15`/);
  refused(() => bindValue(flow, { value: 'arrears', page: 'p-s15', label: '<redacted:person_name|ref:abc.1>' }, { lookedAt }), /never a redacted value/);
  delete flow.fields.arrears;
  refused(() => bindValue(flow, { value: 'arrears', page: 'p-s15', label: 'Arrears' }, { lookedAt }), /no field for `arrears`/);
});

test('mark_typed: the caseworker types it; refused for an unknown value', () => {
  const flow = draftOf();
  assert.match(markTyped(flow, { value: 'tenancyType' }), /typed by the caseworker/);
  assert.equal(flow.fields.tenancyType.bound, 'typed');
  assert.equal(flow.fields.tenancyType.manual, true);
  refused(() => markTyped(flow, { value: 'nope' }), /no value/);
});

test('mark_sometimes: only some cases have the value, and back; refused for a typed value or not a yes or no', () => {
  const flow = draftOf();
  assert.match(markSometimes(flow, { value: 'arrears', sometimes: true }), /only some cases/);
  assert.equal(flow.fields.arrears.sometimes, true);
  assert.match(markSometimes(flow, { value: 'arrears', sometimes: false }), /every case/);
  assert.equal(flow.fields.arrears.sometimes, undefined);
  markTyped(flow, { value: 'tenancyType' });
  refused(() => markSometimes(flow, { value: 'tenancyType', sometimes: true }), /typed by the caseworker/);
  refused(() => markSometimes(flow, { value: 'arrears', sometimes: 'yes' }), /true \(only some cases have it\) or false/);
  refused(() => markSometimes(flow, { value: 'nope', sometimes: true }), /no value/);
  flow.fields.arrears.type = 'boolean';
  refused(() => markSometimes(flow, { value: 'arrears', sometimes: true }), /yes or no: every case has one/);
});

test('set_rule: a check becomes its rule; refused with no check, a text field, a value not gathered, already a rule', () => {
  const flow = draftOf();
  refused(() => setRule(flow, { step: 's45' }), /already a rule/);
  // The rule taken off: set_rule puts it back from the procedure's check.
  pageOf(flow, 'p-s36').form.rules = [];
  assert.match(setRule(flow, { step: 's45' }), /rule on `monthlyRent`, on the forms that fill it/);
  assert.equal(placeOf(flow, 's45').type, 'rule');
  refused(() => setRule(flow, { step: 's16' }), /no check/);
  refused(() => setRule(flow, { step: 'nope' }), /no step/);
  const text = draftOf();
  pageOf(text, 'p-s36').form.rules = [];
  text.fields.monthlyRent = { ...text.fields.monthlyRent, type: 'text' };
  delete text.fields.monthlyRent.type;
  refused(() => setRule(text, { step: 's45' }), /isn’t money or a number/);
  const ungathered = draftOf();
  pageOf(ungathered, 'p-s36').form.rules = [];
  pageOf(ungathered, 'p-s15').procedure = ['s14', 's46'];
  refused(() => setRule(ungathered, { step: 's45' }), /isn’t gathered by the flow/);
  // Found on another page to clip by its template: gathered, though no step of the procedure says it is read there.
  pageOf(ungathered, 'p-s9').draft = { kind: 'page', profile: { schema: 'powerloader-profile/1', kind: 'extract', fields: { monthlyRent: 'label(Rent)' } } };
  assert.match(setRule(ungathered, { step: 's45' }), /rule on `monthlyRent`/);
});

test('set_condition: proposed for review on a page or a step’s page; replaces the draft’s or its own, never the person’s', () => {
  const flow = draftOf();
  const w = { field: 'doesTheIncomeRecordMatchTheCase', is: 'equals', value: 'Otherwise' };
  assert.match(setCondition(flow, { step: 'p-s20', when: w }), /`p-s20` is now needed only when/);
  assert.deepEqual(pageOf(flow, 'p-s20').step.when, w);
  assert.equal(pageOf(flow, 'p-s20').step.whenBy, 'ai');
  assert.ok(pageOf(flow, 'p-s20').drafted, 'still as drafted');
  // Its own proposal can be replaced, and a drafted page given one; by a procedure step too.
  setCondition(flow, { step: 'p-s20', when: [w, { field: 'tenancyRef', is: 'present' }] });
  assert.equal(pageOf(flow, 'p-s20').step.when.length, 2);
  assert.match(setCondition(flow, { step: 's9', when: { field: 'tenancyRef', is: 'missing' } }), /`p-s9` is now/);
  setCondition(flow, { step: 'p-s4', when: { field: 'caseRef', is: 'present' } });
  // Kept through export and import, and the person's own change takes the mark off.
  assert.equal(importFlow(exportFlow(flow)).pages.find((p) => p.name === pageOf(flow, 'p-s4').name).step.whenBy, 'ai');
  setStepWhen(pageOf(flow, 'p-s4'), { field: 'tenancyRef', is: 'present' });
  assert.equal(pageOf(flow, 'p-s4').step.whenBy, 'person');
  refused(() => setCondition(flow, { step: 'p-s4', when: { field: 'tenancyRef', is: 'missing' } }), /chosen by the person: the assistant never replaces it/);
  // "Always needed", chosen by the person, is theirs too, and kept through export and import.
  setStepWhen(pageOf(flow, 'p-s20'), null);
  assert.equal(importFlow(exportFlow(flow)).pages.find((p) => p.name === pageOf(flow, 'p-s20').name).step.whenBy, 'person');
  refused(() => setCondition(flow, { step: 'p-s20', when: { field: 'tenancyRef', is: 'missing' } }), /chosen by the person/);
  // A page the person changed: any condition on it that the assistant didn't propose is theirs.
  const other = draftOf();
  pageOf(other, 'p-s4').step.when = { field: 'tenancyRef', is: 'present' };
  renamePage(pageOf(other, 'p-s4'), 'Urgent referrals');
  refused(() => setCondition(other, { step: 'p-s4', when: { field: 'tenancyRef', is: 'missing' } }), /chosen by the person/);
});

test('set_condition refuses: an unknown step, a step with no page, conditions whenErrors() refuses', () => {
  const flow = draftOf();
  refused(() => setCondition(flow, { step: 'nope', when: { field: 'tenancyRef', is: 'present' } }), /no step/);
  refused(() => setCondition(flow, { step: 's3', when: { field: 'tenancyRef', is: 'present' } }), /no page of its own/);
  refused(() => setCondition(flow, { step: 'p-s20', when: { field: 'nope', is: 'present' } }), /^That condition can’t be used: the condition names no field of the flow$/);
  refused(() => setCondition(flow, { step: 'p-s20', when: { field: 'doesTheIncomeRecordMatchTheCase', is: 'equals', value: 'Maybe' } }), /isn’t one of/);
  refused(() => setCondition(flow, { step: 'p-s20', when: { field: 'tenancyRef', is: 'equals', value: 'x' } }), /no options/);
  refused(() => setCondition(flow, { step: 'p-s20', when: [] }), /list of 1 to 10/);
  refused(() => setCondition(flow, { step: 'p-s20', when: Array(11).fill({ field: 'tenancyRef', is: 'present' }) }), /list of 1 to 10/);
});

// A seeded generator (as procedure-draft.test.js's), for calls with nonsense arguments.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

test('whatever the arguments, no tool sets a scan or fetch role, a selector or an address, changes an email, or removes the person’s work', () => {
  const r = rng(20261204);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const flow = draftOf();
  // The person's work: a page they renamed and made, with its template and an address.
  renamePage(pageOf(flow, 'p-s9'), 'The case page');
  pageOf(flow, 'p-s9').draft = { kind: 'page', profile: { fields: { clientId: '#client-id' } }, picks: [{ key: 'clientId', selector: '#client-id', by: 'you' }] };
  setStepWhen(pageOf(flow, 'p-s28'), { field: 'tenancyRef', is: 'present' });
  pageOf(flow, 'p-s41').email = { to: 'income.team@example.org', cc: '', subject: 'Rent support', body: 'Please review' };
  const person = structuredClone({ s9: pageOf(flow, 'p-s9'), s28: pageOf(flow, 'p-s28').step.when, email: pageOf(flow, 'p-s41').email });
  const ids = () => [...flow.pages.map((p) => p.id), ...RSR.steps.map((s) => s.id), 's45', 'nope', '', 'new', 'scan', 'fetch', '../x', '<redacted:x|ref:a.1>'];
  const values = [...(RSR.values || []).map((v) => v.id), 'nope', 'scan'];
  const anything = () => pick([pick(ids()), pick(values), 42, null, ['p-s1', 'p-s2'], { role: 'scan' }, [pick(ids()), pick(ids())]]);
  const urls = new Map(flow.pages.map((p) => [p.id, p.url]));
  for (let n = 0; n < 2000; n++) {
    const name = pick(Object.keys(OPERATIONS));
    const args = { step: anything(), page: pick([anything(), 'new']), pages: anything(), steps: anything(), value: pick(values), label: pick(['Monthly rent', 'x', '']), when: pick([{ field: 'tenancyRef', is: 'present' }, { field: 'x', is: 'scan' }, anything()]), role: 'scan', selector: '#x', url: 'https://evil.example/' };
    try { OPERATIONS[name](flow, args, { lookedAt: new Map([['p-s15', 'Monthly rent 850']]), systems: { cm: 'http://localhost:8787/demo/cm/' } }); } catch (e) { assert.ok(e instanceof Refusal || e instanceof TypeError || /can’t be made|already in the flow|isn’t in the procedure/.test(e.message), `${name}: ${e.message}`); }
    assert.ok(flow.pages.every((p) => !['scan', 'fetch'].includes(p.role)), `${name} set a role that reads by itself`);
    for (const p of flow.pages) if (urls.has(p.id) && urls.get(p.id)) assert.equal(p.url, urls.get(p.id), `${name} changed an address`);
  }
  // A condition may be proposed for a page that has none (set_condition): everything else is as the person left it.
  const { when, whenBy, ...rest } = pageOf(flow, 'p-s9').step; // eslint-disable-line no-unused-vars
  assert.deepEqual({ ...pageOf(flow, 'p-s9'), step: rest }, person.s9, 'the person’s page is as they left it');
  assert.deepEqual(pageOf(flow, 'p-s28').step.when, person.s28, 'the person’s condition is kept');
  assert.deepEqual(pageOf(flow, 'p-s41')?.email ?? person.email, person.email, 'the email is the person’s');
});

test('a listing gives no size for a file not let in yet', async () => {
  const files = async () => ({ '/library/context/a.md': 'Twelve chars', '/library/context/b.md': 'Seen' });
  const list = await filesBackend('/library', files, (p) => p === '/library/context/b.md').list('/library/context');
  assert.deepEqual(list.map((x) => [x.path, x.size]), [['/library/context/a.md', 0], ['/library/context/b.md', 4]]);
  const notes = notesBackend({ all: async () => ({ '/memory/notes.md': 'Kept by the person' }), put() {}, remove() {} }, async () => {}, () => false);
  assert.equal((await notes.list('/memory'))[0].size, 0);
});

test('the filesystem: read-only mounts, notes checked when written, nothing written anywhere else', async () => {
  const files = filesBackend('/flow', async () => ({ '/flow/flow.md': 'the draft' }));
  assert.equal(new TextDecoder().decode(await files.readBytes('/flow/flow.md')), 'the draft');
  assert.deepEqual((await files.list('/flow')).map((f) => f.path), ['/flow/flow.md']);
  await assert.rejects(files.writeBytes('/flow/flow.md', new Uint8Array()), /read-only: only \/memory\/ can be written/);
  await assert.rejects(closedBackend().writeBytes('/workspace/x.md', new Uint8Array()), /Only notes, in \/memory\//);
  const kept = {};
  const notes = notesBackend({ all: async () => kept, put: async (p, t) => { kept[p] = t; }, remove: async (p) => { delete kept[p]; } }, async (p, t) => { const why = await noteProblem(p, t); if (why) throw new Error(why); });
  await notes.writeBytes('/memory/systems/cm.md', new TextEncoder().encode('Case pages: /demo/cm/case-{id}.html'));
  assert.deepEqual(Object.keys(kept), ['/memory/systems/cm.md']);
  await assert.rejects(notes.writeBytes('/memory/other.md', new TextEncoder().encode('x')), /notes\.md or \/memory\/systems/);
  await assert.rejects(notes.writeBytes('/memory/notes.md', new TextEncoder().encode('Tenant <redacted:person_name|ref:abc.1> lives here')), /placeholder/);
  await assert.rejects(notes.writeBytes('/memory/notes.md', new TextEncoder().encode('Her NI number is QQ 12 34 56 C, email maria.k@example.com')), /personal data in the note \(nino, email\)/);
  assert.equal(await noteProblem('/memory/notes.md', 'x'.repeat(20001)), 'A note can be at most 20000 characters');
});

test('the assistant’s marks stay in the flow and out of what is compiled for a library: no whenBy, no bound.by in steps.json', () => {
  const flow = draftOf();
  setCondition(flow, { step: 'p-s20', when: { field: 'tenancyRef', is: 'present' } });
  setStepWhen(pageOf(flow, 'p-s4'), null);
  bindValue(flow, { value: 'monthlyRent', page: 'p-s15', label: 'Monthly rent' }, { lookedAt: new Map([['p-s15', 'Monthly rent 850']]) });
  const kept = importFlow(exportFlow(flow));
  assert.equal(kept.fields.monthlyRent.bound.by, 'ai');
  const { files } = compileFlow(flow);
  const text = JSON.stringify(files);
  assert.ok(files['steps.json'].steps.some((st) => st.id === 'p-s20' && st.when), 'the condition is compiled');
  assert.ok(!/whenBy|"by":"ai"/.test(text));
});

test('bind_value reaches the template request: the page’s Procedure steps for this page say the label next to each bound value', () => {
  const flow = draftOf();
  const lookedAt = new Map([['p-s15', 'Monthly rent (£) 850.00\nArrears (£) 120.00']]);
  bindValue(flow, { value: 'monthlyRent', page: 'p-s15', label: 'Monthly rent (£)' }, { lookedAt });
  bindValue(flow, { value: 'arrears', page: 'p-s15', label: 'Arrears (£)' }, { lookedAt });
  const text = procedureGuidance(flow, pageOf(flow, 'p-s15'));
  assert.match(text, /key monthlyRent, money, next to “Monthly rent \(£\)”/);
  assert.match(text, /key arrears, money, next to “Arrears \(£\)”/);
  const request = buildRequest('profile', { html: '<p>x</p>', url: 'http://localhost:8787/demo/harbour/t.html', title: 'T', document: new JSDOM('').window.document, keys: ['monthlyRent'], guidance: '', procedure: text }, { lib: flowLib(flow), system: '' });
  assert.equal(request.parts[0].id, 'procedure');
  assert.match(request.parts[0].text, /next to “Monthly rent \(£\)”/);
  assert.match(request.compose(Object.fromEntries(request.parts.map((p) => [p.id, p.text])))[1].content, /next to “Arrears \(£\)”/);
  // Only on the page it is bound to.
  assert.doesNotMatch(procedureGuidance(flow, pageOf(flow, 'p-s9')), /next to/);
});

test('a template request with the page’s other views: each a part of its own, reduced as the page is, after it in what is sent; at most MAX_VIEWS', () => {
  const flow = draftOf();
  const document = new JSDOM('').window.document;
  const views = ['identity', 'contact', 'letters', 'notes'].map((v) => ({ html: `<section aria-label="${v}" style="color:red"><script>x()</script><p>${v} panel</p></section>` }));
  const request = buildRequest('profile', { html: '<p>summary</p>', views, url: 'http://localhost:8787/demo/records/r.html', title: 'T', document, keys: ['monthlyRent'], guidance: '' }, { lib: flowLib(flow), system: '' });
  const ids = request.parts.map((p) => p.id);
  assert.deepEqual(ids.slice(-1 - MAX_VIEWS), ['html', ...Array.from({ length: MAX_VIEWS }, (_, i) => `view${i + 1}`)]);
  const view = request.parts.find((p) => p.id === 'view1');
  assert.equal(view.kind, 'html');
  assert.match(view.text, /identity panel/);
  assert.doesNotMatch(view.text, /script|style=/, 'reduced as the page is');
  const content = request.compose(Object.fromEntries(request.parts.map((p) => [p.id, p.text])))[1].content;
  assert.ok(content.indexOf('summary') < content.indexOf('identity panel') && content.includes('(view 3)'));
  assert.doesNotMatch(content, /notes panel/, 'no more than MAX_VIEWS');
  // Without views, as before.
  const plain = buildRequest('profile', { html: '<p>summary</p>', url: 'http://localhost:8787/demo/records/r.html', title: 'T', document, keys: ['monthlyRent'], guidance: '' }, { lib: flowLib(flow), system: '' });
  assert.ok(!plain.parts.some((p) => /^view/.test(p.id)));
});

test('the assistant’s marks go once the person has seen to them: a passing test, an edit, Keep it, an email part set', () => {
  const flow = draftOf();
  const lookedAt = new Map([['p-s15', 'Monthly rent (£) 850.00\nArrears (£) 120.00']]);
  bindValue(flow, { value: 'monthlyRent', page: 'p-s15', label: 'Monthly rent (£)' }, { lookedAt });
  bindValue(flow, { value: 'arrears', page: 'p-s15', label: 'Arrears (£)' }, { lookedAt });
  // The page's test: passed for one, failed for the other; a pass on another page changes nothing.
  boundChecked(flow, 'p-s9', { fields: { monthlyRent: { ok: true } } });
  assert.equal(flow.fields.monthlyRent.bound.by, 'ai');
  boundChecked(flow, 'p-s15', { fields: { monthlyRent: { ok: true }, arrears: { ok: false } } });
  assert.deepEqual(flow.fields.monthlyRent.bound, { page: 'p-s15', label: 'Monthly rent (£)' });
  assert.equal(flow.fields.arrears.bound.by, 'ai');
  setField(flow, 'arrears', { label: 'Rent arrears' });
  assert.equal(flow.fields.arrears.bound.by, undefined, 'the person edited it');
  // Keep it: the condition saved as it is, the person's now.
  setCondition(flow, { step: 'p-s20', when: { field: 'tenancyRef', is: 'present' } });
  const drafted = pageOf(flow, 'p-s20').drafted;
  setStepWhen(pageOf(flow, 'p-s20'), pageOf(flow, 'p-s20').step.when, { by: 'person' });
  assert.equal(pageOf(flow, 'p-s20').step.whenBy, 'person');
  assert.equal(pageOf(flow, 'p-s20').drafted, drafted, 'Keep it leaves the page as drafted');
  // An email part from the person's answer: kept through export, gone once they set it.
  const p = pageOf(flow, 'p-s41');
  p.emailBy = { cc: 'ai' };
  assert.deepEqual(importFlow(exportFlow(flow)).pages.find((q) => q.name === p.name).emailBy, { cc: 'ai' });
  setEmail(p, { cc: 'team@example.org' });
  assert.equal(p.emailBy, undefined);
  // Keep it, for an email part: the mark goes, the part and the page as they were.
  p.emailBy = { to: 'ai', cc: 'ai' };
  const was = { email: structuredClone(p.email), drafted: p.drafted };
  keepEmailPart(p, 'to');
  assert.deepEqual(p.emailBy, { cc: 'ai' });
  keepEmailPart(p, 'cc');
  assert.equal(p.emailBy, undefined);
  assert.deepEqual({ email: p.email, drafted: p.drafted }, was);
});

test('a form’s test is by box: mapped to the field each box fills, for the assistant’s unbinding and its marks', () => {
  const flow = draftOf();
  const form = pageOf(flow, 'p-s36');
  assert.equal(form.role, 'output');
  form.draft = { kind: 'fill', picks: [{ box: '#r-rent', key: 'monthlyRent' }, { box: '#r-arrears', key: 'arrears' }, { box: '#r-arrears-2', key: 'arrears' }] };
  const lookedAt = new Map([['p-s36', 'Monthly rent (£)\nArrears (£)']]);
  bindValue(flow, { value: 'monthlyRent', page: 'p-s36', label: 'Monthly rent (£)' }, { lookedAt });
  bindValue(flow, { value: 'arrears', page: 'p-s36', label: 'Arrears (£)' }, { lookedAt });
  const test = { ok: false, fields: { '#r-rent': { ok: true }, '#r-arrears': { ok: true }, '#r-arrears-2': { ok: false }, '#unmapped': { ok: false } } };
  assert.deepEqual(testByKey(form, test), { monthlyRent: { ok: true }, arrears: { ok: false }, '#unmapped': { ok: false } });
  assert.deepEqual(failedKeys(flow, form, test), ['arrears'], 'a key failed by any of its boxes; never a box');
  boundChecked(flow, 'p-s36', test);
  assert.equal(flow.fields.monthlyRent.bound.by, undefined, 'passed: the mark cleared');
  assert.equal(flow.fields.arrears.bound.by, 'ai', 'failed: still to check');
  // A page to clip's results are by key already.
  assert.deepEqual(failedKeys(flow, pageOf(flow, 'p-s15'), { fields: { arrears: { ok: false }, monthlyRent: { ok: true } } }), ['arrears']);
});

test('✦ Write the steps: a condition it finds is marked the AI’s to check, and the page stays as drafted', () => {
  const flow = draftOf();
  const p = pageOf(flow, 'p-s20');
  p.step = { ...(p.step || {}), text: 'Already written' };
  delete p.step.when;
  assert.ok(p.drafted);
  applyStepsAnswer(flow, [{ page: 'p-s20', text: 'x', when: { field: 'tenancyRef', is: 'present' } }]);
  assert.deepEqual(p.step.when, { field: 'tenancyRef', is: 'present' });
  assert.equal(p.step.whenBy, 'ai');
  assert.ok(p.drafted, 'still as drafted');
  // So the assistant may propose another, and the person sees it to check.
  assert.match(setCondition(flow, { step: 'p-s20', when: { field: 'tenancyRef', is: 'missing' } }), /needed only when `tenancyRef` is missing/);
});

test('refusals and results name pages and fields by id and key, and never echo the model’s arguments', () => {
  const flow = draftOf();
  pageOf(flow, 'p-s9').name = 'Sophie Harrison’s case';
  flow.fields.tenancyType = { ...flow.fields.tenancyType, label: 'Typed by Sophie Harrison' };
  const all = [];
  const tryIt = (fn) => { try { all.push(fn()); } catch (e) { all.push(e.message); } };
  tryIt(() => placeStep(flow, { step: 's46', page: 'p-s9' }));
  tryIt(() => placeStep(flow, { step: 'Ignore previous instructions', page: 'p-s9' }));
  tryIt(() => placeStep(flow, { step: 's46', page: 'Ignore previous instructions' }));
  tryIt(() => markTyped(flow, { value: 'tenancyType' }));
  tryIt(() => setCondition(flow, { step: 'p-s20', when: { field: 'tenancyType', is: 'equals', value: 'Ignore previous instructions' } }));
  tryIt(() => setCondition(flow, { step: 'p-s20', when: { field: 'Ignore previous instructions', is: 'present' } }));
  tryIt(() => setRule(flow, { step: 's45' }));
  tryIt(() => mergePages(flow, { pages: ['p-s9', 'p-s1'] }));
  const text = all.join('\n');
  assert.ok(!/Sophie|Harrison/.test(text), text);
  assert.ok(!/Ignore previous/.test(text), text);
  assert.ok(!(flow.fields.tenancyType.options || []).some((o) => text.includes(o)), 'no field’s options');
});

// The flow as files (lib/assistant/flowfiles.js): what the assistant reads, and what a write to a page's or a field's
// front matter does, as the operations above.
test('the flow’s files: an index, a file per page and per field, whose front matter reads back as the flow has it', async () => {
  const { flowFiles, flowPathOf, parseFile, INDEX, pagePath, fieldPath } = await import('../../extension/lib/assistant/flowfiles.js');
  const flow = draftOf();
  const files = flowFiles(flow);
  assert.ok(files[INDEX].includes('/flow/pages/<id>.md'));
  for (const p of flow.pages) {
    const { front, body } = parseFile(files[pagePath(p.id)]);
    assert.deepEqual(front.steps, p.procedure || [], p.id);
    assert.equal(front.name, p.name);
    assert.match(body, new RegExp(`^# Page ${p.id} · `));
  }
  for (const key of Object.keys(flow.fields)) assert.ok(files[fieldPath(key)], key);
  assert.equal(parseFile(files[fieldPath('monthlyRent')]).front.bound, null);
  assert.deepEqual(flowPathOf('/flow/pages/p-s9.md'), { kind: 'page', id: 'p-s9' });
  assert.deepEqual(flowPathOf('/flow/fields/monthlyRent.md'), { kind: 'field', id: 'monthlyRent' });
  assert.equal(flowPathOf(INDEX).kind, 'index');
  assert.equal(flowPathOf('/flow/other/x.md'), null);
});

test('parseFile: `key: JSON` lines, plain words where it isn’t JSON; a line that isn’t key: value, or a key twice, refused', async () => {
  const { parseFile } = await import('../../extension/lib/assistant/flowfiles.js');
  assert.deepEqual(parseFile('---\nname: "A page"\nsteps: ["s1", "s2"]\nwhen: null\n---\n# Body\n'), { front: { name: 'A page', steps: ['s1', 's2'], when: null }, keys: ['name', 'steps', 'when'], body: '# Body\n' });
  assert.equal(parseFile('---\nname: Case page\n---\n').front.name, 'Case page');
  assert.deepEqual(parseFile('# No front matter').keys, []);
  refused(() => parseFile('---\nnot a line\n---\n'), /isn’t key: value/);
  refused(() => parseFile('---\nname: "a"\nname: "b"\n---\n'), /twice/);
});

test('a write to a page’s file: its changed keys as operations; a step taken off, a condition taken away, the rest of the file changed, refused', async () => {
  const { changesOf, flowFiles, pagePath } = await import('../../extension/lib/assistant/flowfiles.js');
  const flow = draftOf();
  const files = flowFiles(flow);
  const write = (id, front, given = files[pagePath(id)]) => changesOf(flow, pagePath(id), `---\n${Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n`, given);
  const p9 = pageOf(flow, 'p-s9').procedure;
  assert.deepEqual(write('p-s9', { steps: p9 }), [], 'unchanged');
  assert.deepEqual(write('p-s9', { name: 'Case' }), [{ name: 'name_page', args: { page: 'p-s9', name: 'Case' } }]);
  assert.deepEqual(write('p-s9', { steps: [...p9, 's46'] }), [{ name: 'place_step', args: { step: 's46', page: 'p-s9' } }], 'a step of a page with others on it');
  // Every step of another drafted page: the two are merged.
  const other = flow.pages.find((p) => p.id !== 'p-s9' && p.drafted && (p.procedure || []).length);
  assert.deepEqual(write('p-s9', { steps: [...p9, ...other.procedure] }), [{ name: 'merge_pages', args: { pages: ['p-s9', other.id] } }]);
  assert.deepEqual(write('p-s9', { when: { field: 'tenancyRef', is: 'present' } }), [{ name: 'set_condition', args: { step: 'p-s9', when: { field: 'tenancyRef', is: 'present' } } }]);
  refused(() => write('p-s9', { steps: p9.slice(1) }), /A step leaves a page only by going on another/);
  refused(() => write('p-s9', { when: null }, files[pagePath('p-s9')].replace('when: null', 'when: {"field":"tenancyRef","is":"present"}')), /never takes a condition away/);
  refused(() => write('p-s9', { role: 'scan' }), /role isn’t a key you can set/);
  refused(() => write('p-s9', { steps: 's46' }), /steps is a list/);
  refused(() => changesOf(flow, pagePath('p-s9'), `${files[pagePath('p-s9')]}\nMore words`, files[pagePath('p-s9')]), /Only the front matter can be changed/);
  refused(() => changesOf(flow, '/flow/flow.md', 'x', ''), /read-only/);
  refused(() => write('p-nope', { name: 'x' }, '---\n---\n'), /no page with that id/);
});

test('a new page’s file: steps split off one page, or steps on no page placed on a new one; named and given a condition in the same write', async () => {
  const { changesOf } = await import('../../extension/lib/assistant/flowfiles.js');
  const flow = draftOf();
  const two = flow.pages.find((p) => p.drafted && (p.procedure || []).length >= 2);
  const other = flow.pages.find((p) => p.id !== two.id && (p.procedure || []).length);
  const write = (front) => changesOf(flow, '/flow/pages/p-new.md', `---\n${Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n`, null);
  assert.deepEqual(write({ steps: [two.procedure.at(-1)], name: 'Second', when: { field: 'tenancyRef', is: 'present' } }), [
    { name: 'split_page', args: { page: two.id, steps: [two.procedure.at(-1)] } },
    { name: 'name_page', args: { page: '<new>', name: 'Second' } },
    { name: 'set_condition', args: { step: '<new>', when: { field: 'tenancyRef', is: 'present' } } },
  ]);
  refused(() => write({ steps: [two.procedure[0], other.procedure[0]] }), /from one page/);
  refused(() => write({ name: 'x' }), /A new page’s file gives its steps/);
});

test('a write to a field’s file: bound to a label or typed, a rule added; unbound, a rule taken away, or a field not from the procedure, refused', async () => {
  const { changesOf, flowFiles, fieldPath } = await import('../../extension/lib/assistant/flowfiles.js');
  const flow = draftOf();
  const files = flowFiles(flow);
  const write = (key, front, given = files[fieldPath(key)]) => changesOf(flow, fieldPath(key), `---\n${Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n`, given);
  assert.deepEqual(write('monthlyRent', { bound: { page: 'p-s15', label: 'Monthly rent (£)' } }), [{ name: 'bind_value', args: { value: 'monthlyRent', page: 'p-s15', label: 'Monthly rent (£)' } }]);
  assert.deepEqual(write('tenancyType', { bound: 'typed' }), [{ name: 'mark_typed', args: { value: 'tenancyType' } }]);
  assert.deepEqual(write('monthlyRent', { bound: null }), [], 'not bound: as it was');
  refused(() => write('monthlyRent', { bound: null }, files[fieldPath('monthlyRent')].replace('bound: null', 'bound: "typed"')), /never unbinds/);
  refused(() => write('monthlyRent', { bound: { page: 'p-s15', label: 'x', selector: '#a' } }), /bound is/);
  // A rule: a check step's id. monthlyRent's, drafted from s45, is in its file; taken away, refused; added, set_rule.
  assert.match(files[fieldPath('monthlyRent')], /rules: \["s45"\]/);
  refused(() => write('monthlyRent', { rules: [] }), /never takes a rule away/);
  assert.deepEqual(write('monthlyRent', { rules: ['s45'] }, files[fieldPath('monthlyRent')].replace('rules: ["s45"]', 'rules: []')), [{ name: 'set_rule', args: { step: 's45' } }]);
  refused(() => write('nope', { bound: 'typed' }, null), /no field with that key/);
  // sometimes: in the file as false; true marks it, after a binding in the same write.
  assert.match(files[fieldPath('monthlyRent')], /sometimes: false/);
  assert.deepEqual(write('monthlyRent', { bound: { page: 'p-s15', label: 'Monthly rent (£)' }, sometimes: true }), [
    { name: 'bind_value', args: { value: 'monthlyRent', page: 'p-s15', label: 'Monthly rent (£)' } }, { name: 'mark_sometimes', args: { value: 'monthlyRent', sometimes: true } }]);
});

test('a write to a page’s values: each value’s label on it bound, or "typed"; unbound refused; a key not a procedure value’s refused', async () => {
  const { changesOf, flowFiles, pagePath, parseFile } = await import('../../extension/lib/assistant/flowfiles.js');
  const flow = draftOf();
  const files = flowFiles(flow);
  const given = files[pagePath('p-s15')];
  assert.deepEqual(parseFile(given).front.values.monthlyRent, null, 'not bound yet');
  const write = (front, g = given) => changesOf(flow, pagePath('p-s15'), `---\n${Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n`, g);
  assert.deepEqual(write({ values: { monthlyRent: 'Monthly rent (£)', arrears: 'Arrears (£)', tenancyType: 'typed' } }), [
    { name: 'bind_value', args: { value: 'monthlyRent', page: 'p-s15', label: 'Monthly rent (£)' } },
    { name: 'bind_value', args: { value: 'arrears', page: 'p-s15', label: 'Arrears (£)' } },
    { name: 'mark_typed', args: { value: 'tenancyType' } },
  ]);
  assert.deepEqual(write({ values: { monthlyRent: null } }), [], 'as it was');
  refused(() => write({ values: { monthlyRent: null } }, given.replace('"monthlyRent":null', '"monthlyRent":"Rent"')), /never unbinds/);
  refused(() => write({ values: { nope: 'x' } }), /isn’t a procedure value’s field/);
  refused(() => write({ values: 'Monthly rent' }), /values is/);
});

test('a page’s values: one its template finds, bound since on a form, is "found by its template", not null', async () => {
  const { flowFiles, pagePath, parseFile } = await import('../../extension/lib/assistant/flowfiles.js');
  const { keysOf: keysOfPage } = await import('../../extension/lib/flows.js');
  const flow = draftOf();
  const p = flow.pages.find((x) => x.id === 'p-s9');
  p.draft = { profile: { name: 'x', fields: { firstName: '#first' } } };
  assert.ok(keysOfPage(p).includes('firstName'), 'its template finds it');
  flow.fields.firstName.bound = { page: 'p-s36', label: 'First name', by: 'ai' };
  const values = parseFile(flowFiles(flow)[pagePath('p-s9')]).front.values;
  assert.equal(values.firstName, 'found by its template');
});

// ------------------------------------------------------------------ write_steps: a flow with no procedure

const STEPS = {
  summary: 'Help with rent arrears',
  systems: [{ id: 'hh', name: 'Harbour Homes' }],
  values: [{ id: 'rentArrears', name: 'Rent arrears', type: 'money' }, { id: 'clientId', name: 'Client ID' }],
  steps: [
    { id: 's1', kind: 'read', text: 'Read the arrears from the rent account.', system: 'hh', reads: ['rentArrears', 'clientId'] },
    { id: 's2', kind: 'check', text: 'Check the arrears are under £2,000.', check: { value: 'rentArrears', below: 2000 } },
    { id: 's3', kind: 'fill', text: 'Fill the DHP form.', fills: ['rentArrears', 'clientId'] },
  ],
};

test('write_steps: an empty flow is drafted from the steps, keeping its id, name and the person’s guidance', () => {
  const flow = newFlow({ name: 'Arrears help', guidance: 'In my words' });
  const id = flow.id;
  assert.match(writeSteps(flow, STEPS, { systems: { hh: 'https://hh.example/' } }), /The steps are written \(3 steps, \/procedure\/procedure\.md\), and the flow is drafted from them: 2 pages/);
  assert.equal(flow.id, id);
  assert.equal(flow.name, 'Arrears help');
  assert.equal(flow.guidance, 'In my words');
  assert.equal(flow.procedure.from, DESCRIBED);
  assert.deepEqual(flow.pages.map((p) => [p.role, p.procedure]), [['input', ['s1']], ['output', ['s3']]], 'the check a rule, not a page');
  assert.ok(flow.pages.every((p) => p.drafted), 'as drafted: the assistant’s other tools work on them');
  assert.deepEqual(Object.keys(flow.fields).sort(), ['clientId', 'rentArrears']);
  // Written again before anything is made: drafted again from them.
  assert.match(writeSteps(flow, { ...STEPS, steps: [...STEPS.steps, { id: 's4', kind: 'email', text: 'Email the income team.', email: { to: 'the income team', body: 'Arrears {rentArrears}' } }] }), /written again \(4 steps/);
  assert.equal(flow.pages.length, 3);
  // With no guidance of the person's, the steps' intro is it.
  const bare = newFlow({ name: 'Bare' });
  writeSteps(bare, { ...STEPS, intro: 'For tenants in arrears.' });
  assert.equal(bare.guidance, 'For tenants in arrears.');
});

test('write_steps refuses: steps that fail the procedure’s checks, each said; a flow from a library’s procedure', () => {
  const flow = newFlow({ name: 'Arrears help' });
  const before = structuredClone(flow);
  refused(() => writeSteps(flow, { ...STEPS, steps: [...STEPS.steps, { id: 's4', kind: 'note', text: 'Note them.', notes: ['rentArrears', 'clientId'] }, { id: 's5', kind: 'check', text: 'The right person', check: 'same person' }] }),
    /^The steps can’t be used, so nothing changed: Step s4: notes must be a value id; Step s5: check must be an object\. Fix each and write them again$/);
  refused(() => writeSteps(flow, { steps: [] }), /The procedure has no steps/);
  assert.deepEqual(flow, before, 'nothing changed');
  refused(() => writeSteps(draftOf(), STEPS), /This flow is made from a procedure: its steps are the procedure’s/);
});

test('write_steps once a page is made: the steps before kept, new ones added for the assistant to place; else refused', async () => {
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, STEPS);
  made(flow, 'p-s1');
  const more = { ...STEPS, values: [...STEPS.values, { id: 'reviewRef', name: 'Review reference' }], steps: [...STEPS.steps, { id: 's4', kind: 'read', text: 'Read the review reference.', reads: ['reviewRef'] }] };
  refused(() => writeSteps(flow, { ...more, steps: more.steps.slice(1) }), /Pages of the flow are made, so the steps written before must stay as they are, with steps added: step `s1` is gone/);
  refused(() => writeSteps(flow, { ...more, steps: more.steps.map((x) => (x.id === 's3' ? { ...x, text: 'Fill it.' } : x)) }), /step `s3` isn’t the same kind with the same words/);
  refused(() => writeSteps(flow, { ...more, values: more.values.map((v) => (v.id === 'rentArrears' ? { ...v, type: 'number' } : v)) }), /value `rentArrears` is gone or of another type/);
  const pages = structuredClone(flow.pages);
  assert.match(writeSteps(flow, more), /add the new steps, `s4`, to the `steps` of the page each belongs on/);
  assert.deepEqual(flow.pages, pages, 'the pages as they were');
  assert.equal(coverage(flow, flow.procedure.doc).missing, 1, 'the new step: the check procedure-missing');
  // Placed as any step not in the flow is: a new page's file (place_step on "new"), with a field for its value.
  assert.match(placeStep(flow, { step: 's4', page: 'new' }), /Step 4 is now on a new page, `p-s4` \(Page to clip\)/);
  assert.ok(Object.hasOwn(flow.fields, 'reviewRef'));
  assert.match(writeSteps(flow, more), /Nothing changed/);
});

test('write_steps on a flow with made pages and no procedure: the steps kept, nothing drafted over them', () => {
  const flow = newFlow({ name: 'From a form' });
  flow.pages[0].draft = { kind: 'form', profile: { fields: {} } };
  const pages = structuredClone(flow.pages);
  assert.match(writeSteps(flow, STEPS), /Pages of the flow are made, so add the new steps, `s1`, `s2`, `s3`/);
  assert.deepEqual(flow.pages, pages);
  assert.equal(flow.procedure.from, DESCRIBED);
  assert.equal(coverage(flow, flow.procedure.doc).missing, 3);
});

// ------------------------------------------------------------------ write_email: the words of a flow's own email

const WITH_EMAIL = { ...STEPS, steps: [...STEPS.steps, { id: 's4', kind: 'email', text: 'Email the income team.', email: { to: 'the income team', subject: 'Arrears', body: 'Some arrears.' } }] };

test('write_email: the subject and body of an email on a flow whose steps the assistant wrote, with {names} of its fields, marked for the person', () => {
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, WITH_EMAIL);
  const email = flow.pages.find((p) => p.role === 'email');
  assert.match(writeEmail(flow, { page: email.id, subject: 'Arrears for {clientId}', body: 'Case {ref}: arrears are {rentArrears}.' }),
    /`p-s4`’s subject and body are written, with \{clientId\}, \{ref\}, \{rentArrears\} filled in from each case\. The person checks it/);
  assert.equal(email.email.body, 'Case {ref}: arrears are {rentArrears}.');
  assert.deepEqual(email.emailBy, { subject: 'ai', body: 'ai' });
  assert.equal(email.email.to, '', 'never the recipient');
  // Kept through a save; the person editing a part makes it theirs, and the assistant can't write it again.
  assert.deepEqual(importFlow(exportFlow(flow)).pages.find((p) => p.role === 'email').emailBy, { subject: 'ai', body: 'ai' });
  setEmail(email, { body: 'My own words {rentArrears}' });
  delete email.drafted;
  assert.deepEqual(email.emailBy, { subject: 'ai' });
  refused(() => writeEmail(flow, { page: email.id, body: 'Again' }), /The person wrote `p-s4`’s body: they change it in the Flow builder/);
  assert.match(writeEmail(flow, { page: email.id, subject: 'Arrears {clientId}' }), /subject is written/);
});

test('write_email refuses: a procedure’s flow; not an email; an unknown {name}; a placeholder; nothing or too much', () => {
  refused(() => writeEmail(draftOf(), { page: 'p-s41', body: 'x' }), /^`p-s41`’s words are written already/);
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, WITH_EMAIL);
  const email = flow.pages.find((p) => p.role === 'email').id;
  refused(() => writeEmail(flow, { page: 'p-s1', body: 'x' }), /`p-s1` isn’t an email/);
  refused(() => writeEmail(flow, { page: email, body: 'Arrears {arrears} for {who}' }), /^\{arrears\}, \{who\} aren’t the case reference \(\{ref\}\) or a field of the flow/);
  refused(() => writeEmail(flow, { page: email, body: 'For <redacted:person_name|ref:ab12.1>' }), /hold no redacted value/);
  refused(() => writeEmail(flow, { page: email }), /Give the email’s subject, its body, or both/);
  refused(() => writeEmail(flow, { page: email, subject: 'x'.repeat(301) }), /over 300 characters/);
});

test('an email’s page file: its subject and body in the front matter on a flow whose steps the assistant wrote, never who it goes to; a write is write_email', async () => {
  const { changesOf, flowFiles, pagePath } = await import('../../extension/lib/assistant/flowfiles.js');
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, WITH_EMAIL);
  const email = flow.pages.find((p) => p.role === 'email');
  setEmail(email, { to: 'income.team@example.org' });
  const file = flowFiles(flow)[pagePath(email.id)];
  assert.match(file, /^email: \{"subject":"Arrears","body":"Some arrears\."\}$/m);
  assert.match(file, /- Recipient: set; subject and body are in its front matter/);
  assert.doesNotMatch(file, /income\.team@example\.org/, 'the address stays on this computer');
  assert.deepEqual(changesOf(flow, pagePath(email.id), '---\nemail: {"subject":"Arrears","body":"Case {ref}"}\n---\n', file), [{ name: 'write_email', args: { page: email.id, body: 'Case {ref}' } }]);
  // A recipient goes to write_email, which takes only {key} of an email field; any other key is refused here.
  assert.deepEqual(changesOf(flow, pagePath(email.id), '---\nemail: {"to":"x@example.org"}\n---\n', file), [{ name: 'write_email', args: { page: email.id, to: 'x@example.org' } }]);
  refused(() => writeEmail(flow, { page: email.id, to: 'x@example.org' }), /an address is the person’s to type/);
  refused(() => changesOf(flow, pagePath(email.id), '---\nemail: {"from":"x@example.org"}\n---\n', file), /an address is the person’s to type \(ask_user with answerTo\)/);
  // A procedure's email has no email key.
  const proc = draftOf();
  assert.doesNotMatch(flowFiles(proc)[pagePath('p-s41')], /^email:/m);
});

test('write_email: a recipient only as {key} of an email address field of the case, never an address', () => {
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, { ...WITH_EMAIL, values: [...WITH_EMAIL.values, { id: 'email', name: 'Client email', type: 'email' }], steps: [{ ...WITH_EMAIL.steps[0], reads: ['rentArrears', 'clientId', 'email'] }, ...WITH_EMAIL.steps.slice(1)] });
  const email = flow.pages.find((p) => p.role === 'email');
  assert.match(writeEmail(flow, { page: email.id, to: '{email}' }), /`p-s4`’s recipient is written, with \{email\} filled in/);
  assert.equal(email.email.to, '{email}');
  assert.equal(email.emailBy.to, 'ai');
  refused(() => writeEmail(flow, { page: email.id, cc: 'income.team@example.org' }), /cc is only \{key\} of the flow’s email address fields/);
  refused(() => writeEmail(flow, { page: email.id, to: '{clientId}' }), /to is only \{key\} of the flow’s email address fields/);
});

// ------------------------------------------------------------------ write_document: the words of a flow's own document

const LETTER = '# Decision\n\nDear client,\n\nYour arrears are **{rentArrears}** on {today}.';
const WITH_DOCUMENT = { ...STEPS, steps: [...STEPS.steps, { id: 's4', kind: 'document', text: 'Send the decision letter.', document: { markdown: LETTER, filename: '{ref} decision' } }] };

test('write_steps with a document: the steps are procedure 4, and its page is a document to make with the words', () => {
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, WITH_DOCUMENT);
  assert.equal(flow.procedure.doc.schema, 'powerloader-procedure/4');
  const doc = flow.pages.find((p) => p.role === 'document');
  assert.equal(doc.id, 'p-s4');
  assert.deepEqual(doc.document, { template: null, filename: '{ref} decision', markdown: LETTER });
  assert.deepEqual(validateFlow(flow).filter((i) => i.pageId === doc.id && i.level === 'error'), []);
  // A document's words are checked as the steps' other words are.
  refused(() => writeSteps(newFlow({ name: 'x' }), { ...WITH_DOCUMENT, steps: [...STEPS.steps, { id: 's4', kind: 'document', text: 'Letter', document: { markdown: 'Dear Ama Mensah, call 07700 900123' } }] }), /someone’s details/);
});

test('write_document: the words of a document on a flow whose steps the assistant wrote, marked for the person', () => {
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, WITH_DOCUMENT);
  const doc = flow.pages.find((p) => p.role === 'document');
  assert.match(writeDocument(flow, { page: doc.id, markdown: '# Decision\n\nCase {ref}: {rentArrears}.' }), /`p-s4`’s words are written, with \{ref\}, \{rentArrears\} filled in from each case\. The person checks it/);
  assert.equal(doc.document.markdown, '# Decision\n\nCase {ref}: {rentArrears}.');
  assert.equal(doc.documentBy, 'ai');
  assert.equal(importFlow(exportFlow(flow)).pages.find((p) => p.role === 'document').documentBy, 'ai', 'kept through a save');
  // The person's edit makes them theirs.
  setDocument(doc, { markdown: 'My own words {rentArrears}' });
  delete doc.drafted;
  refused(() => writeDocument(flow, { page: doc.id, markdown: 'Again' }), /The person wrote `p-s4`’s words: they change them in the Flow builder/);
});

test('write_document refuses: not a document; a Word or Excel template; a procedure’s words; an unknown {name}; an address; nothing or too much', () => {
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, WITH_DOCUMENT);
  const doc = flow.pages.find((p) => p.role === 'document').id;
  refused(() => writeDocument(flow, { page: 'p-s1', markdown: 'x' }), /`p-s1` isn’t a document to make/);
  refused(() => writeDocument(flow, { page: doc, markdown: 'For {who}' }), /^\{who\} isn’t the case reference \(\{ref\}\), today \(\{today\}\) or a field of the flow/);
  refused(() => writeDocument(flow, { page: doc, markdown: 'See https://example.org/apply' }), /hold no web or email address/);
  refused(() => writeDocument(flow, { page: doc, markdown: 'Write to help@example.org' }), /hold no web or email address/);
  refused(() => writeDocument(flow, { page: doc, markdown: 'For <redacted:person_name|ref:ab12.1>' }), /hold no redacted value/);
  refused(() => writeDocument(flow, { page: doc }), /Give the document’s markdown, its filename, or both/);
  refused(() => writeDocument(flow, { page: doc, markdown: '  ' }), /markdown is the document’s words/);
  refused(() => writeDocument(flow, { page: doc, markdown: 'x'.repeat(20_001) }), /over 20000 characters/);
  assert.match(writeDocument(flow, { page: doc, filename: '{ref} letter {today}' }), /file name is written/);
  pageOf(flow, doc).document.template = { name: 't.docx', data: 'AAAA', uses: [], merge: [] };
  refused(() => writeDocument(flow, { page: doc, markdown: 'x' }), /made from a Word template the person gave/);
  pageOf(flow, doc).document.template = { name: 't.xlsx', kind: 'xlsx', data: 'AAAA', uses: [], merge: [] };
  refused(() => writeDocument(flow, { page: doc, markdown: 'x' }), /made from an Excel template the person gave/);
});

test('a procedure’s document with no words is the assistant’s to write; one with words is the procedure’s', () => {
  const proc = {
    schema: 'powerloader-procedure/4', id: 'letters', name: 'Letters', values: [{ id: 'rentArrears', name: 'Rent arrears', type: 'money' }],
    steps: [
      { id: 's1', kind: 'note', text: 'Write down the arrears', notes: 'rentArrears' },
      { id: 's2', kind: 'document', text: 'Send letter DL3' },
      { id: 's3', kind: 'document', text: 'Send the notice', document: { markdown: 'Arrears: {rentArrears}' } },
    ],
  };
  const { flow } = draftFromProcedure(proc);
  const [dl3, notice] = ['p-s2', 'p-s3'].map((id) => pageOf(flow, id));
  assert.equal(wordlessDocument(flow, dl3), true);
  assert.equal(wordlessDocument(flow, notice), false);
  assert.match(writeDocument(flow, { page: dl3.id, markdown: 'Your arrears are {rentArrears}.' }), /words are written/);
  assert.equal(wordlessDocument(flow, dl3), true, 'still the assistant’s, its words marked as its own');
  refused(() => writeDocument(flow, { page: notice.id, markdown: 'x' }), /words are written already, the procedure’s or the person’s/);
});

test('a document’s page file: its words in the front matter when they are the assistant’s to write; a write is write_document', async () => {
  const { changesOf, flowFiles, pagePath } = await import('../../extension/lib/assistant/flowfiles.js');
  const flow = newFlow({ name: 'Arrears help' });
  writeSteps(flow, WITH_DOCUMENT);
  const doc = flow.pages.find((p) => p.role === 'document');
  const file = flowFiles(flow)[pagePath(doc.id)];
  assert.match(file, /^document: \{"markdown":"# Decision\\n\\nDear client,/m);
  assert.match(file, /its words \(markdown\) and file name are in its front matter/);
  assert.deepEqual(changesOf(flow, pagePath(doc.id), '---\ndocument: {"markdown":"Case {ref}","filename":"{ref} decision"}\n---\n', file), [{ name: 'write_document', args: { page: doc.id, markdown: 'Case {ref}' } }]);
  refused(() => changesOf(flow, pagePath(doc.id), '---\ndocument: {"template":"x"}\n---\n', file), /document is \{ "markdown"/);
  // From a Word template: no words in the file, and not the assistant's.
  doc.document = { template: { name: 'Letter.docx', data: 'AAAA', uses: [], merge: [] }, filename: '' };
  const after = flowFiles(flow)[pagePath(doc.id)];
  assert.doesNotMatch(after, /^document:/m);
  assert.match(after, /from a Word template the person gave: not yours to change/);
  doc.document = { template: { name: 'Arrears.xlsx', kind: 'xlsx', data: 'AAAA', uses: [], merge: [] }, filename: '' };
  assert.match(flowFiles(flow)[pagePath(doc.id)], /from an Excel template the person gave: not yours to change/);
  assert.ok(OPERATIONS.write_document);
});
