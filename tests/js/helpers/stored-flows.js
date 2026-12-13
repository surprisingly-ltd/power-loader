// The flows in a test's stand-in for browser.storage.local, as lib/core.js keeps them: each under flow:<id>, in the
// order flowIds gives, and any still under the single key `flows` of versions before 1.6, until they are moved.
export const flowsOf = (local) => {
  const ids = local.flowIds || [];
  return [...ids.map((id) => local[`flow:${id}`]).filter(Boolean), ...(local.flows || []).filter((f) => !ids.includes(f.id))];
};
/** The keys that keep these flows, and only these. */
export const flowsPatch = (list) => ({ flowIds: list.map((f) => f.id), ...Object.fromEntries(list.map((f) => [`flow:${f.id}`, f])) });
/** Keep exactly these flows in storage, as a write would. */
export async function storeFlows(storage, list) {
  await storage.remove('flows');
  await storage.set(flowsPatch(list));
}
