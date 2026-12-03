# A list of cases in, and text out

**Status: Ready for development.** The owner has confirmed it is attended and paste-only. Three smaller choices have a planned answer each. Reviewed 2026-11-26.

Created: 2026-11-26. Detail: plan, not started; attended and paste-only confirmed by the owner. Builds on `flow-steps-ux.md` (flows, steps, cases), `flow-authoring.md` (the email step and its template), `org-policy-builds.md` (clearing a case, tool switches), `search-steps.md` (no submitting, and reaching a record by its address) and `conflicts-and-fetch-views.md` (the tally and conflicts).

## What was asked for

Two things, in the owner's words:

1. "I want to be able to provide a templated input (e.g. table of name, NI number and case id) and then be able to e.g. trigger a flow for each of those rows."
2. "I also want to be able to try a templated output that can e.g. be posted into another system."

How I read them (the owner has since confirmed both: see *Decisions*):

- The message said "terminated output"; I have taken it as **templated** output, to match the templated input.
- "Posted into another system" I have taken as **pasted**: Power Loader builds the text and the caseworker pastes it. Sending it to another system over the network would be Power Loader submitting something, which `search-steps.md` has just ruled out. If the owner did mean sending, that is a different and much larger question, and this plan doesn't cover it.

## What exists today

- **One case at a time.** A case is one run of a flow (`lib/case.js`). It starts from the start screen with, at most, a case reference typed or taken from the address.
- **A value can be typed** into a case (`manual`), and a typed value wins over what pages say.
- **The email step** has a template: a subject and body with `{field}` names, filled from the case and handed to the mail program (`fillText()` in `lib/journey.js`). That is the only templated text a flow produces.
- **A case can be copied out whole** at Finish, as text for a case note (`caseText()`), in a fixed layout.
- Nothing takes a table in, and nothing produces text in a layout the flow's author chose, other than an email.

## Part 1: a list of cases

### What it is

A **list** is a table the caseworker brings: one row for each case to be worked, with the columns a flow asks for. Working the list means working each row as a case of that flow, one after another.

It is not a new kind of case and not a way to run flows without a person. Every row still becomes an ordinary case, worked through the flow's steps, with a caseworker pressing the green button. What the list removes is finding the next piece of work and typing its details in.

### The template: what a flow asks for

A flow says which values it can be started with:

```json
"start": { "columns": ["ref", "fullName", "nino"] }
```

