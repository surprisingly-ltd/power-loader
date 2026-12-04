// Drafting a flow from a blueprint by rule (docs/plans/blueprints.md, *Drafting by rule*): draftFromBlueprint()
// against the reviewed drafts in fixtures/blueprints/drafts/, the rules checked on every valid fixture and on 500
// generated blueprints (a seeded generator: a failure prints its seed to replay), coverage() and the
// *Blueprint steps for this page* guidance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync, readdirSync } from 'node:fs';
import '../../extension/lib/extract.js';
import { GUIDANCE_CHARS, KINDS, blueprintGuidance, coverage, draftFromBlueprint, flattenSteps, kindOf, validateBlueprint } from '../../extension/lib/blueprints.js';
import { compileFlow, exportFlow, guessType, importFlow, removePage, validateFlow } from '../../extension/lib/flows.js';
import { TYPES, ruleErrors, typeOf } from '../../extension/lib/fields.js';
import { conditionsOf } from '../../extension/lib/journey.js';
import { RENT_LIMIT } from '../../tools/build-demo-systems.mjs';

const root = new URL('../../', import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const validFiles = readdirSync(new URL('fixtures/blueprints/valid/', root)).sort();
const fixture = (f) => readJson(`fixtures/blueprints/valid/${f}`);
const demoFields = readJson('demo/library/fields.json').fields;
// A drafts/ file's inputs: fields names a library's fields.json, systems are this computer's addresses.
const inputsOf = (input = {}) => ({ ...(input.fields ? { fields: readJson(input.fields).fields } : {}), ...(input.systems ? { systems: input.systems } : {}) });

// ------------------------------------------------------------------ the rules, checked on any draft

const pathKey = (path) => JSON.stringify(path.map((p) => [p.step, p.answer]));
const within = (outer, inner) => outer.length <= inner.length && outer.every((p, i) => p.step === inner[i].step && p.answer === inner[i].answer);
const ownKey = (step, k) => Object.hasOwn(KINDS[kindOf(step)].keys, k);

/** Every rule of *Drafting by rule* that can be checked on a draft from its blueprint. Throws on the first broken one. */
function checkDraft(bp, { fields: library = {}, systems = {} } = {}) {
  const before = structuredClone(bp);
  const { flow, notes } = draftFromBlueprint(bp, { fields: library, systems });
  assert.deepEqual(bp, before, 'the blueprint is not changed');
  assert.deepEqual(draftFromBlueprint(bp, { fields: library, systems }), { flow, notes }, 'the same input gives the same draft');
  assert.deepEqual(flow.blueprint.doc, bp, 'the flow keeps a copy of the blueprint');
  const flat = flattenSteps(bp);
  const pathOf = new Map(flat.map(({ step, path }) => [step.id, path]));
  const ruleList = flow.pages.flatMap((p) => (p.form?.rules || []).map((r) => ({ page: p, rule: r })));
  // A value's field is keyed by its id; a step's own field never is (a step and a value may share an id).
  const valueIds = new Set((bp.values || []).map((v) => v.id));
  const fieldsFrom = (from) => Object.keys(flow.fields).filter((k) => flow.fields[k].blueprint === from && !(k === from && valueIds.has(from)));
  const valueFields = (vid) => Object.keys(flow.fields).filter((k) => flow.fields[k].blueprint === vid && k === vid);

  // How each value is used, by the keys its steps' kinds use.
  const uses = new Map();
  const use = (v, how) => { if (!uses.has(v)) uses.set(v, new Set()); uses.get(v).add(how); };
  for (const { step } of flat) {
    for (const k of ['reads', 'fills']) if (ownKey(step, k) && Array.isArray(step[k])) step[k].forEach((v) => use(v, k));
    if (ownKey(step, 'notes') && typeof step.notes === 'string') use(step.notes, 'notes');
    if (ownKey(step, 'check') && step.check) use(step.check.value, 'checks');
  }

  // Every step in exactly one place, of the kind its rule says.
  for (const { step } of flat) {
    const kind = kindOf(step);
    const pages = flow.pages.filter((p) => p.blueprint?.includes(step.id));
    const own = fieldsFrom(step.id);
    const rules = ruleList.filter((r) => r.rule.blueprint === step.id);
    const viaValue = kind === 'note' && typeof step.notes === 'string' ? valueFields(step.notes) : [];
    const places = pages.length + own.length + (rules.length ? 1 : 0) + viaValue.length;
    assert.equal(places, 1, `step ${step.id} is in ${places} places`);
    if (kind === 'read') assert.equal(pages[0]?.role, 'input', `read ${step.id} is on a page to clip`);
    if (kind === 'fill') assert.equal(pages[0]?.role, 'output', `fill ${step.id} is a form to fill`);
    if (kind === 'email') {
      const e = pages[0]?.email;
      assert.equal(pages[0]?.role, 'email', `email ${step.id} is an email to send`);
      assert.equal(notes.some((n) => n.code === 'email-recipient' && n.step === step.id), !!(e.to || e.cc), `a kept recipient of ${step.id} is noted, and only then`);
      assert.equal(notes.some((n) => n.code === 'email-placeholder' && n.step === step.id), /\{[A-Za-z][A-Za-z0-9_]*\}/.test(e.subject + e.body), `a {name} copied into ${step.id} is noted, and only then`);
    }
    if (kind === 'visit' || kind === 'other') assert.equal(pages.length, 1, `${kind} ${step.id} is on a page`);
    if (kind === 'decide') {
      const f = flow.fields[own[0]];
      assert.deepEqual([f.type, f.options, f.manual], ['choice', step.answers.map((a) => a.answer), true], `decision ${step.id} is a choice the caseworker types`);
    }
    if (kind === 'note' && typeof step.notes !== 'string') assert.deepEqual([flow.fields[own[0]].type, flow.fields[own[0]].manual], ['longtext', true]);
    if (kind === 'check') {
      const c = step.check;
      const how = c && ['below', 'above', 'equals'].find((k) => k in c);
      // Forms at the check's path or under it: a form on another branch isn't one the check is for.
      const forms = flow.pages.filter((p) => p.role === 'output' && p.blueprint.some((sid) => { const s = flat.find((x) => x.step.id === sid).step; return kindOf(s) === 'fill' && (s.fills || []).includes(c?.value); })
        && within(pathOf.get(step.id), pathOf.get(p.blueprint[0])));
      const rule = c && { field: c.value, [how]: c[how], blueprint: step.id };
      if (c && uses.get(c.value).has('reads') && forms.length && !ruleErrors(rule, flow.fields).length) {
        assert.deepEqual(rules.map((r) => r.page.id).sort(), forms.map((p) => p.id).sort(), `check ${step.id} is a rule on every form that fills ${c.value}`);
        for (const r of rules) assert.deepEqual(r.rule, rule);
      } else assert.deepEqual([flow.fields[own[0]]?.type, flow.fields[own[0]]?.manual], ['boolean', true], `check ${step.id} is a yes/no the caseworker types`);
    }
    for (const p of pages) assert.equal(pathKey(pathOf.get(step.id)), pathKey(pathOf.get(p.blueprint[0])), `page ${p.id} doesn't mix paths`);
  }
  // A page's steps never straddle a decision at their path: the words after it go after its answers' pages.
  const indexOf = new Map(flat.map(({ step }, i) => [step.id, i]));
  for (const p of flow.pages) {
    const at = p.blueprint.map((sid) => indexOf.get(sid));
    for (let n = 1; n < at.length; n++) {
      const between = flat.slice(at[n - 1] + 1, at[n]).filter((x) => kindOf(x.step) === 'decide' && pathKey(x.path) === pathKey(pathOf.get(p.blueprint[0])));
      assert.equal(between.length, 0, `page ${p.id} has steps on both sides of decision ${between[0]?.step.id}`);
    }
  }
  // A note's words and a decision's question are a line on a page at the step's own path, so they show only when
  // it applies; a page with no steps of its own (Start, or one made for such a line) has the path of its lines.
  const lineOf = ({ step }) => (kindOf(step) === 'note' ? step.text : kindOf(step) === 'decide' ? `Answer “${flow.fields[fieldsFrom(step.id)[0]].label}”` : null);
  const lined = flat.filter((x) => lineOf(x) !== null);
  const cut = notes.some((n) => n.code === 'text-cut');
  const decisionKeyOf = (sid) => fieldsFrom(sid)[0];
  const whenOf = (path) => path.map((x) => ({ field: decisionKeyOf(x.step), is: 'equals', value: x.answer }));
  if (!cut) {
    for (const x of lined) {
      const on = flow.pages.filter((p) => p.step.text.split('\n').includes(lineOf(x)) && isDeepStrictEqual(conditionsOf(p.step.when), whenOf(x.path)));
      assert.ok(on.length, `the line of ${x.step.id} is on a page at its path`);
    }
  }

  // Every value a step uses is one field, keyed by its id; a value no step uses is none.
  for (const v of bp.values || []) {
    const from = Object.keys(flow.fields).filter((k) => flow.fields[k].blueprint === v.id && (k === v.id || !flat.some((x) => x.step.id === v.id)));
    if (!uses.has(v.id)) { assert.equal(from.length, 0, `unused value ${v.id} has no field`); continue; }
    assert.deepEqual(from, [v.id], `value ${v.id} is one field keyed by its id`);
    const f = flow.fields[v.id];
    const how = uses.get(v.id);
    const typed = !how.has('reads') && (how.has('notes') || how.has('checks'));
    if (Object.hasOwn(library, v.id)) {
      assert.equal(typeOf(f), typeOf(library[v.id]), `${v.id} is the library's field`);
      assert.equal(f.label, library[v.id].label);
      const type = v.type || guessType(v.name);
      assert.equal(notes.some((n) => n.code === 'clash' && n.value === v.id), typeOf(library[v.id]) !== type, `a clash on ${v.id} is noted, and only a clash`);
    } else assert.equal(typeOf(f), v.type || guessType(v.name), `${v.id} has its type hint, or a guess from its name`);
    if (typed) assert.equal(f.manual, true, `${v.id} is typed by the caseworker`);
    else if (!Object.hasOwn(library, v.id)) assert.equal(f.manual, undefined, `${v.id} isn't typed`);
  }

  // Conditions from the path of the page's steps; required fields are the read ones.
  const decisionKey = decisionKeyOf;
  for (const p of flow.pages) {
    const holds = lined.find((x) => p.step.text.split('\n').includes(lineOf(x)) && isDeepStrictEqual(conditionsOf(p.step.when), whenOf(x.path)));
    const path = p.blueprint.length ? pathOf.get(p.blueprint[0]) : holds ? holds.path : [];
    const want = path.map((x) => ({ field: decisionKey(x.step), is: 'equals', value: x.answer }));
    assert.deepEqual(conditionsOf(p.step.when), want, `page ${p.id}'s condition is its path`);
    if (want.length === 1) assert.ok(!Array.isArray(p.step.when), 'one condition is kept on its own');
    if (p.role === 'output') for (const k of p.required) assert.ok(uses.get(k)?.has('reads'), `${p.id} requires only read values`);
    const on = p.blueprint.map((sid) => flat.find((x) => x.step.id === sid).step).find((s) => ['visit', 'read', 'fill'].includes(kindOf(s)) && typeof s.system === 'string');
    assert.equal(p.url, on && Object.hasOwn(systems, on.system) ? systems[on.system] : '', `page ${p.id} has its system's address, if this computer has one`);
    assert.equal(p.drafted, true);
  }
  assert.deepEqual(flow.journey, flow.pages.map((p) => p.id));
  assert.equal(new Set(flow.journey).size, flow.pages.length, 'page ids are unique');
  assert.ok(flow.pages.some((p) => p.role === 'input') && flow.pages.some((p) => p.role === 'output'), 'a flow has a page to clip and a form to fill');

  // Valid, but for pages not made yet (and an email the procedure gives no words for).
  const errors = validateFlow(flow).filter((i) => i.level === 'error');
  for (const e of errors) {
    const p = flow.pages.find((x) => x.id === e.pageId);
    // An email's {name} is the procedure's words, copied and noted: one that isn't a field is for the person.
    const unknownName = e.code === 'email-bad' && /\{[A-Za-z]\w*\}/.test(e.text) && notes.some((n) => n.code === 'email-placeholder' && p.blueprint.includes(n.step));
    const ok = (e.code === 'unbound' && ['input', 'output'].includes(p?.role)) || (e.code === 'email-bad' && /needs a subject or some text$/.test(e.text) && !p.email.subject.trim() && !p.email.body.trim()) || unknownName;
    assert.ok(ok, `unexpected error: ${e.code} ${e.text}`);
  }
  // coverage() finds every step, and every value used.
  const cov = coverage(flow, bp);
  assert.equal(cov.missing, 0);
  for (const v of cov.values) assert.equal(v.key, uses.has(v.id) ? v.id : null);
  // Library files never carry what a flow keeps about its blueprint.
  const files = JSON.stringify(compileFlow(flow).files);
  assert.ok(!/"blueprint":|"drafted":|"bound":/.test(files), 'compileFlow() leaves the blueprint keys out');
  return { flow, notes };
}

// ------------------------------------------------------------------ the reviewed drafts

test('every valid fixture drafts as its reviewed file in drafts/', () => {
  const drafts = readdirSync(new URL('fixtures/blueprints/drafts/', root)).sort();
  assert.deepEqual(drafts, validFiles, 'one draft for each valid fixture');
  for (const f of validFiles) {
    const bp = fixture(f);
    const want = readJson(`fixtures/blueprints/drafts/${f}`);
    const got = draftFromBlueprint(bp, inputsOf(want.input));
    assert.deepEqual(got.flow.blueprint.doc, bp, f);
    delete got.flow.blueprint.doc;
    assert.deepEqual(got, { flow: want.flow, notes: want.notes }, f);
  }
});

test('every valid fixture keeps every drafting rule', () => {
  for (const f of validFiles) checkDraft(fixture(f), inputsOf(readJson(`fixtures/blueprints/drafts/${f}`).input));
  // And with the demo library's fields, and every system given an address.
  for (const f of validFiles) {
    const bp = fixture(f);
    checkDraft(bp, { fields: demoFields, systems: Object.fromEntries((bp.systems || []).map((s, i) => [s.id, `https://system${i}.example/start`])) });
  }
});

// ------------------------------------------------------------------ rules, one by one

const bp = (steps, extra = {}) => ({ schema: 'powerloader-blueprint/1', id: 'b', name: 'B', steps, ...extra });
const sys = { systems: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
const vals = (...ids) => ({ values: ids.map((id) => ({ id, name: id, ...(/amount/i.test(id) ? { type: 'money' } : {}) })) });
const draft = (doc, opts) => { assert.deepEqual(validateBlueprint(doc).errors, []); return draftFromBlueprint(doc, opts); };
const pageWith = (flow, sid) => flow.pages.find((p) => p.blueprint.includes(sid));

test('a visit is its own page when first, before another system or before a step on no system; otherwise the next page’s first line', () => {
  const { flow } = draft(bp([
    { id: 'v1', kind: 'visit', system: 'a', text: 'First' },
    { id: 'v2', kind: 'visit', system: 'a', text: 'Same system' },
    { id: 'v3', kind: 'visit', system: 'a', text: 'Same again' },
    { id: 'r1', kind: 'read', system: 'a', text: 'Read', reads: ['x'] },
    { id: 'v4', kind: 'visit', system: 'a', text: 'Other system next' },
    { id: 'f1', kind: 'fill', system: 'b', text: 'Fill', fills: ['x'] },
    { id: 'v5', kind: 'visit', system: 'b', text: 'Before a note' },
    { id: 'n1', kind: 'note', text: 'Note it', notes: 'y' },
    { id: 'v6', kind: 'visit', system: 'b', text: 'Last' },
  ], { ...sys, ...vals('x', 'y') }));
  assert.equal(pageWith(flow, 'v1').role, 'guide');
  assert.equal(pageWith(flow, 'v2'), pageWith(flow, 'r1'));
  assert.equal(pageWith(flow, 'v3'), pageWith(flow, 'r1'));
  assert.equal(pageWith(flow, 'r1').step.text, 'Same system\nSame again\nRead', 'joined visits are its first lines, in order');
  for (const v of ['v4', 'v5', 'v6']) assert.equal(pageWith(flow, v).role, 'guide', v);
  assert.equal(pageWith(flow, 'r1').name, 'Read', 'named after its own step');
  // A visit at the end of a branch doesn't join the step after the decision.
  const branch = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'R', reads: ['x'] },
    { id: 'd', kind: 'decide', text: 'Q?', answers: [{ answer: 'Yes', steps: [{ id: 'v', kind: 'visit', system: 'a', text: 'V' }] }, { answer: 'No' }] },
    { id: 'r2', kind: 'read', system: 'a', text: 'R2', reads: ['x'] },
  ], { ...sys, ...vals('x') })).flow;
  assert.equal(pageWith(branch, 'v').role, 'guide');
  assert.notEqual(pageWith(branch, 'v'), pageWith(branch, 'r2'));
});

