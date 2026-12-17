// The ✦ actions. Each builds its request as parts for previewBeforeSend() (lib/ai/boundary.js), sends the
// approved payload once (transport retries resend it unchanged), and parses the answer locally against a
// fixed schema. A result that needs another attempt is a new request, previewed again.
/* global browser */
import '../extract.js';
import '../locators.js';
import { complete } from './client.js';
import { previewBeforeSend, restore, restoreText, forget, redactedIn, redactedKinds, redactedNames } from './boundary.js';
import { assertSafeData, review, validate } from './checks.js';
import { cleanHtml, formForPrompt, parseSnapshot } from './snapshot.js';
import { display, TYPES, validateValue } from '../fields.js';
import { PERIOD_CATS } from '../timeline.js';
import { SCHEMA as SCHEMA_2, SCHEMA_3, suggestPatterns } from '../drafts.js';
import { WHEN_IS, whenErrors } from '../journey.js';
import { GUIDANCE_CHARS } from '../procedures.js';

const E = globalThis.PowerLoaderExtract;
export const PURPOSES = {
  extract: { title: '✦ Extract with AI', activity: 'Extract page' },
  form: { title: '✦ Map this form with AI', activity: 'Map form' },
  profile: { title: '✦ Suggest a profile', activity: 'Suggest profile' },
  flowForm: { title: '✦ Work out what this form collects', activity: 'Flow: form fields' },
  read: { title: '✦ Read with AI', activity: 'Read document' },
  readImage: { title: '✦ Read the picture with AI', activity: 'Read picture' },
  flowSteps: { title: '✦ Write the caseworker’s steps', activity: 'Flow: steps' },
  calc: { title: '✦ Ask about these amounts', activity: 'Calculator question' },
  tlFind: { title: '✦ Find periods in the notes', activity: 'Timeline: find periods' },
  tlExplain: { title: '✦ Explain the timeline', activity: 'Timeline: explain' },
  templateFields: { title: '✦ Find the values in the example', activity: 'Flow: template from an example' },
};
const PROMPTS = { extract: 'extract-values', read: 'extract-values', readImage: 'read-image', flowSteps: 'flow-steps', form: 'map-form', profile: 'profile', flowForm: 'flow-form', calc: 'ask-amounts', tlFind: 'find-periods', tlExplain: 'explain-timeline', templateFields: 'template-fields' };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const money = (n) => display({ type: 'money' }, n);
// Case notes as numbered lines, with the date each was written, for the calculator and the timeline.
const notesParts = (notes) => (notes?.length ? [{ id: 'notes', label: 'Case notes', kind: 'text', text: notes.map((n, i) => `[${i + 1}] ${n.date || 'undated'}: ${n.text}`).join('\n') }] : []);

export async function loadPrompt(name) {
  const read = async (n) => {
    const res = await fetch(browser.runtime.getURL(`prompts/${n}.md`));
    if (!res.ok) throw new Error('Could not load packaged AI instructions');
    return res.text();
  };
  const [main, rules] = await Promise.all([read(name), read('placeholders')]);
  // Templates are written as /2 locators: the reference is prompts/locators.md (the old DSL's, dsl.md, is kept for
  // reading old templates only).
  return `${main.replace('{{DSL}}', name === 'profile' ? await read('locators') : '')}\n\n${rules}`;
}

