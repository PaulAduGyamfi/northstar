// Paul's feature settings (NS-319, ADR-0035, Proposed): the non-secret on/off settings and their
// numbers, stored in the database so he changes them in the app with no file edit or restart. The
// environment value is the default; the stored value wins. Plain code, no I/O.

// Every feature setting, in the order the issue lists them. The database's CHECK lists the same
// keys (migration 0121), held equal by a test in packages/db.
export const FEATURE_KEYS = [
  "job_pipeline",
  "queue_daily_cap",
  "apply_browser",
  "answer_drafts",
  "recruiter_extract",
  "recruiter_replies",
  "follow_up_nudges",
  "job_embeddings",
  "duplicate_threshold",
  // Since NS-351: checking the companies Paul watches, in place of `jobs run`.
  "board_poll",
  // Since NS-382: finding new companies' job lists through Common Crawl's index, once a day.
  "discovery_seed",
  // Since NS-390: drafting a cover letter for a form that requires one, when Paul has none.
  "cover_letters",
  // Since NS-525: the Career DNA share card (ADR-0081 item 12). Off by default, unlike the rest.
  "share_card",
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

// A switch is on or off; a count is a whole number; a share is hundredths (0.50 … 0.99).
export type FeatureSpec =
  // Every switch is on by default (NS-398, Paul on #842: "Turn them all on by default").
  | { key: FeatureKey; env: string; kind: "switch"; default: boolean }
  | { key: FeatureKey; env: string; kind: "count"; min: number; max: number; default: number }
  | { key: FeatureKey; env: string; kind: "share"; min: number; max: number; default: null };

export type FeatureValue = boolean | number;

export const FEATURE_SPECS: Readonly<Record<FeatureKey, FeatureSpec>> = {
  // ADR-0081 item 12: off until a hosting ADR exists; turning it off revokes the live link.
  share_card: { key: "share_card", env: "SHARE_CARD", kind: "switch", default: false },
  job_pipeline: { key: "job_pipeline", env: "WORKER_JOB_PIPELINE", kind: "switch", default: true },
  // NS-351: the worker's board poll (NS-294), read on every pass like the job pipeline.
  board_poll: { key: "board_poll", env: "WORKER_BOARD_POLL", kind: "switch", default: true },
  // DISCOVERY_SEED=off is still a way out, as each switch's own file value is.
  discovery_seed: { key: "discovery_seed", env: "DISCOVERY_SEED", kind: "switch", default: true },
  // APPLY-007: never more than 25 a day, which is also the default (Paul, 2026-12-10, #794):
  // every application still waits for his OK or a rule he set.
  queue_daily_cap: {
    key: "queue_daily_cap",
    env: "WORKER_QUEUE_DAILY_CAP",
    kind: "count",
    min: 1,
    max: 25,
    default: 25,
  },
  apply_browser: {
    key: "apply_browser",
    env: "WORKER_APPLY_BROWSER",
    kind: "switch",
    default: true,
  },
  answer_drafts: {
    key: "answer_drafts",
    env: "WORKER_ANSWER_DRAFTS",
    kind: "switch",
    default: true,
  },
  // NS-390: WORKER_COVER_LETTERS was its own off-by-default file switch (slice 3); Paul asked for
  // it as a setting in the app, on by default like the other AI steps (NS-398).
  cover_letters: {
    key: "cover_letters",
    env: "WORKER_COVER_LETTERS",
    kind: "switch",
    default: true,
  },
  recruiter_extract: {
    key: "recruiter_extract",
    env: "RECRUITER_EXTRACT",
    kind: "switch",
    default: true,
  },
  recruiter_replies: {
    key: "recruiter_replies",
    env: "RECRUITER_REPLIES",
    kind: "switch",
    default: true,
  },
  follow_up_nudges: {
    key: "follow_up_nudges",
    env: "FOLLOW_UP_NUDGES",
    kind: "switch",
    default: true,
  },
  job_embeddings: { key: "job_embeddings", env: "JOB_EMBEDDINGS", kind: "switch", default: true },
  // No default: the threshold must be measured (NS-129 slice 4); while unset embeddings can't run.
  duplicate_threshold: {
    key: "duplicate_threshold",
    env: "JOB_DUPLICATE_THRESHOLD",
    kind: "share",
    min: 0.5,
    max: 0.99,
    default: null,
  },
};

// The settings whose readers read the stored value on every pass. The page shows only these, so
// no switch on screen ever does nothing; each later slice adds its own (ADR-0035).
export const LIVE_FEATURES: readonly FeatureKey[] = [
  // Since NS-351: the worker's board poll reads it on every pass (board-poll.ts). First, since
  // finding jobs is where everything else starts, and the page lists them in this order.
  "board_poll",
  "job_pipeline",
  "queue_daily_cap",
  // Since NS-319 slice 2: the worker starts and stops its browser pool by it (browser-pool.ts).
  "apply_browser",
  // Since slice 3: each package that stops reads it before drafting (the worker's wiring.ts).
  "answer_drafts",
  // Since NS-390: each stopped package that wants a letter reads it before drafting one.
  "cover_letters",
  // Since slice 4: `funnel inbox` reads all three at the start of each run (inboxSteps).
  "recruiter_extract",
  "recruiter_replies",
  "follow_up_nudges",
  // Since slice 5: each `jobs` command reads both at start (embeddingSettings, packages/sources).
  "job_embeddings",
  "duplicate_threshold",
  // Since NS-382: the worker's daily discovery loop reads it on every pass (discovery-seed.ts).
  "discovery_seed",
];

export const isFeatureKey = (k: unknown): k is FeatureKey =>
  typeof k === "string" && (FEATURE_KEYS as readonly string[]).includes(k);

// A value's stored text: "on" / "off", a whole number, or hundredths as "0.NN". The database's
// CHECK allows exactly these shapes.
export function encodeFeatureValue(spec: FeatureSpec, value: FeatureValue): string | null {
  if (spec.kind === "switch") return typeof value === "boolean" ? (value ? "on" : "off") : null;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < spec.min || value > spec.max) return null;
  if (spec.kind === "count") return Number.isInteger(value) ? String(value) : null;
  // Hundredths only: 0.75 is fine, 0.755 is refused rather than rounded.
  const hundredths = Math.round(value * 100);
  if (Math.abs(hundredths - value * 100) > 1e-9) return null;
  return `0.${String(hundredths).padStart(2, "0")}`;
}

