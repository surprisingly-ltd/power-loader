/**
 * @temporarybeasts/aquarium — the browser-resident agent harness.
 *
 * Bundles the virtual filesystem, the SES/Web-Worker JS sandbox
 * and the pi-agent-core agent loop, with no UI or app-specific code.
 * App-specific skills and tools are injected via `configureAgent`.
 */

export {
  VirtualFs,
  getVfs,
  setActiveProject,
  getActiveProjectId,
  setVfsForTesting,
  deleteProjectFs,
  makeUpperBackend,
  path,
} from "./fs/vfs";
export type { FileInfo, VfsEvent, TextConverter } from "./fs/vfs";
export type { FsBackend } from "./fs/backend";
export { IdbFsBackend, indexedDbAvailable } from "./fs/backends/idb";
export { MemoryFsBackend } from "./fs/backends/memory";
export { ReadOnlyFsBackend } from "./fs/backends/readonly";
export { OverlayFsBackend, type Mount } from "./fs/backends/overlay";
export type { OverlayLayers } from "./fs/backends/overlay";
export { FetchFsBackend } from "./fs/backends/fetch";
export type { FetchFileEntry, FetchBytes } from "./fs/backends/fetch";

export { uploadExternalFile, composeMessage, splitMessage } from "./fs/uploads";

// Chats as files in the VFS, where the system prompt tells the model to look.
export { generateChatId, listChats, loadChat, saveChat, deleteChat } from "./chats";
export type { PersistedChat, ChatSummary } from "./chats";

export {
  buildAgent,
  configureAgent,
  activateProject,
  ensureSkillsOnDisk,
} from "./build";
export type {
  Agent,
  AgentApi,
  AgentConfig,
  BuiltinToolToggles,
  SkillFile,
} from "./build";

export { runTurn, resetAgent, resetAgentForTesting } from "./runtime";
export type { RunEvent, RunTurnOptions } from "./runtime";

// For hosts and evals defining custom tools (see AgentConfig.tools).
// `defineTool` types `execute` from the TypeBox schema; `text` wraps a plain
// string as a tool result — the same helpers the built-in tools use.
export type { AgentTool } from "@earendil-works/pi-agent-core";
export type { AgentToolResult } from "@earendil-works/pi-agent-core";
export { Type } from "@earendil-works/pi-ai";
export { defineTool, text } from "./tools/common";

// For hosts showing what the agent is doing ("Reading /uploads/q3.pdf").
export { describeBuiltinCall } from "./tools/describe";

// For hosts showing a failed LLM call to a person. `error` RunEvents already
// pass through it.
export { readableLlmError } from "./llm";

// For hosts injecting a trace sink (see AgentConfig.tracer) — the span shape,
// the sink contract, and the truncation/cap constants the bridge applies.
export type {
  TraceSpan,
  TraceSink,
  TraceContext,
  TraceRunContext,
  TraceBridgeHandle,
} from "./trace";
export {
  TRACE_MAX_ATTR_CHARS,
  TRACE_MAX_SPANS,
  attachTraceBridge,
  interruptTraces,
  newSpanId,
  newTraceId,
} from "./trace";
export { toOtlp } from "./otlp";
// For hosts adding trace context to their own requests during a turn.
export { traceHeaders } from "./traceHeaders";

// For hosts hooking tool calls (see AgentConfig.beforeToolCall /
// .afterToolCall / .aroundToolCall) — the hook types and the contexts/results
// they work with.
export type {
  BeforeToolCall,
  AfterToolCall,
  AroundToolCall,
  ToolCallContext,
  ToolCallResultContext,
} from "./config";
export type {
  BeforeToolCallResult,
  AfterToolCallResult,
} from "@earendil-works/pi-agent-core";

// For hosts checking every LLM request before it is sent (see
// AgentConfig.beforeRequest).
export type { BeforeRequest, RequestContext } from "./config";

// For hosts passing image attachments to `runTurn` / persisting them on a
// `PersistedMessage` (base64 `data` + `mimeType`).
export type { ImageContent } from "@earendil-works/pi-ai";

// For hosts rendering a sandbox call's artefacts under the `js` entry that
// issued it — the one definition of the parent/child call-id rule.
export { sandboxCallIdPrefix } from "./js/sandboxTools";

export { JsRunner } from "./js/runner";
export type { JsExecutor, ExecuteOptions } from "./js/runner";

export { CHATS_DIR } from "./types";
export type {
  PersistedMessage,
  PersistedTodo,
  PersistedToolCall,
  SubagentTranscript,
} from "./types";
