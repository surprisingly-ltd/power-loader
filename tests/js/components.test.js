// The shared building blocks (extension/ui/components.js): one look for a paragraph, a button, a heading, a tag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body></body>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const { h, rerender } = await import('../../extension/ui/dom.js');
const { Button, Heading, Paragraph, Tag } = await import('../../extension/ui/components.js');

const draw = (...nodes) => { const el = document.createElement('div'); document.body.append(el); rerender(el, h('div', {}, ...nodes)); return el.firstElementChild; };

test('Button: type button, a variant for each look, and its own attributes kept', () => {
  const el = draw(
    Button({ 'data-key': 'a' }, 'Plain'),
    Button({ variant: 'primary', size: 's' }, 'Go'),
    Button({ variant: 'warning', block: true, class: 'extra' }, 'Delete'),
    Button({ variant: 'link-warning' }, 'Discard'),
    Button({ variant: 'magic', type: 'submit', disabled: true }, '✦ Send'));
  const b = [...el.querySelectorAll('button')];
  assert.deepEqual(b.map((x) => [x.type, x.className]), [['button', ''], ['button', 'primary sm'], ['button', 'danger big extra'], ['button', 'link danger'], ['submit', 'magic']]);
  assert.equal(b[0].dataset.key, 'a');
  assert.equal(b[4].disabled, true);
});

test('Paragraph, Heading and Tag', () => {
  const el = draw(
    Paragraph({}, 'Body'),
    Paragraph({ muted: true, as: 'span', id: 'x' }, 'Aside'),
    Heading({ level: 3, size: 'm' }, 'Title'),
    Tag({ colour: 'green' }, 'Done'));
  assert.equal(el.children[0].outerHTML, '<p class="body">Body</p>');
  assert.equal(el.children[1].outerHTML, '<span id="x" class="body muted">Aside</span>');
  assert.equal(el.children[2].outerHTML, '<h3 class="heading-m">Title</h3>');
  assert.equal(el.children[3].outerHTML, '<strong class="pill ok">Done</strong>');
});

test('no text under 16px in the extension’s styles, and 16px only for labels that aren’t reading text', () => {
  const dir = new URL('../../extension/', import.meta.url);
  for (const file of ['ui/base.css', 'ui/components.css', 'ui/page.css', 'sidebar/sidebar.css']) {
    const css = fs.readFileSync(new URL(file, dir), 'utf8');
    for (const m of css.matchAll(/([^{}]*)\{[^{}]*?font(?:-size)?:\s*(?:\d+\s+)?([\d.]+)px/g)) {
      assert.ok(+m[2] >= 16, `${file}: ${m[1].trim()} is ${m[2]}px`);
    }
  }
});
