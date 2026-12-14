// Settings → ✦ Enhanced tools: the organisation's AI gateway. Values set by policy are shown locked.
/* global browser */
import { h, announce, describeError } from '../ui/dom.js';
import {
  AI_ACK, AI_ACK_TEXT, AI_APIS, AI_DEFAULTS, MODEL_APIS, NO_ORG_MODEL_TEXT, aiAcknowledged, apiEndpoint, assistantAllowed, assistantBase, assistantConfig, connectionConfig, connectionEndpoints, endpointPattern, endpointPatterns,
  forgetCredential, getCredential, keyScope, orgModels, saveCredential, toolCallingCheck, validateAI, withPolicy,
} from '../lib/ai/settings.js';
import { saveSettings } from '../lib/core.js';
import { checkToolCalling, complete } from '../lib/ai/client.js';
import { approve, prepare } from '../lib/ai/boundary.js';
import { effectiveSettings } from '../lib/privacy-detect.js';
import { allowedFor } from '../lib/policy.js';
import { allowedNote, refuseOutside } from './org-policy.js';
import { Button, Info, Paragraph } from '../ui/components.js';

/** The remote AI's status as a Tag, for a folded Settings section. */
export function aiStatusTag({ data }) {
  if (data.policy?.values?.gateway?.enabled === false) return h('span', { class: 'pill' }, '🔒 Off');
  const on = aiAcknowledged(data.settings || {}) && data.settings?.ai?.baseUrl;
  return on ? h('span', { class: 'pill ok' }, data.policy?.locked?.has('gateway.baseUrl') || orgModels(data.policy) ? '🔒 On' : 'On') : h('span', { class: 'pill' }, 'Off');
}

