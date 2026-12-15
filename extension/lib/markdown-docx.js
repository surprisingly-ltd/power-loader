// A Word document (.docx) written from markdown: a document step's words, as the ✦ assistant or the flow's author
// wrote them, with each {fieldKey} the case's value as a person reads it. Deterministic, and no AI: marked reads
// the markdown and docx writes the document, both vendored by tools/vendor.mjs (the npm packages where they aren't
// vendored, in a Node tool or test). Nothing is fetched: an image is written as its description.
//
// A value never becomes markdown: each {name} is swapped for a marker before the markdown is read, and the marker
// for the value after, so a value with * or # in it is written as it is. A line with a list's value in it (a value
// there is one of for each row, lib/lists.js) is written once for each row: a bullet, or a table row, per person.
import { eachLine } from './lists.js';
import { TODAY, formatDate, isoDay } from './docx.js';

const VAR = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
// A document's words, at most: a letter of several pages.
export const MARKDOWN_MAX = 20_000;

// The libraries, loaded when a document is first made: the vendored copies, else the npm packages.
let loading = null;
const load = () => (loading ||= Promise.all([
  import('../vendor/marked/marked.esm.js').catch(() => import('marked')),
  import('../vendor/docx/docx.mjs').catch(() => import('docx')),
]).then(([marked, docx]) => ({ Lexer: marked.Lexer, docx })));

// Private-use characters around a value's number: markdown gives them no meaning, and no value holds them (clean()).
const OPEN = '';
const CLOSE = '';
const MARK = /(\d+)/g;
const clean = (v) => String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/\t/g, ' ');

/**
 * The markdown with each {name} a marker, and what each marker stands for: the value, or the {name} as written when
 * the case has none. { text, values: [string], missing: [name] }.
 */
export function markValues(markdown, vars) {
  const values = [];
  const mark = (s) => { values.push(s); return `${OPEN}${values.length - 1}${CLOSE}`; };
  const fill = (line, v) => {
    const missing = [];
    const text = line.replace(VAR, (m, k) => {
      const x = v[k];
      if (x == null || x === '' || Array.isArray(x)) { missing.push(k); return mark(m); }
      return mark(clean(x));
    });
    return { text, missing };
  };
  const out = eachLine(clean(markdown), vars, fill);
  return { text: out.text, values, missing: out.missing };
}

// Entities markdown leaves as written (&amp;, &#39;): their characters.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', pound: '£', euro: '€', copy: '©', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const decode = (s) => s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : m;
  }
  return NAMED[e.toLowerCase()] ?? m;
});

// A link Word may open: a web address or an email. Anything else is written as its text.
const SAFE_LINK = /^(https?:|mailto:)/i;
// Lists nest this deep at most in Word's numbering (levels 0–8).
const DEPTH = 8;
const HEADINGS = ['HEADING_1', 'HEADING_2', 'HEADING_3', 'HEADING_4', 'HEADING_5', 'HEADING_6'];
const FONT = 'Calibri';
const MONO = 'Consolas';

/**
 * The .docx for a document step: its markdown, with the case's values (vars, as caseVars() gives them with text and
 * lists) and today's date ({today}, as 3 Mar 2026). { bytes: Uint8Array, missing: [name] }: missing, the names the
 * case has no value for, left in as written. title: the document's title in its properties.
 */
export async function markdownDocx(markdown, vars = {}, { now = new Date(), title = '' } = {}) {
  const { Lexer, docx } = await load();
  const { text, values, missing } = markValues(String(markdown || ''), { [TODAY]: formatDate(isoDay(now)), ...vars });
  const tokens = new Lexer({ gfm: true }).lex(text);
  const numbering = [];
  const children = blocks(docx, tokens, { values, numbering, depth: 0, quote: 0 });
  const doc = new docx.Document({
    creator: 'Power Loader', title: String(title).slice(0, 200), description: '',
    styles: {
      default: {
        document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { after: 160, line: 264 } } },
        heading1: { run: { font: FONT, size: 32, bold: true, color: '000000' }, paragraph: { spacing: { before: 240, after: 120 } } },
        heading2: { run: { font: FONT, size: 28, bold: true, color: '000000' }, paragraph: { spacing: { before: 240, after: 120 } } },
        heading3: { run: { font: FONT, size: 24, bold: true, color: '000000' }, paragraph: { spacing: { before: 200, after: 100 } } },
        heading4: { run: { font: FONT, size: 22, bold: true, color: '000000' } },
        heading5: { run: { font: FONT, size: 22, bold: true, italics: true, color: '000000' } },
        heading6: { run: { font: FONT, size: 22, italics: true, color: '000000' } },
      },
    },
    numbering: { config: [bulletConfig(docx), ...numbering.map((n) => numberConfig(docx, n))] },
    sections: [{ properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } }, children: children.length ? children : [new docx.Paragraph({})] }],
  });
  const bytes = new Uint8Array(await docx.Packer.toArrayBuffer(doc));
  return { bytes, missing };
}

