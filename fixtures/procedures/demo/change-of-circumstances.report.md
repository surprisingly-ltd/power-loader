# Change of circumstances: conversion report

Converted from: "CHANGE OF CIRCS - how to (v4, updated 09/12/2026)", the team leader's rough notes,
`change-of-circumstances.txt` beside this file (written for the demo: the demo intranet has no such page), on
2026-12-09, with the demo library's `fields.json`. Previous procedure: version 3 (converted 2026-12-04); its
procedure id, step ids, value ids and system ids are kept.

## What changed
- Version 3 to 4, updated 2026-12-09.
- s6 "get the arrears" (was "get the rent + arrears"): reads arrears only. Value monthlyRent removed: no step uses
  it now.
- s10, the "No" answer of s18, "ask the client for their new employer and weekly pay and type them into the form
  yourself" (was "get the weekly pay the client told us in their message (Customer Messages)"): kind `other` (was
  a `read` on Customer Messages). System messages (Customer Messages) removed: no step is on it now.
- s11 "ask them the date their tenancy ends" (was "get the date the tenancy ends from the portal"): a `note` of
  tenancyEndDate, the client's answer (was a `read` on Harbour Homes, which shows no end date).
- s23 "check it over, then submit it" (`other`, the end of item 9) and s24 "copy the reference (COC-…) off the
  screen you get once it's submitted - it goes in the email" (`read` of the new value cocRef, item 10), after s15.
- s17's subject and body use `{cocRef}` (were `{ref}`, the case reference, which the flow had no step to set), and
  the body names the client with `{firstName}` and `{lastName}`.

## Unsure
- s1, s2: "open case in Case Manager (work queue). check case type says Change of circumstances" is two
  instructions; split. The check's constant is the procedure's words, "Change of circumstances".
- s5, s6: "check tenancy is still live. get the arrears" is two instructions; split.
- s8, s18, s9: "go to BIV, find them by surname. has it caught up yet? … yes -> get current employer and weekly
  pay": the visit comes first, then the question, then the read under its "Yes".
- s7 "what has changed?": the three arrows are the answers, in the procedure's words. s18 is the income arrow's
  own question, after s8, with "yes" and "no" as its answers ("Yes" and "No").
- s10: "type them into the form yourself": the client's answers are typed, not read, so it is `other`, not a
  `note` of a value (currentEmployer and weeklyIncome are read in s9 on the other answer).
- s13 "employer / weekly pay not on any screen?? - the client will need to tell us": unclear whether it is a step
  or a note to the reader; kept as `other`.
- s21, s22: "weekly pay has to be more than £0 - no income at all is a new claim not a CoC, so if it's £0 speak
  to me". "More than £0" is strictly more, so `above: 0`; the explanation stays with the check. "so if it's £0
  speak to me" is what to do when the check fails: kept as `other` after it, not a decision, since the notes ask
  to confirm the pay rather than a question with steps for each answer.
- s15 names no system for the form, and s24 none for the screen after it: both are the form's site.
- s16: "if arrears are more than £1000 email the income team" is a decision with an empty "No"; it could be a
  check (`arrears above 1000`), but the procedure branches on it rather than asking to confirm it.
- s17: "cc me" is the team leader (the notes are signed "Team leader"), so `cc` is "the team leader". The subject
  and body are copied with their `{cocRef}`, `{firstName}`, `{lastName}` and `{arrears}`, which the notes say the
  email templates fill in from the case: each is a value of this procedure. The sentence saying so stays in s17's
  text.
- "me" in s12 "speak to me" and s22 is the team leader.
- caseType is only checked, never read, so it is typed (or confirmed) by the caseworker; the person grounding it
  may read it from the case page instead.

## Values merged
- currentEmployer: "current employer" (s9), "employer" (s13, s15).
- weeklyIncome: "weekly pay" (s9, s10, s13, s15, s21); the library's "Weekly income". In s10 it is the weekly pay
  the client tells the caseworker, which goes in the same box on the form.
- reason: "a line on what changed + when (goes in the reason box)" (s14) and "reason" (s15); the library's
  "Reason for application", which the procedure calls "the reason box".
- firstName and lastName: "first name" and "surname" (s3), and "name" (s15), which is both, as the library
  splits a person's name.
- phone: "phone no" (s3), "phone" (s15); the library's "Telephone".
- tenancyEndDate: "the date their tenancy ends" (s11); the library's "Tenancy end date".
- Library keys reused: firstName, lastName, dob, nino, address, postcode, phone, arrears, currentEmployer,
  weeklyIncome, tenancyEndDate, reason. New: caseType, bedrooms (type `number`: "how many"),
  toldLandlord (type `boolean`: "(y/n)"), cocRef ("the reference (COC-…)", text: its note says where it is).

## Other steps
- s10 (above), s12 "speak to me", s22 "so if it's £0 speak to me" (above), s13 (above), s23 "check it over, then
  submit it" (the caseworker submits; Power Loader never does).

## Step numbers
- The procedure's items are s1–s2 (1), s3 (2), s4 (3), s5–s6 (4), s7–s12 with s18–s20 (5), s13 (6), s21–s22 (7),
  s14 (8), s15 and s23 (9), s24 (10), s16–s17 (11). It cites no step numbers.

## Left out
- The notes' signature and its "Rough notes, ask me if stuck", which is in `intro`.

## Personal data removed
- None: the notes name no person, case, address or personal email address (income.team@example.org is a team's).

## Checker
- No errors, no warnings.
