// Making a document step's template from an example (Build): the builder picks a finished letter or workbook for one
// case; Power Loader finds the values in it (lib/template-scan.js) and lists each with the field it probably is and
// where that came from; the builder chooses, and the example is written again with {field}s as the step's template.
// The example is held here while the sidebar is open, and never stored: only the template the builder makes is.
import { h, announce, describeError } from '../ui/dom.js';
import { Button, Paragraph, Tag } from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { saveFile } from '../ui/download.js';
import { TYPES } from '../lib/fields.js';
import { REF_LABEL } from '../lib/journey.js';
import { addField, setDocument } from '../lib/flows.js';
import { MAX_PICKED, TODAY, toBase64 } from '../lib/docx.js';
import { KINDS, TEMPLATE_ACCEPT, templateInfo } from '../lib/templates.js';
import { caseValues, exampleText, findText, findValues, personalLeft, writeTemplate } from '../lib/template-scan.js';
import { sameValue } from '../lib/pii.js';
import { aiReady } from '../lib/ai/settings.js';
import { boundaryContext, runAi, scanStatus } from './privacy.js';

// By step id: { name, kind, example, rows, extra, choice: { rowText: { replace, label?, type? } }, context, busy, made }.
const scans = new Map();

const FROM = { case: ['From the case', 'green'], ai: ['✦ AI', 'purple'], pattern: ['Looks personal', 'yellow'], model: ['Looks personal', 'yellow'], you: ['Added by you', 'grey'] };
const NEW = 'new';
const rowKey = (r) => sameValue(r.text);

/**
 * The example card in a document step's editor. help: { changePage(context, fn, done), flowLib(flow), caseOf(c, flow),
 * toAiSettings(context) } from the Flows tab. replacing: what making a template replaces, 'words' or 'template', so
 * the builder is asked first.
 */
export function exampleCard(context, flow, page, { replacing = null, help } = {}) {
  const st = scans.get(page.id);
  const inputId = `fl-doc-example-${page.id}`;
  const input = h('input', { type: 'file', id: inputId, accept: TEMPLATE_ACCEPT, hidden: true, 'aria-label': 'Example letter or workbook', onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readExample(context, flow, page, f, help); } });
  if (!st) {
    return h('div', { class: 'stack', style: 'gap:4px', 'data-key': 'fl-doc-example' },
      h('div', { class: 'row', style: 'gap:8px' },
        Button({ icon: 'upload', size: 's', 'data-key': 'fl-doc-example-pick', onclick: () => document.getElementById(inputId)?.click() }, 'Make a template from an example…'), input),
      h('span', { class: 'muted' }, 'A finished letter or spreadsheet for one case: Power Loader finds its values, and you choose the field for each. The example stays on this computer.'));
  }
  return h('div', { class: 'stack', style: 'gap:8px;border:1px solid var(--border);border-radius:6px;padding:8px', 'data-key': 'fl-doc-example' },
    h('div', { class: 'row between' },
      h('b', {}, `From the example: ${st.name}`),
      Button({ variant: 'link', size: 's', 'data-key': 'fl-doc-example-close', onclick: () => { scans.delete(page.id); context.act.render(); } }, st.made ? 'Done' : 'Close')),
    st.busy ? h('div', { class: 'muted', 'data-key': 'fl-doc-example-busy' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), scanStatus(st.busy)) : null,
    st.error ? Paragraph({ class: 'notice warn', role: 'alert' }, st.error) : null,
    st.made ? madePart(st) : st.example ? reviewPart(context, flow, page, st, { replacing, help }) : null);
}

