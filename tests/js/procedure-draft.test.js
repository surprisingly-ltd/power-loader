// Drafting a flow from a procedure by rule (docs/plans/procedures.md, *Drafting by rule*): draftFromProcedure()
// against the reviewed drafts in fixtures/procedures/drafts/, the rules checked on every valid fixture and on 500
// generated procedures (a seeded generator: a failure prints its seed to replay), coverage() and the
// *Procedure steps for this page* guidance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync, readdirSync } from 'node:fs';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import {
  GUIDANCE_CHARS, KINDS, procedureChanges, procedureGuidance, coverage, dismissNote, draftFromProcedure, flattenSteps, kindOf, makeOptions, makeStep, setNotNeeded, useSystemAddress, validateProcedure,
} from '../../extension/lib/procedures.js';
import { compileFlow, exportFlow, guessType, importFlow, journeyOf, removePage, validateFlow } from '../../extension/lib/flows.js';
import { TYPES, ruleErrors, typeOf } from '../../extension/lib/fields.js';
import { conditionsOf } from '../../extension/lib/journey.js';
import { RENT_LIMIT } from '../../tools/build-demo-systems.mjs';

const root = new URL('../../', import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const fixture = (f) => readJson(`fixtures/procedures/valid/${f}`);
const validFiles = readdirSync(new URL('fixtures/procedures/valid/', root)).sort();
const demoFields = readJson('demo/library/fields.json').fields;
// A drafts/ file's inputs: fields names a library's fields.json, systems are this computer's addresses.
const inputsOf = (input = {}) => ({ ...(input.fields ? { fields: readJson(input.fields).fields } : {}), ...(input.systems ? { systems: input.systems } : {}) });

// ------------------------------------------------------------------ the rules, checked on any draft

const pathKey = (path) => JSON.stringify(path.map((p) => [p.step, p.answer]));
const within = (outer, inner) => outer.length <= inner.length && outer.every((p, i) => p.step === inner[i].step && p.answer === inner[i].answer);
// Version 2 and later (3 is version 2 and a graph; 4 is 3 and documents).
const v2Up = (doc) => ['powerloader-procedure/2', 'powerloader-procedure/3', 'powerloader-procedure/4'].includes(doc.schema);
const ownKey = (step, k) => Object.hasOwn(KINDS[kindOf(step)].keys, k);

/** Every rule of *Drafting by rule* that can be checked on a draft from its procedure. Throws on the first broken one. */
function checkDraft(bp, { fields: library = {}, systems = {} } = {}) {
  const before = structuredClone(bp);
  const { flow, notes } = draftFromProcedure(bp, { fields: library, systems });
  assert.deepEqual(bp, before, 'the procedure is not changed');
  assert.deepEqual(draftFromProcedure(bp, { fields: library, systems }), { flow, notes }, 'the same input gives the same draft');
  assert.deepEqual(flow.procedure.doc, bp, 'the flow keeps a copy of the procedure');
  const flat = flattenSteps(bp);
  const pathOf = new Map(flat.map(({ step, path }) => [step.id, path]));
  const ruleList = flow.pages.flatMap((p) => (p.form?.rules || []).map((r) => ({ page: p, rule: r })));
  // A value's field is keyed by its id; a step's own field never is (a step and a value may share an id).
  const valueIds = new Set((bp.values || []).map((v) => v.id));
  const fieldsFrom = (from) => Object.keys(flow.fields).filter((k) => flow.fields[k].procedure === from && !(k === from && valueIds.has(from)));
  const valueFields = (vid) => Object.keys(flow.fields).filter((k) => flow.fields[k].procedure === vid && k === vid);

  // How each value is used, by the keys its steps' kinds use.
  const uses = new Map();
  const use = (v, how) => { if (!uses.has(v)) uses.set(v, new Set()); uses.get(v).add(how); };
  for (const { step } of flat) {
    for (const k of ['reads', 'fills']) if (ownKey(step, k) && Array.isArray(step[k])) step[k].forEach((v) => use(v, k));
    if (ownKey(step, 'notes') && typeof step.notes === 'string') use(step.notes, 'notes');
    if (ownKey(step, 'check') && step.check) use(step.check.value, 'checks');
    // Version 2: a decision worked out uses the values it decides on.
    if (v2Up(bp) && kindOf(step) === 'decide') {
      const walk = (w) => { if (Array.isArray(w)) w.forEach(walk); else if (w && Array.isArray(w.any)) w.any.forEach(walk); else if (w && typeof w.value === 'string') { use(w.value, 'decides'); for (const v of Object.values(w)) if (typeof v === 'string' && (bp.values || []).some((x) => x.id === v)) use(v, 'decides'); } };
      for (const a of step.answers || []) walk(a.when);
    }
  }
  // A value worked out from others uses them.
  if (v2Up(bp)) {
    for (let more = true; more;) {
      more = false;
      for (const v of bp.values || []) {
        if (!uses.has(v.id) || v.derive === undefined) continue;
        for (const x of [v.derive].flat()) for (const src of [x.age, ...(x.sum || []), x.addDays?.[0]].filter((y) => typeof y === 'string' && y !== 'today')) if (!uses.has(src)) { use(src, 'derives'); more = true; }
      }
    }
  }

  // Every step in exactly one place, of the kind its rule says.
  for (const { step } of flat) {
    const kind = kindOf(step);
    const pages = flow.pages.filter((p) => p.procedure?.includes(step.id));
    const own = fieldsFrom(step.id);
    const rules = ruleList.filter((r) => r.rule.procedure === step.id);
    const viaValue = kind === 'note' && typeof step.notes === 'string' ? valueFields(step.notes) : [];
    const places = pages.length + own.length + (rules.length ? 1 : 0) + viaValue.length;
    // A note an answer goes back to is its field and a page of its own to go back to (docs/plans/procedure-loops.md).
    const goneBackTo = kind === 'note' && flat.some(({ step: d }) => kindOf(d) === 'decide' && d.answers.some((a) => a?.back === step.id));
    if (goneBackTo) assert.deepEqual([places, pages.length, pages[0]?.role], [2, 1, 'guide'], `note ${step.id}, gone back to, is its field and a page of its own`);
    else assert.equal(places, 1, `step ${step.id} is in ${places} places`);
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
      // Worked out from values (procedure 2): a choice worked out, each answer with its when, the otherwise last.
      const worked = v2Up(bp) && step.answers.some((a) => a.when !== undefined);
      if (!worked) assert.deepEqual([f.type, f.options, f.manual], ['choice', step.answers.map((a) => a.answer), true], `decision ${step.id} is a choice the caseworker types`);
      else {
        assert.deepEqual([f.type, f.options, f.manual], ['choice', step.answers.map((a) => a.answer), undefined], `decision ${step.id} is a choice worked out`);
        assert.deepEqual(f.derive.choose.map((x) => x.option).sort(), step.answers.map((a) => a.answer).sort());
        assert.equal(f.derive.choose.at(-1).when === undefined, step.answers.some((a) => a.when === undefined), 'the otherwise last');
      }
    }
    if (kind === 'note' && typeof step.notes !== 'string') assert.deepEqual([flow.fields[own[0]].type, flow.fields[own[0]].manual], ['longtext', true]);
    if (kind === 'check') {
      const c = step.check;
      const how = c && ['below', 'above', 'equals'].find((k) => k in c);
      // Forms at the check's path or under it: a form on another branch isn't one the check is for.
      const forms = flow.pages.filter((p) => p.role === 'output' && p.procedure.some((sid) => { const s = flat.find((x) => x.step.id === sid).step; return kindOf(s) === 'fill' && (s.fills || []).includes(c?.value); })
        && within(pathOf.get(step.id), pathOf.get(p.procedure[0])));
      const rule = c && { field: c.value, [how]: c[how], procedure: step.id };
      if (c && uses.get(c.value).has('reads') && forms.length && !ruleErrors(rule, flow.fields).length) {
        assert.deepEqual(rules.map((r) => r.page.id).sort(), forms.map((p) => p.id).sort(), `check ${step.id} is a rule on every form that fills ${c.value}`);
        for (const r of rules) assert.deepEqual(r.rule, rule);
      } else assert.deepEqual([flow.fields[own[0]]?.type, flow.fields[own[0]]?.manual], ['boolean', true], `check ${step.id} is a yes/no the caseworker types`);
    }
    for (const p of pages) assert.equal(pathKey(pathOf.get(step.id)), pathKey(pathOf.get(p.procedure[0])), `page ${p.id} doesn't mix paths`);
  }
  // A page's steps never straddle a decision at their path: the words after it go after its answers' pages.
  const indexOf = new Map(flat.map(({ step }, i) => [step.id, i]));
  for (const p of flow.pages) {
    const at = p.procedure.map((sid) => indexOf.get(sid));
    for (let n = 1; n < at.length; n++) {
      const between = flat.slice(at[n - 1] + 1, at[n]).filter((x) => kindOf(x.step) === 'decide' && pathKey(x.path) === pathKey(pathOf.get(p.procedure[0])));
      assert.equal(between.length, 0, `page ${p.id} has steps on both sides of decision ${between[0]?.step.id}`);
    }
  }
  // A note's words and a decision's question are a line on a page at the step's own path, so they show only when
  // it applies; a page with no steps of its own (Start, or one made for such a line) has the path of its lines.
  // A decision worked out (procedure 2) says so, to check; the caseworker's own is to answer.
  const decideLine = (step) => { const f = flow.fields[fieldsFrom(step.id)[0]]; return f.derive ? `“${f.label}” is worked out from the case’s values: check it, and change it if it’s wrong` : `Answer “${f.label}”`; };
  const lineOf = ({ step }) => (kindOf(step) === 'note' ? step.text : kindOf(step) === 'decide' ? decideLine(step) : null);
  const lined = flat.filter((x) => lineOf(x) !== null);
  const cut = notes.some((n) => n.code === 'text-cut');
  const decisionKeyOf = (sid) => fieldsFrom(sid)[0];
  // A graph's pages have no conditions: where the case goes is on them (go, next, end), checked by routes below.
  const graph = ['powerloader-procedure/3', 'powerloader-procedure/4'].includes(bp.schema);
  const whenOf = (path) => (graph ? [] : path.map((x) => ({ field: decisionKeyOf(x.step), is: 'equals', value: x.answer })));
  if (!cut) {
    for (const x of lined) {
      const on = flow.pages.filter((p) => p.step.text.split('\n').includes(lineOf(x)) && isDeepStrictEqual(conditionsOf(p.step.when), whenOf(x.path)));
      assert.ok(on.length, `the line of ${x.step.id} is on a page at its path`);
    }
  }

  // Every value a step uses is one field, keyed by its id; a value no step uses is none.
  for (const v of bp.values || []) {
    const from = Object.keys(flow.fields).filter((k) => flow.fields[k].procedure === v.id && (k === v.id || !flat.some((x) => x.step.id === v.id)));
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
    if (typed && !(v2Up(bp) && v.derive !== undefined)) assert.equal(f.manual, true, `${v.id} is typed by the caseworker`);
    else if (v.derive !== undefined && v2Up(bp)) assert.ok(f.derive, `${v.id} is worked out`);
    else if (!Object.hasOwn(library, v.id)) assert.equal(f.manual, undefined, `${v.id} isn't typed`);
  }

  // Every answer that goes back has one page that goes back, a page to visit with no address and no steps, after
  // the answer's own pages, to a page before it: the target step's, or one at its path after it; with none, a note.
  const order = journeyOf(flow).map((p) => p.id);
  for (const { step } of flat) {
    if (kindOf(step) !== 'decide') continue;
    for (const a of step.answers) {
      const backs = flow.pages.filter((p) => p.back?.procedure?.step === step.id && p.back.procedure.answer === a.answer);
      if (typeof a.back !== 'string') { assert.equal(backs.length, 0, `${step.id} “${a.answer}” doesn't go back`); continue; }
      assert.equal(backs.length, 1, `${step.id} “${a.answer}” goes back once`);
      const [b] = backs;
      assert.deepEqual([b.role, b.url, b.procedure, b.step.links], ['guide', '', [], []], `${b.id} is a page to visit with no address, steps or links`);
      const under = flow.pages.filter((p) => p.procedure.some((id) => within([...pathOf.get(step.id), { step: step.id, answer: a.answer }], pathOf.get(id))));
      assert.ok(under.every((p) => order.indexOf(p.id) < order.indexOf(b.id)), `${b.id} comes after the answer's own pages`);
      if (!b.back.to) { assert.ok(notes.some((n) => n.code === 'back-no-page' && n.step === step.id), `${b.id} with no target is noted`); continue; }
      assert.ok(order.indexOf(b.back.to) < order.indexOf(b.id), `${b.id} goes back to a page before it`);
      // At the target's own path, so going back never re-asks a question the target is under.
      const target = flow.pages.find((p) => p.id === b.back.to);
      assert.deepEqual(conditionsOf(target.step.when), whenOf(pathOf.get(a.back)), `${b.id} goes back to a page at step ${a.back}'s path`);
    }
  }

  // Conditions from the path of the page's steps; required fields are the read ones.
  const decisionKey = decisionKeyOf;
  for (const p of flow.pages) {
    const holds = lined.find((x) => p.step.text.split('\n').includes(lineOf(x)) && isDeepStrictEqual(conditionsOf(p.step.when), whenOf(x.path)));
    // A page that goes back is under the answer it was drafted from.
    const back = p.back?.procedure ? [...pathOf.get(p.back.procedure.step), { step: p.back.procedure.step, answer: p.back.procedure.answer }] : null;
    const path = back || (p.procedure.length ? pathOf.get(p.procedure[0]) : holds ? holds.path : []);
    const want = graph ? [] : path.map((x) => ({ field: decisionKey(x.step), is: 'equals', value: x.answer }));
    assert.deepEqual(conditionsOf(p.step.when), want, `page ${p.id}'s condition is its path`);
    if (want.length === 1) assert.ok(!Array.isArray(p.step.when), 'one condition is kept on its own');
    if (p.role === 'output') for (const k of p.required) assert.ok(uses.get(k)?.has('reads'), `${p.id} requires only read values`);
    const on = p.procedure.map((sid) => flat.find((x) => x.step.id === sid).step).find((s) => ['visit', 'read', 'fill'].includes(kindOf(s)) && typeof s.system === 'string');
    assert.equal(p.url, on && Object.hasOwn(systems, on.system) ? systems[on.system] : '', `page ${p.id} has its system's address, if this computer has one`);
    assert.equal(p.drafted, true);
  }
  if (graph) checkRoutes(bp, flow, fieldsFrom);
  assert.deepEqual(flow.journey, flow.pages.map((p) => p.id));
  assert.equal(new Set(flow.journey).size, flow.pages.length, 'page ids are unique');
  // A form to fill, unless the procedure ends with an email, a document or a note instead (a flow with no online form).
  const offForm = flat.some(({ step }) => ['email', 'document', 'note'].includes(kindOf(step)));
  assert.ok(flow.pages.some((p) => p.role === 'input'), 'a flow has a page to clip');
  assert.ok(flow.pages.some((p) => p.role === 'output') || offForm, 'a flow has a form to fill, or ends with an email, a document or a note');
  if (!flat.some(({ step }) => kindOf(step) === 'fill')) assert.equal(flow.pages.some((p) => p.role === 'output'), !offForm, 'an empty form only when there is nothing else to end with');

  // Valid, but for pages not made yet (and an email or a document the procedure gives no words for).
  const errors = validateFlow(flow).filter((i) => i.level === 'error');
  for (const e of errors) {
    const p = flow.pages.find((x) => x.id === e.pageId);
    // An email's {name} is the procedure's words, copied and noted: one that isn't a field is for the person.
    const unknownName = e.code === 'email-bad' && /\{[A-Za-z]\w*\}/.test(e.text) && notes.some((n) => n.code === 'email-placeholder' && p.procedure.includes(n.step));
    // A page that goes back to a step on no page before it has no target yet, and the draft says so.
    const noWords = e.code === 'document-bad' && /needs its words, or a Word template$/.test(e.text) && notes.some((n) => n.code === 'document-no-words' && p.procedure.includes(n.step));
    const docName = e.code === 'document-bad' && /\{[A-Za-z]\w*\}/.test(e.text) && notes.some((n) => n.code === 'document-placeholder' && p.procedure.includes(n.step));
    const noTarget = e.code === 'back-to' && !p.back.to && notes.some((n) => n.code === 'back-no-page' && n.step === p.back.procedure.step);
    const ok = noTarget || (e.code === 'unbound' && ['input', 'output'].includes(p?.role)) || (e.code === 'email-bad' && /needs a subject or some text$/.test(e.text) && !p.email.subject.trim() && !p.email.body.trim()) || unknownName || noWords || docName;
    assert.ok(ok, `unexpected error: ${e.code} ${e.text}`);
  }
  // coverage() finds every step, and every value used.
  const cov = coverage(flow, bp);
  assert.equal(cov.missing, 0);
  for (const v of cov.values) assert.equal(v.key, uses.has(v.id) ? v.id : null);
  // Library files never carry what a flow keeps about its procedure.
  const files = JSON.stringify(compileFlow(flow).files);
  assert.ok(!/"procedure":|"drafted":|"bound":/.test(files), 'compileFlow() leaves the procedure keys out');
  return { flow, notes };
}

