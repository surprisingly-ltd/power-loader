// What the assistant has been let see, and the check on every request it makes (docs/plans/procedures.md,
// *Privacy*). Content enters the conversation only through a preview the person accepted (the start, a look at a
// tab, a typed message or answer, a library file) or as a result of one of its own tools (the flow's structure,
// notes checked when written), and each is registered here with its exact text. aquarium's beforeRequest hook calls
// checkRequest() with every request before it is sent: every part of every message must be the fixed system
// prompt, a ledger entry, the model's own output, or one of the fixed errors the harness gives a bad tool call.
// Anything else stops the request, so nothing is sent. Placeholders work as in the ✦ requests: the approved
// payloads, with their ref maps, are kept for this conversation only.
import { restoreText } from '../ai/boundary.js';

const PLACEHOLDER = /<redacted:[a-z_]+\|ref:[a-z0-9]+\.\d+[^<>]{0,80}>/g;
const PLACEHOLDER_NS = /<redacted:[a-z_]+\|ref:([a-z0-9]+)\.\d+/;
// The date line aquarium puts in the system prompt, the only part of it that changes from day to day.
const TODAY = /Today's date is [^.\n]*\./g;

/** The placeholders in a string. */
export const placeholdersIn = (s) => String(s ?? '').match(PLACEHOLDER) || [];

/** A conversation's ledger: what has been let in, and the payloads whose placeholders it may restore. */
export function createLedger() {
  const entries = [];
  const texts = new Set();
  const payloads = [];
  let scrub = (t) => t;
  return {
    entries,
    /**
     * What the person redacted at the start, kept out of everything the conversation's own tools and files say
     * later: fn(text) puts each redacted text's placeholder back in its place (session.js).
     */
    setScrub(fn) { scrub = fn; },
    /**
     * Register text that may now be sent, saying where it came from. Returns the text as registered: a tool's
     * result or a file's text with what the person redacted at the start as its placeholder.
     */
    add(source, label, text) {
      const t = source === 'tool' || source === 'file' ? scrub(String(text)) : String(text);
      if (!texts.has(t)) { texts.add(t); entries.push({ n: entries.length + 1, source, label, text: t, at: new Date().toISOString() }); }
      return t;
    },
    has: (text) => texts.has(String(text)),
    /** An approved payload (lib/ai/boundary.js): each message's text is registered, and its placeholders can be restored. */
    admit(payload, source, label) {
      payloads.push(payload);
      const out = payload.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.filter((p) => p.type === 'text').map((p) => p.text).join(''))).join('\n\n');
      return this.add(source, label, out);
    },
    /**
     * Restore the placeholders in a string, strictly, from the payload that issued them: { ok, value }. A string
     * with none comes back as it is.
     */
    restore(str) {
      const s = String(str ?? '');
      const found = placeholdersIn(s);
      if (!found.length) return { ok: !/<\/?redacted:|redacted:[a-z_]*\|ref:/i.test(s), value: s };
      const ns = new Set(found.map((t) => PLACEHOLDER_NS.exec(t)?.[1]));
      if (ns.size !== 1) return { ok: false, value: '' };
      const payload = payloads.find((p) => p.ns === [...ns][0]);
      if (!payload) return { ok: false, value: '' };
      const r = restoreText(payload, s);
      return r.ok ? { ok: true, value: r.value } : { ok: false, value: '' };
    },
    /** Forget everything: the assistant was closed. */
    clear() { entries.length = 0; texts.clear(); payloads.length = 0; scrub = (t) => t; },
    get size() { return entries.length; },
  };
}

/** Why a request was refused: never quoting what was refused (*Privacy*). */
export class Refused extends Error {
  constructor(why) { super(`Nothing was sent: ${why}`); this.name = 'Refused'; }
}

