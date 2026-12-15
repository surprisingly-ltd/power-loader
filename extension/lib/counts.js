// Visit counts (docs/plans/graph-procedures.md, "Visit counts"): how often each step of a graph procedure is reached,
// and done with Power Loader or by hand, kept on this computer as counts only, for a caseworker who chose to count.
// They export it as a file beside the flows they ground; a maintainer adds the files up (tools/merge-counts.mjs).
// Never in it: values, case references, addresses, typed text, times (months only), or any one case. Counts are by
// the procedure's step ids, which every copy of a flow shares (page ids are new on each import).
// Off unless the caseworker turns it on; the organisation can switch it off (policy activityLog.visitCounts: false),
// and so can a build (features.json, tools/build-ext.mjs --no-visit-counts).
import features from '../features.json' with { type: 'json' };
import { isGraphFlow } from './flows.js';

export const COUNTS_SCHEMA = 'powerloader-counts/1';
/** A route, an edge or a step counted fewer times than this is left out of an export, and of a merge. */
export const MIN_COUNT = 5;
/** How a step went, as counted. */
export const COUNT_HOWS = ['auto', 'byHand', 'notNeeded', 'notDone', 'stopped'];
/** The most procedures, steps, edges and routes kept for each: anything past them isn't counted. */
export const COUNT_LIMITS = { procedures: 200, steps: 2000, edges: 5000, routes: 5000, months: 120 };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
// Names an object already has: never an id, so no count can reach Object.prototype.
export const RESERVED_IDS = Object.freeze(['__proto__', 'constructor', 'prototype']);
const isId = (x) => typeof x === 'string' && ID_RE.test(x) && !RESERVED_IDS.includes(x);
// A map with no prototype, from an object's own entries: what counts are kept in.
const map = (o) => Object.assign(Object.create(null), isObj(o) ? Object.fromEntries(Object.entries(o)) : {});
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
// A route's answer: the decision's own words, as the path keeps them (never typed text), cut short.
const ANSWER = (a) => String(a).replace(/[>=\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 80);

/**
 * Can counting be used at all here? Only with the organisation's policy read (fails closed: no policy, no counting),
 * and not when this build or the organisation switched it off. activityLog.visitCounts: true, or unset.
 */
export const countsAvailable = (policy, flags = features) => flags?.visitCounts !== false && isObj(policy?.values?.activityLog)
  && [true, undefined].includes(policy.values.activityLog.visitCounts);
/** Is counting on: available, and turned on by the caseworker (off unless they do). */
export const countsOn = (settings, policy, flags = features) => countsAvailable(policy, flags) && settings?.visitCounts === true;

/** The month of a time, "2026-12": all a count keeps of when. */
export const monthOf = (iso) => String(iso || new Date().toISOString()).slice(0, 7);

/** How long a procedure's counts are kept on this computer, from the first month counted, unless saved before. */
export const KEEP_MONTHS = 12;
const monthNumber = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;

/**
 * Counts with every procedure first counted KEEP_MONTHS or more before `month` taken off: they aren't kept for ever.
 * Pure: the same object when nothing is too old; null when nothing is left.
 */
export function pruneCounts(counts, month) {
  if (!isObj(counts?.procedures) || !MONTH.test(month)) return counts;
  const now = monthNumber(month);
  const first = (p) => [...(Array.isArray(p?.months) ? p.months : []), ...Object.keys(isObj(p?.perMonth) ? p.perMonth : {})].filter((m) => MONTH.test(m)).sort()[0];
  const kept = Object.entries(counts.procedures).filter(([, p]) => { const f = first(p); return !f || now - monthNumber(f) < KEEP_MONTHS; });
  if (kept.length === Object.keys(counts.procedures).length) return counts;
  return kept.length ? { ...counts, procedures: Object.fromEntries(kept) } : null;
}

/**
 * The procedure's steps a step or page counts as, in order: those it is made from, then the decision it asks, if it
 * asks one. decision: that decision's step id (a step's go.step; a page's field's procedure).
 */
export const countIds = (procedure, decision) => [...(Array.isArray(procedure) ? procedure : []), ...(typeof decision === 'string' ? [decision] : [])].filter((x) => isId(x));

/**
 * What a graph flow made from a procedure is counted by: the procedure (id, name), and for each page the procedure's
 * steps it counts as (countIds()). From the flow on this computer, which keeps them, made here or imported from a
 * flow file (lib/flows.js exportFlow()). null for a tree, or a flow made from no procedure.
 */
export function countingOf(flow) {
  if (!isObj(flow?.procedure) || !isId(String(flow.procedure.id)) || !isGraphFlow(flow)) return null;
  const asked = (p) => { const d = p.go ? flow.fields?.[p.go.field]?.procedure : null; return typeof d === 'string' && isId(d) ? d : null; };
  const ids = new Map(flow.pages.map((p) => [p.id, countIds(p.procedure, asked(p))]));
  // The decision each page asks, by its step id: a route is counted by them.
  const asks = new Map(flow.pages.filter(asked).map((p) => [p.id, asked(p)]));
  return { asks, procedure: { id: flow.procedure.id, ...(typeof flow.procedure.name === 'string' && flow.procedure.name ? { name: flow.procedure.name.slice(0, 120) } : {}) }, ids };
}

const emptyProcedure = (counting) => ({ ...(counting.procedure.name ? { name: counting.procedure.name } : {}), months: [], cases: 0, steps: map(), edges: map(), routes: map(), perMonth: map() });
const bump = (obj, key, limit, by = 1) => { if (obj[key] === undefined && Object.keys(obj).length >= limit) return; obj[key] = (obj[key] || 0) + by; };

/**
 * Add one finished case's path (lib/visualise.js pathOf(), a graph's: steps in the order walked, route, cut) to the
 * counts, by the procedure's step ids (counting: countingOf() of the case's flow; its step ids are the flow's page
 * ids). Pure: returns the new counts, or the same object when there is nothing to count.
 */
export function addPath(counts, path, counting, month) {
  if (!counting || !Array.isArray(path?.route) || !MONTH.test(month) || !isId(counting.procedure.id)) return counts;
  const out = isObj(counts) && counts.schema === COUNTS_SCHEMA ? structuredClone(counts) : { schema: COUNTS_SCHEMA, procedures: {} };
  out.procedures = map(out.procedures);
  const pid = counting.procedure.id;
  if (!Object.hasOwn(out.procedures, pid) && Object.keys(out.procedures).length >= COUNT_LIMITS.procedures) return counts;
  const proc = out.procedures[pid] = isObj(out.procedures[pid]) ? out.procedures[pid] : emptyProcedure(counting);
  for (const k of ['steps', 'edges', 'routes', 'perMonth']) proc[k] = map(proc[k]);
  if (counting.procedure.name) proc.name = counting.procedure.name;
  if (!proc.months.includes(month)) proc.months = [...proc.months, month].sort().slice(-COUNT_LIMITS.months);
  proc.cases += 1;
  // Cases by month, kept on this computer only (never in a file): what a saved file took off is then known exactly.
  proc.perMonth[month] = (proc.perMonth[month] || 0) + 1;
  // Each step the case reached, as the procedure's steps it is made from; after one that asks a decision, the
  // decision's own step. In order, for the edges.
  const seq = [];
  for (const st of Array.isArray(path.steps) ? path.steps : []) {
    const how = path.cut === st.id ? 'stopped' : st.how === 'done' ? 'auto' : COUNT_HOWS.includes(st.how) ? st.how : 'notDone';
    for (const id of (counting.ids.get(st.id) || []).filter(isId)) seq.push({ id, how, went: st.how === 'done' || st.how === 'byHand' });
  }
  for (const { id, how } of seq) {
    if (!proc.steps[id] && Object.keys(proc.steps).length >= COUNT_LIMITS.steps) continue;
    const c = proc.steps[id] = map(proc.steps[id] || { reached: 0 });
    c.reached += 1;
    c[how] = (c[how] || 0) + 1;
  }
  const went = seq.filter((x) => x.went).map((x) => x.id);
  for (let i = 1; i < went.length; i++) if (went[i] !== went[i - 1]) bump(proc.edges, `${went[i - 1]}>${went[i]}`, COUNT_LIMITS.edges);
  // The route: each decision met, as the procedure's decision step and the answer's words.
  // Each pair is the step that asks and the answer it was given: counted as the decision and the answer.
  const route = path.route.map((pair) => {
    const [step, answer] = Array.isArray(pair) ? pair : [];
    const decision = typeof step === 'string' ? counting.asks.get(step) : null;
    return decision && isId(decision) && answer != null ? `${decision}=${ANSWER(answer)}` : null;
  }).filter(Boolean).join('>');
  bump(proc.routes, route, COUNT_LIMITS.routes);
  return out;
}

/**
 * The counts kept when a case ends (lib/teardown.js). Fails closed: with the policy unread (null) nothing is counted;
 * with counting off (the caseworker's choice, the organisation's or the build's) the counts kept are deleted. Then
 * counts kept too long are taken off (pruneCounts()), and the case's path added when it is to be counted (counting,
 * countingOf() of its flow, or null). Pure.
 */
export function countsAtEnd(visitCounts, { policy, settings, counting = null, path = null, month, flags = features }) {
  if (!policy) return visitCounts;
  if (!countsOn(settings, policy, flags)) return visitCounts ? null : visitCounts;
  const left = visitCounts ? pruneCounts(visitCounts, month) : visitCounts;
  return counting && path ? addPath(left, path, counting, month) : left;
}

/**
 * Drop what is counted fewer than MIN_COUNT times: steps, each step's own counts (auto, byHand, …), edges and
 * routes. A step kept says how often it was reached; how it went only where that is counted often enough.
 */
function atLeast(proc, min) {
  const keep = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([, n]) => n >= min));
  return {
    steps: Object.fromEntries(Object.entries(proc.steps || {}).filter(([, c]) => c.reached >= min).map(([k, c]) => [k, keep(c)])),
    edges: keep(proc.edges),
    routes: keep(proc.routes),
  };
}

