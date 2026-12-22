import { randomUUID } from "node:crypto";
import {
  type CandidateId,
  err,
  type FillFileMeta,
  FillFileMetas,
  type NeedsHumanReason,
  ok,
  parseDomainEvent,
  type Result,
  readSiteAnswer,
  type SiteAnswer,
  type SubmissionAts,
  SubmissionTrace,
} from "@northstar/domain";
import { isSpanContextValid, type Span } from "@opentelemetry/api";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { applySubmission, applySubmissionPress, submissionDiagnostic } from "./apply-schema.js";
import { gateNow, inSpan } from "./apply-write.js";
import { approvalDecision } from "./approval-schema.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import {
  applyHandoff,
  applyHandoffDone,
  type HandoffOutcome,
  type HandoffStage,
} from "./handoff-schema.js";
import { readJobForm } from "./job-form-write.js";
import { inSpan as readSpan } from "./resilience-event.js";
import { application, company, domainEvent, job } from "./schema.js";

// Human handoffs (NS-121, APPLY-006, ACC-007): the one write path for apply_handoff and
// apply_handoff_done. A handoff is opened inside recordNeedsHuman's transaction (apply-write.ts);
// Paul resolves it here. Events carry ids, the ATS, the reason and the outcome: never the URL.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// The link a handoff can hold: the same rule as apply_handoff's CHECKs (https, no whitespace,
// at most 2048 characters). The package schema accepts more, so it is checked here first.
const MAX_URL_LENGTH = 2048;
const HANDOFF_URL = /^https:\/\/[^\s]+$/;
// The link as the handoff stores it (`new URL` lower-cases the scheme and host and encodes
// spaces), or null when it still can't be held.
function holdable(url: string): string | null {
  let href: string;
  try {
    href = new URL(url).href;
  } catch {
    return null;
  }
  return href.length <= MAX_URL_LENGTH && HANDOFF_URL.test(href) ? href : null;
}

// The reasons only Paul's hands can get past (ADR-0003): a handoff is opened for these alone.
export const CHALLENGE_REASONS: readonly NeedsHumanReason[] = [
  "captcha",
  "login",
  "mfa",
  "account",
];

// The reasons a handoff opens for: the challenges, required fields the approved package didn't
// fill (NS-361), and since NS-383 every other stop after the browser was reached. A changed form,
// no receipt, a browser failure or a crashed claim also leave the application at needs_human,
// and without a card Paul could never mark it sent. Not `status_conflict`: nothing was tried
// and the application never moved to needs_human, so "I submitted it" would be refused. Each
// is pushed (NS-383 slice 2; PUSH_HANDOFF_REASONS in packages/domain must stay equal to this).
export const HANDOFF_REASONS: readonly NeedsHumanReason[] = [
  ...CHALLENGE_REASONS,
  "unmapped_required",
  "form_changed",
  "no_confirmation",
  "driver_error",
  "outcome_unknown",
];

// The stops where the form may already have gone out (NS-383). Their card asks Paul to check
// the site or his email first, and the pre-fill is refused for them on the server too
// (readHandoffPackage): filling a form that may already be sent invites a second application.
export const MAY_HAVE_GONE_REASONS: readonly NeedsHumanReason[] = [
  "no_confirmation",
  "driver_error",
  "outcome_unknown",
];

// The apply URL of the package a submission's own decision approved (NS-383), for a stop whose
// caller has no package in hand: the stale-claim sweep closes a crashed claim as outcome_unknown
// from the ledger alone. The deterministic table first, then the general filler's (a round is
// stored in one, never both), each the candidate's own. Null when neither holds one.
async function storedApplyUrl(
  tx: Tx,
  candidateId: CandidateId,
  submissionId: string,
): Promise<string | null> {
  const rows = (await tx.execute(sql`
    select coalesce(
      (select p.package ->> 'applyUrl'
         from application_package p
        where p.request_id = d.request_id and p.candidate_id = ${candidateId}),
      (select g.package ->> 'applyUrl'
         from generic_application_package g
        where g.request_id = d.request_id and g.candidate_id = ${candidateId})
    ) as apply_url
      from apply_submission s
      join approval_decision d on d.id = s.decision_id and d.candidate_id = s.candidate_id
     where s.id = ${submissionId} and s.candidate_id = ${candidateId}`)) as unknown as {
    rows: { apply_url: string | null }[];
  };
  return rows.rows[0]?.apply_url ?? null;
}

