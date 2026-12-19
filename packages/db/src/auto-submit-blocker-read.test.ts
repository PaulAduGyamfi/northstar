import { randomUUID } from "node:crypto";
import { CandidateId, PROFILE_SEND_SWITCH, PROFILE_SITE_DAILY_LIMIT } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySubmission } from "./apply-schema.js";
import { decideApprovals, setApprovalPolicies } from "./approval-write.js";
import { readApplicationBlockers } from "./auto-submit-blocker-read.js";
import type { Db } from "./db.js";
import { setFeatureSetting } from "./feature-setting-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { dependencyBreaker } from "./resilience-schema.js";
import { application } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { recordWorkerHeartbeat } from "./worker-health-write.js";

// Specific non-failure blockers on `awaiting_approval` applications (PGlite, synthetic jobs only).
const NOW = new Date("2026-12-01T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let extraApplicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  extraApplicationId = seeded.applicationId;
  await db.execute(sql`select set_config('northstar.gate_test_now', ${NOW.toISOString()}, false)`);
});

afterEach(async () => {
  await close();
});

async function moveToAwaiting(applicationId: string): Promise<void> {
  await db
    .update(application)
    .set({ status: "awaiting_approval" })
    .where(eq(application.id, applicationId));
}

async function markBrowserReady(ready: boolean): Promise<void> {
  await recordWorkerHeartbeat(db, candidateId, {
    queue: "apply-browser",
    enabled: ready,
    startedAt: NOW,
    readiness: null,
  });
}

describe("readApplicationBlockers — approved_waiting", () => {
  it("reports undo_window_open right after manual approval, then approved_queued once ready", async () => {
    await markBrowserReady(true);
    const fix = await packageFixture(db, candidateId, { fit: 90, now: NOW });
    await moveToAwaiting(fix.applicationId);
    const filed = await fix.file();
    if (!filed.ok) throw new Error(filed.error.kind);
    const approved = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    expect(approved.ok).toBe(true);

    // Default feature settings have apply_browser = true, sending unpaused, browser ready.
    // packageFixture also seeds a recent greenhouse submission at NOW, so pacing_wait applies too.
    const duringUndo = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    const b1 = duringUndo.get(fix.applicationId);
    expect(b1?.stage).toBe("approved_waiting");
    expect(b1?.reasons).toEqual(["undo_window_open", "pacing_wait"]);
    expect(b1?.retryAt).not.toBeNull();

    // Advance past the 2-minute undo window: nothing holds it back -> approved_queued.
    const afterUndo = new Date(NOW.getTime() + 5 * 60 * 1000);
    await db.execute(
      sql`select set_config('northstar.gate_test_now', ${afterUndo.toISOString()}, false)`,
    );
    const queued = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    expect(queued.get(fix.applicationId)).toEqual({
      stage: "approved_waiting",
      reasons: ["approved_queued"],
      queuedApproval: { requestId: filed.value.requestId, effectiveAt: b1?.retryAt },
      retryAt: null,
    });
  });

  it("reports sending_paused, sending_off, browser_not_ready, site_paused, site_cooling_down and site_busy", async () => {
    await markBrowserReady(true);
    const fix = await packageFixture(db, candidateId, { fit: 90, now: NOW });
    await moveToAwaiting(fix.applicationId);
    const filed = await fix.file();
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const decisionId =
      decided.ok && decided.value[0]?.result.ok ? decided.value[0].result.value.decisionId : null;
    if (!decisionId) throw new Error("expected decisionId");

    // Advance past undo window.
    const later = new Date(NOW.getTime() + 5 * 60 * 1000);
    await db.execute(
      sql`select set_config('northstar.gate_test_now', ${later.toISOString()}, false)`,
    );

    // Turn off sending setting, pause auto_apply + adapter:greenhouse, open circuit breaker, add in_progress on greenhouse.
    await setFeatureSetting(db, { candidateId, key: "apply_browser", value: false });
    await setKillSwitch(db, {
      candidateId,
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "Paused for test",
    });
    await setKillSwitch(db, {
      candidateId,
      subsystem: "adapter:greenhouse",
      enabled: false,
      actor: "user",
      reason: "Paused site",
    });
    const retryAt = new Date(later.getTime() + 10 * 60 * 1000);
    await db.insert(dependencyBreaker).values({
      candidateId,
      dependency: "ats:greenhouse",
      status: "open",
      consecutiveFailures: 5,
      opens: 1,
      retryAt,
      updatedAt: later,
    });
    // Another submission active on greenhouse for the same candidate.
    await db
      .update(application)
      .set({ status: "submitting" })
      .where(eq(application.id, extraApplicationId));
    await db.insert(applySubmission).values({
      candidateId,
      applicationId: extraApplicationId,
      decisionId,
      ats: "greenhouse",
      requisitionKey: `greenhouse:other-${randomUUID()}`,
      idempotencyKey: `application:${extraApplicationId}:submit`,
      status: "in_progress",
      startedAt: later,
    });

    const blocked = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    const b = blocked.get(fix.applicationId);
    expect(b?.stage).toBe("approved_waiting");
    expect(b?.reasons).toEqual([
      "sending_paused",
      "sending_off",
      "site_paused",
      "site_cooling_down",
      "site_busy",
    ]);
    expect(b?.retryAt?.toISOString()).toBe(retryAt.toISOString());

    // Turn sending back on with browser not ready -> browser_not_ready.
    await setFeatureSetting(db, { candidateId, key: "apply_browser", value: true });
    await markBrowserReady(false);
    const noBrowser = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    expect(noBrowser.get(fix.applicationId)?.reasons).toContain("browser_not_ready");
  });
});

