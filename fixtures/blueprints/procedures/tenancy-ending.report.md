# When a tenancy is ending: conversion report

Converted from: `tenancy-ending.txt` (version 1.2, last changed 2026-08-03), on 2026-12-04, with the demo
library's `fields.json`. Previous blueprint: none.

## Unsure
- s2, s3: item 2, "Log in to the HH partner portal (…). Search for the tenancy ref from the case.", is two
  instructions; split.
- s4 "write down": copying values off the tenancy page, so a read.
- s5, s6: item 4 is a check with no constant (two dates compared) and what to do if they differ; split.
- s9, s10: "get the new tenancy ref from the portal and add it to the case" is a read and a fill; split.
- s11 "Are the arrears more than 500 pounds?" branches, so it is a decision, not a check.
- s12: the email's subject, what to put in it and "copy in the UC liaison officer" (only if the client is on
  Universal Credit) are parts of one email, so one step; the copy is the email's `cc`, in words, with the
  condition.

## Values merged
- arrears: "the amount owed on the account" (s4), "the arrears" (s11, s12, s13).
- tenancyEndDate: "the date the tenancy ends" (s4), "the end date" (s5, s12, s13).
- Library keys reused: tenancyEndDate, arrears, monthlyRent. New: newAddress, newTenancyRef.

## Other steps
- s6 (ringing the client), s14 to s16: the case's status, waiting for the final rent account, and "go back to
  step 3" (a jump back).

## Step numbers
- The procedure's items are s1 (1), s2–s3 (2), s4 (3), s5–s6 (4), s7 (5), s8–s10 (6), s11–s12 (7), s13 (8),
  s14–s16 (9).
- "go to 7" (item 6's NO, which has no step) is s11; "step 3" (s16) is s4.

## Left out
- The heading and "Questions about this procedure", which is in `intro`.

## Checker
- No errors, no warnings.
