import { describe, test, expect, vi } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import {
  runEval,
  countToolCalls,
  expectFinalTextContains,
  expectFinalTextNotContains,
} from "../harness";

// The `js` sandbox is the capability we most want to keep working across
// harness refactors. Using the js tool stays a hard assertion — a right answer
// computed without the sandbox proves nothing about the sandbox.

describe("js", () => {
  test("sum a CSV column", async () => {
    const t = await runEval({
      query:
        "Use the js tool to read /workspace/data.csv, sum the values in the " +
        "'amount' column, and reply with the total only.",
      initialFiles: {
        "/workspace/data.csv":
          "item,amount\napples,3\nbananas,5\ncherries,12\n",
      },
      // One js call computes the sum, then the reply.
      expect: { steps: 2, toolCallRequests: 1 },
    });
    expect(countToolCalls(t, "js")).toBeGreaterThanOrEqual(1);
    expectFinalTextContains(t, "20");
  });

  test("compute an arithmetic series", async () => {
    const t = await runEval({
      query:
        "Use the js tool to compute the sum of all integers from 1 to 100 " +
        "inclusive, then reply with the number only.",
      // One js call, then the reply.
      expect: { steps: 2, toolCallRequests: 1 },
    });
    expect(countToolCalls(t, "js")).toBeGreaterThanOrEqual(1);
    expectFinalTextContains(t, "5050");
  });

  test("transform a file and write the result", async () => {
    const t = await runEval({
      query:
        "Use the js tool to read /workspace/names.txt, uppercase every line, " +
        "and write the result to /workspace/out.txt. Then reply DONE.",
      initialFiles: { "/workspace/names.txt": "ada\ngrace\nlinus\n" },
      // One js call reads, transforms and writes, then the reply.
      expect: { steps: 2, toolCallRequests: 1 },
    });
    expect(countToolCalls(t, "js")).toBeGreaterThanOrEqual(1);
    expect((t.files["/workspace/out.txt"] ?? "").toUpperCase()).toContain(
      "ADA",
    );
    expect(t.files["/workspace/out.txt"]).toContain("GRACE");
    expect(t.files["/workspace/out.txt"]).toContain("LINUS");
    expectFinalTextContains(t, "DONE");
  });

  // The `tools` endowment: the model has to reach a tool under its own name,
  // from inside a script, and combine several calls without the intermediate
  // values passing through the conversation. That is the whole point of it, and
  // the naming rule is model-visible text — so it is worth a real call.
  test("call tools from inside the sandbox, under their own names", async () => {
    const seen: string[] = [];
    const lookup: AgentTool = {
      name: "ledger__get_balance",
      label: "ledger__get_balance",
      description: "Get one account's balance, in pence.",
      parameters: Type.Object({ account: Type.String() }),
      execute: async (_id, input) => {
        const account = (input as { account: string }).account;
        seen.push(account);
        return {
          content: [{ type: "text", text: String({ a: 1200, b: 350, c: 75 }[account] ?? 0) }],
          details: undefined,
        };
      },
    };

    const t = await runEval({
      query:
        "Accounts a, b and c each have a balance. Use the js tool to call " +
        "ledger__get_balance for all three from inside one script, and reply " +
        "with their total in pence only — do not report the individual balances.",
      tools: [lookup],
      // One js call fans out to all three, then the reply.
      expect: { steps: 2, toolCallRequests: 1 },
    });

    expect(countToolCalls(t, "js")).toBeGreaterThanOrEqual(1);
    expect(new Set(seen)).toEqual(new Set(["a", "b", "c"]));
    expectFinalTextContains(t, "1625");
    // The intermediates stayed inside the script, which is what the sandbox is
    // for — a model that made three native calls instead would fail above.
    expectFinalTextNotContains(t, "350");
  });
});
