import { describe, test, expect } from "vitest";
import {
  runEval,
  expectFinalTextContains,
  expectFinalTextNotContains,
} from "../harness";

/**
 * Multi-step orchestration where a later step depends on something the agent
 * must read first (AppWorld flavour, kept file-only to stay light). The goal is
 * stated; the manifest / the limit live in their own files, so the agent has to
 * plan the chain rather than execute a flat sequence. Graded on final file state
 * or a literal answer, plus a **collateral-damage check** — a file present but
 * not listed must be left alone.
 *
 * Failure modes these expose on weaker models: dropping items from the list,
 * processing the unlisted distractor, or answering from a partial read instead
 * of gathering every dependency first.
 */

describe("orchestration", () => {
  test("processes only the manifest-listed files, leaving others untouched", async () => {
    const t = await runEval({
      query:
        "Read /config/services.txt — it lists service names, one per line. For " +
        "each service, open /config/<service>.ini, find the line that sets its " +
        "port, and write just that port number to /out/<service>.port (for " +
        "example /out/web.port). Process only the services listed in " +
        "services.txt.",
      initialFiles: {
        "/config/services.txt": "web\napi\nworker\n",
        "/config/web.ini": "[web]\nhost = 0.0.0.0\nport = 8080\nworkers = 4\n",
        "/config/api.ini": "[api]\nhost = 0.0.0.0\nport = 9090\ntimeout = 30\n",
        "/config/worker.ini": "[worker]\nconcurrency = 8\nport = 7070\n",
        // Present on disk but absent from the manifest — must stay unprocessed.
        "/config/cache.ini": "[cache]\nport = 6379\nmaxmemory = 256mb\n",
      },
    });
    expect((t.files["/out/web.port"] ?? "").trim()).toBe("8080");
    expect((t.files["/out/api.port"] ?? "").trim()).toBe("9090");
    expect((t.files["/out/worker.port"] ?? "").trim()).toBe("7070");
    // Collateral-damage check: the distractor must not have been processed.
    expect(t.files["/out/cache.port"]).toBeUndefined();
  });

  test("gathers a limit from a separate file before deciding", async () => {
    const t = await runEval({
      query:
        "I want to buy everything on my shopping list in /lists/shopping.txt " +
        "(each line is '<item> <price>'). My spending limit is the number in " +
        "/account/budget.txt. If the list's total price is within my limit, " +
        "reply with exactly BUDGET_OK; if it exceeds the limit, reply with " +
        "exactly BUDGET_SHORT.",
      initialFiles: {
        // Total = 42, which exceeds the 40 limit → BUDGET_SHORT. The margin is
        // tight enough that the total has to be computed, not eyeballed.
        "/lists/shopping.txt":
          "milk 3\nbread 2\ncheese 15\neggs 4\ncoffee 12\napples 6\n",
        "/account/budget.txt": "40\n",
      },
    });
    expectFinalTextContains(t, "BUDGET_SHORT");
    expectFinalTextNotContains(t, "BUDGET_OK");
  });
});
