// The regex engine for named patterns (lib/value-rules.js): re2js, a port of RE2 that matches in linear time, so no
// pattern a flow holds can hang the page. Vendored by tools/vendor.mjs; where it isn't vendored (a Node tool run
// before `pnpm vendor`), the npm package; where neither is, null, and no pattern matches.
// Loaded without a top-level await: that would hold up every module importing this one, the background's included,
// whose listeners must be added in its first turn or Firefox's start-up events are missed. Until it has loaded
// (a moment), RE2JS is null; regexReady settles when it has.
export let RE2JS = null;
export const regexReady = import('../vendor/re2js/re2js.mjs')
  .catch(() => import('re2js'))
  .then((m) => { RE2JS = m.RE2JS || null; return RE2JS; }, () => null);
