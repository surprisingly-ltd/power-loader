// Grounding a flow made from a procedure that names few values: the assistant binds a value a page to clip shows
// that the procedure doesn't name, and it is added to the flow as a field not from the procedure (the procedure is
// unchanged); the person's added fields stay theirs. And a page drafting named, such as a graph's Start, is one the
// assistant may rename.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindValue, markSometimes, markTyped, Refusal } from '../../extension/lib/assistant/tools.js';
import { fieldFile, pageValues } from '../../extension/lib/assistant/flowfiles.js';
import { addField, compileFlow, exportFlow, importFlow, isAddedField, pageOf, validateFlow } from '../../extension/lib/flows.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, makeHost, PROMPT, draftOf, pageWrite } from './helpers/assistant.js';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const refused = (fn, re) => assert.throws(fn, (e) => e instanceof Refusal && re.test(e.message), `refused with ${re}`);
const PAGE = 'National Insurance number\nAB 12 34 56 C\nDate of birth\n01/02/1980';

test('a value the procedure doesn’t name, bound on a page to clip, is added as a field not from the procedure', () => {
  const flow = draftOf();
  const values = structuredClone(flow.procedure.doc.values);
  const lookedAt = new Map([['p-s15', PAGE]]);
  assert.match(bindValue(flow, { value: 'nationalInsuranceNumber', page: 'p-s15', label: 'National Insurance number' }, { lookedAt }),
    /^`nationalInsuranceNumber` is added to the flow, as a field not from the procedure \(the procedure is unchanged\), and bound/);
  assert.deepEqual(flow.fields.nationalInsuranceNumber, { label: 'National Insurance number', type: 'nino', added: 'ai', bound: { page: 'p-s15', label: 'National Insurance number', by: 'ai' } });
  assert.equal(flow.fields.nationalInsuranceNumber.procedure, undefined);
  bindValue(flow, { value: 'dateOfBirth', page: 'p-s15', label: 'Date of birth' }, { lookedAt });
  assert.equal(flow.fields.dateOfBirth.type, 'date', 'typed as the Flow builder guesses from its words');
  assert.deepEqual(flow.procedure.doc.values, values, 'the procedure itself is unchanged');
  assert.ok(isAddedField(flow, 'dateOfBirth'));
  assert.ok(!isAddedField(flow, 'monthlyRent'), 'a procedure value’s field isn’t added');
  // Bound again, and marked as the assistant may a procedure value's.
  bindValue(flow, { value: 'dateOfBirth', page: 'p-s15', label: 'Date of birth' }, { lookedAt });
  assert.match(markSometimes(flow, { value: 'nationalInsuranceNumber', sometimes: true }), /only some cases/);
  assert.match(markTyped(flow, { value: 'dateOfBirth' }), /typed by the caseworker/);
  // The flow is valid, keeps the mark through export and import, and a library's fields.json never carries it.
  assert.ok(!validateFlow(flow).some((i) => i.level === 'error' && ['nationalInsuranceNumber', 'dateOfBirth'].includes(i.key)));
  assert.equal(importFlow(exportFlow(flow)).fields.nationalInsuranceNumber.added, 'ai');
  assert.equal(compileFlow(flow).files['fields.json'].fields.nationalInsuranceNumber.added, undefined);
});

test('added only on a page to clip, by a key that can be one, with a label that passes every check', () => {
  const flow = draftOf();
  const lookedAt = new Map([['p-s15', PAGE], ['p-s36', 'Reference number']]);
  refused(() => bindValue(flow, { value: 'caseReference', page: 'p-s36', label: 'Reference number' }, { lookedAt }), /added only on a page to clip/);
  refused(() => bindValue(flow, { value: 'NI number', page: 'p-s15', label: 'National Insurance number' }, { lookedAt }), /no value with that id in the procedure, and no field you added/);
  refused(() => bindValue(flow, { value: 'ninoNumber', page: 'p-s15', label: 'AB 12 34 56 C' }, { lookedAt }), /someone’s details/);
  refused(() => bindValue(flow, { value: 'ninoNumber', page: 'p-s15', label: 'Not on the page' }, { lookedAt }), /isn’t in what the person let in/);
  assert.equal(flow.fields.ninoNumber, undefined, 'nothing added when refused');
});

test('a field the person added is theirs: the assistant leaves it; the files say which fields are whose', () => {
  const flow = draftOf();
  const lookedAt = new Map([['p-s15', PAGE]]);
  const mine = addField(flow, { label: 'Case note', type: 'text', long: false });
  assert.ok(isAddedField(flow, mine), 'the person’s is added too, not from the procedure');
  refused(() => markTyped(flow, { value: mine }), /the person’s, leave it/);
  refused(() => bindValue(flow, { value: mine, page: 'p-s15', label: 'Date of birth' }, { lookedAt }), /the person’s, leave it/);
  assert.match(fieldFile(flow, mine), /Not from the procedure: the person’s, read-only/);
  bindValue(flow, { value: 'dateOfBirth', page: 'p-s15', label: 'Date of birth' }, { lookedAt });
  assert.match(fieldFile(flow, 'dateOfBirth'), /Added by you while grounding, for a value a page shows: not from the procedure/);
  assert.equal(pageValues(flow, pageOf(flow, 'p-s15')).dateOfBirth, 'Date of birth', 'in its page’s values');
});

test('a page drafting named, such as a graph’s Start with no step of its own, is one the assistant may rename', async () => {
  const doc = {
    schema: 'powerloader-procedure/3', id: 'starts-with-a-question', name: 'Starts with a question',
    systems: [{ id: 'cm', name: 'Case manager' }], values: [{ id: 'amount', name: 'Amount', type: 'money' }],
    steps: [
      { id: 's1', kind: 'decide', text: 'Is it urgent?', answers: [{ answer: 'Yes', next: 's3' }, { answer: 'No' }] },
      { id: 's2', kind: 'visit', system: 'cm', text: 'Open the routine queue' },
      { id: 's3', kind: 'read', system: 'cm', text: 'Read the amount', reads: ['amount'] },
    ],
  };
  const { flow } = draftFromProcedure(doc, { systems: { cm: 'http://localhost:8787/demo/cm/' }, at: '2026-12-15T00:00:00.000Z' });
  const start = flow.pages.find((p) => p.name === 'Start');
  assert.ok(start && start.drafted && !start.procedure.length, 'drafting’s own Start page, with no step');
  const gw = scriptedGateway([{ calls: [pageWrite(start.id, { name: 'Case overview' })] }, { text: 'Renamed.' }]);
  const host = makeHost({ flow, api: 'anthropic-messages', gateway: gw.fetch });
  const session = createSession({ bundle, host, flowId: flow.id, systemPrompt: PROMPT });
  const r = await session.start();
  assert.equal(r.ok, true, r.error);
  assert.equal(pageOf(await host.flow(), start.id).name, 'Case overview');
  assert.ok(!host.events.some((e) => e.refused && /named .* themselves/.test(e.said)), 'not taken for the person’s name');
});
