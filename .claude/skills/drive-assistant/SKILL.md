---
name: drive-assistant
description: Run the ✦ Assistant end to end in a real Firefox on a demo procedure (Rent support review, Change of circumstances, or Rent arrears recovery grounded one route at a time over several cases) with real AI, a model playing the caseworker, then check every page it made was tested and run a case through the flow. Use when asked to re-run, replay or watch the assistant build a flow, to check a change to the assistant, its prompt, the privacy boundary or drafting still gives a working flow, or to show it working hands off in Firefox's sidebar. Not a CI test, and not the offline evals (pnpm eval:assistant).
---

# Driving the assistant end to end

`pnpm drive:assistant` (`tests/tools/assistant-drive.mjs`) does what a person does with the assistant: it makes a
flow from a demo procedure with **no system addresses known**, and for each thing the assistant asks it
- **Open a page** opens the page from the scenario's list that a model, playing the caseworker, picks, and clicks
  *It's open*; on a system's first page the card says the tab also tells the assistant where the system is, and
  that is counted as a system asked;
- **a question** answers with an option or in words, from the scenario's facts;
- **Check what the assistant will read** (a page it would read, highlighted on the page itself, with the pane's
  card) lets it in, noting what was redacted and what was sent as written; a page that changed after it was read
  is let in from *Show the exact text*;
- **a preview dialog** sends it, noting what was redacted and what wasn't.

When the assistant stops, it checks every page to clip and form to fill is made and tested OK and that the flow
builder's checks list no problem and no warning, then runs a case through the flow on a different case from the
one it was built on: it clips each page, fills the form, submits it as the caseworker would and clips the
reference off its confirmation screen, compares each value clipped and each box filled with the demo's own record
of that case, and checks the email holds the values it should and can open. It writes a report per procedure
(`<procedure>.md` and `.json`), what the build cost (`<procedure>.metrics.json`), and the conversation as the
model had it, to read a run back (`<procedure>.trace.json`: what passed the privacy check, never the page itself), and exits
1 when anything failed. The goal is a report with no problems: a flow made 100% from the procedure that works on a
real case.

The answers vary from run to run (two models), so this is never a CI test. Treat a failure as something to look
at, and run it again before calling it a regression.

## Before

- A provider's key in the environment or `.env.eval` (as for the evals; the same provider `tools/try-local.sh`
  gives the assistant: `POWERLOADER_AI_PROVIDER`, else the first of Anthropic, OpenRouter, OpenAI).
- Port 8787 free, or serving this checkout's demo (`tools/try-local.sh` or `pnpm demo` already running is used
  as it is). A server from another checkout (another worktree, another agent's run) is refused, not used: give
  this run another port with `--demo-port n` (the demo and the copy of the extension have every address moved
  there, as `tools/try-local.sh --port` does), or wait for it to stop; never stop someone else's. Port 8799 free (the driver's own, which the sidebar's bridge
  polls), or give another with `--port`.
  A driver that started the demo server leaves it running while another driver is.
- Firefox with WebGPU: the on-device privacy model must be ready before anything is sent. It runs headless
  (headless Firefox still uses the graphics card), unless `--watch` or `--headful`.