/**
 * A graph's draft takes every route the procedure does: for each way through the procedure's answers (an answer that
 * goes back carries on, as after the most rounds), the flow's pages from the first, by go, next, end and the page
 * after, hold the same steps, and every jump goes to a later page. Routes multiply at joins: the first 2000 are walked.
 */
function checkRoutes(bp, flow, fieldsFrom) {
  const flat = flattenSteps(bp);
  const onPage = new Set(flow.pages.flatMap((p) => p.procedure));
  const order = journeyOf(flow).map((p) => p.id);
  const page = (id) => flow.pages.find((p) => p.id === id);
  for (const p of flow.pages) for (const to of [p.next, ...Object.values(p.go?.to || {})].filter((x) => x !== undefined)) assert.ok(order.indexOf(to) > order.indexOf(p.id), `${p.id} goes on to ${to}, a later page`);
  // Every route through the procedure, as [{ steps, choices }]: the steps it takes, and each decision's answer.
  const routes = [];
  const run = (list, n, after, steps, choices) => {
    if (routes.length >= 2000) return;
    if (n >= list.length) { after(steps, choices); return; }
    const step = list[n];
    const taken = [...steps, step.id];
    const onward = (s2, c2) => (step.end === true ? done(s2, c2) : typeof step.next === 'string' ? goTo(step.next, s2, c2) : run(list, n + 1, after, s2, c2));
    // A plain step that goes back (version 3) goes back every time: its route ends there, and the case leaves the
    // loop by a decision in it.
    if (kindOf(step) !== 'decide' && step.back !== undefined) { done(taken, choices); return; }
    if (kindOf(step) !== 'decide') { onward(taken, choices); return; }
    for (const a of step.answers) {
      const c2 = { ...choices, [step.id]: a.answer };
      const then = typeof a.next === 'string' && a.back === undefined ? (s2, c3) => goTo(a.next, s2, c3) : onward;
      run(a.steps || [], 0, then, taken, c2);
    }
  };
  const done = (steps, choices) => { if (routes.length < 2000) routes.push({ steps, choices }); };
  const goTo = (id, steps, choices) => run(bp.steps, bp.steps.findIndex((s) => s.id === id), done, steps, choices);
  run(bp.steps, 0, done, [], {});
  for (const { steps, choices } of routes) {
    const want = steps.filter((id) => onPage.has(id)).sort();
    const got = [];
    let at = order[0];
    for (let guard = 0; at && guard <= order.length; guard++) {
      const p = page(at);
      got.push(...p.procedure);
      const d = p.go ? flat.find(({ step }) => fieldsFrom(step.id)[0] === p.go.field)?.step : null;
      if (d) assert.ok(Object.hasOwn(choices, d.id), `${p.id} asks ${d.id}, which the route ${JSON.stringify(choices)} doesn't`);
      const by = d ? p.go.to[choices[d.id]] : undefined;
      at = by ?? (p.end === true ? null : p.next ?? order[order.indexOf(at) + 1]);
    }
    assert.deepEqual(got.sort(), want, `the route ${JSON.stringify(choices)} takes the procedure's steps`);
  }
  assert.ok(routes.length);
}

