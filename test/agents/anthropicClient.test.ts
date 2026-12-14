import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createMessageWithFallback, ProviderCreditsError, isCreditError, isFallbackEligible,
  primaryModel, fallbackModel, DEFAULT_PRIMARY_MODEL, DEFAULT_FALLBACK_MODEL,
} from "../../src/agents/anthropicClient.js";

function apiError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}
const ok = { id: "m", type: "message", role: "assistant", content: [{ type: "text", text: "{}" }], stop_reason: "end_turn", usage: {} };
const params = { max_tokens: 10, messages: [{ role: "user" as const, content: "hi" }] };

afterEach(() => { delete process.env["RADAR_MODEL"]; delete process.env["RADAR_FALLBACK_MODEL"]; });

describe("model configuration", () => {
  it("defaults and env overrides", () => {
    expect(primaryModel()).toBe(DEFAULT_PRIMARY_MODEL);
    expect(fallbackModel()).toBe(DEFAULT_FALLBACK_MODEL);
    process.env["RADAR_MODEL"] = "claude-sonnet-5-5";
    process.env["RADAR_FALLBACK_MODEL"] = "none";
    expect(primaryModel()).toBe("claude-sonnet-5-5");
    expect(fallbackModel()).toBeNull();
  });
});

describe("error classification", () => {
  it("treats the credit-balance 400 as a credit error, never as fallback-eligible", () => {
    const err = apiError(400, '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}');
    expect(isCreditError(err)).toBe(true);
    expect(isFallbackEligible(err)).toBe(false);
  });
  it("falls back on overloaded, rate limit, server error and unknown model", () => {
    for (const status of [529, 500, 429, 404]) expect(isFallbackEligible(apiError(status, "x"))).toBe(true);
    expect(isFallbackEligible(apiError(400, "invalid schema"))).toBe(false);
  });
});

describe("createMessageWithFallback", () => {
  it("retries once on the fallback model when the primary is overloaded", async () => {
    const create = vi.fn().mockRejectedValueOnce(apiError(529, "Overloaded")).mockResolvedValueOnce(ok);
    const onFallback = vi.fn();
    const result = await createMessageWithFallback({ create } as never, params, onFallback);
    expect(result.usedFallback).toBe(true);
    expect(create.mock.calls.map((c) => c[0].model)).toEqual([DEFAULT_PRIMARY_MODEL, DEFAULT_FALLBACK_MODEL]);
    expect(onFallback).toHaveBeenCalledWith(expect.objectContaining({ reason: "overloaded (529)" }));
  });
  it("throws ProviderCreditsError without trying another model", async () => {
    const create = vi.fn().mockRejectedValue(apiError(400, "Your credit balance is too low to access the Anthropic API."));
    await expect(createMessageWithFallback({ create } as never, params)).rejects.toBeInstanceOf(ProviderCreditsError);
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("surfaces non-transient errors unchanged", async () => {
    const err = apiError(400, "messages: invalid");
    const create = vi.fn().mockRejectedValue(err);
    await expect(createMessageWithFallback({ create } as never, params)).rejects.toBe(err);
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("does not fall back when disabled", async () => {
    process.env["RADAR_FALLBACK_MODEL"] = "";
    const create = vi.fn().mockRejectedValue(apiError(529, "Overloaded"));
    await expect(createMessageWithFallback({ create } as never, params)).rejects.toThrow("Overloaded");
    expect(create).toHaveBeenCalledTimes(1);
  });
});
