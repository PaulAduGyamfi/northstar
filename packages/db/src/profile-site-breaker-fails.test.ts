import { randomUUID } from "node:crypto";
import { CandidateId, PROFILE_RULE_NAME } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applySubmission } from "./apply-schema.js";
import { recordNeedsHuman } from "./apply-write.js";
import type { Db } from "./db.js";
import { applyHandoff } from "./handoff-schema.js";
import { createTestDb, seedApplication, setGateClock, withTriggersOff } from "./test/pglite.js";

// A per-site breaker check that throws never fails the ending it follows (NS-572, ADR-0007): the
// check is replaced here by one that throws.
const failingCheck = vi.hoisted(() =>
  vi.fn(async (_db: unknown, _candidateId: string, _submissionId: string): Promise<string> => {
    throw new Error("the breaker's read failed");
  }),
);
vi.mock("./profile-site-breaker.js", () => ({ checkProfileSiteBreaker: failingCheck }));

const NOW = new Date("2026-12-19T12:00:00Z");
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "needs_human");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, NOW);
});

afterEach(() => close());

it("runs the breaker after the ending, and still records it and opens its handoff when the check throws", async () => {
  const submissionId = randomUUID();
  await withTriggersOff(db, async () => {
    const requestId = randomUUID();
    const decisionId = randomUUID();
    await db.execute(sql`
      insert into approval_request (id, candidate_id, kind, subject, content_sha256, facts, actor, idempotency_key, requested_at)
      values (${requestId}, ${candidateId}, 'application_package', ${`application_package:${randomUUID()}`},
        ${"a".repeat(64)}, ${JSON.stringify({ site: "greenhouse" })}::jsonb, 'agent:apply', ${randomUUID()}, ${NOW})
    `);
    await db.execute(sql`
      insert into approval_decision (id, candidate_id, request_id, decision, decided_by, rule_name, decided_at, effective_at)
      values (${decisionId}, ${candidateId}, ${requestId}, 'approved', 'policy', ${PROFILE_RULE_NAME}, ${NOW}, ${NOW})
    `);
    await db.execute(sql`
      insert into apply_submission (id, candidate_id, application_id, decision_id, ats, requisition_key, idempotency_key, status, started_at)
      values (${submissionId}, ${candidateId}, ${applicationId}, ${decisionId}, 'greenhouse',
        ${`greenhouse:${randomUUID()}`}, ${`application:${randomUUID()}:submit`}, 'in_progress', ${NOW})
    `);
  });
  const ended = await recordNeedsHuman(
    db,
    candidateId,
    submissionId,
    "no_confirmation",
    "https://boards.example.com/acme/jobs/1",
  );
  const [row] = await db
    .select({ status: applySubmission.status })
    .from(applySubmission)
    .where(eq(applySubmission.id, submissionId));
  const handoffs = await db
    .select({ id: applyHandoff.id })
    .from(applyHandoff)
    .where(eq(applyHandoff.submissionId, submissionId));
  expect([
    failingCheck.mock.calls.map(([, c, s]) => [c, s]),
    ended.ok,
    row?.status,
    handoffs.length,
  ]).toEqual([[[candidateId, submissionId]], true, "needs_human", 1]);
});
