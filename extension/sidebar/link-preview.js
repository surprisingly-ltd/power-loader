// The flow builder's Preview of a link's filters and a form box's pattern, ⓘ Info on filters, the menu that adds a
// filter, and the Patterns card. What it shows comes from lib/link-preview.js, which runs the code a case runs.
// Samples and addresses typed here are kept in memory only, for this view: never saved, never sent.
import { h } from '../ui/dom.js';
import { Button, Info, Paragraph, Section, Tag } from '../ui/components.js';
import { LINK_VAR, linkNames } from '../lib/journey.js';
import { FILTER_DOCS, explainLink, explainRule, exampleResults, firstDifference } from '../lib/link-preview.js';
import { addressPattern } from '../lib/drafts.js';
import { patternErrors, PATTERN_NAME, PATTERNS_MAX } from '../lib/value-rules.js';
import { patternsOf, patternUses, setPattern } from '../lib/flows.js';

const samples = new Map(); // `${flowId}:${key}` → a value typed as a sample
const checked = new Map(); // a link's key → an address typed to compare with
const editing = new Map(); // `${flowId}:${name}` → { match, write, examples } being typed, not saved yet

const sampleOf = (flow, known, k) => (samples.has(`${flow.id}:${k}`) ? samples.get(`${flow.id}:${k}`) : known[k] ?? '');

/** ⓘ Info on what a link's {name} can be: the filters, chaining, patterns and the rules. */
export function filterInfo(key = 'fl-filter-info') {
  return Info({ label: 'About values in an address', 'data-key': key },
    Paragraph({ size: 's' }, 'Write a value another way with filters after |, run in order: ', h('code', {}, '{nino|upper|nospace}'), '.'),
    h('ul', { class: 'stack', style: 'gap:2px;margin:0;padding-left:18px' },
      FILTER_DOCS.map((f) => h('li', { key: f.use }, h('code', {}, f.use), `: ${f.does}. `, h('code', {}, f.example[0]), ' → ', h('code', {}, f.example[1])))),
    Paragraph({ size: 's' }, 'A pattern is a regex the flow names once, in Patterns: ', h('code', {}, '{nino|re:niDigits}'), '. Its “write” uses $1 for its first group.'),
    Paragraph({ size: 's' }, 'Values are always encoded, so they can’t add / ? # to the address. A value the filters can’t write is missing: the step waits for it. ', h('code', {}, '{*}'), ' is a part the caseworker opens themselves.'));
}

/**
 * A menu to add a filter or pattern to the last {name} of an address. onPick(newAddress). Nothing to add to with no
 * {name} in it.
 */
export function filterMenu(flow, key, tpl, onPick, onNewPattern) {
  const last = [...String(tpl || '').matchAll(LINK_VAR)].filter((m) => m[1]).pop();
  if (!last) return null;
  const names = Object.keys(patternsOf(flow));
  const add = (f) => { const at = last.index + last[0].length - 1; onPick(`${tpl.slice(0, at)}|${f}${tpl.slice(at)}`); };
  return [h('label', { class: 'sr', for: key }, `Write {${last[1]}} another way`),
    h('select', {
      id: key, 'data-key': key, class: 'sm', style: 'width:auto',
      onchange: (e) => { const v = e.target.value; e.target.value = ''; if (v === '+pattern') onNewPattern(); else if (v) add(v); },
    }, h('option', { value: '' }, `Write {${last[1]}} another way…`),
    ['upper', 'lower', 'nospace', 'digits', 'unpad', 'path'].map((f) => h('option', { value: f }, f)),
    ['pad:7', 'prefix:HH-', 'noprefix:HH-'].map((f) => h('option', { value: f }, `${f} (edit the ${f.split(':')[0] === 'pad' ? 'length' : 'text'})`)),
    names.map((n) => h('option', { value: `re:${n}` }, `Pattern ${n}`)),
    names.length < PATTERNS_MAX ? h('option', { value: '+pattern' }, 'New pattern…') : null)];
}

/**
 * The Preview under a link's address: a sample for each value it uses (this case's, or one typed), each filter's
 * result in turn, the whole address with the values marked, and a check against an address opened by hand.
 * known: values known while making the flow (sidebar/flows.js knownValues()). onUse(tpl): use a suggested address.
 */
