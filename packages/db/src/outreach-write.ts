import { randomUUID } from "node:crypto";
import {
  type CandidateId,
  type EmailSource,
  type OutreachPackage,
  outreachContentSha256,
  outreachSubject,
  parseOutreachPackage,
  statusOfSource,
} from "@northstar/domain";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { type RequestError, type RequestResult, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { networkContact } from "./network-schema.js";
import { outreachDraft, outreachTarget } from "./outreach-schema.js";
import { inSpan } from "./resilience-event.js";
import { application, candidate, domainEvent, job } from "./schema.js";

// The people Paul picks to write to about an application, and the notes filed for them (NS-538,
// OUT-001, OUT-002, OUT-005, OUT-006, ADR-0085): the only writer of outreach_target and
// outreach_draft. An address is stored only for a target Paul picks (ADR-0085 item 1), always
// with its status (item 2), deleted with Forget (item 3), never in an event, span, log or error
// (item 4), and an opted-out target never gets another note (item 5, checked in the filing
// transaction). A note is filed as kind `outreach` through `requestApproval`, which no rule ever
// approves (AUTO_KINDS, migration 0138's guard): only Paul's own approval moves it.

// OUT-006: at most this many active (not opted-out) targets at one company, across Paul's
// applications there, and at most this many notes filed a UTC day by the Gate's clock.
export const MAX_TARGETS_PER_COMPANY = 2;
export const MAX_OUTREACH_PER_DAY = 10;

export const OUTREACH_ROLES = [
  "hiring_manager",
  "recruiter",
  "team_engineer",
  "connection",
] as const;
export type OutreachRoleDb = (typeof OUTREACH_ROLES)[number];
export type KnownFromDb = "linkedin" | "contacts" | "none";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type TargetInput = {
  candidateId: CandidateId;
  applicationId: string;
  // A person from Paul's imported list (ADR-0082), or null for one he named himself.
  contactId: string | null;
  firstName: string;
  lastName: string;
  role: OutreachRoleDb;
  knownFrom: KnownFromDb;
  email: string;
  // Paul typed it, an email the company sent shows it, or code guessed it (a pattern).
  emailSource: EmailSource;
};

export type TargetRefusal =
  | { kind: "ApplicationNotFound" }
  | { kind: "ContactNotFound" }
  | { kind: "TooManyAtCompany" }
  | { kind: "AlreadyTarget" };

export type OutreachTargetView = {
  id: string;
  applicationId: string;
  contactId: string | null;
  firstName: string;
  lastName: string;
  role: OutreachRoleDb;
  knownFrom: KnownFromDb;
  email: string;
  emailStatus: "verified" | "pattern_guess";
  createdAt: Date;
  optedOut: boolean;
};

// The candidate's row lock: targets and notes for one candidate change one at a time, so two
// filings can't both pass a cap.
async function lockCandidate(tx: Tx, candidateId: CandidateId): Promise<void> {
  await tx
    .select({ id: candidate.id })
    .from(candidate)
    .where(eq(candidate.id, candidateId))
    .for("update");
}

async function recordOutreachEvent(
  tx: Pick<Db, "insert">,
  candidateId: CandidateId,
  type:
    | "outreach.target_added"
    | "outreach.opted_out"
    | "outreach.target_forgotten"
    | "outreach.drafted",
  reason: string,
  // Ids, roles, statuses and counts only (ADR-0085 item 4). `applicationId` puts it on the
  // application's timeline.
  payload: Record<string, string | number>,
): Promise<void> {
  await tx.insert(domainEvent).values({
    id: randomUUID(),
    candidateId,
    aggregate: `candidate:${candidateId}`,
    type,
    actor: type === "outreach.drafted" ? "system" : "user",
    // Fixed words only: the feed shows it as written.
    reason,
    inputsSummary: "",
    payload,
    links: [],
    traceId: null,
    idempotencyKey: `${type}:${randomUUID()}`,
    occurredAt: new Date(),
  });
}

// The company of one of the candidate's own applications, through its job; null when the
// application isn't the candidate's.
async function companyOfApplication(
  tx: Tx,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ companyId: string | null } | null> {
  const [row] = await tx
    .select({ companyId: job.companyId })
    .from(application)
    .innerJoin(job, eq(job.id, application.jobId))
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
  return row ?? null;
}

// Makes a person Paul picked a target on one of his applications, with the address he gave or
// code guessed. Refused at a company that already has MAX_TARGETS_PER_COMPANY active targets.
export async function addOutreachTarget(
  db: Db,
  input: TargetInput,
): Promise<{ ok: true; id: string } | { ok: false; error: TargetRefusal }> {
  return inSpan("outreach.target_add", { "northstar.outreach.role": input.role }, (span) =>
    db.transaction(async (tx) => {
      await lockCandidate(tx, input.candidateId);
      const app = await companyOfApplication(tx, input.candidateId, input.applicationId);
      if (app === null) return { ok: false, error: { kind: "ApplicationNotFound" } } as const;
      if (input.contactId !== null) {
        const [contact] = await tx
          .select({ id: networkContact.id })
          .from(networkContact)
          .where(
            and(
              eq(networkContact.id, input.contactId),
              eq(networkContact.candidateId, input.candidateId),
            ),
          );
        if (!contact) return { ok: false, error: { kind: "ContactNotFound" } } as const;
      }
      if (app.companyId !== null) {
        const [active] = await tx
          .select({ n: count() })
          .from(outreachTarget)
          .innerJoin(application, eq(application.id, outreachTarget.applicationId))
          .innerJoin(job, eq(job.id, application.jobId))
          .where(
            and(
              eq(outreachTarget.candidateId, input.candidateId),
              eq(job.companyId, app.companyId),
              isNull(outreachTarget.optedOutAt),
            ),
          );
        if ((active?.n ?? 0) >= MAX_TARGETS_PER_COMPANY) {
          span.setAttribute("northstar.outreach.outcome", "too_many_at_company");
          return { ok: false, error: { kind: "TooManyAtCompany" } } as const;
        }
      }
      const status = statusOfSource(input.emailSource);
      const [added] = await tx
        .insert(outreachTarget)
        .values({
          candidateId: input.candidateId,
          applicationId: input.applicationId,
          contactId: input.contactId,
          firstName: input.firstName,
          lastName: input.lastName,
          role: input.role,
          knownFrom: input.knownFrom,
          email: input.email,
          emailStatus: status,
          emailSource: input.emailSource,
        })
        .onConflictDoNothing({ target: [outreachTarget.applicationId, outreachTarget.email] })
        .returning({ id: outreachTarget.id });
      if (!added) return { ok: false, error: { kind: "AlreadyTarget" } } as const;
      await recordOutreachEvent(
        tx,
        input.candidateId,
        "outreach.target_added",
        "Someone to ask about a job was added",
        {
          targetId: added.id,
          applicationId: input.applicationId,
          role: input.role,
          emailStatus: status,
        },
      );
      span.setAttribute("northstar.outreach.outcome", "added");
      return { ok: true, id: added.id } as const;
    }),
  );
}

// The targets on one of the candidate's applications, oldest first.
export async function readOutreachTargets(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<OutreachTargetView[]> {
  const rows = await db
    .select()
    .from(outreachTarget)
    .where(
      and(
        eq(outreachTarget.candidateId, candidateId),
        eq(outreachTarget.applicationId, applicationId),
      ),
    )
    .orderBy(asc(outreachTarget.createdAt), asc(outreachTarget.id));
  return rows.map((r) => ({
    id: r.id,
    applicationId: r.applicationId,
    contactId: r.contactId,
    firstName: r.firstName,
    lastName: r.lastName,
    role: r.role as OutreachRoleDb,
    knownFrom: r.knownFrom as KnownFromDb,
    email: r.email,
    emailStatus: r.emailStatus as "verified" | "pattern_guess",
    createdAt: r.createdAt,
    optedOut: r.optedOutAt !== null,
  }));
}

// Marks a target opted out, for good: no note is filed for them again (ADR-0085 item 5). Opting
// out twice changes nothing.
export async function optOutTarget(
  db: Db,
  candidateId: CandidateId,
  targetId: string,
): Promise<"opted_out" | "already" | "not_found"> {
  return db.transaction(async (tx) => {
    await lockCandidate(tx, candidateId);
    const [row] = await tx
      .select({ optedOutAt: outreachTarget.optedOutAt })
      .from(outreachTarget)
      .where(and(eq(outreachTarget.id, targetId), eq(outreachTarget.candidateId, candidateId)));
    if (!row) return "not_found";
    if (row.optedOutAt !== null) return "already";
    await tx
      .update(outreachTarget)
      .set({ optedOutAt: sql`now()` })
      .where(and(eq(outreachTarget.id, targetId), eq(outreachTarget.candidateId, candidateId)));
    await recordOutreachEvent(
      tx,
      candidateId,
      "outreach.opted_out",
      "Someone asked not to be written to",
      {
        targetId,
      },
    );
    return "opted_out";
  });
}

// Forgets a target for real: their address and every note filed for them are deleted (ADR-0085
// item 3). The Gate's own request rows stay; they hold the target's id only.
export async function forgetOutreachTarget(
  db: Db,
  candidateId: CandidateId,
  targetId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockCandidate(tx, candidateId);
    const gone = await tx
      .delete(outreachTarget)
      .where(and(eq(outreachTarget.id, targetId), eq(outreachTarget.candidateId, candidateId)))
      .returning({ id: outreachTarget.id });
    if (gone.length === 0) return false;
    await recordOutreachEvent(
      tx,
      candidateId,
      "outreach.target_forgotten",
      "Forgot someone you were going to ask",
      {
        count: gone.length,
      },
    );
    return true;
  });
}

