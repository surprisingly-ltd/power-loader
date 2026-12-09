// The conversation's size, and keeping it under a limit (docs/plans/procedures.md, *The assistant*).
// The size is measured, not guessed: each answer's usage, as the provider reports it in its stream, read from a copy
// of the response the assistant's own fetch receives. Once a request passes the limit (the AI settings'
// assistantContextTokens), every later request is trimmed before it is checked and sent: what the assistant read of a
// page whose template is made and tested, or of a page it has read again since, is replaced by a fixed line saying
// so. Only words are taken out, never put in, so the ledger's check on every request holds as before.
// Pages are read in parts: the person lets the whole page in once, and the assistant reads it a part at a time.
import { validateFlow } from '../flows.js';

/** About this many characters to a token: for cutting a page into parts. The conversation's size is measured. */
export const CHARS_PER_TOKEN = 4;

/**
 * Tokens from one answer's usage, as either api reports it, or null when there is none: { input, output, cached,
 * cacheWrite }. input is the whole request (what the conversation is at least); cached and cacheWrite are the parts
 * of it read from and written to the provider's cache, counted apart so what a request cost can be told from its size.
 */
export function usageOf(body) {
  const found = { input: 0, output: 0, cached: 0, cacheWrite: 0, seen: false };
  const take = (o) => {
    const u = o?.usage || o?.message?.usage;
    if (!u || typeof u !== 'object') return;
    found.seen = true;
    // Chat completions: the prompt's tokens (cached ones within them) and the answer's, in the last chunk
    // (stream_options.include_usage).
    if (Number.isFinite(u.prompt_tokens)) found.input = u.prompt_tokens;
    if (Number.isFinite(u.prompt_tokens_details?.cached_tokens)) found.cached = u.prompt_tokens_details.cached_tokens;
    if (Number.isFinite(u.completion_tokens)) found.output = u.completion_tokens;
    // The Messages API: the input in message_start, cached parts counted apart; the output in message_delta.
    if (Number.isFinite(u.input_tokens)) {
      found.cached = u.cache_read_input_tokens || 0;
      found.cacheWrite = u.cache_creation_input_tokens || 0;
      found.input = u.input_tokens + found.cached + found.cacheWrite;
    }
    if (Number.isFinite(u.output_tokens)) found.output = u.output_tokens;
  };
  const text = String(body ?? '');
  try { take(JSON.parse(text)); } catch {
    for (const line of text.split('\n')) {
      const m = /^data:\s*(\{.*\})\s*$/.exec(line);
      if (m) try { take(JSON.parse(m[1])); } catch { /* not JSON */ }
    }
  }
  return found.seen ? { input: found.input, output: found.output, cached: found.cached, cacheWrite: found.cacheWrite } : null;
}

/** A fetch that measures: each answer's usage goes to onUsage once it has all arrived. The answer itself is untouched. */
export function meteredFetch(fetchFn, onUsage) {
  return async (input, init) => {
    const res = await fetchFn(input, init);
    if (res?.ok && typeof res.clone === 'function') {
      res.clone().text().then((body) => { const u = usageOf(body); if (u) onUsage(u); }, () => {});
    }
    return res;
  };
}

/** A page's text in parts of at most maxChars, cut between lines where it can be. */
export function partsOf(text, maxChars) {
  const s = String(text);
  if (s.length <= maxChars) return [s];
  const parts = [];
  let part = '';
  for (const line of s.split('\n')) {
    for (let piece = line; ;) {
      const room = maxChars - part.length - (part ? 1 : 0);
      if (piece.length <= room) { part += (part ? '\n' : '') + piece; break; }
      if (part) { parts.push(part); part = ''; continue; }
      parts.push(piece.slice(0, maxChars));
      piece = piece.slice(maxChars);
    }
  }
  if (part) parts.push(part);
  return parts;
}

// The tools whose results are a page's text, by the page they name.
const PAGE_READS = new Set(['look_at_tab', 'ask_to_open', 'read_page']);
// A page still being made: what validateFlow() says of a page that isn't made, or isn't tested as it is now.
const NOT_DONE = new Set(['unbound', 'guide-unbound', 'empty', 'untested', 'changed']);

/** The pages of a flow that are made and tested: a step the assistant has finished. */
export function donePages(flow) {
  const open = new Set(validateFlow(flow).filter((i) => NOT_DONE.has(i.code) && i.pageId).map((i) => i.pageId));
  return new Set((flow?.pages || []).filter((p) => p.draft && !open.has(p.id)).map((p) => p.id));
}

/**
 * A request's messages with old page reads trimmed: each read of a page that is done (donePages), and each read of a
 * page read again later in the conversation. note(page, why) gives the fixed line that replaces one, registered
 * with the ledger. The messages are new objects; the conversation's own are left as they were.
 * Returns { messages, trimmed }: the count replaced.
 */
export function trimReads(messages, done, note) {
  const calls = new Map();
  for (const m of messages) if (m.role === 'assistant') for (const p of m.content || []) if (p.type === 'toolCall') calls.set(p.id, p);
  const pageOfResult = (m) => {
    const call = calls.get(m.toolCallId);
    const page = call && PAGE_READS.has(call.name) ? call.arguments?.page : undefined;
    return typeof page === 'string' && page ? page : null;
  };
  // The last read of each page is kept unless the page is done.
  const last = new Map();
  messages.forEach((m, i) => { if (m.role === 'toolResult' && !m.isError) { const page = pageOfResult(m); if (page) last.set(page, i); } });
  let trimmed = 0;
  const out = messages.map((m, i) => {
    if (m.role !== 'toolResult' || m.isError) return m;
    const page = pageOfResult(m);
    if (!page) return m;
    const why = done.has(page) ? 'done' : last.get(page) !== i ? 'again' : null;
    if (!why) return m;
    trimmed += 1;
    return { ...m, content: [{ type: 'text', text: note(page, why) }] };
  });
  return { messages: out, trimmed };
}