export function linkPreview(context, flow, { key, tpl, known = {}, labels = {}, onUse = null }) {
  if (!tpl) return null;
  const names = linkNames(tpl);
  const vars = Object.fromEntries(names.map((k) => [k, sampleOf(flow, known, k)]));
  const x = explainLink(tpl, vars, patternsOf(flow));
  const typedCheck = checked.get(key) || '';
  const diff = typedCheck && x.url ? firstDifference(x.url, typedCheck) : null;
  // A shape the address opened by hand suggests, for an address with no filters yet (lib/drafts.js addressPattern()).
  let suggest = null;
  if (typedCheck && diff !== -1 && !/\|/.test(tpl)) {
    try { const got = addressPattern(typedCheck.trim(), vars, flow.fields); if (got.urlPattern && got.urlPattern !== tpl && /\|/.test(got.urlPattern)) suggest = got.urlPattern; } catch { /* not an address */ }
  }
  const refresh = () => context.act.refresh();
  return h('details', { class: 'preview stack', style: 'gap:4px', 'data-key': `${key}-pv` },
    h('summary', {}, 'Preview'),
    names.length ? h('div', { class: 'stack', style: 'gap:4px' },
      names.map((k) => h('label', { class: 'field', key: k }, `${k === 'ref' ? 'Case reference' : labels[k] || k}${known[k] != null && !samples.has(`${flow.id}:${k}`) ? ' (this case)' : ''}`,
        h('input', { type: 'text', 'data-key': `${key}-s-${k}`, value: vars[k], placeholder: 'Type a value to try', spellcheck: 'false', oninput: (e) => { samples.set(`${flow.id}:${k}`, e.target.value); refresh(); } })))) : null,
    x.parts.filter((p) => p.name && p.spec).map((p) => h('p', { class: 'body body-s chain', key: `${p.name}${p.spec}`, 'data-key': `${key}-chain-${p.name}` },
      h('code', {}, p.value ?? '—'), p.steps.map((st, i) => [' → ', h('code', { key: i }, st.filter), ' → ', st.out == null ? h('strong', { class: 'pill bad' }, `missing: ${st.filter} gave nothing`) : h('code', {}, st.out)]))),
    x.unknown ? Paragraph({ size: 's', muted: true }, 'The caseworker opens the {*} part themselves: there is no address to show.')
      : x.url ? h('p', { class: 'body body-s', 'data-key': `${key}-url`, style: 'overflow-wrap:anywhere' }, x.parts.map((p, i) => (p.name ? h('mark', { key: i }, p.out ?? `{${p.name}}`) : p.text)))
        : Paragraph({ size: 's', 'data-key': `${key}-url` }, Tag({ colour: 'red' }, 'No address'), ` ${x.missing.length ? `${x.missing.map((k) => labels[k] || k).join(', ')} ${x.missing.length === 1 ? 'is' : 'are'} missing` : 'yet'}: the step waits for ${x.missing.length === 1 ? 'it' : 'them'}.`),
    h('label', { class: 'field' }, 'Check against an address you opened',
      h('input', { type: 'text', 'data-key': `${key}-check`, value: typedCheck, placeholder: 'Paste the address', spellcheck: 'false', oninput: (e) => { checked.set(key, e.target.value); refresh(); } })),
    diff == null ? null : diff === -1 ? Paragraph({ size: 's', 'data-key': `${key}-same` }, Tag({ colour: 'green' }, '✓ The same address'))
      : Paragraph({ size: 's', 'data-key': `${key}-differs`, style: 'overflow-wrap:anywhere' }, Tag({ colour: 'yellow' }, 'Differs'), ' from here: ', h('code', {}, `…${x.url.slice(Math.max(0, diff - 12), diff)}`), h('mark', {}, x.url.slice(diff, diff + 24) || '(ends)')),
    suggest && onUse ? h('div', { class: 'row' }, Paragraph({ size: 's' }, 'It matches ', h('code', {}, suggest)), Button({ size: 's', 'data-key': `${key}-use`, onclick: () => { checked.delete(key); onUse(suggest); } }, 'Use it')) : null);
}

