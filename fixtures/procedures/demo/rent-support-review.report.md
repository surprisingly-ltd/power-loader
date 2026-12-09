# Rent support review: conversion report

Converted from: Housing Support Team procedures: Rent support review (the demo staff intranet's page,
`demo/intranet/rent-support-review.html`, made by `tools/build-demo-systems.mjs`, served at the address in
`source.url`), on 2026-12-09, with the demo library's `fields.json`. Previous procedure: version 2026-12-02
(converted 2026-12-04); its procedure id, step ids, value ids and system ids are kept.

## What changed
- Version 2026-12-02 to 2026-12-09. The procedure now says to note the case reference, to put the tenancy start
  date and type and the employment status on the review form (which has boxes for them), to note the review's
  reference from the screen after submitting, and to give that reference in the email to the income team.
- s2 is `other`, with no `reads`: the procedure describes the Referral section ("giving its urgency, its status
  … and the date to respond by") to tell a referral from an enquiry, but never says to note them, and nothing
  uses them: whether a referral is urgent and still open is the caseworker's answer to s3. The values
  referralUrgency, referralStatus and referralRespondBy are removed.
- s9 reads caseRef ("the case reference from Case summary"), first. New value caseRef, *Case reference*.
- s15 lists the tenancy types, "(Assured, Assured shorthold or Starter)": tenancyType has the type hint `choice`.
- s36 fills tenancyStart, tenancyType and employmentStatus too, as its words now say.
- s40 is "Check every box, then submit." on its own; new s47 "The screen that follows gives the review's
  reference (RSR- and five digits): note it for the email." reads the new value reviewRef, *Review reference*,
  on no system: the screen is the form's own, not a page of Case Manager the procedure links to.
- s11, s41: the templates' blanks are the procedure's values: [case number] and [case reference] are {caseRef},
  [first name] {firstName}, [last name] {lastName}, [client ID] {clientId}, [tenancy reference] {tenancyRef},
  [review reference] {reviewRef}, and "£[arrears]" {arrears}, as the arrears are shown with their £. Each is
  noted on that step or before it. s11's `to` is {email}: "the client, at the address on the case" is the email
  address s9 notes.
- s44 (the checklist): "an email to the income team with the review's reference".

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
- tenancyType: `choice`, since the procedure lists its three types; a procedure carries no options, so the
  person grounding it gives them. The library's field has no type, which drafting uses, with a note.
- s11, s41: each blank in the templates became the value it names (*What changed*). The case's own reference is
  read off the case (caseRef) rather than `{ref}`, which only a flow that chooses its case sets.
- Systems: the team inbox is taken to be in Customer Messages (the procedure links both to the same place and
  names Customer Messages among the four systems it needs).

## Values merged
- changeEffectiveDate: "the effective date" of a change of income (s31) and of a move (s32).
- tenancyRef: "the Landlord reference" (s9), "the landlord reference" (s36), "the Harbour Homes tenancy
  reference" (s9, s11).
- Library keys reused: clientId, firstName, lastName, dob, nino, address, postcode, email, tenancyRef,
  monthlyRent, arrears, tenancyStart, tenancyType, employmentStatus, currentEmployer, weeklyIncome,
  changeEffectiveDate, newWeeklyIncome, tenancyEndDate.
- New: caseRef, recommendation, reviewRef. The library's `reason` ("Reason for application") may be where the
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
- s38, s39: what to recommend. s40 "Check every box, then submit": the caseworker submits, never Power Loader. s43: timing.
- s46: a higher rent goes to the team leader, then "go back to the work queue and pick up the next case" (a jump
  back).

## Step numbers
- The procedure's steps are s1–s7 (1), s8–s10 (2), s11–s13 (3, under s10's "No"), s14–s19 with s45–s46 (4,
  in the order s14, s15, s16, s45, s46, s17–s19), s20–s27 (5),
  s23–s25 (6, under s22's first answer), s28–s33 (7), s34–s40 and s47 (8), s41 (9), s42–s43 (10). The closing checklist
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
  number]" are blanks, not people; they are `{firstName} {lastName}` and `{caseRef}` now.

## Checker
- No errors, no warnings.
