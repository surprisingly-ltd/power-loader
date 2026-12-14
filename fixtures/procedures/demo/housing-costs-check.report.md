# Housing costs check: report

Written by hand on 2026-12-11 for the stress runs' addresses epic (E3), not converted: the demo's intranet has no
page for it, so its `source` has only its date. No previous procedure.

This is the demo's procedure whose systems each file the client under another reference, to test how a flow gets
to the right page for a case: the systems are made by `tools/build-demo-addresses.mjs`.

## What it holds
- 8 systems: Case Manager (`cm`), and seven fictional systems keyed their own way: Housing Ledger (the case
  reference with its slashes as folders), Claims Hub (a one page app, `#/claims/<client ID>`), Support Plans (two
  ids: the client ID and the claim number from Claims Hub), Credits record (a query string with the NI number
  unspaced, and a tab), Rent statements (the landlord reference's digits with leading zeros), Council Tax (a GET
  search by NI number) and Identity checks (a search answered in place: no address for one person).
- 10 steps, no decisions: a visit, eight reads (one page each) and an email to the income team with what they found.

## Unsure
- It uses no landlord portal (`harbourHomes`): the other demo procedures all do.
