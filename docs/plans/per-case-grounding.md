# Grounding a procedure one route at a time, a case at a time

**Status: Needs decisions.** A design only, for the owner to agree before it is built. Four decisions are
settled (below); five are open (*Open decisions*). Written 2026-12-10.

Builds on `procedures.md` (procedures, drafting a flow from one, the ✦ Assistant grounding it),
`decision-steps.md` (a decision in a flow) and `assistant-file-tools.md` (the flow as files for the assistant).

## What was asked for

The owner, after trying procedures from their own organisation:

> "There are too many branches in the process to ground all in one go. I think we need to figure out a good way
> to get the agent to work well with procedures that cannot fully be grounded. A caseworker needs to build a flow
> from a procedure that could potentially trace only one route through it. But then have the option to come back
> later with a new case and the same flow and procedure and ground it further with that case. … we must still
> ensure that actually running a flow is strictly deterministic and the agent is meant for observing a case
> through a procedure to build that deterministic flow, with a way to build it out per case."

The first part of that request, nesting 10 deep, shipped in 1.5.1 (#35).

## Settled

1. **Running a case never calls the AI.** A run follows the flow's pages and conditions and nothing else.
2. **At a route that isn't grounded yet, the caseworker chooses**: carry on alone, with the procedure's own words
   for that branch, or ground the route with this case so the next case of the same type has it.
3. **The model may learn which answer the case took at each decision**: the procedure's answer words ("Yes",
   "The claimant"), nobody named. They reach the model through the preview, as `ask_user` answers do now.
4. **Grounding with a later case must not break an earlier route**: pages that are made and tested are locked
   for the assistant.

## The demo it is built against

*Rent arrears recovery* (`demo/library/procedures/northshire-handbook/arrears-recovery.json`, from the
intranet's `arrears-recovery.html`). It has 3 systems and 8 decisions nested 8 deep, so it has 9 routes. Some
pages only some cases have: a notice of seeking possession, a Universal Credit award, and a case note of the
client's consent. The discretionary housing payment form is on two routes. Every route has at least two demo
cases (`recoveryCases()` in `tools/build-demo-systems.mjs`):

| Route | Decisions it answers | Cases (first two) |
|---|---|---|
| advice | arrears ≤ 2 months | 1003, 1004 |
| noNotice | > 2 months, no notice | 1008, 1012 |
| noHearing | notice, no hearing | 1010, 1015 |
| dhpNoUc | hearing, no Universal Credit | 1001, 1017 |
| managed | UC paid to Harbour Homes | 1002, 1018 |
| dhpWorking | UC paid to the claimant, in work | 1006, 1019 |
| apaChase | not working, arrangement asked for | 1011, 1026 |
| apaRequest | not asked for, the client agreed | 1035, 1043 |
| askConsent | not asked for, not agreed | 1045, 1055 |

## Words

- A **route** is one answer at each decision a case meets, from the start to the end: a list of
  `{ field, value }`, the decisions' choice fields and their answers. The flow's pages already say which
  routes they are on: a page drafted under n decisions has those n conditions as its `step.when`.
- A page is **on a route** when its conditions all hold for that route's answers. A page with no conditions
  (the trunk) is on every route.
- A page is **grounded** when it needs nothing more from the systems:
  - a page to clip or fill that is made and tested (`draft.tested.ok`, current);
  - a page to go through that has its address, or whose step is only words;
  - an email, from the draft.
- A route is **grounded** when every page on it is grounded.

Routes and grounding are worked out from the pages each time, as `coverage()` works out where each step is.
Nothing new is stored, so a flow file needs no new format. The one exception is open decision C.

## A flow that is partly grounded

Today every page that isn't made is an error (`unbound`, `empty`, `untested` in `validateFlow()`), so a flow
grounded on one route shows a problem for every page of the other eight. With this design:

- A page that is **drafted and not made**, and **not on any grounded route**, isn't a problem: it is still to
  ground. The flow builder counts it under the procedure's coverage, not in the problems.
- A page that has been made and is now wrong (`changed`, `broken`, `leaks`) is still a problem, wherever it is.
- The trunk must be grounded before the flow can be used. That is at least one whole route, since every
  route starts with the trunk.
- The flow builder's procedure panel gains **Routes: 3 of 9 grounded**. Each route is listed by its answers in
  the procedure's words ("More than two months' rent: Yes › Notice served: Yes › …"), and opens to its pages
  that are still to ground.
- Export works as it does now. A library flow that is partly grounded must still open in 1.5.1 and older,
  which don't know about routes. Not checked yet: how they run a page with no template. Step 1 of the work
  checks it.

## Running a case: carry on alone, or ground

When a case answers a decision and the next needed page is **not grounded**, the Case tab doesn't send the
caseworker to a page it can't open. It shows that stretch of the route. A stretch runs from the decision to
where the route rejoins the trunk, or to the end.

- **The procedure's words**, step by step, whole, as the procedure has them (never trimmed).
- **The values that stretch would clip**, as boxes to type in. They are the flow's fields already, so later
  pages use them: an email on that route, a form on the trunk. This needs nothing new: a field nobody clips is
  typed in the case today.
- The route's emails, filled from the case and from what was typed: they are drafted from the procedure, so
  they work without grounding.
- Two buttons:
  - **Carry on alone**: mark the stretch done and go on to where the route rejoins the trunk (in the demo, *Write
    the outcome* and *Mark as done*). This case is finished by hand. Nothing is sent anywhere.
  - **Ground this route with this case**: open Build on this flow with the assistant, starting at this
    decision, with this case's answers so far. When it has finished, the caseworker comes back to the case at
    the same step, which is now grounded.

Neither button calls the model by itself: the assistant starts only when the person presses Send in Build, as
it does today.

## Grounding with a case

A grounding session is given **a route to ground**: the answers this case has given so far, and the decision it
starts from. Today a session starts from the whole draft. What changes:

- **The first message says the route**: "This case answered: More than two months' rent: Yes; Notice served:
  Yes; … Ground the pages from *Has an alternative payment arrangement been requested?* onwards." Only answer
  words, so the preview shows nothing personal, and the person sees it before it is sent.
- **The model asks for the answers it needs as it goes.** When it reaches a decision on the route, it asks the
  person (`ask_user`), and the answer is put into the case, as the person would put it there. The model never
  works an answer out from a page.
- **The flow files show the route.** `/flow/pages` marks each page *on this route*, *grounded*, or *another
  route, not grounded*. The model works only on pages that are on this route and not grounded.
- **Locked pages.** `open_page`, `make_template`, `move_step`, `merge_pages`, `split_page` and `set_condition`
  refuse a page that is made and tested, saying it is grounded for an earlier route. A page that is wrong now
  (`changed`, `broken`) isn't locked: fixing it doesn't break a route that works.
- **The pages it opens are this case's.** The tab is on the case's own records, as when the caseworker works
  it. What the model reads of them goes through the privacy model and the ledger exactly as today. The case's
  clipped values are never sent.
- **The first build is the same thing.** Making a flow from a procedure starts with a case in mind, and grounds
  that case's route. A procedure without decisions has one route, so for it nothing changes.

## A page on two routes

Conditions on a page must **all** hold, so a page can't be on two routes that differ at a decision. In the demo,
the discretionary housing payment form is reached under *no Universal Credit* and under *paid to the claimant,
in work*. Drafting already makes two pages for it (r18a…, r24a…). When the second route is grounded, the
assistant would make the same form again from scratch. Open decision B.

## The drive (proving it)

A new scenario for `pnpm drive:assistant`, *arrears-recovery*, real AI with a model playing the caseworker:

1. **Build with case A** (1035, *apaRequest*, the deepest route). Check: every page on A's route is made and
   tested. The flow builder lists no problem, and shows *Routes: 1 of 9 grounded*.
2. **Run case B** (1011, *apaChase*), with no AI. Check: the run stops at *Has an alternative payment
   arrangement been requested?* with **Carry on alone** and **Ground this route with this case**.
3. **Ground with case B.** Check: only *apaChase*'s pages are made, and no locked page changed (its file is the
   same, byte for byte).
