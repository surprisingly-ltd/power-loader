# Reading a screenshot as well as a page: review, then improve

**Status: Ready for development.** Part 1 (the review) can start now. Part 2 follows from its results; four decisions are open. Reviewed 2026-11-26.

Created: 2026-11-26. Detail: plan, not started. Builds on `magic-reader.md` (the reader: region, paste, drop, OCR), `redact-before-ai.md` (the preview and what may be sent), `flow-steps-ux.md` (steps, values outlined and travelling), `conflicts-and-fetch-views.md` (the Fetched view, kept excerpts) and `org-policy-builds.md` (policy files and tool switches).

## The aim

The owner's words: "I need to be able to open a desktop app, clip it with the Windows snipper, paste it and get an accurate, complete step just as if it was in a browser." And: "most orgs (my target org at least) have a secure AI endpoint and want the feature to work as well as it can."

So the test of this plan is one journey. A caseworker has a desktop application open that Power Loader can't see into. They press Win+Shift+S, drag a box, click the step and press Ctrl+V. The step then behaves as a clipped page does:

- every value the step expects is listed, with what was read or a plain "not in the picture";
- each value is shown where it is on the picture, before it is taken;
- the values are right, and Power Loader says which ones it is unsure of;
- conflicts, the tally line and going back to look afterwards all work as they do for a page.

And where the organisation has an AI endpoint it trusts, that is used to get the best reading, without the caseworker choosing a mode each time.

## What exists today

Read from the code on 2026-11-26.

- **Getting a picture in** (`sidebar/tools/reader-ui.js`): select a region of the tab, paste, drop or choose a file; and a scan step in a flow, which is the same reader with the step's own list of values.
- **Reading on the computer:** Tesseract from the extension's own copy (`lib/reader/ocr.js`). A picture is scaled *down* to 1,600 px on its long side and never up (`imageForOcr()`). OCR returns lines with a confidence and a box; the boxes aren't used afterwards.
- **Finding values** (`lib/reader/match.js`): by rule. A scan step gives each value "the text before it" and optionally "its shape" (an anchor and a pattern), typed by the author in Build. Known documents use the library's document profiles; anything else falls back to field labels beside a value.
- **Review:** a list of rows with value, quote, page and confidence; low-confidence rows start unticked; what is accepted becomes a clip. The picture isn't kept.
- **With the remote AI** there are two modes, chosen by a radio button each time: *read it here, then send the text* (redacted preview), or *send the picture itself* (no redaction possible; the caseworker ticks that they understand, every time; `redaction.blockImages` forbids it). The AI returns values with quotes (`prompts/read-image.md`).

What that leaves short of the aim:

1. **Nobody knows how accurate it is.** Tests use synthetic documents. There is no measurement on screenshots of desktop applications, which are small, low-resolution text on grey, often with ClearType colour fringes, grids and disabled-looking fields: hard cases for Tesseract.
2. **A scan step doesn't look like a step.** No values outlined on the picture, nothing travelling, no picture to go back to. It is a results table.
3. **Completeness isn't shown.** The step knows which values it expects, but a value that wasn't found is simply absent from the table.
4. **Making a scan step is hand-written matching.** The author types anchors and patterns, where for a page they click the value.
5. **The AI modes are a choice the caseworker has to understand**, and the stronger one costs a tick every time, even where the organisation has approved its endpoint for exactly this.
6. **Nothing checks the AI's reading.** A value the model returns is shown as read, whether or not those characters are in the picture.

## Part 1: review it properly

Before changing how it reads, measure how well it reads. This part produces numbers and a short report, and decides the order of part 2.

**A test set of screenshots.** Made, not collected: no real system and no real data.

- A handful of stand-in desktop applications, built as plain pages and screenshotted (`tools/` script, pictures committed under `fixtures/screens/`): a grey Windows-forms record screen with labels beside boxes; a dense data grid; a green-screen terminal; a tabbed dialog with a value in a disabled field; a spreadsheet; a PDF viewer showing a scanned letter.
- Each at the display scalings casework laptops use (100%, 125%, 150%), with and without ClearType-style colour fringing, and as a tight snip, a loose snip with clutter around it, and a snip that cuts a value off.
- Each with its ground truth: the values a step should read, and the ones that genuinely aren't in the picture.
- Around sixty pictures. Synthetic names, references and amounts throughout.

