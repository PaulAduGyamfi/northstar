import type { StoredFeatures } from "@northstar/db";
import { effectiveFeature, FEATURE_SPECS, parseFeatureValue } from "@northstar/domain";
import { parseDuplicateThreshold } from "./dupes.js";

// Job embeddings in effect for one `jobs` command (NS-319 slice 5, ADR-0035): Paul's stored
// `job_embeddings` and `duplicate_threshold` from Settings → "What Northstar does for you" win over
// JOB_EMBEDDINGS and JOB_DUPLICATE_THRESHOLD, the starting settings. The OpenAI key stays in the
// settings file. Nothing is ever sent unless the setting in effect is on with a key and a threshold.
//
// When the settings file itself turns embeddings on, a missing key or threshold still stops the
// command by name, as before. When only the app turns them on, a missing one can't stop every
// `jobs` command: the result says which is missing, and the caller prints one line and sends
// nothing.

export type EmbeddingSettings =
  | { kind: "off" }
  | { kind: "on"; apiKey: string; threshold: number }
  | { kind: "blocked"; missing: "OPENAI_API_KEY" | "JOB_DUPLICATE_THRESHOLD" };

export class EmbeddingSettingError extends Error {
  override name = "EmbeddingSettingError";
  constructor(readonly setting: string) {
    super(`${setting} isn't valid`);
  }
}

const PLACEHOLDER = "change-me";

export function embeddingSettings(
  env: Record<string, string | undefined>,
  stored: StoredFeatures,
): EmbeddingSettings {
  // The file's own switch is checked first (read without the key), so a bad value is still named
  // at once.
  // Its rule is loadEmbedConfig's: unset or "off" is off, "on" is on, anything else is refused.
  const flag = (env.JOB_EMBEDDINGS ?? "").trim();
  if (flag !== "" && flag !== "off" && flag !== "on") {
    throw new EmbeddingSettingError("JOB_EMBEDDINGS");
  }
  const fileSwitch = flag === "on";
  // Unset in the file means the catalog's default (on since NS-398), not off.
  const on =
    effectiveFeature("job_embeddings", stored.job_embeddings, flag === "" ? undefined : flag)
      .value === true;
  // Off in effect (Paul turned it off in the app or the file): nothing else is read,
  // so a broken key or threshold in the file never stops a jobs command.
  if (!on) return { kind: "off" };
  // The file turned it on and Paul hasn't changed it in the app: the old strict rules.
  const fileOn = fileSwitch && (stored.job_embeddings ?? null) === null;

  const key = (env.OPENAI_API_KEY ?? "").trim();
  if (key === "" || key === PLACEHOLDER) {
    if (fileOn) throw new EmbeddingSettingError("OPENAI_API_KEY");
    return { kind: "blocked", missing: "OPENAI_API_KEY" };
  }

  // Paul's stored threshold wins; else the file's, checked by its own rule.
  const storedText = stored.duplicate_threshold ?? null;
  const storedThreshold =
    storedText === null ? null : parseFeatureValue(FEATURE_SPECS.duplicate_threshold, storedText);
  if (typeof storedThreshold === "number") {
    return { kind: "on", apiKey: key, threshold: storedThreshold };
  }
  const envText = env.JOB_DUPLICATE_THRESHOLD;
  if (envText !== undefined && envText.trim() !== "") {
    const parsed = parseDuplicateThreshold(envText);
    if (!parsed.ok) throw new EmbeddingSettingError(parsed.setting);
    return { kind: "on", apiKey: key, threshold: parsed.value };
  }
  if (fileOn) throw new EmbeddingSettingError("JOB_DUPLICATE_THRESHOLD");
  return { kind: "blocked", missing: "JOB_DUPLICATE_THRESHOLD" };
}

// The one line `jobs` prints when embeddings are on in the app but can't run.
export function blockedLine(missing: "OPENAI_API_KEY" | "JOB_DUPLICATE_THRESHOLD"): string {
  return missing === "OPENAI_API_KEY"
    ? "Spotting the same job twice is on, but OPENAI_API_KEY isn't set in the settings file; nothing was sent."
    : "Spotting the same job twice is on, but how alike two jobs must be isn't set yet; nothing was sent.";
}
