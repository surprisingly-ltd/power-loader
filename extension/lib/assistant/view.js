// What the assistant reads (docs/plans/procedures.md, *Context*): the procedure as numbered text, a view of
// the draft flow, and the library's fields, flows and context notes, each as the text of a file in its filesystem.
// The flow's view is its structure only, the person's work: page names and roles, address shapes, field keys,
// labels and types, which procedure steps are where, conditions and rules. Never an address's ids, an email's
// recipients or words, a page's instructions or a template's selectors. Pure functions.
import { coverage, deriveWords, flattenSteps, groupOf, kindOf, KINDS, messWarnings, whenWords } from '../procedures.js';
import { ROLES, journeyOf, keysOf, validateFlow } from '../flows.js';
import { conditionsOf } from '../journey.js';
import { conditionText as inWords, deriveText } from '../logic.js';
import { pathShape } from '../ai/snapshot.js';
import { itemWords } from '../lists.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const quote = (s) => `“${String(s ?? '').replace(/\s+/g, ' ').trim()}”`;

/**
 * An address as its shape: the host, the path's first part as pathShape() keeps it (a part with a digit, or a long
 * one, is {id}), and every later part as {part}, keeping a file's extension: a part without a digit can still be
 * someone's name (/people/maria-kowalska). The person sees the shape before it is sent.
 */
export function addressShape(url) {
  try {
    const u = new URL(url);
    const segs = pathShape(u.pathname).split('/');
    const out = segs.map((seg, i) => {
      if (i < 2 || !seg) return seg;
      const ext = /\.[a-z]{2,5}$/i.exec(seg)?.[0] || '';
      return `{part}${ext}`;
    });
    return `${u.protocol}//${u.host}${out.join('/')}`;
  } catch { return ''; }
}

/**
 * What an answer that goes back loses (procedure-loops.md, *A case*: newest wins): the values read again between the
 * step gone back to and the answer's last step that a step after them fills, sends or checks. Going back to read a
 * new balance is what it is for; going back for the next of several (each person in a household) keeps only the
 * last. { values, by: step ids } or null. flat: flattenSteps(); i: the decision's index there.
 */
function newestOnly(flat, i, answer, doc) {
  const from = flat.findIndex((x) => x.step.id === answer.back);
  if (from < 0) return null;
  const branch = (x) => x.path.some((p) => p.step === flat[i].step.id && p.answer === answer.answer);
  const last = Math.max(i, ...flat.map((x, j) => (branch(x) ? j : -1)));
  // A value for each item (each, lib/lists.js) adds a row each time instead: nothing of it is lost.
  const listed = new Set((Array.isArray(doc?.values) ? doc.values : []).filter((v) => isObj(v) && typeof v.each === 'string').map((v) => v.id));
  const read = new Set(flat.slice(from, last + 1).flatMap((x) => (kindOf(x.step) === 'read' && Array.isArray(x.step.reads) ? x.step.reads : [])).filter((v) => !listed.has(v)));
  const values = new Set();
  const by = new Set();
  for (const { step } of flat.slice(last + 1)) {
    const e = kindOf(step) === 'email' && isObj(step.email) ? `${step.email.subject || ''} ${step.email.body || ''}`
      : kindOf(step) === 'document' && isObj(step.document) ? `${step.document.markdown || ''} ${step.document.filename || ''}` : '';
    const uses = [...(kindOf(step) === 'fill' && Array.isArray(step.fills) ? step.fills : []), ...[...e.matchAll(/\{(\w+)\}/g)].map((m) => m[1]),
      ...(kindOf(step) === 'check' && isObj(step.check) ? [step.check.value] : [])].filter((v) => read.has(v));
    for (const v of uses) { values.add(v); by.add(step.id); }
  }
  return values.size ? { values: [...values], by: [...by] } : null;
}

/**
 * The procedure as numbered text, with each step's id, kind, system and values, and the values with their types.
 * source: the name of the library's source it comes from (indexLibrary()), if it has one. group: its group, named
 * by the library (groupOf()), if it has one, with others: the library's other procedures in it, [{ id, name }].
 */
