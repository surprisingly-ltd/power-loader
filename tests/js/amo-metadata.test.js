// amo-metadata.json, which the Release workflow submits to AMO with web-ext sign: AMO refuses the whole submission
// when approval_notes is longer than 3000 characters (1.4.0 was tagged but never signed for that reason).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const metadata = JSON.parse(readFileSync(new URL('../../amo-metadata.json', import.meta.url), 'utf8'));

test('the approval notes fit AMO\'s 3000 characters', () => {
  const notes = metadata.version.approval_notes;
  assert.equal(typeof notes, 'string');
  assert.ok(notes.length <= 3000, `approval_notes is ${notes.length} characters; AMO allows 3000`);
});
