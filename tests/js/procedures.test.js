// Procedures, the format (docs/plans/procedures.md, *A procedure* and *Validation*): KINDS, validateProcedure() on
// every fixture with its exact errors and warnings, the JSON Schema kept in agreement, flattenSteps(), search and
// tools/check-procedures.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DESCRIBED, KINDS, LIMITS, PROCEDURES, SCHEMA, SCHEMA_2, SCHEMA_3, SCHEMA_4, unreachedSteps, writtenSchema, upgradeProcedure, addImported, describedId, procedureFromAnswer, procedureMatches, byGroup, bySource, draftFromProcedure, groupOf, isGroupId, MAX_GROUP_NAME, flattenSteps, kindOf, readProcedure, searchText, startLabel, tabName, validateProcedure } from '../../extension/lib/procedures.js';
import { procedureLink } from '../../extension/lib/flows.js';
import { TYPES } from '../../extension/lib/fields.js';

const dir = new URL('../../fixtures/procedures/', import.meta.url);
const text = (sub, f) => readFileSync(new URL(`${sub}/${f}`, dir), 'utf8');
const fixture = (f) => JSON.parse(text('valid', f));
const validFiles = readdirSync(new URL('valid/', dir)).sort();
const invalidFiles = readdirSync(new URL('invalid/', dir)).filter((f) => f !== 'expected.json').sort();
const expected = JSON.parse(text('invalid', 'expected.json'));
const schema = JSON.parse(readFileSync(new URL('powerloader-procedure-1.schema.json', dir), 'utf8'));
const schema2 = JSON.parse(readFileSync(new URL('powerloader-procedure-2.schema.json', dir), 'utf8'));
const schema3 = JSON.parse(readFileSync(new URL('powerloader-procedure-3.schema.json', dir), 'utf8'));
const schema4 = JSON.parse(readFileSync(new URL('powerloader-procedure-4.schema.json', dir), 'utf8'));
// The JSON Schema for a file's own version.
const schemaOf = (doc) => (doc?.schema === SCHEMA_4 ? schema4 : doc?.schema === SCHEMA_3 ? schema3 : doc?.schema === SCHEMA_2 ? schema2 : schema);

// ------------------------------------------------------------------ the kinds

test('KINDS holds the ten kinds, each with its words, its own keys and their checks, its drafting rule and its line for the assistant', () => {
  assert.deepEqual(Object.keys(KINDS), ['visit', 'read', 'note', 'check', 'decide', 'fill', 'email', 'other', 'wait', 'document']);
  const keys = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, Object.keys(v.keys)]));
  assert.deepEqual(keys, { visit: ['system'], read: ['system', 'reads'], note: ['notes'], check: ['check'], decide: ['answers'], fill: ['system', 'fills'], email: ['email'], other: [], wait: ['days'], document: ['document'] });
  // Procedure 2 added the wait: a version 1 file doesn't know it; procedure 4 the document.
  assert.deepEqual(Object.fromEntries(Object.keys(KINDS).filter((k) => KINDS[k].since).map((k) => [k, KINDS[k].since])), { wait: 2, document: 4 });
  for (const [kind, k] of Object.entries(KINDS)) {
    assert.ok(typeof k.label === 'string' && k.label, kind);
    assert.ok(Object.values(k.keys).every((fn) => typeof fn === 'function'), kind);
    assert.equal(typeof k.draft, 'function', `${kind} has its drafting rule`);
    assert.ok(k.prompt.startsWith(`${kind}: `), kind);
  }
});

test('a kind this version doesn’t know is treated as other, keeping its kind', () => {
  assert.equal(kindOf({ kind: 'read' }), 'read');
  assert.equal(kindOf({ kind: 'pause' }), 'other');
  assert.equal(kindOf({ kind: 'toString' }), 'other', 'only the table’s own kinds');
  const doc = fixture('unknown-kind.json');
  assert.equal(validateProcedure(doc).errors.length, 0);
  assert.equal(doc.steps[1].kind, 'wait', 'kept as it was');
  // A version 1 file is read as before: a wait is a kind version 1 doesn't have, so other.
  assert.equal(kindOf(doc.steps[1]), 'other');
  assert.equal(kindOf(flattenSteps(structuredClone(doc))[1].step), 'other');
  // Given the procedure, any copy of its step reads by its schema, whether or not its steps were walked first.
  const copy = JSON.parse(JSON.stringify(doc));
  assert.equal(kindOf(copy.steps[1], copy), 'other');
  assert.equal(kindOf(copy.steps[1], { ...copy, schema: 'powerloader-procedure/2' }), 'wait');
});

test('the checker says when a version 1 file holds what only a later version does: make it version 3', () => {
  const base = { schema: 'powerloader-procedure/1', id: 'p', name: 'P', steps: [{ id: 's1', kind: 'other', text: 'Do it', url: 'https://intranet.example.org/p#s1' }] };
  assert.deepEqual(validateProcedure(base).warnings, ['Version 1 can’t hold a step’s url: make the schema "powerloader-procedure/3"']);
  assert.deepEqual(validateProcedure({ ...base, schema: 'powerloader-procedure/2' }).warnings, []);
  const plain = { ...base, schema: 'powerloader-procedure/2', steps: [{ id: 's1', kind: 'other', text: 'Do it' }] };
  assert.deepEqual(validateProcedure(plain).warnings, [], 'never told to write an older version');
  assert.deepEqual(validateProcedure({ ...plain, schema: SCHEMA_3 }).warnings, []);
  // A date a month doesn't have is refused, as the flow refuses it.
  const dated = { ...plain, values: [{ id: 'd', name: 'Date', type: 'date' }], steps: [{ id: 's1', kind: 'read', text: 'Note the date', reads: ['d'] }, { id: 's2', kind: 'decide', text: 'Before?', answers: [{ answer: 'Yes', when: { value: 'd', before: '2026-02-30' } }, { answer: 'No' }] }] };
  assert.ok(validateProcedure(dated).errors.length, 'the 30th of February');
  assert.deepEqual(validateProcedure({ ...dated, steps: [dated.steps[0], { ...dated.steps[1], answers: [{ answer: 'Yes', when: { value: 'd', before: '2026-02-28' } }, { answer: 'No' }] }] }).errors, []);
});

// ------------------------------------------------------------------ validation, on every fixture

