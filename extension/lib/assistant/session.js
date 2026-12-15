// The assistant (docs/plans/procedures.md, *The assistant*): one conversation about one flow, on
// the aquarium harness, run in the sidebar's Build view only while the person has it open. This module is the
// configuration: the model and its transport (the assistant's fetch, never the global one), the tools, the
// filesystem, the ledger and the check on every request. Everything that needs the person or the browser comes
// through `host` (sidebar/assistant.js; a scripted one in the tests), so the whole conversation runs in Node with
// the real bundle and a fake gateway.
import { approve, prepare } from '../ai/boundary.js';
import { checkToolCalling } from '../ai/client.js';
import { assistantAllowed, ASSISTANT_OFF_TEXT } from '../ai/settings.js';
import { checkAllowed } from '../policy.js';
import { WHOLE_AFTER, WHOLE_BEFORE, detect, effectiveSettings } from '../privacy-detect.js';
import { isAddress, linkPatterns } from '../journey.js';
import { exampleResults } from '../link-preview.js';
import { escapeRe } from '../pii.js';
import { leaksIn } from '../drafts.js';
import { ROLES, externalSystems, isBackPage as goesBack, isWaitPage, keysOf, pageOf, patternLeaks, patternsOf, renamePage, testCurrent, validateFlow } from '../flows.js';
import { canonical } from '../hash.js';
import { CHARS_PER_TOKEN, REQUEST_SHARE, START_SHARE, donePages, headOf, meteredFetch, trimReads } from './context.js';
import { DESCRIBED, LIMITS, addressFromSystem, confirmVisits, externalWords, flattenSteps, groupOf, markExternal, useSystemAddress } from '../procedures.js';
import { createLedger, checkRequest, placeholdersIn, Refused } from './ledger.js';
import { LEVEL_WORD, addressShape, procedureText, libraryFiles } from './view.js';
import { INDEX, PATTERNS_PATH, changesOf, decisionFieldsOf, flowFiles, graphScope, flowIndex, flowPathOf, pagePath, pageValues, routeMark, twinOf } from './flowfiles.js';
import { closedBackend, filesBackend, norm, notesBackend } from './fs.js';
import { noteProblem, ordersIn, otherNotes, systemNotePath } from './notes.js';
import { OPERATIONS, Refusal, offPlan, personalKinds, setLinks, setPatternOp, stepsOff, systemOf, tag, triedText, tryLink, writeSteps } from './tools.js';
import { foreignIn, knownHosts } from './addresses.js';

// A step that goes back to an earlier one (docs/plans/procedure-loops.md): the person's, with no page to open or make.
// A step that goes back, or waits: no page to open or make, and the person's to change in the Flow builder.
const isBackPage = (p) => goesBack(p) || isWaitPage(p);
const backWhy = (p) => `${tag(p.id)} ${isWaitPage(p) ? `waits ${p.wait.days} days` : 'goes back to an earlier step'}: it has no page to open, and the person makes and changes it in the Flow builder`;

