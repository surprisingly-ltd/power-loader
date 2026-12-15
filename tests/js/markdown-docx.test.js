// A document step's markdown made into a Word document (lib/markdown-docx.js): marked reads it, docx writes it,
// and each {name} is the case's value, written as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markValues, markdownDocx } from '../../extension/lib/markdown-docx.js';
import { readZip } from '../../extension/lib/docx.js';

async function partsOf(markdown, vars = {}, opts = {}) {
  const { bytes, missing } = await markdownDocx(markdown, vars, { now: new Date(2026, 2, 3), ...opts });
  const parts = Object.fromEntries((await readZip(bytes)).map((p) => [p.name, new TextDecoder().decode(p.data)]));
  const xml = parts['word/document.xml'];
  // The words, a line for each paragraph, as Word shows them.
  const text = xml.replace(/<w:br\/>/g, '⏎').replace(/<\/w:p>/g, '\n').split(/<[^>]+>/).join('').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return { parts, xml, text, missing, bytes };
}

test('markdown is a Word document: headings, bold, italic, lists, a table, a quote, a rule, code', async () => {
  const { parts, xml, text } = await partsOf([
    '# Title', '## Section', 'Some **bold**, *italic*, ~~gone~~ and `code`.', '',
    '- one', '- two', '  - nested', '', '3. three', '4. four', '',
    '| Name | Amount |', '|---|--:|', '| Rent | £120 |', '',
    '> A quote', '', '---', '', '```', 'line 1', 'line 2', '```',
  ].join('\n'));
  assert.ok(parts['[Content_Types].xml'] && parts['word/styles.xml'] && parts['word/numbering.xml'], 'a whole .docx');
  assert.match(xml, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">Title</);
  assert.match(xml, /<w:pStyle w:val="Heading2"\/>/);
  assert.match(xml, /<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">bold</);
  assert.match(xml, /<w:i\/><w:iCs\/><\/w:rPr><w:t xml:space="preserve">italic</);
  assert.match(xml, /<w:strike\/><\/w:rPr><w:t xml:space="preserve">gone</);
  assert.match(xml, /<w:numPr><w:ilvl w:val="1"\/>/, 'a nested item is a level down');
  assert.match(parts['word/numbering.xml'], /<w:start w:val="3"\/>/, 'a numbered list starts at its own number');
  assert.match(xml, /<w:tbl>/);
  assert.match(xml, /<w:jc w:val="right"\/>.*£120/s, 'a column aligned right');
  assert.match(text, /^Title\nSection\nSome bold, italic, gone and code\.\none\ntwo\nnested\nthree\nfour\n/);
  assert.match(text, /line 1⏎line 2/, 'code keeps its lines');
});

test('a value is written as it is, never read as markdown, and a new line in it is a line break', async () => {
  const { xml, text, missing } = await partsOf('Dear {name}, about {first_name} and {last_name}.', { name: '**Ada** # <b>&', first_name: 'a_b', last_name: 'c_d\nnext' });
  assert.deepEqual(missing, []);
  assert.match(text, /^Dear \*\*Ada\*\* # <b>&, about a_b and c_d⏎next\.\n/);
  assert.doesNotMatch(xml, /<w:i\/>/, '{first_name} and {last_name} don’t make italics between them');
});

test('a name with no value is left as written, and said; {today} is the day it is made', async () => {
  const { text, missing } = await partsOf('{ref} on {today}: {nope} and {empty}', { ref: 'CM-1', empty: '' });
  assert.match(text, /^CM-1 on 3 Mar 2026: \{nope\} and \{empty\}\n/);
  assert.deepEqual(missing, ['nope', 'empty']);
  assert.match((await partsOf('{today}', { today: '1 Apr 2026' })).text, /^1 Apr 2026\n/, 'a flow’s own today field takes its place');
});

test('a line with a list’s value is written once for each row: a bullet, a table row', async () => {
  const vars = { who: ['Ada', 'Ben'], income: ['£200', '£0'] };
  const { text } = await partsOf(['Household:', '', '- {who}', '', '| Name | Income |', '|---|---|', '| {who} | {income} |'].join('\n'), vars);
  assert.match(text, /Ada\nBen\nName\nIncome\nAda\n£200\nBen\n£0\n/);
  assert.deepEqual(markValues('- {who}', { who: [] }).missing, ['who'], 'a list with no rows is missing');
});

test('links: a web address or email is a link, anything else its words; a picture is its description, never fetched', async () => {
  const { xml, parts, text } = await partsOf('[Our site](https://example.org/{ref}) [mail](mailto:a@example.org) [bad](javascript:alert(1)) ![A logo](https://example.org/logo.png)', { ref: 'CM 1' });
  const rels = parts['word/_rels/document.xml.rels'];
  assert.match(rels, /Target="https:\/\/example\.org\/CM%201"/, 'a value in an address is encoded');
  assert.match(rels, /Target="mailto:a@example\.org"/);
  assert.doesNotMatch(rels, /javascript/);
  assert.doesNotMatch(rels, /logo\.png/, 'no picture is fetched or linked');
  assert.match(xml, /<w:hyperlink/);
  assert.match(text, /Our site mail bad A logo/);
});

test('HTML in markdown is written as its words; entities are their characters', async () => {
  const { text, xml } = await partsOf('<div>Hello <b>there</b></div>\n\nA &amp; B &pound;5 &#8212; done<br>next');
  assert.match(text, /Hello there\n/);
  assert.match(text, /A & B £5 — done⏎next\n/);
  assert.doesNotMatch(xml, /<div>|&lt;b&gt;/);
});

test('empty markdown is an empty document; the title goes in its properties', async () => {
  const { parts } = await partsOf('', {}, { title: 'Decision letter' });
  assert.match(parts['word/document.xml'], /<w:body><w:p\/?>/);
  assert.match(parts['docProps/core.xml'], /<dc:title>Decision letter<\/dc:title>/);
});
