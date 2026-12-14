# Arrears chase: report

Written by hand on 2026-12-11 for `docs/plans/procedure-loops.md`, not converted: the demo's intranet has no
page for it, so its `source` has only its date. It uses the demo library's `fields.json` keys. No previous
procedure.

This is the demo's procedure that goes back: a decision's answer sends the caseworker back to an earlier step, to
do the steps from there again.

## What it holds
- 2 systems: Case Manager (`cm`) and the Harbour Homes partner portal (`harbourHomes`), with the ids the other
  demo procedures use for the same systems.
- 2 decisions, c7 › c9, and 3 routes: paid or a plan agreed (c8), not yet with fewer than three reminders (goes
  back to c3), and three reminders with nothing (a rent support review, c10–c13). Every route ends at c15.
- c9's answer No has no steps of its own and `back: "c3"`: after it, the caseworker opens the rent account
  again (c3), reads the arrears again (c4), sends the next reminder (c5) and waits (c6) before c7 is asked again.

## Unsure
- "After three reminders" is a decision the caseworker answers (c9), not a count: a procedure has no counter
  (`procedure-loops.md`, *Not in this version*).
- c3 is gone back to rather than c4, so the visit's words are on the page gone back to; drafting puts c3 on the
  rent account's page (c4's) either way.
- c8 and c11 are notes: what the client paid or agreed (`outcome`), and the form's *Your recommendation*
  (`reason`, the library's field for that box).
- c13 "Submit the review": the caseworker submits it, so `other`.
- c5's email: `{email}` is the client's address on the case; the blanks are the procedure's values.
- c15 "Write what you did and why as a case note": the demo's Case Manager has no box for it, so `other`.