- `ref` is the case reference; the rest are the flow's own fields.
- In Build this is a short list, *What a list for this flow has in it*, with tick boxes against the flow's fields.
- From it Power Loader makes the template: **Download a blank list** gives a CSV with those column headings (the fields' labels) and nothing else, to fill in Excel or produce from another system.

### Bringing a list in

On a flow's card on the start screen: **Work a list**.

- **Paste** from Excel or any table (the clipboard carries it tab-separated), or **drop a CSV file**. No `.xlsx` reading: paste covers Excel, and a spreadsheet parser is a large thing to add for it.
- Power Loader matches the columns to the template by heading. Headings that don't match are shown with a drop-down to say which column is which, or *ignore*. A column the flow didn't ask for is never kept.
- **Every cell is checked** against its field's type, as a typed value is: an NI number that isn't one, a date that can't be read. Rows with a problem are shown with the reason and can be fixed there or left out. Duplicate references are flagged.
- A limit of 200 rows. A list is a day's work, not a database.
- The caseworker sees the table as Power Loader has read it, with the count, before pressing **Start working this list**.

### Working it

- The start screen shows the list above the flows: *Rent support review: 3 of 12 done*, the rows with a state each (to do, in progress, done, skipped, problem), and one green button: **Start the next: CM-58213**.
- Starting a row starts a case of the flow with that row's reference, and takes the caseworker to the flow's first page. Where that page's address has `{ref}` in it (level 0 of `search-steps.md`), they land on the record.
- **The row's values go into the case as a source, not as typed values.** They appear in the case as a clip named *From your list*. This matters:
  - If the system's page says something different from the list, that is a **conflict**, shown in orange like any other, and the caseworker decides. A typed value would silently win.
  - The identity check that already runs on a clip (a different name or NI number raises "this may be a different person") now has the list to compare against. Opening the wrong record for a row is caught.
- Finishing the case marks the row done and offers the next. **Skip** marks it skipped with an optional reason. Discarding a case puts its row back to *to do*.
- One case at a time, as now. A list doesn't change that.

### What is kept, and for how long

A list holds personal details of several people at once, which nothing in Power Loader does today. So:

- It is kept only in the browser, with the case, and nowhere else. The activity log records that a list of 12 was started and each row's outcome, never a value.
- **A row's details are deleted when its case is finished or skipped.** What stays for a done row is its position, its state and, if the flow makes one, its line of output (part 2). So the list shrinks as it is worked.
- The whole list is cleared by the same rules as a case: when Firefox closes and after the time set without use, with the same warning and receipt. *Discard this list* clears it at once.
- A tool switch, `tools.lists`, which an organisation can turn off.
- The site rules are untouched: a list can't make Power Loader read or fill anywhere a single case couldn't.

## Part 2: text out, in a layout the flow chooses

### What it is

A step that writes text from the case's values, to be pasted somewhere: a case note in another system, a line for a spreadsheet, a block for a system with no form Power Loader can fill.

The email step already is this, with the mail program as the destination. So this is not a new kind of step. The email step becomes **a step that writes something**, with a choice of where it goes: *an email*, or *text to copy*. (In the files: the `email` role keeps working unchanged; a `text` block sits beside `email` in the same kind of step. The owner's list of what a step is gains nothing new: it is still "writing".)

### The template

```json
"text": {
  "label": "Case note for Housing records",
  "format": "text",
  "body": "Rent support review for {fullName} ({nino}).\nArrears at review: {arrears}. Weekly income: {weeklyIncome}.\nDecision: {decision}."
}
```

- `{field}` names as the email step uses, filled with `fillText()`. Dates and money are written as the field's type says.
- **Formats:**
  - `text`: as written.
  - `row`: the values of named columns, tab-separated, which pastes into Excel or a grid as one row. The template is a list of columns, not a body.
  - `csv`: the same, comma-separated with proper quoting, with or without a heading line.
- In Build the author writes the body with a field picker (as for the email step) and sees it filled from a sample case beside it.

### In a case

The open step shows the text as it will be, filled, with anything missing marked (as the fill plan marks a missing answer). The green button is **Copy**. After copying, the step says "On the page: paste it into *Housing records*" and is done when the caseworker says so.

- A value in conflict or missing is shown as such in the preview; the step can be set to refuse to copy until they are settled (`"needs": "all"`), which is the default.
- **Spreadsheet safety:** in `row` and `csv`, a value that begins with `=`, `+`, `-` or `@` is written so that a spreadsheet treats it as text, not as a formula. Case data comes from pages and shouldn't be able to run in someone's Excel.
- The clipboard is outside Power Loader. The receipt at Finish already says that anything copied is the caseworker's to clear; the step says it too, once.

### With a list: one table for the whole list

When a flow worked from a list has a `row` or `csv` step, each case's line is kept against its row as the case finishes (this is the one thing kept after a row's details go). The list then offers **Copy all 12 lines** and **Download as CSV**: a results table for the whole piece of work, in the columns the flow's author chose.

That is the round trip the owner described: a table in (name, NI number, case id), the flow worked for each, a table out.

## What this doesn't do, and why

- **It doesn't run rows unattended.** A flow needs a person: pages to check, forms to submit. A flow made only of fetch steps and a text step could in principle run down a list by itself, reading many people's records in a burst with nobody looking. That is a different thing from casework, with its own questions (who asked for those records to be read, at what rate, with what audit), and it would be the first time Power Loader acted without a press per case. Not in this plan. If it is wanted, it should be asked as its own question.
- **It doesn't send the output anywhere.** Copy and download only.
- **It doesn't read `.xlsx` or write it.** Paste and CSV.
- **It doesn't keep a list between sessions**, beyond the clearing rules a case has.

## Build order

1. **Text to copy:** the `text` block, its three formats and the spreadsheet-safety rule in `lib/journey.js`; validation; export and import; the step in Casework (preview, Copy, missing and conflicts); Build's editor with the sample preview. Useful on its own, before lists exist.
2. **What a flow asks for:** `start.columns`, its editor in Build, *Download a blank list*.
3. **Bringing a list in:** paste and CSV parsing, column matching, cell checks, the review table. Pure functions with unit tests for the awkward inputs (quoted commas, blank lines, a byte-order mark, Windows line endings, a heading row missing).
4. **Working a list:** storage, the start screen's list card, *Start the next*, the *From your list* source, row states, skip, discard.
5. **Clearing:** rows deleted as they finish; the list under clear-on-close and the time limit; teardown and receipt; `tools.lists`.
6. **The list's output:** lines kept per row, *Copy all* and *Download as CSV*.
7. **Demo and tests:** a demo list for the rent support review and a case-note step; Firefox journeys for a list of three (one worked, one skipped, one where the system disagrees with the list and a conflict shows), for the wrong record being caught by the identity check, and for nothing of a list being left after it is cleared.
8. **Docs:** README, the how-it-works page (what a list holds and when it goes), the privacy page, REVIEWERS.md.

## Decisions

The owner's, 2026-11-26: "all this is supposed to be attended, we can't submit stuff."

- Working a list is attended: a caseworker works each row. Nothing runs unattended.
- The output is copied or downloaded and pasted by the caseworker. Power Loader sends nothing.

Still for the owner, each with what is planned:

1. **A row's values as a source that can conflict**, not as typed values that win. Planned: a source.
2. **Deleting a row's details as soon as its case is done**, keeping only its output line. Planned: yes.
3. **200 rows** as the limit.
