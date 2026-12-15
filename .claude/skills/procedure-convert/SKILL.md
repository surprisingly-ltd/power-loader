---
name: procedure-convert
description: Convert written procedures (an organisation's step-by-step instructions, exported from an intranet of procedures or any other source as HTML, Markdown, plain text or a folder of them) into Power Loader procedure files (powerloader-procedure/3 or /4 JSON), with a conversion report for the maintainer to review before publishing them in a forms library. Use when someone wants to turn written procedures into Power Loader procedure files, re-convert a procedure that changed, check a converted procedure, or improve this conversion. Not for making or editing flows, and not run inside the extension.
---

# Converting written procedures into procedure files

A **procedure** is a written procedure in a form Power Loader can read: a name, the values the procedure talks
about, and its steps in plain language, each of a kind. It is where someone starts when they make a flow; it is
never a flow itself. The format is `docs/plans/procedures.md` (*A procedure*, *Validation*); the reader and checker
is `extension/lib/procedures.js` (`KINDS`, `validateProcedure()`); the command-line checker is
`tools/check-procedures.mjs`.

**What you can and can't know.** You have the procedure's words and nothing else: not the systems it is done on,
their addresses, their screens, or which steps happen on the same page. Structure what the words say (steps,
kinds, decisions, values, which steps use which values) and leave everything else to the person who grounds the
procedure in Power Loader. Never guess an address, a page or a screen.

## Before you start

Ask the maintainer for:

- **The written procedures**: a file or a folder, wherever the source keeps them. Read them from there. **Never copy a
  written procedure into this repository**: they are an organisation's own documents. Only the fictional fixtures under
  `fixtures/procedures/sources/` are here.
- **Where to write**: a folder they name, usually `procedures/<source>/` in a checkout of their forms library,
  one folder for each source of procedures (*Publishing*, below).
- **The library's `fields.json`**, if there is one, so values reuse its keys (step 6).
- **The previous procedure files**, when a procedure is being converted again (*Re-converting*, below). In a library,
  look in its `procedures/` (and the folders under it) for a file with the procedure's id, and for the system ids
  its other procedures use.

An organisation's own notes on its source (export formats, quirks) belong in its own copy of this skill or its
library, not here. Say "the source" and "an intranet of procedures" in anything you write in this repository.

## The kinds

Copied from `KINDS` in `extension/lib/procedures.js` (`tests/js/procedure-skill.test.js` checks they match):

| `kind` | Label | Its own keys | What the step is |
|---|---|---|---|
| `visit` | Go to | `system` | go somewhere, or click something by its name or description, on a system |
| `read` | Read | `system`, `reads` | take the values in `reads` from what is on screen, on a system |
| `note` | Write down | `notes` | the caseworker writes something down or makes a judgement, the value in `notes` |
| `check` | Check | `check` | confirm something holds; `check` gives a value and a constant it must be below, above or equal to |
| `decide` | Decide | `answers` | a question with two or more answers, and the steps for each answer; an answer may end by going back (`back`) to an earlier step at its level or above, not a decision, to do the steps from there again; in version 2 an answer may say `when` it is the answer, from values known before the decision, and the decision is then worked out |
| `fill` | Fill in | `system`, `fills` | put the values in `fills` into a form, on a system |
| `email` | Email | `email` | send an email; `to` and `cc` are who the procedure says, in words |
| `other` | Other | none | a step the conversion did not place; the person decides what it becomes |
| `wait` | Wait | `days` | wait `days` days before the steps after it (a reminder, then check again; work weeks later); the case shows the date to check again |
| `document` | Document | `document` | make a document from the case, such as a letter, for the caseworker to check and send; `document.markdown` is its words in markdown, with {valueId} for a value; leave it out when the procedure gives no words |

Their keys:

- `system`: the id of one of the procedure's `systems`. Optional: leave it out when the procedure doesn't say.
- `reads`, `fills`: lists of value ids, at most 20. `notes`: one value id.
- `check`: `{ "value": id, "below": n }`, `"above": n` (a number, for a value of type `money` or `number`) or
  `"equals": "text"`. Exactly one of the three. A check with no constant has no `check` key: its text is for the
  caseworker to confirm.
- `answers`: 2 to 40 of `{ "answer": "text", "steps": [ … ] }`; an answer may have no steps. An answer may end with
  `"back": "s3"`: after its steps, the caseworker goes back to step `s3` and does the steps from there again.
- `email`: any of `to`, `cc`, `subject`, `body`, each text. `to` and `cc` are the procedure's words ("the income
  team"); an email address the procedure gives is kept as it is.
- `days` (`wait`, version 2): a whole number of days, 1 to 365 ("six weeks" is 42).
- `document` (`document`, version 4): `markdown`, the document's words in markdown (at most 20,000 characters), and
  `filename`, what it is saved as; both optional, with `{valueId}` for a value.

### The schema: version 3, or 4 with a document step

Write `"schema": "powerloader-procedure/3"` for every procedure, whatever it uses, and `"powerloader-procedure/4"`
when it has a `document` step, the one thing version 3 can't hold (`docs/plans/one-model.md`).
Power Loader still reads version 1 and 2 files and keeps them as version 3 when they are imported, but a conversion
never writes them. A library keeps the files older releases read under `older/` (`docs/releasing.md`, *Library
formats*): that copy is made from a release's tag, not by this skill. Version 2 added, and version 3 has:

- a step's `url` (*Converting*, step 3);
- the kind `wait`, with `days`;
- an answer's `when`: what makes it that answer, from values read, written down or worked out before the decision.
  `{ "value": id, "above": 500 }`, with `above`, `below`, `atLeast` or `atMost` for `money` and `number`, and
  `before`, `after`, `atLeast` or `atMost` for a `date` (`"YYYY-MM-DD"` or `"today"`); the other side may be another
  value's id (`{ "value": "arrearsNow", "below": "arrears" }`). `{ "value": id, "equals": "text" }` for words. A
  list of them must all hold; `{ "any": [ … ] }` (2 to 10) for "either … or". Every answer has a `when` but at most
  one, the otherwise; answers on one value's amount or date may not overlap, and without an otherwise must cover
  every value;
- a value's `derive`, for a value the procedure works out rather than reads: `{ "age": id }` (whole years from a
  date), `{ "sum": [ids] }`, `{ "addDays": [id or "today", days] }` or `{ "today": true }`, or a list of up to 3 of
  them, the first that can be worked out (`[{ "addDays": ["noticeServed", 28] }, { "addDays": ["today", 28] }]` for
  "28 days after the notice, or from today when there is none"). No step reads a worked-out value; a `note` of it may
  stay, with the procedure's words;
