// Settings: the forms library, the sites Power Loader works on, data from earlier versions, and deleting everything.
/* global browser */
import { h, plural, when, announce, describeError, sayIn } from '../ui/dom.js';
import { confirmDialog } from '../ui/dialog.js';
import { mutateStorage, wipeStorage } from '../lib/storage.js';
import { endCase } from '../lib/teardown.js';
import { checkLibrary, commitStatus, libraryOrigin, onSyncProgress, progressText, syncFailureShown, syncLibrary, syncing } from '../lib/library-sync.js';
import { libraryAt, saveSettings } from '../lib/core.js';
import { saveFile } from '../ui/download.js';
import { collectFacts, diagnosticsReport } from '../lib/diagnostics.js';
import { getPolicy, policyKeysSet } from '../lib/policy.js';
import { modelSetupBody, modelStatus } from './privacy.js';
import { aiSettingsBody, aiStatusTag } from './ai-settings.js';
import { siteRulesBody, siteRulesStatus } from './site-rules.js';
import { cleanHours, clearsAfter, clearsOnClose, hoursError, hoursText } from '../lib/teardown.js';
import { allowedNote, policyBody, refuseOutside } from './org-policy.js';
import { allowedFor } from '../lib/policy.js';
import { OTHER_SWITCHES, TOOLS, TOOL_NAMES, setTool, toolState } from '../lib/tools.js';
import { Button, Info, Paragraph, Section, Tag } from '../ui/components.js';
import { countsSettings } from './counts-ui.js';
import { carryOnSetting } from './carry-on.js';
import { countsAvailable, countsOn } from '../lib/counts.js';

function download(name, obj) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function libraryAddressOk(value) {
  try {
    const u = new URL(String(value).replace('{ref}', 'main'));
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
  } catch { return false; }
}

// A sync's progress, kept here so a redraw while it runs draws it again: { stage, done, total, reused, seconds, status }.
let syncProgress = null;
let drawSoon = null;
let unhear = null;
// Redraw at most a few times a second: a large library has thousands of files.
function hearProgress(act) {
  unhear?.();
  unhear = onSyncProgress((p) => {
    // A wait keeps the bar where it was: only the words change.
    syncProgress = p.stage === 'done' ? null : p.stage === 'waiting' ? { ...syncProgress, ...p } : p;
    if (p.stage === 'done') { clearTimeout(drawSoon); drawSoon = null; act.render(); return; }
    if (!drawSoon) drawSoon = setTimeout(() => { drawSoon = null; act.render(); }, 200);
  });
}

function progressBlock(key) {
  const p = syncProgress;
  if (!p) return null;
  // The bar stays where it was while the server makes Power Loader wait.
  const value = p.total ? p.done : undefined;
  return h('div', { class: 'stack', style: 'gap:4px', 'data-key': `${key}-progress` },
    h('progress', { 'aria-label': 'Library sync', max: p.total || 1, ...(value === undefined ? {} : { value }), style: 'width:100%' }),
    Paragraph({ muted: true, size: 's' }, progressText(p)));
}

// The address form, its status line, and Sync and Connect: shared by the Settings card and the first-run card.
function libraryActions({ data, act }, key = 'lib-status') {
  const cfg = data.libraryCfg || {};
  const form = data.libraryForm || (data.libraryForm = { baseUrl: cfg.baseUrl || '', branch: cfg.branch || 'main' });
  const status = Paragraph({ role: 'status', 'aria-live': 'polite', 'data-key': key });
  const say = (text) => sayIn(key, text);
  hearProgress(act);
  const sync = async () => {
    // The progress under the buttons says what it is doing; a screen reader hears that it started.
    say('');
    announce('Updating the library');
    const out = await syncLibrary();
    if (!out.ok) {
      say(`Update failed: ${out.error}${out.kept ? ` ${plural(out.kept, 'file')} downloaded so far ${out.kept === 1 ? 'is' : 'are'} kept: update again to carry on.` : ''}`);
      announce('Library update failed');
    } else {
      say(out.changed ? `Now using commit ${out.commit}.` : `Up to date at commit ${out.commit}.`);
      announce('Library updated');
    }
    act.refresh();
  };
  const check = async () => {
    say('Checking for a newer commit…');
    const out = await checkLibrary();
    if (!out.ok) { say(`Couldn’t check: ${out.error}`); announce('Check failed'); }
    else { say(out.newer ? `Commit ${out.commit} is newer than the one loaded.` : `Up to date at commit ${out.commit}.`); announce(out.newer ? 'A newer library is available' : 'The library is up to date'); }
    act.refresh();
  };
  const connect = () => {
    const baseUrl = form.baseUrl.trim();
    if (!libraryAddressOk(baseUrl)) { say('Enter the library address. It must use https (or http on this computer).'); return; }
    try { refuseOutside(data.policy, 'library.baseUrl', baseUrl.replace('{ref}', 'main')); } catch (e) { say(e.message); return; }
    // The permission request must happen during the click itself.
    const granted = browser.permissions.request({ origins: [libraryOrigin(baseUrl)] });
    void (async () => {
      if (!await granted) { say('Power Loader needs permission to read the library address.'); return; }
      if (!cfg.locked?.baseUrl) await saveSettings({ library: { baseUrl, branch: form.branch.trim() || 'main' } });
      await sync();
    })();
  };
  return { cfg, form, status, sync, check, connect, progress: progressBlock(key) };
}

