// The blueprint assistant's pane, in a flow's overview in Build, and Assistant's notes on the Blueprints tab
// (docs/plans/blueprints.md, *The blueprint assistant*). The conversation itself is lib/blueprint-agent/session.js;
// this is the person's side of it: the start, their messages, the assistant's questions (where a system is, what
// the procedure leaves out), the previews, what the assistant changed with Undo, and what it has seen. Nothing of a
// conversation is kept: closing the pane ends it; only the assistant's notes last. Every word from the model or a
// blueprint reaches the page as text, never HTML.
/* global browser */
import { h, plural, announce, describeError } from '../ui/dom.js';
import { confirmDialog } from '../ui/dialog.js';
import { allowed } from '../lib/access.js';
import { getPolicy } from '../lib/policy.js';
import { previewBeforeSend } from '../lib/ai/boundary.js';
import { ASSISTANT_OFF_TEXT, aiReady, assistantAllowed, assistantConfig, assistantOffered, getSettings, saveSettings, toolCallingCheck } from '../lib/ai/settings.js';
import { setSystemAddress } from '../lib/blueprints.js';
import { pageValues, pageTextOf, setBlueprintSystem, updateFlow } from '../lib/core.js';
import { modelReady, scanText } from '../lib/privacy-client.js';
import { createSession } from '../lib/blueprint-agent/session.js';
import { noteProblem, notesStore, otherNotes, writeNote } from '../lib/blueprint-agent/notes.js';
import { boundaryContext } from './privacy.js';
import { libraryFlows, templateForAssistant } from './flows.js';

export const asUi = {
  flowId: null, // the flow the conversation is about
  session: null,
  starting: false,
  log: [], // [{ n, who: 'assistant' | 'you' | 'tool' | 'refused' | 'error', text }]
  message: '', // what the person is typing
  pending: null, // a question for the person: { kind: 'ask' | 'system', …, resolve }
  seenOpen: false,
  noteEdit: null, // the note being edited on the Blueprints tab: { path, text }
};
let n = 0;
let heard = 0; // the last log entry announced
// A log entry, said once through announce(): the entries since the last, together, once the current task is done
// (several can arrive at once, and a second announcement would cut off the first). What the person did themselves
// isn't said back to them.
const say = (who, text) => {
  asUi.log.push({ n: ++n, who, text: String(text) });
  if (n === heard + 1) queueMicrotask(sayNew);
};
function sayNew() {
  const fresh = asUi.log.filter((x) => x.n > heard && x.who !== 'you');
  heard = n;
  if (fresh.length) announce(fresh.map((x) => `${WHO[x.who]}: ${x.text}`).join('\n'), { error: fresh.some((x) => x.who === 'refused' || x.who === 'error') });
}
// Focus on what to do next, once the pane is drawn (render() draws synchronously).
const focusKey = (key) => { const el = document.querySelector(`[data-key="${key}"]`); el?.focus(); return !!el; };
const isWeb = (url) => /^https?:/.test(url || '');

/** Is the assistant offered here: the remote AI on, the organisation allowing it, tool calling not found missing, no case open? */
export const assistantHere = (context) => assistantOffered(context.data.settings, context.data.policy) && !context.data.case;

/** Why the assistant isn't offered here, or null when it is: { why, settings } (settings: it is fixed in Settings). */
export function assistantWhyNot({ data }) {
  if (!aiReady(data.settings, data.policy)) return { why: 'The ✦ Remote AI is off', settings: true };
  if (!assistantAllowed(data.policy)) return { why: ASSISTANT_OFF_TEXT };
  const check = toolCallingCheck(data.settings, data.policy);
  if (check?.ok === false) return { why: `Your model didn’t use tools when its connection was tested${check.why ? ` (${check.why.replace(/\.$/, '')})` : ''}`, settings: true };
  if (data.case) return { why: 'A case is open: finish or discard it first' };
  return null;
}

/** Start the assistant on a flow just made from a procedure: the pane opens, and the start is previewed. */
export const startAssistant = (context, flow) => openAssistant(context, flow);

