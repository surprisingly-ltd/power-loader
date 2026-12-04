/**
 * Shared helpers for the built-in tools: result construction, the
 * line-numbering / truncation formatting, and the oversized-tool-result
 * eviction hook.
 */

import type {
  AgentTool,
  AgentToolResult,
  AfterToolCallContext,
  AfterToolCallResult,
} from "@earendil-works/pi-agent-core";
import type { TSchema } from "@earendil-works/pi-ai";
import type { VirtualFs } from "../fs/vfs";
import { TOO_LARGE_TOOL_MSG, TRUNCATION_GUIDANCE } from "../promptText";

/** Wrap a plain string as a tool result. */
export function text(s: string): AgentToolResult<undefined> {
  return { content: [{ type: "text", text: s }], details: undefined };
}

/**
 * Build an AgentTool with `execute` params typed from its TypeBox schema.
 * The widening cast is sound — pi validates arguments against `parameters`
 * before calling `execute` — and keeps the variance mismatch between
 * `AgentTool<Specific>` and the `AgentTool` default in one place.
 */
export function defineTool<TParams extends TSchema, TDetails>(
  tool: AgentTool<TParams, TDetails>,
): AgentTool {
  return tool as unknown as AgentTool;
}

const MAX_LINE_LENGTH = 5000;
const TOOL_RESULT_TOKEN_LIMIT = 20_000;
/** Eviction/truncation threshold, via a 4 chars/token heuristic. */
export const TOOL_RESULT_CHAR_LIMIT = 4 * TOOL_RESULT_TOKEN_LIMIT;

/** cat -n style line numbering; long lines split with N.1, N.2 markers. */
export function formatContentWithLineNumbers(
  content: string | string[],
  startLine = 1,
): string {
  let lines: string[];
  if (typeof content === "string") {
    lines = content.split("\n");
    if (lines.length > 0 && lines[lines.length - 1] === "") lines = lines.slice(0, -1);
  } else {
    lines = content;
  }
  const resultLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineNum = i + startLine;
    if (line.length <= MAX_LINE_LENGTH) {
      resultLines.push(`${lineNum.toString().padStart(6)}\t${line}`);
    } else {
      const numChunks = Math.ceil(line.length / MAX_LINE_LENGTH);
      for (let chunkIdx = 0; chunkIdx < numChunks; chunkIdx++) {
        const start = chunkIdx * MAX_LINE_LENGTH;
        const chunk = line.substring(start, Math.min(start + MAX_LINE_LENGTH, line.length));
        if (chunkIdx === 0) {
          resultLines.push(`${lineNum.toString().padStart(6)}\t${chunk}`);
        } else {
          resultLines.push(`${`${lineNum}.${chunkIdx}`.padStart(6)}\t${chunk}`);
        }
      }
    }
  }
  return resultLines.join("\n");
}

/** Cap ls/glob/grep result lists at the size limit, with guidance suffix. */
export function truncateIfTooLong(result: string[]): string[];
export function truncateIfTooLong(result: string): string;
export function truncateIfTooLong(result: string | string[]): string | string[] {
  if (Array.isArray(result)) {
    const totalChars = result.reduce((sum, item) => sum + item.length, 0);
    if (totalChars > TOOL_RESULT_CHAR_LIMIT) {
      const truncateAt = Math.floor((result.length * TOOL_RESULT_CHAR_LIMIT) / totalChars);
      return [...result.slice(0, truncateAt), TRUNCATION_GUIDANCE];
    }
    return result;
  }
  if (result.length > TOOL_RESULT_CHAR_LIMIT) {
    return result.substring(0, TOOL_RESULT_CHAR_LIMIT) + `\n${TRUNCATION_GUIDANCE}`;
  }
  return result;
}

/** Head/tail preview of evicted content, line-numbered, long lines clipped. */
export function createContentPreview(
  contentStr: string,
  headLines = 5,
  tailLines = 5,
): string {
  const lines = contentStr.split("\n");
  if (lines.length <= headLines + tailLines) {
    return formatContentWithLineNumbers(lines.map((l) => l.substring(0, 1000)), 1);
  }
  const head = lines.slice(0, headLines).map((l) => l.substring(0, 1000));
  const tail = lines.slice(-tailLines).map((l) => l.substring(0, 1000));
  const headSample = formatContentWithLineNumbers(head, 1);
  const truncationNotice = `\n... [${lines.length - headLines - tailLines} lines truncated] ...\n`;
  const tailSample = formatContentWithLineNumbers(tail, lines.length - tailLines + 1);
  return headSample + truncationNotice + tailSample;
}

function sanitizeToolCallId(toolCallId: string): string {
  return toolCallId.replace(/[./\\]/g, "_");
}

/**
 * File tools manage their own size limits (read_file truncates inline,
 * ls/glob/grep cap their lists), so they are exempt from eviction.
 */
const TOOLS_EXCLUDED_FROM_EVICTION = new Set([
  "ls",
  "glob",
  "grep",
  "read_file",
  "edit_file",
  "write_file",
]);

/**
 * pi `afterToolCall` hook implementing tool-result eviction: an oversized text
 * result from any non-file tool is written to /large_tool_results/<call id> and
 * replaced with a pointer + preview, so a single huge result can't blow the
 * context window.
 */
export function makeEvictionHook(vfs: VirtualFs) {
  return async (ctx: AfterToolCallContext): Promise<AfterToolCallResult | undefined> => {
    if (ctx.isError) return undefined;
    if (TOOLS_EXCLUDED_FROM_EVICTION.has(ctx.toolCall.name)) return undefined;
    const content = ctx.result.content;
    if (!content.every((block) => block.type === "text")) return undefined;
    const joined = content.map((block) => block.text).join("");
    if (joined.length <= TOOL_RESULT_CHAR_LIMIT) return undefined;

    const evictPath = `/large_tool_results/${sanitizeToolCallId(ctx.toolCall.id)}`;
    try {
      await vfs.writeText(evictPath, joined);
    } catch {
      return undefined;
    }
    const replacement = TOO_LARGE_TOOL_MSG.replace("{tool_call_id}", ctx.toolCall.id)
      .replace("{file_path}", evictPath)
      .replace("{content_sample}", createContentPreview(joined));
    return { content: [{ type: "text", text: replacement }] };
  };
}
