# One model for flows: fix what the graph review found, then make trees and graphs one thing

**Status: Ready for development.** Planned 2026-12-15, after reviewing #63 (graph procedures, merged as 712dda2).
Nothing is built. Builds on [graph-procedures.md](graph-procedures.md) and [../graph-procedures.md](../graph-procedures.md).

## Why

#63 added graph procedures beside the tree ones, and kept two models in the drafted flows and the runtime:

| | Tree flow | Graph flow |
| --- | --- | --- |
| Routing | Each page has `when` conditions for every decision above it | Pages say where the case goes next: `go`, `next`, `end` |
| Which pages apply | Each page checked on its own | Walked from the first page by the case's answers (`caseWay()`, `flowWay()`) |
| A page not taken | *Not needed* | *Not on this way* |
| Grounding | Route by route | Page by page |
| Carrying on by itself, visit counts | No | Yes |

There is no mode flag: the code infers the mode from jump keys (`isGraphFlow()`, `isGraphSteps()`, `isGraph()`). That
gives two code paths through drafting, checking, working a case, grounding and Visualise. It also gives bugs where the
inferred mode is wrong (a tree flow with a stop counts as a graph). And it gives words that reach caseworkers
("a flow made from a graph procedure") with nothing in the UI to tell them which flow is which.

A tree is a graph with no joins, so one model can do both. We don't support older Power Loader releases, so the
format change is a break, and it bumps the library format, as every breaking format change does.

## What the code already gives us

- **Existing flows already fit a walk.** A tree flow or a hand-built flow is pages in order with `when` conditions.
  Graph flows already respect value conditions as they walk. Make the walk the only runtime: start at the first page,
  follow `go`/`next`/`end`, and skip a page whose `when` doesn't hold. On a flow with no jumps, that visits every page
  in order and asks the same `stepNeeded()` question as today. So hand-built flows and flows drafted from trees run as
  they do now without changing their pages. Only their stored metadata moves.
- **Versioning libraries already works.** `library.json` `format` and `older`, read by `pickFormat()` in
  `lib/library-sync.js`, stay as they are for every future breaking change.

## Decisions

1. **Library format 5**, with `powerloader-flow/4` and `powerloader-steps/3`, is the single model. Power Loader reads
   format 5 only. A library publishing nothing newer than format 4 is refused with "This library needs updating". A
   library may still publish `older/4/` for installed copies of earlier releases.
2. **Caseworkers' own flows in browser storage are migrated in place**, once, at the background's start (beside
   `migrateFlows()`), not dropped. They are user data, not support for an older release.
3. **Procedure files**: only `powerloader-procedure/3` is written. `/1` and `/2` are still accepted on import and
   upgraded to `/3` as they're read: they are strict subsets of it. The step limit is 2000 for every procedure.
4. **Carrying on by itself** is available in every flow and **off by default**. Applying to hand-built flows too, on
   by default would change how existing flows behave without anyone asking for it.
5. **No "graph" or "tree" in the UI.** The words stay in code and docs for developers only.

## Phase 1: fixes found in the review of #63

Each of these holds whichever model we have, so they come first, each with a test. Line numbers are at 712dda2.

**Visit counts**

1. Leave out `cases`, `months` and per-step sub-counts (`byHand`, `stopped`, `notDone`) counted fewer than the minimum
   times, in the export (`lib/counts.js:119`) and the merge (`:194`, `tools/merge-counts.mjs`). Today a file can say
   "1 Rent case in 2026-12", and a kept step `{ reached: 9, stopped: 1 }`.
2. Keep counts in `Object.create(null)` maps, and refuse `__proto__`, `constructor` and `prototype` as ids in both id
   checks (`lib/counts.js:20`, `lib/procedures.js:43`). Today a step id `__proto__` pollutes `Object.prototype` in
   the background page. A procedure id `constructor` throws inside `completeTeardown`, at every start.
3. Keep a route as `[decision, answer]` pairs, not split on `>` and `=` (`lib/counts.js:89`). An answer such as
   "Income > £16,000" breaks it today.
4. Fail closed: count only when the policy was read and `activityLog.visitCounts` is `true` or unset. Today
   `getPolicy().catch(() => null)` in `lib/teardown.js:39` counts even when the organisation switched counting off.
