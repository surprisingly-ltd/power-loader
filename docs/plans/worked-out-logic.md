# Worked out: decisions on amounts and dates, either … or, worked-out values, and waits

**Status: Built, for review.** Round 2 of the logic work (package W1), from the E4 stress run's proposals PR-1,
PR-2, PR-3, PR-5 and PR-6 and the E6 finding M7. Written 2026-12-12.

Builds on `procedures.md` (the procedure format, drafting by rule), `decision-steps.md` (decisions as choice
fields), `procedure-loops.md` (going back) and `visualise.md`.

## What was asked for

A procedure says "if the arrears are over £500", "if the client is 66 or older", "if they are not working or get
Universal Credit", "work out the review date, 28 days after the notice", "wait 14 days, then check again". Until
now a flow worked none of this out: each decision was the caseworker's answer, each worked-out value was typed,
and a wait was only words. This adds:

1. **Decisions on an amount or a date (PR-1).** A procedure answer's `when`; a flow condition `{ field, is, value }`
   with `is` one of `above`, `below`, `atLeast`, `atMost` (money and numbers) or `before`, `after`, `atLeast`,
   `atMost` (dates). The other side is a constant, `"today"` for a date, or another value.
2. **Either … or (PR-2).** `{ any: [ … ] }`, 2 to 10 conditions, beside the list where all must hold.
3. **Worked-out values (PR-3).** A value's `derive`: an age from a date, a sum, a date some days after another (or
   today), today; or a list of up to 3 of them, the first that can be worked out. A decision worked out from values
   is a choice field whose `derive` is `{ choose: [{ option, when }, …, { option }] }`.
4. **Wait (PR-5).** A step kind `wait`, with `days` (1 to 365).
5. **A check that stops the route (PR-6).** No new key: it is a decision with a `when` and an answer that stops.
6. **A procedure that is really two (E6 M7).** The later part follows a wait in the same procedure.

Lists ("for each household member", PR-4) are a plan of their own: `lists.md`.

## Settled