/** The Preview of a form box's pattern: the value as the case keeps it → the pattern → what goes in the box. */
export function rulePreview(context, flow, { key, item, type, field, known = {} }) {
  if (item?.pattern === undefined) return null;
  const v = sampleOf(flow, known, field);
  const r = explainRule(item, v, type, patternsOf(flow));
  return h('details', { class: 'preview', 'data-key': `${key}-pv` },
    h('summary', {}, 'Preview'),
    h('label', { class: 'field' }, 'Try a value',
      h('input', { type: 'text', 'data-key': `${key}-s`, value: v, spellcheck: 'false', oninput: (e) => { samples.set(`${flow.id}:${field}`, e.target.value); context.act.refresh(); } })),
    Paragraph({ size: 's', class: 'chain' }, h('code', {}, v || '—'), ' → ', h('code', {}, `pattern ${item.pattern}`), ' → ', r.refuse ? h('strong', { class: 'pill bad' }, 'left to the caseworker') : h('code', {}, r.out)));
}

/**
 * The flow's named patterns: each one's match, write and made-up examples, each example's result shown as it is
 * typed. save(fn, done): the flow builder's change(). Patterns with what looks like a person's data are said here
 * (leaks: lib/flows.js patternLeaks()).
 */
export function patternsCard(context, flow, { save, open = false, ontoggle, leaks = [] }) {
  const all = patternsOf(flow);
  const names = Object.keys(all);
  const row = (name) => {
    const k = `${flow.id}:${name}`;
    const def = editing.get(k) || all[name] || { match: '', write: '$1', examples: [] };
    const set = (patch) => { editing.set(k, { ...def, ...patch }); context.act.refresh(); };
    const errors = patternErrors(name, { ...def, examples: undefined });
    const results = errors.length ? [] : exampleResults(def);
    const uses = patternUses(flow, name);
    const leak = leaks.find((x) => x.name === name);
    const dirty = editing.has(k);
    const id = `fl-pt-${name}`;
    return h('div', { class: 'stack', style: 'gap:4px;border-top:1px solid var(--border);padding-top:6px', 'data-key': id },
      h('div', { class: 'row between' }, h('b', {}, name), Paragraph({ size: 's', muted: true, as: 'span' }, uses.length ? `Used by ${uses.map((u) => u.what).join('; ')}` : 'Not used yet')),
      h('label', { class: 'field' }, 'Match',
        h('input', { type: 'text', 'data-key': `${id}-match`, value: def.match, spellcheck: 'false', placeholder: '^[A-Z]{2}(\\d{6})[A-D]$', oninput: (e) => set({ match: e.target.value }) })),
      h('label', { class: 'field' }, 'Write',
        h('span', { class: 'hint' }, '$1 is the first ( ) group, $0 the whole match. Up to 6 letters or - _ . around them.'),
        h('input', { type: 'text', 'data-key': `${id}-write`, value: def.write ?? '$0', spellcheck: 'false', oninput: (e) => set({ write: e.target.value }) })),
      errors.map((e) => Paragraph({ size: 's', key: e }, Tag({ colour: 'red' }, 'Fix'), ` ${e.replace(/^the pattern \w+:? ?/, '')}`)),
      leak ? Paragraph({ size: 's', 'data-key': `${id}-leak` }, Tag({ colour: 'red' }, 'Personal data'), ` It holds what looks like ${leak.why}. Use made-up values only.`) : null,
      h('div', { class: 'stack', style: 'gap:2px' },
        h('span', { class: 'muted body-s' }, 'Made-up examples, checked whenever the flow is'),
        (def.examples || []).map((x, i) => h('div', { class: 'row', key: i, style: 'flex-wrap:nowrap;gap:6px' },
          h('label', { class: 'sr', for: `${id}-x${i}` }, `Example ${i + 1}`),
          h('input', { id: `${id}-x${i}`, type: 'text', class: 'sm', 'data-key': `${id}-x${i}`, value: x.value, spellcheck: 'false', placeholder: 'QQ123456C', oninput: (e) => set({ examples: def.examples.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)) }) }),
          h('span', {}, '→'),
          h('label', { class: 'sr', for: `${id}-o${i}` }, `Example ${i + 1} gives`),
          h('input', { id: `${id}-o${i}`, type: 'text', class: 'sm', 'data-key': `${id}-o${i}`, value: x.out ?? '', placeholder: 'no match', spellcheck: 'false', oninput: (e) => set({ examples: def.examples.map((y, j) => (j === i ? { ...y, out: e.target.value === '' ? null : e.target.value } : y)) }) }),
          results[i] ? Tag({ colour: results[i].ok ? 'green' : 'red' }, results[i].ok ? '✓' : `gives ${results[i].got ?? 'no match'}`) : null,
          Button({ variant: 'icon', icon: 'trash', size: 's', label: `Remove example ${i + 1}`, 'data-key': `${id}-x${i}-rm`, onclick: () => set({ examples: def.examples.filter((_, j) => j !== i) }) }))),
        (def.examples || []).length < 5 ? Button({ icon: 'plus', variant: 'link', size: 's', style: 'align-self:flex-start', 'data-key': `${id}-x-add`, onclick: () => set({ examples: [...(def.examples || []), { value: '', out: '' }] }) }, 'Add an example') : null),
      h('div', { class: 'row', style: 'gap:10px' },
        dirty ? Button({ size: 's', variant: 'primary', 'data-key': `${id}-save`, disabled: !!errors.length, onclick: () => { save((f) => setPattern(f, name, editing.get(k)), 'Pattern saved'); editing.delete(k); } }, 'Save') : null,
        dirty && all[name] ? Button({ size: 's', variant: 'link', 'data-key': `${id}-undo`, onclick: () => { editing.delete(k); context.act.refresh(); } }, 'Undo changes') : null,
        Button({ size: 's', variant: 'link-warning', 'data-key': `${id}-rm`, disabled: uses.length > 0, title: uses.length ? 'Take it out of what uses it first' : undefined, onclick: () => { editing.delete(k); if (all[name]) save((f) => setPattern(f, name, null), 'Pattern removed'); else context.act.refresh(); } }, 'Remove')));
  };
  const unsaved = [...editing.keys()].filter((k) => k.startsWith(`${flow.id}:`)).map((k) => k.slice(flow.id.length + 1)).filter((n) => !all[n]);
  return Section({ id: 'fl-patterns', title: 'Patterns', status: Tag({}, String(names.length)), open, ontoggle },
    h('div', { class: 'row' }, Paragraph({ muted: true, as: 'span' }, 'A regex that writes a value another way, for an address or a box.'), patternsHelp()),
    [...names, ...unsaved].map(row),
    names.length + unsaved.length < PATTERNS_MAX ? newPatternRow(context, flow) : null);
}

