// A scripted person and computer for the assistant's tests (lib/assistant/session.js's host): a
// flow in memory, notes in memory, previews decided by the test (accepted, refused, or with extra text redacted),
// a tab with page text, and answers to the assistant's questions. With the real aquarium bundle and the fake
// gateway (tests/tools/fake-gateway.mjs), a whole conversation runs in Node.
import { readFileSync } from 'node:fs';
import { approve, prepare } from '../../../extension/lib/ai/boundary.js';
import { effectiveSettings } from '../../../extension/lib/privacy-detect.js';
import { assistantFetch } from '../../../extension/lib/ai/assistant-fetch.js';
import { apiEndpoint, assistantBase } from '../../../extension/lib/ai/settings.js';
import { bedrockFetch } from '../../../extension/lib/ai/bedrock.js';
import { draftFromProcedure } from '../../../extension/lib/procedures.js';
import { noteProblem } from '../../../extension/lib/assistant/notes.js';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
export const RSR = JSON.parse(read('demo/library/procedures/northshire-handbook/rent-support-review.json'));
export const COC = JSON.parse(read('demo/library/procedures/northshire-handbook/change-of-circumstances.json'));
export const PROMPT = read('extension/prompts/assistant.md');
export const bundle = await import('../../../extension/vendor/aquarium.js');

/**
 * The answers of a route through Rent support review from its first page to its last, by the tenancy page (p-s15),
 * the income record (p-s20, p-s27), a change of income (p-s31), the form (p-s36) and the income team's email (p-s41):
 * every flow is grounded a stretch of a route at a time, so a conversation that works on those pages starts on a
 * route with these answers, as a case of the person's that takes them would.
 */
export const RSR_ROUTE = { answers: [
  { field: 'doesTheInboxHaveAReferralThatIsUrgentAnd', value: 'No' },
  { field: 'isThereALandlordReferenceOnTheCase', value: 'Yes' },
  { field: 'doesTheAddressDifferFromTheCase', value: 'No' },
  { field: 'doesTheIncomeRecordMatchTheCase', value: 'Otherwise' },
  { field: 'whatDoesATellUsAboutAChangeFormSay', value: 'My income' },
  { field: 'doesTheClientHaveArrearsOrAChangeThatWil', value: 'Yes' },
] };

/** A flow drafted from a procedure, with Case Manager known. */
export const draftOf = (doc = RSR, systems = { cm: 'http://localhost:8787/demo/cm/' }) => draftFromProcedure(doc, { systems, at: '2026-12-04T00:00:00.000Z' }).flow;

/**
 * The host. options: flow; api; gateway (a fetch, the fake); policy; decide(request) → 'accept' | 'refuse' |
 * { redact: ['text' or { text, category, notIn }, …] } for each preview; tab { url, title, text }; answers: a list of answers to ask_user and
 * open_page in turn (for open_page: true, or { address } on a system's first page, or null to skip); template(pageId) → { found, test }; toolCalling: the kept check, or null. A test may set
 * host.modelReadyNow, host.keepNotes (the person's answer when a note is shown to them) and host.caseOpenNow.
 */
