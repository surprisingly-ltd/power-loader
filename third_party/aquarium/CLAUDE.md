# 🐠 Aquarium — project notes for Claude

`@temporarybeasts/aquarium` is a UI-free, browser-resident agent harness built
on `@earendil-works/pi-agent-core`. See `README.md` for the overview; this file
is the working notes — the bits that aren't obvious from the code alone.

## Run it

```sh
pnpm install
pnpm typecheck     # tsc over src + evals
pnpm test          # vitest, Node env — offline unit tests
pnpm eval          # LLM benchmark — real model calls, needs an API key
```

`pnpm test` is offline and fast because the filesystem and the JS sandbox are
both virtualised (see below). The eval suite under `evals/` makes real LLM calls
and is deliberately excluded from `pnpm test` (it has its own
`evals/vitest.config.ts`). Evals read `AI_API_KEY` (OpenAI-compatible) from a
repo-root `.env` — never commit it. See `evals/CLAUDE.md` for the eval workflow.

## What this package is (and isn't)

It is the agent core only: the VFS, the JS sandbox, the tools, the prompts and
the pi-agent-core wiring. It is host-agnostic — it reads no `window` /
`import.meta` globals, imports no app code, and ships no skills of its own.
Everything deployment-specific (model id, LLM proxy origin, skills, tools, the
sandbox worker) is injected by the host via `configureAgent()`
(`src/config.ts`), called once at boot. Keep it that way: new app- or
deployment-specific behaviour belongs in the host, injected through
`AgentConfig`, not hard-coded here.

## Things that will bite you

- **The VFS is the source of truth**, not agent state. The `js` sandbox and the
  file tools read/write the same `VirtualFs`. State lives in the store
  (IndexedDB/memory) and in the caller's history; the per-turn agent is rebuilt
  on each `runTurn`.
- **`VirtualFs` is a facade over a pluggable `FsBackend`** (`src/fs/backend.ts`).
  Backends are **bytes-only** — text encode/decode, `walk`/`grep`/`glob` and
  change events all live in the facade, so binary files round-trip losslessly
  through any store. Tests inject a known instance with `setVfsForTesting(new
  VirtualFs(new MemoryFsBackend()))`. Don't push facade logic down into the
  backends.
- **The default backend is an overlay, not a single store** (`src/fs/backends/`).
  `getVfs()` builds an `OverlayFsBackend`: one **writable upper** (`IdbFsBackend`
  where there's IndexedDB, else `MemoryFsBackend`, or the host's `upperBackend`)
  over ordered **read-only lowers**.
  Reads/`list`/`isDir` are upper-first so the upper shadows a lower of the same
  name; writes and `mkdir` always land in the upper, so writing over a built-in
  is a copy-up that shadows it; `delete` throws on a path that lives only in a
  read-only lower (no whiteouts). Because the overlay is itself an `FsBackend`,
  the facade and everything above it are oblivious to layering. An overlay with
  no lowers behaves exactly like the bare upper. Leaf lowers: `ReadOnlyFsBackend`
  (fixed in-memory set — bundle/skills) and `FetchFsBackend` (manifest-driven,
  fetches bytes lazily on read and caches them in memory; `exists`/`isDir`/`list`
  answer from the manifest with no network).
- **Mounts sit outside the layering.** A host `config.mounts` entry
  (`{ path, backend }`) sends everything at or below its path to that backend,
  writes included, from the file tools and the sandbox alike: no copy-up, and
  the layers' own entries there are hidden. It's how a host keeps a writable
  subtree somewhere else (a server); the backend can refuse a write by
  throwing. Attached by `ensureSkillsOnDisk` via `setMounts`, memoized like
  `readonlyLayers`.
