# Graph procedures: steps reached from several places, written once

**Status: In progress.** Agreed 2026-12-14 and being built on the branch `graph-procedures`, in the order under
*Order of work*. Steps 1 to 6, 5b and 5c are built; 7 is to do. Written 2026-12-14. What changes from tree mode, for
colleagues: [../graph-procedures.md](../graph-procedures.md).

Builds on `procedures.md` (the procedure format, drafting by rule), `procedure-loops.md` (going back),
`per-case-grounding.md` (routes, grounded one case at a time), `worked-out-logic.md` (decisions from values, waits
and bookmarks) and `visualise.md` (the graph).

## Why

Some organisations keep their processes as graphs: a step is reached from several places, and answers meet again.
A procedure is a tree: an answer holds its own steps, so the steps after a place where routes meet (a **join**) are
copied into every answer that reaches them. For a large process the copies multiply: one with about 900 steps, 140
decisions and 70 joins unfolds into hundreds of millions of steps. The only way to fit such a process in today's
format is to cut it into many smaller procedures, and those cuts fall mostly at joins, not at limits.

As graphs, processes of that size fit in one procedure at today's limits (1000 steps, 500 KB). With modules inlined
a process can reach about 1400 steps, so a graph (version 3) may have **2000 steps** (`LIMITS.graphSteps`, decided
2026-12-15); a tree keeps 1000, which 1.6.0 checks, while 1.6.0 never reads a graph. Timed on synthetic graphs of
about 1000, 1400 and 2000 steps (723, 1001 and 1432 pages): checking the procedure 23, 32 and 40 ms; drafting 24, 36
and 57 ms; checking the flow 139, 252 and 467 ms; compiling it 92, 175 and 360 ms; the assistant's files 169, 303
and 589 ms; Visualise's layout (dagre, without drawing) 127, 191 and 255 ms; a case's way about 1 ms. The flow file
before grounding is 0.6, 0.8 and 1.2 MB, against 2 MB for a file in a library; grounding adds templates, so a whole
2000-step flow grounded is worth watching against it.

## The procedure: `powerloader-procedure/3`

Version 3 is version 2, and two keys, and two things version 2 doesn't allow (decided 2026-12-15, below). A tree is
still a valid procedure.

- **`next`** on an answer or on a top-level step: the id of the top-level step the route goes on to after it. On an
  answer, after the answer's own steps, if it has any. Without `next`, a step goes on to the step after it, as now,
  and an answer goes on as its decision does.
- **`end: true`** on a step: the route ends after it. Without it, the last top-level step ends the route, as now.
- **`back` on a plain step**, and **`back` to a decision** (*Going back in a graph*, below).
- **`sets`** on a plain step or an answer: values the route sets as a case passes (*Setting a value*, below).

```json
{
  "schema": "powerloader-procedure/3",
  "id": "joins-demo",
  "name": "Joins demo",
  "values": [{ "id": "amount", "name": "Amount claimed", "type": "money" }],
  "steps": [
    { "id": "s1", "kind": "visit", "system": "cms", "text": "Open the case" },
    { "id": "s2", "kind": "decide", "text": "Is the form signed?", "answers": [
      { "answer": "Yes", "next": "s5" },
      { "answer": "No", "steps": [
        { "id": "s3", "kind": "email", "text": "Ask for a signed form", "email": { "to": "the applicant" } }
      ], "next": "s9" } ] },
    { "id": "s4", "kind": "other", "text": "Not reached by falling through: s2's answers both jump" },
    { "id": "s5", "kind": "read", "system": "cms", "text": "Read the amount", "reads": ["amount"] },
    { "id": "s6", "kind": "decide", "text": "Over the limit?", "answers": [
      { "answer": "Yes", "when": { "value": "amount", "above": 500 }, "next": "s8" },
      { "answer": "No", "next": "s8" } ] },
    { "id": "s8", "kind": "fill", "system": "cms", "text": "Record the decision", "fills": ["amount"] },
    { "id": "s9", "kind": "other", "text": "Close the case", "end": true }
  ]
}
```

(`fixtures/procedures/valid/joins.json`, with its system.)

### Rules

Errors unless said (`validateProcedure()`; the JSON Schema is
`fixtures/procedures/powerloader-procedure-3.schema.json`):