// The sidebar's context as it is now (sidebar.js sets it): data is loaded afresh on every storage change, so a
// conversation never works from the data it started with.
let current = null;
export function useContext(fn) { current = fn; }

// What the conversation needs from the browser and the person (session.js's host).
function hostFor(start, flowId) {
  const live = () => current?.() || start;
  const ask = (pending) => new Promise((resolve) => {
    asUi.pending = { ...pending, resolve: (v) => { asUi.pending = null; resolve(v); live().act.render(); focusKey('as-message'); } };
    live().act.render();
    focusKey('as-pending-title');
  });
  return {
    config: () => assistantConfig(),
    policy: () => getPolicy(),
    async toolCalling() { return toolCallingCheck(await getSettings(), await getPolicy()); },
    async saveToolCalling(result, config) {
      await saveSettings({ toolCalling: { baseUrl: config.baseUrl, model: config.model, api: config.api, ok: result.ok, ...(result.ok ? {} : { why: result.why }), at: new Date().toISOString() } });
    },
    async flow() {
      const { flows = [] } = await browser.storage.local.get('flows');
      const f = flows.find((x) => x.id === flowId);
      if (!f) throw new Error('That flow is no longer on this computer');
      return f;
    },
    updateFlow: (fn) => updateFlow(flowId, fn),
    library: () => { const c = live(); return c.data.lib ? { lib: c.data.lib, flows: libraryFlows(c) } : null; },
    systems: () => live().data.blueprintSystems || {},
    notes: notesStore(),
    scan: async (text) => (modelReady() ? scanText(text).catch(() => []) : []),
    modelReady: async () => modelReady(),
    // A note is shown before it is kept when it replaces one the assistant didn't write in this conversation, or
    // when the on-device model isn't ready (the patterns alone can miss a name).
    confirmNote: (path, text, { replaces = false } = {}) => confirmDialog({
      title: `Keep the assistant’s note ${path}?`,
      text: `${replaces ? 'It replaces the note kept there now, which the assistant didn’t write in this conversation.' : 'The on-device privacy model isn’t ready, so check it holds no one’s details.'}\n\n${text}`,
      confirm: 'Keep the note', cancel: 'Don’t keep it',
    }),
    caseOpen: async () => !!(await browser.storage.local.get('case')).case,
    async preview(request, { tab } = {}) {
      // A page's own values are treated as personal, as when a template is asked for while a flow is authored.
      const values = tab ? await pageValues(tab.id).catch(() => []) : [];
      const extraKnown = [...new Set(values.map((v) => String(v).trim()).filter((v) => v.length > 2 && v.length <= 200))].map((text) => ({ category: 'reference', text }));
      return previewBeforeSend(request, await boundaryContext({ ...live(), extraKnown }, request.parts));
    },
    tab: async () => { const { ui } = live(); return ui.page && isWeb(ui.page.url) ? { id: ui.page.id, url: ui.page.url, title: ui.page.title } : null; },
    pageText: (tab) => pageTextOf(tab.id),
    readAllowed: (url) => allowed(live().data.access, url, 'read').ok,
    askSystem: (system, known) => ask({ kind: 'system', system, known }),
    askUser: ({ question, options, answerTo }) => ask({ kind: 'ask', question, options, answerTo }).then((v) => (v == null ? null : { answer: v })),
    makeTemplate: (pageId) => templateForAssistant(live(), flowId, pageId),
    // Each entry is said once, by say().
    onEvent: (e) => {
      if (e.type === 'message') say('assistant', e.text);
      else if (e.type === 'change') say('tool', e.plain || e.said);
      else if (e.type === 'tool' && e.refused) say('couldnt', e.plain || e.said);
      else if (e.type === 'refused') say('refused', e.why);
      else if (e.type === 'failure') say('error', `${e.name} didn’t work: ${describeError(e.error)}`);
      else if (e.type === 'error') say('error', `The assistant stopped: ${e.error}`);
      if (e.type !== 'delta') live().act.render();
    },
  };
}

/** End the conversation: nothing of it is kept. */
export function closeAssistant() {
  asUi.pending?.resolve(null);
  asUi.session?.close();
  Object.assign(asUi, { flowId: null, session: null, starting: false, log: [], message: '', pending: null, seenOpen: false });
  heard = n;
}

