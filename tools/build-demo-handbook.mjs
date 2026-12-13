// The Northshire Handbook (demo/handbook/): the fictional council's portal of procedures, where every step of every
// procedure has a page, and so an address, of its own. It is made from the demo library's procedures
// (demo/library/procedures/northshire-handbook/), the source the library names *Northshire Handbook*, and each
// step's `url` there is its page here: a flow made from a procedure offers the caseworker the step they're on,
// and Visualise the step chosen.
//
//   handbook/index.html                     every procedure
//   handbook/<procedure>/index.html         a procedure: what it is for, and its steps
//   handbook/<procedure>/<step>.html        a step: its words, what it reads, fills, checks or sends, its answers
//                                           and where each leads, and the step after it
//
// Called by tools/build-demo-systems.mjs, whose page() and esc() it uses. Pure: the same procedures give the same pages.
import { readFileSync, readdirSync } from 'node:fs';
import { KINDS, deriveWords, flattenSteps, kindOf, whenWords } from '../extension/lib/procedures.js';
import { itemWords } from '../extension/lib/lists.js';
import { esc, page, uk } from './build-demo-systems.mjs';

/** Where the demo's procedures are, and the address the handbook is served at by `pnpm demo`. */
export const PROCEDURES_DIR = new URL('../demo/library/procedures/northshire-handbook/', import.meta.url);
export const HANDBOOK = 'http://localhost:8787/demo/handbook/';

/** A step's address in the handbook: the `url` its procedure gives it. */
export const stepAddress = (procedureId, stepId) => `${HANDBOOK}${procedureId}/${stepId}.html`;

/** The demo library's procedures, by name. */
export function handbookProcedures(dir = PROCEDURES_DIR) {
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')))
    .sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
}

// Plain text as paragraphs, its line breaks kept.
const paras = (text) => String(text).split(/\n{2,}/).map((p) => `<p>${esc(p).replaceAll('\n', '<br>')}</p>`).join('\n  ');

/**
 * Each step's place: its number in reading order, the decisions and answers it is under, and where the procedure
 * goes after it (the next step on its branch, or after the decision the branch is under; null at the end).
 */
function places(doc) {
  const flat = flattenSteps(doc);
  const out = new Map(flat.map(({ step, path }, i) => [step.id, { step, path, n: i + 1, after: null }]));
  const walk = (steps, after) => steps.forEach((s, i) => {
    const next = i + 1 < steps.length ? steps[i + 1].id : after;
    out.get(s.id).after = next;
    if (kindOf(s) === 'decide') for (const a of s.answers) walk(a.steps || [], next);
  });
  walk(doc.steps, null);
  return out;
}

const stepLink = (at, id, words = null) => (id ? `<a href="${esc(id)}.html">${esc(words || `Step ${at.get(id).n}`)}</a>` : '<a href="index.html">the end of the procedure</a>');

function stepPage(doc, at, { step, path, n, after }) {
  const values = new Map((doc.values || []).map((v) => [v.id, v.name]));
  const systems = new Map((doc.systems || []).map((s) => [s.id, s.name]));
  const kind = kindOf(step);
  // A value for each item (procedure 2 each): said, as the caseworker notes one for each.
  const each = (id) => (doc.values || []).find((v) => v.id === id)?.each;
  const list = (ids) => `<ul>${ids.map((id) => `<li>${esc(values.get(id) || id)}${each(id) ? ` <i>(one for each ${esc(itemWords(each(id)))})</i>` : ''}</li>`).join('')}</ul>`;
  const parts = [];
  if (path.length) {
    parts.push(`<p class="meta">Only when: ${path.map((x) => `${stepLink(at, x.step, at.get(x.step).step.text)} <b>${esc(x.answer)}</b>`).join(', then ')}</p>`);
  }
  parts.push(paras(step.text));
  if (typeof step.system === 'string' && systems.has(step.system)) parts.push(`<p><b>System:</b> ${esc(systems.get(step.system))}</p>`);
  if (kind === 'read' && step.reads?.length) parts.push(`<h2>Note</h2>${list(step.reads)}`);
  if (kind === 'fill' && step.fills?.length) parts.push(`<h2>Fill in</h2>${list(step.fills)}`);
  if (kind === 'note' && typeof step.notes === 'string') parts.push(`<p><b>Write down:</b> ${esc(values.get(step.notes) || step.notes)}</p>`);
  if (kind === 'check' && step.check) {
    const c = step.check;
    const money = (doc.values || []).find((v) => v.id === c.value)?.type === 'money';
    const num = (x) => (money ? `£${x.toLocaleString('en-GB')}` : String(x));
    const how = 'below' in c ? `less than ${num(c.below)}` : 'above' in c ? `more than ${num(c.above)}` : `“${c.equals}”`;
    parts.push(`<p><b>Check:</b> ${esc(values.get(c.value) || c.value)} is ${esc(how)}</p>`);
  }
  if (kind === 'wait' && Number.isInteger(step.days)) parts.push(`<p><b>Wait:</b> ${step.days} days, then carry on with the next step.</p>`);
  // A value this step writes down that can be worked out: how.
  for (const id of kind === 'note' && typeof step.notes === 'string' ? [step.notes] : []) {
    const v = (doc.values || []).find((x) => x.id === id);
    if (v?.derive !== undefined) parts.push(`<p><b>Worked out:</b> ${esc(deriveWords(v.derive, (x) => values.get(x) || x))}.</p>`);
  }
  if (kind === 'email' && step.email) {
    const e = step.email;
    parts.push(`<div class="template"><dl>${[['To', e.to], ['Cc', e.cc], ['Subject', e.subject]].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${e.body ? `<p>${esc(e.body).replaceAll('\n', '<br>')}</p>` : ''}</div>`);
  }
  if (kind === 'decide') {
    // An answer that goes back: after its own steps, back to an earlier step to do the steps from there again.
    const where = (a) => (a.steps?.length ? `go to ${stepLink(at, a.steps[0].id)}${a.back ? `, then back to ${stepLink(at, a.back)}` : ''}` : a.back ? `go back to ${stepLink(at, a.back)}` : `go to ${stepLink(at, after)}`);
    // An answer worked out from values: what makes it that answer; the one without, otherwise.
    const worked = step.answers.some((a) => a.when !== undefined);
    const why = (a) => (!worked ? '' : a.when === undefined ? ' (otherwise)' : ` (when ${esc(whenWords(a.when, (id) => values.get(id) || id))})`);
    parts.push(`<h2>Answers</h2><ul class="answers">${step.answers.map((a) => `<li><b>${esc(a.answer)}</b>${why(a)}: ${where(a)}</li>`).join('')}</ul>`);
  } else {
    parts.push(`<p class="next">Then go to ${stepLink(at, after)}.</p>`);
  }
  const body = `<nav aria-label="Breadcrumb"><p class="breadcrumbs"><a href="../index.html">Procedures</a> › <a href="index.html">${esc(doc.name)}</a> › Step ${n}</p></nav>
<section class="panel step" id="step" data-step="${esc(step.id)}">
  <h1><span class="step-no">Step ${n}.</span> ${esc(KINDS[kind].label)}</h1>
  ${parts.join('\n  ')}
</section>`;
  return page({ file: `handbook/${doc.id}/${step.id}.html`, system: 'handbook', title: `${doc.name}: step ${n}`, body });
}

