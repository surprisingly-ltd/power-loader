// lib/counts.js in a build with visit counts switched off (tools/build-ext.mjs --no-visit-counts): the same names,
// none of the counting. Nothing is counted, offered or read; counts kept from before are deleted (background.js).
// tests/js/visit-counts-safety.test.js checks it exports what lib/counts.js does.
export const COUNTS_SCHEMA = 'powerloader-counts/1';
export const MIN_COUNT = 5;
export const COUNT_HOWS = Object.freeze([]);
export const COUNT_LIMITS = Object.freeze({ procedures: 0, steps: 0, edges: 0, routes: 0, months: 0 });
export const RESERVED_IDS = Object.freeze(['__proto__', 'constructor', 'prototype']);
export const KEEP_MONTHS = 0;
export const countsAvailable = () => false;
export const countsOn = () => false;
export const monthOf = (iso) => String(iso || new Date().toISOString()).slice(0, 7);
export const pruneCounts = () => null;
export const countIds = () => [];
export const countingOf = () => null;
export const addPath = (counts) => counts;
export const exportCounts = () => null;
export const newCountsId = () => '';
export const withoutSaved = () => null;
export const countsFileErrors = () => ['Visit counts are switched off in this build'];
export function mergeCounts() { throw new Error('Visit counts are switched off in this build'); }
export const countsOnGraph = () => ({ nodes: {}, edges: {} });
export const countsAtEnd = (visitCounts) => (visitCounts ? null : visitCounts);
