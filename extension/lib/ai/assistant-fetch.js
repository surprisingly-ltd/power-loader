// The fetch the blueprint assistant's requests go through (aquarium's `fetch` option; phase 8 passes it in).
// aquarium's providers would otherwise use the global fetch, which follows a redirect to another origin with the
// key and the whole conversation. Every request: no redirects, no cookies, only to the configured endpoint's
// origin, and the address it really goes to (query included, such as the Anthropic SDK's ?beta=true) checked
// against the organisation's allowed patterns.
import { checkAllowed } from '../policy.js';

const urlOf = (input) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

/** A fetch for requests to `endpoint` only, under `policy`. Throws, sending nothing, for any other address. */
export function assistantFetch(endpoint, policy, fetchFn = globalThis.fetch) {
  const origin = new URL(endpoint).origin;
  return async (input, init = {}) => {
    const url = urlOf(input);
    if (new URL(url).origin !== origin) throw new Error('The assistant only sends to the remote AI’s own address');
    checkAllowed(policy, 'gateway.baseUrl', url);
    const safe = { redirect: 'error', credentials: 'omit' };
    return typeof input === 'string' || input instanceof URL ? fetchFn(url, { ...init, ...safe }) : fetchFn(new Request(input, { ...init, ...safe }));
  };
}
