// sidebar/counts-ui.js in a build with visit counts switched off (tools/build-ext.mjs --no-visit-counts): the same
// names, nothing shown. tests/js/visit-counts-safety.test.js checks it exports what sidebar/counts-ui.js does.
export const COUNTS_ABOUT = Object.freeze([]);
export function exportCountsDialog() {}
export const countsSettings = () => null;