// ------------------------------------------------------------------ the reviewed drafts

test('every valid fixture drafts as its reviewed file in drafts/', () => {
  const drafts = readdirSync(new URL('fixtures/procedures/drafts/', root)).sort();
  assert.deepEqual(drafts, validFiles, 'one draft for each valid fixture');
  for (const f of validFiles) {
    const bp = fixture(f);
    const want = readJson(`fixtures/procedures/drafts/${f}`);
    const got = draftFromProcedure(bp, inputsOf(want.input));
    assert.deepEqual(got.flow.procedure.doc, bp, f);
    delete got.flow.procedure.doc;
    assert.deepEqual(got, { flow: want.flow, notes: want.notes }, f);
  }
});

test('every valid fixture keeps every drafting rule', () => {
  for (const f of validFiles) checkDraft(fixture(f), inputsOf(readJson(`fixtures/procedures/drafts/${f}`).input));
  // And with the demo library's fields, and every system given an address.
  for (const f of validFiles) {
    const bp = fixture(f);
    checkDraft(bp, { fields: demoFields, systems: Object.fromEntries((bp.systems || []).map((s, i) => [s.id, `https://system${i}.example/start`])) });
  }
});

// ------------------------------------------------------------------ rules, one by one

const bp = (steps, extra = {}) => ({ schema: 'powerloader-procedure/1', id: 'b', name: 'B', steps, ...extra });
const sys = { systems: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
const vals = (...ids) => ({ values: ids.map((id) => ({ id, name: id, ...(/amount/i.test(id) ? { type: 'money' } : {}) })) });
const draft = (doc, opts) => { assert.deepEqual(validateProcedure(doc).errors, []); return draftFromProcedure(doc, opts); };
const pageWith = (flow, sid) => flow.pages.find((p) => p.procedure.includes(sid));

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
  assert.deepEqual(flow.pages.filter((p) => p.role === 'input').map((p) => p.procedure), [['r1', 'r2'], ['r3', 'o'], ['r4']]);
  assert.ok(notes.some((n) => n.code === 'read-no-values' && n.step === 'r4'), 'a read with no reads makes its page and is noted');
});

test('a note is its value’s field, typed, with its words on the page before it; with no value, a longtext field', () => {
  const { flow } = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['x'] },
    { id: 'n', kind: 'note', text: 'Write down why', notes: 'why' },
    { id: 'n2', kind: 'note', text: 'Write down anything else' },
  ], { ...sys, ...vals('x', 'why') }));
  assert.deepEqual(flow.fields.why, { label: 'why', manual: true, procedure: 'why', drafted: true });
  assert.deepEqual(flow.fields.writeDownAnythingElse, { label: 'Write down anything else', type: 'longtext', manual: true, procedure: 'n2', drafted: true });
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
    { field: 'amount', below: 100, procedure: 'c1' }, { field: 'amount', above: 1, procedure: 'c2' }, { field: 'kind', equals: 'A', procedure: 'c3' }]);
  assert.deepEqual(pageWith(flow, 'f2').form.rules, [{ field: 'amount', below: 100, procedure: 'c1' }, { field: 'amount', above: 1, procedure: 'c2' }]);
  assert.equal(flow.fields.typedAmount.manual, true, 'checked and never read: typed');
  for (const [sid, label] of [['c4', 'Typed amount under 5'], ['c5', 'Read but never filled'], ['c6', 'Just confirm it']]) {
    const key = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === sid);
    assert.deepEqual(flow.fields[key], { label, type: 'boolean', manual: true, procedure: sid, drafted: true }, sid);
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
  const rulesOn = (sid) => (pageWith(branches.flow, sid).form?.rules || []).map((x) => x.procedure);
  assert.deepEqual([rulesOn('f1'), rulesOn('f2'), rulesOn('f3')], [['c', 'c3'], ['c2', 'c3'], ['c3']]);
  const yesNo = Object.keys(branches.flow.fields).find((k) => branches.flow.fields[k].procedure === 'c4');
  assert.deepEqual(branches.flow.fields[yesNo], { label: 'Above 1', type: 'boolean', manual: true, procedure: 'c4', drafted: true });
  assert.deepEqual(branches.notes.filter((n) => n.code === 'check-not-rule'), [{ code: 'check-not-rule', step: 'c4', text: 'Step c4 checks amount, but no form that fills it is on the step’s branch, so the caseworker confirms it' }]);
});

