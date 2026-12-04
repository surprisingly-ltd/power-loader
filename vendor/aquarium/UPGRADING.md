# Upgrading

What a host has to change after pulling aquarium. Only changes that need
action from a host are listed, newest first. Apply every entry dated after
your previous pull: the date of your last `Squashed '<prefix>/' changes`
commit. Commit messages say why each change was made; the README describes how
things work now.

Entries start on 27 October 2026. For earlier changes, read aquarium's commit
log.

## 4 December 2026: LLM requests can go through the host's fetch

Optional; nothing changes unless you opt in.

- **Consider `configureAgent({ fetch })`** if your LLM endpoint isn't a
  same-origin proxy. Without it, pi's providers use the global `fetch`, which
  follows a redirect to another origin with the `x-api-key` or bearer header
  and the whole conversation. A fetch that sets `redirect: "error"` stops that.
- **Install with `minimumReleaseAge`**: `pnpm-workspace.yaml` now refuses
  package versions younger than 7 days, frozen installs included.
  `package.json` names the pnpm it is installed with (`packageManager`,
  pnpm 11.3.0), as that setting needs pnpm 11.

## 25 November 2026: the sandbox reads converted files as bytes

Applies if you pass `configureAgent({ textConverters })` or bundle modules into
your sandbox worker.

- **Code that read converted text with `fs.readFile(path, 'utf8')` gets the
  bytes decoded now**, as Node would. Have it call `tools.read_file` instead,
  and fix any skill that says otherwise. `read_file` and `grep` are unchanged,
  and `read_file`'s description now names the converted formats.
- **Describe the modules you pass to `startSandboxWorker`** in
  `configureAgent({ sandboxModules: { name: "how to use it" } })`, so the `js`
  description lists them. Remove any skill or prompt text that only existed
  to tell the model they're there.

## 12 November 2026: Claude over the Anthropic Messages API

Optional; nothing changes unless you opt in.

- **Consider `api: "anthropic-messages"` for a Claude model** whose proxy
  accepts the Messages API (one forwarding to Bedrock
  `InvokeModelWithResponseStream`, say). It keeps prompt caching, thinking and
  tool use native, where a chat-completions translation loses detail. Point
  `apiBase` at the root the SDK appends `/v1/messages` to, and set
  `contextWindow` and `maxTokens` to the model's limits. `cacheRetention`
  replaces `cacheControl` on this path. Your proxy must replace the
  `x-api-key` header, which carries a placeholder when you set no `apiKey`.
- **`contextWindow` and `maxTokens` are now settable** for openai-completions
  too. The defaults are unchanged (400k / 128k).

## 3 November 2026: keep a turn's trace when the page closes

Applies if you pass `configureAgent({ tracer })` in a browser.

- **Call `interruptTraces(reason)` on `pagehide`.** A run's root is otherwise
  delivered only when it ends, so closing the tab mid-turn leaves spans with no
  root, and some viewers, such as Phoenix, don't list those traces at all.
  Everything still open is delivered at once, marked ERROR with `reason`.
- **Make sure your sink can send in time.** Use `sendBeacon` or `fetch` with
  `keepalive`, which browsers limit to about 64 KB in flight. If you buffer per
  run, the root still arrives last, so the buffer flushes as usual.
- **Remove your own workaround** if you end a stand-in root on `pagehide`.

## 3 November 2026: what tool and stopped spans report

Applies if you pass `configureAgent({ tracer })`.

- **Read tool results from their new shape.** On a model's tool call,
  `gen_ai.tool.call.result` is now the content blocks the model saw, not
  `{content, details}`. If you need `details` in a trace, add it yourself in
  `aroundToolCall`. A sandbox `tools.*` call still records what its script
  received.
- **Check anything that reads a tool span's status message.** It's now the first
  line of the error's text, capped, rather than the whole result as JSON.
- **Find stopped turns by `gen_ai.response.finish_reasons`.** A run stopped through
  `runTurn`'s signal is now OK rather than ERROR, on its chat spans and root, and
  the root now carries `["aborted"]`. If you wire that signal to a timeout, a
  timeout looks the same, so mark it yourself if it should count as a failure.

## 2 November 2026: OPFS is gone