// Which commit is loaded, and whether the branch has a newer one.
function commitLines({ data }) {
  const lib = data.lib;
  const cfg = data.libraryCfg || {};
  if (!lib) return null;
  const st = commitStatus(data.library, cfg);
  const branch = cfg.branch || 'main';
  const title = (t) => (t ? ` · “${t.length > 60 ? `${t.slice(0, 59)}…` : t}”` : '');
  return h('div', { class: 'stack', style: 'gap:4px', 'data-key': 'lib-commits' },
    Paragraph({}, 'Loaded: ', h('b', {}, `commit ${lib.commit}`), title(lib.message), lib.syncedAt ? `, ${when(lib.syncedAt)}` : ''),
    cfg.pinCommit ? Paragraph({ muted: true }, `🔒 Pinned to commit ${cfg.pinCommit} by your organisation.`)
      : st.newer ? Paragraph({ class: 'notice warn', 'data-key': 'lib-newer' }, 'Newer on ', h('b', {}, branch), ': ', h('b', {}, `commit ${st.latest.commit}`), title(st.latest.title), '.')
        : st.latest ? Paragraph({ muted: true, 'data-key': 'lib-latest' }, `✓ Up to date with ${branch}${st.checkedAt ? `, checked ${when(st.checkedAt)}` : ''}.`)
          : Paragraph({ muted: true }, `Not checked against ${branch} yet.`),
    st.error && !cfg.pinCommit ? Paragraph({ muted: true }, `Last check failed: ${st.error}`) : null);
}
/** The library's status as a Tag, for its folded section. connection: only whether it is connected (the welcome). */
export function libraryStatus({ data }, { connection = false } = {}) {
  if (!data.lib) return h('span', { class: 'pill warn' }, 'Not connected');
  if (connection) return h('span', { class: 'pill ok' }, data.libraryCfg?.locked?.baseUrl ? '🔒 Connected' : 'Connected');
  if (syncing()) return h('span', { class: 'pill acc' }, 'Updating…');
  if (syncFailureShown(data.library)) return h('span', { class: 'pill warn' }, 'Update failed');
  if (commitStatus(data.library, data.libraryCfg).newer) return h('span', { class: 'pill warn' }, 'Update available');
  return h('span', { class: 'pill ok' }, data.libraryCfg?.locked?.baseUrl ? '🔒 Connected' : 'Connected');
}