test('consecutive reads on one system at one path are one page; another system, a step between or a branch starts a new one', () => {
  const { flow, notes } = draft(bp([
    { id: 'r1', kind: 'read', system: 'a', text: 'One', reads: ['x'] },
    { id: 'r2', kind: 'read', system: 'a', text: 'Two', reads: ['y'] },
    { id: 'r3', kind: 'read', system: 'b', text: 'Three', reads: ['x'] },
    { id: 'o', kind: 'other', text: 'Between' },
    { id: 'r4', kind: 'read', system: 'b', text: 'Four' },
  ], { ...sys, ...vals('x', 'y') }));
  assert.deepEqual(flow.pages.filter((p) => p.role === 'input').map((p) => p.blueprint), [['r1', 'r2'], ['r3', 'o'], ['r4']]);
  assert.ok(notes.some((n) => n.code === 'read-no-values' && n.step === 'r4'), 'a read with no reads makes its page and is noted');
});

test('a note is its value’s field, typed, with its words on the page before it; with no value, a longtext field', () => {
  const { flow } = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['x'] },
    { id: 'n', kind: 'note', text: 'Write down why', notes: 'why' },
    { id: 'n2', kind: 'note', text: 'Write down anything else' },
  ], { ...sys, ...vals('x', 'why') }));
  assert.deepEqual(flow.fields.why, { label: 'why', manual: true, blueprint: 'why', drafted: true });
  assert.deepEqual(flow.fields.writeDownAnythingElse, { label: 'Write down anything else', type: 'longtext', manual: true, blueprint: 'n2', drafted: true });
  assert.equal(pageWith(flow, 'r').step.text, 'Read\nWrite down why\nWrite down anything else');
});