export type HandoffView = {
  handoffId: string;
  submissionId: string;
  applicationId: string;
  ats: SubmissionAts;
  reason: NeedsHumanReason;
  applyUrl: string;
  // `account`: an account step's handoff, which "I'm done" sends back to be prepared (NS-322).
  stage: HandoffStage;
  createdAt: Date;
  // Whether submit was pressed, or may have been (a press row, NS-389: recorded right before the
  // click, never cleared, and backfilled for every earlier submission). With none, the form can't
  // have gone out (the robustness pass's wording sweep, 2026-12-10).
  pressed: boolean;
  // The job and company the handoff is for, so Finish it yourself cards name which job stopped.
  jobTitle?: string | null;
  company?: string | null;
  // Fixed step/outcome codes from submission_diagnostic (never a screenshot or page text), so the
  // UI can distinguish a timeout from a page read failure and name which step stopped.
  diagnosticSteps?: SubmissionTrace["steps"] | null;
  // What the job site answered (NS-562), for the card of a stop that may have gone out (NS-602
  // slice 2): a listed code, `unreadable` for anything else on the stop's event, absent with none.
  siteAnswer?: SiteAnswer | "unreadable";
};

// Fixed step/outcome codes parsed safely from a diagnostic row, or null when missing/malformed.
function parseDiagnosticSteps(raw: unknown): SubmissionTrace["steps"] | null {
  if (!Array.isArray(raw)) return null;
  const parsed = SubmissionTrace.shape.steps.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

async function appendEvent(
  tx: Tx,
  span: Span,
  candidateId: CandidateId,
  handoffId: string,
  what: "opened" | "resolved" | "prefilled",
  payload: Record<string, unknown>,
  at: Date,
  // A pre-fill can happen once per grant, so its key carries the grant's key too (NS-192).
  keySuffix = "",
  // The feed line for a type with no template in feed.ts: fixed words only (db.md).
  reason = "",
  // NS-522: a pre-fill the one-click match served is the extension's, not Paul's.
  prefillActor: "user" | "agent:extension" = "user",
): Promise<void> {
  const context = span.spanContext();
  const parsed = parseDomainEvent({
    id: randomUUID(),
    candidateId,
    aggregate: `apply_handoff:${handoffId}`,
    type: `handoff.${what}`,
    actor: what === "opened" ? "agent:apply" : what === "prefilled" ? prefillActor : "user",
    reason,
    inputsSummary: "",
    payload,
    links: [],
    traceId: isSpanContextValid(context) ? context.traceId : null,
    idempotencyKey: `apply_handoff:${handoffId}:${what}${keySuffix}`,
    occurredAt: at,
  });
  // Every field is built here, so a bad event is a bug, not an input error.
  if (!parsed.ok) throw new Error(`invalid handoff event: ${parsed.error.fields.join(", ")}`);
  // Only a pre-fill may repeat its key (a retry of the same serve), and then stores nothing; a
  // repeated opened or resolved event is still an error, as before.
  if (what !== "prefilled") {
    await tx.insert(domainEvent).values(parsed.value);
    return;
  }
  await tx
    .insert(domainEvent)
    .values(parsed.value)
    .onConflictDoNothing({ target: [domainEvent.candidateId, domainEvent.idempotencyKey] });
}

// Opens a handoff for a submission just marked needs_human, in the caller's transaction, for a
// reason in HANDOFF_REASONS. With no apply URL given, it uses the stored package's (NS-383); with
// none at all, it opens nothing.
export async function openHandoff(
  tx: Tx,
  span: Span,
  input: {
    candidateId: CandidateId;
    submissionId: string;
    applicationId: string;
    ats: string;
    reason: NeedsHumanReason;
    applyUrl: string | undefined;
    stage: HandoffStage;
    now: Date;
  },
): Promise<void> {
  if (!HANDOFF_REASONS.includes(input.reason)) return;
  const given = input.applyUrl ?? (await storedApplyUrl(tx, input.candidateId, input.submissionId));
  if (given === null) {
    span.setAttribute("northstar.apply.handoff_skipped", "no_apply_url");
    return;
  }
  // A link the table would refuse opens no handoff rather than failing needs_human itself: the
  // submission must still free its ATS lane and show up as needs_human (fail small, RES-*).
  const applyUrl = holdable(given);
  if (applyUrl === null) {
    span.setAttribute("northstar.apply.handoff_skipped", "unholdable_url");
    return;
  }
  const [row] = await tx
    .insert(applyHandoff)
    .values({
      candidateId: input.candidateId,
      submissionId: input.submissionId,
      applyUrl,
      stage: input.stage,
      createdAt: input.now,
    })
    .returning({ id: applyHandoff.id });
  if (!row) throw new Error("apply_handoff insert returned no row");
  span.setAttribute("northstar.apply.handoff", true);
  await appendEvent(
    tx,
    span,
    input.candidateId,
    row.id,
    "opened",
    {
      submissionId: input.submissionId,
      applicationId: input.applicationId,
      ats: input.ats,
      reason: input.reason,
    },
    input.now,
  );
}

// Paul's open handoffs, oldest first, with the page to open, job name, and diagnostic step codes.
export async function listOpenHandoffs(db: Db, candidateId: CandidateId): Promise<HandoffView[]> {
  const rows = await db
    .select({
      handoffId: applyHandoff.id,
      submissionId: applyHandoff.submissionId,
      applicationId: applySubmission.applicationId,
      ats: applySubmission.ats,
      reason: applySubmission.reason,
      applyUrl: applyHandoff.applyUrl,
      stage: applyHandoff.stage,
      createdAt: applyHandoff.createdAt,
      pressed: sql<boolean>`exists (select 1 from ${applySubmissionPress}
        where ${applySubmissionPress.submissionId} = ${applySubmission.id})`,
      jobTitle: job.title,
      company: company.name,
      diagnosticSteps: submissionDiagnostic.steps,
      // The stop event's code (NS-562), by that event's own idempotency key, as readApplicationStops.
      siteAnswer: sql<unknown>`(
        select e.payload -> 'siteAnswer' from ${domainEvent} e
          where e.candidate_id = ${applySubmission.candidateId}
            and e.idempotency_key = 'apply_submission:' || ${applySubmission.id}::text || ':needs_human'
          limit 1
      )`,
    })
    .from(applyHandoff)
    .innerJoin(applySubmission, eq(applySubmission.id, applyHandoff.submissionId))
    .innerJoin(
      application,
      and(
        eq(application.id, applySubmission.applicationId),
        eq(application.candidateId, applySubmission.candidateId),
      ),
    )
    .innerJoin(job, eq(job.id, application.jobId))
    .leftJoin(company, eq(company.id, job.companyId))
    .leftJoin(
      submissionDiagnostic,
      and(
        eq(submissionDiagnostic.submissionId, applySubmission.id),
        eq(submissionDiagnostic.candidateId, applySubmission.candidateId),
      ),
    )
    .leftJoin(applyHandoffDone, eq(applyHandoffDone.handoffId, applyHandoff.id))
    .where(and(eq(applyHandoff.candidateId, candidateId), isNull(applyHandoffDone.id)))
    .orderBy(asc(applyHandoff.createdAt), asc(applyHandoff.id));
  return rows.map((r) => ({
    handoffId: r.handoffId,
    submissionId: r.submissionId,
    applicationId: r.applicationId,
    ats: r.ats as SubmissionAts,
    reason: r.reason as NeedsHumanReason,
    applyUrl: r.applyUrl,
    stage: r.stage as HandoffStage,
    createdAt: r.createdAt,
    pressed: r.pressed,
    jobTitle: r.jobTitle,
    company: r.company,
    diagnosticSteps: parseDiagnosticSteps(r.diagnosticSteps),
    ...siteAnswerOf(r.siteAnswer),
  }));
}

export type ApplicationStopView = {
  relatedThreadId?: string;
  reason: NeedsHumanReason;
  pressed: boolean;
  steps: SubmissionTrace["steps"] | null;
  // What the job site answered (NS-562): a listed code, `unreadable` for anything else on the
  // stop's event, absent when it has none (an older stop, or a site with no answer to read).
  siteAnswer?: SiteAnswer | "unreadable";
};

const STOP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_STOP_APPS = 500;

// The newest needs_human submission stop for each given application (reason, press state, and fixed
// diagnostic step codes), plus a link to inspect. A message to this application's
// tag after the press can help the user check a missing receipt. Even authenticated
// job-site mail is never proof on its own (NS-335). No email content leaves Gmail.
export async function readApplicationStops(
  db: Db,
  candidateId: CandidateId,
  applicationIds: readonly string[],
): Promise<Map<string, ApplicationStopView>> {
  const ids = [...new Set(applicationIds.filter((id) => STOP_UUID.test(id)))].slice(
    0,
    MAX_STOP_APPS,
  );
  const out = new Map<string, ApplicationStopView>();
  if (ids.length === 0) return out;
  return readSpan(
    "db.apply.application_stops",
    { "northstar.apply.apps": ids.length },
    async () => {
      const rows = await db
        .selectDistinctOn([applySubmission.applicationId], {
          applicationId: applySubmission.applicationId,
          reason: applySubmission.reason,
          pressed: sql<boolean>`exists (select 1 from ${applySubmissionPress}
          where ${applySubmissionPress.submissionId} = ${applySubmission.id})`,
          steps: submissionDiagnostic.steps,
          // The stop event's code (NS-562), found by its own idempotency key: only that one key.
          siteAnswer: sql<unknown>`(
            select e.payload -> 'siteAnswer' from ${domainEvent} e
              where e.candidate_id = ${applySubmission.candidateId}
                and e.idempotency_key = 'apply_submission:' || ${applySubmission.id}::text || ':needs_human'
              limit 1
          )`,
          relatedThreadId: sql<string | null>`(
            select l.gmail_thread_id
              from mail_link l
              join apply_submission_press p on p.submission_id = ${applySubmission.id}
                and p.candidate_id = l.candidate_id
              join apply_handoff h on h.submission_id = p.submission_id
                and h.candidate_id = p.candidate_id and h.stage = 'form'
              left join mail_classification c on c.candidate_id = l.candidate_id
                and c.gmail_message_id = l.gmail_message_id
              where l.candidate_id = ${applySubmission.candidateId}
                and l.application_id = ${applySubmission.applicationId}
                and l.step = 'tag' and l.sender_verified and l.verified_by in ('company', 'ats')
                and l.received_at > p.pressed_at
              order by (c.kind = 'confirmation') desc nulls last, l.received_at desc, l.gmail_message_id
              limit 1
          )`,
        })
        .from(applySubmission)
        .leftJoin(
          submissionDiagnostic,
          and(
            eq(submissionDiagnostic.submissionId, applySubmission.id),
            eq(submissionDiagnostic.candidateId, applySubmission.candidateId),
          ),
        )
        .where(
          and(
            eq(applySubmission.candidateId, candidateId),
            inArray(applySubmission.applicationId, ids),
            eq(applySubmission.status, "needs_human"),
          ),
        )
        .orderBy(
          applySubmission.applicationId,
          desc(applySubmission.startedAt),
          desc(applySubmission.id),
        );
      for (const r of rows) {
        if (r.reason === null) continue;
        out.set(r.applicationId, {
          reason: r.reason as NeedsHumanReason,
          pressed: r.pressed === true,
          ...(r.relatedThreadId ? { relatedThreadId: r.relatedThreadId } : {}),
          steps: parseDiagnosticSteps(r.steps),
          ...siteAnswerOf(r.siteAnswer),
        });
      }
      return out;
    },
  );
}

// The stop's code as the view keeps it: nothing when the event has none.
function siteAnswerOf(value: unknown): { siteAnswer?: SiteAnswer | "unreadable" } {
  const read = readSiteAnswer(value);
  return read === null ? {} : { siteAnswer: read };
}

export type Resolved = { applicationId: string; outcome: HandoffOutcome; replayed: boolean };
export type ResolveError = { kind: "NotFound" } | { kind: "NotNeedsHuman" };

// Records what Paul did with a handoff, once. A second call returns the first outcome and
// writes nothing, so a retried click is safe (RES-006).
export async function resolveHandoff(
  db: Db,
  // Only Paul's own "I submitted it" or "I gave up": the outcomes that send an application back to
  // be prepared (`account_ready`, `retry`, `retry_not_sent`) each have their own write path.
  input: { candidateId: CandidateId; handoffId: string; outcome: "submitted" | "gave_up" },
): Promise<Result<Resolved, ResolveError>> {
  return inSpan(
    "db.apply.handoff_resolve",
    { "northstar.handoff.outcome": input.outcome },
    (span) =>
      db.transaction(async (tx) => {
        const [h] = await tx
          .select({ id: applyHandoff.id, applicationId: applySubmission.applicationId })
          .from(applyHandoff)
          .innerJoin(applySubmission, eq(applySubmission.id, applyHandoff.submissionId))
          .where(
            and(
              eq(applyHandoff.id, input.handoffId),
              eq(applyHandoff.candidateId, input.candidateId),
            ),
          )
          .for("update", { of: applyHandoff });
        if (!h) return err({ kind: "NotFound" as const });
        const [done] = await tx
          .select({ outcome: applyHandoffDone.outcome })
          .from(applyHandoffDone)
          .where(eq(applyHandoffDone.handoffId, h.id));
        if (done) {
          const outcome = done.outcome as HandoffOutcome;
          return ok({ applicationId: h.applicationId, outcome, replayed: true });
        }
        // "Submitted" is stored only while the application still waits in needs_human (its row
        // locked), so the move that follows can't be refused for a status that changed and
        // leave a closed handoff with nothing on screen to retry it.
        if (input.outcome === "submitted") {
          const [app] = await tx
            .select({ status: application.status })
            .from(application)
            .where(eq(application.id, h.applicationId))
            .for("update");
          if (app?.status !== "needs_human") return err({ kind: "NotNeedsHuman" as const });
        }
        const now = await gateNow(tx);
        await tx.insert(applyHandoffDone).values({
          candidateId: input.candidateId,
          handoffId: h.id,
          outcome: input.outcome,
          doneAt: now,
        });
        await appendEvent(
          tx,
          span,
          input.candidateId,
          h.id,
          "resolved",
          { applicationId: h.applicationId, outcome: input.outcome },
          now,
        );
        return ok({ applicationId: h.applicationId, outcome: input.outcome, replayed: false });
      }),
  );
}

// handoff.prefilled's feed line: its `reason`, built only from fixed words (no template in feed.ts).
// It never names the job site's software (NS-328 slice 4j), so every site reads the same; the ATS
// stays in the event's payload.
export function prefillReason(_ats: SubmissionAts): string {
  return "Pre-filled the form on the company's job site for you to finish";
}

// A grant's key: 16 lowercase hex characters (the first of its SHA-256, from apps/api).
const GRANT_KEY = /^[0-9a-f]{16}$/;

// The extension was handed one open handoff's approved package to pre-fill (NS-192 slice 3,
// ADR-0029): `handoff.prefilled` with ids, the ATS and the package's field count, never a value.
// Paul's click issued the grant, so the actor is `user`. Keyed per grant, so a retry of the same
// serve stores one event. The handoff must be the candidate's own.
export async function recordHandoffPrefill(
  db: Db,
  input: {
    candidateId: CandidateId;
    handoffId: string;
    applicationId: string;
    // A general filler handoff's fill (NS-411, ADR-0051) records `generic`.
    ats: SubmissionAts;
    fieldCount: number;
    grantKey: string;
    // NS-522 (ADR-0080): served by the one-click match on an armed application, not a pasted code.
    // Nothing proves Paul made that request, so its actor is the extension's, never `user`, and
    // `grantKey` is the arm's key.
    via?: "match";
    // NS-523 (ADR-0083): the files served with an armed fill, by role, hash and size only.
    files?: FillFileMeta[];
  },
): Promise<Result<{ recorded: true }, { kind: "NotFound" } | { kind: "InvalidInput" }>> {
  return inSpan("db.apply.handoff_prefilled", { "northstar.handoff.ats": input.ats }, (span) =>
    db.transaction(async (tx) => {
      if (!GRANT_KEY.test(input.grantKey) || !Number.isInteger(input.fieldCount)) {
        return err({ kind: "InvalidInput" as const });
      }
      if (input.fieldCount < 0 || input.fieldCount > 200) {
        return err({ kind: "InvalidInput" as const });
      }
      // Role, hash and size only, at most one file of each role (ADR-0083).
      if (input.files !== undefined && !FillFileMetas.safeParse(input.files).success) {
        return err({ kind: "InvalidInput" as const });
      }
      // The candidate's own handoff, for this very application (through its submission), so the
      // event's payload can't name another application.
      const [h] = await tx
        .select({ id: applyHandoff.id })
        .from(applyHandoff)
        .innerJoin(applySubmission, eq(applySubmission.id, applyHandoff.submissionId))
        .where(
          and(
            eq(applyHandoff.id, input.handoffId),
            eq(applyHandoff.candidateId, input.candidateId),
            eq(applySubmission.applicationId, input.applicationId),
          ),
        );
      if (!h) return err({ kind: "NotFound" as const });
      await appendEvent(
        tx,
        span,
        input.candidateId,
        h.id,
        "prefilled",
        {
          applicationId: input.applicationId,
          ats: input.ats,
          fieldCount: input.fieldCount,
          ...(input.via === "match" ? { method: "match" } : {}),
          ...(input.files === undefined || input.files.length === 0 ? {} : { files: input.files }),
        },
        await gateNow(tx),
        `:${input.grantKey}`,
        input.via === "match"
          ? "The extension pre-filled the form on the company's job site for you to finish"
          : prefillReason(input.ats),
        input.via === "match" ? "agent:extension" : "user",
      );
      return ok({ recorded: true as const });
    }),
  );
}

// What an open `unmapped_required` handoff still needs (NS-361): each missing field's label from
// the job's newest stored form, and how many it couldn't name (no stored form, or a field the
// form added since). Read-only and the candidate's own; field names never leave this function.
export type MissingFields = { labels: string[]; unnamed: number };

export async function readHandoffMissingFields(
  db: Db,
  candidateId: CandidateId,
): Promise<Map<string, MissingFields>> {
  return readSpan("db.apply.handoff_missing", {}, async (span) => {
    const rows = await db
      .select({
        handoffId: applyHandoff.id,
        jobId: application.jobId,
        decisionId: applySubmission.decisionId,
        payload: domainEvent.payload,
      })
      .from(applyHandoff)
      .innerJoin(applySubmission, eq(applySubmission.id, applyHandoff.submissionId))
      .innerJoin(application, eq(application.id, applySubmission.applicationId))
      .innerJoin(
        domainEvent,
        and(
          eq(domainEvent.candidateId, applyHandoff.candidateId),
          eq(domainEvent.aggregate, sql`'apply_submission:' || ${applySubmission.id}::text`),
          eq(domainEvent.type, "apply_submission.needs_human"),
        ),
      )
      .leftJoin(applyHandoffDone, eq(applyHandoffDone.handoffId, applyHandoff.id))
      .where(
        and(
          eq(applyHandoff.candidateId, candidateId),
          eq(applySubmission.candidateId, candidateId),
          eq(applySubmission.reason, "unmapped_required"),
          isNull(applyHandoffDone.id),
        ),
      );
    const out = new Map<string, MissingFields>();
    for (const row of rows) {
      const names = new Set(fieldNames(row.payload));
      const form = await readJobForm(db, candidateId, row.jobId);
      // In the order the form asks them, not the gateway's sorted names.
      const labels: string[] = [];
      const named = new Set<string>();
      for (const q of form?.questions ?? []) {
        if (!names.has(q.fieldName) || q.label.trim() === "") continue;
        named.add(q.fieldName);
        if (!labels.includes(q.label)) labels.push(q.label);
      }
      // Fall back to the generic package's stored first page when job_form did not name a field.
      if (named.size < names.size) {
        const [pkgRow] = await db
          .select({ pkg: genericApplicationPackage.package })
          .from(approvalDecision)
          .innerJoin(
            genericApplicationPackage,
            and(
              eq(genericApplicationPackage.requestId, approvalDecision.requestId),
              eq(genericApplicationPackage.candidateId, approvalDecision.candidateId),
            ),
          )
          .where(
            and(
              eq(approvalDecision.id, row.decisionId),
              eq(approvalDecision.candidateId, candidateId),
            ),
          )
          .limit(1);
        for (const f of pkgRow?.pkg.firstPage.page.fields ?? []) {
          if (!names.has(f.locator) || named.has(f.locator)) continue;
          const label = f.label?.trim() ?? "";
          if (label === "") continue;
          named.add(f.locator);
          if (!labels.includes(label)) labels.push(label);
        }
      }
      const unnamed = names.size - named.size;
      out.set(row.handoffId, { labels, unnamed });
    }
    span.setAttribute("northstar.handoff.missing_reads", out.size);
    return out;
  });
}

// The stored names, or none when the event predates NS-361 or holds anything else.
function fieldNames(payload: unknown): string[] {
  if (typeof payload !== "object" || payload === null) return [];
  const fields = (payload as { missingFields?: unknown }).missingFields;
  return Array.isArray(fields) ? fields.filter((f): f is string => typeof f === "string") : [];
}