async function openAssistant(context, flow) {
  closeAssistant();
  Object.assign(asUi, { flowId: flow.id, starting: true });
  context.act.render();
  focusKey('as-title');
  // A start that is cancelled or fails ends the conversation (session.js closes it): the pane goes, saying why,
  // and focus goes back to the button.
  const ended = (why, error) => {
    closeAssistant();
    (current?.() || context).act.render();
    focusKey('bp-assistant');
    announce(why, { error });
  };
  try {
    const [bundle, prompt] = await Promise.all([
      import('../vendor/aquarium.js'),
      fetch(browser.runtime.getURL('prompts/blueprint-assistant.md')).then((r) => { if (!r.ok) throw new Error('Could not load the assistant’s instructions'); return r.text(); }),
    ]);
    if (asUi.flowId !== flow.id) return;
    const session = createSession({ bundle, host: hostFor(context, flow.id), flowId: flow.id, systemPrompt: prompt });
    asUi.session = session;
    say('you', 'Started the assistant on this flow.');
    const r = await session.start();
    if (asUi.session !== session) return;
    if (!session.started) { ended(r.why || 'The assistant didn’t start', !!r.noTools); return; }
  } catch (e) {
    if (asUi.flowId === flow.id) ended(`The assistant couldn’t start: ${describeError(e)}`, true);
    return;
  } finally {
    asUi.starting = false;
  }
  (current?.() || context).act.render();
}

async function sendMessage(context) {
  const words = asUi.message.trim();
  if (!words || !asUi.session || asUi.session.busy) return;
  say('you', words);
  asUi.message = '';
  context.act.render();
  try {
    const r = await asUi.session.send(words);
    if (r.ok === false && r.why) { asUi.log.pop(); asUi.message = words; announce(r.why); }
  } catch (e) { say('error', describeError(e)); }
  context.act.render();
  focusKey('as-message');
}

async function undoLast(context) {
  try {
    const last = await asUi.session.undo();
    say('you', `Undid the assistant’s change: ${last.plain || last.said}`);
  } catch (e) { announce(describeError(e), { error: true }); }
  context.act.render();
  focusKey(asUi.session?.changes.length ? 'as-undo' : 'as-message');
}

// Where a system is, as the panel's Systems keeps it: the site rules asked, kept on this computer, and given to the
// flow's pages for that system that have none. The person sets it; the assistant gets the address's shape.
async function answerSystem(context, system, raw) {
  const typed = String(raw || '').trim();
  if (!typed) { announce(`Type ${system.name}’s address, or use the page in this tab`, { error: true }); return; }
  let address;
  try { address = setSystemAddress({}, system.id, /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)[system.id]; } catch (e) { announce(describeError(e), { error: true }); return; }
  if (!allowed(context.data.access, address, 'navigate').ok) { announce(`Power Loader doesn’t work on this site: the site rules block it, so ${system.name} can’t be there`, { error: true }); return; }
  try {
    // Kept on this computer as the panel's Systems keeps it; the conversation gives the flow's pages the address
    // (as its change, for Undo) and shows the person its shape before the assistant gets it.
    await setBlueprintSystem(system.id, address);
    context.data.blueprintSystems = setSystemAddress(context.data.blueprintSystems || {}, system.id, address);
    say('you', `${system.name} is at ${address}`);
    asUi.pending.resolve(address);
  } catch (e) { announce(describeError(e), { error: true }); }
}

