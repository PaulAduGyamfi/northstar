import { randomUUID } from "node:crypto";
import {
  type AccountStatus,
  ApplicationId,
  type CandidateId,
  err,
  ok,
  parseDomainEvent,
  type Result,
} from "@northstar/domain";
import { isSpanContextValid, trace } from "@opentelemetry/api";
import { eq, sql } from "drizzle-orm";
import { gateNow } from "./apply-write.js";
import type { Db } from "./db.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { application, domainEvent } from "./schema.js";
import { moveAccount, readAccountTenant } from "./tenant-write.js";
import { transitionApplication } from "./transition-application.js";
import { hasTenantSecret } from "./vault-write.js";

// Paul's "I'm done" on an account step's handoff (NS-322 slice 3d-2c, ADR-0039 item 7). The run
// stopped at a job site's account page, before the application form was opened, so nothing was
// sent. Paul finished the account by hand (with the password Northstar sealed first), so:
//   1. the tenant moves to `active` by `user` (from creating, verifying, needs_human or locked);
//   2. the handoff is resolved once as `account_ready`;
//   3. the application moves needs_human → queued by `user` (reason code `account_ready`), keyed
//      per handoff, so the pipeline files a new round, now `sign_in`, for a new approval.
// Each step is safe to repeat: a retry after a crash finds the tenant active, the handoff resolved
// and the move replayed by its key. Only an `account` handoff may do this: a form's handoff may
// already have sent the application (RES-006). Events carry ids and codes only.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The account statuses Paul's own finish moves to `active` (each move exists in nextAccountStatus).
// ADR-0039 item 7 names creating and verifying; a sign-up that stopped before its email check is
// already `needs_human` (the engine moves it there so no run mistakes it for a crashed one), and a
// locked account Paul unlocked himself is ready too: both are his to call finished.
const FINISHABLE: readonly AccountStatus[] = ["creating", "verifying", "needs_human", "locked"];

export type FinishAccountRefusal =
  | { kind: "NotFound" }
  // A form's handoff, or one whose submission's outcome isn't known: the form may have gone out.
  | { kind: "NotAccountStage" }
  // Resolved already, another way ("I submitted it" or "gave up").
  | { kind: "AlreadyResolved" }
  // The application no longer waits on Paul.
  | { kind: "NotNeedsHuman" }
  // The approved package names no tenant, or the tenant isn't registered or was never started.
  | { kind: "NoAccount" }
  // Paul marked the site his own: Northstar never signs in there.
  | { kind: "PaulsOwnAccount" }
  // No sealed password: Northstar would have nothing to sign in with.
  | { kind: "NoPassword" }
  // The tenant's status moved while this ran.
  | { kind: "AccountChanged" };

// The move's key: one requeue per handoff (ADR-0039 item 7).
export const accountRequeueKey = (applicationId: string, handoffId: string): string =>
  `application:${applicationId}:handoff:${handoffId}:requeue`;

type HandoffFacts = {
  applicationId: string;
  applicationStatus: string;
  stage: string;
  submissionReason: string | null;
  outcome: string | null;
  tenantKey: string | null;
};

// The handoff, its submission and the tenant its approved generic package names.
async function readFacts(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
): Promise<HandoffFacts | null> {
  const result = (await db.execute(sql`
    select s.application_id, a.status as application_status, h.stage, s.reason, d.outcome,
      g.package -> 'account' ->> 'tenantKey' as tenant_key
    from apply_handoff h
    join apply_submission s on s.id = h.submission_id
    join application a on a.id = s.application_id
    left join apply_handoff_done d on d.handoff_id = h.id
    left join approval_decision ad on ad.id = s.decision_id
    left join generic_application_package g
      on g.request_id = ad.request_id and g.candidate_id = h.candidate_id
    where h.id = ${handoffId} and h.candidate_id = ${candidateId}
  `)) as unknown as {
    rows: {
      application_id: string;
      application_status: string;
      stage: string;
      reason: string | null;
      outcome: string | null;
      tenant_key: string | null;
    }[];
  };
  const row = result.rows[0];
  if (!row) return null;
  return {
    applicationId: row.application_id,
    applicationStatus: row.application_status,
    stage: row.stage,
    submissionReason: row.reason,
    outcome: row.outcome,
    tenantKey: row.tenant_key,
  };
}

// Step 1: the tenant to `active`, by Paul. Already active is done.
async function activateTenant(
  db: Db,
  candidateId: CandidateId,
  tenantKey: string,
): Promise<FinishAccountRefusal | null> {
  const tenant = await readAccountTenant(db, candidateId, tenantKey);
  if (!tenant) return { kind: "NoAccount" };
  if (tenant.paulOwned) return { kind: "PaulsOwnAccount" };
  if (!(await hasTenantSecret(db, candidateId, tenantKey))) return { kind: "NoPassword" };
  if (tenant.status === "active") return null;
  if (!FINISHABLE.includes(tenant.status)) return { kind: "NoAccount" };
  const moved = await moveAccount(db, {
    candidateId,
    tenantKey,
    from: tenant.status,
    to: "active",
    reason: "paul_finished",
    actor: "user",
  });
  if (moved.ok) return null;
  // A second click moved it first: active is what was asked.
  const now = await readAccountTenant(db, candidateId, tenantKey);
  return now?.status === "active" ? null : { kind: "AccountChanged" };
}