export function libraryBody(context) {
  const { data, act } = context;
  const state = data.library;
  const lib = data.lib;
  const { cfg, form, status, connect, sync, check, progress } = libraryActions(context);
  const last = state?.lastSync;
  const st = commitStatus(state, cfg);
  const busy = syncing();
  // A failed update that kept what it downloaded carries on from there.
  const resume = lib && last && !last.ok && last.kept;
  const updateLabel = !lib ? 'Connect' : cfg.pinCommit ? 'Sync now' : resume ? 'Carry on updating' : 'Update to latest';
  return [
    cfg.locked?.baseUrl ? Paragraph({ muted: true }, '🔒 Set by your organisation.') : null,
    h('div', { class: 'stack', style: 'gap:4px' },
      h('div', { class: 'with-info' }, h('label', { for: 'lib-url', style: 'font-weight:700' }, 'Library address'),
        Info({ label: 'About the library address' }, 'Where your team publishes library.json. Your team lead or IT can give you it. Power Loader only downloads from it; it never writes to it.')),
      h('input', { type: 'url', id: 'lib-url', 'data-key': 'lib-url', value: form.baseUrl, disabled: !!cfg.locked?.baseUrl, placeholder: 'https://git.example.gov.uk/team/library/-/raw/{ref}/', oninput: (e) => { form.baseUrl = e.target.value; } })),
    cfg.locked?.baseUrl ? null : allowedNote(allowedFor(data.policy, 'library.baseUrl'), { 'data-key': 'lib-allowed' }),
    h('label', { class: 'field' }, 'Branch',
      h('input', { type: 'text', 'data-key': 'lib-branch', value: form.branch, disabled: !!cfg.locked?.branch, oninput: (e) => { form.branch = e.target.value; } })),
    commitLines(context),
    h('div', { class: 'row' },
      Button({ variant: !lib || st.newer || resume ? 'primary' : 'secondary', size: 's', 'data-key': 'lib-connect', disabled: busy, onclick: lib ? sync : connect }, updateLabel),
      lib && !cfg.pinCommit ? Button({ size: 's', 'data-key': 'lib-check', disabled: busy, onclick: check }, 'Check for updates') : null,
      lib ? Button({ icon: 'external', size: 's', 'data-key': 'lib-open', onclick: () => act.openPage('library') }, 'Open the library') : null,
      lib ? Info({ label: 'About updating the library' }, 'Update to latest downloads the newest commit on the branch: only files that changed are downloaded. If the library server asks Power Loader to slow down, it waits and tries again, and if an update stops part way, what was downloaded is kept for the next one. An open case keeps the library it started with.') : null),
    progress,
    status,
    lib ? Paragraph({ muted: true }, `${plural(Object.keys(lib.forms).length, 'form')} · ${plural(lib.profiles.length + lib.fill.length, 'template')}`) : null,
    syncFailureShown(state) ? Paragraph({ class: 'notice warn' }, `Update failed ${when(last.at)}: ${last.error}${lib ? ' The loaded commit is still used.' : ''}`) : null,
  ];
}

/** Just the address and Connect, for the welcome and the start screen. prefix: the data-keys' start. */
export function libraryConnectBody(context, prefix = 'welcome') {
  const { cfg, form, status, connect, progress } = libraryActions(context, `${prefix}-lib-status`);
  const lib = context.data.lib;
  return [
    h('label', { class: 'field' }, 'Library address',
      h('input', { type: 'url', 'data-key': `${prefix}-url`, value: form.baseUrl, disabled: !!cfg.locked?.baseUrl, placeholder: 'https://git.example.gov.uk/team/library/-/raw/{ref}/', oninput: (e) => { form.baseUrl = e.target.value; } })),
    Button({ variant: lib ? 'secondary' : 'primary', size: 's', 'data-key': `${prefix}-connect`, style: 'align-self:flex-start', disabled: syncing(), onclick: connect }, lib ? 'Sync now' : 'Connect'),
    progress,
    status,
    lib ? Paragraph({ muted: true }, `${plural(Object.keys(lib.forms).length, 'form')} · ${plural(lib.profiles.length + lib.fill.length, 'template')}`) : null,
  ];
}

// First run with no library and no flows: the Case tab asks for the library address.
export function onboardCard(context) {
  return h('div', { class: 'card' },
    h('h2', {}, 'Connect your team’s forms library'),
    Paragraph({ muted: true }, 'Your team’s flows and forms. Ask your team lead or IT for the address.'),
    libraryConnectBody(context, 'onboard'));
}

function legacyCard(context) {
  const { data, act } = context;
  const cases = Object.values(data.cases || {});
  const profiles = Object.values(data.profiles || {});
  if (!cases.length && !profiles.length) return null;
  return section(context, 'legacy', 'Data from an earlier version', Tag({ colour: 'yellow' }, 'To tidy'),
    Paragraph({}, `${cases.length ? plural(cases.length, 'case') : ''}${cases.length && profiles.length ? ' and ' : ''}${profiles.length ? plural(profiles.length, 'profile') : ''} from Power Loader 0.5 ${cases.length + profiles.length === 1 ? 'is' : 'are'} still stored in this browser. This version can’t open ${cases.length + profiles.length === 1 ? 'it' : 'them'}: every case now starts from a flow.`),
    h('div', { class: 'row' },
      Button({ icon: 'download', size: 's', 'data-key': 'legacy-dl', onclick: () => download('power-loader-0.5-data.json', { cases: data.cases || {}, profiles: data.profiles || {} }) }, 'Download it'),
      Button({
        size: 's', 'data-key': 'legacy-rm',
        onclick: async () => {
          if (!await confirmDialog({ title: 'Delete the earlier data?', text: 'The old cases and profiles are deleted from this browser. This can’t be undone.', confirm: 'Delete it', danger: true })) return;
          await mutateStorage(() => ({ patch: { cases: {}, activeCaseId: null, profiles: {}, profileSettings: {} } }), ['cases']);
          announce('Earlier data deleted');
          act.refresh();
        },
      }, 'Delete it')));
}

