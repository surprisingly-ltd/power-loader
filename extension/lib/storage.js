// The background is the only writer. Other contexts retry pure mutations when
// another writer has committed since their snapshot was read.
/* global browser */
const COMMIT = 'powerloader:storage-commit';
const WIPE = 'powerloader:storage-wipe';
// case: the one active case. teardown: a Finish or Discard in progress, completed at the next start if interrupted.
// cases, activeCaseId, profiles, profileSettings: data from Power Loader 0.5, kept until the caseworker downloads or deletes it.
// procedures, procedureSystems: procedures imported from files, and the addresses of their systems (lib/procedures.js).
// assistantNotes: the assistant's notes, by path (lib/assistant/notes.js).
// libraryPartial: the library files a sync that stopped had checked, for the next one to carry on from (lib/library-sync.js).
// flowIds and flow:<id>: the flows on this computer, each under a key of its own, in the order flowIds gives, so a
// change to one flow writes only that flow. flows: the single key all flows were kept under before 1.6, moved to
// those keys at the background's start and by the first change to the flows after it (core.js migrateFlows()).
export const KEYS = ['case', 'teardown', 'receipt', 'starred', 'library', 'flows', 'flowIds', 'processLog', 'settings',
  'cases', 'activeCaseId', 'profiles', 'profileSettings', 'procedures', 'procedureSystems', 'assistantNotes', 'bookmarks',
  'visitCounts', 'libraryPartial'];
export const FLOW_KEY = 'flow:';
export const flowKey = (id) => `${FLOW_KEY}${id}`;
const allowed = (k) => KEYS.includes(k) || (k.startsWith(FLOW_KEY) && k.length > FLOW_KEY.length);
let writer = null;

export function registerStorageWriter() {
  if (writer) return;
  let tail = Promise.resolve();
  writer = (message) => {
    const work = tail.then(async () => {
      if (message.type === WIPE) {
        await browser.storage.local.clear();
        // A fresh revision, so a snapshot taken before the wipe can never commit after it.
        await browser.storage.local.set({ storageRevision: Date.now() });
        return true;
      }
      const remove = message.remove || [];
      if (!message.patch || Object.keys(message.patch).some((k) => !allowed(k)) || !Array.isArray(remove) || remove.some((k) => typeof k !== 'string' || !allowed(k) || Object.hasOwn(message.patch, k))) {
        throw new Error('Invalid storage mutation');
      }
      const { storageRevision = 0 } = await browser.storage.local.get('storageRevision');
      if (message.revision !== storageRevision) return false;
      if (!remove.length) {
        await browser.storage.local.set({ ...message.patch, storageRevision: storageRevision + 1 });
        return true;
      }
      // Taken away after what replaces them is written: a stop between the two leaves a key no one reads. The revision
      // moves last, so a snapshot read in between still has the old one, and its commit is replayed.
      await browser.storage.local.set(message.patch);
      await browser.storage.local.remove(remove);
      await browser.storage.local.set({ storageRevision: storageRevision + 1 });
      return true;
    });
    tail = work.catch(() => {}); // A failed commit must not block later ones.
    return work;
  };
  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== COMMIT && message?.type !== WIPE) return undefined;
    // Firefox includes sender.tab for our full-page extension views too. Admit those pages,
    // while keeping content scripts on casework sites outside the storage-writer boundary.
    const extensionPage = typeof sender.url === 'string' && sender.url.startsWith(browser.runtime.getURL(''));
    if (sender.id !== browser.runtime.id || (sender.tab && !extensionPage)) return Promise.reject(new Error('Invalid storage sender'));
    return writer(message);
  });
}

// fn must be synchronous and safe to replay: no network calls or external side effects.
// Return { patch, remove?, result }; omit patch for a read that needs no mutation; remove: keys to take away. keys
// limits what is read; any commit since the snapshot still forces a replay.
export async function mutateStorage(fn, keys = KEYS) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const snapshot = await browser.storage.local.get([...keys, 'storageRevision']);
    const { patch, remove, result } = fn(snapshot);
    if (!patch && !remove?.length) return result;
    const message = { type: COMMIT, revision: snapshot.storageRevision || 0, patch: patch || {}, ...(remove?.length ? { remove } : {}) };
    const committed = await (writer ? writer(message) : browser.runtime.sendMessage(message));
    if (committed === true) return result;
    if (committed !== false) throw new Error('The background storage writer is unavailable');
  }
  throw new Error('Storage is busy; please try again');
}

// "Delete all Power Loader data": queued behind any commit in flight, so nothing half-written survives it.
export async function wipeStorage() {
  const message = { type: WIPE };
  const done = await (writer ? writer(message) : browser.runtime.sendMessage(message));
  if (done !== true) throw new Error('The background storage writer is unavailable');
}