export type OutreachRefusal =
  | RequestError
  | { kind: "InvalidOutreach"; fields: string[] }
  | { kind: "TargetNotFound" }
  | { kind: "OptedOut" }
  // The note's address must be the target's own stored one.
  | { kind: "WrongAddress" }
  | { kind: "DailyLimit" };

// Files a checked note for Paul's approval: the Gate request and the stored draft behind it in
// one transaction. Never rule-approved; never sent; only a later writer puts it in Gmail Drafts.
export async function fileOutreachDraft(
  db: Db,
  input: { candidateId: CandidateId; note: unknown },
): Promise<
  { ok: true; value: RequestResult & { stored: boolean } } | { ok: false; error: OutreachRefusal }
> {
  const parsed = parseOutreachPackage(input.note);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const note: OutreachPackage = parsed.value;
  const sha = outreachContentSha256(note);
  return inSpan("outreach.file", {}, (span) =>
    db.transaction(async (tx) => {
      const scoped = tx as unknown as Db;
      await lockCandidate(tx, input.candidateId);
      const [target] = await tx
        .select({
          applicationId: outreachTarget.applicationId,
          email: outreachTarget.email,
          optedOutAt: outreachTarget.optedOutAt,
        })
        .from(outreachTarget)
        .where(
          and(
            eq(outreachTarget.id, note.targetId),
            eq(outreachTarget.candidateId, input.candidateId),
          ),
        );
      const refuse = (error: OutreachRefusal, outcome: string) => {
        span.setAttribute("northstar.outreach.outcome", outcome);
        return { ok: false, error } as const;
      };
      if (!target) return refuse({ kind: "TargetNotFound" }, "target_not_found");
      if (target.optedOutAt !== null) return refuse({ kind: "OptedOut" }, "opted_out");
      if (target.email !== note.to) return refuse({ kind: "WrongAddress" }, "wrong_address");
      const [today] = await tx
        .select({ n: count() })
        .from(outreachDraft)
        .where(
          and(
            eq(outreachDraft.candidateId, input.candidateId),
            sql`${outreachDraft.createdAt} >= date_trunc('day', northstar_gate_now() at time zone 'utc') at time zone 'utc'`,
          ),
        );
      if ((today?.n ?? 0) >= MAX_OUTREACH_PER_DAY)
        return refuse({ kind: "DailyLimit" }, "daily_limit");
      const filed = await requestApproval(scoped, {
        candidateId: input.candidateId,
        kind: "outreach",
        subject: outreachSubject(note.targetId),
        contentSha256: sha,
        facts: null,
        actor: "system",
        idempotencyKey: `outreach:${note.targetId}:${sha}`,
      });
      if (!filed.ok) return refuse(filed.error, "refused_by_gate");
      const inserted = await tx
        .insert(outreachDraft)
        .values({
          candidateId: input.candidateId,
          requestId: filed.value.requestId,
          targetId: note.targetId,
          toAddress: note.to,
          subject: note.subject,
          body: note.body,
          cites: note.cites,
          contentSha256: sha,
        })
        .onConflictDoNothing({ target: outreachDraft.requestId })
        .returning({ id: outreachDraft.id });
      const stored = inserted.length > 0;
      if (stored) {
        await recordOutreachEvent(
          tx,
          input.candidateId,
          "outreach.drafted",
          "A note to someone at the company is ready for your OK",
          {
            targetId: note.targetId,
            applicationId: target.applicationId,
            requestId: filed.value.requestId,
          },
        );
      }
      span.setAttribute("northstar.outreach.outcome", stored ? "filed" : "replayed");
      return { ok: true, value: { ...filed.value, stored } } as const;
    }),
  );
}

// The stored note behind one of the candidate's outreach requests, for To approve's preview and
// the Gmail draft writer; null when there is none (forgotten, or not the candidate's).
export async function readOutreachDraft(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  requestId: string,
): Promise<
  | (OutreachPackage & {
      contentSha256: string;
      emailStatus: "verified" | "pattern_guess";
      firstName: string;
      lastName: string;
    })
  | null
> {
  const [row] = await db
    .select({
      targetId: outreachDraft.targetId,
      to: outreachDraft.toAddress,
      subject: outreachDraft.subject,
      body: outreachDraft.body,
      cites: outreachDraft.cites,
      contentSha256: outreachDraft.contentSha256,
      emailStatus: outreachTarget.emailStatus,
      firstName: outreachTarget.firstName,
      lastName: outreachTarget.lastName,
    })
    .from(outreachDraft)
    .innerJoin(outreachTarget, eq(outreachTarget.id, outreachDraft.targetId))
    .where(and(eq(outreachDraft.requestId, requestId), eq(outreachDraft.candidateId, candidateId)));
  if (!row) return null;
  return { ...row, emailStatus: row.emailStatus as "verified" | "pattern_guess" };
}
