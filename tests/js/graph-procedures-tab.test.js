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

test('a loop closed by a plain step says where it goes back to, and values set on an answer say what they set', () => {
  const { el } = shown(fixture('loops-and-sets.json'));
  assert.equal(el.querySelector('[data-key="proc-back-s5"]')?.textContent, 'Then goes back to step 3.');
  assert.equal(el.querySelector('[data-key="proc-sets-s6-0"]')?.textContent, 'Sets Priority to “High”');
  assert.equal(el.querySelector('[data-key="proc-sets-s6-1"]')?.textContent, 'Sets Priority to “Low”');
  assert.match(el.querySelector('[data-key="proc-jump-s9-0"]')?.textContent, /back to step 6/, 'an answer going back to a decision');
});

test('the assistant reads a plain step’s back and what the route sets; Visualise draws the loop back from the step', async () => {
  const { procedureText } = await import('../../extension/lib/assistant/view.js');
  const { procedureGraph } = await import('../../extension/lib/visualise.js');
  const doc = fixture('loops-and-sets.json');
  const text = procedureText(doc);
  assert.match(text, /then goes back to s3 every time/);
  assert.match(text, /“Urgent” sets Priority \(priority\) to "High"/);
  const g = procedureGraph(doc);
  const back = g.edges.filter((e) => e.back);
  assert.deepEqual(back.map((e) => [e.source, e.target]).sort(), [['s5', 's3'], ['s9', 's6']]);
  assert.ok(!g.edges.some((e) => e.source === 's5' && !e.back), 'nothing falls through from a step that goes back');
});