// Text (a stored value or an environment value) to its typed value, or null when it isn't one.
export function parseFeatureValue(spec: FeatureSpec, text: string): FeatureValue | null {
  if (spec.kind === "switch") return text === "on" ? true : text === "off" ? false : null;
  if (spec.kind === "count") {
    if (!/^[0-9]{1,2}$/.test(text)) return null;
    const n = Number(text);
    return n >= spec.min && n <= spec.max ? n : null;
  }
  if (!/^0\.[0-9]{2}$/.test(text)) return null;
  const n = Number(text);
  return n >= spec.min && n <= spec.max ? n : null;
}

// Each feature setting's own environment text, nothing else: the starting settings an app passes
// to effectiveFeature. Unset and empty values are left out.
export function featureEnvText(
  env: Record<string, string | undefined>,
): Partial<Record<FeatureKey, string>> {
  const out: Partial<Record<FeatureKey, string>> = {};
  for (const key of FEATURE_KEYS) {
    const value = env[FEATURE_SPECS[key].env];
    if (value === undefined || value === "") continue;
    if (FEATURE_SPECS[key].kind !== "share") {
      out[key] = value;
      continue;
    }
    // A share in the file may have one decimal or spaces, as its own loader accepts
    // (parseDuplicateThreshold: "0.9" is 0.90); stored values stay exactly two decimals.
    const text = value.trim();
    const oneDecimal = /^0\.([0-9])$/.exec(text);
    out[key] = oneDecimal === null ? text : `0.${oneDecimal[1]}0`;
  }
  return out;
}

// Where an effective value came from: Paul set it in the app, or it is the starting setting (the
// environment's value, else the code's default).
export type FeatureSource = "you" | "start";

export type EffectiveFeature = { value: FeatureValue | null; source: FeatureSource };

// The value in effect: the newest stored value, else the environment's, else the default. Unset
// and empty environment values mean the default, as every loader reads them; a bad one counts as
// the default here (the app's own loader already refused it at start), except a switch's, which
// counts as off.
export function effectiveFeature(
  key: FeatureKey,
  stored: string | null | undefined,
  envValue: string | undefined,
): EffectiveFeature {
  const spec = FEATURE_SPECS[key];
  if (stored !== null && stored !== undefined) {
    const v = parseFeatureValue(spec, stored);
    if (v !== null) return { value: v, source: "you" };
  }
  if (envValue !== undefined && envValue !== "") {
    const v = parseFeatureValue(spec, envValue);
    if (v !== null) return { value: v, source: "start" };
    // A switch's bad file value (a typo for "off", say) reads as off, never as its default:
    // every switch starts on since NS-398, and a typo must not turn one on.
    if (spec.kind === "switch") return { value: false, source: "start" };
  }
  return { value: spec.default, source: "start" };
}
