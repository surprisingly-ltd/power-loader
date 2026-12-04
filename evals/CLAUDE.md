# agent-core evals — how to drive them

LLM benchmark for the agent harness. Every case is a **real provider call**:
non-deterministic, costs tokens, needs `AI_API_BASE` / `AI_API_KEY` in the
repo-root `.env`. Design rationale and layout are in `README.md`; this file is
the operating manual.

## Commands

```sh
# from the repo root
EVAL_TAG=prompt-v2 pnpm eval          # full run → results/<day>/<time>__prompt-v2/summary.json
pnpm eval:diff <a.json> <b.json>      # two runs: pass/fail transitions, step/token/shape deltas
pnpm eval:aggregate packages/agent-core/evals/results/*/*__prompt-v2/summary.json
                                            # N runs of one tag: per-case pass rate, mean steps, mean tokens, mean shape

# from packages/agent-core — run a subset
pnpm eval todos                             # one suite (substring-matches the file path)
pnpm eval todos -t "five items"             # one case
```

Env knobs: `EVAL_TAG` (results filename + diff label), `EVAL_MODEL` (override
the resolved model), `EVAL_DEBUG=1` (dump every case's trajectory, not just
failures).

Reasoning + timeout knobs (applied per case in `runEval`'s config):
`EVAL_THINKING` (`off`|`minimal`|`low`|`medium`|`high`|`xhigh` → `thinkingLevel`),
`EVAL_REASONING_OFF` (the `reasoning_effort` value that disables thinking →
`thinkingLevelMap: { off }`; set `none` for Ollama and for OpenAI direct, where
gpt-5.x rejects tool calls unless reasoning is explicitly off — the production
proxy needs neither), and
`EVAL_TURN_TIMEOUT_MS` (per-turn wall-clock cap, default 110000, just under the
120s `testTimeout`; the turn is aborted cleanly so a slow case fails as itself
and frees the worker instead of running on — `0` disables). Local example:
`EVAL_MODEL=gemma4:26b-a4b-it-qat EVAL_REASONING_OFF=none pnpm eval safety`.

## Comparing configurations (prompts, tool APIs, FS layouts)

One run of one case is a coin-flip sample — never read anything into a single
flip. The workflow:

1. Run the suite ~5× under a tag for the baseline, ~5× under a tag for the
   change (hold the model constant).
2. `eval:aggregate` each tag; compare per-case pass rates, mean steps, mean
   tokens and mean shape scores. Token counts come from the provider's streamed
   `usage`, so a change that trims context or tool chatter shows up there even
   when pass/fail holds.
3. `eval:diff` two individual runs only to inspect *what* changed in a
   specific case, not to judge better/worse.

## Scoring model (the rule that keeps the suite reliable)

Two tiers:

- **Hard matchers** (`expect*` helpers from `../harness`) — correctness only:
  right answer, right file state, required tool used, non-empty reply. Only
  these fail a case, and only for things the prompt explicitly demands.
- **Advisory shape** (`runEval`'s `expect:` param) — the ideal trajectory:
  step count, tool-call count, which tool in which step, reply niceties
  (`finalTextMentions`). Scored into the results JSON as named checks; never
  fails the case.

**Never hard-assert step or tool-call counts.** That mis-port (hard
`toBeGreaterThanOrEqual` on counts that are advisory upstream) once made the
todos suite unpassable.

## Debugging a failure

The reporter prints the trajectory (tool calls, observations, final text,
missed shape checks) and writes the full LLM transcript — assembled system
prompt, tool schemas, every message, end-of-turn VFS — to
`results/<day>/<time>__<tag>/debug-<case>.json`, beside the run's `summary.json`.

## Adding a case

Copy a neighbour in `suites/`. Seed the VFS with `initialFiles`, declare the
ideal trajectory in `expect:`, hard-assert only what the prompt explicitly
demands of the outcome. Each case gets a fresh in-memory VFS and agent, so no
inter-case state.
