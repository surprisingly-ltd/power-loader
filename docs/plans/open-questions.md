# Open questions and unfinished ideas

Collected on 2026-11-26, when the plans for finished work were taken out of this folder. Each item says which plan it came from. Nothing here is scheduled; it is here so it isn't lost.

**Reading a plan that has gone.** Sixteen plans were deleted in the commit after `12c922a`. Each is still in the history:

    git show 12c922a:docs/plans/<name>.md

All of them except `power-loader-open-source.md` (which was never published) are also in the public repository at the tag `v1.1.0`.

Two ideas once set aside here were taken up by `blueprints.md` (2026-12-04) and are no longer listed: *more than one condition on a step, or a condition on an amount* (built as lists of up to 5 conditions, a condition that a choice has a given answer, and `below`/`above` rules on amounts; a step's condition on an amount or a date is still not built), and *a later interactive assistant that chooses its own tools* (built as the blueprint assistant: Power Loader's own bounded tools only, no model-written code, aquarium's `js` off).

The plans that remain have their own open decisions, listed in each: `decision-steps.md`, `lists-and-text-output.md`, `reading-screenshots.md`, `search-steps.md`, `chrome-version.md`, `fetch-steps.md`, `json-clips.md` and `film-remake.md`. Those aren't repeated here.

## Decisions waiting for the owner

| Question | From |
|---|---|
| The on-device assistant that helped make a template (`lib/assist.js`, `lib/assist-client.js`, `assist/worker.js`, about 785 MB of model on first use) has had nothing in the sidebar using it since 1.1.0. Wire it into the flow editor's page editor, or delete it and its Firefox test? | `flow-steps-ux.md`, `local-profile-assist.md` |
| D20 in the flow-steps plan was written "start" and built as "star" (starring a flow). Confirm that is what was meant. | `flow-steps-ux.md` |
| A case is cleared after a time without use, counted from the last change to the case (`touchedAt`), not from when it started. Keep that? | `org-policy-builds.md` (decision 11) |
| On organisation builds with fixed hosts, region capture starts from the page's right-click menu (*Select a region with Power Loader*) or Alt+Shift+R. Are the label and the shortcut right? | `org-policy-builds.md` |
| Should the local CI's `policy` job (it builds every sample policy file and checks one in real Firefox) also run on GitHub? | `org-policy-builds.md` |
| A reveal rule (opening a closed part of a page) is checked under the site rules as a `read`. Should it be `annotate`, since it changes the page? One line in `MESSAGE_ACTIONS`. | `conflicts-and-fetch-views.md` |
| A fetched page keeps excerpts around each value, not the whole response. Should it keep more? | `conflicts-and-fetch-views.md` |
| The fetch boxes' size and place (bottom right, up to four) and the strip's words, and the orange used for conflicts (`#a33c00` text, `#d55a00` edges): right on real systems? | `conflicts-and-fetch-views.md` |
| Should the `read` action be split, with a new `send-to-ai` action, so an organisation can block sending a page to the AI while still allowing it to be clipped? Today both are `read`. | `site-access-lists.md` |
| Is failing closed too strong when a policy's deny pattern can't be read (Power Loader then works nowhere), against ignoring that one pattern with a warning? | `site-access-lists.md` |
| Should a library's delegated allow list be the caseworker's to widen, or only to narrow, by default? Built: theirs to change, with `lockLibraryRules` as the organisation's switch. | `site-access-lists.md` |
| Should Settings show the approved-systems layer (read-only), so a caseworker can see why an allowed site still doesn't work? | `site-access-lists.md` |
| The `lab/` folder (the UX lab and the film, with its voice clips and mock-ups of Notepad, Word and Excel) is held back from the public repository. Publish it? One word in `tools/publish.sh`. | the 1.1.0 release |

## Never checked in a real setting

These were marked "to check" in a plan and couldn't be checked on the machine the work was done on.

| What | From |
|---|---|
| Mozilla signing an organisation's build of the same code under another add-on id. | `org-policy-builds.md` |
| The install prompt a person sees when installing an organisation build by hand (the no-prompt grant of hosts was checked only for an add-on installed from the profile). | `org-policy-builds.md` |
| A private GitLab library read with the caseworker's own sign-in (`library.auth: "cookies"`). Checked against a local server only; `SameSite=None` cookies need https and weren't tested. | `org-policy-builds.md` |
| The question on closing the last Power Loader window with a case open (`beforeunload`), in the sidebar and on the case page. | `org-policy-builds.md` |
| The on-device privacy model loading under an organisation build's `connect-src`, on a machine with WebGPU. | `org-policy-builds.md` |
| After a capture on a fixed-host build: reading it and adding it to the case; and the Alt+Shift+R command inside Power Loader itself (it worked in a test extension). | `org-policy-builds.md` |
| How `restricted_domains` in Firefox's `ExtensionSettings` policy interacts with `scripting.executeScript`. If it blocks injection, IT has a second guard. | `site-access-lists.md` |
| Whether a fetch step's request carries the session cookie in Firefox 140 ESR on a real system (the how-it-works page says this is unverified). | `fetch-steps.md`, `how-it-works-page.md` |
| The Build recorder for a reveal rule, on a real accordion. | `conflicts-and-fetch-views.md` |
| By hand, never done: the rent support review and the inbox triage with the keyboard alone; NVDA on the steps list; the sidebar on the right; a narrow sidebar; `mozInnerScreenX` with display scaling and with `resistFingerprinting` on. | `flow-steps-ux.md` (step 10) |
| The questions the first release plan set aside for real users and real laptops, none answered since: | `release-plan.md` (section 6) |

From `release-plan.md`, section 6, as written:

- Can caseworkers tell "gathered", "valid", "filled" and "submitted" apart, especially across two target forms?
- After a wrong-person clip, can they recover without any dependent value remaining in the review, workings or target forms?
- After Finish or Discard, can any tab, worker, storage area or late response bring case data back?
- On the deployed Firefox, does every laptop model have a usable WebGPU adapter, and what are the load times and memory use?
- Is downloading the model from Hugging Face acceptable on the estate's network, or must policy lock it to a mirror?
- Can authenticated PDFs and `blob:` documents be read under cookie partitioning, containers, frames and the real viewers?
- Does region capture crop correctly at 125%, 150% and 200% scaling, with browser zoom and scroll?
- Can keyboard-only and screen-reader users complete clipping, conflicts, reading and finishing at sidebar width?
- Do generated templates work across several records, with empty fields, repeated sections and changed layouts?
- What happens to an active case when the library publishes new form or template versions, or becomes unreachable?
- Do redaction samples cover multilingual names, household members, new clients' dates of birth, handwriting and overlapping findings?
- Are invented, altered and page-planted placeholders rejected without restoring a value into the wrong field?

## Known gaps in what is built

| Gap | From |
|---|---|
| A copy of the demo library's own rent support review reports ten pages as untested, and testing it on case 1001 fails on the case page, the income record and the message pages. Found while making the film; not investigated. | `film-remake.md` (the film's report) |
| *Change of circumstances* in the demo is an unfinished flow: the library has no fill template for its form and there is no demo page to fill, so its card says "Can't start yet". | `flow-steps-ux.md` |
| The Library page is read-only since 1.1.0: drafts, *Make a new version* and *Make a fill profile* went with drafts outside a flow. Anyone with drafts from 1.0.0 still has them in storage, unused, until *Delete all Power Loader data*. | `flow-steps-ux.md`, `library-and-profiles.md` |
| Firefox coverage planned and not written: a test with `autoClipDelay`; the sidebar on the left and on the right; a full run using only the main button. | `flow-steps-ux.md` |
| The Firefox suite has no journeys written for the site rules themselves. | `site-access-lists.md` |
| In Build, a value that has no size on the screen doesn't prompt the author to open its section; they start from the *Values in a closed part of the page* card. | `conflicts-and-fetch-views.md` |
| Turning the *Notes on pages* tool off also turns off the notes preview in Build. | `org-policy-builds.md` |
| The public repository has open code-scanning alerts for the reviewed false positives in `tools/codeql-baseline.json`; they stay until dismissed there with the same reasons. Pull request #3 there is redundant and still open. | the 1.1.0 release |
| `CONTRIBUTING.md` lists the local CI's tools and doesn't mention the workflow check (`actionlint`) added after 1.1.0. | the 1.1.0 release |

