/**
 * Tracing — the span records a run emits, and the sink a host injects.
 *
 * The harness already produces the whole span tree through pi's event
 * subscription (`agent_start`/`turn_start`/`tool_execution_*` — see
 * ./agentEvents, which consumes only the `message_*` slice of it). This module
 * turns that stream into OTel-shaped records: attribute names follow the
 * `gen_ai.*` semantic conventions where one exists and `aquarium.*` where none
 * does, so a host can export a trace to an OTel viewer without this package
 * depending on any OTel library. ./otlp encodes OTLP/JSON, which not every
 * collector takes: Phoenix accepts only protobuf.
 *
 * The sink contract, stated once and relied on everywhere:
 *
 * - **Synchronous and fire-and-forget.** The bridge never awaits the sink; a
 *   sink that needs async storage buffers internally.
 * - **Called as each span CLOSES**, in completion order — so children arrive
 *   before their parents and a run's root arrives last. A host that wants a run
 *   whole buffers it and writes it out when its root lands: the span whose
 *   `spanId === runId`. With subagents enabled, runs INTERLEAVE — a nested
 *   run's spans arrive in the middle of its parent's — which is what `runId`
 *   is for. The outermost run's root is last of all, so that one span means
 *   the whole trace is complete.
 * - **Keep the ids.** The run's requests have already named them in
 *   `traceparent`, so a backend's spans hang off them. An OTel SDK mints its own
 *   when it creates a span, so a host exporting through one hands these to its
 *   span processor as finished spans rather than recreating them.
 * - **Not tied to `runTurn`'s events.** A run stopped through its signal reports
 *   `done` straight away, and its root follows once the run has wound down, so
 *   per-turn state a sink needs for the root can't be dropped at `done`.
 * - **Never trusted not to throw.** Every call is wrapped; a throwing sink
 *   loses its own span, never the turn.
 *
 * {@link interruptTraces} cuts open runs short under the same contract.
 */

import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, UserMessage } from "@earendil-works/pi-ai";
import { assistantText, assistantToolCalls } from "./agentEvents";
import {
  clearSandboxSpanEmitter,
  setSandboxSpanEmitter,
  type SandboxToolCallEnd,
} from "./js/sandboxTools";
import { closeToolSpan, openToolSpan, type SpanRef } from "./traceHeaders";

/** One finished span. Times are epoch milliseconds (multiply by 1e6 for OTLP
 *  unixnano). Ids are lowercase hex — 32 chars for traces, 16 for spans — so
 *  they are already in OTLP/JSON's wire form. */
export interface TraceSpan {
  traceId: string;
  /** The run this span belongs to — the span id of that run's root. A sink
   *  buckets by this, and the span where `spanId === runId` is that run's root,
   *  which is the "this run's spans are all delivered" signal. Test for that
   *  rather than for an absent `parentSpanId` (a host-supplied `parentSpanId`
   *  gives the outermost root one) or for the `invoke_agent` operation (a
   *  subagent's root is one too, and arrives mid-stream). */
  runId: string;
  spanId: string;
  parentSpanId?: string;
  /** Human-scannable: `invoke_agent <name>` | `chat <model>` | `execute_tool <tool>`. */
  name: string;
  startTime: number;
  endTime: number;
  /** `gen_ai.*` names from the OTel registry where one exists, `aquarium.*`
   *  otherwise. String values longer than {@link TRACE_MAX_ATTR_CHARS} are
   *  truncated at the bridge, marked with a trailing `… [truncated]`. */
  attributes: Record<string, unknown>;
  status?: { code: "OK" | "ERROR"; message?: string };
}

/** Fire-and-forget receiver for finished spans — see the module doc for the
 *  full contract. Injected via `configureAgent({ tracer })`. */
export type TraceSink = (span: TraceSpan) => void;

/** Per string attribute value, before a `… [truncated]` marker. Bounds what a
 *  `write_file` of a whole app costs to record. */
export const TRACE_MAX_ATTR_CHARS = 8000;

/** Per trace. Beyond this the bridge stops emitting and counts what it
 *  dropped into the root span's `aquarium.spans.dropped` — a backstop for a
 *  runaway turn, far above anything a guarded one produces. */
export const TRACE_MAX_SPANS = 500;

/** What the bridge cannot learn from the event stream: the trace's identity,
 *  the parent that lets a host nest this run under an enclosing span (a `task`
 *  tool call, or whatever the host was already doing when it called `runTurn`),
 *  and the names baked into span names and `gen_ai.*` attributes — pi's events
 *  carry neither the model id nor any notion of which agent is running. */