const VALID_WARNINGS = {
  'at-limits.json': [],
  'claim-review.json': [],
  'demo-field-clash.json': [],
  'every-kind.json': [],
  'grouped.json': [],
  'joins-and-back.json': [],
  // Version 3: a step both of s2's answers jump past is kept, and is on no route.
  'joins.json': ['Step s4 is on no route: no step or answer goes on to it'],
  'letters.json': [],
  'lists.json': [],
  'loops-and-sets.json': [],
  'loops.json': [],
  'nested-10-deep.json': [],
  'no-fill.json': ['Value landlordContact isn\'t used by any step'],
  // Kept for the redaction tests: a procedure must not have personal data, so each is a warning.
  'personal-data.json': ['s1', 's2'].map((s) => `Step ${s} may have personal data in it, a National Insurance number: a procedure must not have any, so replace it with a description or a team’s address`)
    .concat('Step s3 may have personal data in it, an email address that looks like a person’s: a procedure must not have any, so replace it with a description or a team’s address'),
  'rough.json': [
    'Step 3 is a read step that reads no values',
    'Step 5 is a decision whose answers all have no steps',
    'Step 6 is a fill step that fills no values',
  ],
  'step-urls.json': [],
  // A tree whose answers carry on to the step after the decision needs nothing version 3 adds.
  'tree-as-graph.json': [],
  'twelve-answers.json': [],
  'unknown-kind.json': [
    'The procedure\'s source has a key this version doesn\'t use, "owner": it is ignored',
    'The procedure has a key this version doesn\'t use, "converter": it is ignored',
    'System cm has a key this version doesn\'t use, "colour": it is ignored',
    'Value evidenceDate has a key this version doesn\'t use, "synonyms": it is ignored',
    'Step s1 has a key its kind doesn\'t use, "confidence": it is ignored',
    'Step s2 is of a kind this version doesn\'t know, "wait": it is treated as other',
    'Step s3 has a key its kind doesn\'t use, "system": it is ignored',
    'Step s4\'s check has a key this version doesn\'t use, "strict": it is ignored',
    'Step s5\'s email has a key this version doesn\'t use, "bcc": it is ignored',
    'Step s6, answer 1, has a key this version doesn\'t use, "confidence": it is ignored',
    'Version 1 can’t hold a wait: make the schema "powerloader-procedure/3"',
  ],
  // Version 1 reads as before: a version 2 key is a key it doesn't use, and the value only a derive used is unused.
  'when-in-version-1.json': ['s3', 's4', 's4', 's6', 's7', 's12'].map((st, i, all) => `Step ${st}, answer ${all.slice(0, i).includes(st) ? 2 : 1}, has a key this version doesn't use, "when": it is ignored`)
    .concat('Value monthlyCharge isn\'t used by any step', 'Version 1 can’t hold an answer’s when: make the schema "powerloader-procedure/3"'),
  'worked-out.json': [],
};

test('every valid fixture has no errors and exactly its warnings', () => {
  assert.deepEqual(validFiles, Object.keys(VALID_WARNINGS), 'each valid fixture has its warnings listed here');
  for (const f of validFiles) {
    const { doc, errors, warnings } = readProcedure(text('valid', f));
    assert.deepEqual(errors, [], f);
    assert.deepEqual(warnings, VALID_WARNINGS[f], f);
    assert.deepEqual(validateProcedure(doc), { errors, warnings }, `${f}: the parsed doc gives the same`);
  }
});

test('every invalid fixture gives exactly the errors and warnings in invalid/expected.json', () => {
  assert.deepEqual(invalidFiles, Object.keys(expected).sort(), 'each invalid fixture is in expected.json, and each entry has its file');
  for (const f of invalidFiles) {
    const got = readProcedure(text('invalid', f));
    assert.deepEqual(got.errors, expected[f].errors, f);
    assert.deepEqual(got.warnings, expected[f].warnings || [], f);
    assert.ok(got.errors.length, `${f} must fail`);
  }
});

test('the at-limits fixture is exactly at every limit, so one more of anything is over', () => {
  const raw = text('valid', 'at-limits.json');
  const doc = JSON.parse(raw);
  assert.equal(Buffer.byteLength(raw), LIMITS.bytes);
  const all = flattenSteps(doc);
  assert.equal(all.length, LIMITS.steps);
  assert.equal(Math.max(...all.map((s) => s.path.length + (s.step.kind === 'decide' ? 1 : 0))), LIMITS.depth, 'decisions nested 10 deep');
  assert.ok(all.some((s) => s.step.kind === 'decide' && s.step.answers.length === LIMITS.answers[1]));
  assert.ok(all.some((s) => [...s.step.text].length === LIMITS.text));
  assert.equal(doc.values.length, LIMITS.values);
  assert.equal(doc.systems.length, LIMITS.systems);
  assert.equal([...doc.intro].length, LIMITS.intro);
  assert.ok(all.some((s) => s.step.reads?.length === LIMITS.uses) && all.some((s) => s.step.fills?.length === LIMITS.uses));
  for (const name of [doc.name, doc.systems[0].name, doc.values[0].name, all.find((s) => s.step.kind === 'decide').step.answers[0].answer]) assert.equal([...name].length, LIMITS.name, name);
  for (const id of [doc.id, doc.systems[0].id, doc.values[0].id, doc.steps[0].id]) assert.equal(id.length, 40, id);
  // Lengths are characters, not UTF-16 units or bytes: an emoji is one character, € is three bytes.
  assert.equal(doc.values[0].name.length, LIMITS.name + 1);
  assert.ok(Buffer.byteLength(doc.intro) > LIMITS.intro);
});

test('the limits are the plan’s', () => {
  assert.deepEqual(LIMITS, { url: 2000, steps: 2000, depth: 10, answers: [2, 40], text: 5000, name: 120, values: 500, uses: 100, intro: 20000, systems: 50, bytes: 500_000 });
  assert.equal(SCHEMA, 'powerloader-procedure/1');
});

test('a file that isn’t JSON is an error, and isn’t parsed further', () => {
  const r = readProcedure('{ "schema": ');
  assert.equal(r.doc, null);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /^The file isn't JSON: /);
});

test('a file over the size limit in bytes but not in UTF-16 units is refused too', () => {
  const doc = { schema: SCHEMA, id: 'euros', name: 'Euros', intro: '€'.repeat(200_000), steps: [{ id: 'a', kind: 'other', text: 'Pay' }] };
  const raw = JSON.stringify(doc);
  assert.ok(raw.length <= LIMITS.bytes && Buffer.byteLength(raw) > LIMITS.bytes);
  assert.deepEqual(readProcedure(raw).errors, [`The file is over ${LIMITS.bytes} bytes`]);
});

test('a message quotes text from the file cut short, and names anything else by its type', () => {
  const doc = fixture('claim-review.json');
  doc.steps[0].system = 5;
  doc.steps[1].system = true;
  doc.steps[2].system = null;
  doc.steps[5].answers[2].steps[0].system = { cms: 1 };
  doc.steps[5].answers[0].steps[0].id = ['s7'];
  doc.values[0].type = 3;
  doc.steps.push({ id: 's11', kind: `wait 🏠${'k'.repeat(50_000)}`, text: 'Wait' });
  const { errors, warnings } = validateProcedure(doc);
  assert.deepEqual(errors, [
    'Value claimAmount has a type that isn\'t one of text, longtext, date, money, number, nino, postcode, phone, email, choice, boolean (it is a number)',
    'Step s1 names a system that isn\'t one of the procedure\'s systems (it is a number)',
    'Step s2 names a system that isn\'t one of the procedure\'s systems (it is true or false)',
    'Step s3 names a system that isn\'t one of the procedure\'s systems (it is null)',
    'steps[5].answers[0].steps[0] has an id that isn\'t allowed (it is a list): 1 to 40 letters, digits, - or _',
    'Step s9 names a system that isn\'t one of the procedure\'s systems (it is an object)',
  ]);
  assert.deepEqual(warnings, [`Step s11 is of a kind this version doesn't know, "wait 🏠${'k'.repeat(34)}…": it is treated as other`]);
});