// The example read, and its values found: the case's (when a case from this flow is open), the patterns' and the
// on-device model's.
async function readExample(context, flow, page, file, help) {
  const st = { name: file.name, busy: 'Reading the example…', choice: {}, extra: [], ai: [] };
  scans.set(page.id, st);
  context.act.render();
  try {
    if (file.size > MAX_PICKED) throw new Error(`It is over ${MAX_PICKED / 1_000_000} MB`);
    st.example = await exampleText(new Uint8Array(await file.arrayBuffer()));
    if (!st.example.segments.length) throw new Error('It has no words in it to find values in');
    const { data } = context;
    st.caseOpen = !!(data.case && data.caseLib && help.caseOf(data.case, flow));
    st.known = st.caseOpen ? caseValues(data.case, data.caseLib) : [];
    st.busy = 'Looking for names, addresses and other details…';
    context.act.render();
    const lib = help.flowLib(flow);
    const ctx = await boundaryContext({ ...context, lib }, st.example.segments.map((s) => ({ id: s.id, kind: 'text', text: s.text })));
    Object.assign(st, { patterns: ctx.patterns, modelSpans: ctx.modelSpans, model: ctx.model });
    find(st, flow);
    st.busy = null;
  } catch (e) {
    Object.assign(st, { busy: null, example: null, error: `Couldn’t read ${file.name}: ${describeError(e)}.` });
  }
  context.act.render();
}

// The rows again (after the AI answers, or a field is added): what the builder chose for a text is kept.
function find(st, flow) {
  const rows = findValues(st.example.segments, { known: st.known, patterns: st.patterns, modelSpans: st.modelSpans, ai: st.ai, fields: flow.fields });
  for (const t of st.extra) { const r = findText(st.example.segments, t, rows); if (r) rows.push(r); }
  st.rows = rows;
  for (const r of rows) if (!st.choice[rowKey(r)]) st.choice[rowKey(r)] = { replace: r.replace, label: r.suggestNew?.label || '', type: r.suggestNew?.type || 'text' };
}

const fieldName = (flow, key) => (key === 'ref' ? REF_LABEL : key === TODAY ? 'The day it’s made' : flow.fields[key]?.label || key);

