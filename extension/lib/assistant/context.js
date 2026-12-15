// The conversation's size, and keeping it under a limit (docs/plans/procedures.md, *The assistant*).
// The size is measured, not guessed: each answer's usage, as the provider reports it in its stream, read from a copy
// of the response the assistant's own fetch receives. Once a request passes the limit (the AI settings'
// assistantContextTokens), every later request is trimmed before it is checked and sent: what the assistant read of a
// page whose template is made and tested, or of a page it has read again since, is replaced by a fixed line saying
// so. Only words are taken out, never put in, so the ledger's check on every request holds as before.
// A page is read whole once (open_page gives its first lines, read_file /tab/<page>.txt the rest).
import { validateFlow } from '../flows.js';

/** About this many characters to a token: for how much of a page open_page gives. The conversation's size is measured. */
export const CHARS_PER_TOKEN = 4;

/**
 * How much of the conversation's limit the start may give of /procedure/procedure.md and of /flow/flow.md. A procedure
 * near every limit is about 140k tokens and its draft's flow.md 55k: whole, the start alone would fill a 200k
 * conversation. The person still sees all of each; the rest is read from its file.
 */
export const START_SHARE = { procedure: 0.25, flow: 0.1 };
// A start from the person's request: smaller, as the request is about a part of the flow (session.js).
export const REQUEST_SHARE = { procedure: 0.04, flow: 0.04 };

/**
 * The first lines of a long text that fit in max characters, as open_page and the start give a long page or file:
 * { text, more }. more says where the rest is ('' when the text is all there): what to grep, and the offset
 * read_file starts the rest from (its offset counts lines from 0). A first line longer than max is cut at max, never
 * splitting a character, so no line is ever given whole past the limit.
 */
export function headOf(text, max, file) {
  const lines = text.split('\n');
  let shown = 0;
  // The lines' lengths and the line breaks between them: a first line of exactly max characters is shown whole.
  for (let size = 0; shown < lines.length && size + (shown ? 1 : 0) + lines[shown].length <= max; shown++) size += (shown ? 1 : 0) + lines[shown].length;
  if (shown === lines.length) return { text, more: '' };
  const how = `find what you need in ${file} with grep, or read the rest with read_file`;
  if (shown) return { text: lines.slice(0, shown).join('\n'), more: `${lines.length} lines; lines 1 to ${shown} here: ${how}, offset ${shown}` };
  let cut = '';
  for (const ch of lines[0]) { if (cut.length + ch.length > max) break; cut += ch; }
  return { text: cut, more: `${lines.length} line${lines.length === 1 ? '' : 's'}; the first ${cut.length} characters of line 1 here: ${how}, offset 0` };
}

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

/** The longest wait for a busy endpoint's Retry-After, and the wait when it gives none (ms). */
export const BUSY_WAIT = Object.freeze({ max: 60_000, none: 20_000 });

/** How long a 429's Retry-After asks to wait (seconds, or an HTTP date), within BUSY_WAIT: ms. */
export function busyWait(res, now = Date.now()) {
  const after = res?.headers?.get?.('retry-after');
  const asked = after == null ? NaN : /^\s*\d+\s*$/.test(after) ? Number(after) * 1000 : Date.parse(after) - now;
  return Math.min(Number.isFinite(asked) && asked >= 0 ? asked : BUSY_WAIT.none, BUSY_WAIT.max);
}

/**
 * A fetch that measures: each answer's usage goes to onUsage once it has all arrived. The answer itself is untouched.
 * A request the endpoint turns away as busy (429: a gateway's limit on tokens a minute, which a long conversation can
 * reach) is sent once more, the same request, after the wait it asks for (busyWait()); onWait(seconds) says so first.
 * Stop (init.signal) ends the wait. A second 429 is the answer, as it came.
 */
export function meteredFetch(fetchFn, onUsage, { onWait = () => {}, sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
}) } = {}) {
  return async (input, init) => {
    let res = await fetchFn(input, init);
    // Only a body that can be sent again: the JSON text a model request is.
    if (res?.status === 429 && (init?.body === undefined || typeof init.body === 'string')) {
      const ms = busyWait(res);
      res.body?.cancel?.().catch(() => {});
      onWait(Math.round(ms / 1000));
      init?.signal?.throwIfAborted?.();
      await sleep(ms, init?.signal);
      res = await fetchFn(input, init);
    }
    if (res?.ok && typeof res.clone === 'function') {
      res.clone().text().then((body) => { const u = usageOf(body); if (u) onUsage(u); }, () => {});
    }
    return res;
  };
}

// The page a call read, if it read one: open_page's, or a snapshot's file (/tab/<page>.txt) read_file read.
const TAB_FILE = /^tab\/([^/]+)\.txt$/;
function pageRead(call) {
  if (call.name === 'open_page') return call.arguments?.page;
  if (call.name === 'read_file') return TAB_FILE.exec(String(call.arguments?.file_path ?? '').replace(/^\/+/, ''))?.[1];
  return undefined;
}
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
    const page = call ? pageRead(call) : undefined;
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