test('a check is a rule on every form at its path or under it that fills a gathered value; otherwise a yes/no for the caseworker', () => {
  const { flow } = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['amount', 'kind'] },
    { id: 'c1', kind: 'check', text: 'Under 100', check: { value: 'amount', below: 100 } },
    { id: 'c2', kind: 'check', text: 'Over 1', check: { value: 'amount', above: 1 } },
    { id: 'c3', kind: 'check', text: 'Is A', check: { value: 'kind', equals: 'A' } },
    { id: 'c4', kind: 'check', text: 'Typed amount under 5', check: { value: 'typedAmount', below: 5 } },
    { id: 'c5', kind: 'check', text: 'Read but never filled', check: { value: 'other', equals: 'B' } },
    { id: 'c6', kind: 'check', text: 'Just confirm it' },
    { id: 'r2', kind: 'read', system: 'a', text: 'Read more', reads: ['other'] },
    { id: 'f1', kind: 'fill', system: 'b', text: 'Fill one', fills: ['amount', 'kind', 'typedAmount'] },
    { id: 'f2', kind: 'fill', system: 'b', text: 'Fill two', fills: ['amount'] },
  ], { ...sys, ...vals('amount', 'kind', 'typedAmount', 'other') }));
  assert.deepEqual(pageWith(flow, 'f1').form.rules, [
    { field: 'amount', below: 100, blueprint: 'c1' }, { field: 'amount', above: 1, blueprint: 'c2' }, { field: 'kind', equals: 'A', blueprint: 'c3' }]);
  assert.deepEqual(pageWith(flow, 'f2').form.rules, [{ field: 'amount', below: 100, blueprint: 'c1' }, { field: 'amount', above: 1, blueprint: 'c2' }]);
  assert.equal(flow.fields.typedAmount.manual, true, 'checked and never read: typed');
  for (const [sid, label] of [['c4', 'Typed amount under 5'], ['c5', 'Read but never filled'], ['c6', 'Just confirm it']]) {
    const key = Object.keys(flow.fields).find((k) => flow.fields[k].blueprint === sid);
    assert.deepEqual(flow.fields[key], { label, type: 'boolean', manual: true, blueprint: sid, drafted: true }, sid);
  }
  assert.deepEqual(pageWith(flow, 'f1').required, ['amount', 'kind'], 'read values are required by the forms; typed ones are not');
  // A library field that can't have the rule: a yes/no, and noted.
  const lib = { amount: { label: 'Amount', type: 'text' } };
  const clash = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['amount'] },
    { id: 'c', kind: 'check', text: 'Under 100', check: { value: 'amount', below: 100 } },
    { id: 'f', kind: 'fill', system: 'b', text: 'Fill', fills: ['amount'] },
  ], { ...sys, ...vals('amount') }), { fields: lib });
  assert.equal(pageWith(clash.flow, 'f').form, undefined);
  assert.deepEqual(clash.notes.map((n) => n.code), ['clash', 'check-not-rule']);
  // A check in one branch is a rule only on the forms there and under it; with none there, a yes/no, noted.
  const branches = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['amount'] },
    { id: 'd', kind: 'decide', text: 'Q?', answers: [
      { answer: 'Yes', steps: [
        { id: 'c', kind: 'check', text: 'Under 100', check: { value: 'amount', below: 100 } },
        { id: 'd2', kind: 'decide', text: 'Q2?', answers: [{ answer: 'Yes', steps: [{ id: 'f1', kind: 'fill', system: 'b', text: 'Fill deeper', fills: ['amount'] }] }, { answer: 'No' }] }] },
      { answer: 'No', steps: [
        { id: 'c2', kind: 'check', text: 'Over 5', check: { value: 'amount', above: 5 } },
        { id: 'f2', kind: 'fill', system: 'b', text: 'Fill other', fills: ['amount'] }] }] },
    { id: 'c3', kind: 'check', text: 'Under 50', check: { value: 'amount', below: 50 } },
    { id: 'f3', kind: 'fill', system: 'b', text: 'Fill after', fills: ['amount'] },
    { id: 'd3', kind: 'decide', text: 'Q3?', answers: [{ answer: 'Yes', steps: [{ id: 'c4', kind: 'check', text: 'Above 1', check: { value: 'amount', above: 1 } }] }, { answer: 'No' }] },
  ], { ...sys, ...vals('amount') }));
  const rulesOn = (sid) => (pageWith(branches.flow, sid).form?.rules || []).map((x) => x.blueprint);
  assert.deepEqual([rulesOn('f1'), rulesOn('f2'), rulesOn('f3')], [['c', 'c3'], ['c2', 'c3'], ['c3']]);
  const yesNo = Object.keys(branches.flow.fields).find((k) => branches.flow.fields[k].blueprint === 'c4');
  assert.deepEqual(branches.flow.fields[yesNo], { label: 'Above 1', type: 'boolean', manual: true, blueprint: 'c4', drafted: true });
  assert.deepEqual(branches.notes.filter((n) => n.code === 'check-not-rule'), [{ code: 'check-not-rule', step: 'c4', text: 'Step c4 checks amount, but no form that fills it is on the step’s branch, so the caseworker confirms it' }]);
});

