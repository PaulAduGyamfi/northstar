import type { FeatureKey } from "./feature-settings.js";

// The worker's long-running loops (NS-351 slice 3): each one `ensureLoops` starts, in the order
// Status lists them. A loop's minutes are how often a pass runs; a worker test holds them equal to
// each workflow's own default. `setting` names the feature setting a pass reads each time (off: the
// pass does nothing), or null for a loop with no setting of its own.
export const WORKER_LOOPS = [
  "board_poll",
  // NS-382: finding new companies' job lists in Common Crawl's index, once a day.
  "discovery_seed",
  // #794 item 31: re-checking saved jobs' postings, hourly, so a closed one leaves the queue.
  "posting_check",
  // NS-527: new postings from the job-data provider, by Paul's preferences, every 6 hours.
  "provider_poll",
  "job_pipeline",
  "decision_relay",
  "notify",
  "google_inbox",
  "google_interviews",
  "prep_plan",
  // NS-415 slice 3: approved replies into Gmail drafts and approved prep plans onto Northstar's
  // calendar, with the stored write grant, every 5 minutes.
  "gmail_drafts",
  "prep_writes",
  "stale_sweep",
] as const;
export type WorkerLoop = (typeof WORKER_LOOPS)[number];

export type LoopSpec = { everyMinutes: number; setting: FeatureKey | null };

export const LOOP_SPECS: Record<WorkerLoop, LoopSpec> = {
  board_poll: { everyMinutes: 1, setting: "board_poll" },
  discovery_seed: { everyMinutes: 24 * 60, setting: "discovery_seed" },
  posting_check: { everyMinutes: 60, setting: null },
  // NS-527: from the settings file (JOB_DATA and its key), not the app; 6 hours at the default
  // 4 requests a day (`providerPollMinutes`).
  provider_poll: { everyMinutes: 360, setting: null },
  job_pipeline: { everyMinutes: 10, setting: "job_pipeline" },
  decision_relay: { everyMinutes: 1, setting: null },
  notify: { everyMinutes: 1, setting: null },
  google_inbox: { everyMinutes: 15, setting: null },
  google_interviews: { everyMinutes: 60, setting: null },
  // NS-355's hourly prep planning: read from the settings file (WORKER_PREP_PLAN, on by default
  // once a zone is named since NS-427), not the app.
  prep_plan: { everyMinutes: 60, setting: null },
  // Paul turns them on by allowing the write grant in Settings; `google_writes` pauses them.
  gmail_drafts: { everyMinutes: 5, setting: null },
  prep_writes: { everyMinutes: 5, setting: null },
  stale_sweep: { everyMinutes: 5, setting: null },
};

// What one pass did: worked, found its setting or switch off and did nothing, or failed.
export const LOOP_OUTCOMES = ["ran", "off", "failed"] as const;
export type LoopOutcome = (typeof LOOP_OUTCOMES)[number];

export const isWorkerLoop = (value: string): value is WorkerLoop =>
  (WORKER_LOOPS as readonly string[]).includes(value);
