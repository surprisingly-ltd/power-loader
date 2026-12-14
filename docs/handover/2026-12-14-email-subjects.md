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
