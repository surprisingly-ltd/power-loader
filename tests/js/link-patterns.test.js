// Named patterns (re2js) in links and form boxes, the step-by-step Preview, the formats that hold them (library
// format 5: flow 4, steps 3, profile 4), the Playwright export, and the assistant's links (set_links).
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../extension/lib/extract.js';
import '../../extension/lib/locators.js';
import { applyPattern, encodeLinkValue, filterSteps, patternErrors, patternsErrors, ruleValue } from '../../extension/lib/value-rules.js';
import { fillTemplate, templateErrors, validateSteps } from '../../extension/lib/journey.js';
import { explainLink, firstDifference, linkWords } from '../../extension/lib/link-preview.js';
import { addField, addLink, addPage, compileFlow, exportFlow, flowSchemaFor, importFlow, newFlow, patternLeaks, patternUses, setPattern, validateFlow } from '../../extension/lib/flows.js';
import { indexLibrary } from '../../extension/lib/library.js';
import { exportPlaywright } from '../../extension/lib/playwright-export.js';
import { convertProfile } from '../../extension/lib/convert-profile.js';
import { FORMAT_OFF, linkShape, setLinks, tryLink } from '../../extension/lib/assistant/tools.js';
import { regexReady } from '../../extension/lib/regex.js';

// The engine loads as the modules do, without holding them up (lib/regex.js).
await regexReady;
import { changesOf, pageFile } from '../../extension/lib/assistant/flowfiles.js';

const NI = { niDigits: { match: '^[A-Z]{2}(\\d{6})[A-D]$', write: '$1', examples: [{ value: 'QQ123456C', out: '123456' }, { value: 'QQ12', out: null }] } };

test('a named pattern writes from its groups, gives nothing when it doesn’t match, and runs as a link filter in order', () => {
  assert.equal(applyPattern(NI.niDigits, 'QQ123456C'), '123456');
  assert.equal(applyPattern(NI.niDigits, 'QQ 12 34 56 C'), null, 'no match: nothing, never the value as it is');
  assert.equal(applyPattern({ match: '(?P<n>\\d+)', write: 'HH-$<n>' }, 'ref 37571'), 'HH-37571');
  assert.equal(applyPattern({ match: '\\d+' }, 'ab 42 c'), '42', 'no write: the whole match');
  assert.equal(encodeLinkValue('qq 12 34 56 c', '|upper|nospace|re:niDigits', NI), '123456');
  assert.equal(encodeLinkValue('nonsense', '|re:niDigits', NI), null);
  assert.equal(encodeLinkValue('QQ123456C', '|re:missing', NI), null, 'a pattern the flow hasn’t: missing');
  assert.deepEqual(filterSteps('qq 12 34 56 c', '|upper|nospace|re:niDigits', NI).steps.map((s) => s.out), ['QQ 12 34 56 C', 'QQ123456C', '123456']);
  // A filter that empties the value stops there: digits of HH- is nothing, and pad doesn't make 0000000 of it.
  assert.equal(encodeLinkValue('HH-', '|digits|pad:7'), null);
});

test('a pattern’s checks: it compiles in RE2, its write adds no / ? # %, uses groups it has, and its examples hold', () => {
  assert.deepEqual(patternsErrors(NI), []);
  assert.match(patternErrors('a', { match: '(a' })[0], /isn’t a pattern/);
  assert.match(patternErrors('a', { match: '(a)\\1' })[0], /isn’t a pattern/, 'no back-references in RE2');
  assert.ok(patternErrors('a', { match: '(a)', write: '$1/x' }).some((e) => /only letters and - _ \./.test(e)));
  assert.ok(patternErrors('a', { match: '(a)', write: 'ABCDEFG$1' }).some((e) => /at most 6/.test(e)));
  assert.ok(patternErrors('a', { match: '(a)', write: '$2' }).some((e) => /only 1 group/.test(e)));
  assert.ok(patternErrors('a', { match: 'a', write: 'x' }).some((e) => /must use the match/.test(e)));
  assert.match(patternErrors('a', { ...NI.niDigits, examples: [{ value: 'QQ123456C', out: '12345' }] })[0], /gives “123456”, not “12345”/);
  assert.match(patternErrors('1x', NI.niDigits)[0], /letters and digits/);
  assert.match(patternErrors('a', { match: 'x'.repeat(201) })[0], /at most 200/);
});

