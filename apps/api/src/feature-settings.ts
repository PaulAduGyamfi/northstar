import type { FeatureRefusal, StoredFeatures } from "@northstar/db";
import {
  effectiveFeature,
  FEATURE_SPECS,
  type FeatureKey,
  type FeatureValue,
  LIVE_FEATURES,
} from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Paul's feature settings on Settings → "What Northstar does for you" (NS-319, ADR-0035): each
// setting whose reader already follows the stored value, with the value in effect and whether he
// set it here. Session only, and a change is always his. Secrets never pass through here.
// bin.ts wires packages/db, tests fake it.

export type FeatureSettingsPorts = {
  // Each setting's own environment text, the starting setting (featureEnvText).
  envText: Partial<Record<FeatureKey, string>>;
  read: () => Promise<StoredFeatures>;
  save: (
    key: FeatureKey,
    value: FeatureValue | null,
  ) => Promise<{ ok: true; value: { saved: boolean } } | { ok: false; error: FeatureRefusal }>;
};

const LiveKey = z.enum(LIVE_FEATURES as [FeatureKey, ...FeatureKey[]]);

const Feature = z.discriminatedUnion("kind", [
  z.object({ key: LiveKey, kind: z.literal("switch"), on: z.boolean(), setByYou: z.boolean() }),
  z.object({
    key: LiveKey,
    kind: z.literal("count"),
    value: z.number().int(),
    min: z.number().int(),
    max: z.number().int(),
    setByYou: z.boolean(),
  }),
  // Hundredths (NS-319 slice 5): null while neither Paul nor the settings file chose one.
  z.object({
    key: LiveKey,
    kind: z.literal("share"),
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    setByYou: z.boolean(),
  }),
]);
type Feature = z.infer<typeof Feature>;
const View = z.object({ features: z.array(Feature) });

// One live setting and its new value; null puts it back to the starting setting.
const Change = z.object({
  key: LiveKey,
  value: z.union([z.boolean(), z.number(), z.null()]),
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

// The live settings in catalog order, each with the value in effect.
export function featuresView(
  envText: FeatureSettingsPorts["envText"],
  stored: StoredFeatures,
): Feature[] {
  const out: Feature[] = [];
  for (const key of LIVE_FEATURES) {
    const spec = FEATURE_SPECS[key];
    const e = effectiveFeature(key, stored[key], envText[key]);
    const setByYou = e.source === "you";
    if (spec.kind === "switch") out.push({ key, kind: "switch", on: e.value === true, setByYou });
    else if (spec.kind === "count") {
      const value = typeof e.value === "number" ? e.value : spec.default;
      out.push({ key, kind: "count", value, min: spec.min, max: spec.max, setByYou });
    } else {
      const value = typeof e.value === "number" ? e.value : null;
      out.push({ key, kind: "share", value, min: spec.min, max: spec.max, setByYou });
    }
  }
  return out;
}

export function featureSettingsEndpoints(ports: FeatureSettingsPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/settings/features",
    auth: "session",
    input: z.object({}),
    output: View,
    handler: async () => {
      let stored: StoredFeatures;
      try {
        stored = await ports.read();
      } catch {
        return unavailable;
      }
      return { ok: true, body: { features: featuresView(ports.envText, stored) } };
    },
  });

  const set = endpoint({
    method: "POST",
    path: "/settings/features",
    auth: "session",
    input: Change,
    output: z.object({ saved: z.boolean(), features: z.array(Feature) }),
    handler: async ({ key, value }) => {
      let result: Awaited<ReturnType<FeatureSettingsPorts["save"]>>;
      try {
        result = await ports.save(key, value);
      } catch {
        return unavailable;
      }
      // A value of the wrong kind or out of bounds, named by its setting only.
      if (!result.ok) return { ok: false, status: 400, error: `invalid:${key}` };
      let stored: StoredFeatures;
      try {
        stored = await ports.read();
      } catch {
        return unavailable;
      }
      return {
        ok: true,
        body: { saved: result.value.saved, features: featuresView(ports.envText, stored) },
      };
    },
  });

  return [read, set];
}