- a value's `each`, for a value there is one of for each of several (each person in the household): the item's id,
  camel case (`"each": "householdMember"`). A case keeps a row for each, and each round of the steps that go back
  for the next adds a row. Never with `derive`. What is worked out from it is a value of its own: `{ "sum": [id] }`
  (every row added up, the one value on its own), `{ "count": id }` (how many rows have it), `{ "min": id }` or
  `{ "max": id }` (for money, a number or a date). A decision compares one of those, never the value with `each`;
  an email may name it only in its body, where its line is written once for each row.

### Joins, ends, loops and values set

Version 3 (`docs/procedures-and-flows.md`) is version 2 and two keys (`next`, `end`), with `sets` and a wider
`back`, for a procedure whose routes meet again: the steps after the place where they meet are written once, not
copied into each answer. A procedure may have 2000 steps counting nested ones.

- `next` on an answer or a top-level step: the id of a **later top-level** step the route goes on to (after the
  answer's own steps, if it has any). Without it a step goes on to the one after it, and an answer as its decision
  does. Never backwards (that is `back`), never into another answer's steps, and an answer has `back` or `next`,
  not both.
- `end: true` on a step: the route ends after it ("then close the case: nothing more to do"). A step has `next`
  or `end`, not both.
- `back` may also go on a **plain step** (any kind but `decide`), which goes back every time ("chase them, then go
  back to step 3"), and may name a **decision**, which is asked again ("go back and check again"). A plain step's
  loop needs a decision in it whose answer lets a case out, or the checker refuses it; such a step has no `next`
  or `end`.
- `sets` on a plain step or an answer: `[{ "value": <value id>, "to": <fixed value> }]`, where the procedure itself
  records something ("mark the case as high priority"). `to` is valid for the value's type. A value that is set is
  never also read or written down by a step. A later decision can then be worked out from it with `when`, and
  answers itself.

Use them only when the procedure's routes really meet again or end early: "if signed, skip to step 9", "both go on
to the payment check", "then stop: the case is closed". A procedure with none of them is still version 3. Put each
step that several routes reach at the top level, after every step that goes on to it, so the order stays one the
routes can be walked in. A step nothing reaches is a warning: check it isn't a lost branch. Keep ids stable, as
always (`docs/plans/procedures.md`, *Ids are stable*): counts and grounding of flows are filed by them.

### Version 4: documents

Version 4 (library format 5; not yet released) is version 3 and the kind `document`: a letter or other document the
caseworker makes from the case and sends themselves ("send the decision letter"). When the procedure gives the
letter's words, put them in `document.markdown` as markdown (headings, `**bold**`, lists, tables), each blank it
leaves for the caseworker a `{valueId}`; a line with a value that has `each` is written once for each row, as an
email's body is. When it only names a letter or a template ("send letter DL3"), give no `document` key: the flow's
author writes the words or gives the Word template. A document that is a letter in the post is still `document`,
not `other`: the caseworker prints it.

A word like "note" or "write down" in a procedure doesn't make a `note` step: copying a value off the screen is
`read`; `note` is for what the caseworker writes themselves or decides (their reasons, an answer from the client).

## Converting a procedure

Do these in order, for each procedure.

1. **Read the whole procedure.** Write `intro` from what applies throughout: what it is for, who does it, what
   they need, rules that hold at every step. Plain text, no HTML or Markdown, at most 20 000 characters. Take
   `name` from its title, `version` from its own version or last-changed date, `summary` as one line, and
   `source` (`url`, `updated`) when the source gives them. `id`: the name in lower case with hyphens
   (`rent-support-review`), or the previous procedure's id. When the source files it with related procedures (a
   section, a service, a folder of its own), give it `group`: the group's id (`"claims"`, its name in lower case
   with hyphens), the same in every procedure of that group. Reuse the id in the library's `library.json` `groups`
   when the group is there; a new group needs adding there (*Publishing*). Leave `group` out when it has none.
