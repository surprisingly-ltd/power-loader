/**
 * Injected configuration for the agent harness.
 *
 * The package is browser-only but otherwise self-contained: it reads no
 * `window`/`import.meta` globals and imports no app code. Everything app- or
 * deployment-specific (model id, LLM proxy origin, app skills, app tools) is
 * supplied here by the host via `configureAgent` at boot.
 *
 * Held in its own module so `tools/js` and the sandbox can read config without
 * a `build` ↔ `tools/js` import cycle.
 */

import type {
  AfterToolCallResult,
  AgentTool,
  BeforeToolCallResult,
} from "@earendil-works/pi-agent-core";
import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { Api, Model, ModelThinkingLevel, ThinkingLevelMap, TranscriptContext } from "@earendil-works/pi-ai";
import {
  setFsRoot,
  setTextConverters,
  setUpperBackendFactory,
  type TextConverter,
} from "./fs/vfs";
import type { FsBackend } from "./fs/backend";
import type { Mount } from "./fs/backends/overlay";
import type { JsExecutor } from "./js/runner";
import type { TraceRunContext, TraceSink } from "./trace";

/**
 * The call a tool-call hook is told about. The same shape whichever way the
 * call arrived — issued by the model, by a `task` subagent, or by code in the
 * `js` sandbox calling `tools.*` — so one hook covers all three. A sandbox
 * call's `toolCallId` starts with the issuing `js` call's id (see
 * `sandboxCallIdPrefix`).
 *
 * Deliberately not pi's hook context: that carries the assistant message and
 * agent context of a model-issued call, which a sandbox call doesn't have.
 */
export interface ToolCallContext {
  toolName: string;
  toolCallId: string;
  /** Validated arguments, after the tool's `prepareArguments`. */
  args: unknown;
}

/** What {@link AfterToolCall} is told: the call and what it produced. */
export interface ToolCallResultContext extends ToolCallContext {
  result: AgentToolResult<unknown>;
  isError: boolean;
}

/**
 * A host hook consulted before every tool call executes — the seam for a
 * permission gate or any other pre-flight veto. Resolve `{ block: true, reason }`
 * to reject the call or `undefined` to allow it. A model sees `reason` as the
 * tool's error result; sandboxed code sees its `tools.*` call reject with
 * `reason` as the message. See {@link AgentConfig.beforeToolCall}.
 *
 * It's awaited, so it may take arbitrarily long, e.g. resolving only once a
 * user approves in the UI. A hook that can wait indefinitely must honour
 * `signal`: it fires when the turn is cancelled, and a hook that ignores it
 * leaves a promise pending for the life of the page (and, for a prompt-driven
 * gate, its UI on screen).
 */
export type BeforeToolCall = (
  call: ToolCallContext,
  signal?: AbortSignal,
) => Promise<BeforeToolCallResult | undefined>;

/**
 * A host hook that *wraps* each tool call: it receives the call and a `run`
 * that performs it, and must return `run`'s result. The seam for anything that
 * has to be in scope for the duration of a call rather than at one end of it —
 * a timer, a concurrency limit, or an OpenTelemetry span, which is what
 * motivated it: a request the tool makes can only be nested inside the call if
 * something opened a span *before* the call and held it open.
 *
 * Two things to know, because neither is guessable:
 *
 * - **`run()` must be called exactly once**, and its result returned. Not
 *   calling it substitutes a result for the tool without running it; to *veto*
 *   a call, use `beforeToolCall`, which says so plainly and reports the block
 *   as an error.
 * - **It wraps the tool, not the hooks.** `beforeToolCall` and `afterToolCall`
 *   run around the invocation of the tool, and this wraps that invocation, so
 *   it runs *inside* both. A host wanting to time an approval prompt is
 *   measuring `beforeToolCall`, which this will not see.
 *
 * A tool reports failure by throwing, so `run()` rejects on a failed call. A
 * hook that catches must rethrow, or the failure becomes a success.
 */
export type AroundToolCall = (
  call: ToolCallContext,
  run: () => Promise<AgentToolResult<unknown>>,
) => Promise<AgentToolResult<unknown>>;