test('a form box’s pattern rule: what the pattern writes, or the box is left to the caseworker', () => {
  assert.equal(ruleValue({ pattern: 'niDigits' }, 'QQ123456C', 'text', 'QQ123456C', NI).value, '123456');
  assert.match(ruleValue({ pattern: 'niDigits' }, 'nope', 'text', 'nope', NI).refuse, /doesn’t fit the pattern niDigits/);
  assert.match(ruleValue({ pattern: 'gone' }, 'QQ123456C', 'text', 'QQ123456C', NI).refuse, /missing/);
});

test('a link names a pattern the flow has; the Preview shows each filter’s result and where an address differs', () => {
  const fields = { nino: { label: 'NI number' } };
  assert.deepEqual(templateErrors('https://x.example/c/{nino|re:niDigits}', fields, NI), []);
  assert.match(templateErrors('https://x.example/c/{nino|re:other}', fields, NI)[0], /no pattern named other/);
  assert.match(templateErrors('https://x.example/c/{nino|re:}', fields, NI)[0], /re needs the name of a pattern/);
  const x = explainLink('https://x.example/c/{nino|upper|nospace|re:niDigits}.html?r={ref}', { nino: 'qq 12 34 56 c', ref: 'A1' }, NI);
  assert.equal(x.url, 'https://x.example/c/123456.html?r=A1');
  assert.deepEqual(x.parts.filter((p) => p.name).map((p) => p.out), ['123456', 'A1']);
  assert.deepEqual(explainLink('https://x.example/{nino|re:niDigits}', { nino: 'bad' }, NI).missing, ['nino']);
  assert.equal(firstDifference('https://x.example/c/123456', 'https://x.example/c/123456#top'), -1);
  assert.equal(firstDifference('https://x.example/c/123456', 'https://x.example/c/123457'), 'https://x.example/c/12345'.length);
  assert.deepEqual(linkWords('https://x.example/{nino|upper|nospace}/{ref}', { nino: 'NI number' }), ['the NI number in capitals, without spaces', 'the case reference']);
  assert.deepEqual(linkWords('https://x.example/{rent}', { rent: 'Monthly rent' }), ['the monthly rent']);
});

function patternFlow() {
  const f = newFlow({ name: 'Patterns' });
  addField(f, { key: 'nino', label: 'NI number' });
  const g = addPage(f, 'guide');
  g.name = 'Search';
  addLink(g, { label: 'Open', url: 'https://x.example/client-{nino|re:niDigits}.html' });
  setPattern(f, 'niDigits', NI.niDigits);
  return { f, g };
}

test('a flow with patterns is flow 4 (flow 3 and its patterns), its steps 3; both read back, and flow 3 still reads', () => {
  const { f } = patternFlow();
  assert.equal(flowSchemaFor(f), 'powerloader-flow/4');
  const { files } = compileFlow(f);
  assert.equal(files['steps.json'].schema, 'powerloader-steps/3');
  assert.deepEqual(files['steps.json'].patterns, f.patterns);
  assert.deepEqual(validateSteps(files['steps.json'], f.fields), []);
  assert.match(validateSteps({ ...files['steps.json'], schema: 'powerloader-steps/2' }, f.fields).join(' '), /"patterns" needs/);
  const lib = indexLibrary({ files }, { approvedHosts: ['x.example'] });
  assert.deepEqual(lib.patterns, f.patterns);
  // A case's values carry the patterns, so a step's link fills with them.
  assert.equal(fillTemplate('https://x.example/{nino|re:niDigits}', { nino: 'QQ123456C' }, lib.patterns).url, 'https://x.example/123456');
  const doc = exportFlow(f);
  assert.equal(doc.schema, 'powerloader-flow/4');
  assert.deepEqual(importFlow(doc).patterns, f.patterns);
  assert.throws(() => importFlow({ ...doc, schema: 'powerloader-flow/3' }), /only powerloader-flow\/4 holds/);
  assert.deepEqual(patternUses(f, 'niDigits').map((u) => u.what), ['Search: Open']);
});

