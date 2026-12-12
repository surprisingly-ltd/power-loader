/* global browser */
// Loaded into the sidebar of the copy of the extension that tests/tools/assistant-drive.mjs runs (never into the
// extension itself): takes the person's actions from the driver, which long-polls nothing itself but answers
// /next with the next command. Each command is one thing a person would do: look, click, type, open a page.
const CTL = 'http://127.0.0.1:8799'; // the driver's own server, on this computer only (its --port, put in the copy)
const log = (s) => fetch(`${CTL}/log`, { method: 'POST', body: String(s) }).catch(() => {});
addEventListener('error', (e) => log(`[error] ${e.error?.stack || e.message}`));
addEventListener('unhandledrejection', (e) => log(`[rejection] ${e.reason?.stack || e.reason}`));

const DEMO = 'http://localhost:8787/demo/';
const txt = (el) => (el?.innerText || el?.textContent || '').replace(/\n{2,}/g, '\n').trim();
const shown = (el) => !el.closest('[hidden]');
// The tab the person works in: the first web page in the window the sidebar belongs to.
const browserWindow = () => Number(new URLSearchParams(location.search).get('window')) || null;
async function demoTab() {
  const windowId = browserWindow() || (await browser.windows.getCurrent()).id;
  return (await browser.tabs.query({ windowId })).find((t) => !t.url.startsWith('moz-extension:'));
}
// A radio or checkbox is known by its label's words.
const control = (el) => ({ key: el.dataset.key || '', text: (el.labels?.[0] ? txt(el.labels[0]) : txt(el)).slice(0, 200) || el.value || el.placeholder || '', disabled: !!el.disabled, ...(el.title ? { title: el.title.slice(0, 300) } : {}) });
const controlsIn = (scope) => [...scope.querySelectorAll('button, input, textarea, a[href], summary')].filter(shown).map(control);