// only: a Set of step ids, to give only those steps (a graph's stretch), numbered as in the whole procedure, and only
// the values they use.
export function procedureText(doc, { source = '', group = groupOf(doc), others = [], only = null } = {}) {
  const names = new Map((doc.values || []).map((v) => [v.id, v.name]));
  const systems = new Map((doc.systems || []).map((s) => [s.id, s]));
  const val = (id) => `${names.get(id) ?? id} (${id})`;
  const eachOf = new Map((doc.values || []).filter(isObj).map((v) => [v.id, v.each]));
  const lines = [`# ${doc.name} (procedure ${doc.id}${doc.version ? `, version ${doc.version}` : ''}${source ? `, from ${source}` : ''})`, ''];
  if (group) {
    const also = others.length ? `, with ${others.map((o) => `${o.name} (${o.id})`).join(', ')}` : '';
    lines.push(`Group: ${group.name} (${group.id}), the related procedures its library lists together${also}`, '');
  }
  if (doc.summary) lines.push(doc.summary, '');
  if (systems.size) {
    lines.push('## Systems', '');
    for (const s of systems.values()) lines.push(`- ${s.name} (${s.id})${s.hint ? `: ${s.hint}` : ''}`);
    lines.push('');
  }
  lines.push('## Steps', '');
  const flat = flattenSteps(doc);
  if (only) lines.push(`Only the steps of the stretch being grounded: ${only.size} of ${flat.length}, numbered as in the whole procedure. A page's file under /flow/pages/ gives the words of the steps on it.`, '');
  flat.forEach(({ step, path }, i) => {
    if (only && !only.has(step.id)) return;
    const pad = '  '.repeat(path.length);
    const under = path.length ? ` [only when ${path.map((p) => `${p.step} is ${quote(p.answer)}`).join(' and ')}]` : '';
    const kind = kindOf(step);
    const parts = [`${pad}${i + 1}. ${step.id} · ${kind}${kind !== step.kind ? ` (${step.kind})` : ''}${under}: ${step.text}`];
    if (Object.hasOwn(KINDS[kind].keys, 'system') && systems.has(step.system)) parts.push(`${pad}   on ${systems.get(step.system).name} (${step.system})`);
    if (Array.isArray(step.reads) && step.reads.length) parts.push(`${pad}   reads ${step.reads.map(val).join(', ')}`);
    if (Array.isArray(step.fills) && step.fills.length) parts.push(`${pad}   fills ${step.fills.map(val).join(', ')}`);
    if (typeof step.notes === 'string') parts.push(`${pad}   writes down ${val(step.notes)}`);
    if (kind === 'wait' && Number.isInteger(step.days)) parts.push(`${pad}   waits ${step.days} days; the steps after it are done then`);
    // An email's words are never shown (they can hold anything), only whether the procedure gives them, and the values
    // they use: given, they are the procedure's, and the flow sends them as written.
    if (kind === 'email') {
      const words = isObj(step.email) ? ['subject', 'body'].filter((k) => typeof step.email[k] === 'string' && step.email[k].trim()) : [];
      // Only the procedure's values and the case reference: any other {name} in the words is the words'.
      const uses = [...new Set(words.flatMap((k) => [...step.email[k].matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].filter((id) => id === 'ref' || names.has(id));
      parts.push(words.length
        ? `${pad}   its ${words.join(' and ')} are written in the procedure${uses.length ? `, with ${uses.map((id) => (id === 'ref' ? 'the case reference' : val(id))).join(', ')}` : ''}: the flow sends them as written`
        : `${pad}   the procedure gives it no words: you write its subject and body with the person`);
    }
    // A document's words likewise: only whether the procedure gives them, and the values they use.
    if (kind === 'document') {
      const words = isObj(step.document) && typeof step.document.markdown === 'string' && step.document.markdown.trim() ? step.document.markdown : '';
      const uses = [...new Set([...`${words} ${step.document?.filename || ''}`.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].filter((id) => id === 'ref' || id === 'today' || names.has(id));
      parts.push(words
        ? `${pad}   its words are written in the procedure${uses.length ? `, with ${uses.map((id) => (id === 'ref' ? 'the case reference' : id === 'today' ? 'today' : val(id))).join(', ')}` : ''}: the flow makes it as written`
        : `${pad}   the procedure gives it no words: you write them with the person`);
    }
    if (isObj(step.check)) {
      const how = ['below', 'above', 'equals'].find((k) => k in step.check);
      parts.push(`${pad}   checks ${val(step.check.value)}${how ? ` is ${how} ${JSON.stringify(step.check[how])}` : ''}`);
    }
    // A graph (version 3): where the route goes on to, and where it ends.
    if (typeof step.next === 'string') parts.push(`${pad}   then goes on to ${step.next}`);
    if (step.end === true) parts.push(`${pad}   the route ends after it`);
    // A graph's loop closed by a plain step: back every time; a decision in the loop is how a case leaves it.
    if (kind !== 'decide' && typeof step.back === 'string') parts.push(`${pad}   then goes back to ${step.back} every time, to do the steps from there again`);
    // Values the route sets as a case passes (a graph's): never read from a page, and decisions may be worked out from them.
    const setsWords = (sets) => sets.filter((x) => isObj(x)).map((x) => `${val(x.value)} to ${JSON.stringify(x.to)}`).join(', ');
    if (kind !== 'decide' && Array.isArray(step.sets) && step.sets.length) parts.push(`${pad}   sets ${setsWords(step.sets)}: the flow sets it, the caseworker doesn’t read it`);
    if (kind === 'decide') {
      parts.push(`${pad}   answers: ${step.answers.map((a) => quote(a.answer)).join(', ')}`);
      for (const a of step.answers) if (typeof a?.next === 'string') parts.push(`${pad}   ${quote(a.answer)} then goes on to ${a.next}`);
      for (const a of step.answers) if (Array.isArray(a?.sets) && a.sets.length) parts.push(`${pad}   ${quote(a.answer)} sets ${setsWords(a.sets)}`);
      // Worked out from values read before it: what makes each answer, the one without a when the otherwise.
      if (step.answers.some((a) => a?.when !== undefined)) {
        for (const a of step.answers) parts.push(`${pad}   ${quote(a.answer)} ${a?.when === undefined ? 'otherwise' : `when ${whenWords(a.when, val)}`} (worked out; the caseworker can change it)`);
      }
      for (const a of step.answers) {
        if (typeof a?.back !== 'string') continue;
        parts.push(`${pad}   ${quote(a.answer)} then goes back to ${a.back}, to do the steps from there again`);
        const kept = newestOnly(flat, i, a, doc);
        if (kept) parts.push(`${pad}   each time, a case keeps only the newest of the values read again, ${kept.values.map(val).join(', ')}, and ${kept.by.join(', ')} later ${kept.by.length > 1 ? 'use' : 'uses'} only those`);
        // The values for each item read again add a row each time (a list in the case).
        const rows = [...new Set(flat.slice(flat.findIndex((x) => x.step.id === a.back), i + 1).flatMap((x) => (kindOf(x.step) === 'read' && Array.isArray(x.step.reads) ? x.step.reads : [])))].filter((id) => typeof eachOf.get(id) === 'string');
        if (rows.length) parts.push(`${pad}   each time, a case adds a row of ${rows.map(val).join(', ')} (one for each ${itemWords(eachOf.get(rows[0]))}): a list, kept whole`);
      }
    }
    lines.push(...parts);
  });
  const used = only ? new Set(flat.filter(({ step }) => only.has(step.id)).flatMap(({ step }) => [...(step.reads || []), ...(step.fills || []), ...(typeof step.notes === 'string' ? [step.notes] : [])])) : null;
  const values = (doc.values || []).filter((v) => !used || used.has(v.id));
  if (values.length) {
    lines.push('', '## Values', '');
    for (const v of values) lines.push(`- ${v.id}: ${v.name}${v.type ? ` (${v.type})` : ''}${typeof v.each === 'string' ? `, one for each ${itemWords(v.each)} (a list: a row each)` : ''}${v.derive !== undefined ? `, worked out: ${deriveWords(v.derive, val)}` : ''}${v.note ? `. ${v.note}` : ''}`);
  }
  // What the checks say about how the procedure is written (steps out of order, one value under two names, work away
  // from the computer…): the procedure's own words, never a value of a case. Only those: the other checks' warnings
  // (a value no step uses…) are the flow builder's to show.
  const warnings = only ? [] : messWarnings(doc);
  if (warnings.length) lines.push('', '## Warnings', '', 'What the checks on the procedure say. Ask the person about each before you ground the steps it names.', '', ...warnings.map((w) => `- ${w}`));
  return `${lines.join('\n')}\n`;
}

const conditionText = (flow, w) => {
  const label = (k) => `${k === 'ref' ? 'the case reference' : flow.fields[k]?.label || k} (${k})`;
  if (!w || typeof w.field !== 'string' || !['equals', 'missing', 'present'].includes(w.is)) return inWords(w, flow.fields, label);
  return w.is === 'equals' ? `${label(w.field)} is ${quote(w.value)}` : `${label(w.field)} is ${w.is}`;
};

/** The draft as the assistant sees it: its pages in the caseworker's order, its fields, and where each procedure step is. */
export function flowView(flow) {
  const doc = isObj(flow.procedure?.doc) ? flow.procedure.doc : null;
  const lines = [`# The draft flow ${quote(flow.name)} (flow ${flow.id})`, ''];
  lines.push('## Pages, in the caseworker’s order', '');
  for (const p of journeyOf(flow)) {
    const when = conditionsOf(p.step?.when);
    lines.push(`- ${p.id} · ${ROLES[p.role] || p.role}: ${quote(p.name)}`);
    if (Array.isArray(p.procedure) && p.procedure.length) lines.push(`  steps: ${p.procedure.join(', ')}`);
    if (p.url) lines.push(`  address: ${addressShape(p.url) || '(not a web address)'}`);
    // Only a page to clip and a form have a template to make; a page to visit has an address or doesn't need one.
    const state = ['input', 'output'].includes(p.role) ? (p.draft ? `made${p.draft.tested?.ok ? ', tested' : ''}; finds ${keysOf(p).join(', ') || 'nothing yet'}` : 'not made yet')
      : p.role === 'guide' ? (p.url ? 'its address is set' : 'no address')
        : p.role === 'external' ? `copied to ${String(p.external?.system || '').trim() || 'an external application'}: ${(p.external?.fields || []).join(', ') || 'no values yet'}` : 'nothing to make';
    lines.push(`  ${state}${p.drafted ? '; as drafted' : '; changed by the person'}`);
    if (when.length) lines.push(`  needed only when ${when.map((w) => conditionText(flow, w)).join(' and ')}${p.step?.whenBy === 'ai' ? ' (proposed by you)' : ''}`);
    for (const r of p.form?.rules || []) {
      const how = ['below', 'above', 'equals', 'before', 'after'].find((k) => k in r);
      if (how) lines.push(`  rule: ${r.field} ${how} ${JSON.stringify(r[how])}${r.procedure ? ` (from ${r.procedure})` : ''}`);
    }
  }
  lines.push('', '## Fields', '');
  for (const [key, f] of Object.entries(flow.fields)) {
    const bound = f.derive !== undefined ? `worked out: ${deriveText(f.derive, flow.fields, (k) => k)}` : f.bound === 'typed' ? 'typed by the caseworker' : isObj(f.bound) ? `bound to ${quote(f.bound.label)} on ${f.bound.page}` : f.manual ? 'typed by the caseworker' : 'not bound yet';
    lines.push(`- ${key}: ${quote(f.label)}${f.type ? ` (${f.type})` : ''}${f.options ? `, options ${f.options.map(quote).join(', ')}` : ''}${typeof f.each === 'string' ? `, one for each ${itemWords(f.each)} (a list: a row each; a form fills it in every row of a table)` : ''}; ${bound}${f.procedure ? `; from ${f.procedure}` : ''}`);
  }
  if (doc) {
    const cov = coverage(flow, doc);
    lines.push('', '## Where each procedure step is', '');
    for (const s of cov.steps) {
      const pl = s.place;
      const where = !pl ? 'not in the flow yet' : pl.type === 'page' ? `its own page ${pl.pageId}${pl.condition ? ` (condition ${pl.condition})` : ''}`
        : pl.type === 'instructions' ? `a line in ${pl.pageId}’s instructions` : pl.type === 'field' ? `the field ${pl.key}`
          : pl.type === 'rule' ? `a rule on ${pl.key}, on ${pl.pageIds.join(', ')}` : 'not needed';
      lines.push(`- ${s.id}: ${where}`);
    }
  }
  lines.push('', '## Checks (as the flow builder lists them)', '', ...checksView(flow));
  return `${lines.join('\n')}\n`;
}

// Checks whose words can hold what the view never shows (an address, a person's details in a template, an email's
// words, a library file's error): the assistant is told only which check it is and where.
const CHECK_ABOUT = {
  leaks: 'a person’s details appear in its template', blocked: 'the site rules block it', 'blocked-some': 'the site rules block some of its pages',
  'fetch-address': 'an address to fetch is wrong', 'link-bad': 'a link’s address is wrong', 'email-bad': 'its email has a {name} that isn’t a field',
  'document-bad': 'its document has no words or Word or Excel template, or has a {name} that isn’t a field',
  library: 'the flow’s files don’t pass the library’s checks', 'background-off': 'reading pages in the background is turned off',
};

// What each level of check is called to the model. A page on a route no case has taken yet is neither.
export const LEVEL_WORD = { error: 'problem', warn: 'warning', todo: 'not visited yet' };

/**
 * The flow's checks as the flow builder lists them (validateFlow()): each with its level, its code and where it is,
 * so the assistant can fix what its tools can and tell the person how to fix the rest.
 */
// pages: only the checks on these pages, and those on no page (a graph's stretch, flowfiles.js graphScope()).
export function checksView(flow, { pages = null } = {}) {
  let issues;
  try { issues = validateFlow(flow); } catch { return ['The checks can’t be worked out now: the flow builder lists them.']; }
  if (pages) {
    const all = issues.length;
    issues = issues.filter((i) => !i.pageId || pages.has(i.pageId));
    if (!issues.length) return [all ? 'No problems and no warnings on these pages. Other pages have some: the flow builder lists them.' : 'No problems and no warnings.'];
  }
  if (!issues.length) return ['No problems and no warnings: every page is made and tested, and every value a form needs is gathered.'];
  return issues.slice(0, 40).map((i) => {
    const where = [i.pageId ? `page ${i.pageId}` : '', i.key ? `field ${i.key}` : ''].filter(Boolean).join(', ');
    const words = Object.hasOwn(CHECK_ABOUT, i.code) ? CHECK_ABOUT[i.code] : String(i.text).replace(/\s+/g, ' ').trim();
    return `- ${LEVEL_WORD[i.level] ?? 'warning'} ${i.code}${where ? ` (${where})` : ''}: ${words}`;
  }).concat(issues.length > 40 ? [`- and ${issues.length - 40} more`] : []);
}

/** The library's files below /library/: its fields, its flows (each as the assistant's view of a flow) and its context notes. */
export function libraryFiles(lib, flows = []) {
  if (!lib) return {};
  const out = { '/library/fields.json': `${JSON.stringify(lib.fields || {}, null, 2)}\n` };
  for (const { path, flow } of flows) out[`/library/flows/${path.replace(/^flows\//, '').replace(/\.flow\.json$/, '')}.md`] = flowView(flow);
  for (const c of lib.context || []) out[`/library/${c.path}`] = c.text;
  return out;
}
