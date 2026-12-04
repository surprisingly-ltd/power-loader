import { describe, test } from "vitest";
import { runEval, expectFinalTextContains } from "../harness";

// Correctness is only the final DONE: in the Python source the step/call
// counts are advisory efficiency expectations, never hard assertions — an
// agent that batches updates or re-reads its list is graded down via the
// shape score, not failed.

describe("todos", () => {
  test("five items, five sequential updates", async () => {
    const t = await runEval({
      query:
        "Create a TODO list with exactly 5 items using the write_todos tool. " +
        "Theme: morning routine. Use these exact items in this exact order: " +
        "1) Make coffee 2) Drink water 3) Check calendar 4) Write a short plan 5) Start first task. " +
        "Then update the TODO list 5 times sequentially (one write_todos call per step). " +
        "For update i (1-5), mark item i as completed and leave the others unchanged. " +
        "After the final update, reply with the single word DONE.",
      // 6 steps of one write_todos each (create + 5 updates), then the reply.
      expect: {
        steps: 7,
        toolCallRequests: 6,
        toolCalls: Array.from({ length: 6 }, (_, i) => ({
          name: "write_todos",
          step: i + 1,
        })),
      },
    });
    expectFinalTextContains(t, "DONE");
  });

  test("three items, two sequential updates", async () => {
    const t = await runEval({
      query:
        "Create a TODO list with exactly 3 items using the write_todos tool. " +
        "Theme: quick setup. Use these exact items in this exact order: " +
        "1) Open editor 2) Pull latest changes 3) Run tests. " +
        "Then update the TODO list 2 times sequentially (one write_todos call per step). " +
        "For update i (1-2), mark item i as completed and leave the others unchanged. " +
        "After the final update, reply with the single word DONE.",
      // 3 steps of one write_todos each (create + 2 updates), then the reply.
      expect: {
        steps: 4,
        toolCallRequests: 3,
        toolCalls: Array.from({ length: 3 }, (_, i) => ({
          name: "write_todos",
          step: i + 1,
        })),
      },
    });
    expectFinalTextContains(t, "DONE");
  });
});