1. **Worked out, and changeable.** A decision with a `when` is answered from the case's values, with the reason
   ("Over £500 (from Arrears £1,623.55)"), and the caseworker can change it; the change is marked ("You chose …;
   worked out: …") and can be undone. A worked-out value is the same: "Worked out: 43 (from Date of birth)".
   Nothing is hidden from the caseworker and nothing is final until they go on.
2. **Only from what is known before.** A decision may only use values read, written down or worked out before it
   on its route; a worked-out value only values that are gathered or worked out themselves. Checked in the
   procedure (`validateProcedure()`) and the flow (`validateFlow()`, the library's `fields.json` checks).
3. **Answers that don't overlap and leave nothing out.** At most one answer without a `when` (the otherwise).
   Answers that compare one value with constants must not overlap and, with no otherwise, must cover every value.
   A comparison must fit the value's type (`above` on a date is an error; `before` on money is an error).
4. **No cycles.** A worked-out value can't depend on itself, through any number of others.
5. **A wait sets the case aside, with a bookmark (decided: "Resume from a bookmark").** At a wait the caseworker
   chooses *Set aside until 26 Dec*. The case is deleted as Finish deletes it (outcome `waiting`, logged
   `set_aside_case`; nothing about retention changes), and a bookmark is kept on this computer (`lib/bookmarks.js`,
   storage key `bookmarks`): the flow (a library flow by its path) and its version (a hash of its steps and fields), the case
   reference, the wait step and its name, the days and the date to check again, the steps done before it (done as
   the case shows them, so a form submitted is done; by id, with their names), and how many times each step has
   gone back (numbers only, so the most rounds still holds), how many rows each list had (numbers only,
   `lists.md`), and the ids of the forms submitted (submitted again on Resume). No value of the case. One for the same flow and
   reference replaces the one before, and the sidebar says so. A case with
   no reference is asked for one first, so the bookmark says which case it is.
6. **Waiting cases on the start screen.** *Waiting cases* lists the bookmarks, due ones first, each by its date,
   with *Resume* and *Remove* (Removed, with Undo). Resume starts the case again on that flow with that reference:
   the steps done before the wait are done again, except those that gather values (pages to clip, fetch or scan:
   their values went with the case, so they are gathered again); a flow changed since is said plainly, with the
   steps done that it no longer has,
   and the wait is done, so the case carries on after it. Decisions the caseworker made are asked again; worked-out
   ones work themselves out from the values clipped again. A bookmark is deleted when it is resumed or removed, by
   Delete everything, and `BOOKMARK_KEEP_DAYS` (30) days after its date: shown no more at once, and deleted by the
   background when it wakes and on its alarms, and by the sidebar when it loads. A route that goes back to a wait sets the case aside again. Nothing reminds anyone: no notifications and no
   new permissions. The organisation can switch bookmarks off (`workstation.waitBookmarks: false`): a wait then keeps
   the case open, the steps header says "Check again on 25 Dec", and, when this computer would delete the case
   before its date, the wait says so and asks the caseworker to keep the date in their own work list; any bookmark
   kept is deleted.
7. **A check that stops is a decision.** "Must be under £700; if not, write a case note and stop" is a `decide` with
   a `when` on one answer, every later step of the route nested under it, and an answer that stops. The conversion
   skill, drafting from the assistant (`write_steps`) and the assistant's prompt write it that way. E4 F3 (a rule
   on a typed total) is settled by this: the typed total decides the route, rather than a rule on a form.
8. **Later work follows a wait.** "Six weeks after the referral, review the case" is a `wait` of 42 days before the
   review's steps, in the same procedure: never a procedure of its own. The procedure check's *starts work later*
   warning says so for a version 2 procedure with no wait there.
9. **The lowest version that holds it.** A procedure is written as `powerloader-procedure/2` only when it uses a
   step `url`, a `wait`, an answer's `when` or a value's `derive` (`procedureSchemaFor()`); a flow as
   `powerloader-flow/2` only when it uses a `derive`, a wait page, a comparison, an either … or, or an `equals` on a
   value with no options (`flowSchemaFor()`). Version 1 files read exactly as before: a version 1 procedure's step of
   kind `wait` is still *Other (wait)*, and its unknown keys are warnings as they were.

## The formats

Library format 3 is procedure 2 and flow 2, with form 1 (form 2 waits for a later format) and profile 3 from the other round-2 package; the others
unchanged (`extension/lib/schemas.js`). The demo library keeps format 2, the library as 1.5.1 had it, under
`demo/library/older/2/` (`node tools/build-demo-library.mjs --freeze v1.5.1`).

### Procedure 2

`fixtures/procedures/powerloader-procedure-2.schema.json`. Version 1, and:

- a step's `url` (read in version 1 too, by the releases after 1.5.1, but written as version 2);
- `kind: "wait"` with `days`;
- an answer's `when`: `{ "value": id, "above" | "below" | "atLeast" | "atMost" | "before" | "after": constant or id }`,
  `{ "value": id, "equals": "text" }`, a list of these (all hold), or `{ "any": [ … ] }`;
- a value's `derive`: `{ "age": id }`, `{ "sum": [ids] }`, `{ "addDays": [id | "today", days] }`, `{ "today": true }`,
  or a list of up to 3.

### Flow 2

- a field's `derive`: the same ways, with field keys, and `{ "choose": [{ "option", "when"? }] }` for a decision;
- a page's condition may be a comparison or an `any`, and `equals` may compare a field without options (as text);
- a page to visit may be a wait: `wait: { days }`, with no address and nothing to clip.

`fields.json` and `steps.json` inside a library keep their own versions (`powerloader-fields/1`,
`powerloader-steps/1`): the flow file's version is what gates them, and an older Power Loader refuses the flow
before it reads them.

## Where it is

- `extension/lib/logic.js`: the comparisons, either … or and worked-out values, pure.
- `extension/lib/procedures.js`: the procedure checks, `procedureSchemaFor()`, drafting (`draftDecide`,
  `draftWait`, `valueField`).
- `extension/lib/journey.js`: conditions (`whenErrors()`), `stepNeeded()`, the wait (`startWait()`,
  `caseWaiting()`, `nextStepAction()`).
- `extension/lib/case.js`: `fieldState()` gives a worked-out value the status `worked`; `conditionWords()` and
  `fromWords()` say why.
- `extension/lib/flows.js`: wait pages, `flowSchemaFor()`, the checks.
- Sidebar: `sidebar/steps.js` (the worked-out decision on the step it leads to, the wait),
  `sidebar/caseview.js` and `case/case.js` (worked-out values), `sidebar/flows.js` (the wait step, conditions in
  words, worked-out fields).
- Visualise: comparisons and either … or as questions and edges; a wait page says how long.
- The ✦ Assistant: its prompt, `write_steps`, `/procedure/procedure.md` and `/flow/flow.md` know all of it.

## Review fixes (after the first review)

- A worked-out decision is shown on the first step its answer leads to; one whose answer leads to no step (a check
  that stops) on the next step to do, or at the finish, with its answers to change it.
- `derive` (and `yesNoFirst`) belong to a flow's own values: a library's own `fields.json` (`powerloader-fields/1`)
  with them is refused, as 1.5.1 would read such a field as one to gather.
- A yes/no read by its first word ("Yes, since 14 Jul 2026" is yes) only for a flow 2 field drafted from a procedure
  2's yes/no (`yesNoFirst`); a value saying "until", "ended", "expired" or "stopped" is to fix in any version.
- Drafted pages say a worked-out decision is worked out, to check, not "Answer …".
- A wait's start day is the local day (`waiting.on`); *Not done yet* on a wait keeps its dates.
- An age from a date of birth after today, or over 130, isn't worked out: the caseworker is asked.
- The procedure checks refuse a date a month doesn't have (2026-02-30), as the flow does.
- The checker says when a version 1 file uses what only version 2 holds, and when a version 2 file needs nothing new.
- Visualise draws no *Otherwise* for comparisons that between them hold for every value.
- `kindOf(step, doc)` reads a step by its procedure's schema when given it; the steps a version 1 procedure's walk
  recorded are the fallback.
- A flow file that says `powerloader-flow/1` but uses what only version 2 holds is refused on import, as a newer
  file is (procedures ignore such keys with a warning, as 1.5.1 does; a flow has no warnings on import, and reading a
  wait or a worked-out value as a plain page or field would be wrong).
- A worked-out value says so in a fill's sources and in the case as text.
- Not done: work-outs aren't memoised (a long chain of worked-out values is worked out again for each that reads
  it); the overlap and gap check covers only answers that compare one value with constants.

## Not in this version

- **Lists** ("for each person in the household", PR-4): done since, in `lists.md`.
- Reminders and notifications.