**What is measured**, for each of three ways of reading: OCR with the step's rules; OCR, then the text to the AI; the picture to the AI.

- **Accuracy:** of the values returned, how many are exactly right after normalising (dates, money, spacing).
- **Completeness:** of the values in the picture, how many were returned.
- **False confidence:** wrong values that weren't flagged as unsure. This is the number that matters most, because a wrong value presented as right is what ends up in a form.
- **Made-up values:** returned values whose characters aren't in the picture at all.
- Time taken, and for the AI, characters sent.

**How it runs.** `tests/tools/reader-eval.mjs`, in the style of the existing `assist-eval.mjs`: local, not part of CI (it costs money and needs the gateway). OCR runs in real Firefox so it is the shipped Tesseract. The AI goes through the LiteLLM proxy with the model named explicitly in the command; it has to be one that accepts pictures. A run over the whole set should cost pence; the script prints what it will send before it starts.

**The report** goes at the top of this plan when it is done: the table of results, the ten worst misreadings with the picture region beside what was read, and which of the improvements below the numbers say to do first. Also in the review, by reading the code and trying it by hand:

- the paste journey end to end on Windows with the real snipping tool, at each scaling, into a scan step and into the reader;
- what happens with two monitors, a snip larger than the limits, and a paste when no step is open;
- whether the AI's quotes are in fact from the picture;
- accessibility of the review with a keyboard and a screen reader.

## Part 2: improvements

In the order I expect the review to support. The review may reorder them.

### A. A better picture into OCR

Cheap, local, and helps every mode.

- **Scale up, not only down.** Text in a desktop snip is often 9 to 11 px tall, below what Tesseract reads well. Scale so that text is roughly 30 px tall (two to three times for a typical snip), up to a size limit.
- **Clean it:** to greyscale (which removes ClearType fringes), contrast stretched, and inverted when the picture is light text on dark (terminals).
- **Tell Tesseract what it is looking at:** a page-segmentation mode suited to scattered labels and boxes for a snip, the default for a letter. Try both and keep the reading with the higher confidence.
- **Keep word boxes**, not just lines. Everything below needs to know where on the picture a value is.

### B. Use the AI by default where the organisation has approved it

- **One setting in place of a radio button each time:** how pictures are read. *On this computer only*; *on this computer, then the text to the AI*; or *the picture to the AI*. The caseworker sets it once in Settings. An organisation sets it in its policy file (`reader.mode`), which locks it.
- **An organisation can approve its endpoint for pictures** (`gateway.picturesApproved: true` in a policy file or managed storage). Then the per-picture tick is not asked for. The preview still shows the picture before it goes, with one button to send, and the activity log still records that a picture was sent. Without that approval, today's behaviour stays: the tick, every time. `redaction.blockImages` still forbids it outright.
- **Both readings, compared.** When the picture goes to the AI, OCR runs on the computer as well, at the same time. The AI's reading is the one shown; OCR is the check (see C). This costs nothing extra to send and about a second of local time.

### C. Check every value against the picture

This is what makes an AI reading trustworthy enough to put in a form.

- **A value must be found in the picture.** For each value the AI returns, its characters (or its quote) are looked for in the OCR words. Found: the value has a place on the picture and is shown as read. Not found: it is still offered, marked "the AI read this, and Power Loader couldn't find it in the picture: check it", unticked.
- **Where the two readings differ** (the AI says `1,240.50`, OCR says `1,24O.5O`), the value is validated against its field's type; the one that validates wins; if both do and they differ, the row shows both and asks.
- **Confidence comes from agreement**, not from a model's opinion of itself: both readings agree and the value validates, high; one reading only, medium; they disagree or it doesn't validate, low and unticked.
- **Ask again for what is missing.** If values the step expects weren't returned, one more request names just those, with the picture. Still missing: "not in the picture".

### D. A scan step that behaves like a step

