// Procedures: a written procedure in a form Power Loader can read (docs/plans/procedures.md). A procedure is
// text only: steps in plain language, each of a kind, and the values the procedure talks about. It never
// starts a case and adds no hosts or site rules. Pure functions, no browser APIs.

import { TYPES, ruleErrors, typeOf } from './fields.js';
import { BACK_NAME, EMAIL_PARTS as EMAIL_LIMITS, FLOW_SCHEMA, ROLES, cleanDef, fieldKey, guessType, journeyOf, libraryDef } from './flows.js';
import { MAX_SOURCES, conditionsOf, isAddress, templateVars } from './journey.js';

export const SCHEMA = 'powerloader-procedure/1';

// Lengths are in characters (code points), as JSON Schema counts them; bytes is the file's size in UTF-8.
export const LIMITS = {
  url: 2000, steps: 1000, depth: 10, answers: [2, 40], text: 5000, name: 120, values: 500, uses: 100, intro: 20000, systems: 50, bytes: 500_000,
};

const ID = /^[A-Za-z0-9_-]{1,40}$/; // the procedure's, its steps' and its systems'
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
// A step's own address in its source (optional): an http or https address with a host, and no spaces.
const WEB = /^https?:\/\/[^\s/?#]+[^\s]*$/i;
/** Is it an address a step's `url` may have? */
export const isStepUrl = (v) => typeof v === 'string' && chars(v) <= LIMITS.url && WEB.test(v);

// ------------------------------------------------------------------ the kinds

// Checks for a step's own keys. Each gets the key's value, the step's place (`at`) and the walk's context.
const system = (v, at, c) => {
  if (!c.systems.has(v)) c.errors.push(typeof v === 'string' ? `${at} names the system ${show(v)}, which isn't one of the procedure's systems` : `${at} names a system that isn't one of the procedure's systems (it is ${typeName(v)})`);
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
    c.unused(a, ['answer', 'steps', 'back'], where);
    if (!isText(a.answer)) c.errors.push(`${where} has no text`);
    else {
      if (chars(a.answer) > LIMITS.name) c.errors.push(`${where} is over ${LIMITS.name} characters`);
      if (seen.has(squash(a.answer))) c.errors.push(`${at} has the answer ${show(a.answer.trim())} twice`);
      seen.add(squash(a.answer));
    }
    // Going back (docs/plans/procedure-loops.md): checked once every step's place is known.
    if ('back' in a) {
      if (typeof a.back !== 'string' || !ID.test(a.back)) c.errors.push(`${where} goes back to a step that isn't allowed${typeof a.back === 'string' ? `, ${show(a.back)}` : ` (it is ${typeName(a.back)})`}: a step's id`);
      else c.backs.push({ where, target: a.back, decision: step.id, path });
    }
    if (a.steps === undefined || (Array.isArray(a.steps) && !a.steps.length)) { if (!('back' in a)) empty++; return; }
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
// draftFromProcedure()) and puts the step in exactly one place: a page (d.join), a field (d.value, d.field) or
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
  // Gone back to (docs/plans/procedure-loops.md): a page of its own, carrying the step, so it shows each round, no
  // form is filled again, and the Go back is tied to it. Its field still places it (a flow drafted before had the
  // page with no steps).
  if (d.goneBackTo) d.join(d.newPage('guide'));
  else d.later('lines', () => d.line(d.pageBefore(), step.text));
};
// The rule a check is drafted as: its value's field, below, above or equal to its constant. null for a check with none.
const checkRule = (step) => {
  const c = isObj(step.check) ? step.check : null;
  const how = c && ['below', 'above', 'equals'].find((k) => k in c);
  return how && typeof c.value === 'string' ? { field: c.value, [how]: c[how], procedure: step.id } : null;
};
const draftCheck = (step, d) => {
  const c = isObj(step.check) ? step.check : null;
  if (c) d.value(c.value);
  const rule = checkRule(step);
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
// An email step's parts as a page keeps them. Recipients are the procedure's words; only a string that is an email
// address, or one of the procedure's values that holds one ({email}), is kept, for the person to check.
const emailOf = (step, values = new Set()) => {
  const e = isObj(step.email) ? step.email : {};
  const text = (k) => (typeof e[k] === 'string' ? e[k] : '');
  const named = (t) => /^\{[A-Za-z]\w*\}$/.test(t) && values.has(t.slice(1, -1));
  const address = (k) => ((isAddress(text(k).trim()) || named(text(k).trim())) && text(k).trim().length <= EMAIL_LIMITS[k] ? text(k).trim() : '');
  return { to: address('to'), cc: address('cc'), subject: cutTo(text('subject'), EMAIL_LIMITS.subject), body: cutTo(text('body'), EMAIL_LIMITS.body) };
};
// What the person must check about an email drafted from a step: the recipients kept, and {names} copied.
const emailNotes = (step, email) => {
  const out = [];
  const kept = ['to', 'cc'].filter((k) => email[k]);
  if (kept.length) out.push({ code: 'email-recipient', step: step.id, text: `Step ${step.id}’s email goes to ${kept.map((k) => email[k]).join(' and ')}, as the procedure says: check ${kept.length > 1 ? 'they are' : 'it is'} who it should go to` });
  // Who the procedure names in words ("the client, at the address on the case"), or as more than one address: left
  // out, so said, or the email would open with no one to send it to and nobody told why.
  const said = isObj(step.email) ? step.email : {};
  const words = ['to', 'cc'].filter((k) => !email[k] && typeof said[k] === 'string' && said[k].trim()).map((k) => `“${cutTo(said[k].trim(), 80)}”`);
  if (words.length) out.push({ code: 'email-who', step: step.id, text: `Step ${step.id}’s email goes to ${words.join(' and ')}, as the procedure says, ${words.length > 1 ? 'neither of them one email address, so they are' : 'which isn’t one email address, so it is'} left out: put in the address, or the field that holds it (such as {email})` });
  const names = [...new Set([email.subject, email.body].flatMap((t) => templateVars(t)))];
  if (names.length) out.push({ code: 'email-placeholder', step: step.id, text: `Step ${step.id}’s email has ${names.map((k) => `{${k}}`).join(', ')} from the procedure: check each is the case reference or one of the flow’s fields` });
  // A blank the procedure leaves for the caseworker ("[first name]"): sent as it is unless it becomes a {name}.
  const blanks = [...new Set([email.subject, email.body].flatMap((t) => [...String(t).matchAll(/\[([^[\]\n]{1,40})\]/g)].map((m) => m[0])))];
  if (blanks.length) out.push({ code: 'email-blank', step: step.id, text: `Step ${step.id}’s email has blanks to fill, ${blanks.slice(0, 6).join(', ')}${blanks.length > 6 ? '…' : ''}: change each to the case reference ({ref}) or one of the flow’s fields ({firstName}), or they are sent as they are` });
  return out;
};
const draftEmail = (step, d) => {
  const page = d.newPage('email');
  page.email = emailOf(step, d.valueIds);
  d.join(page);
  for (const n of emailNotes(step, page.email)) d.note(n.code, n.text);
};
// A line in the instructions of the page of the nearest step before it at its path, or after it, with no decision
// at its path between (its answers' pages come between); with neither, a page to visit of its own, so a branch's
// words show only on that branch. A step an answer goes back to ("Wait 14 days", then check again) is a line on the
// page after it first: going back to the page before would do that page's steps again (send a form again).
// Gone back to (a wait, "check again after 14 days"): a page of its own, as a note gone back to is.
const draftOther = (step, d) => (d.goneBackTo ? d.join(d.newPage('guide')) : d.later('others', () => d.join(d.samePath(-1) || d.samePath(1) || d.newPage('guide'))));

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
  decide: { label: 'Decide', keys: { answers }, draft: draftDecide, prompt: 'decide: a question with two or more answers, and the steps for each answer; an answer may end by going back (`back`) to an earlier step at its level or above, not a decision, to do the steps from there again' },
  fill: { label: 'Fill in', keys: { system, fills: valueList('fills', 'fills') }, draft: draftFill, prompt: 'fill: put the values in `fills` into a form, on a system' },
  email: { label: 'Email', keys: { email }, draft: draftEmail, prompt: 'email: send an email; `to` and `cc` are who the procedure says, in words' },
  other: { label: 'Other', keys: {}, draft: draftOther, prompt: 'other: a step the conversion did not place; the person decides what it becomes' },
};
// A step on a system: of a kind with a system, naming one.
const onSystem = (step) => Object.hasOwn(KINDS[kindOf(step)].keys, 'system') && isText(step.system);

const STEP_KEYS = ['id', 'kind', 'text', 'url'];
const TOP_KEYS = ['schema', 'id', 'name', 'version', 'summary', 'tags', 'source', 'group', 'systems', 'intro', 'values', 'steps'];

/** The kind a step is treated as: its own when this version knows it, otherwise `other`. */
export const kindOf = (step) => (Object.hasOwn(KINDS, step.kind) ? step.kind : 'other');

// ------------------------------------------------------------------ validation

// A procedure must not have personal data in it (the conversion takes it out); these are what can be seen by a
// pattern, so check-procedures, the library page and import say so whatever made the file. A National Insurance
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
const personalWarning = (at, found) => `${at} may have personal data in it, ${found.join(' and ')}: a procedure must not have any, so replace it with a description or a team’s address`;

// An answer may go back to a step before its decision, at the decision's own level or one it is nested in, and
// not to a decision: in a flow a decision is asked where its answer is first needed (procedure-loops.md).
function backError({ where, target, decision, path }, places) {
  const to = places.get(target);
  const from = places.get(decision);
  if (!to) return `${where} goes back to ${show(target)}, which isn't one of the procedure's steps`;
  if (!from || to.index >= from.index) return `${where} goes back to step ${target}, which isn't before the decision: an answer can only go back to an earlier step`;
  if (!within(to.path, path)) return `${where} goes back to step ${target}, which is on another answer's branch: an answer can only go back to a step at its decision's level or one it is under`;
  if (to.kind === 'decide') return `${where} goes back to step ${target}, a decision: go back to the step before it, and the decision is asked again`;
  return '';
}

/**
 * Check a parsed procedure. Returns { errors, warnings }, each a list of sentences; a procedure with errors is
 * left out. Kinds this version doesn't know, and keys nothing uses, are warnings, so a newer conversion never
 * breaks an older Power Loader.
 */
export function validateProcedure(doc) {
  const errors = [];
  const warnings = [];
  if (!isObj(doc)) return { errors: ['A procedure must be a JSON object'], warnings };
  const unused = (obj, keys, at, who = 'this version') => {
    for (const k of Object.keys(obj)) if (!keys.includes(k)) warnings.push(`${at} has a key ${who} doesn't use, ${show(k)}: it is ignored`);
  };
  if (doc.schema !== SCHEMA) errors.push(`schema must be ${show(SCHEMA)}`);
  if (doc.id === undefined) errors.push('The procedure has no id');
  else if (typeof doc.id !== 'string' || !ID.test(doc.id)) errors.push(`The procedure's id ${typeof doc.id === 'string' ? `${show(doc.id)} isn't allowed` : `isn't allowed (it is ${typeName(doc.id)})`}: ${ID_RULE}`);
  if (!isText(doc.name)) errors.push('The procedure has no name');
  else if (chars(doc.name) > LIMITS.name) errors.push(`The procedure's name is over ${LIMITS.name} characters`);
  for (const k of ['version', 'summary', 'intro']) if (doc[k] !== undefined && typeof doc[k] !== 'string') errors.push(`The procedure's ${k} must be text`);
  if (typeof doc.intro === 'string' && chars(doc.intro) > LIMITS.intro) errors.push(`The procedure's intro is over ${LIMITS.intro} characters`);
  if (doc.tags !== undefined && !(Array.isArray(doc.tags) && doc.tags.every((t) => typeof t === 'string'))) errors.push("The procedure's tags must be a list of text");
  if (doc.source !== undefined) {
    if (!isObj(doc.source) || ['url', 'updated'].some((k) => k in doc.source && typeof doc.source[k] !== 'string')) errors.push("The procedure's source must be an object of text (url, updated)");
    else unused(doc.source, ['url', 'updated'], "The procedure's source");
  }
  // The id of the group it is listed in (optional): library.json's groups names it.
  if (doc.group !== undefined && (typeof doc.group !== 'string' || !ID.test(doc.group))) {
    errors.push(`The procedure's group ${typeof doc.group === 'string' ? `${show(doc.group)} isn't allowed` : `isn't allowed (it is ${typeName(doc.group)})`}: a group's id, ${ID_RULE}`);
  }
  unused(doc, TOP_KEYS, 'The procedure');

  const systems = new Set();
  if (doc.systems !== undefined) {
    if (!Array.isArray(doc.systems)) errors.push("The procedure's systems must be a list");
    else {
      if (doc.systems.length > LIMITS.systems) errors.push(`The procedure has ${doc.systems.length} systems: at most ${LIMITS.systems}`);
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
    if (!Array.isArray(doc.values)) errors.push("The procedure's values must be a list");
    else {
      if (doc.values.length > LIMITS.values) errors.push(`The procedure has ${doc.values.length} values: at most ${LIMITS.values}`);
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
  // Each step's place, in reading order: its index and path, for checking where an answer goes back to.
  const places = new Map();
  let count = 0;
  const c = {
    errors, warnings, systems, values, unused, backs: [],
    use(id, at, verb) {
      used.add(id);
      if (!values.has(id)) errors.push(`${at} ${verb} ${show(id)}, which isn't one of the procedure's values`);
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
          else places.set(step.id, { index: places.size, path, kind: step.kind });
          stepIds.add(step.id);
          at = `Step ${step.id}`;
        }
        if (!isText(step.kind)) errors.push(`${at} has no kind`);
        if (!isText(step.text)) errors.push(`${at} has no text`);
        else if (chars(step.text) > LIMITS.text) errors.push(`${at} has text over ${LIMITS.text} characters`);
        if (step.url !== undefined && !isStepUrl(step.url)) errors.push(typeof step.url === 'string' ? `${at}'s url ${show(step.url)} isn't a web address: it must start http:// or https://, have no spaces and be at most ${LIMITS.url} characters` : `${at}'s url must be a web address (it is ${typeName(step.url)})`);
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
  if (!Array.isArray(doc.steps) || !doc.steps.length) errors.push('The procedure has no steps');
  else {
    c.walk(doc.steps, [], 'steps');
    if (count > LIMITS.steps) errors.push(`The procedure has ${count} steps counting nested ones: at most ${LIMITS.steps}`);
    for (const b of c.backs) { const e = backError(b, places); if (e) errors.push(e); }
  }
  for (const id of values.keys()) if (!used.has(id)) warnings.push(`Value ${id} isn't used by any step`);
  const about = personalIn([doc.name, doc.summary, doc.intro, ...(Array.isArray(doc.tags) ? doc.tags : []),
    ...[...values.values()].flatMap((v) => [v.name, v.note]), ...(Array.isArray(doc.systems) ? doc.systems.flatMap((x) => (isObj(x) ? [x.name, x.hint] : [])) : [])]);
  if (about.length) warnings.push(personalWarning('The procedure’s name, summary, intro, tags, values or systems', about));
  if (!errors.length) warnings.push(...messWarnings(doc));
  return { errors, warnings };
}

// ------------------------------------------------------------------ what a written procedure often gets wrong

// Words that make a step work away from the computer (a call, a letter, a home visit, a paper form to print or
// sign): on a step of a kind that needs a page on a system, the flow would wait for a page no system has. Each
// warning is a question for the person, so each pattern is work done, not a word about it: a call to a person said
// first in its clause ("Phone the tenant", not "Call the API" or "(phone the tenant / letter)"); a letter or the
// post (not a payment posted to an account); a visit to a person or their home (not "the visit record" or "Visit the
// tenant record"); a form printed or a PDF filled (not the PDF viewer, or print preview); someone signing (not a
// signature recorded, or a declaration signed on screen); meeting in person (not "the in person verification flag").
const PERSON = '(?:the (?:client|tenant|landlord|applicant|customer|claimant)(?![’\'])|them|him|her)';
const AWAY = new RegExp([
  `(?:^|[.;:!?]\\s+|\\b(?:then|and)\\s+)(?:phone|ring|call|telephone) ${PERSON}`,
  '\\b(?:by|in the) (?:post|phone|telephone|letter)\\b|\\b(?:on|over) the (?:phone|telephone)\\b',
  `\\bwrite to ${PERSON}|\\b(?:send|post) (?:a|the) letter\\b|\\bpost(?:ed)? (?:${PERSON} )?(?:it|them|a|the) (?:letter|form|copy|pack)\\b|\\bpost (?:it|them) (?:out|back|to)\\b|\\bpost it\\b(?![\\w ]{0,12}\\b(?:on|to) the (?:account|system|record))`,
  '\\bprint (?:it|them|out|off|the (?:[\\w-]+ )?(?:form|letter|copy|pack|declaration))\\b',
  '\\b(?:a|the|this) (?:[\\w-]+ )?PDF\\b(?! (?:viewer|reader|preview))|\\bPDF form\\b|\\bpaper (?:form|copy)\\b',
  `\\bvisit (?:the|their) (?:property|home|house)\\b|\\bvisit ${PERSON}(?! (?:record|file|page|account|details|notes|screen))\\b|\\bat (?:their )?home\\b`,
  '\\b(?:at|do|make|book|arrange|carry out|during) (?:a|the) home visit\\b',
  `\\b(?:get|ask) ${PERSON} to sign\\b|\\bhave ${PERSON} sign\\b|\\bwet signature\\b`,
  `\\bwait for ${PERSON} to (?:call|ring|phone|reply|write)\\b|\\bmeet ${PERSON}`,
  '\\bin person\\b(?! (?:verification|check|flag|id\\b))',
].join('|'), 'i');
// A value's name as words to compare: synonyms and abbreviations made the same ("NI number", "NINO" and "National
// Insurance no."; "Tel", "Phone number" and "Telephone"; "Post code"; "E-mail"; "Surname"), and a possessive made
// plain. A role word that tells two people apart stays ("Tenant phone" isn't "Client phone"), except before an
// identifier only one person has here: "Client's NI number" is the NI number. "No" or "Ref" alone are left alone.
const SAME_WORDS = [
  [/\be-?mail address\b|\be-mail\b/g, 'email'], [/\bnino\b/g, 'national insurance number'], [/\bn\.?\s?i\.?(?=\s|$)/g, 'national insurance'],
  [/\bref\.?(?=\s+(?:no|num|nr|number)\b)/g, 'reference'], [/(?<=\S\s+)(?:no|num|nr)\.?(?=\s|$)/g, 'number'], [/\bd\.?o\.?b\.?(?=\s|$)/g, 'date of birth'],
  [/(?<=\S\s+)ref\.?(?=\s|$)/g, 'reference'], [/\b(?:telephone|tel)\b/g, 'phone'], [/\bphone number\b/g, 'phone'], [/\bpost code\b/g, 'postcode'],
  [/\bsurname\b|\bfamily name\b/g, 'last name'], [/\bforename\b|\bgiven name\b/g, 'first name'],
];
const ONLY_ONE = /^(?:client|tenant|customer|applicant|claimant) (national insurance number|date of birth)$/;
const nameWords = (name) => {
  const plain = String(name).toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9. -]+/g, ' ').replace(/\s+/g, ' ').trim();
  const w = SAME_WORDS.reduce((t, [re, to]) => t.replace(re, to), plain).replace(/[.-]/g, ' ').replace(/\s+/g, ' ').trim();
  return w.replace(ONLY_ONE, '$1');
};
// Words that start work days or weeks later (a review six weeks after a referral, a reminder to chase in two weeks):
// a case is worked one at a time, so a flow can't wait weeks for its next step. Each sentence on its own; one about
// a date ("the date 14 days after the claim", "the 28 days after notice served date") is a value, not a wait.
const N = '(?:\\d+|a|an|one|a few|few|two|three|four|five|six|seven|eight|nine|ten|twelve)';
const SPAN = `${N} (?:working )?(?:days?|weeks?|months?)`;
const LATER = new RegExp([
  `\\b${SPAN} later\\b`,
  `(?:^|\\b(?:then|and)\\s+)${SPAN} (?:after|on)\\b`,
  `\\b(?:after|in|wait|waiting) ${SPAN}\\b`,
  `\\bno (?:reply|answer|response|payment|contact)\\b[^.;:!?]{0,40}\\bwithin ${SPAN}\\b`,
].join('|'), 'i');
const laterIn = (text) => {
  for (const part of String(text).split(/[.;:!?]\s+|,\s*/)) {
    if (/\bdate\b/i.test(part)) continue;
    const m = LATER.exec(part.trim());
    if (m) return m[0];
  }
  return null;
};
const listIds = (ids) => (ids.length === 1 ? ids[0] : `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`);

/**
 * Warnings for what written procedures often get wrong, on a valid procedure: a value used (filled, checked or put
 * in an email) before any step reads it or writes it down; two values that are one under different names ("NI
 * number", "National Insurance no."); an email naming a {value} the procedure doesn't have; a step on a system
 * whose words are work away from the computer (a phone call, a letter, a paper form); the first step that starts
 * work days or weeks later (a procedure that is really two).
 */
export function messWarnings(doc) {
  const out = [];
  const flat = flattenSteps(doc);
  const ids = new Set((doc.values || []).map((v) => v.id));
  const gotAt = new Map(); // value id → the first step that reads it or writes it down
  flat.forEach(({ step }) => {
    const kind = kindOf(step);
    for (const vid of [...(kind === 'read' && Array.isArray(step.reads) ? step.reads : []), ...(kind === 'note' && typeof step.notes === 'string' ? [step.notes] : [])]) if (!gotAt.has(vid)) gotAt.set(vid, step.id);
  });
  const seen = new Set();
  let laterSaid = false;
  // A wait inside work done again until something holds (an answer going back to an earlier step, such as a reminder
  // every 14 days until they pay) is how the procedure repeats, not a procedure of its own.
  const at = new Map(flat.map(({ step }, i) => [step.id, i]));
  const loops = flat.flatMap(({ step }, i) => (kindOf(step) === 'decide' && Array.isArray(step.answers) ? step.answers.filter((a) => isText(a?.back) && at.has(a.back)).map((a) => [at.get(a.back), i]) : []));
  const inLoop = (id) => loops.some(([from, to]) => at.get(id) >= from && at.get(id) <= to);
  flat.forEach(({ step }) => {
    const kind = kindOf(step);
    const uses = [];
    if (kind === 'fill' && Array.isArray(step.fills)) uses.push(...step.fills);
    if (kind === 'check' && isObj(step.check)) uses.push(step.check.value);
    const named = kind === 'email' && isObj(step.email) ? [step.email.subject, step.email.body, step.email.to, step.email.cc].flatMap((t) => templateVars(typeof t === 'string' ? t : '')) : [];
    uses.push(...named.filter((k) => ids.has(k)));
    const early = [...new Set(uses)].filter((vid) => gotAt.has(vid) && !seen.has(gotAt.get(vid)));
    if (early.length) out.push(`Step ${step.id} uses ${listIds(early)} before any step reads ${early.length === 1 ? 'it' : 'them'} (step ${listIds([...new Set(early.map((v) => gotAt.get(v)))])}, later): put the steps in the order they are done`);
    const unknown = [...new Set(named.filter((k) => !ids.has(k) && k !== 'ref'))];
    if (unknown.length) out.push(`Step ${step.id}’s email has ${unknown.map((k) => `{${k}}`).join(', ')}, which ${unknown.length === 1 ? 'isn’t one' : 'aren’t'} of the procedure’s values: it is sent as it is`);
    const away = (kind === 'visit' ? isText(step.system) : ['read', 'fill'].includes(kind)) && typeof step.text === 'string' ? AWAY.exec(step.text) : null;
    if (away) out.push(`Step ${step.id} reads like work away from the computer (“${away[0].replace(/^[.;:!?\s]*(?:(?:then|and)\s+)?/i, '')}”): as a ${kind} step it waits for a page on a system, so make it other if no system has a page for it`);
    const later = typeof step.text === 'string' && !inLoop(step.id) ? laterIn(step.text) : null;
    if (later && !laterSaid) {
      laterSaid = true;
      out.push(`Step ${step.id} starts work later (“${later.replace(/^(?:then|and)\s+/i, '')}”): a case is worked one at a time, so the steps from here may be a procedure of their own`);
    }
    seen.add(step.id);
  });
  const byWords = new Map();
  for (const v of doc.values || []) {
    const w = nameWords(v.name);
    if (!w) continue;
    if (byWords.has(w)) out.push(`Values ${byWords.get(w).id} (“${byWords.get(w).name}”) and ${v.id} (“${v.name}”) look like the same value: make them one if they are`);
    else byWords.set(w, v);
  }
  return out;
}

/**
 * Read a procedure file's text, as the library, import and tools/check-procedures.mjs do: its size, then
 * JSON, then validateProcedure(). Returns { doc, errors, warnings }; doc is null when it can't be parsed.
 */
export function readProcedure(text) {
  // A UTF-16 unit is at least one byte of UTF-8, so a longer string is over without encoding it.
  if (text.length > LIMITS.bytes || new TextEncoder().encode(text).length > LIMITS.bytes) return { doc: null, errors: [`The file is over ${LIMITS.bytes} bytes`], warnings: [] };
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { doc: null, errors: [`The file isn't JSON: ${e.message}`], warnings: [] }; }
  return { doc, ...validateProcedure(doc) };
}

// ------------------------------------------------------------------ reading order

/**
 * Every step of a valid procedure in reading order (a decision, then its answers' steps in order, then the
 * step after it), each with its path: the decisions and answers it is under, outermost first, as
 * [{ step: 's6', answer: 'The fraud team' }]. A step of a kind this version doesn't know is treated as other,
 * so nothing under it is walked.
 */
export function flattenSteps(procedure) {
  const out = [];
  const walk = (steps, path) => {
    for (const step of steps) {
      out.push({ step, path });
      if (kindOf(step) !== 'decide') continue;
      for (const a of step.answers) walk(a.steps || [], [...path, { step: step.id, answer: a.answer }]);
    }
  };
  walk(procedure.steps, []);
  return out;
}

// ------------------------------------------------------------------ drafting by rule

const PAGE_NAME = 80; // a page's name, as renamePage() keeps it (PAGE_NAME_MAX)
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
/** A page's name drafted from a step's words, as the draft names it. */
export const pageNameFrom = (text) => nameFrom(String(text), PAGE_NAME);
const pathKey = (path) => JSON.stringify(path.map((p) => [p.step, p.answer]));
// Is inner the same path as outer, or under it?
const within = (outer, inner) => outer.length <= inner.length && outer.every((p, i) => p.step === inner[i].step && p.answer === inner[i].answer);

// How each value is used anywhere in the procedure (flattenSteps()), by the keys its steps' kinds use: uses, value
// id → Set of 'reads' | 'fills' | 'notes' | 'checks'; fillers, value id → the indexes of the fill steps that fill it.
const usesOf = (flat) => {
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
  return { uses, fillers };
};

// The field drafted for a value: keyed by its id, labelled with its name, typed by its hint or a guess from its
// name; the library's own field when it has one by that key, with clash saying so when the types differ. Typed by
// the caseworker when it is written down or checked, and never read on a page. { def, clash: text | null }
const valueField = (v, how = new Set(), library = {}) => {
  const typed = !how.has('reads') && (how.has('notes') || how.has('checks'));
  const type = v.type || guessType(v.name);
  let def = { label: nameFrom(v.name, LABEL), type, ...(typed ? { manual: true } : {}) };
  let clash = null;
  if (Object.hasOwn(library, v.id) && isObj(library[v.id])) {
    if (typeOf(library[v.id]) !== type) clash = `${v.name} (${v.id}) ${v.type ? `is ${type} in the procedure but` : `looks like ${type} by its name but is`} ${typeOf(library[v.id])} in the library’s fields: the library’s field is used`;
    def = { ...libraryDef(library[v.id]), ...(typed ? { manual: true } : {}) };
  }
  return { def: cleanDef({ ...def, procedure: v.id, drafted: true }), clash };
};

// A page as drafting makes it: no template, no instructions yet, marked as drafted.
const blankPage = (role, name, id, url) => ({
  id, role, name, url, required: [], draft: null, ...(role === 'guide' ? { match: '', ...(url ? { fromSystem: url } : {}) } : {}),
  ...(role === 'email' ? { email: { to: '', cc: '', subject: '', body: '' } } : {}), step: { text: '', links: [] }, procedure: [], drafted: true,
});
// The address this computer has for a page's system, for the roles that have one. A page to visit keeps it as
// fromSystem too: it isn't grounded until a case goes through it (addressFromSystem()).
const addressFor = (role, system, systems) => (['guide', 'input', 'output'].includes(role) && system && Object.hasOwn(systems, system) && typeof systems[system] === 'string' ? systems[system] : '');

/**
 * A draft flow from a valid procedure, by rule (*Drafting by rule*), with no AI: pages, fields, conditions, rules
 * and instructions, none of it tested. Pure: the same input always gives the same draft. fields: the connected
 * library's fields; systems: the addresses this computer has for the procedure's systems (`procedureSystems`);
 * from: where the procedure came from, 'library' or 'file'; id and at: the new flow's id and when it is made.
 * Every step ends up in exactly one place, recorded there as its `procedure` key: a page (`page.procedure`, its
 * own page or a line in another's instructions), a field (`field.procedure`: the value, or the step for a
 * decision or a yes/no check) or rules (`rule.procedure`). Returns { flow, notes }: notes are what the panel
 * says about the draft, each { code, text, step? }.
 */
export function draftFromProcedure(procedure, { fields: library = {}, systems = {}, from = 'library', id = `f-${procedure.id}`, at = '' } = {}) {
  const flat = flattenSteps(procedure);
  const keys = flat.map(({ path }) => pathKey(path));
  const values = new Map((procedure.values || []).map((v) => [v.id, v]));
  const { uses, fillers } = usesOf(flat);
  const notes = [];
  const intro = typeof procedure.intro === 'string' ? procedure.intro : '';
  if (intro.length > TEXT) notes.push({ code: 'intro-cut', text: `The procedure’s intro is over ${TEXT} characters, so the flow’s guidance has only its first ${TEXT}` });
  const flow = {
    schema: FLOW_SCHEMA, id, name: nameFrom(procedure.name, 80), guidance: cutTo(intro, TEXT), created: at, updated: at, fields: {}, pages: [], journey: [], timelines: [],
    procedure: { id: procedure.id, version: procedure.version || '', name: procedure.name, from, doc: structuredClone(procedure), notNeeded: [] },
  };

  // Fields. A value's key is its id; a step's own field (a decision, a yes/no) gets a key no value or library field has.
  const taken = Object.fromEntries([...Object.keys(library), ...values.keys()].map((k) => [k, true]));
  const value = (vid) => {
    if (Object.hasOwn(flow.fields, vid)) return;
    const { def, clash } = valueField(values.get(vid), uses.get(vid), library);
    if (clash) notes.push({ code: 'clash', value: vid, text: clash });
    flow.fields[vid] = def;
  };
  const field = (def, stepId) => {
    const key = fieldKey(def.label, taken);
    taken[key] = true;
    flow.fields[key] = cleanDef({ ...def, procedure: stepId, drafted: true });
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
    const p = blankPage(role, name, pageId(base), addressFor(role, system, systems));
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
  // The steps an answer goes back to.
  const goneBackTo = goneBackIds(procedure);
  const ctx = (i) => {
    const { step } = flat[i];
    const sibling = (j) => (j >= 0 && j < flat.length && keys[j] === keys[i] ? { step: flat[j].step, index: j } : null);
    return {
      index: i, first: i === 0, goneBackTo: goneBackTo.has(step.id), fields: flow.fields, valueIds: new Set((procedure.values || []).map((v) => v?.id)),
      value, field: (def) => field(def, step.id),
      gathered: (vid) => !!uses.get(vid)?.has('reads'),
      fillers: (vid) => fillers.get(vid) || [],
      later: (phase, fn) => (phase === 'visits' ? visits.set(i, fn) : pending[phase].push(fn)),
      note: (code, text) => notes.push({ code, step: step.id, text }),
      newPage: (role) => page(role, nameFrom(step.text, PAGE_NAME), `p-${step.id}`, i, flat[i].path, onSystem(step) ? step.system : null),
      join: (p) => { placed.set(i, p); p.procedure.push(step.id); addLine(p, i, step.text); },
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
  // A flow needs a page to clip, and a form to fill unless it ends with an email or a note.
  if (!entries.some((e) => e.page.role === 'input')) {
    page('input', 'Page to clip', 'p-clip', Infinity, []);
    notes.push({ code: 'no-read', text: 'The procedure has no step that reads values from a page, so the draft has an empty page to clip, “Page to clip”: a flow needs one' });
  }
  // A procedure that fills no form but sends an email or has the caseworker write a note ends with those: it needs no
  // form (lib/flows.js startable()).
  if (!entries.some((e) => e.page.role === 'output') && !entries.some((e) => e.page.role === 'email') && !flat.some(({ step }) => kindOf(step) === 'note')) {
    page('output', 'Form to fill', 'p-form', Infinity, []);
    notes.push({ code: 'no-fill', text: 'The procedure has no step that fills in a form, so the draft has an empty form to fill, “Form to fill”: a flow needs one' });
  }
  for (const fn of pending.lines) fn();
  draftBacks(flat, keys, entries, { placed, held, page, notes });
  firstPage();

  // Instructions in reading order, and a condition for each decision the page's steps are under.
  const decisionKey = (sid) => stepFieldFor(flow, procedure, sid);
  entries.sort((a, b) => a.index - b.index);
  const order = new Map(flat.map(({ step }, i) => [step.id, i]));
  for (const { page: p, path } of entries) {
    let text = (lines.get(p) || []).sort((a, b) => a.index - b.index).map((l) => l.text).join('\n');
    if (text.length > TEXT) {
      text = cutTo(text, TEXT);
      notes.push({ code: 'text-cut', text: `The instructions for ${p.name} are over ${TEXT} characters, so they are cut short` });
    }
    p.step.text = text;
    p.procedure.sort((a, b) => order.get(a) - order.get(b));
    const when = path.map((x) => ({ field: decisionKey(x.step), is: 'equals', value: x.answer }));
    if (when.length) p.step.when = when.length === 1 ? when[0] : when;
  }
  flow.pages = entries.map((e) => e.page);
  flow.journey = flow.pages.map((p) => p.id);
  return { flow, notes };
}

/**
 * A page for each answer that goes back (procedure-loops.md, *Drafting*): a page to visit with no address, after the
 * answer's own pages, with `back: { to, procedure: { step, answer } }`. It goes back to a page made before the
 * decision at the target step's own path: the page the step is on or its words are a line on, else the first page
 * after it, else the last page before it; with none, a note says so and the page has no target.
 */
function draftBacks(flat, keys, entries, { placed, held, page, notes }) {
  const index = new Map(flat.map(({ step }, i) => [step.id, i]));
  flat.forEach(({ step, path }, i) => {
    if (kindOf(step) !== 'decide') return;
    // Each answer's steps come after the earlier answers' in reading order: its page goes after the last of them.
    let upTo = i;
    step.answers.forEach((a, n) => {
      const branch = [...path, { step: step.id, answer: a.answer }];
      const own = flat.map((x, j) => (within(branch, x.path) ? j : -1)).filter((j) => j > i);
      const last = own.length ? Math.max(...own) : upTo;
      upTo = Math.max(upTo, last);
      if (typeof a?.back !== 'string' || !index.has(a.back)) return;
      const ti = index.get(a.back);
      // A page made before the decision, at the target's own path, so going back never re-asks an outer question.
      const made = (p) => entries.find((e) => e.page === p);
      const before = (p) => !!p && made(p)?.index < i && pathKey(made(p).path) === keys[ti];
      const at = (from, to) => entries.filter((e) => e.index > from && e.index < to && pathKey(e.path) === keys[ti]).sort((x, y) => x.index - y.index);
      // A step that is a line in an earlier step's page (a note, a check, a step of another kind) is gone back to on
      // the first page after it, so the earlier page's steps aren't done again; failing that, on the page it is on.
      const line = !PAGE_ROLE[kindOf(flat[ti].step)];
      const its = [placed.get(ti), held.get(ti)].find((p) => before(p) && !(line && made(p).index < ti));
      const target = its || at(ti, i)[0]?.page || [placed.get(ti), held.get(ti)].find(before) || at(-Infinity, ti).at(-1)?.page || null;
      // Named Go back: the step it goes back to is named as it is when the flow is compiled (flows.js stepName()).
      const p = page('guide', BACK_NAME, `p-back-${step.id}-${n + 1}`, last + 0.5, branch);
      delete p.match;
      p.back = { to: target ? target.id : '', procedure: { step: step.id, answer: a.answer } };
      if (!target) notes.push({ code: 'back-no-page', step: step.id, text: `Step ${step.id}’s answer “${a.answer}” goes back to step ${a.back}, which isn’t on a page, so its Go back step has no step to go back to yet: choose one` });
    });
  });
}

// The ids of the steps an answer goes back to.
const goneBackIds = (procedure) => new Set(flattenSteps(procedure).flatMap(({ step }) => (kindOf(step) === 'decide' ? (step.answers || []).map((a) => a?.back) : [])).filter((x) => typeof x === 'string'));

// The kinds whose step is a page of a role of its own; any other step on a page is a line in its instructions.
const PAGE_ROLE = { visit: 'guide', read: 'input', fill: 'output', email: 'email' };
// The field drafted for a value, if the flow still has it: keyed by the value's id, with that id as its procedure.
const fieldFor = (flow, vid) => (Object.hasOwn(flow.fields, vid) && flow.fields[vid].procedure === vid ? vid : null);
// The field drafted for a step (a decision, a yes/no), if the flow still has it. A step and a value may share an
// id; a step's own field never has a value's id as its key, so the value's field is not the step's.
const stepFieldFor = (flow, procedure, sid) => Object.keys(flow.fields).find((k) => flow.fields[k].procedure === sid && !(k === sid && (procedure.values || []).some((v) => v.id === sid))) || null;
// stepFieldFor() for every step, from one pass over the fields: (step id) → its field's key, or null.
const stepFields = (flow, procedure) => {
  const values = new Set((procedure.values || []).map((v) => v.id));
  const by = new Map();
  for (const [k, f] of Object.entries(flow.fields)) if (typeof f?.procedure === 'string' && !(k === f.procedure && values.has(k)) && !by.has(f.procedure)) by.set(f.procedure, k);
  return (sid) => by.get(sid) ?? null;
};

// Is a step's own page conditioned as its path says, a condition on each decision's field it is under for its
// answer? null when it is; 'lost' when a decision's field is gone; 'changed' when the field is there but the page's
// condition isn't the procedure's answer (the person or the assistant changed it).
const conditionOf = (flow, procedure, page, path) => {
  const when = [page.step?.when || []].flat();
  const keys = path.map((x) => stepFieldFor(flow, procedure, x.step));
  if (keys.some((k) => !k)) return 'lost';
  return path.every((x, i) => when.some((w) => w?.field === keys[i] && w.value === x.answer)) ? null : 'changed';
};

/**
 * Where each step of the procedure is in the flow, and each value's field: worked out from the flow's
 * `procedure` keys and `flow.procedure.notNeeded`, never stored, so removing a page or field puts its steps back.
 * { steps: [{ id, kind, path, place }], values: [{ id, name, key, bound }], missing }: place is
 * { type: 'page' | 'instructions', pageId } | { type: 'field', key } | { type: 'rule', key, pageIds } |
 * { type: 'notNeeded' } | null (not in the flow yet); missing counts the nulls. A step's own page (type 'page') under
 * a decision has condition: 'lost' when a question's field it is under is gone (the page is always needed), or
 * 'changed' when the field is there but the page's condition isn't the procedure's answer.
 */
export function coverage(flow, procedure) {
  const notNeeded = flow.procedure?.notNeeded || [];
  // The first page each step is on, and each step's own field: looked up once, not for every step.
  const pageOfStep = new Map();
  for (const p of flow.pages) for (const id of Array.isArray(p.procedure) ? p.procedure : []) if (!pageOfStep.has(id)) pageOfStep.set(id, p);
  const own = stepFields(flow, procedure);
  const steps = flattenSteps(procedure).map(({ step, path }) => {
    const kind = kindOf(step);
    const page = pageOfStep.get(step.id);
    const key = kind === 'note' && typeof step.notes === 'string' ? fieldFor(flow, step.notes) : own(step.id);
    const rules = flow.pages.filter((p) => (p.form?.rules || []).some((r) => r?.procedure === step.id));
    let place = null;
    const condition = page && PAGE_ROLE[kind] === page.role ? conditionOf(flow, procedure, page, path) : null;
    if (page) place = { type: PAGE_ROLE[kind] === page.role ? 'page' : 'instructions', pageId: page.id, ...(condition ? { condition } : {}) };
    else if (key) place = { type: 'field', key };
    else if (rules.length) place = { type: 'rule', key: rules[0].form.rules.find((r) => r?.procedure === step.id).field, pageIds: rules.map((p) => p.id) };
    else if (notNeeded.includes(step.id)) place = { type: 'notNeeded' };
    return { id: step.id, kind: step.kind, path, place };
  });
  const values = (procedure.values || []).map((v) => {
    const key = fieldFor(flow, v.id);
    return { id: v.id, name: v.name, key, bound: !!(key && flow.fields[key].bound) };
  });
  return { steps, values, missing: steps.filter((s) => !s.place).length };
}

// ------------------------------------------------------------------ routes: grounded a case at a time

/**
 * The routes through a flow made from a procedure: one for each answer that has no further decision under it, as
 * the decisions and answers that lead there, outermost first: [{ step, answer, field }], field being the
 * decision's choice field (null if the flow no longer has it). A procedure with no decision has one route, [].
 * Decisions one after another are separate routes, each with the trunk; nested ones lead to one route each.
 */
export function routesOf(procedure, flow) {
  const out = [];
  const hasDecision = (steps) => steps.some((st) => kindOf(st) === 'decide');
  const walk = (steps, path) => {
    for (const st of steps) {
      if (kindOf(st) !== 'decide') continue;
      for (const a of st.answers) {
        const next = [...path, { step: st.id, answer: a.answer, field: stepFieldFor(flow, procedure, st.id) }];
        if (hasDecision(a.steps || [])) walk(a.steps, next);
        else out.push(next);
      }
    }
  };
  walk(procedure.steps, []);
  return out.length ? out : [[]];
}

/** A route's key, as flow.procedure.grounded keeps it: "r5=Yes>r8=No", or "" for a procedure with no decision. */
export const routeKey = (route) => route.map((x) => `${x.step}=${x.answer}`).join('>');

/**
 * Is a page on a route? Each of its conditions on a decision's field must be that decision's answer on the route;
 * a condition on a decision the route doesn't go through puts the page on another route. Conditions on other
 * fields (a value missing or present) don't decide it.
 */
export function onRoute(page, route, decisionFields) {
  return conditionsOf(page.step?.when).every((w) => {
    if (!decisionFields.has(w?.field)) return true;
    const at = route.find((x) => x.field === w.field);
    return !!at && w.is === 'equals' && w.value === at.answer;
  });
}

/**
 * The routes of a flow made from a procedure, each with its pages and whether it is grounded: every page on it
 * grounded, as grounded(page) says (lib/flows.js pageGrounded()). [{ key, path, pages: [id], grounded, visited,
 * on }]: visited when it is grounded now or was once (flow.procedure.grounded keeps the date it first was, `on`),
 * so a page on it that is broken later is a problem, not a page not visited yet. null for a flow with no procedure.
 */
export function flowRoutes(flow, grounded) {
  const doc = flow.procedure?.doc;
  if (!isObj(doc)) return null;
  const routes = routesOf(doc, flow);
  const decisionFields = new Set(routes.flat().map((x) => x.field).filter(Boolean));
  const dates = new Map((Array.isArray(flow.procedure.grounded) ? flow.procedure.grounded : []).filter((g) => isObj(g) && typeof g.route === 'string').map((g) => [g.route, g.on]));
  return routes.map((path) => {
    const pages = flow.pages.filter((p) => onRoute(p, path, decisionFields));
    const key = routeKey(path);
    const ok = pages.every(grounded);
    return { key, path, pages: pages.map((p) => p.id), grounded: ok, visited: ok || dates.has(key), on: dates.get(key) ?? null };
  });
}

/**
 * Keep the date each route was first grounded (flow.procedure.grounded: [{ route, on }]): a route grounded now and
 * not yet dated gets today's. A dated route keeps its date while the procedure still has it, grounded now or not:
 * it has been visited. Nothing about the case that grounded it. Returns whether anything changed.
 */
export function markGrounded(flow, routes, today) {
  if (!routes || !isObj(flow.procedure)) return false;
  const before = JSON.stringify(flow.procedure.grounded ?? []);
  const kept = new Map((Array.isArray(flow.procedure.grounded) ? flow.procedure.grounded : []).filter((g) => isObj(g) && typeof g.route === 'string' && typeof g.on === 'string').map((g) => [g.route, g.on]));
  const out = routes.filter((r) => r.grounded || kept.has(r.key)).map((r) => ({ route: r.key, on: kept.get(r.key) ?? today }));
  if (out.length) flow.procedure.grounded = out;
  else delete flow.procedure.grounded;
  return JSON.stringify(flow.procedure.grounded ?? []) !== before;
}

// ------------------------------------------------------------------ the panel: changing where steps are

// What a step that isn't in the flow can be made into (*Make it…*): what its kind is drafted as first, then the
// others that make sense for it. A page of a role of its own, 'field' (one the caseworker types: a note's value,
// a yes or no for a check, a choice for a decision), 'line' (a line in the instructions of a page the flow has),
// or, for a check with a constant, 'rule' when the flow has a form drafting would put the rule on (ruleForms()).
const MAKE = {
  visit: ['guide', 'line', 'input', 'output'],
  read: ['input', 'line', 'guide'],
  note: ['field', 'line'],
  check: ['field', 'line'],
  decide: ['field'],
  fill: ['output', 'line'],
  email: ['email', 'line'],
  other: ['line', 'guide', 'field'],
};
const MAKE_LABELS = { guide: 'A page to visit', input: 'A page to clip', output: 'A form to fill', email: 'An email to send', line: 'A line in a page’s instructions', rule: 'A rule on the form that fills its value' };
const FIELD_LABELS = { note: 'A field the caseworker fills in', check: 'A yes or no the caseworker answers', decide: 'A choice the caseworker makes', other: 'A field the caseworker fills in' };

const stepAt = (flow, stepId) => {
  const doc = flow.procedure?.doc;
  if (!isObj(doc)) throw new Error('This flow has no copy of its procedure');
  const flat = flattenSteps(doc);
  const i = flat.findIndex((x) => x.step.id === stepId);
  if (i < 0) throw new Error('That step isn’t in the procedure');
  return { doc, flat, i, ...flat[i] };
};

// The forms a check can be a rule on, as drafting finds them: the pages of the fill steps at the check's path or
// under it that fill its value, when that value is read on a page and the flow's field for it can have the rule.
function ruleForms(flow, doc, flat, i) {
  const rule = checkRule(flat[i].step);
  if (!rule || !Object.hasOwn(flow.fields, rule.field) || ruleErrors(rule, flow.fields).length) return [];
  const { uses, fillers } = usesOf(flat);
  if (!uses.get(rule.field)?.has('reads')) return [];
  const places = coverage(flow, doc).steps;
  return [...new Set((fillers.get(rule.field) || []).filter((j) => within(flat[i].path, flat[j].path))
    .map((j) => places[j].place).filter((pl) => pl?.type === 'page').map((pl) => pl.pageId))];
}

/**
 * What a step can be made into, what its kind is drafted as first: [{ as, label }]. Given the flow, a check that
 * can be a rule on its forms (as drafting makes it) has that first.
 */
export function makeOptions(step, flow = null) {
  const kind = kindOf(step);
  let list = MAKE[kind];
  if (kind === 'check' && flow && isObj(flow.procedure?.doc)) {
    const { doc, flat, i } = stepAt(flow, step.id);
    if (ruleForms(flow, doc, flat, i).length) list = ['rule', ...list];
  }
  return list.map((as) => ({ as, label: as === 'field' ? FIELD_LABELS[kind] : MAKE_LABELS[as] }));
}

// A note is one a (code, step, value): one said again replaces the one there.
const noteKey = (n) => JSON.stringify([n?.code ?? '', n?.step ?? '', n?.value ?? '']);
// The draft's notes (flow.procedure.notes) without those drop() says to take out, then add's, each once.
function putNotes(flow, add, drop = () => false) {
  const keys = new Set(add.map(noteKey));
  const out = [...(Array.isArray(flow.procedure.notes) ? flow.procedure.notes : []).filter((n) => !drop(n) && !keys.has(noteKey(n))), ...add];
  if (out.length) flow.procedure.notes = out;
  else delete flow.procedure.notes;
}

/** Take a note the person has dealt with out of the draft's notes. Returns whether it was there. */
export function dismissNote(flow, note) {
  const before = Array.isArray(flow.procedure?.notes) ? flow.procedure.notes.length : 0;
  if (!before) return false;
  putNotes(flow, [], (n) => noteKey(n) === noteKey(note) && n?.text === note.text);
  return (flow.procedure.notes || []).length < before;
}

/**
 * Put a step that isn't in the flow yet (or is marked not needed) into it, as `as` (makeOptions()): a page of its
 * own, after the pages of the steps before it, with a condition for each decision it is under whose field the flow
 * still has; a field the caseworker types; a line in the instructions of the page pageId; or a check's rule on the
 * forms drafting would put it on. Values it reads or fills get their fields as drafting makes them (a field the
 * flow already has by a value's key becomes that value's). Changes the flow; returns { text, pageId?, key? }. What
 * the draft's notes said about the step is replaced by what is said about it now (flow.procedure.notes).
 */
export function makeStep(flow, stepId, as, { fields: library = {}, systems = {}, pageId = null } = {}) {
  const { doc, flat, i, step, path } = stepAt(flow, stepId);
  const kind = kindOf(step);
  if (!makeOptions(step, flow).some((o) => o.as === as)) throw new Error(`Step ${i + 1} can’t be made into that`);
  const place = coverage(flow, doc).steps[i].place;
  if (place && place.type !== 'notNeeded') throw new Error(`Step ${i + 1} is already in the flow`);
  const { uses } = usesOf(flat);
  const values = new Map((doc.values || []).map((v) => [v.id, v]));
  const notes = [];
  const value = (vid) => {
    if (!values.has(vid)) return null;
    if (Object.hasOwn(flow.fields, vid)) flow.fields[vid] = { ...flow.fields[vid], procedure: vid };
    else {
      const { def, clash } = valueField(values.get(vid), uses.get(vid), library);
      if (clash) notes.push({ code: 'clash', value: vid, text: clash });
      flow.fields[vid] = def;
    }
    return vid;
  };
  const finish = (out) => {
    flow.procedure.notNeeded = (flow.procedure.notNeeded || []).filter((x) => x !== step.id);
    putNotes(flow, notes, (n) => n?.step === step.id);
    return out;
  };
  const label = nameFrom(step.text, LABEL);
  if (as === 'line') {
    const p = flow.pages.find((x) => x.id === pageId);
    if (!p) throw new Error('Choose a page the flow has for its words');
    const text = [p.step?.text, step.text].filter(Boolean).join('\n');
    if (text.length > TEXT) throw new Error(`Step ${i + 1}’s words would make ${p.name}’s instructions over ${TEXT} characters: choose another page, or make it a page of its own`);
    const order = new Map(flat.map((x, j) => [x.step.id, j]));
    p.procedure = [...(Array.isArray(p.procedure) ? p.procedure : []), step.id].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    p.step = { text: '', links: [], ...(p.step || {}), text };
    delete p.drafted;
    return finish({ text: `Step ${i + 1} is now in ${p.name}’s instructions`, pageId: p.id });
  }
  if (as === 'rule') {
    const rule = checkRule(step);
    const forms = ruleForms(flow, doc, flat, i).map((id) => flow.pages.find((p) => p.id === id));
    for (const p of forms) p.form = { ...(p.form || {}), rules: [...(p.form?.rules || []), structuredClone(rule)] };
    return finish({ text: `Step ${i + 1} is now a rule on ${flow.fields[rule.field].label}, on ${forms.map((p) => p.name).join(', ')}`, key: rule.field, pageId: forms[0].id });
  }
  if (as === 'field') {
    if (kind === 'note' && typeof step.notes === 'string') {
      const key = value(step.notes);
      return finish({ text: `Step ${i + 1} is now the field ${flow.fields[key].label}`, key });
    }
    if (kind === 'check' && isObj(step.check)) value(step.check.value);
    const def = kind === 'decide' ? { label, type: 'choice', options: step.answers.map((a) => a.answer), manual: true }
      : kind === 'check' ? { label, type: 'boolean', manual: true } : { label, type: 'longtext', manual: true };
    const taken = Object.fromEntries([...Object.keys(library), ...values.keys(), ...Object.keys(flow.fields)].map((k) => [k, true]));
    const key = fieldKey(def.label, taken);
    flow.fields[key] = cleanDef({ ...def, procedure: step.id, drafted: true });
    return finish({ text: `Step ${i + 1} is now the field ${def.label}, which the caseworker fills in`, key });
  }
  const ids = new Set(flow.pages.map((p) => p.id));
  let id = `p-${step.id}`;
  for (let n = 2; ids.has(id); n++) id = `p-${step.id}-${n}`;
  const p = blankPage(as, nameFrom(step.text, PAGE_NAME), id, addressFor(as, onSystem(step) ? step.system : null, systems));
  p.procedure = [step.id];
  p.step.text = cutTo(step.text, TEXT);
  if (as === 'input' && kind === 'read') for (const vid of step.reads || []) value(vid);
  if (as === 'output' && kind === 'fill') {
    for (const vid of step.fills || []) value(vid);
    p.required = [...new Set((step.fills || []).filter((vid) => uses.get(vid)?.has('reads') && Object.hasOwn(flow.fields, vid)))];
  }
  if (as === 'email' && kind === 'email') { p.email = emailOf(step, new Set(values.keys())); notes.push(...emailNotes(step, p.email)); }
  // A condition for each decision it is under, from the decision's field; one the flow no longer has can't be one,
  // so the page is always needed, which the notes keep saying until the step is made again.
  const when = path.map((x) => ({ field: stepFieldFor(flow, doc, x.step), is: 'equals', value: x.answer })).filter((w) => w.field);
  if (when.length) p.step.when = when.length === 1 ? when[0] : when;
  const lost = path.length - when.length;
  const lostText = lost ? `the flow no longer has the field for ${lost === 1 ? 'a question' : `${lost} questions`} it is under` : '';
  if (lost) notes.push({ code: 'condition-lost', step: step.id, text: `Step ${step.id}’s page, ${p.name}, is always needed: ${lostText}. Give the page a condition if it is only for some answers` });
  // In the caseworker's order after the last page with a step before it in the procedure.
  const order = journeyOf(flow).map((q) => q.id);
  const before = new Set(flat.slice(0, i).map((x) => x.step.id));
  let at = 0;
  order.forEach((qid, n) => { if ((flow.pages.find((q) => q.id === qid)?.procedure || []).some((s) => before.has(s))) at = n + 1; });
  order.splice(at, 0, p.id);
  flow.pages.push(p);
  flow.journey = order;
  return finish({ text: `Step ${i + 1} is now ${ROLES[as].toLowerCase()}, ${p.name}${lost ? `. It is always needed: ${lostText}` : ''}`, pageId: p.id });
}

/** Mark a step that isn't in the flow as not needed, or (on false) as needed after all. */
export function setNotNeeded(flow, stepId, on) {
  const { doc, i } = stepAt(flow, stepId);
  const place = coverage(flow, doc).steps[i].place;
  const rest = (flow.procedure.notNeeded || []).filter((x) => x !== stepId);
  if (on && place && place.type !== 'notNeeded') throw new Error(`Step ${i + 1} is in the flow: take it out there first`);
  flow.procedure.notNeeded = on ? [...rest, stepId] : rest;
}

/**
 * A system's address, set on this computer: each page of the flow drafted for that system (its first step on a
 * system names it) that has no address gets it. Returns the ids of the pages set. A page to visit given it this way
 * keeps it as fromSystem too: it opens the system's start, not the page itself, so it isn't grounded until a case
 * goes through it (confirmVisits()) or the address is set on the page itself (docs/plans/visualise.md).
 */
export function useSystemAddress(flow, systemId, address) {
  const doc = flow.procedure?.doc;
  if (!isObj(doc) || !address) return [];
  const steps = new Map(flattenSteps(doc).map(({ step }) => [step.id, step]));
  const set = [];
  for (const p of flow.pages) {
    if (!['guide', 'input', 'output'].includes(p.role) || p.url || !Array.isArray(p.procedure)) continue;
    const first = p.procedure.map((sid) => steps.get(sid)).find((s) => s && onSystem(s));
    if (first?.system === systemId) {
      p.url = address;
      if (p.role === 'guide') p.fromSystem = address;
      set.push(p.id);
    }
  }
  return set;
}

/** Is a page's address only its system's start, given by useSystemAddress() and not yet gone through by a case? */
export const addressFromSystem = (p) => p?.role === 'guide' && !!p.url && p.fromSystem === p.url;

/**
 * A case has gone through these pages to visit (a route grounded with it): their system's address is theirs now.
 * Returns the ids of the pages confirmed.
 */
export function confirmVisits(flow, pageIds) {
  const out = [];
  for (const p of flow.pages) {
    if (!pageIds.includes(p.id) || !('fromSystem' in p)) continue;
    if (addressFromSystem(p)) out.push(p.id);
    delete p.fromSystem;
  }
  return out;
}

// Text for comparing: the same whatever order an object's keys were written in.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : String(JSON.stringify(v)));
// The parts of a step What changed names, besides where it is ('place') and anything else ('other').
const ASPECTS = ['kind', 'text', 'answers', 'check', 'system', 'reads', 'fills', 'notes', 'email'];
const answerWords = (step) => (Array.isArray(step.answers) ? step.answers.map((a) => (isObj(a) ? a.answer : a)) : []);
// A step as What changed compares it: its own keys, a decision's answers as their words in any order (the steps
// under them are compared as steps of their own).
const shapeOf = (step) => ({ ...step, answers: Array.isArray(step.answers) ? answerWords(step).map(canon).sort() : step.answers });
const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/**
 * *What changed* between the copy of a procedure a flow keeps and another version of it, by id: steps and values
 * added and removed; steps that differ in any key, with what: the ASPECTS that differ, 'place' when it is under
 * another answer, 'other' for any other key, and answers: { added, removed } (by their words) when a decision's
 * answers differ; values whose name or type differs.
 * { steps: { added, removed, changed: [{ was, now, what, answers? }] }, values: { added, removed, changed }, count }
 */
export function procedureChanges(was, now) {
  const stepsOf = (doc) => new Map(flattenSteps(doc).map((x) => [x.step.id, x]));
  const valuesOf = (doc) => new Map((doc.values || []).map((v) => [v.id, v]));
  const a = stepsOf(was);
  const b = stepsOf(now);
  // The same place: under the same decisions, each by the same answer, or one renamed (said under its question's
  // answers): the was answer is gone from the decision and the now one is new there.
  const renamed = (d, wa, na) => a.has(d) && b.has(d) && !answerWords(b.get(d).step).includes(wa) && !answerWords(a.get(d).step).includes(na);
  const samePlace = (pa, pb) => pa.length === pb.length && pa.every((p, i) => p.step === pb[i].step && (p.answer === pb[i].answer || renamed(p.step, p.answer, pb[i].answer)));
  const changed = [];
  for (const [id, y] of b) {
    const x = a.get(id);
    if (!x) continue;
    const [sx, sy] = [shapeOf(x.step), shapeOf(y.step)];
    const what = ASPECTS.filter((k) => canon(sx[k]) !== canon(sy[k]));
    if (!samePlace(x.path, y.path)) what.push('place');
    if (canon(without(sx, ASPECTS)) !== canon(without(sy, ASPECTS))) what.push('other');
    if (!what.length) continue;
    const entry = { was: x.step, now: y.step, what };
    if (what.includes('answers')) {
      const [wa, na] = [answerWords(x.step), answerWords(y.step)];
      entry.answers = { added: na.filter((t) => !wa.includes(t)), removed: wa.filter((t) => !na.includes(t)) };
    }
    changed.push(entry);
  }
  const steps = { added: [...b.values()].filter((y) => !a.has(y.step.id)).map((y) => y.step), removed: [...a.values()].filter((x) => !b.has(x.step.id)).map((x) => x.step), changed };
  const [va, vb] = [valuesOf(was), valuesOf(now)];
  const values = {
    added: [...vb.values()].filter((v) => !va.has(v.id)),
    removed: [...va.values()].filter((v) => !vb.has(v.id)),
    changed: [...vb.values()].filter((v) => va.has(v.id) && (va.get(v.id).name !== v.name || (va.get(v.id).type || '') !== (v.type || ''))).map((v) => ({ was: va.get(v.id), now: v })),
  };
  const count = [steps, values].reduce((n, d) => n + d.added.length + d.removed.length + d.changed.length, 0);
  return { steps, values, count };
}

// The most *Procedure steps for this page* has, as the ✦ request's part keeps it (lib/ai/tasks.js).
export const GUIDANCE_CHARS = 20000;

/**
 * *Procedure steps for this page*, for the ✦ requests that make its template (profile, flowForm): the names,
 * keys and types of the values its steps read or fill that the flow has a field for (and the label next to each
 * value bound on this page), then the text of the steps
 * it came from. Within GUIDANCE_CHARS: the longest steps' text is cut, never the values. '' for a page with no
 * procedure steps.
 */
export function procedureGuidance(flow, page) {
  const doc = flow.procedure?.doc;
  const ids = Array.isArray(page?.procedure) ? page.procedure : [];
  if (!isObj(doc) || !ids.length) return '';
  const steps = flattenSteps(doc).map((x) => x.step).filter((s) => ids.includes(s.id));
  if (!steps.length) return '';
  const names = new Map((doc.values || []).map((v) => [v.id, v.name]));
  const used = [...new Set(steps.flatMap((s) => [...(kindOf(s) === 'read' ? s.reads || [] : []), ...(kindOf(s) === 'fill' ? s.fills || [] : [])]))];
  // A value bound to a label on this page (by the assistant, from what the person let it see) says where
  // it is, so the template request finds it there.
  // A label bound by its end ("’s weekly income"), its start a name the person kept back: the words before it differ
  // from case to case, so the template finds it by the part of the page it is in. ("* Date of birth" is whole.)
  const near = (key) => {
    const b = flow.fields[key]?.bound;
    if (!isObj(b) || b.page !== page.id || !b.label) return '';
    return /^['’]s\s/.test(b.label) ? `, next to a label that ends “${b.label}” (the words before it differ from case to case: find it by the part of the page it is in, never with valueFor())` : `, next to “${b.label}”`;
  };
  const boundHere = Object.keys(flow.fields).filter((k) => near(k) && !used.some((vid) => fieldFor(flow, vid) === k));
  const rows = [
    ...used.map((vid) => [vid, fieldFor(flow, vid)]).filter(([, key]) => key).map(([vid, key]) => `- ${names.get(vid)}: key ${key}, ${typeOf(flow.fields[key])}${near(key)}`),
    ...boundHere.map((key) => `- ${flow.fields[key].label}: key ${key}, ${typeOf(flow.fields[key])}${near(key)}`),
  ];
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

// ------------------------------------------------------------------ where each step is in its source

/**
 * Where a page's procedure steps are in their source: each step it came from (its own, the checks that are its
 * form's rules, and the decision whose answer it is under, which the Case tab asks on it) that has a `url`, in the
 * procedure's order, each address once. Worked out from the procedure the flow keeps, never stored on the page, so
 * a newer copy of the procedure brings its addresses with it. [{ step, text, url }]; [] for a page from no
 * procedure or whose steps have no address.
 */
export function pageSources(flow, page) {
  const doc = flow?.procedure?.doc;
  if (!isObj(doc) || !Array.isArray(doc.steps) || !isObj(page)) return [];
  const flat = flattenSteps(doc);
  const own = Array.isArray(page.procedure) ? page.procedure : [];
  const under = flat.find(({ step }) => own.includes(step.id))?.path.at(-1)?.step;
  const ids = new Set([...own, ...(under ? [under] : []), ...(Array.isArray(page.form?.rules) ? page.form.rules.map((r) => r?.procedure) : [])]);
  const seen = new Set();
  const out = [];
  for (const { step } of flat) {
    if (!ids.has(step.id) || !isStepUrl(step.url) || seen.has(step.url)) continue;
    seen.add(step.url);
    out.push({ step: step.id, text: step.text, url: step.url });
  }
  return out.slice(0, MAX_SOURCES);
}

// ------------------------------------------------------------------ search

const fold = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** The text a search looks in: name, summary, tags, value names, and every step's text and answers. */
export function searchText(procedure) {
  const parts = [procedure.name, procedure.summary, ...(procedure.tags || []), ...(procedure.values || []).map((v) => v.name)];
  for (const { step } of flattenSteps(procedure)) {
    parts.push(step.text);
    if (kindOf(step) === 'decide') parts.push(...step.answers.map((a) => a.answer));
  }
  return fold(parts.filter((p) => typeof p === 'string').join('\n'));
}

/**
 * Whether a valid procedure matches a search: every word of the query, ignoring case and accents. No AI. group:
 * the name of its group (groupOf()), which the library gives, searched too.
 */
export function procedureMatches(procedure, query, group = '') {
  const text = group ? `${searchText(procedure)}\n${fold(group)}` : searchText(procedure);
  return fold(query).split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

// ------------------------------------------------------------------ sources: what people call them

// Procedures are named after the library's source of them; with more than one source, or any imported, this.
export const PROCEDURES = 'Procedures';

/**
 * The Build tab's name: the source's name when every library procedure comes from one source (indexLibrary()'s
 * `source`) and none is imported, else *Procedures*. library: lib.procedures; imported: how many are imported.
 */
export function tabName(library, imported) {
  const ids = new Set(library.map((b) => b.source?.id ?? null));
  return !imported && ids.size === 1 && !ids.has(null) ? library[0].source.name : PROCEDURES;
}

// How many sources the start card names before it says "a written procedure" and lists them underneath.
const NAMED_SOURCES = 3;
const SOURCE_CHARS = 40;
const orList = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);

/**
 * The words that offer a procedure when a flow is started, from where the procedures are: { label, more }. The
 * sources are named after "in", so no article has to suit a name nobody here chose: "Start from a procedure in
 * Ocelot or Leopard". With more sources than NAMED_SOURCES, or none named, "Start from a written procedure",
 * and more lists them. library: lib.procedures (each with its source); imported: how many are imported.
 */
export function startLabel(library, imported) {
  const names = bySource(library).filter((g) => g.source).map((g) => [...String(g.source.name).trim()].slice(0, SOURCE_CHARS).join('')).filter(Boolean);
  const unnamed = library.some((b) => !b.source);
  if (!names.length || names.length > NAMED_SOURCES || unnamed) {
    const more = names.length > NAMED_SOURCES ? `From ${names.slice(0, NAMED_SOURCES).join(', ')} and ${names.length - NAMED_SOURCES} more` : '';
    return { label: 'Start from a written procedure', more };
  }
  return { label: `Start from a procedure in ${orList(names)}${imported ? ', or one you imported' : ''}`, more: '' };
}

/**
 * Library procedures grouped by source, in order of the sources' names, then those with no source:
 * [{ source: { id, name } | null, items }]. items: the list's own entries, each with its `source`.
 */
export function bySource(list) {
  const groups = [...Map.groupBy(list, (b) => b.source?.id ?? null)].map(([id, items]) => ({ source: id === null ? null : items[0].source, items }));
  return groups.sort((a, b) => (!a.source) - (!b.source) || (a.source && b.source ? a.source.name.localeCompare(b.source.name) : 0));
}

// ------------------------------------------------------------------ groups: procedures listed together

// A procedure names its group by id; the library names the groups once, in library.json's `groups`:
// { [id]: { name } }, checked by the sync (lib/library-sync.js groupsErrors()).
export const MAX_GROUP_NAME = 120;
/** Is this an id a group may have? The same rule as a procedure's id. */
export const isGroupId = (id) => typeof id === 'string' && ID.test(id);
/** A group's name as library.json gives it, trimmed, or null when it has none it may use. */
export const groupName = (g) => (isObj(g) && isText(g.name) && chars(g.name.trim()) <= MAX_GROUP_NAME ? g.name.trim() : null);

/**
 * A procedure's group, { id, name }, or null when it has none: named by groups (library.json's), or else by its
 * id, as a source folder that isn't named is shown by the folder's name.
 */
export function groupOf(doc, groups = {}) {
  if (!isObj(doc) || !isGroupId(doc.group)) return null;
  const named = isObj(groups) && Object.hasOwn(groups, doc.group) ? groupName(groups[doc.group]) : null;
  return { id: doc.group, name: named ?? doc.group };
}

/**
 * A list of procedures with each group's together: the groups first, in order of their names, each with its
 * procedures in order of theirs; then those with no group, in the list's order. Each entry of the list has its
 * `group` (groupOf()) and its `doc`. [{ group: { id, name }, items } | { group: null, item }], items being the
 * list's own entries.
 */
export function byGroup(list) {
  const name = (b) => String(b.doc?.name ?? '');
  const groups = new Map();
  const rest = [];
  for (const b of list) {
    if (!b.group) rest.push({ group: null, item: b });
    else groups.set(b.group.id, [...(groups.get(b.group.id) || []), b]);
  }
  const sorted = [...groups.values()].map((items) => ({ group: items[0].group, items: [...items].sort((a, b) => name(a).localeCompare(name(b))) }))
    .sort((a, b) => a.group.name.localeCompare(b.group.name) || a.group.id.localeCompare(b.group.id));
  return [...sorted, ...rest];
}

// ------------------------------------------------------------------ on this computer

// How many procedures may be imported on this computer: the library is the place for more.
export const MAX_IMPORTED = 200;
// A file's name as a message shows it.
const fileName = (name) => [...String(name ?? '')].slice(0, 80).join('') || 'The file';
const named = (doc) => `${doc.name}${doc.version ? ` version ${doc.version}` : ''}`;

/**
 * Procedure files opened on this computer (Build, the procedures’ tab, Import a procedure…), added to the imported
 * list, storage's `procedures: [{ id, doc, file, importedAt }]`. files: [{ name, text }]. Each is read with
 * readProcedure(); one with errors says why and isn't kept. One id is kept once: a file whose id is already
 * there replaces it, in its place, and says so. At most MAX_IMPORTED are kept. Pure: returns the new list and, for each file in order,
 * { file, ok, text, id?, warnings? }.
 */
export function addImported(list, files, at) {
  const next = [...list];
  const results = [];
  for (const { name, text } of files) {
    const file = fileName(name);
    const read = typeof text === 'string' ? readProcedure(text) : { errors: ["The file isn't text"] };
    if (read.errors.length) {
      results.push({ file, ok: false, text: `${file} isn't kept: ${read.errors[0]}${read.errors.length > 1 ? ` (and ${read.errors.length - 1} more)` : ''}` });
      continue;
    }
    const { doc, warnings } = read;
    const i = next.findIndex((b) => b.id === doc.id);
    if (i < 0 && next.length >= MAX_IMPORTED) {
      results.push({ file, ok: false, text: `${file} isn't kept: this computer already has ${MAX_IMPORTED} imported procedures, the most it keeps. Remove one first, or ask for it to be put in the library.` });
      continue;
    }
    const said = i < 0 ? `Imported ${named(doc)}` : `Replaced ${named(next[i].doc)} with ${doc.version ? `version ${doc.version}` : `the copy in ${file}`}`;
    const entry = { id: doc.id, doc, file, importedAt: at };
    if (i < 0) next.push(entry); else next[i] = entry;
    results.push({ file, ok: true, id: doc.id, text: said, warnings });
  }
  return { list: next, results };
}

/** The imported list without this procedure. Throws when it isn't there. */
export function removeImported(list, id) {
  if (!list.some((b) => b.id === id)) throw new Error('That procedure is no longer on this computer');
  return list.filter((b) => b.id !== id);
}

/**
 * The address of a procedure's system on this computer, storage's `procedureSystems: { [systemId]: address }`,
 * set by the person (Use the current page, or an address). Only the address's site and path are kept (as a
 * flow's form address is), never its query or fragment, which may hold a case's values. An empty address
 * forgets it. Pure: returns the new map. Throws on a system id a procedure can't have, or an address that isn't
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

/**
 * A system's address from the page in the tab: the site and the path up to the first part with a digit in it, the
 * part that names a record (a case, a tenancy), which isn't the system's but one person's: kept, it would hold
 * their reference on this computer and open their record in every case of the flow. A page with none is kept
 * whole (http://localhost:8787/demo/cm/index.html); /demo/harbour/tenancy-HH-37571.html is /demo/harbour/.
 */
export function systemAddressFromTab(address) {
  let url;
  try { url = new URL(address); } catch { return address; }
  const parts = url.pathname.split('/');
  const at = parts.findIndex((part) => /\d/.test(part));
  return `${url.origin}${at < 0 ? url.pathname : `${parts.slice(0, at).join('/')}/`}`;
}

/** The address kept for a system, or null. */
export const systemAddress = (map, systemId) => (Object.hasOwn(map || {}, systemId) ? map[systemId] : null);

// ------------------------------------------------------------------ written from a description

/** Where a procedure the ✦ request wrote from the person's description came from, as flow.procedure.from keeps it. */
export const DESCRIBED = 'described';
// A placeholder for a value the redaction hid, in the AI's answer: the procedure gets what kind of value it was,
// never the value. A procedure must have no personal data in it.
const PLACEHOLDER = /<redacted:([a-z_]+)\|[^<>]*>/g;
const unhide = (s) => s.replace(PLACEHOLDER, (m, cat) => `[${cat.replace(/_/g, ' ')}]`);
const scrubbed = (v) => (typeof v === 'string' ? unhide(v) : Array.isArray(v) ? v.map(scrubbed) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubbed(x)])) : v);

/** An id for a procedure written from a description, from the flow's name: `described-rent-arrears-help`. */
export function describedId(name) {
  const slug = String(name || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${DESCRIBED}-${slug || 'flow'}`.slice(0, 40).replace(/-+$/, '');
}

/**
 * The procedure the ✦ request wrote from a description (lib/ai/tasks.js, 'procedure'), as a procedure file has
 * it: the answer's systems, values and steps, with the person's name for the flow, an id from it, and a
 * placeholder the AI copied becoming the kind of value it hid. Then validateProcedure(), as an imported file is
 * checked: { doc, errors, warnings }; a doc with errors is never used.
 */
export function procedureFromAnswer(answer, { name }) {
  const a = isObj(answer) ? scrubbed(answer) : {};
  const title = nameFrom(String(name || a.name || 'Described flow'), LIMITS.name);
  const doc = {
    schema: SCHEMA, id: describedId(title), name: title, version: '',
    ...(isText(a.summary) ? { summary: nameFrom(a.summary, 200) } : {}),
    ...(isText(a.intro) ? { intro: cutTo(a.intro.trim(), LIMITS.intro) } : {}),
    ...(Array.isArray(a.systems) && a.systems.length ? { systems: a.systems } : {}),
    ...(Array.isArray(a.values) && a.values.length ? { values: a.values } : {}),
    steps: Array.isArray(a.steps) ? a.steps : [],
  };
  const { errors, warnings } = validateProcedure(doc);
  return { doc, errors, warnings };
}