/**
 * A host hook run after each tool call completes; the counterpart to
 * {@link BeforeToolCall}. Return overrides for the result's fields, or
 * `undefined` to leave it as it is. See {@link AgentConfig.afterToolCall}.
 */
export type AfterToolCall = (
  call: ToolCallResultContext,
  signal?: AbortSignal,
) => Promise<AfterToolCallResult | undefined>;

/** What {@link BeforeRequest} is told: the request about to go to the model. */
export interface RequestContext {
  /** The model the request is for (its id and api). */
  model: Model<Api>;
  /**
   * Everything the request carries to the model, as the provider will
   * serialise it: every message, including the system messages that hold the
   * system prompt and the tool definitions.
   */
  context: TranscriptContext;
}

/**
 * A host hook consulted before every LLM request is sent, on the parent agent
 * and the `task` subagent alike. Resolve to let the request go; throw (or
 * reject) to stop it: nothing is sent, and (for the parent agent) the turn
 * ends with the thrown error's message as its error. See
 * {@link AgentConfig.beforeRequest}.
 */
export type BeforeRequest = (request: RequestContext, signal?: AbortSignal) => Promise<void> | void;

/**
 * A skill file to install into the VFS at `path` (e.g.
 * `/skills/<name>/SKILL.md` or a helper `.js`). agent-core ships none — skills
 * are, by definition, additional: the host supplies them via `skills`.
 */
export interface SkillFile {
  path: string;
  content: string;
}

/**
 * Per-tool switches for the built-in tools. Each is enabled by default; set one
 * to `false` to drop both the tool and the system-prompt section that describes
 * it, so the model is never told about a tool it doesn't have. Use this for
 * builds that don't warrant the full set — e.g. a simple Q&A build with no
 * `write_todos` and no `task` subagent. Host-injected `tools` are never affected.
 *
 * `files` and `js` are load-bearing: the harness is fundamentally a virtual
 * filesystem plus a code sandbox, and skills are read from disk with
 * `read_file`. Disable them only for a build that genuinely needs neither.
 */
export interface BuiltinToolToggles {
  /** The `js` code-execution sandbox tool. */
  js?: boolean;
  /** The six filesystem tools: ls, read_file, write_file, edit_file, glob, grep. */
  files?: boolean;
  /** The `write_todos` planning tool and the planning prompt section. */
  todos?: boolean;
  /** The `task` subagent-delegation tool and the delegation prompt section. */
  task?: boolean;
}

/** The LLM wire protocols the harness can speak; see {@link AgentConfig.api}. */
export type AgentApi = "openai-completions" | "anthropic-messages";

