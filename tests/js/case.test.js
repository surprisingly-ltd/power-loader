import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoLibrary, extractDemo } from './helpers/library.js';
import {
  addClip, caseKeys, caseText, clipDependents, clipFromExtract, clipImpact, conflictKeys, decide, excludeValue,
  fieldState, fillStale, formProgress, identityWarnings, markSubmitted, neededBy, newCase, notNeededKeys, removeClip,
  setManual, unmarkSubmitted,
} from '../../extension/lib/case.js';
import { validateValue, checkRules } from '../../extension/lib/fields.js';

const lib = demoLibrary();
const clip = (page, profileId) => {
  const { profile, res } = extractDemo(lib, page, profileId);
  return clipFromExtract(lib, profile, res, { capturedAt: '2026-10-19T10:00:00Z' });
};
const maria = () => clip('client-1042.html', 'cm/client-record');
const rent = () => clip('rent-account-1042.html', 'harbour-homes/rent-account');
const employment = () => clip('employment-1042.html', 'biv/employment');
const david = () => clip('client-2077.html', 'cm/client-record');

test('a case starts only from library forms and pins their versions', () => {
  assert.throws(() => newCase(lib, []), /at least one form/);
  assert.throws(() => newCase(lib, ['nope']), /isn’t in the library/);
  const c = newCase(lib, ['hsr', 'dhp'], { ref: ' CM-1 ' });
  assert.deepEqual(c.forms, [{ id: 'hsr', version: 'v4' }, { id: 'dhp', version: 'v2' }]);
  assert.equal(c.library.commit, lib.commit);
  assert.equal(c.ref, 'CM-1');
  assert.match(c.id, /^case-[0-9a-f]{6}$/);
  assert.ok(caseKeys(c, lib).includes('landlord') && caseKeys(c, lib).includes('phone'));
  assert.deepEqual(neededBy(c, lib, 'phone'), ['hsr']);
  assert.deepEqual(neededBy(c, lib, 'firstName'), ['hsr', 'dhp']);
});

test('clips agree across formats and disagreements become conflicts', () => {
  const c = newCase(lib, ['hsr', 'dhp']);
  const first = addClip(c, lib, maria());
  assert.ok(first.added.includes('firstName'));
  const second = addClip(c, lib, rent());
  assert.deepEqual(second.conflicts, ['phone']);
  assert.ok(second.agreed.includes('postcode') && second.agreed.includes('address'));
  assert.equal(second.records, 11);
  assert.equal(fieldState(c, lib, 'monthlyRent').value, '725.00');
  assert.deepEqual(conflictKeys(c, lib), ['phone']);
});

test('a decision reopens when the candidates it chose between change', () => {
  const c = newCase(lib, ['hsr']);
  addClip(c, lib, maria());
  addClip(c, lib, rent());
  decide(c, lib, 'phone', '07700 900456');
  assert.equal(fieldState(c, lib, 'phone').status, 'resolved');
  const third = { ...maria(), source: 'manual-note', values: { phone: '07700 900999' } };
  addClip(c, lib, third);
  const st = fieldState(c, lib, 'phone');
  assert.equal(st.status, 'conflict');
  assert.equal(st.reopened, true);
  assert.equal(st.previous, '07700 900456');
});

test('re-clipping keeps exclusions unless the value changed', () => {
  const c = newCase(lib, ['hsr']);
  const { clipId } = addClip(c, lib, maria());
  excludeValue(c, clipId, 'email');
  excludeValue(c, clipId, 'phone');
  const again = maria();
  again.values.phone = '07700 111111';
  addClip(c, lib, again);
  assert.equal(c.clips.length, 1);
  assert.equal(c.clips[0].revision, 2);
  assert.deepEqual(c.excluded, [`${clipId}:email`]);
});

test('identity check flags another person, but not a name spelt differently', () => {
  const c = newCase(lib, ['hsr', 'dhp']);
  addClip(c, lib, maria());
  const emp = addClip(c, lib, employment());
  assert.deepEqual(emp.identity, []);
  const other = addClip(c, lib, david());
  assert.ok(other.identity.includes('dob') && other.identity.includes('nino'));
  assert.equal(identityWarnings(c).length, 1);
});