function reviewPart(context, flow, page, st, { replacing, help }) {
  const render = () => context.act.render();
  const options = [['ref', REF_LABEL], ...Object.entries(flow.fields).map(([k, f]) => [k, f.label]), [TODAY, 'The day it’s made']].map(([k, l]) => [`{${k}}`, `${l} {${k}}`]);
  const chosen = st.rows.filter((r) => st.choice[rowKey(r)]?.replace);
  const addId = `fl-doc-example-add-${page.id}`;
  const where = (r) => st.example.segments.find((s) => s.id === r.occurrences[0].segId)?.where || '';
  const row = (r) => {
    const ch = st.choice[rowKey(r)];
    const [tag, colour] = FROM[r.from] || FROM.you;
    const id = `fl-doc-ex-${r.id}`;
    const value = ch.replace === NEW ? NEW : ch.replace;
    const own = value && value !== NEW && !options.some(([v]) => v === value) ? [[value, `${value.replace(/[{}]/g, '').split(' ').map((k) => fieldName(flow, k)).join(' + ')} ${value}`]] : [];
    return h('li', { class: 'stack', style: 'gap:3px;border-top:1px solid var(--border);padding-top:6px', 'data-key': 'fl-doc-ex-row' },
      h('div', { class: 'row', style: 'gap:6px;align-items:baseline;flex-wrap:wrap' },
        h('b', { style: 'white-space:pre-wrap;overflow-wrap:anywhere', 'data-key': 'fl-doc-ex-text' }, r.text),
        Tag({ colour }, tag),
        h('span', { class: 'muted' }, `${r.occurrences.length > 1 ? `${r.occurrences.length} places, first ` : ''}${where(r)}`)),
      r.why ? h('span', { class: 'muted' }, r.why) : null,
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
        h('label', { class: 'sr', for: id }, `What ${r.text} is`),
        h('select', { id, class: 'sm', style: 'width:auto', 'data-key': 'fl-doc-ex-field', onchange: (e) => { ch.replace = e.target.value; if (ch.replace === NEW && !ch.label) ch.label = r.suggestNew?.label || ''; render(); } },
          h('option', { value: '', selected: !value }, 'Leave it as it is'),
          [...own, ...options].map(([v, l]) => h('option', { value: v, selected: v === value }, l)),
          h('option', { value: NEW, selected: value === NEW }, r.suggestNew?.label ? `New field: ${r.suggestNew.label}` : 'New field…')),
        value === NEW ? [
          h('label', { class: 'sr', for: `${id}-label` }, 'The new field’s name'),
          h('input', { id: `${id}-label`, type: 'text', class: 'sm', style: 'width:12em', 'data-key': 'fl-doc-ex-new-label', value: ch.label, placeholder: 'Its name', oninput: (e) => { ch.label = e.target.value; } }),
          h('label', { class: 'sr', for: `${id}-type` }, 'The new field’s type'),
          h('select', { id: `${id}-type`, class: 'sm', style: 'width:auto', 'data-key': 'fl-doc-ex-new-type', onchange: (e) => { ch.type = e.target.value; } }, TYPES.filter((t) => t !== 'choice').map((t) => h('option', { value: t, selected: t === ch.type }, t))),
        ] : null));
  };
  return h('div', { class: 'stack', style: 'gap:6px' },
    st.caseOpen ? null : Paragraph({ class: 'notice', 'data-key': 'fl-doc-example-nocase' }, 'Open a case from this flow (Try it) with the same person’s details, and Power Loader finds the case’s own values in the example too, with the page each came from.'),
    st.model && !st.model.ready ? Paragraph({ muted: true, 'data-key': 'fl-doc-example-nomodel' }, 'The on-device privacy model isn’t on, so a name or address that isn’t the case’s may be missed. Check the example for any.') : null,
    st.rows.length
      ? h('ul', { class: 'stack', style: 'gap:6px;margin:0;padding:0;list-style:none', 'data-key': 'fl-doc-ex-rows' }, st.rows.map(row))
      : Paragraph({ muted: true }, 'No values found yet. Add one below, or ask the ✦ AI.'),
    h('div', { class: 'row', style: 'gap:6px' },
      h('label', { class: 'sr', for: addId }, 'Words in the example that are a value'),
      h('input', { id: addId, type: 'text', class: 'sm', style: 'flex:1;min-width:8em', 'data-key': 'fl-doc-ex-add', placeholder: 'Words in the example that are a value' }),
      Button({ size: 's', 'data-key': 'fl-doc-ex-add-find', onclick: () => {
        const text = document.getElementById(addId)?.value || '';
        if (!findText(st.example.segments, text, st.rows)) { announce(text.trim() ? `“${text.trim()}” isn’t in the example, or is already a value` : 'Type the words first'); return; }
        st.extra.push(text.trim());
        find(st, flow);
        render();
      } }, 'Find it')),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
      Button({ variant: 'primary', size: 's', 'data-key': 'fl-doc-ex-make', disabled: !chosen.length, onclick: () => makeTemplate(context, flow, page, st, { replacing, help }) }, `Make the template${chosen.length ? ` (${chosen.length} ${chosen.length === 1 ? 'value' : 'values'})` : ''}`),
      Button({ variant: 'link-magic', size: 's', 'data-key': 'fl-doc-ex-ai', onclick: () => askAi(context, flow, page, st, help) }, '✦ Suggest with AI')));
}

// ✦ The AI's suggestions: the example's words, sent after the redaction preview, and the flow's fields.
async function askAi(context, flow, page, st, help) {
  if (!aiReady(context.data.settings)) { help.toAiSettings(context); return; }
  const lib = help.flowLib(flow);
  await runAi({ ...context, lib }, 'templateFields', { name: st.name, segments: st.example.segments }, async (out) => {
    st.ai = out.values;
    find(st, flow);
    // A value the AI names a field for, that the builder hasn't chosen otherwise, takes it.
    for (const v of out.values) {
      const r = st.rows.find((x) => x.from === 'ai' && rowKey(x) === sameValue(v.text));
      const ch = r && st.choice[rowKey(r)];
      if (ch && !ch.replace) Object.assign(ch, v.replace ? { replace: v.replace } : v.label ? { replace: NEW, label: v.label, type: v.type } : {});
    }
    announce(`The ✦ AI found ${out.values.length} ${out.values.length === 1 ? 'value' : 'values'}. Check each one.`);
    context.act.render();
  });
}

