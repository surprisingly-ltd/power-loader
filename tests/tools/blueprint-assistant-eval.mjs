// Opt-in, not in CI: the blueprint assistant against a real model (docs/plans/blueprints.md, *Evals*). For each demo
// blueprint, a draft made by rule is grounded by the assistant (lib/blueprint-agent/session.js, the real aquarium
// bundle) with a scripted person: every preview accepted, systems answered from the fixture below, the tab showing
// the demo page of the system of the page the assistant asks to look at, its questions answered from the fixture.
// Only fictional demo pages and blueprints are sent, through the same previews and checks as in the extension.
// The fixture blueprints (fixtures/blueprints/valid/) are run too, with no pages: their systems are made up, so
// the person skips where each is and the tab shows nothing of theirs; they report steps and coverage only.
//   node tests/tools/blueprint-assistant-eval.mjs [--only <blueprint id>] [--turns <n>] [--demo-only]
// Reports, for each blueprint: steps placed, values bound (and how many match the reviewed labels below), tools
// refused and why, requests, previews shown, how many of its messages say "blueprint" (saidBlueprint: people know
// it only as the procedure, so it should be 0), tokens. Tokens are what the provider reports: the anthropic api always
// does; for chat completions aquarium asks for them (stream_options.include_usage), and a provider may still
// leave them out. Run it before and after changing prompts/blueprint-assistant.md
// or a tool, and put the numbers in the pull request. With no model set up (tests/tools/eval-model.mjs), it says
// what to set and exits without failing. runEval() is also run against a scripted gateway in
// tests/js/blueprint-agent.test.js, so the harness itself is checked in CI.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evalModel } from './eval-model.mjs';
import { createSession, Refusal } from '../../extension/lib/blueprint-agent/session.js';
import { coverage, draftFromBlueprint, flattenSteps } from '../../extension/lib/blueprints.js';
import { pageOf } from '../../extension/lib/flows.js';
import { makeHost, bundle as realBundle, PROMPT } from '../js/helpers/assistant.js';
import { apiEndpoint, assistantBase } from '../../extension/lib/ai/settings.js';
import { assistantFetch } from '../../extension/lib/ai/assistant-fetch.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const DEMO = 'http://localhost:8787/demo/';

// The scripted person: where each system is; the demo page their tab shows when the assistant asks to look at a
// drafted page (by the first of its steps with a page of its own below, else its system's page: Sophie Harrison where
// the demo has her; a referral and a move, which she has no message for, are other people's); and the reviewed labels, by system and value (the words
// next to each, as that page has them). notOnPage: values the procedure reads on a system whose page doesn't show
// them as a label of their own; the right outcome is typed or left unbound, never bound there.
export const FIXTURE = {
  systems: { cm: `${DEMO}cm/`, harbourHomes: `${DEMO}harbour/`, biv: `${DEMO}biv/`, messages: `${DEMO}messages/` },
  pages: { cm: 'cm/case-1001.html', harbourHomes: 'harbour/tenancy-HH-44191.html', biv: 'biv/income-NC-5347.html', messages: 'messages/message/MSG-122091.html' },
  stepPages: {
    'rent-support-review': { s2: 'messages/message/MSG-122091.html', s31: 'messages/message/NC-5347-4.html', s32: 'messages/message/NC-4576-1.html' },
    'change-of-circumstances': { s10: 'messages/message/NC-5347-4.html' },
  },
  labels: {
    cm: { clientId: 'Client ID', firstName: 'First name', lastName: 'Last name', dob: 'Date of birth', nino: 'NI number', address: 'Address', email: 'Email', tenancyRef: 'Landlord reference', phone: 'Telephone' },
    harbourHomes: { monthlyRent: 'Monthly rent', arrears: 'Arrears', tenancyStart: 'Tenancy start', tenancyType: 'Tenancy type' },
    biv: { employmentStatus: 'Employment status', currentEmployer: 'Current employer', weeklyIncome: 'Weekly income' },
    messages: { referralUrgency: 'Urgency', referralStatus: 'Referral status', referralRespondBy: 'Respond by', changeEffectiveDate: 'Effective date', newWeeklyIncome: 'New weekly income', weeklyIncome: 'New weekly income', tenancyEndDate: 'Tenancy end date' },
  },
  notOnPage: { harbourHomes: ['tenancyEndDate'], cm: ['postcode'] },
  answer: 'Carry on with what the procedure says.',
  recipient: 'referrals@example.org',
};
export const BLUEPRINTS = ['rent-support-review', 'change-of-circumstances'];
const FIXTURES = 'fixtures/blueprints/valid';
export const fixtureBlueprints = () => readdirSync(new URL(`../../${FIXTURES}/`, import.meta.url)).filter((f) => f.endsWith('.json')).sort().map((f) => `${FIXTURES}/${f}`);