test('a decision is a choice the caseworker types, asked on the page before it at its path, and every step under it has its condition', () => {
  const { flow } = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['x'] },
    { id: 'd', kind: 'decide', text: 'Which way?', answers: [
      { answer: 'Left', steps: [{ id: 'd2', kind: 'decide', text: 'And then?', answers: [{ answer: 'Up', steps: [{ id: 'f', kind: 'fill', system: 'b', text: 'Fill', fills: ['x'] }] }, { answer: 'Down' }] }] },
      { answer: 'Right', steps: [{ id: 'o', kind: 'other', text: 'Go right' }] }] },
  ], { ...sys, ...vals('x') }));
  assert.deepEqual(flow.fields.whichWay, { label: 'Which way?', type: 'choice', options: ['Left', 'Right'], manual: true, blueprint: 'd', drafted: true });
  assert.equal(pageWith(flow, 'r').step.text, 'Read\nAnswer “Which way?”');
  // A decision first in its branch is asked on a page of its own there, never on a page with another condition.
  const asked = flow.pages.find((p) => p.step.text === 'Answer “And then?”');
  assert.deepEqual([asked.id, asked.name, asked.blueprint, asked.step.when], ['p-d2', 'And then?', [], { field: 'whichWay', is: 'equals', value: 'Left' }]);
  assert.deepEqual(flow.journey.slice(0, 3), ['p-r', 'p-d2', 'p-f'], 'asked before the pages its answers lead to');
  assert.deepEqual(pageWith(flow, 'f').step.when, [{ field: 'whichWay', is: 'equals', value: 'Left' }, { field: 'andThen', is: 'equals', value: 'Up' }]);
  assert.deepEqual(pageWith(flow, 'o').step.when, { field: 'whichWay', is: 'equals', value: 'Right' }, 'a branch with only words gets a page of its own');
  // A procedure that starts with a question starts with a page to visit for it.
  const first = draft(bp([{ id: 'd', kind: 'decide', text: 'Q?', answers: [{ answer: 'Yes', steps: [{ id: 'r', kind: 'read', system: 'a', text: 'R', reads: ['x'] }] }, { answer: 'No' }] }], { ...sys, ...vals('x') }));
  assert.deepEqual(first.flow.pages.map((p) => [p.id, p.name, p.step.text]), [['p-start', 'Start', 'Answer “Q?”'], ['p-r', 'R', 'R'], ['p-form', 'Form to fill', '']]);
  assert.ok(first.notes.some((n) => n.code === 'start'));
  // With an always-needed first page, the question goes there.
  const empty = draft(bp([{ id: 'd', kind: 'decide', text: 'Q?', answers: [{ answer: 'Yes' }, { answer: 'No' }] }, { id: 'r', kind: 'read', system: 'a', text: 'R', reads: ['x'] }], { ...sys, ...vals('x') }));
  assert.equal(pageWith(empty.flow, 'r').step.text, 'Answer “Q?”\nR');
  // A note in a branch: on the page before it there; with none, the first page there; never one outside.
  const notes = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'R', reads: ['x'] },
    { id: 'd', kind: 'decide', text: 'Q?', answers: [
      { answer: 'Yes', steps: [{ id: 'n1', kind: 'note', text: 'Note first' }, { id: 'v', kind: 'visit', system: 'a', text: 'V' }, { id: 'n2', kind: 'note', text: 'Note after' }] },
      { answer: 'No', steps: [{ id: 'n3', kind: 'note', text: 'Only a note' }] }] },
  ], { ...sys, ...vals('x') })).flow;
  assert.equal(pageWith(notes, 'r').step.text, 'R\nAnswer “Q?”');
  assert.equal(pageWith(notes, 'v').step.text, 'Note first\nV\nNote after');
  const own = notes.pages.find((p) => p.step.text === 'Only a note');
  assert.deepEqual([own.id, own.blueprint, own.step.when], ['p-n3', [], { field: 'q', is: 'equals', value: 'No' }]);
});