test('the flow’s checks: a bad pattern, an example that fails, a link naming one it hasn’t; leaks of a case value', () => {
  const { f, g } = patternFlow();
  assert.ok(!validateFlow(f).some((i) => i.code === 'pattern-bad'));
  setPattern(f, 'niDigits', { ...NI.niDigits, examples: [{ value: 'QQ123456C', out: 'x' }] });
  assert.ok(validateFlow(f).some((i) => i.code === 'pattern-bad' && /gives “123456”/.test(i.text)));
  g.step.links[0].url = 'https://x.example/{nino|re:gone}';
  assert.ok(validateFlow(f).some((i) => i.code === 'link-bad' && /no pattern named gone/.test(i.text)));
  setPattern(f, 'leaky', { match: '^QQ123456C$' });
  assert.deepEqual(patternLeaks(f, ['QQ123456C']).map((x) => x.name), ['niDigits', 'leaky']);
  assert.deepEqual(patternLeaks(f, [], (t) => (/QQ123456C/.test(t) ? ['an NI number'] : [])).map((x) => x.name), ['leaky'], 'examples are made up: only a case value in one counts');
});

test('a template with a pattern is profile 4 with its own copy; the Playwright export ships re2js and fills the same', async () => {
  const { exportBody } = await import('../../extension/lib/drafts.js');
  const draft = { kind: 'fill', base: null, profile: { schema: 'powerloader-profile/2', kind: 'fill', id: 'fill/x', name: 'X', version: 'v1', match: ['https://x.example/*'], fields: [{ target: "page.getByLabel('NI')", value: 'CaseData.nino', pattern: 'niDigits' }] } };
  const body = exportBody(draft, NI);
  assert.equal(body.schema, 'powerloader-profile/4');
  assert.deepEqual(body.patterns, NI);
  assert.deepEqual(globalThis.PowerLoaderExtract.validateProfile(body), []);
  assert.match(globalThis.PowerLoaderExtract.validateProfile({ ...body, schema: 'powerloader-profile/3' })[0], /need a powerloader-profile\/4/);
  const flow = { name: 'X', files: {
    'steps.json': { steps: [{ id: 's1', name: 'Apply', role: 'output', formId: 'x' }] },
    'forms/x.json': { id: 'x', url: 'https://x.example/apply', fill: 'fill/x' },
    'profiles/fill/x.json': body,
  } };
  const without = exportPlaywright(flow, { engineSource: '', convertProfile });
  assert.match(without['flow.spec.ts'], /test\.fixme.*\n.*regex engine/);
  const { readFile } = await import('node:fs/promises');
  const regexSource = await readFile(new URL('../../node_modules/re2js/build/index.js', import.meta.url), 'utf8');
  const out = exportPlaywright(flow, { engineSource: '', convertProfile, regexSource });
  assert.equal(out['re2js.mjs'], regexSource);
  assert.match(out['powerloader.ts'], /import \{ RE2JS \} from '\.\/re2js\.mjs';/);
  assert.match(out['flow.spec.ts'], /pl\.rule\(x, \{"pattern":"niDigits"\}, "text", \{"niDigits"/);
  // The helpers as the script runs them, with re2js: the same value as Power Loader.
  const { RE2JS } = await import('re2js');
  const src = out['powerloader.ts'];
  const vr = src.slice(src.indexOf('const VR = '), src.indexOf(');\n', src.indexOf('})(null, ', src.indexOf('const VR = '))) + 2);
  const i = src.indexOf('export function rule(');
  const rule = new Function('RE2JS', `${vr}\n${src.slice(i, src.indexOf('\n}\n', i) + 2).replace('export function', 'function')}\nreturn rule;`)(RE2JS);
  assert.equal(rule('QQ123456C', { pattern: 'niDigits' }, 'text', NI), '123456');
  assert.throws(() => rule('nope', { pattern: 'niDigits' }, 'text', NI), /fill it yourself/);
});

test('the assistant’s links: shown as shapes, given back as they were; refused filters while format hints are off', () => {
  const { f, g } = patternFlow();
  assert.equal(linkShape('https://x.example/team/42/case-{ref}.html?n={nino|upper}&y=7'), 'https://x.example/team/{part}/case-{ref}.html?n={nino|upper}&y={part}');
  g.step.links[0].url = 'https://x.example/team/42/client-{nino}.html';
  const file = pageFile(f, g);
  assert.match(file, /^links: \[\{"label":"Open","to":"","url":"https:\/\/x\.example\/team\/\{part\}\/client-\{nino\}\.html"\}\]$/m);
  assert.doesNotMatch(file, /42/);
  // Given back as shown: the link keeps its address.
  const shown = JSON.parse(/^links: (.*)$/m.exec(file)[1]);
  const ops = changesOf(f, `/flow/pages/${g.id}.md`, `---\nlinks: ${JSON.stringify([...shown, { label: 'Search', to: '', url: 'https://x.example/search?q={nino|upper|nospace}' }])}\n---`, file);
  assert.deepEqual(ops.map((o) => o.name), ['set_links']);
  const hosts = new Set(['x.example']);
  const said = setLinks(f, ops[0].args, { hosts });
  assert.match(said, /“Search”: the NI number in capitals, without spaces/);
  assert.equal(g.step.links[0].url, 'https://x.example/team/42/client-{nino}.html', 'kept as it was');
  assert.equal(g.step.links[1].url, 'https://x.example/search?q={nino|upper|nospace}');
  // Format hints off: a filter is refused with the line to tell the person; {key} alone is fine.
  const off = { label: 'Search', to: '', url: 'https://x.example/s?q={nino|nospace}' };
  assert.throws(() => setLinks(f, { page: g.id, links: [off] }, { hosts, format: { on: false } }), (e) => e.message.includes(FORMAT_OFF.mine));
  assert.throws(() => setLinks(f, { page: g.id, links: [off] }, { hosts, format: { on: false, locked: true } }), (e) => e.message.includes(FORMAT_OFF.locked));
  assert.doesNotThrow(() => setLinks(f, { page: g.id, links: [{ ...off, url: 'https://x.example/s?q={nino}' }] }, { hosts, format: { on: false } }));
  // Not one of the person's sites, a value in it, a {part} it wasn't shown.
  assert.throws(() => setLinks(f, { page: g.id, links: [{ label: 'x', url: 'https://evil.example/{nino}' }] }, { hosts }), /isn’t one of the person’s sites/);
  assert.throws(() => setLinks(f, { page: g.id, links: [{ label: 'x', url: 'https://x.example/QQ123456C/{nino}' }] }, { hosts }), /someone’s details/);
  assert.throws(() => setLinks(f, { page: g.id, links: [{ label: 'x', url: 'https://x.example/{part}/{nino}' }] }, { hosts }), /\{part\}/);
});

test('a link tried on the addresses seen here: counts for the assistant, real rows for the card only', () => {
  const { f } = patternFlow();
  const link = { label: 'Open', to: '', url: 'https://x.example/client-{nino|re:niDigits}.html' };
  const t = tryLink(f, link, [
    { pageId: 'p', url: 'https://x.example/client-123456.html', vars: { nino: 'QQ123456C' } },
    { pageId: 'p', url: 'https://x.example/client-999999.html', vars: { nino: 'QQ123456C' } },
    { pageId: 'p', url: 'https://x.example/client-1.html', vars: {} },
  ]);
  assert.deepEqual([t.matched, t.differs, t.none], [1, 1, 1]);
});

test('set_links in a conversation: the person approves on a card with the real addresses; the model gets counts only', async () => {
  const { createSession } = await import('../../extension/lib/assistant/session.js');
  const { scriptedGateway } = await import('../tools/fake-gateway.mjs');
  const { bundle, makeHost, PROMPT, pageWrite, draftOf } = await import('./helpers/assistant.js');
  const flow = draftOf();
  flow.pages.find((p) => p.id === 'p-s9').url = 'http://localhost:8787/demo/cm/search';
  globalThis.fetch = () => { throw new Error('globalThis.fetch was used, not the assistant’s fetch'); };
  const links = [{ label: 'Open the case', to: '', url: 'http://localhost:8787/demo/cm/case/{ref|upper}' }];
  const run = async ({ reply, format = { on: true } }) => {
    const gw = scriptedGateway([{ calls: [pageWrite('p-s34', { links })] }, { text: 'Done.' }]);
    const host = makeHost({ flow, gateway: gw.fetch });
    const cards = [];
    Object.assign(host, {
      formatHints: async () => format,
      linkSamples: async () => [{ pageId: 'p-s34', url: 'http://localhost:8787/demo/cm/case/RX-778812', vars: { ref: 'rx-778812' } }],
      approveLinks: async (card) => { cards.push(card); return reply; },
    });
    const session = createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT });
    assert.equal((await session.start()).ok, true);
    return { host, cards, told: JSON.stringify(gw.requests[1].body.messages.slice(-2)), all: JSON.stringify(gw.requests.map((r) => r.body)) };
  };
  const used = await run({ reply: { use: true } });
  assert.equal(used.cards.length, 1);
  assert.deepEqual(used.cards[0].links[0].tried.rows.map((r) => [r.seen, r.ok]), [['http://localhost:8787/demo/cm/case/RX-778812', true]], 'the card has the real address');
  assert.match(used.told, /approved it\. Tried here: “Open the case”: matched 1 of 1 address seen here/);
  assert.doesNotMatch(used.all, /778812/, 'never the address or the value tried');
  assert.equal(used.host.flowNow.pages.find((p) => p.id === 'p-s34').step.links[0].url, links[0].url);
  const no = await run({ reply: null });
  assert.match(no.told, /didn’t use it/);
  assert.deepEqual(no.host.flowNow.pages.find((p) => p.id === 'p-s34').step?.links || [], [], 'nothing changed');
  const off = await run({ reply: { use: true }, format: { on: false } });
  assert.equal(off.cards.length, 0, 'refused before the person is asked');
  assert.match(off.told, /Filters need format hints, which are off in Privacy/);
});

