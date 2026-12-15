// Values copied for an application outside the browser (lib/copy.js): UK dates, money without £, Yes or No, a
// list's rows, and each format for Copy all, with \r\n line ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY_FORMATS, copyText, copyValue } from '../../extension/lib/copy.js';

const F = [
  { key: 'name', label: 'Name', def: { label: 'Name' } },
  { key: 'dob', label: 'Date of birth', def: { label: 'Date of birth', type: 'date' } },
  { key: 'rent', label: 'Rent', def: { label: 'Rent', type: 'money' } },
  { key: 'working', label: 'Working', def: { label: 'Working', type: 'boolean' } },
];
const V = { name: 'Ana Kowalska', dob: '2024-03-03', rent: '1234.5', working: 'true' };

test('each value is written as UK applications take it', () => {
  assert.equal(copyValue({ type: 'date' }, '2024-03-03'), '03/03/2024');
  assert.equal(copyValue({ type: 'date' }, 'not a date'), 'not a date', 'as it is when it isn’t one');
  assert.equal(copyValue({ type: 'money' }, '1234.5'), '1234.50');
  assert.equal(copyValue({ type: 'money' }, '£1,234.50'), '1234.50', 'no £, no thousands commas');
  assert.equal(copyValue({ type: 'money' }, 813), '813.00');
  assert.equal(copyValue({ type: 'boolean' }, 'y'), 'Yes');
  assert.equal(copyValue({ type: 'boolean' }, 'No'), 'No');
  assert.equal(copyValue({ options: ['Private', 'Council'] }, 'Council'), 'Council', 'a choice is its option’s text');
  assert.equal(copyValue({ type: 'postcode' }, 'AB1 2CD'), 'AB1 2CD');
  assert.equal(copyValue({}, null), '');
  assert.equal(copyValue(undefined, ''), '');
});

test('the four formats, in the step’s order, with and without a header', () => {
  assert.deepEqual(Object.keys(COPY_FORMATS), ['lines', 'labelled', 'tsv', 'csv']);
  assert.equal(copyText(F, V, { format: 'lines' }), 'Ana Kowalska\r\n03/03/2024\r\n1234.50\r\nYes');
  assert.equal(copyText(F, V, { format: 'lines', header: true }), 'Name, Date of birth, Rent, Working\r\nAna Kowalska\r\n03/03/2024\r\n1234.50\r\nYes');
  assert.equal(copyText(F, V, { format: 'labelled' }), 'Name: Ana Kowalska\r\nDate of birth: 03/03/2024\r\nRent: 1234.50\r\nWorking: Yes');
  assert.equal(copyText(F, V, { format: 'labelled', header: true }), copyText(F, V, { format: 'labelled' }), 'labelled has no header of its own');
  assert.equal(copyText(F, V, { format: 'tsv' }), 'Ana Kowalska\t03/03/2024\t1234.50\tYes');
  assert.equal(copyText(F, V, { format: 'tsv', header: true }), 'Name\tDate of birth\tRent\tWorking\r\nAna Kowalska\t03/03/2024\t1234.50\tYes');
  assert.equal(copyText(F, V, { format: 'csv' }), 'Ana Kowalska,03/03/2024,1234.50,Yes');
  assert.equal(copyText(F, V, { format: 'csv', header: true }), 'Name,Date of birth,Rent,Working\r\nAna Kowalska,03/03/2024,1234.50,Yes');
  assert.equal(copyText(F, V), copyText(F, V, { format: 'tsv', header: false }), 'tab-separated, no header, by default');
  assert.equal(copyText(F, V, { format: 'nonsense' }), copyText(F, V, { format: 'tsv' }), 'an unknown format is tab-separated');
});

test('a missing value is empty, in its place', () => {
  const v = { name: 'Ana', rent: '10' };
  assert.equal(copyText(F, v, { format: 'tsv' }), 'Ana\t\t10.00\t');
  assert.equal(copyText(F, v, { format: 'csv' }), 'Ana,,10.00,');
  assert.equal(copyText(F, v, { format: 'lines' }), 'Ana\r\n\r\n10.00\r\n');
  assert.equal(copyText(F, v, { format: 'labelled' }), 'Name: Ana\r\nDate of birth: \r\nRent: 10.00\r\nWorking: ');
  assert.equal(copyText([], v), '');
});

test('commas, quotes, tabs and new lines in values', () => {
  const f = [{ key: 'a', label: 'Address', def: {} }, { key: 'b', label: 'Note, "quoted"', def: {} }];
  const v = { a: '1 High St\nTown', b: 'Said "hi",\tthen left' };
  assert.equal(copyText(f, v, { format: 'csv' }), '"1 High St\r\nTown","Said ""hi"",\tthen left"', 'RFC 4180 quoting, new lines kept inside quotes');
  assert.equal(copyText(f, v, { format: 'csv', header: true }).split('\r\n')[0], 'Address,"Note, ""quoted"""');
  assert.equal(copyText(f, v, { format: 'tsv' }), '1 High St Town\tSaid "hi", then left', 'a tab or new line would start a new box or row');
  assert.equal(copyText(f, v, { format: 'lines' }), '1 High St\r\nTown\r\nSaid "hi",\tthen left');
  assert.equal(copyText(f, v, { format: 'labelled' }), 'Address: 1 High St\r\nTown\r\nNote, "quoted": Said "hi",\tthen left');
  assert.equal(copyText([{ key: 'x', label: 'X', def: {} }], { x: 'a\r\nb' }, { format: 'lines' }), 'a\r\nb', 'a \r\n stays one line end');
});

test('a list’s value: one a line, or joined with "; " in a row', () => {
  const f = [{ key: 'names', label: 'Names', def: { each: 'person' } }, { key: 'dobs', label: 'Dates of birth', def: { type: 'date', each: 'person' } }];
  const v = { names: ['Ana', null, 'Ben'], dobs: ['2001-01-02', '2003-04-05'] };
  assert.equal(copyText(f, v, { format: 'tsv' }), 'Ana; Ben\t02/01/2001; 05/04/2003');
  assert.equal(copyText(f, v, { format: 'csv' }), 'Ana; Ben,02/01/2001; 05/04/2003');
  assert.equal(copyText(f, v, { format: 'lines' }), 'Ana\r\nBen\r\n02/01/2001\r\n05/04/2003');
  assert.equal(copyText(f, v, { format: 'labelled' }), 'Names: Ana\r\nBen\r\nDates of birth: 02/01/2001\r\n05/04/2003');
});
