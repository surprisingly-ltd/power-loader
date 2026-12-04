// Blueprints: a written procedure in a form Power Loader can read (docs/plans/blueprints.md). A blueprint is
// text only: steps in plain language, each of a kind, and the values the procedure talks about. It never
// starts a case and adds no hosts or site rules. Pure functions, no browser APIs.

import { TYPES, ruleErrors, typeOf } from './fields.js';
import { EMAIL_PARTS as EMAIL_LIMITS, FLOW_SCHEMA, cleanDef, fieldKey, guessType, libraryDef } from './flows.js';
import { isAddress, templateVars } from './journey.js';

export const SCHEMA = 'powerloader-blueprint/1';

// Lengths are in characters (code points), as JSON Schema counts them; bytes is the file's size in UTF-8.
export const LIMITS = {
  steps: 200, depth: 5, answers: [2, 12], text: 2000, name: 80, values: 200, uses: 20, intro: 20000, systems: 20, bytes: 100_000,
};

const ID = /^[A-Za-z0-9_-]{1,40}$/; // the blueprint's, its steps' and its systems'
const VALUE_ID = /^[a-z][A-Za-z0-9]{0,39}$/; // a value's id becomes a flow field's key
const ID_RULE = '1 to 40 letters, digits, - or _';
const VALUE_ID_RULE = 'a lower-case letter, then up to 39 letters or digits';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && /\S/.test(v);
const chars = (s) => [...s].length;
// Text from the file, for a message: quoted, escaped, then cut to SHOW characters (so escapes can't make it
// longer), never splitting a character. Anything that isn't text is named by its type, never shown: the file
// is untrusted, and a message must stay short and can't fail.
const SHOW = 40;
const show = (s) => {
  const c = [...JSON.stringify(s).slice(1, -1)];
  return `"${c.length > SHOW ? `${c.slice(0, SHOW).join('')}…` : c.join('')}"`;
};
const typeName = (v) => (Array.isArray(v) ? 'a list' : v === null ? 'null' : { object: 'an object', number: 'a number', boolean: 'true or false' }[typeof v] || 'something else');
// "<at> has an id that isn't allowed, "x": rule", or "(it is a list)" for an id that isn't text.
const badId = (at, v, rule) => `${at} has an id that isn't allowed${typeof v === 'string' ? `, ${show(v)}` : ` (it is ${typeName(v)})`}: ${rule}`;
const squash = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

// ------------------------------------------------------------------ the kinds

// Checks for a step's own keys. Each gets the key's value, the step's place (`at`) and the walk's context.
const system = (v, at, c) => {
  if (!c.systems.has(v)) c.errors.push(typeof v === 'string' ? `${at} names the system ${show(v)}, which isn't one of the blueprint's systems` : `${at} names a system that isn't one of the blueprint's systems (it is ${typeName(v)})`);
};
const valueList = (key, verb) => (v, at, c) => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) { c.errors.push(`${at}: ${key} must be a list of value ids`); return; }
  if (v.length > LIMITS.uses) c.errors.push(`${at} ${verb} ${v.length} values: at most ${LIMITS.uses}`);
  for (const id of v) c.use(id, at, verb);
};
const notes = (v, at, c) => {
  if (typeof v !== 'string') { c.errors.push(`${at}: notes must be a value id`); return; }
  c.use(v, at, 'notes');
};
const check = (v, at, c) => {
  if (!isObj(v)) { c.errors.push(`${at}: check must be an object`); return; }
  c.unused(v, ['value', 'below', 'above', 'equals'], `${at}'s check`);
  if (typeof v.value !== 'string') c.errors.push(`${at}'s check has no value`);
  else c.use(v.value, at, 'checks');
  const how = ['below', 'above', 'equals'].filter((k) => k in v);
  if (how.length !== 1) { c.errors.push(`${at}'s check needs exactly one of below, above or equals`); return; }
  if (how[0] === 'equals') {
    if (typeof v.equals !== 'string') c.errors.push(`${at}'s check: equals must be text`);
    return;
  }
  if (typeof v[how[0]] !== 'number' || !Number.isFinite(v[how[0]])) c.errors.push(`${at}'s check: ${how[0]} must be a number`);
  const value = typeof v.value === 'string' ? c.values.get(v.value) : null;
  // A type already refused is one error, not two.
  if (value && (value.type === undefined || TYPES.includes(value.type)) && !['money', 'number'].includes(value.type)) c.errors.push(`${at} checks ${v.value} with ${how[0]}, which needs a value of type money or number`);
};
const answers = (v, at, c, step, path, jsonPath) => {
  const list = Array.isArray(v) ? v : [];
  const [min, max] = LIMITS.answers;
  if (!Array.isArray(v) || list.length < min || list.length > max) c.errors.push(`${at} is a decision with ${list.length} answer${list.length === 1 ? '' : 's'}: it needs ${min} to ${max}`);
  if (!Array.isArray(v)) return;
  if (path.length >= LIMITS.depth) { c.errors.push(`${at} is a decision nested ${path.length + 1} deep: at most ${LIMITS.depth}`); return; }
  const seen = new Set();
  let empty = 0;
  list.forEach((a, i) => {
    const where = `${at}, answer ${i + 1},`;
    if (!isObj(a)) { c.errors.push(`${where} isn't an object`); return; }
    c.unused(a, ['answer', 'steps'], where);
    if (!isText(a.answer)) c.errors.push(`${where} has no text`);
    else {
      if (chars(a.answer) > LIMITS.name) c.errors.push(`${where} is over ${LIMITS.name} characters`);
      if (seen.has(squash(a.answer))) c.errors.push(`${at} has the answer ${show(a.answer.trim())} twice`);
      seen.add(squash(a.answer));
    }
    if (a.steps === undefined || (Array.isArray(a.steps) && !a.steps.length)) { empty++; return; }
    if (!Array.isArray(a.steps)) { c.errors.push(`${where} has steps that aren't a list`); return; }
    c.walk(a.steps, [...path, { step: step.id, answer: isText(a.answer) ? a.answer : '' }], `${jsonPath}.answers[${i}].steps`);
  });
  if (list.length && empty === list.length) c.warnings.push(`${at} is a decision whose answers all have no steps`);
};
const EMAIL_PARTS = ['to', 'cc', 'subject', 'body'];
const email = (v, at, c) => {
  if (!isObj(v) || EMAIL_PARTS.some((k) => k in v && typeof v[k] !== 'string')) { c.errors.push(`${at}: email must be an object of text (${EMAIL_PARTS.join(', ')})`); return; }
  c.unused(v, EMAIL_PARTS, `${at}'s email`);
};

