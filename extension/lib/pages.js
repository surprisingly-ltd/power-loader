// Full extension pages (the case, the library, the activity log, the readiness check) replace the
// sidebar while open. They remember the tab, window and scroll position the caseworker came from.
// sidebarAction.open() and close() only work inside a user action, so pages call them first and leave
// the rest to the background, which outlives both.
/* global browser */

export const OPEN_PAGE = 'powerloader:open-page';
export const RETURN = 'powerloader:return';
export const PAGES = { case: 'case/case.html', library: 'library/library.html', log: 'log/log.html', ready: 'ready/ready.html' };

// Call from a click handler in the sidebar. from: { tabId, windowId, url, focus } (focus: the sidebar control's data-key).
export function openFullPage(kind, from, params = {}) {
  void browser.runtime.sendMessage({ type: OPEN_PAGE, kind, from, params }).catch(() => {});
  void browser.sidebarAction.close().catch(() => {});
}

// Call from a click handler on a full page: back to the tab the caseworker came from, with the sidebar open.
// From the full page itself, or from the sidebar reopened over it (which names that page's tab).
export async function returnToSidebar({ pageTabId } = {}) {
  const opening = pageTabId == null ? browser.sidebarAction.open().catch(() => {}) : null;
  const { fullPage } = await browser.storage.session.get('fullPage');
  const from = fullPage?.from;
  let exists = false;
  if (from?.tabId != null) exists = await browser.tabs.get(from.tabId).then(() => true, () => false);
  await opening;
  if (!exists) return { ok: false, reason: 'The tab you came from was closed. The sidebar is open in this window.' };
  const self = pageTabId != null ? { id: pageTabId } : await browser.tabs.getCurrent();
  await browser.runtime.sendMessage({ type: RETURN, pageTabId: self?.id });
  return { ok: true };
}

/** Background side: open the page, and handle the way back. */
export function registerPageRoutes({ ask }) {
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (sender.id !== browser.runtime.id || sender.tab?.url?.startsWith('http')) return undefined;
    if (msg?.type === OPEN_PAGE && PAGES[msg.kind]) {
      return (async () => {
        const from = msg.from || {};
        let scroll = null;
        if (from.tabId != null) scroll = await ask(from.tabId, { type: 'powerloader:scroll' }).catch(() => null);
        await browser.storage.session.set({ fullPage: { kind: msg.kind, from: { ...from, scroll } } });
        const qs = new URLSearchParams(msg.params || {}).toString();
        await browser.tabs.create({ url: browser.runtime.getURL(`${PAGES[msg.kind]}${qs ? `?${qs}` : ''}`), windowId: from.windowId });
        return true;
      })();
    }
    if (msg?.type === RETURN) {
      return (async () => {
        const { fullPage } = await browser.storage.session.get('fullPage');
        const from = fullPage?.from;
        if (!from) return false;
        await browser.tabs.update(from.tabId, { active: true });
        if (from.windowId != null) await browser.windows.update(from.windowId, { focused: true }).catch(() => {});
        if (from.scroll) await ask(from.tabId, { type: 'powerloader:scrollTo', ...from.scroll }).catch(() => {});
        // The sidebar focuses this control when it renders, then forgets it.
        await browser.storage.session.set({ returnFocus: from.focus || null });
        await browser.storage.session.remove('fullPage');
        if (msg.pageTabId != null) await browser.tabs.remove(msg.pageTabId).catch(() => {});
        return true;
      })();
    }
    return undefined;
  });
}

// ------------------------------------------------------------------ a graph in a tab of its own

const SHOWN = 'graphsShown'; // session storage: the graphs open in a tab of their own, by id

/**
 * Open a graph larger, in a new tab beside the sidebar (visualise/visualise.html). shown: { title, label, graph,
 * look, legend, describe: { id: words }, details: { id: words }, source }. Kept in session storage, where the
 * sidebar keeps it up to date (putGraph()), so the tab follows it; gone when Firefox closes. The last few are kept.
 */
export async function openGraph(id, shown) {
  await putGraph(id, shown, { opened: Date.now() });
  const win = await browser.windows.getCurrent().catch(() => null);
  await browser.tabs.create({ url: browser.runtime.getURL(`visualise/visualise.html?g=${encodeURIComponent(id)}`), windowId: win?.id });
}

/** Send a graph open in a tab its new state. */
export async function putGraph(id, shown, { opened } = {}) {
  const { [SHOWN]: kept = {} } = await browser.storage.session.get(SHOWN);
  const at = opened || kept[id]?.opened;
  if (!at) return; // dropped meanwhile: no tab follows it any more
  const others = Object.entries(kept).filter(([k]) => k !== id).sort(([, a], [, b]) => a.opened - b.opened).slice(-7);
  await browser.storage.session.set({ [SHOWN]: { ...Object.fromEntries(others), [id]: { ...shown, opened: at } } });
}

/** Every graph open in a tab, by id. */
export async function graphsShown() {
  const { [SHOWN]: kept = {} } = await browser.storage.session.get(SHOWN);
  return kept;
}

/** The graph a Visualise tab shows, or null when it has gone; and its changes, to onChange(shown). */
export async function graphShown(id, onChange = null) {
  if (onChange) browser.storage.onChanged.addListener((changes, area) => { if (area === 'session' && changes[SHOWN]) onChange(changes[SHOWN].newValue?.[id] || null); });
  return (id && (await graphsShown())[id]) || null;
}