test('a decision is a choice the caseworker types, asked on the page before it at its path, and every step under it has its condition', () => {
  const { flow } = draft(bp([
    { id: 'r', kind: 'read', system: 'a', text: 'Read', reads: ['x'] },
    { id: 'd', kind: 'decide', text: 'Which way?', answers: [
      { answer: 'Left', steps: [{ id: 'd2', kind: 'decide', text: 'And then?', answers: [{ answer: 'Up', steps: [{ id: 'f', kind: 'fill', system: 'b', text: 'Fill', fills: ['x'] }] }, { answer: 'Down' }] }] },
      { answer: 'Right', steps: [{ id: 'o', kind: 'other', text: 'Go right' }] }] },
  ], { ...sys, ...vals('x') }));
  assert.deepEqual(flow.fields.whichWay, { label: 'Which way?', type: 'choice', options: ['Left', 'Right'], manual: true, procedure: 'd', drafted: true });
  assert.equal(pageWith(flow, 'r').step.text, 'Read\nAnswer “Which way?”');
  // A decision first in its branch is asked on a page of its own there, never on a page with another condition.
  const asked = flow.pages.find((p) => p.step.text === 'Answer “And then?”');
  assert.deepEqual([asked.id, asked.name, asked.procedure, asked.step.when], ['p-d2', 'And then?', [], { field: 'whichWay', is: 'equals', value: 'Left' }]);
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
  assert.deepEqual([own.id, own.procedure, own.step.when], ['p-n3', [], { field: 'q', is: 'equals', value: 'No' }]);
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
    // One the procedure names in words, or as two addresses, is left out: said, so the email doesn't open to no one unexplained.
    { code: 'email-who', step: 'e1', text: 'Step e1’s email goes to “your manager”, as the procedure says, which isn’t one email address, so it is left out: put in the address, or the field that holds it (such as {email})' },
    { code: 'email-recipient', step: 'e2', text: 'Step e2’s email goes to c@example.org, as the procedure says: check it is who it should go to' },
    { code: 'email-who', step: 'e2', text: 'Step e2’s email goes to “a@example.org, b@example.org”, as the procedure says, which isn’t one email address, so it is left out: put in the address, or the field that holds it (such as {email})' },
  ]);
  // A blank the procedure leaves to fill ("[first name]") is sent as it is unless it becomes a {name}: said.
  const blank = draft(bp([{ id: 'b', kind: 'email', text: 'Tell', email: { to: 'team@example.org', subject: 'Case [case number]', body: 'Dear [first name], about [case number].' } }]));
  assert.deepEqual(blank.notes.filter((n) => n.code === 'email-blank'), [
    { code: 'email-blank', step: 'b', text: 'Step b’s email has blanks to fill, [case number], [first name]: change each to the case reference ({ref}) or one of the flow’s fields ({firstName}), or they are sent as they are' },
  ]);
  const named = draft(bp([{ id: 'e', kind: 'email', text: 'Tell', email: { to: 'the team', subject: 'Case {ref}', body: 'About {tenantName} and {ref}' } }]));
  assert.deepEqual(pageWith(named.flow, 'e').email, { to: '', cc: '', subject: 'Case {ref}', body: 'About {tenantName} and {ref}' }, 'copied as they are');
  assert.deepEqual(named.notes.filter((n) => n.step === 'e' && n.code !== 'email-who'), [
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
  assert.deepEqual(pageWith(flow, 'r').procedure, ['o1', 'r', 'o2']);
  assert.deepEqual(pageWith(flow, 'f').procedure, ['f', 'o3']);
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
  assert.deepEqual(pageWith(across, 'r').procedure, ['r', 'o1']);
  assert.deepEqual(pageWith(across, 'f').procedure, ['o2', 'f'], 'the next page at its path');
  assert.deepEqual([pageWith(across, 'o3').id, pageWith(across, 'o3').procedure, pageWith(across, 'o3').step.when], ['p-o3', ['o3'], undefined]);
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
  assert.equal(pageWith(long.flow, 'r').name.length, 80, 'a page’s name is cut to 80');
  assert.ok(pageWith(long.flow, 'r').name.endsWith('…'));
});

test('library field keys are reused, with their definitions, and a clash of types is noted', () => {
  const doc = fixture('demo-field-clash.json');
  const { flow, notes } = draftFromProcedure(doc, { fields: demoFields });
  for (const k of ['monthlyRent', 'dob', 'arrears', 'landlord']) assert.equal(flow.fields[k].label, demoFields[k].label, k);
  assert.equal(flow.fields.monthlyRent.type, 'money', 'the library’s type, not the procedure’s text');
  assert.equal(flow.fields.dob.identity, 'strong', 'identity comes from the library');
  assert.deepEqual(notes.filter((n) => n.code === 'clash').map((n) => n.value), ['monthlyRent', 'dob', 'consent']);
  // A step's own field never takes a library key.
  const q = draftFromProcedure(bp([{ id: 'd', kind: 'decide', text: 'Landlord', answers: [{ answer: 'A' }, { answer: 'B' }] }]), { fields: demoFields });
  assert.deepEqual(Object.keys(q.flow.fields), ['landlord2']);
  // A library's field never brings what a flow keeps about where it came from or where it was found.
  const lib = { x: { label: 'X', type: 'date', bound: { page: 'p', label: 'X' }, drafted: true, procedure: 'other' } };
  const bare = draftFromProcedure(bp([{ id: 'r', kind: 'read', text: 'R', reads: ['x'] }], vals('x')), { fields: lib });
  assert.deepEqual(bare.flow.fields.x, { label: 'X', type: 'date', procedure: 'x', drafted: true });
});

// The demo procedures (demo/library/procedures/northshire-handbook/) use every feature of the format and of drafting between them
// (the owner, 2026-12-04; the coverage table is the plan's phase 5b *As built*). Each row: what, how to get it,
// what it must be.
const demoDoc = (id) => readJson(`demo/library/procedures/northshire-handbook/${id}.json`);
// A step's own field (a decision's choice, a check's yes/no): never keyed by a value's id.
const fieldKeyOf = (flow, sid) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === sid && !flow.procedure.doc.values.some((v) => v.id === k));
const fieldFrom = (flow, sid) => flow.fields[fieldKeyOf(flow, sid)];
const linesOf = (page) => page.step.text.split('\n');
const rows = (expect) => { for (const [what, got, want] of expect) assert.deepEqual(got(), want, what); };

test('the demo procedures between them use every feature of the format', () => {
  const docs = ['rent-support-review', 'change-of-circumstances'].map(demoDoc);
  const steps = docs.flatMap((d) => flattenSteps(d));
  const of = (kind) => steps.filter(({ step }) => step.kind === kind).map(({ step }) => step);
  const values = docs.flatMap((d) => d.values);
  const systems = docs.flatMap((d) => d.systems);
  rows([
    // Procedure 2's kinds (a wait) are in the Hardship fund (procedure-logic.test.js).
    ['every kind', () => Object.keys(KINDS).filter((k) => !KINDS[k].since && !of(k).length), []],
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
    ['the same system by the same id in both', () => docs.map((d) => d.systems.map((x) => x.id)).reduce((a, b) => a.filter((id) => b.includes(id))).sort(), ['biv', 'cm', 'harbourHomes']],
    ['tags, summary, intro and version in both', () => docs.map((d) => [d.tags.length > 0, !!d.summary, !!d.intro, !!d.version]), [[true, true, true, true], [true, true, true, true]]],
    ['a source with an address and one with only its date', () => [docs.some((d) => d.source.url && d.source.updated), docs.some((d) => !d.source.url && d.source.updated)], [true, true]],
  ]);
});

