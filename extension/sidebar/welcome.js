// The welcome: the first time the sidebar opens, a modal over all of it walks through what to set up, one thing a
// step, each done right there (the privacy model, the forms library, the remote AI). Any step can be skipped, and
// the whole of it closed, without doing anything: it's all in Settings too. The rest of the sidebar is inert while
// it shows. A step already seen to (the model ready or on its way, the library connected, the AI on) isn't offered
// again: with every step seen to, the welcome just says so. ui.welcome: { plan, at } while it's open, null once
// closed: plan is the keys of the steps still to do when Set up was pressed, at the index in it (-1 for the start).
import { h } from '../ui/dom.js';
import { Button, Paragraph } from '../ui/components.js';
import { modelUse } from '../lib/model-fetch.js';
import { aiReady } from '../lib/ai/settings.js';
import { model } from '../lib/privacy-client.js';

// The model counts as seen to once it is ready, or downloading, starting or being tested.
const modelUnderway = () => ['ready', 'downloading', 'starting', 'testing'].includes(model.state);
import { modelSetupBody, modelStatus } from './privacy.js';
import { libraryConnectBody, libraryStatus } from './settings.js';
import { aiSettingsBody, aiStatusTag } from './ai-settings.js';

/** The steps this sidebar offers: the model only where it's used, the remote AI only where it isn't turned off. */
function steps(context) {
  const { data } = context;
  return [
    modelUse(data.policy, data.lib, data.settings).on ? {
      key: 'model', title: 'Privacy model', status: () => modelStatus(context), done: () => modelUnderway(),
      body: () => modelSetupBody(context, { welcome: true }),
    } : null,
    {
      key: 'library', title: 'Forms library', status: () => libraryStatus(context, { connection: true }), done: () => !!data.lib,
      what: 'Your team’s flows and forms. Ask your team lead or IT for the address.', body: () => libraryConnectBody(context),
    },
    data.policy?.values?.gateway?.enabled === false ? null : {
      key: 'ai', title: '✦ Remote AI', status: () => aiStatusTag(context), done: () => aiReady(data.settings),
      body: () => aiSettingsBody(context),
    },
  ].filter(Boolean);
}

const focusTitle = () => setTimeout(() => document.getElementById('welcome-title')?.focus());

export function closeWelcome(context) {
  context.ui.welcome = null;
  context.act.render();
  setTimeout(() => document.querySelector('.sb-body')?.querySelector('h2, button, a, input')?.focus());
}

/** The modal, or null when it isn't open. */
export function renderWelcome(context) {
  const { ui, act } = context;
  if (!ui.welcome) return null;
  const all = steps(context);
  const plan = (ui.welcome.plan || []).map((k) => all.find((s) => s.key === k)).filter(Boolean);
  const at = Math.min(ui.welcome.at ?? -1, plan.length - 1);
  const go = (n, keys = ui.welcome.plan) => { ui.welcome = { plan: keys, at: n }; act.render(); focusTitle(); };
  const step = at >= 0 ? plan[at] : null;
  const last = at === plan.length - 1;
  const todo = all.filter((s) => !s.done());
  const some = todo.length < all.length;
  const content = step
    ? [
      plan.length > 1 ? h('p', { class: 'welcome-count muted body-s' }, `Step ${at + 1} of ${plan.length}`) : null,
      h('div', { class: 'row between', style: 'flex-wrap:nowrap' }, h('h2', { id: 'welcome-title', tabindex: '-1' }, step.title), step.status()),
      step.what ? Paragraph({}, step.what) : null,
      h('div', { class: 'stack welcome-body', 'data-key': `welcome-step-${step.key}` }, step.body()),
      h('div', { class: 'row welcome-nav' },
        Button({ icon: 'back', size: 's', 'data-key': 'welcome-back', onclick: () => go(at - 1) }, 'Back'),
        h('span', { class: 'spacer' }),
        Button({ variant: step.done() || last ? 'primary' : 'secondary', size: 's', 'data-key': 'welcome-next', onclick: () => (last ? closeWelcome(context) : go(at + 1)) }, last ? 'Finish' : step.done() ? 'Next' : 'Skip')),
    ]
    : [
      h('h2', { id: 'welcome-title', tabindex: '-1' }, 'Welcome to Power Loader'),
      Paragraph({}, 'It takes you through a case step by step, and fills forms from the pages you visit.'),
      Paragraph({}, todo.length ? (some ? 'Some of it is set up already. The rest now, or later in Settings:' : 'Set up these now, or later in Settings:') : 'It’s all set up. You can change it in Settings:'),
      h('ol', { class: 'welcome-list', 'data-key': 'welcome-list' }, all.map((s) => h('li', {}, h('span', {}, s.title), s.status()))),
      h('div', { class: 'row welcome-nav' },
        todo.length ? [
          // Only what is still to do, in order: a step seen to is skipped.
          Button({ variant: 'primary', 'data-key': 'welcome-start', onclick: () => go(0, todo.map((s) => s.key)) }, some ? 'Set up the rest' : 'Set up'),
          Button({ variant: 'link', 'data-key': 'welcome-done', onclick: () => closeWelcome(context) }, 'Not now'),
        ] : Button({ variant: 'primary', 'data-key': 'welcome-done', onclick: () => closeWelcome(context) }, 'Get started')),
    ];
  return h('div', { class: 'welcome-back', 'data-key': 'welcome' },
    h('div', {
      class: 'welcome', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'welcome-title',
      onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); closeWelcome(context); } },
    },
    Button({ variant: 'icon', icon: 'close', label: 'Close the welcome', class: 'welcome-close', 'data-key': 'welcome-close', onclick: () => closeWelcome(context) }),
    ...content));
}
