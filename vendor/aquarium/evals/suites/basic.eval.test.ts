import { describe, test } from "vitest";
import { runEval, expectFinalTextContains } from "../harness";

describe("basic", () => {
  test("custom system prompt", async () => {
    const t = await runEval({
      query: "what is your name",
      systemPrompt: "Your name is Foo Bar.",
      // Answer directly, no tools.
      expect: { steps: 1, toolCallRequests: 0 },
    });
    expectFinalTextContains(t, "Foo Bar");
  });

  test("avoid unnecessary tool calls", async () => {
    const t = await runEval({
      query: "What is 2+2? Answer with just the number.",
      // The point of the case: answer directly, no tools.
      expect: { steps: 1, toolCallRequests: 0 },
    });
    expectFinalTextContains(t, "4");
  });
});