- **Text converters are the file tools' view, not the sandbox's.** A host's
  `config.textConverters` (by extension) are applied in `VirtualFs.readText`,
  so `read_file`, `grep` and `edit_file` all see the same text of, say, a PDF,
  and `read_file`'s description names the converted formats (without that, a
  model takes a PDF for binary and never tries). The sandbox's `fs` reads bytes
  and decodes them as Node does, `utf8` included: an encoding that silently
  meant "convert" changed what ordinary code means, and no model guessed it.
  Code gets the text from `tools.read_file`, which the `js` description says
  when there are converters. They apply to mounts too, so a mount should
  serve original bytes for a converted extension, not text. Since the text is
  only a view, `writeText` refuses a converted path (so `write_file` and
  `edit_file` can't replace the original), and `grep` over a directory skips
  converted files, because a host's conversion may be a costly model call.
- **Skills are a read-only layer, not files copied onto disk.** `ensureSkillsOnDisk`
  resolves `config.skills` into a `ReadOnlyFsBackend` and attaches it (plus any
  host `config.readonlyLayers`) via `setReadonlyLayers`. So `/skills` is a mix of
  built-ins (from the lower) and agent-written files (in the writable upper), and
  an agent edit to a built-in copies up and **persists** across boots instead of
  being overwritten. Host `readonlyLayers` are memoized per config identity so a
  `FetchFsBackend`'s cache stays warm across turns; `skills` is re-resolved each
  call.
- **JS is sandboxed with SES.** The `js` tool runs code in a Web Worker that
  calls `lockdown()` and evaluates it in a `Compartment`. Each run gets its own
  worker (`src/js/runner.ts`): a Compartment doesn't stop a run's timers acting
  in the next run, nor its changes to the unhardened endowments carrying over,
  so don't go back to reusing one. The shared
  `VirtualFs` is bridged in over `postMessage` so fs reads/writes inside the
  sandbox hit the same store as everything else. The run/drain core
  (`src/js/run.ts::runSandboxed`) is transport-agnostic — the worker
  (`src/js/workerRuntime.ts`) is just postMessage plumbing around it. Node has
  no Web Workers, so a Node host (and our tests and evals) passes
  `spawnJsWorker: spawnSandboxWorker` from `src/node/spawn.ts`, which runs the
  same worker in a worker thread dressed as a Web Worker. Never run the sandbox
  in the host's own thread: `lockdown()` hardens whatever realm it runs in, and
  host libraries assign over frozen intrinsics (the openai SDK does on every
  streamed request). The Node worker also refuses `fetch`, since a thread has
  no origin for the same-origin check to compare against.
- **Skill `.js` files are require()-able.** On every `js` call,
  `src/tools/js.ts` walks `/skills/**/*.js` and ships each file to the worker as
  an `extraModules` map keyed by basename, so sandboxed code can
  `require("<basename>")`. Skill modules evaluate in the same Compartment as user
  code and share `require`.
- **The sandbox can call the agent's own tools.** `src/js/sandboxTools.ts` holds
  the turn's toolset (registered by `src/build.ts` as it assembles it, so a tool
  discovered mid-turn is callable from the next `js` run). A tool's key is its
  own name, unchanged — `weather__forecast` is `tools.weather__forecast`, a bare
  `grep` is `tools.grep`, an awkward name is `tools["dps-jira__search"]` — and
  `src/js/bridge.ts` answers the `tools.call` op by running that very
  `AgentTool`. There is no second implementation of a tool for the sandbox:
  native and sandbox calls hit the same object, so they can't drift.
  `configureAgent({ sandboxTools })` narrows what's admitted; `js` and `task`
  are stripped either side of that filter, so no host can admit them (recursion,
  and an unbounded nested agent inside one tool call the timeout doesn't cover).
  A host running code outside a turn passes `ExecuteOptions.tools` instead:
  the run gets those tools, under the same admission rules, whatever the
  registered set holds (nothing, before the first turn).
  Four things to remember: the endowment is *absent* (not empty) when nothing is
  admitted, so code touching `tools` gets an ordinary `ReferenceError`; a call
  returns the tool's `details` when it set one and otherwise its `content` as a
  string (an image becomes a placeholder), which is how a tool serves data to
  code and a message to the model from one `execute` — the type depends on the
  tool, never the call, and a host setting `details` should describe its shape
  in the tool's description;
  arguments and returns cross `postMessage`, so they must be
  structured-clone-safe; and the runner's timeout (5s by default, set via
  `configureAgent({ jsTimeoutMs })`) pauses while any tool call is in flight,
  so it bounds only the script's own execution — a slow tool never trips it.
  Each call gets an `AbortSignal` that fires when the run is aborted, times out,
  or ends with the call still unawaited; a host tool should pass it on to
  whatever it's waiting for. A sandbox
  call's id is the issuing `js` call's id plus `/sandbox-<n>` (the prefix sits
  in the run's `BridgeContext` on the main thread, so concurrent runs stay
  distinct), which is how a
  host renders a sandbox call's artefacts under the `js` entry.