export interface AgentConfig {
  /** Model id the chat agent talks to (e.g. "gpt-5.4-nano"). */
  model: string;
  /**
   * Directory under which ALL of the harness's storage lives
   * (project trees and the default unscoped VFS), e.g. "/myapp" →
   * "/myapp/projects/<id>/...". Browser storage is shared per origin, so set this
   * to keep multiple aquarium hosts on one origin from sharing or clobbering
   * each other's files. Defaults to "/".
   */
  fsRoot?: string;
  /**
   * Factory for the VFS's writable upper layer, given the root path the
   * harness would otherwise have used (see {@link fsRoot}). Omit it to let the
   * harness pick IndexedDB or memory for the environment. A host that
   * runs outside the browser supplies its own durable store here, e.g. a
   * directory on disk.
   */
  upperBackend?: (rootPath: string) => FsBackend;
  /**
   * Text views of binary formats, keyed by lower-case extension without the
   * dot (e.g. `{ pdf: (bytes, path) => extractText(bytes) }`). The file tools
   * (`read_file`, `grep`) show the converter's output, and `read_file`'s
   * description names the formats. The sandbox's `fs` reads the original
   * bytes, as Node's does; code gets the text from `tools.read_file`. The host
   * owns the conversion, and any caching it needs.
   */
  textConverters?: Record<string, TextConverter>;
  /**
   * Base URL of the LLM proxy. For `"openai-completions"` it is the chat
   * completions root, e.g. `${origin}/api/llm`; for `"anthropic-messages"` it is
   * the root the Anthropic SDK appends `/v1/messages` to, e.g.
   * `${origin}/api/llm/anthropic`.
   */
  apiBase: string;
  /**
   * Wire protocol the proxy speaks for {@link model}. Defaults to
   * `"openai-completions"`. Pick `"anthropic-messages"` for a Claude model
   * behind a proxy that accepts the Anthropic Messages API (e.g. one forwarding
   * to Bedrock `InvokeModelWithResponseStream`): the native protocol keeps
   * prompt caching, thinking and tool use intact, where a chat-completions
   * translation loses detail. Only the host knows which protocol a model id is
   * served on, so the host declares it.
   */
  api?: AgentApi;
  /**
   * `"anthropic-messages"` only: how long the provider is asked to keep the
   * prompt cache. pi places the breakpoints itself (system prompt, last tool,
   * last message). `"short"` (the default) is the 5-minute ephemeral cache;
   * `"long"` asks for a 1-hour TTL, which suits a person who pauses between
   * turns but costs more per cache write; `"none"` sends no breakpoints.
   * Confirm cache hits in telemetry rather than assuming the backend honours
   * the TTL. (`cacheControl` below is the openai-completions equivalent.)
   */
  cacheRetention?: "none" | "short" | "long";
  /**
   * `"anthropic-messages"` only: the model takes adaptive thinking
   * (`thinking: {type: "adaptive"}` plus an effort) rather than a token
   * budget. Defaults to true, right for current Claude models; set false for an
   * older budget-only model.
   */
  adaptiveThinking?: boolean;
  /**
   * The model's context window and output cap, in tokens. pi clamps
   * `max_tokens` to them, and Anthropic rejects a `max_tokens` above the
   * model's cap, so set them for a Claude model. Default to 400k / 128k for
   * openai-completions and 200k / 64k for anthropic-messages.
   */
  contextWindow?: number;
  maxTokens?: number;
  /**
   * Reasoning effort for both the parent agent and the `task` subagent, one of
   * "off" | "minimal" | "low" | "medium" | "high" | "xhigh". Defaults to "off".
   *
   * The default wire behaviour suits an enterprise proxy whose models don't
   * reason unless asked: "off" omits `reasoning_effort` from the request, and
   * any other level is sent through as-is. Only set a level for a model that
   * accepts the parameter — one that rejects it (e.g. gpt-4.x) fails the
   * request, and one that ignores it (e.g. Claude via Bedrock) silently
   * doesn't reason.
   *
   * With `api: "anthropic-messages"`, "off" sends no `thinking` field, and
   * other levels become an Anthropic effort ("minimal" and "low" → "low",
   * "medium", "high", and "xhigh" → "high" unless {@link thinkingLevelMap}
   * names it), or a token budget when {@link adaptiveThinking} is false.
   */
  thinkingLevel?: ModelThinkingLevel;
  /**
   * Overrides how {@link thinkingLevel} is spelled on the wire, for endpoints
   * whose models don't match the default above. The usual case is a model that
   * thinks *by default*, so omitting the parameter keeps it thinking: OpenAI
   * direct (gpt-5.x rejects tool calls unless `reasoning_effort` is explicitly
   * `"none"`) and Ollama both need `{ off: "none" }`. A level mapped to `null`
   * is unsupported: pi clamps a request for it to the nearest level the map
   * allows. Mostly a local-dev knob; leave it unset behind a proxy where
   * omitting the parameter already means no reasoning, since sending `"none"`
   * to a model that lacks it errors. With `api: "anthropic-messages"` the
   * values are Anthropic effort strings (e.g. `{ xhigh: "xhigh" }`), used only
   * when {@link adaptiveThinking} is on.
   */
  thinkingLevelMap?: ThinkingLevelMap;
  /**
   * Emit Anthropic-style prompt-cache breakpoints on the request (on the system
   * prompt, the last tool and the last conversation message), letting the model
   * reuse a cached prefix across turns. Set to `"anthropic"` only when the proxy
   * fronts a Claude/Bedrock backend that honours `cache_control` — for Bedrock
   * that also needs the proxy to translate it into a `cachePoint`, so confirm
   * cache hits in telemetry rather than assuming.
   *
   * Leave unset for OpenAI/Azure backends: they cache prompt prefixes
   * automatically, and the extra `cache_control` fields are at best inert and
   * can be rejected by a strict endpoint. Only the host knows which backend the
   * proxy fronts, so the host declares this — the harness can't infer it from an
   * opaque model id.
   */
  cacheControl?: "anthropic";
  /**
   * Key for the LLM endpoint. Omit for the same-origin proxy (which injects
   * the real key server-side); set it to call a provider directly, e.g. the
   * Node evals talking straight to OpenAI. It goes out as
   * `Authorization: Bearer` for openai-completions and as `x-api-key` for
   * anthropic-messages; when omitted, a placeholder is sent in that header, so
   * the proxy must replace it rather than pass it on.
   */
  apiKey?: string;
  /**
   * Extra HTTP headers to send on every LLM request, resolved fresh per request
   * (not once at configure time) so a time-varying value stays current. Merged
   * over pi's provider defaults and over the trace headers the harness sends
   * when `tracer` is set, with these taking precedence. Applies to both the
   * parent agent and the `task` subagent.
   */
  headers?: () => Record<string, string>;
  /**
   * The `fetch` every LLM request is sent with, for the parent agent and the
   * `task` subagent alike. Omit it and pi's providers use the global `fetch`,
   * which follows redirects with the request's headers (the key included) and
   * body. Set it to send through the host's own transport: one that refuses
   * redirects, omits credentials, or allows only certain addresses. It gets
   * each request's full URL, query included, as the provider builds it.
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Host hook run before every LLM request is sent, with the full request
   * content (see {@link BeforeRequest}). The seam for a host that must check
   * what leaves the browser, e.g. that every message is something its user
   * approved: throw to stop the request, and nothing is sent. It sees the
   * request after pi's `transformContext` and `convertToLlm`, as the provider
   * gets it; after the hook the provider adds only its own fixed framing
   * (cache markers, the system prompt joined into its field, and, with an
   * Anthropic OAuth key, a fixed line of Claude Code identity). Awaited; if
   * the turn is cancelled while it is pending, the request is dropped without
   * waiting for it, but a hook that parks should still settle on `signal`.
   *
   * A refusal ends the turn when the parent agent's request is refused. When a
   * `task` subagent's request is refused, the parent gets the thrown message
   * as that tool call's error result and carries on, so the message itself is
   * in the parent's next request: keep it free of the content refused, and
   * turn `task` off if any refusal must end the turn.
   */
  beforeRequest?: BeforeRequest;
  /** Overrides the built-in system prompt. */
  systemPrompt?: string;
  /**
   * Overrides the role block of the `task` subagent's system prompt (the
   * default is a short general-purpose intro). As with `systemPrompt`, the
   * package-owned sections — behaviour, capabilities, planning, skills,
   * style/safety — are assembled around it, so a host writes only the role
   * block, e.g. to make delegated work domain-aware. Only meaningful when the
   * `task` builtin is enabled.
   */
  subagentSystemPrompt?: string;
  /**
   * Skills to expose to the agent (e.g. app skills, document handling).
   * agent-core ships none of its own. They become a read-only lower layer in
   * the VFS overlay — not copied onto the writable store — so the host's copy
   * is always the source of truth, while an agent edit to a skill file is a
   * copy-up that shadows the built-in and persists. Resolved on every
   * `ensureSkillsOnDisk` call so the available set can change as the host
   * learns which capabilities are present.
   */
  skills?: () => Promise<SkillFile[]> | SkillFile[];
  /**
   * Extra read-only lower layers for the VFS overlay, beyond skills — e.g. a
   * `ReadOnlyFsBackend` over a source bundle, or a `FetchFsBackend` that loads
   * files on demand over the network and caches them in memory. They sit below
   * the writable upper layer, so the agent can read and
   * shadow them but writes always land in the writable store.
   *
   * Unlike `skills`, this is resolved once and memoized: return cache-bearing
   * instances (a `FetchFsBackend` keeps its fetched bytes warm only if the same
   * instance is reused across turns). Reconfiguring via `configureAgent`
   * re-resolves it. Layers earlier in the array take precedence over later ones.
   */
  readonlyLayers?: () => Promise<FsBackend[]> | FsBackend[];
  /**
   * Writable subtrees the host serves itself, e.g. `{ path: "/memory", backend }`
   * for files kept on a server. Everything at or below a mount point goes to
   * its backend alone, reads and writes, from the file tools and the `js`
   * sandbox alike; nothing there touches the browser's store. The backend is
   * given absolute paths and can refuse a write by throwing, which the tool
   * reports to the model. Resolved once and memoized, like `readonlyLayers`.
   */
  mounts?: () => Promise<Mount[]> | Mount[];
  /**
   * Additional tools exposed to the model, beyond the built-ins (file ops,
   * `write_todos`, `task`) and `js`. Build them as `AgentTool` objects with
   * TypeBox `Type` schemas, the same way the built-in `js` tool is built
   * (see tools/js.ts). They are offered to both the parent agent and the
   * `task` subagent. Keep their names distinct from the built-ins to avoid
   * collisions.
   *
   * Pass a function instead of an array to have the set re-resolved on every
   * `runTurn` rather than once per build — this is what lets a host add tools
   * it discovers mid-conversation (client-side deferred loading: a capability
   * is found, and its tools are available from the very next turn, no
   * `resetAgent()` needed). The skills listing in the system prompt is
   * re-read from `/skills` each turn and mid-turn whichever form this takes,
   * but `skills` itself is resolved on build, so a host adding to it mid-chat
   * still calls `resetAgent()`.
   */
  tools?: AgentTool[] | (() => AgentTool[] | Promise<AgentTool[]>);
  /**
   * Narrows the host tools the `task` subagent inherits, given the parent's
   * resolved set for the turn. Omit it and the subagent inherits that set
   * unchanged.
   *
   * A filter rather than a second resolver, because the subagent's toolset is
   * frozen at turn start: it has no `prepareNextTurn`, so a tool it acquires by
   * calling one of its own tools (a host's discovery/activation tool, say)
   * cannot join its toolset for the rest of its run. Withholding such a tool is
   * the honest fix — a subagent that can activate what it then can't call gets
   * instructions for tools it has no way to invoke. Deriving the subagent's set
   * from the parent's also keeps it a strict subset, so the two can't drift.
   */
  subagentTools?: (parentTools: AgentTool[]) => AgentTool[];
  /**
   * Narrows which of the turn's tools the `js` sandbox can call, given the set
   * assembled for the model. Omit it and every eligible tool is admitted.
   *
   * The sandbox surface is derived from the toolset rather than declared
   * separately, so the two can't disagree: a tool's key is its own name
   * (`tools.foo__bar`, `tools.grep`), and a call dispatches straight to that
   * `AgentTool.execute`. There's no second implementation of a tool to keep in
   * step with the native one — it's the same object either way.
   *
   * `js` and `task` are stripped before this is consulted and again after, so
   * they can never be admitted: `js` would let sandboxed code recurse into
   * another sandbox run, and `task` would spawn a nested agent, whose own loop
   * is unbounded, inside a single tool call the run's timeout doesn't cover.
   *
   * This is scope, not permission: a sandbox call passes through
   * `beforeToolCall` like any other. What a host might still withhold:
   * - Tools that prompt. A script calling one in a loop asks the user once per
   *   iteration.
   * - Tools that alter the toolset. `tools` is built once per `js` run, so a
   *   tool that acquires other tools can't affect the run it's called from.
   *
   * Arguments and return values cross the sandbox boundary, so they must be
   * structured-clone-safe. A call returns the tool's `details` when it set one
   * — a tool serving data to code and a message to the model does it that way —
   * and otherwise its `content` as a string, with a placeholder for an image.
   * The sandbox can't tell code which it'll get, so a host that sets `details`
   * should say what shape it has in the tool's description.
   */
  sandboxTools?: (tools: AgentTool[]) => AgentTool[];
  /**
   * Execution-time cap (ms) for a single `js` run, overriding the runner's own
   * default. It's a runaway-script backstop: time spent awaiting `tools.*`
   * calls doesn't count, so slow sandbox tools don't need a larger cap. Raise
   * it only for scripts that do heavy synchronous work themselves.
   */
  jsTimeoutMs?: number;
  /**
   * How to use each module the host's worker passes to `startSandboxWorker`,
   * by the name code passes to `require()`, e.g. `{ "read-excel-file":
   * "\`await readXlsxFile(bytes)\` → \`[{ sheet, data }]\`" }`. They're listed in
   * the `js` tool's description, since a model can't use a library it isn't
   * told about. Only the worker can load the modules, so keep the two in step.
   */
  sandboxModules?: Record<string, string>;
  /**
   * Switches for the built-in tools, each enabled by default. See
   * {@link BuiltinToolToggles}. Disabling a tool also removes its system-prompt
   * section, so the model isn't told about a tool it lacks. Applies to both the
   * parent agent and the `task` subagent.
   */
  builtinTools?: BuiltinToolToggles;
  /**
   * A hook consulted before every tool call: the model's, a `task`
   * subagent's, and sandbox `tools.*` calls alike. The seam for a permission
   * gate. Return `{ block: true, reason }` to reject a call or `undefined` to
   * allow it. See {@link BeforeToolCall}.
   *
   * On a model's call it runs *after* the harness's own internal guard (which
   * rejects parallel `write_todos`), so a host can't accidentally disable it:
   * when the guard has blocked a call this hook isn't consulted.
   *
   * Because the hook is awaited it can pause for as long as it likes — long
   * enough to resolve a promise only when the user clicks Approve. Even under
   * parallel tool execution the harness runs a model's checks one at a time,
   * before any tool body starts, so pausing here holds the whole batch cleanly
   * rather than racing tools that are already running. A sandbox call is
   * checked when the script makes it, and the run's timeout is paused while
   * it waits, so a prompt can't time the script out. A hook that parks must
   * settle on `signal`'s abort, or a cancelled turn leaves it pending forever.
   *
   * It sees tool calls, not filesystem access: sandboxed code reads and writes
   * the VFS through `fs` directly, so gating `write_file` doesn't stop `js`
   * writing the same file. To protect a subtree, put it behind a `mounts`
   * backend that throws on write.
   */
  beforeToolCall?: BeforeToolCall;
  /**
   * Host hook run after every tool call that ran — not one `beforeToolCall`
   * blocked — on the parent agent, the `task` subagent and the sandbox alike.
   * Return an `AfterToolCallResult` to override parts of the final tool result
   * — e.g. to append a context-budget warning — or undefined to leave it
   * unchanged. On a sandbox call the overridden result is what the script
   * gets, and one left as an error rejects.
   *
   * On a model's call it's composed after the built-in oversized-result
   * eviction hook, so the result it sees reflects any eviction rewrite. A
   * sandbox call isn't evicted: eviction keeps the model's context small, and
   * code wants the whole value.
   */
  afterToolCall?: AfterToolCall;
  /**
   * Factory for the Web Worker that runs the `js` sandbox. The host owns this
   * because the worker's module graph is the only build-time seam where extra
   * native modules (e.g. document libraries) can be bundled in: the host's
   * worker entry imports `startSandboxWorker` from `@temporarybeasts/aquarium/worker`
   * and passes those modules. Omit to use the built-in worker, which exposes
   * only the base modules (fs, path, os, buffer, console).
   *
   * Node has no Web Workers: pass `spawnSandboxWorker` from
   * `@temporarybeasts/aquarium/node`, which runs the base worker in a worker
   * thread.
   */
  spawnJsWorker?: () => Worker;
  /**
   * Replaces the `js`-sandbox executor outright, taking precedence over
   * `spawnJsWorker`. A test seam: a fake executor can record what the `js`
   * tool asks of it without running anything.
   */
  jsExecutor?: () => JsExecutor;
  /**
   * Receives one OTel-shaped record per finished span of every run — the
   * seam for a host-local trace store or exporter. See ./trace for the span
   * shape and the sink contract (synchronous, called as each span closes with
   * the run's root span last, and wrapped so a throwing sink can never break
   * a turn). Omit it and no trace bookkeeping runs at all.
   */
  tracer?: TraceSink;
  /**
   * Names the root span of each trace (`invoke_agent <name>` and the
   * `gen_ai.agent.name` attribute), so a host's traces say whose agent ran —
   * e.g. "vibe-builder". Defaults to "agent". Only read when `tracer` is set.
   */
  tracerAgentName?: string;
  /**
   * The trace a run joins: its trace id, and the span it hangs under. Resolved
   * fresh for every `runTurn`, which is why it is a callback and not a value —
   * `configureAgent` is called once for a whole conversation (often once for
   * the life of a page), while the span a run belongs under is whatever the
   * host is doing at the moment it asks for a turn. A value here could only
   * ever name the first one.
   *
   * Omit it, or return nothing, and each run opens a fresh trace of its own —
   * which is right for a host whose agent runs are the top-level unit of work,
   * and wrong for one that already has a request, job or conversation span to
   * nest under. A host forwarding spans straight to an OTLP endpoint has no
   * other way to attach them to anything, since it never mints ids of its own.
   *
   * Only read when `tracer` is set.
   */
  traceContext?: () => TraceRunContext | undefined;
  /**
   * Wraps every tool call the agent makes — host tools, built-ins, and sandbox
   * `tools.*` calls. See {@link AroundToolCall} for the contract, which is
   * short and has two sharp edges.
   */
  aroundToolCall?: AroundToolCall;
}

