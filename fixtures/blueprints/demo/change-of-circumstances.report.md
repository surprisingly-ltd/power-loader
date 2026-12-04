# Change of circumstances: conversion report

Converted from: "CHANGE OF CIRCS - how to (v2, updated 14/10/2026)", the team leader's rough notes,
`change-of-circumstances.txt` beside this file (written for the demo: the demo intranet has no such page), on
2026-12-04, with the demo library's `fields.json`. Previous blueprint: none.

## Unsure
- s1, s2: "open case in Case Manager (work queue). check its a CoC" is two instructions; split.
- s5, s6: "check tenancy is still live. get the rent + arrears" is two instructions; split.
- s8, s9: "go to BIV, find them by surname, get current employer and weekly pay" is a visit and a read in one
  sentence; split.
- s7 "what has changed?": the three arrows are the answers, in the procedure's words.
- s13 "employer / weekly pay not on any screen?? - the client will need to tell us": unclear whether it is a step
  or a note to the reader; kept as `other`.
- s15 names no system for the form.
- s16: "if arrears are more than £1000 email the income team" is a decision with an empty "No"; it could be a
  check (`arrears above 1000`), but the procedure branches on it rather than asking to confirm it.
- "me" in s12 "speak to me" is the team leader (the note is signed "Team leader").

## Values merged
- monthlyRent: "the rent" (s6); the library's "Monthly rent".
- currentEmployer: "current employer" (s9), "employer" (s13, s15).
- weeklyIncome: "weekly pay" (s9, s13, s15); the library's "Weekly income".
- reason: "a line on what changed + when (goes in the reason box)" (s14) and "reason" (s15); the library's
  "Reason for application", which the procedure calls "the reason box".
- firstName and lastName: "first name" and "surname" (s3), and "name" (s15), which is both, as the library
  splits a person's name.
- Library keys reused: all of them (firstName, lastName, dob, nino, address, postcode, monthlyRent, arrears,
  currentEmployer, weeklyIncome, tenancyEndDate, reason).

## Other steps
- s10 "If BIV hasn't caught up yet use what the client told us in their message": the person decides where the
  values come from.
- s12 "speak to me", s13 above.

## Step numbers
- The procedure's items are s1–s2 (1), s3 (2), s4 (3), s5–s6 (4), s7–s12 (5), s13 (6), s14 (7), s15 (8),
  s16–s17 (9). It cites no step numbers.

## Left out
- The note's signature and its "Rough notes, ask me if stuck", which is in `intro`.

## Checker
- No errors, no warnings.
