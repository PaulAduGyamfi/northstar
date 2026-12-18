import { LOOP_SPECS } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { DEFAULT_BOARD_POLL_INTERVAL_MINUTES } from "./board-poll.js";
import { DEFAULT_DISCOVERY_SEED_INTERVAL_MINUTES } from "./discovery-seed.js";
import { GOOGLE_READS_INTERVAL_MINUTES } from "./google-reads.js";
import { GOOGLE_WRITES_INTERVAL_MINUTES } from "./google-writes.js";
import { DEFAULT_NOTIFY_INTERVAL_MINUTES } from "./notify.js";
import { DEFAULT_POSTING_CHECK_INTERVAL_MINUTES } from "./posting-check.js";
import { DEFAULT_PREP_PLAN_INTERVAL_MINUTES } from "./prep-plan.js";
import { DEFAULT_PROVIDER_POLL_INTERVAL_MINUTES } from "./provider-poll.js";
import { DEFAULT_RELAY_INTERVAL_MINUTES } from "./relay.js";
import { DEFAULT_STARTER_INTERVAL_MINUTES } from "./starter.js";
import { DEFAULT_SWEEP_INTERVAL_MINUTES } from "./sweep-plan.js";

// Status says how often each loop runs from packages/domain's catalog (NS-351 slice 3), so the
// catalog must say what each workflow really does.
describe("the loop catalog's minutes", () => {
  it("match each workflow's own interval", () => {
    expect({
      board_poll: LOOP_SPECS.board_poll.everyMinutes,
      discovery_seed: LOOP_SPECS.discovery_seed.everyMinutes,
      posting_check: LOOP_SPECS.posting_check.everyMinutes,
      provider_poll: LOOP_SPECS.provider_poll.everyMinutes,
      job_pipeline: LOOP_SPECS.job_pipeline.everyMinutes,
      decision_relay: LOOP_SPECS.decision_relay.everyMinutes,
      notify: LOOP_SPECS.notify.everyMinutes,
      google_inbox: LOOP_SPECS.google_inbox.everyMinutes,
      google_interviews: LOOP_SPECS.google_interviews.everyMinutes,
      prep_plan: LOOP_SPECS.prep_plan.everyMinutes,
      gmail_drafts: LOOP_SPECS.gmail_drafts.everyMinutes,
      prep_writes: LOOP_SPECS.prep_writes.everyMinutes,
      stale_sweep: LOOP_SPECS.stale_sweep.everyMinutes,
    }).toEqual({
      board_poll: DEFAULT_BOARD_POLL_INTERVAL_MINUTES,
      discovery_seed: DEFAULT_DISCOVERY_SEED_INTERVAL_MINUTES,
      posting_check: DEFAULT_POSTING_CHECK_INTERVAL_MINUTES,
      provider_poll: DEFAULT_PROVIDER_POLL_INTERVAL_MINUTES,
      job_pipeline: DEFAULT_STARTER_INTERVAL_MINUTES,
      decision_relay: DEFAULT_RELAY_INTERVAL_MINUTES,
      notify: DEFAULT_NOTIFY_INTERVAL_MINUTES,
      google_inbox: GOOGLE_READS_INTERVAL_MINUTES.inbox,
      google_interviews: GOOGLE_READS_INTERVAL_MINUTES.interviews,
      prep_plan: DEFAULT_PREP_PLAN_INTERVAL_MINUTES,
      gmail_drafts: GOOGLE_WRITES_INTERVAL_MINUTES,
      prep_writes: GOOGLE_WRITES_INTERVAL_MINUTES,
      stale_sweep: DEFAULT_SWEEP_INTERVAL_MINUTES,
    });
  });
});
