# Procedures: starting a flow from a written procedure

**Status: In progress.** Decided with the owner, and built in phases 0 to 9 on one branch (*Progress*);
the pull request waits for the owner's review. Picking this up? Start at *Resuming this work*, at the end.
Reviewed 2026-12-04.

Created: 2026-12-03. Revised 2026-12-04 (values, the assistant, the conversion skill; checked against
`main` at 1.3.0, commit `2c11495`). Written to be built by someone who wasn't in the discussion: every decision
is recorded under *Decisions*, *How to build it* gives the phases in order with what each must pass, and
*Resuming this work* says how to run it.

Read first. Three plans this one builds on are finished and were taken out of this folder (`README.md`, *Finished
plans*); read them with `git show v1.1.0:docs/plans/<name>.md`, as the code's comments do: `flow-authoring.md`
(what a flow is, its pages and roles, the ✦ requests that make it, validation, export and import),
`flow-steps-ux.md` (the words, Build and Casework modes, conditions on steps in step 8) and
`library-and-profiles.md` (the manifest, hashes, last known good). In this folder: `search-steps.md` (Power Loader
never clicks or submits), `decision-steps.md` (a planned decision step, which shares the condition this plan
builds: *Decision steps*, below), `accessibility.md` (the bar every new screen here meets) and `open-questions.md`
(two of its items are answered here). The demo the owner saw is `procedures-demo.html` beside this plan: open it
in a browser and step through it; the sidebar this plan builds should behave as it shows. For the assistant, aquarium's `README.md` and `CLAUDE.md` (the harness: `configureAgent()`,
`runTurn()`, the virtual filesystem, mounts, host tools and the tool hooks). The code this plan changes is named
where it is used; check it before you change it, as the code may have moved on since 2026-12-04.

## Why

Most organisations already have their processes written down: an intranet of procedures, each a list of
plain-language steps. "Select *Case summary* from the left sidebar." "Make a note of the basis of the claim."
"Check the claim is for less than £100,000." "Who is the case for? If a senior caseworker, refer it." Today,
someone making a flow reads the procedure in one tab and builds the flow in another, and the flow's guidance box
takes 5000 characters of it at most.

A **procedure**, in Power Loader, is such a written procedure in a form it can read. It is not a flow and can't start a case: it
has no addresses Power Loader trusts, no selectors and no tested pages. It is where a person starts when they make
a flow for a process. The result is an ordinary flow, exported as today, which a maintainer adds to the library's
`flows/`.

### What is known where

The whole design follows from one fact: **whoever converts a written procedure into Power Loader's form can't see the
systems the procedure is done on**, and neither can the conversion skill or the coding agent that runs it. They have its
words: "read the tax return amount", "fill in the customer address", "open the VAT system". They don't have the
screens, and can't tell whether two steps happen on the same page.

| Known from the words alone (the conversion, outside Power Loader) | Known only on the caseworker's own systems (inside Power Loader) |
|---|---|
| The steps, their kinds, the decisions with their answers and branches | Where each system is on this computer |
| The **values** the procedure talks about, as one list: "the tax return amount" in step 3 and "the amount from the return" in step 9 are the same value | Which page or screen each step is done on |
| Which steps read a value and which fill it in | What the system calls each value ("SA302 total"), and where it is on the page |
| A check's value and constant: "under £100,000" is `monthlyRent below 100000` | The value's real format, and whether it is on screen at all or typed by the caseworker |
| A guess at a value's type from its words ("amount" is money) | Local details the procedure leaves out: who the "referral team" actually is |

So the work is in three stages, and the person only ever sees the last:

- **Structuring** is done once, outside Power Loader, when a procedure is converted: steps, kinds, branches, the
  value list and which steps use which values. This is language work over a long document, and the place for a
  model to do it is the conversion (*Converting procedures*, below), where it is checked and reviewed once and
  published, not redone on every computer.
- **Drafting** is done on the device, by rule, when the person clicks *Make a flow from this procedure*: a pure,
  instant function of the procedure and what this computer knows (system addresses, the assistant's notes, the
  library's fields at its current commit), with no AI and no judgement. It is not a stage the person goes
  through: the flow opens drafted, and they are straight into grounding. It is not done offline because those
  inputs exist only on the device, and because a drafted flow published beside its procedure would be a second
  file to keep in step, stale whenever the flow format changes, and no more usable than the procedure (no
  addresses, selectors or tested pages).
- **Grounding** is done in Power Loader, by the person making the flow: tying each step to a real page and each
  value to a real label on it. Drafting by rule does the mechanical part with no AI. The **assistant**
  (an agent on the aquarium harness) does the rest with the person: it leads them through the steps, looks at the
  tabs they let it see, binds values to labels through checked tools, asks when it doesn't know, and remembers
  what it learns about each system on this computer, so the next procedure for the same system mostly grounds
  itself.

A one-shot "✦ improve the draft" request, which an earlier version of this plan had, is gone: given only the
procedure, it could restructure (already done by the conversion) but not ground (it can't see the systems), so
it added nothing.

The demo of the assistant, a step-through mock-up on the fictional demo systems, was shown to the owner on
2026-12-04; the scenes in *The assistant* follow it.

## The words

- One word, *procedure*, for people and the code alike (phase 11); the Build tab is named after the library's
  source of procedures (phase 10).
- A **procedure** is one written procedure: a name, the values it talks about, and its steps, in plain language.
  Each step has a **kind** that says what sort of thing it is: going somewhere, reading a value, deciding.
- A **value** is something the procedure reads, checks or puts into a form, named as the procedure names it:
  "Monthly rent", "Basis of the claim". It has an id, and becomes a flow **field** when the flow is made.
- Procedures come **from the forms library** (files under `procedures/`, beside `flows/`) or **from a file**
  someone imports, as a flow can be imported. Either way they are read-only in Power Loader.
- **Make a flow from this procedure** is the action. It makes a **draft**: pages, fields, conditions and
  instructions, none of it tested. The flow keeps a link to its procedure, and Build shows the procedure's steps
  beside it, each with where it went in the flow.
- **Grounding** is tying a step to a real page and a value to a real label. The **assistant** (shown as *✦
  Assistant*) helps with it. Its **notes** are what it remembers about each system, on this computer.
- **Converting** a written procedure is making Power Loader's procedure file from it, outside Power Loader, with
  the conversion skill.

Not to be confused: `lib/assist.js`, `lib/assist-client.js` and `assist/` are the old on-device assistant for
making a template, unused since 1.1.0 (`open-questions.md`). The assistant shares no code with it and
its code is `lib/assistant/`; don't extend or reuse `assist`.

Words not used: *template* is the sidebar's word for a page or form profile (`flow-steps-ux.md`, *The words*);
*catalogue* (there are no separate collections of procedures); *outline*, *process* (turned down as the name;
*procedure* is what people see, phase 10); *enrich* (the conversion structures, the assistant grounds; nothing is "enriched").

## A procedure

```jsonc
{
  "schema": "powerloader-procedure/1",
  "id": "claim-review",                         // unique in its library
  "name": "Claim review",
  "version": "4",                               // the source's own version, or its last change date
  "summary": "Review a new claim and refer it to the right team",
  "tags": ["claims", "referrals"],
  "source": { "url": "https://intranet.example/procedures/claim-review", "updated": "2026-11-30" },
  "group": "claims",                            // optional: the id of its group, named in library.json's groups
  "systems": [{ "id": "cms", "name": "Case management system", "hint": "Open it from the intranet's Systems menu" }],
  "intro": "Plain text: what the procedure is for, who does it, anything that applies throughout.",
  "values": [
    { "id": "claimAmount",   "name": "Claim amount",        "type": "money" },
    { "id": "dateReceived",  "name": "Date received",       "type": "date" },
    { "id": "claimantName",  "name": "Claimant's name" },
    { "id": "claimBasis",    "name": "Basis of the claim",  "type": "longtext" }
  ],
  "steps": [
    { "id": "s1", "kind": "visit",  "system": "cms", "text": "Open the case from your work queue" },
    { "id": "s2", "kind": "visit",  "system": "cms", "text": "Select Case summary from the left sidebar" },
    { "id": "s3", "kind": "read",   "system": "cms", "text": "Read the claim details",
      "reads": ["claimAmount", "dateReceived", "claimantName"] },
    { "id": "s4", "kind": "note",   "text": "Make a note of the basis of this claim", "notes": "claimBasis" },
    { "id": "s5", "kind": "check",  "text": "Check and confirm the case is for less than £100,000",
      "check": { "value": "claimAmount", "below": 100000 } },
    { "id": "s6", "kind": "decide", "text": "Who is the case for?",
      "answers": [
        { "answer": "A senior caseworker", "steps": [
          { "id": "s7", "kind": "email", "text": "Refer it to the senior team",
            "email": { "to": "the senior team", "subject": "Referral", "body": "Plain text" } } ] },
        { "answer": "The fraud team", "steps": [
          { "id": "s8", "kind": "other", "text": "Follow the fraud referral procedure" } ] },
        { "answer": "Anyone else", "steps": [
          { "id": "s9", "kind": "fill", "system": "cms", "text": "Record your decision on the decision form",
            "fills": ["claimAmount", "claimBasis"] } ] }
      ] },
    { "id": "s10", "kind": "other", "text": "File the case notes" }
  ]
}
```

Needed: `schema`, `id`, `name`, `steps`, and on each step `id`, `kind` and `text`. Everything else is optional and
helps drafting when it is there: a procedure whose steps are all plain text, with no `values`, is valid and still
useful.

A step may have a `url` (added 2026-12-11): its own address in the source, http or https, at most 2000 characters.
Nothing is copied: a flow works out each page's addresses from the procedure it keeps (`pageSources()`: the page's
steps, the checks that are its form's rules, and the decision it is under), and steps.json carries them as
`sources: [{ text, url }]`. The Case tab offers them under the step's words as *Open in the procedure*, in a new
tab beside the one in use. So do the Flow builder's page, Visualise (a procedure's step, or a flow's page) and a
procedure's steps as text. Versions before 1.6 ignore `sources`. They list `url` as a warning on each step and
still use the procedure. The demo's procedures point at the Northshire Handbook (`demo/handbook/`,
`tools/build-demo-handbook.mjs`), a page for every step, made from them.

### Groups

Procedures in a library often come in sets (the steps of one service, say). A procedure's `group` (optional) is
the group's id, as a procedure's id is (1 to 40 letters, digits, `-` or `_`). The library names its groups once,
in `library.json`, as it names its sources:

```jsonc
"groups": { "claims": { "name": "Claims" }, "rent": { "name": "Rent and tenancy" } }
```

So a group is renamed in one place, and its procedures can't disagree about its name. `groups` is optional; the
sync checks it as it checks `sources` (`groupsErrors()` in `lib/library-sync.js`): an object of objects, each
key a group's id, each with a non-empty `name` of at most 120 characters, no two with the same name ignoring case
and spaces. A group `library.json` doesn't name is shown by its id, as a source folder it doesn't name is by the
folder's. `indexLibrary()` gives each library procedure its `group` (`{ id, name }` or `null`, `groupOf()` in
`lib/procedures.js`) and keeps the names as `lib.groups`, which name an imported procedure's group too.

- **On the Procedures tab**, each list (a source's, *From your library*, *On this computer*) shows its groups first,
  in order of their names, each a row that opens (`aria-expanded`) to its procedures in order of their names; then
  the procedures with no group, as they are. While searching, every group with a match is open. Search covers
  the group's name. A procedure's own view says *In the group …*.
- **The assistant** reads the group in `/procedure/procedure.md` (*Group: Claims (claims), … with* the library's
  other procedures in it, by name and id), so a library flow made from one of them is a close example.
- A draft flow keeps the whole procedure (`flow.procedure.doc`), its group with it.

### Values

- `values` is the procedure's vocabulary: each `{ id, name, type?, note? }`. `id` matches
  `^[a-z][A-Za-z0-9]{0,39}$` and becomes the flow field's key, so keys are stable across procedures and line up
  with the library's `fields.json` when the conversion uses the same ids (the conversion skill is given the
  library's fields for this). `name` is the procedure's own words. `type` is a **hint**, one of `TYPES` in
  `lib/fields.js`; drafting uses it, and the page test on the real page settles it. `note` is plain text the
  conversion wants the person to see ("Sometimes called the award amount").
- Steps refer to values by id: `reads` and `fills` (lists), `notes` (one value the caseworker writes, on a `note`
  step), and `check.value`. Every id they use must be in `values`.
- A value no step uses is a warning. A value read but never filled, or filled but never read or typed, is fine: a
  flow may gather a value only to check it, and a form may take values a procedure doesn't say where to find
  (the assistant asks).

### The kinds

| `kind` | What the step is | Its own keys | Drafted as (*Drafting by rule*, below) |
|---|---|---|---|
| `visit` | Go somewhere, or click something by its name or description | `system` | A page to visit, or instructions on the step that follows |
| `read` | Take values from what is on screen | `system`, `reads`: value ids | A page to clip, with a field for each value |
| `note` | The caseworker writes something down or makes a judgement | `notes`: a value id | A field typed by the caseworker |
| `check` | Confirm something holds | `check`: `{ value, below \| above \| equals }` | A rule on the value's field when the flow gathers it; otherwise a yes/no the caseworker confirms |
| `decide` | A question with two or more answers, and the steps for each | `answers`: `[{ answer, steps }]` | A choice field typed by the caseworker, its options the answers, and a condition on every step in each branch |
| `fill` | Put values into a form | `system`, `fills`: value ids | A form to fill |
| `email` | Send an email | `email`: `to`, `cc`, `subject`, `body`, each optional text | An email to send |
| `other` | Not placed by the conversion | | Instructions on the step it belongs with |

- **Words, not mechanisms.** A kind says what the procedure asks, not how Power Loader does it. Whether a `read`
  ends up as a page to clip, pages to fetch or a screenshot to read depends on the system, which the conversion
  can't know; drafting makes it a page to clip and the person changes it. So the step is `read`, not `clip`, and
  the key is `kind`, not a flow page's `role`: kinds and roles don't map one to one.
- **Branches nest.** Each answer's `steps` is a list, which can hold more decisions; after the decision, the
  procedure carries on with the next step at the outer level. An answer may have no steps ("No: carry on"). A
  yes/no question is a decision with the answers `Yes` and `No`. An answer may end by going back (`back`: a step's
  id) to an earlier step on its own path, not a decision, to do the steps from there again ("repeat from step
  3"): see [procedure-loops.md](procedure-loops.md). In version 3, a procedure may also be a **graph**: an answer
  or a top-level step may go on to a later top-level step (`next`: its id), and a step may end the route
  (`end: true`), so a step reached from several places is written once
  ([graph-procedures.md](graph-procedures.md); for colleagues, [../procedures-and-flows.md](../procedures-and-flows.md)).
  Version 3 also lets a plain step go back (every time, with a decision in the loop to leave it), lets `back` name a
  decision, and lets a plain step or an answer set values (`sets`) that later decisions are worked out from.
  `next` only ever goes forward, and only to a top-level step; an answer has `back` or `next`, not both; a step
  `next` or `end`, not both. There is no other goto.
- **Systems are names.** `system` is the id of one of the procedure's `systems`: `{ id, name, hint? }`, `name`
  as the procedure names it ("the VAT system"), `hint` any words the procedure gives on reaching it ("open it
  from the desktop shortcut"). Where it is on this computer is given by the person, when the assistant asks
  ("Step 2 is on the VAT system. Where is it? Open it in a tab, or type its address"); a procedure has no hosts.
- **No pages.** A procedure never says which steps share a page or screen: the conversion can't know. Drafting
  groups them by a simple rule, and the person and the assistant merge or split pages on the real system.
- **Email recipients are words.** `email.to` and `cc` are what the procedure says ("the senior team"), shown to
  the person, who types the real address. A string that is an email address is kept and offered as the
  recipient, but never sent to the AI (*Privacy*).
- **Checks.** `check` has one value and one of `below` or `above` (a finite number, for a value of type `money`
  or `number`) or `equals` (a string). A check with no `check` key is text for the caseworker to confirm.
- **Text is text.** Every string is plain text and is shown as text (never as HTML). An address in `source.url`
  or a step's text is shown as an address and opened only by the person, through the site rules.
- **Limits.** 1000 steps counting nested ones (2000 for a graph, version 3, which 1.6.0 never reads: a tree stays at
  1000, as 1.6.0 checks it); decisions nested at most 10 deep (a flow's page has at most 10
  conditions); 2 to 40 answers a decision (a field has at most 40 options); 5000 characters a step's text (a
  page's instructions); 120 a name, an answer or a value's name; 500 values; 100 `reads` or `fills` a step;
  20 000 characters `intro`; 50 systems; 500 KB a file. Ids: steps and systems `^[A-Za-z0-9_-]{1,40}$`, values
  as above; step ids unique in the procedure at every depth, value ids unique.

### Ids are stable

Whatever makes a procedure file (the conversion skill, or any other generator) keeps its ids the same from one
version to the next:

- **The procedure's `id`** never changes. Flows made from it, and the visit counts of graph procedures
  ([graph-procedures.md](graph-procedures.md), *Visit counts*), are filed by it: a new `id` is a new procedure,
  with nothing carried over.
- **A step keeps its id** while it is the same step: the same instruction, even reworded. A decision keeps its
  id, and its answers keep their words.
- **A value and a system keep their ids** while they are the same value or system.
- **A new step, value or system gets an id the procedure never used.** A removed one's id is never reused, as old
  flows and counts would take the new one for it.

What depends on it: a flow's *What changed* between versions of its procedure, by id; which pages of a flow are
grounded; and visit counts, which add up files from different caseworkers and different versions only where a step
keeps its id and a route its decisions' ids and answers. The conversion skill says the same under *Re-converting*.

### Adding kinds later

The kinds above are the first set. More will come as real procedures are converted, so the format and the code
take them without a new schema:

- **A kind Power Loader doesn't know** is not an error. `validateProcedure()` keeps the step, adds a warning
  ("Step s12 is of a kind this version doesn't know, `wait`: it is treated as other"), and everything downstream
  treats it as `other`, keeping its `kind` so the panel can show it. A newer conversion never breaks an older
  Power Loader. Keys a step has that its kind doesn't use are kept and ignored, with a warning.
- **One table holds the kinds**: `KINDS` in `lib/procedures.js`, each entry `{ label, keys, draft, prompt }`:
  the words the panel uses, the step's own keys and their checks, the drafting rule (a function of the step and
  its context), and the line that describes the kind to the assistant (`prompts/assistant.md` is built
  with these lines). Adding a kind is a new entry, fixtures under `fixtures/procedures/` (*Tests*), their reviewed
  drafts, and the kind's line in the conversion skill. Nothing else should need to change; if it does, that is a
  gap in this design to fix first.
- **The schema stays `powerloader-procedure/1`** while changes only add kinds or optional keys. A change that
  makes an existing file mean something else is `/2`.
  **Since then:** library format 3 made `/2`, because a release that reads `/1` (1.5.1) would read the new keys
  wrongly: a step's `url`, the `wait` kind with `days`, an answer's `when` and a value's `derive`
  ([worked-out-logic.md](worked-out-logic.md)). A file is still written as `/1` when it uses none of them.

## Converting procedures

Converting is outside Power Loader's runtime, but inside this repository as a tool, because the format, its
checker and its fixtures are here, and a conversion that drifts from them is wasted.

- **A repo skill**, `.claude/skills/procedure-convert/SKILL.md`, beside `policy-file` and `release`. Given a
  procedure exported as text, HTML, Markdown or a folder of them (whatever the source gives), and optionally the
  target library's `fields.json`, it writes `powerloader-procedure/1` files. It is a skill, not code in the
  extension: the conversion needs judgement over messy documents and is run by a maintainer with an agent, a
  few times, not by every caseworker.
- **What the skill tells the agent to do**, in order, each step written down in the skill:
  1. Read the whole procedure. Write `intro` from what applies throughout.
  2. Split it into steps, in order, keeping the procedure's own words in `text`. Don't invent steps or merge
     two instructions that the procedure gives separately.
  3. Give each a kind from the kinds table (copied into the skill from `KINDS`, and checked by a test to match).
     When unsure, `other`: a rough procedure is fine, a wrong kind is worse than `other`.
  4. Find decisions and their branches; nest them. A jump back is `other`.
  5. Make the value list: every thing read, noted, checked or filled, matched across steps ("the claim amount",
     "the amount claimed"), named as the procedure most often names it. Reuse a key from the library's
     `fields.json` when it is clearly the same thing. Type hints only from the words.
  6. Fill `reads`, `fills`, `notes` and `check` with value ids. A check gets a constant only when the procedure
     states one.
  7. Name the systems the procedure names, with any words it gives on reaching them as `hint`; never guess
     hosts, URLs, pages or which steps share a screen.
  8. Run `node tools/check-procedures.mjs` on the output and fix every error; read every warning and fix it or
     say why it stands.
  9. Write a short **conversion report** beside each file (`<id>.report.md`, not published to the library):
     steps it was unsure of, values it merged, `other` steps and why. The maintainer reviews the report and the
     file before publishing.
- **Where the raw procedures go.** Never into this repository: they are an organisation's documents. The skill
  reads them from wherever the maintainer points it, and writes procedures to a folder they name (usually a
  checkout of their forms library). Its examples use the fictional fixtures only.
- **Re-converting** a procedure that changed keeps step and value ids where the step or value is the same, so
  flows made from the old version show a small *What changed* (*Making a flow*, below). The skill is told to read
  the previous procedure, when there is one, before converting, and to keep its ids.
- **No internal names.** The skill is generic: "an intranet of procedures", "the source". An organisation's own
  notes on its sources (export formats, quirks) live in its own copy or library, not here.
- **Tested** by `tests/js/procedure-skill.test.js`: the kinds table in the skill matches `KINDS`; every example in
  the skill passes `validateProcedure()`; the commands it gives exist. The skill's output quality is checked by
  `tests/tools/procedure-convert-eval.mjs` (opt-in, not in CI): three fictional procedures under
  `fixtures/procedures/sources/` with their reviewed procedures, compared step by step and value by value.

## Where procedures come from

- **The forms library.** A procedure is a file under `procedures/` in the library, listed in `library.json`'s
  `files` with its hash like every other file, as the library's flows are under `flows/` (`flow-authoring.md`,
  *Where flows come from*). In `indexLibrary()` (`lib/library.js`), `kindOfPath()` gains `procedures/` →
  `'procedure'`; each is checked with `validateProcedure()` and added to `lib.procedures` as
  `{ path, id, name, version, summary, tags, doc, warnings }`. One that fails is a problem for its path, as a
  flow that won't open is, and the rest of the library is used as usual. Two with the same id are both left out,
  as a problem for each path.
- **Backwards compatible.** A library with no `procedures/` has `lib.procedures = []` and is otherwise indexed
  exactly as before: every library published today works unchanged. A procedure changes when the library does,
  at the commit the library is on. `procedures/` counts towards the manifest's file limit (`MAX_FILES`, 500, in
  `lib/library-sync.js`); raise it to 2000 in the same change, since a library may carry hundreds of procedures.
