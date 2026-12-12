# Power Loader locators (powerloader-profile/2)

A template's fields are Playwright locators: the same calls a Playwright test writes, so a template can be exported
and run as a Playwright script. Power Loader reads them itself (`extension/lib/locators.js`); nothing is run as code,
and only the calls below are allowed.

```json
{
  "schema": "powerloader-profile/2",
  "name": "Client record",
  "match": ["https://cases.example.gov.uk/clients/*"],
  "fields": {
    "fullName": "page.getByRole('heading', { level: 1 })",
    "dateOfBirth": "page.valueFor('Date of birth') | date",
    "email": "page.locator('#contact').valueFor('Email')",
    "phone": "page.getByLabel('Phone number', { exact: true })",
    "payments": ["page.locator('#payments tbody tr')", {
      "date": "row.cell({ column: 'Date' }) | date",
      "amount": "row.cell({ column: 'Amount' }) | number"
    }]
  }
}
```

## Fields

A field is one of:

| field | result |
|-------|--------|
| `"locator [| filter …]"` | one value. The locator must find **exactly one** element: none is an empty value, two or more is an error. |
| `"=text"` | the text itself (a literal) |
| `{ "key": field, … }` | an object; keys starting with `@` are copied as they are |
| `["locator"]` | a list: the value of every element the locator finds |
| `["locator", field]` | a list: `field` read once for every element found (each a **row**, written `row.…`) |

## Locators

A locator starts with `page` (the whole page) or, inside a list, `row` (the row being read), and chains calls:

| call | finds |
|------|-------|
| `locator('css')` | elements matching plain CSS: ids, classes, attributes, `>`, `:nth-of-type()`, `:not()`. No `:has()`, `:text()` or `>>`. `'..'` is the parent. |
| `getByLabel('Label')` | the form box a label names (`<label for>`, `aria-label`, `aria-labelledby`) |
| `getByRole('role', { name: 'Name' })` | elements by ARIA role (`heading`, `row`, `cell`, `link`, `button`, `textbox`, `checkbox`…); options `name`, `level`, `checked`, `selected`, `expanded`, `pressed`, `disabled`, `exact` |
| `getByText('text')` | the element whose own text contains the text |
| `getByPlaceholder`, `getByAltText`, `getByTitle`, `getByTestId` | as in Playwright |
| `filter({ hasText: 'text', has: locator })` | keep only elements that contain the text, or contain what `has` finds (`hasNotText`, `hasNot`: the opposite) |
| `first()`, `last()`, `nth(n)` | one of the elements found (`nth(0)` is the first, `nth(-1)` the last) |
| `or(locator)`, `and(locator)` | elements either finds, or both find |
| `valueFor('Label')` | **Power Loader:** the value that sits next to a label on the page: `dt`→`dd`, a row's `th`→`td`, `<b>Name:</b> Jane Doe`, `<label for>`→its box. The **whole** label, as the page shows it: ignores case and a trailing `:` or `*`, but `valueFor('status')` doesn't find “Employment status”. |
| `cell({ column: 'Heading' })` | **Power Loader:** in a table row, the cell under the column with this heading. Merged cells (`colspan`, `rowspan`) are laid out as the table shows them: a heading over two columns finds both cells (add `.first()` or `.nth(1)`), a column under it is found in the heading's second row, and a cell spanning down from the row above is this row's too. |

The page is read as it is shown: a web component's shadow root and a frame from the same site are part of it, so
`page.valueFor('Arrears')` finds a label inside either, and `page.locator('#account').valueFor('Arrears')` one in the
frame or component with that id. A CSS selector matches within one of them, never across its edge
(`page.locator('tenancy-summary').locator('dd')`, not `page.locator('tenancy-summary dd')`).

Text matching is as Playwright's: a string matches ignoring case, anywhere in the text; `{ exact: true }` needs the
whole text, with its case; a `/regex/` (or `/regex/i`) tests the text. Strings are quoted with `'…'` or `"…"`.
`valueFor()` is not text matching: it needs the whole label.

