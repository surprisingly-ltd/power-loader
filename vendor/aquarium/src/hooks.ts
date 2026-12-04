/**
 * Composition for the tool-call hook seams on pi's loop.
 *
 * The harness always installs its own hooks — a parallel-`write_todos` guard
 * before each call, oversized-result eviction after one — and a host may also
 * inject its own via `configureAgent({ beforeToolCall, afterToolCall })`.
 * Rather than let a host replace the built-ins, we chain each pair so the
 * harness's hook runs first and the host's sees whatever it decided.
 *
 * The host's hooks take a `ToolCallContext` rather than pi's context, because
 * the sandbox calls the very same hooks (see `callSandboxTool`) for calls that
 * never enter pi's loop, and so have no assistant message or agent context to
 * offer. These adapters are where a call is described in those terms.
 */

import type {
  AfterToolCallContext,
  AgentTool,
  BeforeToolCallContext,
  ToolCallHooks,
} from "@earendil-works/pi-agent-core";
import type {
  AfterToolCall,
  AroundToolCall,
  BeforeToolCall,
  ToolCallContext,
} from "./config";

/** pi's own hook shapes, which the harness's built-in hooks implement. */
export type PiBeforeToolCall = NonNullable<ToolCallHooks["beforeToolCall"]>;
export type PiAfterToolCall = NonNullable<ToolCallHooks["afterToolCall"]>;

function callOf(context: BeforeToolCallContext | AfterToolCallContext): ToolCallContext {
  return { toolName: context.toolCall.name, toolCallId: context.toolCall.id, args: context.args };
}

/** A host `beforeToolCall` in pi's terms. */
export function piBeforeToolCall(host: BeforeToolCall): PiBeforeToolCall {
  return (context, signal) => host(callOf(context), signal);
}

/** A host `afterToolCall` in pi's terms. */
export function piAfterToolCall(host: AfterToolCall): PiAfterToolCall {
  return (context, signal) =>
    host({ ...callOf(context), result: context.result, isError: context.isError }, signal);
}

/**
 * Chain a host `beforeToolCall` after the harness's internal `guard`. The guard
 * decides first; only when it allows the call (returns no block) does the host
 * hook get a say. Returns `guard` unchanged when there's no host hook, so the
 * common case adds no wrapper.
 */
export function composeBeforeToolCall(
  guard: PiBeforeToolCall,
  host: BeforeToolCall | undefined,
): PiBeforeToolCall {
  if (!host) return guard;
  const hostHook = piBeforeToolCall(host);
  return async (context, signal) => {
    const guarded = await guard(context, signal);
    if (guarded?.block) return guarded;
    return hostHook(context, signal);
  };
}

/**
 * Chain a host `afterToolCall` after the harness's `evict` hook. Eviction runs
 * first; the host hook sees the post-eviction result and its overrides win
 * field-by-field. Returns `evict` unchanged when there's no host hook.
 */
export function composeAfterToolCall(
  evict: PiAfterToolCall,
  host: AfterToolCall | undefined,
): PiAfterToolCall {
  if (!host) return evict;
  const hostHook = piAfterToolCall(host);
  return async (context, signal) => {
    const evicted = await evict(context, signal);
    const hostResult = await hostHook(
      {
        ...context,
        result: evicted
          ? { ...context.result, content: evicted.content ?? context.result.content }
          : context.result,
        isError: evicted?.isError ?? context.isError,
      },
      signal,
    );
    if (!hostResult) return evicted;
    return { ...evicted, ...hostResult };
  };
}

/**
 * Wrap each tool so a host's `aroundToolCall` is in scope for the whole of its
 * execution.
 *
 * Done by replacing `execute` rather than by a hook in the loop, because pi has
 * no seam that wraps a call — it has one at each end (`beforeToolCall`,
 * `afterToolCall`) and nothing around the middle, and "around" is what a host
 * needs to establish a context (an OTel span, say) that the tool's own work
 * runs inside. pi invokes a tool as `tool.execute(...)`, so the wrapper *is*
 * the seam.
 *
 * Applied where the toolset is assembled, which is also where it is handed to
 * the sandbox — so a `tools.*` call from inside `js` runs the wrapped tool too.
 *
 * Returns the tools untouched when no host hook is set, so the common case adds
 * no wrapper and no allocation per call.
 */
export function withAroundToolCall(
  tools: AgentTool[],
  host: AroundToolCall | undefined,
): AgentTool[] {
  if (!host) return tools;
  return tools.map((tool) => ({
    ...tool,
    execute: (toolCallId, params, signal, onUpdate) =>
      host({ toolName: tool.name, toolCallId, args: params }, () =>
        tool.execute(toolCallId, params, signal, onUpdate),
      ),
  }));
}