test('ready to fill needs valid values and library rules, not just presence', () => {
  const c = newCase(lib, ['dhp']);
  addClip(c, lib, maria());
  addClip(c, lib, rent());
  addClip(c, lib, employment());
  setManual(c, 'reason', 'Arrears after sickness');
  decide(c, lib, 'lastName', 'Kowalska');
  let p = formProgress(c, lib, 'dhp', '2026-10-19');
  assert.equal(p.ready, true, JSON.stringify(p));
  setManual(c, 'monthlyRent', 'seven hundred');
  p = formProgress(c, lib, 'dhp', '2026-10-19');
  assert.equal(p.ready, false);
  assert.deepEqual(p.invalid, ['monthlyRent']);
  assert.equal(fieldState(c, lib, 'monthlyRent').error, 'Not an amount of money');
  setManual(c, 'monthlyRent', '');
  setManual(c, 'tenancyStart', '2027-01-01');
  p = formProgress(c, lib, 'dhp', '2026-10-19');
  assert.deepEqual(p.rules.map((r) => r.message), ['The tenancy start must be before today']);
  assert.equal(p.ready, false);
});

test('"Wrong person" removal clears everything that depends on the clip and flags fills', () => {
  const c = newCase(lib, ['hsr']);
  addClip(c, lib, maria());
  const { clipId } = addClip(c, lib, david());
  decide(c, lib, 'firstName', 'David');
  setManual(c, 'nino', 'QQ987654A');
  c.workings.push({ id: 'w1', title: 'Arrears', text: '…', uses: [clipId] });
  c.aiPeriods.push({ id: 'p1', clipId, accepted: true });
  c.filled.hsr = { at: 'now', items: [{ box: '#firstName', key: 'firstName', value: 'David', clips: [clipId] }] };
  const deps = clipDependents(c, lib, clipId);
  assert.deepEqual(deps.choices, ['firstName']);
  assert.deepEqual(deps.manual, ['nino']);
  assert.deepEqual(deps.workings, ['w1']);
  assert.deepEqual(deps.filled, ['hsr']);
  assert.ok(clipImpact(c, lib, clipId).conflictsGone.includes('dob'));
  removeClip(c, lib, clipId, { clearDependents: true });
  assert.equal(c.manual.nino, undefined);
  assert.equal(c.resolved.firstName, undefined);
  assert.equal(c.workings.length, 0);
  assert.equal(c.aiPeriods[0].dismissed, true);
  assert.equal(c.filled.hsr.stale.reason, 'removed');
  assert.equal(fieldState(c, lib, 'firstName').value, 'Maria');
  assert.deepEqual(conflictKeys(c, lib), []);
});

test('a fill is stale when the case no longer holds what was filled', () => {
  const c = newCase(lib, ['hsr']);
  addClip(c, lib, maria());
  c.filled.hsr = { at: 'now', items: [{ box: '#phone', key: 'phone', value: '07700 900123', clips: [] }] };
  assert.equal(fillStale(c, lib, 'hsr'), null);
  setManual(c, 'phone', '07700 900456');
  assert.deepEqual(fillStale(c, lib, 'hsr'), { reason: 'changed', keys: ['phone'] });
});

test('observed submissions are not downgraded to reported', () => {
  const c = newCase(lib, ['hsr', 'dhp']);
  markSubmitted(c, 'dhp', { how: 'observed', ref: 'DHP-20417', at: 't1' });
  markSubmitted(c, 'dhp', { how: 'reported', at: 't2' });
  assert.deepEqual(c.submitted.dhp, { at: 't1', how: 'observed', ref: 'DHP-20417' });
  unmarkSubmitted(c, 'dhp');
  assert.ok(c.submitted.dhp);
  markSubmitted(c, 'hsr', { how: 'reported', at: 't3' });
  unmarkSubmitted(c, 'hsr');
  assert.equal(c.submitted.hsr, undefined);
});

test('case text shows conflicts and sources', () => {
  const c = newCase(lib, ['hsr']);
  addClip(c, lib, maria());
  addClip(c, lib, rent());
  const text = caseText(c, lib);
  assert.match(text, /Telephone: CONFLICT: 07700 900123 \/ 07700 900456/);
  assert.match(text, /First name: Maria {2}\[http:\/\/localhost:8787\/demo\/client-1042\.html, http:\/\/localhost:8787\/demo\/rent-account-1042\.html\]/);
});