export function parseReply(text) {
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fence ? fence[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI’s answer had no JSON in it');
  const value = JSON.parse(body.slice(start, end + 1));
  assertSafeData(value);
  return value;
}

const fieldList = (lib, keys) => keys.map((k) => ({ key: k, label: lib.fields[k].label, type: lib.fields[k].type || 'text', ...(lib.fields[k].options ? { options: lib.fields[k].options } : {}) }));
// A link pattern is sent instead of the address: the path shape, never the identifiers in it.
const pageShape = (url) => { try { return suggestPatterns(url).urlPattern.replace(/^https?:\/\/[^/]+/, ''); } catch { return ''; } };
// A flow page's address with its host, identifiers already replaced by {…}: a link needs the whole address.
const pageShapeFull = (url) => { try { return /\{/.test(url) ? url.split('?')[0] : suggestPatterns(url).urlPattern; } catch { return ''; } };

// The fields a profile request asks about: the draft's target fields when they're set, else every case field
// (fields people fill in themselves are left out for pages, but a form can have boxes for them).
const wanted = (lib, input, manual = false) => (input.keys?.length ? input.keys.filter((k) => lib.fields[k]) : Object.keys(lib.fields).filter((k) => manual || !lib.fields[k].manual));
// The author's guidance for a flow goes as a part of its own, so it is scanned and previewed like the page.
// A template request holds the page as it is now and at most this many other views of it (lib/ai/tasks.js profile).
export const MAX_VIEWS = 3;
const guidancePart = (input) => (String(input.guidance || '').trim() ? [{ id: 'guidance', label: 'Flow guidance', kind: 'text', text: String(input.guidance).trim().slice(0, 5000) }] : []);
const guidanceLine = (sent) => (sent.guidance ? `Guidance from the flow's author:\n${sent.guidance}\n\n` : '');
// A page drafted from a procedure: the procedure's steps for it and the values to find, with their keys
// (procedureGuidance() in lib/procedures.js). A part of its own, before the guidance, previewed like the rest.
const procedurePart = (input) => (String(input.procedure || '').trim() ? [{ id: 'procedure', label: 'Procedure steps for this page', kind: 'text', text: String(input.procedure).trim().slice(0, GUIDANCE_CHARS) }] : []);
const procedureLine = (sent) => (sent.procedure ? `Procedure steps for this page:\n${sent.procedure}\n\n` : '');
// The fields a condition can compare with "is": "equals", with their options.
const optionsLine = (lib) => {
  const withOptions = Object.entries(lib.fields).filter(([, f]) => Array.isArray(f.options) && f.options.length);
  return withOptions.length ? `\n\nNames with options, for "is": "equals" (the value must be one of the options exactly): ${withOptions.map(([k, f]) => `${k} (${f.label}): ${f.options.map((o) => JSON.stringify(o)).join(', ')}`).join('; ')}` : '';
};
const targetsLine = (input) => (input.targets?.length ? `Target forms: ${input.targets.join(', ')}. Only these forms' fields are listed.\n\n` : '');

/** Build the request for previewBeforeSend(). */
export function buildRequest(purpose, input, { lib, system, maxHtmlChars = 120000 }) {
  const meta = { id: 'meta', label: 'Page title and link shape', kind: 'text', text: `Page title: ${input.title || '(none)'}\nPage link shape: ${pageShape(input.url)}` };
  if (purpose === 'calc') {
    return {
      purpose, title: PURPOSES[purpose].title,
      parts: [
        { id: 'question', label: 'Your question', kind: 'text', text: input.question },
        { id: 'amounts', label: 'The ticked amounts', kind: 'text', text: input.amounts.map((a, i) => `${i + 1}. ${a.date || 'case value'} · ${a.label} · ${money(a.amount)} · ${a.source}`).join('\n') },
        ...notesParts(input.notes),
      ],
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: `Question: ${sent.question}\n\nAmounts:\n${sent.amounts}${sent.notes ? `\n\nCase notes:\n${sent.notes}` : ''}` },
      ],
    };
  }
  if (purpose === 'tlFind') {
    return {
      purpose, title: PURPOSES[purpose].title,
      parts: notesParts(input.notes),
      compose: (sent) => [{ role: 'system', content: system }, { role: 'user', content: `Case notes:\n${sent.notes}` }],
    };
  }
  if (purpose === 'tlExplain') {
    return {
      purpose, title: PURPOSES[purpose].title,
      parts: [{ id: 'summary', label: 'The timeline summary', kind: 'text', text: input.summary }, ...notesParts(input.notes)],
      compose: (sent) => [{ role: 'system', content: system }, { role: 'user', content: `Timeline:\n${sent.summary}${sent.notes ? `\n\nCase notes:\n${sent.notes}` : ''}` }],
    };
  }
  if (purpose === 'extract' || purpose === 'read') {
    const keys = input.keys;
    return {
      purpose, title: PURPOSES[purpose].title,
      parts: [meta, { id: 'text', label: input.label || 'Page text', kind: 'text', text: input.text }],
      schema: Object.fromEntries(keys.map((k) => [k, lib.fields[k].accepts || []])),
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: `Case fields:\n${JSON.stringify(fieldList(lib, keys))}\n\n${sent.meta}\n\nText:\n${sent.text}` },
      ],
    };
  }
  if (purpose === 'readImage') {
    // The picture goes as it is: the preview shows it and won't send it until the caseworker says they understand.
    const keys = input.keys;
    return {
      purpose, title: PURPOSES.readImage.title,
      parts: [
        { id: 'meta', label: 'Name of the picture', kind: 'text', text: `Picture: ${input.title || 'Picture'}` },
        { id: 'image', label: 'The picture, sent as it is', kind: 'image', url: input.image, width: input.width, height: input.height },
      ],
      schema: Object.fromEntries(keys.map((k) => [k, lib.fields[k].accepts || []])),
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: [
          { type: 'text', text: `Case fields:\n${JSON.stringify(fieldList(lib, keys))}\n\n${sent.meta}\n\nRead the values from this picture.` },
          { type: 'image_url', image_url: { url: sent.image } },
        ] },
      ],
    };
  }
  if (purpose === 'templateFields') {
    // The example's words, a numbered line for each paragraph or cell, and the flow's fields: keys, labels, types.
    const known = Object.entries(lib.fields).map(([key, f]) => ({ key, label: f.label, type: f.type || 'text' }));
    return {
      purpose, title: PURPOSES.templateFields.title,
      parts: [{ id: 'example', label: `The example: ${input.name || 'its words'}`, kind: 'text', text: input.segments.map((x, i) => `[${i + 1}] ${x.text}`).join('\n') }],
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: `Fields the flow has:\n${JSON.stringify(known)}\n\nField types: ${TYPES.join(', ')}\n\nThe example:\n${sent.example}` },
      ],
    };
  }
  if (purpose === 'flowSteps') {
    // Page names and link shapes, the fields' names, and the author's guidance. Never a page's content.
    const pages = input.pages.map((p, i) => `${i + 1}. id ${p.id} · ${p.role} · ${p.name}${p.url ? ` · ${pageShapeFull(p.url)}` : ''}`).join('\n');
    return {
      purpose, title: PURPOSES.flowSteps.title,
      parts: [...guidancePart(input), { id: 'pages', label: 'The flow’s pages: names and link shapes', kind: 'text', text: pages }],
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: `${guidanceLine(sent)}Pages, in the order the caseworker takes them:\n${sent.pages}\n\nNames a link can use: {ref} (the case reference)${Object.keys(lib.fields).length ? `, ${Object.entries(lib.fields).map(([k, f]) => `{${k}} (${f.label})`).join(', ')}` : ''}${optionsLine(lib)}` },
      ],
    };
  }
  if (purpose === 'form') {
    return {
      purpose, title: PURPOSES.form.title,
      parts: [meta, { id: 'form', label: 'Form boxes: labels and options, not what’s typed in', kind: 'text', text: JSON.stringify(formForPrompt(input.form), null, 1) }],
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: `${targetsLine(input)}Case fields:\n${JSON.stringify(fieldList(lib, wanted(lib, input, true)))}\n\n${sent.meta}\n\nForm:\n${sent.form}` },
      ],
    };
  }
  if (purpose === 'flowForm') {
    const known = Object.entries(lib.fields).map(([key, f]) => ({ key, label: f.label, type: f.type || 'text', ...(typeof f.each === 'string' ? { oneForEach: f.each } : {}) }));
    return {
      purpose, title: PURPOSES.flowForm.title,
      parts: [...procedurePart(input), ...guidancePart(input), meta, { id: 'form', label: 'Form boxes: labels and options, not what’s typed in', kind: 'text', text: JSON.stringify(formForPrompt(input.form), null, 1) }],
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: `${procedureLine(sent)}${guidanceLine(sent)}Fields the flow already has (reuse these keys when a box means the same):\n${JSON.stringify(known)}\n\nField types: ${TYPES.join(', ')}\n\n${sent.meta}\n\nForm:\n${sent.form}` },
      ],
    };
  }
  if (purpose === 'profile') {
    const doc = parseSnapshot(input.html, input.document);
    // A long page is shortened keeping what has a label of the values asked for (snapshot.js shortenRuns()).
    const keep = { keep: wanted(lib, input).map((k) => lib.fields[k].label) };
    const cleaned = cleanHtml(doc, maxHtmlChars, keep);
    // The same page as the person let it be seen before, with another of its tabs or parts open: each as it was
    // then (seen: what the look showed them), reduced the same way, so a template can read values across views.
    const views = (Array.isArray(input.views) ? input.views : []).filter((v) => typeof v?.html === 'string').slice(0, MAX_VIEWS)
      .map((v, i) => ({ id: `view${i + 1}`, label: `The same page, another view you let in (${Number.isFinite(v.at) ? `at ${new Date(v.at).toTimeString().slice(0, 5)}` : i + 1})`, kind: 'html', text: cleanHtml(parseSnapshot(v.html, input.document), maxHtmlChars, keep).html }));
    return {
      purpose, title: PURPOSES.profile.title, doc,
      parts: [...procedurePart(input), ...guidancePart(input), meta, { id: 'html', label: 'Reduced page HTML (shown as it will be sent)', kind: 'html', text: cleaned.html }, ...views],
      truncated: cleaned.truncated,
      compose: (sent) => [
        { role: 'system', content: system },
        { role: 'user', content: `${procedureLine(sent)}${guidanceLine(sent)}${targetsLine(input)}Case fields:\n${JSON.stringify(fieldList(lib, wanted(lib, input)))}\n\n${sent.meta}\n${cleaned.truncated ? 'The HTML was cut short.\n' : ''}\nHTML:\n${sent.html}${views.map((v, i) => `\n\nThe same page with another of its tabs or parts open (view ${i + 1}):\n${sent[v.id]}`).join('')}` },
      ],
    };
  }
  throw new Error('Unknown AI action');
}

