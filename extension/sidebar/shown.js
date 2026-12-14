// The graphs open in a tab of their own, kept up to date from the sidebar: after each render, each is worked out
// again from what the sidebar has now, and sent when it has changed (lib/pages.js putGraph()). One that has gone
// (its flow deleted, its case finished) is sent as gone. It follows only while the sidebar is open.
import { checksOf, libraryFlows } from './flows.js';
import { proceduresHere } from './procedures.js';
import { caseShown, flowShown, procedureShown, shownOpen, snapshot } from './visualise.js';
import { graphsShown, putGraph } from '../lib/pages.js';
import { openStep, stepStatus } from '../lib/journey.js';

let loaded = false;
let timer = null;

/** The graph a source shows now, or null when it has gone. */
function shownNow(context, source) {
  const { data, ui, lib } = context;
  if (source.kind === 'flow') {
    const flow = (data.flows || []).find((f) => f.id === source.id);
    return flow ? flowShown(context, flow, checksOf(flow, data.access)) : null;
  }
  if (source.kind === 'libflow') {
    const found = libraryFlows(context).find((x) => x.flow.id === source.id);
    return found ? flowShown(context, found.flow, [], { status: false }) : null;
  }
  if (source.kind === 'proc') {
    const item = proceduresHere(context).find((b) => b.from === source.from && b.id === source.id);
    return item ? procedureShown(item.doc) : null;
  }
  if (source.kind === 'case') {
    const c = data.case;
    if (!c || c.id !== source.id || !lib) return null;
    const steps = lib.steps || [];
    const status = Object.fromEntries(steps.map((s) => [s.id, stepStatus(c, s, lib)]));
    return caseShown(context, { steps, status, cur: openStep(c, lib, { url: ui.page?.url, chosen: ui.view?.step }) });
  }
  return null;
}

function send(context) {
  for (const [id, k] of shownOpen) {
    let shown = null;
    try { shown = shownNow(context, k.source); } catch { shown = null; }
    const snap = shown ? { ...snapshot(shown), source: k.source } : { title: k.title, gone: true, source: k.source };
    const json = JSON.stringify(snap);
    if (json === k.json) continue;
    k.json = json;
    if (shown) k.title = snap.title;
    void putGraph(id, snap).catch(() => {});
  }
}

/** Call after the sidebar renders: ctx() gives its context. Sends once the changes pause. */
export function syncShown(ctx) {
  if (!loaded) {
    loaded = true;
    // Tabs opened before the sidebar was (re)opened: followed again.
    void graphsShown().then((kept) => {
      for (const [id, e] of Object.entries(kept)) if (e?.source && !shownOpen.has(id)) shownOpen.set(id, { source: e.source, title: e.title, json: null });
      if (shownOpen.size) syncShown(ctx);
    }, () => {});
  }
  if (!shownOpen.size) return;
  clearTimeout(timer);
  timer = setTimeout(() => send(ctx()), 250);
}
