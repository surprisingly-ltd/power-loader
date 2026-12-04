import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Api, Model, TranscriptContext } from "@earendil-works/pi-ai";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { makeStreamFn } from "./build";
import type { AgentConfig } from "./config";

// Replace only the stream function so the wrapper's merged options can be
// inspected without a real LLM call; everything else in pi-ai stays real.
const streamSimpleMock = vi.hoisted(() => vi.fn<StreamFn>(() => ({}) as never));
vi.mock("@earendil-works/pi-ai/api/openai-completions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-ai/api/openai-completions")>()),
  streamSimple: streamSimpleMock,
}));
const anthropicStreamMock = vi.hoisted(() => vi.fn<StreamFn>(() => ({}) as never));
vi.mock("@earendil-works/pi-ai/api/anthropic-messages.lazy", () => ({
  anthropicMessagesApi: () => ({ stream: vi.fn(), streamSimple: anthropicStreamMock }),
}));

const model = { id: "m", api: "openai-completions" } as unknown as Model<Api>;
const context = {} as unknown as TranscriptContext;

function config(partial: Partial<AgentConfig>): AgentConfig {
  return { model: "m", apiBase: "http://localhost", ...partial } as AgentConfig;
}

describe("makeStreamFn — host header injection", () => {
  beforeEach(() => streamSimpleMock.mockClear());

  it("leaves the request's headers untouched when no header provider is configured", () => {
    makeStreamFn(config({}))(model, context, { headers: { existing: "x" } });
    expect(streamSimpleMock.mock.calls[0][2]).toMatchObject({ headers: { existing: "x" } });
  });

  it("merges the host's headers over the request's existing headers", () => {
    const fn = makeStreamFn(config({ headers: () => ({ traceparent: "t1" }) }));
    fn(model, context, { headers: { existing: "x" } });
    expect(streamSimpleMock).toHaveBeenCalledWith(model, context, {
      headers: { existing: "x", traceparent: "t1" },
    });
  });

  it("lets the host's headers win on a key conflict", () => {
    const fn = makeStreamFn(config({ headers: () => ({ dupe: "host" }) }));
    fn(model, context, { headers: { dupe: "req" } });
    expect(streamSimpleMock.mock.calls[0][2]).toMatchObject({
      headers: { dupe: "host" },
    });
  });

  it("resolves the provider fresh on every call (time-varying values)", () => {
    let n = 0;
    const fn = makeStreamFn(config({ headers: () => ({ traceparent: `t${++n}` }) }));
    fn(model, context, undefined);
    fn(model, context, undefined);
    expect(streamSimpleMock.mock.calls[0][2]).toMatchObject({ headers: { traceparent: "t1" } });
    expect(streamSimpleMock.mock.calls[1][2]).toMatchObject({ headers: { traceparent: "t2" } });
  });

  it("names the agent's run in trace headers, under the host's", () => {
    const run = { traceId: "a".repeat(32), spanId: "b".repeat(16), conversationId: "c" };
    const fn = makeStreamFn(config({ headers: () => ({ baggage: "host" }) }), () => run);
    fn(model, context, undefined);
    expect(streamSimpleMock.mock.calls[0][2]).toMatchObject({
      headers: { traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01`, baggage: "host" },
    });
  });

  it("sends no trace headers outside a run", () => {
    makeStreamFn(config({}), () => undefined)(model, context, undefined);
    expect(streamSimpleMock.mock.calls[0][2]).toEqual({ headers: {} });
  });
});

describe("makeStreamFn — host fetch", () => {
  beforeEach(() => {
    streamSimpleMock.mockClear();
    anthropicStreamMock.mockClear();
  });

  it("passes no fetch when the host sets none, so pi's providers use the global one", () => {
    makeStreamFn(config({}))(model, context, {});
    expect(streamSimpleMock.mock.calls[0][2]).not.toHaveProperty("fetch");
  });

  it("sends every request through the host's fetch, on both apis", () => {
    const hostFetch = vi.fn() as unknown as typeof fetch;
    const fn = makeStreamFn(config({ fetch: hostFetch }));
    fn(model, context, {});
    fn({ id: "claude", api: "anthropic-messages" } as unknown as Model<Api>, context, {});
    expect(streamSimpleMock.mock.calls[0][2]).toMatchObject({ fetch: hostFetch });
    expect(anthropicStreamMock.mock.calls[0][2]).toMatchObject({ fetch: hostFetch });
  });

  it("uses the host's fetch after a beforeRequest hook too", async () => {
    const hostFetch = vi.fn() as unknown as typeof fetch;
    await makeStreamFn(config({ fetch: hostFetch, beforeRequest: async () => {} }))(model, context, {});
    expect(streamSimpleMock.mock.calls[0][2]).toMatchObject({ fetch: hostFetch });
  });
});

describe("makeStreamFn — api dispatch", () => {
  const claude = { id: "claude", api: "anthropic-messages" } as unknown as Model<Api>;
  beforeEach(() => {
    streamSimpleMock.mockClear();
    anthropicStreamMock.mockClear();
  });

  it("sends an anthropic-messages model through pi's Anthropic provider", () => {
    makeStreamFn(config({ headers: () => ({ traceparent: "t1" }) }))(claude, context, undefined);
    expect(streamSimpleMock).not.toHaveBeenCalled();
    expect(anthropicStreamMock).toHaveBeenCalledWith(claude, context, {
      headers: { traceparent: "t1" },
      cacheRetention: "short",
    });
  });

  it("keeps the request's headers on the Anthropic path, host's winning", () => {
    const run = { traceId: "a".repeat(32), spanId: "b".repeat(16), conversationId: "c" };
    const fn = makeStreamFn(config({ headers: () => ({ dupe: "host" }) }), () => run);
    fn(claude, context, { headers: { existing: "x", dupe: "req" } });
    expect(anthropicStreamMock.mock.calls[0][2]).toMatchObject({
      headers: {
        existing: "x",
        dupe: "host",
        traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01`,
      },
    });
  });

  it("passes the host's cache retention to the Anthropic provider", () => {
    makeStreamFn(config({ cacheRetention: "long" }))(claude, context, undefined);
    expect(anthropicStreamMock.mock.calls[0][2]).toMatchObject({ cacheRetention: "long" });
  });

  it("keeps openai-completions models off the Anthropic provider", () => {
    makeStreamFn(config({ cacheRetention: "long" }))(model, context, undefined);
    expect(anthropicStreamMock).not.toHaveBeenCalled();
    expect(streamSimpleMock.mock.calls[0][2]).not.toHaveProperty("cacheRetention");
  });
});

