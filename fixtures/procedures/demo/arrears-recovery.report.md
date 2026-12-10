# Rent arrears recovery: conversion report

Converted from: Housing Support Team procedures: Rent arrears recovery (the demo staff intranet's page,
`demo/intranet/arrears-recovery.html`, made by `tools/build-demo-systems.mjs`, served at the address in
`source.url`), on 2026-12-10, with the demo library's `fields.json`. No previous procedure.

This is the demo's deep procedure: its decisions nest eight deep, so most routes through it are only met by
some cases. Each route has at least two cases in the demo data (`recoveryCases` in the generator), and the page
names one per route as its training example.

## What it holds
- 3 systems: Case Manager (`cm`), the Harbour Homes partner portal (`harbourHomes`) and Benefits and Income
  Verification (`biv`), with the ids the other demo procedures use for the same systems.
- 8 decisions, nested r5 › r8 › r12 › r17 › r21 › r23 › r26 › r30, and 9 routes: arrears advice (r6), ask
  Harbour Homes to hold off (r9), ask Harbour Homes not to go to court yet (r13), a discretionary housing
  payment without Universal Credit (r18a–r18e), a managed payment in place (r22), a discretionary housing
  payment for a client in work (r24a–r24e), chase an alternative payment arrangement (r27, r28), ask for one
  (r31, r32), and ask the client (r33). Every route ends at r34 and r35.
- Pages only some routes reach: the notice of seeking possession (r10, r11, r14), the Universal Credit award
  (r19, r20, r27), the case notes (r29, r31) and the discretionary housing payment form (r18a, r24a).

## Unsure
- r5's question: the page says "If the arrears are no more than two months' rent … Otherwise", with the
  example's rule that exactly two months counts as no more. The question is put the other way round, "Are the
  arrears more than two months' rent?", with No first, as the page gives that branch first.
- r7 "On the tenancy page, look at Legal action" and r25 "Look at the award's Alternative payment
  arrangement": looking, with nothing to note, so `other`.
- r12 "Has the court listed a hearing date?" paraphrases "If the hearing date is not yet listed".
- r17, r21, r23: step 7 gives these as nested "If" bullets. The page's own summary (*How the decisions fit
  together*) asks them as questions, and their order there, Universal Credit, then who it is paid to, then work,
  is the order kept.
- r18a–r18e and r24a–r24e: step 8 is reached from two places (no Universal Credit, and paid to a client in
  work), so its steps are under both answers, with their own ids. A grounded page for one serves the other.
- r18b, r24b: "Under Why is help needed? write in your own words why" is a note, before the fill so the value
  is written first. The value is `reason`, the library's field for that box.
- r16 reads `ucClaim`, "what it says for Universal Credit", which the form's Universal Credit box takes.
- r26 and r30: step 10 says both in one paragraph: "If one has been requested … Otherwise open the case notes
  … if a note says the client agreed … otherwise …". Two decisions, the second only when none was requested.
- r33, r32: step 12 gives two templates under "If the client has agreed … Otherwise"; that question is r30's,
  so the templates go under its answers.
- Email templates: the blanks are the procedure's values: [first name] {firstName}, [last name] {lastName},
  [tenancy reference] {tenancyRef}, [case reference] {caseRef}, "£[arrears]" {arrears}, [date the notice was
  served] {noticeServed}, [hearing date] {hearingDate}, [claim reference] {ucRef}, [housing element]
  {housingElement}, [date it was asked for] {apaRequested}, [date they agreed] {consentDate}, and [the
  client's email] {email}. Each is noted on the route before its email. rents.team@example.com (Harbour Homes'
  recovery team) and uc.payments@example.org (the Universal Credit service) are as the page gives them.
- r34: "Write what you did and why as a case note, in your own words" is a note (`outcome`); the demo's Case
  Manager has no box for it, so nothing fills it.
