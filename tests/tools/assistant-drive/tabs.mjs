// The drive's case run (tests/tools/assistant-drive.mjs), on a page with tabs: Power Loader clips a page as it is,
// with one tab open, and never opens one, so a flow keeps a page of its own for each tab (the assistant splits them).
// The caseworker opens each tab and clips it there.

const glob = (g) => new RegExp(`^${g.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The tabs to open, in turn, to clip each page of the flow at this address (full: its whole address): one for each
 * page to clip whose template matches it, in the flow's order, the first of `tabs` its template's selectors name
 * (quoted, as in getByRole('tabpanel', { name: 'Identity' })), or null when they name none (clipped as it is).
 */
export function tabsFor(flow, full, tabs) {
  const order = new Map((flow.journey || []).map((id, i) => [id, i]));
  const pages = (flow.pages || []).filter((p) => p.role === 'input' && p.draft?.profile && [p.draft.profile.match].flat().filter(Boolean).some((g) => glob(g).test(full)))
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  return pages.map((p) => {
    const words = JSON.stringify(p.draft.profile.fields || {});
    return tabs.find((t) => new RegExp(`\\\\?['"]${escape(t)}\\\\?['"]`).test(words)) || null;
  });
}
