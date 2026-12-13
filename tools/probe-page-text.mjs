#!/usr/bin/env node
// What Power Loader's page agent reads of a demo page in a real (headless) Firefox: its pageText() (what the
// ✦ Assistant's look sends, before redaction) and its labelledValues. Not part of pnpm test: it needs a browser.
//   node tools/probe-page-text.mjs support/case-1004.html [--values]
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { firefox } from '@playwright/test';
import { firefoxPath } from '../tests/tools/locators-playwright.mjs';

const root = new URL('../', import.meta.url);
const file = process.argv[2] || 'support/case-1004.html';
const browser = await firefox.launch({ headless: true, executablePath: firefoxPath() });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(new URL(`demo/${file}`, root).pathname).href);
  await page.evaluate(() => {
    window.__listeners = [];
    window.browser = { runtime: { onMessage: { addListener: (fn) => window.__listeners.push(fn) }, sendMessage: async () => {} } };
  });
  for (const f of ['extract.js', 'locators.js', 'capture.js', 'agent.js']) await page.addScriptTag({ content: readFileSync(new URL(`extension/lib/${f}`, root), 'utf8') });
  const ask = (msg) => page.evaluate(async (m) => { for (const fn of window.__listeners) { const out = fn(m); if (out !== undefined) return out; } return null; }, msg);
  const { text } = await ask({ type: 'powerloader:pageText' });
  process.stdout.write(`${text}\n`);
  if (process.argv.includes('--values')) process.stdout.write(`--- labelled values:\n${(await ask({ type: 'powerloader:labelledValues' })).join('\n')}\n`);
} finally {
  await browser.close();
}
