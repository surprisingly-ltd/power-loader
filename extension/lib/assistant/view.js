// What the assistant reads (docs/plans/procedures.md, *Context*): the procedure as numbered text, a view of
// the draft flow, and the library's fields, flows and context notes, each as the text of a file in its filesystem.
// The flow's view is its structure only, the person's work: page names and roles, address shapes, field keys,
// labels and types, which procedure steps are where, conditions and rules. Never an address's ids, an email's
// recipients or words, a page's instructions or a template's selectors. Pure functions.
import { coverage, flattenSteps, groupOf, kindOf, KINDS } from '../procedures.js';
import { ROLES, journeyOf, keysOf, validateFlow } from '../flows.js';
import { conditionsOf } from '../journey.js';
import { pathShape } from '../ai/snapshot.js';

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
 * The procedure as numbered text, with each step's id, kind, system and values, and the values with their types.
 * source: the name of the library's source it comes from (indexLibrary()), if it has one. group: its group, named
 * by the library (groupOf()), if it has one, with others: the library's other procedures in it, [{ id, name }].
 */
export function procedureText(doc, { source = '', group = groupOf(doc), others = [] } = {}) {
  const names = new Map((doc.values || []).map((v) => [v.id, v.name]));
  const systems = new Map((doc.systems || []).map((s) => [s.id, s]));
  const val = (id) => `${names.get(id) ?? id} (${id})`;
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
  flattenSteps(doc).forEach(({ step, path }, i) => {
    const pad = '  '.repeat(path.length);
    const under = path.length ? ` [only when ${path.map((p) => `${p.step} is ${quote(p.answer)}`).join(' and ')}]` : '';
    const kind = kindOf(step);
    const parts = [`${pad}${i + 1}. ${step.id} · ${kind}${kind !== step.kind ? ` (${step.kind})` : ''}${under}: ${step.text}`];
    if (Object.hasOwn(KINDS[kind].keys, 'system') && systems.has(step.system)) parts.push(`${pad}   on ${systems.get(step.system).name} (${step.system})`);
    if (Array.isArray(step.reads) && step.reads.length) parts.push(`${pad}   reads ${step.reads.map(val).join(', ')}`);
    if (Array.isArray(step.fills) && step.fills.length) parts.push(`${pad}   fills ${step.fills.map(val).join(', ')}`);
    if (typeof step.notes === 'string') parts.push(`${pad}   writes down ${val(step.notes)}`);
    if (isObj(step.check)) {
      const how = ['below', 'above', 'equals'].find((k) => k in step.check);
      parts.push(`${pad}   checks ${val(step.check.value)}${how ? ` is ${how} ${JSON.stringify(step.check[how])}` : ''}`);
    }
    if (kind === 'decide') {
      parts.push(`${pad}   answers: ${step.answers.map((a) => quote(a.answer)).join(', ')}`);
      for (const a of step.answers) if (typeof a?.back === 'string') parts.push(`${pad}   ${quote(a.answer)} then goes back to ${a.back}, to do the steps from there again`);
    }
    lines.push(...parts);
  });
  if ((doc.values || []).length) {
    lines.push('', '## Values', '');
    for (const v of doc.values) lines.push(`- ${v.id}: ${v.name}${v.type ? ` (${v.type})` : ''}${v.note ? `. ${v.note}` : ''}`);
  }
  return `${lines.join('\n')}\n`;
}

const conditionText = (flow, w) => {
  const label = w.field === 'ref' ? 'the case reference' : flow.fields[w.field]?.label || w.field;
  return w.is === 'equals' ? `${label} (${w.field}) is ${quote(w.value)}` : `${label} (${w.field}) is ${w.is}`;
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
      : p.role === 'guide' ? (p.url ? 'its address is set' : 'no address') : 'nothing to make';
    lines.push(`  ${state}${p.drafted ? '; as drafted' : '; changed by the person'}`);
    if (when.length) lines.push(`  needed only when ${when.map((w) => conditionText(flow, w)).join(' and ')}${p.step?.whenBy === 'ai' ? ' (proposed by you)' : ''}`);
    for (const r of p.form?.rules || []) {
      const how = ['below', 'above', 'equals', 'before', 'after'].find((k) => k in r);
      if (how) lines.push(`  rule: ${r.field} ${how} ${JSON.stringify(r[how])}${r.procedure ? ` (from ${r.procedure})` : ''}`);
    }
  }
  lines.push('', '## Fields', '');
  for (const [key, f] of Object.entries(flow.fields)) {
    const bound = f.bound === 'typed' ? 'typed by the caseworker' : isObj(f.bound) ? `bound to ${quote(f.bound.label)} on ${f.bound.page}` : f.manual ? 'typed by the caseworker' : 'not bound yet';
    lines.push(`- ${key}: ${quote(f.label)}${f.type ? ` (${f.type})` : ''}${f.options ? `, options ${f.options.map(quote).join(', ')}` : ''}; ${bound}${f.procedure ? `; from ${f.procedure}` : ''}`);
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
  library: 'the flow’s files don’t pass the library’s checks', 'background-off': 'reading pages in the background is turned off',
};

// What each level of check is called to the model. A page on a route no case has taken yet is neither.
export const LEVEL_WORD = { error: 'problem', warn: 'warning', todo: 'not visited yet' };

/**
 * The flow's checks as the flow builder lists them (validateFlow()): each with its level, its code and where it is,
 * so the assistant can fix what its tools can and tell the person how to fix the rest.
 */
export function checksView(flow) {
  let issues;
  try { issues = validateFlow(flow); } catch { return ['The checks can’t be worked out now: the flow builder lists them.']; }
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