test('text full of escapes is cut after escaping, so the message stays short', () => {
  const doc = fixture('claim-review.json');
  doc.steps.push({ id: 's11', kind: '\u0001'.repeat(40), text: 'Wait' });
  const [w] = validateProcedure(doc).warnings;
  assert.ok(w.length < 300, w);
  assert.equal(w, `Step s11 is of a kind this version doesn't know, "${'\\u0001'.repeat(6)}\\u00…": it is treated as other`);
});

test('every message from every fixture is short, whatever the file holds', () => {
  for (const [sub, files] of [['valid', validFiles], ['invalid', invalidFiles]]) {
    for (const f of files) {
      const r = readProcedure(text(sub, f));
      for (const m of [...r.errors, ...r.warnings]) assert.ok(m.length < 300, `${f}: ${m.slice(0, 100)}`);
    }
  }
  const crafted = { ...fixture('claim-review.json'), id: '\u0001'.repeat(5000) };
  crafted['\u0002'.repeat(5000)] = 1;
  crafted.steps = [{ id: '\u0003'.repeat(5000), kind: '\u0004'.repeat(5000), text: 'Control characters' }];
  const r = validateProcedure(crafted);
  assert.ok(r.errors.length && r.warnings.length);
  for (const m of [...r.errors, ...r.warnings]) assert.ok(m.length < 300, m.slice(0, 100));
});

test('answers that differ only in case and spaces are the same answer', () => {
  const doc = fixture('claim-review.json');
  doc.steps[5].answers[2].answer = '  the FRAUD   team ';
  assert.deepEqual(validateProcedure(doc).errors, ['Step s6 has the answer "the FRAUD   team" twice']);
});

test('a procedure of plain-text steps with no values is valid', () => {
  const r = validateProcedure({ schema: SCHEMA, id: 'plain', name: 'Plain', steps: [{ id: 'a', kind: 'other', text: 'Do the thing' }] });
  assert.deepEqual(r, { errors: [], warnings: [] });
});

test('personal data a pattern can see is a warning naming its step; a team’s address is not', () => {
  const warn = (at, what) => `${at} may have personal data in it, ${what}: a procedure must not have any, so replace it with a description or a team’s address`;
  const steps = [
    { id: 'a', kind: 'other', text: 'Send it to income.team@example.org or housing_office@example.org, or to duty.desk@example.org or dhp.payments@example.org' },
    { id: 'b', kind: 'email', text: 'Tell them', email: { to: 'sam.patel@example.org', subject: 'S' } },
    { id: 'c', kind: 'decide', text: 'Which?', answers: [{ answer: 'AB 12 34 56 A', steps: [{ id: 'c1', kind: 'other', text: 'Go on' }] }, { answer: 'Other' }] },
    { id: 'd', kind: 'other', text: 'Ask a.b@example.org about QQ123456C' },
  ];
  const r = validateProcedure({ schema: SCHEMA, id: 'p', name: 'P', intro: 'Ring jo.bloggs@example.org', steps });
  assert.deepEqual(r, { errors: [], warnings: [
    warn('Step b', 'an email address that looks like a person’s'),
    warn('Step c', 'a National Insurance number'),
    warn('Step d', 'a National Insurance number and an email address that looks like a person’s'),
    warn('The procedure’s name, summary, intro, tags, values or systems', 'an email address that looks like a person’s'),
  ] });
});

test('a step’s place is its id when it has one, otherwise where it is in the file', () => {
  const doc = fixture('claim-review.json');
  delete doc.steps[5].answers[0].steps[0].id;
  doc.steps[5].answers[0].steps[0].text = '';
  assert.deepEqual(validateProcedure(doc).errors, ['steps[5].answers[0].steps[0] has no id', 'steps[5].answers[0].steps[0] has no text']);
});

test('a kind this version doesn’t know: none of its keys is checked, and nothing under it is walked', () => {
  const doc = fixture('unknown-kind.json');
  const wait = doc.steps[1];
  assert.deepEqual(wait.reads, ['laterValue'], 'names a value the procedure doesn’t have, and that is not an error');
  assert.ok(wait.answers, 'answers on a kind that isn’t decide, and that is not an error either');
  assert.ok(!flattenSteps(doc).some((s) => s.step.id === 'later'));
});

test('a key a step’s kind doesn’t use is ignored: a value it names is not used, and it is not checked', () => {
  const doc = fixture('every-kind.json');
  doc.steps[0].reads = ['nothing'];
  doc.steps[0].notes = 42;
  assert.deepEqual(validateProcedure(doc), { errors: [], warnings: [
    'Step open-case has a key its kind doesn\'t use, "reads": it is ignored',
    'Step open-case has a key its kind doesn\'t use, "notes": it is ignored',
  ] });
});

test('validation leaves the procedure as it was', () => {
  for (const f of validFiles) {
    const doc = fixture(f);
    const before = structuredClone(doc);
    validateProcedure(doc);
    flattenSteps(doc);
    searchText(doc);
    assert.deepEqual(doc, before, f);
  }
});

// ------------------------------------------------------------------ the JSON Schema

// A JSON Schema (2020-12) evaluator for exactly the keywords the schema uses: the repository has no schema
// validator of its own, and adds no dependency for one. A keyword it doesn't know fails the test below, so it
// can never pass a document by skipping a rule.
const ANNOTATIONS = new Set(['$schema', '$id', 'title', 'description', '$defs']);
const KEYWORDS = new Set(['$ref', 'type', 'const', 'enum', 'required', 'properties', 'items', 'minItems', 'maxItems', 'minLength', 'maxLength', 'minimum', 'maximum', 'pattern', 'allOf', 'oneOf', 'not', 'if', 'then']);
const typeOk = (t, v) => ({
  object: v !== null && typeof v === 'object' && !Array.isArray(v), array: Array.isArray(v), string: typeof v === 'string',
  number: typeof v === 'number', integer: Number.isInteger(v), boolean: typeof v === 'boolean', null: v === null,
}[t]);
function conforms(s, v, root = s) {
  if (s.$ref) {
    const target = s.$ref.replace(/^#\//, '').split('/').reduce((o, k) => o[k], root);
    if (!conforms(target, v, root)) return false;
  }
  if (s.type && !typeOk(s.type, v)) return false;
  if ('const' in s && JSON.stringify(s.const) !== JSON.stringify(v)) return false;
  if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) return false;
  if (typeOk('object', v)) {
    if (s.required && !s.required.every((k) => Object.hasOwn(v, k))) return false;
    for (const [k, sub] of Object.entries(s.properties || {})) if (Object.hasOwn(v, k) && !conforms(sub, v[k], root)) return false;
  }
  if (Array.isArray(v)) {
    if (s.items && !v.every((x) => conforms(s.items, x, root))) return false;
    if (s.minItems !== undefined && v.length < s.minItems) return false;
    if (s.maxItems !== undefined && v.length > s.maxItems) return false;
  }
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) return false;
    if (s.maximum !== undefined && v > s.maximum) return false;
  }
  if (typeof v === 'string') {
    if (s.minLength !== undefined && [...v].length < s.minLength) return false;
    if (s.maxLength !== undefined && [...v].length > s.maxLength) return false;
    if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) return false;
  }
  if (s.allOf && !s.allOf.every((x) => conforms(x, v, root))) return false;
  if (s.oneOf && s.oneOf.filter((x) => conforms(x, v, root)).length !== 1) return false;
  if (s.not && conforms(s.not, v, root)) return false;
  if (s.if && conforms(s.if, v, root) && s.then && !conforms(s.then, v, root)) return false;
  return true;
}

