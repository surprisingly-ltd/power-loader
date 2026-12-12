// Logic a flow can't express (Hardship fund award, demo/library/procedures/northshire-handbook/hardship-fund.json):
// what the assistant is told so it keeps the flow honest. A form's template that puts one value into several boxes
// (Person 1 to Person 5) is said in make_template's result; the prompt says what a flow can't work out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { createSession } from '../../extension/lib/assistant/session.js';
import { draftFromProcedure } from '../../extension/lib/procedures.js';
import { scriptedGateway } from '../tools/fake-gateway.mjs';
import { bundle, makeHost, PROMPT, call } from './helpers/assistant.js';

globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
const HF = JSON.parse(readFileSync(new URL('../../demo/library/procedures/northshire-handbook/hardship-fund.json', import.meta.url), 'utf8'));

test('make_template says when a form’s template puts one value into several boxes, and what to do', async () => {
  const flow = draftFromProcedure(HF, { at: '2026-12-11T00:00:00.000Z' }).flow;
  const gw = scriptedGateway([{ calls: [call('make_template', { page: 'p-h27' })] }, { text: 'Done.' }]);
  let host;
  // The form's template as the template request made it in the demo drive: the person's name and income in every row.
  const rows = [1, 2, 3, 4, 5].flatMap((n) => [{ target: `row.getByLabel('Person ${n}: name')`, value: 'CaseData.memberName' }, { target: `row.getByLabel('Person ${n}: weekly income (£)')`, value: 'CaseData.memberIncome' }]);
  host = makeHost({
    flow, gateway: gw.fetch,
    template: async (id) => {
      await host.updateFlow((f) => { f.pages.find((p) => p.id === id).draft = { profile: { kind: 'fill', fields: [{ target: "page.getByLabel('Client ID')", value: 'CaseData.clientId' }, ...rows] } }; });
      return { found: 11, test: { ok: true, failed: [] } };
    },
  });
  const session = createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT });
  assert.equal((await session.start()).ok, true);
  const told = JSON.stringify(gw.requests[1].body.messages.slice(-2));
  assert.match(told, /`memberName`, `memberIncome` each go into more than one box, the same value in each: when the boxes are for different things \(one for each person\), make_template again with the first box’s own words, and tell the person the others are theirs to type\./);
  assert.doesNotMatch(told, /`clientId`[^.]*more than one box/);
});