/** The built-in tool switches with defaults applied. */
export interface ResolvedBuiltinTools {
  js: boolean;
  files: boolean;
  todos: boolean;
  task: boolean;
}

/** Every built-in tool enabled — the default when no `builtinTools` is set. */
export const ALL_BUILTIN_TOOLS: ResolvedBuiltinTools = {
  js: true,
  files: true,
  todos: true,
  task: true,
};

/** Apply defaults (every tool on) to the host's `builtinTools` config. */
export function resolveBuiltinTools(config: AgentConfig): ResolvedBuiltinTools {
  const t = config.builtinTools ?? {};
  return {
    js: t.js ?? true,
    files: t.files ?? true,
    todos: t.todos ?? true,
    task: t.task ?? true,
  };
}

let config: AgentConfig | null = null;

/** Configure the agent harness. Call once at boot, before any agent run. */
export function configureAgent(next: AgentConfig): void {
  config = next;
  setUpperBackendFactory(next.upperBackend);
  setFsRoot(next.fsRoot ?? "/");
  setTextConverters(next.textConverters ?? {});
}

export function requireConfig(): AgentConfig {
  if (!config) {
    throw new Error(
      "agent-core not configured — call configureAgent({ model, apiBase }) " +
        "at boot before building or running the agent.",
    );
  }
  return config;
}

