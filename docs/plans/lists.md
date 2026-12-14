# Lists in one case

A procedure often does the same thing for each of several: note each person in the household, their name and weekly
income, then add them up. Until now a round of steps that went back for the next person kept only the newest
person's values (`procedure-loops.md`, *A case*: newest wins), and the caseworker added the incomes up with a
calculator. This plan keeps every person, a row each, in one case.

## The design

1. **Procedure 2, flow 2: `each`.** A value marked `"each": "<item>"` (`householdMember`: an item's id, camel case,
   letters and digits, up to 40) is one for each item. A round of the steps that go back for the next adds a row
   instead of replacing the last. A value without `each` reads exactly as before, newest wins. `each` is a version 2
   key: a procedure using it is `powerloader-procedure/2`, a flow `powerloader-flow/2` (library format 3). A
   version 1 file with `each` warns that it is a key that version doesn't use and drafts as before, one value.
2. **The case.** Rows live in `c.lists = { [item]: { rows: [{ id, values, from }], open, seq } }`
   (`extension/lib/lists.js`). Clips stay the evidence; a row's `from` names the clip each value came from, or
   `typed`. A list field's state is `{ status: 'list' | 'missing', list, rows: [{ rowId, value, valid, … }] }`,
   never a settled value.
   - A clip's values of an item go into the row that page was clipped into before, in any round (a row keeps the
     pages clipped into it, `src`: `profile|address`) when it still shows that row's item: its naming values (a name)
     agree, or with none to compare, every value both have (a system that shows everyone at one address shows the
     next person there). Else the open row when the clip replaces no value another page gave it (another page of the
     same person), else a new row. A new row that would repeat a row's values (the same person from another address)
     isn't added, and the clip says which row has them; a twin needs a naming value, never an amount, date or yes/no
     alone. Auto-clip doesn't clip a page
     clipped in an earlier round; the caseworker can.
   - A value the caseworker typed or changed is never replaced by a page: a page's value that differs is kept
     beside it (`clash`), a conflict as other values have, decided in the row with *Keep mine* or *Use the page's*.
     Nothing is worked out from a list while a row is in conflict.
   - The clip says which row (person) it went into, with a way to move its values to another row or a row of their
     own (a page clipped late, for an earlier person).
   - Going back (`goBack()`) closes the open row of the items its steps read or ask to be typed: the next round's
     values make a new row, even when they are the same (twins on the same income).
   - A clip removed takes its values from the rows, and a row left with none.
   - The Case tab shows a list as one table: a row each, with Change (and Remove in it), and Add. Its columns have
     short headings (the full words behind ⓘ), and a cell to fix or in conflict says so in words. A value worked out
     from it that can't be yet says it waits for every person's value. Typed values for a step done manually go into
     this round's row.
   - A list holds at most `MAX_ROWS` = 11 rows: one a round (`MAX_ROUNDS` + 1). A clip into a full list adds no row
     and says so.
3. **Worked out from a list.** `derive` gains `count` (rows with the value), `min` and `max` (money, number or date),
   and `sum` of a single `each` value (every row added up). A sum, least or most isn't worked out while a row has the
   value missing or not valid: never a total that leaves someone out. Decisions compare these, never the list value
   itself (`equals`, a comparison: refused; `present`/`missing` allowed).
4. **Fills.** A fill template's `lists` (already in profile /2) are filled: `{ source: "CaseData.<item>", rows,
   fields: [{ target: "row.…", value: ".<key>", rule? }] }`. The case's rows go into the table's rows in order. When
   the form has fewer rows than the case (its last case row's boxes aren't on the page), every row is left for the
   caseworker. A plain item mapping a list field is the caseworker's. A form filled is stale when the case's rows,
   in order, aren't the rows it was filled with (a person added, removed or moved). W2's refusal of a rule in a row's box is
   lifted (one of `part`, `round`, `map`; never `page`).
   - Mapping a flow's form: the AI names the first row's box; `everyRow()` turns its label into one for every row
     (each digit run becomes `\d+`), kept only when it finds exactly one box in each of the table's rows (the
     boxes grouped by their row).
   - The Playwright export writes a form's plain boxes, and its rows as a `test.fixme()` of their own.
5. **Emails.** No new syntax: a body line with a list's `{key}` in it is written once a row. A row without a value
   its line needs is missing, as a value is. A list in an email's to, cc or subject is refused, and so is a line with
   values of two lists (which rows would pair?).
6. **Everything else.** validateFlow (`fill-list`, derive and condition checks), the library checks, Visualise
   (the edge back says "a row for each household member"), the assistant (`procedure.md`, `flow.md`, `write_steps`,
   make_template's words, its prompt), the procedure schema and fixtures, the procedure-convert skill, the drive
   harness (`rows` and `worked` in a scenario's case).
7. **Demo.** Hardship fund award: `memberName` and `memberIncome` have `each`; `householdIncome` is
   `{ sum: ["memberIncome"] }`; `membersNoted` (new) is `{ count: "memberName" }`, and h18 "Anyone else?" is worked
   out from it against the people in the household. The scenario checks case A's three rows and the total and count.
8. **Privacy.** Rows are case values: the AI boundary knows them as it knows other values (typed rows, and clips
   of rounds gone back over, now included), and they are never in a flow's files, the procedure or a prompt. A
   drafted list value whose id ends in `Name` or whose name says name has `"privacy": "person_name"`, and a field
   whose key ends in `Name` is a person's name to the boundary when the library doesn't say otherwise, so household
   members' names are masked as known values.
9. **Waits.** A bookmark (`lib/bookmarks.js`) keeps no value, so a Resumed case has no rows. It keeps the number of
   rows each list had (`lists: { householdMember: 3 }`, numbers only). On Resume nothing is worked out from a list (a
   count, a total, and so "Anyone else?" and the £700 limit), and no form's rows or email's lines are filled from it,
   until it has that many rows again. While a step still to do uses the list, the Steps tab says it must be noted
   again ("3 before the wait, 1 now"), with *Fewer now: 1 is right* for a household that changed during the wait.

## Formats

| File | Version | What's new |
|---|---|---|
| procedure | 2 | a value's `each`; `derive` `count`, `min`, `max`; `sum` of one `each` value |
| flow | 2 | a field's `each`; the same derive kinds |
| profile (fill) | 2 | none: `lists` was in /2 already; only flow 2 fields are lists |

Each file is written at the lowest version that holds what it uses. A library's older formats are untouched.

## Decisions

- **Rows beside clips, not values in clips.** A clip keeps its values as read; the rows say which clip each value
  came from. The alternative, a list value per clip, would make removing or re-clipping a page change other people.
- **The open row.** A second page of the same person fills that person's row; the alternative (a row a clip) would
  split one person over two rows.
- **No email syntax.** A line with a list is written once a row. The alternative, `{memberName|each}`, is explicit
  but one more thing to learn and validate.
- **Fill lists stay /2.** The alternative, a new /4 for filled lists, would be a version for something /2 already
  holds.
- **Fewer rows: all the caseworker's.** The alternative, filling the rows there are, leaves some people out of an
  application without saying so on the form.
- **A sum waits for every row.** The alternative, a total of the rows that have a value, can pass a limit wrongly.

## Not in this version

- Tables whose rows share one label (no number to tell them apart): the boxes are left for the caseworker.
- A form with an Add row button: rows are filled only where the form already shows them.
- A list in a link's address or a fetch.
- Lists of lists, and lists across cases.
