import { createHash, randomUUID } from "node:crypto";
import { CandidateId, type SubmissionTrace } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { submissionDiagnostic } from "./apply-schema.js";
import {
  claimSubmission,
  readDiagnostic,
  recordDiagnostic,
  recordNeedsHuman,
  recordSubmitPressed,
  recordSubmitted,
} from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { application, job } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// What the browser saw when a submission stopped (NS-358): stored once, the candidate's own,
// fixed codes only, the screenshot a PNG within the limit.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const NOW = new Date("2026-12-09T12:00:00Z");
// A PNG's signature and a few bytes: enough for keptScreenshot, synthetic.
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  await db.execute(sql`select set_config('northstar.gate_test_now', ${NOW.toISOString()}, false)`);
});

afterEach(async () => {
  await close();
});

// A synthetic application with an approved package and its claimed submission.
async function claimed(): Promise<{ applicationId: string; submissionId: string }> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Engineer",
      url: `https://jobs.example.com/${randomUUID()}`,
    })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j.id, status: "awaiting_approval" })
    .returning();
  if (!a) throw new Error("no application");
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${randomUUID()}`,
    contentSha256: "c".repeat(64),
    facts: null,
    actor: "agent:apply",
    idempotencyKey: randomUUID(),
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  const claim = await claimSubmission(db, {
    candidateId,
    applicationId: a.id,
    decisionId: outcome.value.decisionId,
    ats: "greenhouse",
    postingId: randomUUID(),
  });
  if (!claim.ok || !claim.value.claimed) throw new Error("not claimed");
  return { applicationId: a.id, submissionId: claim.value.submission.submissionId };
}

const trace: SubmissionTrace = {
  reason: "captcha",
  steps: [
    { step: "open", outcome: "done" },
    { step: "fill", outcome: "done" },
    { step: "submit", outcome: "challenge" },
  ],
};

async function stopped(reason: SubmissionTrace["reason"] = "captcha") {
  const ids = await claimed();
  await recordNeedsHuman(db, candidateId, ids.submissionId, reason, "https://boards.example.com/x");
  return ids;
}

describe("recordDiagnostic", () => {
  it.each(["validation_failed", "unconfirmed"] as const)(
    "stores post-click %s evidence without dropping the recorded press",
    async (outcome) => {
      const { applicationId, submissionId } = await claimed();
      await recordSubmitPressed(db, candidateId, submissionId);
      await recordNeedsHuman(db, candidateId, submissionId, "no_confirmation");
      const steps = [{ step: "submit" as const, outcome }];
      expect(
        (
          await recordDiagnostic(db, candidateId, submissionId, {
            trace: { reason: "no_confirmation", steps },
            screenshotPng: null,
          })
        ).ok,
      ).toBe(true);
      expect(await readDiagnostic(db, candidateId, applicationId)).toMatchObject({
        reason: "no_confirmation",
        steps,
        pressed: true,
      });
    },
  );
  it("stores the steps and the screenshot with its hash once the submission has stopped", async () => {
    const { submissionId } = await stopped();
    const stored = await recordDiagnostic(db, candidateId, submissionId, {
      trace,
      screenshotPng: PNG,
    });
    expect(stored.ok && stored.value.replayed).toBe(false);
    const rows = await db.select().from(submissionDiagnostic);
    expect(rows.map((r) => [r.reason, r.steps, r.screenshotSha256])).toEqual([
      ["captcha", trace.steps, sha(PNG)],
    ]);
  });

  it("stores the steps alone when there is no screenshot", async () => {
    const { submissionId } = await stopped();
    await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: null });
    const [row] = await db.select().from(submissionDiagnostic);
    expect([row?.screenshotPng, row?.screenshotSha256]).toEqual([null, null]);
  });

  it("drops a screenshot that isn't a PNG and keeps the steps", async () => {
    const { submissionId } = await stopped();
    await recordDiagnostic(db, candidateId, submissionId, {
      trace,
      screenshotPng: new Uint8Array([1, 2, 3]),
    });
    const [row] = await db.select().from(submissionDiagnostic);
    expect(row?.screenshotPng).toBe(null);
  });

  it("stores one row when called twice and answers the first", async () => {
    const { submissionId } = await stopped();
    const first = await recordDiagnostic(db, candidateId, submissionId, {
      trace,
      screenshotPng: PNG,
    });
    const second = await recordDiagnostic(db, candidateId, submissionId, {
      trace,
      screenshotPng: null,
    });
    expect([
      first.ok && first.value.diagnosticId,
      second.ok && second.value.diagnosticId,
      second.ok && second.value.replayed,
    ]).toEqual([first.ok && first.value.diagnosticId, first.ok && first.value.diagnosticId, true]);
    expect((await db.select().from(submissionDiagnostic)).length).toBe(1);
  });

  it("refuses a submission still in progress", async () => {
    const { submissionId } = await claimed();
    expect(
      await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: PNG }),
    ).toEqual({
      ok: false,
      error: { kind: "NotEnded" },
    });
  });

  it("refuses a submission that went through", async () => {
    const { submissionId } = await claimed();
    await recordSubmitted(db, candidateId, submissionId, {
      confirmationHtml: "<p>Thanks</p>",
      screenshotPng: PNG,
      fieldValues: {},
      resumeSha256: "a".repeat(64),
    });
    expect(
      await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: PNG }),
    ).toEqual({
      ok: false,
      error: { kind: "NotEnded" },
    });
  });

  it("refuses a trace whose reason isn't the submission's own", async () => {
    const { submissionId } = await stopped("driver_error");
    expect(
      await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: PNG }),
    ).toEqual({
      ok: false,
      error: { kind: "ReasonMismatch" },
    });
  });

  it("refuses another candidate's submission as not found", async () => {
    const { submissionId } = await stopped();
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect(await recordDiagnostic(db, other, submissionId, { trace, screenshotPng: PNG })).toEqual({
      ok: false,
      error: { kind: "NotFound" },
    });
  });

  it("refuses a trace with a step that isn't a fixed code", async () => {
    const { submissionId } = await stopped();
    const bad = {
      ...trace,
      steps: [{ step: "typed Ada", outcome: "done" }],
    } as unknown as SubmissionTrace;
    expect(
      await recordDiagnostic(db, candidateId, submissionId, { trace: bad, screenshotPng: PNG }),
    ).toEqual({
      ok: false,
      error: { kind: "InvalidTrace" },
    });
  });
});

describe("submission_diagnostic's guards", () => {
  it("refuses changing a stored diagnostic", async () => {
    const { submissionId } = await stopped();
    await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: PNG });
    expect(await sqlState(db.update(submissionDiagnostic).set({ screenshotPng: null }))).toBe(
      RESTRICT_VIOLATION,
    );
  });

  it("refuses deleting a stored diagnostic", async () => {
    const { submissionId } = await stopped();
    await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: PNG });
    expect(await sqlState(db.delete(submissionDiagnostic))).toBe(RESTRICT_VIOLATION);
  });

  it("refuses a step code written directly", async () => {
    const { submissionId } = await stopped();
    const state = await sqlState(
      db.insert(submissionDiagnostic).values({
        candidateId,
        submissionId,
        reason: "captcha",
        steps: [{ step: "open", outcome: "Ada Example" }] as unknown as SubmissionTrace["steps"],
        capturedAt: NOW,
      }),
    );
    expect(state).toBe(CHECK_VIOLATION);
  });

  it("refuses a step with an extra key or a code wrapped in an array, written directly", async () => {
    const { submissionId } = await stopped();
    const states: (string | null)[] = [];
    for (const steps of [
      [{ step: "open", outcome: "done", note: "Ada Example 555-0100" }],
      [{ step: ["open", "free text"], outcome: "done" }],
      [{ step: "open", outcome: ["done", "free text"] }],
    ]) {
      states.push(
        await sqlState(
          db.insert(submissionDiagnostic).values({
            candidateId,
            submissionId,
            reason: "captcha",
            steps: steps as unknown as SubmissionTrace["steps"],
            capturedAt: NOW,
          }),
        ),
      );
    }
    expect(states).toEqual([CHECK_VIOLATION, CHECK_VIOLATION, CHECK_VIOLATION]);
  });

  it("refuses a screenshot whose hash isn't its own", async () => {
    const { submissionId } = await stopped();
    const state = await sqlState(
      db.insert(submissionDiagnostic).values({
        candidateId,
        submissionId,
        reason: "captcha",
        steps: trace.steps,
        screenshotPng: PNG,
        screenshotSha256: "0".repeat(64),
        capturedAt: NOW,
      }),
    );
    expect(state).toBe(CHECK_VIOLATION);
  });
});

describe("readDiagnostic", () => {
  it("reads the application's diagnostic back", async () => {
    const { applicationId, submissionId } = await stopped();
    await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: PNG });
    expect(await readDiagnostic(db, candidateId, applicationId)).toEqual({
      ...trace,
      screenshotPng: PNG,
      capturedAt: NOW,
      pressed: false,
    });
  });

  // The wording sweep (2026-12-10): the page says "may have gone out" only after a press.
  it("says submit was pressed when the submission has a press row", async () => {
    const { applicationId, submissionId } = await claimed();
    const pressed = await recordSubmitPressed(db, candidateId, submissionId);
    if (!pressed.ok) throw new Error("not pressed");
    await recordNeedsHuman(
      db,
      candidateId,
      submissionId,
      "captcha",
      "https://boards.example.com/x",
    );
    await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: null });
    expect((await readDiagnostic(db, candidateId, applicationId))?.pressed).toBe(true);
  });

  it("reads nothing for another candidate's application", async () => {
    const { applicationId, submissionId } = await stopped();
    await recordDiagnostic(db, candidateId, submissionId, { trace, screenshotPng: PNG });
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect(await readDiagnostic(db, other, applicationId)).toBe(null);
  });

  it("reads nothing when the submission stored none", async () => {
    const { applicationId } = await stopped();
    expect(await readDiagnostic(db, candidateId, applicationId)).toBe(null);
  });

  it("refuses a diagnostic for a missing submission in the database", async () => {
    const state = await sqlState(
      db.insert(submissionDiagnostic).values({
        candidateId,
        submissionId: randomUUID(),
        reason: "captcha",
        steps: trace.steps,
        capturedAt: NOW,
      }),
    );
    expect(state).toBe("23503");
  });
});