// What validateProcedure() refuses and a JSON Schema can't express. Each must be accepted by the schema, so this
// list stays honest: if the schema learns to refuse one, move it out of here.
const SCHEMA_CANT = {
  'duplicate-step-id.json': 'unique step ids at every depth',
  'duplicate-system-id.json': 'unique system ids',
  'duplicate-value-id.json': 'unique value ids',
  'decide-same-answers.json': 'answers that differ only in case and spaces',
  'unknown-system.json': 'a step’s system is one of the procedure’s systems',
  'unknown-read-value.json': 'reads name the procedure’s values',
  'unknown-fill-value.json': 'fills name the procedure’s values',
  'unknown-notes-value.json': 'notes names one of the procedure’s values',
  'unknown-check-value.json': 'a check’s value is one of the procedure’s values',
  'check-above-on-text-value.json': 'below and above need a value of type money or number',
  'too-many-steps.json': '200 steps counting nested ones',
  'file-too-big.json': 'the file’s size, which isn’t part of the JSON',
  'back-unknown-step.json': 'an answer goes back to one of the procedure’s steps',
  'back-later-step.json': 'an answer goes back to a step before its decision',
  'back-other-branch.json': 'an answer goes back to a step on its own path',
  'back-to-decision.json': 'an answer doesn’t go back to a decision',
  'when-overlap.json': 'answers on a range that don’t overlap',
  'when-gap.json': 'answers on a range that cover every value',
  'when-two-otherwise.json': 'at most one answer without a when',
  'when-wrong-type.json': 'a comparison that fits its value’s type',
  'when-not-read-before.json': 'a value decided on is read before the decision',
  'derive-cycle.json': 'no value worked out from itself',
  'derive-read.json': 'no step reads a worked-out value',
  'derive-wrong-type.json': 'an age from a date',
  'each-count-not-list.json': 'a count of a value with each',
  'each-decided.json': 'no decision on a value with each',
  'each-in-subject.json': 'a value with each only in an email’s body',
  // Version 3: where next goes is a reference to another step, which a schema can't follow.
  'next-earlier-step.json': 'next names a step later in the list',
  'next-nested-step.json': 'next names a top-level step',
  'next-unknown-step.json': 'next names one of the procedure’s steps',
};

test('the schema uses only keywords the evaluator here knows', () => {
  const walk = (s, where) => {
    if (Array.isArray(s)) { s.forEach((x, i) => walk(x, `${where}/${i}`)); return; }
    if (!s || typeof s !== 'object') return;
    for (const [k, v] of Object.entries(s)) {
      assert.ok(ANNOTATIONS.has(k) || KEYWORDS.has(k), `${where}: unknown keyword ${k}`);
      if (k === 'properties' || k === '$defs') for (const [name, sub] of Object.entries(v)) walk(sub, `${where}/${k}/${name}`);
      else if (!['const', 'enum', 'required', 'type', 'pattern', 'minimum', 'maximum', '$ref', '$schema', '$id', 'title', 'description'].includes(k)) walk(v, `${where}/${k}`);
    }
  };
  walk(schema, '#');
  walk(schema2, '#');
  walk(schema3, '#');
});

test('the schema and validateProcedure() agree: the same schema id, types, kinds and limits', () => {
  assert.equal(schema.properties.schema.const, SCHEMA);
  assert.equal(schema2.properties.schema.const, SCHEMA_2);
  assert.deepEqual(schema2.properties.values.items.properties.type.enum, TYPES);
  // Version 2 is version 1 with what it adds: a value's derive, an answer's when, the wait.
  assert.deepEqual(schema2.$defs.step.allOf[0].if.properties.kind.enum, [...schema.$defs.step.allOf[0].if.properties.kind.enum, 'wait']);
  assert.ok(schema2.properties.values.items.properties.derive && !schema.properties.values.items.properties.derive);
  assert.ok(schema2.$defs.step.allOf.at(-1).then.properties.answers.items.properties.when && !schema.$defs.step.allOf.at(-1).then.properties.answers.items.properties.when);
  assert.equal(schema2.$defs.step.allOf.find((x) => x.if.properties.kind.const === 'wait').then.properties.days.maximum, 365);
  assert.deepEqual(schema.properties.values.items.properties.type.enum, TYPES);
  const known = schema4.$defs.step.allOf[0].if.properties.kind.enum;
  assert.deepEqual([...known, 'decide'].sort(), Object.keys(KINDS).sort(), 'the kinds that may not have answers are every kind but decide');
  assert.equal(schema.properties.systems.maxItems, LIMITS.systems);
  assert.equal(schema.properties.values.maxItems, LIMITS.values);
  assert.equal(schema.properties.intro.maxLength, LIMITS.intro);
  assert.equal(schema.$defs.name.maxLength, LIMITS.name);
  assert.equal(schema.$defs.valueIds.maxItems, LIMITS.uses);
  assert.equal(schema.$defs.step.properties.text.maxLength, LIMITS.text);
  assert.equal(schema.$defs.step.properties.url.maxLength, LIMITS.url);
  const answers = schema.$defs.step.allOf.at(-1).then.properties.answers;
  assert.deepEqual([answers.minItems, answers.maxItems], LIMITS.answers);
  assert.ok(schema.$defs[`step${LIMITS.depth}`] && !schema.$defs[`step${LIMITS.depth + 1}`], 'one definition a depth, the last not a decision');
});

