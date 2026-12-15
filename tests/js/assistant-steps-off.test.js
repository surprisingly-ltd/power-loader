// Steps the caseworker does manually, or that aren't needed, taken out by the assistant only on the person's yes
// (ask_user with change, lib/assistant/tools.js stepsOff()); a page made from the tab with no value found yet split or
// merged; and a flow with no online form, which ends with its emails and notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergePages, offPlan, Refusal, splitPage, stepsOff } from '../../extension/lib/assistant/tools.js';
import { coverage, draftFromProcedure, flattenSteps, pageNameFrom } from '../../extension/lib/procedures.js';
import { addPage, compileFlow, exportFlow, importFlow, newFlow, pageOf, removePage, renamePage, startable, validateFlow } from '../../extension/lib/flows.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { newCase } from '../../extension/lib/case.js';
import { markStep, openStep } from '../../extension/lib/journey.js';
import { changeShown, createSession } from '../../extension/lib/assistant/session.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, call, draftOf, makeHost, PROMPT, RSR_ROUTE } from './helpers/assistant.js';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const TS = JSON.parse(readFileSync(new URL('../../demo/library/procedures/northshire-handbook/tenancy-sustainment.json', import.meta.url), 'utf8'));
const tenancy = () => draftFromProcedure(TS, { at: '2026-12-12T00:00:00.000Z' }).flow;
const refused = (fn, pattern) => assert.throws(fn, (e) => e instanceof Refusal && pattern.test(e.message), `refused with ${pattern}`);
const placeOf = (flow, id) => coverage(flow, flow.procedure.doc).steps.find((s) => s.id === id).place;
const codes = (flow) => validateFlow(flow).map((i) => `${i.code} ${i.pageId || i.key || ''}`.trim());
const made = (flow, id) => { pageOf(flow, id).draft = { kind: 'page', profile: { fields: {} } }; return flow; };
const found = (flow, id) => { pageOf(flow, id).draft = { kind: 'page', profile: { fields: { x: '#x' } }, picks: [{ key: 'x', selector: '#x', part: 'all' }] }; return flow; };

test('manually: a paper form’s page becomes a page to visit with no address, done by the caseworker; nothing else changes', () => {
  const flow = tenancy();
  const before = structuredClone(flow);
  assert.match(stepsOff(flow, { steps: ['s12'], to: 'manually' }), /`p-s12` is now a page to visit with no address: the caseworker does its steps manually/);
  const p = pageOf(flow, 'p-s12');
  assert.deepEqual([p.role, p.url, p.draft, p.required, p.step.text, p.procedure], ['guide', '', null, [], pageOf(before, 'p-s12').step.text, ['s12']]);
  assert.equal(p.drafted, undefined, 'settled with the person: the assistant no longer changes it');
  assert.equal(placeOf(flow, 's12').type, 'instructions', 'still in the flow, as words to do');
  assert.ok(!codes(flow).some((c) => c.endsWith('p-s12')), 'no check on it: a page of instructions only');
  assert.equal(flow.fields.consent.manual, undefined, 'a value it fills is the referral’s too: unchanged');
  assert.deepEqual(flow.pages.filter((q) => q.id !== 'p-s12'), before.pages.filter((q) => q.id !== 'p-s12'));
});

test('manually: a page to clip whose value no other page reads leaves the value typed; a step already a line or a field is the caseworker’s', () => {
  const flow = tenancy();
  stepsOff(flow, { steps: ['s3', 's4'], to: 'manually' });
  assert.equal(pageOf(flow, 'p-s3').role, 'guide');
  assert.deepEqual([flow.fields.previousTransfer.manual, flow.fields.previousTransfer.bound], [true, 'typed']);
  refused(() => stepsOff(tenancy(), { steps: ['s10', 's2'], to: 'manually' }), /^Those steps are the caseworker’s already: step 2 is the field `checkTheClientSDetails`, the caseworker’s already; step 10 is a line in `p-s8`’s instructions, the caseworker’s already$/);
  assert.match(stepsOff(tenancy(), { steps: ['s12', 's2'], to: 'manually' }), /^step 2 is the field `checkTheClientSDetails`, the caseworker’s already; `p-s12` is now a page to visit/);
});