- Each run uses a fresh profile and a copy of the extension in a temporary folder: the working copy is never
  changed. The copy differs from the extension only in its background (try-local's set-up), a bridge script
  in the sidebar, the sidebar taking the browser window it works on from its address (for its background tab),
  and, with `--watch`, the sidebar opening as it is installed (`open_at_install`). The sidebar's copy also keeps the
  assistant's session where the bridge reads what it cost.

## Run

```sh
pnpm drive:assistant                                   # both procedures, report folder printed at the end
pnpm drive:assistant rent-support-review --no-case     # one procedure, the flow only
pnpm drive:assistant change-of-circumstances --watch   # see it: Firefox's own sidebar, paced
pnpm drive:assistant change-of-circumstances --runs 3 --out /tmp/before   # three runs: run-1/, run-2/, run-3/
pnpm drive:assistant arrears-recovery                  # several cases, one route at a time (about 10 minutes)
pnpm drive:assistant arrears-chase                     # a procedure that goes back: cases going round again
pnpm drive:assistant council-tax-support               # a two-page form of awkward boxes (date parts, a combobox…)
pnpm drive:assistant arrears-chase --demo-port 8793 --port 8803   # beside another checkout's demo on 8787
node tests/tools/assistant-drive-compare.mjs /tmp/before /tmp/after       # two sets of runs compared
```

### Without the procedure

`--start described|empty|both` makes the same flow with no procedure, from the scenario's `withoutProcedure`
(only `rent-support-review.json` has one): its `name`, the `outline` the caseworker types (a few numbered points,
as a person would type by hand, never the procedure) and `facts` (what they know of the work, in place of the facts
that name the procedure). `described` is New flow → the name → ✦ Describe it to the assistant → the outline →
✦ Start the assistant; `empty` is New flow → the name → Build it manually → the flow's ✦ Assistant tab → ✦ Start
the assistant. Either way the assistant asks, writes the steps (`write_steps`), then grounds them as usual; the
report has the steps it wrote. The case run is the same
case, compared by value, not field key, as the flow names its fields its own way. Reports are
`rent-support-review.<start>.md`; the outline and the steps drafted from it are in them.

`--watch` shows Firefox's own sidebar, as when it is opened from Firefox's sidebar menu, pauses between actions
(`--pace ms` changes it) and leaves Firefox open at the end until it is closed or Ctrl+C is pressed. Started in
the background (from Claude Code), tell the person to close Firefox when they have looked, or stop the task. Without it, the sidebar is a background tab and the window can be
left alone. Each procedure takes 10 to 25 minutes.

## Read the report

- **Problems** first: a page not made or a test that failed (with each field's error), a check the flow builder
  lists (`Check: problem` or `Check: warning`), a case page that clipped fewer values than its template has or a
  value that isn't the demo's, a form box empty or not the demo's value, a confirmation screen with no
  reference, an email that can't open or lacks a value, the assistant not finishing, an
  unexpected dialog, errors in the sidebar.
- **The flow builder's checks**: what the assistant left. It reads them in `/flow/flow.md` and should clear every
  one its tools can and name the rest; a warning nobody can clear (one the procedure itself causes, such as a
  value it reads and never uses) is the procedure's to fix.
- **What the caseworker answered**: each request and the decision. A wrong decision (the wrong page, a
  needless skip) is the scenario's fault before it is the assistant's: improve the facts or the pages' words.
- **What was sent to the AI**: each preview, its redaction count and anything left unredacted. A label or
  heading redacted is the known over-redaction; a person's value unredacted is a privacy bug.
- **Check these**: the flow's own notes (emails to fill in by hand are expected).
- **What it cost** (and `<procedure>.metrics.json`): the assistant's model requests; input tokens, with cached
  input and cache writes counted apart; the largest and median context; tool calls by name, refused ones and file
  tool calls by top folder; what the person was asked (previews, systems, pages to open, questions); minutes, and
  the assistant's own minutes without the person's time; the models, the commit and a hash of the prompt. Names,
  paths and numbers only: never what was said.

## Compare two sets of runs

`--runs n` runs each procedure n times, one after another, into `<out>/run-1/`… Run each set with the same
models, pinned in `.env.eval`: `POWERLOADER_AI_PROVIDER` and `POWERLOADER_AI_MODEL` (the assistant's, as
`tools/try-local-ai.mjs` reads them), `EVAL_PROVIDER` and `EVAL_MODEL` (the caseworker's), and nothing else using
ports 8787 and 8799.
`tests/tools/assistant-drive-compare.mjs <before> <after>` prints, per procedure, each metric's median and range
for each set and the change in the median; ≈ marks a change where each median lies inside the other's range
(no difference, with this few runs). Three runs a side tell a large difference, not a small one.

## Scenarios

`tests/tools/assistant-drive/scenarios/<procedure>.json`: `facts` (what the caseworker knows, said plainly),
`pages` (every page the caseworker may open: `url` under http://localhost:8787/demo/, `about`, and `then`, links
or buttons clicked after it opens, such as a closed section; with `from`, the page opened first, whose `then`
leads to `url`, such as a form's confirmation screen), and `case` (`start`, the pages to `clip` in order,
the case's `no` and what it should give, `expect`: each value's key and its path in the demo's record of the case
(`buildData()` in `tools/build-demo-systems.mjs`, such as `person.dob`, or a list of paths joined with spaces, such as a whole name), the `form` to fill: the case page it
is opened `from`, its `link`, the boxes it should fill `atLeast`, and `boxes`: each box's label and the value it
should hold: a key, a part of one for a box that takes only that part (`dob.day`, `dob.month`, `dob.year`,
`tenantName.first`, `tenantName.last`, `monthlyRent.pounds`), or `=words`, the box's value exactly (a radio's or
checkbox's value when chosen); `yourself`: boxes, by the same specs, that Power Loader should leave empty for the
caseworker (whole pounds, and the case's value has pence), which the caseworker then types; and, for a form of more than one page, `next`: the `button` that shows the next page
(Continue), then its own `atLeast`, `boxes`, `yourself` and `next`, each page filled as it is on screen; `submit`: the form's `button`, which the caseworker clicks, the `ref` pattern the confirmation screen
shows and the value it goes `into`, clipped there; and `email`: the values it `has`, which it must hold and be
ready to open in an email app; with more than one email in the flow, it is the one that names them all).
Build on one case and run the case on another, so a template that only fits the first fails. A new procedure
needs a scenario; the demo's pages are made by `tools/build-demo-systems.mjs` (`demo/cm`, `biv`, `harbour`,
`messages`), so look at them for addresses and words.

A scenario with `cases` (`arrears-recovery.json`) grounds a deep procedure one route at a time
(`docs/plans/per-case-grounding.md`): it makes the flow and closes the assistant, then, case by case, starts the
case (`no`) and works its steps on the Case tab, answering each decision where the step asks it from the case's
`answers` (keyed by the procedure's step ids). At *No automation for this case from here yet* a case with `do:
"ground"` presses *✦ Ground this route with this case*, converses with the assistant from that case's own `pages`
and the `facts`, goes back to the case and checks its route is grounded; one with `do: "alone"` carries on alone,
typing its `types` where a step asks for them. Then every case runs again with no AI: clipping each page made on
its own page, a grounded case meets no step by hand, and the one carried on alone still does. A step clipped
three times without being done stops the run, saying which template clipped and which the step wants. The report
lists each case (with its conversation's cost), the reruns' clips, and any note rewritten from an earlier case and
kept; `<procedure>.json` holds the flow as it was at the end.

`arrears-chase.json` is the same for a procedure that goes back (`docs/plans/procedure-loops.md`). A case's answer
may be a list, one for each time the decision is asked: at a step that goes back the driver presses *Go back to …*
(*Carry on* after the most rounds) and the next round's answers are used. Its route is its last round's answers.
A page clipped again is counted per round.

When a procedure's systems or demo pages change, update its scenario in the same change.
