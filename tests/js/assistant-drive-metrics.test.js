// What a run of the assistant driver cost, and two sets of runs compared (tests/tools/assistant-drive/metrics.mjs,
// tests/tools/assistant-drive-compare.mjs), on made-up runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compare, median, metricsOf } from '../tools/assistant-drive/metrics.mjs';

const report = (over = {}) => ({
  procedure: 'change-of-circumstances', started: '2026-12-09T10:00:00Z', ai: 'model-a', provider: 'api.example.test',
  problems: [], pages: [{ state: 'tested OK' }, { state: 'tested OK' }, { state: 'made, not tested' }], case: [{ ok: true }, { ok: false }],
  asked: { previews: 4, systems: 2, opens: 3, questions: 1 }, personMs: 6 * 60000, buildMinutes: 16, minutes: 20, ...over,
});
const session = (requests, calls) => ({
  usage: { requests: requests.length, input: requests.reduce((s, r) => s + r.input, 0), output: requests.reduce((s, r) => s + r.output, 0), cached: requests.reduce((s, r) => s + r.cached, 0), cacheWrite: requests.reduce((s, r) => s + r.cacheWrite, 0) },
  requests, calls,
});
const req = (input, cached = 0) => ({ input, cached, cacheWrite: 0, output: 50 });

test('a run’s metrics: tokens cached apart, calls by name and folder, the person’s part, the assistant’s own minutes', () => {
  const x = metricsOf(report(), session([req(1000), req(3000, 900), req(2000, 2500 - 500)], [
    { name: 'read_file', path: '/flow/pages/p-s1.md', refused: null },
    { name: 'read_file', path: '/library/a.md', refused: 'blocked' },
    { name: 'open_page', refused: null },
    { name: 'open_page', refused: 'tool' },
  ]), { caseworker: 'model-b', commit: 'abc1234', prompt: 'ffff' });
  assert.equal(x.ok, true);
  assert.deepEqual(x.pages, { tested: 2, of: 3 });
  assert.deepEqual(x.case, { passed: 1, of: 2 });
  assert.equal(x.requests, 3);
  assert.deepEqual({ ...x.tokens, perRequest: undefined }, { input: 6000, cached: 2900, cacheWrite: 0, uncached: 3100, output: 150, largestContext: 3050, medianContext: 2000, perRequest: undefined });
  assert.deepEqual(x.calls.byName, { read_file: 2, open_page: 2 });
  assert.deepEqual(x.calls.refusedByName, { read_file: 1, open_page: 1 });
  assert.deepEqual(x.calls.filesByFolder, { '/flow': 1, '/library': 1 });
  assert.equal(x.calls.perPageMade, 1.3);
  assert.equal(x.assistantMinutes, 10);
  assert.deepEqual(x.models, { provider: 'api.example.test', assistant: 'model-a', caseworker: 'model-b' });
  assert.equal(metricsOf(report({ problems: ['x'] }), null).sessionMissing, true);
});

test('median', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});

test('two sets compared: medians and ranges, the change, ≈ when each median is inside the other’s range; folders of runs read', () => {
  const run = (input, requests, ok = true) => metricsOf(report({ problems: ok ? [] : ['p'] }), session(Array.from({ length: requests }, () => req(input / requests)), [{ name: 'open_page', refused: null }]), { caseworker: 'model-b', commit: 'c1', prompt: 'p1' });
  const before = [run(90000, 30), run(100000, 32), run(120000, 35, false)];
  const after = [run(60000, 20), run(70000, 22), run(65000, 21)];
  const table = compare(before, after);
  assert.match(table, /\| Runs without problems \| 2 of 3 \| 3 of 3 \|/);
  assert.match(table, /\| Input tokens \| 100,000 \(90,000–120,000\) \| 65,000 \(60,000–70,000\) \| −35,000 \(−35%\) \|/);
  assert.match(table, /\| Model requests \| 32 \(30–35\) \| 21 \(20–22\) \| −11 \(−34%\) \|/);
  assert.match(table, /\| open_page \| 1 \| 1 \|/);
  assert.ok(!/differ/.test(table));
  const close = compare([run(100000, 30), run(110000, 30)], [run(105000, 30), run(99000, 30)]);
  assert.match(close, /Input tokens .*≈ \|/, 'inside both ranges: no difference');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-compare-'));
  for (const [side, runs] of [['before', before], ['after', after]]) runs.forEach((x, i) => {
    fs.mkdirSync(path.join(dir, side, `run-${i + 1}`), { recursive: true });
    fs.writeFileSync(path.join(dir, side, `run-${i + 1}`, `${x.procedure}.metrics.json`), JSON.stringify(x));
  });
  const out = spawnSync(process.execPath, ['tests/tools/assistant-drive-compare.mjs', path.join(dir, 'before'), path.join(dir, 'after')], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), table.trim());
});

test('a run’s metrics: each template request’s redactions as counts by kind, never a text (R10)', () => {
  const s = { usage: {}, requests: [], calls: [], templates: [{ page: 'p-s4', ok: false, leaks: true, redacted: { byKind: { reference: 18, person_name: 1 }, cut: 1, dropped: 0 } }] };
  const x = metricsOf(report(), s);
  assert.deepEqual(x.templates, [{ page: 'p-s4', ok: false, leaks: true, redacted: { byKind: { reference: 18, person_name: 1 }, cut: 1, dropped: 0 } }]);
  assert.deepEqual(metricsOf(report(), null).templates, []);
});
