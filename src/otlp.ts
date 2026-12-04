/**
 * Trace spans as an OTLP/JSON export request body, ready to POST to the
 * `/v1/traces` of a collector that takes JSON (Phoenix accepts only protobuf).
 * The spans are already OTel-shaped (./trace), so this is only the wire encoding,
 * and it keeps every host from writing its own.
 */

import { serialised, type TraceSpan } from "./trace";

type OtlpValue =
  | { stringValue: string }
  | { boolValue: boolean }
  | { intValue: string }
  | { doubleValue: number }
  | { arrayValue: { values: OtlpValue[] } };

function otlpValue(value: unknown): OtlpValue {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number")
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(otlpValue) } };
  return { stringValue: serialised(value) };
}

// OTLP/JSON carries 64-bit nanoseconds as a decimal string, which a double
// can't hold exactly.
const nanos = (ms: number) => (BigInt(Math.round(ms * 1000)) * 1000n).toString();

export function toOtlp(spans: TraceSpan[], serviceName: string) {
  return {
    resourceSpans: [
      {
        resource: { attributes: [{ key: "service.name", value: { stringValue: serviceName } }] },
        scopeSpans: [
          {
            scope: { name: "aquarium" },
            spans: spans.map((span) => ({
              traceId: span.traceId,
              spanId: span.spanId,
              ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
              name: span.name,
              kind: 1,
              startTimeUnixNano: nanos(span.startTime),
              endTimeUnixNano: nanos(span.endTime),
              attributes: Object.entries(span.attributes)
                .filter(([, v]) => v !== undefined && v !== null)
                .map(([key, value]) => ({ key, value: otlpValue(value) })),
              status: span.status
                ? { code: span.status.code === "OK" ? 1 : 2, message: span.status.message }
                : { code: 0 },
            })),
          },
        ],
      },
    ],
  };
}