- **A sandbox tool call never enters pi's loop, so it runs pi's pipeline
  itself.** `tools.call` runs inside `jsTool.execute`, where pi's
  `beforeToolCall`/`afterToolCall` can't reach. So the host's hooks are typed
  on our own `ToolCallContext` (`{ toolName, toolCallId, args }`), not pi's
  context, and adapted into pi's terms (`piBeforeToolCall`/`piAfterToolCall`
  in `src/hooks.ts`) for two places: chained after the harness's own hooks on
  the model path, and handed to pi's exported `runToolCall` by
  `callSandboxTool`, so a sandbox call goes through pi's own pipeline — prepare
  and validate args, before, abort check, execute, after. That needs a stub
  assistant message and agent context, which the adapters discard. The
  harness's own hooks are model-path only: the
  `write_todos` guard reads the assistant message, and eviction protects the
  model's context, which code doesn't share. Any new path that runs a tool
  must call the host's hooks too, or it becomes a way round a permission
  prompt. A sandbox call waiting on `beforeToolCall` doesn't trip the run's
  timeout, because the runner pauses while any `tools.call` is in flight.
- **`config.tools` may be a function, and it re-resolves mid-turn.** An array is
  read once at build; a function is awaited per turn by `runTurn` *and* again
  before each provider request, via the `prepareNextTurnWithContext` hook wired
  in `src/build.ts`. That's what lets a capability engaged during a turn be
  callable on the very next model call. pi replaces the whole turn context with
  what the hook returns, so we return the context pi handed us with only the
  tools swapped (or left alone, for an array) — its `messages` is pi's own
  per-turn snapshot, and
  passing it through untouched is what keeps message bookkeeping pi's problem
  rather than ours. Don't substitute `state.messages` there: pi appends to the
  array the hook returns *and* maintains `state.messages`, so handing back that
  array double-appends. The same hook re-reads the skills listing from
  `/skills` whatever form `tools` takes, and `createParentAgent` reads it at
  turn start, so a skill the agent writes is listed without a `resetAgent()`.
  Subagents keep the turn-start snapshot, and the system prompt's skills list
  only refreshes on the parent. That snapshot is why
  `configureAgent({ subagentTools })` exists: a host tool that *acquires* other
  tools (discovery/activation) is a trap in a subagent, which can call it and
  mutate global state but will never see the result in its own toolset — so the
  host filters such tools out of the set the subagent inherits.
- **pi keeps the system prompt and tool declarations in the transcript.** The
  agent's `state.messages` opens with a system message holding the prompt and
  the declared tools, so seeding history must append to it — assigning history
  wholesale silently drops the prompt and every tool. Later changes are more
  system messages: pi appends one itself when the executable tools differ from
  the declared ones, and `build.ts` appends one patching the `skills` section
  (the parent prompt is built as a message with named sections for exactly
  this). The models we build don't take mid-conversation system messages, so
  pi collapses them all into one leading prompt on the wire; the bridges ignore
  them because they filter by role.