test('not needed: a system nobody has; its page keeps the phone call, as a page to visit; the value only it read goes', () => {
  const flow = tenancy();
  assert.match(stepsOff(flow, { steps: ['s3'], to: 'notNeeded' }), /^Step 3 is left out; the field `previousTransfer` goes$/);
  const p = pageOf(flow, 'p-s3');
  assert.deepEqual([p.role, p.procedure, p.step.text], ['guide', ['s4'], TS.steps.find((s) => s.id === 's4').text]);
  assert.equal(p.name, pageNameFrom(TS.steps.find((x) => x.id === 's4').text), 'named after the step left');
  assert.deepEqual(placeOf(flow, 's3'), { type: 'notNeeded' });
  assert.equal(flow.fields.previousTransfer, undefined);
  assert.ok(!codes(flow).some((c) => c.endsWith('p-s3')), 'a call needs no address');
});

test('not needed: the weeks-later part goes whole, its wait, pages, email, question and note; the case can start', () => {
  const flow = tenancy();
  assert.match(startable(flow).reason, /the email needs a subject or some text/, 'the wordless email stops it before');
  const said = stepsOff(flow, { steps: ['s15', 's16', 's17', 's18', 's19', 's20'], to: 'notNeeded' });
  assert.match(said, /^Steps 15, 16, 17, 18, 19, 20 are left out; the pages `p-s15`, `p-s16`, `p-s18`, `p-s19` go; the fields `haveTheArrearsGoneDown`, `arrearsNow`, `closingNote` go$/);
  assert.deepEqual(flow.pages.map((p) => p.id), ['p-s1', 'p-s3', 'p-s5', 'p-s6', 'p-s7', 'p-s8', 'p-s12', 'p-s13', 'p-s14']);
  assert.deepEqual(pageOf(flow, 'p-s14').procedure, ['s14']);
  assert.doesNotMatch(pageOf(flow, 'p-s14').step.text, /Six weeks/);
  assert.ok(['s15', 's16', 's17', 's18', 's19', 's20'].every((id) => placeOf(flow, id).type === 'notNeeded'));
  assert.equal(coverage(flow, TS).missing, 0);
  assert.ok(!codes(flow).some((c) => /email-bad|when-bad|procedure-missing/.test(c)));
  assert.equal(startable(flow).ok, true);
});

test('not needed refuses: a question whose answers’ pages stay; a page the person changed or whose template found values; a rule', () => {
  const flow = tenancy();
  refused(() => stepsOff(structuredClone(flow), { steps: ['s17'], to: 'notNeeded' }), /`p-s1[89]` is needed only for an answer to a question that would go: name its steps too/);
  refused(() => stepsOff(flow, { steps: ['s1'], to: 'maybe' }), /to is "manually" or "notNeeded"/);
  refused(() => stepsOff(flow, { steps: [], to: 'notNeeded' }), /Name 1 to 40 steps/);
  refused(() => stepsOff(flow, { steps: ['s99'], to: 'notNeeded' }), /no step with that id/);
  const changed = tenancy();
  renamePage(pageOf(changed, 'p-s5'), 'Landlord email');
  refused(() => stepsOff(changed, { steps: ['s5'], to: 'notNeeded' }), /`p-s5`, which the person changed/);
  refused(() => stepsOff(found(tenancy(), 'p-s7'), { steps: ['s7'], to: 'manually' }), /whose template has found values/);
  const rsr = draftOf();
  const rule = coverage(rsr, rsr.procedure.doc).steps.find((s) => s.place?.type === 'rule');
  assert.ok(rule, 'Rent support review has a check made a rule');
  refused(() => stepsOff(rsr, { steps: [rule.id], to: 'notNeeded' }), /is a rule on/);
});

test('manually refuses a page that is also another step’s own page, until that step is named too', () => {
  const flow = tenancy();
  mergePages(flow, { pages: ['p-s7', 'p-s16'] });
  refused(() => stepsOff(structuredClone(flow), { steps: ['s7'], to: 'manually' }), /`p-s7` is also step 16’s page: name that step too, or split the page first/);
  assert.match(stepsOff(flow, { steps: ['s7', 's16'], to: 'manually' }), /`p-s7` is now a page to visit/);
});

test('split and merge: a page made from the tab with no value found yet can be, and stays the page in the tab', () => {
  const flow = made(draftOf(), 'p-s9');
  assert.match(splitPage(flow, { page: 'p-s9', steps: ['s6', 's7'] }), /now on a new page, `p-s6`/);
  assert.ok(pageOf(flow, 'p-s9').draft, 'the made page keeps its template');
  assert.equal(pageOf(flow, 'p-s9').role, 'input');
  // Merge: the made page is the one kept, whichever is named first.
  const m = made(draftOf(), 'p-s36');
  assert.match(mergePages(m, { pages: ['p-s34', 'p-s36'] }), /`p-s36` is now one page with `p-s34` \(`p-s36` is kept: it is made from the page in the tab\)/);
  assert.deepEqual(pageOf(m, 'p-s36').procedure, ['s34', 's36']);
  assert.equal(pageOf(m, 'p-s34'), null);
  refused(() => mergePages(made(made(draftOf(), 'p-s34'), 'p-s36'), { pages: ['p-s34', 'p-s36'] }), /are each made from a page in the tab/);
});

