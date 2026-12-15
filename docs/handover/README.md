# Handover notes

Notes from work on this repository for the people and tools that generate procedures for it elsewhere: what was
found, what was decided, and what the other side should change. One file per note, named
`yyyy-mm-dd-<subject>.md` by the date it was written, newest last in a listing. Each starts with who it is for and
what it asks; a later addition is appended as a section with its date.

| Note | For | Asks |
| --- | --- | --- |
| [2026-12-14-email-subjects.md](2026-12-14-email-subjects.md) | Procedure generators; the organisation's review | Give each email step a subject; keep the procedure's id and its step ids stable, and give steps their system (visit counts); review the counting rules |
| [2026-12-14-graph-procedures-for-agents.md](2026-12-14-graph-procedures-for-agents.md) | **Agents** (technical): a converter writing graph procedures, and tests against synthetic systems | Write one `powerloader-procedure/3` per process, to the rules and checks given; extend synthetic cases to cover every route |
| [2026-12-14-graph-procedures-for-people-technical.md](2026-12-14-graph-procedures-for-people-technical.md) | **People** (technical): developers and maintainers | The same, with the reasons; the terms for a glossary; a non-production test plan; what to measure to choose between graphs and trees |
| [2026-12-14-graph-procedures-for-people-summary.md](2026-12-14-graph-procedures-for-people-summary.md) | **People** (non-technical): colleagues deciding | What changed and why, what caseworkers would see, the visit counts' privacy rules, what happens next |
| [2026-12-15-handover-questions-2000steps.md](2026-12-15-handover-questions-2000steps.md) | **People** deciding (technical), and agents on either side | Choose an option for each: `back` on a plain step and to a decision; a step setting a value on a route; when to write a `wait` |

The three graph procedures notes have a section added 2026-12-15: every procedure is one model, written as version 3 (4 with a document step), and libraries move to format 5 (keep `older/3/` and `older/4/`).
