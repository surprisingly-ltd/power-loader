// The real-time privacy filter in the sidebar: its card on the Privacy tab, and the answers to the pages being
// filtered (lib/filter-page.js). The sidebar holds the on-device model, so it is the sidebar of a tab's own
// window that reads the tab's text. Nothing read here is stored or sent anywhere.
/* global browser */
import { h, announce, describeError } from '../ui/dom.js';
import { FILTER_MESSAGE, FILTER_WAKE, SHOWS, buildDoc, filterBatch, filterSettings, newSession } from '../lib/page-filter.js';
import { effectiveSettings, knownValues, patternsFor } from '../lib/privacy-detect.js';
import { modelSource } from '../lib/model-fetch.js';
import { describeModel, loadModel, model, modelReady, onModelChange, scanText } from '../lib/privacy-client.js';
import { allowed } from '../lib/access.js';
import { saveSettings } from '../lib/core.js';

const MAX_SEGMENTS = 400;
let session = newSession();
let queue = Promise.resolve();

/** Forget the numbers and values of the session: when a case ends, and when the filter is turned off. */
export function resetFilter() { session = newSession(session.salt); }

const isWeb = (url) => /^https?:/.test(url || '');

async function answer(context, msg, sender) {
  const { data, lib } = context;
  // The settings as they are now: a page asks again the moment they change, before the sidebar has drawn them.
  const { settings } = await browser.storage.local.get('settings');
  const f = filterSettings(settings);
  if (!f.on) return { skip: 'off' };
  // A frame with no address of its own is its tab's page.
  const url = isWeb(sender.url) ? sender.url : sender.tab.url;
  if (!allowed(data.access, url, 'read').ok) return { skip: 'rules' };
  const source = modelSource(data.policy, lib, settings);
  if (source.use.on && !modelReady()) {
    if (model.state === 'not-loaded') void loadModel(source);
    return { wait: model.state === 'failed' ? 'model-failed' : 'model' };
  }
  const segments = (Array.isArray(msg.segments) ? msg.segments : []).slice(0, MAX_SEGMENTS)
    .map((s) => ({ k: s?.k, t: typeof s?.t === 'string' ? s.t : '', j: s?.j }));
  const doc = buildDoc(segments);
  // One page at a time through the model, in the order they asked.
  const job = queue.then(async () => {
    const modelSpans = source.use.on && doc.text ? await scanText(doc.text) : [];
    return filterBatch(segments, doc, {
      known: knownValues(data.case, lib || { fields: {} }), patterns: patternsFor(lib), modelSpans,
      settings: effectiveSettings(settings?.privacy, data.policy?.values?.redaction), show: f.show, session,
    });
  });
  queue = job.catch(() => {});
  try { return { out: (await job).out }; } catch { return { wait: modelReady() || !source.use.on ? 'model' : model.state === 'failed' ? 'model-failed' : 'model' }; }
}

// Pages waiting for a sidebar or the model try again now.
async function wake(windowId) {
  const tabs = await browser.tabs.query({ windowId }).catch(() => []);
  for (const tab of tabs) browser.tabs.sendMessage(tab.id, { type: FILTER_WAKE }).catch(() => {});
}

/** Sidebar start: answer this window's pages, load the model if the filter needs it, and wake pages that waited. */
export async function startFilter(getContext) {
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.type !== FILTER_MESSAGE || sender.id !== browser.runtime.id || !sender.tab) return undefined;
    const context = getContext();
    // Each window's own sidebar answers its tabs.
    if (sender.tab.windowId !== context.ui.windowId) return undefined;
    return answer(context, msg, sender);
  });
  onModelChange((m) => { if (m.state === 'ready' || m.state === 'failed') void wake(getContext().ui.windowId); });
  const { filterSalt } = await browser.storage.session.get('filterSalt').catch(() => ({}));
  session.salt = filterSalt || Array.from(crypto.getRandomValues(new Uint32Array(2)), (v) => v.toString(36)).join('');
  if (!filterSalt) await browser.storage.session.set({ filterSalt: session.salt }).catch(() => {});
  const { data, lib, ui } = getContext();
  if (!filterSettings(data.settings).on) return;
  const source = modelSource(data.policy, lib, data.settings);
  if (source.use.on && model.state === 'not-loaded') void loadModel(source);
  await wake(ui.windowId);
}

