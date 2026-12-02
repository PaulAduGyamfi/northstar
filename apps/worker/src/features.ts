import type { StoredFeatures } from "@northstar/db";
import { effectiveFeature } from "@northstar/domain";
import type { WorkerConfig } from "./config.js";

// The job pipeline's setting in effect for one pass (NS-319, ADR-0035): Paul's stored values win,
// else the environment's, else off and a cap of 5. Read on every pass, so a change in the app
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
  // The catalog bounds the cap to 1–25 (APPLY-007); anything else reads as the default 5.
  return { on: true, dailyCap: typeof cap === "number" ? cap : 5 };
}