- `next` names a **top-level** step **later** in the list. So the top-level order is an order the routes can be
  walked in, there is no way round except through `back`, and everything that reads "the steps before it" still
  means what it did (`stepNeeded()`, `messWarnings()`, `flattenSteps()`).
- `next` is on an answer or a top-level step. A step under an answer doesn't have it: its answer says where the
  route goes on to.
- `back` on an answer is as in `procedure-loops.md`, but may name a decision (*Going back in a graph*). An answer has
  `back` or `next`, not both.
- `end` is `true`. A step has `next` or `end`, not both. A decision with `end` ends the route for each answer that
  would otherwise go on.
- A step no route reaches is a **warning**, "Step s4 is on no route", not an error (`unreachedSteps()`): a
  top-level step nothing goes on to, or a step after one that ends the route in its own list.
- Decisions nest at most 10 deep, as now. A graph made from another tool's graph nests at most 1: its answers jump.
- A file is written at the lowest version that holds it (`procedureSchemaFor()`): version 3 only with a `next`, an
  `end`, a plain step's `back`, an answer going back to a decision, or a `sets`. Versions 1 and 2 warn about `next`,
  `end`, `sets` and a plain step's `back` as keys they don't use, and ignore them: such a file drafts as it did
  before. An answer going back to a decision stays an error in them.

### Going back in a graph

Decided 2026-12-15, from the converter's real graphs: 29 loops there were written only as words, because version 2
lets only a decision's answer go back, and never to a decision.

- **A plain step may have `back`** (any kind but `decide`): the route goes back to that earlier step **every time**
  after it. So the loop must have a way out: a decision from the step gone back to up to this one, whose answer goes
  on (by `next`, or by falling through past the loop). Without one it is an error, "Step s7 goes back to step s3
  every time, with no decision from there to it: the case could never leave the loop". A step with `back` has no
  `next` and no `end`. Like an answer's `back`, it names a step before it on its own path.
- **An answer's `back` may name a decision** (and so may a plain step's), which the case is asked again. A decision
  "asked again" is the common source loop, "go back and check again".
- Drafting: a plain step with `back` gets its own *Go back* page after it (`p-back-<step id>`, `back.procedure` with
  no answer), which ends the case's way if the caseworker doesn't go round again. Going back to a decision goes back
  to the page that asks it.
- Rounds count as before: at most 10.

### Setting a value

Decided 2026-12-15: in the converter's real graphs, 486 automatic decisions test only values that the route itself
sets (the source system's value-setting nodes). With `sets` they work themselves out. About as many again test values
set in another process, or in none the converter has crawled; `sets` doesn't carry those across processes.

- **`sets`** on a plain step or an answer: 1 to 20 `{ "value", "to" }`. `value` is one of the procedure's values;
  `to` is a fixed value of its type (text, or a number for a number or money). Not on a decision step itself (put
  it on its answers).
- A value that is set is **only set**: not also read or written down by a step (an error), not worked out (`derive`)
  and not one for each item (`each`).
- A decision may be worked out (`when`) from a value set by a step or answer before it, as from one read.
- In a case, the value is worked out from the way the case went, never kept: the latest step on the way that sets it
  wins. A case resumed after a wait has it again from its path. The Case tab shows it as *set by the procedure*. Not
  set on the case's way, it is missing, and can be typed.
- Drafting: each `sets` goes on the page of its step or its decision's page, as `sets: [{ field, to, on? }]` (`on`:
  the decision's field and answer it is set on). Compiled into the steps (`steps.json`, version 2).

### Waits (decided 2026-12-15, the converter's side)

Of 173 source steps that bring a case forward, 99 give a fixed number of days. The converter writes a `wait` only
where the days are fixed **and** what follows belongs to the same procedure. Otherwise it writes an `other` step with
the procedure's words: days that depend on the case, a reminder kept by the case system's own diary (a step on that
system), or a different entry point. Power Loader's checker suggests a wait from the words only, and can't tell
these apart. No change in Power Loader.

### Library format 4

Procedure 3 is in library format 4 (`extension/lib/schemas.js`). Power Loader 1.6.0 reads up to format 3 and refuses
format 4, so a library holding a graph procedure keeps format 3 under `older/3/` for it, as format 3 did for format 2.
Flow 3 and steps 2 (the flows drafted from a graph, below) joined format 4 before it was released.

Handover: format 4 is now released on an organisation's build and frozen. Named patterns are format 5 (flow 4 = flow
3 and patterns, steps 3, profile 4), so a library keeps `older/4/` for that build, beside `older/3/` for 1.6.0. The
one-model plan (branch `plan/one-model`) builds on flow 4 as flow 5.

