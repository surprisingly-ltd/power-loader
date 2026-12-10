// lib/locators.js, the powerloader-profile/2 language: every case in fixtures/locator-cases.json (one or more per
// operator, option, extension rule, chaining pattern, variable position, check matcher and parse error). The same
// cases run in Firefox through Playwright in tests/tools/locators-playwright.mjs, which proves they agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { loadCases, runCase } from './helpers/locator-cases.js';

const L = globalThis.PowerLoaderLocators;
const fx = loadCases();

for (const c of fx.cases) {
  test(`locator: ${c.name}`, () => {
    const r = runCase(fx, c);
    if (c.check) {
      assert.equal(r.pass, c.pass);
      assert.equal(r.error, c.error);
      return;
    }
    assert.equal(r.error, c.error);
    if ('value' in c) assert.deepEqual(r.value, c.value);
    if ('count' in c) assert.equal(r.count, c.count);
  });
}

test('every operator, terminal and matcher has a case', () => {
  const src = fx.cases.map((c) => c.expr || c.check).join('\n');
  const names = ['locator', 'getByText', 'getByLabel', 'getByRole', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId', 'filter', 'or', 'and', 'first', 'last', 'nth', 'valueFor', 'cell', 'textContent', 'innerText', 'inputValue', 'getAttribute', 'isChecked', 'toBeVisible', 'toHaveCount', 'toHaveText', 'toContainText', 'toHaveValue', 'toHaveAttribute', 'toBeChecked'];
  for (const n of names) assert.ok(src.includes(`.${n}(`) || src.includes(`${n}(`), n);
  for (const o of ['hasText', 'hasNotText', 'has:', 'hasNot:', 'exact', 'name:', 'level', 'checked', 'selected', 'expanded', 'pressed', 'disabled', 'includeHidden', 'column']) assert.ok(src.includes(o), o);
  for (const v of ['case.', 'url.']) assert.ok(src.includes(v), v);
});

test('the parser never throws, whatever it is given', () => {
  const junk = ['', ' ', 'page', 'page.', 'page.(', 'page.locator(', "page.locator('", 'page.locator(")', 'page.getByText(/', 'page.getByText(/[/)', '{', '|', 'page | ', "page.filter({ has: page.locator('a'), })",
    'page.getByText(case)', 'page.getByText(case.)', 'page.getByText(url.a.b)', 'page.nth(-)', 'page.getByRole()', "page.getByText('a', {exact: true}, 1)", '\u2028', 'page.getByText("\\u12")', null, undefined, 42];
  for (const s of junk) {
    const r = L.parse(s);
    assert.ok(r.ast || (r.error && typeof r.error.message === 'string' && Number.isInteger(r.error.pos)), String(s));
    assert.doesNotThrow(() => L.evaluate(s, new JSDOM('<p>x</p>').window.document));
    assert.doesNotThrow(() => L.check(s, new JSDOM('<p>x</p>').window.document));
  }
});

test('a missing variable is never matched as empty text', () => {
  const doc = new JSDOM('<p>a</p><p>b</p>').window.document;
  for (const value of [undefined, null, '', '   ']) {
    const r = L.evaluate("page.locator('p').filter({ hasText: case.x })", doc, { vars: { case: { x: value } } });
    assert.equal(r.value, null);
    assert.match(r.error, /case\.x/);
  }
});

test('a variable’s value never appears in a diagnostic', () => {
  const secret = 'QQ123456C';
  const doc = new JSDOM(`<p>${secret}</p><p>${secret}</p><table><tr><th colspan="2">A</th></tr><tr><td>${secret}</td><td>x</td></tr></table>`).window.document;
  const vars = { case: { nino: secret } };
  const exprs = ["page.getByText(case.nino)", "page.valueFor(case.nino).locator('x').inputValue()", "page.locator('tr').nth(1).cell({ column: case.nino })", "page.getByLabel(case.nino).inputValue()", "page.getByText(case.nino).first().inputValue()"];
  for (const e of exprs) {
    const r = L.evaluate(e, doc, { vars });
    assert.ok(!JSON.stringify(r).includes(secret) || r.value === secret, e);
    if (r.error) assert.ok(!r.error.includes(secret), e);
  }
  const c = L.check("expect(page.getByText('QQ', { exact: false }).first()).toHaveText(case.nino + 'x')", doc, { vars });
  assert.ok(!JSON.stringify(c).includes(secret));
  const c2 = L.check('expect(page.locator("p")).toHaveText(case.nino)', doc, { vars });
  assert.ok(!JSON.stringify(c2).includes(secret));
});

test('validation warns about a variable matched as part of the text, and not the exact form', () => {
  const errors = [];
  const warnings = [];
  L.validateExpr("page.getByRole('row').filter({ hasText: case.ref })", 'fields.a', errors, warnings);
  L.validateExpr("page.getByRole('row').filter({ has: page.getByText(case.ref, { exact: true }) })", 'fields.b', errors, warnings);
  L.validateExpr("page.getByLabel(case.ref)", 'fields.c', errors, warnings);
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /^fields\.a: case\.ref is matched as part of the text/);
  assert.match(warnings[1], /^fields\.c:/);
});

test('validation: row only inside a list, unknown filters, bad regex filters', () => {
  const errors = [];
  L.validateExpr("row.locator('td')", 'fields.a', errors);
  L.validateExpr("row.locator('td')", 'fields.b[]', errors, null, { row: true });
  L.validateExpr("page.locator('td') | nosuch", 'fields.c', errors);
  L.validateExpr("page.locator('td') | regex:(", 'fields.d', errors);
  L.validateExpr('=literal', 'fields.e', errors);
  assert.deepEqual(errors, ['fields.a: row is a list item, and this isn’t inside a list', 'fields.c: unknown filter "nosuch"', 'fields.d: invalid regex "("']);
});

test('checks: kinds, severity and what they decide', () => {
  const doc = new JSDOM('<h1>Rent account</h1><dl><dt>Ref</dt><dd>T-1</dd></dl>').window.document;
  const checks = [
    { check: "expect(page.getByRole('heading', { name: 'Rent account' })).toBeVisible()", kind: 'page', message: 'Not a rent account' },
    { check: "expect(page.valueFor('Ref')).toHaveText(url.ref)", kind: 'case', message: 'Another tenancy' },
    { check: "expect(page.locator('tr')).not.toHaveCount(0)", kind: 'data', severity: 'warn', message: 'No payments' },
  ];
  const same = L.runChecks(checks, doc, { vars: { url: { ref: 'T-1' } } });
  assert.deepEqual([same.applies, same.sameCase, same.stop], [true, true, false]);
  assert.deepEqual(same.results.map((r) => r.pass), [true, true, false]);
  const other = L.runChecks(checks, doc, { vars: { url: { ref: 'T-2' } } });
  assert.equal(other.sameCase, false);
  const errors = [];
  L.validateCheck({ check: checks[0].check, kind: 'page', severity: 'warn' }, 'expect[0]', errors);
  L.validateCheck({ check: 'expect(page)', kind: 'nope' }, 'expect[1]', errors);
  assert.equal(errors.length, 3);
});

test('a fetched page (no window) reads hidden from the attributes and style attribute', () => {
  const host = new JSDOM('').window;
  const doc = new host.DOMParser().parseFromString('<button>A</button><button hidden>B</button><button style="display:none">C</button><div aria-hidden="true"><button>D</button></div><button style="visibility: hidden">E</button>', 'text/html');
  const r = L.all("page.getByRole('button')", doc);
  assert.deepEqual(r.hits.map((b) => b.textContent), ['A']);
});