// The drafting rules (*Drafting by rule*), one a kind. Each gets the step and its drafting context (`d`, made by
// draftFromBlueprint()) and puts the step in exactly one place: a page (d.join), a field (d.value, d.field) or
// rules (d.rule). Work that needs every page made first waits for its phase (d.later).

// A visit is a page to visit, unless the next step at its path is on the same system, when its words are the
// first line of that step's page (resolved from the last visit back, so a run of visits joins one page).
const draftVisit = (step, d) => d.later('visits', () => {
  const next = d.nextSibling();
  const joins = !d.first && isText(step.system) && next && onSystem(next.step) && next.step.system === step.system;
  d.join(joins ? d.pageOf(next.index) : d.newPage('guide'));
});
// Consecutive reads on the same system at the same path are one page to clip.
const draftRead = (step, d) => {
  for (const id of step.reads || []) d.value(id);
  const prev = d.prevSibling();
  d.join(prev && kindOf(prev.step) === 'read' && prev.step.system === step.system ? d.pageOf(prev.index) : d.newPage('input'));
  if (!step.reads?.length) d.note('read-no-values', `Step ${step.id} reads no values, so its page to clip, ${d.pageOf(d.index).name}, has no fields yet`);
};
const draftNote = (step, d) => {
  if (typeof step.notes === 'string') d.value(step.notes);
  else d.field({ label: nameFrom(step.text, LABEL), type: 'longtext', manual: true });
  d.later('lines', () => d.line(d.pageBefore(), step.text));
};
const draftCheck = (step, d) => {
  const c = isObj(step.check) ? step.check : null;
  if (c) d.value(c.value);
  const how = c && ['below', 'above', 'equals'].find((k) => k in c);
  const rule = c && { field: c.value, [how]: c[how], blueprint: step.id };
  // A rule only on a form at the check's path or under it: a form on another branch isn't one the check is for.
  const filled = c && d.gathered(c.value) ? d.fillers(c.value) : [];
  const forms = filled.filter((j) => d.under(j));
  if (rule && forms.length && !ruleErrors(rule, d.fields).length) {
    d.later('rules', () => { for (const i of forms) d.rule(d.pageOf(i), rule); });
    return;
  }
  if (rule && forms.length) d.note('check-not-rule', `Step ${step.id} checks ${d.fields[c.value].label}, which the library’s field can’t have that rule for, so the caseworker confirms it`);
  else if (rule && filled.length) d.note('check-not-rule', `Step ${step.id} checks ${d.fields[c.value].label}, but no form that fills it is on the step’s branch, so the caseworker confirms it`);
  d.field({ label: nameFrom(step.text, LABEL), type: 'boolean', manual: true });
};
const draftDecide = (step, d) => {
  const label = nameFrom(step.text, LABEL);
  d.field({ label, type: 'choice', options: step.answers.map((a) => a.answer), manual: true });
  // Asked before the pages its answers lead to: never on a later page at its path.
  d.later('lines', () => d.line(d.pageBefore({ later: false }), `Answer “${label}”`));
};
const draftFill = (step, d) => {
  for (const id of step.fills || []) d.value(id);
  const page = d.newPage('output');
  // A value read on a page is required by the forms that fill it; one the caseworker types is not.
  page.required = [...new Set((step.fills || []).filter((id) => d.gathered(id)))];
  d.join(page);
};
const draftEmail = (step, d) => {
  const e = isObj(step.email) ? step.email : {};
  const text = (k) => (typeof e[k] === 'string' ? e[k] : '');
  // Recipients are the procedure's words; only a string that is an email address is kept, for the person to check.
  const address = (k) => (isAddress(text(k).trim()) && text(k).trim().length <= EMAIL_LIMITS[k] ? text(k).trim() : '');
  const page = d.newPage('email');
  page.email = { to: address('to'), cc: address('cc'), subject: cutTo(text('subject'), EMAIL_LIMITS.subject), body: cutTo(text('body'), EMAIL_LIMITS.body) };
  d.join(page);
  const kept = ['to', 'cc'].filter((k) => page.email[k]);
  if (kept.length) d.note('email-recipient', `Step ${step.id}’s email goes to ${kept.map((k) => page.email[k]).join(' and ')}, as the procedure says: check ${kept.length > 1 ? 'they are' : 'it is'} who it should go to`);
  const names = [...new Set([page.email.subject, page.email.body].flatMap((t) => templateVars(t)))];
  if (names.length) d.note('email-placeholder', `Step ${step.id}’s email has ${names.map((k) => `{${k}}`).join(', ')} from the procedure: check each is the case reference or one of the flow’s fields`);
};
// A line in the instructions of the page of the nearest step before it at its path, or after it, with no decision
// at its path between (its answers' pages come between); with neither, a page to visit of its own, so a branch's
// words show only on that branch.
const draftOther = (step, d) => d.later('others', () => d.join(d.samePath(-1) || d.samePath(1) || d.newPage('guide')));