function pendingCard(context) {
  const p = asUi.pending;
  if (!p) return null;
  const title = h('h4', { 'data-key': 'as-pending-title', id: 'as-pending-title', tabindex: '-1', style: 'margin:0' }, p.kind === 'system' ? (p.known ? `Is ${p.system.name} still here?` : `Where is ${p.system.name}?`) : 'The assistant asks');
  const skip = (label) => h('button', { type: 'button', class: 'link sm', 'data-key': 'as-pending-skip', onclick: () => { say('you', 'Didn’t answer.'); p.resolve(null); } }, label);
  if (p.kind === 'system') {
    const here = context.ui.page && isWeb(context.ui.page.url);
    return h('div', { class: 'notice magic stack', role: 'group', 'aria-labelledby': 'as-pending-title', 'data-key': 'as-pending', style: 'gap:6px' },
      title,
      p.system.hint ? h('span', { class: 'small' }, p.system.hint) : null,
      p.known ? [
        h('span', { class: 'small', 'data-key': 'as-system-known' }, 'Remembered on this computer: ', h('code', { style: 'overflow-wrap:anywhere' }, p.known)),
        h('button', { type: 'button', class: 'sm primary', 'data-key': 'as-system-confirm', style: 'align-self:flex-start', onclick: () => answerSystem(context, p.system, p.known) }, 'Yes, it’s there'),
        h('span', { class: 'small muted' }, 'Or say where it is now:'),
      ] : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'sm', 'data-key': 'as-system-here', disabled: !here, onclick: () => answerSystem(context, p.system, context.ui.page.url.split(/[?#]/)[0]) }, 'Use the current tab'),
        here ? h('span', { class: 'small' }, 'This tab: ', h('b', {}, context.ui.page.title || context.ui.page.url)) : h('span', { class: 'small muted' }, 'This tab isn’t showing a web page.')),
      h('label', { class: 'small', for: 'as-system-url' }, `Or type ${p.system.name}’s address`),
      h('div', { class: 'row', style: 'flex-wrap:nowrap' },
        h('input', { type: 'url', id: 'as-system-url', 'data-key': 'as-system-url', placeholder: 'https://…', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); answerSystem(context, p.system, e.target.value); } } }),
        h('button', { type: 'button', class: 'sm', 'data-key': 'as-system-save', onclick: () => answerSystem(context, p.system, document.getElementById('as-system-url')?.value) }, 'Save')),
      skip('Skip'));
  }
  const answer = (v) => { say('you', p.answerTo ? `Answered (kept on this computer).` : v); p.resolve(v); };
  return h('div', { class: 'notice magic stack', role: 'group', 'aria-labelledby': 'as-pending-title', 'data-key': 'as-pending', style: 'gap:6px' },
    title,
    h('p', { class: 'small', style: 'white-space:pre-wrap;margin:0' }, p.question),
    p.answerTo ? h('span', { class: 'small muted' }, `Your answer goes into the email’s ${p.answerTo.part === 'to' ? 'recipient' : 'copy'} on this computer. The assistant is told only that it was set.`) : null,
    p.options?.length ? h('div', { class: 'row' }, p.options.map((o, i) => h('button', { type: 'button', class: 'sm', 'data-key': `as-option-${i}`, onclick: () => answer(o) }, o))) : null,
    h('label', { class: 'small', for: 'as-answer' }, p.options?.length ? 'Or answer in your own words' : 'Your answer'),
    h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('input', { type: p.answerTo ? 'email' : 'text', id: 'as-answer', 'data-key': 'as-answer', multiple: !!p.answerTo, onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) { e.preventDefault(); answer(e.target.value.trim()); } } }),
      h('button', { type: 'button', class: 'sm', 'data-key': 'as-answer-send', onclick: () => { const v = document.getElementById('as-answer')?.value.trim(); if (v) answer(v); else announce('Type an answer, or choose not to answer', { error: true }); } }, 'Answer')),
    skip('Don’t answer'));
}

const WHO = { assistant: 'Assistant', you: 'You', tool: 'Assistant’s change', couldnt: 'The assistant couldn’t', refused: 'Refused', error: 'Problem' };

