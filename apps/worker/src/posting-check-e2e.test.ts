import { type Db, listPendingApprovals, livenessSchema, readPipelineState } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import type { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPostingCheckActivities } from "./activities/posting-check.js";
import { fakeAts, loop, POSTING_ID, seedCandidate } from "./test/loop-harness.js";
import { postingCheckPorts } from "./wiring.js";

// The posting liveness loop end to end (#794 item 31): a job whose package waits in To approve
// is found by the board poll and filed by the job pipeline. Its posting then closes, so the
// worker's hourly pass closes the job, withdraws the application and closes its Gate request, as
// `jobs check` does. These are the worker's own activities on PGlite; only Greenhouse's API and
// Temporal are fakes, and Greenhouse answers the posting with a 404. Synthetic data only.

const DAY_MS = 24 * 3_600_000;
const POSTING_URL = `https://boards-api.greenhouse.io/v1/boards/globex/jobs/${POSTING_ID}`;

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = await seedCandidate(db);
});

afterEach(() => close());

describe("the posting liveness loop end to end (#794 item 31)", () => {
  it("closes a job whose posting answered closed twice, withdraws its waiting application and takes its request out of To approve", async () => {
    const ats = fakeAts();
    const l = loop(db, candidateId, ats);
    await l.poll();
    await l.startPass();
    const applicationId = l.applicationOf();
    await l.runOnce(applicationId, "run-1");
    const filed = await readPipelineState(db, candidateId, applicationId);
    const waiting = (await listPendingApprovals(db, candidateId, "application_package")).length;
    // An earlier pass two days ago already found the posting closed, so this pass is due and its
    // answer is the second closed one in a row.
    await db.insert(livenessSchema.postingCheck).values({
      candidateId,
      jobId: filed?.jobId ?? "",
      outcome: "closed",
      checkedAt: new Date(Date.now() - 2 * DAY_MS),
    });
    // The worker's binding, with Temporal's heartbeat left out (this runs outside an activity).
    const checks = createPostingCheckActivities({
      ...postingCheckPorts(db, ats.deps),
      beat: () => {},
    });

    const pass = await checks.checkPostings({ candidateId });

    expect([
      filed?.status,
      waiting,
      pass.busy === false && [pass.checked, pass.closed, pass.withdrawn, pass.withdrawFailed],
      ats.requests.filter((url) => url === POSTING_URL).length,
      (await readPipelineState(db, candidateId, applicationId))?.status,
      (await listPendingApprovals(db, candidateId, "application_package")).length,
    ]).toEqual(["awaiting_approval", 1, [1, 1, 1, 0], 1, "withdrawn", 0]);
  });
});