test('an email copies its words and keeps only recipients that are email addresses, noting each kept one and each {name}', () => {
  const { flow, notes } = draft(bp([
    { id: 'e1', kind: 'email', text: 'Tell them', email: { to: ' team@example.org ', cc: 'your manager', subject: 'S', body: 'B' } },
    { id: 'e2', kind: 'email', text: 'Tell two', email: { to: 'a@example.org, b@example.org', cc: 'c@example.org' } },
  ]));
  assert.deepEqual(pageWith(flow, 'e1').email, { to: 'team@example.org', cc: '', subject: 'S', body: 'B' });
  assert.deepEqual(pageWith(flow, 'e2').email, { to: '', cc: 'c@example.org', subject: '', body: '' });
  assert.equal(pageWith(flow, 'e1').step.text, 'Tell them');
  assert.deepEqual(notes.filter((n) => n.step), [
    { code: 'email-recipient', step: 'e1', text: 'Step e1’s email goes to team@example.org, as the procedure says: check it is who it should go to' },
    { code: 'email-recipient', step: 'e2', text: 'Step e2’s email goes to c@example.org, as the procedure says: check it is who it should go to' },
  ]);
  const named = draft(bp([{ id: 'e', kind: 'email', text: 'Tell', email: { to: 'the team', subject: 'Case {ref}', body: 'About {tenantName} and {ref}' } }]));
  assert.deepEqual(pageWith(named.flow, 'e').email, { to: '', cc: '', subject: 'Case {ref}', body: 'About {tenantName} and {ref}' }, 'copied as they are');
  assert.deepEqual(named.notes.filter((n) => n.step === 'e'), [
    { code: 'email-placeholder', step: 'e', text: 'Step e’s email has {ref}, {tenantName} from the procedure: check each is the case reference or one of the flow’s fields' },
  ]);
});

test('other words go on the page of the step before at their path, else after, never across a decision there, else a page of their own; unknown kinds too', () => {
  const { flow } = draft(bp([
    { id: 'o1', kind: 'other', text: 'First words' },
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['x'] },
    { id: 'o2', kind: 'wait', text: 'Wait a while' },
    { id: 'f', kind: 'fill', system: 'b', text: 'Fill', fills: ['x'] },
    { id: 'o3', kind: 'other', text: 'Last words' },
  ], { ...sys, ...vals('x') }));
  assert.deepEqual(pageWith(flow, 'r').blueprint, ['o1', 'r', 'o2']);
  assert.deepEqual(pageWith(flow, 'f').blueprint, ['f', 'o3']);
  assert.equal(pageWith(flow, 'r').step.text, 'First words\nRead\nWait a while');
  // A decision at their path between: the next page there, else a page of their own at the end of that path.
  const across = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['x'] },
    { id: 'o1', kind: 'other', text: 'Before the question' },
    { id: 'd', kind: 'decide', text: 'Q?', answers: [{ answer: 'Yes', steps: [{ id: 'v', kind: 'visit', system: 'a', text: 'V' }] }, { answer: 'No' }] },
    { id: 'o2', kind: 'other', text: 'After the question' },
    { id: 'f', kind: 'fill', system: 'b', text: 'Fill', fills: ['x'] },
    { id: 'd2', kind: 'decide', text: 'Q2?', answers: [{ answer: 'Yes', steps: [{ id: 'v2', kind: 'visit', system: 'a', text: 'V2' }] }, { answer: 'No' }] },
    { id: 'o3', kind: 'other', text: 'Last words' },
  ], { ...sys, ...vals('x') })).flow;
  assert.deepEqual(pageWith(across, 'r').blueprint, ['r', 'o1']);
  assert.deepEqual(pageWith(across, 'f').blueprint, ['o2', 'f'], 'the next page at its path');
  assert.deepEqual([pageWith(across, 'o3').id, pageWith(across, 'o3').blueprint, pageWith(across, 'o3').step.when], ['p-o3', ['o3'], undefined]);
  assert.deepEqual(across.journey, ['p-r', 'p-v', 'p-f', 'p-v2', 'p-o3']);
});

test('a draft with no fill or read step gets an empty form and page, and says so; systems give addresses; long text is cut and said', () => {
  const { flow, notes } = draft(bp([{ id: 'v', kind: 'visit', system: 'a', text: 'Go' }], { ...sys, intro: 'x'.repeat(5001) }), { systems: { a: 'https://a.example/home' } });
  assert.deepEqual(flow.pages.map((p) => [p.role, p.name, p.url]), [['guide', 'Go', 'https://a.example/home'], ['input', 'Page to clip', ''], ['output', 'Form to fill', '']]);
  assert.deepEqual(notes.map((n) => n.code), ['intro-cut', 'no-read', 'no-fill']);
  assert.equal(flow.guidance.length, 5000);
  const long = draft(bp([{ id: 'r', kind: 'read', text: 'R '.repeat(999).trim() }, ...Array.from({ length: 3 }, (_, i) => ({ id: `o${i}`, kind: 'other', text: 'y'.repeat(2000) }))]));
  assert.equal(pageWith(long.flow, 'r').step.text.length, 5000);
  assert.ok(long.notes.some((n) => n.code === 'text-cut'));
  assert.equal(pageWith(long.flow, 'r').name.length, 60, 'a page’s name is cut to 60');
  assert.ok(pageWith(long.flow, 'r').name.endsWith('…'));
});

test('library field keys are reused, with their definitions, and a clash of types is noted', () => {
  const doc = fixture('demo-field-clash.json');
  const { flow, notes } = draftFromBlueprint(doc, { fields: demoFields });
  for (const k of ['monthlyRent', 'dob', 'arrears', 'landlord']) assert.equal(flow.fields[k].label, demoFields[k].label, k);
  assert.equal(flow.fields.monthlyRent.type, 'money', 'the library’s type, not the blueprint’s text');
  assert.equal(flow.fields.dob.identity, 'strong', 'identity comes from the library');
  assert.deepEqual(notes.filter((n) => n.code === 'clash').map((n) => n.value), ['monthlyRent', 'dob', 'consent']);
  // A step's own field never takes a library key.
  const q = draftFromBlueprint(bp([{ id: 'd', kind: 'decide', text: 'Landlord', answers: [{ answer: 'A' }, { answer: 'B' }] }]), { fields: demoFields });
  assert.deepEqual(Object.keys(q.flow.fields), ['landlord2']);
  // A library's field never brings what a flow keeps about where it came from or where it was found.
  const lib = { x: { label: 'X', type: 'date', bound: { page: 'p', label: 'X' }, drafted: true, blueprint: 'other' } };
  const bare = draftFromBlueprint(bp([{ id: 'r', kind: 'read', text: 'R', reads: ['x'] }], vals('x')), { fields: lib });
  assert.deepEqual(bare.flow.fields.x, { label: 'X', type: 'date', blueprint: 'x', drafted: true });
});