export interface TraceContext {
  traceId: string;
  parentSpanId?: string;
  agentName: string;
  model: string;
  /** The conversation the run is part of: `runTurn`'s thread id. Stamped on
   *  every span as `gen_ai.conversation.id`, which is how a viewer groups a
   *  conversation's traces, and sent as baggage on the run's requests. */
  conversationId?: string;
  /** Set when the host supplied an id the bridge had to discard; reported on
   *  the root span. See {@link resolveTraceRunContext}. */
  hostContextInvalid?: boolean;
}

/**
 * The half of {@link TraceContext} a host owns, supplied per run via
 * `configureAgent({ traceContext })` — see that field for why it is a callback.
 *
 * Both are optional and independent: omit `traceId` for a fresh trace per run,
 * omit `parentSpanId` for a root one. Ids are lowercase hex of the W3C widths
 * (32 chars for a trace, 16 for a span) — {@link newTraceId} and
 * {@link newSpanId} mint them, and an id of the wrong shape is ignored rather
 * than emitted, since a malformed id fails far away and silently. The run then
 * carries `aquarium.trace.host_context_invalid` on its root span, so the reason
 * is in the trace rather than only in the host's intent.
 */
export interface TraceRunContext {
  traceId?: string;
  parentSpanId?: string;
}

const TRACE_ID_CHARS = 32;
const SPAN_ID_CHARS = 16;

function validId(value: string | undefined, chars: number): string | undefined {
  if (value === undefined) return undefined;
  return new RegExp(`^[0-9a-f]{${chars}}$`).test(value) ? value : undefined;
}

/**
 * A host's {@link TraceRunContext} reduced to a usable trace identity, with
 * anything malformed dropped. `valid` is false when the host supplied an id
 * that had to be discarded, which the caller reports on the root span.
 */
export function resolveTraceRunContext(supplied: TraceRunContext | undefined): {
  traceId: string;
  parentSpanId?: string;
  valid: boolean;
} {
  const traceId = validId(supplied?.traceId, TRACE_ID_CHARS);
  const parentSpanId = validId(supplied?.parentSpanId, SPAN_ID_CHARS);
  const valid =
    (supplied?.traceId === undefined || traceId !== undefined) &&
    (supplied?.parentSpanId === undefined || parentSpanId !== undefined);
  return { traceId: traceId ?? newTraceId(), parentSpanId, valid };
}

/** The bridge's live view of its own bookkeeping, for wiring nested work into
 *  the same trace. Both answers are valid only while the span is open —
 *  afterwards it has been emitted and the answer is undefined. */
export interface TraceBridgeHandle {
  /** The still-open `execute_tool` span for a tool-call id, which is what a
   *  `task` subagent's root span must parent under (see ./tools/task). */
  spanIdForToolCall(toolCallId: string): string | undefined;
  /** The run's open root span, which the run's LLM requests hang under. */
  runSpan(): SpanRef | undefined;
}

function truncated(value: string): string {
  if (value.length <= TRACE_MAX_ATTR_CHARS) return value;
  return value.slice(0, TRACE_MAX_ATTR_CHARS) + "… [truncated]";
}

/** Tool args and results are whatever the tool produced — pi content-block
 *  arrays, plain objects, sometimes things JSON.stringify chokes on (cycles,
 *  BigInt). String(value) is the fallback that cannot throw; the `??` covers
 *  stringify returning undefined for undefined/functions. */
export function serialised(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** A failed call's status message: the first line of what its caller was told,
 *  rather than the whole of it, which a tool can make arbitrarily long. */
function errorLine(text: string): string {
  return truncated(text.split("\n", 1)[0] || "Tool call failed");
}

/** The text of a model-path tool result's content blocks. */
function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block: { type?: string; text?: string }) =>
      block.type === "text" && block.text ? [block.text] : [],
    )
    .join("\n");
}

// A subagent's run starts after its parent's, so this order is what closing them
// latest first relies on.
const openRuns = new Set<(reason: string) => void>();

