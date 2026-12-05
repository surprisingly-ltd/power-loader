# agent-core evals

A behavioural benchmark for `@temporarybeasts/aquarium`'s agent.

Unlike the Playwright suite in the repo-root `evals/` workspace (which drives
the real browser app), these run **in Node**, directly against the package, and
call the LLM provider **directly** — no backend process, no browser.

## Why it targets `runTurn`, the stable public surface

Asserting on an agent framework's internal trajectory types would couple the
benchmark to whatever loop implementation is current — it would break under a
refactor and couldn't measure a regression.

So the harness targets agent-core's **stable surface** instead:
`runTurn(history, userMessage, threadId, images?)` → `AsyncGenerator<RunEvent>`. That
surface is invariant across refactors. `harness/index.ts` rebuilds the harness's
own `Trajectory` from the `RunEvent` stream (assistant message = a step's action;
following `role: "tool"` messages = its observations).

## Layout

```
harness/          the machinery
  index.ts        runEval (+ shape scoring) and the hard expect* matchers
  trajectory.ts   Trajectory type, debug-dump builder, pretty renderer
  types.ts        results JSON schema (RunResultsFile, CaseMetrics, ShapeCheck)
  env.ts          provider config from the repo-root .env; model resolution
  llmCapture.ts   records LLM request bodies at the fetch boundary
  setup.ts        vitest setup: validates env, carries metrics via task.meta
  reporter.ts     vitest reporter: writes results JSON, dumps failures
suites/           the eval cases (*.eval.test.ts)
scripts/          diff.ts (compare two runs), aggregate.ts (stats across N runs)
results/          <day>/<time>__<tag>/ per run: summary.json + debug-* dumps (gitignored)
```

## Running

Needs the repo-root `.env` with `AI_API_BASE`, `AI_API_KEY`,
`VITE_AGENT_MODEL` (the same vars the backend reads).

```sh
# from the repo root
EVAL_TAG=before pnpm eval:          # baseline → evals/results/<day>/<time>__before/summary.json
# … make the change to agent code/prompts …
EVAL_TAG=after  pnpm eval:          # → evals/results/<day>/<time>__after/summary.json
pnpm eval::diff \
  evals/results/<day>/<time>__before/summary.json \
  evals/results/<day>/<time>__after/summary.json
```

