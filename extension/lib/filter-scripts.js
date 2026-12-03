// The real-time privacy filter's in-page script (lib/filter-page.js): registered with Firefox to run before a
// page is built, on the sites Power Loader has been given, while the filter is on. Kept by the background,
// which outlives the sidebar. Tabs already open are given the script when the filter is turned on.
/* global browser */
import { filterSettings } from './page-filter.js';

const ID = 'powerloader-privacy-filter';
const FILES = { js: ['/lib/filter-page.js'], css: ['/lib/filter-page.css'] };

async function grantedMatches() {
  const { origins = [] } = await browser.permissions.getAll();
  if (origins.includes('<all_urls>')) return ['*://*/*'];
  return origins.filter((o) => /^(https?|\*):\/\//.test(o));
}

/** Register, update or remove the script so it matches the setting and the sites granted. Returns the sites. */
export async function syncFilterScripts() {
  const { settings } = await browser.storage.local.get('settings');
  const on = filterSettings(settings).on;
  const matches = on ? await grantedMatches() : [];
  const had = await browser.scripting.getRegisteredContentScripts({ ids: [ID] }).catch(() => []);
  if (!matches.length) {
    if (had.length) await browser.scripting.unregisterContentScripts({ ids: [ID] });
    return [];
  }
  const script = { id: ID, ...FILES, matches, runAt: 'document_start', allFrames: true, persistAcrossSessions: true };
  if (had.length) await browser.scripting.updateContentScripts([script]);
  else {
    // Frames with no address of their own (about:blank, srcdoc) are covered where Firefox offers it.
    await browser.scripting.registerContentScripts([{ ...script, matchOriginAsFallback: true }])
      .catch(() => browser.scripting.registerContentScripts([script]));
  }
  return matches;
}

/** Turned on, or a site was granted: the tabs already open are covered and read too. */
export async function filterOpenTabs() {
  const matches = await syncFilterScripts();
  if (!matches.length) return;
  const tabs = await browser.tabs.query({ url: matches }).catch(() => []);
  await Promise.all(tabs.map(async (tab) => {
    const target = { tabId: tab.id, allFrames: true };
    await browser.scripting.insertCSS({ target, files: FILES.css }).catch(() => {});
    await browser.scripting.executeScript({ target, files: FILES.js }).catch(() => {});
  }));
}

/** Background: keep the registration right as the setting and the granted sites change. */
export function watchFilterScripts() {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const was = filterSettings(changes.settings.oldValue).on;
    const now = filterSettings(changes.settings.newValue).on;
    if (was === now) return;
    // Turned off: each page puts itself back when it sees the setting change.
    (now ? filterOpenTabs() : syncFilterScripts()).catch(() => {});
  });
  browser.permissions.onAdded.addListener(() => { filterOpenTabs().catch(() => {}); });
  browser.permissions.onRemoved.addListener(() => { syncFilterScripts().catch(() => {}); });
  syncFilterScripts().catch(() => {});
}
