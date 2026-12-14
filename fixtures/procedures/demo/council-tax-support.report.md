# Council Tax Support application: report

Written by hand on 2026-12-11 for the awkward-forms stress test (filling), not converted: the demo's intranet has
no page for it, so its `source` has only its date. It uses the demo library's `fields.json` keys where one means
the same (`dob`, `nino`, `landlord`, `tenancyStart`, `monthlyRent`, `employmentStatus`, `currentEmployer`,
`weeklyIncome`, `ucClaim`), and new ones for the rest (`tenantName`, `ctsRef`). No previous procedure.

This is the demo's procedure whose form is hard to fill: the Council Tax Support application (`demo/cts/`,
`tools/build-demo-cts.mjs`) asks for its values in other shapes than the case holds them.

## What it holds
- 4 systems: Case Manager (`cm`), the Harbour Homes partner portal (`harbourHomes`) and Benefits and Income
  Verification (`biv`), with the ids the other demo procedures use, and the Council Tax Support online form
  (`cts`).
- No decisions: one route.
- s4 reads the tenant's whole name (`tenantName`) off the rent account, which is all Harbour Homes shows; the
  form asks for the first name and last name apart.
- s7 fills both pages of the form; s8 (proof of income, the declaration) is the person's; s10 reads the reference.
- The monthly rent and weekly income have pence, and the form takes whole pounds: s7 and the two values' notes say to
  round them to the nearest pound (2026-12-12), as the form's own hint does, so a template may write that rule and
  fill both boxes. Without it they were the caseworker's.

## Unsure
- Case Manager shows the first and last names apart too: the procedure asks for the rent account's whole name on
  purpose, as a procedure written around a landlord's record would.