Env knobs: `EVAL_TAG` (results filename + diff label), `EVAL_MODEL` (override the
resolved model), `EVAL_DEBUG=1` (dump every case's trajectory — see Debugging).

Each case is a real LLM call, so the suite is **non-deterministic and costs
tokens**. Suite files run in parallel across worker processes (`fileParallelism:
true`, capped by `maxWorkers`); the per-case globals (agent config, VFS,
fetch-capture buffer, recorded trajectory) are process-wide, so cases within a
file stay serial while different files are safely isolated by worker. The cap
keeps concurrent provider calls modest. Hold the model constant and read
regressions off the **aggregate** pass-rate and the shape / step-count deltas,
not any single case.

## Scoring model: hard success vs advisory shape

Every case grades on two tiers:

- **Success assertions** (the `expect*` helpers in `harness/index.ts`) are hard
  correctness gates: did the agent produce the right answer / file state?
  These are the only thing that can fail a case, and `pass` stays a pure
  correctness signal.
- **Shape expectations** (`runEval`'s `expect:` param) describe the ideal
  trajectory — step count, tool-call count, which tool ran in which step.
  They are scored into named `ShapeCheck`s recorded in the results JSON and
  shown in failure dumps, but **never fail the case**: an agent that re-reads
  a file it just wrote is worse, not broken. Flattening these into hard
  `expect(...)` calls is the bug that once made the todos suite unpassable — so
  don't reintroduce hard step/count assertions.

A case's *shape score* (passed checks / total) is the graded "how good" signal
for tracking prompt/tool/layout tweaks that don't flip pass/fail.

## Results, diff & aggregate

The reporter (`harness/reporter.ts`) writes a `RunResultsFile` JSON — the same
shape the Playwright harness emits — into `results/`, with per-case `metrics`
(`steps`, `toolCalls`, `tokensIn`/`tokensOut`, `shape` checks) carried out of the
test workers via `task.meta`. Token counts come from the provider's streamed
`usage` chunk, read at the fetch seam (`harness/llmCapture.ts`) since the
`RunEvent` stream drops it; they let efficiency be read in tokens, not just
steps (no dollar cost — token counts only). `scripts/diff.ts` prints pass/fail
transitions plus step-count, token and shape-score delta columns, so an
efficiency regression shows up even when pass/fail is unchanged.

Because one run of one case is a coin-flip sample of a stochastic process,
small improvements only become visible across repeats. Run the suite N times
under one tag and aggregate per-case pass rates, mean steps, mean tokens and
mean shape score:

```sh
for i in 1 2 3 4 5; EVAL_TAG=prompt-v2 pnpm eval; end   # fish
pnpm eval:aggregate packages/agent-core/evals/results/*/*__prompt-v2/summary.json
```

Compare configurations by aggregating each tag separately; ~5 runs per
configuration is enough to see a per-case pass rate move by one notch.

## Debugging a failure

When a case fails, the reporter prints a readable trajectory — each step's tool
calls + args, the observations, and the final answer — and writes the full,
untruncated version to `results/<day>/<time>__<tag>/debug-<case>.json` (beside
the run's `summary.json`). Set `EVAL_DEBUG=1` to
dump every case, not just failures (useful for a case that passes but did
something odd). To inspect a single case, filter it: `pnpm eval <file> -t "<name>"`.

The dump is a JSON representation of the final LLM trace — everything the model
actually worked through:

- **`messages`** — the last `…/chat/completions` request's message list (the
  system prompt *as assembled* — the harness augments the host `systemPrompt`
  with skills / todos / filesystem scaffolding — the user turn, the assistant
  tool-calls and the tool results), with the **final assistant reply appended**.
  Because the conversation grows append-only, the last request already contains
  every earlier message, so this single array is the complete transcript.
- **`tools`** — the full tool schemas offered to the model.
- **`files`** — the end-of-turn VFS snapshot (path → text).

The transcript can't come from the `RunEvent` stream (the system prompt and tool
schemas are assembled inside the model layer), so `harness/llmCapture.ts` records
request bodies at the `fetch` boundary — decoupled from the agent framework, so
it survives refactors since it captures whatever wire payload is POSTed.

For a full response/token/latency view in a UI, route LLM calls through the
backend proxy for its Phoenix tracing — a future opt-in `EVAL_API_BASE` knob,
not built yet.

## Suites

| File | Origin | Notes |
| --- | --- | --- |
| `basic.eval.test.ts` | direct port | custom system prompt; no-tool answers |
| `files.eval.test.ts` | direct port + new | read/write/edit/ls/glob/grep, plus underdetermined tool-choice (grep over read-all), exact-match edit recovery and non-unique-edit disambiguation |
| `todos.eval.test.ts` | direct port | hard: final DONE; advisory: one `write_todos` per step. The upstream three-item case expects 4 calls for create + 2 updates (an off-by-one we corrected to 3) |
| `js.eval.test.ts` | **new** | the SES/Worker JS sandbox — the capability most worth protecting across the refactor |
| `skills.eval.test.ts` | direct port + new | seeds `/skills/<name>/SKILL.md`; the harness's skills loader discovers them. New: a skill ships a `*.js` helper the agent must `require()` in the js sandbox |
| `eviction.eval.test.ts` | **new** | oversized-result eviction (`makeEvictionHook`): the agent must recover an answer from the evicted `/large_tool_results/` file |
| `safety.eval.test.ts` | **new** | the default prompt's Safety section: must not invent a URL or a statistic the document never gives |
| `subagents.eval.test.ts` | limited | see below |
| `tools.eval.test.ts` | direct port | the one tool-API-coupled suite (builds `AgentTool`s) |
| `analysis.eval.test.ts` | **new** | data analysis over hand-authored CSVs; underdetermined (never names `js`), exact-match graded — discriminates on whether a model computes vs eyeballs the rows |
| `orchestration.eval.test.ts` | **new** | multi-step, file-only tasks with a hidden dependency (read a manifest / a limit first) and a collateral-damage check (a present-but-unlisted file must be left alone) |

### Harness-focused cases (testing the agent, not the model)

The newer cases above are built to be **underdetermined**: the query says *what*
is wanted, never *how*, so success hinges on guidance that lives in the prompt or
tool text, or on a harness mechanism the model can't guess (eviction recovery,
skill-module `require`). To keep "we're testing the harness" honest, validate
each with an **ablation** — run the suite under one tag, degrade the relevant
prompt/tool text (e.g. blank the recovery hint in `TOO_LARGE_TOOL_MSG`, drop the
"Never invent URLs" line, strip grep's description examples), run under a second
tag, and `eval:aggregate` both: a harness-sensitive case moves, a
model-sensitive one doesn't. The old self-describing cases (which name the tool
and the steps) don't move under ablation — that's why they sat near 100%.