function seenList() {
  const entries = asUi.session?.ledger.entries || [];
  return h('details', { 'data-key': 'as-seen', open: asUi.seenOpen, ontoggle: (e) => { asUi.seenOpen = e.target.open; } },
    h('summary', {}, `What the assistant has seen · ${entries.length}`),
    h('p', { class: 'small muted' }, 'Everything sent to the AI is built from these, and each request is checked against them before it leaves.'),
    entries.length ? h('ol', { class: 'plain stack', style: 'gap:6px' }, entries.map((x) => h('li', { class: 'stack', style: 'gap:2px' },
      h('span', { class: 'small' }, h('b', {}, x.label), ` · ${{ start: 'the start', look: 'a page you let in', message: 'your message', answer: 'your answer', file: 'a file it read', tool: 'its tool’s result' }[x.source] || x.source}`),
      h('pre', { class: 'small', style: 'white-space:pre-wrap;max-height:160px;overflow:auto;margin:0', tabindex: '0', 'aria-label': `${x.label}, as sent` }, x.text.length > 4000 ? `${x.text.slice(0, 4000)}…` : x.text)))) : h('p', { class: 'small muted' }, 'Nothing yet.'));
}

/** A case opened (here or elsewhere): the assistant does nothing while one runs, so it is closed. */
export function caseOpened() {
  if (!asUi.flowId) return;
  closeAssistant();
  announce('The assistant was closed: it does nothing while a case is open');
}

/**
 * The pane, while the assistant is open for this flow: in the flow's overview and above a page's editor, so the
 * conversation, Stop, Undo and the assistant's questions stay in view when one of its tools opens a page.
 */
export function assistantPane(context, flow) {
  if (asUi.flowId !== flow.id) return null;
  if (context.data.case) { caseOpened(); return null; }
  const s = asUi.session;
  const busy = asUi.starting || !!s?.busy;
  const undoWhy = s?.changes.length ? s.undoBlocked(flow) : null;
  return h('section', { class: 'card stack', 'aria-labelledby': 'as-title', 'data-key': 'as-pane' },
    h('div', { class: 'row between' },
      h('h3', { id: 'as-title', 'data-key': 'as-title', tabindex: '-1', style: 'margin:0' }, '✦ Assistant'),
      h('button', { type: 'button', class: 'link sm', 'data-key': 'as-close', onclick: () => { closeAssistant(); announce('The assistant is closed. Nothing of the conversation is kept; its notes are.'); context.act.render(); focusKey('bp-assistant') || focusKey('fl-back'); } }, 'Close the assistant')),
    h('p', { class: 'small muted' }, 'It works through the procedure with you: where each step is, which label holds each value, and what the procedure leaves out. You see everything before it does; it never clicks or types on a page.'),
    h('h4', { id: 'as-log-title', class: 'sr' }, 'Conversation with the assistant'),
    h('ol', { class: 'plain stack as-log', 'aria-labelledby': 'as-log-title', 'data-key': 'as-log', style: 'gap:6px' },
      asUi.log.map((x) => h('li', { class: x.who === 'refused' || x.who === 'error' ? 'notice bad small' : x.who === 'tool' || x.who === 'couldnt' ? 'small muted' : 'small', 'data-key': `as-log-${x.n}` },
        h('b', {}, `${WHO[x.who]}: `), h('span', { style: 'white-space:pre-wrap' }, x.text)))),
    busy ? h('p', { class: 'small', role: 'status' }, h('span', { class: 'spinner' }), asUi.starting ? ' Starting…' : ' Waiting for the assistant…') : null,
    pendingCard(context),
    s?.started ? [
      h('label', { class: 'field' }, 'Message to the assistant',
        h('span', { class: 'hint' }, 'You see it, with personal details found replaced by placeholders, before it is sent.'),
        h('textarea', { rows: 3, 'data-key': 'as-message', value: asUi.message, oninput: (e) => { asUi.message = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMessage(context); } } })),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'sm magic', 'data-key': 'as-send', disabled: busy || !!asUi.pending, onclick: () => sendMessage(context) }, '✦ Send'),
        busy ? h('button', { type: 'button', class: 'sm', 'data-key': 'as-stop', onclick: () => { asUi.pending?.resolve(null); s.stop(); announce('Stopped'); } }, 'Stop') : null,
        s.changes.length ? h('button', { type: 'button', class: 'sm', 'data-key': 'as-undo', disabled: busy || !!undoWhy, 'aria-describedby': undoWhy ? 'as-undo-why' : undefined, onclick: () => undoLast(context) }, 'Undo the assistant’s last change') : null),
      undoWhy ? h('p', { class: 'small muted', id: 'as-undo-why', 'data-key': 'as-undo-why' }, `Undo isn’t available: ${undoWhy}.`) : null,
      s.changes.length ? h('p', { class: 'small muted' }, `It has made ${plural(s.changes.length, 'change')} in this conversation.`) : null,
      seenList(),
    ] : null);
}