/**
 * The kinds of step this version knows: the words the panel uses, the step's own keys with their checks, the
 * drafting rule, and the line that describes the kind to the assistant. Adding a kind is a new entry here
 * (*Adding kinds later*).
 */
export const KINDS = {
  visit: { label: 'Go to', keys: { system }, draft: draftVisit, prompt: 'visit: go somewhere, or click something by its name or description, on a system' },
  read: { label: 'Read', keys: { system, reads: valueList('reads', 'reads') }, draft: draftRead, prompt: 'read: take the values in `reads` from what is on screen, on a system' },
  note: { label: 'Write down', keys: { notes }, draft: draftNote, prompt: 'note: the caseworker writes something down or makes a judgement, the value in `notes`' },
  check: { label: 'Check', keys: { check }, draft: draftCheck, prompt: 'check: confirm something holds; `check` gives a value and a constant it must be below, above or equal to' },
  decide: { label: 'Decide', keys: { answers }, draft: draftDecide, prompt: 'decide: a question with two or more answers, and the steps for each answer' },
  fill: { label: 'Fill in', keys: { system, fills: valueList('fills', 'fills') }, draft: draftFill, prompt: 'fill: put the values in `fills` into a form, on a system' },
  email: { label: 'Email', keys: { email }, draft: draftEmail, prompt: 'email: send an email; `to` and `cc` are who the procedure says, in words' },
  other: { label: 'Other', keys: {}, draft: draftOther, prompt: 'other: a step the conversion did not place; the person decides what it becomes' },
};
// A step on a system: of a kind with a system, naming one.
const onSystem = (step) => Object.hasOwn(KINDS[kindOf(step)].keys, 'system') && isText(step.system);

const STEP_KEYS = ['id', 'kind', 'text'];
const TOP_KEYS = ['schema', 'id', 'name', 'version', 'summary', 'tags', 'source', 'systems', 'intro', 'values', 'steps'];

/** The kind a step is treated as: its own when this version knows it, otherwise `other`. */
export const kindOf = (step) => (Object.hasOwn(KINDS, step.kind) ? step.kind : 'other');

// ------------------------------------------------------------------ validation

