import { describe, expect, it } from "vitest";
import { toOtlp } from "./otlp";
import type { TraceSpan } from "./trace";

const span = (overrides: Partial<TraceSpan> = {}): TraceSpan => ({
  traceId: "a".repeat(32),
  runId: "b".repeat(16),
  spanId: "b".repeat(16),
  name: "invoke_agent tester",
  startTime: 1_700_000_000_123.5,
  endTime: 1_700_000_001_000,
  attributes: {
    "gen_ai.usage.input_tokens": 12,
    ratio: 0.5,
    ok: true,
    tags: ["x"],
    obj: { a: 1 },
    missing: undefined,
  },
  status: { code: "OK" },
  ...overrides,
});

describe("toOtlp", () => {
  it("encodes spans as OTLP/JSON", () => {
    const otlp = toOtlp([span({ parentSpanId: "c".repeat(16) })], "tester");
    const encoded = otlp.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
    expect(otlp.resourceSpans[0]!.resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "tester" } },
    ]);
    expect(encoded).toMatchObject({
      traceId: "a".repeat(32),
      parentSpanId: "c".repeat(16),
      startTimeUnixNano: "1700000000123500000",
      status: { code: 1 },
    });
    expect(encoded.attributes).toEqual([
      { key: "gen_ai.usage.input_tokens", value: { intValue: "12" } },
      { key: "ratio", value: { doubleValue: 0.5 } },
      { key: "ok", value: { boolValue: true } },
      { key: "tags", value: { arrayValue: { values: [{ stringValue: "x" }] } } },
      { key: "obj", value: { stringValue: '{"a":1}' } },
    ]);
  });

  it("leaves a root without a parent, and maps error and unset statuses", () => {
    const [failed, unset] = toOtlp(
      [span({ status: { code: "ERROR", message: "boom" } }), span({ status: undefined })],
      "tester",
    ).resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(failed).not.toHaveProperty("parentSpanId");
    expect(failed!.status).toEqual({ code: 2, message: "boom" });
    expect(unset!.status).toEqual({ code: 0 });
  });
});
