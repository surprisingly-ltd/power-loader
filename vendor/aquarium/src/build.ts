/**
 * Build the agent runtime used throughout the app.
 *
 * The model talks to an OpenAI-compatible LLM proxy at `config.apiBase`, which
 * the host forwards to the configured provider. The agent loop itself is
 * @earendil-works/pi-agent-core; everything the model sees — system prompt,
 * tool descriptions, schemas and result formats — lives in ./promptText and is
 * assembled by ./prompts.
 *
 * Tools wired up:
 *  - built-in: write_todos, read_file/write_file/edit_file/ls/glob/grep, task (sub-agent)
 *  - custom: js, plus any host-injected tools (via `configureAgent({ tools })`)
 *  - skills: host-injected skills (via `configureAgent`), listed in the system
 *    prompt and read on demand from /skills/
 *
 * Each built-in tool group (js, the file tools, write_todos, task) can be
 * switched off by the host via `configureAgent({ builtinTools })`; a disabled
 * tool is dropped from the tool set and its system-prompt section omitted.
 *
 * Model id, proxy origin, app skills and app tools are injected via
 * `configureAgent` (see ./config) — this module reads no `window`/`import.meta`
 * globals and imports no app code.
 */

import {
  Agent as PiAgent,
  type AgentTool,
  type StreamFn,
} from "@earendil-works/pi-agent-core";
import { streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { toToolDeclaration, type Model } from "@earendil-works/pi-ai";
import { createJsTool } from "./tools/js";
import { setSandboxTools } from "./js/sandboxTools";
import { createFileTools } from "./tools/files";
import { createTodosTool, writeTodosParallelGuard } from "./tools/todos";
import { createTaskTool, type TaskTraceContext } from "./tools/task";
import { makeEvictionHook } from "./tools/common";
import {
  composeAfterToolCall,
  composeBeforeToolCall,
  withAroundToolCall,
} from "./hooks";
import { buildModel } from "./llm";
import { headersFor, withTraceContext, type SpanRef } from "./traceHeaders";
import {
  buildParentSystemMessage,
  buildSkillsSection,
  buildSubagentSystemPrompt,
  loadSkillsMetadata,
  SKILLS_SECTION,
} from "./prompts";
import {
  LS_TOOL_DESCRIPTION_STOCK,
  SUBAGENT_INTRO,
  TOOL_DESCRIPTIONS,
} from "./promptText";
import { getVfs, setActiveProject, setMounts, setReadonlyLayers } from "./fs/vfs";
import { ReadOnlyFsBackend } from "./fs/backends/readonly";
import type { FsBackend } from "./fs/backend";
import type { Mount } from "./fs/backends/overlay";
import type { AgentConfig } from "./config";
import { CHATS_DIR } from "./types";
import { requireConfig, resolveBuiltinTools } from "./config";
import type { EmitRunEvent } from "./agentEvents";

export { configureAgent } from "./config";
export type {
  AgentApi,
  AgentConfig,
  BuiltinToolToggles,
  SkillFile,
} from "./config";

/**
 * The default role block — the first section of the assembled system prompt, and
 * the consumer seam. A host overrides it via `configureAgent({ systemPrompt })`
 * to give the agent a specific role and describe any extra tools or data it has
 * (e.g. a data-analyst build with SQL and charting tools, or a knowledge-base
 * build with documentation on disk and a semantic-search tool). The
 * package-owned sections — behaviour, capabilities, planning, delegation,
 * skills, style/safety — are assembled around it in ./prompts, so a host writes
 * only this block and inherits the rest.
 */
const DEFAULT_SYSTEM_PROMPT =
  "You are an AI assistant for knowledge work. You help the user accomplish tasks using the tools available to you.";

// Host-injected read-only layers, memoized per config identity. Resolved once
// (not per turn) because a `FetchFsBackend` only keeps its fetched bytes warm
// if the same instance is reused; reconfiguring swaps the config object and so
// re-resolves. See `AgentConfig.readonlyLayers`.
let _hostLayers: FsBackend[] | null = null;
let _hostLayersFor: AgentConfig | null = null;

async function resolveHostLayers(config: AgentConfig): Promise<FsBackend[]> {
  if (_hostLayersFor === config && _hostLayers) return _hostLayers;
  _hostLayers = (await config.readonlyLayers?.()) ?? [];
  _hostLayersFor = config;
  return _hostLayers;
}

// Host mounts, memoized the same way and for the same reason: a mount's backend
// may cache what it has fetched.
let _mounts: Mount[] | null = null;
let _mountsFor: AgentConfig | null = null;

async function resolveMounts(config: AgentConfig): Promise<Mount[]> {
  if (_mountsFor === config && _mounts) return _mounts;
  _mounts = (await config.mounts?.()) ?? [];
  _mountsFor = config;
  return _mounts;
}

/**
 * Waits for a host hook, but no longer than the turn: pi's loop awaits the
 * stream function, so a hook that ignored `signal` (a prompt left open, say)
 * would otherwise keep a cancelled turn running until it settled.
 */
async function untilAborted(work: Promise<void> | void, signal?: AbortSignal): Promise<void> {
  if (!signal) return work;
  signal.throwIfAborted();
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * An agent's stream function, wrapped so trace context and the host's
 * per-request `headers` ride on every LLM request. Both are resolved on each
 * call, so they reflect the current context; merged over pi's provider
 * defaults, with the host's values taking precedence.
 *
 * With a host `beforeRequest`, each request is shown to it first and sent only
 * if it resolves; without one, the function stays synchronous as before.
 *
 * `runSpan` is the agent's own run, so it is per agent: a subagent's requests
 * hang under the subagent's root, not the parent's.
 *
 * Dispatches on the model's api itself rather than through pi-ai's dispatching
 * `streamSimple`, which now lives behind a compat entry point pi plans to
 * delete. openai-completions is imported eagerly (the common case);
 * anthropic-messages loads lazily, so a host that never selects it doesn't
 * fetch the Anthropic SDK.
 */
export function makeStreamFn(
  config: AgentConfig,
  runSpan?: () => SpanRef | undefined,
): StreamFn {
  const headers = config.headers;
  const hostFetch = config.fetch;
  const send: StreamFn = (model, context, options) => {
    const merged = {
      ...options,
      headers: { ...options?.headers, ...headersFor(runSpan?.()), ...headers?.() },
      ...(hostFetch ? { fetch: hostFetch } : {}),
    };
    if (model.api === "anthropic-messages") {
      return anthropicMessagesApi().streamSimple(model, context, {
        ...merged,
        cacheRetention: config.cacheRetention ?? "short",
      });
    }
    return streamSimple(model as Model<"openai-completions">, context, merged);
  };
  const check = config.beforeRequest;
  if (!check) return send;
  // Checked first, then sent: a throw rejects the stream function, so the
  // provider is never called and the agent loop ends the turn with the error.
  return async (model, context, options) => {
    await untilAborted(check({ model, context }, options?.signal), options?.signal);
    return send(model, context, options);
  };
}

/**
 * Establish the VFS read-only layers and the writable scaffolding for a turn.
 *
 * Skills are resolved afresh each call (so the available set can reflect which
 * host capabilities are present) and exposed as a read-only lower layer rather
 * than copied onto the writable store — the host's content stays the source of
 * truth, and an agent edit to a skill file is a copy-up that shadows the
 * built-in. Host-injected `readonlyLayers` (bundle, network) are appended after
 * skills, and host `mounts` attached. The writable `/workspace` and chats dirs
 * are created on the upper layer if absent.
 */
export async function ensureSkillsOnDisk(): Promise<void> {
  const config = requireConfig();
  // Touch the VFS first so the overlay exists before layers are attached
  // (`setReadonlyLayers` no-ops if no overlay has been built yet).
  const vfs = getVfs();

  const skills = (await config.skills?.()) ?? [];
  const skillsLayer = new ReadOnlyFsBackend(
    skills.map((s) => ({
      path: s.path,
      content: new TextEncoder().encode(s.content),
    })),
  );
  const hostLayers = await resolveHostLayers(config);
  setReadonlyLayers([...hostLayers, skillsLayer]);
  setMounts(await resolveMounts(config));

  if (!(await vfs.exists("/workspace"))) {
    await vfs.mkdir("/workspace");
  }
  if (!(await vfs.exists(CHATS_DIR))) {
    await vfs.mkdir(CHATS_DIR);
  }
}

/**
 * Switch to a project's filesystem. All chats in a project share this VFS,
 * so this only runs when the active project changes — not on every chat
 * switch. Seeds the project FS with the host-injected skills + an empty
 * /workspace if they're not already there.
 */
export async function activateProject(projectId: string): Promise<void> {
  setActiveProject(projectId);
  await ensureSkillsOnDisk();
}

/**
 * Resolve everything a turn needs: the model, the shared agent options and a
 * factory for per-turn pi Agents. Memoized by the runtime; reset via
 * `resetAgentForTesting` to pick up a new VFS, host skills or per-case tools.
 */
export async function buildAgent() {
  const config = requireConfig();
  await ensureSkillsOnDisk();

  const vfs = getVfs();
  const model = buildModel(config);
  const rolePrompt = config.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  const subagentRolePrompt = config.subagentSystemPrompt ?? SUBAGENT_INTRO;
  const enabled = resolveBuiltinTools(config);

  const sharedAgentOptions = {
    // Placeholder key for when the host omits one (the same-origin proxy
    // injects the real one). It goes out as a bearer token on
    // openai-completions and as `x-api-key` on anthropic-messages, where pi
    // refuses to send a request with no key at all. The space keeps it
    // malformed on purpose:
    // Posit Connect intercepts the auth header even for unauthenticated apps and
    // tries to validate a well-formed token, but ignores one it can't parse.
    getApiKey: () => config.apiKey ?? "not used",
    // Both host hooks run after the harness's own, so a host can't disable
    // either the parallel-write_todos guard or oversized-result eviction.
    beforeToolCall: composeBeforeToolCall(writeTodosParallelGuard, config.beforeToolCall),
    afterToolCall: composeAfterToolCall(makeEvictionHook(vfs), config.afterToolCall),
    toolExecution: "parallel" as const,
  };

  // Innermost, under the host's `aroundToolCall`, so the call's span is active
  // exactly when the tool's own `execute` starts.
  const assemble = (tools: AgentTool[]): AgentTool[] =>
    withAroundToolCall(
      config.tracer ? withTraceContext(tools) : tools,
      config.aroundToolCall,
    );

  /**
   * Build a pi Agent for one turn, with the `task` and `write_todos` tools
   * wired to the turn's RunEvent emitter.
   *
   * `hostTools` is the per-turn resolution of `config.tools`, which `runTurn`
   * awaits once per turn (see `runtime.ts`) so a host can discover new
   * capability tools mid-conversation.
   *
   * `trace` — present only when the host configured a tracer — names the run
   * in the agent's LLM request headers, and is passed through to the `task`
   * tool so subagent runs land in the parent's trace; this function does no
   * trace bookkeeping of its own.
   */
  async function createParentAgent(
    emit: EmitRunEvent,
    hostTools: AgentTool[],
    trace?: TaskTraceContext & { runSpan(): SpanRef | undefined },
  ): Promise<PiAgent> {
    // The date and the skills are per-turn values, so assemble the prompts here
    // rather than in the memoized buildAgent: a session left open across
    // midnight picks up the new day, and a skill the agent wrote last turn is
    // listed in this one.
    const skills = await loadSkillsMetadata(vfs);
    const now = new Date();
    const systemMessage = buildParentSystemMessage(rolePrompt, skills, now, enabled);

    // Only the parent runs `task`, so the subagent is built only when it's
    // enabled. The subagent shares the parent's enabled tools (minus `task`),
    // drawn from the same resolved `hostTools` — one resolution per turn,
    // not one per agent — narrowed by `config.subagentTools` if the host set
    // one. That set is frozen for the subagent's whole run (no
    // `prepareNextTurn` below), which is what the filter exists to account for.
    let createSubagent: ((runSpan?: () => SpanRef | undefined) => PiAgent) | undefined;
    if (enabled.task) {
      const subagentSystemPrompt = buildSubagentSystemPrompt(
        subagentRolePrompt,
        skills,
        now,
        enabled,
      );
      const subagentHostTools = config.subagentTools
        ? config.subagentTools(hostTools)
        : hostTools;
      const subagentTools: AgentTool[] = assemble([
        ...(enabled.js ? [createJsTool(config.sandboxModules)] : []),
        ...subagentHostTools,
        ...(enabled.todos ? [createTodosTool()] : []),
        ...(enabled.files
          ? createFileTools(vfs, { lsDescription: LS_TOOL_DESCRIPTION_STOCK })
          : []),
      ]);
      createSubagent = (runSpan) =>
        new PiAgent({
          initialState: {
            systemPrompt: subagentSystemPrompt,
            model,
            thinkingLevel: config.thinkingLevel ?? "off",
            tools: subagentTools,
          },
          ...sharedAgentOptions,
          streamFn: makeStreamFn(config, runSpan),
        });
    }

    // Only the host tools change within a turn (a `config.tools` function
    // re-reads whatever capabilities are active); the built-in groups are
    // fixed, so build them once and splice the host tools into the same slot
    // on each request.
    const jsTools = enabled.js ? [createJsTool(config.sandboxModules)] : [];
    const todosTools = enabled.todos
      ? [createTodosTool((todos) => emit({ type: "todos", todos }))]
      : [];
    const fileTools = enabled.files
      ? createFileTools(vfs, { lsDescription: TOOL_DESCRIPTIONS.ls })
      : [];
    const taskTools = createSubagent
      ? [createTaskTool({ createSubagent, emit, trace })]
      : [];
    // Registering here rather than at construction keeps the sandbox surface in
    // step with the model's own toolset across mid-turn refreshes: a tool that
    // appears part-way through a turn is callable from the next `js` run. The
    // parent's set is the one registered — a subagent's differs only by the
    // tools a host withholds from it, which it can't reach either way.
    const assembleParentTools = (hostTools: AgentTool[]): AgentTool[] => {
      const tools = assemble([
        ...jsTools,
        ...hostTools,
        ...todosTools,
        ...fileTools,
        ...taskTools,
      ]);
      // The wrapped tools are what the sandbox gets, so `aroundToolCall` fires
      // and trace context is set for a `tools.*` call too.
      setSandboxTools(tools);
      return tools;
    };

    // Before each provider request after the first, re-read the skills listing
    // from the VFS and, when `config.tools` is a function, re-resolve it, so a
    // skill written or a capability engaged earlier in this turn is usable now,
    // not only next turn.
    //
    // pi keeps the prompt and the declared tools in the transcript as system
    // messages. We hand back the context it gave us with only the executable
    // tools swapped; pi diffs them against the declared set and appends the
    // change as a system message itself. Its `messages` is the loop's own array
    // (pi snapshots `state.messages` per turn), so passing it straight through
    // leaves message bookkeeping exactly where pi wants it. A changed skills
    // list goes in as a system message patching that one section. Our model
    // doesn't take mid-conversation system messages, so pi collapses them into
    // the leading one: when nothing changed — the overlay lists skills in
    // sorted order — the prompt is byte-identical and the cache stays warm. The
    // next turn still rebuilds from scratch (`resetAgent`) and lands on the
    // same prompt+tools, so it's a clean hit. Subagents keep the turn-start
    // snapshot (see above).
    const toolsFn = typeof config.tools === "function" ? config.tools : null;
    let skillsSection = systemMessage.sections![SKILLS_SECTION];

    const tools = assembleParentTools(hostTools);
    return new PiAgent({
      initialState: {
        model,
        thinkingLevel: config.thinkingLevel ?? "off",
        tools,
        // Seeded as a message rather than `systemPrompt`, which pi only takes
        // as a plain string, so the skills section can be patched by name.
        messages: [{ ...systemMessage, toolsAdded: tools.map(toToolDeclaration) }],
      },
      ...sharedAgentOptions,
      streamFn: makeStreamFn(config, trace?.runSpan),
      prepareNextTurnWithContext: async ({ context }) => {
        const freshSection = buildSkillsSection(await loadSkillsMetadata(vfs));
        const freshTools = toolsFn ? assembleParentTools(await toolsFn()) : context.tools;
        // Recorded only once nothing can throw, or a failed `toolsFn` would
        // mark a change as sent that never was.
        const skillsChanged = freshSection !== skillsSection;
        skillsSection = freshSection;
        return {
          context: { ...context, tools: freshTools },
          ...(skillsChanged && {
            messages: [
              {
                role: "system",
                content: "",
                sections: { [SKILLS_SECTION]: freshSection },
                timestamp: Date.now(),
              },
            ],
          }),
        };
      },
    });
  }

  return { config, model, createParentAgent };
}

export type Agent = Awaited<ReturnType<typeof buildAgent>>;
