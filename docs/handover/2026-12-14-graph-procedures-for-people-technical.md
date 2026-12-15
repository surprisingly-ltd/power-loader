# Graph procedures: handover for people (technical)

**Audience: people.** It's for the developers and maintainers who will build a converter that writes graph
procedures, extend the synthetic systems, test it all in a non-production environment and then decide, with
colleagues, between graph procedures and the tree (linked) procedures used today. It explains the reasons as well as
the rules. An agent doing the same work should read
[2026-12-14-graph-procedures-for-agents.md](2026-12-14-graph-procedures-for-agents.md); for what changed in plain
words, see [2026-12-14-graph-procedures-for-people-summary.md](2026-12-14-graph-procedures-for-people-summary.md).

Written 2026-12-14. Everything here is on the branch `graph-procedures` of this repository, which isn't merged or
released. Build against the branch as it is. The full reference is [../procedures-and-flows.md](../procedures-and-flows.md).

## The short version

- A procedure can now be a **graph**: an answer or a step can go on to a later step (`next`), and a step can end the
  route (`end`). A step that several routes reach is written once. A whole large process fits in one procedure.
- The converter's job is to turn each process into **one graph procedure** (a `powerloader-procedure/3` file). It
  doesn't produce anything smaller than that.
- Everything about running, grounding, stopping and counting a graph is worked out inside Power Loader from that
  file and the cases worked through it.
- The synthetic systems need **more cases** to cover a graph's routes, but **no new interface**.

## Is "stretch" the right word for what the converter makes?

No. In Power Loader, a **stretch** is the part of a graph flow that the assistant grounds with one case: from the
case's first page that isn't grounded, along the case's answers, up to the next grounded page, a stop or the end
(at most 60 pages). It changes with every case and every page grounded, so nothing outside Power Loader stores it.

What the converter turns the source system's process data into is a **graph procedure**, one per process or per
entry point. Your glossary should add these entries, or map its own words to them:

- **graph procedure**: a procedure file (`powerloader-procedure/3`) whose routes meet again or end early. Replaces
  the set of linked procedures (a main procedure and its parts) for one process.
- **step**: an entry in a procedure. The converter makes one top-level step per node of the source graph.
- **join**: a step that two or more routes go on to.
- **route**: one case's answers in order, written `s2=Yes>s6=No`.
- **way**: the pages a case goes through, worked out from its answers as it goes.
- **path**: the steps a finished case went through.
- **stretch**: Power Loader's working unit for grounding with one case. Not a file, not the converter's output.
- **stop** (*Stop here for now*): a page past which the flow isn't grounded yet; a case reaching it carries on from
  the written procedure. The code and files call it a cut; people see "stop".
- **grounded**: a page with a template made and tested against the real system.
- **carrying on by itself**: Power Loader going through grounded pages without the caseworker pressing Next.
- **visit counts**: the opt-in counts of what cases did, saved as a file per caseworker.

Use the source system's own words for its nodes in the converter's code, and these words wherever the converter
writes Power Loader files or talks about them.

## Why a graph

A procedure used to be a tree: each answer held its own steps. Where routes meet again, the steps after the join
were copied into every answer that reached them, and in a large process the copies multiply: one of about 900 steps,
140 decisions and 70 joins unfolds into hundreds of millions. That is why a large process was cut into a main
procedure and many parts. Written as a graph, each process fits in one procedure. (Updated 2026-12-15: a graph may
have up to **2000 steps**, so a process with its modules inlined, about 1400 steps, fits; a tree stays at 1000,
because Power Loader 1.6.0 checks that and reads trees, while it never reads a graph. A file is still at most 500 KB.
At 2000 steps, drafting takes under 0.1 s, checking the flow about 0.5 s and the flow file is about 1.2 MB before
grounding, against 2 MB for a file in a library: watch that as pages are grounded. The full timings are in
`docs/plans/graph-procedures.md`.)

## What the converter must write

The file format is version 2 with two keys, plus `sets` and wider `back` (both added 2026-12-15). A worked example is in the agents' note and in
`fixtures/procedures/valid/joins.json`.

- **One top-level step per node** of the source graph, with explanatory text joined to the step before it, as the
  tree converter does now.
