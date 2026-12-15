// Cross-package review (W1 logic × W2 values × W3 privacy × W4 builder): each test states the behaviour wanted and
// fails on 127dd7c. Run: node --test tests/js/xr-cross.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { mergePages, offPlan, placeStep, Refusal, splitPage } from '../../extension/lib/assistant/tools.js';
import { coverage, draftFromProcedure } from '../../extension/lib/procedures.js';
import { flowSchemaFor, isWaitPage, journeyOf, pageOf, validateFlow, addPage, addWaitPage, newFlow, pagesOf, removePage, exportFlow, importFlow } from '../../extension/lib/flows.js';
import { exportPlaywright } from '../../extension/lib/playwright-export.js';
import { convertProfile } from '../../extension/lib/convert-profile.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, makeHost, PROMPT, draftOf, call } from './helpers/assistant.js';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const proc = (n) => JSON.parse(readFileSync(new URL(`../../demo/library/procedures/northshire-handbook/${n}.json`, import.meta.url), 'utf8'));
const HF = proc('hardship-fund');
const hardship = () => draftFromProcedure(HF, { at: '2026-12-12T00:00:00.000Z' }).flow;
const tenancy = () => draftFromProcedure(proc('tenancy-sustainment'), { at: '2026-12-12T00:00:00.000Z' }).flow;
const waitsOn = (f) => f.pages.filter(isWaitPage).map((p) => p.procedure.join(','));
const tryIt = (fn) => { try { return fn(); } catch (e) { if (e instanceof Refusal) return e; throw e; } };

// X1 (W1 wait pages × the assistant's page tools, W4 E5-12): a wait must stay a wait, or the change be refused.
test('X1 merge_pages / place_step / split_page never lose or move the wait', () => {
  for (const [label, op] of [
    ['merge wait first', (f) => mergePages(f, { pages: ['p-h28', 'p-h30'] })],
    ['merge wait second', (f) => mergePages(f, { pages: ['p-h30', 'p-h28'] })],
    ['place wait step on a page to clip', (f) => placeStep(f, { step: 'h28', page: 'p-h30' })],
    ['split the wait step off', (f) => { placeStep(f, { step: 'h29', page: 'p-h28' }); return splitPage(f, { page: 'p-h28', steps: ['h28'] }); }],
  ]) {
    const f = hardship();
    const out = tryIt(() => op(f));
    if (out instanceof Refusal) continue; // refusing is fine
    assert.deepEqual(waitsOn(f).map((s) => s.split(',')[0]), ['h28'], `${label}: the wait step h28 is still on a wait page of its own (got ${JSON.stringify(waitsOn(f))})`);
  }
});

// X2 (W4 stepsOff × W1 wait; prompt lists "waiting for a reply, a reminder" as manual work): a wait isn't made "manual".
test('X2 change manually on a wait step is the caseworker’s already, not a page made manual', () => {
  const f = hardship();
  const out = tryIt(() => offPlan(f, { steps: ['h28'], to: 'manually' }));
  assert.ok(out instanceof Refusal, `refused as the caseworker’s already, got: ${out?.said}`);
});

// X3 (W4 notNeeded field clean-up × W1 derive/when): the only read of a value a worked-out decision or value uses.
test('X3 not needed keeps a value a worked-out decision or value still uses, rather than refusing with a validator message', () => {
  for (const step of ['h11', 'h22', 'h30']) {
    const f = hardship();
    const out = tryIt(() => offPlan(f, { steps: [step], to: 'notNeeded' }));
    assert.ok(!(out instanceof Refusal), `${step}: ${out?.message}`);
  }
});

// X4 (W4 notNeeded × W1 wait): the part after a wait goes but its wait stays, last, waiting for nothing.
test('X4 taking out everything after a wait doesn’t leave the wait as the last step, unremarked', () => {
  const f = tenancy();
  const out = tryIt(() => offPlan(f, { steps: ['s16', 's17', 's18', 's19', 's20'], to: 'notNeeded' }));
  if (out instanceof Refusal) return;
  const last = journeyOf(f).at(-1);
  const flagged = validateFlow(f).some((i) => i.pageId === last.id && i.level !== 'info');
  assert.ok(!isWaitPage(last) || flagged || out.said.includes('15'), `the flow ends with ${last.id}, a wait with nothing after it`);
});

// X5 (W1 worked-out decisions × per-case grounding prompt/tools): a worked-out decision isn't asked and set by hand.
test('X5 ask_user decision on a decision the flow works out doesn’t freeze it in the case as changed by the caseworker', async () => {
  const ARREARS = proc('arrears-recovery');
  const flow = draftOf(ARREARS, { cm: 'http://localhost:8787/demo/cm/' });
  const k5 = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === 'r5');
  assert.ok(flow.fields[k5].derive, 'r5 is worked out (arrears above two months’ rent)');
  const gw = scriptedGateway([{ calls: [call('ask_user', { question: 'Over two months?', decision: k5 })] }, { text: 'Done.' }]);
  const host = makeHost({ api: 'openai-completions', gateway: gw.fetch, flow, systems: { cm: 'http://localhost:8787/demo/cm/' }, answers: [{ chosen: ['Yes'] }] });
  const set = [];
  host.caseOpen = async () => 'case-1';
  host.setCaseValue = async (k, v) => { set.push([k, v]); };
  assert.equal((await createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT, route: { caseId: 'case-1', answers: [] } }).start()).ok, true);
  assert.deepEqual(set, [], 'nothing put into the case by hand for a worked-out decision');
});

