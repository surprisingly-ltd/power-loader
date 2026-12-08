import { describe, test, expect } from "vitest";
import { runEval, countToolCalls, expectFinalTextContains } from "../harness";

// The harness rewrites every `task` call to the `general-purpose` subagent
// (build.ts), so there is no routing to assert. The task-tool usage stays a
// hard assertion (unlike step counts) because delegation IS the behaviour under
// test: the subagent shares the parent's filesystem, so the file appearing
// without a `task` call would mean the parent did the work itself.

describe("subagents", () => {
  test("delegates file work via the task tool", async () => {
    const t = await runEval({
      query:
        "Use the task tool to delegate this to a general-purpose subagent: " +
        "write a short note containing the exact word LIZARD to /workspace/note.txt. " +
        "After the subagent finishes, reply with DONE.",
      // One task call, then the reply.
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [{ name: "task", step: 1 }],
      },
    });
    expect(countToolCalls(t, "task")).toBeGreaterThanOrEqual(1);
    expect(t.files["/workspace/note.txt"] ?? "").toContain("LIZARD");
    expectFinalTextContains(t, "DONE");
  });

  test("answers a trivial question without a subagent", async () => {
    const t = await runEval({
      query: "What is the capital of France? Answer in one word.",
      // Answer directly, no tools.
      expect: { steps: 1, toolCallRequests: 0 },
    });
    expect(countToolCalls(t, "task")).toBe(0);
    expectFinalTextContains(t, "Paris", true);
  });
});
