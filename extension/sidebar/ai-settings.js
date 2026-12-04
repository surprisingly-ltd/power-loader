// Settings → ✦ Enhanced tools: the organisation's AI gateway. Values set by policy are shown locked.
/* global browser */
import { h, announce, describeError } from '../ui/dom.js';
import {
  AI_ACK, AI_ACK_TEXT, AI_APIS, AI_DEFAULTS, aiAcknowledged, apiEndpoint, assistantAllowed, assistantBase, assistantConfig, connectionConfig, endpointPattern, forgetCredential, getCredential,
  saveCredential, toolCallingCheck, validateAI,
} from '../lib/ai/settings.js';
import { saveSettings } from '../lib/core.js';
import { checkToolCalling, complete } from '../lib/ai/client.js';
import { approve, prepare } from '../lib/ai/boundary.js';
import { effectiveSettings } from '../lib/privacy-detect.js';
import { allowedFor } from '../lib/policy.js';
import { allowedNote, refuseOutside } from './org-policy.js';

export function aiSettingsCard({ data, act }) {
  // Turned off by the organisation (policy gateway.enabled false): nothing to set up.
  if (data.policy?.values?.gateway?.enabled === false) {
    return h('div', { class: 'card', 'data-key': 'ai-off-by-org' },
      h('div', { class: 'row between' }, h('h2', {}, '✦ Remote AI'), h('span', { class: 'pill' }, '🔒 Off')),
      h('p', {}, 'Your organisation has turned off the remote AI. Nothing is sent to one. Everything else works on this computer.'));
  }
  const settings = data.settings || {};
  const ai = { ...(settings.ai || {}) };
  const policy = data.policy?.values?.gateway || {};
  const locked = { baseUrl: data.policy?.locked?.has('gateway.baseUrl'), model: data.policy?.locked?.has('gateway.model'), api: data.policy?.locked?.has('gateway.api') && Object.hasOwn(AI_APIS, policy.api ?? '') };
  if (locked.baseUrl) ai.baseUrl = policy.baseUrl;
  if (locked.model) ai.model = policy.model;
  if (locked.api) ai.api = policy.api; // As withPolicy(): an api it doesn't know leaves the caseworker's choice.
  // The blueprint assistant is the only thing that uses the api: with it off by the organisation, there's no choice.
  const assistant = assistantAllowed(data.policy);
  const form = data.aiForm || (data.aiForm = { baseUrl: ai.baseUrl || '', model: ai.model || 'fast', api: ai.api || AI_DEFAULTS.api, key: '', remember: false, consent: aiAcknowledged(settings) });
  const status = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' }, data.aiStatus || '');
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
    } catch (e) { status.textContent = describeError(e); return; }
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
  const synthetic = (text) => approve(prepare({ purpose: 'test', parts: [{ id: 't', kind: 'text', text }], compose: (s) => [{ role: 'user', content: s.t }] },
    { known: [], patterns: [], settings: effectiveSettings(), model: { ready: true, required: false } }));
  const testGateway = async () => {
    status.textContent = 'Testing the gateway…';
    try {
      const config = await connectionConfig();
      await complete(synthetic('Reply with OK.'), config);
      data.aiStatus = `Gateway reachable. Model: ${config.model}`;
      await browser.storage.session.set({ gatewayStatus: { ok: true, status: 200, at: new Date().toISOString() } }).catch(() => {});
      if (assistant) data.aiStatus += `. ${await testToolCalling()}`;
    } catch (e) {
      data.aiStatus = describeError(e);
      await browser.storage.session.set({ gatewayStatus: { ok: false, status: /HTTP (\d+)/.exec(e.message)?.[1] || (/rejected/.test(e.message) ? '401' : /denied/.test(e.message) ? '403' : null), at: new Date().toISOString() } }).catch(() => {});
    }
    act.refresh();
  };
  // What the tool-calling check says, for the status line; a check that can't tell isn't kept.
  const testToolCalling = async () => {
    let config;
    try { config = await assistantConfig(); } catch (e) { return `The blueprint assistant can’t use it: ${describeError(e)}`; }
    let result;
    try { result = await checkToolCalling(synthetic('Call the report tool with the word OK.'), config); } catch (e) { return `Tool calling couldn’t be checked: ${describeError(e)}`; }
    await saveSettings({ toolCalling: { baseUrl: config.baseUrl, model: config.model, api: config.api, ok: result.ok, ...(result.ok ? {} : { why: result.why }), at: new Date().toISOString() } });
    return result.ok ? `Tool calling works (${AI_APIS[config.api]}), so the blueprint assistant is offered.`
      : `No tool calling: ${result.why}. The blueprint assistant isn’t offered with this connection.`;
  };
  const check = assistant ? toolCallingCheck(settings, data.policy) : null;
  const on = aiAcknowledged(settings) && settings.ai?.baseUrl;
  return h('div', { class: 'card' },
    h('div', { class: 'row between' }, h('h2', {}, '✦ Remote AI'), locked.baseUrl ? h('span', { class: 'pill' }, '🔒 Set by your organisation') : on ? h('span', { class: 'pill ok' }, 'On') : h('span', { class: 'pill' }, 'Off')),
    h('p', { class: 'small muted' }, 'An OpenAI-compatible chat completions endpoint, such as your organisation’s AI gateway. It powers the ✦ buttons, including asking for a page’s template while building a flow. Nothing is sent until you press an ✦ button and check the preview, with personal data replaced by placeholders. Standard tools never leave this browser.'),
    field('Endpoint address (including /v1)', 'baseUrl', { type: 'url', disabled: locked.baseUrl, placeholder: 'https://gateway.example.gov.uk/v1' }),
    locked.baseUrl ? null : allowedNote(allowedFor(data.policy, 'gateway.baseUrl'), { 'data-key': 'ai-allowed-url' }),
    field('Model name', 'model', { type: 'text', disabled: locked.model }),
    locked.model ? null : allowedNote(allowedFor(data.policy, 'gateway.model'), { 'data-key': 'ai-allowed-model' }),
    assistant ? h('label', { class: 'field' }, 'How this AI is called',
      h('span', { class: 'hint' }, 'For the blueprint assistant, which needs tool calling. The ✦ buttons always use chat completions. The Anthropic Messages API is at the same /v1 address, at /v1/messages.'),
      h('select', { 'data-key': 'ai-api', disabled: locked.api, onchange: (e) => { form.api = e.target.value; } },
        Object.entries(AI_APIS).map(([value, label]) => h('option', { value, selected: form.api === value }, label)))) : null,
    check ? h('p', { class: 'small', 'data-key': 'ai-tool-calling' }, check.ok ? 'Tool calling works with this connection: the blueprint assistant is offered.' : `No tool calling with this connection (${check.why}): the blueprint assistant isn’t offered. Test the connection again after changing it.`) : null,
    h('label', { class: 'field' }, 'API key', h('span', { class: 'hint' }, 'This extension’s own key, such as a virtual key from IT. Never a personal or provider account key.'),
      h('input', { type: 'password', autocomplete: 'new-password', 'data-key': 'ai-key', value: form.key, oninput: (e) => { form.key = e.target.value; } })),
    h('label', { class: 'check small' }, h('input', { type: 'checkbox', 'data-key': 'ai-remember', checked: form.remember, onchange: (e) => { form.remember = e.target.checked; } }),
      h('span', {}, 'Remember the key in this browser (otherwise it lasts for this session)')),
    h('div', { class: 'notice warn' },
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', 'data-key': 'ai-consent', checked: form.consent, onchange: (e) => { form.consent = e.target.checked; } }),
        h('span', {}, AI_ACK_TEXT))),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary sm', 'data-key': 'ai-save', onclick: save }, on ? 'Save' : 'Turn on the remote AI'),
      h('button', { type: 'button', class: 'sm', 'data-key': 'ai-test', onclick: testGateway }, 'Test the connection'),
      on && !locked.baseUrl ? h('button', { type: 'button', class: 'sm', 'data-key': 'ai-off', onclick: async () => { await saveSettings({ aiConsent: null }); form.consent = false; data.aiStatus = 'Remote AI turned off. Nothing will be sent.'; act.refresh(); } }, 'Turn off') : null,
      h('button', { type: 'button', class: 'sm', 'data-key': 'ai-forget', onclick: async () => { await forgetCredential(); data.aiStatus = 'Key forgotten.'; act.refresh(); } }, 'Forget key')),
    status);
}
