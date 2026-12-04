// Blueprints: a written procedure in a form Power Loader can read (docs/plans/blueprints.md). A blueprint is
// text only: steps in plain language, each of a kind, and the values the procedure talks about. It never
// starts a case and adds no hosts or site rules. Pure functions, no browser APIs.

import { TYPES } from './fields.js';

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

/**
 * The kinds of step this version knows: the words the panel uses, the step's own keys with their checks, and
 * the line that describes the kind to the assistant. Adding a kind is a new entry here (*Adding kinds later*).
 */
export const KINDS = {
  visit: { label: 'Go to', keys: { system }, prompt: 'visit: go somewhere, or click something by its name or description, on a system' },
  read: { label: 'Read', keys: { system, reads: valueList('reads', 'reads') }, prompt: 'read: take the values in `reads` from what is on screen, on a system' },
  note: { label: 'Write down', keys: { notes }, prompt: 'note: the caseworker writes something down or makes a judgement, the value in `notes`' },
  check: { label: 'Check', keys: { check }, prompt: 'check: confirm something holds; `check` gives a value and a constant it must be below, above or equal to' },
  decide: { label: 'Decide', keys: { answers }, prompt: 'decide: a question with two or more answers, and the steps for each answer' },
  fill: { label: 'Fill in', keys: { system, fills: valueList('fills', 'fills') }, prompt: 'fill: put the values in `fills` into a form, on a system' },
  email: { label: 'Email', keys: { email }, prompt: 'email: send an email; `to` and `cc` are who the procedure says, in words' },
  other: { label: 'Other', keys: {}, prompt: 'other: a step the conversion did not place; the person decides what it becomes' },
};

const STEP_KEYS = ['id', 'kind', 'text'];
const TOP_KEYS = ['schema', 'id', 'name', 'version', 'summary', 'tags', 'source', 'systems', 'intro', 'values', 'steps'];

/** The kind a step is treated as: its own when this version knows it, otherwise `other`. */
export const kindOf = (step) => (Object.hasOwn(KINDS, step.kind) ? step.kind : 'other');

// ------------------------------------------------------------------ validation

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