// The demo blueprints (demo/library/blueprints/) use every feature of the format and of drafting between them
// (the owner, 2026-12-04; the coverage table is the plan's phase 5b *As built*). Each row: what, how to get it,
// what it must be.
const demoDoc = (id) => readJson(`demo/library/blueprints/${id}.json`);
// A step's own field (a decision's choice, a check's yes/no): never keyed by a value's id.
const fieldKeyOf = (flow, sid) => Object.keys(flow.fields).find((k) => flow.fields[k].blueprint === sid && !flow.blueprint.doc.values.some((v) => v.id === k));
const fieldFrom = (flow, sid) => flow.fields[fieldKeyOf(flow, sid)];
const linesOf = (page) => page.step.text.split('\n');
const rows = (expect) => { for (const [what, got, want] of expect) assert.deepEqual(got(), want, what); };

test('the demo blueprints between them use every feature of the format', () => {
  const docs = ['rent-support-review', 'change-of-circumstances'].map(demoDoc);
  const steps = docs.flatMap((d) => flattenSteps(d));
  const of = (kind) => steps.filter(({ step }) => step.kind === kind).map(({ step }) => step);
  const values = docs.flatMap((d) => d.values);
  const systems = docs.flatMap((d) => d.systems);
  rows([
    ['every kind', () => Object.keys(KINDS).filter((k) => !of(k).length), []],
    ['a check below, above and equal to a constant, and one with none', () => ['below', 'above', 'equals', null].filter((k) => !of('check').some((s) => (k ? s.check && k in s.check : !s.check))), []],
    ['a decision with two answers, one with three or more, and one with an empty answer', () => [of('decide').some((s) => s.answers.length === 2), of('decide').some((s) => s.answers.length >= 3), of('decide').some((s) => s.answers.some((a) => !a.steps.length))], [true, true, true]],
    ['a decision inside a decision', () => steps.some(({ step, path }) => step.kind === 'decide' && path.length > 0), true],
    ['an email with to, cc, subject and body, and a {name} in it', () => ['to', 'cc', 'subject', 'body'].filter((k) => !of('email').some((s) => s.email[k])).concat(of('email').some((s) => /\{[A-Za-z]\w*\}/.test(s.email.subject + s.email.body)) ? [] : ['{name}']), []],
    ['an email recipient as an address and one in words', () => [of('email').some((s) => /@/.test(s.email.to)), of('email').some((s) => s.email.to && !/@/.test(s.email.to))], [true, true]],
    ['reads, fills and notes', () => [of('read').every((s) => s.reads.length), of('fill').every((s) => s.fills.length), of('note').every((s) => typeof s.notes === 'string')], [true, true, true]],
    ['a step on a system and one on none, of a kind that may have one', () => [steps.some(({ step }) => step.system), of('fill').some((s) => !s.system)], [true, true]],
    // `text` is what no type means: the conversion gives a type only when the words say one.
    ['every type hint but text', () => TYPES.filter((t) => t !== 'text' && !values.some((v) => v.type === t)), []],
    ['values with no type, and with a note', () => [values.some((v) => !v.type), values.some((v) => v.note)], [true, true]],
    ['systems with a hint and without', () => [systems.some((x) => x.hint), systems.some((x) => !x.hint)], [true, true]],
    ['the same system by the same id in both', () => docs.map((d) => d.systems.map((x) => x.id)).reduce((a, b) => a.filter((id) => b.includes(id))).sort(), ['biv', 'cm', 'harbourHomes', 'messages']],
    ['tags, summary, intro and version in both', () => docs.map((d) => [d.tags.length > 0, !!d.summary, !!d.intro, !!d.version]), [[true, true, true, true], [true, true, true, true]]],
    ['a source with an address and one with only its date', () => [docs.some((d) => d.source.url && d.source.updated), docs.some((d) => !d.source.url && d.source.updated)], [true, true]],
  ]);
});

test('the demo’s Rent support review drafts its decisions, its monthly-rent rule, emails and form', () => {
  const doc = demoDoc('rent-support-review');
  const { flow, notes } = checkDraft(doc, { fields: demoFields });
  const byStep = (sid) => pageWith(flow, sid);
  // The procedure's limit (tools/build-demo-systems.mjs), the blueprint's check and the demo flow's form rule are one.
  const formRule = readJson('demo/library/forms/rsr.json').rules.find((r) => r.field === 'monthlyRent');
  rows([
    ['the monthly-rent check, at the procedure’s limit', () => flattenSteps(doc).find(({ step }) => step.id === 's45').step.check, { value: 'monthlyRent', below: RENT_LIMIT }],
    ['a rule on monthly rent on the review form, from the check', () => byStep('s36').form.rules, [{ field: 'monthlyRent', below: RENT_LIMIT, blueprint: 's45' }]],
    ['the demo flow’s form has the same rule', () => formRule.below, RENT_LIMIT],
    ['what a higher rent means, on the Harbour Homes page', () => [byStep('s46').id, linesOf(byStep('s46')).includes(doc.steps.find((s) => s.id === 's46').text)], ['p-s15', true]],
    ['a choice for “Is there a landlord reference on the case?”', () => fieldFrom(flow, 's10').options, ['No', 'Yes']],
    ['the email to the client only when there is no landlord reference', () => byStep('s11').step.when.value, 'No'],
    ['the email to the income team, with its address, noted', () => [byStep('s41').email.to, notes.some((n) => n.code === 'email-recipient' && n.step === 's41')], ['income.team@example.org', true]],
    ['the client’s words in the email, not an address', () => byStep('s11').email.to, ''],
    ['the email’s subject and body copied', () => [byStep('s11').email.subject, byStep('s11').email.body.startsWith('Dear [first name] [last name],')], ['Your rent support review: case [case number]', true]],
    ['a decision of three answers, each on its own page', () => ['s23', 's26', 's27'].map((sid) => byStep(sid).step.when.value), ['The date of birth or the NI number differs', 'Only the spelling of the name differs', 'Otherwise']],
    ['an answer with no steps has no page', () => flow.pages.filter((p) => p.step.when?.field === fieldKeyOf(flow, 's3') && p.step.when.value === 'No'), []],
    ['visits on the case’s system join its page', () => ['s6', 's7', 's8'].map((sid) => byStep(sid).id), ['p-s9', 'p-s9', 'p-s9']],
    ['a visit to another system is a page to visit', () => [byStep('s20').role, byStep('s20').id], ['guide', 'p-s20']],
    ['the review form, filled with the library’s fields, requiring what is read', () => [byStep('s36').role, byStep('s36').required.includes('monthlyRent'), byStep('s36').required.includes('recommendation')], ['output', true, false]],
    ['the recommendation typed by the caseworker, its words on the page before', () => [flow.fields.recommendation.manual, linesOf(byStep('s34')).includes(doc.steps.find((s) => s.id === 's35').text)], [true, true]],
    ['a check with no constant is a yes/no the caseworker confirms', () => [fieldFrom(flow, 's16').type, fieldFrom(flow, 's16').manual], ['boolean', true]],
    ['a choice type hint where the procedure lists the answers', () => flow.fields.referralStatus.type, 'choice'],
    ['the library’s field where the blueprint’s type differs, noted', () => notes.filter((n) => n.code === 'clash').map((n) => n.value), ['referralUrgency', 'address']],
  ]);
  // Every system given an address: each page on it gets it.
  const systems = { cm: 'http://localhost:8787/demo/cm/queue.html', harbourHomes: 'http://localhost:8787/demo/harbour/index.html' };
  const placed = checkDraft(doc, { fields: demoFields, systems }).flow;
  assert.deepEqual(['s9', 's15', 's27'].map((sid) => pageWith(placed, sid).url), [systems.cm, systems.harbourHomes, '']);
});

