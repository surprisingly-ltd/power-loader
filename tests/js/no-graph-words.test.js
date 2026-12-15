// Every flow is one model (docs/plans/one-model.md, Phase 6): nothing a caseworker or maintainer sees says "graph"
// or "tree". Every string in the code the sidebar, its pages and the assistant show is checked; code comments, and
// names nobody sees (an ARIA role, a CSS class, a data-key), are allowed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../extension/', import.meta.url));
const SHOWN = ['sidebar', 'ui', 'visualise', 'case', 'assist', 'library', 'log', 'privacy', 'ready', 'tools', 'prompts', 'lib/assistant'];
const WORD = /\b(graph|tree)s?\b/i;
// Strings that are names, never shown: ARIA roles, a CSS class, data-keys.
const ALLOWED = new Set(['tree', 'json-tree', 'jt-tree', 'plain json-tree', 'big-graph', 'treegrid', 'treeitem']);
// A module's path, or a CSS selector (`.big-graph`).
const MODULE = /^\.{1,2}\/[\w./-]+\.js$|^[.#][\w-]+[\w\s.#>:-]*$/;

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(js|html|md|txt)$/.test(name) ? [full] : [];
  });
}

// An HTML or Markdown file's text without its <!-- comments -->: what follows each opening, after its close.
const withoutComments = (src) => src.split('<!--').map((part, i) => (i ? part.slice(part.includes('-->') ? part.indexOf('-->') + 3 : part.length) : part)).join('');

// The string literals of a JavaScript file, comments taken out first; a template's ${…} parts left out.
function stringsOf(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') {
      let s = '';
      let depth = 0;
      i++;
      while (i < src.length && (src[i] !== ch || depth)) {
        if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
        if (ch === '`' && !depth && src[i] === '$' && src[i + 1] === '{') { depth = 1; i += 2; s += ' '; continue; }
        if (depth) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; continue; }
        s += src[i++];
      }
      out.push(s);
      i++;
      continue;
    }
    // A regular expression literal after an operator or bracket: skipped whole, so its quotes aren't strings.
    if (ch === '/' && /[(,=:[!&|?{};]\s*$/.test(src.slice(Math.max(0, i - 3), i))) {
      i++;
      while (i < src.length && src[i] !== '/' && src[i] !== '\n') { if (src[i] === '\\') i++; if (src[i] === '[') { while (i < src.length && src[i] !== ']') { if (src[i] === '\\') i++; i++; } } i++; }
      i++;
      continue;
    }
    i++;
  }
  return out;
}

test('no string the sidebar, its pages or the assistant shows says “graph” or “tree”', () => {
  const found = [];
  for (const dir of SHOWN) {
    for (const f of files(path.join(root, dir))) {
      const src = readFileSync(f, 'utf8');
      const strings = f.endsWith('.js') ? stringsOf(src) : [withoutComments(src).replace(/\b(class|id|data-key)="[^"]*"/g, '')];
      for (const s of strings) if (WORD.test(s) && !ALLOWED.has(s.trim()) && !MODULE.test(s.trim())) found.push(`${path.relative(root, f)}: ${s.trim().slice(0, 120)}`);
    }
  }
  assert.deepEqual(found, []);
});

test('the check finds the words in a string, not in a comment or a template’s code', () => {
  assert.deepEqual(stringsOf("// a graph\nconst x = 'a graph'; /* a tree */ const y = `${graph} b`;").filter((s) => WORD.test(s)), ['a graph']);
});