/** In the blueprint panel: ✦ Ground it with the assistant, where it is offered. */
export function assistantButton(context, flow) {
  if (!assistantHere(context) || asUi.flowId === flow.id) return null;
  return h('div', { class: 'stack', style: 'gap:4px' },
    h('button', { type: 'button', class: 'sm magic', 'data-key': 'bp-assistant', style: 'align-self:flex-start', onclick: () => openAssistant(context, flow) }, '✦ Ground it with the assistant'),
    h('span', { class: 'small muted' }, 'You see what it starts from before anything is sent: the procedure, this draft and its notes on these systems.'));
}

// ------------------------------------------------------------------ Assistant's notes, on the Blueprints tab

async function saveNote(context, path, text) {
  const problem = await noteProblem(path, text, { scan: async (t) => (modelReady() ? scanText(t).catch(() => []) : []), count: otherNotes(context.data.assistantNotes, path) });
  if (problem) { announce(problem, { error: true }); return; }
  try { await writeNote(path, text); asUi.noteEdit = null; announce('Note saved'); } catch (e) { announce(describeError(e), { error: true }); return; }
  context.act.render();
  focusKey(`as-note-edit-${path}`);
}

/** Assistant's notes: what it keeps on this computer, one file a system, to read, edit and delete. */
export function assistantNotes(context) {
  const notes = context.data.assistantNotes && typeof context.data.assistantNotes === 'object' ? context.data.assistantNotes : {};
  const paths = Object.keys(notes).sort();
  return h('section', { class: 'card stack', 'aria-labelledby': 'as-notes-title', 'data-key': 'as-notes' },
    h('h3', { id: 'as-notes-title', style: 'margin:0' }, `Assistant’s notes · ${paths.length}`),
    h('p', { class: 'small muted' }, 'What the assistant learned about your systems, for next time.'),
    paths.length ? h('ul', { class: 'plain stack', style: 'gap:8px' }, paths.map((path) => {
      const editing = asUi.noteEdit?.path === path;
      return h('li', { class: 'stack', style: 'gap:4px', 'data-key': `as-note-${path}` },
        h('code', {}, path),
        editing ? [
          h('label', { class: 'sr', for: 'as-note-text' }, `Note ${path}`),
          h('textarea', { id: 'as-note-text', 'data-key': 'as-note-text', rows: 8, value: asUi.noteEdit.text, oninput: (e) => { asUi.noteEdit.text = e.target.value; } }),
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'sm primary', 'data-key': 'as-note-save', onclick: () => saveNote(context, path, asUi.noteEdit.text) }, 'Save'),
            h('button', { type: 'button', class: 'link sm', 'data-key': 'as-note-cancel', onclick: () => { asUi.noteEdit = null; context.act.render(); focusKey(`as-note-edit-${path}`); } }, 'Cancel')),
        ] : [
          h('pre', { class: 'small', style: 'white-space:pre-wrap;margin:0' }, notes[path]),
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'link sm', 'data-key': `as-note-edit-${path}`, onclick: () => { asUi.noteEdit = { path, text: notes[path] }; context.act.render(); focusKey('as-note-text'); } }, 'Edit'),
            h('button', {
              type: 'button', class: 'link sm danger', 'data-key': `as-note-delete-${path}`,
              onclick: async () => {
                if (!await confirmDialog({ title: `Delete ${path}?`, text: 'The assistant won’t have it next time.', confirm: 'Delete note', danger: true })) return;
                try { await writeNote(path, null); announce('Note deleted'); } catch (e) { announce(describeError(e), { error: true }); }
                context.act.render();
                focusKey('as-notes-title');
              },
            }, 'Delete')),
        ]);
    })) : h('p', { class: 'small muted' }, 'None yet. The assistant writes them as it grounds a procedure with you.'));
}

