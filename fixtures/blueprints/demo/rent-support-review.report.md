# Rent support review: conversion report

Converted from: Housing Support Team procedures: Rent support review, last reviewed 2026-12-02 (the demo staff
intranet's page, `demo/intranet/rent-support-review.html`, made by `tools/build-demo-systems.mjs`, served at the
address in `source.url`), on 2026-12-04, with the demo library's `fields.json`. Previous blueprint: version
2026-11-02 (converted 2026-12-04); its blueprint id, step ids, value ids and system ids are kept.

## What changed
- Version 2026-11-02 to 2026-12-02, and `source.url`, the procedure's address on the demo intranet.
- New s45 "Check the monthly rent is less than £885." (step 4): a check with `below: 885` on monthlyRent. The
  procedure now states the limit.
- New s46 "A higher rent is for your team leader to review, not you: …" (step 4), right after s45.
- s44 (the checklist) reworded: "the landlord reference, monthly rent (less than £885) and arrears, as in Harbour
  Homes".
- referralStatus has the type hint `choice`: the procedure lists its answers, "(Open, Accepted or Closed)".
- No step or value removed.

## Unsure
- s1 to s7: the procedure's step 1 lists "open the team inbox" and "then open the work queue", and only after
  them says "If the inbox has a referral that is urgent and still open, deal with it before the queue". The
  decision (s3) is placed after the inbox and before the queue (s6), where it happens. s2 and s5 come from the
  step's *Urgent referrals in the team inbox* part. s4's "then come back to the queue" comes from the
  *Decisions at a glance* table (its row for step 1), the only place the procedure says it.
- s6, s7: "Then open the work queue. Pick up the oldest case that isn't done …" are two instructions; split.
- s9 "the name": the library splits a person's name, so it is firstName and lastName (the procedure's own
  email templates also say "[first name] [last name]").
- s15, s16: "Note the monthly rent, …, and compare the tenant's name and address with the case" is one sentence
  with a read and a check; split.
- s45, s46: "Check the monthly rent is less than £885. A higher rent is for your team leader to review, not you:
  give them the case, then go back to the work queue and pick up the next case." The first is a check with the
  procedure's constant (strictly less than, so `below`); the second is what to do when it fails, a jump back to
  the queue, so `other` after it rather than a decision: the procedure asks to confirm the rent, not a question
  with an answer for each case. The *Decisions at a glance* table has a row for it, which is left out like the
  rest of the table. The drafted rule on the review form is what stops a higher rent there.
- s18 "Check the client's messages and the case notes for a move": looking for something, with nothing to
  confirm, so `other`.
- s22 "Does the income record match the case?" is a paraphrase: the procedure gives the three cases as "If …"
  bullets with no question. Only "Otherwise" says to note the employment status, employer and weekly income;
  "Only the spelling of the name differs" says "Use the record" but not what to note, so s27's values are read
  only in the "Otherwise" branch. The person grounding it may want the read in both.
- s30: the question is the procedure's three bullets ("If a Tell us about a change form says My income…").
- s35, s36: the form's parts are a list under "Fill in each part from your notes:", the last of which is "Your
  recommendation: write it yourself…". That part is the note s35, which writes the value `recommendation`; s36
  fills it with the rest. s35 is put before s36 so the value is written before the form is filled.
- s37: "If the client has no arrears and no change that will put them behind, recommend no payment. Otherwise
  …" is a decision whose answers are both about what to recommend (s38, s39, both `other`). They stay in the
  procedure's order, after the form (s36): the procedure gives this guidance on what to recommend after the list
  of the form's parts, though it is about the recommendation written in s35, so grounding may move it.
- s44: the procedure's closing *Checklist* is kept as one check at the end, with its words: it is an instruction
  (what a finished review must have, to confirm before moving on), not a summary of the steps, and the drafted
  yes/no lets the caseworker confirm it.
- Only s45 has a constant: the procedure states no other limit (on the arrears or any amount), so s16, s21 and
  s44 are checks for the caseworker to confirm.
- referralStatus: `choice`, since the procedure lists its three answers; a blueprint carries no options, so the
  person grounding it gives them. referralUrgency has no type hint (the words name no answers); the library's
  field is a choice of Urgent or Routine, which drafting uses, with a note.
- s11, s41: the templates' blanks ("[case number]", "[first name]", "£[arrears]") are copied as the procedure
  writes them. They aren't `{name}`s Power Loader fills in, so the person grounding it may change them to the
  case reference and the flow's fields (`{ref}`, `{firstName}`, `{arrears}`).
- Systems: the team inbox is taken to be in Customer Messages (the procedure links both to the same place and
  names Customer Messages among the four systems it needs).

## Values merged
- changeEffectiveDate: "the effective date" of a change of income (s31) and of a move (s32).
- tenancyRef: "the Landlord reference" (s9), "the landlord reference" (s36), "the Harbour Homes tenancy
  reference" (s9, s11).
- Library keys reused: clientId, firstName, lastName, dob, nino, address, postcode, email, tenancyRef,
  monthlyRent, arrears, tenancyStart, tenancyType, employmentStatus, currentEmployer, weeklyIncome,
  changeEffectiveDate, newWeeklyIncome, tenancyEndDate, referralUrgency, referralRespondBy.
- New: referralStatus, recommendation. The library's `reason` ("Reason for application") may be where the
  recommendation goes on the form; not reused, as it isn't clearly the same thing.

## Other steps
- s4, s5: dealing with an urgent referral (calling, accepting it "in your own system", starting a review).
- s12, s13: a case note, and waiting for the client's reply, then "continue from step 4".
- s18, s19: looking for a move, and which address to use.
- s23 to s25: the income record is someone else's: don't use it, a case note and the case's status, then "go
  back to the work queue and pick up the next case" (a jump back).
- s26: "Use the record, and mention the spelling in your recommendation".
- s29 "Open every message and read any form answers": what it reads is in s30's answers.
- s33 "Note that none was reported": the procedure says to leave the change fields empty, which is the value
  note on changeEffectiveDate.
- s38, s39: what to recommend. s40 "Check every box, then submit": Power Loader never submits. s43: timing.
- s46: a higher rent goes to the team leader, then "go back to the work queue and pick up the next case" (a jump
  back).

## Step numbers
- The procedure's steps are s1–s7 (1), s8–s10 (2), s11–s13 (3, under s10's "No"), s14–s19 with s45–s46 (4,
  in the order s14, s15, s16, s45, s46, s17–s19), s20–s27 (5),
  s23–s25 (6, under s22's first answer), s28–s33 (7), s34–s40 (8), s41 (9), s42–s43 (10). The closing checklist
  is s44.
- "continue from step 4" (s13) is s14; "pick up the next case" in s46 links to step 1, s1. In s36, "(step 2)" is s9, "(step 4)" is s15, "(step 5)" is s27 and
  "(step 7)" is s31–s32. In `intro`, "step 1" starts at s1 and "step 10" is s42–s43.

## Left out
- The *Decisions at a glance* table, which repeats the steps' decisions (except s4's words, above).
- Every *Why we do this* note, and the training examples and named cases in the expandable parts (including the
  new *A rent over the limit*).
- "Started at ______ · Finished at ______", and the page's breadcrumbs, owner and next review date.

## Personal data removed
- None in the steps. The training examples name demo cases by their case references (and *A rent over the limit*
  its rent); they were left out with the examples. The email templates' "[first name] [last name]" and "[case
  number]" are blanks, not people.

## Checker
- No errors, no warnings.
