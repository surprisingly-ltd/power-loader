# Procedures and flows

For the people who write procedures, maintain flows and libraries, and support caseworkers. It says how a procedure
is written, how a flow is drafted from it, worked and grounded, and what isn't built yet. The design and its working
notes are in [plans/graph-procedures.md](plans/graph-procedures.md) and [plans/one-model.md](plans/one-model.md); the
procedure format is in [plans/procedures.md](plans/procedures.md). Notes for whatever generates procedure files, and
for testing it against synthetic systems, are in [handover/](handover/README.md).

## In short

Every flow is one model. A procedure written with joins (steps reached from several places) and one written as a
plain tree are drafted, worked and grounded the same way.

| | |
| --- | --- |
| A step reached from two places | Written once; answers go on to it by `next` |
| A large process | One procedure, up to 2000 steps |
| Procedure file | `powerloader-procedure/3`; a version 1 or 2 file is read as it says, and kept as version 3 when imported |
| Flow drafted from it | One page per step, never copied; each page says where the case goes on to |
| Which pages a case takes | The case's way: from its answers, page to page. A page's condition on a value can still pass it over |
| Grounding | Page by page |
| Stopping part way | *Stop here for now* on a page |
| Visit counts | Opt-in counts of steps reached, by hand or by Power Loader |
| Carrying on by itself | Through grounded steps, stopping where a person is needed; off unless switched on |
| Library format | 5: `powerloader-flow/5`, `powerloader-steps/4` (*Libraries and versions*, below) |

## Why

A procedure written as a tree has each answer hold its own steps. Where routes meet again (a **join**), the steps after it
are copied into every answer that reaches them. In a large process the copies multiply: one with about 900 steps,
140 decisions and 70 joins would unfold into hundreds of millions of steps. Until now the only way round was to cut
such a process into many smaller procedures, mostly at its joins. As a graph it fits in one.

## Writing a procedure

Version 3 of the procedure format is version 2 with two keys, and two more ways to use what it has:

- **`next`**, on an answer or a top-level step: the id of the top-level step the route goes on to. Without it, a
  step goes on to the one after it, as before.
- **`end: true`**, on a step: the route ends after it.
- **`back` on a plain step, or to a decision** (*Going back*, below).
- **`sets`**, on a plain step or an answer: values the route sets as a case passes (*Setting a value*, below).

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
      { "answer": "No", "steps": [{ "id": "s3", "kind": "email", "text": "Ask for a signed form" }], "next": "s9" }
    ] },
    { "id": "s5", "kind": "read", "system": "cms", "text": "Read the amount", "reads": ["amount"] },
    { "id": "s6", "kind": "decide", "text": "Over the limit?", "answers": [
      { "answer": "Yes", "when": { "value": "amount", "above": 500 }, "next": "s8" },
      { "answer": "No", "next": "s8" }
    ] },
    { "id": "s8", "kind": "fill", "system": "cms", "text": "Record the decision", "fills": ["amount"] },
    { "id": "s9", "kind": "other", "text": "Close the case", "end": true }
  ]
}
```

Here s5 and s9 are joins: "Yes" jumps to s5, "No" sends its email and jumps to s9, and both of s6's answers meet at
s8. The full file, with its systems, is `fixtures/procedures/valid/joins.json`.

The rules, each an error unless it says otherwise:

- `next` is on an answer or a top-level step, and names a **later top-level** step. So the order of the top-level
  steps is still an order the routes can be walked in, and "the steps before this one" means what it always has: the
  checks that a value is read before it is used, and drafting, rely on it. Going back is still `back`.
- `end` is `true` or absent. A step has `next` or `end`, not both; an answer has `back` or `next`, not both.
- A top-level step with neither goes on to the one after it; the last one ends the route.
- A step no route reaches is a **warning** ("Step s4 is on no route").
- The limits are those of version 2 but one: a procedure may have **2000 steps** counting nested ones. Still 500 KB
  a file, decisions 2 to 40 answers and nested at most 10 deep. A procedure whose decisions' answers all jump nests
  only 1 deep. At 2000 steps a flow file is about 1.2 MB before grounding, against 2 MB for a file in a library, and
  checking it in the Flow builder takes about half a second.
- Every file is written as version 3, or version 4 when it has a `document` step (the one thing version 3 can't
  hold). A version 1 or 2 file is still read as it says (what a later version added is
  a key it doesn't use, and said so), and *Import a procedure* keeps it as version 3.

### Going back

Version 2 lets only a decision's answer go back (`back`), and never to a decision. Version 3 may also:

- **Go back from a plain step**, every time. The loop needs a way out: a decision from the step gone back to up to
  this one, one of whose answers leaves the loop. Without one the checker says "Step s7 goes back to step s3 every
  time, with no decision from there to it: the case could never leave the loop". Such a step has no `next` or `end`.
- **Go back to a decision**, from an answer or a plain step: the case is asked the question again. This is the usual
  "go back and check again" of a process map.

In the flow, the plain step gets a *Go back* page after it; a case that doesn't go round again ends there. Rounds are
limited to 10, as before.

```json
{ "id": "s4", "kind": "decide", "text": "Have the papers arrived?", "answers": [
  { "answer": "Yes", "next": "s6" },
  { "answer": "No" } ] },
{ "id": "s5", "kind": "other", "text": "Wait for them to call back, then ask again", "back": "s3" }
```

### Setting a value

A plain step or an answer may set values as a case passes it, the way a process map's value-setting nodes do:

```json
{ "id": "s6", "kind": "decide", "text": "Is the case urgent?", "answers": [
  { "answer": "Urgent", "sets": [{ "value": "priority", "to": "High" }], "next": "s8" },
  { "answer": "Routine", "sets": [{ "value": "priority", "to": "Low" }] } ] },
{ "id": "s8", "kind": "decide", "text": "Does it go to a senior caseworker?", "answers": [
  { "answer": "Yes", "when": { "value": "priority", "equals": "High" }, "next": "s10" },
  { "answer": "No" } ] }