test('the version 3 schema is version 2 with next and end, and nothing else', () => {
  assert.equal(schema3.properties.schema.const, SCHEMA_3);
  assert.equal(schema3.$id, schema2.$id.replace('procedure-2', 'procedure-3'));
  // Take away what version 3 adds, and it is version 2.
  const less = structuredClone(schema3);
  delete less.$defs.step.properties.next;
  delete less.$defs.step.properties.end;
  // And what it allows in a graph: a plain step's back, values set on the way, an answer going back to a decision.
  delete less.$defs.step.properties.back;
  delete less.$defs.step.properties.sets;
  delete less.$defs.sets;
  less.$defs.step.allOf.pop();
  less.$defs.step.allOf.pop();
  less.$defs.step.allOf.pop();
  const answer = less.$defs.step.allOf.at(-1).then.properties.answers.items;
  delete answer.properties.next;
  delete answer.properties.sets;
  delete answer.not;
  answer.properties.back.description = schema2.$defs.step.allOf.at(-1).then.properties.answers.items.properties.back.description;
  for (let n = 1; n <= LIMITS.depth; n++) less.$defs[`step${n}`].allOf.pop();
  for (const k of ['$id', 'title', 'description']) delete less[k];
  delete less.properties.schema.const;
  const two = structuredClone(schema2);
  for (const k of ['$id', 'title', 'description']) delete two[k];
  delete two.properties.schema.const;
  assert.deepEqual(less, two);
  // A top-level step may go on; one under an answer may not.
  const step = (extra) => ({ schema: SCHEMA_3, id: 'p', name: 'P', steps: [{ id: 'a', kind: 'other', text: 'A', ...extra }, { id: 'b', kind: 'other', text: 'B' }] });
  assert.ok(conforms(schema3, step({ next: 'b' })));
  assert.ok(conforms(schema3, step({ end: true })));
  assert.ok(!conforms(schema3, step({ end: false })));
  assert.ok(!conforms(schema3, step({ next: 'b', end: true })));
});

// ------------------------------------------------------------------ version 3: graphs

const graph = (steps) => ({ schema: SCHEMA_3, id: 'g', name: 'G', steps });
const other = (id, extra = {}) => ({ id, kind: 'other', text: `Step ${id}`, ...extra });
const decide = (id, answers) => ({ id, kind: 'decide', text: `Decide ${id}`, answers });

test('a version 1 or 2 procedure imported is kept as version 3, read as it said; a version 3 one as it is', () => {
  for (const f of ['tree-as-graph.json', 'worked-out.json', 'when-in-version-1.json', 'joins.json', 'unknown-kind.json']) {
    const doc = fixture(f);
    const up = upgradeProcedure(doc);
    assert.equal(up.schema, SCHEMA_3, f);
    assert.deepEqual(validateProcedure(up).errors, [], f);
    assert.ok(!validateProcedure(up).warnings.some((w) => /make the schema/.test(w)), `${f}: ${validateProcedure(up).warnings}`);
    assert.deepEqual(draftFromProcedure(up, {}).flow.pages.map((x) => x.procedure), draftFromProcedure(doc, {}).flow.pages.map((x) => x.procedure), `${f}: drafts as it did`);
  }
  // Version 1 has no answer's when: left out, as version 1 reads it.
  const v1 = upgradeProcedure(fixture('when-in-version-1.json'));
  assert.ok(flattenSteps(v1).every(({ step }) => !(step.answers || []).some((a) => 'when' in a)));
  const { list, results } = addImported([], [{ name: 'p.json', text: JSON.stringify(fixture('worked-out.json')) }], '2026-12-15T00:00:00.000Z');
  assert.equal(results[0].ok, true);
  assert.equal(list[0].doc.schema, SCHEMA_3);
});

test('the checker says what a version 1 or 2 file can’t hold, and that version 3 holds it', () => {
  // Version 3 with nothing of its own: never told to write an older version.
  assert.deepEqual(validateProcedure({ ...fixture('tree-as-graph.json'), schema: SCHEMA_3 }).warnings, []);
  assert.deepEqual(validateProcedure({ ...fixture('worked-out.json'), schema: SCHEMA_3 }).warnings, []);
  // Version 2 with a jump: its next is a key it doesn't use, ignored (so the answer has nothing), and the file needs version 3.
  const two = { ...graph([decide('a', [{ answer: 'Yes', next: 'c' }, { answer: 'No' }]), other('b'), other('c', { end: true })]), schema: SCHEMA_2 };
  assert.deepEqual(validateProcedure(two), { errors: [], warnings: [
    'Step a, answer 1, has a key this version doesn\'t use, "next": it is ignored',
    'Step a is a decision whose answers all have no steps',
    'Step c has a key its kind doesn\'t use, "end": it is ignored',
    'Version 2 can’t hold an answer’s next, a step’s end: make the schema "powerloader-procedure/3"',
  ] });
  // Version 1 with a wait and a jump: both are named.
  const one = { ...graph([other('a', { next: 'c' }), { id: 'b', kind: 'wait', text: 'Wait', days: 7 }, other('c')]), schema: SCHEMA };
  assert.equal(validateProcedure(one).warnings.at(-1), 'Version 1 can’t hold a wait, a step’s next: make the schema "powerloader-procedure/3"');
});

test('a version 1 or 2 file with next is read as before: next is ignored, and drafts as it did', () => {
  const tree = fixture('tree-as-graph.json');
  const jumped = structuredClone(tree);
  jumped.steps[1].answers[0].next = 't5';
  jumped.steps[0].end = true;
  const flow = (doc) => { const { flow: f } = draftFromProcedure(doc, { at: '2026-12-14' }); delete f.procedure.doc; return f; };
  assert.deepEqual(flow(jumped), flow(tree));
  assert.deepEqual({ ...jumped.steps[1].answers[0] }, { ...tree.steps[1].answers[0], next: 't5' }, 'the file itself is kept as it was');
});

test('steps no route reaches: one every answer jumps past, and one after an end in its list', () => {
  assert.deepEqual(unreachedSteps(fixture('joins.json')), ['s4']);
  assert.deepEqual(unreachedSteps(fixture('joins-and-back.json')), []);
  // An end under an answer: the steps after it in that answer are on no route, and the route doesn't go on.
  const ended = graph([decide('a', [{ answer: 'Yes', steps: [other('a1', { end: true }), other('a2')] }, { answer: 'No', next: 'c' }]), other('b'), other('c')]);
  assert.deepEqual(unreachedSteps(ended), ['a2', 'b']);
  assert.deepEqual(validateProcedure(ended).warnings, ['Step a2 is on no route: no step or answer goes on to it', 'Step b is on no route: no step or answer goes on to it']);
  // Every answer going back: nothing goes on past the decision.
  const loop = graph([other('a'), decide('b', [{ answer: 'Again', back: 'a' }, { answer: 'Stop', back: 'a' }]), other('c')]);
  assert.deepEqual(unreachedSteps(loop), ['c']);
  // A step's own next takes the place of the step after it; a nested answer's next jumps out to the top level.
  const nested = graph([other('a', { next: 'c' }), other('b'), decide('c', [{ answer: 'Yes', steps: [decide('c1', [{ answer: 'Out', next: 'e' }, { answer: 'On' }])] }, { answer: 'No', next: 'e' }]), other('d', { end: true }), other('e')]);
  assert.deepEqual(unreachedSteps(nested), ['b']);
});

