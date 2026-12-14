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
