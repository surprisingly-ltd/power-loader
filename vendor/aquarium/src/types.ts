/**
 * Message-domain types produced and consumed by the agent runtime, plus the
 * filesystem-layout constants the agent cares about.
 *
 * The runtime both emits them (as `RunEvent.message`) and accepts them (as turn
 * history). The chat file that stores them on disk is in ./chats.
 */

import type { ImageContent } from "@earendil-works/pi-ai";

export interface PersistedToolCall {
  id: string;
  name: string;
  args: unknown;
  /**
   * Populated only for the `task` tool — the streaming + finalised transcript
   * of the delegated subagent, rendered inside the parent's collapsible.
   */
  subagent?: SubagentTranscript;
}

export interface SubagentTranscript {
  /** Assistant + tool messages emitted by the subagent, in order. */
  messages: PersistedMessage[];
  /** tool_call_id → tool result content. Populated by the subagent's tool node. */
  toolResults: Record<string, string>;
}

export interface PersistedMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  /**
   * Images attached to a user prompt (base64 `data` + `mimeType`). Only
   * meaningful for `role: "user"`; persisting them lets an image prompt
   * round-trip through replayed history so the model still sees it on later
   * turns. The matching live-turn input is `runTurn`'s `images` argument.
   */
  images?: ImageContent[];
  toolCalls?: PersistedToolCall[];
  toolCallId?: string;
  name?: string;
  /** Set on a `tool` message whose call failed. */
  isError?: boolean;
  createdAt: number;
}

export interface PersistedTodo {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

/** Directory under the project VFS where chat transcripts are stored. The
 *  agent reads these when the user references a past conversation, so the path
 *  is part of the agent's filesystem contract. */
export const CHATS_DIR = "/chats";