test('field validators and rules', () => {
  const v = (type, value, extra = {}) => validateValue({ type, ...extra }, value);
  assert.deepEqual(v('date', '14/07/1986'), { ok: true, value: '1986-07-14' });
  assert.equal(v('date', '31/02/2026').ok, false);
  assert.deepEqual(v('money', '£1,245.6'), { ok: true, value: '1245.60' });
  assert.equal(v('nino', 'QQ 12 34 56 C').ok, true);
  assert.equal(v('nino', 'QQ 12 34 56').ok, false);
  assert.deepEqual(v('postcode', 'ns14ab'), { ok: true, value: 'NS1 4AB' });
  assert.equal(v('phone', '07700 900123').ok, true);
  assert.deepEqual(validateValue({ options: ['Low', 'High'] }, 'high'), { ok: true, value: 'High' });
  assert.equal(validateValue({ options: ['Low', 'High'] }, 'Medium').ok, false);
  // A choice with nothing to choose from (a procedure's value named only as a choice): what is there, as written.
  assert.deepEqual(validateValue({ type: 'choice' }, 'Accepted'), { ok: true, value: 'Accepted' });
  assert.deepEqual(checkRules([{ field: 'a', before: 'b', message: 'A first' }], { a: '2026-02-01', b: '2026-01-01' }, '2026-10-19'), [{ field: 'a', keys: ['a', 'b'], message: 'A first' }]);
  assert.deepEqual(checkRules([{ field: 'a', before: 'b' }], { a: '2026-02-01' }, '2026-10-19'), []);
});

