# Discretionary housing payment: conversion report

Converted from: `discretionary-housing-payment.html` (version 3, last updated 2026-09-21), on 2026-12-04, with the
demo library's `fields.json`. Previous procedure: none.

## Unsure
- s6 "Does the client get Universal Credit?": the "No" answer jumps ahead ("go straight to step 11"), so its step
  (s7) is `other`; the steps after the decision are not skipped by the procedure.
- s8, s9: item 7, "Open the tenancy … and read the monthly rent and the rent arrears", is a visit and a read in
  one sentence; split. Item 4, "Open BIV … and search for the National Insurance number", is one way of getting
  there, so one step (s4).
- s11 "What is the payment for?" is also the value paymentPurpose read in s3: the person ties the answer to it.
- s12, s13: "work out the weekly shortfall … and write it down. Check the shortfall is more than £0" are two
  instructions, a note and a check (`above 0`).

## Values merged
- amountRequested: "the amount the client has asked for" (s3), "the amount asked for" (s10, s19).
- paymentPurpose: "what it is for" (s3, s19).
- "the client's name" (s2, s19) is the library's firstName and lastName: the library splits a person's name.
- Library keys reused: clientId, firstName, lastName, dob, nino, ucClaim, ucAward, monthlyRent, arrears,
  tenancyStart.
- New: amountRequested, paymentPurpose, weeklyShortfall, decisionReason (not the library's `reason`, "Reason for
  application").

## Other steps
- s7 (a jump ahead), s16 and s17 (asking the client for documents or quotes), s21 "start again from step 3" (a
  jump back).

## Step numbers
- The procedure's items are s1 (1), s2 (2), s3 (3), s4 (4), s5 (5), s6–s7 (6), s8–s9 (7), s10 (8), s11–s17 (9),
  s18 (10), s19 (11), s20 (12), s21 (13).
- "step 11" (s7) is s19; "step 3" (s21) is s3.

## Left out
- The intranet's header, breadcrumbs and footer, *Why £2,000?* (an explanation), and the *Where to find things*
  table.

## Checker
- No errors, no warnings.
