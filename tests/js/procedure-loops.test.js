// Going back to an earlier step (docs/plans/procedure-loops.md): a case's rounds, a flow's back steps (drafted from a
// procedure's answer with `back`, or added by hand in the flow builder), compiling, export and import, Visualise,
// and the assistant leaving them to the person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_ROUNDS, backRange, goBack, isBackStep, markStep, nextStepAction, openStep, roundOf, roundsFrom, stepStatus, validateSteps } from '../../extension/lib/journey.js';
import { fieldState } from '../../extension/lib/case.js';
import {
  BACK_NAME, addBackPage, addPage, backChoices, backTarget, compileFlow, exportFlow, importFlow, isBackPage, journeyOf, newFlow, pageGrounded,
  removePage, renamePage, roleName, setBack, validateFlow,
} from '../../extension/lib/flows.js';
import { draftFromProcedure, flattenSteps, readProcedure } from '../../extension/lib/procedures.js';
import { flowGraph, pathCounts, pathOf, procedureGraph } from '../../extension/lib/visualise.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, makeHost, PROMPT, call, pageWrite } from './helpers/assistant.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const CHASE = JSON.parse(read('demo/library/procedures/northshire-handbook/arrears-chase.json'));
const LOOPS = JSON.parse(read('fixtures/procedures/valid/loops.json'));
const SYSTEMS = { cm: 'http://localhost:8787/demo/cm/', harbourHomes: 'http://localhost:8787/demo/harbour/' };
const draft = (doc = CHASE) => draftFromProcedure(doc, { systems: SYSTEMS, at: '2026-12-11T00:00:00.000Z' }).flow;

// ------------------------------------------------------------------ a case's rounds

const LIB = {
  fields: { arrears: { label: 'Arrears' }, paid: { label: 'Paid?', options: ['Yes', 'No'] }, type: { label: 'Type', options: ['A', 'B'] }, note: { label: 'Note' } },
  profiles: [{ id: 'acc', match: [], fields: { arrears: {} } }], forms: {}, fill: [],
  steps: [
    { id: 'q', role: 'guide', name: 'Start', text: '' },
    { id: 'acc', role: 'input', name: 'Account', profileId: 'acc', when: { field: 'type', is: 'equals', value: 'A' } },
    { id: 'mail', role: 'email', name: 'Remind', email: { to: '', subject: 's', body: 'b' }, when: { field: 'type', is: 'equals', value: 'A' } },
    { id: 'back', role: 'guide', name: 'Go back', back: { to: 'acc' }, when: [{ field: 'type', is: 'equals', value: 'A' }, { field: 'paid', is: 'equals', value: 'No' }] },
    { id: 'end', role: 'guide', name: 'End', when: [{ field: 'type', is: 'equals', value: 'A' }, { field: 'paid', is: 'equals', value: 'Yes' }] },
  ],
};
const caseAt = () => ({
  clips: [{ id: 'k1', profile: { id: 'acc' }, values: { arrears: '100' }, source: 'u' }],
  manual: { type: 'A', paid: 'No', note: 'kept' }, resolved: {}, resolvedOn: {}, excluded: [], filled: {}, submitted: {},
  steps: { q: { done: true, at: 't' }, mail: { done: true, at: 't' } },
});
const statuses = (c) => LIB.steps.slice(0, 4).map((s) => `${s.id}:${stepStatus(c, s, LIB)}`).join(' ');

test('steps.json: a back step is a page to visit going back to a step before it', () => {
  const doc = (steps) => ({ schema: 'powerloader-steps/4', steps });
  assert.deepEqual(validateSteps(doc(LIB.steps), LIB.fields), []);
  assert.ok(isBackStep(LIB.steps[3]) && !isBackStep(LIB.steps[0]));
  const bad = (back, role = 'guide', at = 3) => { const steps = structuredClone(LIB.steps); steps[at] = { ...steps[at], role, back }; return validateSteps(doc(steps), LIB.fields); };
  assert.ok(bad({ to: 'end' }).length, 'a later step');
  assert.ok(bad({ to: 'nope' }).length, 'no such step');
  assert.ok(bad({ to: 'back' }).length, 'itself');
  assert.ok(bad({}).length, 'no step');
  assert.ok(bad({ to: 'q' }, 'email').length, 'only a page to visit goes back');
});

