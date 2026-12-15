# Graph procedures: three questions from building against the 2000-step limit

**Audience: people deciding (technical), and agents working on either side.** Questions raised while building a
converter for graph procedures against commit `aaf6978` (graphs may have 2000 steps), with the options for each and
a recommendation. **Decided and built on 2026-12-15**: see *Decisions* at the end. Background is in
[2026-12-14-graph-procedures-for-people-technical.md](2026-12-14-graph-procedures-for-people-technical.md) and
[../procedures-and-flows.md](../procedures-and-flows.md).

Written 2026-12-15.

## One fact that bears on all three

Procedure version 3 and library format 4 are **not released yet**. Any of these can be added to version 3 now,
without a version 4, as long as it's decided before the release. After the release, each would need a new version.

## 1. Allowing `back` on a plain step, and to a decision

**The question:** could `back` be allowed on a plain step, and could it go back to a decision? About 29 loops found
in the real process graphs are currently written as words because neither is allowed.

**Today:** `back` goes only on a decision's answer. It must name an earlier step on that answer's own path, and that
step can't be a decision. The rule came from trees, where "to repeat a question, go back to the step before it". In
graph flows, going back already clears every answer given inside the round, including the target's own, so a
decision as the target already works at run time. Only the checker forbids it.

**Options:**

- **A. No change to Power Loader; the converter rewrites the loops.** It nests the steps that close each loop under
  the decision's answer, which may hold steps and then `back`. Where the loop starts at a decision, it targets the
  step before that decision. This fails when a loop step is also a join, because `next` can only reach top-level
  steps. It also fails when the step before the decision lies outside the loop, which repeats one step too many. It
  costs nothing, but some of the 29 loops won't fit.
- **B. Allow `back` to a decision, in graphs only.** The checker drops the "not a decision" rule for version 3,
  drafting points the Go back page at the decision's page, and that question is asked again. Trees don't change.
  This is a small change.
- **C. Also allow `back` on a plain top-level step, in graphs only.** It would be an unconditional jump back, so the
  checker must require a decision inside the loop with an answer that leaves it. Otherwise the loop only stops at
  the 10-round limit. Drafting adds a Go back page after the step, as it does for answers. This is a medium-sized
  change.

**Recommendation:** B and C together, for graphs only. First, have the converter count how many of the 29 loops
option A could handle. If it's nearly all of them, A alone may do.

## 2. A step setting a value on a route

**The question:** could a step set a value on a route, as the source system's value-setting nodes do? That would let
most of the source system's automatic decisions work themselves out.

**Today:** a value can only be read from a page, written down by the caseworker, or worked out from other values
(`derive`). Nothing sets a value just because the case went a certain way.

**Options:**

- **A. No change.** Those decisions stay as questions for the caseworker, and carrying on by itself stops at each
  one. This is cheapest, but it loses what's wanted.
- **B. A `sets` key on a plain step or an answer**, such as `"sets": { "value": "priority", "to": "High" }`. Only
  fixed values from the procedure are allowed, never anything from a case. When a case passes that step, the value
  is set, and later decisions' `when` compare it as they compare any value now. Several things fit well:
  - because the steps are in topological order, the case's way can be worked out in one pass;
  - going back clears the value with its round;
  - after a wait, the value can be worked out again from the stored path, so the no-values-across-a-wait rule still
    holds;
  - visit counts don't change.

  It needs work in five places: the checker (set before use, type matches), drafting, working out the way, the Case
  tab ("set by the procedure", not clipped), and tests. This is the largest of the three changes.
- **C. A narrower version: a decision's `when` may compare an earlier decision's answer.** This covers only the
  value-setting nodes that just record which way a case went. It's simpler than B, but it won't cover a value set on
  a step after the routes have joined.

**Recommendation:** B. It matches what the source system does, and graphs make it workable. Before committing to it,
have the converter count how many automatic decisions depend only on set values, how many depend on values read from
pages, and how many on both. That shows how much B would actually automate.

## 3. Whether the converter should write a `wait`

**The question:** should the converter write a `wait` step where a module says to bring the case forward in so many
days? Power Loader's checker now suggests one.

**Today:** Power Loader's wait sets the case aside for a fixed number of days, from 1 to 365, deleting its values but
keeping a bookmark, and in a graph its path. When the case is resumed, the steps after the wait follow in the same
procedure. It fits only when "bring the case forward in N days" means that. The checker's suggestion ("starts work
later") is a match on the step's wording, given for the first such step only.

**Options:**

- **A. Always write a wait** wherever a module says to bring the case forward.
- **B. Write a wait only when the days are a fixed number and what follows belongs to this same procedure.**
  Otherwise write an `other` step with the procedure's own words. That covers three cases:
  - the days depend on the case;
  - the case system's own diary does the reminding, which is really a step on that system;
  - what follows is a different entry point.
- **C. Never write one**, and leave the words. The checker keeps suggesting it.

**Recommendation:** B. The checker's suggestion is only a hint from the wording. It can't tell a real wait from a
diary entry in the case system. Waits in graphs also haven't been driven in a real Firefox yet, so a real wait in the
non-production test would be worth having.

## Scope and order

- **Size:** 1B and 3B are small (3B is converter-side only), 1C is medium, and 2B is the biggest.
- **Order:** if all are wanted before the trial: 1B and 1C first, then 3, then 2B. Each would be its own commit with
  tests, plus updates to the handover notes.

## Decisions

Decided 2026-12-15 by the project's owner, with the converter's side, from counts in the real process graphs. All
three are in procedure version 3, which stays `powerloader-procedure/3`: no version 4.

1. **B and C together.** A plain step may have `back`, going back every time, provided a decision between the step it
   goes back to and itself lets a case leave the loop. An answer's `back`, and a plain step's, may name a decision,
   which is asked again. Covers the 29 loops written as words.
2. **B.** `sets` on a plain step or an answer: `[{ "value", "to" }]`, a fixed value of the value's type. The
   converter's counts: 486 automatic decisions test only values set on the route, which `sets` makes work themselves
   out. 21 test value types or worked-out values, which `when` already does (apart from `container`). 384 test
   values never set in their own process, and 177 a mix including one: many of those are set in the process a case
   came from, which `sets` doesn't carry across, and some in no process crawled yet. So `sets` covers about half
   the decisions, not most.
3. **B**, on the converter's side. Of 173 steps that bring a case forward, 99 give a fixed number of days: those
   whose continuation is in the same procedure become a `wait`; the rest stay an `other` step with the procedure's
   words. No change in Power Loader.

The format and its rules are in [../procedures-and-flows.md](../procedures-and-flows.md) (*Going back*, *Setting a value*,
*Waits*) and, for writing them, in
[2026-12-14-graph-procedures-for-agents.md](2026-12-14-graph-procedures-for-agents.md).
