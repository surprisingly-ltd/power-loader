# Graph procedures: what changes from tree mode

For the people who write procedures, maintain flows and libraries, and support caseworkers. It says what is new
when a procedure is a graph, what stays as it was for trees, and what isn't built yet. The design and its working
notes are in [plans/graph-procedures.md](plans/graph-procedures.md); the procedure format is in
[plans/procedures.md](plans/procedures.md).

**Status:** on the branch `graph-procedures`, not released yet. Everything below is built and tested unless it says
otherwise.

## In short

| | Tree (as before) | Graph (new) |
| --- | --- | --- |
| A step reached from two places | Copied into each answer that reaches it | Written once; answers go on to it by `next` |
| A large process | Cut into many smaller procedures | One procedure, up to 1000 steps |
| Procedure file | `powerloader-procedure/1` or `/2` | `powerloader-procedure/3` (adds `next` and `end`) |
| Flow drafted from it | A page per step, each with conditions for the decisions above it | One page per step, never copied; each page says where the case goes on to |
| Which pages a case takes | Pages whose conditions hold | The case's way: from its answers, page to page |
| Grounding | Route by route | Page by page |
| Stopping part way | Not possible | *Stop here for now* on a page |
| Visit counts | Not counted | Opt-in counts of steps reached, by hand or by Power Loader |
| Carrying on by itself | Not done | Through grounded steps, stopping where a person is needed |
| Library format | 3 | 4 (keep format 3 under `older/3/` for Power Loader 1.6.0) |

A tree is still a valid procedure, and its flows work exactly as before. Nothing about tree flows has changed,
apart from one thing they can now also have: a stop (*Stopping part way*, below).

## Why

A procedure is a tree: each answer holds its own steps. Where routes meet again (a **join**), the steps after it
are copied into every answer that reaches them. In a large process the copies multiply: one with about 900 steps,
140 decisions and 70 joins would unfold into hundreds of millions of steps. Until now the only way round was to cut
such a process into many smaller procedures, mostly at its joins. As a graph it fits in one.

## Writing a graph procedure

Version 3 of the procedure format is version 2 with two keys:

- **`next`**, on an answer or a top-level step: the id of the top-level step the route goes on to. Without it, a
  step goes on to the one after it, as before.
- **`end: true`**, on a step: the route ends after it.

Rules: `next` always names a **later** top-level step, so the steps' order is still an order the routes can be
walked in (going back is still `back`). An answer has `back` or `next`, not both; a step has `next` or `end`, not
both. A step no route reaches is a warning. A file is written as version 3 only when it uses `next` or `end`.
Example: `fixtures/procedures/valid/joins.json`.

**Ids must stay the same from one version of a procedure to the next**: the procedure's `id`, and every step's,
value's and system's id while it is the same thing. A removed id is never reused. Grounding, *What changed* between
versions, and visit counts all depend on it. The rule is in [plans/procedures.md](plans/procedures.md), *Ids are
stable*; whatever generates procedure files should follow it.

## Libraries and versions

A library holding a graph procedure, or a flow drafted from one, is **library format 4**. Power Loader 1.6.0 reads
up to format 3 and refuses format 4, so such a library keeps a format 3 copy under `older/3/` until everyone has the
release with graphs. Flows drafted from graphs are `powerloader-flow/3`, and their compiled steps
`powerloader-steps/2`; an older Power Loader refuses them on import rather than misreading them.

## Flows drafted from a graph

- **One page per step**, or per run of plain steps, never copied. A step that several routes reach starts a page of
  its own.
- **Each page says where the case goes on to**: for a decision, each answer's page (`go`); otherwise the page it
  goes on to (`next`), the end (`end`), or the page after it.
- **No conditions from decisions.** In a tree flow each page carries a condition for every decision above it. In a
  graph flow the decisions' answers choose the way instead. Conditions on values ("only when the case has no
  email") still work.
- **Moving a page** in the Flow builder keeps every route: a move that would put a page before one that goes on to
  it is refused, and says which.

## Working a case

- **The case's way** is worked out from its answers as it goes: from the first page, each page's answer, then its
  next page. Pages off the way are tagged *Not on this way* (a tree says *Not needed*); *Do it anyway* still opens
  one. Every page on the way done, the case can finish.