5. Make counts deletable:
   - delete them when the caseworker unticks the box, or when the policy switches counting off;
   - include them in *Clear activity log*;
   - keep a limited number of months.
6. Give a `--no-visit-counts` build its own zip name, and leave `counts.js` and `counts-ui.js` out of it.
7. Check `merge-counts` input fully: the type and length of `name`, the characters of route keys (no terminal
   escapes), `minimum`, and limits on procedures, steps and months.

**Carrying on by itself** (`sidebar/carry-on.js`, `sidebar/sidebar.js`)

8. Keep Stop per case, saved with the case. Today it is one in-memory slot, reset when another case carries on and
   lost when the sidebar reloads.
9. Key the "already ran" set by round, so a second round after *Go back* still carries on.
10. Cancel the timer whenever the steps card isn't drawn: in `resetCaseViews()`, and when the case ends or errors. When
    it fires, check it is still the same tab and the same case. Today it can open an ended case's next page, or
    navigate a tab the caseworker switched to within the 1.2 seconds.
11. In the auto-clip wait, `still()` checks again that carrying on is on, so Stop cancels a clip about to happen.
12. Stop while any identity warning ("This may be a different person") is unconfirmed.

**Walking and checking** (`lib/journey.js`, `lib/visualise.js`, `lib/procedures.js`)

13. Keep the answers with the path in a bookmark (`[stepId, answer]`), so a case resumed after a wait gets the sets of
    the answer it gave. Today the default answer's sets are lost (`journey.js:809`), and when two answers go to the
    same step, the first one's are taken.
14. Draw `end` on nested steps in the procedure's graph (`visualise.js:74`).
15. Put clip values and `c.excluded` into the `caseWay()` cache key (`journey.js:772`).
16. A decision whose value is in conflict stops the walk and asks. Today it takes the default way (`journey.js:755`).
17. Checks:
    - limit the length of `sets[].to`, and check its type in `validateSteps()` as well as in flows;
    - never let a value set by the procedure override one the caseworker typed (`case.js:190`);
    - a loop needs an answer inside it that leaves it, not just a decision;
    - no false "on no route" warning after a decision with `end` (`procedures.js:626`, `unreachedSteps()`).

Three bugs are left out on purpose: a tree flow with a stop counting as a graph (`journey.js:743`), and the gaps in
`makeStep()` (`procedures.js:1656`) and `onward()` (`flows.js:1809`) for graph flows. Phase 2 removes the code they live in.

## Phase 2: one runtime

1. **The walk.** `caseWay()` is the only walk: jumps, plus `when` as a reason to skip a page. `stepNeeded()` folds into
   it. Remove `isGraphSteps()`, `isGraphFlow()`, `isGraph()` and every branch on them in `lib/journey.js`,
   `lib/flows.js`, `lib/procedures.js`, `lib/bookmarks.js`, `lib/case.js` and the sidebar.
2. **A page not taken** has one tag, *Not needed for this case*, with the reason in its detail: "This case answered No
   at step 4", "The case has an email".
3. **Bookmarks** always keep the path and its answers (Phase 1, item 13).
4. **Editing.** `moveStep()` with `keepRoutes()`, `removePage()`, `makeStep()` and `onward()` each have one version,
   for every flow.
5. **Carrying on by itself.** `runsByItself()` and `clipsByItself()` lose their graph check. A hand-built page counts
   as grounded unless it is marked to do by hand. Off by default (Decision 4).

## Phase 3: one way to draft

1. `draftFromProcedure()` always drafts with `graphParts()` and `go`/`next`. A tree procedure drafts as a graph with no
   joins: answers lead on by `go`, with no copied conditions on the pages under them. Remove the tree path (grouping
   by `pathKey`, conditions from decisions).
2. **The Procedures tab** always says where each answer and step goes on to.
3. **Visualise** keeps one drawing of a procedure, the graph one, and the flow's drawing always shows jumps.
4. **The assistant** grounds a stretch in every flow made from a procedure. Remove the whole-flow mode.

## Phase 4: one way to ground

1. Every flow made from a procedure is grounded page by page (`flow.procedure.groundedPages`). Remove `routesOf()`,
   `routeKey()`, `flow.procedure.grounded`, and grounding route by route in the Flow builder and the assistant.