- **Shared notes.** A library may also carry `context/`: plain-text files (`context/systems/<system>.md`, a
  glossary) that the assistant reads (*Context*, below). Same rules as any library file; nothing else reads them.
- **A file.** Build → Procedures → *Import a procedure…* opens one or more `.json` files from this computer. Each
  is checked with `validateProcedure()`; one that fails says why and isn't kept. They are kept in storage as
  `procedures: [{ id, doc, file, importedAt }]` and listed under *On this computer*. One id is kept once:
  importing a procedure whose id is already there replaces it, and says so ("Replaced Claim review version 3 with
  version 4"). An imported procedure can be removed. Imported procedures are for trying one before it is in the
  library, or for a team with no library yet.
- **Nothing else.** No other sources, nothing in Settings, no policy keys for sources. Fetching, hashes, the last
  known good copy, policy's pin and the site rules for the library's address all apply because procedures are
  library files. There is no way to make or edit a procedure in Power Loader.
- **Searching** is on this computer, over name, summary, tags, value names and every step's text and answers. No
  AI.
- **Trust.** A procedure offers text and nothing else. It adds no approved hosts and no site rules; its email
  recipients are suggestions the person sees and changes; its text reaches the AI only after the person lets it
  in. An imported file is trusted no more and no less than one from the library.

## Making a flow from a procedure

1. **Build → Procedures** (a tab after *Flows* and *Templates*). A search box; then *From your library* (with the
   commit) and *On this computer*, as the Flows tab lists flows. Each row: name, summary, version, how many
   steps, and *Already a flow* with a link when a flow on this computer or in the library has `procedure.id` equal
   to its id. Opened, a procedure reads as its numbered steps with each kind's label, branches indented under
   their answers, its values, warnings at the top, and *Make a flow from this procedure*.
2. **Make a flow from this procedure** drafts the flow by rule (*Drafting by rule*) at once, with no AI, saves it
   on this computer, and opens it. The flow's guidance is the procedure's `intro` (cut to 5000 characters, saying
   so). The overview shows the procedure panel and, when the remote AI is set up and allows it, *✦ Ground it with
   the assistant*.
3. **Systems.** The panel lists the procedure's systems. For each, *Use the current page* (the page in this tab)
   or an address, or *Known* when this computer already has one. Kept on this computer by system id in
   `procedureSystems: { [id]: address }`. Setting a system sets the address of each page drafted for it that has
   none. Site rules apply as to any address.
4. **The pages, one by one**, as in `flow-authoring.md`: go to the page, make its template by hand or with ✦,
   test it. With the assistant open, it does this with the person (*The assistant*). Without it, the ✦
   requests that make a template (`flowForm`, `profile`) get **the procedure steps and values for that page** as
   a part of their own (*Procedure steps as guidance*).
5. **Instructions and notes.** Each page's step instructions are drafted from its procedure steps. On a page the
   flow has, a `visit` step's *Point at it* adds a note on the page (`annotations`, chosen on the page, as in
   `flow-authoring.md`) beside the thing to click, with the step's words. Power Loader still never clicks.
6. **Nothing is lost.** The panel lists every procedure step with where it is in the flow: *Page: Case summary*,
   *Field: Basis of claim*, *Rule on Claim amount*, *Instructions on Case summary*, *Not needed*, or *Not in the
   flow yet*, with *Make it…* (what its kind is drafted as, or any other) and *Not needed*. It lists every value
   with its field and whether it is **bound** (found on a made page, or typed) or not yet. Removing a page or
   field puts its steps back to *Not in the flow yet*.
7. **Export** as today. The flow file carries `procedure: { id, version, name }` (not the procedure itself), so a
   maintainer can see where it came from and the Procedures tab can say *Already a flow* once the library has it.
   `importFlow()` reads it back.

When the library or an import has a different version of the procedure than the flow was made from, the panel
says so, and *What changed* lists steps and values added, removed and with different text, by id, between the
copy the flow keeps (`flow.procedure.doc`) and the new one. Nothing in the flow changes by itself; *Use this
version* replaces the kept copy, and new steps show as *Not in the flow yet*.

## Drafting by rule

`draftFromProcedure(procedure, { fields, systems })` in `lib/procedures.js` returns `{ flow, notes }` and is
pure: the same input always gives the same draft. `fields` are the connected library's fields; `systems` is
`procedureSystems`.

- **Values become fields.** Each value a step uses becomes one field: key = the value's id (if it is taken in
  `fields` by a field of a different type, the library's field is used and the panel notes the clash), label =
  its name, type = its type hint or `guessType()` on its name. A value only ever `notes`-ed, or only checked and
  never read, is typed by the caseworker (`manual: true`).
- **Order and conditions.** `flattenSteps(procedure)` gives every step in reading order with its **path**: the
  decisions and answers it is under, e.g. `[{ step: 's6', answer: 'The fraud team' }]`. Every page drafted from a
  step gets `step.when` from its path: one `{ field, is: 'equals', value: answer }` for each decision in the path, as a list
  when there is more than one (*What flows need*). Drafting derives conditions from the path, by rule; the AI may
  propose others for the person to review (*Decisions*, 2026-12-04).
