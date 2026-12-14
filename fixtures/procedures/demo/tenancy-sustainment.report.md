# Tenancy sustainment: conversion report

Converted from: "TENANCY SUSTAINMENT - REFERRAL AND REVIEW (Version 2, last reviewed March 2024)",
`tenancy-sustainment.txt` beside this file (written for the demo: the demo intranet has no such page), on
2026-12-11, with the demo library's `fields.json`. Previous procedure: none.

**This procedure is messy on purpose.** It is the demo's test of a written procedure as they often are: vague,
contradictory, out of order, naming a system nobody has, with steps done away from the computer, a paper form,
a step that is really three and a procedure that is really two. It is converted the way a hurried conversion
would, keeping the procedure's mess in the file rather than fixing it, so that Power Loader's checks, drafting and
the assistant meet it (`tests/js/messy-procedure.test.js`, and the drive scenario
`tests/tools/assistant-drive/scenarios/tenancy-sustainment.json`). A real conversion would ask the procedure's
owner about everything under *Unsure* before publishing it.

## Unsure
- s2 "check the client's details.": vague. Which details isn't said; a `check` with no constant, so the
  caseworker confirms it. The referral (s13) fills the name, date of birth, phone and address, which no step reads.
- s3: the Housing Register (HRS) is named only here. Nobody may still have it.
- s4: a phone call, and waiting for a call back: done away from the computer, so `other`.
- s5 and s11 contradict each other: s5 emails the landlord, s11 says never contact the landlord directly. Both
  kept, in the procedure's order.
- s5's email uses the arrears and the landlord reference, which are only read at s7, after it.
- s6 "Look at the account.": vague; the account is the rent account on Harbour Homes (s7), but s6 names no system.
- s9, s10: "more than £500" is `above: 500`; "Under that … speak to your senior" is what to do when the check
  fails, kept as `other`.
- s12: the consent form is a PDF to download, print and have signed on paper. Converted as a `fill` of consent,
  as "fill in a form" reads, though no system has a page for it.
- s13 is three instructions in one item (fill in the referral, update the address in Case Manager, post the
  client a copy), kept as one `fill` step. The referral names no system.
- s14 "Visit the property": a visit to a home, not to a system: `visit` with no system.
- s15 to s20 are Part B, the review six weeks later. s15 "Six weeks after the referral, set yourself a reminder" is a
  `wait` of 42 days (format 2), so the review follows the wait in this procedure rather than being a second one.
  Its words about a calendar reminder are kept: the case shows the date to check again, and nothing reminds anyone.

## Values merged
- None. nino ("NI number", s8) and niNumber ("National Insurance no.", s13) are the same thing under two names, kept
  apart as the procedure names them.
- Library keys reused: arrears, tenancyRef, nino, firstName, lastName, dob, phone, address, postcode, riskLevel,
  consent. New: previousTransfer, niNumber, arrearsNow, closingNote.

## Other steps
- s4, s10, s11, s20 (above).

## Step numbers
- The procedure's items are s1–s2 (1), s3 (2), s4 (3), s5 (4), s6 (5), s7 (6), s8 (7), s9–s10 (8), s11 (9),
  s12 (10), s13 (11), s14 (12), s15 (13), s16 (14), s17–s20 (15). It cites no step numbers.

## Left out
- "Part A - the referral" and "Part B - the review (six weeks later)", headings; their words are in `intro`.

## Personal data removed
- None: the procedure names no person, case, address or personal email address.

## Checker
- No errors. Four warnings, each kept on purpose (above): s5 uses values before s7 reads them; s12 and s13 read
  like work away from the computer; nino and niNumber look like the same value. s15 is a wait, so the later work
  after it isn't a warning.