/** A procedure's counts as a file holds them, or null when it has fewer than `min` cases: then nothing of it is shown. */
function shown(p, min, months) {
  if (!(p.cases >= min)) return null;
  return { ...(p.name ? { name: p.name } : {}), months, cases: p.cases, ...atLeast(p, min) };
}

/**
 * The file a caseworker saves: every procedure counted on this computer, less anything counted fewer than MIN_COUNT
 * times (a procedure with fewer cases, a month with fewer cases, a step's own counts), dated by months only. ids: the random id of this file (the merge refuses one it has added already); a fresh
 * one each time, so it says nothing of who saved it. null when nothing is counted.
 * { schema, ids: [id], minimum, procedures: { procedureId: { name?, months, cases, steps, edges, routes } } }
 */
export function exportCounts(counts, id) {
  // A month is named only when enough of its cases are counted (perMonth, kept on this computer only).
  const months = (p) => (isObj(p.perMonth) ? Object.keys(p.perMonth).filter((m) => MONTH.test(m) && p.perMonth[m] >= MIN_COUNT).sort() : []);
  const procs = Object.entries(isObj(counts?.procedures) ? counts.procedures : {})
    .filter(([pid, p]) => isId(pid) && isObj(p)).map(([pid, p]) => [pid, shown(p, MIN_COUNT, months(p))]).filter(([, p]) => p);
  if (!procs.length) return null;
  return { schema: COUNTS_SCHEMA, ids: [id], minimum: MIN_COUNT, procedures: Object.fromEntries(procs) };
}

