// How Power Loader copes with a procedure near every limit (demo/scale/procedures/, tools/build-demo-scale.mjs),
// and a case that has gone round many times, with no browser: timings and sizes of checking, drafting, compiling,
// Visualise's graphs, what the assistant is given, and what is stored.
//   node tests/tools/scale-probe-offline.mjs [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { ensureSystems } from '../../tools/build-demo-systems.mjs';
import { NEAR_LIMITS, OVER } from '../../tools/build-demo-scale.mjs';
import { coverage, draftFromProcedure, flowRoutes, readProcedure, routesOf } from '../../extension/lib/procedures.js';
import { compileFlow, exportFlow, journeyOf, pageGrounded, validateFlow } from '../../extension/lib/flows.js';
import { flowGraph, flowItems, procedureGraph } from '../../extension/lib/visualise.js';
import { procedureText } from '../../extension/lib/assistant/view.js';
import { flowFiles, flowIndex } from '../../extension/lib/assistant/flowfiles.js';
import { CHARS_PER_TOKEN } from '../../extension/lib/assistant/context.js';
import { flowSet } from '../../extension/lib/flows.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { MAX_ROUNDS, backRange, goBack, isBackStep, markStep, nextStepAction, openStep, stepStatus } from '../../extension/lib/journey.js';
import { pathOf } from '../../extension/lib/visualise.js';

const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
await ensureSystems();
const dir = new URL('../../demo/scale/procedures/', import.meta.url);
const out = {};
const log = (k, v) => { out[k] = v; process.stdout.write(`${k}: ${JSON.stringify(v)}\n`); };
// The median of three runs, in milliseconds.
const time = (fn) => {
  const runs = [];
  let r;
  for (let i = 0; i < 3; i++) { const t = performance.now(); r = fn(); runs.push(performance.now() - t); }
  return { r, ms: Math.round(runs.sort((a, b) => a - b)[1]) };
};
const tokens = (s) => Math.round(s.length / CHARS_PER_TOKEN);

const text = readFileSync(new URL(`${NEAR_LIMITS}.json`, dir), 'utf8');
const read = time(() => readProcedure(text));
log('procedure.read', { ms: read.ms, bytes: Buffer.byteLength(text), errors: read.r.errors.length, warnings: read.r.warnings.length });
for (const k of OVER) {
  const r = readProcedure(readFileSync(new URL(`${NEAR_LIMITS}-over-${k}.json`, dir), 'utf8'));
  log(`procedure.over-${k}`, r.errors);
}
const doc = read.r.doc;
const systems = Object.fromEntries(doc.systems.map((s) => [s.id, `http://localhost:8787/demo/scale/${s.id}/`]));
const draft = time(() => draftFromProcedure(doc, { systems, at: '2026-12-12T00:00:00.000Z' }));
const flow = draft.r.flow;
log('draft', { ms: draft.ms, pages: flow.pages.length, fields: Object.keys(flow.fields).length, notes: draft.r.notes.length, noteCodes: [...new Set(draft.r.notes.map((n) => n.code))], bytes: JSON.stringify(flow).length, procedureCopyBytes: JSON.stringify(flow.procedure.doc).length });
log('validateFlow', (({ ms, r }) => ({ ms, issues: r.length, codes: [...new Set(r.map((i) => i.code))] }))(time(() => validateFlow(flow))));
log('compileFlow', (({ ms, r }) => ({ ms, steps: r.steps?.length ?? null }))(time(() => { try { return compileFlow(flow); } catch (e) { return { error: e.message }; } })));
log('exportFlow', (({ ms, r }) => ({ ms, bytes: r ? JSON.stringify(r).length : null }))(time(() => { try { return exportFlow(flow); } catch { return null; } })));
log('coverage', (({ ms, r }) => ({ ms, missing: r.missing }))(time(() => coverage(flow, doc))));
log('routesOf', (({ ms, r }) => ({ ms, routes: r.length }))(time(() => routesOf(doc, flow))));
log('flowRoutes', (({ ms, r }) => ({ ms, routes: r.length }))(time(() => flowRoutes(flow, pageGrounded))));
log('journeyOf', (({ ms }) => ({ ms }))(time(() => journeyOf(flow))));
log('visualise.procedureGraph', (({ ms, r }) => ({ ms, nodes: r.nodes.length, edges: r.edges.length, labelChars: r.nodes.reduce((n, x) => n + String(x.text || '').length, 0) }))(time(() => procedureGraph(doc))));
log('visualise.flowGraph', (({ ms, r }) => ({ ms, nodes: r.nodes.length, edges: r.edges.length }))(time(() => flowGraph(flowItems(flow), flow.fields))));