/** Host-supplied `js`-sandbox worker factory, or undefined to use the built-in
 *  worker. Safe to call before configuration. */
export function getSpawnJsWorker(): (() => Worker) | undefined {
  return config?.spawnJsWorker;
}

/** Host-supplied `js`-sandbox executor factory, or undefined to use the
 *  worker-based runner. Safe to call before configuration. */
export function getJsExecutor(): (() => JsExecutor) | undefined {
  return config?.jsExecutor;
}

/** Host-supplied `beforeToolCall`, or undefined if every call may run. Safe to
 *  call before configuration. */
export function getBeforeToolCall(): BeforeToolCall | undefined {
  return config?.beforeToolCall;
}

/** Host-supplied `afterToolCall`, or undefined. Safe to call before
 *  configuration. */
export function getAfterToolCall(): AfterToolCall | undefined {
  return config?.afterToolCall;
}

/** Host-supplied sandbox admission filter, or undefined to admit every
 *  eligible tool. Safe to call before configuration. */
export function getSandboxTools():
  | ((tools: AgentTool[]) => AgentTool[])
  | undefined {
  return config?.sandboxTools;
}

/** Host-supplied `js` run timeout (ms), or undefined to use the runner's own
 *  default. Safe to call before configuration. */
export function getJsTimeoutMs(): number | undefined {
  return config?.jsTimeoutMs;
}
