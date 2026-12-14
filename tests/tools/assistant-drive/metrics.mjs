// What a run of the assistant driver cost (tests/tools/assistant-drive.mjs), and two sets of runs compared
// (tests/tools/assistant-drive-compare.mjs). Numbers, tool names and paths only: never what was said or let in.

export const median = (xs) => {
  const a = xs.filter(Number.isFinite).sort((x, y) => x - y);
  const n = a.length;
  return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null;
};
const count = (xs) => xs.reduce((o, k) => ({ ...o, [k]: (o[k] || 0) + 1 }), {});
const top = (p) => `/${String(p).split('/').filter(Boolean)[0] || ''}`;
const tenth = (n) => Math.round(n * 10) / 10;

/**
 * A run's metrics from the driver's report and the session's (lib/assistant/session.js, metrics: { usage, requests,
 * calls }; null when it couldn't be read). run: { caseworker, commit, prompt }.
 */
export function metricsOf(report, session, run = {}) {
  const u = session?.usage || {};
  const requests = session?.requests || [];
  const calls = session?.calls || [];
  return {
    procedure: report.procedure,
    started: report.started,
    ok: report.problems.length === 0,
    problems: report.problems.length,
    pages: { tested: report.pages.filter((p) => p.state === 'tested OK').length, of: report.pages.length },
    case: { passed: report.case.filter((c) => c.ok).length, of: report.case.length },
    requests: u.requests ?? requests.length,
    tokens: {
      input: u.input || 0,
      cached: u.cached || 0,
      cacheWrite: u.cacheWrite || 0,
      uncached: (u.input || 0) - (u.cached || 0) - (u.cacheWrite || 0),
      output: u.output || 0,
      largestContext: Math.max(0, ...requests.map((r) => r.input + r.output)),
      medianContext: median(requests.map((r) => r.input)) ?? 0,
      perRequest: requests.map((r) => r.input),
    },
    calls: {
      total: calls.length,
      refused: calls.filter((c) => c.refused).length,
      byName: count(calls.map((c) => c.name)),
      refusedByName: count(calls.filter((c) => c.refused).map((c) => c.name)),
      filesByFolder: count(calls.filter((c) => c.path).map((c) => top(c.path))),
      perPageMade: report.pages.length ? tenth(calls.length / report.pages.length) : null,
    },
    person: { ...report.asked },
    minutes: report.minutes,
    buildMinutes: report.buildMinutes,
    assistantMinutes: tenth((report.buildMinutes || 0) - (report.personMs || 0) / 60000),
    models: { provider: report.provider, assistant: report.ai, caseworker: run.caseworker },
    commit: run.commit,
    prompt: run.prompt,
    // Each template request the assistant made: its page, whether its test passed or leaked, and what it redacted in
    // the page as counts by kind (lib/ai/boundary.js redactedKinds()), never a text.
    templates: (session?.templates || []).map((t) => ({ page: t.page, ok: !!t.ok, leaks: !!t.leaks, ...(t.redacted ? { redacted: t.redacted } : {}) })),
    sessionMissing: !session,
  };
}

/** The metrics compared, each a number read from a run's metrics. */
export const COMPARED = [
  ['Runs without problems', (x) => (x.ok ? 1 : 0), 'sum'],
  ['Problems', (x) => x.problems],
  ['Pages tested OK', (x) => x.pages.tested],
  ['Case checks passed', (x) => x.case.passed],
  ['Model requests', (x) => x.requests],
  ['Input tokens', (x) => x.tokens.input],
  ['  cached', (x) => x.tokens.cached],
  ['  cache writes', (x) => x.tokens.cacheWrite],
  ['  uncached', (x) => x.tokens.uncached],
  ['Output tokens', (x) => x.tokens.output],
  ['Largest context', (x) => x.tokens.largestContext],
  ['Median context', (x) => x.tokens.medianContext],
  ['Tool calls', (x) => x.calls.total],
  ['  refused', (x) => x.calls.refused],
  ['  per page made', (x) => x.calls.perPageMade],
  ['Previews', (x) => x.person.previews],
  ['Systems asked', (x) => x.person.systems],
  ['Pages to open', (x) => x.person.opens],
  ['Questions', (x) => x.person.questions],
  ['Minutes building', (x) => x.buildMinutes],
  ['  the assistant’s', (x) => x.assistantMinutes],
];

const fmt = (n) => (n == null ? '–' : Number.isInteger(n) ? n.toLocaleString('en-GB') : n.toLocaleString('en-GB', { maximumFractionDigits: 1 }));
const range = (xs) => { const a = xs.filter(Number.isFinite); return a.length ? `${fmt(Math.min(...a))}–${fmt(Math.max(...a))}` : '–'; };

/**
 * Two sets of runs' metrics compared, per procedure, as a Markdown table: each metric's median and range for each,
 * and the change in the median. A change whose medians each lie within the other's range is marked ≈.
 */
export function compare(before, after) {
  const procs = [...new Set([...before, ...after].map((x) => x.procedure))].sort();
  const out = [];
  for (const proc of procs) {
    const b = before.filter((x) => x.procedure === proc);
    const a = after.filter((x) => x.procedure === proc);
    out.push(`## ${proc}: ${b.length} run${b.length === 1 ? '' : 's'} before, ${a.length} after`, '',
      '| Metric | Before: median (range) | After: median (range) | Change |', '|---|---|---|---|');
    for (const [name, get, how] of COMPARED) {
      const bs = b.map(get);
      const as = a.map(get);
      if (how === 'sum') { out.push(`| ${name} | ${bs.reduce((s, v) => s + v, 0)} of ${bs.length} | ${as.reduce((s, v) => s + v, 0)} of ${as.length} | |`); continue; }
      const mb = median(bs);
      const ma = median(as);
      const inside = (v, xs) => xs.length && v >= Math.min(...xs) && v <= Math.max(...xs);
      const change = mb == null || ma == null ? '' : mb === ma ? '0'
        : `${ma > mb ? '+' : '−'}${fmt(Math.abs(ma - mb))}${mb ? ` (${ma > mb ? '+' : '−'}${Math.round(Math.abs((ma - mb) / mb) * 100)}%)` : ''}${inside(ma, bs) && inside(mb, as) ? ' ≈' : ''}`;
      out.push(`| ${name.replace(/^ {2}/, '  ↳ ')} | ${fmt(mb)} (${range(bs)}) | ${fmt(ma)} (${range(as)}) | ${change} |`);
    }
    const models = (xs) => [...new Set(xs.map((x) => `${x.models?.assistant} / ${x.models?.caseworker}`))].join(', ');
    const commits = (xs) => [...new Set(xs.map((x) => `${x.commit} (prompt ${x.prompt})`))].join(', ');
    out.push('', `Models (assistant / caseworker): before ${models(b) || '–'}; after ${models(a) || '–'}`,
      `Commits: before ${commits(b) || '–'}; after ${commits(a) || '–'}`);
    if (models(b) !== models(a)) out.push('', '**The models differ between the two sets: the comparison doesn’t hold.**');
    const names = [...new Set([...b, ...a].flatMap((x) => Object.keys(x.calls?.byName || {})))].sort();
    out.push('', '| Tool calls by name | Before: median | After: median |', '|---|---|---|',
      ...names.map((n) => `| ${n} | ${fmt(median(b.map((x) => x.calls.byName[n] || 0)))} | ${fmt(median(a.map((x) => x.calls.byName[n] || 0)))} |`), '');
  }
  return out.join('\n');
}