export { Refusal };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const FILE_TOOLS = ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'grep'];
const WRITES = ['write_file', 'edit_file'];
// Calls that change the flow or the person's tab: run one at a time, in the order they were made, so a template is
// made before the tab moves to the next page asked for in the same turn.
const IN_ORDER = [...WRITES, 'open_page', 'make_template', 'ask_user'];
// Work that may outlast Stop (the person's answer, a page's test): given up on when the turn is stopped.
function untilStopped(work, signal) {
  if (!signal) return work;
  if (signal.aborted) { Promise.resolve(work).catch(() => {}); return Promise.reject(signal.reason); }
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
const within = (dir, p) => p === dir || p.startsWith(`${dir}/`);
const BUILTINS = { js: false, task: false, todos: false, files: true };
// What a flow is, compared for Undo: without when it was last saved.
const flowState = (f) => { const { updated, ...rest } = f; return JSON.stringify(rest); }; // eslint-disable-line no-unused-vars

/**
 * The placeholders the person put in a part, each with the text it stands for: worked out from the part as written
 * and as sent, so files and views made later from the same words keep them out too.
 */
export function redactionsOf(original, sent) {
  const tokens = sent.match(/<redacted:[^<>]{1,200}>/g) || [];
  if (!tokens.length) return [];
  const chunks = sent.split(/<redacted:[^<>]{1,200}>/g);
  const out = [];
  let at = original.indexOf(chunks[0]) + chunks[0].length;
  tokens.forEach((token, i) => {
    const next = chunks[i + 1];
    const end = next ? original.indexOf(next, at) : original.length;
    if (end > at) out.push({ text: original.slice(at, end), token });
    at = end + (next?.length || 0);
  });
  return out.filter((r) => r.text.trim()).sort((a, b) => b.text.length - a.text.length);
}
// A placeholder already in a text, as sent (<…>) or as a view shows one (‹…›): never scrubbed into again.
const PLACEHOLDER = /([<‹]redacted:[^<>‹›]{1,200}[>›])/;
/**
 * Replaces, in a text, each redacted value by its placeholder: as a whole value (not inside a longer word or
 * number), the longest first, and never inside a placeholder. A value of fewer than 3 letters or digits (a "6" in
 * "Customer messages (6)") identifies no one and isn't learnt: replaced everywhere, it would take every step
 * number, count and page id the assistant reads with it.
 */
// The kind of value a placeholder stands for: <redacted:person_name|…> → person_name.
const kindOf = (token) => /^[<‹]redacted:([a-z_]+)/.exec(String(token || ''))?.[1] || '';
export function scrubWith(redactions) {
  const tokens = new Map();
  // whole: a value the preview also let in as written inside longer words ("Employment", a redacted cell, in the label
  // "Employment status"): replaced only where it is a whole value (a line, a cell), never inside a label.
  const whole = new Map();
  for (const r of redactions) {
    if (r.text.replace(/[^\p{L}\p{N}]/gu, '').length < 3) continue;
    if (!tokens.has(r.text)) tokens.set(r.text, r.token);
    whole.set(r.text, (whole.get(r.text) ?? true) && !!r.whole);
  }
  if (!tokens.size) return (text) => String(text);
  const alt = (keep) => [...tokens.keys()].filter((t) => whole.get(t) === keep).sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const res = [
    alt(false) && new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt(false)})(?![\\p{L}\\p{N}])`, 'gu'),
    alt(true) && new RegExp(`${WHOLE_BEFORE}(?:${alt(true)})${WHOLE_AFTER}`, 'gu'),
  ].filter(Boolean);
  const once = (text, re) => String(text).split(PLACEHOLDER).map((part, i) => (i % 2 ? part : part.replace(re, (m) => tokens.get(m)))).join('');
  return (text) => res.reduce(once, String(text));
}

/** A payload with synthetic text, for the tool-calling check (as Test the connection sends it). */
const synthetic = (text) => approve(prepare({ purpose: 'test', parts: [{ id: 't', kind: 'text', text }], compose: (s) => [{ role: 'user', content: s.t }] },
  { known: [], patterns: [], settings: effectiveSettings(), model: { ready: true, required: false } }));

/**
 * Is there tool calling? The check kept for this connection, or, when it was never checked, the check itself,
 * sent through the assistant's own fetch and kept (host.saveToolCalling). Resolves { ok, why? }.
 */
export async function ensureToolCalling(host, config) {
  const kept = await host.toolCalling();
  if (kept) return kept;
  // config.send: the checked fetch the check's own requests go through (config.fetch may speak for aquarium's SDK).
  const result = await checkToolCalling(synthetic('Call the report tool with the word OK.'), config, { fetchFn: config.send || config.fetch });
  await host.saveToolCalling(result, config);
  return result;
}

/**
 * A conversation with the assistant about the flow flowId. bundle: aquarium (extension/vendor/aquarium.js). host:
 *   config()              assistantConfig() afresh: throws when the assistant is off or the connection can't be used
 *   policy()              the policy now, checked again before every request
 *   toolCalling(), saveToolCalling(result, config)   the kept tool-calling check
 *   flow(), updateFlow(fn)                           the flow from storage, and a change to it (fn may throw)
 *   library()             { lib, flows: [{ path, flow }] } or null
 *   systems()             procedureSystems: { system id: address }
 *   notes                 { all(), put(path, text), remove(path) }; scan(text): the privacy model's spans, or []
 *   preview(request, { browser, tab, page })   redacted on this computer and approved: an approved payload or null.
 *                         With browser (a page read from the tab, page: its text as pageText() gave it) the person sees
 *                         it first, on the page itself where it can be (sidebar/look.js), else in the redaction preview
 *                         (lib/ai/boundary.js previewBeforeSend); anything else (the procedure, the
 *                         flow, notes, library files, what they typed or answered) goes as the settings redact it (approveUnseen)
 *   tab(), pageText(tab), readAllowed(url)           the page in the tab, read on this computer, and the site rules
 *   askUser({ question, options, multiple, answerTo })   { chosen: [options as shown], answer: their own words } or null
 *   askOpen({ request, page, system })   the person opens a page in their tab and says so: true, or null when they
 *                         skip it. With system (its first page, while no address for it is known here), their tab also
 *                         says where the system is, kept on this computer: { address }
 *   makeTemplate(pageId)  the page's ✦ template request (its own preview) and test: { found, test: { ok, failed } }
 *   modelReady()          whether the on-device privacy model is ready; confirmNote(path, text): without it, the
 *                         person sees a note before it is kept (true to keep it)
 *   caseOpen()            whether a case is open: the assistant does nothing while one runs, unless it is
 *                         grounding a route with that case (route.caseId, as caseOpen() returns its id)
 *   setCaseValue(k, v)    grounding with a case: the answer the person gave at a decision, put into the case
 *   onEvent(event)        what to show: { type: 'message' | 'tool' | 'change' | 'call' | 'usage' | 'refused' | 'failure' | 'error' | 'wait' | 'done', … } (wait: { seconds }, the endpoint was busy and the request is sent again after)
 * systemPrompt: prompts/assistant.md. resumed: an earlier conversation on the flow ended unfinished (the
 * sidebar closed); the start says so, and that the draft holds what it changed. route: grounding one route with a
 * case (docs/plans/per-case-grounding.md), { answers: [{ field, value }], the case's answers so far, caseId }.
 * request: what the person typed to start with (change a step, add steps): the start leads with it, and the
 * conversation does that rather than ground the flow, so no route is grounded and no page is locked; Undo covers
 * what it changes. Not with resumed or route.
 */
// "4", "4 and 14", "4, 14 and 15".
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
// What a yes to a change question does, for the person, from offPlan(): a short line, and the steps in the
// procedure's own words, the pages and the fields for under ⓘ. Shown on this computer only.
export function changeShown(plan) {
  const n = (xs, one, many) => (xs.length === 1 ? one : many);
  const steps = plan.steps.filter((x) => !plan.already.includes(x.number));
  const parts = plan.to === 'manually'
    ? [`the caseworker does ${n(steps, 'step', 'steps')} ${listed(steps.map((x) => x.number))} manually, on ${n(plan.pages, 'a page', `${plan.pages.length} pages`)} to visit with no address`]
    : [`${n(steps, 'step', 'steps')} ${listed(steps.map((x) => x.number))} ${n(steps, 'is', 'are')} left out`,
      ...(plan.pages.length ? [`${n(plan.pages, '1 page goes', `${plan.pages.length} pages go`)}`] : []),
      ...(plan.changed.length ? [`${n(plan.changed, '1 page changes', `${plan.changed.length} pages change`)}`] : []),
      ...(plan.fields.length ? [`${n(plan.fields, '1 field goes', `${plan.fields.length} fields go`)}`] : [])];
  return {
    summary: `If you say yes, ${parts.join('; ')}.`,
    steps: steps.map((x) => `${x.number}. ${x.text}`),
    pages: [...plan.pages],
    changed: [...plan.changed],
    fields: [...plan.fields],
    to: plan.to,
  };
}

// The start's first line when the person typed what they want: the prompt's "A request at the start" says the rest.
const ASKED = 'I have something I’d like you to do on this flow, which may be built already. Do what I ask here, and only that, then end your turn; don’t go on to ground the rest of the flow unless I ask:';

export function createSession({ bundle, host, flowId, systemPrompt, resumed = false, route = null, request = '' }) {
  const asked = resumed || route ? '' : String(request || '').trim();
  const { Type, defineTool, text, configureAgent, resetAgent, runTurn } = bundle;
  const ledger = createLedger();
  const history = [];
  const changes = []; // what the assistant changed, newest last, for Undo: { tool, said, plain, before, after }
  const lookedAt = new Map(); // page id → its snapshot, /tab/<page>.txt: the text the person let in from the tab
  // page id → { url, texts }: each view of a page at one address, in turn (a tab of it opened, then another: the
  // labels of both can be bound). Opened at another address, it starts again.
  const views = new Map();
  const VIEWS_KEPT = 3; // a record's three tabs, say: what the template request sees of the page (look.js); a value bound is on the one open (makePage)
  const EARLIER = '--- Above: the page as it is now. Below: how it looked before, at the same address (another of its tabs or parts open) ---';
  const confirmed = new Map(); // system id → the address the person set or confirmed in this conversation
  const previewed = new Map(); // library file → its text as let in
  const notesSeen = new Map(); // note → its text as let in (the start, a preview, or the assistant's own write)
  const allowedCalls = new Set(); // file tool calls the session let run: only their results are registered
  const notesWritten = new Map(); // note → the text the assistant wrote to it in this conversation
  const flowLines = new Map(); // a line of /flow/flow.md as it is now (scrubbed) → the line as the person let it in
  const redactions = []; // what the person redacted in any preview let in: kept out of everything registered later
  const pinned = {};
  // The route being grounded: the case's answers so far, and those the person gives as the assistant asks. Pages
  // made and tested (and visits with their address) when the conversation starts are locked: grounded for an
  // earlier route, they aren't changed by this one (decision 4).
  const grounding = {
    route: route ? { answers: (Array.isArray(route.answers) ? route.answers : []).filter((a) => isObj(a) && typeof a.field === 'string' && typeof a.value === 'string').map((a) => ({ field: a.field, value: a.value })), caseId: route.caseId || null } : null,
    locked: new Set(),
  };
  const lockable = (p) => (p.role === 'guide' ? !!p.url && !addressFromSystem(p) : ['input', 'output'].includes(p.role) && !!(p.draft && testCurrent(p.draft) && p.draft.tested?.ok));
  // A case open that isn't the one this conversation grounds a route with (caseOpen() gives its id, or true).
  const otherCaseOpen = async () => { const open = await host.caseOpen?.(); return !!open && !(grounding.route?.caseId && open === grounding.route.caseId); };
  // Pages to visit on this case's route, given only their system's address: the case goes through them, so the
  // address is theirs (docs/plans/visualise.md). Each change confirms them, as the route grows. With no case, only
  // those every case goes through: under no decision.
  // The decisions are worked out once for all the pages: for each page again, a big flow took over a second.
  const confirmRoute = (f) => {
    const decisions = decisionFieldsOf(f);
    return confirmVisits(f, f.pages.filter((p) => routeMark(f, p, { route: grounding.route || { answers: [] } }, decisions)?.mark === 'on').map((p) => p.id));
  };
  const lockedWhy = (id) => `${tag(id)} is made and tested for an earlier route, so it is locked: leave it as it is`;
  let scrub = (t) => t;
  let procedureSent = '';
  let startSteps = null; // the procedure steps of the stretch the conversation started with: what /procedure/procedure.md holds
  let flowSent = {}; // the files of /flow/ as the person has let them in
  let controller = null;
  let closed = false;
  let started = false;
  let endpoint = '';
  // The conversation's size, measured from each answer (context.js): the last request's tokens (what the next one
  // is at least), all sent and received, and whether old page reads are trimmed (once past the limit, for good).
  const usage = { context: 0, input: 0, output: 0, cached: 0, cacheWrite: 0, requests: 0, trimming: false, trimmed: 0 };
  // What the conversation cost, for the eval (tests/tools/assistant-drive.mjs): each request's tokens, and each tool
  // call by its name (and a file tool's path) and whether it was refused. Never a call's arguments or result.
  const perRequest = [];
  const calls = [];
  // Each make_template: its page, whether it passed, and what its request redacted, as counts by kind (metrics).
  const templates = [];
  const callsById = new Map();
  const refusedCall = (id, how) => { const c = callsById.get(id); if (c && !c.refused) c.refused = how; };
  let limits = { context: 200000, page: 8000 };
  const approvedPages = new Map(); // a page's address and text → the text as the person let it in: not asked again
  const threadId = `procedure-${flowId}-${Date.now()}`;
  const emit = (e) => { try { host.onEvent?.(e); } catch { /* the pane's drawing never stops the turn */ } };

  const doc = (flow) => (isObj(flow.procedure?.doc) ? flow.procedure.doc : null);
  // What the person redacted in a preview they let in (its text as written and as sent): from then on the same
  // words are replaced by the same placeholder in every tool result and file the assistant is given.
  const learn = (original, sent) => {
    // A value the same preview lets in as written too, inside longer words, is replaced only as a whole value.
    const plain = String(sent).split(PLACEHOLDER).filter((_, i) => i % 2 === 0).join(' ');
    // Never a person's detail (a name, an address…): only a reference, such as a table cell that is also a label word.
    redactions.push(...redactionsOf(String(original), String(sent)).map((r) => (kindOf(r.token) === 'reference' && leaksIn(plain, [r.text]).length ? { ...r, whole: true } : r)));
    redactions.sort((a, b) => b.text.length - a.text.length);
    scrub = scrubWith(redactions);
    ledger.setScrub(scrub);
  };
  // A one-part preview let in: its redactions learnt, and it admitted to the ledger. Returns the text as sent.
  const admitOne = (payload, original, source, label) => {
    learn(original, payload.messages[0].content);
    return ledger.admit(payload, source, label);
  };

  // ---------------------------------------------------------------- tools

  // A tool: its result registered in the ledger before the model sees it; a refusal said plainly; anything else
  // shown to the person, and the model told only that it failed. Nothing runs while a case is open.
  const tool = (name, description, parameters, run) => defineTool({
    name, label: name, description, parameters,
    execute: async (_id, args, signal) => {
      try {
        if (await otherCaseOpen()) throw new Refusal('A case is open: the assistant does nothing while a case runs');
        // Stop ends the turn at once: a tool still waiting (a page being tested, a page to open) is let go, and
        // what it says when it settles never reaches the conversation.
        const out = await untilStopped(run(args, signal), signal);
        emit({ type: 'tool', name, said: out, plain: plainWords(out, await host.flow().catch(() => ({}))) });
        return text(ledger.add('tool', name, out));
      } catch (e) {
        if (signal?.aborted) throw e;
        const refused = e instanceof Refusal;
        refusedCall(_id, refused ? 'tool' : 'failed');
        if (!refused) emit({ type: 'failure', name, error: e });
        else emit({ type: 'tool', name, said: e.message, plain: plainWords(e.message, await host.flow().catch(() => ({}))), refused: true });
        throw new Error(ledger.add('tool', name, refused ? e.message : `${name} didn’t work on this computer; the person has been told why`));
      }
    },
  });

  // What the person reads of what the model is told: the model is told ids and keys only (a page's name or a field's
  // label may be words the person typed since the start); the person reads page names, field labels and systems'
  // names for them.
  // pages: a page's id the model wrote bare in its own words (p-s4) is its name too.
  const plainWords = (said, ...rest) => {
    const pages = isObj(rest.at(-1)) && rest.at(-1).pages === true ? rest.pop().pages : false;
    const flows = rest;
    const names = new Map();
    const put = (k, v) => { if (typeof k === 'string' && k && !names.has(k)) names.set(k, v); };
    for (const f of flows) {
      for (const p of f.pages || []) put(p.id, `“${p.name}”`);
      for (const [k, fd] of Object.entries(f.fields || {})) put(k, fd.label || k);
      for (const sy of (isObj(f.procedure?.doc) && Array.isArray(f.procedure.doc.systems) ? f.procedure.doc.systems : [])) put(sy?.id, sy?.name || sy?.id);
    }
    // Only what the tools mark as an id or key (`p-s9`), in one pass, so a name put in is never itself replaced. What
    // the result goes on to tell the model to do next, naming a tool ("… (make_template) …"), isn't for the person.
    const text = pages ? String(said) : String(said).replace(/\.\s+[^.]*\([a-z]+(?:_[a-z]+)+\)[^.]*$/, '').replace(/the label you gave/g, 'the label');
    return text.replace(pages ? /`([^`\n]{1,80})`|(?<![\w-])(p-[\w-]{1,60})(?![\w-])/g : /`([^`\n]{1,80})`/g, (m, w, bare) => (typeof bare === 'string' ? names.get(bare) ?? bare : names.get(w) ?? w));
  };

  // A change to the flow, saved and kept for Undo: fn(flow) changes it and says what it did.
  // { named: 'before' }: the person reads the change with the pages' names as they were (a rename).
  // extra: more for the event, as the sidebar shows it (the pages a system marked external changed).
  const apply = async (name, fn, { named = 'after', extra = null } = {}) => {
    let said;
    let before;
    let after;
    await host.updateFlow((f) => {
      before = structuredClone(f);
      said = fn(f);
      confirmRoute(f);
      // A locked page, and the fields bound to it, stay as they were: the change is refused whole.
      for (const id of grounding.locked) {
        if (canonical(pageOf(before, id) || null) !== canonical(pageOf(f, id) || null)) throw new Refusal(lockedWhy(id));
        for (const [k, fd] of Object.entries(before.fields || {})) if (isObj(fd.bound) && fd.bound.page === id && canonical(fd) !== canonical(f.fields?.[k] || null)) throw new Refusal(`${tag(k)} is bound on ${tag(id)}, which is made and tested for an earlier route, so it is locked: leave it as it is`);
      }
      after = structuredClone(f);
    });
    const plain = named === 'before' ? plainWords(said, before, after) : plainWords(said, after, before);
    changes.push({ tool: name, said, plain, before, after });
    emit({ type: 'change', name, said, plain, ...(extra ? extra(after) : {}) });
    return said;
  };
  // A change by one of the operations (lib/assistant/tools.js).
  // What the on-device privacy model finds in words the assistant would keep in the flow (a label, a page's name):
  // a name or an address the patterns can't see (tools.js checks those). Dates are left, as there.
  // What the organisation wrote: this flow's own procedure, the library's files (its context, fields and flows). Not the
  // library's other procedures: an address or a name planted in one stays out of every other flow.
  const organisationText = (flow) => {
    const l = host.library();
    return [...(isObj(flow?.procedure?.doc) && flow.procedure.from !== DESCRIBED ? [JSON.stringify(flow.procedure.doc)] : []),
      ...(l ? Object.values(libraryFiles(l.lib, l.flows)) : [])];
  };
  // Words the assistant keeps in the flow (a label, a page's name) that may hold a name: without the on-device model
  // nothing finds one, so the person sees them first, as a note is shown (a word with a capital after the first).
  const wordsChecked = async (words, what) => {
    if (await host.modelReady?.()) return;
    if (!/\s[A-Z][a-z]/.test(` ${String(words).trim().replace(/^\S+/, '')}`)) return;
    if (!(await host.confirmWords?.(what, words))) throw new Refusal(`The person didn’t keep that ${what}: the on-device privacy model isn’t ready, so they check words that may hold a name. Use plainer words, without anyone’s name`);
  };
  // The words are checked as what they are, in a sentence that says so: alone, a word such as "Arrears" or "Tenancy"
  // reads to the model as a surname (it was refused as a label). Words of more than one are checked alone too, where
  // the model finds a name in "Kwame Green’s weekly income" that the sentence can hide.
  const modelFinds = async (text, what = 'label') => {
    const t = String(text).trim();
    const found = async (said, from = 0, to = said.length) => detect(said, { patterns: [], modelSpans: await host.scan?.(said).catch(() => []) || [] })
      .some((f) => f.category !== 'date' && f.start < to && f.end > from);
    const said = what === 'name' ? `A page of the flow is called “${t}”.` : `The page shows a value labelled “${t}”.`;
    const at = said.indexOf(`“${t}”`) + 1;
    return await found(said, at, at + t.length) || (/\s/.test(t) && await found(t));
  };
  const change = async (name, args) => {
    if (name === 'bind_value' && typeof args.label === 'string' && await modelFinds(args.label)) {
      throw new Refusal('That label holds what may be someone’s name or address, which a template must not carry and no other case’s page has: bind the value by the words around it that every case’s page shows');
    }
    if (name === 'bind_value' && typeof args.label === 'string') await wordsChecked(args.label, 'label');
    if (name === 'set_links') return linksChange(args);
    if (name === 'set_pattern' && args.pattern !== null) return patternChange(args);
    return apply(name, (f) => OPERATIONS[name](f, args, { lookedAt, systems: host.systems(), known: organisationText(f) }));
  };

  // A named pattern (tools.js setPatternOp()): checked on a copy, its examples against the values on this computer
  // (made up, so none may be a case's), the links that use it tried here; then the person's to approve, as links are.
  async function patternChange(args) {
    const flow = await host.flow();
    const format = (await host.formatHints?.()) || { on: true };
    const opts = () => ({ format, known: organisationText(flow) });
    const trial = structuredClone(flow);
    const said = setPatternOp(trial, args, opts());
    const samples = (await host.linkSamples?.()) || [];
    const values = [...new Set(samples.flatMap((x) => Object.values(x.vars || {}).map(String)))];
    if (patternLeaks({ patterns: { [args.name]: patternsOf(trial)[args.name] } }, values).length) throw new Refusal('That pattern holds a value from a case on this computer: its examples are made up, never a case’s. Nothing changed');
    const links = trial.pages.flatMap((p) => (p.step?.links || []).filter((l) => linkPatterns(l.url).includes(args.name)).map((l) => ({ ...l, page: p.name, tried: tryLink(trial, l, samples) })));
    const counts = links.map((l) => `“${l.label || 'a link'}”: ${triedText(l.tried)}`).join('; ');
    const reply = host.approvePattern ? await host.approvePattern({ name: args.name, pattern: patternsOf(trial)[args.name], examples: exampleResults(patternsOf(trial)[args.name]), links }) : { use: true };
    if (reply?.use) {
      await apply('set_pattern', (f) => setPatternOp(f, args, opts()));
      return `${said}. The person approved it${links.length ? `. Tried here: ${counts}` : ''}`;
    }
    if (reply?.edit) throw new Refusal('Nothing changed: the person is writing the pattern themselves, in the flow builder');
    const own = String(reply?.wrong || '').trim();
    if (!own) throw new Refusal(`Nothing changed: the person didn’t use it.${links.length ? ` Tried here: ${counts}` : ''}`);
    const payload = await host.preview({ purpose: 'assistant-answer', title: 'What’s wrong, as the assistant will see it', parts: [{ id: 'answer', label: 'What’s wrong', kind: 'text', text: own }], compose: (x) => [{ role: 'user', content: x.answer }] });
    if (!payload) throw new Refusal('Nothing changed: the person didn’t use it, and didn’t send their words');
    told.push(own);
    return `Nothing changed. The person says what’s wrong: ${admitOne(payload, own, 'answer', 'What’s wrong')}`;
  }

  // A step's links (tools.js setLinks()): checked on a copy first, so a link that can't be made is never shown; tried
  // on the addresses seen here (counts only go to the model); then the person's to approve on the card, with the real
  // values it was tried on, which stay on this computer. Use it, Edit (theirs, in the flow builder), or their words
  // on what's wrong, or a made-up example: either goes through the redaction preview like any answer.
  async function linksChange(args) {
    const flow = await host.flow();
    const format = (await host.formatHints?.()) || { on: true };
    const opts = () => ({ hosts: hostsOf(flow), format, known: organisationText(flow) });
    const trial = structuredClone(flow);
    const said = setLinks(trial, args, opts());
    const page = pageOf(trial, String(args.page));
    const samples = (await host.linkSamples?.()) || [];
    const links = (page.step?.links || []).map((l) => ({ ...l, tried: tryLink(trial, l, samples) }));
    const counts = links.filter((l) => l.url).map((l) => `“${l.label || 'a link'}”: ${triedText(l.tried)}`).join('; ');
    if (/are as they were$/.test(said)) return said;
    const reply = host.approveLinks ? await host.approveLinks({ page: page.id, name: page.name, links }) : { use: true };
    if (reply?.use) {
      const done = await apply('set_links', (f) => setLinks(f, args, opts()));
      return `${done}. The person approved ${links.length === 1 ? 'it' : 'them'}. Tried here: ${counts || 'nothing to try'}`;
    }
    if (reply?.edit) throw new Refusal('Nothing changed: the person is writing the links themselves, in the flow builder');
    const own = String(reply?.wrong || reply?.example || '').trim();
    if (!own) throw new Refusal(`Nothing changed: the person didn’t use ${links.length === 1 ? 'it' : 'them'}. Tried here: ${counts || 'nothing to try'}`);
    const what = reply.example ? 'A made-up example' : 'What’s wrong';
    const payload = await host.preview({ purpose: 'assistant-answer', title: `${what}, as the assistant will see it`, parts: [{ id: 'answer', label: what, kind: 'text', text: own }], compose: (x) => [{ role: 'user', content: x.answer }] });
    if (!payload) throw new Refusal('Nothing changed: the person didn’t use them, and didn’t send their words');
    told.push(own);
    return `Nothing changed. Tried here: ${counts || 'nothing to try'}. ${reply.example ? 'The person gave a made-up example (not from a case: a value, and the address it should give)' : 'The person says what’s wrong'}: ${admitOne(payload, own, 'answer', what)}`;
  }

  const tools = () => [
    tool('write_steps', `Write the flow's steps, when it has no procedure: what the person told you, structured as a procedure, each step of a kind. The steps are checked as a procedure is, and refused with each problem to fix. While no page is made, the flow is drafted from them again (its pages and fields), as a procedure's draft is; once a page is made, keep every step written before and add new ones, which you then place. Then /procedure/procedure.md is the steps. summary: one line on what the work is for. intro: what applies throughout, or leave it out. systems: each system the person names, { id, name, external? }: external: true for one the person says is an external application (a desktop app, outside the browser), whose pages Power Loader then makes steps the caseworker copies to and snips from. values: each thing the steps read, write down, check or fill, { id (camelCase), name, type (text, longtext, money, number, date, boolean, email, phone, postcode or nino; leave it out when unsure), note?, each? }; each: "<item>" (camelCase, such as householdMember) for a value there is one of for each of several (each person in the household's name and income): the case keeps a list, a row for each, and each round of the steps that go back for the next adds a row. steps: in the caseworker's order, ids s1, s2… across all of them, nested ones included, each { id, kind, text } plus its kind's keys: visit, read and fill: system (a system's id); read: reads (value ids); fill: fills (value ids); note: notes (one value id: a note of several values is a read); check: check, only with a constant ({ value, below | above: a number, for money or number; or equals: text }), else no check key (a check that stops the work when it fails is a decide, not a check); decide: answers, ${LIMITS.answers[0]} to ${LIMITS.answers[1]} of { answer, steps, back?, when? } (back: the id of an earlier step, at the decision's level or one it is under and not a decision, that the answer goes back to after its steps, for work done again until something holds, such as a reminder until they pay; when: what makes it this answer, worked out from values read before it: { value, above | below | atLeast | atMost: a number or another value's id } for money and number, { value, before | after | atLeast | atMost: a date "YYYY-MM-DD", "today" or another value's id } for dates, { value, equals: text }, a list of them all holding, or { any: [ … ] } for either … or; every answer has a when but one, the otherwise, and they never overlap); wait: days (1 to 365), for work done days or weeks later: the steps after it are that work; email: email { to, cc, subject, body } (who, in words; {valueId} puts a value in); document: a letter or other document the caseworker makes from the case, saves and sends themselves, document { markdown, filename } (its words in markdown, # headings, **bold**, - lists, | tables |, with {valueId} for a value, {ref} for the case reference and {today} for the day it is made; a line with a value with each is written once for each row; no web or email address; filename: what it is saved as, such as "{ref} decision letter"). A value may be worked out rather than read: derive { age: id } (an age from a date), { sum: [ids] } (a value with each adds up every row, on its own: { sum: ["memberIncome"] }), { addDays: [id or "today", days] }, { today: true }, { count: id } (how many rows have a value with each), { min: id } or { max: id } (its least or most), or a list of them, the first that can be worked out. A decision never compares a value with each: it compares one worked out from it. Never a person's details, an address or a page you haven't been told.`,
      Type.Object({ summary: Type.Optional(Type.String()), intro: Type.Optional(Type.String()), systems: Type.Optional(Type.Array(Type.Any())), values: Type.Optional(Type.Array(Type.Any())), steps: Type.Array(Type.Any()) }, { additionalProperties: false }), writeStepsTool),
    tool('open_page', 'Ask the person to open a page in their tab, and wait until they say it is open; then you see it. Use it for every page you need, rather than asking in a message: you never open, click or type into a page yourself. page: the drafted page it is (its id). request: what to open and how to reach it, in a sentence or two. On the first page of a system, the person’s tab also tells you where the system is (its address’s shape). The person may answer that the page’s system is an external application instead: you are told what Power Loader changed. Never ask for a page of an external application. A page not made yet is made from their tab. What you see is kept as /tab/<page>.txt.',
      Type.Object({ page: Type.String({ description: 'The drafted page’s id' }), request: Type.String() }, { additionalProperties: false }), openPage),
    tool('make_template', 'Make a page that is open in the tab, in one call: give it a name, bind its values, and make its template (the person checks the request, and the page is tested). name: a short, plain name in your own words. values: each value the procedure names that the page shows, by its key, with the page’s words next to it, exactly as you saw them (a value refused is said, and the others are still bound). On a page to clip, a value the page shows that the procedure doesn’t name is bound by a new key in camelCase (such as nationalInsuranceNumber): it is added to the flow as a field not from the procedure, which is unchanged. You are told what was done, how many fields the template found and whether the test passed.',
      Type.Object({ page: Type.String(), name: Type.Optional(Type.String()), values: Type.Optional(Type.Record(Type.String(), Type.String())) }, { additionalProperties: false }), makePage),
    tool('ask_user', `Ask the person something the procedure leaves out. options: answers to choose from (the person can always answer in their own words too). multiple: true when they may choose more than one. answerTo: where an email’s recipient goes, { page: an email page’s id, part: "to" or "cc" }, for a part the draft left empty: the person types the address, it stays on this computer and you are told only that it was set (no options with answerTo). change: to ask the person's yes to take steps out of the flow's pages, { steps: step ids, to: "manually" (work away from the computer, or on a system with no page: its page becomes one the caseworker does manually and marks done) or "notNeeded" (left out: off their pages, which go when empty, and their fields) }: ask in one plain question naming the steps (give no options: the person answers yes or no; under it Power Loader shows them which steps, pages and fields a yes changes), and on yes it is done.${grounding.route ? ' decision: when grounding a route with a case, the key of a decision’s field, to ask which answer this case takes there: the person chooses one of its answers (give no options), it goes into the case, and the pages on the route follow from it.' : ''}`,

      Type.Object({ question: Type.String(), options: Type.Optional(Type.Array(Type.String())), multiple: Type.Optional(Type.Boolean()), answerTo: Type.Optional(Type.Object({ page: Type.String(), part: Type.String() }, { additionalProperties: false })), change: Type.Optional(Type.Object({ steps: Type.Array(Type.String()), to: Type.String() }, { additionalProperties: false })), ...(grounding.route ? { decision: Type.Optional(Type.String()) } : {}) }, { additionalProperties: false }), askUser),
  ];

  // The steps the assistant writes, for a flow with no procedure (tools.js writeSteps()): the flow drafted from them,
  // or, once a page is made, steps added; then /procedure/procedure.md is them.
  async function writeStepsTool(args) {
    const said = await apply('write_steps', (f) => writeSteps(f, args, { systems: host.systems(), fields: host.library()?.lib?.fields || {}, known: organisationText(f), hosts: hostsOf(f) }));
    return `${said}\n${checksLeft(await host.flow())}`;
  }
  // /procedure/procedure.md: the procedure as the person let it in at the start, or the steps the assistant wrote,
  // as the flow has them now (so Undo takes them back too).
  const procedureFile = async () => {
    const f = await host.flow().catch(() => null);
    if (f?.procedure?.from === DESCRIBED && doc(f)) return scrub(procedureText(doc(f)));
    if (!procedureSent) return 'No steps yet: the flow has no procedure. Ask the person what you need to know, then write the steps with write_steps.';
    // Grounding a stretch at a time: what was let in at the start is the first stretch's steps. Once the stretch has
    // moved on, its pages' files hold their steps' words.
    const now = f && startSteps ? graphScope(f, grounding)?.steps : null;
    return now && [...now].some((id) => !startSteps.has(id)) ? `${procedureSent}\n\n[These are the steps of the first stretch, as the conversation started. The stretch has moved on since: each of its pages’ files under /flow/pages/ has its procedure steps’ words.]` : procedureSent;
  };

  // Where a system is, from the person's tab as they opened its first page: kept on this computer (the sidebar
  // did), given to the flow's pages for it, and its shape told to the model as the settings redact it.
  async function keepSystem(s, address) {
    const shape = `${s.name} is at ${addressShape(address)}`;
    const payload = await host.preview({ purpose: 'assistant-system', title: `Where ${s.name} is, as the assistant will see it`, parts: [{ id: 'shape', label: `${s.name}’s address, as its shape`, kind: 'text', text: shape }], compose: (x) => [{ role: 'user', content: x.shape }] });
    confirmed.set(s.id, address);
    await apply('open_page', (f) => {
      const before = new Set(f.pages.filter((p) => p.url).map((p) => p.id));
      useSystemAddress(f, s.id, address);
      const given = f.pages.filter((p) => p.url && !before.has(p.id)).map((p) => p.id);
      return `${tag(s.id)}’s address is kept${given.length ? `, and given to ${given.map(tag).join(', ')}` : ''}`;
    });
    if (!payload) return `The person kept where ${tag(s.id)} is on this computer and didn’t let you see its shape.`;
    return `${admitOne(payload, shape, 'answer', `Where ${s.name} is`)}.`;
  }

  // The hosts of the flow's systems: only those the person set or confirmed in this conversation (a remembered address
  // may be out of date), and its pages' addresses.
  const systemHosts = (flow) => {
    const hosts = new Set();
    for (const address of confirmed.values()) try { hosts.add(new URL(address).host); } catch { /* not an address */ }
    for (const p of flow.pages || []) if (p.url) try { hosts.add(new URL(p.url).host); } catch { /* not an address */ }
    return hosts;
  };
  // What the assistant shows the person (a page to open, a question) never sends them to a site that isn't one of
  // theirs (addresses.js): words on a page or in a procedure may ask it to ("ask them to sign in again at …").
  // Hosts the person named themselves, in a message or an answer.
  const told = [];
  const hostsOf = (flow) => knownHosts(flow, { systems: host.systems(), confirmed: [...confirmed.values()], orgText: organisationText(flow), told });
  const elsewhere = async (texts, flow) => {
    const hosts = hostsOf(flow);
    return texts.some((t) => typeof t === 'string' && foreignIn(t, hosts).length > 0);
  };
  const ELSEWHERE = 'It names a web address that isn’t one of the flow’s systems: the person reaches pages from their own systems. Say what to open and how to reach it in words';

  async function openPage({ page, request }, signal) {
    const r = ledger.restore(request);
    if (!r.ok) throw new Refusal('The request holds a placeholder this conversation didn’t issue');
    const flow = await host.flow();
    if (await elsewhere([r.value], flow)) throw new Refusal(ELSEWHERE);
    const p = pageOf(flow, page);
    if (!p) throw new Refusal('There is no page with that id in the flow: the pages are in /flow/flow.md');
    if (isBackPage(p)) throw new Refusal(backWhy(p));
    if (grounding.locked.has(p.id) && p.role !== 'guide') throw new Refusal(lockedWhy(p.id));
    const mark = routeMark(flow, p, grounding);
    if (mark?.mark === 'other' && mark.cut) throw new Refusal(`${tag(p.id)} is past where the flow stops for now: leave it, the caseworker carries on with the procedure from the stop`);
    if (mark?.mark === 'other') throw new Refusal(`${tag(p.id)} is on another route, not the one this case takes: leave it for a case that takes it`);
    // A visit with its address: nothing to see or make there, and the person needn't open it.
    if (p.role === 'guide' && p.url) throw new Refusal(`${tag(p.id)} is a page to visit and its address is set: it needs no opening. Open the page to clip or the form it leads to`);
    // The first page of a system, while no address for it is known here: the person's tab says where it is.
    const sid = doc(flow) ? systemOf(flow, p) : null;
    const s = sid ? (doc(flow).systems || []).find((x) => x.id === sid) : null;
    // An external application's pages are never opened: there is nothing in the browser to see.
    if (s && externalSystems(flow).includes(s.id)) throw new Refusal(`${tag(s.id)} is an external application, outside the browser: its pages can’t be opened. Power Loader made them steps the caseworker does by copying and snipping`);
    if (['external', 'scan', 'email', 'document'].includes(p.role)) throw new Refusal(`${tag(p.id)} is a step with no page to open (${ROLES[p.role]})`);
    const asks = s && !confirmed.has(s.id) && !p.url ? s : null;
    const reply = await host.askOpen({ request: plainWords(r.value, flow, { pages: true }), page, system: asks, of: s ? { id: s.id, name: s.name } : null });
    if (!reply) throw new Refusal('The person didn’t open the page');
    signal?.throwIfAborted();
    // The person says the system is an external application: Power Loader changes its pages, in its own words.
    if (reply.external === true && s) return markedExternal(s);
    let where = '';
    if (asks) {
      if (typeof reply.address !== 'string' || !reply.address) throw new Refusal(`The person didn’t say where ${tag(asks.id)} is`);
      where = `${await keepSystem(asks, reply.address)}\n\n`;
    }
    await takeSnapshot(page, signal);
    // A long page: its first lines now, the rest from its file. The file starts with what the page shows now.
    const seen = lookedAt.get(page);
    const head = headOf(seen, limits.page * CHARS_PER_TOKEN, `/tab/${page}.txt`);
    // The same page made and tested on another route: this one starts from it (decision B).
    const twin = twinOf(await host.flow(), p);
    const labels = twin ? Object.entries(pageValues(await host.flow(), twin)).filter(([, v]) => typeof v === 'string' && v !== 'typed' && !/^found by/.test(v)) : [];
    const from = twin ? `\n\n${tag(p.id)} is the same page as ${tag(twin.id)}, made and tested on another route: start from it. Make ${tag(p.id)} with make_template with the same values, if this page shows them: ${JSON.stringify(Object.fromEntries(labels))}. ${tag(twin.id)} stays as it is.` : '';
    return `${where}The page in the tab, for ${tag(page)}, as the person let you see it, kept as /tab/${page}.txt (${head.more || `${seen.split('\n').length} lines`}):\n\n${head.text}${from}`;
  }

  // A system the person says is an external application (the open-page card): its pages not made yet become steps
  // done there (lib/procedures.js markExternal()), as a change of the conversation's, so Undo takes it back. What
  // changed is told to the model in Power Loader's words, never the person's.
  async function markedExternal(s) {
    let res = null;
    const said = await apply('open_page', (f) => {
      res = markExternal(f, s.id);
      return `${tag(s.id)} is now an external application: ${externalWords(res)}`;
    }, { extra: (after) => ({ external: { system: s.name, pages: res.pages.map((x) => `${pageOf(after, x.id)?.name || x.id}: ${ROLES[x.to]}`), kept: res.kept.map((id) => pageOf(after, id)?.name || id) } }) });
    const lines = res.pages.map((x) => `- ${tag(x.id)}: ${ROLES[x.from]} → ${ROLES[x.to]}`);
    const kept = res.kept.length ? `\nMade from a tab already, so left as ${res.kept.length === 1 ? 'it is' : 'they are'}: ${res.kept.map(tag).join(', ')}.` : '';
    return `The person says ${said}.\n${lines.join('\n')}${kept}\nYou can’t open any page of ${tag(s.id)} again. What is still yours: the order of each external form’s fields (ask the person for the order of the boxes on the application’s screen when it isn’t clear, and set it with the page file’s fields key), and the other systems’ pages. Leave where each value is on a screenshot to the person: say so in your closing line.`;
  }

  // The page in the tab, for a drafted page: read on this computer, shown to the person whole, and kept as
  // /tab/<page>.txt until the page is opened again. Returns its text as the person let it in.
  async function takeSnapshot(page, signal) {
    const flow = await host.flow();
    if (!pageOf(flow, page)) throw new Refusal('There is no page with that id in the flow: the pages are in /flow/flow.md');
    const tab = await host.tab();
    if (!tab || !/^https?:/.test(tab.url || '')) throw new Refusal('The tab isn’t showing a web page: ask the person to open the page (open_page)');
    if (!systemHosts(flow).has(new URL(tab.url).host)) throw new Refusal('The tab isn’t on one of the flow’s systems: ask the person to open the page (open_page), saying how to reach it');
    if (!host.readAllowed(tab.url)) throw new Refusal('The site rules don’t let Power Loader read this page');
    const read = await host.pageText(tab);
    signal?.throwIfAborted();
    if (typeof read?.text !== 'string') throw new Refusal('Power Loader couldn’t read the page in the tab: ask the person to reload it, then ask again');
    // Its address's shape is the first line of what the person sees: nothing of it goes outside the preview.
    const original = `The page at ${addressShape(tab.url)}\n\n${read.text}`;
    // The whole page is let in once. The same page, unchanged, isn't asked about again.
    const known = `${tab.url}\u0000${original}`;
    let seen = approvedPages.get(known);
    if (seen === undefined) {
      const payload = await host.preview({ purpose: 'assistant-look', title: 'What the assistant will see of this page', parts: [{ id: 'page', label: 'The page in the tab', kind: 'text', text: original }], compose: (x) => [{ role: 'user', content: x.page }] }, { tab, browser: true, page: read.text });
      if (!payload) throw new Refusal('The person didn’t let you see the page');
      seen = admitOne(payload, original, 'look', 'A page in the tab');
      approvedPages.set(known, seen);
    }
    // The view now first, then the ones before it at the same address (another of its tabs open): at most three.
    const prev = views.get(page);
    const here = (u) => String(u).split('#')[0];
    const before = prev && here(prev.url) === here(tab.url) ? prev.texts.filter((t) => t !== seen).slice(0, VIEWS_KEPT - 1) : [];
    const texts = [seen, ...before];
    views.set(page, { url: tab.url, texts });
    lookedAt.set(page, [seen, ...before.map((t) => `${EARLIER}\n\n${t}`)].join('\n\n'));
    return seen;
  }

  // A page's name as drafted: from its step's words (cut), or its kind's name. Only those, or a name the assistant
  // gave, are the assistant's to change: never one the person typed.
  function draftedName(flow, p) {
    // Named by drafting and not changed by the person since (flows.js changed() clears drafted on their change): a
    // graph's own pages (Start, a decision's, a Go back) have no step whose words their name begins.
    if (p.nameBy === 'ai' || p.drafted === true) return true;
    const name = String(p.name || '').replace(/…$/, '').trim();
    const steps = doc(flow) ? flattenSteps(doc(flow)) : [];
    const ids = Array.isArray(p.procedure) ? p.procedure : [];
    return !name || Object.values(ROLES).includes(name)
      || steps.some(({ step }) => ids.includes(step.id) && String(step.text).replace(/\s+/g, ' ').trim().startsWith(name));
  }

  // Whether a name holds a value the person kept from the model: one they redacted at the start, or one of the page's
  // (the placeholders in what was let in of it, restored here). A template carries its page's name, and its test
  // fails on a value of the page in it.
  // Not a word the person let you see as written on the page: "Employment", a redacted cell of its History table, is
  // also the page's heading "Employment and income" and its label "Employment status", sent as written.
  const holdsKept = (page, n) => {
    const seen = lookedAt.get(page) || '';
    const plain = seen.split(PLACEHOLDER).filter((_, i) => i % 2 === 0).join(' ');
    // Each kept value with its kind, from its placeholder. Only a reference (a label word, "Employment") the page as
    // let in also shows as written is passed over; a person's detail (a name, an address…) never is.
    const kept = [...placeholdersIn(seen).map((t) => ({ r: ledger.restore(t), t })).filter(({ r }) => r.ok).map(({ r, t }) => ({ text: r.value, token: t })),
      ...redactions.filter((r) => scrubWith([{ ...r, whole: false }])(n) !== n)];
    const passed = (k) => ['reference', 'date'].includes(kindOf(k.token)) && leaksIn(plain, [k.text]).length > 0;
    const left = kept.filter((k) => !passed(k));
    return leaksIn(JSON.stringify(n), left.map((k) => k.text)).length > 0 || left.some((k) => scrubWith([{ ...k, whole: false }])(n) !== n);
  };

  // made: false, from a write to the page's file: not once its template is made, which carries the name and would
  // need the page open again to be tested.
  async function namePage({ page, name }, { made = true } = {}) {
    const flow = await host.flow();
    const p = pageOf(flow, page);
    if (!p) throw new Refusal('There is no page with that id in the flow');
    if (isBackPage(p)) throw new Refusal(backWhy(p));
    if (!made && p.draft) throw new Refusal(`${tag(p.id)}’s template is made, and carries its name: leave the name as it is (the person can change it in the Flow builder)`);
    const n = String(name).replace(/\s+/g, ' ').trim();
    if (placeholdersIn(n).length || /redacted:/i.test(n)) throw new Refusal('A page’s name holds no redacted value');
    if (n.length < 2 || n.length > 60) throw new Refusal('A page’s name is 2 to 60 characters: a few plain words');
    if (!draftedName(flow, p)) throw new Refusal(`The person named ${tag(p.id)} themselves: leave its name`);
    // A template carries its page's name, and its test fails on a value of the page in it: said now, not after a
    // template made and failed. The page's values are the placeholders in what was let in of it, restored here.
    if (personalKinds([n]).length || await modelFinds(n, 'name')) throw new Refusal('That name holds what may be someone’s details, which a template must not carry: name it in other, plainer words');
    await wordsChecked(n, 'name');
    if (holdsKept(p.id, n)) throw new Refusal('That name holds words the person kept from you (a value shown as <redacted:…>), which a template must not carry: name it in other, plainer words');
    if (p.name === n) return `${tag(page)} is already called that`;
    return apply('name_page', (f) => {
      const q = pageOf(f, page);
      const drafted = q.drafted;
      renamePage(q, n);
      q.nameBy = 'ai';
      // A drafted page the assistant names is still as drafted: it can still be merged.
      if (drafted) q.drafted = true;
      return `${tag(page)} is now called “${n}”`;
    }, { named: 'before' });
  }

  // A write to a page's or a field's file: the operations its changed keys stand for (flowfiles.js), run in turn,
  // each saved and kept for Undo under its own name. A refused binding is said and the others go on; any other
  // refused stops the rest. When nothing was done, the write is refused. Returns what was done, for its result.
  async function writeFlowFile(path, text) {
    const flow = await host.flow();
    const at = flowPathOf(path);
    const given = Object.hasOwn(flowSent, path) ? flowSent[path] : at?.kind === 'page' ? null : at?.kind === 'patterns' ? '' : undefined;
    if (at?.kind === 'page' && isBackPage(pageOf(flow, at.id))) throw new Refusal(backWhy(pageOf(flow, at.id)));
    if (given === undefined) throw new Refusal(at?.kind === 'field' ? 'There is no field with that key in the flow: the fields are in /flow/flow.md' : '/flow/ holds flow.md, pages/ and fields/: write a page’s or a field’s file');
    // A graph being grounded: only the stretch's pages (graphScope()), as only they were given.
    const scope = graphScope(flow, grounding);
    const outside = (id) => scope && typeof id === 'string' && pageOf(flow, id) && !scope.pages.has(id);
    if (at?.kind === 'page' && outside(at.id)) throw new Refusal(`${tag(at.id)} isn’t in the stretch you are grounding: work only on the pages ${INDEX} lists`);
    const ops = changesOf(flow, path, text, given);
    const away = ops.map((op) => op.args?.page).find(outside);
    if (away) throw new Refusal(`That takes steps from ${tag(away)}, which isn’t in the stretch you are grounding: work only on the pages ${INDEX} lists`);
    if (!ops.length) return 'Nothing changed: the keys you can set are as they were';
    const said = [];
    const notDone = [];
    let made = null;
    for (const op of ops) {
      const args = JSON.parse(JSON.stringify(op.args).replaceAll('"<new>"', JSON.stringify(made)));
      const ids = new Set((await host.flow()).pages.map((p) => p.id));
      try {
        said.push(op.name === 'name_page' ? await namePage(args, { made: false }) : await change(op.name, args));
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        emit({ type: 'tool', name: op.name, said: e.message, plain: plainWords(e.message, await host.flow().catch(() => ({}))), refused: true });
        if (['bind_value', 'mark_typed'].includes(op.name)) { notDone.push(`${tag(op.args.value)}: ${e.message}`); continue; }
        if (!said.length && !notDone.length) throw e;
        notDone.push(e.message);
        break;
      }
      made ||= (await host.flow()).pages.find((p) => !ids.has(p.id))?.id || null;
    }
    if (!said.length) throw new Refusal(notDone.length === 1 ? notDone[0] : `Nothing was done:\n${notDone.map((x) => `- ${x}`).join('\n')}`);
    return `${said.join('.\n')}.${notDone.length ? `\nNot done:\n${notDone.map((x) => `- ${x}`).join('\n')}` : ''}${made && at.kind === 'page' && !pageOf(flow, at.id) && made !== at.id ? `\nThe new page is ${tag(made)}: its file is ${pagePath(made)}.` : ''}`;
  }

  // make_template: the page's name and values first, each said, then its template. A refused value doesn't stop
  // the others; a refused name stops the template (a template carries its page's name).
  async function makePage({ page, name, values }) {
    const flow = await host.flow();
    const p = pageOf(flow, page);
    if (!p) throw new Refusal('There is no page with that id in the flow');
    if (isBackPage(p)) throw new Refusal(backWhy(p));
    // Made and tested, and nothing new to bind: only a new name, which the person can give it in the Flow builder.
    const has = ([k, v]) => (isObj(flow.fields[k]?.bound) && flow.fields[k].bound.page === p.id && flow.fields[k].bound.label === v) || (v !== 'typed' && keysOf(p).includes(k)) || (v === 'typed' && flow.fields[k]?.bound === 'typed');
    if (name !== undefined && p.draft && testCurrent(p.draft) && p.draft.tested?.ok && Object.entries(values || {}).every(has)) {
      throw new Refusal(`${tag(p.id)} is made and tested, and its values are as they were: only its name would change. Leave the name as it is: the person can change it in the Flow builder`);
    }
    if (grounding.locked.has(p.id)) throw new Refusal(lockedWhy(p.id));
    const said = [];
    const notDone = [];
    const refused = async (name, e) => {
      if (!(e instanceof Refusal)) throw e;
      emit({ type: 'tool', name, said: e.message, plain: plainWords(e.message, await host.flow().catch(() => ({}))), refused: true });
      return e.message;
    };
    let named = true;
    if (name !== undefined) {
      try { said.push(await namePage({ page: p.id, name })); } catch (e) {
        const why = await refused('name_page', e);
        notDone.push(`Its name: ${why}`);
        // A name its template would carry: the page keeps the name it had, and its template is made with that, unless
        // that one holds a kept value too. The person's own name, or a bad length, is left as it is.
        if (/kept from you|redacted value/.test(why)) {
          named = !holdsKept(p.id, (pageOf(await host.flow(), p.id) || p).name);
          if (named) notDone.push(`It keeps the name it had, and its template is made with it. Leave the name as it is: the person can change it in the Flow builder`);
        }
      }
    }
    const bound = [];
    for (const [key, label] of Object.entries(values || {})) {
      try {
        await (label === 'typed' ? change('mark_typed', { value: key }) : change('bind_value', { value: key, page: p.id, label }));
        bound.push(key);
      } catch (e) { notDone.push(`${tag(key)}: ${await refused(label === 'typed' ? 'mark_typed' : 'bind_value', e)}`); }
    }
    if (bound.length) said.push(`Bound: ${bound.map(tag).join(', ')}`);
    const no = notDone.length ? `\nNot done:\n${notDone.map((x) => `- ${x}`).join('\n')}` : '';
    if (!named) {
      if (!said.length) throw new Refusal(notDone.join('\n'));
      return `${said.join('.\n')}.${no}\nNo template made: give the page another name with make_template.`;
    }
    const made = await makeTemplate({ page: p.id });
    const now = await host.flow();
    // Bound here and not found: said plainly, while the page is still open to try again.
    const finds = new Set(keysOf(pageOf(now, p.id) || {}));
    const missed = bound.filter((k) => values[k] !== 'typed' && !finds.has(k) && isObj(now.fields[k]?.bound) && now.fields[k].bound.page === p.id);
    const miss = missed.length ? `\nIts template doesn’t find ${keysSaid(now, missed)}, though bound: make_template again now, while the page is open, with the same values.` : '';
    return `${said.length ? `${said.join('.\n')}.\n` : ''}${made}${miss}${no}\n${checksLeft(now)}`;
  }
  // The flow's checks after a change, by code and where (ids and keys the model may be told, never the words of a
  // check, which can hold the person's): so the model needn't read /flow/flow.md after each page.
  function checksLeft(flow) {
    let issues;
    try { issues = validateFlow(flow); } catch { return 'The checks are in /flow/flow.md.'; }
    if (!issues.length) return 'Checks left in the flow: none.';
    const said = issues.map((i) => {
      const key = i.key ? keysSaid(flow, [i.key]) : '';
      return `${LEVEL_WORD[i.level] ?? 'warning'} ${i.code}${i.pageId || key ? ` (${[i.pageId ? tag(i.pageId) : '', key].filter(Boolean).join(', ')})` : ''}`;
    });
    return `Checks left in the flow (${issues.length}; /flow/flow.md says what each is): ${said.slice(0, 12).join('; ')}${issues.length > 12 ? '; …' : ''}.`;
  }

  async function makeTemplate({ page }) {
    const flow = await host.flow();
    const p = pageOf(flow, page);
    if (!p) throw new Refusal('There is no page with that id in the flow');
    if (!['input', 'output'].includes(p.role)) throw new Refusal(`${tag(p.id)} isn’t a page to clip or a form to fill: it has no template`);
    // Values whose label is only on another view of the page (a tab open before, not now): a page is clipped with one
    // tab open, and nothing opens another, so a template can read them only if the page has them as it is now.
    const view = views.get(p.id);
    const onView = (t, label) => String(t).replace(/\s+/g, ' ').toLowerCase().includes(String(label).replace(/\s+/g, ' ').trim().toLowerCase());
    const offView = view && view.texts.length > 1
      ? Object.keys(flow.fields).filter((k) => { const b = flow.fields[k].bound; return isObj(b) && b.page === p.id && !onView(view.texts[0], b.label) && view.texts.slice(1).some((t) => onView(t, b.label)); })
      : [];
    const out = await host.makeTemplate(p.id);
    // For the metrics: the page, whether it passed, and what its request redacted as counts by kind, never a text.
    templates.push({ page: p.id, ok: !!out.test?.ok, leaks: !!out.test?.leaks, ...(isObj(out.redacted) ? { redacted: structuredClone(out.redacted) } : {}) });
    // Field keys (the sidebar maps a form's boxes to its fields), never anything else.
    const failed = new Set((out.test?.failed || []).filter((k) => Object.hasOwn(flow.fields, k)));
    let unbound = [];
    const bound = (f) => Object.keys(f.fields).filter((k) => failed.has(k) && isObj(f.fields[k].bound) && f.fields[k].bound.page === p.id);
    if (bound(await host.flow()).length) {
      await apply('make_template', (f) => {
        unbound = bound(f);
        for (const k of unbound) delete f.fields[k].bound;
        return `Unbound ${keysSaid(flow, unbound)}: the test of ${tag(p.id)} failed for ${unbound.length === 1 ? 'it' : 'them'}`;
      });
    }
    // Which fields it finds, by the keys the model may be told (the others counted), so it can tell what is missing.
    const finds = keysOf(pageOf(await host.flow(), p.id) || {});
    // Words from the page in the template: the page's name, which the assistant can change, or the template itself.
    const leak = !out.test?.leaks ? '' : out.test.inName
      ? ` Words on the page are in ${tag(p.id)}’s name, which its template carries and must not: make_template again with a name of other words (not the page’s heading or anything it shows).`
      : ' Words on the page are in its template: make_template again.';
    // Found, but not a value of its type: what to do when this case simply hasn't it.
    const misread = (out.test?.misread || []).filter((k) => failed.has(k) && !flow.fields[k]?.sometimes);
    // A form's value that goes into more than one box: the same value in each (a case keeps one value a field).
    const many = manyBoxes(pageOf(await host.flow(), p.id), flow);
    const twice = many.length ? ` ${keysSaid(flow, many)} ${many.length === 1 ? 'goes' : 'each go'} into more than one box, the same value in each: when the boxes are for different things (one for each person), make_template again with the first box’s own words, and tell the person the others are theirs to type.` : '';
    // A list's values (each, lib/lists.js): in every row of a table, a row for each item; or not, and the caseworker's.
    const rowKeys = [...new Set((pageOf(await host.flow(), p.id)?.draft?.profile?.lists || []).flatMap((l) => (Array.isArray(l?.fields) ? l.fields : []).map((f) => String(f?.value || '').replace(/^(CaseData)?\./, ''))))].filter((k) => Object.hasOwn(flow.fields, k));
    const fills = new Set(p.role === 'output' && isObj(flow.procedure?.doc) ? flattenSteps(flow.procedure.doc).filter((x) => (p.procedure || []).includes(x.step.id) && Array.isArray(x.step.fills)).flatMap((x) => x.step.fills) : []);
    const notRows = Object.entries(flow.fields).filter(([k, f]) => typeof f.each === 'string' && fills.has(f.procedure) && !rowKeys.includes(k)).map(([k]) => k);
    const rowsSaid = (rowKeys.length ? ` It fills ${keysSaid(flow, rowKeys)} in each row of a table, a row for each ${flow.fields[rowKeys[0]].each}: a case’s rows go in, in order, and the caseworker fills them when the form has fewer rows than the case.` : '')
      + (notRows.length ? ` ${keysSaid(flow, notRows)} ${notRows.length === 1 ? 'is' : 'are'} one for each ${flow.fields[notRows[0]].each}, and the form has no table whose rows ${notRows.length === 1 ? 'it' : 'they'} can go in (a row each, its boxes labelled with the row’s number): tell the person the caseworker types ${notRows.length === 1 ? 'it' : 'them'} into the form.` : '');
    const absent = misread.length ? ` Where ${keysSaid(flow, misread)} ${misread.length === 1 ? 'is' : 'are'} looked for, the page shows something that isn’t one: if the person said only some cases have ${misread.length === 1 ? 'it' : 'them'} and this case hasn’t, write ${misread.length === 1 ? 'its field file' : 'their field files'} with bound again and "sometimes": true, then make_template again; otherwise the label is wrong.` : '';
    // Not read because it is on another tab: said as such, with what to do (a page of its own), not as a page to open again.
    const tabbed = offView.filter((k) => failed.has(k));
    const otherView = tabbed.length ? ` ${keysSaid(flow, tabbed)} ${tabbed.length === 1 ? 'is' : 'are'} on another tab or part of this page you saw before, not the one open now, so its template can’t read ${tabbed.length === 1 ? 'it' : 'them'}: a page is clipped with one tab open, and nothing opens another. Split them off: write a new page’s file with the steps that read ${tabbed.length === 1 ? 'it' : 'them'} (rule 3), then open_page that page with its tab open and make_template it there.` : '';
    const hidden = out.test?.ok || (tabbed.length && tabbed.length === failed.size) ? '' : hiddenSaid(out.test?.why || []);
    // A form's boxes for nothing the steps name, left for the caseworker: by their labels where the text the person
    // let in from the tab shows them, the others counted.
    const lefts = Array.isArray(out.left) ? out.left.filter((x) => typeof x === 'string' && x.trim()) : [];
    const shown = lookedAt.get(p.id) || '';
    const named = [...new Set(lefts.filter((l) => l.length <= 80 && shown.includes(l)))].slice(0, 8);
    const others = lefts.length - lefts.filter((l) => named.includes(l)).length;
    const left = lefts.length ? ` ${[...named.map((l) => `“${l}”`), ...(others ? [`${others} other${others === 1 ? '' : 's'}`] : [])].join(', ')}: ${lefts.length === 1 ? 'a box' : 'boxes'} of the form for no value of the steps, left empty for the caseworker.` : '';
    // Questions on the form that add boxes once answered: named as the tab showed them, the others counted.
    const asks = Array.isArray(out.reveals) ? out.reveals.filter((x) => typeof x === 'string' && x.trim()) : [];
    const askNamed = [...new Set(asks.filter((l) => l.length <= 80 && shown.includes(l)))].slice(0, 4);
    const reveal = asks.length ? ` ${askNamed.length ? askNamed.map((l) => `“${l}”`).join(', ') : `${asks.length === 1 ? 'A question' : `${asks.length} questions`} on the form`} ${asks.length === 1 ? 'adds boxes when it is' : 'add boxes when they are'} answered: if the steps fill a value whose box isn’t on the page yet, ask the person to answer ${asks.length === 1 ? 'it' : 'them'} so the box shows (open_page, the same page), then make_template again.` : '';
    return `Template made for ${tag(p.id)}: ${out.found} field${out.found === 1 ? '' : 's'} found${finds.length ? ` (it finds ${keysSaid(flow, finds)})` : ''}.${left}${reveal} ${out.test?.ok ? 'The test passed.' : `The test failed${failed.size ? ` for ${keysSaid(flow, [...failed])}` : ''}.`}${unbound.length ? ` Unbound: ${keysSaid(flow, unbound)}.` : ''}${twice}${rowsSaid}${otherView}${hidden}${absent}${leak}${addressSaid(await host.flow(), out.address)}`;
  }
  // The fields a form's template puts into more than one box (its fill profile's { target, value: 'CaseData.key' }).
  function manyBoxes(page, flow) {
    const fills = page?.role === 'output' && Array.isArray(page.draft?.profile?.fields) ? page.draft.profile.fields : [];
    const count = new Map();
    for (const f of fills) {
      const k = /^CaseData\.([A-Za-z]\w*)$/.exec(String(f?.value || ''))?.[1];
      if (k && Object.hasOwn(flow.fields, k)) count.set(k, (count.get(k) || 0) + 1);
    }
    return [...count].filter(([, n]) => n > 1).map(([k]) => k);
  }

  // How a case gets to a page to clip, when it can't by itself: said plainly, for the assistant to act on or tell
  // the person. From the sidebar's note on its address (field keys only, never a value).
  function addressSaid(flow, a) {
    if (!a) return '';
    if (a.held) return ' Its address holds one of the case’s values, so none is saved: a case can’t open this page by itself, and the caseworker opens it. Tell the person, in a line, when you finish.';
    const shown = a.shown ? ' Its saved address keeps part of the page’s query or route: tell the person, in a line, to check it in the page’s editor (Build) and that it holds nobody’s details.' : '';
    return addressWhy(flow, a) + shown;
  }
  function addressWhy(flow, a) {
    if (a.same) return ' Its address is the same for every case: a case opens it there, and the caseworker finds the record (a search). Tell the person, in a line, when you finish.';
    if (!(a.ref || a.unknown || a.yourself) || flow.pages.some((q) => q.choose)) return '';
    if (a.ambiguous) return ' Part of its address is more than one of the values the pages before it read, so it can’t tell which, and a case can’t open this page by itself. Tell the person, in a line, when you finish.';
    if (a.padded?.length) return ` Its address writes ${keysSaid(flow, a.padded)} another way (with leading zeros or without its letters), but not plainly enough to fill it for a case: a case can’t open this page by itself. Tell the person, in a line, when you finish.`;
    if (a.yourself) return ' Part of its address is none of the values the pages before it read, so a case’s step says to open this page yourself. If a page before it shows that id, bind it there and make_template on that page, then make_template on this page again; otherwise tell the person, in a line, when you finish.';
    return ' Part of its address is none of the values the pages before it read, so a case can’t open it by itself. If a page before it shows that id, bind it there and make_template on that page, then make_template on this page again; otherwise tell the person, in a line, when you finish.';
  }
  // Why the test found nothing, from what the page shows (lib/agent.js pageHints()), and what the person can do.
  function hiddenSaid(why) {
    const said = {
      busy: 'part of the page was still loading: ask the person to wait until it has drawn, then make_template again',
      tabs: 'the page has a tab that isn’t open: a page is clipped with one tab open, and nothing opens another. If the page’s other values are on the tab open now, split them off: write a new page’s file with the steps that read this one (rule 3), and open_page that page with its tab open; otherwise ask the person to open the tab the values are on (open_page, saying which), then make_template again',
      closed: 'the page has a part closed behind a button (such as Show more): ask the person to open it, then make_template again',
      pages: 'the page is one page of a longer list: a value on another of its pages isn’t read: tell the person the caseworker must open the page of the list it is on',
      frame: 'part of the page is another site’s page shown inside it, which can’t be read from here: ask the person whether that page opens on its own, to make it a page of the flow; otherwise give the value as "typed"',
      filtered: 'part of the page is another page shown inside it, which isn’t read while the real-time privacy filter is on: say so to the person, who may turn the filter off for this page to test it',
    };
    const lines = why.filter((k) => said[k]).map((k) => said[k]);
    return lines.length ? ` Where it found nothing, ${lines.join('; ')}.` : '';
  }
  // Field keys the model may be told: a procedure value's, or one in a line of /flow/flow.md the person let in. Any
  // other (a field the person added since, whose key may be their words) is only counted.
  function keysSaid(flow, keys) {
    const values = new Set((doc(flow)?.values || []).map((v) => v.id));
    const inLines = (k) => [...flowLines.values()].some((l) => l.split(/[^\w-]+/).includes(k));
    const named = keys.filter((k) => values.has(k) || inLines(k));
    const others = keys.length - named.length;
    return [...named.map(tag), ...(others ? [`${others} other field${others === 1 ? '' : 's'}`] : [])].join(', ');
  }

  async function askUser({ question, options, multiple = false, answerTo, decision, change: off }) {
    const q = ledger.restore(question);
    if (!q.ok) throw new Refusal('The question holds a placeholder this conversation didn’t issue');
    if (await elsewhere([q.value, ...(Array.isArray(options) ? options : [])], await host.flow())) throw new Refusal(ELSEWHERE);
    if (decision !== undefined) return askDecision(q.value, decision);
    if (off !== undefined) return askChange(q.value, off, { answerTo, options });
    let target = null;
    if (answerTo !== undefined) {
      if (options?.length) throw new Refusal('An email’s recipient is typed by the person: ask with answerTo and no options');
      const flow = await host.flow();
      const p = pageOf(flow, answerTo.page);
      if (!p || p.role !== 'email') throw new Refusal('answerTo must name an email page');
      if (!['to', 'cc'].includes(answerTo.part)) throw new Refusal('answerTo.part is "to" or "cc"');
      if (!p.drafted) throw new Refusal(`${tag(p.id)} was changed by the person: they set its recipients themselves`);
      if (String(p.email?.[answerTo.part] || '').trim()) throw new Refusal(`${tag(p.id)}’s ${answerTo.part === 'to' ? 'recipient' : 'copy'} is already set`);
      target = { page: p.id, part: answerTo.part };
    }
    // The person reads pages by their names, in the question and its options; the option chosen goes back to the
    // model as it wrote it.
    const now = await host.flow().catch(() => ({}));
    const shown = plainWords(q.value, now, { pages: true });
    const offered = target ? [] : options || [];
    const plain = offered.map((o) => plainWords(o, now, { pages: true }));
    const reply = await host.askUser({ question: shown, options: plain, multiple: !!multiple && !target && offered.length > 1, answerTo: target });
    // { chosen: the options chosen, as shown; answer: their own words }. An answer that is an option's words is
    // that option.
    const own = typeof reply?.answer === 'string' ? reply.answer.trim() : '';
    const said = [...new Set([...(Array.isArray(reply?.chosen) ? reply.chosen : []), ...(plain.includes(own) ? [own] : [])])];
    const picked = said.map((c) => offered[plain.indexOf(c)]).filter((o) => o !== undefined);
    const words = plain.includes(own) ? '' : own;
    if (!picked.length && !words) throw new Refusal('The person didn’t answer');
    const answer = words || picked[0];
    if (target) {
      const list = answer.split(/[,;]\s*/).filter(Boolean);
      if (!list.length || !list.every(isAddress)) throw new Refusal('The answer isn’t email addresses');
      await apply('ask_user', (f) => {
        const p = pageOf(f, target.page);
        p.email = { ...(p.email || {}), [target.part]: list.join(', ') };
        p.emailBy = { ...(isObj(p.emailBy) ? p.emailBy : {}), [target.part]: 'ai' };
        return `${tag(target.page)}’s ${target.part === 'to' ? 'recipient' : 'copy'} is set from the person’s answer`;
      });
      return `Set: the person gave the ${target.part === 'to' ? 'recipient' : 'copy'} of ${tag(target.page)}. It stays on this computer.`;
    }
    const chose = picked.length ? `The person chose ${picked.map((o) => `“${o}”`).join(' and ')}` : '';
    if (!words) return chose;
    const payload = await host.preview({ purpose: 'assistant-answer', title: 'Your answer, as the assistant will see it', parts: [{ id: 'answer', label: 'Your answer', kind: 'text', text: words }], compose: (s) => [{ role: 'user', content: s.answer }] });
    if (!payload) throw new Refusal('The person didn’t send their answer');
    told.push(words);
    return `${chose ? `${chose}, and answered` : 'The person answered'}: ${admitOne(payload, words, 'answer', 'Your answer')}`;
  }

  // Steps the caseworker does manually, or that aren't needed (tools.js stepsOff()): asked as one question with a yes
  // and a no, and done only on the yes, as the person's own Not needed and Make it… are. Checked on a copy of the flow
  // first, so a change that can't be made is never asked about.
  async function askChange(question, off, { answerTo, options }) {
    if (answerTo !== undefined || options?.length) throw new Refusal('With change, give only the question: the person answers yes or no');
    const change = { steps: Array.isArray(off?.steps) ? off.steps.map(String) : [], to: off?.to };
    // What a yes changes, from the change made on a copy: the person reads it, whatever the question's words.
    const plan = offPlan(structuredClone(await host.flow()), change);
    const numbers = plan.steps.filter((x) => !plan.already.includes(x.number)).map((x) => x.number);
    const which = `${numbers.length === 1 ? 'step' : 'steps'} ${listed(numbers)}`;
    const yes = change.to === 'manually' ? `Yes, the caseworker does ${which} manually` : `Yes, leave out ${which}`;
    const no = 'No, keep it as it is';
    const now = await host.flow().catch(() => ({}));
    const shown = changeShown(plan);
    const reply = await host.askUser({ question: plainWords(question, now, { pages: true }), options: [yes, no], multiple: false, change: shown });
    const own = typeof reply?.answer === 'string' ? reply.answer.trim() : '';
    const chosen = [...(Array.isArray(reply?.chosen) ? reply.chosen : []), own].find((x) => x === yes || x === no);
    // The yes is to what was shown: if the flow changed meanwhile (the person in the Flow builder) so that the change
    // would do something else, nothing is done.
    if (chosen === yes) {
      return `The person said yes. ${await apply('ask_user', (f) => {
        if (JSON.stringify(changeShown(offPlan(structuredClone(f), change))) !== JSON.stringify(shown)) throw new Refusal('The flow changed while the question was open, so the change would no longer be what was shown: nothing changed. Ask again');
        return stepsOff(f, change);
      })}`;
    }
    if (chosen === no) return 'The person said no: nothing changed';
    if (!own) throw new Refusal('The person didn’t answer');
    const payload = await host.preview({ purpose: 'assistant-answer', title: 'Your answer, as the assistant will see it', parts: [{ id: 'answer', label: 'Your answer', kind: 'text', text: own }], compose: (s) => [{ role: 'user', content: s.answer }] });
    if (!payload) throw new Refusal('The person didn’t send their answer');
    told.push(own);
    return `Nothing changed: the person answered in their own words: ${admitOne(payload, own, 'answer', 'Your answer')}`;
  }

  // Which answer the case takes at a decision on the route: the decision's own answers to choose from, never the
  // person's own words, and never worked out from a page. The answer goes into the case and onto the route.
  // The key may be the placeholder the model was given for it, when the person redacted it at the start (a field
  // key the privacy model read as a name): restored only when what it stands for is a decision's field, and what is
  // said back names it as the model wrote it. Any other placeholder stays as written, so a refusal never says what
  // it stands for.
  async function askDecision(question, said) {
    if (!grounding.route) throw new Refusal('decision is for grounding a route with a case: there is no case to answer it');
    const flow = await host.flow();
    const decides = (k) => Object.hasOwn(flow.fields, k) && flow.fields[k].options?.length && flow.pages.some((p) => p.go?.field === k || (p.step?.when ? [p.step.when].flat() : []).some((w) => w?.field === k && w.is === 'equals'));
    const restored = placeholdersIn(said).length ? ledger.restore(said) : null;
    const key = restored?.ok && decides(restored.value) ? restored.value : said;
    const f = flow.fields[key];
    if (!decides(key)) throw new Refusal(`${tag(said)} isn’t a decision’s field: decision is the key of the field a decision sets`);
    // Worked out from the case's values: the person says which way this case goes, for the route only. It never goes
    // into the case, where it would stay as the caseworker's change: the case works it out once its pages are clipped.
    const worked = f.derive !== undefined;
    if (grounding.route.answers.some((a) => a.field === key)) throw new Refusal(`The case has answered ${tag(said)} already: ${JSON.stringify(grounding.route.answers.find((a) => a.field === key).value)}`);
    const shown = plainWords(question, flow, { pages: true });
    const reply = await host.askUser({ question: shown, options: [...f.options], multiple: false });
    const own = typeof reply?.answer === 'string' ? reply.answer.trim() : '';
    const value = [...(Array.isArray(reply?.chosen) ? reply.chosen : []), own].find((x) => f.options.includes(x));
    if (!value) throw new Refusal(reply ? 'The person’s answer isn’t one of the decision’s answers' : 'The person didn’t answer');
    grounding.route.answers.push({ field: key, value });
    if (grounding.route.caseId && !worked) await host.setCaseValue?.(key, value);
    await host.updateFlow((fl) => { confirmRoute(fl); });
    const now = await host.flow();
    const into = !grounding.route.caseId ? '' : worked ? ', for this route only: the flow works it out on the case from its values once its pages are clipped, so it isn’t put into the case' : ', put into the case';
    // A graph: the stretch it goes on to (graphScope()), not every page the way could still reach.
    const scope = graphScope(now, grounding);
    if (scope) return `The case answers “${value}” for ${tag(said)}${into}. The stretch now: ${scope.stretch.map(tag).join(', ') || 'no page that isn’t grounded'}${scope.more ? `, and ${scope.more} more after them` : ''}${scope.stopped ? `; the way stops at ${tag(scope.stopped.id)}, which asks another decision` : ''}. ${INDEX} shows them${scope.stretch.length ? ', and each page’s file under /flow/pages/ has its procedure steps’ words (/procedure/procedure.md holds only the first stretch’s): ground them as you did the pages before' : ''}.`;
    const decisions = grounding.route ? decisionFieldsOf(now) : null;
    const on = now.pages.filter((p) => ['on', 'if'].includes(routeMark(now, p, grounding, decisions)?.mark) && !grounding.locked.has(p.id)).map((p) => tag(p.id));
    return `The case answers “${value}” for ${tag(said)}${into}. Pages on this route not locked now: ${on.join(', ') || 'none'}.`;
  }

  // ---------------------------------------------------------------- the filesystem

  const libFiles = async () => {
    const l = host.library();
    const files = l ? libraryFiles(l.lib, l.flows) : {};
    for (const [path, sent] of previewed) files[path] = sent;
    return files;
  };
  // The notes, each the assistant has seen as it was let in (a preview may have redacted some of it).
  const notesView = {
    all: async () => ({ ...(await host.notes.all()), ...Object.fromEntries(notesSeen) }),
    put: async (path, t) => { await host.notes.put(path, t); notesSeen.set(path, t); notesWritten.set(path, t); },
    remove: async (path) => { await host.notes.remove(path); notesSeen.delete(path); },
  };
  const checkNote = async (path, t) => {
    const all = await host.notes.all();
    const problem = await noteProblem(path, t, { scan: host.scan || (async () => []), count: otherNotes(all, path) });
    if (problem) throw new Error(problem);
    // A note is read in later conversations as what is known about the systems: it never names a site that isn't
    // one of theirs, as words on a page may lead the assistant to write one there.
    const foreign = foreignIn(String(t), hostsOf(await host.flow().catch(() => ({}))));
    if (foreign.length) throw new Error(`The note names ${foreign[0].text}, which isn’t one of the flow’s systems: leave it out, or ask the person (ask_user) whether it is one of theirs first`);
    // A note that replaces one the assistant didn't write in this conversation (the person's, or an earlier
    // conversation's they have kept) is always shown first; so is one with words that read as instructions to the
    // assistant, which later conversations would read as their own notes; without the on-device model, so is every
    // note, as the patterns alone can miss a name.
    const replaces = Object.hasOwn(all, path) && notesWritten.get(path) !== all[path];
    const orders = ordersIn(t);
    if ((replaces || orders || !(await host.modelReady?.())) && !(await host.confirmNote(path, t, { replaces, orders }))) {
      throw new Error(orders ? `The person didn’t keep the note: it has words that read as an instruction to you (“${orders}”). Notes hold facts about the systems (where pages are, what they and their labels are called), never what to do` : 'The person didn’t keep the note');
    }
  };
  // Writes, and the calls on the tab, run one at a time in the order made, so a backend's write knows the call it is
  // for. Held around the tool's execution only: pi runs every call's beforeToolCall before it executes any of them.
  let writing = null; // the write call running now: its id
  let writeLock = Promise.resolve();
  const aroundToolCall = async ({ toolName, toolCallId }, run) => {
    if (!IN_ORDER.includes(toolName)) return run();
    const before = writeLock;
    let release;
    writeLock = new Promise((r) => { release = r; });
    await before;
    if (WRITES.includes(toolName)) writing = toolCallId;
    try { return await run(); } finally { writing = null; release(); }
  };
  // A write refused is said in the write's result, not as an error: counted as a refused call all the same.
  const checkedNote = async (path, t) => {
    try { await checkNote(path, t); } catch (e) { refusedCall(writing, 'tool'); throw e; }
  };
  // /flow/: its files as the person has let them in; a write to a page's or a field's file changes the flow.
  const flowSaid = new Map(); // write call id → what it did, for its result
  const flowBackend = () => ({
    ...filesBackend('/flow', async () => flowSent),
    async writeBytes(path, bytes) {
      const id = writing;
      try {
        flowSaid.set(id, await writeFlowFile(norm(path), new TextDecoder().decode(bytes)));
      } catch (e) {
        refusedCall(id, 'tool');
        throw e instanceof Refusal ? new Error(e.message) : e;
      }
    },
    async mkdir() {},
    async delete() { throw new Error('A page goes only by merging it into another (its steps added to that page’s file); the person removes anything else'); },
  });
  const mounts = () => [
    { path: '/procedure', backend: filesBackend('/procedure', async () => ({ '/procedure/procedure.md': await procedureFile() })) },
    { path: '/flow', backend: flowBackend() },
    { path: '/tab', backend: filesBackend('/tab', async () => Object.fromEntries([...lookedAt].map(([id, t]) => [`/tab/${id}.txt`, t]))) },
    { path: '/library', backend: filesBackend('/library', libFiles, (p) => previewed.has(p)) },
    { path: '/memory', backend: notesBackend(notesView, checkedNote, (p) => notesSeen.has(p)) },
  ];
  const upper = () => closedBackend();

  // Lines of /flow/ the person has let in: each line as it is (scrubbed) and as they let it in.
  const letInLines = (now, sent) => {
    const a = now.split('\n');
    const b = sent.split('\n');
    if (a.length === b.length) a.forEach((l, i) => flowLines.set(l, b[i]));
    for (const l of b) flowLines.set(l, l);
  };
  // The files of /flow/ as they are now, with what the person hasn't let in let in first (redacted): a line is new
  // unless that exact line was let in before, at the start or in an earlier preview (a page they renamed, a label
  // they typed, words moved about). Nothing the model wrote and no tool's answer counts as let in. False when they
  // refuse.
  async function refreshFlow(signal) {
    const files = Object.entries(flowFiles(await host.flow(), { snapshots: new Set(lookedAt.keys()), grounding })).map(([path, t]) => [path, scrub(t).split('\n')]);
    const fresh = [...new Set(files.flatMap(([, lines]) => lines).filter((l) => !flowLines.has(l)))];
    if (fresh.length) {
      const original = fresh.join('\n');
      const payload = await host.preview({ purpose: 'assistant-flow', title: 'What’s new in the flow since the assistant saw it', parts: [{ id: 'lines', label: 'New in /flow/', kind: 'text', text: original }], compose: (x) => [{ role: 'user', content: x.lines }] });
      signal?.throwIfAborted();
      if (!payload) return false;
      // A line the person let in before, changed since, holds the placeholders this conversation issued for what they
      // redacted: the boundary neutralises any placeholder it is given, so those are put back as issued.
      const ours = redactions.map((r) => r.token).filter((t) => original.includes(t));
      const sent = ours.reduce((x, t) => x.replaceAll(`‹${t.slice(1)}`, t), payload.messages[0].content);
      if (sent.split('\n').length !== fresh.length) return false;
      admitOne({ ...payload, messages: [{ ...payload.messages[0], content: sent }, ...payload.messages.slice(1)] }, original, 'file', '/flow/: what’s new');
      letInLines(original, sent);
    }
    flowSent = Object.fromEntries(files.map(([path, lines]) => [path, lines.map((l) => flowLines.get(l) ?? flowLines.get(scrub(l))).join('\n')]));
    return true;
  }
  // A file shown to the person the first time it is read: its text as they let it in, or null.
  async function previewFile(path, original, signal) {
    const payload = await host.preview({ purpose: 'assistant-file', title: path.startsWith('/memory/') ? 'A note the assistant asks to read' : 'A library file the assistant asks to read', parts: [{ id: 'file', label: path, kind: 'text', text: original }], compose: (s) => [{ role: 'user', content: s.file }] });
    signal?.throwIfAborted();
    if (!payload) return null;
    admitOne(payload, original, 'file', path);
    return payload.messages[0].content;
  }
  // The files below a folder that aren't let in yet: grep doesn't search them, and says which.
  async function notLetIn(dir) {
    const lib = Object.keys(await libFiles()).filter((p) => !previewed.has(p));
    const notes = Object.keys(await host.notes.all()).filter((p) => !notesSeen.has(p));
    return [...lib, ...notes].filter((p) => dir === '/' || within(dir, p)).sort();
  }
  const TAB = /^\/tab\/([^/]+)\.txt$/;

  // Before a call, on the path as aquarium resolves it: writes only to notes and to the flow's pages and fields,
  // refused before anything is read; a library file or a note shown to the person the first time it is read; a
  // page's snapshot taken and shown on its first read, when open_page didn't take one; what's new in /flow/ shown
  // before it is read or written; an argument with a placeholder this conversation didn't issue refused. Only a call
  // let through here has its result registered.
  const blockCall = (id, reason) => { refusedCall(id, 'blocked'); return { block: true, reason: ledger.add('tool', 'refusal', reason) }; };
  // A preview waiting for the person when Stop is pressed is let go with the turn.
  const beforeToolCall = (c, signal) => untilStopped(checkToolCall(c, signal), signal);
  async function checkToolCall({ toolName, toolCallId, args }, signal) {
    const call = { name: toolName, ...(FILE_TOOLS.includes(toolName) ? { path: norm(toolName === 'glob' ? '/' : args?.file_path ?? args?.path ?? '/') } : {}), refused: null };
    calls.push(call);
    callsById.set(toolCallId, call);
    emit({ type: 'call', ...call });
    const strings = [];
    const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(args);
    const block = (reason) => blockCall(toolCallId, reason);
    if (strings.some((x) => placeholdersIn(x).length && !ledger.restore(x).ok)) return block('That holds a placeholder this conversation didn’t issue');
    if (!FILE_TOOLS.includes(toolName)) return undefined;
    if (await otherCaseOpen()) return block('A case is open: the assistant does nothing while a case runs');
    const path = call.path;
    if (WRITES.includes(toolName) && !within('/memory', path) && !within('/flow/pages', path) && !within('/flow/fields', path) && path !== PATTERNS_PATH) {
      return block(path === INDEX ? '/flow/flow.md is read-only: change a page in /flow/pages/ or a field in /flow/fields/' : 'Only notes in /memory/, and the pages, fields and patterns.md in /flow/, can be written');
    }
    // A note is never replaced unread: the assistant reads it first (read_file).
    if (toolName === 'write_file' && within('/memory', path) && !notesSeen.has(path) && Object.hasOwn(await host.notes.all(), path)) return block('That note is kept already and hasn’t been read in this conversation: read it first (read_file)');
    if ((within('/flow', path) || path === '/') && !(await refreshFlow(signal))) return block('The person didn’t let you see what’s new in the flow');
    if (['read_file', 'edit_file'].includes(toolName)) {
      if (within('/library', path) && !previewed.has(path)) {
        const lib = await libFiles();
        if (Object.hasOwn(lib, path)) {
          const sent = await previewFile(path, lib[path], signal);
          if (sent === null) return block('The person didn’t let you read that file');
          previewed.set(path, sent);
        }
      }
      if (within('/memory', path) && !notesSeen.has(path)) {
        const notes = await host.notes.all();
        if (Object.hasOwn(notes, path)) {
          const sent = await previewFile(path, notes[path], signal);
          if (sent === null) return block('The person didn’t let you read that note');
          notesSeen.set(path, sent);
        }
      }
    }
    // A page's snapshot, read before open_page took one: taken from the tab now, with the same checks.
    const tab = TAB.exec(path);
    if (toolName === 'read_file' && tab && !lookedAt.has(tab[1])) {
      try { await takeSnapshot(tab[1], signal); } catch (e) { if (e instanceof Refusal) return block(e.message); throw e; }
    }
    allowedCalls.add(toolCallId);
    return undefined;
  }
  // After a file tool the session let run: what it returned was read through the backends, which serve only what the
  // person let in, so it is registered, with what they redacted at the start kept out. A write to the flow says what
  // it did; grep says which files it didn't search.
  async function afterToolCall({ toolName, toolCallId, result, isError }) {
    if (isError) refusedCall(toolCallId, 'error');
    const call = callsById.get(toolCallId);
    if (!FILE_TOOLS.includes(toolName) || !allowedCalls.delete(toolCallId)) return undefined;
    if ((result.content || []).some((c) => c.type !== 'text')) return { content: [{ type: 'text', text: ledger.add('tool', toolName, 'The assistant never reads pictures') }], isError: true };
    let t = (result.content || []).map((c) => c.text).join('');
    if (flowSaid.has(toolCallId)) { t = flowSaid.get(toolCallId); flowSaid.delete(toolCallId); }
    if (toolName === 'grep') {
      const skipped = await notLetIn(call.path);
      if (skipped.length) t += `\n\nNot searched, as the person hasn’t let ${skipped.length === 1 ? 'it' : 'them'} in yet (read_file shows ${skipped.length === 1 ? 'it' : 'each'} to them first): ${skipped.join(', ')}`;
    }
    const kept = ledger.add('file', toolName, t);
    return kept === (result.content || []).map((c) => c.text).join('') ? undefined : { content: [{ type: 'text', text: kept }] };
  }

  // Every request: the policy now (the organisation may have turned the assistant off, or changed what is
  // allowed), then the ledger check. A refusal stops the turn and sends nothing.
  async function beforeRequest({ context }, signal) {
    // Stopped: nothing more is sent, and there is nothing to check.
    if (signal?.aborted) return;
    try {
      const policy = await host.policy();
      if (!assistantAllowed(policy)) throw new Refused(ASSISTANT_OFF_TEXT.toLowerCase());
      try { checkAllowed(policy, 'gateway.baseUrl', endpoint); } catch (e) { throw new Refused(e.message); }
      // Past the limit: old page reads trimmed before the check (only words taken out), in this request only.
      if (usage.trimming) {
        const done = donePages(await host.flow().catch(() => null));
        const { messages, trimmed } = trimReads(context.messages, done, (page, why) => ledger.add('tool', 'trimmed', `[Trimmed to keep the conversation short: what you read of ${tag(page)}, ${why === 'done' ? 'whose page is made and tested' : 'which you read again later'}. Read /tab/${page}.txt again if you need it.]`));
        context.messages = messages;
        if (trimmed !== usage.trimmed) { usage.trimmed = trimmed; emit({ type: 'usage', usage: { ...usage } }); }
      }
      checkRequest(ledger, context.messages, { pinned, role: systemPrompt });
    } catch (e) {
      const refused = e instanceof Refused ? e : new Refused('the check before sending failed');
      emit({ type: 'refused', why: refused.message });
      throw refused;
    }
  }

  // ---------------------------------------------------------------- turns

  // An answer's usage: the conversation is now at least this long. Past the limit, old page reads are trimmed from
  // then on.
  function measured({ input, output, cached = 0, cacheWrite = 0 }) {
    Object.assign(usage, {
      context: input + output, input: usage.input + input, output: usage.output + output,
      cached: usage.cached + cached, cacheWrite: usage.cacheWrite + cacheWrite, requests: usage.requests + 1,
    });
    perRequest.push({ input, cached, cacheWrite, output });
    if (usage.context >= limits.context) usage.trimming = true;
    emit({ type: 'usage', usage: { ...usage, limit: limits.context } });
  }

  async function turn(message) {
    // The connection and the policy afresh for every turn: Settings or the organisation may have changed them.
    const config = await host.config();
    endpoint = config.endpoint;
    limits = { context: Number(config.assistantContextTokens) || 200000, page: Number(config.assistantPageTokens) || 8000 };
    resetAgent();
    configureAgent({
      model: config.model, api: config.agentApi || config.api, apiBase: config.apiBase, apiKey: config.apiKey || undefined, fetch: meteredFetch(config.fetch, measured, { onWait: (seconds) => emit({ type: 'wait', seconds }) }),
      ...(config.maxTokens ? { maxTokens: config.maxTokens } : {}),
      builtinTools: BUILTINS, systemPrompt, tools: tools(), mounts, upperBackend: upper,
      beforeRequest, beforeToolCall, afterToolCall, aroundToolCall,
    });
    controller = new AbortController();
    const user = { id: `u-${history.length}`, role: 'user', content: message, createdAt: Date.now() };
    const before = history.length;
    history.push(user);
    const said = new Map();
    let error = null;
    try {
      for await (const e of runTurn(history.slice(0, before), message, threadId, undefined, { signal: controller.signal })) {
        if (e.type === 'message' && ['assistant', 'tool'].includes(e.message.role)) said.set(e.message.id, e.message);
        if (e.type === 'message_delta') emit({ type: 'delta', id: e.id, delta: e.delta });
        if (e.type === 'message' && e.message.role === 'assistant' && e.message.content) emit({ type: 'message', id: e.message.id, text: e.message.content, plain: plainWords(e.message.content, await host.flow().catch(() => ({})), { pages: true }) });
        if (e.type === 'error') error = e.error;
      }
    } finally { controller = null; }
    // A call Stop let go of has only the error it was stopped with: the conversation says so instead, in words the
    // ledger holds, so the next message can be sent.
    const stoppedHere = (m) => m.role === 'tool' && m.isError && !ledger.has(typeof m.content === 'string' ? m.content : '');
    for (const m of said.values()) {
      if (stoppedHere(m)) said.set(m.id, { ...m, content: ledger.add('tool', m.name || 'tool', 'The person pressed Stop before this finished, so you weren’t told what it did. Read the flow before doing it again, and only if they ask.') });
    }
    history.push(...said.values());
    if (closed) return { ok: false };
    if (error) emit({ type: 'error', error });
    emit({ type: 'done' });
    return { ok: !error, error };
  }

  const session = {
    ledger, history, changes, lookedAt,
    /** The conversation's size: { context, input, output, requests, trimming, trimmed, limit }. */
    get usage() { return { ...usage, limit: limits.context }; },
    /** What the conversation cost: { usage, requests: [{ input, cached, cacheWrite, output }], calls: [{ name, path?, refused }] }. */
    get metrics() { return { usage: { ...usage, limit: limits.context }, requests: perRequest.map((r) => ({ ...r })), calls: calls.map((c) => ({ ...c })), templates: templates.map((t) => structuredClone(t)) }; },
    get busy() { return !!controller; },
    get started() { return started; },
    get closed() { return closed; },
    /**
     * Start: the tool-calling check when this connection was never checked (no tool calling: refused, nothing
     * else sent), then the one preview of what the assistant starts from, then the first turn. A start that is
     * refused or fails ends the conversation.
     */
    async start() {
      try {
        const r = await begin();
        if (!started) session.close();
        return r;
      } catch (e) { session.close(); throw e; }
    },
    /** A message the person typed: redacted as the settings say before it is sent. Only once the start was let in. */
    async send(words) {
      if (!started || closed) throw new Error('The assistant hasn’t started: open it again');
      const payload = await host.preview({ purpose: 'assistant-message', title: 'Your message, as the assistant will see it', parts: [{ id: 'message', label: 'Your message', kind: 'text', text: String(words) }], compose: (s) => [{ role: 'user', content: s.message }] });
      if (!payload) return { ok: false, why: 'Cancelled. Nothing was sent.' };
      told.push(String(words));
      return turn(admitOne(payload, String(words), 'message', 'Your message'));
    },
    stop() { controller?.abort(); },
    /** Why Undo can't run on the flow as it is now, or null. */
    undoBlocked(flow) {
      const last = changes.at(-1);
      if (!last) return 'The assistant hasn’t changed anything';
      if (!flow || flowState(flow) !== flowState(last.after)) return 'The flow has changed since the assistant’s last change: undo your own changes first, or change it back manually';
      return null;
    },
    /** Undo the assistant's last change, when the flow is still as it left it. */
    async undo() {
      const last = changes.at(-1);
      if (!last) throw new Error('The assistant hasn’t changed anything');
      await host.updateFlow((f) => {
        const why = session.undoBlocked(f);
        if (why) throw new Error(why);
        for (const k of Object.keys(f)) delete f[k];
        Object.assign(f, structuredClone(last.before));
      });
      changes.pop();
      return last;
    },
    /** End the conversation: nothing of it is kept, the ref maps included. Only notes last. */
    close() {
      closed = true;
      controller?.abort();
      ledger.clear();
      history.length = 0;
      lookedAt.clear();
      views.clear();
      previewed.clear();
      notesSeen.clear();
      notesWritten.clear();
      flowLines.clear();
      redactions.length = 0;
      scrub = (t) => t;
      allowedCalls.clear();
      changes.length = 0;
    },
  };

  async function begin() {
    const config = await host.config();
    const calling = await ensureToolCalling(host, config);
    if (!calling.ok) return { ok: false, why: `No tool calling with this connection: ${calling.why}. The assistant isn’t offered.`, noTools: true };
    const flow = await host.flow();
    const proc = doc(flow);
    if (!proc) return beginWithout(flow);
    // A flow is grounded one route at a time, a stretch at a time (graphScope()), even with no case open: its
    // answers are asked as each decision is met (ask_user with decision) and kept on the route only. Without a route
    // the start would hold the whole procedure and flow: on a large process, tens of thousands of tokens sent again
    // on every turn. Set before the first turn: the tools are pinned from it.
    // A request is the person's own work on the flow as it is: no route, and nothing locked (Undo covers it).
    if (!asked) grounding.route ??= { answers: [], caseId: null };
    if (!asked) for (const p of flow.pages) if (lockable(p)) grounding.locked.add(p.id);
    const notes = await host.notes.all();
    const l = host.library();
    const systemNotes = (proc.systems || []).flatMap((s) => {
      const mine = notes[systemNotePath(s.id)];
      const shared = (l?.lib?.context || []).find((c) => c.path === `context/systems/${s.id}.md`);
      return [mine ? { path: systemNotePath(s.id), text: mine } : null, shared ? { path: `/library/${shared.path}`, text: shared.text, library: true } : null].filter(Boolean);
    });
    // Named by the library's source it comes from, when it has one.
    const source = flow.procedure.from === 'library' ? (l?.lib?.procedures || []).find((b) => b.id === proc.id)?.source?.name || '' : '';
    // The library's other procedures in its group, by name, so a library flow made from one is found as an example.
    const group = groupOf(proc, l?.lib?.groups);
    const others = group ? (l?.lib?.procedures || []).filter((b) => b.id !== proc.id && b.doc.group === group.id).map((b) => ({ id: b.id, name: b.name })) : [];
    // The other files there are to read, by path, so the first turns aren't spent listing folders.
    const given = new Set(systemNotes.map((n) => n.path));
    const more = [...Object.keys(notes), ...Object.keys(l ? libraryFiles(l.lib, l.flows) : {})].filter((x) => !given.has(x)).sort();
    const parts = [
      ...(asked ? [{ id: 'request', label: 'What you asked for', kind: 'text', text: asked }] : []),
      // A graph being grounded: only the stretch's steps (flowfiles.js graphScope()); a whole large process would be
      // tens of thousands of tokens.
      { id: 'procedure', label: 'The procedure', kind: 'text', text: procedureText(proc, { source, group, others, only: (startSteps = graphScope(flow, grounding)?.steps || null) }) },
      { id: 'draft', label: 'The draft flow', kind: 'text', text: flowIndex(flow, grounding) },
      ...systemNotes.map((n, i) => ({ id: `note${i}`, label: `Notes: ${n.path}`, kind: 'text', text: n.text })),
      { id: 'files', label: 'Other files the assistant can read', kind: 'text', text: [...(Object.keys(notes).length ? [] : ['- /memory/: no notes yet']), ...more.map((x) => `- ${x}`)].join('\n') || '- none' },
    ];
    let sent = null;
    // A long procedure or draft: its first lines in the start, the rest read from its file. The person sees all of it.
    const context = Number(config.assistantContextTokens) || 200000;
    // A request needs only the part it is about, which it finds in the files: a large graph, whole, would be tens of
    // thousands of tokens sent again on every turn.
    const shares = asked ? REQUEST_SHARE : START_SHARE;
    const part = (text, file, share, what) => {
      const head = headOf(text, Math.floor(context * share) * CHARS_PER_TOKEN, file);
      return head.more ? `${head.text}\n\n[${what} is long, ${head.more}.]` : text;
    };
    const payload = await host.preview({
      purpose: 'assistant-start', title: 'What the assistant starts from', parts,
      compose: (s) => {
        sent = s;
        return [{ role: 'user', content: [
          asked ? `${ASKED}\n\n${s.request}\n\nHere is what I let you see.`
          : resumed
            ? 'Help me carry on grounding this draft flow. An earlier conversation with you about it ended before we finished (the sidebar closed), and you don’t have it: the draft below is the flow as it is now, with what you changed then. Carry on from there, without redoing what is done. Here is what I let you see.'
            : grounding.route?.caseId ? 'Help me ground this draft flow along the route a case of mine takes: the pages on it that aren’t grounded yet. Pages grounded for earlier routes are locked. Here is what I let you see.'
              : 'Help me ground this draft flow one route at a time: no case is open, so ask me which answer to take at each decision as you meet it. Ground the pages on the route that aren’t grounded yet; pages grounded for earlier routes are locked. Here is what I let you see.',
          `## /procedure/procedure.md\n\n${part(s.procedure, '/procedure/procedure.md', shares.procedure, 'The procedure')}`,
          `## /flow/flow.md\n\n${part(s.draft, '/flow/flow.md', shares.flow, 'The draft')}`,
          ...systemNotes.map((n, i) => `## ${n.path}\n\n${s[`note${i}`]}`),
          `## Other files you can read\n\n${s.files}`,
        ].join('\n\n') }];
      },
    });
    if (!payload) return { ok: false, why: 'Cancelled. Nothing was sent.' };
    for (const p of parts) learn(p.text, sent[p.id]);
    if (asked) told.push(asked);
    procedureSent = sent.procedure;
    flowSent = { [INDEX]: sent.draft };
    flowLines.set('', '');
    letInLines(scrub(flowIndex(flow, grounding)), sent.draft);
    systemNotes.forEach((n, i) => (n.library ? previewed : notesSeen).set(n.path, sent[`note${i}`]));
    const first = ledger.admit(payload, 'start', 'What the assistant starts from');
    started = true;
    return turn(first);
  }

  // A flow with no procedure (New flow, built manually or described to the assistant, or a flow made another way):
  // the start is its name, the person's words for the work if they gave any, and the flow as it is; the assistant
  // asks what it needs, writes the steps (write_steps), then grounds them as it would a procedure's.
  async function beginWithout(flow) {
    if (grounding.route) return { ok: false, why: 'This flow has no procedure, so it has no routes to ground with a case' };
    // Its steps are grounded one case at a time, as a procedure's are: this conversation grounds the route a case of
    // the person's takes, asked at each decision as it is met (ask_user with decision). No case is open while it
    // builds, so the answers are kept on the route only. Set before the first turn: the tools are pinned from it.
    if (!asked) grounding.route = { answers: [], caseId: null };
    const notes = await host.notes.all();
    const l = host.library();
    const more = [...Object.keys(notes), ...Object.keys(l ? libraryFiles(l.lib, l.flows) : {})].sort();
    const words = String(flow.guidance || '').trim();
    const parts = [
      ...(asked ? [{ id: 'request', label: 'What you asked for', text: asked }] : []),
      { id: 'about', label: 'The flow’s name, and how the work is done in your words', text: `The flow is called “${flow.name || 'New flow'}”.${words ? `\n\nHow the work is done, in my words:\n${words}` : ''}` },
      { id: 'draft', label: 'The flow as it is', text: flowIndex(flow, grounding) },
      { id: 'files', label: 'Other files the assistant can read', text: [...(Object.keys(notes).length ? [] : ['- /memory/: no notes yet']), ...more.map((x) => `- ${x}`)].join('\n') || '- none' },
    ];
    let sent = null;
    const payload = await host.preview({
      purpose: 'assistant-start', title: 'What the assistant starts from', parts,
      compose: (s) => {
        sent = s;
        return [{ role: 'user', content: [
          asked ? `${ASKED}\n\n${s.request}\n\nHere is what I let you see.`
          : resumed
            ? 'Help me carry on building this flow. An earlier conversation with you about it ended before we finished (the sidebar closed), and you don’t have it: the flow below is as it is now, with what you changed then. Carry on from there, without redoing what is done. Here is what I let you see.'
            : `Help me build this flow. It has no procedure${flow.pages.some((p) => p.draft) ? '' : ' and no steps yet'}: ${words ? 'I’ve said how the work is done, in my own words' : 'I haven’t said how the work is done yet'}. Ask me what you need to know, then write its steps with write_steps and ground them with me along the route a case of mine takes: the others are grounded later, with cases that take them. Here is what I let you see.`,
          `## About the flow\n\n${s.about}`,
          `## /flow/flow.md\n\n${s.draft}`,
          `## Other files you can read\n\n${s.files}`,
        ].join('\n\n') }];
      },
    });
    if (!payload) return { ok: false, why: 'Cancelled. Nothing was sent.' };
    for (const p of parts) learn(p.text, sent[p.id]);
    if (asked) told.push(asked);
    flowSent = { [INDEX]: sent.draft };
    flowLines.set('', '');
    letInLines(scrub(flowIndex(flow, grounding)), sent.draft);
    const first = ledger.admit(payload, 'start', 'What the assistant starts from');
    started = true;
    return turn(first);
  }

  return session;
}