A locator may end in a call that says what to read: `textContent()`, `innerText()`, `inputValue()`,
`isChecked()` or `getAttribute('href')`. Without one, a box gives its value (a checkbox `true` or `false`, a
drop-down its chosen option's text) and anything else its text, whitespace tidied.

## Filters

After the locator, `| filter` changes the value, left to right:

| filter | effect |
|--------|--------|
| `trim`, `upper`, `lower` | the obvious |
| `oneline` | join lines with `, ` (addresses) |
| `lines` | split into a list of lines |
| `split:SEP` | split on `SEP` (default `,`) |
| `number` | the first number, without thousands separators or currency (`£1,234.50` → `1234.5`) |
| `int` | the first whole number |
| `date` | an ISO date `YYYY-MM-DD` from `12/03/2020` (day first), `12 March 2020`, `2020-03-12`… |
| `bool` | yes/no/true/false → true or false (`bool:first`, which Power Loader sets on a yes/no read by its first word: "Yes, since …" → true) |
| `after:TEXT`, `before:TEXT` | the text after or before TEXT |
| `remove:TEXT` | without TEXT |
| `regex:REGEX` | the first group of the first match: `regex:^(\S+)` the first word, `regex:(\S+)$` the last |
| `abs` | a link made absolute |
| `default:VALUE` | VALUE when nothing was found |

## Choosing a locator

- Find a value by what the page calls it, never by the value: `page.valueFor('Date of birth')`, not the text
  `12/03/1980`. A value from the page (a name, a number, a date) must never be in a locator.
- Prefer, in order: `valueFor('Label')` for label–value layouts; `getByLabel('Label')` for form boxes;
  `getByRole('heading', …)` and other roles; ids and `name` attributes a person chose, and `cell({ column })` in
  tables. Use `:nth-of-type()` only when nothing better exists.
- Never find anything by a name the site's software made: a hashed class (`css-1x2y3z`, `x7Kq2`, `sc-bdVaJa`,
  `Button_root__a1B2c`), a counter id (`id__12`, `:r4:`) or an id with a record's number (`case-1001`). They change
  when the site is updated or on the next record. Power Loader warns about a template that uses one, and leaves out
  a field an AI suggests with one.
- In a web app (web email, say), name the part of the page by its role and accessible name, then find the value in
  it: `page.getByRole('main', { name: 'Reading pane' }).getByRole('heading', { level: 2 })`,
  `page.getByRole('document', { name: 'Message body' }).valueFor('Urgency')`.
- When a label appears more than once, narrow to the part of the page first:
  `page.locator('#tenancy').valueFor('Start date')`, or
  `page.locator('section').filter({ has: page.getByRole('heading', { name: 'Tenancy' }) }).valueFor('Start date')`.
- A label you see only part of (a placeholder stands for some of its words) can't be used with `valueFor()`, which
  needs the whole label: read that value by the page's structure instead, such as
  `page.locator('#details dt:nth-of-type(4) + dd')`.
- A value shown only in a tooltip or an accessible name (no text of its own on the page) is read from that
  attribute: `page.valueFor('Age').locator('abbr').getAttribute('title') | regex:([0-9/]{10}) | date`,
  `page.getByRole('button', { name: /^Call/ }).getAttribute('aria-label') | after:Call`.
- A value with no label at all is found by the part of the page around it: a card's class a person chose
  (`page.locator('.card--uc .ref')`), or its heading (`page.locator('li').filter({ has: page.getByRole('heading', { name: 'Universal Credit' }) })`).
- A table with two heading rows (“Amount” over “Weekly” and “Monthly”) finds a column by either: `cell({ column: 'Monthly' })`.
- Each field must find exactly one element. Narrow a locator that finds several, rather than taking `first()`,
  unless the first is really the one meant.
