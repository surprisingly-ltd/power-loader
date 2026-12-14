# Hardship fund award: report

Written by hand on 2026-12-11 for the stress tests of logic a flow can't express, not converted: the demo's intranet
has no page for it, so its `source` has only its date. It uses the demo library's `fields.json` keys where they
exist. No previous procedure.

This is the demo's procedure whose logic goes beyond what a flow can express: every rule in it is one a caseworker
works out, and a flow can only ask them for the answer.

## What it holds
- 4 systems: Case Manager (`cm`), the Harbour Homes partner portal (`harbourHomes`), Benefits and Income
  Verification (`biv`) and the Hardship Fund (`hardship`, demo/hardship/, tools/build-demo-hardship.mjs).
- A decision on an amount (h5, arrears over £500), on an age worked out from the date of birth (h7, h8: 66 or
  older), an "either … or" (h12: not working, or on Universal Credit), a value for each person in the household
  (h15–h18, going back to h15 for the next person), a total of their incomes against a limit (h17, h19: under
  £700), a date worked out from another (h23: 28 days after the notice was served; h24: 28 days from today), and a
  wait with a check again (h28–h31, going back to h28).
- 6 decisions and 7 routes: advice (£500 or less), pension (66 or older, an email to the Pension Support Team),
  not eligible (working, no Universal Credit), and an application with or without a notice, each ending paid
  (h32) or going back to wait again.

## Unsure
- h19 "must be under £700 … if it is £700 or more, stop": a check has no answers, so the stop is in its words.
- h7, h17, h23 and h24 are notes, with their words: the age, the total and the date are worked out (`derive`), and
  the caseworker can change them.
- h27 "Then send the application": the caseworker sends it, in the fill step's words.
- h28 "Wait 14 days": `other`, as a procedure has no wait.

## Changed on 2026-12-12 (version 2026-12-12)
- memberName and memberIncome have `each: "householdMember"` (docs/plans/lists.md): a case keeps a row for each
  person, each round from h15 adds one, and the form's table of people is filled a row each.
- householdIncome is worked out as `{ "sum": ["memberIncome"] }`, everyone's income added up, and h19 compares it
  with £700.
- membersNoted, new: `{ "count": "memberName" }`, the people noted so far. h18's "Yes" holds when it is below the
  people in the household, so the flow works out whether there is anyone else.
