// The assistant's messages as Markdown (extension/ui/markdown.js): drawn as text nodes, never HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body></body>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const { h, rerender } = await import('../../extension/ui/dom.js');
const { markdown } = await import('../../extension/ui/markdown.js');

const draw = (text) => { const el = document.createElement('div'); document.body.append(el); rerender(el, h('div', {}, markdown(text))); return el; };

test('lists, bold, italic, code, headings and paragraphs', () => {
  const el = draw('# Plan\n\nI read **the procedure**, and *two* pages.\n\n1. Find `tenancyRef`\n2. Fill the form\n\n- one\n- two');
  assert.equal(el.querySelector('.md-head b').textContent, 'Plan');
  assert.equal(el.querySelector('p:not(.md-head) b').textContent, 'the procedure');
  assert.equal(el.querySelector('p i').textContent, 'two');
  assert.deepEqual([...el.querySelectorAll('ol li')].map((li) => li.textContent), ['Find tenancyRef', 'Fill the form']);
  assert.equal(el.querySelector('ol code').textContent, 'tenancyRef');
  assert.deepEqual([...el.querySelectorAll('ul li')].map((li) => li.textContent), ['one', 'two']);
});

test('HTML in a message is shown as written, never made; only http and https links are links', () => {
  const el = draw('<img src=x onerror=alert(1)> <b>bold</b>\n\n[safe](https://example.org/a) [bad](javascript:alert(1)) [data](data:text/html,x)');
  assert.equal(el.querySelector('img'), null);
  assert.match(el.textContent, /<img src=x onerror=alert\(1\)> <b>bold<\/b>/);
  const links = [...el.querySelectorAll('a')];
  assert.deepEqual(links.map((a) => [a.textContent, a.getAttribute('href'), a.rel]), [['safe', 'https://example.org/a', 'noopener noreferrer']]);
  assert.match(el.textContent, /bad/, 'a link that isn’t one is its words');
});

test('snake_case and arithmetic aren’t emphasis', () => {
  const el = draw('the field first_name_here, and 2 * 3 * 4');
  assert.equal(el.querySelector('i'), null);
  assert.equal(el.textContent, 'the field first_name_here, and 2 * 3 * 4');
});

test('an address that isn’t one of the person’s systems is plain text, said so: never a link', async () => {
  const { foreignIn } = await import('../../extension/lib/assistant/addresses.js');
  const hosts = new Set(['cm.example.org']);
  const el = document.createElement('div');
  document.body.append(el);
  rerender(el, h('div', {}, markdown('Open [the case](https://cm.example.org/case) and [sign in](https://login.elsewhere.example/reset), or go to login.elsewhere.example/reset.', { foreign: (t) => foreignIn(t, hosts) })));
  assert.deepEqual([...el.querySelectorAll('a')].map((a) => a.href), ['https://cm.example.org/case']);
  assert.equal(el.querySelectorAll('.md-foreign').length, 2);
  assert.match(el.textContent, /sign in \(https:\/\/login\.elsewhere\.example\/reset\) \(not one of your systems\)/);
  assert.match(el.textContent, /go to login\.elsewhere\.example\/reset \(not one of your systems\)\./);
});
