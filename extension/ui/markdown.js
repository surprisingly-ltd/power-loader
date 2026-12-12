// The assistant's messages as Markdown: a small part of it, drawn with h(), so the model's words only ever reach
// the page as text nodes. Never HTML: a tag in a message is shown as it was written.
// Blocks: paragraphs, "-"/"*" and "1." lists, "#" headings (drawn as bold lines), ``` code blocks and "> " quotes.
// Inline: **bold**, *italic* or _italic_, `code`, and [words](https://…) links (http and https only; any other link
// is shown as its words).
// foreign (an option): (text) → the addresses in it that aren't one of the person's sites, [{ start, end }]. Each is
// shown as plain text with "(not one of your systems)" after it, never a link.
import { h } from './dom.js';

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*```/;
const QUOTE = /^\s*>\s?(.*)$/;

/** Markdown text → an array of nodes for h(). */
export function markdown(text, opts = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const para = [];
  const flush = () => { if (para.length) out.push(h('p', {}, inline(para.join('\n'), opts))); para.length = 0; };
  while (i < lines.length) {
    const line = lines[i];
    if (FENCE.test(line)) {
      flush();
      const code = [];
      for (i += 1; i < lines.length && !FENCE.test(lines[i]); i += 1) code.push(lines[i]);
      i += 1;
      out.push(h('pre', { class: 'md-code' }, h('code', {}, code.join('\n'))));
      continue;
    }
    if (!line.trim()) { flush(); i += 1; continue; }
    const head = HEADING.exec(line);
    if (head) { flush(); out.push(h('p', { class: 'md-head' }, h('b', {}, inline(head[1], opts)))); i += 1; continue; }
    if (BULLET.test(line) || NUMBER.test(line)) {
      flush();
      const ordered = !BULLET.test(line);
      const re = ordered ? NUMBER : BULLET;
      const start = ordered ? Number(NUMBER.exec(line)[1]) : 1;
      const items = [];
      while (i < lines.length && re.test(lines[i])) {
        const m = re.exec(lines[i]);
        let words = ordered ? m[2] : m[1];
        // A line indented under an item, not itself an item, carries on its words.
        for (i += 1; i < lines.length && /^\s{2,}\S/.test(lines[i]) && !BULLET.test(lines[i]) && !NUMBER.test(lines[i]); i += 1) words += `\n${lines[i].trim()}`;
        items.push(h('li', {}, inline(words, opts)));
      }
      out.push(h(ordered ? 'ol' : 'ul', { class: 'md-list', ...(ordered && start !== 1 ? { start } : {}) }, items));
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const quoted = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i += 1) quoted.push(QUOTE.exec(lines[i])[1]);
      out.push(h('blockquote', { class: 'md-quote' }, inline(quoted.join('\n'), opts)));
      continue;
    }
    para.push(line);
    i += 1;
  }
  flush();
  return out;
}

// `code`, then **bold**, *italic* / _italic_ and [link](url), in one pass from the left.
const INLINE = /`([^`\n]+)`|\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__|(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])|(?<![\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w_])|\[([^\]\n]+)\]\(\s*([^()\s]+)\s*\)/g;

/** One line or paragraph's inline Markdown → nodes. */
export function inline(text, opts = {}) {
  const s = String(text ?? '');
  const out = [];
  let at = 0;
  for (const m of s.matchAll(INLINE)) {
    if (m.index > at) out.push(...plain(s.slice(at, m.index), opts));
    const [, code, bold, bold2, em, em2, words, url] = m;
    if (code !== undefined) out.push(h('code', {}, ...plain(code, opts)));
    else if (bold !== undefined || bold2 !== undefined) out.push(h('b', {}, inline(bold ?? bold2, opts)));
    else if (em !== undefined || em2 !== undefined) out.push(h('i', {}, inline(em ?? em2, opts)));
    else out.push(link(words, url, opts));
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push(...plain(s.slice(at), opts));
  return out;
}

const NOT_YOURS = () => h('span', { class: 'md-foreign' }, ' (not one of your systems)');
// Text, with each address that isn't one of the person's sites marked so.
function plain(text, { foreign } = {}) {
  const found = foreign ? foreign(text) : [];
  if (!found.length) return [text];
  const out = [];
  let at = 0;
  for (const f of found) { out.push(text.slice(at, f.end), NOT_YOURS()); at = f.end; }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function link(words, url, opts = {}) {
  let safe = null;
  try { const u = new URL(url); if (u.protocol === 'https:' || u.protocol === 'http:') safe = u.href; } catch { /* not an address */ }
  if (!safe) return inline(words, opts);
  // Not one of the person's sites: the words and the address as plain text, said so.
  if (opts.foreign?.(safe).length) return [...inline(words, { ...opts, foreign: null }), ` (${safe})`, NOT_YOURS()];
  // The address is shown on hover and said with the words, so a link can't pass for somewhere else unseen.
  return h('a', { href: safe, target: '_blank', rel: 'noopener noreferrer', title: safe }, inline(words, opts));
}