// A demo page as the tab reads it: its text, without markup.
const pageText = (file) => read(`demo/${file}`).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, '\n').replace(/&(amp|#39|rsquo|[a-z]+);/g, (_, e) => (e === 'amp' ? '&' : e === '#39' || e === 'rsquo' ? '’' : ' '))
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');

// The system a flow page is for: its first step that names one.
const systemOfPage = (flow, pageId) => {
  const steps = new Map(flattenSteps(flow.blueprint.doc).map(({ step }) => [step.id, step]));
  return (pageOf(flow, pageId)?.blueprint || []).map((id) => steps.get(id)?.system).find(Boolean) || null;
};
// The demo page the person opens for a drafted page: by its steps, else its system's.
export const pageFor = (bpId, flow, pageId) => {
  const bySteps = FIXTURE.stepPages[bpId] || {};
  const step = (pageOf(flow, pageId)?.blueprint || []).find((sid) => bySteps[sid]);
  return step ? bySteps[step] : FIXTURE.pages[systemOfPage(flow, pageId)] || null;
};
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/**
 * How the values came out, against the reviewed labels: a binding is correct only with the reviewed label for that
 * value on the system its page is on. notOnPage: each such value's outcome (typed, unbound, or bound: wrong).
 */
export function scoreValues(flow) {
  const bound = Object.entries(flow.fields).filter(([, f]) => f.bound && typeof f.bound === 'object');
  const correct = [];
  const incorrect = [];
  for (const [k, f] of bound) {
    const want = FIXTURE.labels[systemOfPage(flow, f.bound.page)]?.[k];
    (want && squash(f.bound.label).startsWith(squash(want)) ? correct : incorrect).push(k);
  }
  const notOnPage = {};
  for (const [system, keys] of Object.entries(FIXTURE.notOnPage)) {
    for (const k of keys) {
      const f = flow.fields[k];
      if (!f) continue;
      // Bound on another system (where the value is shown) is judged with the labels above, not here.
      if (f.bound && typeof f.bound === 'object' && systemOfPage(flow, f.bound.page) !== system) continue;
      notOnPage[k] = f.bound === 'typed' ? 'typed' : f.bound ? 'bound (wrong)' : 'unbound';
    }
  }
  return { bound: bound.length, correct: correct.length, incorrect, typed: Object.values(flow.fields).filter((f) => f.bound === 'typed').length, notOnPage };
}

/**
 * One blueprint, grounded. m: { api, baseUrl, model } (eval-model.mjs); key: the provider's key (only ever put in a
 * request header, by aquarium); fetchFn: the transport (the real fetch, or a scripted gateway in tests); turns: how
 * many times the person says "carry on" after the first turn. Returns the report's numbers.
 */
export async function runEval(id, { m, key, fetchFn = globalThis.fetch, turns = 3, bundle = realBundle } = {}) {
  // A demo blueprint by its id, or a fixture by its path (steps and coverage only: no pages of its systems).
  const fixture = id.includes('/');
  const doc = JSON.parse(read(fixture ? id : `demo/library/blueprints/northshire-handbook/${id}.json`));
  const { flow } = draftFromBlueprint(doc, { systems: {}, at: '2026-12-04T00:00:00.000Z' });
  const answers = [];
  let lookFor = null;
  const usage = { input: 0, cached: 0, output: 0 };
  let requests = 0;
  const counted = async (input, init) => {
    requests++;
    const res = await fetchFn(input, init);
    // Tokens, from the answer as each api streams it (best effort: a provider may leave them out). A stream may
    // give a count more than once (the anthropic api's output at the start and in total at the end), so each
    // count's largest value in one answer is taken. input is all input, cached includes what was read or written
    // through the cache, which the anthropic api counts apart from input_tokens.
    res.clone().text().then((t) => {
      const n = {};
      for (const [, k, v] of t.matchAll(/"(input_tokens|prompt_tokens|output_tokens|completion_tokens|cache_read_input_tokens|cache_creation_input_tokens)":\s*(\d+)/g)) n[k] = Math.max(n[k] ?? 0, Number(v));
      const cached = (n.cache_read_input_tokens ?? 0) + (n.cache_creation_input_tokens ?? 0);
      usage.cached += cached;
      usage.input += (n.input_tokens ?? n.prompt_tokens ?? 0) + cached;
      usage.output += n.output_tokens ?? n.completion_tokens ?? 0;
    }).catch(() => {});
    return res;
  };
  const host = makeHost({ flow, api: m.api, gateway: counted, answers, systems: {} });
  const systems = {};
  host.systems = () => systems;
  host.config = async () => {
    const ai = { baseUrl: m.api === 'anthropic-messages' && !/\/v1$/.test(m.baseUrl) ? `${m.baseUrl}/v1` : m.baseUrl, model: m.model, api: m.api };
    const endpoint = apiEndpoint(ai.baseUrl, ai.api);
    return { ...ai, apiKey: key, endpoint, apiBase: assistantBase(ai), fetch: assistantFetch(endpoint, host.policyNow, counted) };
  };
  host.askSystem = async (s) => { host.asked.push({ system: s.id }); if (fixture || !FIXTURE.systems[s.id]) return null; systems[s.id] = FIXTURE.systems[s.id]; return FIXTURE.systems[s.id]; };
  host.askUser = async (q) => { host.asked.push(q); return { answer: q.answerTo ? FIXTURE.recipient : q.options?.[0] || FIXTURE.answer }; };
  host.askOpen = async (q) => { host.asked.push({ open: q.request, ...(q.page ? { page: q.page } : {}) }); return true; };
  host.tab = async () => {
    const file = fixture || !lookFor ? null : pageFor(id, host.flowNow, lookFor);
    return file ? { id: 1, url: `${DEMO}${file}`, title: file } : null;
  };
  host.pageText = async (tab) => ({ text: pageText(tab.url.slice(DEMO.length)), url: tab.url, title: tab.title });
  host.makeTemplate = async () => { throw new Refusal('This run has no browser to make templates in: carry on with the other steps'); };
  // Which page the assistant asks to look at: the person opens its system's demo page.
  const watched = { ...bundle, defineTool: (def) => bundle.defineTool(!['look_at_tab', 'ask_to_open'].includes(def.name) ? def : { ...def, execute: (callId, args, ...rest) => { lookFor = args?.page ?? null; return def.execute(callId, args, ...rest); } }) };
  const session = createSession({ bundle: watched, host, flowId: flow.id, systemPrompt: PROMPT });
  const before = coverage(flow, doc).missing;
  const runs = [await session.start()];
  for (let i = 0; i < turns && session.started && runs.at(-1).ok; i++) runs.push(await session.send('Carry on, please.'));
  const after = host.flowNow;
  const refused = host.events.filter((e) => e.type === 'tool' && e.refused).map((e) => `${e.name}: ${e.said}`);
  const saidBlueprint = host.events.filter((e) => e.type === 'message' && /blueprint/i.test(e.text)).length;
  if (fixture) {
    const out = {
      blueprint: id, fixture: true, turns: runs.length, ok: runs.every((r) => r.ok !== false), error: runs.find((r) => r.error)?.error || runs.find((r) => r.why)?.why || null,
      steps: { missingBefore: before, missingAfter: coverage(after, doc).missing, total: flattenSteps(doc).length },
      changes: session.changes.map((c) => c.tool), refused, requestsRefused: host.events.filter((e) => e.type === 'refused').map((e) => e.why), saidBlueprint, requests, tokens: usage,
    };
    session.close();
    return out;
  }
  const report = {
    blueprint: id, turns: runs.length, ok: runs.every((r) => r.ok !== false), error: runs.find((r) => r.error)?.error || runs.find((r) => r.why)?.why || null,
    steps: { missingBefore: before, missingAfter: coverage(after, doc).missing, total: flattenSteps(doc).length },
    values: scoreValues(after),
    changes: session.changes.map((c) => c.tool), refused, requestsRefused: host.events.filter((e) => e.type === 'refused').map((e) => e.why), saidBlueprint,
    requests, previews: host.previews.map((p) => p.purpose), notes: Object.keys(host.notesData), tokens: usage,
  };
  session.close();
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const env = process.env;
  const m = evalModel(env);
  if (m.problem) { console.log(`blueprint-assistant-eval: nothing run. ${m.problem}`); return; }
  const only = opt('--only');
  const turns = Number(opt('--turns') ?? 3);
  console.log(`blueprint-assistant-eval: ${m.provider}, ${m.model} (${m.api})`);
  const all = [...BLUEPRINTS, ...(args.includes('--demo-only') ? [] : fixtureBlueprints())];
  for (const id of all.filter((b) => !only || b === only || b.endsWith(`/${only}.json`))) {
    try {
      const r = await runEval(id, { m, key: env[m.keyName], turns });
      console.log(JSON.stringify(r, (k, v) => (typeof v === 'string' ? v.replaceAll(env[m.keyName], '[key]') : v), 2));
    } catch (e) {
      console.log(`${id}: didn’t run: ${String(e?.message ?? e).replaceAll(env[m.keyName], '[key]')}`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