/**
 * Close every run still open and deliver its spans now, synchronously, marked
 * ERROR with `reason`. For a process about to go away, such as a page on
 * `pagehide`: a run's root is otherwise delivered only when it ends, and spans
 * already delivered without their root make a trace some viewers won't list.
 *
 * Subagent runs close before their parents, so each root still follows its own
 * spans. A run carries on regardless if the process does, as a page restored from
 * the back/forward cache will, but nothing more of it is traced.
 *
 * Getting the spans off the machine in time is the sink's job: a page has no time
 * for ordinary requests here, so use `sendBeacon` or `fetch` with `keepalive`,
 * which browsers limit to about 64 KB in flight.
 */
export function interruptTraces(reason: string): void {
  for (const interrupt of [...openRuns].reverse()) interrupt(reason);
}

/**
 * Subscribe to a pi agent's event stream and emit one {@link TraceSpan} per
 * finished unit of work: a root `invoke_agent` span for the run, a `chat` span
 * per LLM request, an `execute_tool` span per tool execution.
 *
 * This is a SECOND, independent subscriber beside ./agentEvents' bridge — it
 * consumes the events that bridge drops (`agent_start`, `tool_execution_*`)
 * and shares none of its state, so neither can perturb the other.
 *
 * Returns a {@link TraceBridgeHandle} so nested work can join this trace: the
 * `task` tool parents a subagent's root under the parent's open task span via
 * `spanIdForToolCall`, and the agent's LLM requests name `runSpan` in their
 * headers. Each tool call's span is also registered with ./traceHeaders while
 * it is open, so a host's own requests can name it.
 */