## Ideas set aside

| Idea | From |
|---|---|
| **Templates as one shared thing:** a template changed once for every flow that uses it, made and tested on the Templates tab, with flows pointing at templates and not carrying copies. Changes the flow file, export, import and compiling. The Templates tab's index shows whether copies in fact differ. | `flow-steps-ux.md` (D12) |
| **A case that isn't one run of one flow:** two flows in a case, or changing flow part-way. | `flow-steps-ux.md` |
| **Values travelling into a form** as it is filled, to match the clip. | `flow-steps-ux.md` |
| **Renaming the code and the library to the four words** (flow, step, case, template). The sidebar's words changed; the files still say "forms" and "profiles", and steps are `input`, `output` and so on. | `flow-steps-ux.md` |
| **Redesigning the flow editor's own screens** (the overview, the page editor, timelines). | `flow-steps-ux.md` |
| ***Disconnect the library*** as a control in Settings. There isn't one. | `site-access-lists.md` |
| ***More rules*** in Settings: an editor for rules that name actions. They work from policy and `access.json` already. | `site-access-lists.md`, `fetch-steps.md` |
| **Attachments in the demo's messages** (payslips, a letter, a tenancy agreement as generated pictures and PDFs), read through the reader with the library's document profiles; and a `binary` format so a fetch step can fetch one. Every message already has `attachments: []`. | `system-homepages-and-inbox-triage.md` (section 7) |
| ***Make a flow from a library form* doesn't copy the library's own `steps.json` and `timelines.json`.** They are indexed and validated only. | `flow-authoring.md` |
| **Picking a timeline's cells** works for tables and lists; anything else needs selectors typed. **Repeating rows, nested groups and conditional sections** in a template. | `flow-authoring.md` |
| **Opening a merge request on the library from the extension.** Needs a write token, so it was left out. | `library-and-profiles.md` |
| **Covering personal data in a picture before it is sent to the AI:** boxes over what OCR and the privacy model find, a placeholder in or beside each box, the flattened picture sent and never the original, low-confidence regions covered by default, and the caseworker able to draw more. Designed and not built; today a picture goes uncovered or not at all. (`reading-screenshots.md`, part F, raises it again.) | `redact-before-ai.md` |
| **Letting managed storage narrow an organisation build.** An organisation build ignores managed storage; the file format allows adding this later. | `org-policy-builds.md` |
| **The open case in `storage.session`,** so nothing is on disk while Firefox is closed. Dropped: session storage holds just under 10 MiB in all, and about forty places read the case. A case is cleared at the next start and after a time without use instead. | `org-policy-builds.md` (step 12, decision 9) |
| **Keeping corrections made in a clip's preview** (so auto-clip can't overwrite them); **tying in-flight requests to their page and case**; **splitting the sidebar by feature with storage versions and migrations.** Written for the code as it was in October 2026, most of which has since been rewritten; check whether each still applies before picking one up. | `structure-improvements.md` (items 3 to 5) |
| **Sibling repositories:** rename the bookmarks project to `power-loader-bookmarks`, link it from the homepage, and open-source it the same way if wanted. Also a check that no other add-on is called Power Loader. Neither is known to have been done. | `power-loader-open-source.md` (private) |