The default store has been IndexedDB since 28 July 2026, and OPFS is now removed
entirely. It doesn't show up in Chrome's dev tools, and it's very slow in Firefox.

- **If you last pulled before 28 July 2026, your store changes on this pull.**
  Files in OPFS stop appearing. If you have files to keep, recover
  `migrateOpfsToIdb` and `OpfsFsBackend` from aquarium's history and run the
  migration in your own code: `git show 069306c:src/fs/backends/idb.ts` and
  `git show 069306c:src/fs/backends/opfs.ts`. It overwrites whatever is already
  in IndexedDB, so only run it on a project that has nothing there yet.
- **Remove `migrateOpfsToIdb`, or keep your own copy as above**, and remove any
  code of your own that lists or sweeps OPFS trees.
- **Replace the other removed exports:**
  - `new OpfsFsBackend(root)` becomes `makeUpperBackend(root)`, which picks the
    store the harness itself is using.
  - `deleteIdbTree(root)` becomes `makeUpperBackend(root).delete("/")`.
  - `listIdbChildDirs(root)` becomes `(await makeUpperBackend(root).list("/"))`,
    keeping the entries with `is_dir`. Their paths are `/<name>/`.
  - `cleanupLegacyRoots()` has no replacement. Stop calling it.
- **Clear old OPFS data if you want the space back.** `deleteProjectFs` no longer
  touches OPFS, so a tree left there stays until you remove it:
  `(await navigator.storage.getDirectory()).removeEntry(name, { recursive: true })`.
  Storage is per origin, so remove only your own `fsRoot` directory if you share
  one with another host.
- **`deleteProjectFs` now goes through `upperBackend`** if you supply one, calling
  `delete("/")` on the backend for that project's root. Your backend's `delete`
  has to remove a directory and everything under it.

## 2 November 2026: skills are listed per turn

- **Await `createParentAgent`.** It now reads the skills listing itself, at
  the start of each turn, so it returns a promise. This only affects a host
  that calls `buildAgent()` directly; `runTurn` already awaits it.
- **Drop a `resetAgent()` you call only to list a skill the agent wrote.** The
  listing now picks up anything under `/skills` at the next turn, and mid-turn,
  whether `tools` is an array or a function. You still need `resetAgent()`
  after changing what `configureAgent({ skills })` returns.

## 27 October 2026: host ops, the `workflow` module and `activateChat` are gone

- **Replace `hostOps` with a tool.** `configureAgent({ hostOps })`, the
  `HostOpHandler` type and the sandbox's `workflow` module are removed. Host
  ops skipped `beforeToolCall` and `afterToolCall`, so they were a way round a
  permission gate. Expose the same handler as an `AgentTool` in `tools`
  instead: the model can call it directly, sandboxed code calls it as
  `tools.<name>(args)`, and both go through your hooks. A skill that did
  `require("workflow").run(path, options)` should call the tool instead.
- **Stop calling `activateChat()`.** Each `js` run already gets its own
  worker, so there is no interpreter state to clear between chats. To stop a
  run when the user leaves a chat, abort that turn's `runTurn` signal.

## 27 October 2026: the tracer propagates trace context

Applies if you pass `configureAgent({ tracer })`.

- **Drop trace headers from `headers`.** Each agent's LLM requests now carry
  `traceparent`, naming that agent's own run, and the conversation as
  `baggage`. A `headers` callback that sets either one overrides aquarium's,
  because a host's headers take precedence.
- **Drop a turn span you open yourself.** The run's `invoke_agent` root now
  carries the prompt (`gen_ai.input.messages`) and the reply
  (`gen_ai.output.messages`), so it can be the turn's root. Keep
  `traceContext` only if a run really does belong under something else.
- **Pass the conversation id as `runTurn`'s third argument.** It goes on every
  span as `gen_ai.conversation.id` and into baggage under the same name. If you
  stamped `session.id` or a thread id on spans yourself, stop. If your backend
  reads the conversation from baggage, read `gen_ai.conversation.id`.
- **Add `traceHeaders()` to your own requests to your backend**, so the
  backend's spans nest under the tool call that made them. It is the running
  tool call's span only until that tool's first `await`. A tool that awaits
  before its request should read `traceHeaders()` first and pass the headers
  on. Otherwise the request is attributed to the turn.