const textOf = (content) => (typeof content === 'string' ? [content] : (content || []).map((p) => (p.type === 'text' ? p.text : null)));
const systemText = (m) => [...textOf(m.content), ...Object.values(m.sections || {}).filter((s) => typeof s === 'string')].join('\n\n').replace(TODAY, "Today's date is …");
const toolsOf = (m) => JSON.stringify(m.toolsAdded || []) + JSON.stringify(m.toolsRemoved || []);

// The errors the harness gives a tool call it never ran: an unknown tool, arguments that fail validation, or a
// turn cancelled. Each holds only the call's own name and arguments, which the model wrote.
function harnessError(text, call) {
  if (!call) return false;
  if (text === `Tool ${call.name} not found` || text === 'Operation aborted' || text === 'Tool execution was blocked') return true;
  // A call left without a result when a turn stopped, answered for it when the conversation goes on.
  if (text === `Tool call ${call.name} with id ${call.id} was cancelled - another message came in before it could be completed.`) return true;
  // Arguments that fail validation, said back as the call made them, with the tool's own defaults filled in.
  const marker = '\n\nReceived arguments:\n';
  const head = `Validation failed for tool "${call.name}":\n`;
  if (!text.startsWith(head) || !text.includes(marker)) return false;
  // Each problem as the validator words it: a path in the arguments, and what is wrong there.
  const problems = text.slice(head.length, text.lastIndexOf(marker)).split('\n');
  if (!problems.every((l) => /^ {2}- [^:\n]{0,200}: [^\n]{1,300}$/.test(l) || l === 'Unknown validation error')) return false;
  let back;
  try { back = JSON.parse(text.slice(text.lastIndexOf(marker) + marker.length)); } catch { return false; }
  const given = call.arguments && typeof call.arguments === 'object' ? call.arguments : {};
  if (!back || typeof back !== 'object' || Array.isArray(back)) return false;
  return Object.entries(back).every(([k, v]) => (Object.hasOwn(given, k) ? JSON.stringify(v) === JSON.stringify(given[k]) : DEFAULTS.has(JSON.stringify(v))));
}
// The defaults aquarium's file tools fill in before validating: an offset, a limit, a flag, the root, nothing (an
// empty string, or grep's glob, null).
const DEFAULTS = new Set(['0', '100', 'false', '"/"', '""', 'null']);

/**
 * The check aquarium's beforeRequest runs on every request (lib/assistant/session.js). messages: the
 * request's messages as the provider will send them. pinned: { system } holds the first request's system messages,
 * which every later one must match (the prompt and the tools never change in a conversation); role: the fixed
 * prompt, which the system prompt must start with. Throws Refused for anything that isn't the system prompt, a
 * ledger entry, the model's own output or a harness error for one of its calls; a picture is never sent.
 */
export function checkRequest(ledger, messages, { pinned, role }) {
  const system = messages.filter((m) => m.role === 'system');
  if (!system.length || !systemText(system[0]).startsWith(role)) throw new Refused('the request didn’t start with the assistant’s own instructions');
  const shape = system.map((m) => `${systemText(m)}\u0000${toolsOf(m)}`);
  if (!pinned.system) pinned.system = shape;
  else if (shape.length !== pinned.system.length || shape.some((s, i) => s !== pinned.system[i])) throw new Refused('the assistant’s instructions or tools changed during the conversation');
  const calls = new Map();
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'assistant') {
      for (const p of m.content || []) if (p.type === 'toolCall') calls.set(p.id, p);
      continue;
    }
    const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content || [];
    if (parts.some((p) => p.type !== 'text')) throw new Refused('the assistant never sends pictures');
    if (m.role === 'user') {
      if (!parts.every((p) => ledger.has(p.text))) throw new Refused('a message held text you hadn’t let in');
      continue;
    }
    if (m.role === 'toolResult') {
      const text = parts.map((p) => p.text).join('');
      if (ledger.has(text) || (m.isError && harnessError(text, calls.get(m.toolCallId)))) continue;
      throw new Refused(`the result of ${m.toolName || 'a tool'} held text you hadn’t let in`);
    }
    throw new Refused('the request held a message of a kind the assistant doesn’t send');
  }
}