test('a pattern the assistant writes in /flow/patterns.md: checked, approved, refused with a case’s value or while format hints are off', async () => {
  const { createSession } = await import('../../extension/lib/assistant/session.js');
  const { scriptedGateway } = await import('../tools/fake-gateway.mjs');
  const { bundle, makeHost, PROMPT, call } = await import('./helpers/assistant.js');
  const { patternsFile, changesOf: ch } = await import('../../extension/lib/assistant/flowfiles.js');
  const write = (front) => call('write_file', { file_path: '/flow/patterns.md', content: `---\n${Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n` });
  const run = async (front, { format = { on: true }, reply = { use: true } } = {}) => {
    const gw = scriptedGateway([{ calls: [write(front)] }, { text: 'Done.' }]);
    const host = makeHost({ gateway: gw.fetch });
    const cards = [];
    Object.assign(host, {
      formatHints: async () => format,
      linkSamples: async () => [{ pageId: 'p-s34', url: 'http://localhost:8787/demo/cm/case/1', vars: { nino: 'QQ123456C' } }],
      approvePattern: async (card) => { cards.push(card); return reply; },
    });
    const session = createSession({ bundle, host, flowId: 'f', systemPrompt: PROMPT });
    assert.equal((await session.start()).ok, true);
    return { host, cards, told: JSON.stringify(gw.requests[1].body.messages.slice(-1)) };
  };
  const made = { match: '^[A-Z]{2}(\\d{6})[A-D]$', write: '$1', examples: [{ value: 'AB654321D', out: '654321' }] };
  const ok = await run({ niDigits: made });
  assert.equal(ok.cards.length, 1);
  assert.deepEqual(ok.cards[0].examples.map((x) => x.ok), [true]);
  assert.deepEqual(ok.host.flowNow.patterns, { niDigits: made });
  assert.match(ok.told, /`niDigits` is kept.*approved it/);
  const real = await run({ niDigits: { ...made, examples: [{ value: 'QQ123456C', out: '123456' }] } });
  assert.equal(real.cards.length, 0);
  assert.match(real.told, /value from a case on this computer/);
  const bad = await run({ niDigits: { ...made, examples: [{ value: 'AB654321D', out: '1' }] } });
  assert.match(bad.told, /gives “654321”, not “1”/);
  const off = await run({ niDigits: made }, { format: { on: false, locked: true } });
  assert.match(off.told, /which your organisation has turned off/);
  assert.equal(off.host.flowNow.patterns, undefined);
  // The file: each pattern and where it is used; a line changed is one operation.
  const { f } = patternFlow();
  assert.match(patternsFile(f), /^niDigits: \{"match"/m);
  assert.match(patternsFile(f), /- niDigits: Search: Open/);
  const same = `niDigits: ${JSON.stringify(f.patterns.niDigits)}`;
  assert.deepEqual(ch(f, '/flow/patterns.md', `---\n${same}\n---\n`, ''), [], 'unchanged: nothing to do');
  const added = `niDigits2: ${JSON.stringify({ match: '\\d+' })}`;
  assert.deepEqual(ch(f, '/flow/patterns.md', `---\n${same}\n${added}\n---\n`, ''), [{ name: 'set_pattern', args: { name: 'niDigits2', pattern: { match: '\\d+' } } }]);
});