- **Decisions' answers jump**: each answer has `next`, the id of the step it goes on to. An answer can still hold
  steps of its own, run before the jump, but keeping every node at top level is simpler and keeps nesting at 1.
- **`end: true`** where a route ends. Without it, a step falls through to the one after it, which is rarely what a
  source graph means.
- **Topological order.** `next` may only name a *later* top-level step, so the converter must sort the nodes so that
  every edge goes forward. This keeps "the steps before this one" meaning what it always has: the checks that a
  value is read before it's used, and the drafting that puts values on pages, depend on it.
- **Loops** in the source become `back`, on the answer that closes the loop or, since 2026-12-15, on a plain step
  that always goes back. Either may go back to a decision, which is asked again. A plain step's loop needs a
  decision in it that lets a case out, or the checker refuses it. Each time round is a new round, at most 10 per
  case. This covers the 29 loops that were written only as words.
- **Set values** (added 2026-12-15): the source's value-setting nodes become `sets` on the step or answer, with a
  fixed value of the value's type. Decisions that test only such values are written with `when`, and answer
  themselves: about half the automatic decisions. A value set in the process a case came from can't be carried
  across, so decisions on those stay for the caseworker.
- **Waits** (decided 2026-12-15): a `wait` only where the days are fixed and what follows is in the same procedure;
  otherwise an `other` step in the source's words. 99 of the 173 "bring forward" steps have fixed days.
- **Stable ids**: derive each step's id from the source node's own id, never its position, and keep the procedure's
  `id` the same across versions. Grounding, *What changed*, the walked record and visit counts are filed by them.
  Never reuse a removed id.
- **Systems, emails and addresses**: give every step on a system its `system` (visit counts report each system's
  share); give every email step a `subject` (see [2026-12-14-email-subjects.md](2026-12-14-email-subjects.md)); give
  steps their `url` in the written procedure where the source has one, so a caseworker at a stop can open it.
- **Worked-out decisions**: where the source says what decides an answer from values already read, write the
  answer's `when`. Power Loader then answers it itself, and can carry on through it.
- **Modules**: inline them where the result stays inside the limits. A module too big to inline stays a procedure
  of its own; handing over from one procedure to another isn't built.
- Write version 3 only when the file uses what only it has (`next`, `end`, `sets`, a plain step's `back`, or going
  back to a decision). A process with none of these stays a tree.

## Checking the converter's output

The agents' note has the exact commands. In short, with Node 24.19.0 from the repository root:

1. `node tools/check-procedures.mjs <folder>` checks each file as Power Loader reads it, and exits with an error if
   any file has one. Warnings to look at: a step on no route (a lost branch?) and a value used before it's read
   (the order is wrong for that route).
2. A short script in the agents' note drafts each file into a flow and checks it, as the Procedures tab would.
   Before grounding, the only errors should be pages not visited yet and emails with no words.
3. `node tools/build-graph-fixture.mjs --shape large|wide|tiny` makes synthetic graphs of the sizes the real
   processes have (about 900 steps and 140 decisions; about 700 steps and 300 decisions), to compare with.

## Libraries and releases

- A library with any graph procedure in it is **format 4**. Power Loader 1.6.0, the signed build in use, reads up
  to format 3 and refuses format 4.
- Until a release that reads format 4 is signed and installed, either keep a complete format 3 library under
  `older/3/` (listed in `library.json` as `"older": { "3": "older/3/" }`) holding today's linked procedures, or
  publish graph procedures from a separate library branch used only by non-production machines. The second is the
  simpler way to try the two side by side.
- If visit-count totals are kept in the library repository, keep them under `counts/` and never list them in
  `library.json`: anything listed is copied to every caseworker.

## The synthetic systems

**Interfaces:** no change is needed. A graph flow opens, clips and fills the same pages, with the same templates and
address patterns, as a tree flow. Carrying on by itself clips a page as it loads, which the systems already allow.

**Cases:** a graph is only as tested as the routes cases take through it, so the synthetic cases need to cover the
graph, not just the common routes. For each process, aim for cases that:

- take every answer of every decision;
- reach each join from at least two different routes, with different values read before it (the join's page is
  grounded once and must work for both);