// X6 (W1 worked-out values × W2 rules in the Playwright export): a worked-out value is filled, or the gap is said.
test('X6 the Playwright export doesn’t silently leave a worked-out value’s box empty', () => {
  const fields = { dob: { label: 'Date of birth', type: 'date' }, age: { label: 'Age', type: 'number', derive: { age: 'dob' } } };
  const flow = { name: 'W', fields, files: {
    'fields.json': { fields },
    'steps.json': { steps: [{ id: 's0', name: 'Read', role: 'input', profileId: 'p' }, { id: 's1', name: 'Apply', role: 'output', formId: 'f' }] },
    'profiles/pages/p.json': { schema: 'powerloader-profile/2', id: 'x/p', kind: 'extract', name: 'P', version: 'v1', match: ['http://localhost/*'], urlPattern: 'http://localhost/p/{ref}', fields: { dob: "page.valueFor('Born')" } },
    'forms/f.json': { id: 'f', url: 'http://localhost/f', fill: 'fill/f' },
    'profiles/fill/f.json': { schema: 'powerloader-profile/3', id: 'x/f', kind: 'fill', name: 'F', version: 'v1', match: ['http://localhost/*'], fields: [{ target: "page.getByLabel('Age')", value: 'CaseData.age' }] },
  } };
  const out = exportPlaywright(flow, { engineSource: '', convertProfile });
  const said = /worked out|fixme/i.test(out['flow.spec.ts']) || 'age' in JSON.parse(out['case.example.json']);
  assert.ok(said, 'the age box is worked out, marked fixme, or listed for case.json');
});

// X7 (W4 no-form flows × W1 flow/2 in the same release): Power Loader 1.5.1 refuses a flow it would misread.
test('X7 a flow with no form to fill is written in the one version, so 1.5.1 refuses it rather than adding an empty form', () => {
  const f = newFlow({ name: 'No form' });
  const e = addPage(f, 'email');
  Object.assign(e.email, { to: 'team@example.org', subject: 'A case', body: 'Please look at {ref}.' });
  removePage(f, pagesOf(f, 'output')[0].id);
  assert.equal(exportFlow(f).schema, 'powerloader-flow/5');
  assert.equal(flowSchemaFor(f), 'powerloader-flow/5');
});

// X8 (W1 × W2 format 3): the schemas.js comment and docs say format 3 has form 2; FORMATS[3] has form 1.
test('X8 the format 3 description matches FORMATS[3]', () => {
  const src = readFileSync(new URL('../../extension/lib/schemas.js', import.meta.url), 'utf8');
  const docs = readFileSync(new URL('../../docs/releasing.md', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /procedure 2 and form 2/);
  assert.doesNotMatch(docs, /flow 2, form 2 and profile 3/);
});
void coverage; void pageOf;

// ------------------------------------------------------------------ round 2 of the cross review

test('XR2-1 a worked-out decision asked while grounding sets the route only: grounding goes on, and the case works it out', async () => {
  const ARREARS = proc('arrears-recovery');
  const flow = draftOf(ARREARS, { cm: 'http://localhost:8787/demo/cm/' });
  const k5 = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === 'r5');
  const gw = scriptedGateway([{ calls: [call('ask_user', { question: 'Over two months?', decision: k5 })] }, { text: 'Done.' }]);
  const host = makeHost({ api: 'openai-completions', gateway: gw.fetch, flow, systems: { cm: 'http://localhost:8787/demo/cm/' }, answers: [{ chosen: ['Yes'] }] });
  const set = [];
  host.caseOpen = async () => 'case-1';
  host.setCaseValue = async (k, v) => { set.push([k, v]); };
  const route = { caseId: 'case-1', answers: [] };
  await createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT, route }).start();
  const said = JSON.stringify(gw.requests.at(-1));
  assert.match(said, /for this route only: the flow works it out on the case/);
  assert.deepEqual(set, [], 'not put into the case');
  assert.match(PROMPT, /For a decision the flow works out, their answer sets this route only/);
});

test('XR2-2 a wait added in the Flow builder (no step) left with nothing after it: the change is made, and the person told to remove it', () => {
  const f = tenancy();
  const w = addWaitPage(f, { after: 'p-s14', days: 3 });
  const out = offPlan(f, { steps: ['s15', 's16', 's17', 's18', 's19', 's20'], to: 'notNeeded' });
  assert.ok(out.said.includes(`the wait \`${w.id}\` is left with nothing after it: the person removes it in the Flow builder`), out.said);
  assert.ok(out.changed.some((x) => /for the person to remove in the Flow builder/.test(x)));
  // The procedure's own wait is still refused, named by its step.
  const g = tenancy();
  assert.throws(() => offPlan(g, { steps: ['s16', 's17', 's18', 's19', 's20'], to: 'notNeeded' }), /the wait \(step 15\)/);
});

test('XR2-3 an older flow file with no form to fill reads as it says, and one with later content as this version', () => {
  const f = newFlow({ name: 'No form' });
  const e = addPage(f, 'email');
  Object.assign(e.email, { to: 'team@example.org', subject: 'A case', body: 'Please look at {ref}.' });
  removePage(f, pagesOf(f, 'output')[0].id);
  const doc = JSON.parse(JSON.stringify(exportFlow(f)));
  assert.equal(doc.schema, 'powerloader-flow/5');
  const back = importFlow({ ...doc, schema: 'powerloader-flow/1' });
  assert.equal((back.flow || back).name, 'No form');
  assert.equal(pagesOf(back.flow || back, 'output').length, 0);
  addWaitPage(f, { days: 3 });
  const waits = importFlow({ ...JSON.parse(JSON.stringify(exportFlow(f))), schema: 'powerloader-flow/1' });
  assert.equal((waits.flow || waits).pages.filter((p) => p.wait).length, 1);
});