function bulletConfig(docx) {
  const marks = ['•', '◦', '▪'];
  return {
    reference: 'pl-bullets',
    levels: Array.from({ length: DEPTH + 1 }, (_, i) => ({
      level: i, format: docx.LevelFormat.BULLET, text: marks[i % marks.length], alignment: docx.AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 720 * (i + 1), hanging: 360 } } },
    })),
  };
}

// An ordered list: its own numbering, so it starts at its own number (a list that starts at 3 counts from 3).
function numberConfig(docx, { reference, start }) {
  const formats = [docx.LevelFormat.DECIMAL, docx.LevelFormat.LOWER_LETTER, docx.LevelFormat.LOWER_ROMAN];
  return {
    reference,
    levels: Array.from({ length: DEPTH + 1 }, (_, i) => ({
      level: i, format: formats[i % formats.length], text: `%${i + 1}.`, start: i ? 1 : start, alignment: docx.AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 720 * (i + 1), hanging: 360 } } },
    })),
  };
}

// ------------------------------------------------------------------ blocks

// ctx: { values, numbering, depth (of list nesting), quote (blockquote nesting), list?: { reference, level } }
function blocks(docx, tokens, ctx) {
  const out = [];
  for (const t of tokens || []) out.push(...block(docx, t, ctx));
  return out;
}

function para(docx, runs, ctx, extra = {}) {
  const quoted = ctx.quote ? { indent: { left: 567 * ctx.quote }, border: { left: { style: docx.BorderStyle.SINGLE, size: 12, color: 'A0A0A0', space: 8 } } } : {};
  // A tight list's items are close together; a loose list's (a blank line between them) spaced as paragraphs.
  const listed = ctx.list ? { numbering: { reference: ctx.list.reference, level: ctx.list.level }, ...(ctx.list.tight ? { spacing: { after: 40 } } : {}) } : {};
  return new docx.Paragraph({ children: runs, ...quoted, ...listed, ...extra });
}

function block(docx, t, ctx) {
  switch (t.type) {
    case 'space': case 'def': return [];
    case 'heading': return [para(docx, inline(docx, t.tokens, ctx), ctx, { heading: docx.HeadingLevel[HEADINGS[Math.min(6, Math.max(1, t.depth)) - 1]] })];
    case 'paragraph': return [para(docx, inline(docx, t.tokens, ctx), ctx)];
    // A list item's words when the list is tight: a paragraph's, without the paragraph.
    case 'text': return [para(docx, t.tokens ? inline(docx, t.tokens, ctx) : textRuns(docx, t.text, {}, ctx), ctx)];
    case 'hr': return [new docx.Paragraph({ children: [], border: { bottom: { style: docx.BorderStyle.SINGLE, size: 6, color: '999999', space: 1 } } })];
    case 'blockquote': return blocks(docx, t.tokens, { ...ctx, list: null, quote: ctx.quote + 1 });
    case 'code': return codeBlock(docx, t, ctx);
    case 'list': return list(docx, t, ctx);
    // Word puts the next paragraph hard against a table: an empty one after it is the gap.
    case 'table': return [table(docx, t, ctx), new docx.Paragraph({ children: [], spacing: { after: 0 } })];
    case 'html': return htmlBlock(docx, t, ctx);
    default: return t.text ? [para(docx, textRuns(docx, t.text, {}, ctx), ctx)] : [];
  }
}

function codeBlock(docx, t, ctx) {
  const lines = restore(String(t.text || ''), ctx).split('\n');
  return [para(docx, lines.flatMap((l, i) => [...(i ? [new docx.TextRun({ break: 1 })] : []), new docx.TextRun({ text: l, font: MONO, size: 20 })]), ctx, { shading: { type: docx.ShadingType.CLEAR, fill: 'F2F2F2', color: 'auto' } })];
}

// The words of some HTML: a <br> a new line, comments and other tags left out. Read a character at a time, so
// nothing a tag is cut from can make another; the result is a Word document's text, never HTML.
function htmlWords(html) {
  let out = '';
  for (let i = 0; i < html.length;) {
    if (html.startsWith('<!--', i)) { const end = html.indexOf('-->', i + 4); i = end < 0 ? html.length : end + 3; continue; }
    if (html[i] !== '<') { out += html[i++]; continue; }
    const end = html.indexOf('>', i);
    if (end < 0) { out += html.slice(i); break; }
    if (/^<br\s*\/?$/i.test(html.slice(i, end))) out += '\n';
    i = end + 1;
  }
  return out;
}

// HTML in markdown is written as its words.
function htmlBlock(docx, t, ctx) {
  const words = decode(htmlWords(String(t.text || ''))).trim();
  return words ? [para(docx, textRuns(docx, words, {}, ctx), ctx)] : [];
}