test('the demo’s Rent support review drafts its decisions, its monthly-rent rule, emails and form', () => {
  const doc = demoDoc('rent-support-review');
  const { flow, notes } = checkDraft(doc, { fields: demoFields });
  const byStep = (sid) => pageWith(flow, sid);
  // The procedure's limit (tools/build-demo-systems.mjs), the procedure's check and the demo flow's form rule are one.
  const formRule = readJson('demo/library/forms/rsr.json').rules.find((r) => r.field === 'monthlyRent');
  rows([
    ['the monthly-rent check, at the procedure’s limit', () => flattenSteps(doc).find(({ step }) => step.id === 's45').step.check, { value: 'monthlyRent', below: RENT_LIMIT }],
    ['a rule on monthly rent on the review form, from the check', () => byStep('s36').form.rules, [{ field: 'monthlyRent', below: RENT_LIMIT, procedure: 's45' }]],
    ['the demo flow’s form has the same rule', () => formRule.below, RENT_LIMIT],
    ['what a higher rent means, on the Harbour Homes page', () => [byStep('s46').id, linesOf(byStep('s46')).includes(doc.steps.find((s) => s.id === 's46').text)], ['p-s15', true]],
    ['a choice for “Is there a landlord reference on the case?”', () => fieldFrom(flow, 's10').options, ['No', 'Yes']],
    ['the email to the client only when there is no landlord reference', () => byStep('s11').step.when.value, 'No'],
    ['the email to the income team, with its address, noted', () => [byStep('s41').email.to, notes.some((n) => n.code === 'email-recipient' && n.step === 's41')], ['income.team@example.org', true]],
    ['the client’s address, a value of the procedure, kept', () => byStep('s11').email.to, '{email}'],
    ['the email’s subject and body copied', () => [byStep('s11').email.subject, byStep('s11').email.body.startsWith('Dear {firstName} {lastName},')], ['Your rent support review: case {caseRef}', true]],
    ['a decision of three answers, each on its own page', () => ['s23', 's26', 's27'].map((sid) => byStep(sid).step.when.value), ['The date of birth or the NI number differs', 'Only the spelling of the name differs', 'Otherwise']],
    ['an answer with no steps has no page', () => flow.pages.filter((p) => p.step.when?.field === fieldKeyOf(flow, 's3') && p.step.when.value === 'No'), []],
    ['visits on the case’s system join its page', () => ['s6', 's7', 's8'].map((sid) => byStep(sid).id), ['p-s9', 'p-s9', 'p-s9']],
    ['a visit to another system is a page to visit', () => [byStep('s20').role, byStep('s20').id], ['guide', 'p-s20']],
    ['the review form, filled with the library’s fields, requiring what is read', () => [byStep('s36').role, byStep('s36').required.includes('monthlyRent'), byStep('s36').required.includes('recommendation')], ['output', true, false]],
    ['the recommendation typed by the caseworker, its words on the page before', () => [flow.fields.recommendation.manual, linesOf(byStep('s34')).includes(doc.steps.find((s) => s.id === 's35').text)], [true, true]],
    ['a check with no constant is a yes/no the caseworker confirms', () => [fieldFrom(flow, 's16').type, fieldFrom(flow, 's16').manual], ['boolean', true]],
    ['a choice type hint where the procedure lists the answers, the library’s field used', () => [doc.values.find((v) => v.id === 'tenancyType').type, flow.fields.tenancyType.type], ['choice', undefined]],
    ['the library’s field where the procedure’s type differs, noted', () => notes.filter((n) => n.code === 'clash').map((n) => n.value), ['address', 'tenancyType']],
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
    ['a check equal to a constant, on a value never read: a yes/no, and the value typed', () => [fieldFrom(flow, 's2').type, flow.fields.caseType.manual, flow.pages.some((p) => p.form?.rules?.some((r) => r.procedure === 's2'))], ['boolean', true, false]],
    ['a check above a constant: a rule on the form that fills it', () => byStep('s15').form.rules, [{ field: 'weeklyIncome', above: 0, procedure: 's21' }]],
    ['the nested decision asked on the page before it on its branch, the visit to BIV', () => [flow.pages.find((p) => linesOf(p).includes(`Answer “${fieldFrom(flow, 's18').label}”`)).id, byStep('s8').step.when, fieldFrom(flow, 's18').options], ['p-s8', income, ['Yes', 'No']]],
    ['the pages under it need both answers', () => [byStep('s9').step.when, byStep('s10').step.when], [[income, caughtUp('Yes')], [income, caughtUp('No')]]],
    ['an instruction on no system under it: a page to visit of its own, with no address', () => [byStep('s10').role, byStep('s10').procedure, byStep('s10').url], ['guide', ['s10'], '']],
    ['pages of words only need no address: no check asks for one', () => validateFlow(flow).filter((i) => i.code === 'guide-unbound').map((i) => i.pageId), ['p-s1', 'p-s4', 'p-s8']],
    ['a visit before a question is a page to visit of its own', () => [byStep('s8').role, byStep('s8').procedure], ['guide', ['s8']]],
    ['a decision of three answers', () => fieldFrom(flow, 's7').options, ['income', 'moving', 'anything else']],
    ['notes on a branch: a date, a number and a yes/no, typed, their words on the branch’s page', () => [flow.fields.tenancyEndDate.manual, flow.fields.bedrooms.type, flow.fields.bedrooms.manual, flow.fields.toldLandlord.type, flow.fields.toldLandlord.manual, ['s11', 's19', 's20'].every((sid) => linesOf(flow.pages.find((p) => p.id === 'p-s11')).includes(doc.steps[6].answers[1].steps.find((s) => s.id === sid).text))], [true, 'number', true, 'boolean', true, true]],
    ['a phone number read and filled', () => [flow.fields.phone.type, byStep('s15').required.includes('phone')], ['phone', true]],
    ['a form on no system', () => [byStep('s15').role, byStep('s15').url], ['output', '']],
    ['the email: the address kept and noted, the cc in words left for the person', () => [byStep('s17').email.to, byStep('s17').email.cc, notes.some((n) => n.code === 'email-recipient' && n.step === 's17')], ['income.team@example.org', '', true]],
    ['submitting is a line on the form’s page; the reference after it a page to clip, on no system', () => [byStep('s23').id, byStep('s24').role, byStep('s24').url, flow.fields.cocRef.manual ?? false], ['p-s15', 'input', '', false]],
    ['the email’s {names} copied and noted, each a field: the reference from the confirmation screen', () => [byStep('s17').email.subject, byStep('s17').email.body, notes.find((n) => n.code === 'email-placeholder').step, validateFlow(flow).filter((i) => i.code === 'email-bad')], ['CoC in - {cocRef}', 'Change of circumstances {cocRef} is in for {firstName} {lastName}. Arrears are {arrears}.', 's17', []]],
    ['the email only when the arrears are over £1000', () => byStep('s17').step.when.value, 'Yes'],
  ]);
});

// ------------------------------------------------------------------ generated procedures

// mulberry32: a small seeded generator, so a failing procedure can be made again from its seed.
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
  // Now and then an answer goes back, to a step before its decision on its path that isn't a decision. Its own
  // generator, so the procedures are otherwise the ones they always were.
  const rb = rng(seed + 7919);
  const backs = (items, earlier) => items.forEach((s, i) => {
    const before = [...earlier, ...items.slice(0, i)].filter((x) => x.kind !== 'decide');
    if (s.kind !== 'decide') return;
    for (const a of s.answers) {
      if (Array.isArray(a.steps)) backs(a.steps, before);
      if (before.length && rb() < 0.25) a.back = before[Math.floor(rb() * before.length)].id;
    }
  });
  backs(steps, []);
  return { schema: 'powerloader-procedure/1', id: `gen-${seed}`, name: `Generated ${seed}`, ...(r() < 0.5 ? { intro: words(20) } : {}), systems, values, steps };
}

test('500 generated procedures each keep every drafting rule (a failure names its seed)', () => {
  const first = Number(process.env.PROCEDURE_SEED || 1);
  const count = process.env.PROCEDURE_SEED ? 1 : 500;
  for (let seed = first; seed < first + count; seed++) {
    const doc = generate(seed);
    const { errors } = validateProcedure(doc);
    assert.deepEqual(errors, [], `the generator made an invalid procedure: replay with PROCEDURE_SEED=${seed}`);
    const systems = Object.fromEntries(doc.systems.filter((_, i) => i % 2 === 0).map((s) => [s.id, `https://${s.id}.example/`]));
    const fields = seed % 3 === 0 ? demoFields : seed % 3 === 1 ? { v0: { label: 'Library value', type: 'date' }, v1: { label: 'Typed', options: ['Yes', 'A'] } } : {};
    try { checkDraft(doc, { fields, systems }); } catch (e) { assert.fail(`seed ${seed} (replay with PROCEDURE_SEED=${seed}): ${e.message}`); }
  }
});

// The generated procedure as a graph (procedure 3): now and then a top-level step ends the route or goes on to a later
// top-level step, and an answer that doesn't go back goes on to one. Its own generator, so the procedures are
// otherwise the ones generate() makes.
function generateGraph(seed) {
  const doc = { ...generate(seed), schema: 'powerloader-procedure/3', id: `graph-${seed}` };
  const r = rng(seed + 104729);
  // A wait is a step version 2 knows: some days, nothing under it.
  const waits = (list) => list.forEach((s) => { if (s.kind === 'wait') { delete s.answers; s.days = 1 + Math.floor(r() * 30); } for (const a of s.kind === 'decide' ? s.answers : []) waits(a.steps || []); });
  waits(doc.steps);
  const top = doc.steps;
  const later = (i) => (i + 1 < top.length ? top[i + 1 + Math.floor(r() * (top.length - i - 1))].id : null);
  top.forEach((s, i) => {
    if (s.kind === 'decide') for (const a of s.answers) if (a.back === undefined && r() < 0.4 && later(i)) a.next = later(i);
    const roll = r();
    if (roll < 0.1) s.end = true;
    else if (roll < 0.3 && later(i)) s.next = later(i);
  });
  return doc;
}

test('300 generated graphs each keep every drafting rule and take every route their procedure does (a failure names its seed)', () => {
  const first = Number(process.env.GRAPH_SEED || 1);
  const count = process.env.GRAPH_SEED ? 1 : 300;
  for (let seed = first; seed < first + count; seed++) {
    const doc = generateGraph(seed);
    const { errors } = validateProcedure(doc);
    assert.deepEqual(errors, [], `the generator made an invalid graph: replay with GRAPH_SEED=${seed}`);
    const systems = Object.fromEntries(doc.systems.filter((_, i) => i % 2 === 0).map((s) => [s.id, `https://${s.id}.example/`]));
    try { checkDraft(doc, { systems }); } catch (e) { assert.fail(`seed ${seed} (replay with GRAPH_SEED=${seed}): ${e.message}`); }
  }
});

// ------------------------------------------------------------------ where each step went

test('coverage() finds each step’s place and each value’s field; a removed page puts its steps back', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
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
  flow.procedure.notNeeded = ['s7', 's10'];
  assert.deepEqual(coverage(flow, doc).steps.find((s) => s.id === 's7').place, { type: 'notNeeded' });
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's10').place.type, 'instructions', 'a step still in the flow shows where it is');
  delete flow.fields.claimBasis;
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's4').place, null, 'a removed field puts its step back');
});