- **The step lists every value it expects**, as a page's step does, before anything is pasted: "This screenshot gives 6 values".
- **After pasting, the picture is shown in the step**, small, and opens larger on the case page. Each value found is **outlined on the picture** at its word boxes; pointing at a row marks it. The same blue before, green after, orange for a conflict.
- **Nothing is added until the caseworker presses the step's green button**, as with *Clip this page*. Then each value travels from the picture to its row. Unsure values are listed apart, to tick or leave.
- **The same tally line** ("4 matched · 2 new · ⚠ 1 conflict: Postcode") and the same conflict cards. A conflict's source link opens the screenshot view with that value outlined.
- **Going back:** *View what was read* opens the picture with its outlines on the case page, beside each value and what happened to it, as the Fetched view does for fetched pages.
- **Paste anywhere.** Today a paste goes to whichever step is open. A scan step should claim a pasted picture when the picture contains the step's identifying words (as a document profile's `detect` does), wherever in the sidebar the caseworker pastes. Two steps matching: the sidebar asks which.

**What is kept.** To outline values and to look again later, the picture has to be kept with the clip. That is new: today only text and quotes are. It is case data, deleted with the case (and so cleared on close and after the time set). Kept as a scaled JPEG, with a size limit per picture and per case; over the limit, the oldest pictures are dropped and their views say so. An organisation can turn keeping off (`reader.keepPictures: false`): then outlines show until the step is left, and afterwards only the values and quotes remain, as now.

### E. Making a scan step by showing, in Build

- The author pastes a sample screenshot into the step. Power Loader reads it and shows the words it found on the picture.
- **Click the value** on the picture and say which field it is, as on a page. Power Loader works out the anchor from the label beside or above it, and the pattern from the field's type. Nobody types "the text before it".
- **✦ Make the template with AI**, where the AI is on: it proposes which values on the screenshot are which of the flow's fields, for the author to check, as it does for a page.
- **Identifying words** for *paste anywhere* are proposed from the picture's title bar and headings.
- **Test:** paste a second screenshot of a different record; the step passes if it reads every value it expects and they validate. This is the scan step's equivalent of a page's test, and it counts toward the flow being ready.
- The sample screenshots are kept only in the author's browser while building, never in the flow file: a flow that is exported carries anchors, patterns and identifying words, not pictures.

### F. Send less of the picture

Later, and only if wanted: a picture can't be redacted today, which is why it needs a tick or an organisation's approval. With word boxes and the on-device privacy model run over the OCR text, Power Loader could paint over personal data the step doesn't read before the picture is sent, and show that in the preview. Or crop to the areas around the step's anchors. Either would let more organisations allow pictures at all. It adds real complexity, and a missed word is a leak with a false sense of safety, so it gets its own plan if the review says it is worth it.

## Build order

1. **The review:** the screenshot set, the evaluation script, a run on each mode, the report. Nothing in the extension changes.
2. **A:** scaling, cleaning, segmentation, word boxes. Re-run the evaluation; this should move the OCR numbers on its own.
3. **C:** grounding and agreement, on today's interface. Re-run.
4. **B:** the one setting, the organisation's approval, both readings at once.
5. **D:** the step: expected values, the picture, outlines, the green button, the tally, the kept picture and its view, paste anywhere.
6. **E:** Build.
7. Demo and tests: a scan step in a demo flow with a screenshot of a stand-in desktop app; Firefox journeys for paste, outlines, a value the AI invents being flagged, a missing value, teardown leaving no picture behind. The film and the how-it-works page say what is kept.

The evaluation is re-run after steps 2, 3 and 4, and its numbers are added to the report, so each change is shown to have helped or is taken out.

## What stays true

- With the AI off, everything here still works on the computer, and nothing leaves the browser.
- A picture goes to the AI only after the caseworker has seen it in the preview, and never when policy blocks pictures.
- Only a picture read on this computer can be sent; a flow can't point the AI at an image address.
- Every value is checked by the caseworker before it joins the case. Better reading reduces what they have to correct; it doesn't remove the check.
- No real data in tests, fixtures or evaluation runs.

## Decisions for the owner

1. **Dropping the per-picture tick where the organisation approves its endpoint** (B). I recommend it: the preview still shows the picture, and the tick is friction that teaches people to tick. The alternative is to keep it for everyone.
2. **Keeping the picture with the clip** (D), with an organisation switch to turn it off. Without it there are no outlines to go back to.
3. **Which model the evaluation uses.** It must accept pictures and should be the kind of model the target organisation's endpoint offers, so the numbers mean something there.
4. **Whether F (painting over what the step doesn't need) is wanted at all**, given the target organisation's endpoint is trusted.