4. **Run case C** (1001, *dhpNoUc*). It meets a route not grounded at the fourth decision. The caseworker
   chooses **Carry on alone**, types the values and gets to the end.
5. **Run A, B and C again**, with no AI. A and B finish with every value clipped and checked against the demo's
   data. C stops at the same place as before.

The driver already counts the assistant's requests. Steps 2, 4 and 5 must show none.

## Open decisions

- **A. Problems on a route that isn't grounded.** As above, a page drafted and not made, on no grounded route, is
  not a problem. Is that the rule? Or should the person mark a route *not needed* (a branch their team never
  meets), as a procedure step can be *not needed* today?
- **B. The same page on two routes.** One of these:
  1. A condition may be **any of** several lists (`when: { any: [[…], […]] }`), so one page is on both routes.
     That changes the steps format, and older versions refuse such a flow.
  2. The assistant may **copy a made page's template** to a page on the new route, then test it on this case.
     Two pages, as drafted. No format change.

  I'd do 2 first.
- **C. Remembering which case grounded a route.** Worth keeping a date per route
  (`flow.procedure.grounded: [{ route, on }]`), so the panel can say "grounded 10 Dec"? Never the case's
  reference or anything about the person.
- **D. Who may ground.** Grounding changes the flow. A caseworker running a library flow has their own copy, not
  the library's. Should **Ground this route** make them a local copy (*Your flows*), to send to the library's
  maintainer as now? Or should it be offered only on flows they made?
- **E. Carry on alone with no grounded route.** If the trunk itself isn't grounded, there's nothing to run.
  Should the Case tab offer the procedure's words for the whole case, as a checklist? Or should it offer only
  **Ground with this case**?

## Order of work

1. The words above in code: routes worked out from a flow's pages and a procedure (`lib/procedures.js`), with
   tests on the demo's draft. `validateFlow()` and the flow builder's coverage then use them.
2. The Case tab's stretch for a route that isn't grounded, with *Carry on alone* (no AI), and the screenshot.
3. The assistant: a route to ground, `/flow/pages` marks, locks on made and tested pages, `ask_user` answers put
   into the case. Offline evals (`pnpm eval:assistant`) for the locks and for staying on the route.
4. *Ground this route with this case*, from the Case tab to Build and back.
5. The drive scenario above, run until it passes as written.
