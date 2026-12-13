# Going back: procedures and flows that repeat steps

**Status: In progress.** Asked for and agreed 2026-12-11; built on the branch `procedure-loops`. Written 2026-12-11.

Builds on `procedures.md` (the procedure format, drafting by rule, the ✦ Assistant), `per-case-grounding.md`
(routes, grounded one case at a time) and `visualise.md` (the graph).

## What was asked for

> "I think we need to introduce a way to loop back through the steps."

Then, agreeing to the plan below: design procedures with loops first, build it, then ground and run the new flows
with the assistant drive, without breaking any other assistant-driven task, and so that a flow built by hand can
go back too.

Until now a procedure was a tree with no way back (`procedures.md`, *The kinds*: "There is no goto: a procedure
that jumps back is written as `other`"), and a flow is a list of pages with conditions.

## Settled

1. **Redo until it is right, not once for each item.** A loop here sends the case back to an earlier step to do
   the steps from there again: chase until the client pays, ask again until the evidence is complete. Doing steps
   once for each of a list (each household member, each employment) needs a field with many values, a much larger
   change, and is not this plan (*Not in this version*).
2. **Structured, not a goto.** In a procedure, an answer of a decision may end by going back to an earlier step on
   its own path. The procedure stays a tree; going back is one more edge, never a jump into another branch.
3. **Going back is a step of its own** in the flow: a page to visit with no address and `back: { to }`. The
   caseworker sees it, and presses *Go back to …*; nothing goes back by itself. A version of Power Loader before
   this one shows it as a page to visit with its words, and ignores the rest: no format changes.
4. **Newest wins.** Going back starts a new **round**: the steps from the one gone back to, up to the step that
   went back, are open again. What those steps gave the case (their clips, a form filled or submitted, the answers
   to the decisions asked among them) is kept with the round it came from, as history, and no longer counts. A
   value clipped again is the case's value; it is never a conflict with the earlier round.
5. **At most 10 rounds** a step that goes back, so a mistake can't loop for ever. After the tenth, the step says
   so and Next carries on past it.

## A procedure

An answer may have `back`: the id of a step to go back to, after the answer's own steps.

```jsonc
{ "id": "c7", "kind": "decide", "text": "Has the client paid the arrears, or agreed a payment plan?",
  "answers": [
    { "answer": "Yes", "steps": [ { "id": "c8", "kind": "note", "text": "Write down what they paid or agreed", "notes": "outcome" } ] },
    { "answer": "No", "steps": [ { "id": "c9", "kind": "decide", "text": "Have you sent three reminders?",
        "answers": [
          { "answer": "No", "back": "c3" },
          { "answer": "Yes", "steps": [ … start a rent support review … ] } ] } ] } ] }
```

- **Where it may go back to:** a step before the decision, at the decision's own level or one it is nested in
  (its path is the start of the decision's path), and not a decision: in a flow a decision is asked where its
  answer is first needed, so going back to the question is going back to the step before it. It may be a step
  under an earlier answer of the same path, never one on another branch.
- **Validation** (`validateProcedure()`): `back` that isn't a step id, names a step that isn't before the
  decision on its path, or names a decision, is an error. An answer may have both `steps` and `back`; one with
  `back` and no steps is not empty (no "answers all have no steps" warning).
- **Older versions** warn that the answer has a key they don't use, and ignore it: the procedure still works, it
  just doesn't go back. The schema stays `powerloader-procedure/1` (an optional key, *Adding kinds later*). A
  route that goes back to a `wait` step (`powerloader-procedure/2`, [worked-out-logic.md](worked-out-logic.md))
  waits again each round.
- **Routes** are unchanged: an answer that goes back is a route, like any other answer with nothing under it.
- **The conversion skill** writes `back` where a procedure says "go back to step 3", "repeat from …", "start
  again from …", and keeps writing `other` where the step to go back to isn't on the decision's path.
- **The assistant**, writing steps for a flow with no procedure (`write_steps`), may write `back` the same way;
  the decide kind's line in its prompt says so.

## Drafting

`draftFromProcedure()` makes one page for each answer with `back`, after the answer's own pages:

- a page to visit with no address, named *Go back*, its condition the answer's path, as any page on that branch,
  and `back: { to: <page id>, procedure: { step, answer } }`. Compiled, a back step named *Go back* is named
  *Go back to <the page gone back to>*, by that page's name then (`stepName()`); a name the person gives it is kept;
- the page gone back to is a page made before the decision at the target step's own path: the page the target is
  on (its own page, or the page its words are a line on), else the first such page after the target, else the
  last before it. So going back never asks an outer decision again. With none, the draft says so in a note
  (`back-no-page`) and the page is left with no target (a problem in the flow builder's checks);
- the back page goes after the last page of its own answer and of the answers before it, and is placed before
  the flow's first page is chosen.

## A flow

- `Page.back?: { to: pageId, procedure?: { step, answer } }`, on a page to visit (role `guide`) only. A back
  step has no address, template or links; its instructions are optional. `isBackPage(p)`.
- **Checks** (`validateFlow()`): `back-to`: a back step whose target is missing, isn't a step of the flow, or
  isn't before it in the caseworker's order (an error, fixable by choosing the step). A back step is never
  "not visited yet" or *has no address yet*: it is grounded as it is.
- `steps.json` carries it as `back: { to }` on the step (`validateSteps()`: `to` is an earlier step's id).
  `compileFlow()`, `exportFlow()`, `importFlow()`, `removePage()` (a target removed is cleared) and moving a step
  (a target after it is a problem, not changed) keep it.
- **Built by hand:** the flow builder's *Add a step* has *Go back*. Its editor chooses the step to go back to from
  the steps before it, and its condition (*only when …*) as any step's. A back step on a flow made from a procedure
  is made the same way.

## A case

`goBack(c, lib, stepId)` in `lib/journey.js` starts a round. With `T` the step gone back to and `P` the back step:

- **Steps open again:** every step from `T` to `P`, in the caseworker's order: their marks (`c.steps[id]`) go.
- **Kept with the round, no longer counted:** the clips of those steps' pages (a page to clip's profile, a fetch
  step's pages and the clips it made, a screenshot's), the fills and submissions of their forms, and the typed
  values (`c.manual`) of the fields only those steps give: the values their pages read that no step outside the
  range reads, what a step not visited yet asks to be typed, and the answer to each decision first asked among
  them that isn't a condition of `T` itself (an outer decision, asked before or at `T`, stays answered).
- `c.rounds: [{ n, at, from: P, to: T, steps: [id], clips: [Clip], manual: {}, filled: {}, submitted: {}, marks: {} }]`.
  A clip moved there is out of `c.clips`, so the field's value, a step's status, conflicts and the fill plan
  are those of the current round with no change to them. The case's log has `go_back` (*Went back*) with the two
  steps' names.
- A step that goes back opens again with the round, as any step in the range: it is *todo* until its condition
  holds, and has no button before then. Then its main button is *Go back to <T>* (`nextStepAction()` kind
  `back`), and *Carry on without going back* marks it done instead. After 10 rounds from it, its card says
  *Gone back 10 times, the most a step can: carry on* and its one button is *Carry on* (kind `carry-on`).
- A value the caseworker typed in a note (`notes`, manual) is not retired: it stays for them to change, as
  writing it down again from the start would lose it.
- **On the Case tab**, the steps' count says *· round 2*, and the back step's card says
  what going back does ("The steps from <T> open again. What they gave this case is kept as round 1").
- **The path a case keeps** (`pathOf()`) has `back: [{ from, to }]` for each round, without values, and
  Visualise counts the back edge from it.

## Visualise

- **A procedure:** an answer that goes back is an edge from the answer's last step (or the decision) to the
  step gone back to, dashed, curving back, labelled with the answer.
- **A flow:** a back step is a node with an edge back to its target, dashed and labelled *Go back*; a branch that
  ends in one doesn't join the steps after the decision.

## The assistant

- `/flow/flow.md` lists a back step as *goes back to <page>*. A back step is the person's: its file has no front
  matter to change, and `open_page` on it is refused (it has no page). Nothing else changes in grounding: routes
  are the procedure's answers as before.
- The prompt's line for decide says an answer may go back.

## The demo and the drive

- **Arrears chase** (`demo/library/procedures/northshire-handbook/arrears-chase.json`), on Case Manager and Harbour
  Homes: read the case, read the rent account, remind the client by email, wait, then *Has the client paid, or
  agreed a payment plan?* Yes: note what. No: *Have you sent three reminders?* No: go back to the rent account.
  Yes: start a rent support review with the arrears and why, and submit it. Then a case note. Handbook pages are
  made for it as for the others.
- **Its scenario** (`tests/tools/assistant-drive/scenarios/arrears-chase.json`) makes the flow from the procedure
  and grounds it from the Case tab a case at a time, then runs both cases again with no AI: A pays in round 2
  (grounding the pages every round uses, which grounds the routes with nothing of their own to make), B is
  chased three times and grounds the rent support review. A case's answers may be a list, one for each time the
  decision is asked; its route is where it ends. The driver presses *Go back* as the caseworker would, and
  counts a page clipped again per round. The procedure has no step reading the review's reference: that screen
  only shows one after a real submission, which a case run by the driver doesn't make.
- The driver's `--demo-port` serves the demo on another port, with every address moved, beside a demo another
  checkout already serves on 8787.
- **The other drives must not change:** rent-support-review, change-of-circumstances (both starts) and
  arrears-recovery are run again on this branch and compared with `main`'s reports; `pnpm eval:assistant` too.

## Tests

- Validation: every rule above (target missing, later, on another branch, a decision; both steps and back).
- Drafting: fixture procedures with a loop at the top level and one inside a branch, and their reviewed drafts.
- Rounds: steps reopened, clips and typed values kept with the round, outer decisions kept, inner ones asked
  again, a form submitted in an earlier round filled again, the cap of 10, Next after it.
- The flow: checks, compile and import round trip, steps.json validation, remove and move.
- The sidebar: the back step's card and button in a case; *Go back* built by hand in the flow builder.
- Visualise: back edges in both graphs; counts from paths.

## Not in this version

- **Once for each item** (a field with many values, a step done for each): done since, in `lists.md`. A value
  marked `each` adds a row each round instead of keeping only the newest.
- **A procedure's own count** ("after three reminders"): written as a decision the caseworker answers, as the demo
  does. A round counter the flow could test in a condition is a later change.

## Progress

| Part | State |
|---|---|
| This plan | written |
| Procedures: `back`, its checks, schema, fixtures | done |
| Drafting: back pages, the loops draft (fixtures/procedures/drafts/loops.json) | done; the draft awaits a person's review |
| Flows: back steps, checks, compile, export and import, the flow builder | done |
| Cases: rounds, Go back, Carry on, the Case tab | done |
| Visualise: back edges and counts | done |
| The assistant: refusals, flow.md, procedure.md, prompt and skill | done |
| Tests: procedure-loops.test.js, loops-sidebar.test.js, the draft fuzzer with loops | done |
| Demo: Arrears chase, its handbook pages and report | done |
| Drives: arrears-chase, and the others against main | done: arrears-chase clean; the others as on main |
