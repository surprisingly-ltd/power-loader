// Each flow under a storage key of its own (flow:<id>, in flowIds' order: lib/storage.js, lib/core.js), and the
// move from the single key `flows` that versions before 1.6 kept them all under.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrateFlows, readFlow, readFlows, updateFlow, updateFlows } from '../../extension/lib/core.js';

let state;
let writes; // the keys each storage.local.set wrote, and each remove took away
let listener;
let beforeCommit = null; // run once, just before the next commit: another writer's change
globalThis.browser = {
  storage: {
    local: {
      get: async (keys) => structuredClone(Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((key) => key in state).map((key) => [key, state[key]]))),
      set: async (patch) => { writes.push(Object.keys(patch).filter((k) => k !== 'storageRevision')); Object.assign(state, structuredClone(patch)); },
      remove: async (keys) => { writes.push([...[keys].flat()].map((k) => `-${k}`)); for (const k of [keys].flat()) delete state[k]; },
      clear: async () => { state = {}; },
    },
  },
  runtime: {
    id: 'test-extension', getURL: (path) => path,
    onMessage: { addListener: (fn) => { listener = fn; } },
    sendMessage: async (message) => {
      if (beforeCommit) { const fn = beforeCommit; beforeCommit = null; await fn(); }
      return listener(structuredClone(message), { id: 'test-extension' });
    },
  },
};
const source = readFileSync(new URL('../../extension/lib/storage.js', import.meta.url), 'utf8');
const background = await import(`data:text/javascript,${encodeURIComponent(source)}#background`);
background.registerStorageWriter();

let duringRemove = null; // run once, as a commit takes keys away: another context reading then
const realRemove = globalThis.browser.storage.local.remove;
globalThis.browser.storage.local.remove = async (keys) => { if (duringRemove) { const fn = duringRemove; duringRemove = null; await fn(); } return realRemove(keys); };

const flow = (id, name = id) => ({ schema: 'powerloader-flow/1', id, name, guidance: '', fields: {}, pages: [], journey: [], timelines: [] });
beforeEach(() => { state = { storageRevision: 3 }; writes = []; beforeCommit = null; duringRemove = null; });

test('the flows kept under one key move to a key each, in order, and the old key goes; done once', async () => {
  state.flows = [flow('f-a'), flow('f-b'), flow('f-c')];
  const before = await readFlows();
  assert.deepEqual(before.map((f) => f.id), ['f-a', 'f-b', 'f-c'], 'read from the old key until moved');
  assert.equal(await migrateFlows(), true);
  assert.deepEqual(state.flowIds, ['f-a', 'f-b', 'f-c']);
  assert.deepEqual(state['flow:f-b'], flow('f-b'));
  assert.equal('flows' in state, false);
  assert.deepEqual(writes, [['flow:f-a', 'flow:f-b', 'flow:f-c', 'flowIds'], ['-flows'], []], 'the new keys first, then the old one taken away, then the revision');
  assert.deepEqual(await readFlows(), before, 'every flow kept, as it was');
  assert.equal(await migrateFlows(), false, 'nothing to move the second time');
  assert.equal(writes.length, 3);
  // No flows at all: nothing written.
  state = { storageRevision: 1 };
  assert.equal(await migrateFlows(), false);
  assert.deepEqual(await readFlows(), []);
});

test('a change to one flow reads and writes only that flow', async () => {
  state.flows = [flow('f-a'), flow('f-b')];
  await updateFlow('f-b', (f) => { f.name = 'Changed'; });
  assert.equal('flows' in state, false, 'moved first');
  writes = [];
  await updateFlow('f-a', (f) => { f.name = 'Also changed'; });
  assert.deepEqual(writes, [['flow:f-a']], 'only its key');
  assert.deepEqual((await readFlows()).map((f) => f.name), ['Also changed', 'Changed']);
  assert.equal((await readFlow('f-a')).name, 'Also changed');
  assert.ok(state['flow:f-a'].updated, 'stamped');
  await assert.rejects(updateFlow('f-nope', () => {}), /no longer on this computer/);
});

test('adding, removing and reordering flows writes the new and changed ones and the order, and takes away the gone', async () => {
  await updateFlows((list) => { list.push(flow('f-a'), flow('f-b')); });
  assert.deepEqual(state.flowIds, ['f-a', 'f-b']);
  writes = [];
  await updateFlows((list) => { list.push(flow('f-c')); });
  assert.deepEqual(writes, [['flow:f-c', 'flowIds']], 'the flows already there aren’t written again');
  writes = [];
  await updateFlows((list) => { list.splice(list.findIndex((f) => f.id === 'f-a'), 1); });
  assert.deepEqual(writes, [['flowIds'], ['-flow:f-a'], []]);
  assert.equal('flow:f-a' in state, false);
  assert.deepEqual((await readFlows()).map((f) => f.id), ['f-b', 'f-c']);
  assert.equal(await readFlow('f-a'), null);
});