export function makeHost({ flow = draftOf(), api = 'openai-completions', gateway, policy = { values: {}, locked: new Set() }, decide = () => 'accept', tab = null, answers = [], template = null, toolCalling = { ok: true }, notes = {}, library = null, systems = { cm: 'http://localhost:8787/demo/cm/' }, limits = {} } = {}) {
  let current = structuredClone(flow);
  // A model behind a Bedrock InvokeModel API is at the gateway's /bedrock, as lib/ai/settings.js assistantConfig() calls it.
  const baseUrl = api === 'bedrock-invoke' ? 'https://ai.example.test/bedrock' : 'https://ai.example.test/v1';
  const host = {
    previews: [], events: [], asked: [], saved: [], notesData: { ...notes }, policyNow: policy, toolCallingNow: toolCalling, templatesMade: [],
    // The on-device model: ready unless a test says not; without it, each note is shown to the person (confirmed).
    modelReadyNow: true, keepNotes: true, confirmed: [], caseOpenNow: false,
    modelReady: async () => host.modelReadyNow,
    async confirmNote(path, text, { replaces = false, orders = null } = {}) { host.confirmed.push({ path, text, replaces, ...(orders ? { orders } : {}) }); return host.keepNotes; },
    async confirmWords(what, words) { host.confirmed.push({ what, words }); return host.keepNotes; },
    caseOpen: async () => host.caseOpenNow,
    get flowNow() { return current; },
    async config() {
      if (host.policyNow.values?.gateway?.assistant === false) throw new Error('Your organisation has turned off the assistant');
      const ai = { baseUrl, model: 'test-model', api, auth: 'bearer', requestTimeoutMs: 5000, ...(limits.context ? { assistantContextTokens: limits.context } : {}), ...(limits.page ? { assistantPageTokens: limits.page } : {}) };
      const endpoint = apiEndpoint(baseUrl, api, ai.model);
      const send = assistantFetch(endpoint, host.policyNow, gateway);
      const bedrock = api === 'bedrock-invoke';
      return { ...ai, apiKey: 'gateway-key', endpoint, apiBase: assistantBase(ai), send, agentApi: bedrock ? 'anthropic-messages' : api, fetch: bedrock ? bedrockFetch({ ...ai, apiKey: 'gateway-key' }, send) : send };
    },
    async policy() { return host.policyNow; },
    async toolCalling() { return host.toolCallingNow; },
    async saveToolCalling(result) { host.toolCallingNow = result; host.saved.push(result); },
    async flow() { return structuredClone(current); },
    async updateFlow(fn) { const copy = structuredClone(current); const out = fn(copy); current = copy; return out; },
    library: () => library,
    systems: () => systems,
    notes: {
      all: async () => ({ ...host.notesData }),
      put: async (p, t) => { host.notesData[p] = t; },
      remove: async (p) => { delete host.notesData[p]; },
    },
    scan: async () => [],
    async preview(request, { browser = false } = {}) {
      const d = decide(request);
      host.previews.push({ purpose: request.purpose, browser, parts: request.parts.map((p) => ({ id: p.id, text: p.text })), decision: d });
      if (d === 'refuse') return null;
      const state = prepare(request, { known: [], patterns: undefined, settings: effectiveSettings(), model: { ready: true, required: false } });
      if (d?.redact) state.extra.push(...d.redact.map((x) => (typeof x === 'string' ? { text: x, category: 'person_name' } : { category: 'reference', ...x })));
      return approve(state);
    },
    async tab() { return tab; },
    async pageText() { return { text: tab.text, title: tab.title, url: tab.url }; },
    readAllowed: (url) => !host.blocked?.includes(new URL(url).host),
    // An answer is the person's words, or { chosen: [options], answer } as the card gives them.
    async askUser(q) { host.asked.push(q); const a = answers.shift(); return a == null ? null : typeof a === 'object' ? a : { answer: a }; },
    // The person opens the page asked for (true; { address } when the card asked where its system is) or skips it
    // (null), from the answers in turn.
    async askOpen(q) { host.asked.push({ open: q.request, page: q.page, ...(q.system ? { system: q.system.id } : {}) }); return answers.shift() ?? null; },
    async makeTemplate(pageId) { host.templatesMade.push(pageId); if (!template) throw new Error('no template here'); return template(pageId); },
    onEvent: (e) => host.events.push(e),
  };
  return host;
}

/** The notes check with no on-device model, for tests of what the notes backend refuses. */
export const noteCheck = (path, text) => noteProblem(path, text);

/** A model's call. */
export const call = (name, args) => ({ name, args });
/** A write of a field's file: its front matter's keys (bound, rules), the rest left out. */
export const fieldWrite = (key, front) => call('write_file', { file_path: `/flow/fields/${key}.md`, content: `---\n${Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n` });
/** A write of a page's file: its front matter's keys (name, when, steps), the rest left out. */
export const pageWrite = (id, front) => call('write_file', { file_path: `/flow/pages/${id}.md`, content: `---\n${Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n` });
/** Binding a value to a label on a page, as the assistant writes it. */
export const bindWrite = (key, page, label) => fieldWrite(key, { bound: { page, label } });