- **At an unanswered decision** the case stops and the step asks it; nothing after it is offered as next.
- **Going back** works as before. A decision answered inside the round being gone back over is asked again.
- **Waits and bookmarks** work as before; a case resumed after a wait follows the same way it had.

## Grounding

- **Page by page, not route by route.** A page is grounded once, wherever cases reach it from: counting routes in
  a graph would multiply as the copies did. The Flow builder counts pages grounded, and Visualise has no route to
  choose for a graph.
- The assistant's view of which pages are on the case's way follows the case's answers through the graph.
- **The assistant sees a stretch, not the whole flow.** Grounding a graph with a case, it sees the pages on the
  case's way from the first not grounded up to the next grounded page, a stop or the end (at most 60), the decision
  where the way stops with where each answer goes, and only those pages' procedure steps, fields and checks. For a
  process of about 900 steps that is a few thousand characters instead of about 250,000. Answering the decision
  moves the stretch on. It can't change pages outside the stretch. Tree flows are shown whole, as before.

## Stopping part way

New for graph flows, and allowed on tree flows too:

- **Stop here for now**, on a page in the Flow builder (and from the Case tab where a stretch with no automation
  starts): the flow goes no further than that page yet. *Remove the stop* takes it away.
- A case that reaches a stop sees "This flow stops here for now. Carry on with the procedure", and finishes there.
- The assistant never grounds past a stop. A case keeps the copy of the flow it started with, so a new stop counts
  from the next case.
- A tree flow with a stop becomes `powerloader-flow/3`, like a graph flow.

## Carrying on by itself

New, for graph flows only. On a grounded stretch Power Loader carries on without being asked: it presses *Next*,
goes to the next grounded page it reads, and clips it as it loads. It stops wherever a person is needed:

- a step not grounded yet (done by hand);
- a decision to answer;
- a form to fill (the caseworker still checks and submits it);
- an instruction done on the page, an email, a wait, going back, a stop, and finishing the case.

Before each step it shows "Grounded: *Next: …* by itself…" with *Stop* for just over a second. *Stop* stops it for
that case. If the same step comes round twice, it stops by itself. It only runs from the step the case is at, on
the Case tab. Settings → Auto-clip has the switch, on unless turned off.

## Visualise

- Graph procedures and graph flows are drawn with their jumps (solid), going back (dashed), ends and stops (a
  double border).
- Each case's path is kept in the order walked, with its route (each decision's answer in the order met) and where
  it stopped. *Cases that used it* draws the edges they took by width.

## Visit counts

New, for graph flows only, and **off unless a caseworker turns it on** in Settings → *Visit counts*:

- For each procedure step: how many finished cases reached it, and whether it was done by Power Loader, by hand,
  not needed, not done or stopped; how often cases went from one step to the next; and how many took each route.
- Never: values, case references, addresses, times, anything typed, or which case did what. Months only.
- **Saving**: one file for every procedure, with a random name, shown whole before it is saved. Anything counted
  fewer than 5 times is left out. Once saved, those counts are taken off the computer, so the next file has only the
  cases after it. Saving once a month keeps more than saving once a week.
- **Adding up**: `node tools/merge-counts.mjs total.json new.json --out total.json` adds files to a total, refuses
  one already added, and reports the most walked routes, the steps most often done by hand, and each system's
  share. Visualise can draw this computer's counts, or a total, on the flow.
- **Switching off**: an organisation's policy (`activityLog.visitCounts: false`), or a build
  (`pnpm build:ext --no-visit-counts`). No policy can turn it on for a caseworker.
- *Planned*: collecting files through the team's review of flows before they are committed to the library repo,
  keeping only a total under `counts/`, which `library.json` leaves out so it is never synced to caseworkers.

The rules (opt-in, months only, a minimum of 5) are for the organisation's own review before anyone turns it on.

## Not built yet

- The procedures tab showing a graph's jumps ("→ s9", "Ends here"), and the Flow builder showing them on each page or
  changing them by hand. Visualise shows them now.
- A drive through a large synthetic graph in a real Firefox (plan step 7). Carrying on by itself and the visit
  counts screens are tested, but not yet watched working in the sidebar on a grounded graph flow.
