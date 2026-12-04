/**
 * write_todos — a turn-local task list. Each call replaces it wholesale, and
 * the host observes changes via the onTodos callback (surfaced as a `todos`
 * RunEvent).
 *
 * Parallel write_todos calls are rejected: the guard lives in the agent's
 * beforeToolCall (see writeTodosParallelGuard), which blocks each call with the
 * same error text when one assistant message contains several.
 */

import type {
  AgentTool,
  BeforeToolCallContext,
  BeforeToolCallResult,
} from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import type { PersistedTodo } from "../types";
import { TODO_PARALLEL_CALL_ERROR, TOOL_DESCRIPTIONS } from "../promptText";
import { defineTool, text } from "./common";

export function createTodosTool(
  onTodos?: (todos: PersistedTodo[]) => void,
): AgentTool {
  return defineTool({
    name: "write_todos",
    label: "write_todos",
    description: TOOL_DESCRIPTIONS.write_todos,
    parameters: Type.Object(
      {
        todos: Type.Array(
          Type.Object(
            {
              content: Type.String({ description: "Content of the todo item" }),
              status: Type.Unsafe<PersistedTodo["status"]>({
                type: "string",
                enum: ["pending", "in_progress", "completed"],
                description: "Status of the todo",
              }),
            },
            { additionalProperties: false },
          ),
          { description: "List of todo items to update" },
        ),
      },
      {
        additionalProperties: false,
        $schema: "http://json-schema.org/draft-07/schema#",
      },
    ),
    execute: async (_id, params: { todos: PersistedTodo[] }) => {
      onTodos?.(params.todos);
      return text(`Updated todo list to ${JSON.stringify(params.todos)}`);
    },
  });
}

/** Block each write_todos call when a turn requests more than one. */
export async function writeTodosParallelGuard(
  ctx: BeforeToolCallContext,
): Promise<BeforeToolCallResult | undefined> {
  if (ctx.toolCall.name !== "write_todos") return undefined;
  const calls = ctx.assistantMessage.content.filter(
    (block) => block.type === "toolCall" && block.name === "write_todos",
  );
  if (calls.length > 1) {
    return { block: true, reason: TODO_PARALLEL_CALL_ERROR };
  }
  return undefined;
}
