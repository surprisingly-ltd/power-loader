# Graph procedures: handover for agents (technical)

**Audience: coding agents.** This note is for an agent building a converter that writes graph procedures for Power
Loader from another system's process data, and for an agent testing those procedures against synthetic systems.
It states the contract as rules and gives the commands to check output against it. People should read
[2026-12-14-graph-procedures-for-people-technical.md](2026-12-14-graph-procedures-for-people-technical.md), which
says the same with the reasons, or [2026-12-14-graph-procedures-for-people-summary.md](2026-12-14-graph-procedures-for-people-summary.md)
for what changed in plain words.

Written 2026-12-14 against the branch `graph-procedures` (not merged, not released). Build and test against that
branch. The full reference is [../procedures-and-flows.md](../procedures-and-flows.md); the procedure format is
[../plans/procedures.md](../plans/procedures.md); the design is [../plans/graph-procedures.md](../plans/graph-procedures.md).

## What to produce

Produce **one graph procedure per process** (or per entry point of a process): a JSON file with
`"schema": "powerloader-procedure/3"`. Do not split a process into several procedures, and do not produce
"stretches". A **stretch** is Power Loader's own name for the part of a graph flow the assistant grounds with one
case at a time; Power Loader works stretches out from the procedure and the case. Nothing outside Power Loader
writes, stores or names them.

Terms to use, in code, file names, logs and documentation:

| Term | Means | Don't call it |
| --- | --- | --- |
| graph procedure | A `powerloader-procedure/3` file whose routes meet again (`next`) or end early (`end`) | stretch, part, module |
| tree procedure | A version 1 or 2 file, or a version 3 file with no `next` or `end` | |
| step | One entry in `steps` (or in an answer's `steps`) | the source system's own word for a node, in procedure files |
| join | A top-level step that two or more routes go on to | |
| jump | A `next` that isn't to the step straight after | |
| route | One case's answers in order, written `s2=Yes>s6=No` | path, when you mean the answers |
| way | The pages a case goes through, from its answers | |
| path | The steps a finished case went through, in order | |
| stretch | The pages from a case's first page not grounded to the next grounded page, a stop or the end | the converter's output |
| stop | *Stop here for now* on a page: the flow goes no further yet. Stored as `flow.procedure.cuts` | cut, in anything a person reads |
| grounded | A page with a template made and tested for the real system | |

If your glossary uses other words for these, add a row mapping each to the Power Loader term, rather than
renaming either side.

## The file

```json
{
  "schema": "powerloader-procedure/3",
  "id": "joins-demo",
  "name": "Joins demo",
  "version": "2026-12-14",
  "systems": [{ "id": "cms", "name": "The case system" }],
  "values": [{ "id": "amount", "name": "Amount claimed", "type": "money" }],
  "steps": [
    { "id": "s1", "kind": "visit", "system": "cms", "text": "Open the case" },
    { "id": "s2", "kind": "decide", "text": "Is the form signed?", "answers": [
      { "answer": "Yes", "next": "s5" },
      { "answer": "No", "steps": [
        { "id": "s3", "kind": "email", "text": "Ask for a signed form",
          "email": { "to": "the applicant", "subject": "Your form needs a signature" } }
      ], "next": "s9" } ] },
    { "id": "s5", "kind": "read", "system": "cms", "text": "Read the amount", "reads": ["amount"] },
    { "id": "s6", "kind": "decide", "text": "Over the limit?", "answers": [
      { "answer": "Yes", "when": { "value": "amount", "above": 500 }, "next": "s8" },
      { "answer": "No", "next": "s8" } ] },
    { "id": "s8", "kind": "fill", "system": "cms", "text": "Record the decision", "fills": ["amount"] },
    { "id": "s9", "kind": "other", "text": "Close the case", "end": true }
  ]
}
```

The same shape is in `fixtures/procedures/valid/joins.json`, `joins-and-back.json` and `tree-as-graph.json`.
Every key of versions 1 and 2 still applies (kinds, `reads`, `fills`, `notes`, `check`, `wait` with `days`, an
answer's `when`, a value's `derive` and `each`, a step's `url`); see `../plans/procedures.md`.

## Rules (each is an error unless it says warning)

1. `next` is allowed on an answer or on a **top-level** step only. Never on a step inside an answer's `steps`.
2. `next` names a **top-level** step that comes **later** in the top-level list. Never an earlier step, never a step
   inside an answer.
3. So the top-level order must be a **topological order** of the graph: sort the nodes so that every edge goes
   forward. A cycle in the source must be broken with `back` (rule 6).
4. `end` is `true` or absent. A step has `next` or `end`, not both.
5. A top-level step with neither goes on to the next top-level step. The last top-level step ends the route. Put
   `end: true` on every step where the source's route ends, so that falling through never happens by accident.
6. `back` names an earlier step on its own path. An answer has `back` or `next`, not both. Use `back` only for a
   real loop ("ask again, repeat from step 3"); each use starts a new round, and a case may take at most 10.
   **Updated 2026-12-15**, version 3 only:
   - `back` may name a **decision**, which is asked again.
   - A **plain step** (any kind but `decide`) may have `back`. It goes back **every time**, so there must be a
     decision from the step it goes back to up to itself, one of whose answers leaves the loop; otherwise it is an
     error. A step with `back` has no `next` and no `end`. A decision never has `back` itself: put it on an answer.
   - A source loop with a single exit ("if not yet, go back to the check") is usually a decision whose "No" answer
     has `back`; a node that always loops after some work is a plain step with `back`.
7. A decision has 2 to 40 answers. A source node with one way out is not a decision: give the step before it
   `next`, or let it fall through.
8. Decisions nest at most 10 deep. A converter that writes every node at top level and makes answers jump (`next`)
   nests at most 1 deep; prefer that.
9. A top-level step that nothing reaches is a **warning** ("Step s4 is on no route"). Check it isn't a lost branch.
10. Write `powerloader-procedure/3` for every file, or `/4` with a `document` step (updated 2026-12-15: it was the
    lowest version that holds it).
    Version 1 and 2 files are still read.
12. **`sets`** (added 2026-12-15, version 3): on a plain step or an answer, 1 to 20 `{ "value": <value id>, "to":
    <fixed value> }`, for the source system's value-setting nodes. `to` must be valid for the value's `type` (a
    number for `number` or `money`, a date as `yyyy-mm-dd`, one of its options for a value with options). Never on a
    decision itself: put it on the answer. A value that is set must not also be read or written down (`reads`,
    `notes`) by any step, nor have `derive` or `each`: give it its own value id if the source both reads and sets
    something. Then write the automatic decisions that test it as answers with `when`, and they work themselves out.
    A value set only in another process can't be set this way: leave that decision for the caseworker.
13. **`wait`** (decided 2026-12-15): write one only where the source brings the case forward by a **fixed** number
    of days **and** what follows is in the same procedure. Days that depend on the case, a reminder in the case
    system's own diary, or work that carries on in another entry point: an `other` step with the source's words.
11. Limits (`LIMITS` in `extension/lib/procedures.js`): **2000 steps** counting nested ones for every
    procedure (`LIMITS.steps`; updated 2026-12-15, was 1000, and a separate limit for a tree until one model); 500,000 bytes, ids 1 to 40 of
    `A-Z a-z 0-9 - _`, value ids camel case starting with a lower-case letter, names 120 characters, a step's text
    5000, the intro 20,000, 500 values, 50 systems, an address 2000.

## Ids

Ids must be **stable from one version of a procedure to the next**: the procedure's `id`, and each step's, value's
and system's id while it is the same thing. Never reuse a removed id. Derive step ids from the source's own stable
node id (for example `s<node id>`), never from position. Grounded pages, *What changed* between versions, the
walked record and visit counts are all filed by these ids. The rule is in `../plans/procedures.md`, *Ids are
stable*. Put it in your own agent instructions too.

## What to fill in for each step

- **`system`** on every `visit`, `read` and `fill` step, and on any step done on a system. Visit counts report
  each system's share from it.
- **`subject`** (and, where the source has the words, `body`) on every `email` step. An email with neither can't
  be published until someone writes them ([2026-12-14-email-subjects.md](2026-12-14-email-subjects.md)).
- **`url`** on a step, where the source has an address for that step in the written procedure. The caseworker
  gets *Open in the procedure* on it, which matters most at a stop.
- **`when`** on a decision's answers where the source says what decides it from values already read. The case
  then works the answer out, and carrying on by itself can go through it.
- **`reads` and `fills`** with value ids, so drafting puts the values on the right pages.

## Checking output

Run these from the repository root with Node 24.19.0. All three must pass before a file goes in a library.

```sh
# 1. The format, as Power Loader reads it: exit 1 on any error; warnings are printed.
node tools/check-procedures.mjs path/to/procedures/

# 2. It drafts into a flow with no errors (one file per run).
node --input-type=module -e "
import './extension/lib/extract.js'; import './extension/lib/locators.js';
import { readFileSync } from 'node:fs';
import { draftFromProcedure } from './extension/lib/procedures.js';
import { validateFlow, isJumpPage } from './extension/lib/flows.js';
const doc = JSON.parse(readFileSync(process.argv[1], 'utf8'));
const { flow, notes } = draftFromProcedure(doc, { at: new Date().toISOString() });
const errors = validateFlow(flow).filter((i) => i.level === 'error');
console.log(flow.pages.length, 'pages; says where it goes on to:', flow.pages.some(isJumpPage), '; drafting notes:', notes.length, '; errors:', errors.length);
for (const e of errors) console.log(' ', e.code, e.pageId || '', e.text);
process.exit(errors.length ? 1 : 0);
" path/to/one-procedure.json

# 3. The same checks on a synthetic graph of a real process's size, to compare with.
node tools/build-graph-fixture.mjs --shape large --seed 1 --out /tmp/large.json
```

A drafted flow's errors before anything is grounded are expected to be about pages not visited yet and emails with
no words; anything else is a converter bug. Some page must say where it goes on to (`isJumpPage`) for a file with
a decision, `next` or `end`.

## Putting procedures in a library

- A library holding any version 3 procedure, or a flow drafted from one, is **library format 4**
  (`FORMATS` in `extension/lib/schemas.js`). Set `"format": 4` in `library.json`.
- Power Loader 1.6.0 reads up to format 3 and refuses format 4. Until every caseworker has a release that reads
  format 4, keep a complete format 3 library under `older/3/` and list it: `"older": { "3": "older/3/" }`. A graph
  procedure can't be written as format 3, so `older/3/` holds the tree (linked) procedures the signed build uses
  today.
- Or publish graph procedures from a separate branch of the library repository, for non-production machines on a
  build of this branch only, and leave `main` as it is.
- Never put `counts/` (visit-count totals) in `library.json`'s `files`: anything listed there is copied to every
  caseworker.

## What the synthetic systems need

**No new interface.** Graph flows use the same page kinds, templates, address patterns, clipping and form filling
as tree flows. The synthetic systems need no new endpoint, header or page.

**More cases, for coverage.** A graph flow is only as tested as the routes cases take through it. Extend the
synthetic cases so that, for each procedure:

- every answer of every decision is taken by at least one case;
- every join is reached by at least two cases that came by different routes, with different values clipped
  before it (the page is grounded once; its template must work from both);
- every `end` is reached, and a case finishes on each;
- every `back` loop is taken at least once, and one case takes it twice;
- every decision with a `when` has cases on each side of its threshold, and one exactly on it;
- a value only some routes read is missing on the routes that don't;
- a list value (`each`) has cases with no rows, one row and several;
- a step with a `wait` has a case that is set aside and resumed;
- pages whose labels or layout differ between cases (a field present on some cases only) have both kinds.

Give each synthetic case a stable reference, and record which route it is meant to take (its answers in order,
`s2=Yes>s6=No`), so a test can compare the route a case actually took (*Visit counts*, below) with the route
intended.

## Testing in a non-production environment

1. Build the extension from this branch: `pnpm install && pnpm build:ext` (an organisation build uses its policy
   file, as for 1.6.0; see `../organisation-builds.md`). Load it in Firefox on a non-production machine.
2. Point it at a library branch holding the graph procedures (format 4).
3. Draft a flow from each procedure in the Procedures tab. Check the page count is close to the step count and the
   Flow builder has no errors other than pages not visited yet.
4. Ground it **with cases**, one route at a time: open a synthetic case, choose *Ground this route with this
   case* (on a graph it grounds the stretch), and let the assistant (or a person) make and test its pages. Answer each decision as the
   case's intended route says.
5. Where a part isn't worth grounding yet, use *Stop here for now* on its first page.
6. Run more cases through the grounded parts. Check that Power Loader carries on by itself through grounded pages
   and stops at the first page that isn't, at each decision it can't work out, at each form, and at the stop.
7. Turn on *Visit counts* in Settings, finish the cases, and save the counts file. Merge files with
   `node tools/merge-counts.mjs total.json new.json --procedure procedure.json --out total.json`; the report lists
   the most walked routes and the steps most often done by hand.
8. Compare with the same process as tree (linked) procedures on the signed build: steps the caseworker had to do by
   hand, decisions asked, and how often a case had to switch procedure.

## Reading what cases did

- **Visit counts files** (`powerloader-counts/1`, `power-loader-counts-<uuid>.json`) are the export to use. They
  are keyed by the procedure's `id` and its **step ids**, so they map straight back to the source graph. Each holds,
  per procedure: `months` (YYYY-MM only), `cases`, and for each step `reached`, `auto`, `byHand`, `notNeeded`,
  `notDone`, `stopped`; `edges` as `"s2>s5": n`; and `routes` as `"s2=Yes>s6=No": n`. Anything under 5 is left out.
  The schema is in `extension/lib/counts.js`.
- The activity log download (JSON or CSV) holds events, not the walked path. Don't build on it for coverage.
- A finished case's path is kept on the caseworker's computer and drawn by Visualise; it isn't exported on its own.

## Not built on the branch

- The Flow builder doesn't show a page's jumps on the page (updated 2026-12-15: the Procedures tab now does, as
  "Goes on to step 5", "The route ends here" and "Goes back to step 3"; Visualise draws them).
- **Not planned**: changing a jump by hand in the Flow builder. Fix a wrong jump in the converter and convert again;
  an edited jump would no longer match its procedure, the next version would undo it, and visit counts would record
  routes the procedure doesn't have.
- No drive in a real Firefox through a large graph yet: carrying on by itself, the visit counts screens and the
  assistant's stretch are tested in code, not yet watched on a grounded graph flow.
- Links between procedures (one procedure handing over to another) aren't built: a graph procedure is meant to make
  them unnecessary.

## 2026-12-15: one model, library format 5

Every procedure and every flow is now one model ([../plans/one-model.md](../plans/one-model.md)). This replaces what
is said above about trees, the step limits and library format 4:

- **Write `powerloader-procedure/3` for every procedure**, with or without `next` and `end` (`/4` when it has a
  `document` step). Version 1 and 2 files
  are still read, and kept as version 3 when imported. The step limit is **2000 for every procedure**: there is no
  separate tree limit (`LIMITS.steps`).
- A tree procedure is drafted exactly as a procedure with joins: one page per step, each saying where it goes on to,
  grounded page by page. Nothing in the file needs to change for it.
- **Library format 5** replaces format 4: flows are `powerloader-flow/5`, their compiled steps `powerloader-steps/4`.
  This version reads only format 5. A library in an older format says "This library needs updating" and is published
  again from this version.
- Keep the older copies: `older/3/` for Power Loader 1.6.0 (as above) and `older/4/` for the organisation build that
  reads format 4, each for three months after the release that replaces it:
  `"older": { "3": "older/3/", "4": "older/4/" }`.