function find(c) {
  const scope = c.dialog ? [...document.querySelectorAll('[role=dialog]')].at(-1) : document;
  if (!scope) throw new Error('no dialog open');
  if (c.key) { const el = scope.querySelector(`[data-key="${CSS.escape(c.key)}"]`); if (!el) throw new Error(`no control ${c.key}`); return el; }
  if (c.keyPrefix) { const el = [...scope.querySelectorAll(`[data-key^="${CSS.escape(c.keyPrefix)}"]`)].find(shown); if (!el) throw new Error(`no control ${c.keyPrefix}…`); return el; }
  const all = [...scope.querySelectorAll('button, [role=tab], a, summary, label')].filter(shown);
  const el = all.find((e) => txt(e) === c.text) || all.find((e) => txt(e).includes(c.text));
  if (!el) throw new Error(`no control with text ${c.text}`);
  return el;
}
const until = async (test, ms = 10000) => { for (let t = 0; t < ms; t += 100) { if (await test()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

const ops = {
  // Everything the driver decides from: the tab, the assistant's state, any dialog, and the app's text.
  async look(c) {
    const tab = await demoTab();
    const pane = document.querySelector('[data-key="as-pane"]');
    // A folded run of changes is read whole: closed, its list isn't in innerText.
    const items = pane ? [...pane.querySelectorAll('.as-log > li')].map((li) => (li.classList.contains('as-run') ? [...li.querySelectorAll('li')].map((x) => x.textContent).join('\n') : txt(li))) : [];
    const pending = document.querySelector('[data-key="as-pending"]');
    const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(shown);
    return {
      tab: { title: tab?.title || '', url: tab?.url || '' },
      announce: txt(document.getElementById('announce')),
      pane: !!pane,
      busy: !!pane?.querySelector('[data-key="as-working"]'),
      log: items.slice(-(c.last || 8)),
      logCount: items.length,
      pending: pending ? { text: txt(pending), controls: controlsIn(pending) } : null,
      dialogs: dialogs.map((d) => ({ text: txt(d).slice(0, 6000), controls: controlsIn(d) })),
      app: c.app ? txt(document.getElementById('app')).slice(0, c.max || 30000) : undefined,
      controls: c.app ? controlsIn(document.getElementById('app')) : undefined,
    };
  },
  async click(c) { const el = find(c); el.scrollIntoView?.({ block: 'center' }); el.click(); return `clicked ${txt(el).slice(0, 80)}`; },
  async type(c) {
    const el = find(c); el.focus(); el.value = c.value;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    if (c.enter) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return 'typed';
  },
  // Opens a page in the person's tab, as typing its address would, and waits for it to load.
  async go(c) {
    const tab = await demoTab();
    const url = /^https?:/.test(c.url) ? c.url : new URL(c.url, DEMO).href;
    await browser.tabs.update(tab.id, { url, active: true });
    await until(async () => { const t = await browser.tabs.get(tab.id); return t.status === 'complete' && t.url === url; });
    await new Promise((r) => setTimeout(r, 300));
    return `opened ${url}`;
  },
  // Clicks a link or button on the page in the person's tab, by its words.
  async pageclick(c) {
    const tab = await demoTab();
    const [r] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: (t) => {
      // A link or button first, then a label (a radio or checkbox chosen by its words, as a person clicks it);
      // the exact words before words that contain them.
      const words = (e) => e.textContent.replace(/\s+/g, ' ').trim();
      const kinds = [[...document.querySelectorAll('a, button, summary')], [...document.querySelectorAll('label')]];
      const el = kinds.map((all) => all.find((e) => words(e) === t)).find(Boolean) || kinds.map((all) => all.find((e) => words(e).includes(t))).find(Boolean);
      if (!el) return null; el.click(); return el.textContent.trim();
    }, args: [c.text] });
    if (r.result == null) throw new Error(`no link or button on the page with the words ${c.text}`);
    await until(async () => (await browser.tabs.get(tab.id)).status === 'complete');
    await new Promise((r2) => setTimeout(r2, 500));
    return `clicked ${r.result}`;
  },
  // The person types a value into a box of the form in their tab, found by its label's words.
  async pagefill(c) {
    const tab = await demoTab();
    const [r] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: (label, value) => {
      const el = [...document.querySelectorAll('input, textarea')].find((e) => e.labels?.[0]?.textContent.trim() === label);
      if (!el) return false;
      el.focus(); el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, args: [c.label, c.value] });
    if (!r.result) throw new Error(`no box labelled ${c.label}`);
    return 'typed';
  },
  // Types into a box on the page in the person's tab, found by its label's words, as a person would (a search box).
  async pagetype(c) {
    const tab = await demoTab();
    const [r] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: (label, value) => {
      const el = [...document.querySelectorAll('input, textarea')].find((e) => [...(e.labels || [])].some((l) => l.textContent.trim().includes(label)));
      if (!el) return false;
      el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, args: [c.label, c.value] });
    if (!r.result) throw new Error(`no box on the page labelled ${c.label}`);
    return 'typed';
  },
  // The boxes of the form in the person's tab, by their labels' words, as they are now.
  async formvalues() {
    const tab = await demoTab();
    const [r] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: () => [...document.querySelectorAll('input, textarea, select')]
      .filter((el) => el.type !== 'hidden' && el.labels?.length)
      .map((el) => ({ label: el.labels[0].textContent.trim(), value: el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? el.value : '') : el.value })) });
    return r.result || [];
  },
  // The words of the page in the person's tab.
  async pagetext() {
    const tab = await demoTab();
    const [r] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.body.innerText });
    return { url: tab.url, text: r.result || '' };
  },
  // The email step the sidebar shows: its Open in your email app link (null when it can't open) and its words.
  async email() {
    const open = document.querySelector('[data-key="step-email-open"]');
    if (!open) return null;
    return { mailto: open.getAttribute('href') || null, title: open.title || '', body: txt(document.querySelector('[data-key="step-email-body"]')) };
  },
  async stored(c) { return browser.storage.local.get(c.keys || null); },
  // A flow an earlier run built (--flow), put in place as the sidebar keeps it.
  async store(c) { await browser.storage.local.set(c.values || {}); return true; },
  // What the assistant's conversation cost (lib/assistant/session.js, metrics): the driver's copy of the sidebar
  // keeps the session where this can read it. Tool names, paths and token counts: never what was said.
  async metrics() { return globalThis.driveSession?.metrics || null; },
  // The conversation as the model had it (only what passed the ledger's check), for reading a run back.
  async trace() { const h = globalThis.driveSession?.history; return h ? JSON.parse(JSON.stringify(h)) : null; },
};

(async function loop() {
  for (;;) {
    let cmd;
    try { cmd = await fetch(`${CTL}/next`).then((r) => r.json()); } catch { await new Promise((r) => setTimeout(r, 1000)); continue; }
    if (!cmd) continue;
    let result, error;
    try { result = await ops[cmd.op](cmd); } catch (e) { error = e.message; }
    await fetch(`${CTL}/result`, { method: 'POST', body: JSON.stringify({ id: cmd.id, result, error }) }).catch(() => {});
  }
})();
log('bridge up');