describe("readApplicationBlockers — needs_approval", () => {
  it("reports profile_send_paused when a profile-only package waits because the profile switch is off", async () => {
    await setKillSwitch(db, {
      candidateId,
      subsystem: PROFILE_SEND_SWITCH,
      enabled: false,
      actor: "user",
      reason: "Paused profile send",
    });
    const fix = await packageFixture(db, candidateId, {
      fit: 92,
      now: NOW,
      profileRule: true,
    });
    await moveToAwaiting(fix.applicationId);
    const filed = await fix.file();
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.decision).toBeNull();

    // The wait starts at filing, even when this page is read much later.
    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    await db.execute(
      sql`select set_config('northstar.gate_test_now', ${later.toISOString()}, false)`,
    );
    const map = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    expect(map.get(fix.applicationId)).toEqual({
      stage: "needs_approval",
      reasons: ["profile_send_paused"],
      retryAt: null,
      pendingSince: NOW,
    });
  });

  it("reports site_not_admitted when a profile-only package waits because its site isn't switched on (NS-552)", async () => {
    const fix = await packageFixture(db, candidateId, {
      fit: 92,
      now: NOW,
      profileRule: true,
    });
    // The fixture switched Greenhouse on; Paul turns it off again before the package is filed.
    await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:profile-send.greenhouse",
      enabled: false,
      actor: "user",
      reason: "Turned off in a test",
    });
    await moveToAwaiting(fix.applicationId);
    const filed = await fix.file();
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.decision).toBeNull();
    const map = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    expect(map.get(fix.applicationId)).toEqual({
      stage: "needs_approval",
      reasons: ["site_not_admitted"],
      retryAt: null,
      pendingSince: NOW,
    });
  });

  it("reports site_daily_limit when a profile-only package waits because its site reached today's limit (NS-564)", async () => {
    const fix = await packageFixture(db, candidateId, { fit: 92, now: NOW, profileRule: true });
    for (let i = 0; i < PROFILE_SITE_DAILY_LIMIT.greenhouse; i++) {
      const filed = await fix.file({ packageId: randomUUID() });
      if (!filed.ok || filed.value.decision === null) throw new Error("not approved");
    }
    await moveToAwaiting(fix.applicationId);
    const filed = await fix.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.decision).toBeNull();
    const map = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    expect(map.get(fix.applicationId)?.reasons).toEqual(["site_daily_limit"]);
  });

  it("reports low_fit when a saved auto-send policy requires a higher fit score", async () => {
    const saved = await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "Strong matches",
          kind: "application_package",
          minFit: 90,
          allowHighConfidenceAnswers: false,
          maxFreeTextWords: 120,
          maxPerDay: 5,
        },
      ],
    });
    expect(saved.ok).toBe(true);
    const fix = await packageFixture(db, candidateId, { fit: 75, now: NOW });
    await moveToAwaiting(fix.applicationId);
    const filed = await fix.file();
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.decision).toBeNull();

    const map = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    expect(map.get(fix.applicationId)).toEqual({
      stage: "needs_approval",
      reasons: ["low_fit"],
      retryAt: null,
      pendingSince: NOW,
    });
  });

  it("reports reworded_resume when Claude reworded the tailored resume", async () => {
    const saved = await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "Strong matches",
          kind: "application_package",
          minFit: 80,
          allowHighConfidenceAnswers: false,
          maxFreeTextWords: 120,
          maxPerDay: 5,
        },
      ],
    });
    expect(saved.ok).toBe(true);
    const fix = await packageFixture(db, candidateId, { fit: 95, now: NOW, reworded: true });
    await moveToAwaiting(fix.applicationId);
    const filed = await fix.file();
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.decision).toBeNull();

    const map = await readApplicationBlockers(db, candidateId, [fix.applicationId]);
    expect(map.get(fix.applicationId)?.reasons).toContain("reworded_resume");
  });
});