export function attachTraceBridge(
  agent: Agent,
  sink: TraceSink,
  ctx: TraceContext,
): TraceBridgeHandle {
  interface OpenSpan {
    spanId: string;
    startTime: number;
  }
  interface OpenToolSpan extends OpenSpan {
    toolName: string;
    args: unknown;
  }

  let root: OpenSpan | null = null;
  let chat: OpenSpan | null = null;
  // build.ts marks toolExecution "parallel": several tool spans are open at
  // once and tool_execution_end arrives in COMPLETION order, not start order —
  // keying open spans by toolCallId (a map, not a stack) is load-bearing.
  const openTools = new Map<string, OpenToolSpan>();
  // A sandbox call's span has no parent event to close it at the run's end, and
  // a finisher is a no-op once it's left this set, so a call that settles after
  // the run has closed can't deliver a span after the root.
  const openSandboxCalls = new Set<(end: SandboxToolCallEnd) => void>();

  let emitted = 0;
  let dropped = 0;
  // The last chat-level failure, kept so the root span can report the run
  // failed even though the failing span was emitted long before the root.
  let chatError: string | null = null;
  // The run's question and answer, for its root span: the prompt that started
  // it, and the text of the last assistant message, which is the reply.
  let input: string | undefined;
  let reply = "";
  let finishReason: string | undefined;

  const spanRef = (spanId: string): SpanRef => ({
    traceId: ctx.traceId,
    spanId,
    conversationId: ctx.conversationId,
  });

  const deliver = (span: Omit<TraceSpan, "runId">, isRoot = false): void => {
    // Stamped here rather than at the eight construction sites: `root` is
    // non-null at every one of them (each case returns early without it) and
    // is cleared only after the root span itself has been delivered, so the
    // root gets its own id and every other span gets the root's.
    const withRun: TraceSpan = {
      ...span,
      runId: root?.spanId ?? span.spanId,
      ...(ctx.conversationId && {
        attributes: { ...span.attributes, "gen_ai.conversation.id": ctx.conversationId },
      }),
    };
    // The cap bounds what a runaway turn can write; the root is exempt because
    // its arrival is the host's "trace is complete" signal and it carries the
    // drop count that explains the gap.
    if (!isRoot && emitted >= TRACE_MAX_SPANS) {
      dropped += 1;
      return;
    }
    emitted += 1;
    try {
      sink(withRun);
    } catch {
      // A throwing sink loses its own span, never the turn — and the count
      // above already moved on, so bridge state cannot be corrupted either.
    }
  };

  // Closes whatever is still open and then the root, which is last by the sink
  // contract. pi settles a run before agent_end, so at a normal end anything
  // open here was genuinely never finished (a throw past the event plumbing, an
  // abort path that skipped tool_execution_end). `interrupted` is the reason when
  // the run is being cut short from outside (see {@link interruptTraces}).
  const closeRun = (now: number, interrupted?: string): void => {
    if (!root) return;
    openRuns.delete(interrupt);
    const unfinished = interrupted ?? "unfinished at run end";
    for (const finish of [...openSandboxCalls]) {
      finish({ result: unfinished, isError: true, endTime: now });
    }
    if (chat) {
      deliver({
        traceId: ctx.traceId,
        spanId: chat.spanId,
        parentSpanId: root.spanId,
        name: `chat ${ctx.model}`,
        startTime: chat.startTime,
        endTime: now,
        attributes: {
          "gen_ai.operation.name": "chat",
          "gen_ai.request.model": ctx.model,
        },
        status: { code: "ERROR", message: unfinished },
      });
      chat = null;
    }
    for (const [toolCallId, open] of openTools) {
      closeToolSpan(toolCallId);
      if (open.toolName === "js") clearSandboxSpanEmitter(toolCallId);
      deliver({
        traceId: ctx.traceId,
        spanId: open.spanId,
        parentSpanId: root.spanId,
        name: `execute_tool ${open.toolName}`,
        startTime: open.startTime,
        endTime: now,
        attributes: {
          "gen_ai.operation.name": "execute_tool",
          "gen_ai.tool.name": open.toolName,
          "gen_ai.tool.call.id": toolCallId,
          "gen_ai.tool.call.arguments": truncated(serialised(open.args)),
        },
        status: { code: "ERROR", message: unfinished },
      });
    }
    openTools.clear();
    const attributes: Record<string, unknown> = {
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.agent.name": ctx.agentName,
      "gen_ai.request.model": ctx.model,
    };
    if (input) attributes["gen_ai.input.messages"] = truncated(input);
    if (reply) attributes["gen_ai.output.messages"] = truncated(reply);
    if (finishReason) attributes["gen_ai.response.finish_reasons"] = [finishReason];
    if (dropped > 0) attributes["aquarium.spans.dropped"] = dropped;
    if (ctx.hostContextInvalid) {
      attributes["aquarium.trace.host_context_invalid"] = true;
    }
    const failure = interrupted ?? chatError;
    deliver(
      {
        traceId: ctx.traceId,
        spanId: root.spanId,
        parentSpanId: ctx.parentSpanId,
        name: `invoke_agent ${ctx.agentName}`,
        startTime: root.startTime,
        endTime: now,
        attributes,
        status: failure ? { code: "ERROR", message: failure } : { code: "OK" },
      },
      true,
    );
    root = null;
  };
  const interrupt = (reason: string) => closeRun(Date.now(), reason);

  agent.subscribe((event: AgentEvent) => {
    const now = Date.now();
    switch (event.type) {
      case "agent_start": {
        root = { spanId: newSpanId(), startTime: now };
        openRuns.add(interrupt);
        break;
      }
      case "message_start": {
        if (!root) break;
        if ((event.message as { role: string }).role === "assistant") {
          chat = { spanId: newSpanId(), startTime: now };
        }
        break;
      }
      case "message_end": {
        if (!root) break;
        const role = (event.message as { role: string }).role;
        if (role === "user" && input === undefined) {
          input = userText(event.message as UserMessage);
          break;
        }
        if (!chat || role !== "assistant") break;
        const am = event.message as AssistantMessage;
        const span = chat;
        chat = null;
        const attributes: Record<string, unknown> = {
          "gen_ai.operation.name": "chat",
          "gen_ai.request.model": ctx.model,
        };
        // Recorded BEFORE the error branch below, for the same reason
        // ./agentEvents records usage before its error branch: tokens spent on
        // a request that then failed are still spent.
        if (am.usage) {
          attributes["gen_ai.usage.input_tokens"] = am.usage.input;
          attributes["gen_ai.usage.output_tokens"] = am.usage.output;
          attributes["aquarium.usage.cache_read_tokens"] = am.usage.cacheRead;
          attributes["aquarium.usage.cache_write_tokens"] = am.usage.cacheWrite;
          attributes["aquarium.usage.cost_usd"] = am.usage.cost.total;
        }
        attributes["gen_ai.response.finish_reasons"] = [am.stopReason];
        finishReason = am.stopReason;
        const calls = assistantToolCalls(am).map(({ id, name }) => ({ id, name }));
        const text = assistantText(am);
        reply = text;
        const output = calls.length
          ? (text ? `${text}\n${serialised(calls)}` : serialised(calls))
          : text;
        attributes["gen_ai.output.messages"] = truncated(output);
        // A stop is something the caller asked for, which `runTurn` reports as a
        // clean `done`, so it isn't a failure here either. `finish_reasons` is
        // what says the run was stopped, on the root too.
        const failed = am.stopReason === "error";
        if (failed) chatError = am.errorMessage ?? "LLM call failed";
        deliver({
          traceId: ctx.traceId,
          spanId: span.spanId,
          parentSpanId: root.spanId,
          name: `chat ${ctx.model}`,
          startTime: span.startTime,
          endTime: now,
          attributes,
          status: failed
            ? { code: "ERROR", message: am.errorMessage ?? "LLM call failed" }
            : { code: "OK" },
        });
        break;
      }
      case "tool_execution_start": {
        if (!root) break;
        const open: OpenToolSpan = {
          spanId: newSpanId(),
          startTime: now,
          toolName: event.toolName,
          args: event.args,
        };
        openTools.set(event.toolCallId, open);
        openToolSpan(event.toolCallId, spanRef(open.spanId));
        // A sandboxed `tools.call` surfaces through module-scoped state in
        // ./js/sandboxTools with no record of which trace it belongs to, so the
        // bridge volunteers the missing context: while a `js` execution is
        // open, an emitter parented to its span is registered there under its
        // call id, which the sandbox calls it issues carry.
        if (event.toolName === "js") {
          setSandboxSpanEmitter(event.toolCallId, (call) => {
            // Opened as the call starts, so the tool's own requests can name
            // its span while it runs.
            const spanId = newSpanId();
            openToolSpan(call.toolCallId, spanRef(spanId));
            const finish = (end: SandboxToolCallEnd) => {
              if (!openSandboxCalls.delete(finish)) return;
              closeToolSpan(call.toolCallId);
              const result = serialised(end.result);
              deliver({
                traceId: ctx.traceId,
                spanId,
                parentSpanId: open.spanId,
                name: `execute_tool ${call.toolName}`,
                startTime: call.startTime,
                endTime: end.endTime,
                attributes: {
                  "gen_ai.operation.name": "execute_tool",
                  "gen_ai.tool.name": call.toolName,
                  "gen_ai.tool.call.id": call.toolCallId,
                  "gen_ai.tool.call.arguments": truncated(serialised(call.args)),
                  "gen_ai.tool.call.result": truncated(result),
                  // No registry name for "this ran inside the js sandbox", which
                  // is what `aquarium.*` is for — unlike the arguments and result
                  // beside it, which have had `gen_ai.*` names all along.
                  "aquarium.tool.sandbox": true,
                },
                status: end.isError
                  ? { code: "ERROR", message: errorLine(String(end.result)) }
                  : { code: "OK" },
              });
            };
            openSandboxCalls.add(finish);
            return finish;
          });
        }
        break;
      }
      case "tool_execution_end": {
        if (!root) break;
        const open = openTools.get(event.toolCallId);
        if (!open) break;
        openTools.delete(event.toolCallId);
        closeToolSpan(event.toolCallId);
        if (open.toolName === "js") clearSandboxSpanEmitter(event.toolCallId);
        // The content is what the model saw. `details` is for code and hosts,
        // and may hold far more than a trace should. A sandbox call's result
        // above is different: `details` is what its script received.
        const content = event.result?.content;
        deliver({
          traceId: ctx.traceId,
          spanId: open.spanId,
          parentSpanId: root.spanId,
          name: `execute_tool ${event.toolName}`,
          startTime: open.startTime,
          endTime: now,
          attributes: {
            "gen_ai.operation.name": "execute_tool",
            "gen_ai.tool.name": event.toolName,
            "gen_ai.tool.call.id": event.toolCallId,
            "gen_ai.tool.call.arguments": truncated(serialised(open.args)),
            "gen_ai.tool.call.result": truncated(serialised(content)),
          },
          status: event.isError
            ? { code: "ERROR", message: errorLine(contentText(content)) }
            : { code: "OK" },
        });
        break;
      }
      case "agent_end": {
        closeRun(now);
        break;
      }
    }
  });

  return {
    spanIdForToolCall: (toolCallId) => openTools.get(toolCallId)?.spanId,
    runSpan: () => (root ? spanRef(root.spanId) : undefined),
  };
}

function userText(message: UserMessage): string {
  if (typeof message.content === "string") return message.content;
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 32 lowercase hex chars — W3C/OTLP trace-id width. */
export function newTraceId(): string {
  return randomHex(16);
}

/** 16 lowercase hex chars — W3C/OTLP span-id width. */
export function newSpanId(): string {
  return randomHex(8);
}