/** A new file's id: random, so it can't be traced to a computer or a person. */
export const newCountsId = () => crypto.randomUUID();

/**
 * Counts with a saved file's counts taken off (saved: what was counted when the file was made, not the file, which
 * left out small counts): what is left is what came after. Every counted case's counts were in the file, small ones
 * too, and are gone with it. Pure. null when nothing is left.
 */
export function withoutSaved(counts, saved) {
  if (!isObj(counts?.procedures)) return null;
  const minus = (a = 0, b = 0) => Math.max(0, a - b);
  const left = {};
  for (const [pid, p] of Object.entries(counts.procedures)) {
    if (!isId(pid) || !isObj(p)) continue;
    const s = isObj(saved?.procedures) && Object.hasOwn(saved.procedures, pid) ? saved.procedures[pid] : null;
    if (!isObj(s)) { left[pid] = p; continue; }
    const cases = minus(p.cases, s.cases);
    if (!cases) continue;
    const less = (obj, by) => Object.fromEntries(Object.entries(obj).map(([k, n]) => [k, minus(n, by?.[k])]).filter(([, n]) => n > 0));
    const steps = Object.fromEntries(Object.entries(p.steps).map(([k, c]) => [k, Object.fromEntries(Object.entries(c).map(([h, n]) => [h, minus(n, s.steps?.[k]?.[h])]).filter(([, n]) => n > 0))]).filter(([, c]) => c.reached > 0));
    // The months of what is left: those with cases left in them.
    const perMonth = less(isObj(p.perMonth) ? p.perMonth : {}, s.perMonth);
    left[pid] = { ...(p.name ? { name: p.name } : {}), months: Object.keys(perMonth).sort(), cases, perMonth, steps, edges: less(p.edges, s.edges), routes: less(p.routes, s.routes) };
  }
  return Object.keys(left).length ? { schema: COUNTS_SCHEMA, procedures: left } : null;
}