/** The remote AI's form, for Settings and the welcome. */
export function aiSettingsBody({ data, act }) {
  // Turned off by the organisation (policy gateway.enabled false): nothing to set up.
  if (data.policy?.values?.gateway?.enabled === false) {
    return [Paragraph({ 'data-key': 'ai-off-by-org' }, 'Your organisation has turned off the remote AI. Nothing is sent to one. Everything else works on this computer.')];
  }
  const settings = data.settings || {};
  // The organisation's list of models (policy gateway.models): the caseworker picks one by name, and its address,
  // model and api stay out of sight.
  const list = orgModels(data.policy);
  if (list) return orgModelsBody({ data, act, list });
  const ai = { ...(settings.ai || {}) };
  const policy = data.policy?.values?.gateway || {};
  const locked = { baseUrl: data.policy?.locked?.has('gateway.baseUrl'), model: data.policy?.locked?.has('gateway.model'), api: data.policy?.locked?.has('gateway.api') && Object.hasOwn(AI_APIS, policy.api ?? '') };
  if (locked.baseUrl) ai.baseUrl = policy.baseUrl;
  if (locked.model) ai.model = policy.model;
  if (locked.api) ai.api = policy.api; // As withPolicy(): an api it doesn't know leaves the caseworker's choice.
  // The assistant is the only thing that uses the api: with it off by the organisation, there's no choice.
  const assistant = assistantAllowed(data.policy);
  const form = data.aiForm || (data.aiForm = { baseUrl: ai.baseUrl || '', model: ai.model || 'fast', api: ai.api || AI_DEFAULTS.api, key: '', remember: false, consent: aiAcknowledged(settings) });
  const status = Paragraph({ role: 'status', 'aria-live': 'polite', 'data-key': 'ai-status' }, data.aiStatus || '');
  const say = (text) => { data.aiStatus = text; act.render?.(); };
  const field = (label, key, attrs = {}) => h('label', { class: 'field' }, label, h('input', { ...attrs, 'data-key': `ai-${key}`, value: form[key], oninput: (e) => { form[key] = e.target.value; } }));
  const save = () => {
    let next;
    try {
      if (!form.consent) throw new Error('Tick the box to confirm you understand what is sent to the remote AI, and that you have checked it is allowed');
      next = validateAI({ ...ai, baseUrl: form.baseUrl, model: form.model, api: form.api, auth: 'bearer' });
      if (assistant) {
        assistantBase(next);
        refuseOutside(data.policy, 'gateway.baseUrl', apiEndpoint(next.baseUrl, next.api));
      }
      refuseOutside(data.policy, 'gateway.baseUrl', apiEndpoint(next.baseUrl, 'openai-completions'));
      refuseOutside(data.policy, 'gateway.model', next.model);
    } catch (e) { say(describeError(e)); return; }
    // The permission request must happen during the click itself.
    const permission = browser.permissions.request({ origins: [endpointPattern(next.baseUrl)] });
    void (async () => {
      try {
        if (!await permission) throw new Error('Gateway permission was not granted');
        const existing = await getCredential(next.baseUrl);
        if (!form.key.trim() && !existing) throw new Error('Enter this extension’s gateway key');
        if (next.baseUrl !== ai.baseUrl) await forgetCredential();
        await saveCredential(next.baseUrl, form.key.trim() || existing.key, form.remember);
        await saveSettings({ ai: next, aiConsent: AI_ACK, aiConsentAt: new Date().toISOString() });
        form.key = '';
        data.aiStatus = 'Saved. ✦ actions use this remote AI, always after the preview.';
        announce('Gateway settings saved');
      } catch (e) { data.aiStatus = describeError(e); }
      act.refresh();
    })();
  };
  // One request with synthetic text, through the same boundary as every other request. With the assistant on,
  // a second one checks tool calling through the api the assistant uses, and its answer is kept with the connection.
  const testGateway = async () => {
    say('Testing the gateway…');
    try {
      const config = await connectionConfig();
      await complete(synthetic('Reply with OK.'), config);
      data.aiStatus = `Gateway reachable. Model: ${config.model}`;
      await browser.storage.session.set({ gatewayStatus: { ok: true, status: 200, at: new Date().toISOString() } }).catch(() => {});
      if (assistant) data.aiStatus += `. ${await toolCallingStatus()}`;
    } catch (e) {
      data.aiStatus = describeError(e);
      await browser.storage.session.set({ gatewayStatus: { ok: false, status: /HTTP (\d+)/.exec(e.message)?.[1] || (/rejected/.test(e.message) ? '401' : /denied/.test(e.message) ? '403' : null), at: new Date().toISOString() } }).catch(() => {});
    }
    act.refresh();
  };
  const check = assistant ? toolCallingCheck(settings, data.policy) : null;
  const on = aiAcknowledged(settings) && settings.ai?.baseUrl;
  return [
    h('div', { class: 'with-info' },
      Paragraph({}, 'Powers the ✦ buttons and the assistant. Nothing is sent until you check the preview.'),
      Info({ label: 'About the remote AI' }, 'An OpenAI-compatible chat completions endpoint, such as your organisation’s AI gateway. Personal details are replaced by placeholders before anything is sent. Everything without a ✦ stays in this browser.')),
    locked.baseUrl ? Paragraph({ muted: true }, '🔒 Set by your organisation.') : null,
    field('Endpoint address (including /v1)', 'baseUrl', { type: 'url', disabled: locked.baseUrl, placeholder: 'https://gateway.example.gov.uk/v1' }),
    locked.baseUrl ? null : allowedNote(allowedFor(data.policy, 'gateway.baseUrl'), { 'data-key': 'ai-allowed-url' }),
    field('Model name', 'model', { type: 'text', disabled: locked.model }),
    locked.model ? null : allowedNote(allowedFor(data.policy, 'gateway.model'), { 'data-key': 'ai-allowed-model' }),
    assistant ? h('div', { class: 'stack', style: 'gap:4px' },
      h('div', { class: 'with-info' }, h('label', { for: 'ai-api', style: 'font-weight:700' }, 'How the assistant calls it'),
        Info({ label: 'About how the assistant calls it' }, 'The assistant needs tool calling. The ✦ buttons always use chat completions. The Anthropic Messages API is at the same /v1 address, at /v1/messages.')),
      h('select', { id: 'ai-api', 'data-key': 'ai-api', disabled: locked.api, onchange: (e) => { form.api = e.target.value; } },
        Object.entries(AI_APIS).map(([value, label]) => h('option', { value, selected: form.api === value }, label)))) : null,
    check ? Paragraph({ 'data-key': 'ai-tool-calling', muted: check.ok }, check.ok ? 'Tool calling works: the assistant is offered.' : `No tool calling (${check.why}), so the assistant isn’t offered. Test again after a change.`) : null,
    h('label', { class: 'field' }, 'API key', h('span', { class: 'hint' }, 'The key IT gave you for Power Loader, never your own account’s.'),
      h('input', { type: 'password', autocomplete: 'new-password', 'data-key': 'ai-key', value: form.key, oninput: (e) => { form.key = e.target.value; } })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-key': 'ai-remember', checked: form.remember, onchange: (e) => { form.remember = e.target.checked; } }),
      h('span', {}, 'Remember the key after Firefox closes')),
    h('div', { class: 'notice warn' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-key': 'ai-consent', checked: form.consent, onchange: (e) => { form.consent = e.target.checked; } }),
        h('span', {}, AI_ACK_TEXT))),
    h('div', { class: 'row' },
      Button({ variant: 'primary', size: 's', 'data-key': 'ai-save', onclick: save }, on ? 'Save' : 'Turn on the remote AI'),
      Button({ icon: 'check', size: 's', 'data-key': 'ai-test', onclick: testGateway }, 'Test connection'),
      on && !locked.baseUrl ? Button({ size: 's', 'data-key': 'ai-off', onclick: async () => { await saveSettings({ aiConsent: null }); form.consent = false; data.aiStatus = 'Remote AI turned off. Nothing will be sent.'; act.refresh(); } }, 'Turn off') : null,
      Button({ size: 's', 'data-key': 'ai-forget', onclick: async () => { await forgetCredential(); data.aiStatus = 'Key forgotten.'; act.refresh(); } }, 'Forget key')),
    status,
  ];
}