// Clip recognised pages as soon as they open, while a case is active. The identity check still warns first.
function autoClipCard(context) {
  const { data, act } = context;
  const on = !!data.settings?.autoClip;
  return section(context, 'auto-clip', 'Auto-clip', Tag({ colour: on ? 'green' : 'grey' }, on ? 'On' : 'Off'),
    h('div', { class: 'with-info' },
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', 'data-key': 'auto-clip', checked: on,
        onchange: async (e) => { await saveSettings({ autoClip: e.target.checked }); announce(e.target.checked ? 'Auto-clip is on' : 'Auto-clip is off'); act.refresh(); },
      }), h('span', {}, 'Clip recognised pages as soon as they open')),
      Info({ label: 'About auto-clip' }, 'Only while a case is active. A page about a different person still warns you first.')),
    // Graph flows: carrying on by itself through grounded steps (sidebar/carry-on.js).
    h('div', { class: 'with-info' },
      carryOnSetting(context),
      Info({ label: 'About carrying on by itself' }, 'Only through steps already grounded: Power Loader goes to their pages, clips them and moves on, with a moment to press Stop. It stops wherever a person is needed: a question to answer, a step not grounded yet, a form to fill, an email, a wait, going back, and finishing.')));
}

// One list of every tool and its switch. Those with a switch elsewhere say where it is, and aren't switched twice.
function toolsCard(context) {
  const { data, act } = context;
  const row = (name) => {
    const { on, locked } = toolState(data.policy, data.settings, name);
    return h('li', { class: 'with-info' },
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', 'data-key': `tool-${name}`, checked: on, disabled: locked,
        onchange: async (e) => { await saveSettings(setTool(data.settings, name, e.target.checked)); announce(`${TOOLS[name].label} is ${e.target.checked ? 'on' : 'off'}`); act.refresh(); },
      }), h('span', {}, TOOLS[name].label, locked ? ' 🔒' : '')),
      Info({ label: `About ${TOOLS[name].label}` }, TOOLS[name].what, locked ? ' Set by your organisation.' : ''));
  };
  const other = (o) => {
    const locked = data.policy?.locked instanceof Set && data.policy.locked.has(o.key);
    return h('li', { class: 'muted' }, o.label, locked ? ': 🔒 set by your organisation' : `: in ${o.where}`);
  };
  const onCount = TOOL_NAMES.filter((n) => toolState(data.policy, data.settings, n).on).length;
  return section(context, 'tools-card', 'Tools', Tag({}, `${onCount} of ${TOOL_NAMES.length} on`),
    Paragraph({ muted: true }, 'Turn off a tool you don’t use, and it isn’t offered anywhere.'),
    h('ul', { class: 'plain stack' }, TOOL_NAMES.map(row)),
    h('details', { 'data-key': 'tools-other' }, h('summary', {}, 'Switched elsewhere'),
      h('ul', { class: 'plain stack', style: 'gap:2px;margin-top:6px' }, OTHER_SWITCHES.map(other))));
}

