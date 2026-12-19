import type { LoopOutcome, WorkerLoop } from "@northstar/domain";

// Each loop's last pass, for Status's "What runs in the background" (NS-351 slice 3). The loops'
// own activities are wrapped where they are bound, so no workflow changes (and none needs
// `patched`): after a pass returns, its result says whether it ran or found itself off; a pass that
// throws is recorded as failed and the error goes on unchanged. Recording never fails a pass: its
// own error is logged by class only.

export type RecordLoopPass = (
  candidateId: string,
  loop: WorkerLoop,
  outcome: LoopOutcome,
) => Promise<void>;

type PassArgs = { candidateId: string; what?: string };
type Reading = {
  loop: (args: PassArgs) => WorkerLoop | null;
  outcome: (result: unknown) => LoopOutcome;
};

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

// The reasons a Google read asked nothing on purpose.
const GOOGLE_OFF: ReadonlySet<unknown> = new Set(["not_set_up", "paused", "not_connected"]);

function googleOutcome(r: unknown): LoopOutcome {
  // A run whose inbox steps stopped partway by a fault (NS-375) is trouble, not a clean run.
  if (field(r, "ran") !== false) return Array.isArray(field(r, "stopped")) ? "failed" : "ran";
  const why = field(r, "why");
  if (why === "busy") return "ran";
  return GOOGLE_OFF.has(why) ? "off" : "failed";
}

// Which activity is which loop's pass, and how its result reads. Any other activity is left as is.
export const LOOP_ACTIVITIES: Record<string, Reading> = {
  // `{ on: false }` while Paul's setting is off; a pass another process held still ran.
  pollBoards: {
    loop: () => "board_poll",
    outcome: (r) => (field(r, "on") === false ? "off" : "ran"),
  },
  // NS-382: off by Paul's setting, or paused by the `source:discovery` switch, reads as off; so
  // does a pass with no job titles to match (waiting for Paul, nothing read). The web index not
  // answering is trouble. Only a pass that read the index (`done`), or another one held (`busy`),
  // ran (robustness pass 2026-12-10, finding 7).
  seedFromIndex: {
    loop: () => "discovery_seed",
    outcome: (r) => {
      if (field(r, "on") === false) return "off";
      const status = field(r, "status");
      if (status === "paused" || status === "no_titles") return "off";
      return status === "index_unavailable" ? "failed" : "ran";
    },
  },
  // #794 item 31: no setting of its own, so every pass ran (a held-back job site is counted).
  checkPostings: { loop: () => "posting_check", outcome: () => "ran" },
  // NS-527: off by its switch or settings, or waiting for Paul's job titles, reads as off; a
  // refused or failed request, or the provider's breaker open (held back), is trouble. A pass
  // another one held, or one capped for the day or month (by design), ran.
  pollProvider: {
    loop: () => "provider_poll",
    outcome: (r) => {
      const status = field(r, "status");
      if (status === "off" || status === "no_key" || status === "paused" || status === "no_titles")
        return "off";
      return status === "refused" || status === "failed" || status === "held_back"
        ? "failed"
        : "ran";
    },
  },
  startPipelines: {
    loop: () => "job_pipeline",
    outcome: (r) => (field(r, "on") === false ? "off" : "ran"),
  },
  relayPackageDecisions: { loop: () => "decision_relay", outcome: () => "ran" },
  // Push switched off or never set up: the pass sent nothing on purpose.
  notifyHandoffs: {
    loop: () => "notify",
    outcome: (r) => {
      const idle = field(r, "idle");
      return idle === "off" || idle === "switched_off" ? "off" : "ran";
    },
  },
  // Not set up, not connected or paused: off on purpose. A pass another one held (`busy`) still
  // ran. A broken or unreadable grant, Google's token endpoint not answering or its breaker open
  // is a problem Paul should see, so it reads as failed.
  readGoogle: {
    loop: (args) =>
      args.what === "inbox"
        ? "google_inbox"
        : args.what === "interviews"
          ? "google_interviews"
          : null,
    outcome: googleOutcome,
  },
  // Not set up (WORKER_PREP_PLAN off, or no time zone named): it planned nothing on purpose.
  // NS-415 slice 3: a grant that isn't set up, connected or switched on is off; a grant Google
  // stopped, one this worker can't open, or a pass that stopped partway is trouble.
  writeGoogle: {
    loop: (args) =>
      args.what === "gmail_drafts" || args.what === "prep_writes" ? args.what : null,
    outcome: (r) => {
      if (field(r, "ran") !== false) return field(r, "stopped") === true ? "failed" : "ran";
      const why = field(r, "why");
      if (why === "busy" || why === "held_back") return "ran";
      return GOOGLE_OFF.has(why) ? "off" : "failed";
    },
  },
  planPrep: {
    loop: () => "prep_plan",
    outcome: (r) => (field(r, "ran") === false && field(r, "why") !== "busy" ? "off" : "ran"),
  },
  sweepStaleClaims: { loop: () => "stale_sweep", outcome: () => "ran" },
};

type Activity = (args: PassArgs) => Promise<unknown>;

class RecordTimedOut extends Error {}

// The same activities, each loop pass recording its outcome. Activities are called with one
// argument object, as every loop's are: a wrapped activity must keep that one-object shape, since
// the wrapper passes on its first argument only.
// A record that takes longer than RECORD_LIMIT_MS is given up (logged as `RecordTimedOut`), so a
// stuck write can never push a finished pass past its own time limit. The given-up write may still
// land after a later pass's: the row then shows the older outcome until the next pass.
export const RECORD_LIMIT_MS = 5_000;

export function recordingLoopPasses<T extends Record<string, unknown>>(
  activities: T,
  record: RecordLoopPass,
  onError: (errorClass: string) => void,
  limitMs: number = RECORD_LIMIT_MS,
): T {
  const out: Record<string, unknown> = { ...activities };
  for (const [name, reading] of Object.entries(LOOP_ACTIVITIES)) {
    const run = activities[name];
    if (typeof run !== "function") continue;
    const save = async (args: PassArgs, outcome: LoopOutcome) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const loop = reading.loop(args);
        if (loop === null) return;
        const timedOut = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new RecordTimedOut()), limitMs);
        });
        await Promise.race([record(args.candidateId, loop, outcome), timedOut]);
      } catch (error) {
        onError(error instanceof Error ? error.constructor.name : typeof error);
      } finally {
        clearTimeout(timer);
      }
    };
    out[name] = async (args: PassArgs) => {
      let result: unknown;
      try {
        result = await (run as Activity)(args);
      } catch (error) {
        await save(args, "failed");
        throw error;
      }
      await save(args, reading.outcome(result));
      return result;
    };
  }
  return out as T;
}
