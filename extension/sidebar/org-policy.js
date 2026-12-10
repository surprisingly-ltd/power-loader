// Settings: what the organisation set. On an organisation build its rules are built in (extension/policy.json);
// on the public build they come from managed storage. A setting it constrains by pattern (policy allowed) shows
// the patterns beside its box, and a value outside them isn't saved. The same check runs on every request.
import { h } from '../ui/dom.js';
import { ALLOWED_SETTINGS, allowedFor, matchesAllowed } from '../lib/policy.js';
import { Paragraph } from '../ui/components.js';

/** "Your organisation allows: …" beside a box, or null. */
export function allowedNote(list, attrs = {}) {
  if (!list) return null;
  return Paragraph({ muted: true, ...attrs }, '🔒 Your organisation allows ', list.length ? list.map((p, i) => [i ? ' or ' : '', h('code', {}, p)]) : 'no address here', '.');
}

/** Throws when the organisation constrains this setting and the value (as it is requested) is outside it. */
export function refuseOutside(policy, setting, value) {
  const list = allowedFor(policy, setting);
  if (!list || !value || matchesAllowed(setting, list, value)) return;
  throw new Error(`Your organisation doesn’t allow this ${setting === 'gateway.model' ? 'model' : 'address'}. It allows ${list.join(' or ') || 'none'}.`);
}

/** Settings' section: whose rules these are, and which keys they set (never their values). { title, body } or null. */
export function policyBody({ data }) {
  const policy = data.policy || {};
  const locked = [...(policy.locked || [])].sort();
  const constrained = ALLOWED_SETTINGS.filter((k) => allowedFor(policy, k));
  if (!policy.builtIn && !locked.length) return null;
  return {
    title: policy.builtIn ? `🔒 Rules built in by ${policy.builtIn.name}` : '🔒 Set by your organisation',
    body: h('div', { class: 'stack', 'data-key': 'org-policy' },
      Paragraph({ muted: true }, policy.builtIn ? 'Part of your organisation’s version of Power Loader. They change when it ships a new version.' : 'They can’t be changed here, and take effect after Firefox restarts.'),
      locked.length ? h('ul', { class: 'impact' }, locked.map((k) => h('li', {}, h('code', {}, k)))) : null,
      constrained.length ? [Paragraph({}, 'You choose these, from the addresses your organisation allows:'),
        h('ul', { class: 'impact' }, constrained.map((k) => h('li', {}, h('code', {}, k))))] : null),
  };
}

/** The same on its own card. */
export function policyCard(context) {
  const p = policyBody(context);
  return p ? h('div', { class: 'card' }, h('h2', {}, p.title), p.body) : null;
}
