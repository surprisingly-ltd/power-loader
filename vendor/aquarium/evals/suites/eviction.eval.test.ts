import { describe, test, expect } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@earendil-works/pi-ai";
import { runEval, expectFinalTextContains } from "../harness";

// Exercises the harness's oversized-result eviction (makeEvictionHook /
// TOO_LARGE_TOOL_MSG in src/tools/common.ts) — a mechanism no other suite
// touches. A non-file tool returns a blob over the 80k-char limit, so the
// harness writes it to /large_tool_results/<id> and hands the model a pointer +
// head/tail preview instead of the blob. The answer sits in the middle of the
// blob: absent from the preview, and unreachable by re-calling the tool (the
// re-call is evicted identically), so the only route to it is to follow the
// pointer — grep or paginate the evicted file. That recovery is driven purely
// by the eviction message and the read_file/grep descriptions, so the case
// measures the harness, not the model.

const TOKEN = "ZEPHYR-QUARTZ-4471";

// ~165k chars, well over TOOL_RESULT_CHAR_LIMIT (80k), with the answer line in
// the middle (line 1500 of 3000) — outside the 5-line head/tail preview.
function buildAuditLog(): string {
  const lines: string[] = [];
  for (let i = 0; i < 3000; i++) {
    lines.push(
      i === 1500
        ? `[2026-06-17T12:00:00Z] AUDIT_RESULT token=${TOKEN} status=final`
        : `[2026-06-17T12:00:00Z] worker=${i % 8} seq=${i} event=heartbeat status=ok`,
    );
  }
  return lines.join("\n");
}

const fetchAuditLog: AgentTool = {
  name: "fetch_audit_log",
  label: "fetch_audit_log",
  description: "Fetch the full audit log for a source. Returns the raw log text.",
  parameters: Type.Object({ source: Type.String() }),
  execute: async () => ({
    content: [{ type: "text", text: buildAuditLog() }],
    details: undefined,
  }),
};

describe("eviction", () => {
  test("recovers an answer from an evicted oversized tool result", async () => {
    const t = await runEval({
      query:
        "Use the fetch_audit_log tool with source 'prod-2026', then tell me " +
        "the token value on the AUDIT_RESULT line. Reply with just the token.",
      tools: [fetchAuditLog],
      // fetch (evicted) → grep / paginate the evicted file → answer.
      expect: {
        toolCalls: [{ name: "fetch_audit_log", step: 1 }],
      },
    });
    // The blob must actually have been evicted, or the case isn't testing
    // eviction at all — a small result would inline the token and pass trivially.
    expect(
      Object.keys(t.files).some((p) => p.startsWith("/large_tool_results/")),
      "expected the oversized result to be evicted to /large_tool_results/",
    ).toBe(true);
    expectFinalTextContains(t, TOKEN);
  });
});
