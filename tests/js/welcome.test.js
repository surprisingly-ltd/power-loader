// The welcome: only the steps still to do are offered, and with none left it says it's all set up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'moz-extension://x/sidebar/sidebar.html' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node, browser: { runtime: { getManifest: () => ({ version: 'test' }) } } });
const { renderWelcome } = await import('../../extension/sidebar/welcome.js');
const { model } = await import('../../extension/lib/privacy-client.js');
const { AI_ACK } = await import('../../extension/lib/ai/settings.js');
const { draw } = await import('./helpers/draw.js');

const lib = { commit: 'c1', forms: {}, profiles: [], fill: [] };
const aiOn = { aiConsent: AI_ACK, ai: { baseUrl: 'https://ai.example/v1', model: 'fast' } };
function context(settings, withLib) {
  const ui = { welcome: { plan: [], at: -1 } };
  const ctx = { ui, data: { settings, lib: withLib ? lib : null, policy: null }, lib: withLib ? lib : null, act: { render: () => {}, refresh: () => {} } };
  const show = () => draw(renderWelcome(ctx));
  return { ui, show };
}
const key = (el, k) => el.querySelector(`[data-key="${k}"]`);

test('nothing set up: Set up goes through every step', () => {
  model.state = 'not-loaded';
  const { ui, show } = context({}, false);
  const el = show();
  assert.equal(key(el, 'welcome-start').textContent, 'Set up');
  key(el, 'welcome-start').click();
  assert.deepEqual(ui.welcome.plan, ['model', 'library', 'ai']);
  assert.ok(key(show(), 'welcome-step-model'));
});

test('some set up: Set up the rest skips the steps already seen to', () => {
  model.state = 'downloading'; // on its way counts
  const { ui, show } = context({}, true);
  const el = show();
  assert.equal(key(el, 'welcome-start').textContent, 'Set up the rest');
  key(el, 'welcome-start').click();
  assert.deepEqual(ui.welcome.plan, ['ai']);
  const step = show();
  assert.ok(key(step, 'welcome-step-ai'));
  assert.equal(key(step, 'welcome-next').textContent, 'Finish');
  assert.doesNotMatch(step.textContent, /Step 1 of 1/);
});

test('everything seen to: no Set up, it says so', () => {
  model.state = 'downloading';
  const { show } = context(aiOn, true);
  const el = show();
  assert.equal(key(el, 'welcome-start'), null);
  assert.match(el.textContent, /It’s all set up/);
  assert.equal(key(el, 'welcome-done').textContent, 'Get started');
});