// What the assistant starts from: /procedure/procedure.md and /flow/flow.md, sent whole in its first message.
const proc = time(() => procedureText(doc));
log('assistant.procedure.md', { ms: proc.ms, chars: proc.r.length, tokens: tokens(proc.r) });
const index = time(() => flowIndex(flow));
log('assistant.flow.md', { ms: index.ms, chars: index.r.length, tokens: tokens(index.r) });
const files = time(() => flowFiles(flow));
log('assistant.flowFiles', { ms: files.ms, files: Object.keys(files.r).length, chars: Object.values(files.r).reduce((n, s) => n + s.length, 0) });
log('assistant.start', { tokens: tokens(proc.r) + tokens(index.r), of: 200000 });

// A case of that flow that has gone round as often as it can: every step that goes back, the most rounds each, every
// step of the range done and its pages clipped (20 values a page) each round.
const lib = indexLibrary(flowSet(flow, { hash: 'scale', now: '2026-12-12T00:00:00.000Z' }));
const backs = lib.steps.filter(isBackStep);
const c = { schema: 1, id: 'case-scale', ref: 'HSG/2026/1001', createdAt: '2026-12-12T00:00:00.000Z', library: { commit: lib.commit }, forms: [], clips: [], manual: {}, resolved: {}, resolvedOn: {}, excluded: [], filled: {}, submitted: {}, workings: [], aiPeriods: [], notNeeded: [], log: [], seq: 0, steps: {} };
let clipNo = 0;
const went = time(() => {
  const k = structuredClone(c);
  for (const b of backs) {
    for (let r = 0; r < MAX_ROUNDS; r++) {
      for (const s of backRange(lib, b)?.steps || []) {
        markStep(k, s.id, true, '2026-12-12T00:00:00.000Z');
        if (s.role === 'input') k.clips.push({ id: `k${++clipNo}`, kind: 'page', profile: { id: s.profileId }, source: 'x', capturedAt: '2026-12-12T00:00:00.000Z', values: Object.fromEntries(Object.keys(lib.profiles.find((p) => p.id === s.profileId)?.fields || {}).slice(0, 20).map((f) => [f, `value ${clipNo}`])), records: [], quotes: {}, extra: {} });
      }
      goBack(k, lib, b.id, '2026-12-12T00:00:00.000Z');
    }
  }
  return k;
});
const rounds = went.r;
log('case.rounds', { ms: went.ms, backSteps: backs.length, rounds: rounds.rounds.length, roundClips: rounds.rounds.reduce((n, r) => n + r.clips.length, 0), bytes: JSON.stringify(rounds).length });
log('case.stepStatus(every step)', (({ ms }) => ({ ms, steps: lib.steps.length }))(time(() => lib.steps.map((s) => stepStatus(rounds, s, lib)))));
log('case.openStep', (({ ms }) => ({ ms }))(time(() => openStep(rounds, lib, {}))));
log('case.nextStepAction', (({ ms }) => ({ ms }))(time(() => nextStepAction(rounds, lib, {}))));
log('case.pathOf (Visualise, kept with the flow)', (({ ms, r }) => ({ ms, bytes: JSON.stringify(r).length }))(time(() => pathOf(rounds, lib, (s) => stepStatus(rounds, s, lib)))));

if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify(out, null, 2)}\n`);