function list(docx, t, ctx) {
  const level = Math.min(DEPTH, ctx.depth);
  let reference = 'pl-bullets';
  if (t.ordered) {
    const start = Number.isInteger(Number(t.start)) && Number(t.start) >= 0 ? Number(t.start) : 1;
    reference = `pl-numbers-${ctx.numbering.length + 1}`;
    ctx.numbering.push({ reference, start });
  }
  const out = [];
  const items = t.items || [];
  items.forEach((item, n) => {
    // The last item of a list that isn't in another is spaced as a paragraph, apart from what follows the list.
    const inner = { ...ctx, depth: ctx.depth + 1, list: { reference, level, tight: !t.loose && !(ctx.depth === 0 && n === items.length - 1) } };
    const tokens = item.tokens || [];
    // A task list's box, before the item's words.
    const box = item.task ? new docx.TextRun({ text: item.checked ? '☒ ' : '☐ ' }) : null;
    let first = true;
    for (const tok of tokens) {
      if (tok.type === 'list') { out.push(...list(docx, tok, inner)); continue; }
      if (tok.type === 'space' || tok.type === 'checkbox') continue;
      if (first && (tok.type === 'text' || tok.type === 'paragraph')) {
        const runs = tok.tokens ? inline(docx, tok.tokens, inner) : textRuns(docx, tok.text, {}, inner);
        out.push(para(docx, box ? [box, ...runs] : runs, inner));
        first = false;
        continue;
      }
      // A second paragraph of the same item: under it, not numbered again.
      out.push(...block(docx, tok, { ...inner, list: null }));
      first = false;
    }
    if (first) out.push(para(docx, box ? [box] : [], inner));
  });
  return out;
}

function table(docx, t, ctx) {
  const align = (a) => (a === 'center' ? docx.AlignmentType.CENTER : a === 'right' ? docx.AlignmentType.RIGHT : docx.AlignmentType.LEFT);
  const inner = { ...ctx, list: null, quote: 0 };
  const cell = (c, i, header) => new docx.TableCell({
    children: [new docx.Paragraph({ alignment: align(t.align?.[i]), spacing: { after: 0 }, children: inline(docx, c.tokens, inner, header ? { bold: true } : {}) })],
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    ...(header ? { shading: { type: docx.ShadingType.CLEAR, fill: 'F2F2F2', color: 'auto' } } : {}),
  });
  const rows = [
    new docx.TableRow({ tableHeader: true, children: (t.header || []).map((c, i) => cell(c, i, true)) }),
    ...(t.rows || []).map((r) => new docx.TableRow({ children: r.map((c, i) => cell(c, i, false)) })),
  ];
  return new docx.Table({ rows, width: { size: 100, type: docx.WidthType.PERCENTAGE } });
}

// ------------------------------------------------------------------ inline

// The markers back to their values, for text written as it is (code).
const restore = (s, ctx) => s.replace(MARK, (m, i) => ctx.values[Number(i)] ?? '');

// Text with markers in it: runs, each value as it is and a new line in it a line break.
function textRuns(docx, text, style, ctx) {
  const out = [];
  const add = (s) => s.split('\n').forEach((line, i) => {
    if (i) out.push(new docx.TextRun({ ...style, break: 1 }));
    if (line) out.push(new docx.TextRun({ ...style, text: line }));
  });
  let at = 0;
  for (const m of String(text).matchAll(MARK)) {
    if (m.index > at) add(decode(text.slice(at, m.index)));
    add(ctx.values[Number(m[1])] ?? '');
    at = m.index + m[0].length;
  }
  if (at < text.length) add(decode(text.slice(at)));
  return out;
}

function inline(docx, tokens, ctx, style = {}) {
  const out = [];
  for (const t of tokens || []) {
    switch (t.type) {
      case 'text': out.push(...(t.tokens ? inline(docx, t.tokens, ctx, style) : textRuns(docx, t.text, style, ctx))); break;
      case 'escape': out.push(...textRuns(docx, t.text, style, ctx)); break;
      case 'strong': out.push(...inline(docx, t.tokens, ctx, { ...style, bold: true })); break;
      case 'em': out.push(...inline(docx, t.tokens, ctx, { ...style, italics: true })); break;
      case 'del': out.push(...inline(docx, t.tokens, ctx, { ...style, strike: true })); break;
      case 'codespan': out.push(new docx.TextRun({ ...style, text: decode(restore(t.text, ctx)), font: MONO })); break;
      case 'br': out.push(new docx.TextRun({ break: 1 })); break;
      case 'link': {
        // A value in a link's address is encoded, as in a step's link (lib/journey.js fillTemplate()).
        const href = String(t.href || '').replace(MARK, (m, i) => encodeURIComponent(ctx.values[Number(i)] ?? '')).trim();
        const runs = inline(docx, t.tokens, ctx, { ...style, style: 'Hyperlink' });
        if (SAFE_LINK.test(href)) out.push(new docx.ExternalHyperlink({ link: href, children: runs }));
        else out.push(...inline(docx, t.tokens, ctx, style));
        break;
      }
      // No picture is fetched: its description stands in for it.
      case 'image': if (t.text) out.push(...textRuns(docx, t.text, { ...style, italics: true }, ctx)); break;
      case 'html': {
        if (/^<br\s*\/?>$/i.test(t.text.trim())) out.push(new docx.TextRun({ break: 1 }));
        else if (!/^<[^>]*>$/.test(t.text.trim())) out.push(...textRuns(docx, t.text, style, ctx));
        break;
      }
      default: if (t.text) out.push(...textRuns(docx, t.text, style, ctx));
    }
  }
  return out;
}