- **Host tool-call hooks chain after the harness's own** (`src/hooks.ts`). A
  host's `beforeToolCall` runs after the internal parallel-`write_todos` guard
  and is skipped entirely when the guard blocks; its `afterToolCall` runs after
  oversized-result eviction and sees the evicted result, its overrides winning
  field-by-field. A host can therefore never disable either built-in. Both hooks
  receive pi's `AbortSignal`, which matters for `beforeToolCall`: it's allowed
  to park indefinitely (that's how a permission prompt works), so a hook that
  ignores the signal leaks a pending promise on every cancelled turn.
- **`aroundToolCall` is a wrapper on `execute`, not a hook in the loop**
  (`withAroundToolCall` in `src/hooks.ts`). pi has no seam that wraps a call —
  `beforeToolCall`/`afterToolCall` sit at either end — and "around" is what a
  host needs to hold a context open across one. pi invokes a tool as
  `tool.execute(...)`, so replacing `execute` where the toolset is assembled
  *is* the seam. It is applied in `build.ts` at both assembly points (parent and
  subagent), and the parent's wrapped list is the one handed to
  `setSandboxTools` — which is how it fires for a `tools.*` call too. Three
  consequences to keep in mind: it runs *inside* the before/after hooks, so it
  cannot see `beforeToolCall`; a host that doesn't call `run()` substitutes a
  result rather than vetoing (that's `beforeToolCall`'s job); and `run()` rejects
  when a tool throws, so a hook that catches must rethrow.
- **The sandbox ships only base modules** (`fs`, `path`, `os`, `buffer`,
  `console`). It depends on no document libraries by design, so it
  stays generic. Heavier native modules (e.g. PDF/DOCX/XLSX) are added by the
  *host*: it imports them into its own worker entry and passes them to
  `startSandboxWorker` (the `@temporarybeasts/aquarium/worker` export,
  `src/js/workerRuntime.ts`). Live module objects can't cross the `postMessage`
  boundary, so that build-time worker entry is the only seam for adding native
  `require()`-able modules. The host describes them in
  `configureAgent({ sandboxModules })`, which the `js` description lists: the
  main thread can't see what the worker bundled, and a model doesn't use a
  library it isn't told about (it reaches for the one it knows, such as
  SheetJS's `xlsx`, and hand-parses the ZIP when that fails). Every `js` run
  starts a fresh worker that evaluates the whole entry, so a heavy library
  costs every run, not just the ones that use it. `src/js/worker.ts` is the
  base-only fallback worker for standalone use.
- **The filesystem section of the prompt is a contract the harness keeps.** It
  tells the model that `/chats/<datetime>.json` holds past conversations and
  that a message lists its attachments under `ATTACHMENTS_HEADER`. So the
  chat file format and id (`src/chats.ts`) and the attachment block
  (`composeMessage`/`splitMessage` in `src/fs/uploads.ts`) live here, not in
  hosts, where a host's own choice could quietly break the promise.
- **Model-visible text lives in `src/promptText.ts`.** The system-prompt
  sections, the tool descriptions and the result-string formats (with the JSON
  schemas in `src/tools/`) are what the model actually sees. Changing any of it
  is a prompt change — don't reword casually; run the evals to justify a change
  (see "When making changes").
- **The system prompt is one coherent prompt with a consumer seam.**
  `src/prompts.ts` assembles it from the sections in `src/promptText.ts` plus a
  role block. The role block is the seam: `src/build.ts` supplies a
  general-purpose default (`DEFAULT_SYSTEM_PROMPT`), and a host overrides it via
  `configureAgent({ systemPrompt })` to give the agent its role and describe any
  extra tools or data. The other sections are package-owned and always present,
  so a host writes only the role block.
- **Tracing is a second subscriber, not part of the RunEvent bridge.**
  `configureAgent({ tracer })` attaches `attachTraceBridge` (src/trace.ts) in
  `runTurn` beside `attachParentBridge`; the two share no state, and `RunEvent`
  is untouched. The sink contract is strict: synchronous, called per span as it
  CLOSES (each run's root last), every call try/caught so a throwing sink loses
  its own span and never the turn. Three wrinkles to remember: subagent spans
  are wired through `createTaskTool({ trace })` with a late-bound
  `spanIdForToolCall` (the bridge attaches *after* `createParentAgent` returns
  — see the holder in runtime.ts); sandbox `tools.*` spans are registered from
  the bridge via `setSandboxSpanEmitter` because only the bridge knows the open
  `js` span's id (keyed by the `js` call id, since js runs can overlap); and the
  `TRACE_MAX_SPANS` cap is
  per bridge attachment (per run), so a trace with subagents can exceed it in
  total — each run reports its own drops. A model-path tool span records the
  content the model saw, and a sandbox call's records what its script received,
  so `details` reaches a trace only when code was given it.
- **`interruptTraces` closes runs from outside the event stream.** A host calls it
  on `pagehide`, since `agent_end` won't come. `src/trace.ts` keeps the open runs
  in a module-level set, because the bridges are local to `runTurn` and the `task`
  tool, and closes them latest first so a subagent's root precedes the parent's
  `task` span. A closed bridge has `root` null, so whatever the agent does next is
  ignored, and a sandbox call that settles late finds its finisher already spent.
- **A run is identified by `runId`, not by shape.** Every span carries the id
  of its run's root, and `spanId === runId` is how a sink knows a run's spans
  are all delivered. Both of the tempting alternatives are wrong: a run root
  has a `parentSpanId` whenever the host supplied one, and a subagent's root is
  an `invoke_agent` span that arrives mid-stream. Runs interleave once
  subagents are on, so a sink that buffers must bucket by `runId`.
- **`traceContext` is a callback for the same reason `tools` and `headers`
  are.** `configureAgent` runs once per conversation; the span a run belongs
  under is whatever the host is doing at `runTurn` time. It is resolved per run
  in `runtime.ts`, and `resolveTraceRunContext` drops any id that isn't
  W3C-shaped hex rather than emitting one that would fail far downstream,
  reporting it on the root span as `aquarium.trace.host_context_invalid`.
- **Trace propagation tracks a synchronous window, not async context.** A
  browser has no async-local storage, so `src/traceHeaders.ts` makes a tool
  call's span active only while its `execute` runs up to the first `await`
  (`withTraceContext`, applied innermost in `build.ts`, under
  `aroundToolCall`). The bridge registers each tool span by tool-call id at
  `tool_execution_start`, which pi emits before `execute`, and sandbox calls
  register theirs when they start: that is why the sandbox span emitter
  returns a finisher rather than reporting a finished call. LLM requests don't
  use the window at all: each agent gets its own `makeStreamFn` bound to its
  run's root, so a subagent's requests name the subagent.

- **Three package entry points.** `.` → `src/index.ts` (the harness); `./worker`
  → `src/js/workerRuntime.ts` (`startSandboxWorker`, the host's worker seam);
  `./node` → `src/node/spawn.ts` (`spawnSandboxWorker`, the Node sandbox). Keep
  `node:` imports behind `./node` so they never reach a browser bundle. Keep all
  three working.

- **One conversation per process at a time.** The config, the VFS and its
  overlay, the sandbox's registered tools, the JS runner and the memoized agent
  are all module-level singletons. Two `runTurn`s in flight at once (two chats
  in one page, or evals run concurrently in one process) share the sandbox's
  tool set and the active project's VFS, and the later turn's registrations
  win. The evals get their parallelism from separate worker processes for this
  reason (`evals/vitest.config.ts`). A host that needs concurrent conversations
  in one process needs these turned into instances first.
- **The sandbox's `fs` is not a tool call.** Hooks see the model's and the
  sandbox's tool calls, but code reading or writing through `fs` goes straight
  to the VFS. A permission gate on `write_file` therefore doesn't cover `js`;
  a subtree that must refuse writes belongs behind a mount.

## How it's consumed

Aquarium is vendored into host apps as a git **subtree** (a host app mounts it
at, say, `packages/agent-core`). Changes can flow both ways: hosts
`git subtree pull … --squash` to take updates and `git subtree push` to send
fixes back. The package name `@temporarybeasts/aquarium` is the import specifier
wherever it's mounted.

## When making changes

- Run `pnpm typecheck` and `pnpm test` before calling a change done.
- If a host has to change anything after pulling the change (a removed or
  renamed export, a new default that conflicts with what hosts did themselves,
  something hosts should now adopt), add an entry to `UPGRADING.md` in the same
  commit. Hosts get only squashed commits, so this is where they learn it.
- If you touch anything model-visible (`src/promptText.ts`, prompt assembly in
  `src/prompts.ts`, tool result formats), run `pnpm eval` to check for
  regressions.
- Keep the core host-agnostic: no `window` / `import.meta`, no app imports, no
  bundled skills.
