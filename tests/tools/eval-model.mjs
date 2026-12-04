// The model the opt-in evals call: whichever provider the developer running them has set up, in their
// environment or an untracked .env.eval at the repository's root, never in the repository
// (docs/plans/blueprints.md, *Tests*, *Evals*). Keys are read from there only, and are never printed, logged or
// written anywhere.
//   EVAL_PROVIDER  anthropic | openai | openrouter | custom (or left out: the one provider whose key is set)
//   EVAL_MODEL     the model; required except for anthropic
//   EVAL_BASE_URL, EVAL_API (anthropic-messages | openai-completions), EVAL_API_KEY   for custom
//   EVAL_OFFLINE   set (to anything but 0): no model at all, and .env.eval isn't read (the tests set it)
import { readFileSync } from 'node:fs';

export const PROVIDERS = {
  anthropic: { api: 'anthropic-messages', baseUrl: 'https://api.anthropic.com', key: 'ANTHROPIC_API_KEY', model: 'claude-sonnet-5-5' },
  openai: { api: 'openai-completions', baseUrl: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY' },
  openrouter: { api: 'openai-completions', baseUrl: 'https://openrouter.ai/api/v1', key: 'OPENROUTER_API_KEY' },
  custom: { key: 'EVAL_API_KEY' },
};
const APIS = ['anthropic-messages', 'openai-completions'];
const HOW = 'Set EVAL_PROVIDER (anthropic, openai, openrouter or custom), its key and EVAL_MODEL, in the environment or in .env.eval at the repository root: see tests/tools/eval-model.mjs.';

/** KEY=value lines, as in a .env file: # comments, optional quotes. */
export function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    const quoted = /^(['"])(.*)\1(\s+#.*)?$/.exec(m[2]);
    out[m[1]] = quoted ? quoted[2] : m[2].replace(/\s+#.*$/, '');
  }
  return out;
}

/** The settings: .env.eval at the repository root, if there is one, under the environment. */
/** Whether EVAL_OFFLINE is set: any value but empty or 0. */
export const offline = (env) => !['', '0', undefined].includes(env.EVAL_OFFLINE?.trim());

export function evalEnv(env = process.env) {
  if (offline(env)) return { ...env };
  let file = {};
  try { file = parseEnvFile(readFileSync(new URL('../../.env.eval', import.meta.url), 'utf8')); } catch { /* none */ }
  return { ...file, ...env };
}

/**
 * Which provider, api, address and model to use, from the settings. Returns { provider, api, baseUrl, model,
 * keyName } or { problem } saying what to set. Never returns the key itself.
 */
export function evalModel(env) {
  if (offline(env)) return { problem: 'EVAL_OFFLINE is set, so no model is called.' };
  const set = (k) => typeof env[k] === 'string' && env[k].trim() !== '';
  let provider = env.EVAL_PROVIDER?.trim();
  if (!provider) {
    const withKey = ['anthropic', 'openai', 'openrouter'].filter((p) => set(PROVIDERS[p].key));
    if (withKey.length !== 1) return { problem: `${withKey.length ? `Keys for ${withKey.join(' and ')} are set, so the provider isn't clear` : 'No eval model is set up (a key for anthropic, openai or openrouter, or EVAL_PROVIDER=custom with EVAL_BASE_URL, EVAL_API and EVAL_API_KEY)'}. ${HOW}` };
    [provider] = withKey;
  }
  const p = PROVIDERS[provider];
  if (!p) return { problem: `EVAL_PROVIDER "${provider}" isn't one of ${Object.keys(PROVIDERS).join(', ')}. ${HOW}` };
  if (!set(p.key)) return { problem: `EVAL_PROVIDER is ${provider}, but ${p.key} isn't set. ${HOW}` };
  // Printable ASCII with no spaces: anything else can't go in a header, and is never shown.
  if (!/^[\x21-\x7e]+$/.test(env[p.key])) return { problem: `${p.key} has characters a key can't have (spaces, line breaks or others); check how it is set.` };
  const model = env.EVAL_MODEL?.trim() || p.model;
  if (!model) return { problem: `EVAL_MODEL is needed for ${provider}. ${HOW}` };
  if (provider !== 'custom') return { provider, api: p.api, baseUrl: p.baseUrl, model, keyName: p.key };
  const api = env.EVAL_API?.trim();
  if (!APIS.includes(api)) return { problem: `EVAL_API must be ${APIS.join(' or ')} for custom. ${HOW}` };
  const baseUrl = env.EVAL_BASE_URL?.trim();
  if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/.test(baseUrl || '')) return { problem: `EVAL_BASE_URL must be the https address of the custom provider (http only for localhost or 127.0.0.1). ${HOW}` };
  return { provider, api, baseUrl: baseUrl.replace(/\/+$/, ''), model, keyName: p.key };
}

/**
 * One request: a system prompt and messages [{ role: 'user' | 'assistant', content: text }]. Returns
 * { text, usage: { input, output } }. The key is taken from `env` here and goes only into the request's header.
 */
export async function complete(m, env, request) {
  if (offline(env)) throw new Error('EVAL_OFFLINE is set, so no model is called.');
  const key = env[m.keyName];
  try {
    return await send(m, key, request);
  } catch (e) {
    // Whatever failed, its message never carries the key.
    throw new Error(String(e?.message ?? e).replaceAll(key, '[key]'));
  }
}

async function send(m, key, { system, messages, maxTokens = 16000 }) {
  let res;
  if (m.api === 'anthropic-messages') {
    res = await fetch(`${m.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' },
      body: JSON.stringify({ model: m.model, max_tokens: maxTokens, system, messages }),
    });
  } else {
    res = await fetch(`${m.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: m.model, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, ...messages] }),
    });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${m.provider} answered ${res.status}: ${String(body?.error?.message || body?.error || '').slice(0, 300)}`);
  if (m.api === 'anthropic-messages') {
    if (body.stop_reason === 'refusal') throw new Error(`${m.model} declined the request`);
    return { text: body.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), usage: { input: body.usage?.input_tokens ?? 0, output: body.usage?.output_tokens ?? 0 } };
  }
  return { text: body.choices?.[0]?.message?.content ?? '', usage: { input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0 } };
}