// How the AI says a box takes its value (lib/fill.js ruleValue()), as the reply gives it: a part or a rounding rule
// by name, or a map of a field's choices to the box's words. Whether it fits the field is checked by the flow
// (lib/flows.js applyFormAnswer()); a map's words never hold a placeholder.
function answerRule(f) {
  if (globalThis.PowerLoaderExtract.FILL_PARTS.includes(f.part)) return { part: f.part };
  if (globalThis.PowerLoaderExtract.ROUNDS.includes(f.round)) return { round: f.round };
  if (f.map && typeof f.map === 'object' && !Array.isArray(f.map)) {
    const map = Object.entries(f.map).filter(([k, v]) => typeof v === 'string' && k.trim() && v.trim() && !/redacted:/i.test(k + v)).slice(0, 40).map(([k, v]) => [k.trim().slice(0, 200), v.trim().slice(0, 200)]);
    if (map.length) return { map: Object.fromEntries(map) };
  }
  return {};
}

// A condition the AI proposed, as a flow keeps it, or null: one condition on its own, more as a list of at most
// 5, each { field, is: 'missing' | 'present' } or { field, is: 'equals', value } with value one of
// the field's options, as whenErrors() checks them.
const stepWhen = (w, fields) => {
  const list = Array.isArray(w) ? w : w ? [w] : [];
  if (!list.length) return null;
  const clean = list.map((c) => (c && typeof c === 'object' && typeof c.field === 'string' && WHEN_IS.includes(c.is)
    ? { field: c.field, is: c.is, ...(c.is === 'equals' ? { value: c.value } : {}) } : null));
  if (clean.some((c) => !c)) return null;
  const when = clean.length === 1 ? clean[0] : clean;
  return whenErrors(when, fields).length ? null : when;
};