// One request with synthetic text, through the same boundary as every other request.
const synthetic = (text) => approve(prepare({ purpose: 'test', parts: [{ id: 't', kind: 'text', text }], compose: (s) => [{ role: 'user', content: s.t }] },
  { known: [], patterns: [], settings: effectiveSettings(), model: { ready: true, required: false } }));

/**
 * The form when the organisation lists its models: which model, the key, and the acknowledgement. Each model's
 * address and api come from the list; one key serves every model on the same gateway (keyScope).
 */
function orgModelsBody({ data, act, list }) {
  const settings = data.settings || {};
  if (!list.length) return [Paragraph({ 'data-key': 'ai-no-models' }, NO_ORG_MODEL_TEXT)];
  const assistant = assistantAllowed(data.policy);
  const current = list.find((m) => m.name === settings.ai?.choice) || list[0];
  const form = data.aiForm || (data.aiForm = { choice: current.name, key: '', remember: false, consent: aiAcknowledged(settings) });
  const status = Paragraph({ role: 'status', 'aria-live': 'polite', 'data-key': 'ai-status' }, data.aiStatus || '');
  const say = (text) => { data.aiStatus = text; act.render?.(); };
  const on = aiAcknowledged(settings) && settings.ai?.baseUrl;
  const save = () => {
    let next;
    try {
      if (!form.consent) throw new Error('Tick the box to confirm you understand what is sent to the remote AI, and that you have checked it is allowed');
      next = validateAI({ ...withPolicy({ ...settings.ai, choice: form.choice }, data.policy), auth: 'bearer' });
      for (const address of connectionEndpoints(next)) refuseOutside(data.policy, 'gateway.baseUrl', address);
      refuseOutside(data.policy, 'gateway.model', next.model);
    } catch (e) { say(describeError(e)); return; }
    // The permission request must happen during the click itself: every listed model's, so changing model asks nothing.
    const permission = browser.permissions.request({ origins: endpointPatterns(next, data.policy) });
    void (async () => {
      try {
        if (!await permission) throw new Error('Gateway permission was not granted');
        const scope = keyScope(next);
        const existing = await getCredential(scope);
        if (!form.key.trim() && !existing) throw new Error('Enter your API key');
        await saveCredential(scope, form.key.trim() || existing.key, form.key.trim() ? form.remember : existing.remembered);
        await saveSettings({ ai: next, aiConsent: AI_ACK, aiConsentAt: new Date().toISOString() });
        form.key = '';
        data.aiStatus = `Saved. ✦ actions use ${next.choice}, always after the preview.`;
        announce('Remote AI settings saved');
      } catch (e) { data.aiStatus = describeError(e); }
      act.refresh();
    })();
  };
  const testGateway = async () => {
    say('Testing the connection…');
    try {
      const config = await connectionConfig();
      await complete(synthetic('Reply with OK.'), config);
      data.aiStatus = `${config.choice} is reachable.`;
      await browser.storage.session.set({ gatewayStatus: { ok: true, status: 200, at: new Date().toISOString() } }).catch(() => {});
      if (assistant) data.aiStatus += ` ${await toolCallingStatus()}`;
    } catch (e) {
      data.aiStatus = describeError(e);
      await browser.storage.session.set({ gatewayStatus: { ok: false, status: /HTTP (\d+)/.exec(e.message)?.[1] || (/rejected/.test(e.message) ? '401' : /denied/.test(e.message) ? '403' : null), at: new Date().toISOString() } }).catch(() => {});
    }
    act.refresh();
  };
  const check = assistant ? toolCallingCheck(settings, data.policy) : null;
  return [
    h('div', { class: 'with-info' },
      Paragraph({}, 'Powers the ✦ buttons and the assistant. Nothing is sent until you check the preview.'),
      Info({ label: 'About the remote AI' }, 'Your organisation’s AI gateway, with the models it offers. Personal details are replaced by placeholders before anything is sent. Everything without a ✦ stays in this browser.')),
    list.length > 1
      ? h('label', { class: 'field' }, 'Model', h('select', { 'data-key': 'ai-choice', onchange: (e) => { form.choice = e.target.value; } },
        list.map((m) => h('option', { value: m.name, selected: form.choice === m.name }, m.name))))
      : Paragraph({ 'data-key': 'ai-choice-one' }, 'Model: ', h('b', {}, list[0].name)),
    check ? Paragraph({ 'data-key': 'ai-tool-calling', muted: check.ok }, check.ok ? 'Tool calling works: the assistant is offered.' : `No tool calling (${check.why}), so the assistant isn’t offered. Test again after a change.`) : null,
    h('label', { class: 'field' }, 'API key', h('span', { class: 'hint' }, 'Your own key for your organisation’s AI gateway.'),
      h('input', { type: 'password', autocomplete: 'new-password', 'data-key': 'ai-key', value: form.key, oninput: (e) => { form.key = e.target.value; } })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-key': 'ai-remember', checked: form.remember, onchange: (e) => { form.remember = e.target.checked; } }),
      h('span', {}, 'Remember the key after Firefox closes')),
    h('div', { class: 'notice warn' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-key': 'ai-consent', checked: form.consent, onchange: (e) => { form.consent = e.target.checked; } }),
        h('span', {}, AI_ACK_TEXT))),
    h('div', { class: 'row' },
      Button({ variant: 'primary', size: 's', 'data-key': 'ai-save', onclick: save }, on ? 'Save' : 'Turn on the remote AI'),
      Button({ icon: 'check', size: 's', 'data-key': 'ai-test', onclick: testGateway }, 'Test connection'),
      on ? Button({ size: 's', 'data-key': 'ai-off', onclick: async () => { await saveSettings({ aiConsent: null }); form.consent = false; data.aiStatus = 'Remote AI turned off. Nothing will be sent.'; act.refresh(); } }, 'Turn off') : null,
      Button({ size: 's', 'data-key': 'ai-forget', onclick: async () => { await forgetCredential(); data.aiStatus = 'Key forgotten.'; act.refresh(); } }, 'Forget key')),
    status,
  ];
}

// What the tool-calling check says, for the status line; a check that can't tell isn't kept.
async function toolCallingStatus() {
  let config;
  try { config = await assistantConfig(); } catch (e) { return `The assistant can’t use it: ${describeError(e)}`; }
  let result;
  try { result = await checkToolCalling(synthetic('Call the report tool with the word OK.'), config); } catch (e) { return `Tool calling couldn’t be checked: ${describeError(e)}`; }
  await saveSettings({ toolCalling: { baseUrl: config.baseUrl, model: config.model, api: config.api, ok: result.ok, ...(result.ok ? {} : { why: result.why }), at: new Date().toISOString() } });
  return result.ok ? (config.choice ? 'Tool calling works, so the assistant is offered.' : `Tool calling works (${MODEL_APIS[config.api]}), so the assistant is offered.`)
    : `No tool calling: ${result.why}. The assistant isn’t offered with this connection.`;
}

/** The form on its own card, with its heading and status. */
export function aiSettingsCard(context) {
  return h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, '✦ Remote AI'), aiStatusTag(context)), aiSettingsBody(context));
}
