# Change of circumstances: conversion report

Converted from: "CHANGE OF CIRCS - how to (v3, updated 02/12/2026)", the team leader's rough notes,
`change-of-circumstances.txt` beside this file (written for the demo: the demo intranet has no such page), on
2026-12-04, with the demo library's `fields.json`. Previous procedure: version 2 (converted 2026-12-04); its
procedure id, step ids, value ids and system ids are kept, and new steps take s18 onwards.

## What changed
- Version 2 to 3, updated 2026-12-02.
- s2 reworded, "check case type says Change of circumstances" (was "check its a CoC"): now a check with
  `equals: "Change of circumstances"` on the new value caseType.
- s3 and s15 also read and fill the phone number (new value phone).
- Item 5's income branch now asks a question after going to BIV (s8): new s18 "has it caught up yet?", with s9
  under its "Yes". s10, "If BIV hasn't caught up yet use what the client told us in their message", is reworded as the "No"
  answer's instruction, "get the weekly pay the client told us in their message (Customer Messages)": the same
  instruction, so the same id, now a `read` on Customer Messages (kind `other` before).
- The moving branch gains s19 (the bedrooms in the new place, new value bedrooms) and s20 (whether they have told
  Harbour Homes, new value toldLandlord), both `note`s: the client's answers.
- New item 7: s21 "weekly pay has to be more than £0 …", a check with `above: 0` on weeklyIncome, and s22 "so if
  it's £0 speak to me".
- s17's email gains cc, subject and body. New system messages (Customer Messages).
- No step or value removed.

## Unsure
- s1, s2: "open case in Case Manager (work queue). check case type says Change of circumstances" is two
  instructions; split. The check's constant is the procedure's words, "Change of circumstances".
- s5, s6: "check tenancy is still live. get the rent + arrears" is two instructions; split.
- s8, s18, s9: "go to BIV, find them by surname. has it caught up yet? … yes -> get current employer and weekly
  pay": the visit comes first, then the question, then the read under its "Yes".
- s7 "what has changed?": the three arrows are the answers, in the procedure's words. s18 is the income arrow's
  own question, after s8, with "yes" and "no" as its answers ("Yes" and "No").
- s10: the client's message is in Customer Messages, which the notes name; it gives only the weekly pay, so the
  employer stays as BIV has it or as s13 says.
- s13 "employer / weekly pay not on any screen?? - the client will need to tell us": unclear whether it is a step
  or a note to the reader; kept as `other`.
- s21, s22: "weekly pay has to be more than £0 - no income at all is a new claim not a CoC, so if it's £0 speak
  to me". "More than £0" is strictly more, so `above: 0`; the explanation stays with the check. "so if it's £0
  speak to me" is what to do when the check fails: kept as `other` after it, not a decision, since the notes ask
  to confirm the pay rather than a question with steps for each answer.
- s15 names no system for the form.
- s16: "if arrears are more than £1000 email the income team" is a decision with an empty "No"; it could be a
  check (`arrears above 1000`), but the procedure branches on it rather than asking to confirm it.
- s17: "cc me" is the team leader (the notes are signed "Team leader"), so `cc` is "the team leader". The subject
  and body are copied with their `{ref}` and `{arrears}`, which the notes say the email templates fill in from
  the case: `{ref}` is the case reference and arrears is a value of this procedure. The sentence saying so stays
  in s17's text.
- "me" in s12 "speak to me" and s22 is the team leader.
- caseType is only checked, never read, so it is typed (or confirmed) by the caseworker; the person grounding it
  may read it from the case page instead.

## Values merged
- monthlyRent: "the rent" (s6); the library's "Monthly rent".
- currentEmployer: "current employer" (s9), "employer" (s13, s15).
- weeklyIncome: "weekly pay" (s9, s10, s13, s15, s21); the library's "Weekly income". In s10 it is the weekly pay
  the client reported, which goes in the same box on the form.
- reason: "a line on what changed + when (goes in the reason box)" (s14) and "reason" (s15); the library's
  "Reason for application", which the procedure calls "the reason box".
- firstName and lastName: "first name" and "surname" (s3), and "name" (s15), which is both, as the library
  splits a person's name.
- phone: "phone no" (s3), "phone" (s15); the library's "Telephone".
- Library keys reused: firstName, lastName, dob, nino, address, postcode, phone, monthlyRent, arrears,
  currentEmployer, weeklyIncome, tenancyEndDate, reason. New: caseType, bedrooms (type `number`: "how many"),
  toldLandlord (type `boolean`: "(y/n)").

## Other steps
- s12 "speak to me", s22 "so if it's £0 speak to me" (above), s13 (above).

## Step numbers
- The procedure's items are s1–s2 (1), s3 (2), s4 (3), s5–s6 (4), s7–s12 with s18–s20 (5), s13 (6), s21–s22 (7),
  s14 (8), s15 (9), s16–s17 (10). It cites no step numbers.

## Left out
- The notes' signature and its "Rough notes, ask me if stuck", which is in `intro`.

## Personal data removed
- None: the notes name no person, case, address or personal email address (income.team@example.org is a team's).

## Checker
- No errors, no warnings.