test('the procedure steps for a page: the values they read or fill, with keys and types, then their words', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  assert.equal(procedureGuidance(flow, flow.pages.find((p) => p.id === 'p-s3')), [
    'Values, with the key to give each:', '- Claim amount: key claimAmount, money', '- Date received: key dateReceived, date', '- Claimant\'s name: key claimantName, text',
    'Steps:', '1. Select Case summary from the left sidebar', '2. Read the claim details',
  ].join('\n'));
  assert.equal(procedureGuidance(flow, flow.pages.find((p) => p.id === 'p-s9')), 'Values, with the key to give each:\n- Claim amount: key claimAmount, money\n- Basis of the claim: key claimBasis, longtext\nSteps:\n1. Record your decision on the decision form');
  assert.equal(procedureGuidance(flow, flow.pages.find((p) => p.id === 'p-s8')), 'Steps:\n1. Follow the fraud referral procedure');
  assert.equal(procedureGuidance({ ...flow, procedure: { id: 'x' } }, flow.pages[1]), '', 'nothing without the procedure');
  assert.equal(procedureGuidance(flow, { procedure: [] }), '');
  // A flow file carries the procedure's id, not its copy; importing it keeps the keys but has no steps to give.
  const imported = importFlow(exportFlow(flow));
  assert.equal(imported.procedure.doc, undefined);
  assert.equal(procedureGuidance(imported, imported.pages[1]), '');
  // Over GUIDANCE_CHARS: the longest steps' words are cut alike, a short step keeps all of its words, and the
  // values are never lost.
  const long = bp([
    { id: 'a', kind: 'other', text: 'Short words' },
    ...Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, kind: 'other', text: String(i % 10).repeat(2000) })),
    { id: 'r', kind: 'read', text: 'Read it', reads: ['amount'] },
  ], vals('amount'));
  const big = draft(long).flow;
  const text = procedureGuidance(big, pageWith(big, 'r'));
  assert.ok(text.length <= GUIDANCE_CHARS && text.length > GUIDANCE_CHARS - 10, String(text.length));
  const lines = text.split('\n');
  assert.deepEqual(lines.slice(0, 3), ['Values, with the key to give each:', '- amount: key amount, money', 'Steps:']);
  assert.deepEqual([lines[3], lines[16]], ['1. Short words', '14. Read it']);
  const cut = lines.slice(4, 16);
  assert.ok(cut.every((l) => l.endsWith('…') && l.length >= 1600 && Math.abs(l.length - cut[0].length) <= 1), 'the long ones cut alike');
});

// ------------------------------------------------------------------ the panel: Make it…, Not needed, systems, What changed

// A page taken out of the flow, as drop() does, even the only form or page to clip.
const drop = (flow, id) => { flow.pages = flow.pages.filter((p) => p.id !== id); flow.journey = (flow.journey || []).filter((x) => x !== id); };

test('what each kind can be made into: what it is drafted as first, then the others; unknown kinds as other', () => {
  const first = Object.fromEntries(Object.keys(KINDS).map((k) => [k, makeOptions({ kind: k }).map((o) => o.as)]));
  assert.deepEqual(first, {
    visit: ['guide', 'line', 'input', 'output'], read: ['input', 'line', 'guide'], note: ['field', 'line'], check: ['field', 'line'],
    decide: ['field'], fill: ['output', 'line'], email: ['email', 'line'], other: ['line', 'guide', 'field'], wait: ['guide', 'line'], document: ['document', 'line'],
  });
  assert.deepEqual(makeOptions({ kind: 'pause' }), makeOptions({ kind: 'other' }));
  assert.ok(makeOptions({ kind: 'decide' }).every((o) => o.label === 'A choice the caseworker makes'));
  assert.equal(makeOptions({ kind: 'check' })[0].label, 'A yes or no the caseworker answers');
});

test('a removed page’s step made again as its kind is the page drafting made, in its place, with its condition', () => {
  const doc = fixture('claim-review.json');
  const systems = { cms: 'https://cms.example/cases' };
  for (const pid of ['p-s7', 'p-s8', 'p-s9', 'p-s10', 'p-s1']) {
    const { flow } = draftFromProcedure(doc, { systems });
    const was = structuredClone(flow.pages.find((p) => p.id === pid));
    const order = journeyOf(flow).map((p) => p.id);
    drop(flow, pid);
    const sid = was.procedure[0];
    assert.equal(coverage(flow, doc).steps.find((s) => s.id === sid).place, null);
    // Each as its kind is drafted, and other words (s8, s10: a line on a page of their own when drafted) as a page to visit.
    const as = makeOptions(flattenSteps(doc).find((x) => x.step.id === sid).step)[0].as;
    const out = makeStep(flow, sid, as === 'line' ? 'guide' : as, { systems });
    assert.equal(out.pageId, pid);
    // A form made again has no rule: the check's rule went with the page, and is not in the flow until made.
    if (pid === 'p-s9') { assert.ok(was.form.rules.length); delete was.form; }
    assert.deepEqual(flow.pages.find((p) => p.id === pid), was, pid);
    assert.deepEqual(journeyOf(flow).map((p) => p.id), order, `${pid} goes back where it was`);
  }
});

test('making a step: values get their fields, forms require gathered ones, emails keep addresses and say so, systems give addresses', () => {
  const doc = bp([
    { id: 'r', kind: 'read', system: 'cm', text: 'Read the amount', reads: ['amount', 'name'] },
    { id: 'n', kind: 'note', text: 'Note why', notes: 'why' },
    { id: 'f', kind: 'fill', system: 'cm', text: 'Fill the form', fills: ['amount', 'why'] },
    { id: 'e', kind: 'email', text: 'Tell the team', email: { to: 'team@example.org', cc: 'the manager', subject: 'About {ref}' } },
  ], { ...vals('amount', 'name', 'why'), systems: [{ id: 'cm', name: 'Case Manager' }] });
  const { flow } = draft(doc);
  for (const pid of ['p-r', 'p-f', 'p-e']) drop(flow, pid);
  delete flow.fields.amount;
  delete flow.fields.name;
  flow.fields.name = { label: 'Name I made', type: 'text' };
  makeStep(flow, 'r', 'input', { systems: { cm: 'https://cm.example/case' } });
  const read = flow.pages.find((p) => p.id === 'p-r');
  assert.equal(read.url, 'https://cm.example/case', 'the system’s address');
  assert.deepEqual(flow.fields.amount, { label: 'amount', type: 'money', procedure: 'amount', drafted: true }, 'a value’s field as drafting makes it');
  assert.deepEqual(flow.fields.name, { label: 'Name I made', type: 'text', procedure: 'name' }, 'a field the flow has by the value’s key becomes the value’s');
  makeStep(flow, 'f', 'output');
  assert.deepEqual(flow.pages.find((p) => p.id === 'p-f').required, ['amount'], 'a value read on a page is required; one typed is not');
  assert.equal(flow.pages.find((p) => p.id === 'p-f').url, '', 'no address known');
  assert.deepEqual(flow.procedure.notes || [], []);
  makeStep(flow, 'e', 'email');
  assert.deepEqual(flow.pages.find((p) => p.id === 'p-e').email, { to: 'team@example.org', cc: '', subject: 'About {ref}', body: '' });
  assert.deepEqual(flow.procedure.notes.map((n) => [n.code, n.step]), [['email-recipient', 'e'], ['email-who', 'e'], ['email-placeholder', 'e']]);
  assert.equal(coverage(flow, doc).missing, 0);
  // Made as another kind of page: no values are gathered by it.
  const other = draft(doc).flow;
  drop(other, 'p-r');
  makeStep(other, 'r', 'guide');
  assert.equal(other.pages.find((p) => p.id === 'p-r').role, 'guide');
  assert.equal(coverage(other, doc).steps[0].place.type, 'instructions', 'a read on a page to visit is in its instructions');
});

test('making a step a field: a note’s value, a yes or no for a check, a choice for a decision, long text for other words', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  delete flow.fields.claimBasis;
  delete flow.fields.whoIsTheCaseFor;
  drop(flow, 'p-s9');
  drop(flow, 'p-s10');
  makeStep(flow, 's4', 'field');
  assert.deepEqual(flow.fields.claimBasis, { label: 'Basis of the claim', type: 'longtext', manual: true, procedure: 'claimBasis', drafted: true });
  makeStep(flow, 's6', 'field');
  assert.deepEqual(flow.fields.whoIsTheCaseFor, { label: 'Who is the case for?', type: 'choice', options: ['A senior caseworker', 'The fraud team', 'Anyone else'], manual: true, procedure: 's6', drafted: true });
  makeStep(flow, 's5', 'field');
  const yes = Object.entries(flow.fields).find(([, f]) => f.procedure === 's5');
  assert.deepEqual(yes[1], { label: 'Check and confirm the case is for less than £100,000', type: 'boolean', manual: true, procedure: 's5', drafted: true });
  makeStep(flow, 's10', 'field');
  assert.equal(Object.values(flow.fields).find((f) => f.procedure === 's10').type, 'longtext');
  assert.deepEqual(coverage(flow, doc).steps.filter((s) => !s.place).map((s) => s.id), ['s9']);
});