2. **Take out personal data** before writing anything. A procedure must not have any: it is published in a
   library and its words reach the AI unscanned. Look for names of real people, National Insurance numbers, case
   references, addresses, phone numbers and personal email addresses, wherever they are (worked examples and
   training cases most often, but also an instruction like "tell Jo at jo.bloggs@…"). Replace each with a
   description of it ("the duty manager", "the case reference"), or leave the example out, and list each
   removal in the report under *Personal data removed*. A team's mailbox or a role's address
   (`income.team@example.org`) may stay. The checker warns about what a pattern can see (a National Insurance
   number, an address like `first.last@`), not everything, so read for the rest.
3. **Split it into steps**, in order, keeping the procedure's own words in `text`. Don't invent steps, and don't
   merge two instructions the procedure gives separately. Each instruction the procedure gives separately is its
   own step, even within one numbered item ("Log in to the portal. Search for the tenancy ref" is two steps; "get
   the rent and check the tenancy is still live" is a `read` and a `check`); a numbered item that is one
   instruction stays one step, and so do instructions of the same kind joined in one sentence ("ask the client
   for two quotes and award the lower one"). A sentence that only explains (why, where something is) stays with
   the instruction it explains, and a sentence that leads into a decision's question ("Assess the risk. Which
   risk level is it?") stays with the decision. Leave out what isn't an instruction (worked examples, training cases, "why we do this", a
   summary table that repeats the steps) and list it in the report. Ids `s1`, `s2`, … in reading order, unique at
   every depth. When the source gives a step an address of its own (a page for each step, or an anchor such as
   `…/claim-review#step-4`), give the step that `url` (http or https, at most 2000 characters): Power Loader offers
   it to the caseworker on the step the flow made from it, and in Visualise. Steps split from one numbered item
   share its address. Never make an address up; with none, leave `url` out.
4. **Give each step a kind** from the table above. When unsure, `other`: a rough procedure is fine, and a wrong
   kind is worse than `other`. `visit`, `read` and `fill` are for a page on a system: work away from the computer
   (a phone call, a letter to post, a visit to a home, waiting for a call back, a reminder, a paper form or a PDF
   to print and have signed) is `other`, or a `note` of what the caseworker writes down from it (the client's
   answer, whether they signed). Waiting a set time before the next steps ("wait 14 days, then check the account
   again", "six weeks after the referral, review the case") is a `wait` with its `days` (version 2): the work after
   it, even weeks later, stays in this procedure after the wait, never a procedure of its own. Write a `wait` only
   when the days are fixed and the work after it is in this procedure: days that depend on the case ("when the
   tenancy ends"), a reminder set in the case system's own diary, or work that carries on in another procedure
   are an `other` step in the procedure's words.
5. **Find decisions and their branches, and nest them.** A question or an "if … otherwise …" with different steps
   for each case is a `decide` with an answer for each case and that case's steps under it ("Yes" and "No" for a
   yes/no question; an answer with nothing to do has no steps). After the decision the procedure carries on with
   the next step at the outer level. A decision's answer that sends the caseworker back ("No: send another
   reminder and go back to step 3", "if it is incomplete, ask again and repeat from step 4") ends with `back`, the
   id of the step to go back to: one before the decision, at the decision's level or one it is nested in, and not
   a decision itself (go back to the step before the question). Forward past steps to a later step at the top level
   ("skip to step 9", "carry on at the payment check") is `next`, and stopping early is `end` (version 3, above).
   Anything else that jumps (back with no decision to say when, or into another answer's steps) is written as
   `other`, with the procedure's words, for the person to decide. A loop for each of several ("note each person in the household; is there anyone else?")
   is a round and a `decide` going back to its start, and the values read in the round have `each` (step 7); one
   with no question to end it ("repeat for each payslip") is `other`, with its words. Decisions nest at
   most 10 deep. A decision the procedure settles from a value ("if the arrears are over £500", "if the client is 66
   or older", "if they are not working or get Universal Credit") gets a `when` on each answer but one (version 2):
   only when the procedure states the limit, and only on values read, written down or worked out before it.
   A check that stops the work when it fails ("must be under £700; if not, write a case note and stop") is a
   `decide` with a `when`, not a `check`: an answer that goes on, with every later step of that route nested under
   it, and an answer that stops, with only what the procedure says to do before stopping.
6. **Make the value list**: every thing a step reads, notes, checks or fills, matched across steps ("the claim
   amount" in step 3 and "the amount claimed" in step 9 are one value), named as the procedure most often names
   it, at most 120 characters. Reuse a key from the library's `fields.json` when it is clearly the same thing
   ("Monthly rent" is `monthlyRent`); otherwise make an id (`^[a-z][A-Za-z0-9]{0,39}$`, camel case from the name).
   When the library splits a person's name (`firstName` and `lastName`), a person's name is those two values,
   and the report says so. `type` is a hint from the words only (`money` for an amount of money, `date` for a date; one of `TYPES` in
   `extension/lib/fields.js`), and is left out when the words don't say. Use `note` on a value for words the
   person should see ("Note the figure exactly as shown").
7. **Fill `reads`, `fills`, `notes` and `check`** with value ids. A check gets a constant only when the procedure
   states one ("less than £2,000" is `below: 2000`); "no more than" and "at least" are not `below` and `above`
   (which are strict), so keep those as text and say so in the report. In an answer's `when` they are `atMost` and
   `atLeast`. A value the procedure says to work out (an age from a date of birth, a total, a date some days after
   another) gets a `derive` when one of its ways says it exactly (version 2); otherwise it stays a `note`. A value
   read once for each of several, in a round that goes back for the next, gets `each` (version 2), and a total or a
   count of them ("add up everyone's income", "everyone you have noted so far") is a value of its own with a
   `derive` of `sum` or `count`, which the decisions compare ("under £700"; "anyone else?" when the count noted is
   below the people in the household).
8. **Name the systems the procedure names**, as `{ "id", "name", "hint" }`: `name` as the procedure names it,
   `hint` any words it gives on reaching the system ("open it from the desktop shortcut"). Reuse the id the
   library's other procedures give the same system, so what Power Loader learns about it on a computer carries
   over. Never guess hosts, addresses, pages or which steps share a screen; a procedure has none of them.
9. **Check the output** and fix every error; read every warning and fix it or say in the report why it stands:

   ```sh
   node tools/check-procedures.mjs <the folder you wrote to>
   ```

   Written procedures are often messy, and the checker warns about some of it. Never fix the procedure's meaning
   yourself: keep its words and its order, and put each of these under *Unsure* for the procedure's owner:
   - a step that names no value or system ("check the client's details", "look at the account"): what it means;
   - two steps that contradict each other ("email the landlord" and "never contact the landlord directly");
   - a value used before the step that reads it (the checker: *uses … before any step reads*);
   - a system named once that may be gone;
   - one value under two names ("NI number", "National Insurance no."): make it one value, under *Values merged*
     (the checker: *look like the same value*);
   - work that starts days or weeks later (a review six weeks after a referral) with no `wait` before it: put a
     `wait` with its days before it, in version 2, so the later part follows in this procedure (the checker:
     *starts work later*). Say so under *Unsure* when the procedure doesn't give the days.

10. **Write the conversion report** beside each file, as `<id>.report.md` (below). It maps every step number the
   written procedure cites ("go to step 11", "continue from step 4", "(step 2)") to the step's id in the file: the
   written procedure's numbers and the file's ids differ, and `text` keeps the written procedure's words.

The maintainer reviews the report and the file before publishing. Show them both.

## Publishing

People using Power Loader see procedures on a Build tab named after where the procedures come from. So a library keeps each source's procedures in a folder of its own,
`procedures/<source>/<id>.json` (the folder 1 to 40 letters, digits, `-` or `_`), and names it in `library.json`,
as `"sources": { "policies-hub": { "name": "Policies Hub" } }`.

The name (at most 40 characters) is what people see: when every procedure in the library comes from one source
and none is imported, the tab is called by it; otherwise the tab is *Procedures*, with each source's procedures
under its name. Name every source folder in `sources`, each with a name of its own (two sources may not share a
name, whatever its case): a folder not named there is shown by its folder name, which may even match another
source's name, and a procedure directly under `procedures/` has no source. A source folder's name is 1 to 40
letters, digits, `-` and `_`, starting with a letter or digit (`policies-hub`, not `policies.hub`): procedures in
any other folder have no source. Tell the maintainer to add the source
to `sources` the first time they publish from it. Use the source's own name for it, as people know it; in this
repository, say "the source" or a made-up name.

Groups are named the same way, once, in `library.json`: `"groups": { "claims": { "name": "Claims" } }`, the key the
id the procedures give as `group`, the name (at most 120 characters, each group its own) what the group's row on the
tab is called. A group not named there is shown by its id. When a procedure you converted has a group that isn't
in `groups` yet, tell the maintainer to add it, with its name as the source gives it, and say so in the report.

## Re-converting

When the procedure was converted before, read the previous procedure file **before** converting, and keep its ids
(the rule and why: `docs/plans/procedures.md`, *Ids are stable*):
the procedure's `id`, each step's id where the step is the same (same instruction, even reworded), each value's id
where the value is the same, each system's id. Give new steps and values new ids that the old file never used
(the next unused `s` number), and don't reuse a removed step's id. Flows made from the old version then show a
short *What changed* by id. Put the new `version`, and list what changed in the report.

## The conversion report

`<id>.report.md`, beside the procedure, for the maintainer. It is not published: keep it out of the library's
commit (leave it out of the commit, or ignore `*.report.md` in the library). Short, in plain words:

```markdown
# Claim review: conversion report

Converted from: Claim review, version 4 (the source's page, updated 2026-11-30), on 2026-12-04.
Previous procedure: none.

## Unsure
- s5 "Who is the case for?": the procedure names only a senior caseworker; "Anyone else" is its "otherwise".

## Values merged
- claimAmount: "the claim amount" (s2), "the claim" in "the claim is for less than £100,000" (s4).

## Other steps
- s8 "If more evidence arrives, start again from step 2": a jump back.

## Step numbers
- "step 2" (s8) is s2.

## Left out
- The worked example under step 3.

## Personal data removed
- s6 "Refer it to the senior team": the procedure named a person and their own email address; now the team.

## Checker
- No errors, no warnings.
```

Say also anything the person grounding it will need to know (values the library has under a different key,
answers that are also values, a check whose constant the procedure doesn't state).

## An example

A short procedure, "Claim review", converted. Every `json` example in this skill passes `validateProcedure()`
(the test checks it):

```json
{
  "schema": "powerloader-procedure/3",
  "id": "claim-review",
  "name": "Claim review",
  "version": "4",
  "summary": "Review a new claim and refer it to the right team",
  "source": { "url": "https://intranet.example/procedures/claim-review", "updated": "2026-11-30" },
  "group": "claims",
  "systems": [{ "id": "cms", "name": "Case management system", "hint": "Open it from the intranet's Systems menu" }],
  "intro": "For caseworkers reviewing a new claim. Review claims in the order they arrive.",
  "values": [
    { "id": "claimAmount", "name": "Claim amount", "type": "money" },
    { "id": "claimantName", "name": "Claimant's name" },
    { "id": "claimBasis", "name": "Basis of the claim", "type": "longtext" }
  ],
  "steps": [
    { "id": "s1", "kind": "visit", "system": "cms", "text": "Open the case from your work queue", "url": "https://intranet.example/procedures/claim-review#step-1" },
    { "id": "s2", "kind": "read", "system": "cms", "text": "Read the claim amount and the claimant's name", "reads": ["claimAmount", "claimantName"] },
    { "id": "s3", "kind": "note", "text": "Make a note of the basis of this claim", "notes": "claimBasis" },
    { "id": "s4", "kind": "check", "text": "Check and confirm the claim is for less than £100,000", "check": { "value": "claimAmount", "below": 100000 } },
    { "id": "s5", "kind": "decide", "text": "Who is the case for?", "answers": [
      { "answer": "A senior caseworker", "steps": [
        { "id": "s6", "kind": "email", "text": "Refer it to the senior team", "email": { "to": "the senior team", "subject": "Referral" } }
      ] },
      { "answer": "Anyone else", "steps": [
        { "id": "s7", "kind": "fill", "system": "cms", "text": "Record your decision on the decision form", "fills": ["claimAmount", "claimBasis"] }
      ] }
    ] },
    { "id": "s8", "kind": "other", "text": "If more evidence arrives, start again from step 2" }
  ]
}
```

Another, "Arrears review", whose decisions are settled from
values (an amount, an age worked out from a date of birth, either of two things), with a check that stops the work
and a wait before the work two weeks later:

```json
{
  "schema": "powerloader-procedure/3",
  "id": "arrears-review",
  "name": "Arrears review",
  "version": "1",
  "systems": [{ "id": "cms", "name": "Case management system" }],
  "values": [
    { "id": "arrears", "name": "Arrears", "type": "money" },
    { "id": "dob", "name": "Date of birth", "type": "date" },
    { "id": "age", "name": "Age today", "type": "number", "derive": { "age": "dob" } },
    { "id": "employmentStatus", "name": "Employment status" },
    { "id": "universalCredit", "name": "Universal Credit", "type": "boolean" },
    { "id": "arrearsNow", "name": "Arrears now", "type": "money" }
  ],
  "steps": [
    { "id": "s1", "kind": "read", "system": "cms", "text": "Note the arrears, the date of birth, the employment status and whether they get Universal Credit", "reads": ["arrears", "dob", "employmentStatus", "universalCredit"] },
    { "id": "s2", "kind": "decide", "text": "Are the arrears over £500? If not, give money advice and stop.", "answers": [
      { "answer": "Yes, over £500", "when": { "value": "arrears", "above": 500 }, "steps": [
        { "id": "s3", "kind": "decide", "text": "Is the client 66 or older, or not working, or getting Universal Credit?", "answers": [
          { "answer": "Yes", "when": { "any": [{ "value": "age", "atLeast": 66 }, { "value": "employmentStatus", "equals": "Not working" }, { "value": "universalCredit", "equals": "Yes" }] }, "steps": [
            { "id": "s4", "kind": "email", "text": "Refer the case to the support team", "email": { "to": "the support team" } }
          ] },
          { "answer": "No" }
        ] },
        { "id": "s5", "kind": "wait", "text": "Wait 14 days", "days": 14 },
        { "id": "s6", "kind": "read", "system": "cms", "text": "Note the arrears now", "reads": ["arrearsNow"] },
        { "id": "s7", "kind": "decide", "text": "Have the arrears gone down?", "answers": [
          { "answer": "Yes", "when": { "value": "arrearsNow", "below": "arrears" } },
          { "answer": "No", "back": "s5" }
        ] }
      ] },
      { "answer": "No, £500 or less" }
    ] }
  ]
}
```

More, from fictional procedures in HTML, Markdown and plain text: `fixtures/procedures/sources/`, each source
beside its reviewed procedure.

## Changing this skill

Run the tests, and the conversion eval before and after, with the numbers in the pull request:

```sh
pnpm test
pnpm check:procedures
node tests/tools/procedure-convert-eval.mjs
node tests/tools/procedure-convert-eval.mjs --from <folder of converted procedures>
```

The eval converts each procedure under `fixtures/procedures/sources/` with this skill and compares the result
with the reviewed procedure, step by step and value by value. It is opt-in and calls the model you have set up
(`EVAL_PROVIDER` and its key, in the environment or an untracked `.env.eval` that `pnpm eval:convert` loads;
`tests/tools/eval-model.mjs`). With
`--from`, it scores procedures you converted yourself (for example by running this skill in a coding agent) and
calls no model. A new kind in `KINDS` needs its row in the table above, in the same change.