function newPatternRow(context, flow) {
  const key = `fl-pt-new-${flow.id}`;
  const name = samples.get(key) || '';
  const ok = PATTERN_NAME.test(name) && !Object.hasOwn(patternsOf(flow), name);
  return h('div', { class: 'row', style: 'flex-wrap:nowrap;gap:6px' },
    h('label', { class: 'sr', for: key }, 'Name of a new pattern'),
    h('input', { id: key, 'data-key': key, type: 'text', class: 'sm', value: name, placeholder: 'Name, such as niDigits', spellcheck: 'false', oninput: (e) => { samples.set(key, e.target.value.trim()); context.act.refresh(); } }),
    Button({ icon: 'plus', size: 's', 'data-key': `${key}-add`, disabled: !ok, onclick: () => { editing.set(`${flow.id}:${name}`, { match: '', write: '$1', examples: [{ value: '', out: '' }] }); samples.delete(key); context.act.refresh(); } }, 'New pattern'));
}

/** ⓘ Info on patterns: what RE2 takes, and what write may add. */
export function patternsHelp() {
  return Info({ label: 'About patterns' },
    Paragraph({ size: 's' }, 'Match is a regex (RE2: no look-behind or back-references). ( ) marks a group; (?P<name>…) names one for $<name>.'),
    Paragraph({ size: 's' }, 'A value that doesn’t match gives nothing: the link waits, or the box is left to the caseworker. It is never used as it is.'),
    Paragraph({ size: 's' }, 'Examples must be made up, never a real person’s. The flow’s checks run them.'));
}

/** Open the Patterns card with a new pattern ready to name: from the address menu's “New pattern…”. */
export function startNewPattern(context, flow) {
  samples.set(`fl-pt-new-${flow.id}`, '');
  context.flowUi?.openSections?.add?.('fl-patterns');
  setTimeout(() => { const el = document.getElementById('fl-patterns'); if (el) { el.open = true; el.scrollIntoView({ block: 'start' }); document.getElementById(`fl-pt-new-${flow.id}`)?.focus(); } }, 0);
  context.act.refresh();
}