// A blueprint must not have personal data in it (the conversion takes it out); these are what can be seen by a
// pattern, so check-blueprints, the library page and import say so whatever made the file. A National Insurance
// number as lib/privacy-detect.js finds one, and an email address that looks like a person's (first.last@),
// unless a word in it says it is a team's or a role's.
const NI_NUMBER = /\b[A-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/;
const PERSON_EMAIL = /\b([A-Za-z]+[._][A-Za-z]+)@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g;
const ROLE_WORD = /^(team|teams|office|admin|info|support|help|helpdesk|enquiries|contact|service|services|referrals|mailbox|no|noreply|reply|duty|unit|desk|income|housing|benefits|records|payments|finance|accounts|claims|complaints|fraud|repairs|rents|revenues|lettings|customer|customers|general|hr|it)$/i;
const personalIn = (texts) => {
  const all = texts.filter((t) => typeof t === 'string');
  const found = [];
  if (all.some((t) => NI_NUMBER.test(t))) found.push('a National Insurance number');
  if (all.some((t) => [...t.matchAll(PERSON_EMAIL)].some((m) => !m[1].split(/[._]/).some((w) => ROLE_WORD.test(w))))) found.push('an email address that looks like a person’s');
  return found;
};
const personalWarning = (at, found) => `${at} may have personal data in it, ${found.join(' and ')}: a blueprint must not have any, so replace it with a description or a team’s address`;

/**
 * Check a parsed blueprint. Returns { errors, warnings }, each a list of sentences; a blueprint with errors is
 * left out. Kinds this version doesn't know, and keys nothing uses, are warnings, so a newer conversion never
 * breaks an older Power Loader.
 */
export function validateBlueprint(doc) {
  const errors = [];
  const warnings = [];
  if (!isObj(doc)) return { errors: ['A blueprint must be a JSON object'], warnings };
  const unused = (obj, keys, at, who = 'this version') => {
    for (const k of Object.keys(obj)) if (!keys.includes(k)) warnings.push(`${at} has a key ${who} doesn't use, ${show(k)}: it is ignored`);
  };
  if (doc.schema !== SCHEMA) errors.push(`schema must be ${show(SCHEMA)}`);
  if (doc.id === undefined) errors.push('The blueprint has no id');
  else if (typeof doc.id !== 'string' || !ID.test(doc.id)) errors.push(`The blueprint's id ${typeof doc.id === 'string' ? `${show(doc.id)} isn't allowed` : `isn't allowed (it is ${typeName(doc.id)})`}: ${ID_RULE}`);
  if (!isText(doc.name)) errors.push('The blueprint has no name');
  else if (chars(doc.name) > LIMITS.name) errors.push(`The blueprint's name is over ${LIMITS.name} characters`);
  for (const k of ['version', 'summary', 'intro']) if (doc[k] !== undefined && typeof doc[k] !== 'string') errors.push(`The blueprint's ${k} must be text`);
  if (typeof doc.intro === 'string' && chars(doc.intro) > LIMITS.intro) errors.push(`The blueprint's intro is over ${LIMITS.intro} characters`);
  if (doc.tags !== undefined && !(Array.isArray(doc.tags) && doc.tags.every((t) => typeof t === 'string'))) errors.push("The blueprint's tags must be a list of text");
  if (doc.source !== undefined) {
    if (!isObj(doc.source) || ['url', 'updated'].some((k) => k in doc.source && typeof doc.source[k] !== 'string')) errors.push("The blueprint's source must be an object of text (url, updated)");
    else unused(doc.source, ['url', 'updated'], "The blueprint's source");
  }
  unused(doc, TOP_KEYS, 'The blueprint');

  const systems = new Set();
  if (doc.systems !== undefined) {
    if (!Array.isArray(doc.systems)) errors.push("The blueprint's systems must be a list");
    else {
      if (doc.systems.length > LIMITS.systems) errors.push(`The blueprint has ${doc.systems.length} systems: at most ${LIMITS.systems}`);
      doc.systems.forEach((s, i) => {
        if (!isObj(s)) { errors.push(`systems[${i}] isn't an object`); return; }
        let at = `systems[${i}]`;
        if (s.id === undefined) errors.push(`${at} has no id`);
        else if (typeof s.id !== 'string' || !ID.test(s.id)) errors.push(badId(at, s.id, ID_RULE));
        else {
          if (systems.has(s.id)) errors.push(`The system id ${s.id} is used more than once`);
          systems.add(s.id);
          at = `System ${s.id}`;
        }
        if (!isText(s.name)) errors.push(`${at} has no name`);
        else if (chars(s.name) > LIMITS.name) errors.push(`${at} has a name over ${LIMITS.name} characters`);
        if (s.hint !== undefined && typeof s.hint !== 'string') errors.push(`${at}: hint must be text`);
        unused(s, ['id', 'name', 'hint'], at);
      });
    }
  }

  const values = new Map();
  if (doc.values !== undefined) {
    if (!Array.isArray(doc.values)) errors.push("The blueprint's values must be a list");
    else {
      if (doc.values.length > LIMITS.values) errors.push(`The blueprint has ${doc.values.length} values: at most ${LIMITS.values}`);
      doc.values.forEach((v, i) => {
        if (!isObj(v)) { errors.push(`values[${i}] isn't an object`); return; }
        let at = `values[${i}]`;
        if (v.id === undefined) errors.push(`${at} has no id`);
        else if (typeof v.id !== 'string' || !VALUE_ID.test(v.id)) errors.push(badId(at, v.id, VALUE_ID_RULE));
        else {
          if (values.has(v.id)) errors.push(`The value id ${v.id} is used more than once`);
          else values.set(v.id, v);
          at = `Value ${v.id}`;
        }
        if (!isText(v.name)) errors.push(`${at} has no name`);
        else if (chars(v.name) > LIMITS.name) errors.push(`${at} has a name over ${LIMITS.name} characters`);
        if (v.type !== undefined && !TYPES.includes(v.type)) errors.push(typeof v.type === 'string' ? `${at} has the type ${show(v.type)}, which isn't one of ${TYPES.join(', ')}` : `${at} has a type that isn't one of ${TYPES.join(', ')} (it is ${typeName(v.type)})`);
        if (v.note !== undefined && typeof v.note !== 'string') errors.push(`${at}: note must be text`);
        unused(v, ['id', 'name', 'type', 'note'], at);
      });
    }
  }

  const used = new Set();
  const stepIds = new Set();
  let count = 0;
  const c = {
    errors, warnings, systems, values, unused,
    use(id, at, verb) {
      used.add(id);
      if (!values.has(id)) errors.push(`${at} ${verb} ${show(id)}, which isn't one of the blueprint's values`);
    },
    walk(list, path, jsonPath) {
      list.forEach((step, i) => {
        count++;
        const p = `${jsonPath}[${i}]`;
        if (!isObj(step)) { errors.push(`${p} isn't an object`); return; }
        let at = p;
        if (step.id === undefined) errors.push(`${p} has no id`);
        else if (typeof step.id !== 'string' || !ID.test(step.id)) errors.push(badId(p, step.id, ID_RULE));
        else {
          if (stepIds.has(step.id)) errors.push(`The step id ${step.id} is used more than once`);
          stepIds.add(step.id);
          at = `Step ${step.id}`;
        }
        if (!isText(step.kind)) errors.push(`${at} has no kind`);
        if (!isText(step.text)) errors.push(`${at} has no text`);
        else if (chars(step.text) > LIMITS.text) errors.push(`${at} has text over ${LIMITS.text} characters`);
        if (!isText(step.kind)) return;
        if (!Object.hasOwn(KINDS, step.kind)) {
          // Kept, and treated as other. Its keys may mean something to a newer version, so none is checked.
          warnings.push(`${at} is of a kind this version doesn't know, ${show(step.kind)}: it is treated as other`);
          return;
        }
        const own = KINDS[step.kind].keys;
        const allowed = [...STEP_KEYS, ...Object.keys(own)];
        if ('answers' in step && step.kind !== 'decide') {
          errors.push(`${at} has answers, but only a decide step has answers`);
          allowed.push('answers'); // reported once, as the error
        }
        unused(step, allowed, at, 'its kind');
        for (const [k, fn] of Object.entries(own)) if (k in step || k === 'answers') fn(step[k], at, c, step, path, p);
        const email = step.kind === 'email' && isObj(step.email) ? Object.values(step.email) : [];
        const found = personalIn([step.text, ...email, ...(step.kind === 'decide' && Array.isArray(step.answers) ? step.answers.map((a) => a?.answer) : [])]);
        if (found.length) warnings.push(personalWarning(at, found));
        if (step.kind === 'read' && !(step.reads?.length)) warnings.push(`${at} is a read step that reads no values`);
        if (step.kind === 'fill' && !(step.fills?.length)) warnings.push(`${at} is a fill step that fills no values`);
      });
    },
  };
  if (!Array.isArray(doc.steps) || !doc.steps.length) errors.push('The blueprint has no steps');
  else {
    c.walk(doc.steps, [], 'steps');
    if (count > LIMITS.steps) errors.push(`The blueprint has ${count} steps counting nested ones: at most ${LIMITS.steps}`);
  }
  for (const id of values.keys()) if (!used.has(id)) warnings.push(`Value ${id} isn't used by any step`);
  const about = personalIn([doc.name, doc.summary, doc.intro, ...(Array.isArray(doc.tags) ? doc.tags : []),
    ...[...values.values()].flatMap((v) => [v.name, v.note]), ...(Array.isArray(doc.systems) ? doc.systems.flatMap((x) => (isObj(x) ? [x.name, x.hint] : [])) : [])]);
  if (about.length) warnings.push(personalWarning('The blueprint’s name, summary, intro, tags, values or systems', about));
  return { errors, warnings };
}

/**
 * Read a blueprint file's text, as the library, import and tools/check-blueprints.mjs do: its size, then
 * JSON, then validateBlueprint(). Returns { doc, errors, warnings }; doc is null when it can't be parsed.
 */
export function readBlueprint(text) {
  // A UTF-16 unit is at least one byte of UTF-8, so a longer string is over without encoding it.
  if (text.length > LIMITS.bytes || new TextEncoder().encode(text).length > LIMITS.bytes) return { doc: null, errors: [`The file is over ${LIMITS.bytes} bytes`], warnings: [] };
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { doc: null, errors: [`The file isn't JSON: ${e.message}`], warnings: [] }; }
  return { doc, ...validateBlueprint(doc) };
}