test('a back step, once needed, is Go back; going back starts a round, and what the steps gave is kept with it', () => {
  const c = caseAt();
  assert.equal(statuses(c), 'q:done acc:done mail:done back:todo');
  assert.deepEqual(backRange(LIB, LIB.steps[3]).steps.map((s) => s.id), ['acc', 'mail', 'back']);
  const action = nextStepAction(c, LIB, {});
  assert.deepEqual([action.kind, action.label, action.toId], ['back', 'Go back to Account', 'acc']);
  // Not needed yet (no answer), no button: the person answers first.
  const unanswered = { ...caseAt(), manual: { type: 'A' } };
  assert.equal(nextStepAction(unanswered, LIB, {})?.kind === 'back', false);

  const round = goBack(c, LIB, 'back', '2026-12-11T10:00:00.000Z');
  assert.equal(roundOf(c), 2);
  assert.equal(roundsFrom(c, 'back'), 1);
  assert.deepEqual([round.n, round.from, round.to, round.steps], [2, 'back', 'acc', ['acc', 'mail', 'back']]);
  assert.deepEqual(round.clips.map((k) => k.id), ['k1'], 'the clip is history, not a value now');
  assert.deepEqual(round.marks, { mail: { done: true, at: 't' } });
  assert.deepEqual(round.manual, { paid: 'No' }, 'the decision asked in the range is asked again');
  assert.equal(c.manual.type, 'A', 'the decision the target is under stays answered');
  assert.equal(c.manual.note, 'kept', 'a value nothing in the range gives is kept');
  assert.equal(c.clips.length, 0);
  assert.equal(fieldState(c, LIB, 'arrears').status, 'missing', 'the arrears are read again');
  assert.equal(statuses(c), 'q:done acc:todo mail:todo back:todo');
  assert.equal(openStep(c, LIB, {}).step.id, 'acc', 'the round starts at the step gone back to');
});

test('after the most rounds, a back step says so and Carry on goes past it', () => {
  const c = caseAt();
  for (let i = 0; i < MAX_ROUNDS; i++) { c.manual.paid = 'No'; markStep(c, 'acc', true); markStep(c, 'mail', true); goBack(c, LIB, 'back'); }
  assert.equal(roundOf(c), MAX_ROUNDS + 1);
  c.manual.paid = 'No'; markStep(c, 'acc', true); markStep(c, 'mail', true);
  assert.deepEqual(nextStepAction(c, LIB, {}).kind, 'carry-on');
  assert.throws(() => goBack(c, LIB, 'back'), /gone back 10 times/);
  markStep(c, 'back', true);
  assert.equal(stepStatus(c, LIB.steps[3], LIB), 'done');
  assert.throws(() => goBack(caseAt(), LIB, 'q'), /no earlier step/);
});

// ------------------------------------------------------------------ a procedure, drafted

test('a procedure’s answer that goes back: valid, drafted as a step that goes back to the target’s page', () => {
  const { errors, warnings } = readProcedure(JSON.stringify(CHASE));
  assert.deepEqual({ errors, warnings }, { errors: [], warnings: [] });
  const flow = draft();
  const backs = flow.pages.filter(isBackPage);
  assert.equal(backs.length, 1);
  const [b] = backs;
  assert.deepEqual(b.back.procedure, { step: 'c9', answer: 'No' });
  assert.equal(b.role, 'guide');
  assert.equal(b.url || '', '');
  const target = backTarget(flow, b);
  assert.ok(target, 'it goes back to a page before it');
  assert.deepEqual(target.procedure, ['c3', 'c4'], 'the page c3 is on');
  assert.equal(b.name, BACK_NAME);
  assert.equal(roleName(b), BACK_NAME);
  assert.equal(validateFlow(flow).filter((i) => i.code === 'back-to').length, 0);
  // Grounded with nothing to make: no case is left by hand at it.
  assert.equal(pageGrounded(flow, b), true);
});