## Flows: jumps, not conditions

Today drafting gives each page a `when` condition for every decision it is under, and `stepNeeded()` skips a page
whose conditions don't hold. A page reached by two routes would need "this route or that", and a join with many
routes behind it many of them. That is the tree again. So, for a flow drafted from a graph:

- **One page per step** (or per run of plain steps), never copied. Drafting cuts each list of steps into **parts**:
  before a step another goes on to, after a decision, and after a step with `next` or `end`. A page holds steps of
  one part only, so a step that is a `next` target always **starts** a page.
- **Each page says where the case goes on to** (built: `draftJumps()` in `lib/procedures.js`):
  - `go: { field, to: { "<answer>": "<page id>" } }` on the page that asks a decision, for each answer that goes
    somewhere other than the page itself does;
  - `next: "<page id>"` where the case goes on to a page other than the one after it in the order;
  - `end: true` where the route ends;
  - nothing: the case goes on to the page after it.

  A page's own way (`next`, `end` or the page after) is where the answers that don't go on elsewhere go; when an
  answer ends the case, that is the page's way and the others are in `go`; when every answer goes on elsewhere, it is
  where most of them go. A *Go back* page's `next` is where the case carries on when it doesn't go back (after the
  most rounds). The page that asks a decision comes after the other pages of its part. When the first steps aren't on
  a page, the draft starts with a *Start* page that goes on to where they lead.
- **Every jump goes to a later page**, so the order stays one the routes can be walked in. `validateFlow()` says when
  one doesn't, when its page is gone, when `go` names an answer the question doesn't have, and when a page has both
  `next` and `end`. A removed page's jumps are left to choose again.
- **The formats**: `powerloader-flow/3` (`flowSchemaFor()` gives it to a flow with any jump; an older file that has
  jumps is refused on import) and `powerloader-steps/2` (`validateSteps()`: `go`, `next` and `end` only there, each to a
  later step, `go` by the options of a field that has them). Both are in library format 4.
- **The case's way** (built: `caseWay()` in `lib/journey.js`) is worked out from its answers, not stored: from the
  first page, each page's `go` by the case's answer, else its `next`, its `end` or the page after it. A value that is
  none of the answers goes the page's own way. Before a decision is answered the way stops at its page, which asks it
  (`wayQuestion()`), done or not; the pages after it are neither on the way nor off it yet, and none of them is next.
  A page off the way is *Not on this case's way*: `stepStatus()` gives `skipped` and the sidebar tags it *Not on this
  way*. *Do it anyway* opens it as it opens a page not needed. Every page on the way done, the case can finish.
- **The path** (`c.path`, page ids only) is only what a case resumed from a bookmark keeps of its way: its answers went
  with its values, so a decision with no answer goes as the path went (`casePath()` gives it for the bookmark). An
  answer given again after the Resume goes first.
- **Decision fields don't make conditions** in graph flows. `when` stays for conditions on values ("only when the
  case has no email").
