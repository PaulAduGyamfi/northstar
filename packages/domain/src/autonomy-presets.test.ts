import { describe, expect, it } from "vitest";
import {
  AUTONOMY_PRESETS,
  isAutonomyPreset,
  PRESET_CHOSEN_WORDS,
  PRESET_KEYS,
  PRESET_VALUES,
  presetOf,
} from "./autonomy-presets.js";
import { encodeFeatureValue, FEATURE_SPECS, LIVE_FEATURES } from "./feature-settings.js";

// Autonomy presets (NS-351 slice 2): plain code, no I/O.

describe("the autonomy presets", () => {
  it("are three, in order of how much Northstar does on its own", () => {
    expect(AUTONOMY_PRESETS).toEqual(["observe", "assisted", "throughput"]);
  });

  it("set only settings the apps follow on every pass, never embeddings", () => {
    expect([
      PRESET_KEYS.every((k) => LIVE_FEATURES.includes(k)),
      PRESET_KEYS.includes("job_embeddings" as never),
      PRESET_KEYS.includes("duplicate_threshold" as never),
    ]).toEqual([true, false, false]);
  });

  it("give every governed setting a value its own catalog entry accepts", () => {
    const refused = AUTONOMY_PRESETS.flatMap((p) =>
      PRESET_KEYS.filter((k) => encodeFeatureValue(FEATURE_SPECS[k], PRESET_VALUES[p][k]) === null),
    );
    expect(refused).toEqual([]);
  });

  it("send nothing in Observe and draft, and send what Paul approved in the other two", () => {
    expect(AUTONOMY_PRESETS.map((p) => PRESET_VALUES[p].apply_browser)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("prepare 5, 10 and at most APPLY-007's 25 applications a day", () => {
    expect(AUTONOMY_PRESETS.map((p) => PRESET_VALUES[p].queue_daily_cap)).toEqual([5, 10, 25]);
  });

  it("have fixed feed words for each choice", () => {
    expect(AUTONOMY_PRESETS.map((p) => PRESET_CHOSEN_WORDS[p])).toEqual([
      "You chose “Observe and draft”",
      "You chose “I approve each one”",
      "You chose “High throughput”",
    ]);
  });

  it("know their own keys and nothing else", () => {
    expect([isAutonomyPreset("assisted"), isAutonomyPreset("custom"), isAutonomyPreset(3)]).toEqual(
      [true, false, false],
    );
  });
});

describe("presetOf", () => {
  it("names the preset whose every value is in effect", () => {
    expect(presetOf({ ...PRESET_VALUES.assisted, job_embeddings: true })).toBe("assisted");
  });

  it("says custom once any one setting differs from every preset", () => {
    expect(presetOf({ ...PRESET_VALUES.throughput, queue_daily_cap: 12 })).toBe("custom");
  });

  it("says custom for the starting settings, where everything is off", () => {
    expect(presetOf({})).toBe("custom");
  });
});