test('the demo’s Change of circumstances drafts its nested decision, its rules, typed values and email', () => {
  const doc = demoDoc('change-of-circumstances');
  const { flow, notes } = checkDraft(doc, { fields: demoFields });
  const byStep = (sid) => pageWith(flow, sid);
  const income = { field: fieldKeyOf(flow, 's7'), is: 'equals', value: 'income' };
  const caughtUp = (value) => ({ field: fieldKeyOf(flow, 's18'), is: 'equals', value });
  rows([
    ['a check equal to a constant, on a value never read: a yes/no, and the value typed', () => [fieldFrom(flow, 's2').type, flow.fields.caseType.manual, flow.pages.some((p) => p.form?.rules?.some((r) => r.blueprint === 's2'))], ['boolean', true, false]],
    ['a check above a constant: a rule on the form that fills it', () => byStep('s15').form.rules, [{ field: 'weeklyIncome', above: 0, blueprint: 's21' }]],
    ['the nested decision asked on the page before it on its branch, the visit to BIV', () => [flow.pages.find((p) => linesOf(p).includes(`Answer “${fieldFrom(flow, 's18').label}”`)).id, byStep('s8').step.when, fieldFrom(flow, 's18').options], ['p-s8', income, ['Yes', 'No']]],
    ['the pages under it need both answers', () => [byStep('s9').step.when, byStep('s10').step.when], [[income, caughtUp('Yes')], [income, caughtUp('No')]]],
    ['a read on another system under it', () => [byStep('s10').role, byStep('s10').blueprint], ['input', ['s10']]],
    ['a visit before a question is a page to visit of its own', () => [byStep('s8').role, byStep('s8').blueprint], ['guide', ['s8']]],
    ['a decision of three answers', () => fieldFrom(flow, 's7').options, ['income', 'moving', 'anything else']],
    ['notes on a branch: a number and a yes/no, typed, their words on the branch’s page', () => [flow.fields.bedrooms.type, flow.fields.bedrooms.manual, flow.fields.toldLandlord.type, flow.fields.toldLandlord.manual, ['s19', 's20'].every((sid) => linesOf(byStep('s11')).includes(doc.steps[6].answers[1].steps.find((s) => s.id === sid).text))], ['number', true, 'boolean', true, true]],
    ['a phone number read and filled', () => [flow.fields.phone.type, byStep('s15').required.includes('phone')], ['phone', true]],
    ['a form on no system', () => [byStep('s15').role, byStep('s15').url], ['output', '']],
    ['the email: the address kept and noted, the cc in words left for the person', () => [byStep('s17').email.to, byStep('s17').email.cc, notes.some((n) => n.code === 'email-recipient' && n.step === 's17')], ['income.team@example.org', '', true]],
    ['the email’s {names} copied and noted, each the case reference or a field', () => [byStep('s17').email.subject, byStep('s17').email.body, notes.find((n) => n.code === 'email-placeholder').step, validateFlow(flow).filter((i) => i.code === 'email-bad')], ['CoC in - {ref}', 'A change of circumstances is in for case {ref}. Arrears are {arrears}.', 's17', []]],
    ['the email only when the arrears are over £1000', () => byStep('s17').step.when.value, 'Yes'],
  ]);
});

// ------------------------------------------------------------------ generated blueprints

// mulberry32: a small seeded generator, so a failing blueprint can be made again from its seed.
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const WORDS = ['rent', 'tenant', 'case', 'arrears', 'date', 'landlord', 'income', 'check', 'open', 'record', 'form', 'start', 'the', 'and', 'Harbour', 'review', '🏠', 'café'];
function generate(seed) {
  const r = rng(seed);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = (list) => list[Math.floor(r() * list.length)];
  const words = (n) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
  const text = () => (r() < 0.03 ? 'x'.repeat(int(61, 2000)) : `${words(int(1, 8))}`.replace(/^./, (c) => c.toUpperCase()));
  const systems = Array.from({ length: int(0, 4) }, (_, i) => ({ id: `sys${i}`, name: `System ${i}` }));
  const types = [undefined, ...TYPES];
  const values = Array.from({ length: int(0, 12) }, (_, i) => ({ id: `v${i}`, name: `${words(int(1, 3))} ${i}`, ...(() => { const t = pick(types); return t ? { type: t } : {}; })() }));
  const numeric = values.filter((v) => ['money', 'number'].includes(v.type));
  const some = (max) => [...new Set(Array.from({ length: int(0, Math.min(max, values.length)) }, () => pick(values).id))];
  const sysOf = () => (systems.length && r() < 0.8 ? { system: pick(systems).id } : {});
  let n = 0;
  const budget = int(1, 60);
  const shared = new Set();
  const step = (depth) => {
    // Now and then a step has a value's id: a step and a value may share one.
    const same = values.length && r() < 0.1 ? pick(values).id : null;
    const id = same && !shared.has(same) ? (shared.add(same), same) : `s${n + 1}`;
    n++;
    const kind = pick(['visit', 'visit', 'read', 'read', 'note', 'check', 'check', 'decide', 'decide', 'fill', 'email', 'other', 'wait']);
    const s = { id, kind, text: text() };
    if (kind === 'visit') Object.assign(s, sysOf());
    if (kind === 'read') Object.assign(s, sysOf(), r() < 0.9 ? { reads: some(5) } : {});
    if (kind === 'fill') Object.assign(s, sysOf(), r() < 0.9 ? { fills: some(6) } : {});
    if (kind === 'note' && values.length && r() < 0.8) s.notes = pick(values).id;
    if (kind === 'check' && values.length && r() < 0.8) {
      const how = numeric.length && r() < 0.6 ? pick(['below', 'above']) : 'equals';
      const v = how === 'equals' ? pick(values) : pick(numeric);
      s.check = { value: v.id, [how]: how === 'equals' ? pick(['Yes', 'A', 'Assured']) : int(-5, 5000) };
    }
    if (kind === 'email') {
      // Now and then a {name}: the case reference, a value's id, or a name that is neither.
      const braces = (t) => (r() < 0.3 ? `${t} {${pick(['ref', 'nobody', ...values.map((v) => v.id)])}}` : t);
      const part = () => (r() < 0.5 ? pick(['team@example.org', 'the senior team', 'a@example.org, b@example.org', ' x@example.org ']) : undefined);
      const e = Object.fromEntries([['to', part()], ['cc', part()], ['subject', r() < 0.6 ? braces(words(3)) : undefined], ['body', r() < 0.6 ? braces(words(9)) : undefined]].filter(([, v]) => v !== undefined));
      if (r() < 0.9) s.email = e;
    }
    if (kind === 'wait') s.answers = [{ answer: 'x', steps: [{ id: `w${n}`, kind: 'other', text: 'never walked' }] }];
    if (kind === 'decide') {
      if (depth >= 5) { s.kind = 'other'; return s; }
      const count = r() < 0.1 ? int(2, 12) : int(2, 4);
      s.answers = Array.from({ length: count }, (_, i) => {
        const a = { answer: `${pick(['Yes', 'No', 'Maybe', 'Left', 'Right'])} ${i}` };
        if (r() < 0.75) a.steps = list(depth + 1, int(0, 4));
        return a;
      });
    }
    return s;
  };
  const list = (depth, len) => { const out = []; for (let i = 0; i < len && n < budget; i++) out.push(step(depth)); return out; };
  const steps = list(0, budget);
  if (!steps.length) steps.push(step(0));
  return { schema: 'powerloader-blueprint/1', id: `gen-${seed}`, name: `Generated ${seed}`, ...(r() < 0.5 ? { intro: words(20) } : {}), systems, values, steps };
}