```

- `sets` is 1 to 20 `{ "value", "to" }`: one of the procedure's values, and a fixed value of its type.
- A value that is set is only set: no step reads or writes it down, and it isn't worked out or one for each item.
- A later decision may be worked out from it (`when`), so the caseworker isn't asked. Here s8 answers itself.
- In a case the value comes from the way the case went, the latest step to set it winning. It is never stored: a case
  resumed after a wait has it again from its path. The Case tab shows it as *set by the procedure*. A value no step on
  the case's way has set is missing, and can be typed.
- It covers values set **within the procedure**. A value set by the process a case came from isn't carried across.

The full example is `fixtures/procedures/valid/loops-and-sets.json`.

### Waits

A `wait` (version 2) sets a case aside for a fixed number of days, then carries on with the steps after it in the
same procedure. Write one only when both are true; days that depend on the case, a reminder kept in the case system's
own diary, or work that carries on in another procedure are an `other` step in the procedure's words. The checker
suggests a wait from the wording alone, and can't tell these apart.

`node tools/check-procedures.mjs <files or folders>` checks files as Power Loader reads them.
`node tools/build-graph-fixture.mjs --shape large|wide|tiny [--seed n]` makes a synthetic procedure of a large
process's shape (about 900 steps and 140 decisions, or 700 and 300), for tests and trials.

### Terms

| Term | Means |
| --- | --- |
| join | A step two or more routes go on to |
| jump | A `next` that isn't to the step straight after |
| route | A case's answers in the order met, written `s2=Yes>s6=No` |
| way | The pages a case goes through, worked out from its answers as it goes |
| path | The steps a finished case went through, in order |
| stretch | The pages the assistant grounds with one case: from its first page not grounded to the next grounded page, a stop or the end. Worked out by Power Loader; never a file |
| stop | *Stop here for now*: the flow goes no further than that page yet. Files call it a cut (`flow.procedure.cuts`) |

**Ids must stay the same from one version of a procedure to the next**: the procedure's `id`, and every step's,
value's and system's id while it is the same thing. A removed id is never reused. Grounding, *What changed* between
versions, and visit counts all depend on it. The rule is in [plans/procedures.md](plans/procedures.md), *Ids are
stable*; whatever generates procedure files should follow it.

## Libraries and versions

**Library format 5** is the first in which every flow is one model: `powerloader-flow/5` and `powerloader-steps/4`,
with named patterns (a regex that writes a value another way, in a link or a form's box) and `powerloader-profile/4`.
This version reads format 5 only: a library in an older format, or with no format, says "This library needs
updating", and a flow or steps file from before the one model says the same. Whoever looks after the library
publishes it again from this version. An older flow **file** a person exports and imports is still read, and brought
up to date.

A library keeps a complete copy in each older format it still serves, under `older/<n>/`, for the versions of Power
Loader installed that read only that format:

```json
{ "schema": "powerloader-library/1", "format": 5, "older": { "3": "older/3/", "4": "older/4/" }, "files": [ … ] }
```

`older/3/` is for Power Loader 1.6.0 (format 3), `older/4/` for an organisation's build that reads format 4 (graph
procedures, flows `powerloader-flow/3`). Format 4 is released on such a build, so it is frozen. The next change that
breaks what a library holds bumps the format again. `node tools/build-demo-library.mjs --freeze <tag>` keeps the
library as it was at a release's tag under `older/<its format>/`.

**Flows kept on a caseworker's computer** are brought up to date once, when Power Loader starts after the update:
the schema becomes `powerloader-flow/5`, and the dates its routes were first grounded become its pages' dates (a
page's date is the earliest of the routes it was on). A flow drafted from a procedure with no joins by an older
version keeps its pages, whose conditions the walk still follows: it takes a case through the same steps as a flow
drafted now.

## Flows drafted from a procedure

- **One page per step**, or per run of plain steps, never copied. A step that several routes reach starts a page of
  its own.
- **Each page says where the case goes on to**: for a decision, each answer's page (`go`); otherwise the page it
  goes on to (`next`), the end (`end`), or the page after it.
- **No conditions from decisions.** The decisions' answers choose the way. Conditions on values ("only when the case
  has no email") still work, and a page a case's answers send it past isn't on its way.
- **The Procedures tab** shows each jump under its answer or step: "Goes on to step 5" (or "Then goes on to step 8",
  after the answer's own steps), "The route ends here" on an end, and "Goes back to step 3" where an answer goes
  back, numbered as in the list.
- **Moving a page** in the Flow builder keeps every route: a move that would put a page before one that goes on to
  it is refused, and says which.
- **A step made again** (*Make it…*, after its page was removed) goes back where drafting put it, with the answers
  that led to it and where it goes on to. Under a decision whose field the flow no longer has, it is on every way,
  and the panel says so until it is made again.

## Working a case

- **The case's way** is worked out from its answers as it goes: from the first page, each page's answer, then its
  next page. Pages off the way are tagged *Not needed for this case*, with the reason in their detail ("This case
  answered No at “Is the form signed?”"); *Do it anyway* still opens one. Every page on the way done, the case can
  finish.
- **At an unanswered decision** the case stops and the step asks it; nothing after it is offered as next.
- **Going back** works as before. A decision answered inside the round being gone back over is asked again.
- **Waits and bookmarks**: a bookmark keeps the way to its step and the answers on it, so a case resumed after a
  wait follows the same way it had.

## Grounding

- **Page by page.** A page is grounded once, wherever cases reach it from: counting routes would multiply as the
  copies did. The Flow builder counts pages grounded; Visualise shows each page grounded or not visited yet.
- The assistant's view of which pages are on the case's way follows the case's answers.
- **The assistant sees a stretch, not the whole flow.** Grounding with a case, or with none (it asks which answer
  to take at each decision as it meets it), it sees the pages on the way from the first not grounded up to the next
  grounded page, a stop or the end (at most 60), the decision where the way stops with where each answer goes, and
  only those pages' procedure steps, fields and checks. For a process of about 900 steps that is a few thousand
  characters instead of about 250,000. Answering the decision moves the stretch on. It can't change pages outside
  the stretch.

## Stopping part way

- **Stop here for now**, on a page in the Flow builder (and from the Case tab where a stretch with no automation
  starts): the flow goes no further than that page yet. *Remove the stop* takes it away.
- A case that reaches a stop sees "This flow stops here for now. Carry on with the procedure", and finishes there.
- The assistant never grounds past a stop. A case keeps the copy of the flow it started with, so a new stop counts
  from the next case.

## Carrying on by itself

On a grounded stretch Power Loader can carry on without being asked: it presses *Next*, goes to the next grounded
page it reads, and clips it as it loads. It stops wherever a person is needed:

- a step not grounded yet (done by hand);
- a decision to answer;
- a form to fill (the caseworker still checks and submits it);
- an instruction done on the page, an email, a document to make, a value to copy into an external application, a
  wait, going back, a stop, and finishing the case.

Before each step it shows "Grounded: *Next: …* by itself…" with *Stop* for just over a second. *Stop* stops it for
that case. If the same step comes round twice, it stops by itself. It only runs from the step the case is at, on
the Case tab. It is **off unless switched on**: Settings → Auto-clip, *Carry on by itself through steps already
grounded*.

## Visualise

- Procedures and flows are drawn with their jumps (solid), going back (dashed), ends and stops (a double border).
  An answer that goes on to the next page is labelled with its answer too.
- Each case's path is kept in the order walked, with its route (each decision's answer in the order met) and where
  it stopped. *Cases that used it* draws the edges they took by width.
- The path stays with the case's kept log on the caseworker's computer. The activity log's download (JSON or CSV)
  holds the log's events, not the path; the visit counts file (below) is how what cases did leaves the computer.

## Visit counts

For every flow made from a procedure, and **off unless a caseworker turns it on** in Settings → *Visit counts*:

- For each procedure step: how many finished cases reached it, and whether it was done by Power Loader, by hand,
  not needed, not done or stopped; how often cases went from one step to the next; and how many took each route.
- Never: values, case references, addresses, times, anything typed, or which case did what. Months only.
- **Saving**: one file for every procedure, with a random name, shown whole before it is saved. Anything counted
  fewer than 5 times is left out: a procedure with fewer than 5 cases, a month with fewer than 5, and a step's own
  counts (by hand, stopped, …) under 5. Once saved, those counts are taken off the computer, so the next file has only the
  cases after it. Saving once a month keeps more than saving once a week.
- **Adding up**: `node tools/merge-counts.mjs total.json new.json [--procedure procedure.json] --out total.json`
  adds files to a total, refuses one already added, and reports the most walked routes, the steps most often done by
  hand, and each system's share (from the procedure file, when given). Visualise can draw this computer's counts, or
  a total, on the flow.
- **The file** (`powerloader-counts/1`, `power-loader-counts-<uuid>.json`) is keyed by the procedure's `id` and its
  step ids, so it maps straight back to whatever generated the procedure:

  ```json
  { "schema": "powerloader-counts/1", "ids": ["<uuid>"], "minimum": 5,
    "procedures": { "joins-demo": { "name": "Joins demo", "months": ["2026-12"], "cases": 12,
      "steps": { "s2": { "reached": 12, "byHand": 12 }, "s5": { "reached": 7, "auto": 7 } },
      "edges": { "s2>s5": 7 }, "routes": { "s2=Yes>s6=No": 5 } } } }
  ```
- **Deleting**: counts go when the caseworker stops counting, when the organisation switches counting off, with
  *Delete kept logs* in Settings, and 12 months after a procedure's first count unless saved before. Counting
  needs the policy read: without it nothing is counted.
- **Switching off**: an organisation's policy (`activityLog.visitCounts: false`), or a build
  (`pnpm build:ext --no-visit-counts`, named `…-no-visit-counts.zip`, with the counting code left out). No policy
  can turn it on for a caseworker.
- *Planned*: collecting files through the team's review of flows before they are committed to the library repo,
  keeping only a total under `counts/`, which `library.json` leaves out so it is never synced to caseworkers.

The rules (opt-in, months only, a minimum of 5) are for the organisation's own review before anyone turns it on.

## Not built yet

- The Flow builder showing a page's jumps on the page itself. The Procedures tab and Visualise show them.
- A drive through a large synthetic procedure in a real Firefox. Carrying on by itself and the visit counts screens
  are tested, but not yet watched working in the sidebar on a large grounded flow.

## Not planned

- **Changing a jump by hand** in the Flow builder. Where a route goes is part of the procedure, which whatever
  generates the procedure file decides: an edited jump would no longer match it, the next version would undo it, and
  visit counts would record routes the procedure doesn't have. A wrong jump is fixed at the source and the procedure
  converted again.