test('a wait or a note gone back to: a page of its own, shown each round, never the form again', async () => {
  // Hardship fund award: send the application, wait 14 days, check the rent account; not paid: go back to the wait.
  const doc = JSON.parse(read('demo/library/procedures/northshire-handbook/hardship-fund.json'));
  const flow = draftFromProcedure(doc, { at: '2026-12-11T00:00:00.000Z' }).flow;
  const page = (step) => flow.pages.find((p) => p.procedure.includes(step));
  assert.deepEqual(page('h27').procedure, ['h26', 'h27'], 'the wait isn’t a line on the form');
  assert.deepEqual(page('h28').procedure, ['h28'], 'the wait is a page of its own');
  assert.equal(page('h28').role, 'guide');
  assert.equal(page('h28').step.text, 'Wait 14 days.');
  assert.deepEqual(page('h28').wait, { days: 14 }, 'a wait step (procedure 2): the case waits there');
  assert.deepEqual(page('h30').procedure, ['h29', 'h30']);
  const wait = flow.pages.find((p) => p.back?.procedure?.step === 'h31');
  assert.equal(backTarget(flow, wait), page('h28'), 'going back shows the wait again, not the form');
  // A note gone back to: its words on a page of their own (its field is where the note is placed).
  const noted = structuredClone(doc);
  const h28 = flattenSteps(noted).find(({ step }) => step.id === 'h28').step;
  h28.kind = 'note';
  delete h28.days;
  h28.notes = 'outcome';
  const f2 = draftFromProcedure(noted, { at: '2026-12-11T00:00:00.000Z' }).flow;
  const to = backTarget(f2, f2.pages.find((p) => p.back?.procedure?.step === 'h31'));
  assert.equal(to.role, 'guide');
  assert.equal(to.step.text, 'Wait 14 days.');
  assert.deepEqual(to.procedure, ['h28'], 'the page carries the note, so the Go back is tied to it');
  const { coverage } = await import('../../extension/lib/procedures.js');
  const { validateFlow } = await import('../../extension/lib/flows.js');
  assert.equal(coverage(f2, noted).missing, 0);
  assert.deepEqual(coverage(f2, noted).steps.find((x) => x.id === 'h28').place, { type: 'instructions', pageId: to.id });
  // A flow drafted before (E4 review, third round): the note's page listed no step. Its field still places the note,
  // so a stored flow shows no step missing.
  const stored = structuredClone(f2);
  stored.pages.find((p) => p.id === to.id).procedure = [];
  assert.equal(coverage(stored, noted).missing, 0);
  assert.deepEqual(coverage(stored, noted).steps.find((x) => x.id === 'h28').place, { type: 'field', key: 'outcome' });
  assert.ok(!validateFlow(stored).some((i) => i.code === 'procedure-missing'));
  const loops = JSON.parse(read('fixtures/procedures/valid/loops.json'));
  const old = draftFromProcedure(loops, { at: 'x' }).flow;
  for (const p of old.pages) p.procedure = p.procedure.filter((id) => id !== 'e9');
  assert.equal(coverage(old, loops).missing, 0, 'loops.json as drafted before: e9 placed by its field');
  // The smallest shape (E4 review): a form, a wait, then the decision going back to the wait, and the same with a note.
  const tiny = (kind) => draftFromProcedure({
    schema: 'powerloader-procedure/1', id: 'x', name: 'X', systems: [{ id: 'hf', name: 'HF' }],
    values: [{ id: 'a', name: 'Arrears', type: 'money' }, { id: 'n', name: 'Note', type: 'text' }],
    steps: [
      { id: 's1', kind: 'read', system: 'hf', reads: ['a'], text: 'Read arrears' },
      { id: 's2', kind: 'fill', system: 'hf', fills: ['a'], text: 'Send the form' },
      { id: 's3', kind, ...(kind === 'note' ? { notes: 'n' } : {}), text: 'Wait 14 days' },
      { id: 's4', kind: 'decide', text: 'Paid?', answers: [{ answer: 'Yes', steps: [] }, { answer: 'No', back: 's3' }] },
    ],
  }, { at: 'x' }).flow;
  for (const kind of ['other', 'note']) {
    const f = tiny(kind);
    const target = backTarget(f, f.pages.find(isBackPage));
    assert.equal(target.role, 'guide', `${kind}: not the form`);
    assert.match(target.step.text, /^Wait 14 days/, kind);
    assert.deepEqual(f.pages.find((p) => p.role === 'output').procedure, ['s2'], `${kind}: the form holds only its fill`);
    assert.ok(!/Wait/.test(f.pages.find((p) => p.role === 'output').step.text), `${kind}: the wait isn’t a line on the form`);
  }
  // An other step on a system, gone back to ("Phone the client on the housing system"): words only, no address to find.
  const phoned = draftFromProcedure({
    schema: 'powerloader-procedure/1', id: 'x', name: 'X', systems: [{ id: 'hf', name: 'HF' }], values: [{ id: 'a', name: 'Arrears', type: 'money' }],
    steps: [
      { id: 's1', kind: 'read', system: 'hf', reads: ['a'], text: 'Read arrears' },
      { id: 's2', kind: 'fill', system: 'hf', fills: ['a'], text: 'Send the form' },
      { id: 's3', kind: 'other', system: 'hf', text: 'Phone the client from the housing system' },
      { id: 's4', kind: 'decide', text: 'Paid?', answers: [{ answer: 'Yes', steps: [] }, { answer: 'No', back: 's3' }] },
    ],
  }, { at: 'x', systems: { hf: 'http://localhost:8787/demo/hf/' } }).flow;
  const call = phoned.pages.find((p) => p.procedure.includes('s3'));
  assert.equal(call.role, 'guide');
  assert.ok(!call.url && !call.system, 'no address to find');
  const { validateFlow: check, pageGrounded } = await import('../../extension/lib/flows.js');
  assert.ok(pageGrounded(phoned, call), 'grounded as words only');
  assert.ok(!check(phoned).some((i) => i.pageId === call.id && /unbound/.test(i.code)), JSON.stringify(check(phoned).filter((i) => i.pageId === call.id)));
  // A loop whose target has a page of its own is as it was: Arrears chase goes back to the rent account (c3, c4).
  const chase = draft();
  assert.deepEqual(backTarget(chase, chase.pages.find(isBackPage)).procedure, ['c3', 'c4']);
});