// ------------------------------------------------------------------ reading order

/**
 * Every step of a valid blueprint in reading order (a decision, then its answers' steps in order, then the
 * step after it), each with its path: the decisions and answers it is under, outermost first, as
 * [{ step: 's6', answer: 'The fraud team' }]. A step of a kind this version doesn't know is treated as other,
 * so nothing under it is walked.
 */
export function flattenSteps(blueprint) {
  const out = [];
  const walk = (steps, path) => {
    for (const step of steps) {
      out.push({ step, path });
      if (kindOf(step) !== 'decide') continue;
      for (const a of step.answers) walk(a.steps || [], [...path, { step: step.id, answer: a.answer }]);
    }
  };
  walk(blueprint.steps, []);
  return out;
}

// ------------------------------------------------------------------ drafting by rule

const PAGE_NAME = 60; // a page's name, as renamePage() keeps it
const LABEL = 80; // a field's label
const TEXT = 5000; // a step's instructions, and a flow's guidance
// Text cut to at most n UTF-16 units (the flow's own limits count them), never splitting a character.
const cutTo = (s, n) => {
  if (s.length <= n) return s;
  let out = '';
  for (const ch of s) { if (out.length + ch.length > n) break; out += ch; }
  return out;
};
// A name or label from a step's text: one line, cut to n, ending … when it was longer.
const nameFrom = (s, n) => { const one = s.trim().replace(/\s+/g, ' '); return one.length <= n ? one : `${cutTo(one, n - 1).trimEnd()}…`; };
const pathKey = (path) => JSON.stringify(path.map((p) => [p.step, p.answer]));
// Is inner the same path as outer, or under it?
const within = (outer, inner) => outer.length <= inner.length && outer.every((p, i) => p.step === inner[i].step && p.answer === inner[i].answer);

/**
 * A draft flow from a valid blueprint, by rule (*Drafting by rule*), with no AI: pages, fields, conditions, rules
 * and instructions, none of it tested. Pure: the same input always gives the same draft. fields: the connected
 * library's fields; systems: the addresses this computer has for the blueprint's systems (`blueprintSystems`);
 * from: where the blueprint came from, 'library' or 'file'; id and at: the new flow's id and when it is made.
 * Every step ends up in exactly one place, recorded there as its `blueprint` key: a page (`page.blueprint`, its
 * own page or a line in another's instructions), a field (`field.blueprint`: the value, or the step for a
 * decision or a yes/no check) or rules (`rule.blueprint`). Returns { flow, notes }: notes are what the panel
 * says about the draft, each { code, text, step? }.
 */
