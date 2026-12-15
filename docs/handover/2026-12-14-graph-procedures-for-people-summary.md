# Graph procedures: what has changed (for people, non-technical)

**Audience: people, no technical background needed.** It's for colleagues who will help decide whether to use the
new graph procedures or carry on with today's procedures. The technical details are in
[2026-12-14-graph-procedures-for-people-technical.md](2026-12-14-graph-procedures-for-people-technical.md).

Written 2026-12-14. It describes a version of Power Loader that is built and tested but not released: it can be
tried on test machines against test systems, not yet used on real cases.

## What was the problem?

Our processes branch and then come back together. "Is the form signed? If yes, read the amount; if no, ask for a
signature; either way, record the decision." Power Loader could only follow a procedure that branches and never
comes back together. Any steps after the place where the routes meet had to be repeated for every route. For our
largest processes this repetition gets out of hand, so each one has been split into dozens of smaller procedures
that hand over to each other.

## What has changed?

Power Loader can now follow a procedure whose routes **meet again**. A step that several routes lead to is written
once. A whole process, even one with around 900 steps, is one procedure.

For the people who work cases:

- **Power Loader follows the case's answers.** It shows the steps on the case's route and marks the others as *Not
  on this way*.
- **It carries on by itself where it can.** Where a part of the process has been set up, Power Loader moves through
  it without the caseworker pressing Next each time. It always stops where a person is needed: a decision, a form
  to check and submit, an email, anything not set up yet. The caseworker can stop it at any time.
- **A flow can stop part way.** If a later part of a process isn't worth setting up yet, the flow can stop there
  ("This flow stops here for now"), and the caseworker carries on from the written procedure.
- **No more switching between procedures** for one process.
- **More of the process answers itself** (added 2026-12-15). Where the process itself records something, such as a
  priority, Power Loader now keeps it as the case goes and answers the later questions that depend on it. That
  covers about half the automatic decisions in the processes looked at so far. Loops such as "go back and check
  again" are also followed properly now, rather than being left as words.

For the people who set flows up:

- **A step is set up once**, however many routes reach it, instead of once for every copy.
- **The assistant looks at one part at a time.** It sees only the part of the process the current case is on, so
  even very large processes are quick and cheap to set up.

## Seeing what cases do

There's an optional way to find out which routes cases take most often, and which steps are still done by hand,
so we know what to set up next.

- It's **off unless each caseworker chooses to turn it on**.
- It counts steps and routes, never anything about a case: no names, references, values, addresses or times. Dates
  are by month only, and anything seen fewer than 5 times is left out.
- The caseworker sees the whole file before saving it, and chooses when to share it.
- The organisation can switch it off entirely, and a version of Power Loader can be built without it.

These rules should be checked by the organisation (for example, against its data protection assessment) before
anyone turns it on.

## What happens next

1. A converter is built that turns each of our processes into one of the new procedures.
2. The test systems are given more test cases, so every route through each process is tried.
3. It's all tested on test machines against the test systems.
4. Colleagues compare it with today's procedures and decide which to use.

Using it on real cases would also need a new signed release of Power Loader, which can only happen once it's been
reviewed and released.

## What stays the same

- Today's procedures and flows work exactly as before.
- The systems Power Loader works with don't need to change.
- Caseworkers still check and submit every form themselves.

## Added 2026-12-15: one way of working

Procedures with joins and those without now work the same way for caseworkers and for whoever builds the flows, so
there is no choice between the two to make. Caseworkers' own flows are brought up to date by themselves. Shared
libraries have to be published again once the new version is out: until then it says the library needs updating.
