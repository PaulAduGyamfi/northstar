import type { Db } from "@northstar/db";
import { CancelledFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { createBoardPollActivities } from "./board-poll.js";
import { createDiscoverySeedActivities } from "./discovery-seed.js";
import { createEndingActivities } from "./ending.js";
import { createGoogleReadsActivities } from "./google-reads.js";
import { createGoogleWritesActivities } from "./google-writes.js";
import { createNotifyActivities } from "./notify.js";
import { scrubbed } from "./pipeline.js";
import { createPostingCheckActivities } from "./posting-check.js";
import { createPrepPlanActivities } from "./prep-plan.js";
import { createProviderPollActivities } from "./provider-poll.js";
import { createRelayActivities } from "./relay.js";
import { createStarterActivities } from "./starter.js";
import { createSweepActivities } from "./sweep.js";

// The dead-letter activities' failures as Temporal keeps them (NS-541): no database, network or
// Temporal. Each write throws a database error whose message quotes a parameter; only its class
// may reach the workflow's history.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
// Its own class, so a test passes only when the failure came from the stubbed write.
class LeakError extends Error {}
const leak = () => new LeakError("duplicate key (email)=(jane@example.com)");
// Ports whose every function throws that error.
const ports = new Proxy(
  {},
  {
    get: () => async () => {
      throw leak();
    },
  },
) as never;
// A database whose every use throws it.
const db = new Proxy(
  {},
  {
    get: () => {
      throw leak();
    },
  },
) as unknown as Db;
const key = { candidateId: CANDIDATE, key: "pass:1" };

const cases: [string, () => Promise<unknown>][] = [
  ["recordBoardPollFailure", () => createBoardPollActivities(ports).recordBoardPollFailure(key)],
  [
    "recordDiscoverySeedFailure",
    () => createDiscoverySeedActivities(ports).recordDiscoverySeedFailure(key),
  ],
  [
    "recordSubmissionEnding",
    () =>
      createEndingActivities(db).recordSubmissionEnding({
        candidateId: CANDIDATE,
        applicationId: "00000000-0000-4000-8000-0000000000a1",
        runId: "00000000-0000-4000-8000-0000000000e1",
        reasonCode: "refused_duplicate_requisition",
        attempts: 1,
      }),
  ],
  [
    "recordGoogleReadsFailure",
    () => createGoogleReadsActivities(ports).recordGoogleReadsFailure({ ...key, what: "inbox" }),
  ],
  [
    "recordGoogleWritesFailure",
    () =>
      createGoogleWritesActivities(ports).recordGoogleWritesFailure({
        ...key,
        what: "gmail_drafts",
      }),
  ],
  ["recordNotifyFailure", () => createNotifyActivities(ports).recordNotifyFailure(key)],
  [
    "recordPostingCheckFailure",
    () => createPostingCheckActivities(ports).recordPostingCheckFailure(key),
  ],
  [
    "recordPrepPlanFailure",
    () =>
      createPrepPlanActivities(ports).recordPrepPlanFailure({
        candidateId: CANDIDATE,
        key: "prep_plan:run-1",
      }),
  ],
  [
    "recordProviderPollFailure",
    () => createProviderPollActivities(ports).recordProviderPollFailure(key),
  ],
  [
    "recordRelayFailure",
    () =>
      createRelayActivities(
        async () => [],
        () => ports,
        db,
      ).recordRelayFailure(key),
  ],
  ["recordStarterFailure", () => createStarterActivities(ports).recordStarterFailure(key)],
  ["recordSweepFailure", () => createSweepActivities(async () => [], db).recordSweepFailure(key)],
];

describe("the dead-letter activities", () => {
  it.each(cases)(
    "%s fails a database error by its class only, still retryable",
    async (_n, run) => {
      await expect(run()).rejects.toMatchObject({
        message: "LeakError",
        type: "StepError",
        nonRetryable: false,
      });
    },
  );
});

describe("scrubbed", () => {
  it("lets a cancellation through as a cancellation", async () => {
    const cancelled = new CancelledFailure("cancelled");
    await expect(
      scrubbed(async () => {
        throw cancelled;
      })(),
    ).rejects.toBe(cancelled);
  });
});
