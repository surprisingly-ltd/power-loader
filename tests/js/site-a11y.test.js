// Accessibility fixes on the site's own pages (docs/plans/accessibility.md, S1-S3, S6, S11-S13, S16), checked in
// the source so they don't quietly come undone. The behaviour itself was checked in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const read = (f) => fs.readFileSync(new URL(`../../site/${f}`, import.meta.url), 'utf8');
const page = (f) => new JSDOM(read(f)).window.document;

test('the hero takes its keys only while the scene has focus, and can be paused (S1, S2)', () => {
  const ts = read('hero/hero.ts');
  assert.doesNotMatch(ts, /window\.addEventListener\('key(down|up)'/, 'no window-wide key listener');
  assert.match(ts, /canvas\.addEventListener\('keydown'/);
  const doc = page('index.html');
  const canvas = doc.getElementById('bay');
  assert.equal(canvas.getAttribute('tabindex'), '0');
  assert.ok(doc.getElementById(canvas.getAttribute('aria-describedby')), 'the keys hint describes the scene');
  const pause = doc.getElementById('bay-pause');
  assert.equal(pause.tagName, 'BUTTON');
  assert.ok(pause.hidden, 'hidden until the script shows it (never with reduced motion)');
  assert.equal(pause.getAttribute('aria-pressed'), null, 'its label changes, so no aria-pressed as well');
  assert.match(read('style.css'), /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});

test('the Play page leaves focus alone until asked (S3)', () => {
  const html = read('play.html');
  assert.doesNotMatch(html, /addEventListener\('load', focusGame\)/);
  const onChange = html.match(/addEventListener\('fullscreenchange'[\s\S]*?\n\}\);/)[0];
  assert.doesNotMatch(onChange, /focusGame/);
  assert.ok(page('play.html').getElementById('start-game'));
});

test('the home page How it works card is a section (S13)', () => {
  const card = page('index.html').querySelector('.flowcard');
  assert.equal(card.tagName, 'SECTION');
  assert.ok(card.ownerDocument.getElementById(card.getAttribute('aria-labelledby')));
});

test('scrolling tables and code are focusable, named regions, and Reviewers tables are wrapped (S11, S12)', () => {
  for (const f of ['how-it-works.html', 'reviewers.html', 'privacy.html', 'index.html']) {
    const doc = page(f);
    for (const el of doc.querySelectorAll('.scroll, pre')) {
      const where = `${f}: ${el.outerHTML.slice(0, 80)}`;
      assert.equal(el.getAttribute('tabindex'), '0', where);
      assert.equal(el.getAttribute('role'), 'region', where);
      assert.ok(el.getAttribute('aria-label'), where);
    }
  }
  for (const table of page('reviewers.html').querySelectorAll('table')) assert.ok(table.closest('.scroll'));
  const css = read('style.css');
  assert.match(css, /\.prose a \{ overflow-wrap: anywhere; \}/);
  assert.match(css, /@media \(max-width: 40rem\) \{ pre, pre code \{ white-space: pre-wrap;/);
});

test('forced colours and the red (S6, S16)', () => {
  const css = read('style.css');
  const block = css.slice(css.indexOf('@media (forced-colors: active)'));
  assert.ok(css.includes('@media (forced-colors: active)'));
  for (const want of ['Highlight', 'CanvasText', 'LinkText', '.button']) assert.ok(block.includes(want), want);
  assert.match(css, /\.no \{ color: var\(--red-2\); \}/);
});
