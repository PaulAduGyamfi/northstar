import { createHash, randomUUID } from "node:crypto";
import {
  type CandidateId,
  err,
  keptScreenshot,
  type NeedsHumanReason,
  ok,
  type ProofKind,
  parseDomainEvent,
  type Result,
  readSiteAnswer,
  type SiteAnswer,
  type SubmissionAts,
  SubmissionTrace,
} from "@northstar/domain";
import { isSpanContextValid, type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { and, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { type ApplyLimits, checkApplyLimits, DEFAULT_APPLY_LIMITS } from "./apply-config.js";
import {
  applyAccountPress,
  applySubmission,
  applySubmissionPress,
  type SubmissionStatus,
  submissionDiagnostic,
  submissionProof,
} from "./apply-schema.js";
import { approvalDecision } from "./approval-schema.js";
import type { Db } from "./db.js";
import { applyHandoff, type HandoffStage } from "./handoff-schema.js";
import { openHandoff } from "./handoff-write.js";
import { checkProfileSiteBreaker } from "./profile-site-breaker.js";
import { application, candidate, domainEvent } from "./schema.js";

// The Apply Gateway's ledger (NS-120): claims, outcomes and proof of submission. The only writer
// of apply_submission and submission_proof. Every time comes from the database clock
// (northstar_gate_now()), so pacing can't be skewed by a caller's clock. Events and spans carry
// ids, the ATS and reason codes only: never field values, URLs or page HTML.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export { DEFAULT_DAILY_CAP, DEFAULT_MIN_GAP_MS } from "./apply-config.js";
// A claim still in progress this long after it started belongs to a run that died: no browser
// session lives this long (the gateway's driver timeouts add up to far less). Before that, the
// claim belongs to a run that may still be in the browser and must be left alone.
export const CLAIM_STALE_AFTER_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SubmissionView = {
  submissionId: string;
  applicationId: string;
  decisionId: string;
  ats: SubmissionAts;
  status: SubmissionStatus;
  reason: NeedsHumanReason | null;
  startedAt: Date;
  finishedAt: Date | null;
};

export type ProofView = {
  proofId: string;
  submissionId: string;
  confirmationHtml: string;
  htmlSha256: string;
  screenshotPng: Uint8Array;
  screenshotSha256: string;
  fieldValues: Record<string, string | string[]>;
  resumeSha256: string;
  capturedAt: Date;
};

export type ClaimInput = {
  candidateId: CandidateId;
  applicationId: string;
  decisionId: string;
  ats: SubmissionAts;
  // The posting id read from the apply URL; for `generic`, the URL's host and path
  // (genericRequisitionTarget, packages/domain), to which the claim adds the application's job.
  postingId: string;
};

export type Claimed = { claimed: true; submission: SubmissionView };
// The idempotency key was used before: this is that submission, and nothing new was claimed.
// `stale`: still in_progress and older than CLAIM_STALE_AFTER_MS by the database clock.
export type Existing = {
  claimed: false;
  submission: SubmissionView;
  proof: ProofView | null;
  stale: boolean;
};

export type DuplicateRequisition = { kind: "DuplicateRequisition" };
export type AtsBusy = { kind: "AtsBusy" };
export type Paced = { kind: "Paced"; retryAt: Date };
export type DailyCapReached = { kind: "DailyCapReached"; retryAt: Date };
export type ClaimError = DuplicateRequisition | AtsBusy | Paced | DailyCapReached;
export type NotInProgress = { kind: "NotInProgress" };

export const submitIdempotencyKey = (applicationId: string): string =>
  `application:${applicationId}:submit`;
export const requisitionKey = (ats: SubmissionAts, postingId: string): string =>
  `${ats}:${postingId}`;

// A generic submission has no ATS posting id (NS-316 slice 6, ADR-0034 item 7): its requisition is
// the application's job plus the apply URL's host and path, read here from the candidate's own
// application, so two jobs sharing one `/apply` page stay apart and one job's form goes once.
async function requisitionOf(tx: Tx, input: ClaimInput): Promise<string> {
  if (input.ats !== "generic") return requisitionKey(input.ats, input.postingId);
  const [app] = await tx
    .select({ jobId: application.jobId })
    .from(application)
    .where(
      and(eq(application.id, input.applicationId), eq(application.candidateId, input.candidateId)),
    );
  // The ledger row's composite foreign key refuses it too; never claim for another's application.
  if (!app) throw new Error("claim: application not found");
  return requisitionKey("generic", `${app.jobId}:${input.postingId}`);
}

// The rows holding a claim key or a requisition (APPLY-009, RES-006), and the key the next row
// takes. A key holds once, so an earlier row refuses or replays, except a run an account step
// stopped before the form opened that Paul then finished ("I'm done", `account_ready`, NS-322
// slice 3d-2c): it sent nothing, so it is `released`, and the next round takes `<key>#<n>` (n the
// rows before it). Any row not released (in progress, submitted, a form stop, outcome_unknown)
// still holds. Two racing claims meet the unique key.
async function keyChain(
  tx: Tx,
  candidateId: CandidateId,
  column: "idempotency_key" | "requisition_key",
  base: string,
): Promise<{ rows: { id: string; released: boolean }[]; next: string }> {
  // A constant column name, never data.
  const col = sql.raw(`s.${column}`);
  const result = (await tx.execute(sql`
    select s.id, exists (
      select 1 from apply_handoff h
      join apply_handoff_done d on d.handoff_id = h.id
      where h.submission_id = s.id
        and ((h.stage = 'account' and d.outcome = 'account_ready')
          or (h.stage = 'form' and d.outcome in ('retry', 'retry_not_sent')))
    ) as released
    from apply_submission s
    where s.candidate_id = ${candidateId}
      and (${col} = ${base} or left(${col}, length(${base}) + 1) = ${`${base}#`})
  `)) as unknown as { rows: { id: string; released: boolean }[] };
  const rows = result.rows;
  return { rows, next: rows.length === 0 ? base : `${base}#${rows.length}` };
}

const sha256 = (bytes: string | Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const tracer = () => trace.getTracer("@northstar/db");

// Runs fn in a span; an expected refusal marks it with its kind, a throw with "DatabaseError".
// Also used by handoff-write.ts, so a refused or failed resolve shows in traces the same way.
export async function inSpan<R extends { ok: true } | { ok: false; error: { kind: string } }>(
  name: string,
  attributes: Record<string, string>,
  fn: (span: Span) => Promise<R>,
): Promise<R> {
  return tracer().startActiveSpan(name, async (span) => {
    span.setAttributes(attributes);
    try {
      const result = await fn(span);
      span.setAttribute("northstar.apply.outcome", result.ok ? "ok" : result.error.kind);
      if (!result.ok) span.setStatus({ code: SpanStatusCode.ERROR, message: result.error.kind });
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: "DatabaseError" });
      throw error;
    } finally {
      span.end();
    }
  });
}

export async function gateNow(tx: Tx): Promise<Date> {
  const result = (await tx.execute(sql`select northstar_gate_now() as now`)) as unknown as {
    rows: { now: Date | string }[];
  };
  const value = result.rows[0]?.now;
  if (value === undefined) throw new Error("northstar_gate_now() returned no row");
  return new Date(value);
}

async function appendEvent(
  tx: Tx,
  span: Span,
  candidateId: CandidateId,
  submissionId: string,
  what: "claimed" | "submitted" | "needs_human",
  payload: Record<string, unknown>,
  at: Date,
): Promise<void> {
  const context = span.spanContext();
  const parsed = parseDomainEvent({
    id: randomUUID(),
    candidateId,
    aggregate: `apply_submission:${submissionId}`,
    type: `apply_submission.${what}`,
    actor: "agent:apply",
    reason: "",
    inputsSummary: "",
    payload,
    links: [],
    traceId: isSpanContextValid(context) ? context.traceId : null,
    idempotencyKey: `apply_submission:${submissionId}:${what}`,
    occurredAt: at,
  });
  // Every field is built here, so a bad event is a bug, not an input error.
  if (!parsed.ok) throw new Error(`invalid apply event: ${parsed.error.fields.join(", ")}`);
  await tx.insert(domainEvent).values(parsed.value);
}

const toView = (r: typeof applySubmission.$inferSelect): SubmissionView => ({
  submissionId: r.id,
  applicationId: r.applicationId,
  decisionId: r.decisionId,
  ats: r.ats as SubmissionAts,
  status: r.status as SubmissionStatus,
  reason: r.reason as NeedsHumanReason | null,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
});

const toProof = (r: typeof submissionProof.$inferSelect): ProofView => ({
  proofId: r.id,
  submissionId: r.submissionId,
  confirmationHtml: r.confirmationHtml,
  htmlSha256: r.htmlSha256,
  screenshotPng: new Uint8Array(r.screenshotPng),
  screenshotSha256: r.screenshotSha256,
  fieldValues: r.fieldValues,
  resumeSha256: r.resumeSha256,
  capturedAt: r.capturedAt,
});

async function proofOf(tx: Tx | Db, submissionId: string): Promise<ProofView | null> {
  const [row] = await tx
    .select()
    .from(submissionProof)
    .where(eq(submissionProof.submissionId, submissionId));
  return row ? toProof(row) : null;
}

// Which submissions use a daily slot and hold the gap (APPLY-007, NS-389, Paul's "only real tries
// count"): one that may still press (in progress), one that pressed or may have (a press row,
// written before the click and never cleared), a submitted one, and a stale claim's
// `outcome_unknown`, since doubt counts. A stop before the press (a challenge at open, a changed
// form) uses neither. `AtsBusy`, requisition dedupe and the idempotency key still see every row.
const countsForPacing = or(
  eq(applySubmission.status, "in_progress"),
  eq(applySubmission.status, "submitted"),
  eq(applySubmission.reason, "outcome_unknown"),
  sql`exists (select 1 from ${applyAccountPress} where ${applyAccountPress.submissionId}=${applySubmission.id})`,
  sql`exists (select 1 from ${applySubmissionPress}
    where ${applySubmissionPress.submissionId} = ${applySubmission.id})`,
);

// Claims the right to submit one application, before the browser does anything. In order: a
// used idempotency key returns that submission (never a second one); the same requisition is
// refused (APPLY-009); then pacing (APPLY-007): one in progress per ATS, a minimum gap per ATS
// and a cap over the last 24 hours. Claims are serialized per candidate by a row lock, so two
// workers can't both pass the cap. The limits come from the config module only (NS-143): an
// ApplyLimits value can't exceed APPLY-007's defaults, whoever passes it.
export async function claimSubmission(
  db: Db,
  input: ClaimInput,
  limits: ApplyLimits = DEFAULT_APPLY_LIMITS,
): Promise<Result<Claimed | Existing, ClaimError>> {
  const { dailyCap, minGapMs } = checkApplyLimits(limits);
  return inSpan("db.apply.claim", { "northstar.apply.ats": input.ats }, (span) =>
    db.transaction(async (tx): Promise<Result<Claimed | Existing, ClaimError>> => {
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      const now = await gateNow(tx);
      // One claim per application and round: an earlier round's claim replays, unless an
      // account step stopped it before the form and Paul finished the account (released).
      const keys = await keyChain(
        tx,
        input.candidateId,
        "idempotency_key",
        submitIdempotencyKey(input.applicationId),
      );
      const held = keys.rows.find((r) => !r.released);
      // One claim per approval decision: a decision whose run an account step stopped is spent
      // (ADR-0039 item 7), so its claim replays, ended, and never claims again.
      const [byDecision] = await tx
        .select()
        .from(applySubmission)
        .where(
          and(
            eq(applySubmission.candidateId, input.candidateId),
            eq(applySubmission.decisionId, input.decisionId),
          ),
        );
      const [existing] = held
        ? await tx.select().from(applySubmission).where(eq(applySubmission.id, held.id))
        : byDecision
          ? [byDecision]
          : [];
      const key = keys.next;
      if (existing) {
        return ok({
          claimed: false,
          submission: toView(existing),
          proof: await proofOf(tx, existing.id),
          stale:
            existing.status === "in_progress" &&
            now.getTime() - existing.startedAt.getTime() >= CLAIM_STALE_AFTER_MS,
        });
      }
      const requisitions = await keyChain(
        tx,
        input.candidateId,
        "requisition_key",
        await requisitionOf(tx, input),
      );
      if (requisitions.rows.some((r) => !r.released)) return err({ kind: "DuplicateRequisition" });
      const requisition = requisitions.next;

      const sameAts = and(
        eq(applySubmission.candidateId, input.candidateId),
        eq(applySubmission.ats, input.ats),
      );
      const [busy] = await tx
        .select({ id: applySubmission.id })
        .from(applySubmission)
        .where(and(sameAts, eq(applySubmission.status, "in_progress")));
      if (busy) return err({ kind: "AtsBusy" });

      const [last] = await tx
        .select({ startedAt: applySubmission.startedAt })
        .from(applySubmission)
        .where(and(sameAts, countsForPacing))
        .orderBy(desc(applySubmission.startedAt))
        .limit(1);
      if (last && now.getTime() - last.startedAt.getTime() < minGapMs) {
        return err({ kind: "Paced", retryAt: new Date(last.startedAt.getTime() + minGapMs) });
      }

      const since = new Date(now.getTime() - DAY_MS);
      const recent = await tx
        .select({ startedAt: applySubmission.startedAt })
        .from(applySubmission)
        .where(
          and(
            eq(applySubmission.candidateId, input.candidateId),
            sql`${applySubmission.startedAt} > ${since.toISOString()}`,
            countsForPacing,
          ),
        )
        .orderBy(applySubmission.startedAt);
      if (recent.length >= dailyCap) {
        // The cap frees up when the oldest of the last 24 hours ages out.
        const oldest = recent[recent.length - dailyCap]?.startedAt ?? now;
        return err({ kind: "DailyCapReached", retryAt: new Date(oldest.getTime() + DAY_MS) });
      }

      const [row] = await tx
        .insert(applySubmission)
        .values({
          candidateId: input.candidateId,
          applicationId: input.applicationId,
          decisionId: input.decisionId,
          ats: input.ats,
          requisitionKey: requisition,
          idempotencyKey: key,
          status: "in_progress",
          startedAt: now,
        })
        .returning();
      if (!row) throw new Error("apply_submission insert returned no row");
      await appendEvent(
        tx,
        span,
        input.candidateId,
        row.id,
        "claimed",
        { applicationId: input.applicationId, decisionId: input.decisionId, ats: input.ats },
        now,
      );
      return ok({ claimed: true, submission: toView(row) });
    }),
  );
}

export type PressError = { kind: "NotFound" | "NotInProgress" };

// Records that a submission is about to press submit (NS-389), right before the driver's click:
// from then on it counts toward the daily cap and the gap, whatever happens next. Only a claim
// still in progress, the candidate's own; a repeat stores nothing. Ids only on the span.
export async function recordSubmitPressed(
  db: Db,
  candidateId: CandidateId,
  submissionId: string,
  phase: "account" | "submit" = "submit",
): Promise<Result<{ replayed: boolean }, PressError>> {
  type Out = Result<{ replayed: boolean }, PressError>;
  return inSpan("db.apply.press", { "northstar.apply.submission_id": submissionId }, () =>
    db.transaction(async (tx): Promise<Out> => {
      // The submission's row lock, so the press and its ending see one status.
      const [row] = await tx
        .select({ status: applySubmission.status })
        .from(applySubmission)
        .where(
          and(eq(applySubmission.id, submissionId), eq(applySubmission.candidateId, candidateId)),
        )
        .for("update");
      if (!row) return err({ kind: "NotFound" as const });
      if (row.status !== "in_progress") return err({ kind: "NotInProgress" as const });
      const now = await gateNow(tx);
      const ledger = phase === "account" ? applyAccountPress : applySubmissionPress;
      const stored = await tx
        .insert(ledger)
        .values({ submissionId, candidateId, pressedAt: now })
        .onConflictDoNothing({ target: ledger.submissionId })
        .returning({ id: ledger.submissionId });
      return ok({ replayed: stored.length === 0 });
    }),
  );
}

export type ProofInput = {
  confirmationHtml: string;
  screenshotPng: Uint8Array;
  fieldValues: Record<string, string | string[]>;
  resumeSha256: string;
};

// Marks an in-progress submission submitted and stores its proof (APPLY-008), in one transaction.
export async function recordSubmitted(
  db: Db,
  candidateId: CandidateId,
  submissionId: string,
  proof: ProofInput,
): Promise<Result<{ submission: SubmissionView; proof: ProofView }, NotInProgress>> {
  return inSpan("db.apply.submitted", {}, (span) =>
    db.transaction(async (tx) => {
      const now = await gateNow(tx);
      const [row] = await tx
        .update(applySubmission)
        .set({ status: "submitted", finishedAt: now })
        .where(
          and(
            eq(applySubmission.id, submissionId),
            eq(applySubmission.candidateId, candidateId),
            eq(applySubmission.status, "in_progress"),
          ),
        )
        .returning();
      if (!row) return err({ kind: "NotInProgress" as const });
      const [stored] = await tx
        .insert(submissionProof)
        .values({
          candidateId,
          submissionId,
          confirmationHtml: proof.confirmationHtml,
          htmlSha256: sha256(proof.confirmationHtml),
          screenshotPng: proof.screenshotPng,
          screenshotSha256: sha256(proof.screenshotPng),
          fieldValues: proof.fieldValues,
          resumeSha256: proof.resumeSha256,
          capturedAt: now,
        })
        .returning();
      if (!stored) throw new Error("submission_proof insert returned no row");
      await appendEvent(
        tx,
        span,
        candidateId,
        submissionId,
        "submitted",
        // `proof`: the signal that proved it (NS-549, ADR-0088). This write keeps the browser's
        // visible confirmation, so it is always `dom`; a receipt email's is on handoff.resolved.
        {
          applicationId: row.applicationId,
          ats: row.ats,
          proofId: stored.id,
          proof: "dom" satisfies ProofKind,
        },
        now,
      );
      return ok({ submission: toView(row), proof: toProof(stored) });
    }),
  );
}

// The most missing field names one stop keeps, and the longest name (NS-361). Names are the
// form's own (employer text): bounded, never a value, and a name with a control character is
// dropped rather than failing the stop.
export const MAX_MISSING_FIELDS = 20;
const MAX_FIELD_NAME = 200;

export function keptMissingFields(fields: readonly string[] | undefined): string[] {
  if (fields === undefined) return [];
  const kept = fields.filter(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
    (f) => f.length > 0 && f.length <= MAX_FIELD_NAME && !/[\u0000-\u001f\u007f]/.test(f),
  );
  return [...new Set(kept)].slice(0, MAX_MISSING_FIELDS);
}

// Marks an in-progress submission as waiting for Paul's hands, with a reason code. For every
// reason in HANDOFF_REASONS (a challenge, required fields the package didn't fill, and since
// NS-383 any other stop after the browser was reached), it also opens a handoff in the same
// transaction (NS-121, handoff-write.ts), so Paul gets a link to finish it himself. With no URL
// given, the handoff uses the approved package's. On `unmapped_required` the event keeps the missing fields'
// names (NS-361), so the handoff can say which.
export async function recordNeedsHuman(
  db: Db,
  candidateId: CandidateId,
  submissionId: string,
  reason: NeedsHumanReason,
  applyUrl?: string,
  missingFields?: readonly string[],
  // Where the run stopped (NS-322 slice 3d-2c): `account` only for an account step's stop, before
  // the application form was opened. It goes on the handoff and the event.
  stage: HandoffStage = "form",
  // False when Northstar skips the application outright (e.g. a CAPTCHA) instead of opening a
  // Finish it yourself handoff card.
  openHandoffCard = true,
  // What the job site answered, as one fixed code (NS-562, ADR-0094): kept on the event for the
  // application's page, and only when it is a listed code. It decides nothing here.
  siteAnswer: SiteAnswer | null = null,
): Promise<Result<SubmissionView, NotInProgress>> {
  // Only a listed code is written: never a URL, status or page text, whatever a caller passes.
  const answer = readSiteAnswer(siteAnswer);
  return inSpan("db.apply.needs_human", { "northstar.apply.reason": reason }, async (span) => {
    const ended = await db.transaction(async (tx) => {
      const now = await gateNow(tx);
      const [row] = await tx
        .update(applySubmission)
        .set({ status: "needs_human", reason, finishedAt: now })
        .where(
          and(
            eq(applySubmission.id, submissionId),
            eq(applySubmission.candidateId, candidateId),
            eq(applySubmission.status, "in_progress"),
          ),
        )
        .returning();
      if (!row) return err({ kind: "NotInProgress" as const });
      await appendEvent(
        tx,
        span,
        candidateId,
        submissionId,
        "needs_human",
        {
          applicationId: row.applicationId,
          ats: row.ats,
          reason,
          ...(reason === "unmapped_required"
            ? { missingFields: keptMissingFields(missingFields) }
            : {}),
          ...(stage === "account" ? { stage } : {}),
          ...(openHandoffCard ? {} : { skipped: true }),
          ...(answer === null || answer === "unreadable" ? {} : { siteAnswer: answer }),
        },
        now,
      );
      if (openHandoffCard) {
        await openHandoff(tx, span, {
          candidateId,
          submissionId,
          applicationId: row.applicationId,
          ats: row.ats,
          reason,
          applyUrl,
          stage,
          now,
        });
      }
      return ok(toView(row));
    });
    // NS-572: after the ending is recorded, never inside it, so a failing check can't block an
    // ending (ADR-0007). A send the built-in rule approved may switch its site off for the rule.
    if (ended.ok) await checkSiteBreaker(db, span, candidateId, submissionId);
    return ended;
  });
}

// Runs the per-site breaker (`profile-site-breaker.ts`) and puts its answer on the span: a code
// only. A throw is noted by the error's class and never rethrown; the next ending checks again.
async function checkSiteBreaker(
  db: Db,
  span: Span,
  candidateId: CandidateId,
  submissionId: string,
): Promise<void> {
  try {
    const answer = await checkProfileSiteBreaker(db, candidateId, submissionId);
    span.setAttribute("northstar.apply.site_breaker", answer);
  } catch (error) {
    span.setAttribute("northstar.apply.site_breaker", "failed");
    span.setAttribute(
      "northstar.apply.site_breaker_error",
      error instanceof Error ? error.name : "Error",
    );
  }
}

export type DiagnosticInput = { trace: SubmissionTrace; screenshotPng: Uint8Array | null };
export type DiagnosticError = {
  kind: "NotFound" | "NotEnded" | "ReasonMismatch" | "InvalidTrace";
};

// Keeps what the browser saw when a submission stopped (NS-358): its steps and the last page's
// screenshot, once per submission, after its needs_human ending is recorded. The screenshot can
// show Paul's typed details: it stays in this table, and the span carries codes and a flag only.
// A repeat stores nothing and answers the first row.
export async function recordDiagnostic(
  db: Db,
  candidateId: CandidateId,
  submissionId: string,
  input: DiagnosticInput,
): Promise<Result<{ diagnosticId: string; replayed: boolean }, DiagnosticError>> {
  type Out = Result<{ diagnosticId: string; replayed: boolean }, DiagnosticError>;
  return inSpan("db.apply.diagnostic", {}, (span): Promise<Out> => {
    const parsed = SubmissionTrace.safeParse(input.trace);
    if (!parsed.success) return Promise.resolve(err({ kind: "InvalidTrace" as const }));
    // Checked again here, so a caller can't store a non-PNG or one over the limit.
    const png = input.screenshotPng === null ? null : keptScreenshot(input.screenshotPng);
    span.setAttribute("northstar.apply.diagnostic_screenshot", png !== null);
    return db.transaction(async (tx): Promise<Out> => {
      // The submission's row lock, so the check and the insert see one ending.
      const [row] = await tx
        .select({ status: applySubmission.status, reason: applySubmission.reason })
        .from(applySubmission)
        .where(
          and(eq(applySubmission.id, submissionId), eq(applySubmission.candidateId, candidateId)),
        )
        .for("update");
      if (!row) return err({ kind: "NotFound" as const });
      if (row.status !== "needs_human") return err({ kind: "NotEnded" as const });
      if (row.reason !== parsed.data.reason) return err({ kind: "ReasonMismatch" as const });
      const now = await gateNow(tx);
      const [stored] = await tx
        .insert(submissionDiagnostic)
        .values({
          candidateId,
          submissionId,
          reason: parsed.data.reason,
          steps: parsed.data.steps,
          screenshotPng: png,
          screenshotSha256: png === null ? null : sha256(png),
          capturedAt: now,
        })
        .onConflictDoNothing({ target: submissionDiagnostic.submissionId })
        .returning({ id: submissionDiagnostic.id });
      if (stored) return ok({ diagnosticId: stored.id, replayed: false });
      const [first] = await tx
        .select({ id: submissionDiagnostic.id })
        .from(submissionDiagnostic)
        .where(eq(submissionDiagnostic.submissionId, submissionId));
      if (!first) throw new Error("submission_diagnostic conflict with no row");
      return ok({ diagnosticId: first.id, replayed: true });
    });
  });
}

export type DiagnosticView = {
  reason: NeedsHumanReason;
  steps: SubmissionTrace["steps"];
  screenshotPng: Uint8Array | null;
  capturedAt: Date;
  // Whether submit was pressed, or may have been: the submission has a press row (NS-389), so
  // the page says "may have gone out" only then (the wording sweep, 2026-12-10).
  pressed: boolean;
};

// What the browser saw when the application's submission stopped (NS-358), or null when there is
// none: read-only, the candidate's own application. One submission per application, so one
// diagnostic at most.
export async function readDiagnostic(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<DiagnosticView | null> {
  const [row] = await db
    .select({
      reason: submissionDiagnostic.reason,
      steps: submissionDiagnostic.steps,
      screenshotPng: submissionDiagnostic.screenshotPng,
      capturedAt: submissionDiagnostic.capturedAt,
      pressed: sql<boolean>`exists (select 1 from ${applySubmissionPress}
        where ${applySubmissionPress.submissionId} = ${applySubmission.id})`,
    })
    .from(submissionDiagnostic)
    .innerJoin(
      applySubmission,
      and(
        eq(applySubmission.id, submissionDiagnostic.submissionId),
        eq(applySubmission.candidateId, submissionDiagnostic.candidateId),
      ),
    )
    .where(
      and(
        eq(submissionDiagnostic.candidateId, candidateId),
        eq(applySubmission.applicationId, applicationId),
      ),
    )
    // The newest round's: since NS-322 slice 3d-2c an application may have several submissions.
    .orderBy(desc(applySubmission.startedAt), desc(submissionDiagnostic.capturedAt))
    .limit(1);
  if (!row) return null;
  // The table's CHECKs hold these to the fixed codes; parsed again so a type is never assumed.
  const trace = SubmissionTrace.parse({ reason: row.reason, steps: row.steps });
  return {
    ...trace,
    screenshotPng: row.screenshotPng,
    capturedAt: row.capturedAt,
    pressed: row.pressed === true,
  };
}

// Every claim of this candidate still in progress at least CLAIM_STALE_AFTER_MS after it started,
// by the database clock, oldest first (NS-143). Such a claim belongs to a run that died: it holds
// its ATS lane (AtsBusy) until something closes it. Reads only; the sweep in packages/gateways
// closes each one through recordNeedsHuman.
export async function listStaleClaims(db: Db, candidateId: CandidateId): Promise<SubmissionView[]> {
  return db.transaction(async (tx) => {
    const now = await gateNow(tx);
    const cutoff = new Date(now.getTime() - CLAIM_STALE_AFTER_MS);
    const rows = await tx
      .select()
      .from(applySubmission)
      .where(
        and(
          eq(applySubmission.candidateId, candidateId),
          eq(applySubmission.status, "in_progress"),
          sql`${applySubmission.startedAt} <= ${cutoff.toISOString()}`,
        ),
      )
      .orderBy(applySubmission.startedAt);
    return rows.map(toView);
  });
}

// Claims closed as outcome_unknown whose application never followed (NS-177): closing a stale
// claim writes the ledger, then moves the application in its own transactions, so a crash in
// between leaves the application at awaiting_approval or submitting. The sweep finishes those
// moves. Oldest first.
export async function listHalfClosedClaims(
  db: Db,
  candidateId: CandidateId,
): Promise<SubmissionView[]> {
  const rows = await db
    .select({ submission: applySubmission })
    .from(applySubmission)
    .innerJoin(
      application,
      and(
        eq(application.id, applySubmission.applicationId),
        eq(application.candidateId, applySubmission.candidateId),
      ),
    )
    .where(
      and(
        eq(applySubmission.candidateId, candidateId),
        eq(applySubmission.status, "needs_human"),
        eq(applySubmission.reason, "outcome_unknown"),
        inArray(application.status, ["awaiting_approval", "submitting"]),
      ),
    )
    .orderBy(applySubmission.startedAt);
  return rows.map((r) => toView(r.submission));
}

// Claims whose ledger ended but whose application is still at submitting (NS-376): the run
// records its ending (submitted with proof, or a needs_human stop after the browser opened),
// then moves the application in its own transaction, so a crash in between leaves it at
// submitting for good. The sweep finishes those moves. A submitted claim carries how it went out
// (INB-007), from its decision: a policy's is "auto", Paul's is "approved". Left out: a close as
// outcome_unknown (listHalfClosedClaims has those) and status_conflict, which never moved the
// application, and one whose application reached submitting by any move but this claim's own
// (the newest status move must carry applyMoveKey's key). Oldest first.
export type HalfFinishedClaim = {
  hasHandoff?: boolean;
  submission: SubmissionView;
  submittedVia: "auto" | "approved";
};

// At most this many a sweep pass, oldest first: the rest wait for the next pass.
export const HALF_FINISHED_PER_PASS = 50;

export async function listHalfFinishedClaims(
  db: Db,
  candidateId: CandidateId,
): Promise<HalfFinishedClaim[]> {
  const rows = await db
    .select({
      submission: applySubmission,
      decidedBy: approvalDecision.decidedBy,
      handoffId: applyHandoff.id,
    })
    .from(applySubmission)
    .leftJoin(
      applyHandoff,
      and(
        eq(applyHandoff.submissionId, applySubmission.id),
        eq(applyHandoff.candidateId, applySubmission.candidateId),
      ),
    )
    .innerJoin(
      application,
      and(
        eq(application.id, applySubmission.applicationId),
        eq(application.candidateId, applySubmission.candidateId),
      ),
    )
    .innerJoin(
      approvalDecision,
      and(
        eq(approvalDecision.id, applySubmission.decisionId),
        eq(approvalDecision.candidateId, applySubmission.candidateId),
      ),
    )
    .where(
      and(
        eq(applySubmission.candidateId, candidateId),
        eq(application.status, "submitting"),
        // Only while this claim's own move put the application at submitting (its newest status
        // move has the gateway's key for it): the state machine lets needs_human go back to
        // submitting, and such a later move must never be undone by an old ending.
        sql`(
          select e.idempotency_key from ${domainEvent} e
          where e.candidate_id = ${applySubmission.candidateId}
            and e.aggregate = 'application:' || ${applySubmission.applicationId}::text
            and e.type like 'application.%'
            and e.payload->>'to' is not null
          order by e.position desc
          limit 1
        ) = 'application:' || ${applySubmission.applicationId}::text || ':apply:'
            || ${applySubmission.id}::text || ':submitting'`,
        or(
          eq(applySubmission.status, "submitted"),
          and(
            eq(applySubmission.status, "needs_human"),
            notInArray(applySubmission.reason, ["outcome_unknown", "status_conflict"]),
          ),
        ),
      ),
    )
    .orderBy(applySubmission.startedAt)
    .limit(HALF_FINISHED_PER_PASS);
  return rows.map((r) => ({
    submission: toView(r.submission),
    hasHandoff: r.handoffId !== null,
    submittedVia: r.decidedBy === "policy" ? ("auto" as const) : ("approved" as const),
  }));
}
