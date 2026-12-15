// The Procedures tab on a graph (docs/graph-procedures.md): each answer or step that jumps says where it goes on to,
// an end says the route ends, and an answer that goes back says where to. A tree's list is as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://extension.invalid/sidebar/sidebar.html' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
const { stepsList } = await import('../../extension/sidebar/procedures.js');
const { render } = await import('../../extension/vendor/preact/preact.mjs');

const fixture = (f) => JSON.parse(readFileSync(new URL(`../../fixtures/procedures/valid/${f}`, import.meta.url), 'utf8'));
const shown = (doc) => {
  const el = document.createElement('div');
  render(stepsList(doc), el);
  const text = (key) => el.querySelector(`[data-key="${key}"]`)?.textContent ?? null;
  return { el, text };
};

test('a jump says the step it goes on to, by its number; an answer with no steps of its own no longer says carry on', () => {
  const { el, text } = shown(fixture('joins.json'));
  assert.equal(text('proc-jump-s2-0'), 'Goes on to step 5.', '“Yes” has no steps and jumps to s5, the fifth step');
  assert.equal(text('proc-jump-s2-1'), 'Then goes on to step 8.', '“No” sends its email, then jumps to s9, the eighth');
  assert.doesNotMatch(text('proc-s-s2'), /Nothing more: carry on/);
  assert.equal(text('proc-end-s9'), 'The route ends here.');
  assert.equal(el.querySelectorAll('[data-key^="proc-next-"]').length, 0, 'no step-level next in this one');
});

test('an answer that goes back says where to', () => {
  const doc = fixture('joins-and-back.json');
  const { el } = shown(doc);
  const back = [...el.querySelectorAll('[data-key^="proc-jump-"]')].map((p) => p.textContent).filter((t) => /back to/.test(t));
  assert.equal(back.length, 1);
  assert.match(back[0], /^(Then goes|Goes) back to step \d+\.$/);
});

test('a tree is shown as before', () => {
  const doc = JSON.parse(readFileSync(new URL('../../demo/library/procedures/northshire-handbook/rent-support-review.json', import.meta.url), 'utf8'));
  const { el } = shown(doc);
  assert.equal(el.querySelectorAll('[data-key^="proc-next-"], [data-key^="proc-end-"]').length, 0);
  assert.ok(el.textContent.includes('Nothing more: carry on.'));
});