// What the filter is doing on the page in the tab, in words.
function pageStatus(context, source) {
  const { ui, act } = context;
  if (!isWeb(ui.page?.url)) return null;
  if (ui.info?.blocked?.read) return h('div', { class: 'notice warn small', 'data-key': 'pf-status' }, 'This page isn’t filtered: the site rules stop Power Loader reading it.');
  if (!ui.info?.access) {
    return h('div', { class: 'notice warn small stack', 'data-key': 'pf-status' },
      h('span', {}, 'This page isn’t filtered: Power Loader hasn’t been given this site. Pages are filtered only on sites it has been given.'),
      ui.info?.grantable === false || ui.info?.originBlocked ? null
        : h('button', { type: 'button', class: 'sm', 'data-key': 'pf-allow', style: 'align-self:flex-start', onclick: () => act.requestAccess() }, 'Give Power Loader this site'));
  }
  if (!source.use.on) return h('div', { class: 'notice warn small', 'data-key': 'pf-status' }, 'The on-device privacy model is off, so only the case’s values and the library’s patterns are replaced. Names and addresses that aren’t in the case are shown as they are.');
  if (!modelReady()) {
    const busy = ['downloading', 'starting', 'testing'].includes(model.state);
    return h('div', { class: 'notice warn small stack', 'data-key': 'pf-status' },
      h('span', {}, `Pages stay covered until the privacy model is ready. ${describeModel()}`),
      busy ? null : h('button', { type: 'button', class: 'sm', 'data-key': 'pf-load', style: 'align-self:flex-start', onclick: () => loadModel(source).then(() => act.refresh()) }, 'Load the model'));
  }
  return h('div', { class: 'notice ok small', 'data-key': 'pf-status' }, 'This page is filtered.');
}

/** The card at the top of the Privacy tab. */
export function filterCard(context) {
  const { data, lib, act } = context;
  const f = filterSettings(data.settings);
  const source = modelSource(data.policy, lib, data.settings);
  const save = async (patch, said) => {
    try {
      await saveSettings({ privacyFilter: { on: f.on, show: f.show, preserveLinks: f.preserveLinks, ...patch } });
      if (said) announce(said);
    } catch (e) { announce(describeError(e)); }
    act.refresh();
  };
  const turn = (on) => {
    if (!on) resetFilter();
    else if (source.use.on && model.state === 'not-loaded') void loadModel(source);
    return save({ on }, on ? 'The real-time privacy filter is on. Pages are covered until they have been read.' : 'The real-time privacy filter is off. Pages are shown as they are.');
  };
  return h('div', { class: 'card stack', 'data-key': 'pf-card' },
    h('div', { class: 'row between' }, h('h2', {}, 'Real-time privacy filter'), h('span', { class: `pill${f.on ? ' ok' : ''}`, 'data-key': 'pf-pill' }, f.on ? 'On' : 'Off')),
    h('p', { class: 'muted' }, 'Replaces personal data on the pages you open, before you see them. A page’s text is covered as it loads, read on this computer, then shown with names, identifiers, contact details and addresses replaced. Nothing is sent anywhere.'),
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', 'data-key': 'pf-on', checked: f.on, onchange: (e) => turn(e.target.checked) }),
      h('span', {}, h('b', {}, 'Filter pages before they are shown'))),
    f.on ? [
      h('div', { class: 'stack' },
        h('span', { id: 'pf-show-label', class: 'small' }, 'Show in place of personal data'),
        h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'pf-show-label' }, Object.entries(SHOWS).map(([v, label]) => h('button', {
          type: 'button', 'data-key': `pf-show-${v}`, 'aria-pressed': String(f.show === v), onclick: () => f.show !== v && save({ show: v }, `Showing ${label.toLowerCase()}`),
        }, label))),
        h('span', { class: 'small muted' }, f.show === 'fake'
          ? 'Made-up names, dates and identifiers in the same shape as the real ones. The same person keeps the same made-up details on every page. They look real, so the corner of each page says they are made up.'
          : 'A placeholder such as [Name 1] or [NI number 2]. The same value has the same number on every page.')),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', 'data-key': 'pf-links', checked: f.preserveLinks, onchange: (e) => save({ preserveLinks: e.target.checked }, e.target.checked ? 'Links are kept as they are' : 'Links are filtered too, and may stop working') }),
        h('span', {}, h('b', {}, 'Keep links and hidden parts of the page as they are'), h('br'),
          h('span', { class: 'small muted' }, f.preserveLinks
            ? 'Only what you can read is replaced. A link whose address holds a client’s identifier still opens the right page.'
            : 'Addresses of links and the page’s data attributes have personal data replaced too. A link whose address held a client’s identifier will no longer open the right page.'))),
      pageStatus(context, source),
      h('details', { class: 'small' },
        h('summary', {}, 'What it does and doesn’t change'),
        h('ul', { class: 'muted' },
          h('li', {}, 'It uses “What to redact” and the threshold below.'),
          h('li', {}, 'Boxes on a form are never rewritten, because the page sends what they hold. A box holding personal data is covered with stripes instead, and uncovered while you type in it.'),
          h('li', {}, 'Pictures, scanned documents and PDFs shown in the page are not read, so they are shown as they are.'),
          h('li', {}, 'The address bar and Firefox’s own tooltips for links show real addresses.'),
          h('li', {}, 'Power Loader reads the real page. What you clip into a case is what the site wrote, and this sidebar shows it as it is.'),
          h('li', {}, 'Selecting a region of the screen is off while the filter is on: the picture would be of the filtered page.'),
          h('li', {}, 'This sidebar must be open in the window. Without it a page’s text stays covered.'))),
    ] : null);
}
