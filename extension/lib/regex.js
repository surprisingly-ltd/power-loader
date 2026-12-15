// The regex engine for named patterns (lib/value-rules.js): re2js, a port of RE2 that matches in linear time, so no
// pattern a flow holds can hang the page. Vendored by tools/vendor.mjs. Where it isn't vendored (a Node tool run
// before `pnpm vendor`), the npm package; where neither is, null, and no pattern matches.
let engine = null;
try {
  ({ RE2JS: engine } = await import('../vendor/re2js/re2js.mjs'));
} catch {
  try { ({ RE2JS: engine } = await import('re2js')); } catch { engine = null; }
}
export const RE2JS = engine;
