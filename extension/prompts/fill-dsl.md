# Power Loader fill templates

A fill template is the reverse of a page template. It says which web form it applies to and, for each box on the
form, which case field fills it. Power Loader shows the caseworker every value exactly as it will go in, fills only
when they choose to, presses no button and never submits.

```json
{
  "schema": "powerloader-profile/3",
  "id": "fill/cts",
  "kind": "fill",
  "name": "Council Tax Support application",
  "version": "v1",
  "form": { "id": "cts", "version": "1" },
  "match": ["https://forms.example.gov.uk/cts/apply.html*"],
  "fields": [
    { "target": "page.getByLabel('First name')", "value": "CaseData.tenantName", "part": "first" },
    { "target": "page.getByLabel('Last name')", "value": "CaseData.tenantName", "part": "last" },
    { "target": "page.getByLabel('Day')", "value": "CaseData.dob" },
    { "target": "page.getByLabel('Monthly rent')", "value": "CaseData.monthlyRent", "round": "nearest" },
    { "target": "page.getByLabel('Are you working?')", "value": "CaseData.employmentStatus", "map": { "Not working": "No", "Employed (full-time)": "Yes", "Employed (part-time)": "Yes" } }
  ]
}
```

| key | meaning |
|-----|---------|
| `schema` | `powerloader-profile/2`, or `/3` when an item has `part`, `round`, `map` or `page`, the template has `pages`, or its `urlPattern` writes a value another way (`{key|filter}`) or has `{*}`. A template is written in the lowest version that holds what it uses. |
| `kind` | Always `"fill"`. |
| `id`, `name`, `version` | As in page templates. |
| `form` | The form (`forms/<id>.json`) whose values it fills. |
| `match`, `urlPattern`, `expect` | As in page templates (`locators.md`): the addresses it applies to, the link to the form, and page checks. |
| `fields` | A list of items, one per box. |
| `pages` | (/3) A form of more than one page at one address (up to 10): for each page, a locator that finds what only that page shows (its step's heading, say), in order. |
| `lists` | A form's table with a row for each of several (each person in the household), filled from a case field marked `each` (a list, a row each): `[{ "source": "CaseData.<item>", "rows": a locator for the table's rows, "fields": [{ "target": "row.…", "value": ".<field>" }] }]`. |

## Items

| key | meaning |
|-----|---------|
| `target` | The box: a locator (`locators.md`) that finds exactly one box, by its label where it has one. A radio button stands for its group. |
| `value` | `CaseData.<field>`: the case field whose value goes in. Nothing else: a fill template never reshapes a value with filters or paths. |
| `part` | (/3) The box takes one part of the value: `first` or `last` (a person's whole name of two words, after any title), `day`, `month` or `year` (a date: two-digit day and month, four-digit year), `pounds` or `pence` (an amount, for a box of each). |
| `round` | (/3) The box takes whole pounds, rounded `down`, to the `nearest` pound (a half up) or `up`. Only for money, and only when the procedure or the form says how to round. |
| `map` | (/3) The box's words for each of the case's values: `{ "Not working": "No", "Employed (full-time)": "Yes" }`, matched ignoring case and spacing. A value not in the map is left for the caseworker, never guessed. |
| `page` | (/3) The page of the form the box is on, a number into `pages`. |

An item has at most one of `part`, `round` and `map`.

## Lists

```json
"lists": [{
  "source": "CaseData.householdMember",
  "rows": "page.locator('#members > tbody > tr')",
  "fields": [
    { "target": "row.getByLabel(/^Person \\d+: name$/)", "value": ".memberName" },
    { "target": "row.getByLabel(/^Person \\d+: weekly income \\(£\\)$/)", "value": ".memberIncome", "round": "down" }
  ]
}]
```

The case's rows go in the table's rows in order, the first in the first: each `target` is found within its row
(`row.…`), so one label that fits every row ("Person 1: name", "Person 2: name": `/^Person \\d+: name$/`) is the box
in each. `value` is `.<field>`, a field of the item's (`each` is the item), never a field that isn't. A row's box may
have one of `part`, `round` and `map`, never `page`. When the form has fewer rows than the case, every row is left
for the caseworker, never some people and not others. A field marked `each` is never an item of `fields`: one box
can't take every row.

## How a value goes in

Without a rule, Power Loader puts a value in the shape its box asks for plainly, and leaves the box to the caseworker,
with the reason, when the box doesn't say:

- a date into a box labelled just Day, Month or Year takes that part; into a text box that names a format (DD/MM/YYYY)
  it is written that way; into a date box it goes as a date;
- a person's whole name of two words into a box labelled First name or Last name takes that word; three words, a
  title or a comma are the caseworker's;
- money into a box that says whole pounds goes in only when it has no pence: it is never rounded without `round`;
- an NI number, postcode or phone number too long for its box goes in without its spaces when the box takes that;
- a drop-down gets the option whose value or words are the value, or the only one that starts with it; a radio
  group the button whose value or words are the value, else Yes or No for a plain yes or no; a checkbox is ticked
  for yes and cleared for no;
- in a box that offers a list of suggestions, the suggestion with exactly that value is chosen;
- a file upload and a declaration are always the caseworker's.

With a rule (`part`, `round`, `map`), the value is made by the rule and put in as it is, if the box takes it. The plan
the caseworker sees before filling shows the value and what was done ("813 (813.05 rounded to the nearest pound, as
the template says)").

With `pages`, the page whose locator finds something is the page open: a test there checks its boxes, and passes a
box of another page that a test of this template found on that page. Filling on each page keeps one record.
