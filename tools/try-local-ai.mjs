// The remote AI tools/try-local.sh sets up, from this machine's environment (and .env.eval, as the evals read it):
// the provider whose key is set, in this order: anthropic, openrouter, openai. POWERLOADER_AI_PROVIDER and
// POWERLOADER_AI_MODEL choose another (or EVAL_PROVIDER and EVAL_MODEL, as for the evals; custom takes
// EVAL_BASE_URL, EVAL_API and EVAL_API_KEY: tests/tools/eval-model.mjs). openai and openrouter need a model.
// Writes { api, baseUrl, model, origin, key } to the file named, readable only by this user, for the copy of the
// extension to read once at startup; the script deletes it when it stops. Prints which provider, never the key.
import fs from 'node:fs';
import { PROVIDERS, evalModel } from '../tests/tools/eval-model.mjs';

const [out] = process.argv.slice(2);
const env = { ...process.env };
const set = (k) => typeof env[k] === 'string' && env[k].trim() !== '';
if (set('POWERLOADER_AI_PROVIDER')) env.EVAL_PROVIDER = env.POWERLOADER_AI_PROVIDER;
if (set('POWERLOADER_AI_MODEL')) env.EVAL_MODEL = env.POWERLOADER_AI_MODEL;
if (!set('EVAL_PROVIDER')) {
  const first = ['anthropic', 'openrouter', 'openai'].find((p) => set(PROVIDERS[p].key));
  if (first) env.EVAL_PROVIDER = first;
}
delete env.EVAL_OFFLINE;
const m = evalModel(env);
if (m.problem) {
  console.log(`Remote AI: not set up. ${m.problem.replace(/ Set EVAL_PROVIDER.*$/, '')} (see tools/try-local-ai.mjs)`);
  process.exit(0);
}
// The extension's address for the Messages API ends in /v1 (lib/ai/settings.js assistantBase); the ✦ requests go
// to <address>/chat/completions, which Anthropic answers too.
const baseUrl = m.api === 'anthropic-messages' && !/\/v1$/.test(m.baseUrl) ? `${m.baseUrl}/v1` : m.baseUrl;
const origin = `${new URL(baseUrl).protocol}//${new URL(baseUrl).hostname}/*`;
fs.writeFileSync(out, JSON.stringify({ api: m.api, baseUrl, model: m.model, origin, key: env[m.keyName].trim() }), { mode: 0o600 });
console.log(`Remote AI: ${m.provider}, ${m.model} (key from ${m.keyName})`);
