/**
 * The `tools` global's contents: which of the turn's tools the sandbox may
 * call, under what key, and how a call reaches them.
 *
 * The surface is derived from the toolset rather than declared alongside it, so
 * there's one list and one naming rule. `build.ts` registers the turn's tools
 * here as it assembles them (again on every mid-turn refresh, so a tool that
 * appears part-way through a turn is callable from the next `js` run), and
 * `bridge.ts` routes `tools.call` back to the very `AgentTool` the model would
 * have called natively.
 *
 * A tool's key is its own name, unchanged: `weather__get_forecast` is
 * `tools.weather__get_forecast`, a bare `grep` is `tools.grep`. One rule, and
 * the name the model already knows from calling the tool natively.
 */

import { runToolCall, type AgentContext, type AgentTool } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, JsonObject } from "@earendil-works/pi-ai";
import { getAfterToolCall, getBeforeToolCall, getSandboxTools } from "../config";
import { piAfterToolCall, piBeforeToolCall } from "../hooks";

/**
 * Never admitted, whatever a host's filter returns. `js` would let sandboxed
 * code recurse into another sandbox run. `task` would spawn a nested agent,
 * whose own loop is unbounded, inside a single tool call that the run's
 * timeout doesn't cover.
 */
const NEVER_ADMITTED = new Set(["js", "task"]);

let admitted: SandboxToolSet = new Map();
let nextCallId = 1;

/** A sandbox tool call as it starts, reported to the trace bridge raw — the
 *  bridge owns serialisation and truncation, exactly as for native calls. */
export interface SandboxToolCall {
  toolName: string;
  toolCallId: string;
  args: unknown;
  startTime: number;
}

export interface SandboxToolCallEnd {
  result: unknown;
  isError: boolean;
  endTime: number;
}

/** Called as a sandbox call starts, so its span is open while it runs, and
 *  returns what to call when it ends. */
export type SandboxSpanEmitter = (call: SandboxToolCall) => (end: SandboxToolCallEnd) => void;

// A sandbox call arrives here knowing nothing about which agent's trace it
// belongs to, and no config accessor could tell it: the parent for its span is
// the `js` tool span that issued it, which only the trace bridge knows. So the
// bridge registers an emitter for the duration of each js execution, found again
// by the prefix on the call's id, because a model's tool calls run in parallel
// and js runs can overlap. No bridge, or no open js run, means no emitter and
// zero change in behaviour.
const spanEmitters = new Map<string, SandboxSpanEmitter>();

export function setSandboxSpanEmitter(jsCallId: string, emitter: SandboxSpanEmitter): void {
  spanEmitters.set(sandboxCallIdPrefix(jsCallId), emitter);
}

export function clearSandboxSpanEmitter(jsCallId: string): void {
  spanEmitters.delete(sandboxCallIdPrefix(jsCallId));
}

/**
 * The prefix on the call ids of sandbox calls issued by the `js` call
 * `jsCallId` — the rule a host matches on to recognise a sandbox call's
 * artefacts (a rendered panel, a saved file) as children of that `js` entry in
 * its transcript, and render them there.
 *
 * It travels with each call rather than sitting in module state, so concurrent
 * `js` calls can't attribute each other's children.
 */
export function sandboxCallIdPrefix(jsCallId: string): string {
  return `${jsCallId}/`;
}

/** The tools a run may call from `tools`, keyed by name: `tools` minus those
 *  never admitted and those the host's `sandboxTools` filter leaves out. */
export type SandboxToolSet = ReadonlyMap<string, AgentTool>;

export function admitSandboxTools(tools: AgentTool[]): SandboxToolSet {
  const eligible = tools.filter((tool) => !NEVER_ADMITTED.has(tool.name));
  const filter = getSandboxTools();
  const chosen = (filter ? filter(eligible) : eligible).filter(
    (tool) => !NEVER_ADMITTED.has(tool.name),
  );
  return new Map(chosen.map((tool) => [tool.name, tool]));
}

/** Replace the sandbox-callable set from the turn's assembled tools. */
export function setSandboxTools(tools: AgentTool[]): void {
  admitted = admitSandboxTools(tools);
}

/** Names to endow as the `tools` global, for this run. */
export function sandboxToolNames(from: SandboxToolSet = admitted): string[] {
  return [...from.keys()];
}

/**
 * Run an admitted tool, or return `undefined` if the name isn't one.
 *
 * A tool that sets `details` hands that structured value to the sandbox: code
 * wants data (rows, bytes) where the model wants a message, and `details` is
 * pi's existing channel for exactly that. Tools that leave it undefined — every
 * built-in — return their `content` as a string, always, with a placeholder
 * standing in for an image. Code is written before it sees a result, so a
 * tool's return type mustn't change from one call to the next (`read_file`
 * gives text for one path and an image for another); a script that wants a
 * file's bytes has `fs` for that.
 */
export function callSandboxTool(
  name: string,
  args: unknown,
  {
    callIdPrefix = "",
    signal,
    tools = admitted,
  }: { callIdPrefix?: string; signal?: AbortSignal; tools?: SandboxToolSet } = {},
): Promise<unknown> | undefined {
  const tool = tools.get(name);
  if (!tool) return undefined;
  return (async () => {
    const callId = `${callIdPrefix}sandbox-${nextCallId++}`;
    // Tracing must never break the call it describes — the same rule as the
    // sink wrapping in ../trace, applied one level out. A broken emitter loses
    // its own span, nothing else.
    let finish: ((end: SandboxToolCallEnd) => void) | undefined;
    try {
      // Started before the await, because the js run that issued this call can
      // end, and take its registration with it, while the tool runs.
      finish = spanEmitters.get(callIdPrefix)?.({
        toolName: tool.name,
        toolCallId: callId,
        args,
        startTime: Date.now(),
      });
    } catch {}
    const report = (result: unknown, isError: boolean) => {
      try {
        finish?.({ result, isError, endTime: Date.now() });
      } catch {}
    };
    // pi's own pipeline for a call outside its loop, so a host can't tell the
    // paths apart. The harness's own hooks are left out: the `write_todos`
    // guard is about one assistant message's calls, and eviction is about the
    // model's context.
    const before = getBeforeToolCall();
    const after = getAfterToolCall();
    let outcome: Awaited<ReturnType<typeof runToolCall>>;
    try {
      outcome = await runToolCall(
        { type: "toolCall", id: callId, name: tool.name, arguments: (args ?? {}) as JsonObject },
        {
          tools: [tool],
          assistantMessage: NO_ASSISTANT_MESSAGE,
          context: NO_AGENT_CONTEXT,
          signal,
          beforeToolCall: before && piBeforeToolCall(before),
          afterToolCall: after && piAfterToolCall(after),
        },
      );
    } catch (error) {
      // An aborted call rejects rather than reporting an error result; its
      // span still has to close.
      report(error instanceof Error ? error.message : String(error), true);
      throw error;
    }
    const { result, isError } = outcome;

    const text = (result.content ?? [])
      .map((block) => (block.type === "text" ? block.text : `[image: ${block.mimeType}]`))
      .join("\n");
    // A rejection is the only error channel code has.
    if (isError) {
      report(text, true);
      throw new Error(text);
    }
    const value = result.details !== undefined ? result.details : text;
    report(value, false);
    return value;
  })();
}

// pi hands these to its hooks, but a sandbox call has neither, and the host's
// hooks never see them: they're adapted to take a `ToolCallContext`.
const NO_ASSISTANT_MESSAGE = {} as AssistantMessage;
const NO_AGENT_CONTEXT: AgentContext = { messages: [] };
