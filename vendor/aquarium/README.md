# 🐠 Aquarium

`@temporarybeasts/aquarium` is a **browser-resident agent harness** — the
UI-free core of an LLM agent that runs almost entirely in the browser. It
bundles a virtual filesystem, a sandboxed JavaScript execution environment, a
built-in tool set and skill loading, wired around
[`@earendil-works/pi-agent-core`](https://www.npmjs.com/package/@earendil-works/pi-agent-core).
Everything except the LLM HTTP call runs client-side.

It ships no UI and no app-specific code. A host application injects everything
deployment-specific — model id, LLM proxy URL, skills, sandbox host ops, custom
tools — through a single `configureAgent()` call, then drives conversations with
`runTurn()`.

## What's in the box

- **Agent loop** — a per-turn agent built on pi-agent-core that streams
  observable `RunEvent`s (text deltas, tool calls, the final message, done /
  error) back to the caller.
- **Virtual filesystem** — IndexedDB-backed in the browser, in-memory in Node, behind
  one `VirtualFs` facade. Backends are bytes-only; the facade handles text,
  `walk`/`grep`/`glob` and change events, so binary files round-trip losslessly.
- **Sandboxed `js` tool** — runs model-authored JavaScript under
  [SES](https://github.com/endojs/endo/tree/master/packages/ses) in a Web
  Worker, a fresh one per call so nothing a run leaves behind reaches the
  next. The same VFS is
  bridged in over `postMessage`, so sandboxed code reads and writes the same
  files as everything else.
- **Built-in tools** — file ops (`read_file` / `write_file` / `edit_file` /
  `ls` / `glob` / `grep`), `write_todos`, `task` (subagent delegation) and `js`.
  Any group can be switched off per build via
  `configureAgent({ builtinTools: { … } })` — the tool and its system-prompt
  section are both dropped — for use cases that don't warrant, say, a todo list
  or subagents.
- **Skills** — instruction files (and `require()`-able `.js` helpers) the host
  installs into `/skills/`; listed in the system prompt and read on demand.
- **Host tools, static or discovered** — `configureAgent({ tools })` takes
  either a fixed array or a function re-resolved every turn (and again before
  each provider request within a turn), so a host that discovers tools
  mid-conversation can offer them from the very next model call. The turn's
  tools are also reachable inside the `js` sandbox as a `tools` global, under
  their own names (`tools.weather__forecast`); `sandboxTools` narrows which.
- **Tool-call hooks** — `beforeToolCall` and `afterToolCall` let a host veto a
  call before it runs (a permission prompt, say — it may park until the user
  decides) or rewrite its result afterwards. They fire for every call, whether
  the model, a subagent or sandboxed code made it, and are told about it in the
  same terms either way. A blocked call reaches the model as an error result,
  or the script as a rejection. Both chain *after* the harness's own hooks
  rather than replacing them.
- **A request hook** — `beforeRequest` is shown every LLM request before it
  is sent, from the parent agent or a subagent: the model, and every message
  the provider will serialise, system prompt and tool definitions included.
  Resolving lets it go; throwing stops it, so nothing is sent and the turn ends
  with the thrown message as its error (a subagent's refusal comes back to the
  parent as the `task` call's error result instead; see the option's doc). The
  seam for a host that must check what leaves the browser, such as one that
  only sends what its user approved.
- **The host's transport** — `fetch` replaces the global `fetch` for every
  LLM request, the parent agent's and a subagent's, on both apis. The global
  one follows redirects with the key and the conversation; a host that must
  refuse redirects, omit credentials or allow only certain addresses passes
  its own, and sees each request's full URL.
- **Chats and attachments as files** — `saveChat`/`loadChat`/`listChats` keep
  one JSON file per chat under `/chats/`, and `uploadExternalFile` plus
  `composeMessage` put attachments in `/uploads/` and list their paths in the
  message. The system prompt describes both, so the agent can read an earlier
  conversation or an attached file with its ordinary file tools.
- **`aroundToolCall`** — wraps every tool call, receiving the call and a `run`
  that performs it. The seam for anything that must be in scope for the
  *duration* of a call rather than at one end of it: pi offers a hook at each
  end and nothing around the middle, so this is the only way a host can
  establish a context — an OpenTelemetry span, say — that the tool's own work
  runs inside. Like the other hooks it fires for sandbox `tools.*` calls too.
  It runs *inside* `beforeToolCall`/`afterToolCall`, not around them.
- **Tracing** — `configureAgent({ tracer })` receives one OTel-shaped record
  per finished span of every run: an `invoke_agent` root per run, a `chat` span
  per LLM request (with token usage, recorded even for failed requests), an
  `execute_tool` span per tool call — including sandbox `tools.*` calls under
  their `js` run and `task` subagent runs nested under their tool call, which
  no host-side subscriber could see. Attribute names follow the OTel `gen_ai.*`
  conventions with `aquarium.*` for the rest, so a host can store spans however
  it likes and export OTLP/JSON without this package depending on any OTel
  library. `configureAgent({ traceContext })` says which trace a run joins and
  which span it hangs under — a callback, because it is resolved per `runTurn`
  rather than per configuration. The sink is synchronous and fire-and-forget,
  called as each span closes: children before parents, and each run's root
  last, identified by `spanId === runId`. Every call is wrapped — a throwing
  sink loses its own span, never the turn. See `src/trace.ts`. `toOtlp` encodes
  a batch of spans as an OTLP/JSON request body, for a collector that takes JSON:
  Phoenix accepts only protobuf.

  A host must keep the ids it's given, because the run's requests have already
  named them. An OTel SDK mints its own when it creates a span, so export through
  one by handing these to its span processor as finished spans.

  A run's root arrives only when the run ends, so a browser host should call
  `interruptTraces(reason)` on `pagehide`. It closes every open run synchronously,
  and the sink has to send what it gets with `sendBeacon` or a `keepalive` fetch.
  A stopped run reports `done` before its root arrives.

  `runTurn`'s thread id is the conversation: every span carries it as
  `gen_ai.conversation.id`, which is how a viewer groups a conversation's
  turns. Each run's root carries its prompt and reply as
  `gen_ai.input.messages` and `gen_ai.output.messages`.

  With a tracer set, the harness also propagates the trace. Each agent's LLM
  requests carry `traceparent` naming its own run, plus the conversation as
  `baggage`, so a backend's spans for them join the trace. For the host's own
  requests, `traceHeaders()` returns the same headers for the span that is
  running: a tool call's, during the synchronous part of its `execute` (up to
  its first `await`), otherwise the turn's root. A tool that awaits something
  before its first request is therefore attributed to the turn. See
  `src/traceHeaders.ts`.

  ```ts
  configureAgent({
    tracer: (span) => spans.push(span),
    tracerAgentName: "my-agent",
    // The span this turn belongs under, read afresh for every run.
    traceContext: () => ({ traceId: request.traceId, parentSpanId: request.spanId }),
  });

  // In the host's HTTP client:
  fetch(url, { headers: { ...traceHeaders(), ...headers } });
  ```

## Design intent

- **Host-agnostic and UI-free.** The package reads no `window` / `import.meta`
  globals and imports no app code. It ships no skills of its own — skills are, by
  definition, additional. Anything app- or deployment-specific is injected via
  `configureAgent()`.
- **One filesystem, one source of truth.** The `js` sandbox and the file tools
  share the same `VirtualFs`. State lives in the store (IndexedDB) and in the caller's
  history store — not in agent or UI state. The per-turn agent is rebuilt each
  `runTurn()`.
- **Sandbox by default.** Model-authored code never touches the host realm: it
  runs locked-down in an isolated Compartment, reaching the outside world only
  through a narrow `postMessage` bridge: fs ops, and calls to the agent's own
  tools through `tools.*`, which pass the same hooks as the model's calls.
- **Generic core, host-injected extras.** The sandbox ships only base modules
  (`fs`, `path`, `os`, `buffer`, `console`). Heavier, app-specific
  libraries (e.g. PDF / DOCX / XLSX) are bundled by the host into its own worker
  entry and passed in, and described to the model with `sandboxModules` —
  keeping the core dependency-light.
- **Runnable in Node.** Because the filesystem and the sandbox are both
  virtualised, the whole harness runs off-browser: pick the in-memory FS
  backend and the worker-thread JS sandbox.

## Using it

```ts
import { configureAgent, runTurn } from "@temporarybeasts/aquarium";

// Once, at boot:
configureAgent({
  model: "gpt-5.4-nano",
  apiBase: `${location.origin}/api/llm`,      // OpenAI-compatible proxy
  skills: () => loadAppSkills(),              // optional
  spawnJsWorker: () => new Worker(/* … */),  // browser: host-owned worker
  // spawnJsWorker: spawnSandboxWorker,        // Node: from "@temporarybeasts/aquarium/node"
});

// Per user message:
for await (const event of runTurn(history, userMessage, threadId)) {
  // handle text deltas, tool calls, completion, errors …
}
```

`configureAgent()` must be called before the first run. In the browser supply
`spawnJsWorker`; in Node pass `spawnSandboxWorker` from
`@temporarybeasts/aquarium/node`, which runs the sandbox in a worker thread (the
host needs `tsx` installed). The built-in system prompt
is a general-purpose default; pass `systemPrompt` to give the agent a specific
role and describe any extra tools or data it has.

The proxy speaks OpenAI chat completions by default. For a Claude model behind
a proxy that accepts the Anthropic Messages API (one that forwards to Bedrock
`InvokeModelWithResponseStream`, say), pass `api: "anthropic-messages"` and the
root the SDK appends `/v1/messages?beta=true` to. pi then places the
prompt-cache breakpoints itself, and `cacheRetention` picks the TTL. Without
an `apiKey`, a placeholder goes out as `x-api-key`, which the proxy must
replace. `contextWindow` and `maxTokens` apply to either protocol, but set them
for a Claude model, since Anthropic rejects a `max_tokens` above its cap:

```ts
configureAgent({
  model: "claude-…",
  api: "anthropic-messages",
  apiBase: `${location.origin}/api/llm/anthropic`,
  cacheRetention: "short",                    // "none" | "short" (5 min) | "long" (1 h)
  contextWindow: 200_000, maxTokens: 64_000,  // the model's limits
});
```

A host that discovers its tools at runtime passes a function rather than an
array, and can gate the calls it considers risky:

```ts
configureAgent({
  // …
  tools: () => activeCapabilityTools(),   // re-resolved every turn
  // Consulted for the model's calls and for tools.weather__forecast() in js alike.
  beforeToolCall: async (call, signal) => {
    if (!needsApproval(call.toolName)) return undefined;
    return (await askUser(call, signal)) ? undefined : { block: true, reason: "Declined." };
  },
});
```

The harness awaits `beforeToolCall`, so parking on a user decision genuinely
pauses the turn, or the script that made the call. Honour `signal`, or a
cancelled turn leaves the hook pending forever.

`describeBuiltinCall(name, args)` gives a status line for the built-in tools
("Reading /uploads/q3.pdf"), and an `error` event's message is already
readable (see `readableLlmError`).

To attach images to a prompt, pass them as `runTurn`'s optional fourth argument
and persist them on the user `PersistedMessage` so they survive into later turns:

```ts
import type { ImageContent } from "@temporarybeasts/aquarium";

const images: ImageContent[] = [{ type: "image", mimeType: "image/png", data: base64Png }];
for await (const event of runTurn(history, userMessage, threadId, images)) { … }
// store the same images on the user message you append to `history`:
history.push({ id, role: "user", content: userMessage, images, createdAt });
```

(`data` is raw base64, no `data:` URL prefix.) The model must declare image
input — the default descriptor does. Images already on the VFS need no special
handling: the agent reads them with `read_file`, which returns an image block.

See [`src/index.ts`](src/index.ts) for the full public surface.

## Repo layout

```
src/
  index.ts        public surface
  config.ts       configureAgent() — injected model/apiBase/skills/tools/worker
  build.ts        runtime assembly: model + prompts + tool set per turn
  runtime.ts      runTurn(): per-turn agent + history conversion
  agentEvents.ts  RunEvent union + pi-event bridges
  chats.ts        chat transcripts as /chats/<id>.json
  otlp.ts         trace spans as an OTLP/JSON body
  llm.ts          pi-ai model descriptor: OpenAI chat completions or Anthropic Messages
  prompts.ts      system prompt assembly + skills metadata
  promptText.ts   system-prompt sections, tool descriptions, result strings
  fs/             VirtualFs facade + IndexedDB/memory backends + path/uploads/attachments
  js/             SES sandbox: run core, worker runtime, bridge, shims
  tools/          js, files, todos, task, and their calls described in words
evals/            LLM behaviour benchmark (real model calls; see evals/README.md)
```

## Develop

```sh
pnpm install
pnpm typecheck
pnpm test          # vitest, Node env — offline unit tests
pnpm eval          # LLM benchmark — makes real model calls (needs an API key)
```

`pnpm test` is offline because the FS and sandbox are virtualised. The eval
suite under `evals/` calls a real model and is kept out of `pnpm test`.

## Consuming via git subtree

Aquarium is developed here and vendored into host apps as a git **subtree**
(a host app mounts it at, say, `packages/agent-core`). Hosts take updates with:

```sh
git subtree pull --prefix=<dir> git@github.com:temporarybeasts/aquarium.git main --squash
```

and send fixes back with `git subtree push`. The import specifier
`@temporarybeasts/aquarium` is the same wherever it's mounted.