test('a graph the size of a whole process checks in well under a second', () => {
  // 900 top-level steps, a decision every sixth with three answers jumping ahead, so routes meet at many joins.
  const steps = [];
  for (let i = 0; i < 900; i++) {
    const id = `s${i}`;
    if (i % 6 === 3 && i + 10 < 900) steps.push(decide(id, [{ answer: 'A', next: `s${i + 2}` }, { answer: 'B', next: `s${i + 4}` }, { answer: 'C' }]));
    else steps.push(other(id));
  }
  const doc = graph(steps);
  const t = performance.now();
  const r = validateProcedure(doc);
  const ms = performance.now() - t;
  assert.deepEqual(r.errors, []);
  assert.ok(ms < 1000, `took ${Math.round(ms)} ms`);
});

test('the schema accepts every valid fixture', () => {
  for (const f of validFiles) assert.ok(conforms(schemaOf(fixture(f)), fixture(f)), f);
});

test('the schema refuses every invalid fixture a schema can express, and accepts only those it can’t', () => {
  assert.ok(Object.keys(SCHEMA_CANT).every((f) => invalidFiles.includes(f)), 'the list names real fixtures');
  for (const f of invalidFiles) {
    const doc = JSON.parse(text('invalid', f));
    assert.equal(conforms(schemaOf(doc), doc), f in SCHEMA_CANT, `${f}: ${f in SCHEMA_CANT ? `the schema can't express ${SCHEMA_CANT[f]}, so must accept it` : 'the schema must refuse it'}`);
  }
});

// ------------------------------------------------------------------ reading order

test('flattenSteps() gives every step in reading order, each with the decisions and answers it is under', () => {
  const flat = flattenSteps(fixture('claim-review.json'));
  assert.deepEqual(flat.map((s) => s.step.id), ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
  const pathOf = (id) => flat.find((s) => s.step.id === id).path;
  assert.deepEqual(pathOf('s6'), [], 'a decision is at the level it is asked');
  assert.deepEqual(pathOf('s7'), [{ step: 's6', answer: 'A senior caseworker' }]);
  assert.deepEqual(pathOf('s8'), [{ step: 's6', answer: 'The fraud team' }]);
  assert.deepEqual(pathOf('s9'), [{ step: 's6', answer: 'Anyone else' }]);
  assert.deepEqual(pathOf('s10'), [], 'after the decision, the procedure carries on at the outer level');
  const doc = fixture('claim-review.json');
  assert.equal(flattenSteps(doc)[9].step, doc.steps[6], 'the steps themselves, not copies');
});

test('flattenSteps() follows nested decisions to the deepest, outermost first', () => {
  const flat = flattenSteps(fixture('nested-10-deep.json'));
  const tens = Array.from({ length: 10 }, (_, i) => i + 1);
  assert.deepEqual(flat.map((s) => s.step.id), ['start', ...tens.map((n) => `q${n}`), 'deepest', ...tens.toReversed().map((n) => `carry-on-${n}`), 'end']);
  assert.deepEqual(flat.find((s) => s.step.id === 'deepest').path, tens.map((n) => ({ step: `q${n}`, answer: 'Yes' })));
  assert.deepEqual(flat.find((s) => s.step.id === 'carry-on-3').path, [{ step: 'q1', answer: 'Yes' }, { step: 'q2', answer: 'Yes' }, { step: 'q3', answer: 'No' }]);
});

test('flattenSteps(): an answer with no steps, or an empty list, adds nothing', () => {
  const flat = flattenSteps(fixture('rough.json'));
  assert.deepEqual(flat.map((s) => s.step.id), ['1', '2', '3', '4', '5', '6', '7']);
  assert.ok(flat.every((s) => s.path.length === 0));
});

// ------------------------------------------------------------------ search

test('search looks in the name, summary, tags, value names, and every step’s text and answers', () => {
  const doc = fixture('claim-review.json');
  for (const q of ['review', 'right team', 'referrals', 'basis of the claim', 'left sidebar', 'fraud team', 'senior team', 'decision form', 'file the case notes']) assert.ok(procedureMatches(doc, q), q);
});

test('search: every word must be there, in any order, ignoring case, spaces and accents', () => {
  const doc = fixture('claim-review.json');
  assert.ok(procedureMatches(doc, 'CLAIM   Review'));
  assert.ok(procedureMatches(doc, 'team fraud'));
  assert.ok(!procedureMatches(doc, 'fraud payslip'));
  const accented = { ...doc, name: 'Café licence review' };
  assert.ok(procedureMatches(accented, 'cafe'));
  assert.ok(procedureMatches({ ...doc, name: 'Cafe licence review' }, 'café'));
});

test('search: an empty query matches every procedure', () => {
  for (const f of validFiles) assert.ok(procedureMatches(fixture(f), '  '), f);
});

test('search doesn’t look in the intro, system names or a step’s hidden keys', () => {
  const doc = fixture('claim-review.json');
  assert.ok(!procedureMatches(doc, 'throughout'), 'intro');
  assert.ok(!procedureMatches(doc, 'management'), 'a system’s name');
  doc.steps[5].answers[0].steps[0].email.body = 'Attach the payslips';
  assert.ok(!procedureMatches(doc, 'payslips'), 'an email’s body');
});

// ------------------------------------------------------------------ tools/check-procedures.mjs

const tool = fileURLToPath(new URL('../../tools/check-procedures.mjs', import.meta.url));
const run = (...args) => {
  try { return { code: 0, out: execFileSync(process.execPath, [tool, ...args], { encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { code: e.status, out: e.stdout, err: e.stderr }; }
};

test('check-procedures passes the valid fixtures, printing each file’s warnings', () => {
  const r = run(fileURLToPath(new URL('valid', dir)));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /rough\.json: ok, 3 warnings\n {2}warning: Step 3 is a read step that reads no values/);
  assert.match(r.out, /claim-review\.json: ok\n/);
  assert.match(r.out, new RegExp(`${validFiles.length} procedures, no errors`));
});

test('check-procedures fails on any error, printing it', () => {
  const r = run(fileURLToPath(new URL('valid/claim-review.json', dir)), fileURLToPath(new URL('invalid/no-name.json', dir)));
  assert.equal(r.code, 1);
  assert.match(r.out, /claim-review\.json: ok\n/);
  assert.match(r.out, /no-name\.json: 1 error\n {2}error: The procedure has no name\n/);
  assert.match(r.err, /1 of 2 procedures with errors/);
});

test('check-procedures with nothing to check says so and exits 2', () => {
  assert.equal(run().code, 2);
  assert.equal(run(fileURLToPath(new URL('no-such-folder', dir))).code, 2);
});

test('the tab is named after the library’s one source of procedures, else Procedures', () => {
  const hub = { id: 'hub', name: 'Policies Hub' };
  const old = { id: 'old', name: 'Old handbook' };
  const from = (...sources) => sources.map((source, i) => ({ id: `b${i}`, source }));
  assert.equal(PROCEDURES, 'Procedures');
  assert.equal(tabName(from(hub, hub), 0), 'Policies Hub', 'one source');
  assert.equal(tabName(from(hub), 0), 'Policies Hub');
  assert.equal(tabName(from(hub, old), 0), 'Procedures', 'two sources');
  assert.equal(tabName(from(null, null), 0), 'Procedures', 'no source: flat procedures/');
  assert.equal(tabName(from(hub, null), 0), 'Procedures', 'some with a source and some without');
  assert.equal(tabName(from(hub, hub), 1), 'Procedures', 'an imported one too');
  assert.equal(tabName([], 0), 'Procedures', 'none at all');
  assert.equal(tabName([], 2), 'Procedures', 'only imported ones');
});

test('starting a flow names the sources of procedures after “in”, up to three, else a written procedure', () => {
  const src = (name) => ({ id: name.toLowerCase(), name });
  const from = (...sources) => sources.map((source, i) => ({ id: `b${i}`, source }));
  const [ocelot, leopard, jaguar] = ['Ocelot', 'Leopard', 'Jaguar'].map(src);
  assert.deepEqual(startLabel(from(ocelot, ocelot), 0), { label: 'Start from a procedure in Ocelot', more: '' });
  assert.deepEqual(startLabel(from(ocelot, leopard), 0), { label: 'Start from a procedure in Leopard or Ocelot', more: '' }, 'in order of their names, as the tab groups them');
  assert.deepEqual(startLabel(from(ocelot, leopard, jaguar), 0), { label: 'Start from a procedure in Jaguar, Leopard or Ocelot', more: '' });
  assert.deepEqual(startLabel(from(ocelot, leopard), 2), { label: 'Start from a procedure in Leopard or Ocelot, or one you imported', more: '' });
  assert.deepEqual(startLabel(from(...['A', 'B', 'C', 'D', 'E'].map(src)), 0), { label: 'Start from a written procedure', more: 'From A, B, C and 2 more' });
  assert.deepEqual(startLabel(from(ocelot, null), 0), { label: 'Start from a written procedure', more: '' }, 'some with no source');
  assert.deepEqual(startLabel([], 3), { label: 'Start from a written procedure', more: '' }, 'only imported');
  assert.equal(startLabel(from(src('x'.repeat(100))), 0).label, `Start from a procedure in ${'x'.repeat(40)}`, 'a long name is cut');
});

test('a procedure the AI wrote from a description: the person’s name, an id from it, placeholders as the kind of value, then checked', () => {
  const answer = {
    summary: 'Help with rent arrears',
    intro: 'Ask <redacted:first_name|ref:q7m2xa.3> in the rents team if unsure.',
    systems: [{ id: 'crm', name: 'Harbour Homes' }],
    values: [{ id: 'rentArrears', name: 'Rent arrears', type: 'money' }],
    steps: [
      { id: 's1', kind: 'read', text: 'Read the arrears on the rent account.', system: 'crm', reads: ['rentArrears'] },
      { id: 's2', kind: 'check', text: 'The arrears are under £2,000.', check: { value: 'rentArrears', below: 2000 } },
      { id: 's3', kind: 'email', text: 'Tell <redacted:full_name|ref:q7m2xa.4>.', email: { to: 'the rents team' } },
    ],
    name: 'Ignored: the person named it',
  };
  const { doc, errors, warnings } = procedureFromAnswer(answer, { name: '  Rent arrears help  ' });
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(doc.schema, SCHEMA_3);
  assert.equal(doc.id, 'described-rent-arrears-help');
  assert.equal(doc.name, 'Rent arrears help');
  assert.equal(doc.intro, 'Ask [first name] in the rents team if unsure.');
  assert.equal(doc.steps[2].text, 'Tell [full name].');
  assert.ok(!JSON.stringify(doc).includes('redacted'), 'no placeholder is kept');
  // A draft from it keeps where it came from, and a flow file says so too.
  const { flow } = draftFromProcedure(doc, { from: DESCRIBED });
  assert.equal(flow.procedure.from, 'described');
  assert.equal(procedureLink(flow.procedure).from, 'described');
  assert.equal(procedureLink({ ...flow.procedure, from: 'somewhere' }).from, 'library', 'anything else is the library, as before');
  // An answer that isn't a procedure is never used: its errors say why.
  assert.deepEqual(procedureFromAnswer({ steps: [] }, { name: 'X' }).errors, ['The procedure has no steps']);
  assert.match(procedureFromAnswer({ steps: [{ id: 's1', kind: 'read', text: 'Read it', reads: ['nope'] }] }, { name: 'X' }).errors[0], /isn't one of the procedure's values/);
  assert.deepEqual(procedureFromAnswer('not an object', { name: 'X' }).errors, ['The procedure has no steps']);
  assert.equal(describedId('Ça va? Über-großes Formular, with a very long name indeed'), 'described-ca-va-uber-gro-es-formular-wit', 'at most 40 characters');
  assert.equal(describedId('!!!'), 'described-flow');
});

test('library procedures are grouped by source, sources in order of their names, those with none last', () => {
  const hub = { id: 'hub', name: 'Policies Hub' };
  const aa = { id: 'zz', name: 'Archive' };
  const list = [{ id: 'a', source: hub }, { id: 'b', source: null }, { id: 'c', source: aa }, { id: 'd', source: hub }];
  assert.deepEqual(bySource(list).map((g) => [g.source?.name ?? null, g.items.map((x) => x.id)]), [['Archive', ['c']], ['Policies Hub', ['a', 'd']], [null, ['b']]]);
  assert.deepEqual(bySource([{ id: 'x', source: null }]).map((g) => g.source), [null]);
  assert.deepEqual(bySource([]), []);
});

test('a group is optional, a group’s id, named by the library’s groups or else by its id', () => {
  const doc = fixture('grouped.json');
  const groups = { claims: { name: ' Claims ' }, long: { name: 'x'.repeat(MAX_GROUP_NAME + 1) } };
  assert.deepEqual(groupOf(doc, groups), { id: 'claims', name: 'Claims' }, 'its name trimmed');
  assert.deepEqual(groupOf(doc), { id: 'claims', name: 'claims' }, 'a group the library doesn’t name is its id');
  assert.deepEqual(groupOf({ ...doc, group: 'long' }, groups), { id: 'long', name: 'long' }, 'as is one whose name it may not use');
  for (const bad of [{ name: 3 }, { name: '  ' }, null, 'Claims']) assert.deepEqual(groupOf(doc, { claims: bad }), { id: 'claims', name: 'claims' }, JSON.stringify(bad));
  assert.equal(groupOf(fixture('claim-review.json'), groups), null, 'none');
  assert.equal(groupOf({ group: 'bad id' }), null, 'none it may use');
  assert.equal(groupOf({ group: 'toString' }, {}).name, 'toString', 'only the map’s own keys');
  assert.ok(isGroupId('claims') && !isGroupId('') && !isGroupId('x'.repeat(41)) && !isGroupId(3));
});

test('a list by group: the groups by name, each with its procedures by name, then those with none as they were', () => {
  const p = (id, name, group) => ({ id, doc: { name }, group: group ?? null });
  const claims = { id: 'claims', name: 'Claims' };
  const appeals = { id: 'zz', name: 'Appeals' };
  const list = [p('z', 'Zebra'), p('c2', 'Review', claims), p('a1', 'Lodge', appeals), p('y', 'Yak'), p('c1', 'Intake', claims)];
  const out = byGroup(list).map((e) => (e.group ? [e.group.name, e.items.map((b) => b.id)] : e.item.id));
  assert.deepEqual(out, [['Appeals', ['a1']], ['Claims', ['c1', 'c2']], 'z', 'y']);
  assert.deepEqual(byGroup([]), []);
});

test('search looks in the group’s name, as the library names it', () => {
  assert.ok(procedureMatches(fixture('grouped.json'), 'claims handling', 'Claims handling'));
  assert.ok(!procedureMatches(fixture('grouped.json'), 'handling'), 'not without it');
});

test('a procedure that isn’t an object is refused', () => {
  assert.deepEqual(validateProcedure([]).errors, ['A procedure must be a JSON object']);
});

test('a procedure may have 2000 steps, counting nested ones, whatever its version', () => {
  const steps = (n, schema) => ({
    schema, id: 'long', name: 'Long',
    steps: Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, kind: 'other', text: `Step ${i + 1}`, ...(schema === SCHEMA_3 && i === n - 1 ? { end: true } : {}) })),
  });
  assert.equal(LIMITS.steps, 2000);
  assert.deepEqual(validateProcedure(steps(LIMITS.steps, SCHEMA_3)).errors, []);
  assert.match(validateProcedure(steps(LIMITS.steps + 1, SCHEMA_3)).errors.join(), /2001 steps counting nested ones: at most 2000$/);
  assert.match(validateProcedure(steps(LIMITS.steps + 1, SCHEMA_2)).errors.join(), /2001 steps counting nested ones: at most 2000$/);
});

// ------------------------------------------------------------------ version 4: documents

test('version 4: a document step, its words in markdown or none; in an earlier version it is other', () => {
  const doc = {
    schema: SCHEMA_4, id: 'letters', name: 'Letters', values: [{ id: 'lastName', name: 'Last name' }, { id: 'memberName', name: 'Member', each: 'householdMember' }, { id: 'memberIncome', name: 'Income', type: 'money', each: 'householdMember' }],
    steps: [
      { id: 's1', kind: 'note', text: 'Write down the last name', notes: 'lastName' },
      { id: 's2', kind: 'note', text: 'Write down each member', notes: 'memberName' },
      { id: 's3', kind: 'note', text: 'Write down each income', notes: 'memberIncome' },
      { id: 's4', kind: 'document', text: 'Send the decision letter', document: { markdown: '# Decision\n\nDear {lastName},\n\n| {memberName} | {memberIncome} |', filename: '{ref} decision' } },
      { id: 's5', kind: 'document', text: 'Send letter DL3' },
    ],
  };
  assert.deepEqual(validateProcedure(doc), { errors: [], warnings: [] });
  assert.equal(writtenSchema(doc), SCHEMA_4, 'written as 4: version 3 can’t hold a document step');
  assert.equal(writtenSchema({ ...doc, steps: doc.steps.slice(0, 3) }), SCHEMA_3, 'and as 3 without one');
  assert.equal(kindOf(doc.steps[3], doc), 'document');
  // Written as version 3, the checker says it needs 4; read as 3, a document is a kind it doesn't know.
  const as3 = { ...structuredClone(doc), schema: SCHEMA_3 };
  assert.ok(validateProcedure(as3).warnings.some((w) => /Version 3 can’t hold a document step: make the schema "powerloader-procedure\/4"/.test(w)), validateProcedure(as3).warnings.join('\n'));
  assert.equal(kindOf(as3.steps[3], as3), 'other');
  // Its document is checked.
  const bad = structuredClone(doc);
  bad.steps[3].document = { markdown: 5, extra: 'x' };
  assert.match(validateProcedure(bad).errors.join('\n'), /document must be an object of text \(markdown, filename\)/);
  bad.steps[3].document = { markdown: 'x'.repeat(20_001), filename: '{memberName}' };
  const errs = validateProcedure(bad).errors.join('\n');
  assert.match(errs, /document is over 20000 characters/);
  assert.match(errs, /\{memberName\} in its filename/);
  bad.steps[3].document = { markdown: '{memberName} and {lastName}', other: 1 };
  assert.match(validateProcedure(bad).warnings.join('\n'), /document has a key/);
  assert.deepEqual(validateProcedure({ ...structuredClone(doc), values: [...doc.values, { id: 'pet', name: 'Pet', each: 'pet' }], steps: [...doc.steps.slice(0, 3), { id: 's6', kind: 'note', text: 'Pets', notes: 'pet' }, { id: 's4', kind: 'document', text: 'x', document: { markdown: '{memberName} {pet}' } }] }).errors.filter((e) => /a line with values of/.test(e)).length, 1);
  // The JSON Schema for version 4 is version 3 and the document.
  assert.equal(schema4.properties.schema.const, SCHEMA_4);
  const less = structuredClone(schema4);
  less.$id = schema3.$id; less.title = schema3.title; less.properties.schema.const = SCHEMA_3;
  less.$defs.step.allOf[0].if.properties.kind.enum = less.$defs.step.allOf[0].if.properties.kind.enum.filter((k) => k !== 'document');
  less.$defs.step.allOf = less.$defs.step.allOf.filter((x) => x.if?.properties?.kind?.const !== 'document');
  assert.deepEqual(less, schema3);
});

test('version 4: a document step drafts a document page, its words the procedure’s, or a note to write them', () => {
  const doc = {
    schema: SCHEMA_4, id: 'letters', name: 'Letters', values: [{ id: 'lastName', name: 'Last name' }],
    steps: [
      { id: 's1', kind: 'note', text: 'Write down the last name', notes: 'lastName' },
      { id: 's2', kind: 'document', text: 'Send the decision letter', document: { markdown: 'Dear {lastName}, on {today}', filename: '{ref} decision' } },
      { id: 's3', kind: 'document', text: 'Send letter DL3' },
    ],
  };
  const { flow, notes } = draftFromProcedure(doc);
  const pages = flow.pages.filter((p) => p.role === 'document');
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0].document, { template: null, filename: '{ref} decision', markdown: 'Dear {lastName}, on {today}' });
  assert.deepEqual(pages[0].procedure, ['s2']);
  assert.deepEqual(pages[1].document, { template: null, filename: '' });
  assert.ok(notes.some((n) => n.code === 'document-no-words' && /s3/.test(n.text)));
  assert.ok(!flow.pages.some((p) => p.role === 'output'), 'a procedure that ends with a document needs no empty form');
});