/**
 * Parse an answer. extract → { rows: [{ key, value, quote, ok, error, problems }] } after the strict restore;
 * form → { fields: { box: key }, dropped }; profile → { name, fields, sample, problems, dropped }.
 * Placeholders are never restored into selectors: a field whose selector holds one is dropped.
 */
const placeholderIn = (str) => /redacted:/i.test(str);

export function parseAnswer(purpose, payload, text, { lib, request, input }) {
  const reply = parseReply(text);
  const free = (str) => { const r = restoreText(payload, str); return { text: r.ok ? r.value : '', bad: r.bad }; };
  if (purpose === 'calc') {
    const answer = free(typeof reply.answer === 'string' ? reply.answer.slice(0, 2000) : '');
    const items = [...new Set((Array.isArray(reply.items) ? reply.items : []).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= input.amounts.length).map((n) => input.amounts[n - 1].id);
    return { answer: answer.text, problems: answer.bad, items };
  }
  if (purpose === 'tlFind') {
    const out = [];
    for (const p of Array.isArray(reply.periods) ? reply.periods.slice(0, 20) : []) {
      const note = input.notes[Number(p?.note) - 1];
      if (!note || !ISO.test(p.start || '') || (p.end != null && !ISO.test(p.end)) || (p.end && p.end < p.start)) continue;
      const label = free(String(p.label || '').slice(0, 80));
      const quote = free(String(p.quote || '').slice(0, 300));
      const why = free(String(p.why || '').slice(0, 300));
      // A period whose words can't be restored exactly is dropped, never shown half-filled.
      if (!label.text || label.bad.length || quote.bad.length) continue;
      out.push({ label: label.text, cat: PERIOD_CATS.includes(p.category) ? p.category : 'Other', start: p.start, end: p.end || null, approx: !!p.approx,
        quote: quote.text, why: why.text, clipId: note.clipId, noteDate: note.date || null });
    }
    return { periods: out };
  }
  if (purpose === 'tlExplain') {
    const r = free(typeof reply.explanation === 'string' ? reply.explanation.slice(0, 3000) : '');
    return { explanation: r.text, problems: r.bad };
  }
  if (purpose === 'templateFields') {
    // Each value as the example has it, placeholders restored here; a field of the flow, or a new one to add.
    // One whose words can't be restored exactly is dropped, never shown half-filled.
    const values = [];
    for (const v of (Array.isArray(reply.values) ? reply.values : []).slice(0, 100)) {
      const text = free(String(v?.text || '').slice(0, 300));
      if (!text.text.trim() || text.bad.length) continue;
      const why = free(String(v?.why || '').slice(0, 120));
      const key = typeof v?.key === 'string' && (v.key === 'ref' || Object.hasOwn(lib.fields, v.key)) ? v.key : '';
      const label = !key && typeof v?.label === 'string' ? free(v.label.slice(0, 60)) : null;
      values.push({ text: text.text, replace: key ? `{${key}}` : '', ...(label && label.text.trim() && !label.bad.length ? { label: label.text.trim(), type: TYPES.includes(v.type) ? v.type : 'text' } : {}), why: why.bad.length ? '' : why.text });
    }
    return { values, notes: typeof reply.notes === 'string' ? free(reply.notes.slice(0, 500)).text : '' };
  }
  if (purpose === 'flowSteps') {
    const ids = new Map(input.pages.map((p) => [p.id, p]));
    const vars = new Set(['ref', ...Object.keys(lib.fields)]);
    const steps = [];
    for (const st of (Array.isArray(reply.steps) ? reply.steps : []).slice(0, 40)) {
      const page = ids.get(st?.page);
      if (!page) continue;
      const text = free(String(st.text || '').slice(0, 3000));
      if (text.bad.length) continue;
      const links = [];
      for (const l of (Array.isArray(st.links) ? st.links : []).slice(0, 6)) {
        const label = free(String(l?.label || '').slice(0, 80));
        const to = ids.has(l?.to) ? l.to : '';
        const url = typeof l?.url === 'string' ? l.url.trim().slice(0, 2000) : '';
        // An address is used only if it's a web address with no placeholder in it, and every {name} is known.
        const names = [...url.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((m) => m[1]);
        const urlOk = url && /^https?:\/\//.test(url) && !placeholderIn(url) && names.every((n) => vars.has(n));
        if (label.bad.length || (!urlOk && !to)) continue;
        links.push({ label: label.text, url: urlOk ? url : '', to });
      }
      // An "only if" in the guidance, as a condition: missing, present or equals on a known name, or a list of
      // them that must all hold. Anything whenErrors() refuses is dropped; the step's words are kept.
      const when = stepWhen(st.when, lib.fields);
      steps.push({ page: page.id, text: text.text, links, ...(when ? { when } : {}) });
    }
    return { steps, notes: typeof reply.notes === 'string' ? free(reply.notes.slice(0, 500)).text : '' };
  }
  if (purpose === 'extract' || purpose === 'read' || purpose === 'readImage') {
    const values = reply.values && typeof reply.values === 'object' ? reply.values : {};
    const { values: restored, problems } = restore(payload, values, request.schema);
    const rows = Object.entries(restored).filter(([k]) => lib.fields[k]).map(([key, v]) => {
      const bad = problems.find((p) => p.field === key)?.bad || [];
      const raw = typeof v === 'object' ? v.value : v;
      const check = raw ? validateValue(lib.fields[key], raw) : { ok: false, error: 'Empty' };
      return { key, value: check.ok ? check.value : String(raw || ''), quote: typeof v === 'object' ? v.quote || '' : '', ok: !bad.length && check.ok, error: bad.length ? 'Couldn’t restore a placeholder, so this was left empty' : check.ok ? null : check.error, bad };
    });
    return { rows, notes: typeof reply.notes === 'string' ? reply.notes.slice(0, 500) : '', ...(purpose === 'readImage' && typeof reply.text === 'string' ? { text: reply.text.slice(0, 20000) } : {}) };
  }
  const placeholder = /redacted:/i;
  if (purpose === 'form') {
    const boxes = new Set([...(input.form.controls || []), ...(input.form.groups || []).flatMap((g) => g.controls)].map((c) => c.selector));
    const fields = {};
    const dropped = [];
    for (const [box, key] of Object.entries(reply.fields || {})) {
      if (boxes.has(box) && lib.fields[key] && (!input.keys?.length || input.keys.includes(key)) && !placeholder.test(box + key)) fields[box] = key;
      else dropped.push(box);
    }
    return { fields, dropped, notes: typeof reply.notes === 'string' ? reply.notes.slice(0, 500) : '' };
  }
  if (purpose === 'flowForm') {
    // Only boxes that are on the form, keys and labels with no placeholder in them. Types are checked by the flow.
    const boxes = new Set([...(input.form.controls || []), ...(input.form.groups || []).flatMap((g) => g.controls)].map((c) => c.selector));
    const fields = [];
    const dropped = [];
    for (const f of (Array.isArray(reply.fields) ? reply.fields : []).slice(0, 80)) {
      const box = typeof f?.box === 'string' ? f.box : '';
      const label = typeof f?.label === 'string' ? f.label.trim().slice(0, 80) : '';
      if (!boxes.has(box) || !label || placeholder.test(box + label + (f.key || ''))) { dropped.push(box || '?'); continue; }
      fields.push({ box, label, key: typeof f.key === 'string' ? f.key : '', type: TYPES.includes(f.type) ? f.type : 'text', required: f.required !== false, typed: !!f.typed, ...answerRule(f) });
    }
    // The heading that tells this page of a form from its others at the same address: words of the form, never a
    // placeholder.
    const formPage = typeof reply.formPage === 'string' && reply.formPage.trim() && !placeholder.test(reply.formPage) ? reply.formPage.trim().slice(0, 80) : '';
    return { name: free(String(reply.name || '').slice(0, 60)).text, fields, dropped, ...(formPage ? { formPage } : {}), notes: typeof reply.notes === 'string' ? reply.notes.slice(0, 500) : '' };
  }
  if (purpose === 'profile') {
    const fields = {};
    const dropped = [];
    for (const [key, spec] of Object.entries(reply.fields || {})) {
      // A value in parts ({ $parts, $join, $filter }: pounds and pence apart) is read by /3; any other is a locator.
      const parts = spec && typeof spec === 'object' && !Array.isArray(spec) && Array.isArray(spec.$parts);
      const schema = parts ? SCHEMA_3 : SCHEMA_2;
      // A locator that doesn't read (lib/locators.js) is left out alone: the others are still used.
      const reads = (typeof spec === 'string' || parts) && !E.validateProfile({ schema, name: 'x', match: ['https://example.invalid/*'], fields: { [key]: spec } }).length;
      // Nor is one that finds things by a generated name (a hashed class, a counter id): it breaks when the site
      // is next updated. The page it was given has none, so one here was made up or copied from the wrong place.
      const texts = parts ? [...spec.$parts, spec.$join || '', spec.$filter || ''] : [spec];
      const made = reads && (parts ? spec.$parts : [spec]).some((t) => globalThis.PowerLoaderLocators.generatedIn(t).length > 0);
      if (lib.fields[key] && (!input.keys?.length || input.keys.includes(key)) && reads && !made && !texts.some((t) => placeholder.test(t))) fields[key] = spec;
      else dropped.push(key);
    }
    const profile = validate({ schema: E.v3Uses({ fields }).length ? SCHEMA_3 : SCHEMA_2, name: String(reply.name || input.title || 'Suggested profile').slice(0, 60), match: ['https://example.invalid/*'], fields });
    const out = E.extract(request.doc, profile, { baseUrl: input.url });
    return { name: profile.name, fields, dropped, sample: out.data, problems: review(out.data, out.diagnostics), notes: typeof reply.notes === 'string' ? reply.notes.slice(0, 500) : '' };
  }
  throw new Error('Unknown AI action');
}

/**
 * Run a ✦ action end to end. Resolves null when the caseworker cancels the preview.
 * context: (parts) => what the boundary needs for those parts (known values, patterns, model spans, settings).
 */
export async function runTask(purpose, input, { lib, context, config, signal, completeFn = complete, onSent, present = null }) {
  const system = await loadPrompt(PROMPTS[purpose]);
  const request = buildRequest(purpose, input, { lib, system, maxHtmlChars: config?.maxHtmlChars });
  // The context depends on the request: the on-device model scans every part that will be sent.
  // present: another way to show the preview (the assistant's template request, shown on the page: sidebar/look.js).
  const payload = await previewBeforeSend(request, await context(request.parts), { present });
  if (!payload) return null;
  onSent?.(payload);
  try {
    let text;
    for (let attempt = 1; ; attempt++) {
      try { text = await completeFn(payload, config, { signal }); break; } catch (e) {
        // Transport retries resend the same approved payload; they never rebuild it.
        if (!e.retryable || attempt >= 3 || signal?.aborted) throw e;
        await new Promise((r) => setTimeout(r, attempt * 400));
      }
    }
    return { payload, redacted: redactedIn(payload), redactedNames: redactedNames(payload), redactedKinds: redactedKinds(payload), ...parseAnswer(purpose, payload, text, { lib, request, input }) };
  } finally { forget(payload); }
}
