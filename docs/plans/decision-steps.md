# A decision in a flow: the evidence on one page, and what to do next

**Status: Needs decisions.** A plan only. Its first step is a prototype in the UX lab for the owner to try; four decisions are open. Reviewed 2026-11-26.

Created: 2026-11-26. Detail: plan, not started. Builds on `flow-steps-ux.md` (steps, and steps with a condition), `fetch-steps.md` and `conflicts-and-fetch-views.md` (reading pages the caseworker doesn't open, and going back to what was read), `reading-screenshots.md` (values from desktop applications), `lists-and-text-output.md` (text to copy) and the notes Power Loader can show on a page (`lib/annotations.js`).

## What was asked for

The owner's words, with the dictation slips read as I understood them (*review*, *approve or deny*, *in this system*):

> "I do want a new thing though - a decision point. Some cases do need someone to e.g. review a case and decide. Currently they view the data in a bunch of systems, use their memory and approve or deny based on that. In this system they don't necessarily go to other systems and we want to avoid them having to engage with those pages.
>
> We need to make a new page such as 'you need to decide whether the submitted evidence from system A and B justified the request in system C'. It needs to present all the relevant information in a good new UI, and if they click yes or no it needs to give them instructions, take them to the relevant page with instructions, or be rendered as part of the decision page and update that page to make it obvious how the new content is relevant to the page."

Also settled in the same message, and recorded in `lists-and-text-output.md`: everything is attended, and Power Loader submits nothing.

## Why it is a new thing

Every step so far moves information: take it from a page, put it in a form, write it in an email. Deciding isn't one of those. Today the deciding happens in the caseworker's head, from what they remember of several systems, and Power Loader only sees its result when they fill a form.

A decision in a flow does three things that nothing else does:

1. **Puts what the decision rests on in one place**, so it is made from what is in front of the caseworker and not from memory.
2. **Records the answer in the case**, as a value later steps can use.
3. **Says what happens next for that answer**, which is different for yes and for no.

So this is a fifth kind of step, at the owner's request: a **decision**. (In the files: `role: 'decide'`.) The owner's list of what a step is becomes: taking data from a page, putting data into a form, writing something, going through a page, and deciding.

## The rule that shapes everything: the person decides

Power Loader lays the evidence out. It does not decide, score or recommend, and the page must not nudge. That is a matter of law for many of the organisations this is for (a decision about a person shouldn't be made by a machine alone), and it is also what makes the tool approvable.

In practice:

- No answer is pre-selected, and neither is drawn as the main button. The answers are equal.
- There is no "likely outcome", no confidence, no traffic light for the decision as a whole.
- Checks the flow's author defines (below) are shown as what they are: "Arrears are over four weeks' rent: yes". They are facts about the evidence, never a verdict.
- The remote AI is not used to suggest an answer. Where an organisation has it on, it may be offered for one thing only: a plain summary of long text evidence, through the usual redacted preview, labelled as a summary and shown beside the original, never in place of it. Off by default for decisions, with its own switch.
- The activity log records that a decision was made at a step, and by default not which answer (see *Decisions*).

## The decision page

The question is the page. Everything else is there to answer it.

**Where it lives.** On Power Loader's own case page, full width, opened by the step's green button (*Decide: does the evidence justify the request?*). A decision needs room; the sidebar is 300 to 400 pixels. The sidebar's step shows the question, how much of the evidence is in, and the button.

**What is on it,** top to bottom:

1. **The question**, in the author's words, as the page's heading. Under it, one line on who and what: the case reference and the person's name.

2. **The request**: what is being asked for, from the system it was made in. The values the author has marked as the request (amount, period, reason given), set apart at the top, because everything below is read against it.

3. **The evidence**, grouped by where it came from: *From Housing records*, *From the rent account*, *From the client's messages*. For each value:
   - its label and value, large enough to read at a glance;
   - when it was read, and how (clipped, fetched, read from a screenshot, typed);
   - **See it**: opens where it came from, with the value outlined. A clipped page opens in the tab; a fetched page or a screenshot opens its kept view. This is how "they don't have to go to the other systems" and "they can check if they want to" are both true.
   - Lists (payments, periods, messages) are tables, not a value at a time. The timeline and the calculator's saved workings can be placed here by the author where a flow uses them.
   - Long text (a letter, a message) is shown in full, collapsed after a few lines.

4. **Checks**, if the author defined any: plain statements about the evidence, each with the values it used. "The tenancy started before the period claimed: yes (12 March 2024, claim from 1 June 2026)". A check that can't be worked out says so and why ("can't tell: no tenancy start date").

5. **Before you decide**: anything that makes the evidence unreliable, stated plainly and not hidden in the groups:
   - a value in conflict (with its link to decide it);
   - a value the decision needs that is missing, and the step that would get it;
   - evidence that may be about a different person (the identity warning);
   - evidence read a long time ago, when the case has been open for hours.
   
   The author says which values the decision **needs**. While one of them is missing or in conflict, the answers are disabled and the page says what to do. Everything else is a warning the caseworker can decide past.

6. **The answers**, in a bar that stays at the bottom of the window: the author's own words (*The evidence justifies it* / *It doesn't* / *Refer it*). Two to four of them. With an optional **reason** box, which the author can make required for some answers (a refusal usually needs one).

**Reading order and access.** One column of groups on a narrow window, two on a wide one, request always first. Real headings, tables as tables, the answers reachable by keyboard without passing every value, and the "before you decide" items announced. No colour carries meaning on its own.

## After the answer

The owner named three things that can happen. A decision's answer can lead to any of them, chosen by the author per answer.

**A. Instructions.** The page shows what to do, in the author's words, with case values in them: "Tell the tenant by letter. Use template HB-12. The amount is £412.60."

**B. Go to the page, with the instructions there.** A button takes the caseworker to the system where the outcome is recorded. On that page Power Loader shows the instructions as notes beside the things they are about, using the notes it already has: the right option outlined, the reason to type shown next to the box, "press *Approve* yourself" beside the button. Power Loader presses nothing. Where the system has a form Power Loader can fill, that is an ordinary fill step that follows.

**C. Carry on in the decision page.** The page doesn't go away: it grows a section for the outcome, under the answer, and **shows how the outcome relates to the evidence above it**:
   - text to copy (a case note, a letter paragraph), filled from the case and the reason, with a Copy button;
   - the values that go into the other system, listed as they must be entered;
   - a follow-up question, where one answer needs another (*for how many weeks?*);
   - each line of the new section says which evidence it came from, and pointing at it marks that evidence above; the evidence the answer rested on stays open while the rest folds away. So the page ends as a single record: the request, what was looked at, the answer, the reason, and what was done about it.

**The answer becomes a value in the case**, named by the author (`decision`), with the reason as another. That is how a decision steers the rest of the flow, using what steps already have:

- A step can be **needed only for an answer**. A step's condition was "the case has, or lacks, a value" (`when: { field, is }`); it now also has "the value is this": `when: { field: 'decision', is: 'equals', value: 'approved' }` (built with procedures, `WHEN_IS` in `lib/journey.js`). *Next* passes over the steps for the other answer and marks them *Not needed*, exactly as it does now.
- The answer and reason can go into a text step or a form like any value.

**Changing your mind.** The answer can be changed until the case is finished. Changing it brings back the steps for the new answer and marks the old answer's steps not needed. If a step for the old answer was already done (a form filled, text copied), the page says so plainly: "You already filled *Approval form*. Changing the answer won't undo that."

## Getting the evidence without visiting the systems

A decision is only as good as what reaches it, and the owner wants caseworkers not to have to open the other systems. Nothing new is needed for that; the decision step is where existing things pay off:

- **Fetch steps** read pages on the system the caseworker is on, without opening them.
- **A list** or the case reference in a page's address gets them to the record directly.
- **Screenshots** bring in what is in desktop applications.
- What a system can only show to someone looking at it still needs a visit, and a step for it sits before the decision as now.

The decision step states what it needs, and shows which step provides each thing. In Casework, if the caseworker arrives at the decision before a needed step is done, the page lists what is missing with a button to go and get it.

## Making one, in Build

- **Add a decision** to the flow, like any step. The author writes the question.
- **Choose what it shows.** The flow's fields are listed by the page that provides them. The author drags them into *The request* or into evidence groups, names the groups, and ticks the ones the decision **needs**.
- **Checks** are built from a short list of comparisons between two values or a value and a number (*is more than*, *is before*, *is the same as*, *is present*), with the sentence to show. No formulas typed. (Procedures and flows now have such comparisons as decisions worked out from the case's values, with the reason shown: [worked-out-logic.md](worked-out-logic.md).)
- **Answers:** their words, whether a reason is required, and what each leads to (A, B or C above). For B, the page and its notes; for C, the sections.
- **The preview is the page**, filled from a sample case, beside the editor. A decision is a designed thing; the author has to see it.
- **Test:** the flow's test walks each answer and confirms the right steps follow.

## Try it before building it

"A good new UI" is the hard part, and the last time the look of something mattered this much (the steps list) it was tried in the UX lab first and changed for the better. Do the same here: build the decision page as a lab variant on the rent support review ("does the evidence justify the review?"), with real demo values, both layouts and all three kinds of outcome, and put it in front of the owner before any of it goes into the extension.

## Procedures' decisions

Procedures (`procedures.md`, built) have a `decide` kind: a question with two or more answers and the steps for each. Until decision steps exist, drafting turns it into a choice field the caseworker types, on the page its question is asked on, with an `equals` condition on every page drafted from each answer's steps. When decision steps are built, the `decide` entry in `KINDS` (`lib/procedures.js`) changes to draft a decision step with the procedure's answers as its answers, and `fixtures/procedures/drafts/` changes in the same commit; nothing else in procedures should need to. A procedure `check` is not a decision step's check: it becomes a rule on a form, or a yes/no the caseworker confirms. Whether a `check` inside a `decide`'s branch should become one of the decision step's checks is left to this plan.

## Build order

1. **Lab:** the decision page as a variant, for the owner to try. Nothing in the extension changes. The plan is revised from what is learned.
2. **The step and its value:** `role: 'decide'`, validation, the answer and reason as case values, `when … equals`, changing the answer. Unit tests. (`when: { field, is: 'equals', value }` and lists of up to 10 conditions are built, by phase 1 of `procedures.md`: this step only uses them.)
3. **The page:** request, evidence groups, *See it*, lists, "before you decide", the answers bar, the reason. The sidebar's step.
4. **Checks.**
5. **Outcomes:** A, then C (with the links back to evidence), then B (notes on the destination page).
6. **Build:** the editor and its live preview; the test.
7. **Demo and tests:** a decision in the rent support review; Firefox journeys for each answer, a needed value missing, a conflict blocking, an answer changed after a step was done.
8. **Docs:** the how-it-works page and REVIEWERS.md say what a decision step does and that Power Loader doesn't decide or recommend; the privacy page says what is recorded.

## Decisions for the owner

1. **A fifth kind of step.** Confirmed by the request, recorded here because it changes the list of what a step is.
2. **Nothing recommends an answer**, and no answer is the main button. I recommend holding this even though a nudge would be faster.
3. **Whether the activity log records which answer was given.** The log outlives the case and holds no values. The answer isn't personal data in itself, and knowing how many cases were approved through a flow is useful; but tied to a time and a flow it says something about a case. Planned: off, with an organisation setting to turn it on.
4. **Whether the AI summary of long evidence is wanted at all** on a decision page, even off by default.
5. **Blocking the answers while a needed value is missing or in conflict**, as planned, or only warning.