function logCard(context) {
  const { data, act } = context;
  const kept = data.processLog || [];
  const events = kept.reduce((n, l) => n + l.events.length, 0);
  const counted = Object.keys(data.visitCounts?.procedures || {}).length > 0;
  return section(context, 'activity-log', 'Activity log', Tag({}, kept.length ? `${kept.length} kept` : 'Empty'),
    h('div', { class: 'with-info' },
      Paragraph({ muted: true }, 'What you do in a case, to improve the process.'),
      Info({ label: 'About the activity log' }, 'Each case records the approved pages you visit and what you do. After a case ends its log is kept without case values, with links reduced to patterns such as /clients/{clientId}. Other browsing is never recorded.')),
    Paragraph({}, `${kept.length ? `${plural(kept.length, 'ended case')} · ${plural(events, 'event')} kept` : 'No ended cases yet.'}${data.case ? ` · open case: ${plural(data.case.log.length, 'event')}` : ''}`),
    h('div', { class: 'row' },
      Button({ icon: 'file', 'aria-label': 'Open the activity log', size: 's', 'data-key': 'open-log', onclick: () => act.openPage('log') }, 'Activity log'),
      kept.length || counted ? Button({
        size: 's', 'data-key': 'clear-logs',
        onclick: async () => {
          const what = [kept.length ? `${plural(events, 'event')} from ${plural(kept.length, 'ended case')}` : '', counted ? 'the visit counts not saved yet' : ''].filter(Boolean).join(' and ');
          if (!await confirmDialog({ title: 'Delete the kept logs?', text: `${what} are deleted from this browser.`, confirm: 'Delete kept logs', danger: true })) return;
          // Visit counts are made from the same cases: they go with the logs.
          await mutateStorage(() => ({ patch: { processLog: [], visitCounts: null } }), ['processLog', 'visitCounts']);
          announce('Kept logs deleted');
          act.refresh();
        },
      }, 'Delete kept logs') : null));
}

// Clear on close: on by default; the caseworker's to change unless the organisation set it.
function clearOnCloseSwitch({ data, act }) {
  const { on, locked } = clearsOnClose(data.policy, data.settings);
  return h('div', { class: 'stack' },
    h('label', { class: 'check' }, h('input', {
      type: 'checkbox', 'data-key': 'clear-on-close', checked: on, disabled: locked,
      onchange: async (e) => { await saveSettings({ clearCaseOnClose: e.target.checked }); announce(e.target.checked ? 'The open case is deleted when you close Firefox' : 'The open case is kept when you close Firefox'); act.refresh(); },
    }), h('span', {}, 'Delete the open case when I close Firefox')),
    locked ? Paragraph({ muted: true }, '🔒 Set by your organisation.') : null,
    clearAfterChoice({ data, act }));
}

// Clear after a time without use: the caseworker's to set, in half hours, unless the organisation fixed it or set a
// maximum, which Settings says.
function clearAfterChoice({ data, act }) {
  const { hours, locked, max } = clearsAfter(data.policy, data.settings);
  const status = h('span', { role: 'status', 'aria-live': 'polite', 'data-key': 'clear-after-status' });
  const say = (text) => sayIn('clear-after-status', text);
  const save = async (value) => {
    const err = hoursError(data.policy, value);
    if (err) { say(err); return; }
    await saveSettings({ clearCaseAfterHours: cleanHours(value) });
    announce(cleanHours(value) ? `The open case is deleted after ${hoursText(cleanHours(value))} without use` : 'The open case is never deleted for being left without use');
    act.refresh();
  };
  const input = h('input', { type: 'number', min: '0.5', step: '0.5', ...(max ? { max: String(max) } : {}), 'data-key': 'clear-after', value: hours ? String(hours) : '', disabled: locked || !hours, style: 'width:6em',
    onchange: (e) => save(e.target.value) });
  return h('div', { class: 'stack', style: 'gap:4px' },
    h('label', { class: 'field' }, 'Delete the open case after this many hours without use', input),
    max || locked ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-key': 'clear-never', checked: !hours, onchange: (e) => save(e.target.checked ? 0 : 24) }), h('span', {}, 'Never')),
    locked ? Paragraph({ muted: true }, `🔒 Set by your organisation: ${hours ? `after ${hoursText(hours)}` : 'never'}.`)
      : max ? Paragraph({ muted: true }, `Your organisation allows ${hoursText(max)} at most.`) : null,
    status);
}