test('a flow added by another writer between reading the order and the commit is kept', async () => {
  await updateFlows((list) => { list.push(flow('f-a')); });
  beforeCommit = () => updateFlows((list) => { list.push(flow('f-other')); });
  await updateFlows((list) => { list.push(flow('f-b')); });
  assert.deepEqual((await readFlows()).map((f) => f.id), ['f-a', 'f-other', 'f-b']);
});

test('flows an older version wrote under the old key after the move are read too, and moved by the next change', async () => {
  await updateFlows((list) => { list.push(flow('f-a')); });
  // Power Loader 1.5.1 sees no flows and keeps a new one under the old key.
  state.flows = [flow('f-old')];
  assert.deepEqual((await readFlows()).map((f) => f.id), ['f-a', 'f-old']);
  await updateFlow('f-a', (f) => { f.name = 'x'; });
  assert.deepEqual(state.flowIds, ['f-a', 'f-old']);
  assert.equal('flows' in state, false);
  assert.equal(state['flow:f-a'].name, 'x');
});

test('the writer takes only Power Loader’s keys, and takes away only them', async () => {
  const send = (msg) => listener({ type: 'powerloader:storage-commit', revision: state.storageRevision, ...msg }, { id: 'test-extension' });
  await assert.rejects(send({ patch: { elsewhere: 1 } }), /Invalid storage mutation/);
  await assert.rejects(send({ patch: { 'flow:': 1 } }), /Invalid storage mutation/, 'a flow key needs an id');
  await assert.rejects(send({ patch: {}, remove: ['storageRevision'] }), /Invalid storage mutation/);
  await assert.rejects(send({ patch: { 'flow:f-a': flow('f-a') }, remove: ['flow:f-a'] }), /Invalid storage mutation/, 'never written and taken away at once');
  assert.equal(await send({ patch: { 'flow:f-a': flow('f-a') }, remove: ['flows'] }), true);
});

test('a flow taken away in the change that moves the old key stays gone, though another change read in between', async () => {
  state.flows = [flow('f-a'), flow('f-b')];
  let other;
  duringRemove = () => { other = updateFlows((list) => { list.push(flow('f-c')); }); return new Promise((r) => setTimeout(r, 20)); };
  await updateFlows((list) => { list.splice(list.findIndex((f) => f.id === 'f-a'), 1); });
  await other;
  assert.deepEqual(state.flowIds, ['f-b', 'f-c']);
  assert.equal('flow:f-a' in state, false);
});

test('a flow added under an id already stored gets an id of its own: the stored one is never replaced', async () => {
  state.flowIds = ['f-x'];
  state['flow:f-x'] = { ...flow('f-x'), name: 'Edited by the person' };
  const added = flow('f-x', 'New draft');
  await updateFlows((list) => { list.push(added); });
  assert.equal(added.id, 'f-x-2', 'the caller’s flow has its new id');
  assert.deepEqual(state.flowIds, ['f-x', 'f-x-2']);
  assert.equal(state['flow:f-x'].name, 'Edited by the person');
  assert.equal(state['flow:f-x-2'].name, 'New draft');
});

test('two flows under one id in the old key are both kept when moved; one already moved isn’t kept twice', async () => {
  state.flows = [flow('f-x', 'First'), flow('f-x', 'Second')];
  await migrateFlows();
  assert.deepEqual(state.flowIds, ['f-x', 'f-x-2']);
  assert.deepEqual([state['flow:f-x'].name, state['flow:f-x-2'].name], ['First', 'Second']);
  // A move stopped before the old key went: the same flows, not copies.
  state = { storageRevision: 1, flowIds: ['f-y'], 'flow:f-y': flow('f-y'), flows: [flow('f-y'), flow('f-y', 'Written by 1.5.1')] };
  assert.deepEqual((await readFlows()).map((f) => [f.id, f.name]), [['f-y', 'f-y'], ['f-y-2', 'Written by 1.5.1']]);
});

test('before the move, a second flow under one id is found by the id it is listed under', async () => {
  state.flows = [flow('f-x', 'First'), flow('f-x', 'Second')];
  assert.deepEqual((await readFlows()).map((f) => f.id), ['f-x', 'f-x-2']);
  assert.equal((await readFlow('f-x-2')).name, 'Second');
  assert.equal((await readFlow('f-x')).name, 'First');
  assert.equal(await readFlow('f-nope'), null);
});