test('ask_user with change: one question with a yes and a no; done only on yes; own words change nothing; a change that can’t be made isn’t asked', async () => {
  const run = async (answers, calls) => {
    const gw = scriptedGateway([...calls.map((c) => ({ calls: [c] })), { text: 'OK' }]);
    const host = makeHost({ flow: tenancy(), gateway: gw.fetch, answers });
    await createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT, route: RSR_ROUTE }).start();
    return { gw, host, told: (n) => JSON.stringify(gw.requests[n].body.messages.slice(-2)) };
  };
  const ask = call('ask_user', { question: 'Steps 15 to 20 are the review six weeks later. Leave them out of this flow?', change: { steps: ['s15', 's16', 's17', 's18', 's19', 's20'], to: 'notNeeded' } });
  const yes = await run([{ chosen: ['Yes, leave out steps 15, 16, 17, 18, 19 and 20'], answer: '' }], [ask]);
  assert.deepEqual(yes.host.asked[0].options, ['Yes, leave out steps 15, 16, 17, 18, 19 and 20', 'No, keep it as it is']);
  assert.equal(yes.host.asked[0].multiple, false);
  // What the yes does, from the change itself, whatever the question says: the steps in the procedure's words, whole.
  const shown = yes.host.asked[0].change;
  assert.equal(shown.summary, 'If you say yes, steps 15, 16, 17, 18, 19 and 20 are left out; 4 pages go; 3 fields go.');
  assert.equal(shown.steps.length, 6);
  assert.equal(shown.steps[0], `15. ${flattenSteps(TS).find(({ step }) => step.id === 's15').step.text}`);
  assert.equal(shown.pages.length, 4);
  const t = tenancy();
  assert.deepEqual([...shown.fields].sort(), ['haveTheArrearsGoneDown', 'arrearsNow', 'closingNote'].map((k) => t.fields[k].label).sort());
  assert.match(yes.told(1), /The person said yes\. Steps 15, 16, 17, 18, 19, 20 are left out/);
  assert.equal(pageOf(yes.host.flowNow, 'p-s19'), null);
  const no = await run([{ chosen: ['No, keep it as it is'], answer: '' }], [ask]);
  assert.match(no.told(1), /The person said no: nothing changed/);
  assert.ok(pageOf(no.host.flowNow, 'p-s19'));
  const words = await run([{ chosen: [], answer: 'Only drop the email' }], [ask]);
  assert.match(words.told(1), /Nothing changed: the person answered in their own words: Only drop the email/);
  assert.ok(pageOf(words.host.flowNow, 'p-s19'));
  const cant = await run([], [call('ask_user', { question: 'Drop the question?', change: { steps: ['s17'], to: 'notNeeded' } })]);
  assert.equal(cant.host.asked.length, 0, 'never asked');
  assert.match(cant.told(1), /needed only for an answer to a question that would go/);
  const manual = await run([{ chosen: ['Yes, the caseworker does step 12 manually'], answer: '' }], [call('ask_user', { question: 'Step 12 is a paper form. Do it manually?', change: { steps: ['s12'], to: 'manually' } })]);
  assert.deepEqual(manual.host.asked[0].options, ['Yes, the caseworker does step 12 manually', 'No, keep it as it is']);
  assert.equal(manual.host.asked[0].change.summary, 'If you say yes, the caseworker does step 12 manually, on a page to visit with no address.');
  assert.equal(pageOf(manual.host.flowNow, 'p-s12').role, 'guide');
  const withOptions = await run([], [call('ask_user', { question: 'Drop it?', options: ['Yes'], change: { steps: ['s12'], to: 'notNeeded' } })]);
  assert.equal(withOptions.host.asked.length, 0);
  assert.match(withOptions.told(1), /With change, give only the question/);
});

