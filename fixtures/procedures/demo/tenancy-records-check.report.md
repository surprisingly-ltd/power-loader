# Tenancy records check: report

Written by hand on 2026-12-11 for the stress tests of reading hard pages (`tools/build-demo-records.mjs`), not
converted: the demo's intranet has no page for it, so its `source` has only its date. No previous procedure.

This is the demo's procedure whose values are each in a place that is hard to read: Tenancy Records hides each
one differently (a tab not open, a tab whose content is fetched when clicked, a tooltip, an aria-label, a card
with no label, a web component's shadow root, a part behind Show more, the same label twice, a table with two
heading rows, pounds and pence in two elements, text drawn 2 and 6 seconds late, a frame, a list over pages).

## What it holds
- 1 system: Tenancy Records (`records`).
- 14 values read on the record (s2–s12) and the letters list (s14), and an email to the income team (s15) with
  the figures. No decision: every case takes the one route.

## Unsure
- s10's housing element is written as pounds and pence in two elements with no point between them: a template reads
  it from its parts (`$parts`, powerloader-profile/3); read as one number it fails its test rather than read wrong.
- s14's letter is on page 1, 2 or 3 of the list, depending on the tenant: a page's template reads only the page
  open.