function dataCard(context) {
  const { data, act } = context;
  const { on } = clearsOnClose(data.policy, data.settings);
  return section(context, 'your-data', 'Your data', Tag({}, on ? 'Cleared on close' : 'Kept on close'),
    Paragraph({ muted: true }, 'A case’s data stays in this browser until you finish or discard it.'),
    clearOnCloseSwitch({ data, act }),
    Button({
      icon: 'trash', size: 's', 'data-key': 'wipe', style: 'align-self:flex-start',
      onclick: async () => {
        const ok = await confirmDialog({
          title: 'Delete all Power Loader data?',
          text: ['This removes the active case, kept activity logs, your flows, starred flows, the library copy and settings from this browser.', 'A downloaded privacy model stays in the browser cache; remove it from the Privacy tab.'],
          confirm: 'Delete everything', danger: true,
        });
        if (!ok) return;
        try {
          if (data.case) await endCase(data.case.id, 'discarded');
          await wipeStorage();
          try { await browser.storage.session?.clear(); } catch { /* nothing held there */ }
          announce('All Power Loader data deleted from this browser');
        } catch (e) { announce(describeError(e)); }
        act.refresh();
      },
    }, 'Delete all data'));
}

function supportCard(context) {
  const { data, act } = context;
  return section(context, 'support', 'Support', null,
    h('div', { class: 'row' },
      Button({ icon: 'check', size: 's', 'data-key': 'open-ready', onclick: () => act.openPage('ready') }, 'Readiness check'),
      Button({
        icon: 'copy', size: 's', 'data-key': 'copy-diag',
        onclick: async () => {
          const siteRules = (data.access || []).map((l) => ({ layer: l.layer, rules: l.rules.length, broken: l.broken !== undefined }));
          const report = diagnosticsReport(await collectFacts({ libraryAt, policyKeysSet, siteRules, getPolicy }));
          try { await navigator.clipboard.writeText(report); announce('Diagnostics copied. They include no case data, links or keys.'); } catch { announce('Copy was blocked'); }
        },
      }, 'Copy diagnostics'),
      Button({
        icon: 'download', 'aria-label': 'Back up settings and flows', size: 's', 'data-key': 'backup',
        onclick: async () => {
          // Settings, starred flows, flows, imported procedures and where their systems are (an address's site and
          // path only), and the assistant's notes (checked for personal data when written). Never the case,
          // the logs or any key. Keys are stored apart from settings, so they can't be in it.
          const backup = {
            schema: 'powerloader-backup/1', made: new Date().toISOString(), settings: data.settings || {}, starred: data.starred, flows: data.flows || [],
            procedures: data.procedures || [], procedureSystems: data.procedureSystems || {}, assistantNotes: data.assistantNotes || {},
          };
          await saveFile(`power-loader-backup-${backup.made.slice(0, 10)}.json`, JSON.stringify(backup, null, 2)).then(() => announce('Backup saved'), (e) => announce(describeError(e)));
        },
      }, 'Back up')),
    h('div', { class: 'with-info' },
      Paragraph({ muted: true }, 'Neither includes case data, links or keys.'),
      Info({ label: 'About diagnostics and backups' }, 'Diagnostics list versions, policy keys set, the library commit, how many site rules are set, the model and gateway status and failure counts. Backups hold settings, starred flows, your flows, the procedures you imported and where their systems are, and the assistant’s notes.')));
}

// Which sections are open, for this sidebar: a re-render keeps them as they were.
const openSections = new Set();

function section(context, id, title, status, ...children) {
  return Section({
    id, 'data-key': id, title, status, open: openSections.has(id),
    ontoggle: (e) => { if (e.target.open) openSections.add(id); else openSections.delete(id); },
  }, ...children);
}

/** Go to Settings with one section open and in view: where another tab sends someone to set something up. */
export function openSection(context, id) {
  openSections.add(id);
  context.act.setTab('settings');
  setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 50);
}

export function renderSettings(context) {
  const policy = policyBody(context);
  return [
    policy ? section(context, 'org-policy', policy.title, null, policy.body) : null,
    section(context, 'model-setup', 'Privacy model', modelStatus(context), modelSetupBody(context)),
    section(context, 'library-setup', 'Forms library', libraryStatus(context), libraryBody(context)),
    section(context, 'ai-setup', '✦ Remote AI', aiStatusTag(context), aiSettingsBody(context)),
    section(context, 'site-rules', 'Sites', siteRulesStatus(context), siteRulesBody(context)),
    autoClipCard(context),
    toolsCard(context),
    logCard(context),
    countsAvailable(context.data.policy) ? section(context, 'visit-counts', 'Visit counts', Tag({}, countsOn(context.data.settings, context.data.policy) ? 'Counting' : 'Off'), countsSettings(context)) : null,
    dataCard(context),
    supportCard(context),
    legacyCard(context),
    Paragraph({ muted: true }, `Power Loader ${browser.runtime.getManifest().version}`),
  ];
}
