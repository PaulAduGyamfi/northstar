import type { StoredFeatures } from "@northstar/db";
import { effectiveFeature, FEATURE_SPECS } from "@northstar/domain";
import type { WorkerConfig } from "./config.js";

// The job pipeline's setting in effect for one pass (NS-319, ADR-0035): Paul's stored values win,
// else the environment's, else the catalog's defaults (on since NS-398, cap 25). Read on every pass, so a change in the app
// needs no restart.

export type JobPipelineSetting = { on: false } | { on: true; dailyCap: number };

export function jobPipelineSetting(
  stored: StoredFeatures,
  envText: WorkerConfig["featureEnv"],
): JobPipelineSetting {
  const on = effectiveFeature("job_pipeline", stored.job_pipeline, envText.job_pipeline).value;
  if (on !== true) return { on: false };
  const cap = effectiveFeature(
    "queue_daily_cap",
    stored.queue_daily_cap,
    envText.queue_daily_cap,
  ).value;
  // The catalog bounds the cap to 1–25 (APPLY-007); anything else reads as its own default.
  const fallback = FEATURE_SPECS.queue_daily_cap.default;
  return { on: true, dailyCap: typeof cap === "number" ? cap : Number(fallback) };
}

// Answer drafting in effect now (NS-319 slice 3): Paul's stored `answer_drafts` wins, else
// WORKER_ANSWER_DRAFTS, else on (NS-398). Read each time a package stops, so no restart is needed.
export function answerDraftsOn(
  stored: StoredFeatures,
  envText: WorkerConfig["featureEnv"],
): boolean {
  return (
    effectiveFeature("answer_drafts", stored.answer_drafts, envText.answer_drafts).value === true
  );
}

// Sending applications (the apply-browser pool) in effect now (NS-319 slice 2): Paul's stored
// `apply_browser` wins, else WORKER_APPLY_BROWSER, else on (NS-398). A file value other than on reads as off.
export function applyBrowserOn(
  stored: StoredFeatures,
  envText: WorkerConfig["featureEnv"],
): boolean {
  return (
    effectiveFeature("apply_browser", stored.apply_browser, envText.apply_browser).value === true
  );
}

// Finding new companies through the public web index in effect now (NS-382): Paul's stored
// `discovery_seed` wins, else DISCOVERY_SEED, else on (his choice on #794). Read every pass.
export function discoverySeedOn(
  stored: StoredFeatures,
  envText: WorkerConfig["featureEnv"],
): boolean {
  return (
    effectiveFeature("discovery_seed", stored.discovery_seed, envText.discovery_seed).value === true
  );
}

// Checking the companies Paul watches in effect now (NS-351): his stored `board_poll` wins, else
// WORKER_BOARD_POLL, else on (NS-398). Read at the start of every board-poll pass, so no restart.
export function boardPollOn(stored: StoredFeatures, envText: WorkerConfig["featureEnv"]): boolean {
  return effectiveFeature("board_poll", stored.board_poll, envText.board_poll).value === true;
}

// Drafting cover letters in effect now (NS-390): Paul's stored `cover_letters` wins, else
// WORKER_COVER_LETTERS, else on (like the other AI steps, NS-398). Read each time a package stops,
// so no restart is needed; nothing is drafted without a Claude key whatever it says.
export function coverLettersOn(
  stored: StoredFeatures,
  envText: WorkerConfig["featureEnv"],
): boolean {
  return (
    effectiveFeature("cover_letters", stored.cover_letters, envText.cover_letters).value === true
  );
}