test('the prompt says what a flow works out and what it can’t, and to say so plainly', () => {
  assert.match(PROMPT, /What a flow works out, and what it can't: a decision whose answers have a `when` \(an amount, an age, a date, an "either … or"\) is worked out from the case's values/);
  assert.match(PROMPT, /a value with a `derive` \(an age, a sum, a date some days on, today\) is worked out the same way and no page reads it/);
  assert.match(PROMPT, /never say the flow works out what it doesn't\./);
  // PR-6: a check that stops the route is a decision with a stop answer; E6 M7: later work follows a wait.
  assert.match(PROMPT, /A check that stops the work when it fails \("if the total is over £1,500, stop"\) is a decide with a `when`, the answer that stops with no steps under it/);
  assert.match(PROMPT, /Work that starts days or weeks later \(a review six weeks on\): it belongs after a wait step \(kind wait, with its days\), in this flow, not left out and not a flow of its own\./);
  assert.match(PROMPT, /Prefer the wait: only when it is unclear whether the later work is this case's at all, ask the person, and take it out only on their yes/);
  assert.match(PROMPT, /A wait step \("after 14 days, check again"\) is a page of its own: the caseworker sets the case aside until the date \(a bookmark keeps the flow, the case reference and the date; the case is deleted, and its pages are clipped again when it is resumed\), nothing reminds anyone, and a decision after it can go back to it\./);
  assert.match(PROMPT, /When an answer ends the route, the steps that go on are nested in the other answers, as steps after a decision follow every answer/);
  assert.doesNotMatch(PROMPT, /compares no amounts or dates|has no "either … or"/, 'decisions on amounts, dates and either … or exist');
});

test('a value read for the caseworker’s own decision or note: still “not used”, its warning says to leave it if it is needed to decide; one a worked-out decision uses is used', async () => {
  const { validateFlow } = await import('../../extension/lib/flows.js');
  const { canonical } = await import('../../extension/lib/hash.js');
  const flow = draftFromProcedure(HF, { at: '2026-12-11T00:00:00.000Z' }).flow;
  const made = (id, keys) => {
    const p = flow.pages.find((x) => x.id === id);
    const profile = { id: `x-${id}`, match: ['http://localhost:8787/demo/*'], fields: Object.fromEntries(keys.map((k) => [k, `#${k}`])) };
    p.url = 'http://localhost:8787/demo/';
    p.draft = { kind: 'extract', profile, tested: { ok: true, fields: {}, leaks: [], snapshot: canonical(profile) } };
  };
  made('p-h2', ['caseRef', 'clientId', 'firstName', 'lastName', 'dob', 'email', 'householdSize', 'tenancyRef']);
  // Read, then "Is the client either not working, or getting Universal Credit?"; read, then "work out the review date".
  made('p-h11', ['employmentStatus', 'weeklyIncome', 'universalCredit']);
  made('p-h22', ['noticeServed']);
  const notUsed = validateFlow(flow).filter((i) => i.code === 'not-used');
  // A value a worked-out decision or value uses is used (employment status and Universal Credit decide h12; the
  // notice's date works out the review date): only what nothing uses is left.
  assert.deepEqual(notUsed.map((i) => i.key), ['email', 'weeklyIncome'], 'every one a warning, none hidden');
  assert.ok(notUsed.every((i) => i.level === 'warn'));
  const hinted = notUsed.filter((i) => i.text.endsWith('. If you need it to decide, leave it.')).map((i) => i.key);
  assert.deepEqual(hinted, ['weeklyIncome']);
  assert.equal(notUsed[0].text, 'Email address is gathered, but no form or email uses it', 'the email, read and used by nothing: no hint');
});

test('E4 review: a value read and used by nothing is a warning whatever follows its read; only a decision or note after it adds the hint', async () => {
  const { validateFlow } = await import('../../extension/lib/flows.js');
  const { canonical } = await import('../../extension/lib/hash.js');
  const doc = (next) => ({ schema: 'powerloader-procedure/1', id: 'x', name: 'X', systems: [{ id: 'cm', name: 'CM' }],
    values: [{ id: 'income', name: 'Income', type: 'money' }, { id: 'email', name: 'Email', type: 'email' }, { id: 'phone', name: 'Phone', type: 'text' }, { id: 'callDate', name: 'Call date', type: 'date' }],
    steps: [{ id: 's1', kind: 'read', system: 'cm', reads: ['income', 'email', 'phone'], text: 'Open the client record' }, next, { id: 's3', kind: 'fill', system: 'cm', fills: ['income'], text: 'Fill the form' }] });
  const checks = (next) => {
    const flow = draftFromProcedure(doc(next), { at: 'x' }).flow;
    const p = flow.pages.find((x) => x.procedure.includes('s1'));
    const profile = { id: 'x-s1', match: ['http://localhost:8787/demo/*'], fields: Object.fromEntries(['income', 'email', 'phone'].map((k) => [k, `#${k}`])) };
    p.url = 'http://localhost:8787/demo/';
    p.draft = { kind: 'extract', profile, tested: { ok: true, fields: {}, leaks: [], snapshot: canonical(profile) } };
    const all = validateFlow(flow).filter((i) => i.code === 'not-used');
    return { warn: all.map((i) => i.key), hint: all.filter((i) => /If you need it to decide, leave it\.$/.test(i.text)).map((i) => i.key) };
  };
  assert.deepEqual(checks({ id: 's2', kind: 'check', check: { value: 'income', above: 0 }, text: 'Check income is above 0' }), { warn: ['email', 'phone'], hint: [] });
  assert.deepEqual(checks({ id: 's2', kind: 'decide', text: 'Has the client agreed?', answers: [{ answer: 'Yes', steps: [] }, { answer: 'No', steps: [] }] }), { warn: ['email', 'phone'], hint: ['email', 'phone'] });
  assert.deepEqual(checks({ id: 's2', kind: 'note', notes: 'callDate', text: 'Note the date you phoned' }), { warn: ['email', 'phone'], hint: ['email', 'phone'] });
});

test('a flow’s form with a table of boxes: a box from the page only where it is one box, the rest said plainly, and the flow passes the library’s checks', async () => {
  const { JSDOM } = await import('jsdom');
  const { agentOnDom } = await import('./helpers/agent.js');
  const { SCHEMA } = await import('../../extension/lib/drafts.js');
  const { flowForm, formBoxes, isBox, tablesNotApart, applyFormAnswer, compileFlow, bindPage } = await import('../../extension/lib/flows.js');
  const { indexLibrary } = await import('../../extension/lib/library.js');
  const described = async (html) => {
    const a = agentOnDom(new JSDOM(html, { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' }));
    const form = await a.ask({ type: 'powerloader:describeForm', schema: SCHEMA, pageBoxes: true });
    const fills = async (target) => (await a.ask({ type: 'powerloader:fill', url: 'http://localhost:8787/demo/x.html', plan: { schema: SCHEMA, items: [{ target, value: 'v' }] } })).failed.length === 0;
    return { form, fills };
  };
  const rows = (cells) => [1, 2, 3].map((n) => `<tr>${cells(n)}</tr>`).join('');
  // The E4 review's tables: rows that can't be told apart offer no box, and say so.
  for (const [what, html] of [
    ['the same label in each row', `<form><table id="m"><tbody>${rows(() => '<td><input aria-label="Name"></td><td><input aria-label="Income"></td>')}</tbody></table></form>`],
    ['no labels', `<form><table id="m"><tbody>${rows(() => '<td><input></td><td><input></td>')}</tbody></table></form>`],
    ['generated ids, the same label', `<form><table id="m"><tbody>${rows((n) => `<td><label for="x${n}a9">Name</label><input id="x${n}a9"></td>`)}</tbody></table></form>`],
    // Rows uneven (E4 review, third round): row 2 has two Name boxes, so its others are found by their place.
    ['a row with two boxes of the same label', '<form><table id="m"><tbody><tr><td><input aria-label="Name"></td></tr><tr><td><input aria-label="Name"></td><td><input aria-label="Name"></td></tr></tbody></table></form>'],
  ]) {
    const { form } = await described(html);
    assert.deepEqual(formBoxes(flowForm(form)), [], what);
    assert.equal(tablesNotApart(form).length, 1, what);
  }
  // Rows labelled apart: each box from the page, and it fills one box.
  for (const [what, html] of [
    ['no tbody, a table without an id', `<form><p>x</p><table>${rows((n) => `<td><input aria-label="Person ${n} name"></td>`)}</table></form>`],
    ['a table in a table', `<form><table id="o"><tbody><tr><td><table id="i"><tbody>${rows((n) => `<td><input aria-label="Person ${n} name"></td>`)}</tbody></table></td></tr></tbody></table></form>`],
  ]) {
    const { form, fills } = await described(html);
    const boxes = formBoxes(flowForm(form));
    assert.equal(boxes.length, 3, what);
    for (const b of boxes) assert.ok(b.selector.startsWith('page.') && await fills(b.selector), `${what}: ${b.selector}`);
    assert.deepEqual(tablesNotApart(form), [], what);
  }
  // Asked without pageBoxes (a fill, a library template): no box from the page is worked out.
  {
    const a = agentOnDom(new JSDOM(readFileSync(new URL('../../demo/hardship/apply-NC-3101.html', import.meta.url), 'utf8'), { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' }));
    const plain = await a.ask({ type: 'powerloader:describeForm', schema: SCHEMA });
    assert.ok(plain.groups.length && plain.groups.every((g) => g.controls.every((c) => c.page === undefined)));
  }
  // One row's box labelled, the others found by their place in the row: only the labelled one, and the rest said.
  {
    const { form, fills } = await described('<form><table id="m"><tbody><tr><td><input aria-label="Lead name"></td></tr><tr><td><input></td></tr><tr><td><input></td></tr></tbody></table></form>');
    const boxes = formBoxes(flowForm(form));
    assert.deepEqual(boxes.map((b) => b.selector), ["page.locator('#m > tbody > tr').getByLabel('Lead name', { exact: true })"]);
    assert.ok(await fills(boxes[0].selector));
    assert.equal(tablesNotApart(form).length, 1);
  }
  // The hardship fund application (demo/hardship/apply-*.html): Person 1 to 5, each box from the page.
  const { form, fills } = await described(readFileSync(new URL('../../demo/hardship/apply-NC-3101.html', import.meta.url), 'utf8'));
  const flowsForm = flowForm(form);
  assert.equal(flowForm(flowsForm), flowsForm, 'once only');
  const boxes = formBoxes(flowsForm);
  const person = boxes.filter((b) => /Person \d/.test(b.selector));
  assert.equal(person.length, 10);
  assert.equal(person[0].selector, "page.locator('#members > tbody > tr').getByLabel('Person 1: name', { exact: true })");
  for (const b of person) assert.ok(await fills(b.selector), b.selector);
  // A box chosen before as the row's own (row.…) is still that box, so it isn't offered again.
  assert.ok(isBox("row.getByLabel('Person 1: name', { exact: true })", person[0]));
  // The AI's answer names the boxes as it was shown them; the flow made from them has no library problem.
  const flow = draftFromProcedure(HF, { at: '2026-12-11T00:00:00.000Z' }).flow;
  bindPage(flow, 'p-h27', { url: 'http://localhost:8787/demo/hardship/apply-NC-1.html', title: 'Apply', values: [] });
  const r = applyFormAnswer(flow, 'p-h27', { fields: [{ box: boxes[0].selector, label: 'Client ID', key: 'clientId' }, { box: person[0].selector, label: 'Name', key: 'memberName' }, { box: person[1].selector, label: 'Weekly income', key: 'memberIncome' }] }, boxes);
  assert.equal(r.mapped, 3);
  const libraryProblems = (f) => { const { files, hosts } = compileFlow(f); return indexLibrary({ files }, { approvedHosts: hosts }).problems.map((x) => x.errors[0]); };
  assert.deepEqual(libraryProblems(flow), []);
  // As it was before: the box in the row as describeForm names it, which the library refuses in a flow's form.
  const raw = form.groups[0].controls[0];
  applyFormAnswer(flow, 'p-h27', { fields: [{ box: raw.selector, label: 'First name', key: 'firstName' }] }, [raw]);
  assert.match(libraryProblems(flow).join(), /row is a list item, and this isn’t inside a list/);
});

test('write_steps writes steps whose answer reads like the route ends with steps still after it, and says so; a step that stops something isn’t one', async () => {
  const { writeSteps, endsRoute } = await import('../../extension/lib/assistant/tools.js');
  const { newFlow } = await import('../../extension/lib/flows.js');
  const values = [{ id: 'arrears', name: 'Arrears', type: 'money' }, { id: 'advice', name: 'Advice given', type: 'longtext' }, { id: 'age', name: 'Age', type: 'number' }];
  const small = { answer: '£500 or less', steps: [{ id: 's3', kind: 'note', notes: 'advice', text: 'Give the client advice on paying and write down what you told them, then stop' }] };
  const after = [{ id: 's4', kind: 'note', notes: 'age', text: 'Work out the client’s age from their date of birth' }, { id: 's5', kind: 'other', text: 'Send the application' }];
  // As the assistant wrote it in the demo drive (E4 drive 2): the steps that go on after the decision, for every answer.
  const flat = { values, steps: [{ id: 's1', kind: 'read', system: 'hm', reads: ['arrears'], text: 'Read the arrears' }, { id: 's2', kind: 'decide', text: 'Are the arrears over £500?', answers: [{ answer: 'Over £500', steps: [] }, small] }, ...after], systems: [{ id: 'hm', name: 'Harbour Homes' }] };
  const blank = () => ({ ...newFlow({ name: 'Hardship fund' }), pages: [] });
  const f = blank();
  const said = writeSteps(f, flat);
  assert.match(said, /^The steps are written/, 'written, never refused');
  assert.ok(f.procedure?.doc, 'the steps are the flow’s');
  assert.match(said, /`s3` reads like the route ends, but `s4`, `s5` still follow its answer “£500 or less”: if the route ends there, nest the steps that go on under the other answers/);
  const nested = structuredClone(flat);
  nested.steps = [nested.steps[0], { ...nested.steps[1], answers: [{ answer: 'Over £500', steps: after }, small] }];
  assert.doesNotMatch(writeSteps(blank(), nested), /reads like the route ends/);
  // Once a page is made, the steps written before can't move: the person is told, never to nest them.
  const madeFlow = blank();
  writeSteps(madeFlow, flat);
  madeFlow.pages[0].draft = { kind: 'extract' };
  const more = structuredClone(flat);
  more.steps.push({ id: 's6', kind: 'other', text: 'Phone the client' });
  const later = writeSteps(madeFlow, more);
  assert.match(later, /`s3` reads like the route ends, but `s4`, `s5`, `s6` still follow its answer “£500 or less”: pages are made, so those steps stay where they are, and the route’s later steps still follow; tell the person, who can change it in the Flow builder/);
  assert.doesNotMatch(later, /nest the steps/);
  // The E4 reviews' words: what ends a route (a sentence of its own, the end of one, or an order opening one), and
  // what only mentions an end.
  for (const t of ['Write to the client, then stop', 'Stop.', 'Close the case', 'End the review here', 'That is the end of the process', 'Advise them and stop here', 'No further action',
    'Stop: the fund can’t help.', 'Stop here', 'Do not proceed', 'Go no further', 'Nothing more to do', 'That ends the review', 'Ends here', 'Give advice. Stop.',
    'No further action needed', 'Take no further action', 'Close the case on the system', 'The case is closed', 'The review stops here', 'Stop here, the client is not eligible.', 'End.', 'Done']) assert.ok(endsRoute(t), t);
  for (const t of ['Stop the direct debit on the rent account', 'Tell the client the nearest bus stop to the office', 'Note that the boiler stopped working', 'Record the outcome on the case',
    'The process ends when the client pays', 'We close the case after the review', 'Send the no further action letters', 'Stop the payments and tell the client',
    'Stop. Then email the client', 'Stop here, then email the client', 'The case is closed when they pay', 'Mark the task done']) assert.ok(!endsRoute(t), t);
});

test('a flow’s form for the AI (seen): a hidden row’s box isn’t described, but its label still counts, so no box from the page finds it too', async () => {
  const { JSDOM } = await import('jsdom');
  const { agentOnDom } = await import('./helpers/agent.js');
  const { SCHEMA } = await import('../../extension/lib/drafts.js');
  const page = (hiddenRow) => `<h2>Household</h2><table id="hh"><thead><tr><th>Person</th><th>Details</th></tr></thead><tbody>
    <tr><td>1</td><td><label>Name <input name="n1"></label></td></tr>${hiddenRow ? '<tr style="visibility:hidden"><td>template</td><td><label>Name <input name="n0"></label></td><td><label>Template note <input name="t0"></label></td></tr>' : ''}</tbody></table>`;
  const form = async (html, seen) => {
    const a = agentOnDom(new JSDOM(html, { url: 'http://localhost:8787/demo/x.html', runScripts: 'outside-only' }));
    return a.ask({ type: 'powerloader:describeForm', schema: SCHEMA, pageBoxes: true, seen });
  };
  // One row: its Name box is also offered from the page.
  const one = await form(page(false), true);
  assert.equal(one.groups[0].controls.length, 1);
  assert.ok(one.groups[0].controls[0].page, 'one Name box in the table: offered from the page');
  // A hidden template row with a Name box too: not described, but a locator from the page would find two boxes.
  for (const seen of [true, false]) {
    const two = await form(page(true), seen);
    assert.equal(two.groups.length, 1);
    assert.deepEqual(two.groups[0].controls.map((c) => c.label), seen ? ['Name'] : ['Name', 'Template note'], `seen ${seen}: the hidden row’s boxes described only when not for the AI`);
    assert.equal(two.groups[0].controls[0].page, undefined, `seen ${seen}: no box from the page, which would find the hidden one too`);
  }
});