// The template: new fields added, each chosen value's places its placeholder, the rest as the example has them.
async function makeTemplate(context, flow, page, st, { replacing, help }) {
  const chosen = st.rows.filter((r) => st.choice[rowKey(r)]?.replace);
  const left = st.rows.filter((r) => r.personal && !st.choice[rowKey(r)]?.replace);
  const bad = chosen.filter((r) => st.choice[rowKey(r)].replace === NEW && !st.choice[rowKey(r)].label.trim());
  if (bad.length) { announce(`Give the new field for “${bad[0].text}” a name`); return; }
  if (left.length && !await confirmDialog({
    title: 'Keep these in the template?',
    text: `${left.map((r) => `“${r.text}”`).join(', ')} ${left.length === 1 ? 'looks' : 'look'} like a person’s details and ${left.length === 1 ? 'stays' : 'stay'} as written. The template is kept in the flow, and shared with the library when the flow is.`,
    confirm: 'Keep them',
  })) return;
  if (replacing && !await confirmDialog({ title: replacing === 'words' ? 'Use the template instead of the words?' : 'Replace the template?', text: replacing === 'words' ? 'The words written for this document go, and the new template is used.' : `${page.document?.template?.name || 'The template'} is replaced by the one made from the example.`, confirm: 'Make the template' })) return;
  try {
    // The new fields' keys, as addField() gives them on this flow: worked out on a copy first, as the template needs them.
    const trial = structuredClone(flow);
    const keyOf = new Map();
    for (const r of chosen) {
      const ch = st.choice[rowKey(r)];
      if (ch.replace === NEW && !keyOf.has(sameValue(ch.label))) keyOf.set(sameValue(ch.label), addField(trial, { label: ch.label.trim(), type: ch.type }));
    }
    const placeholder = (ch) => (ch.replace === NEW ? `{${keyOf.get(sameValue(ch.label))}}` : ch.replace);
    const bytes = writeTemplate(st.example, chosen.map((r) => ({ occurrences: r.occurrences, replace: placeholder(st.choice[rowKey(r)]) })));
    const { kind, names, merge } = await templateInfo(bytes);
    const name = `${st.name.replace(/\.(docx|dotx|xlsx|xltx)$/i, '')} template${KINDS[kind].ext}`;
    // Anything personal still in it, by the patterns and the case's values: said, not stopped.
    const again = await exampleText(bytes);
    const still = personalLeft(again.segments, { known: st.known, patterns: st.patterns });
    const added = [...keyOf.values()].filter((k) => !flow.fields[k]);
    await help.changePage(context, (f, p) => {
      for (const r of chosen) {
        const ch = st.choice[rowKey(r)];
        if (ch.replace === NEW) addField(f, { label: ch.label.trim(), type: ch.type });
      }
      setDocument(p, { template: { name, kind, data: toBase64(bytes), uses: names, merge } });
    }, `${name} is the template${added.length ? `, with ${added.length} new ${added.length === 1 ? 'field' : 'fields'}: say where ${added.length === 1 ? 'its value comes' : 'their values come'} from` : ''}`);
    st.made = { bytes, name, kind, still };
    context.act.render();
  } catch (e) {
    announce(`Couldn’t make the template: ${describeError(e)}`, { error: true });
  }
}

function madePart(st) {
  return h('div', { class: 'stack', style: 'gap:6px', 'data-key': 'fl-doc-example-made' },
    Paragraph({}, `${st.made.name} is now this step’s template. Download it to check it, or tidy it up in ${KINDS[st.made.kind].app}, and choose it again with Replace.`),
    st.made.still.length ? Paragraph({ class: 'notice warn', 'data-key': 'fl-doc-example-still' }, `Still in it, as written: ${st.made.still.map((x) => `“${x.text}” (${x.where})`).join(', ')}.`) : null,
    h('div', { class: 'row' }, Button({ icon: 'download', size: 's', 'data-key': 'fl-doc-example-download', onclick: async () => {
      try { await saveFile(st.made.name, st.made.bytes, KINDS[st.made.kind].type, { saveAs: true }); } catch (e) { if (!/cancel/i.test(describeError(e))) announce(`Couldn’t save it: ${describeError(e)}`, { error: true }); }
    } }, 'Download the template')),
    h('span', { class: 'muted' }, `The example, ${st.name}, isn’t kept.`));
}