test('making a step a line on a page: its words added to the page’s, the page no longer as drafted', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  drop(flow, 'p-s10');
  makeStep(flow, 's10', 'line', { pageId: 'p-s1' });
  const p = flow.pages.find((x) => x.id === 'p-s1');
  assert.deepEqual(p.procedure, ['s1', 's10']);
  assert.equal(p.step.text, 'Open the case from your work queue\nFile the case notes');
  assert.equal(p.drafted, undefined);
  assert.deepEqual(coverage(flow, doc).steps.find((s) => s.id === 's10').place, { type: 'instructions', pageId: 'p-s1' });
  const other = draftFromProcedure(doc).flow;
  drop(other, 'p-s10');
  assert.throws(() => makeStep(other, 's10', 'line', { pageId: 'nope' }), /Choose a page/);
});

test('making a step refuses one already in the flow, one it can’t be, an unknown step and a flow with no copy', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  assert.throws(() => makeStep(flow, 's1', 'guide'), /Step 1 is already in the flow/);
  drop(flow, 'p-s8');
  assert.throws(() => makeStep(flow, 's8', 'email'), /can’t be made into that/);
  assert.throws(() => makeStep(flow, 'zz', 'guide'), /isn’t in the procedure/);
  assert.throws(() => makeStep({ ...flow, procedure: { id: 'x' } }, 's8', 'guide'), /no copy of its procedure/);
  // Marked not needed, then made after all: no longer marked.
  setNotNeeded(flow, 's8', true);
  makeStep(flow, 's8', 'guide');
  assert.deepEqual(flow.procedure.notNeeded, []);
});

test('a step under a decision whose field is gone is made always needed, and says so; the others keep their condition', () => {
  const doc = fixture('nested-10-deep.json');
  const { flow } = draftFromProcedure(doc);
  const deepest = coverage(flow, doc).steps.filter((s) => s.place?.pageId).sort((a, b) => b.path.length - a.path.length)[0];
  const page = flow.pages.find((p) => p.id === deepest.place.pageId);
  const was = structuredClone(page.step.when);
  drop(flow, page.id);
  const outerKey = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === deepest.path[0].step);
  delete flow.fields[outerKey];
  const out = makeStep(flow, deepest.id, makeOptions(flattenSteps(doc).find((x) => x.step.id === deepest.id).step).find((o) => o.as !== 'line').as);
  assert.match(out.text, /always needed: the flow no longer has the field for a question it is under/);
  const now = flow.pages.find((p) => p.id === out.pageId).step.when;
  assert.deepEqual([now].flat(), [was].flat().slice(1));
});

test('not needed: only a step not in the flow; needed after all puts it back', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  assert.throws(() => setNotNeeded(flow, 's1', true), /in the flow: take it out there first/);
  drop(flow, 'p-s1');
  setNotNeeded(flow, 's1', true);
  assert.deepEqual(coverage(flow, doc).steps[0].place, { type: 'notNeeded' });
  setNotNeeded(flow, 's1', true);
  assert.deepEqual(flow.procedure.notNeeded, ['s1'], 'once');
  setNotNeeded(flow, 's1', false);
  assert.equal(coverage(flow, doc).steps[0].place, null);
});

test('a system’s address goes to the flow’s pages drafted for it that have none', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  flow.pages.find((p) => p.id === 'p-s9').url = 'https://cms.example/decision';
  assert.deepEqual(useSystemAddress(flow, 'cms', 'https://cms.example/cases'), ['p-s1', 'p-s3']);
  assert.deepEqual(flow.pages.map((p) => [p.id, p.url]), [['p-s1', 'https://cms.example/cases'], ['p-s3', 'https://cms.example/cases'], ['p-s7', ''], ['p-s8', ''], ['p-s9', 'https://cms.example/decision'], ['p-s10', '']]);
  assert.deepEqual(useSystemAddress(flow, 'other', 'https://x.example/'), []);
  assert.deepEqual(useSystemAddress({ ...flow, procedure: { id: 'x' } }, 'cms', 'https://x.example/'), []);
});

test('what changed between two copies of a procedure: steps and values added, gone and different, by id', () => {
  const was = fixture('claim-review.json');
  const now = structuredClone(was);
  now.steps = now.steps.filter((s) => s.id !== 's1');
  now.steps[0].text = 'Choose Case summary';
  now.steps.push({ id: 's11', kind: 'other', text: 'Close the case' });
  now.steps.find((s) => s.id === 's10').kind = 'note';
  now.values[0].name = 'Amount claimed';
  now.values[1].type = 'text';
  now.values.pop();
  now.values.push({ id: 'ref', name: 'Reference' });
  const c = procedureChanges(was, now);
  assert.deepEqual(c.steps.added.map((s) => s.id), ['s11']);
  assert.deepEqual(c.steps.removed.map((s) => s.id), ['s1']);
  assert.deepEqual(c.steps.changed.map((x) => x.now.id), ['s2', 's10']);
  assert.deepEqual(c.values.added.map((v) => v.id), ['ref']);
  assert.deepEqual(c.values.removed.map((v) => v.id), ['claimBasis']);
  assert.deepEqual(c.values.changed.map((x) => x.now.id), ['claimAmount', 'dateReceived']);
  assert.equal(c.count, 8);
  assert.equal(procedureChanges(was, structuredClone(was)).count, 0);
  // Nested steps count too.
  const deeper = structuredClone(was);
  deeper.steps.find((s) => s.id === 's6').answers[1].steps[0].text = 'Refer it to fraud';
  assert.deepEqual(procedureChanges(was, deeper).steps.changed.map((x) => x.now.id), ['s8']);
});

test('validateFlow() warns, once, while procedure steps aren’t in the flow; not needed counts as placed', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  const warning = () => validateFlow(flow).filter((i) => i.code === 'procedure-missing');
  assert.deepEqual(warning(), []);
  drop(flow, 'p-s8');
  assert.deepEqual(warning(), [{ level: 'warn', code: 'procedure-missing', text: '1 procedure step isn’t in the flow yet', count: 1 }]);
  drop(flow, 'p-s10');
  assert.equal(warning()[0].text, '2 procedure steps aren’t in the flow yet');
  setNotNeeded(flow, 's8', true);
  setNotNeeded(flow, 's10', true);
  assert.deepEqual(warning(), []);
  // A flow from a file keeps no copy of its procedure: nothing to say.
  drop(flow, 'p-s1');
  assert.deepEqual(validateFlow({ ...flow, procedure: { id: 'claim-review', name: 'Claim review' } }).filter((i) => i.code === 'procedure-missing'), []);
});

test('what changed names every part of a step that differs: answers, check, system, values, email, place and the rest', () => {
  const was = demoDoc('rent-support-review');
  const at = (doc, id) => flattenSteps(doc).find((x) => x.step.id === id).step;
  const changed = (fn) => { const now = structuredClone(was); fn(now); return procedureChanges(was, now).steps.changed.map((x) => [x.now.id, x.what]); };
  assert.deepEqual(changed((d) => { at(d, 's10').answers[1].answer = 'Yes, on the case'; }), [['s10', ['answers']]]);
  // A renamed answer is said once, under its question: the steps under it haven't moved.
  assert.deepEqual(changed((d) => { at(d, 's10').answers[0].answer = 'Not yet'; }), [['s10', ['answers']]]);
  assert.deepEqual(changed((d) => { at(d, 's22').answers[0].answer = 'The date of birth differs'; }), [['s22', ['answers']]]);
  // Moved to another answer that was there before: its place.
  assert.deepEqual(changed((d) => { const q = at(d, 's22'); q.answers[1].steps.push(q.answers[0].steps.pop()); }), [['s25', ['place']]]);
  const ans = (() => { const now = structuredClone(was); at(now, 's10').answers.push({ answer: 'Unsure' }); return procedureChanges(was, now).steps.changed[0].answers; })();
  assert.deepEqual(ans, { added: ['Unsure'], removed: [] });
  assert.deepEqual(changed((d) => { at(d, 's45').check.below = 900; }), [['s45', ['check']]]);
  assert.deepEqual(changed((d) => { at(d, 's45').check = { value: 'monthlyRent', above: 885 }; }), [['s45', ['check']]]);
  assert.deepEqual(changed((d) => { at(d, 's36').system = 'harbourHomes'; }), [['s36', ['system']]]);
  assert.deepEqual(changed((d) => { at(d, 's15').reads.pop(); }), [['s15', ['reads']]]);
  assert.deepEqual(changed((d) => { at(d, 's36').fills.pop(); }), [['s36', ['fills']]]);
  assert.deepEqual(changed((d) => { at(d, 's35').notes = 'monthlyRent'; }), [['s35', ['notes']]]);
  assert.deepEqual(changed((d) => { at(d, 's41').email.subject = 'Another subject'; }), [['s41', ['email']]]);
  assert.deepEqual(changed((d) => { at(d, 's45').text = 'New words'; at(d, 's45').kind = 'other'; }), [['s45', ['kind', 'text']]]);
  assert.deepEqual(changed((d) => { at(d, 's45').wait = '3 days'; }), [['s45', ['other']]]);
  // Moved under an answer: its place.
  assert.deepEqual(changed((d) => { const s = d.steps.splice(d.steps.findIndex((x) => x.id === 's46'), 1)[0]; at(d, 's10').answers[1].steps = [s]; }), [['s46', ['place']]]);
  // Not changes: the order keys or answers are written in, and the steps under an answer (compared as their own).
  assert.deepEqual(changed((d) => { at(d, 's10').answers.reverse(); at(d, 's45').check = { below: 885, value: 'monthlyRent' }; }), []);
  assert.deepEqual(changed((d) => { at(d, 's11').text = 'Other words'; }), [['s11', ['text']]]);
});