function contentsPage(doc, at) {
  const list = (steps) => `<ol class="steps">${steps.map((s) => {
    const { n } = at.get(s.id);
    const back = (a) => (a.back ? ` Then go back to <a href="${esc(a.back)}.html">step ${at.get(a.back).n}</a>.` : '');
    const answers = kindOf(s) === 'decide' ? `<ul>${s.answers.map((a) => `<li><b>${esc(a.answer)}</b>${a.steps?.length ? `${list(a.steps)}${back(a)}` : a.back ? `:${back(a)}` : ': carry on'}</li>`).join('')}</ul>` : '';
    return `<li value="${n}"><a href="${esc(s.id)}.html">Step ${n}</a> · ${esc(KINDS[kindOf(s)].label)} · ${esc(s.text.split('\n')[0])}${answers}</li>`;
  }).join('')}</ol>`;
  const updated = doc.source?.updated || doc.version || '';
  const body = `<nav aria-label="Breadcrumb"><p class="breadcrumbs"><a href="../index.html">Procedures</a> › ${esc(doc.name)}</p></nav>
<section class="panel" id="top">
  <h1>${esc(doc.name)}</h1>
  <p class="meta">${updated ? `Last updated ${uk(updated)} · ` : ''}${at.size} steps</p>
  ${doc.summary ? `<p>${esc(doc.summary)}</p>` : ''}
  ${doc.intro ? paras(doc.intro) : ''}
</section>
<section class="panel" id="steps">
  <h2>Steps</h2>
  ${list(doc.steps)}
</section>`;
  return page({ file: `handbook/${doc.id}/index.html`, system: 'handbook', title: doc.name, body });
}

function homePage(docs) {
  const body = `<section class="panel" id="procedures">
  <h1>Procedures</h1>
  <p>The Housing Support Team’s procedures, a page for every step. Link to a step’s own page when you write a note or a guide.</p>
  <table>
    <thead><tr><th scope="col">Procedure</th><th scope="col">What it is for</th><th scope="col">Steps</th></tr></thead>
    <tbody>
${docs.map((d) => `      <tr><td><a href="${esc(d.id)}/index.html">${esc(d.name)}</a></td><td>${esc(d.summary || '')}</td><td class="num">${flattenSteps(d).length}</td></tr>`).join('\n')}
    </tbody>
  </table>
</section>`;
  return page({ file: 'handbook/index.html', system: 'handbook', title: 'Procedures', body });
}

/**
 * Every page of the handbook, { 'handbook/…': html }. Throws if a procedure's step has a url other than its page
 * here, or none, so the procedures and the handbook can't drift apart.
 */
export function handbookFiles(docs = handbookProcedures()) {
  const files = { 'handbook/index.html': homePage(docs) };
  for (const doc of docs) {
    const at = places(doc);
    for (const p of at.values()) {
      const want = stepAddress(doc.id, p.step.id);
      if (p.step.url !== want) throw new Error(`${doc.id}: step ${p.step.id}'s url is ${p.step.url ? JSON.stringify(p.step.url) : 'missing'}, not its handbook page, ${want}`);
      files[`handbook/${doc.id}/${p.step.id}.html`] = stepPage(doc, at, p);
    }
    files[`handbook/${doc.id}/index.html`] = contentsPage(doc, at);
  }
  return files;
}