describe("makeStreamFn — beforeRequest", () => {
  const claude = { id: "claude", api: "anthropic-messages" } as unknown as Model<Api>;
  const sent = { messages: [{ role: "user", content: "approved" }] } as unknown as TranscriptContext;
  beforeEach(() => {
    streamSimpleMock.mockClear();
    anthropicStreamMock.mockClear();
  });

  it("stays synchronous, as before, when the host sets no hook", () => {
    const result = makeStreamFn(config({}))(model, context, undefined);
    expect(result).not.toBeInstanceOf(Promise);
    expect(streamSimpleMock).toHaveBeenCalledOnce();
  });

  it.each([
    ["openai-completions", model, streamSimpleMock],
    ["anthropic-messages", claude, anthropicStreamMock],
  ] as const)("shows the hook the whole request, then sends it (%s)", async (_api, m, provider) => {
    const seen: unknown[] = [];
    const signal = new AbortController().signal;
    const fn = makeStreamFn(
      config({ beforeRequest: (request, s) => void seen.push(request, s) }),
    );
    await fn(m, sent, { signal });
    expect(seen).toEqual([{ model: m, context: sent }, signal]);
    expect(provider).toHaveBeenCalledOnce();
    expect(provider.mock.calls[0][1]).toBe(sent);
  });

  it("sends only after an async hook resolves", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const pending = makeStreamFn(config({ beforeRequest: () => gate }))(model, sent, undefined);
    await new Promise((r) => setTimeout(r, 10));
    expect(streamSimpleMock).not.toHaveBeenCalled();
    release();
    await pending;
    expect(streamSimpleMock).toHaveBeenCalledOnce();
  });

  it.each([
    ["openai-completions", model, streamSimpleMock],
    ["anthropic-messages", claude, anthropicStreamMock],
  ] as const)("sends nothing when the hook throws (%s)", async (_api, m, provider) => {
    const fn = makeStreamFn(
      config({
        beforeRequest: () => {
          throw new Error("Part 7 wasn't approved");
        },
      }),
    );
    await expect(fn(m, sent, undefined)).rejects.toThrow("Part 7 wasn't approved");
    expect(provider).not.toHaveBeenCalled();
  });

  it("sends nothing when the hook rejects", async () => {
    const fn = makeStreamFn(config({ beforeRequest: async () => Promise.reject(new Error("no")) }));
    await expect(fn(model, sent, undefined)).rejects.toThrow("no");
    expect(streamSimpleMock).not.toHaveBeenCalled();
  });

  it("checks every request, so each one in a turn is seen", async () => {
    const hook = vi.fn();
    const fn = makeStreamFn(config({ beforeRequest: hook }));
    await fn(model, sent, undefined);
    await fn(model, sent, undefined);
    expect(hook).toHaveBeenCalledTimes(2);
    expect(streamSimpleMock).toHaveBeenCalledTimes(2);
  });

  it("drops the request when the turn is cancelled while a hook that ignores the signal is pending", async () => {
    const controller = new AbortController();
    const fn = makeStreamFn(config({ beforeRequest: () => new Promise<void>(() => {}) }));
    const pending = fn(model, sent, { signal: controller.signal });
    controller.abort(new Error("stopped"));
    await expect(pending).rejects.toThrow("stopped");
    expect(streamSimpleMock).not.toHaveBeenCalled();
  });

  it("sends nothing for a turn already cancelled", async () => {
    const controller = new AbortController();
    controller.abort(new Error("stopped"));
    const hook = vi.fn();
    await expect(makeStreamFn(config({ beforeRequest: hook }))(model, sent, { signal: controller.signal })).rejects.toThrow("stopped");
    expect(streamSimpleMock).not.toHaveBeenCalled();
  });
});
