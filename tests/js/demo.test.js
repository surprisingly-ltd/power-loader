import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { serveDemo } from '../../tools/serve-demo.mjs';
import { buildData, buildReferrals, buildFiles } from '../../tools/build-demo-systems.mjs';
const request = async (url, method = 'GET') => {
  const response = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
  await serveDemo({ url, method }, response);
  return response;
};
test('demo handler serves fictional pages and excludes files outside demo', async () => {
  const page = await request('/demo/client-1042.html');
  assert.equal(page.status, 200); assert.match(page.body.toString(), /Maria Kowalska/);
  for (const path of ['/README.md', '/demo/%2e%2e/README.md', '/demo/..%2fREADME.md']) assert.equal((await request(path)).status, 404);
  assert.equal((await request('/demo/')).status, 200);
  assert.equal((await request('/demo')).status, 302);
  assert.equal((await request('/demo/', 'POST')).status, 405);
});

// Accessibility (docs/plans/accessibility.md, D1, D5-D7): every demo page reflows on a phone, has its landmarks and
// a skip link, its tables have captions and scoped headers, and no link goes nowhere.
const demoDir = new URL('../../demo/', import.meta.url);
const handPages = readdirSync(demoDir).filter((f) => f.endsWith('.html'));
const handHtml = (f) => readFileSync(new URL(f, demoDir), 'utf8');
const docOf = (html) => new JSDOM(html).window.document;

test('every demo page has a viewport, a main landmark, a skip link past its top bar and no link to "#"', () => {
  const cases = buildData();
  // One page of each kind the generator makes (case-1001 and case-1002 are one kind), to keep the test quick.
  const kinds = new Map();
  // The webmail's pages are shells its script draws (tests/tools/webmail-playwright.mjs checks what it draws).
  for (const [f, html] of Object.entries(buildFiles(cases, buildReferrals(cases)))) if (f.endsWith('.html') && !f.startsWith('mail/') && !kinds.has(f.replace(/\d+/g, '#'))) kinds.set(f.replace(/\d+/g, '#'), [f, html]);
  const generated = [...kinds.values()];
  assert.ok(generated.length > 10);
  for (const [f, html] of [...handPages.map((f) => [f, handHtml(f)]), ...generated]) {
    const d = docOf(html);
    assert.ok(d.querySelector('meta[name="viewport"][content*="width=device-width"]'), `${f}: viewport meta`);
    assert.equal(d.querySelectorAll('main').length, 1, `${f}: one <main>`);
    assert.equal(d.querySelectorAll('a[href="#"]').length, 0, `${f}: a link that goes nowhere`);
    const topbar = d.querySelector('.topbar');
    if (topbar) {
      assert.equal(topbar.localName, 'header', `${f}: the top bar is a <header>`);
      const skip = d.querySelector('a.skip-link');
      // The target sits just before <main>, not on it: an id on <main> would become part of every selector
      // pick mode suggests on the page ("#main label(First name)").
      assert.equal(skip && d.querySelector(skip.getAttribute('href'))?.nextElementSibling?.localName, 'main', `${f}: a skip link to <main>`);
      assert.equal(d.querySelector('main').id, '', `${f}: no id on <main>`);
    }
    for (const crumbs of d.querySelectorAll('.breadcrumbs')) assert.equal(crumbs.closest('nav')?.getAttribute('aria-label'), 'Breadcrumb', `${f}: breadcrumbs in a nav`);
    for (const region of d.querySelectorAll('.table-scroll')) {
      assert.equal(region.getAttribute('tabindex'), '0', `${f}: a scrolling table can be reached by keyboard`);
      assert.ok(region.getAttribute('role') === 'region' && region.getAttribute('aria-label'), `${f}: a scrolling table is a named region`);
    }
  }
});

test('the hand-written demo pages’ tables have captions and scoped headers', () => {
  for (const f of handPages) {
    for (const table of docOf(handHtml(f)).querySelectorAll('table')) {
      assert.ok(table.caption?.textContent.trim(), `${f}: table caption`);
      for (const th of table.querySelectorAll('th')) assert.ok(['col', 'row'].includes(th.getAttribute('scope')), `${f}: th "${th.textContent}" has a scope`);
    }
  }
});

test('the referral’s household table: a named remove button per row, focus kept after a removal, the change announced', () => {
  const d = new JSDOM(handHtml('referral.html'), { runScripts: 'dangerously' }).window.document;
  assert.equal(d.querySelector('#household').closest('table').querySelector('thead th:last-child').textContent.trim(), 'Remove');
  d.getElementById('addMember').click();
  d.getElementById('addMember').click();
  assert.deepEqual([...d.querySelectorAll('#household button')].map((b) => b.getAttribute('aria-label')), ['Remove member 1', 'Remove member 2', 'Remove member 3']);
  d.querySelector('#household tr:nth-child(2) button').click();
  assert.equal(d.activeElement.getAttribute('aria-label'), 'Remove member 2', 'focus moves to the next row’s button');
  assert.equal(d.getElementById('referral-status').getAttribute('role'), 'status');
  assert.match(d.getElementById('referral-status').textContent, /removed/);
});

test('on another port, the demo names that port, and its library still matches its hashes (tools/try-local.sh --port)', async () => {
  const { createHash } = await import('node:crypto');
  const get = async (url, to) => { const r = { writeHead(s) { this.status = s; }, end(b) { this.body = b; } }; await serveDemo({ url, method: 'GET' }, r, { to }); return r; };
  const manifest = JSON.parse((await get('/demo/library/library.json', 8790)).body.toString());
  assert.deepEqual(manifest.approvedHosts, ['localhost:8790', '127.0.0.1:8790']);
  let moved = 0;
  for (const f of manifest.files) {
    const body = (await get(`/demo/library/${f.path}`, 8790)).body;
    assert.equal(createHash('sha256').update(body).digest('hex'), f.sha256, f.path);
    assert.doesNotMatch(body.toString(), /:8787\b/, f.path);
    if (/:8790\b/.test(body.toString())) moved++;
  }
  assert.ok(moved > 5, 'its flows and profiles name the new port');
  // On 8787, as it is on disk.
  assert.equal((await get('/demo/library/library.json', 8787)).body.toString(), readFileSync(new URL('../../demo/library/library.json', import.meta.url), 'utf8'));
});