export function draftFromBlueprint(blueprint, { fields: library = {}, systems = {}, from = 'library', id = `f-${blueprint.id}`, at = '' } = {}) {
  const flat = flattenSteps(blueprint);
  const keys = flat.map(({ path }) => pathKey(path));
  const values = new Map((blueprint.values || []).map((v) => [v.id, v]));
  // How each value is used anywhere in the blueprint, by the keys its steps' kinds use, and which fill steps fill it.
  const uses = new Map();
  const fillers = new Map();
  const use = (vid, how) => { if (!uses.has(vid)) uses.set(vid, new Set()); uses.get(vid).add(how); };
  flat.forEach(({ step }, i) => {
    const own = KINDS[kindOf(step)].keys;
    for (const k of ['reads', 'fills']) if (Object.hasOwn(own, k) && Array.isArray(step[k])) for (const vid of step[k]) use(vid, k);
    if (Object.hasOwn(own, 'fills') && Array.isArray(step.fills)) for (const vid of new Set(step.fills)) fillers.set(vid, [...(fillers.get(vid) || []), i]);
    if (Object.hasOwn(own, 'notes') && typeof step.notes === 'string') use(step.notes, 'notes');
    if (Object.hasOwn(own, 'check') && isObj(step.check) && typeof step.check.value === 'string') use(step.check.value, 'checks');
  });
  const notes = [];
  const intro = typeof blueprint.intro === 'string' ? blueprint.intro : '';
  if (intro.length > TEXT) notes.push({ code: 'intro-cut', text: `The blueprint’s intro is over ${TEXT} characters, so the flow’s guidance has only its first ${TEXT}` });
  const flow = {
    schema: FLOW_SCHEMA, id, name: nameFrom(blueprint.name, 80), guidance: cutTo(intro, TEXT), created: at, updated: at, fields: {}, pages: [], journey: [], timelines: [],
    blueprint: { id: blueprint.id, version: blueprint.version || '', name: blueprint.name, from, doc: structuredClone(blueprint), notNeeded: [] },
  };

  // Fields. A value's key is its id; a step's own field (a decision, a yes/no) gets a key no value or library field has.
  const taken = Object.fromEntries([...Object.keys(library), ...values.keys()].map((k) => [k, true]));
  const value = (vid) => {
    if (Object.hasOwn(flow.fields, vid)) return;
    const v = values.get(vid);
    const how = uses.get(vid);
    // Typed by the caseworker: written down or checked, and never read on a page.
    const typed = !how.has('reads') && (how.has('notes') || how.has('checks'));
    const type = v.type || guessType(v.name);
    let def = { label: nameFrom(v.name, LABEL), type, ...(typed ? { manual: true } : {}) };
    if (Object.hasOwn(library, vid) && isObj(library[vid])) {
      if (typeOf(library[vid]) !== type) notes.push({ code: 'clash', value: vid, text: `${v.name} (${vid}) is ${type} in the blueprint but ${typeOf(library[vid])} in the library’s fields: the library’s field is used` });
      def = { ...libraryDef(library[vid]), ...(typed ? { manual: true } : {}) };
    }
    flow.fields[vid] = cleanDef({ ...def, blueprint: vid, drafted: true });
  };
  const field = (def, stepId) => {
    const key = fieldKey(def.label, taken);
    taken[key] = true;
    flow.fields[key] = cleanDef({ ...def, blueprint: stepId, drafted: true });
    return key;
  };

  // Pages, each with the index and path of the step that made it.
  const entries = [];
  const placed = new Map(); // step index → the page it is on
  const held = new Map(); // step index → the page with its line, for a step whose place is a field
  const lines = new Map(); // page → [{ index, text }]
  const ids = new Set();
  const pageId = (base) => { let pid = base; for (let n = 2; ids.has(pid); n++) pid = `${base}-${n}`; ids.add(pid); return pid; };
  const page = (role, name, base, index, path, system) => {
    const url = ['guide', 'input', 'output'].includes(role) && system && Object.hasOwn(systems, system) && typeof systems[system] === 'string' ? systems[system] : '';
    const p = {
      id: pageId(base), role, name, url, required: [], draft: null, ...(role === 'guide' ? { match: '' } : {}),
      ...(role === 'email' ? { email: { to: '', cc: '', subject: '', body: '' } } : {}), step: { text: '', links: [] }, blueprint: [], drafted: true,
    };
    entries.push({ page: p, index, path });
    return p;
  };
  const addLine = (p, index, text) => { if (!lines.has(p)) lines.set(p, []); lines.get(p).push({ index, text }); };
  const visits = new Map(); // step index → its placement, waiting for the visits phase
  const pending = { rules: [], others: [], lines: [] };
  const pageOf = (j) => {
    if (!placed.has(j) && visits.has(j)) { const fn = visits.get(j); visits.delete(j); fn(); }
    return placed.get(j) || null;
  };
  let start = null;
  // The flow's first page, when it is always needed; otherwise a page to visit put first, "Start": the first step
  // can't depend on the case. Questions asked before any page are answered there.
  const firstPage = () => {
    const first = [...entries].sort((a, b) => a.index - b.index)[0];
    if (first && !first.path.length) return first.page;
    if (!start) {
      start = page('guide', 'Start', 'p-start', -1, []);
      notes.push({ code: 'start', text: 'The first page drafted is needed only for some answers, so the draft starts with a page to visit, “Start”: the first step can’t depend on the case' });
    }
    return start;
  };
  const ctx = (i) => {
    const { step } = flat[i];
    const sibling = (j) => (j >= 0 && j < flat.length && keys[j] === keys[i] ? { step: flat[j].step, index: j } : null);
    return {
      index: i, first: i === 0, fields: flow.fields,
      value, field: (def) => field(def, step.id),
      gathered: (vid) => !!uses.get(vid)?.has('reads'),
      fillers: (vid) => fillers.get(vid) || [],
      later: (phase, fn) => (phase === 'visits' ? visits.set(i, fn) : pending[phase].push(fn)),
      note: (code, text) => notes.push({ code, step: step.id, text }),
      newPage: (role) => page(role, nameFrom(step.text, PAGE_NAME), `p-${step.id}`, i, flat[i].path, onSystem(step) ? step.system : null),
      join: (p) => { placed.set(i, p); p.blueprint.push(step.id); addLine(p, i, step.text); },
      line: (p, text) => addLine(p, i, text),
      rule: (p, rule) => { p.form = p.form || { rules: [] }; p.form.rules.push(structuredClone(rule)); },
      pageOf,
      prevSibling: () => sibling(i - 1),
      nextSibling: () => sibling(i + 1),
      // The page of the nearest step before (dir -1) or after (1) at this path that is on a page.
      // It stops at a decision at this path: a page never has steps on both sides of one.
      samePath: (dir) => {
        for (let j = i + dir; j >= 0 && j < flat.length; j += dir) {
          if (keys[j] !== keys[i]) continue;
          if (placed.has(j)) return placed.get(j);
          if (kindOf(flat[j].step) === 'decide') return null;
        }
        return null;
      },
      // Is step j's path this step's path or under it?
      under: (j) => within(flat[i].path, flat[j].path),
      // A page at this step's path for a line of its own, so it shows only when the step applies: the page of the
      // nearest step before it there; else (later: true) the first page there; else, at the top, the first page,
      // and on a branch a page to visit of its own.
      pageBefore: ({ later = true } = {}) => {
        for (let j = i - 1; j >= 0; j--) if (keys[j] === keys[i] && (placed.has(j) || held.has(j))) return placed.get(j) || held.get(j);
        const there = later ? entries.filter((e) => pathKey(e.path) === keys[i]).sort((a, b) => a.index - b.index)[0] : null;
        const p = there ? there.page : flat[i].path.length ? page('guide', nameFrom(step.text, PAGE_NAME), `p-${step.id}`, i, flat[i].path, null) : firstPage();
        held.set(i, p);
        return p;
      },
    };
  };

  flat.forEach(({ step }, i) => KINDS[kindOf(step)].draft(step, ctx(i)));
  for (const fn of pending.rules) fn();
  for (const i of [...visits.keys()]) pageOf(i);
  for (const fn of pending.others) fn();
  // A flow needs a form to fill and a page to clip.
  if (!entries.some((e) => e.page.role === 'input')) {
    page('input', 'Page to clip', 'p-clip', Infinity, []);
    notes.push({ code: 'no-read', text: 'The blueprint has no step that reads values from a page, so the draft has an empty page to clip, “Page to clip”: a flow needs one' });
  }
  if (!entries.some((e) => e.page.role === 'output')) {
    page('output', 'Form to fill', 'p-form', Infinity, []);
    notes.push({ code: 'no-fill', text: 'The blueprint has no step that fills in a form, so the draft has an empty form to fill, “Form to fill”: a flow needs one' });
  }
  for (const fn of pending.lines) fn();
  firstPage();

  // Instructions in reading order, and a condition for each decision the page's steps are under.
  const decisionKey = (sid) => stepFieldFor(flow, blueprint, sid);
  entries.sort((a, b) => a.index - b.index);
  const order = new Map(flat.map(({ step }, i) => [step.id, i]));
  for (const { page: p, path } of entries) {
    let text = (lines.get(p) || []).sort((a, b) => a.index - b.index).map((l) => l.text).join('\n');
    if (text.length > TEXT) {
      text = cutTo(text, TEXT);
      notes.push({ code: 'text-cut', text: `The instructions for ${p.name} are over ${TEXT} characters, so they are cut short` });
    }
    p.step.text = text;
    p.blueprint.sort((a, b) => order.get(a) - order.get(b));
    const when = path.map((x) => ({ field: decisionKey(x.step), is: 'equals', value: x.answer }));
    if (when.length) p.step.when = when.length === 1 ? when[0] : when;
  }
  flow.pages = entries.map((e) => e.page);
  flow.journey = flow.pages.map((p) => p.id);
  return { flow, notes };
}