test('a flow with no online form: its last form can go when it sends an email or has a note; it starts, and its case is done at its last step', () => {
  const flow = newFlow({ name: 'Tell the team' });
  assert.throws(() => removePage(flow, flow.pages.find((p) => p.role === 'output').id), /A flow needs at least one form to fill/, 'nothing else to end with');
  const email = addPage(flow, 'email');
  Object.assign(email.email, { to: 'team@example.org', subject: 'A case', body: 'Please look at {ref}.' });
  assert.match(startable(flow).reason, /Make its form first/, 'a form not made yet is waited for');
  removePage(flow, flow.pages.find((p) => p.role === 'output').id);
  assert.ok(!validateFlow(flow).some((i) => /form/i.test(i.text)), 'no check asks for a form');
  const can = startable(flow);
  assert.deepEqual([can.ok, can.noForms, can.formIds], [true, true, []]);
  const lib = indexLibrary(compileFlow(flow), { approvedHosts: [] });
  const c = newCase(lib, [], { noForms: can.noForms });
  assert.equal(openStep(c, lib, { url: null }).step.id, email.id);
  markStep(c, email.id, true);
  assert.equal(openStep(c, lib, { url: null }), null, 'done when its last step is');
});

test('a procedure that sends an email or has a note written and fills no form is drafted with no empty form', () => {
  const doc = { schema: 'powerloader-procedure/1', id: 'tell', name: 'Tell the team', version: '1', systems: [{ id: 'a', name: 'A' }], values: [{ id: 'x', name: 'X' }], steps: [
    { id: 's1', kind: 'read', system: 'a', text: 'Read X', reads: ['x'] },
    { id: 's2', kind: 'email', text: 'Email the team', email: { to: 'the team', subject: 'X', body: '{x}' } },
  ] };
  const { flow, notes } = draftFromProcedure(doc);
  assert.deepEqual(flow.pages.map((p) => p.role), ['input', 'email']);
  assert.ok(!notes.some((n) => n.code === 'no-fill'));
  const note = draftFromProcedure({ ...doc, steps: [doc.steps[0], { id: 's2', kind: 'note', text: 'Write a case note', notes: 'x' }] }).flow;
  assert.ok(!note.pages.some((p) => p.role === 'output'));
});

const demoDraft = (name) => draftFromProcedure(JSON.parse(readFileSync(new URL(`../../demo/library/procedures/northshire-handbook/${name}.json`, import.meta.url), 'utf8')), { at: '2026-12-12T00:00:00.000Z' }).flow;

test('splitting the email step off an email page takes its email with it: recipient and words', () => {
  const flow = demoDraft('arrears-chase');
  const p = pageOf(flow, 'p-c5');
  Object.assign(p.email, { to: 'income@example.org', subject: 'Arrears', body: 'About {ref}' });
  const email = structuredClone(p.email);
  splitPage(flow, { page: 'p-c5', steps: ['c5'] });
  const next = flow.pages.find((q) => q.procedure?.includes('c5'));
  assert.deepEqual([next.role, next.email], ['email', email]);
  assert.equal(pageOf(flow, 'p-c5').email, undefined);
  assert.ok(!validateFlow(flow).some((i) => i.level === 'error' && i.code === 'email-bad'));
  // The other way: the email stays where its step stays.
  const kept = demoDraft('arrears-chase');
  Object.assign(pageOf(kept, 'p-c5').email, { to: 'income@example.org' });
  splitPage(kept, { page: 'p-c5', steps: ['c6'] });
  assert.equal(pageOf(kept, 'p-c5').email.to, 'income@example.org');
});

test('a change that would add a problem is refused whole: a step that goes back would have nowhere to go; such a flow doesn’t start', () => {
  const flow = demoDraft('hardship-fund');
  const before = structuredClone(flow);
  refused(() => stepsOff(structuredClone(flow), { steps: ['h28'], to: 'notNeeded' }), /^That would leave the flow with a problem: Go back: choose the step to go back to\. Leave those steps as they are$/);
  assert.deepEqual(flow, before);
  // Made by hand (the person removing the page): the flow says why it can't start.
  pageOf(flow, 'p-back-h31-2').back.to = '';
  assert.equal(startable(flow).ok, false);
  assert.match(startable(flow).reason, /^Go back: choose the step to go back to first$/);
});

test('all of a flow done manually needs no page to clip: none is added when it is exported and opened again; one with no note still needs one', () => {
  const flow = demoDraft('council-tax-support');
  for (const s of flow.pages.flatMap((p) => p.procedure || [])) { try { const c = structuredClone(flow); stepsOff(c, { steps: [s], to: 'manually' }); Object.assign(flow, c); } catch { /* the caseworker's already */ } }
  assert.ok(flow.pages.every((p) => p.role === 'guide'));
  const again = importFlow(JSON.parse(JSON.stringify(exportFlow(flow))));
  assert.deepEqual(again.pages.map((p) => p.role), flow.pages.map((p) => p.role), 'no empty page to clip or form added');
  assert.equal(startable(again).ok, true);
  // A flow with nothing but a page to clip and a form keeps its last page to clip.
  const plain = newFlow({ name: 'Plain' });
  assert.throws(() => removePage(plain, plain.pages.find((p) => p.role === 'input').id), /A flow needs at least one page to clip/);
});