const ID_OF_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A route as a count's key: decisions and answers, "d1=Yes>d2=No", in printable text only (no control characters,
// so no terminal escapes reach the report), at most 4000 characters.
const ROUTE_KEY = /^[^\u0000-\u001f\u007f-\u009f]{0,4000}$/;
const EDGE_KEY = (k) => { const [a, b, more] = k.split('>'); return more === undefined && isId(a) && isId(b); };
const NAME_MAX = 120;
// The most files' ids one total lists: a total keeps them all.
const IDS_MAX = 100000;

/** Is it a counts file as exportCounts() or mergeCounts() makes it? Its errors, [] when it is. */
export function countsFileErrors(doc) {
  if (!isObj(doc) || doc.schema !== COUNTS_SCHEMA) return [`not a ${COUNTS_SCHEMA} file`];
  const errors = [];
  if (!Array.isArray(doc.ids) || !doc.ids.length || doc.ids.length > IDS_MAX || !doc.ids.every((x) => ID_OF_FILE.test(String(x)))) errors.push('ids must be a list of the files’ ids');
  if (!Number.isInteger(doc.minimum) || doc.minimum < MIN_COUNT) errors.push(`minimum must be a whole number, at least ${MIN_COUNT}`);
  if (!isObj(doc.procedures)) return [...errors, 'procedures must be { procedureId: counts }'];
  if (Object.keys(doc.procedures).length > COUNT_LIMITS.procedures) errors.push(`procedures: at most ${COUNT_LIMITS.procedures}`);
  const counted = (obj, ok, limit) => isObj(obj) && Object.keys(obj).length <= limit && Object.entries(obj).every(([k, v]) => ok(k, v));
  const count = (n) => Number.isInteger(n) && n >= 0;
  for (const [pid, p] of Object.entries(doc.procedures)) {
    const at = `procedures.${String(pid).slice(0, 40)}`;
    if (!isId(pid) || !isObj(p)) { errors.push(`${at} must be a procedure's counts`); continue; }
    if (p.name !== undefined && (typeof p.name !== 'string' || p.name.length > NAME_MAX || !ROUTE_KEY.test(p.name))) errors.push(`${at}.name must be text of at most ${NAME_MAX} characters`);
    if (!Array.isArray(p.months) || p.months.length > COUNT_LIMITS.months || !p.months.every((m) => MONTH.test(m))) errors.push(`${at}.months must be a list of at most ${COUNT_LIMITS.months} months, "2026-12"`);
    if (!count(p.cases)) errors.push(`${at}.cases must be a whole number`);
    if (!counted(p.steps, (k, v) => isId(k) && isObj(v) && count(v.reached) && Object.entries(v).every(([h, n]) => (h === 'reached' || COUNT_HOWS.includes(h)) && count(n)), COUNT_LIMITS.steps)) errors.push(`${at}.steps must be at most ${COUNT_LIMITS.steps} of { stepId: { reached, auto?, byHand?, notNeeded?, notDone?, stopped? } }`);
    if (!counted(p.edges, (k, v) => EDGE_KEY(k) && count(v), COUNT_LIMITS.edges)) errors.push(`${at}.edges must be at most ${COUNT_LIMITS.edges} of { "a>b": count }`);
    if (!counted(p.routes, (k, v) => ROUTE_KEY.test(k) && count(v), COUNT_LIMITS.routes)) errors.push(`${at}.routes must be at most ${COUNT_LIMITS.routes} of { route: count }, in printable text`);
  }
  return errors;
}

