// A procedure's warnings as shown (display only): warnings of a kind are one line with their count, folded, each one
// still listed under it; a warning met once is shown as it is. The checker (validateProcedure()) still reports each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { groupWarnings, validateProcedure } from '../../extension/lib/procedures.js';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://extension.invalid/sidebar/sidebar.html' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
const { warningList } = await import('../../extension/sidebar/procedures.js');
const { render } = await import('../../extension/vendor/preact/preact.mjs');

// 30 fill steps that name no values (as a converter writes a step that updates a system), and one value no step uses.
const many = () => ({
  schema: 'powerloader-procedure/1',
  id: 'many-warnings',
  name: 'Many warnings',
  systems: [{ id: 'cms', name: 'The case system' }],
  values: [{ id: 'amount', name: 'Amount', type: 'money' }, { id: 'unused', name: 'Unused', type: 'text' }],
  steps: [
    { id: 's0', kind: 'read', system: 'cms', text: 'Read the amount', reads: ['amount'] },
    ...Array.from({ length: 30 }, (_, i) => ({ id: `s${i + 1}`, kind: 'fill', system: 'cms', text: `Update the record ${i + 1}` })),
    { id: 's31', kind: 'fill', system: 'cms', text: 'Record the amount', fills: ['amount'] },
  ],
});

test('the checker still reports every warning on its own', () => {
  const { errors, warnings } = validateProcedure(many());
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 31);
  assert.equal(warnings.filter((w) => /is a fill step that fills no values$/.test(w)).length, 30);
  assert.ok(warnings.includes('Value unused isn\'t used by any step'));
});

test('grouped: one line with its count for the kind met 30 times, and the one met once as it is', () => {
  const groups = groupWarnings(validateProcedure(many()).warnings);
  assert.deepEqual(groups.map((g) => g.text), [
    '30 fill steps don’t name their values yet: they’re named while grounding',
    'Value unused isn\'t used by any step',
  ]);
  assert.equal(groups[0].warnings.length, 30, 'each still there');
  assert.equal(groups[0].warnings[0], 'Step s1 is a fill step that fills no values');
  assert.equal(groups.flatMap((g) => g.warnings).length, 31, 'none lost');
});

test('a kind with no words of its own is grouped under its first warning; differing only in quoted words is one kind', () => {
  const w = (id, quote) => `Step ${id} reads like work away from the computer (“${quote}”): as a read step it waits for a page on a system, so make it other if no system shows it`;
  const groups = groupWarnings([w('s1', 'phone them'), w('s2', 'post a letter'), 'Step s3, answer 1, has a key this version doesn\'t use, "x": it is ignored']);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].text, `2 warnings like this one: ${w('s1', 'phone them')}`);
  assert.equal(groups[1].text, 'Step s3, answer 1, has a key this version doesn\'t use, "x": it is ignored');
  assert.deepEqual(groupWarnings([]), []);
});

test('shown: the group folded with every step under it, the single one as a plain line', () => {
  const el = document.createElement('div');
  render(warningList(validateProcedure(many()).warnings, 'w'), el);
  const lines = [...el.querySelector('ul').children];
  assert.equal(lines.length, 2);
  const folded = el.querySelector('[data-key="w-0"] details');
  assert.ok(folded, 'the group is folded');
  assert.equal(folded.open, false, 'closed at first');
  assert.equal(folded.querySelector('summary').textContent, '30 fill steps don’t name their values yet: they’re named while grounding');
  const steps = [...folded.querySelectorAll('li')].map((li) => li.textContent);
  assert.equal(steps.length, 30, 'every step listed, and reachable by opening it');
  assert.equal(steps[29], 'Step s30 is a fill step that fills no values');
  assert.equal(el.querySelector('[data-key="w-1"] details'), null, 'met once: not folded');
  assert.equal(el.querySelector('[data-key="w-1"]').textContent, 'Value unused isn\'t used by any step');
});