- reach every end, and finish there;
- go round each loop once, and one case twice, including the loops closed by a plain step;
- take each answer that sets a value, so each decision worked out from it is tested both ways;
- sit either side of each worked-out decision's threshold, and exactly on it;
- lack a value that only some routes read;
- have no rows, one row and several rows of each list (a value per household member, for example);
- are set aside at a wait and resumed;
- show the page variations real cases have (a field present on some cases only).

Give each synthetic case a stable reference and write down the route it is meant to take, so a test can compare it
with the route the visit counts record.

## Testing in a non-production environment

1. Build the extension from the branch (`pnpm install && pnpm build:ext`, with the organisation's policy file as for
   1.6.0; see [../organisation-builds.md](../organisation-builds.md)) and install it on a non-production machine.
2. Point it at the library branch with the graph procedures.
3. Draft a flow from each procedure. Check the number of pages is close to the number of steps, and the Flow builder
   reports nothing but pages not visited yet.
4. Ground with cases: open a synthetic case, choose *Ground this route with this case*, and let the assistant make
   and test the pages of the stretch. On a graph the assistant sees only the stretch, so a large process costs about
   the same per case as a small one. Answer each decision as the case's intended route says.
5. Put *Stop here for now* on the first page of anything not worth grounding yet.
6. Run more cases through. Watch Power Loader carry on by itself through grounded pages and stop where a person is
   needed: a page not grounded yet, a decision it can't work out, a form to check and submit, an email, a wait, and
   the stop.
7. Turn on *Visit counts* in Settings, finish the cases, save the counts file and merge files with
   `tools/merge-counts.mjs`. Its report lists the most walked routes, the steps most often done by hand and each
   system's share.

## Deciding between graphs and trees

Things worth measuring on the same synthetic cases, graph flow against linked tree procedures:

- **Grounding effort**: pages to ground for the same coverage. A join is grounded once in a graph and once per copy
  in a tree.
- **Caseworker effort**: steps done by hand, decisions asked, and how often a case had to move from one procedure
  to another (a graph never does).
- **Assistant cost**: tokens per case grounded. The stretch keeps a 900-step graph to a few thousand characters of
  context; a tree procedure is sent whole.
- **What it needs to go live**: a graph needs a signed release that reads format 4 and the converter; trees work on
  the signed build today.
- **What the counts show**: which routes are common enough to be worth grounding first.

## Reading what cases did

The visit counts file (`powerloader-counts/1`) is the export to build on: it's keyed by the procedure's id and its
step ids, so it maps straight back to the source graph, with steps reached and how, edges between steps, and routes,
by month, leaving out anything under 5. The activity log download has events, not the walked path, and the path of
each finished case stays on the caseworker's computer (Visualise draws it).

## What isn't built

- The Flow builder doesn't show a page's jumps on the page. (Updated 2026-12-15: the Procedures tab now shows them
  under each answer and step, "Goes on to step 5", "The route ends here", "Goes back to step 3", so a converted
  procedure can be read there before a flow is made from it. Visualise draws them.)
- **Deliberately not planned**: changing a jump by hand in the Flow builder. The converter decides where routes go;
  a jump edited in a flow would no longer match its procedure, the next conversion would undo it, and visit counts
  would record routes the procedure doesn't have. Fix a wrong jump in the converter and convert again.
- Nobody has yet watched carrying on by itself, the visit counts screens or the assistant's stretch on a grounded
  graph flow in a real Firefox. The non-production test above would be the first time.
- Handing over from one procedure to another isn't built; a graph procedure is meant to make it unnecessary.

## 2026-12-15: one model, library format 5

Procedures with joins and those without are now handled the same way, so there is nothing left to choose between
(*Deciding between graphs and trees*, above, no longer applies). Every procedure is written as
`powerloader-procedure/3`, up to 2000 steps; older version 1 and 2 files are still read. Every flow is drafted one
page per step and grounded page by page. The design is [../plans/one-model.md](../plans/one-model.md).

Libraries move to **format 5** (`powerloader-flow/5`, `powerloader-steps/4`), which replaces format 4. The release
with it reads only format 5: a library still in format 4 or older says "This library needs updating" until it is
published again from the new version. Keep `older/3/` for 1.6.0 and add `older/4/` for the organisation build that
reads format 4, each for three months after the release that replaces it. Flows kept on a caseworker's computer are
brought up to date by themselves the first time the new version starts.
