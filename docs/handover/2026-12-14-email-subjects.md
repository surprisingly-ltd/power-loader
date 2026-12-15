# Email steps with no subject or text

- **For:** whatever generates procedure files (`powerloader-procedure/1`, `/2` or `/3`) for Power Loader.
- **Asks:** give every `email` step a `subject`, and a `body` where the procedure has the words.
- **Power Loader changes:** none. Decided 2026-12-14 on the branch `graph-procedures`.

## What happens now

A procedure's `email` step may have any of `to`, `cc`, `subject` and `body`; none is required
(`docs/plans/procedures.md`, and the `procedure-convert` skill). Drafting a flow copies the subject and body
as they are. When the procedure gives neither, the drafted email page has no words, and:

- the flow editor shows an error on that page, *the email needs a subject or some text*, and the flow can't be
  published until someone writes them (`validateFlow()`, `email-bad`);
- a library holding such a page is refused whole (`validateSteps()`: *steps[n]: the email needs a subject or some
  text*).

This is the same for tree and graph procedures, and has been so since 1.1.0. It was seen while testing graph
procedures: the `joins` fixture's email step has only `to: "the applicant"`.

## Why Power Loader doesn't fill one in

The obvious fix, a subject drafted from the step's text, would put an instruction to the caseworker ("Ask for a
signed form") in the subject of an email to a member of the public, unless someone caught it. A blank the editor
refuses is safer than a wrong subject that goes out.

A drafting note saying the email has no words, in the review list with the notes on recipients and placeholders,
would be quick and safe. It isn't made, because the editor already shows the same thing as an error; it can be
added if the review list is where people look first.

## What to change on the generating side

- Write a `subject` for each email step: what the recipient should see, in the organisation's words. Where the
  written procedure gives a subject line, use it.
- Write a `body` where the procedure has the words of the email (a template letter, say). `{names}` of the
  procedure's values and `{ref}` are filled from the case; `[blanks]` are sent as they are unless changed.
- Keep `to` and `cc` as the procedure's words ("the applicant") unless it gives an email address: drafting keeps
  only an address or a `{value}` that holds one, and notes the rest for the maintainer.
- Check: `pnpm check:procedures` checks the format only, so it passes an email with no words. Drafting the
  procedure into a flow (the Procedures tab) shows the editor's *email needs a subject or some text* error on any
  email page still without them.

## Added 2026-12-14: visit counts

- **For:** whatever generates procedure files, and the organisation's review of what Power Loader records.
- **Asks:** keep step ids stable between versions of a procedure, give each step its system, and review the
  counting rules below before anyone turns counting on.

Power Loader is gaining visit counts (`docs/plans/graph-procedures.md`, *Visit counts*): a caseworker may opt in to
a file of how often each step of a procedure is reached, and done with Power Loader or by hand, which they export
beside the flows they ground. A maintainer adds the files up to see the most walked routes, steps and systems.

### What the generating side should do

- **Keep step ids stable** from one version of a procedure to the next: the counts are kept by procedure step id
  (page ids change on every import), so files from different caseworkers, and from before and after a new version,
  add up only where the same step keeps the same id. A step that is new gets a new id; a step that is gone isn't
  reused.
- **Give each step its `system`** where it has one: the totals per system are worked out from it when files are
  merged, not recorded.
- **Keep decisions' answers short and fixed**: routes are counted by the answers' own words, and a renamed answer
  starts a new route.

### What the organisation should review

These are built in, and the organisation can switch counting off entirely (policy `activityLog.visitCounts: false`,
or a build flag), so nothing is counted until it has agreed:

- off until the caseworker opts in, with what it is for and what it never holds said where they choose;
- the whole file shown to them before each export;
- no values, case references, addresses, times or typed text; months only (`2026-12`);
- routes and edges taken fewer than 5 times left out of exports and merges;
- files sent by people: who sent one is known, so merge them as they arrive and keep only the totals, as counts per
  person are workload data (a DPIA and staff-side agreement are likely to be needed).

## Added 2026-12-14: visit counts built

- **For:** whatever generates procedure files, and whoever adds up the counts.
- **Asks:** keep each procedure's `id` the same across its versions, as well as its step ids:
  `docs/plans/procedures.md`, *Ids are stable*, now says so for any generator, and why. Put the rule in the
  generator's own agent instructions too.

Visit counts are now on the `graph-procedures` branch (`docs/plans/graph-procedures.md`, *Visit counts*). What that
means for the generating side and the organisation, beyond the section above:

- **Counts are filed by procedure `id`**, then by step id. A procedure whose `id` changes between versions starts
  counting again from nothing, and files from before and after it don't add up.
- **A route is each decision's step id and its answer**, in the order met (`s2=No>s6=Yes`). A decision keeps its
  id, and its answers keep their words, for routes to add up across versions.
- **Only graph procedures are counted**, and only cases that finish: not one closed, discarded or left, and one
  set aside at a wait only once it finishes after its Resume.
- **The minimum also applies to steps**: a step reached fewer than 5 times is left out of a file, as routes and
  edges are, and again of a merged total.
- **One file per save, every procedure in it**, named `power-loader-counts-<uuid>.json` with a random UUID that is
  also its id inside. Once saved, its counts are taken off the computer, so each file holds only the cases since the
  last one and the merge refuses a file it has added already. Small counts go with the file, so monthly saves keep
  more than weekly ones.
- **Collecting them**: planned as part of reviewing a team's flows before they are committed to its library repo.
  The reviewer adds each file to `counts/total.json` with `node tools/merge-counts.mjs counts/total.json file.json
  --out counts/total.json`, commits the total only, and deletes the file. Whatever writes `library.json` must leave
  `counts/` out, so sync never copies it to caseworkers' computers.
- **Switching it off at build time**: `pnpm build:ext --no-visit-counts`, with or without `--policy`. Settings then
  doesn't offer it and nothing is counted, whatever the policy says. The zip's name ends `-no-visit-counts`, and
  the counting code is left out.