test('500 generated blueprints each keep every drafting rule (a failure names its seed)', () => {
  const first = Number(process.env.BLUEPRINT_SEED || 1);
  const count = process.env.BLUEPRINT_SEED ? 1 : 500;
  for (let seed = first; seed < first + count; seed++) {
    const doc = generate(seed);
    const { errors } = validateBlueprint(doc);
    assert.deepEqual(errors, [], `the generator made an invalid blueprint: replay with BLUEPRINT_SEED=${seed}`);
    const systems = Object.fromEntries(doc.systems.filter((_, i) => i % 2 === 0).map((s) => [s.id, `https://${s.id}.example/`]));
    const fields = seed % 3 === 0 ? demoFields : seed % 3 === 1 ? { v0: { label: 'Library value', type: 'date' }, v1: { label: 'Typed', options: ['Yes', 'A'] } } : {};
    try { checkDraft(doc, { fields, systems }); } catch (e) { assert.fail(`seed ${seed} (replay with BLUEPRINT_SEED=${seed}): ${e.message}`); }
  }
});

// ------------------------------------------------------------------ where each step went

test('coverage() finds each step’s place and each value’s field; a removed page puts its steps back', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromBlueprint(doc);
  const cov = coverage(flow, doc);
  const place = Object.fromEntries(cov.steps.map((s) => [s.id, s.place]));
  assert.deepEqual(place.s1, { type: 'page', pageId: 'p-s1' });
  assert.deepEqual(place.s2, { type: 'instructions', pageId: 'p-s3' });
  assert.deepEqual(place.s4, { type: 'field', key: 'claimBasis' });
  assert.deepEqual(place.s5, { type: 'rule', key: 'claimAmount', pageIds: ['p-s9'] });
  assert.deepEqual(place.s6, { type: 'field', key: 'whoIsTheCaseFor' });
  assert.deepEqual(place.s10, { type: 'instructions', pageId: 'p-s10' }, 'after the decision: a page of its own');
  assert.deepEqual(cov.steps.find((s) => s.id === 's8').path, [{ step: 's6', answer: 'The fraud team' }]);
  assert.equal(cov.missing, 0);
  assert.deepEqual(cov.values.map((v) => [v.id, v.key, v.bound]), [['claimAmount', 'claimAmount', false], ['dateReceived', 'dateReceived', false], ['claimantName', 'claimantName', false], ['claimBasis', 'claimBasis', false]]);
  flow.fields.claimAmount.bound = { page: 'p-s3', label: 'Amount claimed' };
  assert.equal(coverage(flow, doc).values[0].bound, true);
  removePage(flow, 'p-s7');
  removePage(flow, 'p-s1');
  assert.deepEqual(coverage(flow, doc).steps.filter((s) => !s.place).map((s) => s.id), ['s1', 's7']);
  flow.blueprint.notNeeded = ['s7', 's10'];
  assert.deepEqual(coverage(flow, doc).steps.find((s) => s.id === 's7').place, { type: 'notNeeded' });
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's10').place.type, 'instructions', 'a step still in the flow shows where it is');
  delete flow.fields.claimBasis;
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's4').place, null, 'a removed field puts its step back');
});

test('the blueprint steps for a page: the values they read or fill, with keys and types, then their words', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromBlueprint(doc);
  assert.equal(blueprintGuidance(flow, flow.pages.find((p) => p.id === 'p-s3')), [
    'Values, with the key to give each:', '- Claim amount: key claimAmount, money', '- Date received: key dateReceived, date', '- Claimant\'s name: key claimantName, text',
    'Steps:', '1. Select Case summary from the left sidebar', '2. Read the claim details',
  ].join('\n'));
  assert.equal(blueprintGuidance(flow, flow.pages.find((p) => p.id === 'p-s9')), 'Values, with the key to give each:\n- Claim amount: key claimAmount, money\n- Basis of the claim: key claimBasis, longtext\nSteps:\n1. Record your decision on the decision form');
  assert.equal(blueprintGuidance(flow, flow.pages.find((p) => p.id === 'p-s8')), 'Steps:\n1. Follow the fraud referral procedure');
  assert.equal(blueprintGuidance({ ...flow, blueprint: { id: 'x' } }, flow.pages[1]), '', 'nothing without the blueprint');
  assert.equal(blueprintGuidance(flow, { blueprint: [] }), '');
  // A flow file carries the blueprint's id, not its copy; importing it keeps the keys but has no steps to give.
  const imported = importFlow(exportFlow(flow));
  assert.equal(imported.blueprint.doc, undefined);
  assert.equal(blueprintGuidance(imported, imported.pages[1]), '');
  // Over GUIDANCE_CHARS: the longest steps' words are cut alike, a short step keeps all of its words, and the
  // values are never lost.
  const long = bp([
    { id: 'a', kind: 'other', text: 'Short words' },
    ...Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, kind: 'other', text: String(i % 10).repeat(2000) })),
    { id: 'r', kind: 'read', text: 'Read it', reads: ['amount'] },
  ], vals('amount'));
  const big = draft(long).flow;
  const text = blueprintGuidance(big, pageWith(big, 'r'));
  assert.ok(text.length <= GUIDANCE_CHARS && text.length > GUIDANCE_CHARS - 10, String(text.length));
  const lines = text.split('\n');
  assert.deepEqual(lines.slice(0, 3), ['Values, with the key to give each:', '- amount: key amount, money', 'Steps:']);
  assert.deepEqual([lines[3], lines[16]], ['1. Short words', '14. Read it']);
  const cut = lines.slice(4, 16);
  assert.ok(cut.every((l) => l.endsWith('…') && l.length >= 1600 && Math.abs(l.length - cut[0].length) <= 1), 'the long ones cut alike');
});