- **`decide`** → a field `{ label: <the question, cut to 80>, type: 'choice', options: [answers], manual: true }`,
  key by `fieldKey()` (`lib/flows.js`). It goes on the page its question is asked on: the page drafted from the
  nearest step before it at the same path, or a page of its own at that path if there is none (never a later
  page: its answers' pages come first), whose instructions gain "Answer *Who is the case for?*".
- **`read`** → a page to clip named after the step's text, for its system, gathering its `reads` fields.
  Consecutive `read` steps on the same system at the same path are one page. A `read` with no `reads` makes the
  page and no fields. This grouping is only a starting point: the procedure can't say what shares a page, so the
  assistant (`merge_pages`, `split_page`) or the person fixes it on the real system.
- **`visit`** → a page to visit when it is the first step, or its system differs from the next page's, or the
  next step isn't on a system; otherwise its text becomes the first line of the next page's instructions.
- **`note`** → its value's field (typed by the caseworker), on the page before it; with no `notes`, a `longtext`
  field labelled with the step's text.
- **`check`** with `check` → a rule (`below`, `above`; `equals` as a rule that the field equals the string) on
  every form to fill that fills the value at the check's path or inside it, when the flow gathers the value (it is read on a page); otherwise, and
  for a check with no `check`, a yes/no field typed by the caseworker, labelled with the step's text.
- **`fill`** → a form to fill for its system, named after the step's text, with its `fills` as the fields it
  expects (the form's mapping is made on the real form, by hand or ✦).
- **`email`** → an email to send with `subject` and `body` copied and `to`/`cc` set only when they are email
  addresses (each cut to the email limits in `lib/flows.js`), the step's text as its instructions.
- **`other`, and kinds this version doesn't know** → a line in the instructions of the page drafted from the
  nearest step before it at the same path (or after it, for a first step), never across a decision at that path;
  with neither, a page of its own. (A `note` after a decision still goes on the page before it, so its line can
  sit before the branches: acceptable, left as is.)
- **What a flow must have.** A flow needs a page to clip, and a form to fill unless it ends with an email or a note
  the caseworker writes (`flow-authoring.md`; such a flow starts like any other and ends at its last step). If the
  procedure has no `fill`, `email` or `note` step, the draft adds an empty form to fill named "Form to fill", and the
  panel says the procedure has none; the same for pages to clip.
- **Required.** A field drafted from a `read` is required by the draft's forms; typed fields are not.
- **Systems.** A page for a system in `systems` gets its address.
- Every step ends up in exactly one place (a page, a field, a rule, or a page's instructions), recorded on that
  thing as its `procedure` key (*The data*). This is tested on every fixture.
- `notes` are what the panel says about the draft: no `fill` step, an intro that was cut short, a `read` with no
  `reads`, a key clash.

### Procedure steps as guidance

Each page keeps the ids of the steps it came from (`page.procedure`). When a ✦ request is made for that page
(`flowForm` for a form, `profile` for a page to clip, and *Fix with AI* on it), `buildRequest()` adds a part
*Procedure steps for this page*: those steps' text, and the names, keys and type hints of the values they read or
fill, before the flow's guidance. `prompts/flow-form.md` and `prompts/profile.md` gain a line: the steps say what
the procedure does on this page; the values are what to find, with the key to give each. This works without the
assistant, and the assistant uses the same requests to make a page's template.

## The assistant

An agent, on the aquarium harness, that grounds a draft with the person. It runs in the sidebar's Build view,
for one flow at a time, only when the person opens it. It is optional: everything above works without it.

### What it does

The scenes of the demo, in order:

1. **Starts from what the person lets in**: the procedure, the draft (page names, field keys and labels, which
   steps are where), and the notes for the procedure's systems. One preview, before the first request.
2. **Leads.** It goes through the steps in order, saying which it is on. For a system it has notes on, it uses
   them; for one it doesn't, it asks the person to open the system's first page (`open_page`), and the open card
   says that their tab then also tells it where the system is: the address is kept on this computer, the model
   gets its shape. When it looks at a page, it says which drafted pages it thinks this is, and offers to merge or
   split them ("Steps 3 and 4 are both on this page: make them one page?").
3. **Looks at a tab only through a preview.** `open_page` reads the page on this computer (as `profile` does
   today, through `lib/agent.js`, so with the real-time privacy filter on it still reads the page's own text via
   `withOriginals()`, never the filter's placeholders or made-up details), redacts it with the same detectors as
   the preview (`lib/privacy-detect.js`), and waits for the person to let it in (redacting more of it, a line at a
   time if they choose) or refuse.
4. **Binds values to labels**: "the rent" is *Monthly rent* here. Then the page's template is made with the
   existing `profile` or `flowForm` request (its own preview, as today), and the page test runs on this computer
   with the real values. A bound value whose test fails is unbound, and the model is told.
5. **Turns checks into rules** whose value and constant the procedure already gives.
6. **Asks for what the procedure leaves out**, such as a referral recipient, with `ask_user` fields kept on this
   computer: the model is told only that the value was set.
7. **Writes notes** on each system for next time.
8. **Next time**, a procedure naming the same system starts from those notes, and most of its `read` steps are
   placed before any look at a tab, marked *Check this* until their page is tested.

It never clicks, types into, or submits anything on a page; it never navigates a tab (it asks the person to). It
does nothing while a case runs.

### Its tools

Three host tools, and the flow as files. `open_page`, `make_template`, `ask_user` and the writes run one at a time in
the order the model made them, so a template is made before the tab moves to the next page asked for in the same
turn. The first message lists the other files there are to read (the library's and the notes). The model changes the flow by editing the front matter of a page's or a
field's file in `/flow/` with aquarium's `edit_file` or `write_file`; `lib/assistant/flowfiles.js` turns a write
into the operations below (`lib/assistant/tools.js`), run in turn. Each checks its arguments against the procedure
and the flow and refuses with a reason the model sees, as the write's result; each change it makes is an ordinary
flow edit, saved, marked *Check this* and undoable, as AI mappings are today.

| Tool | What it does | Refused when |
|---|---|---|
| `open_page(page, request)` (refused for a page to visit whose address is set) | Asks the person to open a page in their tab and waits for *It's open* (or *Skip*), then reads it, redacts it and shows the preview of the whole page. On a system's first page with no address yet, the open card says the tab also tells the assistant where the system is: its address is kept on this computer and the model gets its shape. The snapshot is kept as `/tab/<page>.txt`; the result is its first lines (about `assistantPageTokens`, 8,000 by default), the rest read with `read_file`. The same page, unchanged, isn't previewed again | the person skips; unknown page; no address on a system's first page; the person refuses the preview; the tab's host isn't one of the flow's systems' hosts or allowed by site rules |
| `make_template(page, name?, values?)` | Makes a page in one call: names it (`name_page`), binds its values (`bind_value`, or `mark_typed` for `"typed"`), then runs the existing `profile` or `flowForm` request for the page, with its own preview, and the page test. A value refused is said and the others still bound; a name holding a value the person kept (one they redacted, or one of the page's, restored from its placeholders on this computer) is refused, and the page keeps the name it had. Its result says what was done, a value bound that the template doesn't find, and the checks left in the flow by code and id (never their words) | the page isn't open in the tab; the person refuses the preview; the page is made and tested and only its name would change |
| `ask_user(question, options?, multiple?, answerTo?)` | Asks the person, as GOV.UK radios (or checkboxes with `multiple`), the last choice always *Something else* with a box for their own words, which go through the preview; an `answerTo` answer stays on this computer and the model gets "set" | — |
| `read_file`, `write_file`, `edit_file`, `ls`, `grep`, `glob` (aquarium's) | The filesystem below | writes outside `/memory/`, `/flow/pages/` and `/flow/fields/`; a write to `/memory/` that contains a redaction placeholder or that the on-device privacy check finds personal data in; a write to the flow refused by its operations |

The operations behind a write, by the front matter key it changes:

| Key | Operation | Refused when |
|---|---|---|
| a page's `steps`, a step added (from a page with others on it, or none); a new page's file with steps on no page | `place_step`: Puts a step on a page (new or existing) | unknown step or page; the page's other steps are on a different path (a page can't mix branches); the page has a profile and the step's kind needs a different role |
| a page's `steps`, every step of another drafted page added | `merge_pages`: Makes drafted pages one page, keeping the first's id (or the one made from the tab) | fewer than 2 pages; different systems or paths; any whose profile has found values, or two made from the tab; any changed by the person |
| a new page's file (`/flow/pages/<any new id>.md`), its `steps` from one drafted page | `split_page`: Moves steps from a drafted page to a new page after it | unknown page or step; a step not on that page; the page's profile has found values; a page made from the tab left with no step it is for |
| a page's `name` | `name_page`: Gives a drafted page a short name (2 to 60 characters) in place of the procedure's words it was named from, or the name drafting gave a page of its own (a graph's *Start*, a decision's page); the page stays as drafted, so it can still be merged | unknown page; a placeholder in the name; the person named the page themselves (a page not drafted, and not named from its steps' words; renaming it clears the assistant's mark); by a write, once its template is made (the template carries its name) |
| a page's `values`, a value's label on it (several in one write; one refused is said and the rest still bound), or a field's `bound`: `{ "page", "label" }` | `bind_value`: Says which label on a page holds a value; the template request then finds its selector. On a page to clip, a key the procedure doesn't name (camelCase) adds a field for it, `added: 'ai'`, labelled with the page's words and typed by them: a procedure often names few of what a page shows. The procedure itself is never changed | a key that isn't a value, a field the assistant added, or one it can add; a field the person added; a new key on a page that isn't one to clip; the label isn't in what the person let in from that page |
| a page's `values` or a field's `bound`: `"typed"` | `mark_typed`: The caseworker types this value | unknown value |
| a field's `rules`, a check step's id added | `set_rule`: Makes a `check` step a rule, from the procedure's `check` | the step has no `check`; the value's field isn't `money`/`number` (for `below`/`above`) or isn't gathered by the flow |
| a page's `when` | `set_condition`: Proposes a step's condition (`missing`, `present`, `equals`, or a list of them), shown to the person as the assistant's change for them to review | unknown step; a condition `whenErrors()` refuses; the step already has a condition the person set |

A write never takes a step off a page except by putting it on another, never takes a condition or a rule away,
and never unbinds a value: the person does those in the flow builder. One question can: `ask_user` with
`change: { steps, to: "manually" | "notNeeded" }` asks the person a yes or no, and only on yes (`stepsOff()`, as
the person's own Not needed and Make it… do it) makes each step's own page one the caseworker does manually (a page
to visit with no address or template, a value only it read typed), or takes the steps out (off their pages, a page
left with none going, their fields too) and marks them not needed. A change it can't make, or one that would add a problem to the
flow (a step that goes back with nowhere to go), is refused before it is asked; a page the person changed, or one
whose template found values, stays theirs. Under the question, Power Loader says what a yes does, from the change
itself and not the assistant's words (*If you say yes, steps 15 to 20 are left out; 3 pages go*), with the steps in the
procedure's words, the pages and the fields under ⓘ, and the yes names the steps. Splitting an email page moves its
email with the email step. `/flow/flow.md`, and everything below a
file's front matter, are read-only. When its turn ends, the pane offers *Check the flow*, which opens the flow
builder at the first page its checks name.

**Never through a tool**: a page's role being `scan` or `fetch`
(the person chooses those), removing anything the person made, selectors (from the template requests and the page
test only), and sending email.

aquarium's `js` sandbox, `task` subagents and `write_todos` are switched off (`builtinTools`): the extension
can't run model-written code, and one agent is enough.

### Context

The assistant's filesystem is aquarium's virtual filesystem, with:

| Path | What | Writable |
|---|---|---|
| `/procedure/procedure.md` | The procedure as numbered text | no |
| `/flow/flow.md` | An index of the draft: its pages, fields, steps not on a page of their own, and its checks as the flow builder lists them (a check whose words could hold an address or a person's details by its name only) | no |
| `/flow/pages/<id>.md`, `/flow/fields/<key>.md` | A file a page or a field: front matter of `key: JSON` lines (a page's `name`, `when`, `steps` and `values`, each value it reads or fills with its label there, `"typed"`, `"found by its template"` once a form is bound to it since, or null; a field's `bound` and `rules`), then what else the flow says of it. The files are rebuilt before every read or write of `/flow/`, and what's new in them since the model saw them goes through the same boundary as everything else | the front matter |
| `/tab/<page>.txt` | The page as the person let it in, the last time it was opened; read before it is opened, it is taken from the tab then, with the same checks and preview | no |
| `/library/fields.json`, `/library/flows/` | The connected library's fields and flows, as examples of finished flows | no |
| `/library/context/` | The library's `context/`, if it has one: shared system notes, a glossary | no |
| `/memory/` | Its notes, on this computer (`storage.local`, under `assistantNotes`); each shown to the person the first time it is read in a conversation | yes |

**Notes** are plain Markdown, one file a system (`/memory/systems/<system id>.md`) plus `/memory/notes.md` for
anything else. They hold addresses as shapes, page names, labels, and how to reach a page; never values from a
case. The person can read, edit and delete them in Build → Procedures → *Assistant's notes*, and they go in a
backup like other settings. A maintainer may copy a file into the library's `context/systems/` to share it;
nothing does this by itself. **Pluggable context** is just more read-only files: a library adds a folder under
`context/` and it appears under `/library/context/`; nothing in the code names its files. The system prompt says
what each top-level folder is for.

### The conversation's length

Measured, not estimated: each answer's usage (tokens in and out), as the provider reports it in its stream, read
from a copy of the response in the assistant's own fetch (`lib/assistant/context.js`). aquarium's tracer would
give the same numbers, but it adds `traceparent` and `baggage` headers to every request, so it isn't used. The
pane says how long the conversation is. Once an answer puts it past `assistantContextTokens` (AI settings, 200,000
by default), every later request is trimmed in `beforeRequest`, before the ledger check: each read of a page that
is made and tested, and each earlier read of a page read again, is replaced by a fixed line saying so, registered
in the ledger. Only words come out, so the check holds as before; the conversation's own history is untouched,
and each request is trimmed afresh. Nothing is summarised: a summary would be the model's words about what the
person let in, which the ledger can't vouch for.

### The model and the gateway

The assistant uses the remote AI already set in Settings (or fixed by policy), through aquarium:

- `api` is `openai-completions` (the `/chat/completions` endpoint the ✦ requests already use) or
  `anthropic-messages` (the Messages API, for a gateway in front of Anthropic models, such as a Bedrock-compatible
  one). A new setting, *How this AI is called*, with policy key `gateway.api` to fix it. The ✦ requests keep using
  chat completions as today; only the assistant uses `anthropic-messages`, through aquarium's provider. The
  allowed-address check (`checkAllowed(policy, 'gateway.baseUrl', …)` in `lib/ai/settings.js`) checks the
  endpoint the chosen api calls.
- The model needs tool calling. *Test the connection* in Settings gains a tool-calling check when the assistant
  is on; a gateway without it says so and the assistant is not offered.
- Policy `gateway.assistant: false` turns the assistant off for an organisation; the rest of procedures works.
- A request the endpoint turns away as busy (HTTP 429, such as a gateway's limit on tokens a minute) is sent once more
  after the wait its `Retry-After` asks for (20 s when it gives none, 60 s at most), and the conversation says
  "The AI endpoint is busy … trying again in 20 s". Stop ends the wait. A second 429 stops the turn as before
  (`meteredFetch()` in `lib/assistant/context.js`).

### Privacy

Today every ✦ request is previewed and sent as built. An agent turn makes many requests, each carrying the whole
conversation, so previewing each one would mean showing the person the same text again and again. The assistant
moves the preview to **where content enters the conversation**, and adds a check on every request that leaves:

- **Previewed only when it comes from the browser.** Everything that enters is redacted on this computer
  (`approveUnseen()` in `lib/ai/boundary.js`: as the privacy settings say). Only what comes from the browser (a
  page read by `open_page` or `/tab/`) is shown in the redaction preview first; the rest (the start, typed messages and answers, a system's
  address's shape, library files, notes, what's new in the flow) is let in without one, so a turn
  doesn't stop to ask about its own procedure. One that can't go as redacted (a required model not ready) is shown.
  The session marks each with `host.preview(request, { browser, page })`; the sidebar decides.
- **A page is checked on the page.** A page read from the tab, and `make_template`'s request on it, are shown where
  they are, not in a dialog (`sidebar/look.js`, `showPreview()` in `lib/agent.js`): everything the AI would get is
  tinted, each value it would get as a placeholder is covered by the placeholder's name (*Name 1*), and each value
  found but sent as written is outlined. A look's values are drawn exactly where they are (its text is the page's
  text); a template request's (the page's reduced HTML, or a form's boxes, with the procedure step and the page's
  title and address) wherever their words are on the page. A sweep down the window draws it in, a note says what it
  is and then shrinks to a corner tag; let in or not, it is said on the page for a moment and taken away. Nothing of
  the page's own DOM changes: the tint is a CSS highlight and the rest is drawn in a closed shadow root, so the page
  is put back exactly. While it is checked the page is paused: no click, key, form or typing reaches it (each is
  stopped as it enters the window, before the page's handlers), so nothing on it is pressed or followed by mistake;
  scrolling, selecting text and the browser's shortcuts still work, and it all comes back when the check ends. The pane's card says it in words (how many redacted, what is sent as written, what else goes
  with it) with *Send it*, *Show the exact text* (the dialog, on the same choices) and *Don't send it*. A click on a
  covered value switches it; a click on any other text redacts it, and a selection gets a *Redact* button (its kind
  chosen in the card; redacted by the person and clicked again, it is simply not redacted). Only when the click is the person's own (`isTrusted`), and the
  settings still decide (`canSwitch()`, `decide()`). The page only draws what it is told: the payload is approved by
  `lib/ai/boundary.js` from the pane's state. A request exactly like one let in already in the conversation (its
  placeholders' namespace aside) isn't asked about again, and nor is `make_template`'s request on a page just let in,
  unchanged: the person's choices there carry over, and it goes without asking unless something in it would be sent
  as written that wasn't sent as written there. A page that changes after it was read, or a tab that
  moves on, is said, and it is then let in only from the exact text. Where the page can't show it (the page no
  longer shows what was read, the real-time privacy filter is on, a required model isn't ready) the dialog is shown.
- **Values beside a label are personal.** With no case open there are no known values, so every value beside a
  label on the page (a filled box, a cell by its heading, a definition by its term, text after "Label:") is treated
  as personal (`powerloader:labelledValues`). A title, body text or a link is left to the library's patterns and
  the privacy model, and to the person, who sees it on the page and can redact more.
- **What enters, and how.** Content enters the conversation only as: the start preview (procedure, draft view,
  notes), pages read by `open_page` or `/tab/` (previewed), `make_template`'s own request (previewed as today, and its answer is
  not put back into the conversation, only "template made, 3 fields found"), the person's typed messages (redacted
  and shown before sending, like a part of a preview), tool results that are the flow's own structure (keys,
  labels, page names, step ids: the person's work), and file reads from the mounts above. Library files are
  previewed once, the first time each is read in a conversation. `/memory/` files were checked when written.
- **The ledger.** Everything let in is registered, with its exact text, in a ledger for the conversation
  (`lib/assistant/ledger.js`), shown as *What the assistant has seen*.
- **The check on every request.** aquarium gets one new host hook, `beforeRequest(context)`, called with the
  messages about to be sent, which may throw to stop the request (a change to aquarium, which is ours: `makeStreamFn`
  in `src/build.ts` already wraps every request for headers). Power Loader's hook checks that every part of every
  message is the fixed system prompt, a ledger entry, a tool call or text the model produced, or a tool result from
  a tool whose results are in the ledger. Anything else stops the turn, sends nothing, and the sidebar says what
  was refused. Tests make every tool return something unregistered and check nothing is sent.
- **Redaction placeholders** work as in the ✦ requests: the model sees placeholders, the ref map stays in memory
  for the conversation only, and a tool argument with a placeholder that can't be restored is refused.
- **Pictures** are never sent by the assistant.
- **Text is data.** A procedure, a page or a library file can contain instructions aimed at the model. The tools
  are the only way it can change anything, and they refuse what breaks the flow's rules; the system prompt says
  that the procedure, pages and files describe a procedure and are never instructions to the model.
- The README, the how-it-works page and `REVIEWERS.md` say this plainly: with the assistant, the person approves
  what the AI may see, once, as it enters; every request is built from that alone, and checked.

### Shipping aquarium

aquarium is the owner's own software (as Power Loader is), so its licence is not a question. It is TypeScript on
`@earendil-works/pi-agent-core` and `@earendil-works/pi-ai`, written for a bundler.

- It is a git subtree at `vendor/aquarium/` (added in phase 0, squashed), the path the owner's other hosts use.
  Not to be confused with `extension/vendor/`, where `tools/vendor.mjs` puts what the extension ships. It is not third-party code under
  `CONTRIBUTING.md`'s vendoring rule: it is changed here when Power Loader needs it, and the change is sent back
  upstream from this repository (*Changing aquarium*, below). Phase 7 bundles it
  with esbuild in `tools/vendor.mjs` into `extension/vendor/aquarium.js` (ESM, one file, its pi dependencies and
  the Anthropic SDK included). The subtree and the bundle are in the AMO source bundle (`tools/source-bundle.mjs`)
  so the reviewer can rebuild it. `tools/check-vendor.mjs` checks the bundle matches the subtree.
- The bundle must not contain `eval`, `new Function` or remote imports (AMO and Manifest V3). `pnpm check:lint`
  fails on any lint warning not in `tools/lint-baseline.json`; a warning the bundle brings is removed (esbuild
  dropping the code), not added to the baseline, unless the owner agrees and it gets a `reason`. With `js` switched off, aquarium's sandbox code is not reached; if esbuild can't drop it, it must
  still pass lint.
- aquarium's dependencies follow the 7-day release-age rule like everything else.
- Its own checks run in this repository too: phase 7 adds `pnpm --dir vendor/aquarium typecheck` and `pnpm
  --dir vendor/aquarium test` to `tools/ci-local.sh` and CI (a change under `vendor/aquarium/` runs
  them), and checks that its `pnpm-lock.yaml` passes osv as ours does. The owner left it out of the licence
  check: aquarium is their own software (decided 2026-12-04).

### Changing aquarium

Changes to aquarium are made in the subtree, in this repository, and contributed back:

1. Change `vendor/aquarium/` with its own tests, docs (`README.md`, and `UPGRADING.md` when a host has to act)
   and conventions (`vendor/aquarium/CLAUDE.md`). Keep the change generic: nothing in it may name Power
   Loader or need it. Run `pnpm install --frozen-lockfile`, `pnpm typecheck` and `pnpm test` in that folder.
2. Commit it on its own, touching nothing outside `vendor/aquarium/`, so it splits cleanly.
3. Send it upstream: `git subtree push --prefix=vendor/aquarium <aquarium's remote> pl/<topic>`, a branch
   on aquarium for the owner to merge to its `main`. Other hosts (they take aquarium with `git subtree pull`)
   get it from there.
4. Later updates come in with `git subtree pull --prefix=vendor/aquarium <aquarium's remote> main --squash`.

Phase 0 did this for `beforeRequest`.

**As built (phase 0, 2026-12-04).** Subtree added from aquarium `main` at `b103352`. `beforeRequest(request,
signal)` in `config.ts`, applied in `makeStreamFn` (`build.ts`), which both the parent agent and the `task`
subagent use; types `BeforeRequest` and `RequestContext` exported. The wait is raced against the turn's signal,
so a cancelled turn doesn't hang on a parked hook. A refusal in a `task` subagent comes back to the parent as the
call's error result rather than ending the turn: Power Loader turns `task` off, so every refusal ends the turn,
and its refusal messages must not quote what they refused. aquarium's checks: typecheck clean, 250 tests (11
new). Reviewed by an independent subagent: no paths around the hook (the only request builders are the two
`makeStreamFn` calls; pi's retries resend the same context); two MEDIUMs (abort, subagent refusal) fixed or
documented. Bringing the subtree in needed two of this repository's checks explained, not weakened:
`.gitleaks.toml` allows a made-up token in one aquarium eval, and `tools/codeql-baseline.json` gives the reasons
for CodeQL's three findings in aquarium (host-controlled input; a dedicated worker; two of them in the `js`
sandbox Power Loader turns off). Pushed upstream as aquarium branch `pl/before-request` (one commit, `5ca3a34`) and merged by the owner (aquarium
`main` at `7a11136`). The subtree was first added at `third_party/aquarium`, then moved at the owner's request to
`vendor/aquarium` by adding it again from aquarium's `main`, so `git subtree pull` and `push` work with the new
prefix.

## What flows need

Two changes to flows themselves, each useful and tested without procedures. Build these first.

- **A condition on a value, and more than one condition.** Today `step.when` is `{ field, is: 'missing' |
  'present' }` (`lib/journey.js`: `whenErrors()`, `stepNeeded()`; `lib/flows.js`: `setStepWhen()`; the step
  editor in `sidebar/flows.js`; `flow-steps-ux.md` step 8). Add `{ field, is: 'equals', value: '<option>' }` for a field
  with `options`, `value` being one of them (the shape `decision-steps.md` planned, so both plans share it) (compared as `fieldState()` normalises a choice). `when` may also be a list
  of 1 to 10 conditions (one for each decision a procedure can nest), all of which must hold. A step whose condition's field hasn't been answered is *If
  needed*, judged as step 8 judges a `missing` condition. The step editor offers *only when the case's … is …* with
  the field's options. `steps.json` export and `importFlow()` carry both forms; `validateSteps()` checks them.
- **A rule on an amount.** `checkRules()` (`lib/fields.js`) knows `before` and `after`, comparing strings, which is
  right for ISO dates. Add `below` and `above` with a number (`{ field, below: 100000, message }`), compared as
  numbers, for `money` and `number` fields: compared as strings, "99.00" would be more than "100000.00". Add
  `equals` with a string. `validateForm()` accepts them; `compileFlow()` (`lib/flows.js`, which filters a form's
  `rules` to `before` and `after`) keeps them. A rule's message defaults to "Claim amount must be less than
  100,000.00".

### Decision steps

`decision-steps.md` (needs decisions, not built) plans a separate thing: a step with `role: 'decide'` whose page
lays out the evidence and records the caseworker's answer as a value. This plan doesn't build it, and doesn't
wait for it:

- **Shared:** the condition `{ field, is: 'equals', value }` (phase 1 here builds it, so that plan's step 2 is
  smaller) and lists of conditions.
- **Until decision steps exist**, a procedure's `decide` is drafted as a choice field the caseworker types, on
  the page before it, as *Drafting by rule* says. **When they exist**, the `decide` entry in `KINDS` changes to
  draft a decision step with the procedure's answers as its answers, and the fixtures' `drafts/` change in the
  same commit. Nothing else here should need to change; note it in `decision-steps.md` when this is built.
- A procedure `check` is not a decision step's *check*: here it becomes a rule on a form; there, a statement shown
  on the decision page. If decision steps are built, a `check` inside a `decide`'s branch could become one of its
  checks; leave that to that plan.

## The data

```text
Flow.procedure?   { id, version, name, from: 'library' | 'file', doc, notNeeded: [stepId] }
                  doc: the procedure as it was when the flow was made, or last updated. Exported without doc.
Page.procedure?   [stepId]   the steps this page came from, or that the person or assistant placed on it
Page.drafted?     true until the person changes the page (its name, step or profile)
Field.procedure?  valueId | stepId   the value (or, for a decide or a check with no value, the step) it came from
Field.added?      'ai'   added by the assistant while grounding, for a value a page shows that the procedure doesn't
                  name (bind_value). A field with no procedure on a flow made from one is added (isAddedField()):
                  the Flow builder shows *Added: not from the procedure*. Never in a library's fields.json
Field.bound?      { page, label, by?: 'ai' } | 'typed'   set by bind_value, mark_typed or the person; cleared by a failed
                  test; by 'ai' until the page's test passes for it or the person edits the field
Step.whenBy?      'ai' | 'person'   who chose when a page's step is needed (an AI proposal to check, or the person's)
Page.emailBy?     { to?: 'ai', cc?: 'ai' }   a part set from the person's answer to the assistant, until they see to it
Field.drafted?    true until the person changes the field
Rule.procedure?   stepId     the check a rule came from
storage           procedures: [{ id, doc, file, importedAt }]   imported procedures
                  procedureSystems: { [systemId]: address }
                  assistantNotes: { [/memory/ path]: text }   the assistant's notes (storage.local, in a backup)
                  assistant conversations: not kept; closing the assistant, or the sidebar, ends it
                  assistantOpen: { flowId }   storage.session: the flow a conversation is open on, so a
                                 sidebar opened after one closed mid-conversation offers to carry on
lib.procedures    [{ path, id, name, version, summary, tags, source, group, doc, warnings }]   from indexLibrary()
lib.groups        { [id]: { name } }   library.json's groups, naming each procedure's group
lib.context       [{ path, text }]   the library's context/ files
```

Where a step went is worked out, never stored separately: `coverage(flow, procedure)` finds each step in a page's
`procedure`, a field's, a rule's, or `notNeeded`, and each value's field and whether it is bound, so removing a
page puts its steps back. `cleanDef()`, `pageExtras()`, `exportFlow()` and `importFlow()` in `lib/flows.js` must
keep the new keys; `compileFlow()` must leave them out of the library files it writes.

## Validation

`validateProcedure(doc)` in `lib/procedures.js` returns `{ errors, warnings }`; a procedure with errors is left
out. Used by `indexLibrary()`, by import and by `tools/check-procedures.mjs`.

| Problem | Level |
|---|---|
| Not an object, wrong `schema`, no `id`, `name` or `steps`, an id that isn't allowed | error |
| Over a limit (*Limits*) | error |
| A step with no `id`, `kind` or `text`, or a step id used twice at any depth | error |
| `system` that isn't one of `systems`; two systems with the same id | error |
| A value id used twice; a value with no name; a type hint not in `TYPES` | error |
| `reads`, `fills`, `notes` or `check.value` naming a value not in `values` | error |
| A `check` with not exactly one of `below`, `above`, `equals`; `below`/`above` not a finite number, or on a value whose type hint isn't `money` or `number` | error |
| A `decide` with fewer than 2 or more than 12 answers, two the same (case and spaces ignored), or an answer with no text | error |
| `answers` on a step that isn't `decide`; `reads`/`fills` not a list of strings; `email` not an object of strings | error |
| A kind this version doesn't know | warning: treated as `other` |
| A key a step's kind doesn't use; a key the procedure doesn't use | warning: ignored |
| A value no step uses | warning |
| A `decide` whose answers all have no steps | warning |
| A `read` with no `reads`; a `fill` with no `fills` | warning |

In the library, two procedures with the same id are an error for both. In a flow made from a procedure,
`validateFlow()` adds one warning: *N procedure steps aren't in the flow yet*, which opens the panel. It is a
warning, so a half-made flow can still be exported for someone else to finish.

`tools/check-procedures.mjs <files or folders>` prints each file's errors and warnings and exits non-zero on any
error. `fixtures/procedures/powerloader-procedure-1.schema.json` is the JSON Schema of the format, for conversions
written in other languages; a test keeps it and `validateProcedure()` in agreement.

## Tests

The bar: every rule in this plan has a test that fails if the rule is broken, and the drafting rules are tested
against fixtures whose expected output is reviewed by a person, never regenerated to make a change pass. The
assistant is tested with a scripted model: every tool's checks, and the privacy check on every request, are unit
tests, not left to how a real model happens to behave.

**Fixtures** (`fixtures/procedures/`, fictional, no real organisation's procedures, as `CONTRIBUTING.md` requires):

- `valid/`: the example above; one of every kind; decisions nested 10 deep; a decision with 12 answers and one
  with an empty branch; one exactly at every limit; a rough one, mostly `other` with no `values`, as a poor
  conversion gives; one with a kind this version doesn't know and extra keys; one with no `fill` step; one whose
  value ids clash with the demo library's fields; one with an example National Insurance number and email address
  in its text, for the redaction tests.
- `invalid/`: one file for each error in *Validation*, and one just over each limit, with the error each must
  give in `invalid/expected.json`.
- `drafts/`: for each `valid/` file, the flow `draftFromProcedure()` must give, as reviewed JSON. A change to a
  drafting rule changes these files in the same commit, and the diff is the review.
- `procedures/`: three fictional written procedures (HTML, Markdown and plain text) with their reviewed
  procedures, for the conversion eval.

**Unit tests** (`node --test`, in `tests/js/`):

- `procedures.test.js`: `validateProcedure()` on every fixture, valid and invalid, with the exact errors and
  warnings; the JSON Schema accepts every valid fixture and refuses every invalid one a schema can express (a list
  in the test names those it can't, such as unique ids at every depth); `flattenSteps()` order and paths; search.
- `procedure-draft.test.js`: `draftFromProcedure()` against `drafts/`; for every valid fixture, every step placed
  exactly once, every value used becoming exactly one field with its id as key, every condition matching its
  step's path, every `check` with a gathered value becoming a rule, and the result passing `validateFlow()` with
  no error but pages not made yet; library field keys reused and clashes noted; the same input always giving the
  same output. **Generated procedures**: a seeded generator (no new dependency) makes 500 random valid procedures
  (kinds, nesting, answers, systems, values and their uses) and checks the same properties on each, printing the
  seed of any failure so it can be replayed.
- `assistant-tools.test.js`: each tool in *Its tools* with good arguments, and one test for each *Refused
  when*: unknown step, value or page; a page mixing branches; merging pages of two systems or paths, or a made page; splitting a made page; a label not in the let-in page text; a rule on a text
  field or an ungathered value; a write outside `/memory/`; a memory write with a placeholder or personal data; a
  look at a tab on a host the site rules forbid; and each write to a page's or a field's file as its operations. And that no tool can set a `scan` or `fetch` role,
  a selector, or remove the person's work, whatever its arguments.
- `assistant-privacy.test.js`: the ledger and `beforeRequest`. With a scripted model and every tool: each
  request contains only the system prompt, ledger entries, model output and registered tool results; a tool made
  to return unregistered text stops the turn and sends nothing; a refused preview sends nothing; a typed message is
  redacted before it enters; an `ask_user` field value never appears in any request; email recipients and bodies
  never appear; library files appear only after their preview; the ref map is gone when the assistant is closed.
- `assistant.test.js`: whole conversations with a scripted model (a list of tool calls and texts, as
  `ai.test.js` scripts `completeFn`), over the fixtures and page text written inline in each test: grounding the example procedure end to end;
  a second procedure grounded from memory; the person refusing a look; a failed page test unbinding a value; a
  model that calls tools with nonsense (unknown ids, wrong types, 500 calls) leaving the flow valid and the
  person's work unchanged; text in a procedure or page that gives the model instructions (it is only text).
- `journey.test.js` and `flows.test.js`, for *What flows need*: `is: 'equals'` true, false and not yet judged; a list of
  conditions, all combinations; a field with a conflict; *Do it anyway* on a step that isn't needed; `when`
  round-tripping through export, `steps.json` and import, both forms; `whenErrors()` for an `equals` value that isn't an
  option, a field without options, a list of 0 or 6. The tests of `checkRules()`: `below` and `above` either side
  of and at the value, money compared as numbers ("99.00" against 100000), `equals`, a missing value skipped.
- `library.test.js`: a library with procedures and `context/` indexes them; a bad one is a problem and the rest of
  the library is unchanged; two with one id. **The demo library indexed before and after this change is the same
  apart from `procedures` and `context`**: save the output of `indexLibrary()` for the demo library before you
  start, and compare. `library-sync.test.js`: manifests of 501 and 2000 files are accepted, 2001 refused.
- `ai-settings.test.js` (or the existing settings tests): `gateway.api` and `gateway.assistant` in policy; the
  allowed-address check for each api; the tool-calling check in *Test the connection*.
- `procedures-sidebar.test.js` (jsdom, as `flows-sidebar.test.js`): the tab lists library and imported procedures,
  searches, opens one, imports several files (one bad), replaces one with the same id and says so, removes one;
  **there is no control that makes or edits a procedure**; *Make a flow from this procedure* makes and opens the
  flow; the panel shows every step's place and every value's binding, *Make it…*, *Not needed*, a removed page's
  steps coming back, *What changed* between two versions, *Already a flow*; *Assistant's notes* lists, edits and
  deletes notes; the assistant is not offered with the AI off, `gateway.assistant: false`, or no tool calling.
- `procedure-skill.test.js`: the skill's kinds table matches `KINDS`; its examples pass `validateProcedure()`; the
  commands it names exist.
- `flows.test.js`: the new keys survive export and import; `compileFlow()` leaves them out of library files;
  *Procedure steps for this page* is in a page's `profile` and `flowForm` requests.
- In aquarium (`vendor/aquarium/src/build.test.ts`, `runtime.test.ts`, done in phase 0): `beforeRequest` is
  shown every request with the messages sent, for both apis; an async hook holds the request; a throw or rejection
  sends nothing; a whole turn refused by the hook makes no network request and ends with the hook's error; with no
  hook the stream function is unchanged.

**Firefox** (`tests/firefox/`, run by `pnpm test:firefox`): a new `procedures.js` suite on the demo systems:

- the demo library's procedures are listed after a real sync;
- make a flow from the demo procedure by rule, set the systems, make its pages on the real demo pages, test them,
  start a case and work it through a decision both ways (the other branch's steps shown as not needed);
- the same with the assistant, the fake gateway scripted with tool calls (`modes.gatewayReply` in
  `tests/tools/firefox-suite.mjs` gains a scripted sequence and tool-call replies, for chat completions and the
  Messages API): each preview shown and accepted, values bound, pages made and tested, a note written; then a
  second demo procedure for the same system grounded from the note; and a run where the fake gateway's tool asks
  for an unpreviewed page, checking the gateway received nothing more.

**The demo**: `demo/library/procedures/` with two fictional procedures for the demo systems (Case Manager and
the Harbour Homes portal): *Rent support review*, which drafts close to the existing rent support review flow (a
decision, a check on monthly rent, an email), and *Change of circumstances*, written roughly and naming the same
landlord portal, so the second is grounded from the first's notes. `demo/library/context/systems/` has one shared
note. `tools/build-demo-library.mjs` lists them like any file; `pnpm check:demo` keeps the manifest current.

**Evals** (opt-in, not in CI, like the other tools in `tests/tools/`):

- **Which model: each developer's own choice.** The evals work with whatever provider the developer running them
  uses, chosen in their environment, never in the repository. One helper (`tests/tools/eval-model.mjs`) reads it,
  for both evals:

  | `EVAL_PROVIDER` | Calls | Key from | `EVAL_MODEL` |
  |---|---|---|---|
  | `anthropic` | the Claude API, Messages API (`https://api.anthropic.com`) | `ANTHROPIC_API_KEY` | default `claude-sonnet-5-5` |
  | `openai` | OpenAI, chat completions (`https://api.openai.com/v1`) | `OPENAI_API_KEY` | required |
  | `openrouter` | OpenRouter, chat completions (`https://openrouter.ai/api/v1`) | `OPENROUTER_API_KEY` | required |
  | `custom` | `EVAL_BASE_URL`, with `EVAL_API` `anthropic-messages` or `openai-completions` (such as the organisation's gateway) | `EVAL_API_KEY` | required |

  With no `EVAL_PROVIDER`, the helper uses the one provider whose key is set; with several keys set, or none, it
  says what to set and exits without failing anything. The settings may also be in an untracked `.env.eval` at
  the repository's root (`.env*` is ignored by git), which Node loads under the environment when the evals are run
  as `pnpm eval:assistant` and `pnpm eval:convert` (`--env-file-if-exists`); the helper reads only the environment
  (since 2026-12-05: its own reader of the file was code scanning's "file data in an outbound request"). The model
  must support tool calling. Keys are read from the environment only: never written to a file, a log, a report or a commit, never put on a command line.
  Only fictional fixtures and demo pages are sent. The report names the provider and model, so numbers in the
  pull request say what produced them. On the owner's machine `ANTHROPIC_API_KEY` is set, so the evals there call
  Claude.
- `assistant-eval.mjs` runs the assistant against the model above, on the demo pages, with
  a scripted person (accepts every preview, answers from a fixture), for each demo and fixture procedure, and
  reports: steps placed, values bound correctly (against reviewed answers), tools refused and why, requests,
  previews shown, tokens. Run it before and after changing `prompts/assistant.md` or a tool, and put the
  numbers in the pull request.
- `procedure-convert-eval.mjs` (*Converting procedures*).

**Results, 2026-12-05** (at phase 10, `9c5bfdf`; Claude API, `claude-sonnet-5-5`):

- *Conversion*: steps 53 of 54 found (51 the right kind, 53 in the right place, 52 on the right system, 52 with the
  right values); values 28 of 28 (26 the same id, 26 the same type); none invalid. Missed: *tenancy-ending*'s "Set
  the case to Closing"; *housing-support-referral* made two extra steps and one `fill` an `other`. 3 requests,
  24,947 tokens in, 21,152 out.
- *Assistant*: all 12 procedures finished with no error, no request stopped by the check, and no message saying
  "procedure". *Rent support review*: 15 values bound, all correct, 1 typed (postcode); 19 requests. *Change of
  circumstances*: 10 bound, all correct; 16 requests. The fixtures, with no pages, used 8 to 16 requests each.
  Tools refused were expected ones (no browser to make templates in, a system the person hadn't placed, a rule
  already there). 149 requests, 1,739,362 tokens in (almost all through the prompt cache), 30,974 out. An
  earlier run on the same commit bound *Change of circumstances*' `caseType` to the wrong label once: one run
  each, so a single miss is noise until it repeats. Before this run the eval counted only input outside the cache
  and counted output twice in part; it now counts every input token, the cached ones apart (`tokens.cached`).

## How to build it

**One pull request** for all of it (the owner, 2026-12-03). Work through the phases below in this order, one
commit or more per phase, so the pull request reads phase by phase and a reviewer can follow it (it is
squash-merged, as every change to `main` is). Run the phase's own tests above, and `pnpm test`, as each phase is
finished; before the pull request is opened, run everything CI runs (`pnpm test`, `pnpm lint:ext`, `pnpm
check:demo`, `pnpm test:firefox`, or `tools/ci-local.sh`; Node 24.19.0, see `CONTRIBUTING.md`). The pull
request's description lists the phases, says how each was checked, and gives the eval numbers.

Phase 0, the aquarium subtree and `beforeRequest` (*Changing aquarium*), is done first; phases 1 to 6 don't
depend on it.

1. **Conditions on a value, lists of conditions, amount and equals rules** (*What flows need*). No procedures
   yet. The step editor and `steps.json` gain them; one demo flow uses an `equals` condition so the Firefox suite
   covers it.

   *As built:* `when` is one condition or a list of 1 to 10 (`conditionsOf()`, `WHEN_IS`, `MAX_CONDITIONS` in
   `lib/journey.js`). A flow keeps one condition on its own and more as a list (`setStepWhen()`, also used by
   `importFlow()`); `steps.json` accepts a list of one. An `equals` value must be one of the field's options
   exactly; the case's value is compared with `norm()`, so case and spaces don't count, and a value that isn't
   an option is an answer that isn't equal. An `equals` on a field with no value, or in conflict, is not judged
   (`null`, *If needed*), as is one on a field the library lacks; in a list, one condition that doesn't hold
   makes the step not needed, else one not judged leaves it *If needed*. *Not needed* says why from the first
   condition that doesn't hold (`notNeededWhy()`). `validateFlow()` reports each bad condition with a fix that
   removes that one (`removeCondition()`); `compileFlow()` writes `when` only if `whenErrors()` passes. The step
   editor: *This step is needed* · *always* / *only when*, then a row per condition (*the case has no …* /
   *has …* / *the case's … is …*, the field, the option), *+ Add a condition* up to 10 and *Remove condition N*;
   choosing *is* with no field that has options is an error (`announce(…, { error: true })`). The AI that writes
   steps (`askSteps()`, from `flow-steps-ux.md` step 8) is unchanged and still proposes only `missing`/`present`;
   (The owner then decided the AI may propose conditions: *Decisions*, 2026-12-04.)
   Import (`importFlow()`, `setStepWhen()`) looks at the first 5 conditions and drops a malformed one quietly
   while `validateSteps()` reports both: the safe direction, as with links. Field names are looked up with
   `Object.hasOwn`, so `constructor` or `__proto__` is never a field, in conditions or rules.
   Rules: `ruleErrors()` in `lib/fields.js` (used by `validateForm()`; `compileFlow()` keeps the rules on the
   form's fields that it accepts). So that no library that loads today stops loading, a rule may have more than
   one kind (a date between two bounds), each checked by `checkRules()` as its own problem, other keys are
   ignored, and a `message` that isn't text is ignored for the default. Errors: a field that isn't one, no kind,
   `before`/`after` not a field or "today", `below`/`above` not a finite number or on a field that isn't `money`
   or `number` (they are strict), `equals` not a string, or not one of the field's options when it has them;
   `equals` compares with `norm()`. `checkRules()` takes the field definitions, so every default message names
   fields by label: "Claim amount must be less than 100,000.00"
   (money with two decimals), "Risk level must be High", "Tenancy start must be before today". The demo's
   *Housing support referral* gained *Tell the safeguarding lead*, an email needed only when `riskLevel` is
   `High`, covered by `steps-sidebar.test.js` and the Firefox suite.
   *Follow-up:* `before`/`after` on fields that aren't dates still compare strings, as before; making that an
   error would drop forms that load today, so it is left for a later change. A rule with `before` and `after`
   now checks both, where it checked only `before`: say so in the release notes. Contradictory bounds (`above`
   100 with `below` 10) are accepted and a custom message then shows twice. `validateFlow()` doesn't warn when a
   rule's `before`/`after` field is on no form of the flow, so the rule never fires.
2. **The format**: `lib/procedures.js` with `KINDS`, `validateProcedure()`, `flattenSteps()`, search; the
   `valid/` and `invalid/` fixtures; the JSON Schema; `tools/check-procedures.mjs`. Tests: `procedures.test.js`.

   **As built (phase 2, 2026-12-04).** `extension/lib/procedures.js`. `KINDS` entries are `{ label, keys,
   prompt }`, `keys` mapping each of the kind's own keys to its check; `draft` is added with phase 5. Besides
   `validateProcedure(doc)`, `readProcedure(text)` checks the file's size (100 000 bytes of UTF-8, decimal as
   `MAX_FILE` in `lib/library-sync.js` is; refused before encoding when its UTF-16 length is already over), then
   JSON, then validates: the library, import and the tool use it.
   Lengths are characters (code points), as JSON Schema counts them; `valid/at-limits.json` is exactly 100 000
   bytes and has an emoji and `€` to pin both. The procedure's own id follows the step and system id pattern.
   Errors beyond the table, so nothing is silently misread: optional keys of the wrong type (`version`,
   `summary`, `intro`, `tags`, `source`, a system's `hint`, a value's `note`, `notes`, a `check` or an answer
   that isn't an object, an answer's `steps` that isn't a list, `systems` or `values` that isn't a list), a
   system with no name, a `check` with no value, and an empty `steps` (counted as no steps). A kind this version
   doesn't know gets only the warning: none of its keys is checked and nothing under its `answers` is walked or
   counted, since a newer kind may use them. Unused keys are warned at every level (the procedure, systems,
   values, steps, answers, `check`, `email`, `source`). Answers are compared trimmed, inner spaces collapsed,
   case ignored. A decision too deep is one error and its branches aren't walked; a value whose type is refused
   isn't also refused for a `below` or `above` check. Messages name a step, system or value by its id, or by its
   JSON path when it has no usable id (`steps[3].answers[1].steps[0] has no id`). A value from the file appears
   in a message only as text through `show()` (quoted and escaped, then cut to 40 characters) or by its type
   (`The procedure's id isn't allowed (it is a list)`), so a hostile file (an id 45 000 lists deep, a kind of
   50 000 characters or of control characters) gets short messages and never makes validation throw.
   `flattenSteps()` returns `[{ step, path }]` with the steps themselves. Search is `procedureMatches(doc,
   query)`: every word, ignoring case and accents, over `searchText(doc)` (not the intro, system names or email
   parts). The repository has no JSON Schema validator of its own (ajv is only a dependency of web-ext's), so
   `procedures.test.js` has a small evaluator for exactly the keywords the schema uses and fails on any other;
   depth is expressed with one definition a level (`step0` to `step10`), and `below`/`above` are bounded by the
   largest double, so `1e400` (parsed as Infinity) is refused; unknown kinds and keys are allowed. The
   12 invalid fixtures a schema can't express are listed in the test, which requires the schema to accept them,
   so the list stays honest. `pnpm check:procedures` runs the tool on `fixtures/procedures/valid/`, in CI's
   `test` job and `tools/ci-local.sh`'s; phase 4 adds the demo library's procedures to it. Tests: 31 in
   `procedures.test.js` over 10 valid and 77 invalid fixtures; each rule was broken on purpose to check a test
   fails (reviewed by an independent subagent, whose findings are applied).
3. **The conversion skill**: `.claude/skills/procedure-convert/`, `fixtures/procedures/sources/`,
   `procedure-convert-eval.mjs`. Convert the two demo procedures with it and review them; they become the demo
   procedures. Tests: `procedure-skill.test.js`.

   **As built (phase 3, 2026-12-04).** `.claude/skills/procedure-convert/SKILL.md`: the nine steps, the kinds
   table (kind, label, own keys and `prompt` from `KINDS`, which the test compares exactly), re-converting, the
   report and where things go. Rules the skill adds within the plan: reuse the system id the library's other
   procedures give the same system (the assistant's notes and `procedureSystems` are keyed by it); each
   instruction the procedure gives separately is its own step, even within one numbered item, while one
   instruction (or instructions of one kind joined in a sentence) stays one step; when the library splits a
   person's name, a name is `firstName` and `lastName`; "no more than" and "at least" stay text, since `below`
   and `above` are strict; the report maps every step number the procedure cites to its step id (`text` keeps the
   procedure's numbers, which differ from the ids); a report is kept out of the library's commit. `fixtures/procedures/
   procedures/`: discretionary housing payment (HTML), housing support referral (Markdown) and a tenancy ending
   (plain text), each with its procedure and report. `tests/tools/eval-model.mjs` (the shared helper of *Evals*,
   made here as this is the first eval; Messages API with `anthropic-version: 2026-10-21`, or chat completions)
   (keys must be printable ASCII, and no error message carries one; a custom address is https, or http only on
   localhost; `EVAL_OFFLINE`, set to anything but 0, stops any request, even through
   `complete()`, and the tests set it)
   and `tests/tools/procedure-convert-eval.mjs`: the model runs the skill without tools, answering with the file
   and the report, and is shown the checker's output up to twice; `--from <folder>` scores procedures converted
   another way (a coding agent running the skill) and calls no model. `compareProcedures()` aligns steps in
   reading order by the likeness of their words, values by id, name, then use, and systems by id then name, and
   scores each reviewed step's kind, place, system, values and check constant and each value's id and type. The
   eval has not been run against a model. **The demo procedures** are in `fixtures/procedures/demo/`, not yet in
   `demo/library/procedures/`: there they would change the demo library's manifest and index before phase 4
   takes its before-and-after copy; phase 4 moves the two `.json` files (not the reports or the source). *Rent
   support review* is converted from the demo intranet's own procedure (`demo/intranet/rent-support-review.html`,
   from `tools/build-demo-systems.mjs`); its recommendation is written (a `note`) before the form that takes it is
   filled. That procedure states no limit on the rent, so the procedure has no
   check with a constant and won't draft a rule on monthly rent as *Tests*, *The demo*, expects: a stated limit
   would have to be added to the procedure first (owner's call, phase 4; done in 5b). *Change of circumstances* has no written
   procedure in the demo, so a rough one was written for it (`change-of-circumstances.txt`, beside the
   procedure), naming the same landlord portal (`harbourHomes` in both) and the values the demo's
   *Change of circumstances* form takes (`forms/coc.json`), all of them library keys. `pnpm check:procedures` now checks
   `procedures/` and `demo/` too. Tests: 20 in `procedure-skill.test.js`. The converted procedures were written by
   the implementing agent and reviewed by an independent subagent, whose findings are applied.
4. **The library and import**: `procedures/` and `context/` in `indexLibrary()`, `MAX_FILES`, storage of imported
   procedures and `procedureSystems` (beside `updateFlows()` in `lib/core.js`), and the demo procedures and
   context. Tests: `library.test.js` with the before-and-after comparison, `library-sync.test.js`.

   **As built (phase 4, 2026-12-04).** A set keeps `procedures/` and `context/` files as text, not parsed
   (`isTextPath()` in `lib/library.js`): the sync decodes them as UTF-8, keeping `null` for a file that isn't
   or that is over `MAX_FILE` (4 MB; any other file that large, or a missing file, still refuses the commit),
   with why in the set's `skipped: { path: reason }` (only when there is one; an oversized one is still checked
   against its hash, and fetched again at every sync rather than reused), and `indexLibrary()` reads each procedure with `readProcedure()`, so its 100 000-byte limit is checked before
   it is parsed. **A bad procedure or context file never stops the library** ("the rest of the library is used
   as usual"): it is left out and reported in `lib.procedureProblems` (`[{ path, errors }]`, for the sidebar's
   *N procedures skipped*), not `lib.problems`, so `fetchLibrary()` takes the rest of the commit. They are shown
   on the library page beside its problems (*N procedures or notes skipped; the rest of the library is used*,
   with each path and first error) and in the diagnostics (`collectFacts()`: `procedureProblems: [path]`, a
   *Procedures or notes skipped* line with up to 20 paths, then *and N more*). That covers a
   procedure with errors (including a type or kind a later version adds that this one refuses), duplicate ids,
   a file that isn't UTF-8, one held parsed (another version's set: *sync the library again*), and a context
   file over `MAX_CONTEXT` (100 000 bytes of UTF-8). A wrong hash still refuses the whole commit. Two or more
   with one id: each is reported naming up to 3 of the others' paths, then *and N more*, and none is used.
   `lib.procedures` entries have `version` and `summary` `''` and `tags` `[]` when the file has none; warnings
   stay on the entry. A timed sync reuses a held copy only when it is held as this version keeps it (text or
   `null` for text paths; anything for JSON files), and on an unchanged commit doesn't answer *unchanged* when
   a held text file isn't, so it is fetched again. The manifest may list `.md` and `.txt` files under
   `context/` only, every folder and the name starting with a letter or digit (`safePath()`), up to
   `MAX_FILES` 2000 (exported), with its own message over the limit. `libraryAt()` in `lib/core.js` caches an
   index by commit and `syncedAt`, so a set fetched again on the same commit (Sync now) is indexed again; only the
   latest index of a commit is kept.
   **Older versions:** 1.3.0 and older refuse a library whose manifest lists a `.md`/`.txt` file or more than 500
   files, so the release notes must say that a library should add `context/` (or grow past 500 files) only once
   its installs have this version; the hosted demo library's `context/` won't sync on 1.3.0 until the release
   (the owner's decision, *Decisions*, 2026-12-04). Imported procedures: `addImported()`, `removeImported()`,
   `setSystemAddress()` and `systemAddress()` (pure, `lib/procedures.js`), stored by `importProcedures(files)`,
   `removeProcedure(id)` and `setProcedureSystem(id, address)` in `lib/core.js` (after `updateFlow()`); `procedures`
   and `procedureSystems` are storage `KEYS`. An import takes `[{ name, text }]` (the sidebar reads the files,
   phase 6) and says for each: *Imported Rent support review version 2026-11-02*, *Replaced … version 2026-11-02
   with version 2026-12-01* (in its place; *with the copy in <file>* when the new one has no version), or *<file>
   isn't kept: <first error> (and N more)*; file names are cut to 80 characters; at most `MAX_IMPORTED` (200)
   are kept, and one more is refused saying so (a replacement is still taken). A system's address is http or
   https with no user name or password, and only its origin and path are kept (as `bareUrl()` in
   `lib/flows.js`, written out in `lib/procedures.js` to avoid an import cycle), never its query or fragment, at
   most 2000 characters; an empty one forgets it; system ids follow the procedure id rule. Not yet: imported procedures and `procedureSystems` aren't in Settings' backup, and the
   sidebar doesn't yet redraw on them (phase 6). **The demo**: the two `.json` files moved to
   `demo/library/procedures/`; their reports and `change-of-circumstances.txt` stay in `fixtures/procedures/demo/`
   (out of the library); `pnpm check:procedures` checks `demo/library/procedures/` in place of `fixtures/procedures/demo/`.
   `demo/library/context/systems/harbourHomes.md` is the shared note (the portal's pages, address shapes, labels,
   how to reach a tenancy; no case values). `tools/build-demo-library.mjs` lists `.md`/`.txt` under `context/`,
   and makes the demo flows only from the library's other files, so the flows didn't change; `pnpm demo` serves
   `.md` as Markdown, and `tools/preview/stub.js` reads text paths as text. No monthly-rent limit was added: nothing in this phase needs it (owner's call, phase 3).
   **Before and after**: `indexLibrary()` of the demo library was saved before the change; after it, the same
   library (the old manifest) indexed by the new code is identical apart from `procedures: []` and `context: []`,
   and the new demo library differs only in `commit`, `procedures` and `context`. That comparison with the old
   code's output was a one-off, run once during this phase and not kept as a test (a frozen copy would break at
   every unrelated demo change); `library.test.js` keeps instead the demo library indexed with and without its
   procedures and context, equal apart from them. Tests: 5 in `library.test.js`, 10 in `library-sync.test.js`, 12
   in `procedure-storage.test.js`, 1 in `library-page.test.js`, 1 in `readiness.test.js` (diagnostics); each
   rule was broken on purpose to check a test fails.
5. **Drafting by rule**: `draftFromProcedure()`, `coverage()`, the new keys through export, import and compile,
   and *Procedure steps as guidance* in the `profile` and `flowForm` requests. Tests: `procedure-draft.test.js`
   with `drafts/` (reviewed) and the generator; the `flows.test.js` additions.

   **As built (phase 5, 2026-12-04).** `draftFromProcedure(procedure, { fields, systems, from, id, at })` in
   `lib/procedures.js`; `id` (default `f-<procedure id>`) and `at` (default `''`) are the caller's, so the draft
   stays pure. Each `KINDS` entry has its `draft(step, d)`; the context `d` places the step (`join` on a page,
   `value`/`field`, `rule`) and defers what needs every page: rules, then visits (from the last back, so a run of
   visits joins one page), then other steps, then lines. Readings of the rules: a visit's "next step" is the next
   step at its path; reads group when consecutive at one path with the same `system` (or both none); "the page
   before" (a decision's question, a note's words) is a page at the step's own path, never one with another
   condition: the nearest earlier there, else (a note) the first page there, else at the top the first page and
   on a branch a page to visit of its own (a decision is never asked on a page after the pages its answers lead
   to). An `other` step joins the nearest page at its path before it, else after it, never across a decision at
   its path (its answers' pages come between, so a page never has steps on both sides of one); with neither, a
   page to visit of its own, at its place. **Start**: when the first
   page would have a condition (a procedure that opens with a question), the draft puts a page to visit, *Start*,
   first, and noted (the first step can't depend on the case). A check is a rule only when its value is read, a
   form at the check's path or under it fills it (a form on another branch isn't the one it is for) and
   `ruleErrors()` accepts it (a library field of another type may not), else the yes/no, with a `check-not-rule`
   note when a form fills it but on another branch or without the rule. A library field is used whole (its
   label, type, identity, through `libraryDef()`, so never its `bound`, `drafted` or `procedure`), `manual` added
   when typed;
   a step's own field never takes a value's or the library's key. Email recipients are kept only when the whole
   string is one address within the limit, and each kept one is noted (`email-recipient`); one left out (words,
   or more than one address) is noted too, so the email doesn't open to no one unexplained (`email-who`); a `{name}`
   copied into the subject or text is noted (`email-placeholder`), and so is a `[blank]` the procedure leaves to fill,
   which is sent as written unless it becomes a `{name}` (`email-blank`). Page ids are `p-<step id>` (`p-start`, `p-clip`, `p-form` for the
   added ones); names are cut to 60 and labels to 80 with `…`; instructions are the pages' steps' words in reading
   order, cut to 5000 with a note. Notes are `{ code, text, step?, value? }`: `no-fill`, `no-read`, `intro-cut`,
   `read-no-values`, `clash`, `check-not-rule`, `start`, `text-cut`, `email-recipient`, `email-who`, `email-placeholder`, `email-blank`. `Field.procedure` holds a value id or a step
   id, and the two may be the same (`demo-field-clash.json`): a value's field is the one keyed by its id, which a
   step's field never is. `coverage(flow, procedure)` gives `{ steps: [{ id, kind, path, place }], values: [{ id,
   name, key, bound }], missing }`, a step still on a page shown there even if marked not needed.
   `procedureGuidance(flow, page)` gives the part's text, the values with their keys first and then the steps,
   within `GUIDANCE_CHARS` (20 000): over it the longest steps' words are cut alike, never the values; `profile`
   and `flowForm` send it as *Procedure steps for this page* before the guidance, and their prompts say what it
   is. Text from a procedure (field labels, page names, the options for `equals`) goes in those requests as
   before, outside the scanned parts: a procedure must not have personal data (*Decisions*, 2026-12-04), so
   `validateProcedure()` warns, naming the step, about a National Insurance number or an email address that looks
   like a person's (`first.last@`, unless a word in it is a team's or role's), and the conversion skill takes
   personal data out before writing (step 2) and lists each removal in its report. `personal-data.json` stays,
   with those warnings, for phase 8's redaction tests. In `lib/flows.js`: `cleanDef()` (exported)
   keeps `procedure`, `bound`, `drafted`, `libraryDef()` leaves them out for `compileFlow()` (also its rules'
   `procedure`) and the flows made from a library; `pageExtras()` keeps `page.procedure` and `drafted`;
   `procedureLink()` is the file's `procedure` (no `doc`), read back by `importFlow()` and counted by
   `flowSnapshot()`. `drafted` is cleared by `setStepText()`, `setStepWhen()`, `renamePage()`, `bindPage()`,
   `bindJsonPage()` and `setField()`. **The AI proposing conditions** (*Decisions*, 2026-12-04): the `flowSteps`
   request lists the fields with options; its answer may give `equals` and lists, each kept only if `whenErrors()`
   accepts it, and `applyStepsAnswer()` (moved out of the sidebar's `askSteps()`) checks again against the flow
   and never replaces a condition or words already there. `prompts/flow-steps.md` says so.
   *Follow-ups:* an email's subject or body with `{name}` in it is copied as it is, and a name that isn't a field
   is a `validateFlow()` error (a procedure's text has no way to write a literal brace); an email step with no
   subject or body drafts as an email `validateFlow()` asks words for. Not here: the `validateFlow()` warning and
   anything in the sidebar (phase 6). *The demo*'s "a check on monthly rent" waits on the demo procedure stating a
   limit (the owner's decision; done in 5b); its test lists the demo's expectations as rows to extend.
   Tests: 15 in `procedure-draft.test.js` (the drafts, every rule on every fixture with and without the demo
   library's fields, one test a rule, 500 generated procedures with `{name}`s in their emails, coverage, the
   guidance), 5 in `flows.test.js`, 1 in `procedures.test.js` (the personal-data warning). The checker also
   holds that a note's or decision's line is on a page at its path and that no page straddles a decision. The
   `drafts/` files were written from the rules by hand (`at-limits.json` by a script of its own), then compared
   with the code: one difference, a name the hand copy had cut to 61 characters. After review, `claim-review`
   (s10), `every-kind` (`file`), `nested-10-deep` (`end`, questions 2–10 each asked on a page of its own),
   `at-limits` (`other1`… on a page of their own after the decision, `deep2`–`deep5` likewise) and
   `personal-data` (the kept recipient noted) were changed by hand from the rules, and matched the code. Each
   rule was broken on purpose to check a test fails.

   **As built (5b, 2026-12-04).** The demo procedures use every feature of the format and of drafting between
   them. **The monthly-rent limit**: the demo procedure's step 4 says "Check the monthly rent is less than £885. A
   higher rent is for your team leader to review, not you: give them the case, then go back to the work queue and
   pick up the next case" (`RENT_LIMIT` in `tools/build-demo-systems.mjs`, with a row in *The decisions at a
   glance*, a training example *A rent over the limit* and the checklist's "monthly rent (less than £885)"; *Last reviewed* is now
   2026-12-02). One demo case is over it: 1013 (HH-32962, £888.96 a month; the next highest is £882.91). The demo
   library's review form (`forms/rsr.json`) has the same rule, `{ field: 'monthlyRent', below: 885 }` with the
   message *A monthly rent of £885 or more is for your team leader to review*, so both Rent support review demo
   flows carry it, and their words for the Harbour Homes step say so (`tools/build-demo-flows.mjs`, from `RENT_LIMIT`); the
   demo-library flows and manifest were rebuilt with `tools/build-demo-library.mjs`. **Re-converted** by the
   skill, ids kept: *Rent support review* version 2026-12-02 gains s45 (the check, `below: 885`) and s46 (what a
   higher rent means, `other`, a jump back to the queue, not a decision: the procedure asks to confirm the rent),
   s44's checklist words, `source.url` (its address on the demo intranet, which the site build rewrites as it
   does every library JSON file) and `choice` on referralStatus ("Open, Accepted or Closed"). *Change of
   circumstances*' rough notes are version 3 (`fixtures/procedures/demo/change-of-circumstances.txt`, written for
   the demo, so extended freely): the case type checked (`equals`), the phone number, a nested question in the
   income branch (after going to BIV, *has it caught up yet?*, s18; s10 is the same instruction reworded, now a
   `read` on Customer Messages), the bedrooms and whether Harbour Homes has been told on the moving branch (`number` and `boolean`
   notes), "weekly pay has to be more than £0" (`above: 0`, then s22 "so if it's £0 speak to me") and an email with a cc and `{ref}` and `{arrears}`;
   the demo's *Change of circumstances* flow isn't made from it and is unchanged. Both reports say what changed
   and have *Personal data removed* (none in the steps); no warnings. Coverage (RSR: Rent support review; CoC:
   Change of circumstances; drafted with the demo library's fields):

   | Feature | Where |
   |---|---|
   | `visit`: a page of its own; joining the next page | RSR s1, s20, CoC s8 (before a question); RSR s6–s8 (on s9's page) |
   | `read`, with `reads` | RSR s9, s15, s27, s31, s32; CoC s3, s6, s9, s10, s11 |
   | `note`, with `notes`, at the top and on a branch | RSR s35; CoC s14; CoC s19, s20 (moving) |
   | `check` `below`, drafted as a rule on the form | RSR s45 (monthlyRent < 885, on s36's form) |
   | `check` `above`, drafted as a rule on the form | CoC s21 (weeklyIncome > 0, on s15's form) |
   | `check` `equals`, on a value never read: a yes/no, the value typed | CoC s2 (caseType is "Change of circumstances") |
   | `check` with no constant: a yes/no | RSR s16, s21, s44; CoC s5 |
   | `decide` with 2 answers, one empty | RSR s3, s10, s17, s37; CoC s16 (empty "No": RSR s3, s10, s17; CoC s16) |
   | `decide` with 3 answers | RSR s22, s30; CoC s7 |
   | `decide` nested: a list of conditions, the question on the page before it on its branch | CoC s18 under s7 "income" (asked on s8's page; s9 and s10's pages) |
   | `fill` on a system; on none | RSR s36; CoC s15 |
   | `read` on no system: a page to clip, its address from the person | CoC s24, RSR s47 (the confirmation screen after the form) |
   | `email` `to` an address (kept, noted); a value that holds one, `{email}` (kept, noted); `cc` in words (left out) | RSR s41, CoC s17; RSR s11; CoC s17 |
   | `email` `cc` (in words), `subject`, `body` | CoC s17; RSR s11, s41, CoC s17 |
   | `email` with `{placeholder}`s (copied, noted, each the case reference or a field) | CoC s17 (`{cocRef}`, `{arrears}`: fields); RSR s11, s41 (`{caseRef}`, `{reviewRef}`, …) |
   | `other`: a line on a page; a page of its own on a branch | RSR s2 (the inbox's page), s46 (Harbour Homes page), CoC s13, s22 (the form's); RSR s4–s5, s23–s25, CoC s12 |
   | Values: type `money`, `date`, `nino`, `postcode`, `email`, `longtext` | RSR monthlyRent, dob, nino, postcode, email, recommendation (and CoC's) |
   | Values: type `phone`, `number`, `boolean`; `choice` | CoC phone, bedrooms, toldLandlord; RSR tenancyType ("Assured, Assured shorthold or Starter") |
   | Values: no type (`text`, by default), a `note`, a library key, a new id | RSR employmentStatus, arrears' note, monthlyRent, recommendation; CoC caseType |
   | A value only noted or only checked: typed by the caseworker | RSR recommendation; CoC bedrooms, toldLandlord, caseType |
   | A value whose type differs from the library's: the library's field, noted (`clash`) | RSR tenancyType, address; CoC address, reason |
   | `systems` with a `hint`; without | RSR messages, harbourHomes, biv, CoC cm, harbourHomes, biv; RSR cm, CoC messages |
   | The same system id in both | cm, harbourHomes, biv, messages |
   | `tags`, `summary`, `intro`, `version` | both (RSR version a date, CoC a number) |
   | `source` with `url` and `updated`; with `updated` only | RSR; CoC |

   Not in the demo, as no procedure would give them naturally (each is in a `fixtures/procedures/valid/` file and
   its draft, or in `procedure-draft.test.js`'s test of its rule): an explicit `text` type (the skill gives a type only when the words say one), a `note` with no `notes`
   (the skill always makes the value), a `read` with no `reads` or `fill` with no `fills` (warnings), a kind this
   version doesn't know, a procedure that opens with a question (*Start*), no `fill` or no `read`, a check a form
   on another branch fills (`check-not-rule`), and text or an intro over its limit. Tests: in
   `procedure-draft.test.js`, one that the two demo procedures between them use every feature of the format, and
   one for each demo procedure's draft (rows: pages, conditions, rules, emails and notes, the monthly-rent rule
   equal to `RENT_LIMIT` and to the form's rule); in `demo-systems.test.js`, the limit in the procedure and its
   checklist with exactly one case over it, and both review flows' form rule stopping case 1013's clipped rent
   and no other near it; the version strings in `library.test.js` and `procedure-storage.test.js`. The Firefox
   suite needed no change (its cases' rents are under the limit). The procedures were written by the implementing
   agent, for review by an independent subagent.
6. **The sidebar**: the Procedures tab (`sidebar/procedures.js`), *Make a flow from this procedure*, the panel in
   the flow overview (`sidebar/flows.js`) with systems, values, *Make it…*, *Not needed* and *What changed*, and
   the `validateFlow()` warning. Tests: `procedures-sidebar.test.js`, the Firefox suite by rule. At the end of
   this phase procedures are complete and useful without any AI beyond today's. Every new screen meets
   `accessibility.md` as built in its Phase 1 (focus, wrapping, errors announced with `announce(…, { error: true
   })`, 24px targets (accessibility.md), forced colours): the Procedures tab, the panel, the previews and the assistant pane.

   **As built (phase 6, 2026-12-04).** `extension/sidebar/procedures.js`: the tab, a procedure's own view, the
   systems, *Make a flow from this procedure* and the panel, which `overview()` in `sidebar/flows.js` puts under the
   name and guidance. **The tab** (Build: *Flows · Templates · Procedures · Privacy · Settings*): *Import a
   procedure…* (several files; a file over `LIMITS.bytes` is never read; each file's line from `addImported()` is
   shown under the button, and any file not kept makes the whole announcement an error), a search box
   (`procedureMatches()`; "N procedures found" / "No procedure matches …" is shown, and said through `announce()` once
   typing pauses for half a second, not as a status of its own), *From your library · N* with the commit, *N
   procedures or notes in your library were skipped* from `lib.procedureProblems` (path and first error, up to 20), *On
   this computer · N*. A row: the name (opens it), summary, `version … · N steps · N warnings · from <file>`, *Already a
   flow:* with a link to each flow on this computer or in the library whose `procedure.id` is its id (worked out once
   a drawing), and *Remove* (asked first) on an imported one. **A procedure's view**: warnings first, *Make a flow
   from this procedure*, the written procedure's address as text with *Open it in this tab* (`act.openUrl()`, so the
   site rules), the intro under a disclosure, the systems, the steps numbered in reading order (`N. <kind label>
   <text>`, a kind this version doesn't know as *Other (<kind>)*, then its system, values, check, email parts) with
   each answer's steps under *If “answer”* in an edged, indented list (*Nothing more: carry on.* for an empty one),
   then the values. Nothing on the tab or the view writes a procedure (tested: only search, file and address inputs).
   **Systems** (in the view, before making, so the draft gets the addresses; and in the panel): *Use the current
   page* or a typed address, checked with `setSystemAddress()` and the site rules (`navigate`, asked whatever the
   rules are, as `openUrl()` does; a blocked one is refused, as an error) before `setProcedureSystem()`; *Known* with
   *Change* and *Forget it*. Only `scheme://` is a scheme: `portal.example:8443/x` and `localhost:8787/x` get
   `https://`. Focus goes to *Change* after *Save*, *Use the current page* or *Keep the address it has*, and to the
   address after *Forget it* (the data drawn from is updated at once, so that control is there before storage's own
   change draws again). In the panel, setting one also gives its address to the flow's pages for that system that
   have none (`useSystemAddress()`: the page's first step on a system names it). **Making a flow**:
   `draftFromProcedure()` with the library's fields and `procedureSystems`, id `f-<procedure id>` (then `-2`, `-3`…),
   saved, opened in Flows with focus on the panel's heading. **The draft's notes are kept on the flow** as
   `flow.procedure.notes` (not in the plan's data: they are about the draft as made, which a later library can't
   redo; `procedureLink()` leaves them out of the file). A note is one a (code, step, value): *Make it…* replaces what
   was said about the step, `removePage()` drops the notes of the page's steps, and each note has *Dismiss*
   (`dismissNote()`; focus to the next note's, or the panel's heading). **The panel** (*From the procedure <name>*):
   *Check these*, the notes with the email ones (`email-recipient`, `email-who`, `email-placeholder`, then `email-blank`) first, each with *Open
   <page>*; the email step's editor says them too (*From the procedure: check before you use it*); the systems; *Steps
   · N not in the flow yet* (or *all in the flow*) with *Only those not in the flow yet* (`aria-pressed`), each step
   with *Only when “question” is “answer”* and its place (`<role>: <page>` and *In the instructions of <page>* link to
   the page, keyed by step and page, *Field: …*, *Rule on … , on …*), or *Not in the flow yet* with *Make it…* and *Not
   needed*, or *Not needed* with *Needed after all*; the values, each with its field and *✓ Bound* (`field.bound`),
   *✓ Typed by the caseworker*, *✓ Found on <page>* (mapped on a made page to clip or a screenshot), *Not found on a
   page yet* or *No field in the flow*; a row wraps at narrow widths (its pill too). The panel's state (*Make it…*
   open, the filter, *What changed*, a system being changed) is the flow's: another flow's panel starts afresh. **Make
   it…** (`makeOptions(step, flow)`, `makeStep()` in `lib/procedures.js`): radios, the kind's drafting first: visit →
   page to visit, line, page to clip, form; read → page to clip, line, page to visit; note → its field, line; check →
   *A rule on the form that fills its value* when the flow has a form drafting would put it on (the page of a fill
   step at the check's path or under it that fills its value, the value read on a page, the field able to have the
   rule: drafting's own `checkRule()` and test), then a yes or no, line; decide → its choice only (conditions need the
   field); fill → form, line; email → email, line; other and unknown kinds → line, page to visit, field. A page made
   gets the drafting shape (shared helpers, so a removed page's step made again as its kind is the page drafting made,
   tested), the conditions of its path from the decisions' fields the flow still has, and its place in the journey
   after the last page holding an earlier step; values get their fields as drafted, and a field the flow already has
   by a value's key becomes that value's. **A lost condition** (decided): the page is still made, always needed, and
   the draft's notes keep a `condition-lost` note until the step is made again; `coverage()` gives a step's own page
   `condition: 'lost'` when a question's field it is under is gone (its row: *Always needed: its question's field is
   gone*), and `condition: 'changed'` when the field is there but the page's condition isn't the procedure's answer
   (*Its condition isn't the procedure's answer*). A line is added to the chosen page's instructions (the page is no longer drafted), and refused, as
   an error, when it would put them over 5000 characters; a visit on a page to visit counts as that page's, as
   `coverage()` says. **What changed** (`procedureChanges()`): the copy from the flow's own source (where its copy came
   from) is compared first, and when it is the same nothing is offered; when it differs, *Your library has version X of
   this procedure; this flow keeps version Y*, *What changed* and *Use this version*. A copy from the other source is
   offered only as a choice of its own (*Also: … has version X of a procedure with this id … use this one only if it is
   the same procedure*, *Use the library's* / *Use the imported one*, its own *What changed*), when the flow's source
   has no copy here or a different one. Steps are compared whole, keys in any order, a decision's answers as their
   words in any order (the steps under them compared as their own): a line for each part that changed: new, gone, a
   new kind, new words, *Step N's question has new answers: conditions on its field may not match* (new and gone
   answers), *checks something else … A rule made from it may not match*, another system, other values read, filled or
   written down, *Step N's email is different*, *under another question or answer now* (not for an answer renamed, which is said
   once under its question's answers), and anything else the version
   doesn't show; values new, gone, renamed or retyped, by id. *No step or value is different: only its other words
   are* only when none of those changed. A flow from a file (no `doc`) says it keeps no copy and offers *Use this
   version*. **The warning**: `validateFlow()` adds `procedure-missing`, *N procedure steps aren't in the flow yet* (a
   warning), whose *Show them* lists only those and focuses the list (`flows.js` imports `coverage()`: `flows.js` and
   `library.js` already import each other, so the cycle is of the same kind, and nothing uses it at load). The Flows
   list says *From the procedure <name>* on such flows. **Storage and backup**: the sidebar loads `procedures` and
   `procedureSystems` and draws again when either changes; *Back up settings and flows* also has both. Changes on the
   tab draw it again rather than `act.refresh()`, which in Build opens the flow editor when the tab shows a page of the
   open flow (tested: the tab isn't asked for). **Accessibility**: every control has a stable `data-key`; focus goes to
   the panel after making a flow, back to the procedure's name from its view, to the import button after a remove, to
   a step's row after *Not needed* or *Make it* (its list's heading when the row isn't listed); errors use
   `announce(…, { error: true })`; existing classes (`fcard`, `notice`, `pill`, link buttons) give the 24px targets
   (`accessibility.md`) and forced colours, and a branch's edge is a border. Procedure text reaches the page only as
   text. Nothing calls the AI; *✦ Ground it with the assistant* is phase 8. Tests: 15 in `procedures-sidebar.test.js`
   (jsdom, the demo library with a skipped file and a library flow made from a procedure), 17 in
   `procedure-draft.test.js` (`makeOptions()`, `makeStep()` for each kind of place, a check's rule and its branch,
   refusals, lost conditions and their note, the notes kept once and dismissed, `setNotNeeded()`,
   `useSystemAddress()`, `procedureChanges()` part by part, the warning), and in `tests/firefox/procedures.js` two
   checks: the demo procedures after a real sync and an import through a real file input; a flow made from *Rent
   support review* with Case Manager set from the tab, its form bound, mapped and tested on the real form page, and a
   case of it whose first question, answered *No* then *Yes*, makes its branch's step not needed, then needed. Each
   rule was broken on purpose to check a test fails. *Follow-ups:* a decision is judged only once the steps before it
   are done (phase 1's rule), so a drafted flow's branches show *If needed* until then; *Make it…* doesn't offer a
   decision as anything but its field.
7. **aquarium in the extension**: the subtree, the esbuild bundle in `tools/vendor.mjs`, `check:vendor`, the
   source bundle; the `gateway.api` and `gateway.assistant` settings and policy keys, the tool-calling check.
   Tests: settings tests; `pnpm lint:ext` on the bundle.

   **As built (phase 7, 2026-12-04).** *The bundle.* `tools/aquarium-bundle.mjs` (used by `tools/vendor.mjs` and
   `tools/check-vendor.mjs`) bundles `vendor/aquarium/src/index.ts` with esbuild 0.27.2 (the root's) into
   `extension/vendor/aquarium.js`: ESM, one file, minified, legal comments at the end, 796,869 bytes. It takes in
   aquarium, `@earendil-works/pi-agent-core`, `pi-ai` and `pi-telemetry` 1.4.0, `@anthropic-ai/sdk` 0.129.0,
   `openai` 7.19.0, `typebox` 1.3.27 and four small helpers; the Anthropic SDK, behind pi's lazy import, is inlined.
   What esbuild leaves out by itself: aquarium's `js` sandbox runtime and SES (reachable only from its `./worker`
   entry; only `runner.ts`'s main-thread side, with its never-reached `new Worker(new URL('./worker.ts', …))`, is
   in) and every pi provider the two api entries don't import. Unbundled, it had one lint warning
   (`UNSAFE_VAR_ASSIGNMENT`, pi-ai's `import()` of `node:fs`/`node:os`/`node:path` in `env-api-keys.js`) and one
   `new globalThis.Function` that lint doesn't see (typebox's validator compiler, `system/environment/evaluate.mjs`).
   Two esbuild defines remove both without patching anything: `process` is `undefined` (as in an extension page,
   so the Node-only branch folds away) and `globalThis.Function` is `undefined` (typebox's `TryEvaluate()` then
   fails and it validates without compiling, which the extension's CSP would make it do anyway). Lint is unchanged:
   0 errors, the same 16 warnings, none in `aquarium.js`; `tools/lint-baseline.json` is untouched. The extension's
   CSP and web-ext lint enforce the rule; as an early warning the build also stops if `forbiddenCode()` sees, in the
   minified text, direct or indirect `eval`, the `Function` constructor however reached (`x["Function"]` only when
   called, so typebox's enum members don't count), a string-first timer, an `import()` or an import left in the
   output. `tests/tools/aquarium-smoke.mjs`, run by `aquarium-bundle.test.js` under `node
   --disallow-code-generation-from-strings`, runs the packaged bundle for a turn through each api against a scripted
   fake gateway, passed as aquarium's `fetch` with `globalThis.fetch` throwing (as the extension sends): a tool call
   with an argument of the wrong type is refused by validation, the corrected one runs. (pi's Anthropic client
   posts to `…/v1/messages?beta=true`.) `BUNDLE.json` is now a list of the two bundles, each input named `<package>@<version>/<path>` (or by its
   repository path) so a rebuild on another machine matches,
   `SOURCES.tsv` has a *Generated* row for `aquarium.js`, `VERSION` a line, and every bundled package's licence file
   is copied; `pi-agent-core`, `pi-ai`, `pi-telemetry` and `standardwebhooks` ship none in their npm packages, so
   their repositories' MIT texts are kept in `tools/licenses/` (`pi-LICENSE.txt`; `standardwebhooks-LICENSE.txt`,
   from the package's own folder, whose repository root is Apache-2.0) and copied as ONNX Runtime's is.
   *Installing it.* The root `package.json` has a `postinstall`, `pnpm --dir vendor/aquarium install
   --frozen-lockfile`, so every `pnpm install --frozen-lockfile` (CI's setup action, the reproducible rebuild, an
   AMO reviewer) installs aquarium's dependencies from its own lockfile, under the 7-day rule set in
   `vendor/aquarium/pnpm-workspace.yaml` (pnpm checks it on a frozen install; tried with a longer age, it refuses);
   `CONTRIBUTING.md` says an exclusion for aquarium goes there. *Checks.* `pnpm check:vendor` rebuilds the bundle and compares bytes (on a working copy, a subtree changed
   without `pnpm vendor`; in CI, where `pnpm vendor` has just run, only that it comes out the same twice); the
   reproducible job is CI's real check that it rebuilds from the source archive.
   `pnpm check:aquarium` is aquarium's `typecheck` and `test`; it runs in `.github/workflows/aquarium.yml` (on a
   change under `vendor/aquarium/`, to the workflow, the setup action or `package.json`) and as `tools/ci-local.sh`'s `aquarium` job (a change under
   `vendor/aquarium/` runs every job, as any `vendor/` change did), and `release.yml`'s build job runs it on every
   tag, as `aquarium.yml` runs only on a change to the subtree. osv scans `vendor/aquarium/pnpm-lock.yaml` too
   (`security.yml`, `ci-local.sh`). The licence checks leave it out (the owner's decision):
   `tools/ci-local-licences.mjs` reads only our lockfile, and `security.yml`'s dependency-review, which can't skip
   a folder, lets `lightningcss` and its platform packages (MPL-2.0, vite's, never bundled) through by name. *The source archive* has `vendor/aquarium`
   without `node_modules` and `evals/results`; rebuilt from it, the package is identical. `REVIEWERS.md`'s *Rebuild*
   says how `aquarium.js` is made. *Settings.* `ai.api` (`AI_APIS`: `openai-completions`, the default, or
   `anthropic-messages`) with policy `gateway.api` (default `null`, the caseworker's) and `gateway.assistant`
   (default `true`); *How this AI is called* sits under the model name, locked when policy sets it and gone when the
   assistant is off. The Messages API is at the same `/v1` address (`…/v1/messages`), so with it the assistant
   needs the address to end in `/v1` (`assistantBase()`, checked on Save while the assistant is on, and by
   `assistantConfig()`, never for the ✦ requests), and aquarium gets `apiBase` without `/v1` (the SDK adds
   `/v1/messages`). `connectionConfig()` (the ✦ requests) always uses chat completions, so the api never stops them, and checks
   `…/chat/completions` against `allowed`; `assistantConfig()` checks the address the chosen api calls
   (`apiEndpoint()`, the exact address each api is sent to: `…/chat/completions`, or `…/v1/messages?beta=true` as
   the Anthropic SDK posts it; Save, `assistantConfig()`, `checkToolCalling()` and `tools/policy.mjs check` all use
   it, so an `allowed` pattern for `…/v1/messages` without the query is refused up front, not on the assistant's
   first request), refuses with the assistant off, and returns the `fetch` aquarium must send with
   (`lib/ai/assistant-fetch.js`): `redirect: 'error'`, `credentials: 'omit'`, only the endpoint's origin, and
   `checkAllowed()` on each request's real URL (so `…/messages?beta=true` is what's checked). A security review
   found aquarium's providers used the global fetch, which followed a 307 to another origin with `x-api-key` and the
   conversation; aquarium now takes a host `fetch` (below) and phase 8 must pass this one. Policy `gateway.api` is
   applied, and shown locked in Settings, only when it is a known value; `gateway.assistant` fails closed (on only when `true` or unset). Save,
   with the assistant on, also refuses the chosen api's address outside `allowed`.
   *Test the connection*, with the assistant on, sends a second synthetic request through the boundary
   (`checkToolCalling()` in `lib/ai/client.js`, sharing `complete()`'s transport): one tool the model must call
   (`tool_choice`), as chat completions with a bearer key or as the Messages API with `x-api-key`, to the address
   the assistant posts to. An answer without the call, an HTTP 400/404/405/422/501, or a 401/403 from the Messages API (the key had
   just worked for chat completions; refused as `x-api-key` there) is "no tool calling", kept in
   `settings.toolCalling` with the address, model and api it was made on, compared as `validateAI()` normalises
   them; a 401/403 on chat completions, limits and server errors are shown and not kept. `assistantOffered()` (for phase 8) is false with the assistant off, without the remote AI,
   or once *Test the connection* finds no tool calling for the current connection; a connection never checked is
   offered, and phase 8 checks before the first turn. `tools/policy.mjs` checks `gateway.api`'s value, the `/v1` rule,
   and a fixed address's Messages API against `allowed`, and `explain` says what the assistant does; the keys are in
   the how-it-works table, `docs/organisation-builds.md`, the README and the `policy-file` skill, which recommend
   `allowed` patterns for the whole `/v1` folder (`…/v1/*`), since the real URL, query included, is what's checked.
   *aquarium change* (in `vendor/aquarium/` only, generic, to commit on its own and send upstream): an optional
   `fetch` in `AgentConfig`, passed into the stream options in `makeStreamFn` (parent and `task` alike), with 3
   tests and README and UPGRADING notes; `minimumReleaseAge: 10080` in its `pnpm-workspace.yaml`; and
   `"packageManager": "pnpm@11.3.0"` in its `package.json`. Its checks:
   typecheck clean, 253 tests. Tests: 20 in `ai-assistant-settings.test.js` (the api values, the `/v1` rule on Save,
   a policy address written differently matching its check, unknown policy values failing safe, Save refusing the
   chosen api's address, the assistant's fetch against two real local servers (a 307 to another origin fails and
   nothing reaches it) and refusing another origin or an address outside `allowed`, *Test the connection* when the
   check can't tell, policy fixing it, an unknown policy api neither locked nor blocking Save, an exact `…/v1/messages`
   pattern refused by every check of the assistant's address, the assistant off,
   the allowed check per api endpoint, the checker, the tool-calling check against a fake gateway with and without
   tool calling or the Messages API, the ✦ requests staying on chat completions, the check kept per connection, the
   Settings card, and *Test the connection* end to end), 4 in `aquarium-bundle.test.js` (each forbidden form, typebox's enum shape not counted, input names, a package
   found in two versions, the packaged bundle's smoke run), and a Firefox check (`tests/firefox/model.js`): the bundle imported
   by an extension page under the real CSP runs a scripted turn and refuses the badly typed call. osv found 16
   advisories in aquarium's lockfile (vite, vitest, postcss, nanoid, source-map-js, protobufjs, ws, zod); at the
   owner's word they were updated in the subtree (vite 8.4, vitest and `@vitest/runner` 4.1.12, ws 8.23.1,
   protobufjs 7.6.6 and the rest within their ranges, all older than 7 days; zod, an optional peer of the
   SDKs that nothing here imports, is no longer installed), and osv is clean. The
   bundle comes out the same 796,869 bytes. That commit and the host-fetch one went upstream together as aquarium
   branch `pl/host-fetch`.
8. **The assistant**: `lib/assistant/` (configuration, tools, ledger, the `beforeRequest` check, mounts),
   `prompts/assistant.md`, the assistant pane in Build and *Assistant's notes*. Tests:
   `assistant-tools.test.js`, `assistant-privacy.test.js`, `assistant.test.js`, the Firefox
   suite with the assistant, and a run of `assistant-eval.mjs` in the pull request.

   **As built (phase 8, 2026-12-04).** *Where it is.* `lib/assistant/`: `ledger.js` (the ledger and
   `checkRequest()`), `view.js` (what the model reads: `procedureText()`, `flowView()`, `addressShape()`, the
   library files), `fs.js` (aquarium backends: read-only mounts, the notes backend, and an upper store that refuses
   every write, so nothing but `/memory/` can be written and aquarium's eviction never runs), `notes.js`,
   `tools.js` (the flow operations, pure and tested alone) and `session.js` (`createSession()`: aquarium's config,
   hooks, the host tools, previews, Undo); `prompts/assistant.md`; `sidebar/assistant.js` (the pane and
   *Assistant's notes*). *Every request through the assistant's fetch*: each turn calls `host.config()`, which in
   the sidebar is `assistantConfig()`, and passes its `fetch` to aquarium; the tool-calling check
   (`ensureToolCalling()`) runs before the first turn when this connection was never checked, through the same
   fetch (`checkToolCalling(…, { fetchFn })`), and is kept as *Test the connection* keeps it; with no tool calling
   the conversation ends there and the button goes (`assistantOffered()`). The policy is read on every turn
   (`assistantConfig()` throws with the assistant off) and on every request: `beforeRequest` reads the policy
   again (`assistantAllowed()`, `checkAllowed()` on the endpoint) before `checkRequest()`. *The check*: system
   messages must start with the fixed prompt and match the first request's (aquarium's date line normalised);
   user messages and tool results must be ledger entries, word for word; the model's own messages pass; a picture
   never does; a tool result that isn't in the ledger passes only as one of the harness's own errors for that call
   (an unknown tool, aborted, blocked, a call cancelled by a new message, or a validation failure whose listed
   problems have the validator's shape and whose echoed arguments are the call's own, plus the file tools'
   defaults). *What enters*: one start preview (the procedure as numbered text, the flow view, the notes on the
   procedure's systems from `/memory/` and the library's `context/systems/`), composed into the first message; a
   look (`look_at_tab(page?)`: only a tab on one of the flow's systems' hosts that the site rules let Power Loader
   read, with the page's own values as known personal data, as a template request treats them); typed messages and
   free-text answers (previewed); a library file on its first `read_file` (previewed; `grep` is refused over
   library files not yet seen); tool results (registered as returned). Text the person redacted at the start is
   kept out of the later `/flow/` and `/procedure/procedure.md` files as the same placeholder. A placeholder in a
   tool argument is restored only from the payload that issued it; one that can't be is refused. Everything is forgotten on
   Close. *Decisions made here*: notes live in `storage.local` under `assistantNotes` (in `KEYS`, loaded and watched
   by the sidebar, in the backup), not in aquarium's IndexedDB, so backup and the Procedures tab read them as any
   setting; a note is checked when written (`noteProblem()`: its path, `/memory/notes.md` or
   `/memory/systems/<id>.md`, 20,000 characters, 200 notes, no placeholder, and the patterns and on-device model
   finding nothing). `/procedure/procedure.md` holds only the numbered text, as the
   person let it in (not the JSON); `/flow/` leaves out step instructions, email parts and selectors. `ask_user`'s
   field is `answerTo: { page, part }` (an email's `to` or `cc`): the answer is saved to the flow and the model is
   told only that it was set.
   `set_condition` takes a page id or a procedure step id; its condition is marked `step.whenBy: 'ai'` (kept by
   `cleanDef`, never in `steps.json`) and shown *Proposed by the AI · check this* (so is one ✦ Write the steps found) until the person edits
   it, which `setStepWhen()` makes theirs; it never replaces a condition the person set (`personsCondition()`).
   `bind_value` marks `bound.by: 'ai'`, shown *✓ Bound by the assistant · check this*. `make_template` is the
   page's ✦ request and test (`templateForAssistant()` in `sidebar/flows.js`), refused unless the page is made and
   open in the tab, and unbinds the values whose test failed. *Undo* reverts the assistant's last change only while
   the flow is as it left it. *The pane* (in the flow's overview, under the procedure panel's *✦ Ground it with the
   assistant*): the conversation as a list under a heading, each entry said once through `announce()` (see the
   review fixes below), a message box, *✦ Send*, *Stop*, *Undo its last change*, *What
   the assistant has seen* (every ledger entry, as sent), questions (where a system is, with *Use the current tab*
   or a typed address kept as the panel keeps it; the assistant's own questions, with options) taking focus,
   answers returning it to the message box, errors through `announce(…, { error: true })`; closed when a case
   opens. *Known gaps*: the look preview has no *remove lines* (the shared preview has none): a line is redacted
   whole instead (a test says so), which scene 3 above now says; the Firefox check runs chat completions only (both
   apis run through the real bundle in Node); the second procedure grounded from notes and the unpreviewed page are
   checked in Node, not Firefox. aquarium is unchanged. Tests, as first built (the totals now are at the end of the
   review fixes below): 13 in
   `assistant-tools.test.js` (each tool and its refusals, a 2,000-call fuzz, the backends and the note
   checks), 12 in `assistant-privacy.test.js` (`checkRequest()`, every tool made to return unregistered text
   stopping the turn, refused previews sending nothing, a redacted look and message, an email's recipient and words
   never sent, library previews and `grep`, the tool-calling check, the policy turned off mid-turn and an address
   outside `allowed`, a line redacted whole), 7 in `assistant.test.js` (whole conversations on both apis
   through the real bundle with `globalThis.fetch` throwing: grounding *Rent support review* with a failed test
   unbinding a value, *Change of circumstances* starting from the note, 500 nonsense calls, instructions written
   into a procedure, Undo), 4 in `assistant-sidebar.test.js` (jsdom: offered or not, a conversation through the
   pane, a refused start, the notes edited and deleted), and a Firefox check in `tests/firefox/procedures.js`
   (`modes.gateway: 'script'` in `firefox-suite.mjs`, answers from `tests/tools/fake-gateway.mjs`).

   **As built (phase 8 review fixes, 2026-12-04).** *Security.* The backends refuse to read a `/library/` file
   not previewed or a `/memory/` note not shown in this conversation (`filesBackend`/`notesBackend` take a
   `readable` check), so no path spelling (relative, `//`, `./`, `..`, a folder for `grep` or `glob`) gets one
   out; `beforeToolCall` normalises every path with `norm()` before its checks, refuses `edit_file` and
   `write_file` outside `/memory/` before anything is read, previews a library file or note on its first
   `read_file` or `edit_file`, and `afterToolCall` registers a result only for a call it let through. The ledger
   scrubs every tool and file entry with the start's redactions (`ledger.setScrub()`), so a name the person kept
   out at the start stays out of a note read later and of a tool's answer. A note written with the on-device model
   not ready is shown to the person (*Keep the note*) before it is kept; the note count counts only other notes. A
   re-read of `/flow/flow.md` whose words weren't let in at the start (a page name the person typed since) is
   previewed first (`assistant-flow`); restored values are never sent. `addressShape()` shapes every path segment
   after the first, and *Use the current tab (shares its address with the AI)* sends that shape without a preview, as a typed address goes.
   `ask_user` with `answerTo` refuses `options`, a page that isn't a drafted email page and a part already set; it
   records through `change()` (Undo works) and marks the part `emailBy` (shown *From your answer to the assistant ·
   check this*). Every tool does nothing while a case is open (`host.caseOpen()`), and the pane closes when one
   opens anywhere (the sidebar's storage listener). *Correctness.* The pane is drawn above the page editor and the
   timeline editor too, so `make_template` (which opens the page's editor) and arriving on a page keep it, with a
   pending question. Bound labels go in the page's *Procedure steps for this page* guidance (`, next to “label”`).
   `ask_user`'s schema and `answerTo` have `additionalProperties: false`. Every change (unbinding after a failed
   test, `ask_user`'s recipient, `set_system`) goes through `change()`; *Undo the assistant's last change* is
   disabled with the reason when it can't run (`undoBlocked()`). `split_page` refuses a page not drafted;
   `set_condition` refuses when the person chose when a step is needed, *always* included (`setStepWhen()` marks a
   procedure page `whenBy: 'person'`; a page not drafted counts as the person's unless `whenBy: 'ai'`);
   `place_step` refuses a step needing another role, except onto a drafted visit page, which switches. Marks clear:
   `bound.by` when the page's test passes for that key (`boundChecked()`) or the person edits the field; `whenBy:
   'ai'` with *Keep it*; `emailBy` when the person edits the part. A start that throws or is refused closes the
   session, and `send()` refuses before a start; focus returns to *✦ Ground it with the assistant*. The log speaks
   in page names and field labels (`plain`), with no second announcement. Removed: `draftFiles` in `view.js`, the
   `/procedure` build in `session.js`. *The eval.* `tests/tools/assistant-eval.mjs`: each demo procedure
   grounded by the real session and bundle with a scripted person (demo pages for its systems, reviewed labels),
   reporting steps, values bound and matching, refusals, requests, previews and tokens; `runEval()` is run against
   a scripted gateway in `assistant.test.js`. The owner runs it against a model. *Tests added*: path
   variants (5 `read_file`, 6 `grep`), edits outside `/memory/`, the backends alone, notes previewed and confirmed,
   start redactions scrubbed, the flow re-read preview, `ask_user`'s rules and Undo, the shape preview, a case
   open, a failed start, roles, marks clearing, guidance labels, `compileFlow` leaving out `whenBy` and `by`,
   `validateFlow` after 500 calls, `make_template` through the pane in jsdom and in Firefox (the real ✦ request and
   page test on the demo form).

   **As built (phase 8, second review, 2026-12-04).** *What the model is told.* Tool answers and refusals name
   pages, fields and systems by id and key only (`Step 5 is now on p-s9`, `monthlyRent is typed by the
   caseworker`), never a page's name or a field's label, which the person may have typed since the start, and never
   echo the model's arguments (`There is no page with that id`; a condition's problem by its number and field key,
   never the field's options); the pane turns ids into names for the person (`plainWords()`, one pass, for every
   kind of entry). The redactions of every preview let in (the start, a look, a typed message or answer, a file, the
   address's shape, the flow's what's-new) are added to the scrub, so the same words stay placeholders in every
   later tool answer and file. *What's new in the flow* is by line: a line of `/flow/flow.md` is served only if that
   exact line (scrubbed) was let in at the start or in an earlier what's-new preview; anything else (a renamed page,
   the same words in another order) is previewed first; nothing the model wrote and no tool's answer counts.
   *A look*: the address's shape is the first line of the preview, and the answer says nothing of the tab outside
   what was previewed. *Notes*: `write_file` over a note that is kept and not read in this conversation is refused
   (read it first, and the person sees it); replacing a note the assistant didn't write in this conversation is
   always shown to the person (*Keep the note*), the model ready or not; a listing gives no size for a file or note
   not let in. *Screen readers*: the conversation is a plain list under a heading; each new entry is said once
   through `announce()` (entries arriving together in one announcement; refusals and problems as errors; what the
   person did themselves not said back). *✦ Write the steps*: a condition it finds is `whenBy: 'ai'` and leaves the
   page as drafted (`setStepWhen(page, when, { by: 'ai' })`). *Keep it* records `whenBy: 'person'` without making
   the page the person's (`{ by: 'person' }`), and an email part set from the person's answer has *Keep it* too
   (`keepEmailPart()`). *Forms*: a form's test is by box; `testByKey()`/`failedKeys()` map boxes to the fields they
   fill (`picksOf()`), for `templateForAssistant()`'s failed list and `boundChecked()`. *The eval* also runs the
   `fixtures/procedures/valid/` procedures, with no pages (their systems are made up), reporting steps and coverage
   only (`--demo-only` leaves them out). Token counts: aquarium already asks chat-completions providers for usage
   (`stream_options.include_usage`), and the anthropic api always gives it; a provider may still leave it out.
   *Tests now*: 20 in `assistant-tools.test.js`, 40 in `assistant-privacy.test.js` (the path variants
   among them), 9 in `assistant.test.js`, 6 in `assistant-sidebar.test.js`, and two assistant checks in
   `tests/firefox/procedures.js`.

   **As built (phase 8, third review, 2026-12-04).** Tool answers and refusals mark each id and key in backticks
   (`` `p-s9` ``, `tag()` in `tools.js`); the pane gives a name only to what is marked (`plainWords()`), so an
   ordinary word that happens to be a field's key (*email*) stays as it is. `templateForAssistant()`'s refusals name
   the page by its id. `make_template`'s *test failed for* and *Unbound* name only keys the model has been let see
   (a procedure value's, or one in a line of `/flow/flow.md` let in); any other, such as a field the person added
   since the start, is counted (*1 other field*). The email parts' *From your answer to the assistant* mark and its
   *Keep it* sit outside the box's `<label>` (the box is named *To* or *Cc (optional)* alone; its hint describes it,
   `aria-describedby`). A proposed condition reads *Proposed by the AI · check this*. *The eval*: the person's tab
   shows the demo page for the step the assistant asks to look at (a referral, MSG-122091, for step 2; a change
   form, NC-3101-2, for the change of income; else its system's page, for Sophie Harrison, case 1001, on each
   system where the demo has her); reviewed labels are by system and value (`Landlord reference` and
   `Telephone` on Case Manager, `Weekly income` on Benefits and Income Verification, `New weekly income` in a
   message); a binding counts as correct only with that label on a page of that system; values the page doesn't
   show as a label of their own (the tenancy end date on Harbour Homes, the postcode inside Case Manager's address)
   are reported as typed, unbound or bound (wrong) (`scoreValues()`, tested). Tests now: 20 in
   `assistant-tools.test.js`, 42 in `assistant-privacy.test.js`, 10 in `assistant.test.js`, 6 in
   `assistant-sidebar.test.js`, the email part's name and *Keep it* in `procedures-sidebar.test.js`, and two
   assistant checks in Firefox.
9. **Words**: the README (a paragraph on procedures after what a flow is, and one on the assistant), the
   how-it-works page and `REVIEWERS.md`: a procedure is text that only ever becomes a draft flow and adds no
   permission or site; the assistant sees only what the person lets in, every request is checked against it, and
   its notes stay on this computer.

   **As built (phase 9, 2026-12-04).** Words only; no code changed. *README*: the code tree has
   `lib/procedures.js`, `lib/assistant/` and `vendor/aquarium/`; the opening says the assistant previews
   what enters its conversation instead of each request; the demo paragraph has the £885 monthly-rent limit (case
   1013 over it, the review form's rule), the two demo procedures and the shared Harbour Homes note; after *Making a
   flow*, a paragraph on procedures (the kinds, converting with the skill, which takes personal data out, so a
   procedure contains none; `check-procedures`; the JSON Schema served at its `$id`, which the site build copies to
   `dist/site/schemas/`; library and file; drafting by rule with no AI; the panel; `context/` and the 2000 files
   that 1.3.0 and older refuse) and one on the assistant (when it is offered, the two apis, the preview as content
   enters, the ledger and the check on every request, no pictures, its tools and what it never does, nothing kept
   but its notes); *AI gateway* and *Checks and builds* (`pnpm check:procedures`). *`REVIEWERS.md`*: procedures
   (text that only ever becomes a draft flow, no permission, site or approved host) and the assistant (what it
   sees, the ledger and `beforeRequest`, its fetch, no model-written code, notes on this computer); the *Rebuild*
   section already said how `aquarium.js` is made. *`site/reviewers.html`*: the same, plus `vendor/aquarium.js` as
   a generated vendored file beside `transformers.min.js` (its row in the table comes from `SOURCES.tsv`) with how
   to rebuild it byte for byte (`pnpm install --frozen-lockfile`, whose `postinstall` installs aquarium's
   dependencies, then `pnpm vendor`; `BUNDLE.json`; `pnpm check:vendor`). *How it works*
   (`site/how-it-works.html`, and in `site/how-it-works/diagrams.mjs` the range diagram's rows and the
   what-leaves diagram's gateway row and storage box): a section *Starting from a procedure, and the procedure
   assistant*, rows in the choices, parts, other controls, what leaves, what is stored and where-it-is-implemented
   tables, a limit (the check compares text, not meaning), the Firefox coverage, and two glossary entries.
   *`site/privacy.html`*: the gateway row and what is kept on the computer say what the assistant sends and keeps
   (its effective date, 3 December 2026, is left for the owner to change at the release). *Release notes*:
   `amo-metadata.json`'s `release_notes` (the AMO release notes; the GitHub release's are generated) for this
   version: procedures, the assistant, `context/` and 2000 files with 1.3.0 and older refusing them, `equals`
   conditions and lists, `below`/`above`/`equals` rules and a rule with `before` and `after` now checking both; its
   `approval_notes` say what is new for the reviewer. No version is named in them, since the version isn't bumped
   yet. *`open-questions.md`*: the two items this plan answers are out, with a line saying where they went (a
   step's condition on an amount or a date is still not built). *`decision-steps.md`*: `equals` and lists are
   built, and a section on procedures' `decide` (*Decision steps*, above). *Decisions*: the change to *Drafting by
   rule* made in phase 5, before and after. This plan's status line and its entry in `docs/plans/README.md` say it
   is built and in review. *Not done here*: the `aquarium.js` row's link in `SOURCES.tsv` points at
   `tree/v<manifest version>/vendor/aquarium`, which is right once the version is bumped and tagged and 404s
   until then; `/reviewers` on the live site describes the latest published release, so these words reach it
   with the release. Checked: `pnpm test` 775 pass, `pnpm check:lint` 0 errors and the 16 known, `pnpm
   check:demo`, `pnpm check:procedures` (15 procedures, no errors), `node tools/build-site.mjs` and `pnpm
   check:site`, and the site built from this checkout with no releases, so `/reviewers` shows these words.
   *Review fixes (phase 9).* *Test the connection* is described everywhere it was ("Reply with OK.":
   `REVIEWERS.md`, `site/reviewers.html`, `site/setup.html`, `site/privacy.html`, how it works) as also sending one
   fixed tool-calling request unless the assistant is turned off, which the assistant also sends once when first
   opened on a connection never checked (`sidebar/ai-settings.js`, `ensureToolCalling()` in `session.js`); the
   privacy policy's *When* adds the assistant's requests, sent during a conversation the person started and each
   checked. What the assistant's requests carry is said in full: what the person let in, its tools' answers (ids,
   keys, counts, whether a test passed, refusals), listings naming library files and notes, and the model's own
   output; anything else stops the request. `previewBeforeSend()` is the way to the gateway for ✦ requests; the
   assistant's go through `checkRequest()` and `lib/ai/assistant-fetch.js` (README tree, `/reviewers`, how it
   works). The approval notes point to `REVIEWERS.md` in the source archive for rebuilding `aquarium.js`, and to
   `/reviewers` once this version is published. Smaller: a draft reaches caseworkers through the library or as an
   exported file; the release notes say a procedure must not contain personal data (the conversion takes it out,
   Power Loader warns about any a pattern can find) and name the button *✦ Ground it with the assistant*; imported
   procedures, system addresses and notes go in a settings backup; the choices table's locked-down remote AI is
   policy `gateway.enabled: false`. Checks re-run after the fixes, with the same results.


10. **Named after the source** (the owner, 2026-12-05). A new named thing is one more thing to learn. What people
   see is the written procedure and where it came from, named by the library: an organisation whose procedures
   come from an intranet of procedures called, say, *Policies Hub* adds them to its library, and the Build tab
   says **Policies Hub**. (Phase 10 kept a second, internal name for the format and the code; phase 11 retired
   it, so this section describes the result with today's names.)
   - **Sources.** A library groups its procedures by source in folders: `procedures/<source>/<file>.json`.
     `library.json` may name them: `"sources": { "<source>": { "name": "Policies Hub" } }` (optional; checked in
     `lib/library-sync.js`'s manifest check: an object of objects each with a non-empty string `name`, the key a
     safe folder name). A source folder that isn't named there is shown by its folder name. A procedure directly
     under `procedures/` has no source, as does one imported from a file. `indexLibrary()` gives each library
     procedure its `source` (`{ id, name }` or `null`); a library with no `sources` and flat `procedures/` is
     indexed as before.
   - **The tab.** The Build tab (internally still `procedures`) is named after the source when every library
     procedure comes from one source and none is imported; otherwise it is **Procedures**. In the tab, library
     procedures are grouped under their source's name (those with no source under *Procedures*, or ungrouped when
     they are the only kind), and imported ones under *On this computer* as now. Search covers all of them.
   - **Words in the extension.** Every word a person sees says *procedure* (or the source's name): *Import a procedure…*, *Search procedures*, *Make a flow from this procedure*, the empty states,
     the panel beside a flow, the warnings `validateProcedure()` and drafting write (*The procedure has no step
     that…*), notifications, diagnostics a person reads, settings and backups. The assistant is **✦ Assistant**
     (its button stays *✦ Ground it with the assistant*), and the AI settings say *the assistant*. Its prompt
     (`prompts/assistant.md`, and anything else of the AI's that a person may see echoed, such as tool
     descriptions and what the session shows it starts from) calls it *the procedure*, or by its source's name when
     it has one. Accessible names and `data-key`s follow the visible words where they are
     words; `data-key`s that are ids may stay.
   - **Words outside it.** The user-facing pages (`site/how-it-works.html` and its diagrams, `site/setup.html`,
     `site/privacy.html`, `site/reviewers.html`'s plain-language parts) and the release notes say *procedure* and
     explain that the tab is named after the library's source; where a page describes the file format for
     maintainers it says *procedure file*. The conversion skill says where converted files go (`procedures/<source>/`) and how to name the source in
     `library.json`.
   - **The demo.** The demo library's procedures move to `demo/library/procedures/<source>/` with a fictional
     source name in its `library.json` (Northshire Council's procedures, for example *Northshire Handbook*), so
     the demo's tab shows that name. No real system's name goes in the repository.
   - **Tests.** Unit tests for the manifest's `sources`, `indexLibrary()`'s `source`, the tab's name in each case
     (one source; two; none; imports present), and the words; the Firefox checks find the tab and controls by
     their new names; the assistant eval's expectations follow the prompt.

   **As built (phase 10, 2026-12-05).** *Sources*: `validateManifest()` in `lib/library-sync.js` checks an
   optional `sources`: an object whose keys are a folder (`SOURCE_FOLDER`, 1 to 40 letters, digits, `-` or `_`,
   starting with a letter or digit) and whose values are objects with a non-empty `name` of at most 40 characters
   (`MAX_SOURCE_NAME`, as it is a tab's label); anything else refuses the manifest, as any bad entry does.
   `sourceOf(path, manifest)` in `lib/library.js` gives a library procedure's `source`: the first folder under
   `procedures/` (deeper folders are only the source's own organisation), named by `sources` (trimmed) or else by
   the folder itself; `null` directly under `procedures/`. *The tab*: `tabName(library, imported)` and
   `bySource()` in `lib/procedures.js`, `PROCEDURES`; `proceduresTabName()` in `sidebar/procedures.js` names the
   Build tab (`sidebar.js`) and the tab's heading. The source's name when every library procedure has the same
   source and none is imported; *Procedures* with two sources, with some or all without a source (a flat
   `procedures/`), with none at all, and whenever one is imported. In the tab the library's are listed under
   *From your library* as before when none has a source; when any has one, each source is a group under its name
   (sources in order of their names, those with none last under *Procedures*), each heading with the commit, and a
   search that empties a group says *None of these match*. A procedure's own view shows its summary and what it
   says throughout (`intro`), with no line on where it came from, and asks nothing about its systems: the
   assistant asks where a system is as it first needs it (`set_system`), and the person confirms an address
   this computer remembers before it is used. *✦ Make a flow from this procedure* is a ✦ action: it drafts the
   flow by rule, opens it and starts the assistant on it at once. When the assistant isn't offered the button is
   off and says why (*Open Settings* when that's where it is fixed), with *make the draft without the assistant*.
   *Words*: every string a person reads says *procedure* (*Import a procedure…*,
   *Search procedures*, *Make a flow from this procedure*, *← All procedures*, the *Procedure* pill, *From the
   procedure …* in the panel and the flows list, the empty states, the skipped notice, the library page and
   diagnostics, *Settings*' backup line, `validateProcedure()`'s errors and warnings, drafting's notes, import's
   and removal's messages, `validateFlow()`'s *n procedure steps aren't in the flow yet*, the ✦ requests' part
   *Procedure steps for this page* and the words of `prompts/profile.md` and `prompts/flow-form.md` about it). The
   pane is *✦ Assistant*; the AI settings, the policy-off text and *Test the connection* say *the assistant*.
   *The assistant's words*: its prompt calls it the procedure, or by its source's name when it has one, and says
   the person knows it by no other name; its read-only file is `/procedure/procedure.md`; `procedureText()` heads it `#
   <name> (procedure <id>, version …, from <source>)`, the source looked up in the library by id for a flow made
   from the library's copy; the start preview's title and part, `flowView()`'s *Where each procedure step is*, the
   tool descriptions and refusals say procedure. *Tool names* stay as they are: none of them says procedure
   (`place_step`, `merge_pages`, `split_page`, `set_system`, `look_at_tab`, `bind_value`, `mark_typed`,
   `make_template`, `set_rule`, `set_condition`, `ask_user`, and aquarium's file tools), and the only place one
   is shown is the pane's *… didn't work* line after a failure. *Outside the
   extension*: the demo's procedures are in `demo/library/procedures/northshire-handbook/`, named *Northshire
   Handbook* in `library.json` (`tools/build-demo-library.mjs` writes `sources`, also for the site's copy), and
   its Harbour Homes note says *the assistant* and *procedure*. `site/how-it-works.html` (its section is now
   `#procedures`, *Starting from a written procedure, and the assistant*, and says how the tab is named),
   `site/how-it-works/diagrams.mjs`, the policy-key rows in `tools/how-it-works.mjs`, `site/privacy.html`,
   `site/setup.html`, `site/reviewers.html` and the release and approval notes say procedure and *the
   assistant*; the release notes tell maintainers
   about `procedures/<source>/` and `sources`. The README says how sources name the tab; `REVIEWERS.md` and `docs/organisation-builds.md` say
   *the assistant*; `tools/policy.mjs explain` says *the assistant* and *Procedures*. The conversion skill has a
   *Publishing* section: `procedures/<source>/<id>.json` and `sources` in `library.json`. *Tests*: manifest `sources` (`library-sync.test.js`), `source` from `indexLibrary()` and
   `sourceOf()` (`library.test.js`), `tabName()` in each case and `bySource()` (`procedures.test.js`); in jsdom, the tab and heading named *Northshire Handbook* with
   the demo library, *Procedures* once one is imported and with no library, the group headings; the pane's title and the start preview naming the source
   (`assistant-sidebar.test.js`); the skill's `sources` example is a valid manifest's. The
   Firefox checks find the tab as *Northshire Handbook*, then *Procedures* while a file is imported, and check
   the assistant's title and its preview. Checked: `pnpm test` 781 pass, `pnpm check:lint` 0 errors and the 16
   known, `pnpm check:demo`, `pnpm check:procedures` (15 procedures, no errors), `node tools/build-site.mjs` and
   `pnpm check:site`; the Firefox suite run directly on the working tree, headless (`tools/ci-local.sh` tests
   only a commit), 45 of 45 on Firefox 153.8.0esr and 161.0.1. *Review fixes (phase 10).* `SOURCE_FOLDER`,
   `MAX_SOURCE_NAME` and `sourceName()` are in `lib/library.js`, and `sourceOf()` applies the manifest check's
   rules to a held set too (one synced by an older version): a folder that isn't a source's folder is no source,
   and a name it can't use falls back to the folder's; `sourcesErrors()` also refuses two sources with one name
   (trimmed, any case), and the skill says to name every source folder in `sources`. Tests: those rules on a held
   set, a sync refusing bad `sources` and keeping the held set, the flat library (one *From your library* list,
   tab *Procedures*) and the mixed one (the source's group, then `proc-ungrouped` under *Procedures*). `renderProcedures`
   passes its list to `proceduresTabName()`. The plan's mount table and *As built (phase 8)* name
   `/procedure/procedure.md`. Checked again: `pnpm test` 785 pass, lint, demo, procedures, and the Firefox suite 45 of
   45 on both.

11. **One name** (the owner, 2026-12-08). Two names for one thing confused more than they helped, so the internal
   name went and *procedure*, the word people already saw, is the only one: in the code, the file format, the
   library, storage, the skill and the docs. Nothing had been released with the old name, so nothing is migrated.

   **As built (phase 11, 2026-12-08).** The format is `powerloader-procedure/1` (its JSON Schema
   `powerloader-procedure-1.schema.json`), under `procedures/<source>/` in a library; storage keys `procedures` and
   `procedureSystems`; a flow's link is `flow.procedure`; `lib/procedures.js`, `sidebar/procedures.js`;
   the assistant's code is `lib/assistant/` and its prompt `prompts/assistant.md`; `data-key`s start `proc-`; the
   skill is `procedure-convert`, its eval `tests/tools/procedure-convert-eval.mjs` and the assistant's
   `tests/tools/assistant-eval.mjs`; fixtures are in `fixtures/procedures/`, with the written procedures the skill
   converts in `fixtures/procedures/sources/`; `pnpm check:procedures`. The checks that no word a person saw or
   the model was sent said the internal name, and the eval's count of the model's messages saying it, went with
   it. Where both a written procedure and its file are meant, the file is a *procedure file*.

12. **Starting a flow** (the owner, 2026-12-09). The assistant was only offered on a flow drafted from a procedure,
   so a flow started from nothing had no way to it. *New flow* now opens numbered steps in place of the list of
   flows (`sidebar/start-flow.js`, `.pl-stepper` in `sidebar.css`): every step is listed with its number in a
   circle, the step in hand blue and open, those done green with what was chosen and *Change*, those to come grey.
   *Cancel* goes back to the list.
   1. **Start from your library?**, only when there is something to start from. *Written procedures* and *Library
      forms* are folded to a line each with their count, and each list shows five at a time with *Previous* and
      *Next*. *Written procedures*: every procedure under where it comes from (its source, *Imported on this
      computer*); *✦ Use this* is *Make a flow from this procedure* and starts the assistant (a plain *Use this*,
      drafted without the assistant, when it isn't offered, saying why). *Library forms*: each form, *Use this*
      copying it with its templates, as the *Make a flow from a library form* card on the list did (the card is
      gone: one place starts a flow). A box narrows the lists past eight, opening them. With procedures only, the
      title names their sources (`startLabel()`: *Start from a procedure in Ocelot or Leopard?*). *Continue without
      a procedure* (*without a form*, with forms only) goes on.
   New flow with a case open asks first, before any step: *Keep the case*, *Go to the case* (to finish it), or
   *Discard it…* (the case's own Discard dialog, then step 1). Nothing then stops half way for an open case.
   2. **Name the flow**, then *How do you want to build it?*: *✦ Describe it to the assistant* (once named; when the
      assistant isn't offered it says why, with *Open Settings* where that fixes it) or *Build it manually* (an
      empty flow with the name, as *New flow* made before).
   3. **✦ Describe it to the assistant**: *How is the work done?* (a few points will do), then *✦ Start the
      assistant*: the flow is made with the name and the description as its guidance, and the assistant starts on
      it (2026-12-11, below: it once went to a one-shot ✦ request that drafted the steps for the person to check,
      refused whole for one malformed step).

   Steps 2 and 3 never say *procedure*: the person asked for a flow. A flow from a description says *Steps from your
   description* in its panel and the assistant's pane. A flow file carries no copy of a procedure, and a described
   one is in no library, so the panel offers *Save these steps as a procedure file*. The existing ✦ requests don't
   change.

13. **The assistant on every flow** (the owner, 2026-12-11). The *✦ Assistant* tab is on every flow in Build,
   however it was made (from a procedure, described, built manually, copied from a library form, imported), unless
   the organisation has turned the assistant off or a case is open; where it can't start (the ✦ Remote AI off) the
   tab says why. On a flow with no procedure the start is the flow's name, the person's guidance if any and the flow
   as it is (*Help me build this flow…*), and the assistant asks what it needs with `ask_user`, then writes the
   steps itself with a tool of its own, `write_steps` (`writeSteps()` in `lib/assistant/tools.js`): the same shape
   as a procedure file's systems, values and steps, made a procedure by `procedureFromAnswer()` (`from: described`)
   and checked by `validateProcedure()`. A refusal names each problem for the assistant to fix, so a note of
   several values or a check with no constant costs a turn, not the flow. While nothing of the flow is made (its
   pages as the steps drafted them, or blank), the flow is drafted from the steps again, keeping its id, name and
   the person's guidance; once a page is made, every step and value written before must be kept and new ones are
   placed as any step not in the flow is (`procedure-missing`). A flow from a library's or a file's procedure is
   refused: those steps are the organisation's. From then on every other tool works as on a procedure's draft, and
   `/procedure/procedure.md` is the steps as the flow has them (so *Undo* takes them back too). The one-shot
   ✦ request (`procedure`, `prompts/procedure-from-description.md`) is gone. On such a flow the assistant also
   writes its emails' words (the owner, 2026-12-11): an email page's file has `email: { subject, body }`, a write
   being `write_email` (`writeEmail()`): {ref} and the flow's field keys only, each part marked *Set by the
   assistant · check this* until the person keeps or edits it; a part the person wrote is theirs. A recipient it
   writes is only {key} of an email address field (the client's own, `{email}`); any address is typed by the person
   (`ask_user` with `answerTo`), so no address reaches the model. The prompt has it check each email's content
   and never leave an answer vague ("the client's details": which values?). `pnpm drive:assistant
   rent-support-review --start described|empty|both` drives it end to end on the demo with no procedure.

## Decisions

The owner's, 2026-12-03 and 2026-12-04:

- The name is **procedure**, for people, in Power Loader's code and for the file format (2026-12-08, phase 11,
  replacing a separate internal name). The Build tab is named after the library's source (or *Procedures*), and
  the assistant is *✦ Assistant* (2026-12-05, phase 10).
- The kinds are `visit`, `read`, `note`, `check`, `decide`, `fill`, `email` and `other`, with room to add more as
  real procedures are converted (*Adding kinds later*).
- A decision has two or more answers, not only yes and no.
- Procedures come from the forms library, under `procedures/`, and a library without them works as before. There
  are no separate catalogues.
- A procedure can also be imported from a file, as a flow can.
- Power Loader has no way to make or edit a procedure. Procedures are converted from where an organisation's
  procedures are kept; writing the JSON by hand is possible, but nothing in the extension helps with it.
- Structuring is done by the conversion, outside the extension; the conversion can't see the systems and knows
  only the procedure's words. The AI in Power Loader is for what needs the person and their systems: grounding.
- The in-tool AI is an agent on the aquarium harness, with notes kept on this computer and context that can be
  added to (the library's `context/`).
- Conversion is helped by a repo skill.
- Three stages: the conversion structures a written procedure into a procedure file offline (words only); drafting turns
  the procedure into a flow on the device, by rule; the assistant and the person ground it. The person starts in
  grounding.
- aquarium is the owner's own software; its licence is not a concern. It is a subtree at `vendor/aquarium/`,
  changed here when needed and contributed back from this repository (*Changing aquarium*). The owner accepts
  that this publishes aquarium's source in Power Loader's public repository.
- The building agent may commit and push to `procedures` and open the pull request. The owner reviews the pull
  request; the agent never merges it.
- What this plan once left for the owner to review during the build (fixture drafts, converted procedures) is
  reviewed by an independent subagent instead; the owner is asked only about what needs a decision
  (*Resuming this work*, *When to ask the owner*).
- The organisation's gateway offers chat completions and an Anthropic-compatible Messages API, with tool calling.
- The tests are as thorough as *Tests* sets out.
- It is built as one pull request, with a commit or more per phase.
- **The demo procedures use every feature of the format and of drafting** (2026-12-04), so the demo shows each
  one; the demo procedure states a monthly-rent limit (£885) that drafts a rule (item 5b).
- **The AI may propose conditions** (2026-12-04, replacing "no ✦ request sets conditions"): the person stays in
  control and is responsible for reviewing them, as for anything else the AI drafts. So the assistant has
  `set_condition`, and the existing ✦ *Write the steps from the guidance* (`askSteps()`, `prompts/flow-steps.md`),
  which already sets `missing`/`present`, may also propose `equals` and lists (with phase 5). Neither replaces a
  condition the person set; drafting by rule still takes conditions from the procedure's paths.
- **Context notes are in the library's one `files` list** (2026-12-04): `.md` and `.txt` files are allowed in
  `library.json`'s `files`, only under `context/`, beside the JSON files, and a manifest may list up to 2000
  files; there is no separate list. Versions 1.3.0 and older refuse such a manifest, so the release notes tell
  libraries to add `context/` (or grow past 500 files) only once their installs have this version.
- **A procedure must not contain personal data** (2026-12-04): so its words need no privacy scan or preview when
  a ✦ request sends them. The conversion skill finds and takes out names of real people, National Insurance
  numbers, case references, addresses, phone numbers and personal email addresses (a team's or role's address
  may stay) and lists each removal in its report; `validateProcedure()` warns about what a pattern can see,
  whatever made the file.

- **Drafting by rule, as changed while it was built** (2026-12-04, phase 5; *Drafting by rule* says the rules as
  they are now). A `decide`'s question: before, on the page of the nearest step before it at its path, else the
  first page; now on the nearest earlier page at its path or a page of its own at that path, never a later page (its
  answers' pages come first). A `check`'s rule: before, on every form that fills its value; now only on forms at the
  check's path or inside it (a form on another branch isn't the one it is for). An `other` step: before, on the page
  of the nearest step before it at its path (or after it, for a first step); now the same but never across a
  decision at its path, and with neither, a page of its own.
- **Decisions nest 10 deep, and a step has up to 10 conditions** (2026-12-10, both were 5): real procedures
  nest deeper than 5. A page drafted under n decisions gets n conditions, so the two limits move together. 1.5.0
  was held back for this and 1.5.1 released in its place, so 1.4.1 and older refuse only a deeper procedure or a
  flow with more conditions, each on its own, and the rest of the library still loads: the library format is
  unchanged.

Made in this plan, for the owner to change:

- Privacy moves from previewing each request to previewing what enters the conversation, with every request
  checked against what was let in (*Privacy*). This needs `beforeRequest` in aquarium.
- Value ids are field keys.
- A procedure says nothing about pages or screens; drafting groups steps by rule and the assistant or person
  merges and splits pages on the real system (2026-12-04, after `screens` was proposed and turned down: the
  conversion can't see the systems either).
- The assistant keeps no conversation: closing it, or the sidebar, ends it; only its notes last, and what it changed
  in the flow. A sidebar that closed mid-conversation says so when it opens again and offers *✦ Carry on with the
  assistant*: a new conversation, told that an earlier one ended and that the draft holds its changes (2026-12-08;
  keeping the conversation in `storage.session` was turned down, as its ref map holds real values).
- The AI works while a flow is being made, never while a case runs.
- Drafting by rule always comes first, so a procedure is useful with the remote AI off, and phase 6 is a useful
  stopping point.
- Neither the assistant nor any ✦ request sets addresses (only the person does), selectors (only the template
  requests and the page test), or the roles that read by themselves (`scan`, `fetch`). Conditions the AI may
  propose (see *Decisions*, 2026-12-04).
- Notes are shared only by a maintainer copying them into the library; there is no upload.
- This plan answers two items in `open-questions.md`: *more than one condition on a step, or a condition on an
  amount* (phase 1), and *a later interactive assistant that chooses its own tools* (the assistant:
  bounded Power Loader tools only, no model-written code, aquarium's `js` off). Move them out of that file when
  the pull request is opened.

## Not in this version

- Turning a flow back into a procedure.
- Running the conversion of a written procedure inside the extension (a description is written as one by the
  ✦ request when a flow is started, phase 12).
- Any AI or procedure while a case runs.
- The assistant navigating, clicking or typing in a tab.
- Keeping or resuming assistant conversations.
- Loops ("repeat for each payslip"): written as `other` until real procedures show how they should work.

## Progress

| # | Phase | Status | Commit |
|---|---|---|---|
| 0 | aquarium subtree and its `beforeRequest` hook (*Changing aquarium*) | done; merged upstream | `1bce45c` (the hook, sent upstream), `1dddeae`, `1b07a28` (the subtree at `vendor/aquarium`) |
| 1 | Conditions on a value, lists of conditions, amount and equals rules | done | `7784b62` |
| 2 | The format | done | `a9b81e2` |
| 3 | The conversion skill | done | `1f45da0` |
| 4 | The library and import | done | `b3e7108` |
| 5 | Drafting by rule | done | `0e020d9` |
| 5b | The demo procedures use every feature (owner, 2026-12-04), with a stated monthly-rent limit | done | `431074f` |
| 6 | The sidebar | done | `72f688f`; fixes `248cb60`, `08c13ee` |
| 7 | aquarium in the extension | done | `af2a19c` (aquarium `66afaa4`; its dependencies `e3d4633`, both sent upstream as `pl/host-fetch`, aquarium PR #6); licences `44cecd0` |
| 8 | The assistant | done | `33c96d4` |
| 9 | Words | done | `c31ea68`; Firefox check `b9aa379` |
| 10 | Named after the source (owner, 2026-12-05) | done | `9c5bfdf`; evals and their token count, the next commit |
| 12 | Starting a flow: numbered steps; a procedure or a library form, or skip; then ✦ describe it or build it manually (owner, 2026-12-09) | done | `0086f19` (#21) |
| 13 | The assistant's pane (owner, 2026-12-09): GOV.UK questions with *Something else*, Markdown, `offer_review`, no toasts for its work, no page outlines under its tab, *Flow builder*; procedure words never cut or on a button; page names to 80 and `name_page`; pages in parts with `read_page`; the conversation measured and trimmed | done | `0086f19` (#21) |

## Resuming this work

For an agent picking this up with no other context. Read the whole plan first; this section only says how to run
it.

**The owner's standing instructions**

- One pull request for all of it, squash-merged to `main`, with a commit or more per phase (*How to build it*).
  Work on one branch, made from `origin/main` at `2c11495` (1.3.0). It has no upstream set: never
  push to `main`.
- Commit and push to that branch, and open the pull request (a draft until phase 9, then ready for review). The
  owner reviews it; never merge it. Never rebase, reset or force-push.
- Before the pull request: `tools/ci-local.sh` green, on Node 24.19.0 (`nvm use 24.19.0`; the machine's default
  is newer). Keep tests headless.
- No names of the owner's employer or its internal systems anywhere in the repository: say "an intranet of
  procedures", "the organisation's gateway". Demo and fixture content is fictional (Northshire Council, Case
  Manager, Harbour Homes), as `CONTRIBUTING.md` requires. Raw procedures are never committed.
- Third-party code is vendored unmodified with its licence (`tools/vendor.mjs`); packages younger than 7 days are
  refused (`CONTRIBUTING.md`). aquarium is the owner's own and is changed in its subtree (*Changing aquarium*).
- Fixtures whose expected output a person would review (`drafts/`, the demo procedures, `procedures/`' reviewed
  procedures) are written by the implementing agent and **reviewed by a different subagent** against this plan,
  case by case, before the phase is committed: never regenerated to make a test pass. The reviewer is given the
  plan's rules and the fixture, not the implementer's reasoning.

**Where to start:** phase 1. It touches only flows (`lib/journey.js`, `lib/flows.js`, `lib/fields.js`, the step
editor in `sidebar/flows.js` around `setStepWhen`) and is useful on its own.

**The loop.** The owner's `orchestrate-subagents` skill runs exactly this, if it is available: for each phase,
one fresh agent implements it (no commit); a different fresh agent reviews the uncommitted diff, read-only,
against this plan; findings are decided from *Decisions*; the orchestrator runs the verification below itself,
updates *Progress* and adds an *As built* note under the phase, then commits if allowed. Without the skill, do the
same by hand. Phases 7 and 8 each warrant a security review of the diff as well (`/security-review`), since they
add a dependency and a new path to the AI.

**When to ask the owner.** Keep going without asking, and ask only for: a change to a decision in *Decisions*;
anything that changes scope or what Power Loader promises about privacy; a review finding rated HIGH that can't be
fixed within the plan; something only the owner can do (access, credentials, merging upstream). Collect these
and ask them together, with what you recommend. Everything else is decided from the plan, and recorded under the
phase's *As built*.

**What every implementing prompt carries:** the phase's number and its paragraph in *How to build it*; the
sections it names; *Decisions*; the standing instructions above; "check the code named before changing it, it
may have moved"; "add a test for every rule you implement, and run the phase's tests and `pnpm test`"; "don't
commit".

**Verification, and the baselines on 2026-12-04** (`pnpm test` and lint at `2c11495`, the rest at phase 0's end)

| Command | Baseline |
|---|---|
| `pnpm test` | 528 tests, 528 pass |
| `pnpm lint:ext` / `pnpm check:lint` | 0 errors, 0 notices, 16 warnings, all in `tools/lint-baseline.json` (vendored code) |
| `pnpm check:demo` | clean |
| `pnpm test:firefox` | 39 checks, 39 pass (ESR and latest, through `tools/ci-local.sh`) |
| `pnpm --dir vendor/aquarium typecheck` / `test` | clean / 250 tests, 250 pass (install there first with `pnpm install --frozen-lockfile`) |
| `tools/ci-local.sh` | all 14 jobs pass at phase 0's end (`f9a254e`); run before every push, as `CONTRIBUTING.md` asks |

**Known flaky checks.** In `firefox-latest`, *Build a two-page flow on real pages…* and *Mend a flow from a case…*
time out now and then (twice in about 8 runs, 2026-12-04, at phases 4 and 5; both passed on re-run, and ESR
passed). Re-run `tools/ci-local.sh --only firefox-latest --force` once before suspecting a change; a follow-up
should find the cause.

**Machine state.** `pnpm demo` serves the demo systems on port 8787, which `pnpm start:firefox` and the Firefox
suite use; stop only servers you started. aquarium is changed only in `vendor/aquarium/` here, never in
another checkout; `vendor/aquarium/node_modules` is installed there and ignored by git.

**Waiting on the owner**

1. Merging aquarium branches the build sends upstream (*Changing aquarium*): `pl/host-fetch` (aquarium PR #6, the
   host's `fetch`, the release age and the dependency updates). Phases 1 to 10 aren't blocked by it.
2. Nothing for the evals: every test in CI uses the fake gateway (`tests/tools/firefox-suite.mjs`, scripted, no
   real model), and the two opt-in evals use whichever provider the developer has set up (*Evals*): on the
   owner's machine, the Claude API with their key. The organisation's gateway, which has tool calling, works too,
   as `EVAL_PROVIDER=custom`.