test('a check can be made a rule on the form drafting would put it on, once that form is in the flow, as drafting makes it', () => {
  const doc = demoDoc('rent-support-review');
  const { flow } = draftFromProcedure(doc);
  const drafted = structuredClone(flow.pages.find((p) => p.id === 'p-s36').form.rules);
  const s45 = flattenSteps(doc).find((x) => x.step.id === 's45').step;
  assert.deepEqual(makeOptions(s45).map((o) => o.as), ['field', 'line'], 'without the flow, no rule');
  drop(flow, 'p-s36');
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's45').place, null, 'its rule went with the form');
  assert.deepEqual(makeOptions(s45, flow).map((o) => o.as), ['field', 'line'], 'no form fills its value');
  assert.throws(() => makeStep(flow, 's45', 'rule'), /can’t be made into that/);
  makeStep(flow, 's36', 'output');
  assert.deepEqual(makeOptions(s45, flow).map((o) => o.as), ['rule', 'field', 'line']);
  assert.equal(makeOptions(s45, flow)[0].label, 'A rule on the form that fills its value');
  const out = makeStep(flow, 's45', 'rule');
  assert.equal(out.text, `Step ${flattenSteps(doc).findIndex((x) => x.step.id === 's45') + 1} is now a rule on Monthly rent, on ${flow.pages.find((p) => p.id === 'p-s36').name}`);
  assert.deepEqual(flow.pages.find((p) => p.id === 'p-s36').form.rules, drafted);
  assert.deepEqual(coverage(flow, doc).steps.find((s) => s.id === 's45').place, { type: 'rule', key: 'monthlyRent', pageIds: ['p-s36'] });
  // A field that can't have the rule: not offered.
  const other = draftFromProcedure(doc).flow;
  drop(other, 'p-s36');
  makeStep(other, 's36', 'output');
  other.fields.monthlyRent = { ...other.fields.monthlyRent, type: 'text' };
  assert.ok(!makeOptions(s45, other).some((o) => o.as === 'rule'));
});

test('a page made under a question whose field is gone: noted until made again, and coverage says it is always needed', () => {
  const doc = demoDoc('rent-support-review');
  const { flow } = draftFromProcedure(doc);
  assert.ok(coverage(flow, doc).steps.every((s) => !s.place?.condition), 'drafted pages have their conditions');
  const key = Object.keys(flow.fields).find((k) => flow.fields[k].procedure === 's10');
  const def = flow.fields[key];
  drop(flow, 'p-s11');
  delete flow.fields[key];
  makeStep(flow, 's11', 'email');
  const notes = () => (flow.procedure.notes || []).filter((n) => n.step === 's11' && n.code === 'condition-lost');
  assert.deepEqual(notes().map((n) => n.code), ['condition-lost']);
  assert.match(notes()[0].text, /^Step s11’s page, .*, is always needed: the flow no longer has the field for a question it is under/);
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's11').place.condition, 'lost');
  // Made again, with the field back: what was said about the step goes, and it has its condition.
  drop(flow, 'p-s11');
  flow.fields[key] = def;
  makeStep(flow, 's11', 'email');
  assert.deepEqual(notes(), []);
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's11').place.condition, undefined);
  // The field there, but the page's condition changed from the procedure's answer: said apart from a lost one.
  flow.pages.find((p) => p.id === 'p-s11').step.when = { field: key, is: 'equals', value: 'Yes' };
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's11').place.condition, 'changed');
  delete flow.pages.find((p) => p.id === 'p-s11').step.when;
  assert.equal(coverage(flow, doc).steps.find((s) => s.id === 's11').place.condition, 'changed', 'no condition, the field there');
});

test('the draft’s notes: one a code and step, gone with the step’s page, and dismissed one at a time', () => {
  const doc = bp([{ id: 'r', kind: 'read', text: 'Read it', reads: ['amount'] }, { id: 'f', kind: 'fill', text: 'Fill it', fills: ['amount'] }, { id: 'e', kind: 'email', text: 'Tell the team', email: { to: 'team@example.org', subject: 'About {ref}' } }], vals('amount'));
  const { flow, notes } = draft(doc);
  flow.procedure.notes = notes;
  const codes = () => (flow.procedure.notes || []).map((n) => `${n.code} ${n.step}`);
  assert.deepEqual(codes(), ['email-recipient e', 'email-placeholder e']);
  for (let n = 0; n < 2; n++) {
    drop(flow, 'p-e');
    makeStep(flow, 'e', 'email');
  }
  assert.deepEqual(codes(), ['email-recipient e', 'email-placeholder e'], 'made again twice: no copies');
  assert.equal(removePage(flow, 'p-e'), true);
  assert.equal(flow.procedure.notes, undefined, 'the page went, and what was said about its step');
  makeStep(flow, 'e', 'email');
  assert.equal(dismissNote(flow, flow.procedure.notes[0]), true);
  assert.deepEqual(codes(), ['email-placeholder e']);
  assert.equal(dismissNote(flow, { code: 'email-recipient', step: 'e', text: 'gone' }), false);
  assert.equal(dismissNote(flow, flow.procedure.notes[0]), true);
  assert.equal(flow.procedure.notes, undefined);
});

test('making a step a line refuses one that would put the page’s instructions over 5000 characters', () => {
  const doc = fixture('claim-review.json');
  const { flow } = draftFromProcedure(doc);
  drop(flow, 'p-s10');
  const p = flow.pages.find((x) => x.id === 'p-s1');
  p.step.text = 'x'.repeat(5000 - 'File the case notes'.length - 1);
  const before = structuredClone(flow);
  makeStep(structuredClone(flow), 's10', 'line', { pageId: 'p-s1' });
  p.step.text += 'x';
  assert.throws(() => makeStep(flow, 's10', 'line', { pageId: 'p-s1' }), /Step \d+’s words would make .*’s instructions over 5000 characters: choose another page, or make it a page of its own/);
  before.pages.find((x) => x.id === 'p-s1').step.text += 'x';
  assert.deepEqual(flow, before, 'nothing changed');
});

test('a check’s rule is offered only for a form at its path or under it, never one on another branch', () => {
  const doc = bp([
    { id: 'r', kind: 'read', text: 'Read the amount', reads: ['amount'] },
    { id: 'd', kind: 'decide', text: 'Which way?', answers: [
      { answer: 'A', steps: [{ id: 'c', kind: 'check', text: 'Check the amount', check: { value: 'amount', below: 10 } }, { id: 'f2', kind: 'fill', text: 'Fill form two', fills: ['amount'] }] },
      { answer: 'B', steps: [{ id: 'f', kind: 'fill', text: 'Fill form one', fills: ['amount'] }] },
    ] },
  ], vals('amount'));
  const { flow } = draft(doc);
  assert.deepEqual(coverage(flow, doc).steps.find((s) => s.id === 'c').place, { type: 'rule', key: 'amount', pageIds: ['p-f2'] });
  drop(flow, 'p-f2');
  const c = flattenSteps(doc).find((x) => x.step.id === 'c').step;
  assert.deepEqual(makeOptions(c, flow).map((o) => o.as), ['field', 'line'], 'p-f fills it, on another branch');
  makeStep(flow, 'f2', 'output');
  makeStep(flow, 'c', 'rule');
  assert.deepEqual(coverage(flow, doc).steps.find((s) => s.id === 'c').place.pageIds, ['p-f2']);
  assert.equal(flow.pages.find((p) => p.id === 'p-f').form, undefined);
});