// Step 2: the handoff resolved once as `account_ready`, only while the application still waits on
// Paul (its row locked, as resolveHandoff does), so the move that follows isn't refused for a
// status that changed and leaves a closed handoff with nothing to retry.
async function resolveReady(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
  applicationId: string,
): Promise<FinishAccountRefusal | null> {
  return db.transaction(async (tx) => {
    const [h] = await tx
      .select({ id: applyHandoff.id })
      .from(applyHandoff)
      .where(eq(applyHandoff.id, handoffId))
      .for("update");
    if (!h) return { kind: "NotFound" as const };
    const [done] = await tx
      .select({ outcome: applyHandoffDone.outcome })
      .from(applyHandoffDone)
      .where(eq(applyHandoffDone.handoffId, handoffId));
    if (done) return done.outcome === "account_ready" ? null : { kind: "AlreadyResolved" as const };
    const [app] = await tx
      .select({ status: application.status })
      .from(application)
      .where(eq(application.id, applicationId))
      .for("update");
    if (app?.status !== "needs_human") return { kind: "NotNeedsHuman" as const };
    const now = await gateNow(tx);
    await tx.insert(applyHandoffDone).values({
      candidateId,
      handoffId,
      outcome: "account_ready",
      doneAt: now,
    });
    const context = trace.getActiveSpan()?.spanContext();
    const parsed = parseDomainEvent({
      id: randomUUID(),
      candidateId,
      aggregate: `apply_handoff:${handoffId}`,
      type: "handoff.resolved",
      actor: "user",
      reason: "",
      inputsSummary: "",
      payload: { applicationId, outcome: "account_ready" },
      links: [],
      traceId: context && isSpanContextValid(context) ? context.traceId : null,
      idempotencyKey: `apply_handoff:${handoffId}:resolved`,
      occurredAt: now,
    });
    // Every field is built here, so a bad event is a bug, not an input error.
    if (!parsed.ok) throw new Error(`invalid handoff event: ${parsed.error.fields.join(", ")}`);
    await tx.insert(domainEvent).values(parsed.value);
    return null;
  });
}

export async function finishAccountHandoff(
  db: Db,
  input: { candidateId: CandidateId; handoffId: string },
): Promise<Result<{ applicationId: string; replayed: boolean }, FinishAccountRefusal>> {
  const { candidateId, handoffId } = input;
  if (!UUID.test(handoffId)) return err({ kind: "NotFound" });
  const facts = await readFacts(db, candidateId, handoffId);
  if (!facts) return err({ kind: "NotFound" });
  // Only an account step's stop: never a form's, and never one whose outcome isn't known.
  if (facts.stage !== "account" || facts.submissionReason === "outcome_unknown") {
    return err({ kind: "NotAccountStage" });
  }
  if (facts.outcome !== null && facts.outcome !== "account_ready") {
    return err({ kind: "AlreadyResolved" });
  }
  if (facts.tenantKey === null) return err({ kind: "NoAccount" });

  // A repeat only replays the move: the tenant was moved and the handoff closed before
  // `account_ready` was recorded, and the next round may have changed the account since.
  if (facts.outcome === null) {
    // Nothing moves for an application that no longer waits on Paul.
    if (facts.applicationStatus !== "needs_human") return err({ kind: "NotNeedsHuman" });
    const tenant = await activateTenant(db, candidateId, facts.tenantKey);
    if (tenant) return err(tenant);
    const resolved = await resolveReady(db, candidateId, handoffId, facts.applicationId);
    if (resolved) return err(resolved);
  }

  const moved = await transitionApplication(db, {
    candidateId,
    applicationId: ApplicationId.parse(facts.applicationId),
    from: "needs_human",
    to: "queued",
    // Only Paul's signed-in path calls this: the move is his.
    actor: "user",
    reason: "",
    inputsSummary: "",
    links: [],
    reasonCode: "account_ready",
    idempotencyKey: accountRequeueKey(facts.applicationId, handoffId),
  });
  if (moved.ok) return ok({ applicationId: facts.applicationId, replayed: moved.value.replayed });
  // The application moved on meanwhile (withdrawn, say): it no longer waits on Paul.
  if (moved.error.kind === "StaleStatus") return err({ kind: "NotNeedsHuman" });
  throw new Error(`moving an application back to queued was refused: ${moved.error.kind}`);
}