test('the assistant’s procedure.md says which values a case keeps only the newest of when an answer goes back', () => {
  const hf = procedureText(JSON.parse(read('demo/library/procedures/northshire-handbook/hardship-fund.json')));
  // Hardship fund's values for each person have each (docs/plans/lists.md): a row each, nothing lost.
  assert.match(hf, /“Yes” then goes back to h15, to do the steps from there again\n\s+each time, a case adds a row of Name of a person in the household \(memberName\), Weekly income of a person in the household \(memberIncome\) \(one for each household member\): a list, kept whole\n/);
  assert.doesNotMatch(hf, /keeps only the newest of the values read again, Name/);
  // Without each, as before.
  const old = JSON.parse(read('demo/library/procedures/northshire-handbook/hardship-fund.json'));
  for (const v of old.values) delete v.each;
  assert.match(procedureText(old), /“Yes” then goes back to h15, to do the steps from there again\n\s+each time, a case keeps only the newest of the values read again, Name of a person in the household \(memberName\), Weekly income of a person in the household \(memberIncome\), and h27 later uses only those\n/);
  assert.match(hf, /“No” then goes back to h28, to do the steps from there again\n\s+32\./, 'the arrears read again are used by nothing after');
  assert.match(procedureText(CHASE), /each time, a case keeps only the newest of the values read again, Monthly rent \(monthlyRent\), Arrears \(arrears\), Tenancy start date \(tenancyStart\), and c12 later uses only those/);
});

// ------------------------------------------------------------------ a flow, by hand

function manualFlow() {
  const flow = newFlow({ name: 'Chase' });
  flow.fields = { paid: { label: 'Paid?', options: ['Yes', 'No'] } };
  const a = addPage(flow, 'guide'); a.name = 'Account'; a.url = 'http://localhost:8787/demo/harbour/';
  const m = addPage(flow, 'guide'); m.name = 'Remind';
  return { flow, a, m };
}

test('the flow builder: a step that goes back is added after a page, chooses a step before it, and says when it isn’t one', () => {
  const { flow, a, m } = manualFlow();
  const b = addBackPage(flow, { after: m.id });
  assert.equal(journeyOf(flow).indexOf(b), journeyOf(flow).indexOf(m) + 1, 'right after the page it was added after');
  assert.deepEqual(backChoices(flow, b).map((p) => p.id), journeyOf(flow).slice(0, journeyOf(flow).indexOf(b)).map((p) => p.id));
  assert.deepEqual(validateFlow(flow).filter((i) => i.code === 'back-to').map((i) => i.text), [`${BACK_NAME}: choose the step to go back to`]);
  setBack(b, m.id);
  assert.equal(backTarget(flow, b), m);
  // A step after it isn't one to go back to.
  const later = addPage(flow, 'guide');
  setBack(b, later.id);
  assert.equal(backTarget(flow, b), null);
  assert.match(validateFlow(flow).find((i) => i.code === 'back-to').text, /isn’t a step before it/);
  setBack(b, a.id);
  // The page gone back to removed: the step is left to choose again.
  removePage(flow, a.id);
  assert.equal(b.back.to, '');
  assert.ok(validateFlow(flow).some((i) => i.code === 'back-to'));
});