- **Going back** works as now: a new round opens the pages from the target to here again. A decision asked in the
  round (the target's own `go` included) goes with the round, so its page asks it again, and a resumed case's path is
  cut back to the target.
- **Bookmarks** keep the case's path (page ids only), so a case resumed after a wait follows it to the same place.

## Grounding: per page, not per route

`routesOf()` lists every route to a leaf. On a graph that is the number of paths, which multiplies again. So for
graph flows:

- **A page is grounded or not**, wherever a case reaches it from. The flow keeps the date each page was first
  grounded, `[{ page, on }]`, beside the routes kept for tree flows. Built: `flowRoutes()` gives a graph's pages as
  entries of their own (`{ page, key: 'page:<id>' }`), `markGrounded()` keeps `flow.procedure.groundedPages`, and the
  flow file carries it (ids mapped on import). A page not grounded and never dated is *Not visited yet*, on its own.
  The Flow builder counts pages grounded, and Visualise has no route to choose for a graph.
- **The assistant's files** (built): `decisionFieldsOf()` gives a graph's `go` fields, and `routeMark()` follows the
  case's answers through the pages (`flowWay()` in `lib/flows.js`): *on* the way, *if* the case answers the decision
  it stops at as that leads there (`reachOf()`), or *another* way.
- **The stretch** is from the page a case is on to the next grounded page (or a stop, or the end) along the case's
  way. *Ground this stretch with this case* and *Carry on alone* work as they do for routes.
- **Coverage** is pages grounded out of pages, and the edges cases have walked. Visualise shows both.

## Stopping part way

- **On the Case tab or in the Flow builder**, a page gets *Stop here for now*. The flow keeps
  `flow.procedure.cuts: [{ page, on }]`; *Remove the stop* takes it away.
- **A case that reaches a stop** sees "This flow stops here for now. Carry on with the procedure", with the step's
  `url` (*Open in the procedure*) and *Finish*. The case's path records `cut: "<page id>"`, and its outcome is `cut`.
- **The assistant** never grounds beyond a stop. Beyond it, pages are *Not visited yet*, as now.
- **Built** (step 4): `setCut()` and `cutsOf()` in `lib/flows.js`; the page's *Stop here for now* and *Remove the
  stop* in the Flow builder, under its instructions. The Case tab offers *Stop the flow here for now* where a case's
  stretch with no automation starts, which opens the page in Build: a case keeps the copy of the flow it started
  with, so a stop counts from the next case. A stop compiles to `cut: true` on its step (`powerloader-steps/2`, so a
  tree flow with a stop is `powerloader-flow/3` too); the case's way ends there (`caseWay()`), the steps after it are
  off the way, and the stop's main button is *Finish case* with `CUT_TEXT`. `routeMark()` gives a page reached only
  through a stop `{ mark: 'other', cut: true }`, and the assistant's refusal says it is past the stop. The flow file
  carries `procedure.cuts`, ids mapped on import; a page removed takes its stop with it. The path's `cut` and the
  outcome `cut` are the walked record's, in step 5.

## The walked record

`archiveLog()`'s `path` already keeps the steps and how each went, with no values. For graph flows:

- `steps` are in the order walked, including rounds;
- `route` is the decisions' answers in the order met (`s2=Yes>s6=No`);
- `cut`, if the case stopped at one.

Visualise counts the cases on each edge (*Cases that used it*), so the walked parts of the graph show by width.

Built (step 5): `pathOf()` gives a graph case's path its steps in the order of its way (steps off it left out),
`route` (`<step>=<answer>` for each decision met, answer words only) and `cut`; rounds stay in `back`, as before.
`pathCounts()` counts a graph path's edges by the steps it went between, done or by hand, and not the edge to the end
for a case that stopped or wasn't finished. `procedureGraph()` draws a version 3 procedure's `next` and `end`
(`jump: true` on an edge that isn't to the step after), and `flowGraph()` a graph flow's `go` (an edge for each
answer, and *Otherwise*), `next`, `end`, and a stop (a double border, and no edge out). Jumps are solid lines;
going back stays dashed.

Timed on the large synthetic procedure (901 steps, 646 pages, `tools/build-graph-fixture.mjs`): checking 22 ms,
drafting 20 ms, drawing the procedure or the flow about 1 ms each, the flow's checks (`validateFlow()`) about 110 ms,
and 200 kept paths counted onto the graph about 50 ms. Visualise in a tab of its own works a graph out again after
each render of the sidebar (250 ms after the last), checks included: about 0.2 s on a flow that size, once the
renders pause. Kept as it is; if it shows, the tab's graph can be kept until the flow or its paths change.
An organisation can read the same paths back from exported activity logs to see which parts of its process have
been walked.

## Visit counts (step 5b, built)

Asked for 2026-12-14: which parts of a large process are walked most, and how often by hand rather than by Power
Loader, without sending anything anywhere (no telemetry, no OTEL). Each caseworker may keep counts and export them
beside the flows they ground; a maintainer adds the files up. `lib/counts.js`, tested in `tests/js/graph-counts.test.js`.

- **Opt-in, off by default.** Settings → *Visit counts*: *Count the steps I take, to help improve the process*, with
  what it is for and what it never holds (no values, case references, addresses, times or anything typed, nor which
  case did what). Each export is shown whole before it is saved (`sidebar/counts-ui.js`).
- **Counted as each case finishes** (`lib/teardown.js`), in the same write that keeps its path. Only a finished case:
  one set aside at a wait is counted when it is finished after its Resume; one closed, left or discarded isn't.
  Only a graph flow made from a procedure: tree flows are unchanged and never counted.
- **By the procedure's `id` and step ids, not page ids**, which are new on each import. Generators keep them
  stable (`docs/plans/procedures.md`, *Ids are stable*). They come from the case's flow on this
  computer (`countingOf()`): each page's procedure steps, which the flow file already carries, then the decision the
  page asks (its field's procedure step). The library files a case runs from never carry them, as before.
- **What it holds**, for each procedure: its name, the months, the number of cases; for each procedure step, how
  many cases reached it and how it went (`auto`: done with Power Loader; `byHand`; `notNeeded`; `notDone`;
  `stopped`: the flow stops there for now); for each pair of steps walked one after the other, how many cases did;
  for each route (each decision met and its answer, in order), how many cases took it. Counts only, kept as
  `visitCounts` in local storage (deleted by *Delete all data*), so they outlive the activity log's retention and
  never hold a case. Each list has a ceiling (`COUNT_LIMITS`). The computer also keeps cases per month, never put in
  a file, so that what a saved file took off is known exactly.
- **Dated by the month only**: `2026-12`, never a day or a time.
- **Small counts**: a step, edge or route counted fewer than 5 times (`MIN_COUNT`) is left out of an export, and of
  a merge's total again, so a rare branch can't point at one case. Those left out of a file are gone with it, so a
  file a month keeps more than a file a week.
- **Switched off by the organisation or the build.** The policy's `activityLog.visitCounts: false`; and
  `pnpm build:ext --no-visit-counts`, which writes `visitCounts: false` into a staged copy of `extension/features.json`
  for the public build or an organisation's (`extension/` is never changed). Off, Settings doesn't offer it, nothing
  is counted, and Visualise doesn't offer counts. No policy can turn it on for a caseworker. Whether these rules (the
  minimum, month dates, opt-in) are enough is for the organisation's own review before anyone turns it on.
- **Saving: one file, every procedure, then start again.** Settings → *Visit counts* → *Save counts…*, or a graph
  flow's *More* menu → *Save visit counts*. The file is named `power-loader-counts-<uuid>.json` with a random UUID,
  new each time (so it can't be traced to a computer), and holds it as its id. Once it is saved, the counts it was
  made from are taken off this computer (`withoutSaved()`; a case that finishes meanwhile stays), so the next file
  holds only the cases after it and no case is counted twice. A cancelled save keeps them. `powerloader-counts/1`:
  `{ ids: [uuid], minimum, procedures: { <procedure id>: { name, months, cases, steps, edges, routes } } }`.
- **Merging**: `node tools/merge-counts.mjs total.json new-a.json … [--procedure p.json …] [--out total.json]` adds
  files to a total (a total is a counts file too, its `ids` every file in it) and refuses a file already added, by
  its id. It reports, for each procedure, the most walked routes, the steps reached most, those done by hand most,
  and, given the procedure, each system's share (each step's `system`). Keep the total, not the files: who sent a
  file is known, and counts per person are workload data.
- **Collecting them (planned, with the team library's review)**: a caseworker sends their file with the flows they
  ground; the team member who reviews those flows before they are committed to the team's library repo also adds
  the file to that repo's total, `counts/total.json`, with the merge tool, commits the total only, and deletes the
  file. Library sync reads only the files `library.json` lists, so whatever writes `library.json` leaves `counts/`
  out: the totals are never copied to caseworkers' computers. Git keeps a total's history with its committer, not
  the caseworkers who sent the files.
- **Visualise**: a graph flow in Build offers *Visit counts*: this computer's, or a file loaded (one caseworker's or
  a merged total), drawn on the flow's graph: each page's count, and each edge as thick as its share.

## Auto-advance (step 5c, built), graph flows only

Asked for 2026-12-14: an operator works through a route of a large process, filling in where it isn't grounded, and
where it is, Power Loader carries on without asking; it asks again where a person is needed. Tree flows are
unchanged.

- **What runs by itself** (`runsByItself()` in `lib/journey.js`): the open step's main action when it is *Next*
  onto a grounded step, or *Go to* a grounded page Power Loader then reads (a page to clip, a fetch step's page) or
  a step already done. A grounded page to clip is clipped on arrival (`clipsByItself()`), as auto-clip would, so the
  step is done and *Next* follows.
- **What never does**: a step not grounded yet (by hand), an unanswered decision (the step asks it), a form to fill
  (the caseworker approves and submits), an instruction done on the page, an email, a document to make, a wait, going back, a stop, a
  fetch's own button, and finishing. The case stops there and the step asks as it does today.
- **Seen and stoppable**: the step shows "Grounded: *Next: …* by itself…" with *Stop* for 1.2 s (`CARRY_ON_MS`)
  before it runs. Only from the step the case is at (not one opened to look at), only on the Case tab in Casework.
  *Stop* stops it for that case, with *Carry on by itself again*.
- **No loops**: the same action twice in a case means nothing moved on; it stops for that case and says so.
- **A setting**: Settings → Auto-clip → *In a flow made from a graph procedure, carry on by itself through steps
  already grounded*, on unless turned off (`settings.autoAdvance`).
- `sidebar/carry-on.js`; tested in `tests/js/graph-carry-on.test.js`. Not yet watched in a real sidebar on a
  grounded graph (step 7's drive does that).

## The assistant (step 6, built)

A whole process can be up to 90k tokens. On a graph flow being grounded with a case, the assistant sees the
**stretch** (`graphScope()` in `lib/assistant/flowfiles.js`), not the whole flow:

- **The stretch**: the pages on the case's way (its answers so far) from the first not grounded, up to the next
  grounded page, a stop or the end; at most 60 (`STRETCH_MAX`), with how many more follow. Grounded pages before it
  are counted, not shown.
- **Where the way stops**: the decision the case hasn't answered, and the page each answer goes on to (any other
  answer: the page's own way). The person answers it (`ask_user` with `decision`) and the stretch goes on from there;
  the reply names the new stretch, not every page the way could still reach.
- **Its files**: `/flow/flow.md` is the stretch's index (its pages, the decision, its fields, the checks on its
  pages); `/flow/pages/` and `/flow/fields/` hold only the stretch's pages, the decision's answers' pages and their
  fields. Each page's file gives its procedure steps' words, so the stretch can grow without the whole procedure, and
  every line still goes through the preview as before.
- **The procedure at the start**: its name, summary and systems, and only the stretch's steps (numbered as in the
  whole) with the values they use (`procedureText(doc, { only })`). `procedureText()` now says where a version 3
  step or answer goes on to and where the route ends.
- **Refused**: a write to a page outside the stretch, or one that splits steps off such a page.

Measured on the large synthetic procedure: the index went from about 249,000 characters (about 62,000 tokens) to
about 3,000; every file the assistant can read from about 615,000 to about 6,400; the procedure at the start from
155,000 to under 2,000. Building the files takes about 150 ms, most of it the flow's checks. A tree is shown whole as
before. The prompts are unchanged, so the gateway's `maxTokens` (#60) needs no change for this. Tests:
`tests/js/graph-assistant.test.js`.

**With no case open** (fixed 2026-12-15): a graph flow was then shown whole, as a tree is: on a 1300-step process
the start was about 70,000 tokens (the procedure cut to 50,000 and `/flow/flow.md` to 20,000 by `START_SHARE`), sent
again on every turn, which a gateway's limit on tokens a minute stopped ("token limit exceeded"). A graph is now
always grounded along a route: with no case, an empty one, its decisions asked as they are met and kept on the
route only, as a flow with no procedure already is. Measured on synthetic graphs, the start with no case is now
about 1,200 tokens (900 and 700 steps) and 1,600 (1300 steps), against about 58,700, 46,000 and 70,000 before; the
system prompt adds about 7,400 either way. Tests: `tests/js/assistant-graph-start.test.js`.

## The Flow builder and the procedures tab

- **The procedures tab** (built; `stepsList()` in `sidebar/procedures.js`, tests `graph-procedures-tab`) shows a
  graph procedure as its list of steps, with "Goes on to step 5" or "Then goes on to step 8" under an answer or step
  that goes on, "The route ends here" on an end, "Goes back to step 3" on an answer that goes back (for trees too),
  and *Open in the procedure* on each step.
- **The Flow builder** has *Stop here for now* (built). Showing jumps and ends on each page isn't built.
- **Changing a jump by hand** is not planned (decided 2026-12-15): where a route goes is part of the procedure,
  which whatever generates the procedure file decides. An edited jump would no longer match it, the next version
  would undo it, and visit counts would record routes the procedure doesn't have. A wrong jump is fixed at the
  source and the procedure converted again.

## Order of work

Each is a commit with its tests; `tools/ci-local.sh` at the end of each.

1. **Format** (built): `next` and `end`, their checks, procedure 3, library format 4, the JSON Schema, and the
   fixtures (`valid/joins.json`, `valid/joins-and-back.json`, `valid/tree-as-graph.json`, and under `invalid/` the
   `next-*` and `end-not-true` files).
2. **Drafting** (built): `draftFromProcedure()` for graphs: parts, `go`, `next`, `end`, no decision conditions;
   flow 3 and steps 2, their checks, export and import. `drafts/joins.json` and `drafts/joins-and-back.json` (to
   review). The drafting tests walk every route of each graph procedure and of its draft and check they take the same
   steps, on the fixtures and on 300 generated graphs (`GRAPH_SEED` replays one). `moveStep()` (`lib/flows.js`) keeps
   every route of a graph flow: a page that went on to the page after it gets that page as its `next`, a `next` the
   new order makes the page after is dropped, and a move that would put a page before one that goes on to it is
   refused, saying which.
3. **Running a case** (built): `c.path`, `nextStepAfter()`, `stepNeeded()` for graph flows, *Not on this case's way*, rounds
   with `next`, and bookmarks keeping the path. Tests: `tests/js/graph-cases.test.js`, on a hand-made graph and
   on a flow drafted from the `joins` fixture.
4. **Grounding per page and stopping** (built; tests `graph-grounding` and `graph-stops`): `flowRoutes()` and `markGrounded()` for graph flows, the stretch, *Stop here
   for now* on the Case tab. The assistant's files use the routes too (`decisionFieldsOf()` in
   `lib/assistant/flowfiles.js` calls `routesOf()`, and `assistant/session.js` calls it for grounding): they change
   here with the rest of grounding, not in step 6.
5. **The walked record and Visualise** (built; tests `graph-visualise`): the path's `route` and `cut`, `next` edges drawn solid, counts per edge.
   Timed on the large synthetic procedure: Visualise in a tab of its own (#61) works each open graph out again after
   every render of the sidebar and sends it through session storage when it has changed.
6. **The assistant's stretch** (built; *The assistant*), the conversion skill and `procedures.md` on `next` and `end`. Since #60 an
   organisation's list of models may set each model's `maxTokens` (the longest answer asked for), and the assistant
   is called the way its model is (chat completions, Messages or Bedrock InvokeModel); its prompts are unchanged. The
   stretch and the context it is given are sized with both in mind.
5b. **Visit counts** (built; *Visit counts*): the setting, counting as each case finishes, the export with its
   preview, the policy key and build flag, `tools/merge-counts.mjs`, and counts drawn on the flow in Visualise.
5c. **Auto-advance** in graph flows (built; *Auto-advance*).
7. **A drive** against a synthetic procedure of a large process's shape: load, run three cases by different routes
   through two joins and back, ground part way, stop, Visualise.

1 to 4 are what a graph procedure needs to be used. Without 5 to 7, paths are still kept as today.

## Synthetic procedures of the right shape

`tools/build-graph-fixture.mjs` makes a procedure of a given shape, so the tests and the drive meet real sizes:

Built: `buildGraphFixture(shape, seed)`, and on the command line `--shape large|wide|tiny --seed n --out file`.
Large: 901 steps, 140 decisions, 70 joins, 4 going back, 165 KB; wide: about 680 steps, 300 decisions, 150 joins.

- **Large**: about 900 steps, 140 decisions with 2 to 6 answers, 70 joins, a few `back`s, 100 KB of text. It must
  load, check and draft in well under a second.
- **Wide**: about 700 steps, 300 decisions, 150 joins.
- **Tiny**: the example above.

## Questions to settle

- **`end` on a step, or `"next": "end"`?** Decided: `end: true`. A reserved id would clash with a step whose id is
  `end`.
- **Per-page grounding beside per-route:** one key with two shapes, or `groundedPages`? Proposed: a key of its own,
  so code that reads the routes never misreads pages.
- **A page reached by two routes with different values clipped by then:** its template is the same, but a value it
  needs may be missing on one route. *A value only some cases have* may be enough; the drive will show.
- **A part of a process too big to put inline** would still be a procedure of its own that the first one hands over
  to. Not this plan.