// The kinds whose step is a page of a role of its own; any other step on a page is a line in its instructions.
const PAGE_ROLE = { visit: 'guide', read: 'input', fill: 'output', email: 'email' };
// The field drafted for a value, if the flow still has it: keyed by the value's id, with that id as its blueprint.
const fieldFor = (flow, vid) => (Object.hasOwn(flow.fields, vid) && flow.fields[vid].blueprint === vid ? vid : null);
// The field drafted for a step (a decision, a yes/no), if the flow still has it. A step and a value may share an
// id; a step's own field never has a value's id as its key, so the value's field is not the step's.
const stepFieldFor = (flow, blueprint, sid) => Object.keys(flow.fields).find((k) => flow.fields[k].blueprint === sid && !(k === sid && (blueprint.values || []).some((v) => v.id === sid))) || null;

/**
 * Where each step of the blueprint is in the flow, and each value's field: worked out from the flow's
 * `blueprint` keys and `flow.blueprint.notNeeded`, never stored, so removing a page or field puts its steps back.
 * { steps: [{ id, kind, path, place }], values: [{ id, name, key, bound }], missing }: place is
 * { type: 'page' | 'instructions', pageId } | { type: 'field', key } | { type: 'rule', key, pageIds } |
 * { type: 'notNeeded' } | null (not in the flow yet); missing counts the nulls.
 */
export function coverage(flow, blueprint) {
  const notNeeded = flow.blueprint?.notNeeded || [];
  const steps = flattenSteps(blueprint).map(({ step, path }) => {
    const kind = kindOf(step);
    const page = flow.pages.find((p) => Array.isArray(p.blueprint) && p.blueprint.includes(step.id));
    const key = kind === 'note' && typeof step.notes === 'string' ? fieldFor(flow, step.notes) : stepFieldFor(flow, blueprint, step.id);
    const rules = flow.pages.filter((p) => (p.form?.rules || []).some((r) => r?.blueprint === step.id));
    let place = null;
    if (page) place = { type: PAGE_ROLE[kind] === page.role ? 'page' : 'instructions', pageId: page.id };
    else if (key) place = { type: 'field', key };
    else if (rules.length) place = { type: 'rule', key: rules[0].form.rules.find((r) => r?.blueprint === step.id).field, pageIds: rules.map((p) => p.id) };
    else if (notNeeded.includes(step.id)) place = { type: 'notNeeded' };
    return { id: step.id, kind: step.kind, path, place };
  });
  const values = (blueprint.values || []).map((v) => {
    const key = fieldFor(flow, v.id);
    return { id: v.id, name: v.name, key, bound: !!(key && flow.fields[key].bound) };
  });
  return { steps, values, missing: steps.filter((s) => !s.place).length };
}

// The most *Blueprint steps for this page* has, as the ✦ request's part keeps it (lib/ai/tasks.js).
export const GUIDANCE_CHARS = 20000;

/**
 * *Blueprint steps for this page*, for the ✦ requests that make its template (profile, flowForm): the names,
 * keys and types of the values its steps read or fill that the flow has a field for, then the text of the steps
 * it came from. Within GUIDANCE_CHARS: the longest steps' text is cut, never the values. '' for a page with no
 * blueprint steps.
 */
