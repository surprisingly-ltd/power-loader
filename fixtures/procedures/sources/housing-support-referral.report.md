# Triage a housing support referral: conversion report

Converted from: `housing-support-referral.md` (procedure HS-07, revised 2026-11-02), on 2026-12-04, with the demo
library's `fields.json`. Previous procedure: none.

## Unsure
- s3, s4: "Make sure the respond-by date hasn't passed. If it has, tell your team leader today." are two
  instructions: a check on a date, with no constant (`below` and `above` are for amounts), and what to do.
- s6 and s8: the urgency and the risk level are answers to decisions and also values the form takes (s15):
  referralUrgency is read in s2, riskLevel is only filled. The person ties them.
- s8 "Assess the risk of the client losing their home. Which risk level is it?": the first sentence leads into
  the question (the assessment is how it is answered), so it stays with the decision.
- s10, s11: the consent question's answer is the library's `consent` ("Consent to share with partners"), which
  s11 fills in the partner sharing section of the referral form, on Case Manager (where item 8 says the form is).
  The person ties the answer to the value.

## Values merged
- referralRespondBy: "the date to respond by" (s2), "the respond-by date" (s3, s15).
- "the client's name" (s2, s5) is the library's firstName and lastName: the library splits a person's name.
- Library keys reused: firstName, lastName, dob, referralReason, referralUrgency, referralRespondBy, riskLevel,
  consent.
- New: riskReason.

## Other steps
- s4 (telling the team leader), s7 (phoning), s12 (asking for consent), s13 (booking a visit), s17 "Repeat from
  step 1" (a loop).

## Step numbers
- The procedure's items are s1 (1), s2 (2), s3–s4 (3), s5 (4), s6–s7 (5), s8–s13 (6), s14 (7), s15 (8), s16 (9),
  s17 (10).
- "step 1" (s17) is s1.

## Left out
- The *Good to know* table and its note are in `intro`.

## Checker
- No errors, no warnings.