test('compiled, a back step goes back to its step; exported and imported, it still does', () => {
  const { flow, a, m } = manualFlow();
  const b = addBackPage(flow, { after: m.id, to: a.id });
  b.step = { ...(b.step || {}), when: { field: 'paid', is: 'equals', value: 'No' } };
  const { files } = compileFlow(flow);
  const steps = files['steps.json'].steps;
  const s = steps.find((x) => x.id === b.id);
  assert.deepEqual(s.back, { to: a.id });
  assert.equal(s.name, 'Go back to Account', 'named by the page it goes back to');
  renamePage(a, 'Rent account');
  assert.equal(compileFlow(flow).files['steps.json'].steps.find((x) => x.id === b.id).name, 'Go back to Rent account', 'as that page is named now');
  b.name = 'Chase again';
  assert.equal(compileFlow(flow).files['steps.json'].steps.find((x) => x.id === b.id).name, 'Chase again', 'a name the person gave is theirs');
  b.name = BACK_NAME;
  assert.deepEqual(validateSteps(files['steps.json'], flow.fields), []);
  const back = importFlow(exportFlow(flow));
  const nb = back.pages.find(isBackPage);
  assert.ok(nb, 'the back step comes back');
  assert.equal(backTarget(back, nb)?.name, 'Rent account', 'and goes back to the page as imported');
});

// ------------------------------------------------------------------ Visualise

test('Visualise: an answer that goes back is an edge back, and a case’s rounds are counted on it', () => {
  const g = procedureGraph(CHASE);
  const backs = g.edges.filter((e) => e.back);
  assert.deepEqual(backs.map((e) => [e.source, e.target, e.label]), [['c9', 'c3', 'No']]);
  assert.ok(!g.edges.some((e) => e.source === 'c9' && e.label === 'No' && !e.back), 'the answer doesn’t also lead on');
  const nested = procedureGraph(LOOPS).edges.filter((e) => e.back).map((e) => [e.source, e.target]);
  // e5's No has steps of its own: the edge back is from the last of them.
  assert.deepEqual(nested, [['e7', 'e3'], ['e10', 'e9']]);

  const items = LIB.steps.map((s) => ({ id: s.id, role: s.role, name: s.name, when: s.when, back: s.back?.to }));
  const fg = flowGraph(items, LIB.fields);
  const edge = fg.edges.find((e) => e.back);
  assert.deepEqual([edge.source, edge.target], ['back', 'acc']);
  assert.ok(fg.nodes.find((n) => n.id === 'back').back);

  const c = caseAt();
  goBack(c, LIB, 'back');
  const path = pathOf(c, LIB, (s) => stepStatus(c, s, LIB));
  assert.deepEqual(path.back, [{ from: 'back', to: 'acc' }]);
  assert.equal(JSON.stringify(path).includes('100'), false, 'no value in a path');
  assert.equal(pathCounts(fg, [path, path]).edges[edge.id], 2);
});

// ------------------------------------------------------------------ the assistant

test('the assistant leaves a back step to the person: no page to open, write or make', async () => {
  const flow = draft();
  const b = flow.pages.find(isBackPage);
  const tab = { url: 'http://localhost:8787/demo/harbour/tenancy-HH-10234.html', title: 'Tenancy', text: 'Tenancy' };
  for (const c of [
    call('open_page', { page: b.id, request: 'Open it.' }),
    call('make_template', { page: b.id, values: { arrears: 'Arrears (£)' } }),
    pageWrite(b.id, { name: 'Back again' }),
  ]) {
    const gw = scriptedGateway([{ calls: [c] }, { text: 'OK' }]);
    const host = makeHost({ flow: structuredClone(flow), gateway: gw.fetch, tab, answers: [true], systems: SYSTEMS });
    assert.equal((await createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT }).start()).ok, true, c.name);
    assert.match(JSON.stringify(gw.requests[1].body.messages.slice(-3)), /goes back to an earlier step/, c.name);
    assert.equal(host.asked.length, 0, `${c.name}: the person isn’t asked`);
  }
});
