// The toolbar button toggles the sidebar. The background owns the storage writer, finishes any Finish or
// Discard that a closed browser interrupted, and logs navigation for the active case: the sidebar may be
// closed, so it can't be the only place logging happens.
/* global browser */
import './lib/extract.js';
import './lib/locators.js';
import { mutateStorage, registerStorageWriter } from './lib/storage.js';
import { clearCaseAtStart, clearExpiredCase, clearsAfter, clearsAt, completeTeardown } from './lib/teardown.js';
import { registerPageRoutes } from './lib/pages.js';
import { ask, caseLibrary, currentAccess, migrateFlows, pruneBlockedOrigins, updateCase, upgradeFlows } from './lib/core.js';
import { libraryConfig, libraryOrigin, syncLibrary } from './lib/library-sync.js';
import { endpointPattern } from './lib/ai/settings.js';
import { visitEvent } from './lib/visits.js';
import { applyRetention, logEvent } from './lib/activity.js';
import { countsAtEnd, monthOf } from './lib/counts.js';
import { getPolicy } from './lib/policy.js';
import { pruneBookmarks } from './lib/bookmarks.js';
import { toolOn } from './lib/tools.js';
import { watchFilterScripts } from './lib/filter-scripts.js';

registerStorageWriter();
// Flows kept under the single key of versions before 1.6 move to a key each.
// Then flows kept before every flow was one model are brought up to it (docs/plans/one-model.md).
migrateFlows().then(() => upgradeFlows()).catch((e) => console.warn('Power Loader could not move the flows to their own keys or bring them up to date', e.name));
registerPageRoutes({ ask });
watchFilterScripts();

browser.action.onClicked.addListener(() => {
  browser.sidebarAction.toggle();
});

// Approved systems only, for the window the case was started in. Never logs addresses of other pages,
// and never logs tab.url anywhere else (auto-clip, which once did, is off for the first release).
async function logVisit(tab, reason) {
  if (!tab?.url || !/^https?:/.test(tab.url)) return;
  const { case: c, teardown, library } = await browser.storage.local.get(['case', 'teardown', 'library']);
  if (!c || teardown || (c.windowId != null && tab.windowId !== c.windowId)) return;
  let lib;
  try { lib = caseLibrary(library, c); } catch { return; }
  const access = await currentAccess();
  if (!visitEvent(c, lib, { url: tab.url, reason }, access)) return;
  await updateCase(c.id, (cs, l) => {
    const ev = visitEvent(cs, l, { url: tab.url, reason }, access);
    if (ev) logEvent(cs, 'visit_page', ev);
  }).catch(() => {});
}

browser.tabs.onUpdated.addListener((tabId, change, tab) => {
  // A page load, or a web app moving to another address with no load (pushState: a message opened in a web
  // email's reading pane), which Firefox reports as a new address on a tab that has finished loading.
  if (tab.active && (change.status === 'complete' || (change.url && !change.status && tab.status === 'complete'))) void logVisit(tab, 'load');
});
browser.tabs.onActivated.addListener(({ tabId }) => {
  browser.tabs.get(tabId).then((tab) => logVisit(tab, 'switch'), () => {});
});

// Kept logs past the retention period are deleted. So are visit counts when counting is off (the caseworker's
// choice, the organisation's or the build's), and a procedure's counts kept too long (lib/counts.js KEEP_MONTHS).
async function retain() {
  const policy = await getPolicy();
  const days = policy.values.activityLog.retentionDays;
  await mutateStorage(({ processLog = [], visitCounts = null, settings }) => {
    const kept = applyRetention(processLog, days);
    const counts = countsAtEnd(visitCounts, { policy, settings, month: monthOf() });
    const patch = { ...(kept.length === processLog.length ? {} : { processLog: kept }), ...(counts === visitCounts ? {} : { visitCounts: counts }) };
    return Object.keys(patch).length ? { patch, result: processLog.length - kept.length } : { result: 0 };
  }, ['processLog', 'visitCounts', 'settings']);
}

// Host permissions for sites the rules block entirely are removed: at startup, when the rules change (the
// caseworker's settings, a library sync) and when one is granted from about:addons. The library's and the AI
// gateway's own origins are kept: site rules apply to casework pages, not to Power Loader's infrastructure.
async function prune() {
  const keep = [];
  const cfg = await libraryConfig().catch(() => ({}));
  try { if (cfg.baseUrl) keep.push(libraryOrigin(cfg.baseUrl)); } catch { /* no library address */ }
  const { settings } = await browser.storage.local.get('settings');
  const gateway = (await getPolicy()).values.gateway?.baseUrl;
  for (const url of [settings?.ai?.baseUrl, gateway]) {
    try { if (url) keep.push(endpointPattern(url)); } catch { /* no gateway */ }
  }
  await pruneBlockedOrigins({ keep });
}
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && ('settings' in changes || 'library' in changes)) prune().catch(() => {});
});
browser.permissions.onAdded.addListener(() => { prune().catch(() => {}); });
prune().catch(() => {});