export function blueprintGuidance(flow, page) {
  const doc = flow.blueprint?.doc;
  const ids = Array.isArray(page?.blueprint) ? page.blueprint : [];
  if (!isObj(doc) || !ids.length) return '';
  const steps = flattenSteps(doc).map((x) => x.step).filter((s) => ids.includes(s.id));
  if (!steps.length) return '';
  const names = new Map((doc.values || []).map((v) => [v.id, v.name]));
  const used = [...new Set(steps.flatMap((s) => [...(kindOf(s) === 'read' ? s.reads || [] : []), ...(kindOf(s) === 'fill' ? s.fills || [] : [])]))];
  const rows = used.map((vid) => [vid, fieldFor(flow, vid)]).filter(([, key]) => key).map(([vid, key]) => `- ${names.get(vid)}: key ${key}, ${typeOf(flow.fields[key])}`);
  const head = [...(rows.length ? ['Values, with the key to give each:', ...rows] : []), 'Steps:'];
  const items = steps.map((s, n) => [`${n + 1}. `, s.text]);
  // What's left for the steps' text, shared so a short step keeps all of its text and the longest are cut alike.
  let room = GUIDANCE_CHARS - head.join('\n').length - items.reduce((n, [num]) => n + 1 + num.length, 0);
  let cap = Infinity;
  const lengths = items.map(([, t]) => t.length).sort((a, b) => a - b);
  if (lengths.reduce((a, b) => a + b, 0) > room) {
    cap = null;
    lengths.forEach((len, n) => {
      if (cap !== null) return;
      const share = Math.floor(room / (lengths.length - n));
      if (len > share) cap = share; else room -= len;
    });
  }
  const cut = (t) => (t.length <= cap ? t : cap > 1 ? `${cutTo(t, cap - 1)}…` : '…');
  return cutTo([...head, ...items.map(([num, t]) => num + cut(t))].join('\n'), GUIDANCE_CHARS);
}

// ------------------------------------------------------------------ search

const fold = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** The text a search looks in: name, summary, tags, value names, and every step's text and answers. */
export function searchText(blueprint) {
  const parts = [blueprint.name, blueprint.summary, ...(blueprint.tags || []), ...(blueprint.values || []).map((v) => v.name)];
  for (const { step } of flattenSteps(blueprint)) {
    parts.push(step.text);
    if (kindOf(step) === 'decide') parts.push(...step.answers.map((a) => a.answer));
  }
  return fold(parts.filter((p) => typeof p === 'string').join('\n'));
}

/** Whether a valid blueprint matches a search: every word of the query, ignoring case and accents. No AI. */
export function blueprintMatches(blueprint, query) {
  const text = searchText(blueprint);
  return fold(query).split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

// ------------------------------------------------------------------ on this computer

// How many blueprints may be imported on this computer: the library is the place for more.
export const MAX_IMPORTED = 200;
// A file's name as a message shows it.
const fileName = (name) => [...String(name ?? '')].slice(0, 80).join('') || 'The file';
const named = (doc) => `${doc.name}${doc.version ? ` version ${doc.version}` : ''}`;

/**
 * Blueprint files opened on this computer (Build → Blueprints → Import a blueprint…), added to the imported
 * list, storage's `blueprints: [{ id, doc, file, importedAt }]`. files: [{ name, text }]. Each is read with
 * readBlueprint(); one with errors says why and isn't kept. One id is kept once: a file whose id is already
 * there replaces it, in its place, and says so. At most MAX_IMPORTED are kept. Pure: returns the new list and, for each file in order,
 * { file, ok, text, id?, warnings? }.
 */
export function addImported(list, files, at) {
  const next = [...list];
  const results = [];
  for (const { name, text } of files) {
    const file = fileName(name);
    const read = typeof text === 'string' ? readBlueprint(text) : { errors: ["The file isn't text"] };
    if (read.errors.length) {
      results.push({ file, ok: false, text: `${file} isn't kept: ${read.errors[0]}${read.errors.length > 1 ? ` (and ${read.errors.length - 1} more)` : ''}` });
      continue;
    }
    const { doc, warnings } = read;
    const i = next.findIndex((b) => b.id === doc.id);
    if (i < 0 && next.length >= MAX_IMPORTED) {
      results.push({ file, ok: false, text: `${file} isn't kept: this computer already has ${MAX_IMPORTED} imported blueprints, the most it keeps. Remove one first, or ask for it to be put in the library.` });
      continue;
    }
    const said = i < 0 ? `Imported ${named(doc)}` : `Replaced ${named(next[i].doc)} with ${doc.version ? `version ${doc.version}` : `the copy in ${file}`}`;
    const entry = { id: doc.id, doc, file, importedAt: at };
    if (i < 0) next.push(entry); else next[i] = entry;
    results.push({ file, ok: true, id: doc.id, text: said, warnings });
  }
  return { list: next, results };
}

/** The imported list without this blueprint. Throws when it isn't there. */
export function removeImported(list, id) {
  if (!list.some((b) => b.id === id)) throw new Error('That blueprint is no longer on this computer');
  return list.filter((b) => b.id !== id);
}

/**
 * The address of a blueprint's system on this computer, storage's `blueprintSystems: { [systemId]: address }`,
 * set by the person (Use the current page, or an address). Only the address's site and path are kept (as a
 * flow's form address is), never its query or fragment, which may hold a case's values. An empty address
 * forgets it. Pure: returns the new map. Throws on a system id a blueprint can't have, or an address that isn't
 * http or https or has a user name or password in it.
 */
export function setSystemAddress(map, systemId, address) {
  if (typeof systemId !== 'string' || !ID.test(systemId)) throw new Error(`A system's id is ${ID_RULE}`);
  const rest = Object.fromEntries(Object.entries(map).filter(([k]) => k !== systemId));
  if (address === null || address === undefined || address === '') return rest;
  let url;
  try { url = new URL(address); } catch { throw new Error("That isn't a web address"); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error("A system's address starts with http:// or https://");
  if (url.username || url.password) throw new Error("A system's address must not contain a user name or password");
  const bare = `${url.origin}${url.pathname}`;
  if (bare.length > 2000) throw new Error('That address is too long');
  return { ...rest, [systemId]: bare };
}

/** The address kept for a system, or null. */
export const systemAddress = (map, systemId) => (Object.hasOwn(map || {}, systemId) ? map[systemId] : null);
