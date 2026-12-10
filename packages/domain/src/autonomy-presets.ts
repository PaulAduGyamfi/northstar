import { type FeatureKey, type FeatureValue, LIVE_FEATURES } from "./feature-settings.js";

// Autonomy presets (NS-351 slice 2, #713, ADR-0035 amendment): one choice of how much Northstar
// does on its own. Each preset is a full set of values for the feature settings it governs; Paul
// can still change any one afterwards, and the page then says "Custom". Plain code, no I/O.
// A preset never touches the auto-approve rule, the Gate, `auto_apply` or any safety switch: even
// High throughput sends only what Paul (or a rule he set himself) approved.

export const AUTONOMY_PRESETS = ["observe", "assisted", "throughput"] as const;
export type AutonomyPreset = (typeof AUTONOMY_PRESETS)[number];

// The settings a preset sets. Embeddings and their threshold are left out: they need an OpenAI key
// and a measured threshold, which no preset can choose. Cover letters (NS-390) are left out too:
// Paul's own choice there stays his whatever preset he picks.
export const PRESET_KEYS = [
  "board_poll",
  "job_pipeline",
  "queue_daily_cap",
  "answer_drafts",
  "recruiter_extract",
  "recruiter_replies",
  "follow_up_nudges",
  "apply_browser",
] as const satisfies readonly FeatureKey[];
export type PresetKey = (typeof PRESET_KEYS)[number];

// What each preset sets. Every preset finds, prepares and drafts, all waiting for Paul's OK;
// they differ only in whether approved applications are sent and how many are prepared a day.
export const PRESET_VALUES: Readonly<
  Record<AutonomyPreset, Readonly<Record<PresetKey, FeatureValue>>>
> = {
  // Watch and get things ready. Nothing goes out: sending stays off.
  observe: {
    board_poll: true,
    job_pipeline: true,
    queue_daily_cap: 5,
    answer_drafts: true,
    recruiter_extract: true,
    recruiter_replies: true,
    follow_up_nudges: true,
    apply_browser: false,
  },
  // The same, and an application Paul approved is sent.
  assisted: {
    board_poll: true,
    job_pipeline: true,
    queue_daily_cap: 10,
    answer_drafts: true,
    recruiter_extract: true,
    recruiter_replies: true,
    follow_up_nudges: true,
    apply_browser: true,
  },
  // The same, at APPLY-007's ceiling of 25 a day.
  throughput: {
    board_poll: true,
    job_pipeline: true,
    queue_daily_cap: 25,
    answer_drafts: true,
    recruiter_extract: true,
    recruiter_replies: true,
    follow_up_nudges: true,
    apply_browser: true,
  },
};

// The feed's fixed words for a choice (it shows the event's reason as it is).
export const PRESET_CHOSEN_WORDS: Readonly<Record<AutonomyPreset, string>> = {
  observe: "You chose “Observe and draft”",
  assisted: "You chose “I approve each one”",
  throughput: "You chose “High throughput”",
};

export const isAutonomyPreset = (v: unknown): v is AutonomyPreset =>
  typeof v === "string" && (AUTONOMY_PRESETS as readonly string[]).includes(v);

// The preset whose every value equals the settings in effect, else "custom". `effective` holds
// each setting's value in effect (effectiveFeature's), so a preset matches whether Paul chose it
// here or the settings file happens to say the same.
export function presetOf(
  effective: Partial<Record<FeatureKey, FeatureValue | null>>,
): AutonomyPreset | "custom" {
  for (const preset of AUTONOMY_PRESETS) {
    const values = PRESET_VALUES[preset];
    if (PRESET_KEYS.every((k) => effective[k] === values[k])) return preset;
  }
  return "custom";
}

// Every preset key must be one the apps follow on every pass, or choosing a preset would flip a
// switch that does nothing (ADR-0035 item 4). Checked once at load, so a bad edit fails fast.
for (const k of PRESET_KEYS) {
  if (!LIVE_FEATURES.includes(k)) throw new Error(`preset key ${k} is not a live feature`);
}