test('what a yes does names a page that stays but changes; an error the flow had already, on a page renamed, isn’t a new one', () => {
  const flow = tenancy();
  pageOf(flow, 'p-s3').step.when = { field: 'nope', is: 'present' }; // when-bad, before
  const plan = offPlan(flow, { steps: ['s3'], to: 'notNeeded' });
  assert.deepEqual(plan.changed, [`${pageOf(tenancy(), 'p-s3').name}: now a page to visit`]);
  assert.notEqual(pageOf(flow, 'p-s3').name, pageOf(tenancy(), 'p-s3').name, 'renamed after the step left on it');
  const shown = changeShown(plan);
  assert.equal(shown.summary, 'If you say yes, step 3 is left out; 1 page changes; 1 field goes.');
  assert.deepEqual(shown.changed, plan.changed);
  // An email page that loses its email step: its email goes, and it says so.
  const ts = tenancy();
  assert.deepEqual([pageOf(ts, 'p-s19').role, pageOf(ts, 'p-s19').procedure], ['email', ['s19', 's20']]);
  const p2 = offPlan(ts, { steps: ['s19'], to: 'notNeeded' });
  assert.match(p2.changed.join(), /: now a page to visit, and its email goes$/);
});

test('a yes to a change the flow has moved on from since it was asked does nothing, and says so', async () => {
  const gw = scriptedGateway([{ calls: [call('ask_user', { question: 'Is step 3 needed?', change: { steps: ['s3'], to: 'notNeeded' } })] }, { text: 'OK' }]);
  const host = makeHost({ flow: tenancy(), gateway: gw.fetch, answers: [] });
  host.askUser = async (q) => {
    host.asked.push(q);
    // Meanwhile, in the Flow builder: the person makes the field theirs, so a yes would no longer take it out.
    delete host.flowNow.fields.previousTransfer.drafted;
    return { chosen: [q.options[0]], answer: '' };
  };
  await createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT, route: RSR_ROUTE }).start();
  assert.equal(host.asked[0].change.fields.length, 1);
  assert.match(JSON.stringify(gw.requests[1].body.messages.slice(-2)), /The flow changed while the question was open/);
  assert.ok(pageOf(host.flowNow, 'p-s3').procedure.includes('s3'), 'nothing changed');
  assert.ok(host.flowNow.fields.previousTransfer);
});

test('a made page whose template doesn’t find a value on another tab: the step that reads it can go to a page of its own', () => {
  const flow = demoDraft('tenancy-records-check');
  const p = flow.pages.find((q) => q.procedure?.includes('s2') && q.procedure.includes('s3'));
  assert.ok(p, 'the record page, with the steps for both tabs');
  // Made on the Identity tab: its template finds the NI number, not the email (on the Contact tab).
  p.draft = { kind: 'page', profile: { fields: { nino: '#nino' } }, picks: [{ key: 'nino', selector: '#nino', part: 'all' }] };
  refused(() => splitPage(structuredClone(flow), { page: p.id, steps: ['s2'] }), /template finds `nino`/);
  splitPage(flow, { page: p.id, steps: ['s3'] });
  const contact = flow.pages.find((q) => q.procedure?.includes('s3'));
  assert.notEqual(contact.id, p.id);
  assert.deepEqual([contact.role, contact.url, contact.draft], ['input', p.url, null], 'a page to clip at the same address, to make with the Contact tab open');
  assert.ok(pageOf(flow, p.id).draft, 'the made page keeps its template');
});

test('a step whose note or check value a made page’s template finds stays on it too', () => {
  const flow = demoDraft('tenancy-records-check');
  const p = flow.pages.find((q) => q.procedure?.includes('s2') && q.procedure.includes('s3'));
  const s3 = flattenSteps(flow.procedure.doc).find(({ step }) => step.id === 's3').step;
  // As if step 3 wrote its value down (a note) rather than reading it: the template finds that value.
  s3.notes = s3.reads[0]; delete s3.reads;
  p.draft = { kind: 'page', profile: { fields: { [s3.notes]: '#x' } }, picks: [{ key: s3.notes, selector: '#x', part: 'all' }] };
  refused(() => splitPage(flow, { page: p.id, steps: ['s3'] }), new RegExp(`template finds \`${s3.notes}\``));
});