// The library keeps itself up to date: at browser start, on install or update, and on a timer
// (policy library.syncMinutes, default 60, 0 for off). Only with the library host already granted: a timed
// sync never asks Firefox for anything. A failure is recorded and tried again at the next interval.
const SYNC_ALARM = 'library-sync';
async function timedSync() {
  const cfg = await libraryConfig();
  if (!cfg.baseUrl) return;
  if (!(await browser.permissions.contains({ origins: [libraryOrigin(cfg.baseUrl)] }))) return;
  await syncLibrary({ auto: true });
}
async function scheduleSync() {
  const minutes = (await getPolicy()).values.library.syncMinutes;
  // The background wakes often: an alarm already set with this period is left to run.
  const set = await browser.alarms.get(SYNC_ALARM);
  if (!minutes) { if (set) await browser.alarms.clear(SYNC_ALARM); return; }
  if (set?.periodInMinutes !== minutes) browser.alarms.create(SYNC_ALARM, { delayInMinutes: minutes, periodInMinutes: minutes });
}
// Waiting cases' bookmarks past keeping (30 days after their date), or all of them when the organisation switched
// bookmarks off, are deleted whether or not the sidebar opens: whenever the background wakes, and on its alarms.
const pruneWaiting = () => getPolicy().then((policy) => pruneBookmarks(policy)).catch(() => {});
pruneWaiting();
browser.alarms.onAlarm.addListener((alarm) => { if (alarm.name === SYNC_ALARM) { pruneWaiting(); timedSync().catch(() => {}); } });
// Clear on close: a case left open when Firefox closed is deleted first, then the library syncs.
browser.runtime.onStartup.addListener(() => {
  pruneWaiting();
  clearCaseAtStart().catch((e) => console.warn('Power Loader could not delete the case left open', e.name))
    .then(() => clearExpiredCase()).catch(() => {})
    .finally(() => timedSync().catch(() => {}));
});
// A case left without use for longer than workstation.clearCaseAfterHours (as short as half an hour) is deleted:
// on its own alarm, set for the moment it would be due and moved on each time the case is used or the setting
// changes, and whenever the background starts.
const CLEAR_ALARM = 'case-clear';
async function scheduleClear() {
  const [policy, { case: c, teardown, settings }] = await Promise.all([getPolicy(), browser.storage.local.get(['case', 'teardown', 'settings'])]);
  const at = c && !teardown ? clearsAt(c, clearsAfter(policy, settings).hours) : null;
  if (at === null) { await browser.alarms.clear(CLEAR_ALARM); return; }
  if (at <= Date.now()) { await clearExpiredCase(); return; }
  const set = await browser.alarms.get(CLEAR_ALARM);
  if (set?.scheduledTime !== at) browser.alarms.create(CLEAR_ALARM, { when: at });
}
browser.alarms.onAlarm.addListener((alarm) => { if (alarm.name === CLEAR_ALARM) { pruneWaiting(); clearExpiredCase().then(() => scheduleClear()).catch(() => {}); } });
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && ('case' in changes || 'settings' in changes)) scheduleClear().catch(() => {});
});
clearExpiredCase().then(() => scheduleClear()).catch(() => {});
browser.runtime.onInstalled.addListener(() => { timedSync().catch(() => {}); });
scheduleSync().catch(() => {});

// Selecting a region on a build with fixed hosts (tools/build-ext.mjs adds activeTab, menus and the command): Firefox
// grants capture of a tab when it's asked from the page, so the page's right-click menu and Alt+Shift+R start it.
// The sidebar does the selecting; the capture tool and the site rules are checked there, where it is captured.
const REGION = 'select-region';
async function regionMenu() {
  if (!browser.menus) return;
  await browser.menus.remove(REGION).catch(() => {});
  const [policy, { settings }] = await Promise.all([getPolicy(), browser.storage.local.get('settings')]);
  if (!toolOn(policy, settings, 'capture') || !toolOn(policy, settings, 'reader')) return;
  browser.menus.create({ id: REGION, title: 'Select a region with Power Loader', contexts: ['page', 'frame', 'image', 'selection', 'link'] });
}
function startRegion(tab) {
  if (!tab?.id) return;
  void browser.sidebarAction.open().catch(() => {}); // in the user action itself, as Firefox requires
  void browser.storage.session.set({ pendingRegion: { tabId: tab.id, at: Date.now() } });
}
if (browser.menus) {
  browser.menus.onClicked.addListener((info, tab) => { if (info.menuItemId === REGION) startRegion(tab); });
  regionMenu().catch(() => {});
  browser.storage.onChanged.addListener((changes, area) => { if (area === 'local' && 'settings' in changes) regionMenu().catch(() => {}); });
}
browser.commands?.onCommand.addListener((name, tab) => {
  if (name !== REGION) return;
  if (tab) startRegion(tab);
  else browser.tabs.query({ active: true, currentWindow: true }).then(([t]) => startRegion(t), () => {});
});

// Early in a start after Firefox was stopped mid-deletion, its storage can fail with "An unexpected error
// occurred": try again, waiting longer each time (7.5 s in all), so the case is deleted on this start, not the next.
(async () => {
  for (let attempt = 0; ; attempt++) {
    try { return await completeTeardown(); } catch (e) {
      if (attempt === 4) throw e;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
})().catch((e) => console.warn('Power Loader could not finish deleting the last case', e.name));
retain().catch(() => {});