/**
 * Add counts files together (each caseworker's, and a total made before): every procedure's months, cases, steps,
 * edges and routes summed, then anything under MIN_COUNT left out again; ids, every file added. Throws on a file
 * that isn't one, or one already added (its id in another), so no case is counted twice.
 */
export function mergeCounts(docs) {
  if (!docs.length) throw new Error('No counts files to add up');
  const out = { schema: COUNTS_SCHEMA, ids: [], minimum: MIN_COUNT, procedures: map() };
  docs.forEach((doc, i) => {
    const errors = countsFileErrors(doc);
    if (errors.length) throw new Error(`File ${i + 1}: ${errors.join('; ')}`);
    const seen = new Set(out.ids);
    const again = doc.ids.find((x) => seen.has(x));
    if (again) throw new Error(`File ${i + 1} has counts already added (file ${again}): no case is counted twice`);
    out.ids.push(...doc.ids);
    for (const [pid, p] of Object.entries(doc.procedures)) {
      const o = out.procedures[pid] ||= { months: [], cases: 0, steps: map(), edges: map(), routes: map() };
      if (p.name) o.name = p.name;
      o.months = [...new Set([...o.months, ...p.months])].sort().slice(-COUNT_LIMITS.months);
      o.cases += p.cases;
      for (const [k, v] of Object.entries(p.steps)) { const c = o.steps[k] ||= map({ reached: 0 }); for (const [h, n] of Object.entries(v)) c[h] = (c[h] || 0) + n; }
      for (const [k, n] of Object.entries(p.edges)) o.edges[k] = (o.edges[k] || 0) + n;
      for (const [k, n] of Object.entries(p.routes)) o.routes[k] = (o.routes[k] || 0) + n;
    }
  });
  // Added up, anything still under the minimum is left out: a procedure with too few cases, as a whole.
  const procedures = {};
  for (const [pid, p] of Object.entries(out.procedures)) { const kept = shown(p, MIN_COUNT, p.months); if (kept) procedures[pid] = kept; }
  return { ...out, procedures };
}

/**
 * Counts (a counts file, or a procedure's own counts on this computer) on a graph flow's graph (lib/visualise.js
 * flowGraph()): for each page, how often it was reached and done by hand (its procedure steps' most); for each edge
 * between two pages, how often a case went from the one to the other (the last of the first's procedure steps to the
 * first of the second's). Pure. { nodes: { pageId: { reached, byHand } }, edges: { edgeId: n } }
 */
export function countsOnGraph(graph, flow, doc) {
  const nodes = {};
  const edges = {};
  const ids = countingOf(flow)?.ids;
  if (!isObj(doc?.steps) || !ids) return { nodes, edges };
  for (const [id, list] of ids) {
    const counted = list.map((x) => doc.steps[x]).filter(Boolean);
    if (counted.length) nodes[id] = { reached: Math.max(...counted.map((c) => c.reached || 0)), byHand: Math.max(...counted.map((c) => c.byHand || 0)) };
  }
  for (const e of graph.edges) {
    const from = ids.get(e.source)?.at(-1);
    const to = ids.get(e.target)?.[0];
    const n = from && to ? doc.edges?.[`${from}>${to}`] : null;
    if (n) edges[e.id] = n;
  }
  return { nodes, edges };
}
