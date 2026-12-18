import { describe, expect, it } from "vitest";
import {
  effectiveFeature,
  encodeFeatureValue,
  FEATURE_KEYS,
  FEATURE_SPECS,
  featureEnvText,
  isFeatureKey,
  LIVE_FEATURES,
  parseFeatureValue,
} from "./feature-settings.js";

describe("feature settings (NS-319)", () => {
  it("gives every key a spec naming its own key and an environment name", () => {
    for (const key of FEATURE_KEYS) {
      expect(FEATURE_SPECS[key].key).toBe(key);
      expect(FEATURE_SPECS[key].env).toMatch(/^[A-Z][A-Z0-9_]+$/);
    }
    for (const key of LIVE_FEATURES) expect(isFeatureKey(key)).toBe(true);
  });

  // Replaced for NS-398 by Paul's decision on #842 (2026-12-10): "Turn them all on by default"
  // (and on #803: "Must be on we want the system working fully"). The Approval Gate, the kill
  // switches and the spend caps still hold: a setting on never sends anything Paul didn't approve.
  // NS-525: every switch but `share_card`, which Paul's accepted ADR-0081 (item 12, 2026-12-18)
  // keeps off "unlike the AI steps (NS-398)": publishing is public, and no public origin exists.
  it("defaults every switch to on", () => {
    const switches = FEATURE_KEYS.filter(
      (key) => FEATURE_SPECS[key].kind === "switch" && key !== "share_card",
    );
    expect(switches.filter((key) => FEATURE_SPECS[key].default !== true)).toEqual([]);
    expect(switches.length).toBe(10);
  });

  it("defaults the Career DNA share card to off, as ADR-0081 decides (NS-525)", () => {
    expect(FEATURE_SPECS.share_card).toEqual({
      key: "share_card",
      env: "SHARE_CARD",
      kind: "switch",
      default: false,
    });
  });

  it("defaults discovery_seed to on, as Paul chose on #794 and #803", () => {
    expect(FEATURE_SPECS.discovery_seed).toEqual({
      key: "discovery_seed",
      env: "DISCOVERY_SEED",
      kind: "switch",
      default: true,
    });
  });

  it("never lets the daily cap past APPLY-007's 25", () => {
    const spec = FEATURE_SPECS.queue_daily_cap;
    expect(encodeFeatureValue(spec, 25)).toBe("25");
    expect(encodeFeatureValue(spec, 26)).toBeNull();
    expect(encodeFeatureValue(spec, 0)).toBeNull();
    expect(encodeFeatureValue(spec, 2.5)).toBeNull();
    expect(parseFeatureValue(spec, "26")).toBeNull();
  });

  it("encodes and parses switches and shares the same way back", () => {
    const sw = FEATURE_SPECS.job_pipeline;
    expect(encodeFeatureValue(sw, true)).toBe("on");
    expect(parseFeatureValue(sw, "off")).toBe(false);
    expect(encodeFeatureValue(sw, 1)).toBeNull();
    expect(parseFeatureValue(sw, "yes")).toBeNull();
    const share = FEATURE_SPECS.duplicate_threshold;
    expect(encodeFeatureValue(share, 0.75)).toBe("0.75");
    expect(encodeFeatureValue(share, 0.755)).toBeNull();
    expect(encodeFeatureValue(share, 0.4)).toBeNull();
    expect(parseFeatureValue(share, "0.75")).toBe(0.75);
  });

  it("lets a stored value win over the environment, and the environment over the default", () => {
    expect(effectiveFeature("job_pipeline", "on", "off")).toEqual({ value: true, source: "you" });
    expect(effectiveFeature("job_pipeline", null, "on")).toEqual({ value: true, source: "start" });
    // Nothing set anywhere: the catalog's default, on since NS-398.
    expect(effectiveFeature("job_pipeline", undefined, "")).toEqual({
      value: true,
      source: "start",
    });
    // The settings file's "off" still turns a switch off.
    expect(effectiveFeature("job_pipeline", null, "off")).toEqual({
      value: false,
      source: "start",
    });
    expect(effectiveFeature("queue_daily_cap", "9", "3")).toEqual({ value: 9, source: "you" });
    expect(effectiveFeature("queue_daily_cap", null, undefined)).toEqual({
      value: 25,
      source: "start",
    });
  });

  it("keeps only the feature settings' own environment values, leaving out empty ones", () => {
    expect(
      featureEnvText({
        WORKER_JOB_PIPELINE: "on",
        WORKER_QUEUE_DAILY_CAP: "",
        ANTHROPIC_API_KEY: "test-key",
      }),
    ).toEqual({ job_pipeline: "on" });
  });

  it("reads a one-decimal threshold from the file as its own loader does", () => {
    const text = featureEnvText({ JOB_DUPLICATE_THRESHOLD: " 0.9 " });
    expect([text, effectiveFeature("duplicate_threshold", null, text.duplicate_threshold)]).toEqual(
      [{ duplicate_threshold: "0.90" }, { value: 0.9, source: "start" }],
    );
  });

  it("reads a bad environment value as the default, never as on", () => {
    expect(effectiveFeature("job_pipeline", null, "ON")).toEqual({ value: false, source: "start" });
    expect(effectiveFeature("queue_daily_cap", null, "99")).toEqual({ value: 25, source: "start" });
  });
});