2. **Migration.** A page is grounded if it is grounded now. Its date is the earliest date of a grounded route it was
   on. Then `flow.procedure.grounded` is dropped.
3. **Visit counts** count every procedure.

## Phase 5: format 5

1. **Library format 5**, `flow/4` and `steps/3` (Decision 1). Remove reading `flow/1` to `flow/3`, `steps/1` and
   `steps/2`, and library formats below 5. `pickFormat()` and `older` stay. `docs/` says that the next breaking change
   bumps the format again, and that a library may publish `older/<n>/` for installed copies.
2. **Stored flows** are migrated once at the background's start (Decision 2):
   - the schema becomes `flow/4`;
   - route dates become page dates (Phase 4);
   - a flow drafted from a tree keeps its pages, which run correctly in the walk, and its procedure's *Draft again*
     is offered to replace its conditions from decisions with jumps.
3. **Procedures.** `/1` and `/2` are upgraded to `/3` on import (Decision 3). Remove the "Nothing in this procedure
   needs version 3" warning, `procedureSchemaFor()` and the 1000/2000 split.
4. **Docs and skills.**
   - `docs/graph-procedures.md` becomes "Procedures and flows", with no "tree mode".
   - The handover notes lose their `older/3/` advice.
   - The `procedure-convert` skill writes `/3` only.
   - The `release` skill and `docs/releasing.md` say that this release breaks library format.

## Phase 6: no "graph" or "tree" in the UI

1. Reword what caseworkers and maintainers see:

| Where | Now | Becomes |
| --- | --- | --- |
| Settings, carrying on (`sidebar/carry-on.js:74`, `sidebar/settings.js:159`) | "In a flow made from a graph procedure, carry on by itself…" | "Carry on by itself through steps already grounded" |
| Announcement when it is switched (`sidebar/carry-on.js:73`) | "Graph flows carry on by themselves…" | "Flows carry on by themselves where they are grounded" |
| Visit counts (`sidebar/counts-ui.js:13`) | "For each graph procedure you work through…" | "For each procedure you work through…" |
| Checking a procedure (`lib/procedures.js:832`) | "…at most 1000 (2000 for a graph, version 3)" | "…at most 2000 steps" |
| The assistant's opening message (`lib/assistant/flowfiles.js:224`) | "This flow is a graph of N pages…" | "This flow has N pages: you see only the stretch you're grounding" |
| Visualise's screen-reader labels (`sidebar/visualise.js:149`, `:258`, `:298`) | "…as a graph" | "…as a diagram" |

2. A test that fails if `/\b(graph|tree)s?\b/i` appears in a string the sidebar, the case page or the assistant shows,
   with code comments allowed.
3. Remove the graph-only conditions around `routesGrounded()`, `routesSection()`, the stop row and the counts menu, so
   each shows for every flow made from a procedure.

## Tests

- **Rename** the `graph-*.test.js` suites by what they test (`walk-*`, `grounding-*`, …) and keep them.
- **One model is enough (written before anything is removed).** For every tree fixture and the 300 generated
  graphs, the flow drafted the old way and the flow drafted the new way reach the same pages for every combination of
  answers. It lands with Phase 3, then the old drafter goes.
- **Migration:** a stored hand-built flow, and a stored flow drafted from a tree with dated routes, before and after.
- **A test for each fix in Phase 1**, including:
  - sets on the default answer after Resume;
  - Stop across a change of case, and carrying on in a second round;
  - ids `__proto__` and `constructor` in counts;
  - small `cases` and sub-counts in an exported file.
- `tools/ci-local.sh --full`, then a drive in Firefox of a procedure without joins and a large graph (the
  `drive-assistant` skill). The drive of a large graph is also step 7 of [graph-procedures.md](graph-procedures.md),
  not yet done.

## Order of work

| Pull request | What | Size |
| --- | --- | --- |
| 1 | Phase 1: the fixes, one commit each | Medium |
| 2 | The test that one model is enough, then Phases 2 to 4: one model | Large, mostly code taken out |
| 3 | Phases 5 and 6: format 5, migration, no "graph" or "tree" in the UI | Medium |

Pull requests 2 and 3 go out in the same release. Neither is released alone, so no release reads format 5 with two
models behind it.