test('rules on an amount (below, above) are compared as numbers, equals as values are; the default message names the field', async () => {
  const { ruleErrors } = await import('../../extension/lib/fields.js');
  const { validateForm } = await import('../../extension/lib/library.js');
  const fields = { claim: { label: 'Claim amount', type: 'money' }, people: { label: 'People in the home', type: 'number' }, risk: { label: 'Risk level', options: ['Low', 'High'] }, name: { label: 'Name' }, start: { label: 'Start', type: 'date' }, end: { label: 'End', type: 'date' } };
  const msgs = (rules, values) => checkRules(rules, values, '2026-10-19', fields).map((r) => r.message);
  const below = [{ field: 'claim', below: 100000 }];
  // Either side of the limit and at it: below and above are strict.
  assert.deepEqual(msgs(below, { claim: '99999.99' }), []);
  assert.deepEqual(msgs(below, { claim: '100000.00' }), ['Claim amount must be less than 100,000.00']);
  assert.deepEqual(msgs(below, { claim: '100000.01' }), ['Claim amount must be less than 100,000.00']);
  // As numbers: as strings, "99.00" would be more than "100000.00".
  assert.deepEqual(msgs(below, { claim: '99.00' }), []);
  assert.deepEqual(msgs([{ field: 'claim', above: 100 }], { claim: '99.00' }), ['Claim amount must be more than 100.00']);
  assert.deepEqual(msgs([{ field: 'claim', above: 100 }], { claim: '100.00' }), ['Claim amount must be more than 100.00']);
  assert.deepEqual(msgs([{ field: 'claim', above: 100 }], { claim: '1000.00' }), []);
  assert.deepEqual(msgs([{ field: 'people', above: 1 }, { field: 'people', below: 12 }], { people: '12' }), ['People in the home must be less than 12']);
  assert.deepEqual(msgs([{ field: 'people', below: 2.5 }], { people: '2.5' }), ['People in the home must be less than 2.5']);
  assert.deepEqual(msgs([{ field: 'people', above: 9 }], { people: '10' }), [], '"10" is more than 9, though it sorts before it as text');
  // equals: case and spaces don't count, as values are compared everywhere.
  assert.deepEqual(msgs([{ field: 'risk', equals: 'High' }], { risk: 'High' }), []);
  assert.deepEqual(msgs([{ field: 'name', equals: 'Harbour  Homes' }], { name: 'harbour homes' }), []);
  assert.deepEqual(msgs([{ field: 'risk', equals: 'High' }], { risk: 'Low' }), ['Risk level must be High']);
  // A rule's own message; the keys it marks; a missing value skipped.
  assert.deepEqual(checkRules([{ field: 'claim', below: 10, message: 'Ask a manager' }], { claim: '20.00' }, '2026-10-19', fields), [{ field: 'claim', keys: ['claim'], message: 'Ask a manager' }]);
  assert.deepEqual(msgs([...below, { field: 'risk', equals: 'High' }, { field: 'people', above: 1 }], {}), []);
  // The dates' default messages name the fields too.
  assert.deepEqual(msgs([{ field: 'end', after: 'start' }, { field: 'start', before: 'today' }], { start: '2026-11-01', end: '2026-10-01' }), ['End must be after Start', 'Start must be before today']);
  // Without the definitions, the keys.
  assert.deepEqual(checkRules(below, { claim: '100000.00' }, '2026-10-19').map((r) => r.message), ['claim must be less than 100,000']);

  // ruleErrors() and validateForm(): each kind's value checked; below and above a number on money or number;
  // equals a string, one of the options if the field has them. Other keys and a message that isn't text ignored.
  for (const r of [{ field: 'claim', below: 100000, message: 'm' }, { field: 'people', above: 0 }, { field: 'risk', equals: 'High' }, { field: 'name', equals: 'x' }, { field: 'start', before: 'today' }, { field: 'end', after: 'start' },
    { field: 'claim', below: 1000, above: 0 }, { field: 'end', after: 'start', before: 'today' }, { field: 'start', before: 'today', id: 'r1' }, { field: 'claim', below: 1, message: 2 }]) assert.deepEqual(ruleErrors(r, fields), [], JSON.stringify(r));
  const bad = (r, re) => assert.match(ruleErrors(r, fields).join('; '), re, JSON.stringify(r));
  bad({ field: 'name', below: 5 }, /"below" is for money and number fields, and name is text/);
  bad({ field: 'start', above: 5 }, /"above" is for money and number fields, and start is date/);
  bad({ field: 'risk', below: 5 }, /and risk is choice/);
  bad({ field: 'claim', below: '100000' }, /"below" must be a number/);
  bad({ field: 'claim', above: Infinity }, /"above" must be a number/);
  bad({ field: 'claim', below: NaN }, /"below" must be a number/);
  bad({ field: 'claim', below: 10, above: 'x' }, /^"above" must be a number$/);
  bad({ field: 'risk', equals: 1 }, /"equals" must be a string/);
  bad({ field: 'risk', equals: 'Severe' }, /"equals": "Severe" isn’t one of risk’s options \(Low, High\)/);
  bad({ field: 'risk', equals: 'high' }, /isn’t one of risk’s options/);
  bad({ field: 'claim' }, /must be \{ field/);
  bad({ field: 'claim', under: 1 }, /must be \{ field/);
  bad({ field: 'nope', below: 1 }, /must be \{ field/);
  bad(null, /must be \{ field/);
  bad({ field: 'start', before: 'nope' }, /"before" must be a field or "today"/);
  // Names that every object has aren't fields.
  bad({ field: 'constructor', below: 1 }, /must be \{ field/);
  bad({ field: '__proto__', equals: 'x' }, /must be \{ field/);
  bad({ field: 'start', before: 'constructor' }, /"before" must be a field or "today"/);
  bad({ field: 'start', after: '__proto__' }, /"after" must be a field or "today"/);
  assert.deepEqual(checkRules([{ field: 'constructor', below: 1 }, { field: 'start', before: 'constructor' }], { start: '2026-01-01' }, '2026-10-19', fields), []);
  const form = (rules) => validateForm({ id: 'f', name: 'F', version: 'v1', fields: [{ key: 'claim' }], rules }, fields);
  assert.deepEqual(form([{ field: 'claim', below: 100000 }, { field: 'risk', equals: 'High' }]), []);
  // Shapes libraries have today still load: an extra key, and a date between two bounds.
  assert.deepEqual(form([{ field: 'start', before: 'today', id: 'r1' }, { field: 'start', before: 'today', after: 'end' }]), []);
  assert.deepEqual(form([{ field: 'claim', below: 100000 }, { field: 'name', above: 1 }, { field: 'claim' }]), ['rules[1]: "above" is for money and number fields, and name is text', 'rules[2] must be { field, before | after | below | above | equals, message? }']);
  // More than one kind: each checked, each its own problem.
  assert.deepEqual(msgs([{ field: 'claim', above: 10, below: 100 }], { claim: '5.00' }), ['Claim amount must be more than 10.00']);
  assert.deepEqual(msgs([{ field: 'claim', above: 10, below: 100 }], { claim: '50.00' }), []);
  assert.deepEqual(msgs([{ field: 'end', after: 'start', before: 'today' }], { start: '2026-12-01', end: '2026-11-01' }), ['End must be before today', 'End must be after Start']);
  // A message that isn't text: the default.
  assert.deepEqual(msgs([{ field: 'claim', below: 10, message: 2 }], { claim: '20.00' }), ['Claim amount must be less than 10.00']);
});

// ------------------------------------------------------------------ a clip's line, worked out now

test('a clip’s line is worked out from the case now: matched, new, used, overridden and conflicts', async () => {
  const { clipTally, clipValueState, addTallies } = await import('../../extension/lib/case.js');
  const c = newCase(lib, ['hsr', 'dhp']);
  const m = addClip(c, lib, maria());
  const r = addClip(c, lib, rent());
  const mc = c.clips.find((x) => x.id === m.clipId);
  const rc = c.clips.find((x) => x.id === r.clipId);
  // The rent account agrees on the address, has the rent alone, and disagrees on the phone.
  let t = clipTally(c, lib, rc);
  assert.ok(t.matched.includes('postcode') && t.matched.includes('address'));
  assert.ok(t.new.includes('monthlyRent'));
  assert.deepEqual(t.conflicts, ['phone']);
  assert.deepEqual([t.used, t.overridden], [[], []]);
  assert.equal(t.records, 11);
  assert.equal(clipValueState(c, lib, rc, 'phone'), 'conflict');
  assert.equal(clipValueState(c, lib, rc, 'nope'), null);
  // Decided for the rent account: used there, overridden on the client record.
  decide(c, lib, 'phone', rc.values.phone);
  t = clipTally(c, lib, rc);
  assert.deepEqual([t.conflicts, t.used, t.overridden], [[], ['phone'], []]);
  assert.deepEqual(clipTally(c, lib, mc).overridden, ['phone']);
  assert.equal(clipValueState(c, lib, mc, 'phone'), 'overridden');
  // Decided the other way.
  decide(c, lib, 'phone', mc.values.phone);
  assert.deepEqual(clipTally(c, lib, rc).overridden, ['phone']);
  assert.deepEqual(clipTally(c, lib, mc).used, ['phone']);
  // A value typed in the conflict card overrides both.
  decide(c, lib, 'phone', '07700 900000');
  assert.deepEqual([clipTally(c, lib, rc).overridden, clipTally(c, lib, mc).overridden], [['phone'], ['phone']]);
  // Reopened by a third source: a conflict again on every page that has it.
  decide(c, lib, 'phone', rc.values.phone);
  addClip(c, lib, { ...maria(), source: 'manual-note', values: { phone: '07700 900999' } });
  assert.deepEqual(clipTally(c, lib, rc).conflicts, ['phone']);
  assert.deepEqual(clipTally(c, lib, mc).conflicts, ['phone']);
  // Excluded values aren't counted; a value you typed over a single source overrides it.
  excludeValue(c, rc.id, 'postcode');
  assert.ok(!clipTally(c, lib, rc).matched.includes('postcode'));
  assert.equal(clipValueState(c, lib, rc, 'postcode'), 'excluded');
  setManual(c, 'monthlyRent', '800.00');
  assert.ok(clipTally(c, lib, rc).overridden.includes('monthlyRent'));
  // Added up for a step that read several pages: one conflict is one, whichever pages share it.
  const sum = addTallies([clipTally(c, lib, rc), clipTally(c, lib, mc)]);
  assert.deepEqual(sum.conflicts, ['phone']);
  assert.equal(sum.records, 11 + (mc.records || []).length);
});

test('a clip keeps nothing for a value only some cases have when the page shows something else in its place', () => {
  const some = { ...lib, fields: { ...lib.fields, dob: { ...lib.fields.dob, sometimes: true } } };
  const profile = { id: 'x', version: 'v1', name: 'X' };
  const at = { url: 'http://localhost:8787/demo/x.html', title: 'X' };
  assert.equal(clipFromExtract(some, profile, { ...at, data: { dob: 'None requested' } }).values.dob, undefined);
  assert.equal(clipFromExtract(some, profile, { ...at, data: { dob: '06/11/2026' } }).values.dob, '2026-11-06');
  assert.equal(clipFromExtract(lib, profile, { ...at, data: { dob: 'None requested' } }).values.dob, 'None requested', 'on every case: kept, to be seen to');
});
