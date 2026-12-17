import { describe, expect, it } from "vitest";
import { PRICED_MODELS } from "./pricing.js";
import { DEFAULT_MODEL, hasServerFallback, MODEL_TIERS, modelOf } from "./route.js";

describe("modelOf", () => {
  it("runs a route with no tier or model on the top tier", () => {
    expect(modelOf({})).toBe("claude-opus-5-5");
    expect(DEFAULT_MODEL).toBe(MODEL_TIERS.top);
  });

  it("runs a route on its tier's model", () => {
    expect(modelOf({ tier: "small" })).toBe("claude-haiku-5-5");
    expect(modelOf({ tier: "mid" })).toBe("claude-sonnet-5-5");
  });

  it("lets an exact model win over the tier", () => {
    expect(modelOf({ tier: "small", model: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
  });
});

describe("tiers", () => {
  it("prices every tier's model, so the spend cap never meters a tier at the ceiling", () => {
    expect(Object.values(MODEL_TIERS).filter((m) => !PRICED_MODELS.includes(m))).toEqual([]);
  });

  it("sends server-side fallbacks on every tier but the small one", () => {
    expect(hasServerFallback(MODEL_TIERS.top)).toBe(true);
    expect(hasServerFallback(MODEL_TIERS.mid)).toBe(true);
    expect(hasServerFallback(MODEL_TIERS.small)).toBe(false);
  });
});
