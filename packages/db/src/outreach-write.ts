import { randomUUID } from "node:crypto";
import {
  type CandidateId,
  type EmailSource,
  FOLLOW_UP_AFTER_DAYS,
  followUpNote,
  guessAddress,
  isApplicationStatus,
  isTerminal,
  normalizeAddress,
  type OutreachPackage,
  outreachContentSha256,
  outreachFollowUpSubject,
  outreachSubject,
  parseOutreachPackage,
  statusOfSource,
} from "@northstar/domain";
import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import {
  type RequestError,
  type RequestResult,
  requestApproval,
  withdrawApproval,
} from "./approval-write.js";
import { companyDomain } from "./company-domain-schema.js";
import type { Db } from "./db.js";
import { networkContact } from "./network-schema.js";
import { outreachDraft, outreachTarget } from "./outreach-schema.js";
import { replyDraftRecord } from "./reply-ledger-schema.js";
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
  // A field that isn't valid, named by field, never its value.
  | { kind: "InvalidTarget"; fields: string[] }
  // Someone with this address asked not to be written to (ADR-0085 item 5), on any application.
  | { kind: "OptedOut" }
  // A "pattern" address must be the guess code builds from the name and a domain Paul saved for
  // the company (ADR-0085 item 2): code decides, never the caller.
  | { kind: "NotAGuess" }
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

const KNOWN_FROM = ["linkedin", "contacts", "none"] as const;
const SOURCES = ["paul", "company_mail", "pattern"] as const;

// The fields a target can't be stored with, by name only (so a CHECK never fires with the row's
// values in its error): a plain address, names within 200 characters with no control character
// and at least one given, and a known role, relation and source.
function targetProblems(input: TargetInput, email: string | null): string[] {
  const bad: string[] = [];
  const name = (n: string) => n.length <= 200 && !/\p{Cc}/u.test(n);
  if (email === null) bad.push("email");
  if (
    !name(input.firstName) ||
    !name(input.lastName) ||
    (input.firstName.trim() === "" && input.lastName.trim() === "")
  ) {
    bad.push("name");
  }
  if (!(OUTREACH_ROLES as readonly string[]).includes(input.role)) bad.push("role");
  if (!(KNOWN_FROM as readonly string[]).includes(input.knownFrom)) bad.push("knownFrom");
  if (!(SOURCES as readonly string[]).includes(input.emailSource)) bad.push("emailSource");
  return bad;
}

// Withdraws, as Paul, every outreach request for these targets that is still open (waiting, or
// approved and not yet in Gmail), so an opted-out or forgotten person's note can never be written.
async function withdrawOpenNotes(
  tx: Tx,
  candidateId: CandidateId,
  targetIds: string[],
): Promise<void> {
  if (targetIds.length === 0) return;
  const requests = await tx
    .select({ id: approvalRequest.id })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.kind, "outreach"),
        // The first notes and (slice 4c-3) the follow-ups: an opt-out closes every note of theirs.
        inArray(approvalRequest.subject, [
          ...targetIds.map(outreachSubject),
          ...targetIds.map(outreachFollowUpSubject),
        ]),
      ),
    );
  for (const r of requests) {
    // AlreadyClosed and NotFound mean nothing is left open: nothing to do.
    await withdrawApproval(tx as unknown as Db, { candidateId, requestId: r.id, by: "user" });
  }
}

// Forgets the targets made from these people on Paul's imported list (ADR-0085 item 3), inside the
// caller's transaction: forgetNetwork's way to delete them with the people.
export async function forgetTargetsOfContacts(
  tx: Tx,
  candidateId: CandidateId,
  contactIds: string[],
): Promise<number> {
  if (contactIds.length === 0) return 0;
  const targets = await tx
    .select({ id: outreachTarget.id })
    .from(outreachTarget)
    .where(
      and(
        eq(outreachTarget.candidateId, candidateId),
        inArray(outreachTarget.contactId, contactIds),
      ),
    );
  const ids = targets.map((t) => t.id);
  await withdrawOpenNotes(tx, candidateId, ids);
  if (ids.length > 0) {
    await tx
      .delete(outreachTarget)
      .where(and(eq(outreachTarget.candidateId, candidateId), inArray(outreachTarget.id, ids)));
    await recordOutreachEvent(
      tx,
      candidateId,
      "outreach.target_forgotten",
      "Forgot someone you were going to ask",
      {
        count: ids.length,
      },
    );
  }
  return ids.length;
}

// The company's current saved domains: per domain, the newest row is an `add` (company_domain).
async function savedDomains(
  tx: Tx,
  candidateId: CandidateId,
  companyId: string,
): Promise<string[]> {
  const rows = await tx.execute(sql`select d.domain from (select distinct on (domain) domain, action
    from ${companyDomain} where candidate_id = ${candidateId} and company_id = ${companyId}
    order by domain, position desc) d where d.action = 'add'`);
  return (rows as unknown as { rows: { domain: string }[] }).rows.map((r) => r.domain);
}

// Whether any of the candidate's targets with this address opted out: an opt-out is the person's,
// on every application (ADR-0085 item 5).
async function addressOptedOut(
  tx: Pick<Db, "select">,
  candidateId: CandidateId,
  email: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: outreachTarget.id })
    .from(outreachTarget)
    .where(
      and(
        eq(outreachTarget.candidateId, candidateId),
        eq(outreachTarget.email, email),
        isNotNull(outreachTarget.optedOutAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}

// Makes a person Paul picked a target on one of his applications, with the address he gave or
// code guessed. Refused at a company that already has MAX_TARGETS_PER_COMPANY active targets.
export async function addOutreachTarget(
  db: Db,
  input: TargetInput,
): Promise<{ ok: true; id: string } | { ok: false; error: TargetRefusal }> {
  const email = normalizeAddress(input.email);
  const fields = targetProblems(input, email);
  if (fields.length > 0) return { ok: false, error: { kind: "InvalidTarget", fields } };
  return inSpan("outreach.target_add", { "northstar.outreach.role": input.role }, (span) =>
    db.transaction(async (tx) => {
      await lockCandidate(tx, input.candidateId);
      // An opt-out holds for the person's address everywhere, not only on the row it was given on.
      const optedOut = await addressOptedOut(tx, input.candidateId, email ?? "");
      if (optedOut) {
        span.setAttribute("northstar.outreach.outcome", "opted_out");
        return { ok: false, error: { kind: "OptedOut" } } as const;
      }
      const app = await companyOfApplication(tx, input.candidateId, input.applicationId);
      if (app === null) return { ok: false, error: { kind: "ApplicationNotFound" } } as const;
      if (input.emailSource === "pattern") {
        const domains =
          app.companyId === null ? [] : await savedDomains(tx, input.candidateId, app.companyId);
        const guesses = domains.map((d) => guessAddress(input.firstName, input.lastName, d));
        if (!guesses.includes(email)) return { ok: false, error: { kind: "NotAGuess" } } as const;
      }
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
          email: email ?? "",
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
      .select({ optedOutAt: outreachTarget.optedOutAt, email: outreachTarget.email })
      .from(outreachTarget)
      .where(and(eq(outreachTarget.id, targetId), eq(outreachTarget.candidateId, candidateId)));
    if (!row) return "not_found";
    if (row.optedOutAt !== null) return "already";
    // The person's every target, on every application: an opt-out is theirs, not one row's.
    const same = await tx
      .select({ id: outreachTarget.id })
      .from(outreachTarget)
      .where(
        and(
          eq(outreachTarget.candidateId, candidateId),
          eq(outreachTarget.email, row.email),
          isNull(outreachTarget.optedOutAt),
        ),
      );
    const ids = same.map((t) => t.id);
    await tx
      .update(outreachTarget)
      .set({ optedOutAt: sql`now()` })
      .where(and(eq(outreachTarget.candidateId, candidateId), inArray(outreachTarget.id, ids)));
    // A note already waiting for Paul, or approved and not yet in Gmail, is closed too.
    await withdrawOpenNotes(tx, candidateId, ids);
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
    // Its open notes are closed first, so nothing approvable is left with no draft behind it.
    await withdrawOpenNotes(tx, candidateId, [targetId]);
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

// The day's notes (UTC, by the Gate's clock), counted from the Gate's own requests, which Forget
// never deletes, so forgetting someone never gives a day's notes back. The filing counts under the
// candidate's lock; readOutreachDraftInput asks it first, so a press past the limit spends no
// model call.
export async function notesFiledToday(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<number> {
  const [today] = await db
    .select({ n: count() })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.kind, "outreach"),
        sql`${approvalRequest.requestedAt} >= date_trunc('day', northstar_gate_now() at time zone 'utc') at time zone 'utc'`,
      ),
    );
  return today?.n ?? 0;
}

export type OutreachRefusal =
  | RequestError
  | { kind: "InvalidOutreach"; fields: string[] }
  | { kind: "TargetNotFound" }
  | { kind: "OptedOut" }
  // The note's address must be the target's own stored one.
  | { kind: "WrongAddress" }
  | { kind: "ApplicationEnded" }
  | { kind: "DailyLimit" }
  // A follow-up only (slice 4c-3, OUT-006): the first note isn't in Paul's Gmail drafts yet, or
  // went in under FOLLOW_UP_AFTER_DAYS ago; the person already had one; the company answered.
  | { kind: "NoFirstNote" }
  | { kind: "TooSoon" }
  | { kind: "AlreadyFollowedUp" }
  | { kind: "CompanyReplied" };

// Files a checked note for Paul's approval: the Gate request and the stored draft behind it in
// one transaction. Never rule-approved; never sent; only a later writer puts it in Gmail Drafts.
export async function fileOutreachDraft(
  db: Db,
  input: { candidateId: CandidateId; note: unknown },
): Promise<FileResult> {
  return fileNote(db, input, false);
}

type FileResult =
  | { ok: true; value: RequestResult & { stored: boolean } }
  | { ok: false; error: OutreachRefusal };

// A first note or (slice 4c-3) the one follow-up, which has its own Gate subject and is filed only
// while followUpRefusal finds nothing, checked under the candidate's lock.
async function fileNote(
  db: Db,
  input: { candidateId: CandidateId; note: unknown },
  followUp: boolean,
): Promise<FileResult> {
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
          status: application.status,
        })
        .from(outreachTarget)
        .innerJoin(application, eq(application.id, outreachTarget.applicationId))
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
      if (
        target.optedOutAt !== null ||
        (await addressOptedOut(tx, input.candidateId, target.email))
      ) {
        return refuse({ kind: "OptedOut" }, "opted_out");
      }
      if (target.email !== note.to) return refuse({ kind: "WrongAddress" }, "wrong_address");
      // An application that ended (rejected or withdrawn) gets no new note, even one drafted
      // before it ended (slice 4b-3). An unknown status counts as ended.
      if (!isApplicationStatus(target.status) || isTerminal(target.status)) {
        return refuse({ kind: "ApplicationEnded" }, "application_ended");
      }
      // The same note filed again is a replay the Gate answers from its first request: never
      // refused by the day's limit it already counted in.
      const subject = followUp
        ? outreachFollowUpSubject(note.targetId)
        : outreachSubject(note.targetId);
      const idempotencyKey = `${subject}:${sha}`;
      const [already] = await tx
        .select({ id: approvalRequest.id })
        .from(approvalRequest)
        .where(
          and(
            eq(approvalRequest.candidateId, input.candidateId),
            eq(approvalRequest.idempotencyKey, idempotencyKey),
          ),
        );
      // The same follow-up filed again replays too; any other is checked (slice 4c-3).
      if (followUp && !already) {
        const stop = await followUpRefusal(tx, input.candidateId, note.targetId);
        if (stop) return refuse(stop, "follow_up_refused");
      }
      if (!already && (await notesFiledToday(tx, input.candidateId)) >= MAX_OUTREACH_PER_DAY)
        return refuse({ kind: "DailyLimit" }, "daily_limit");
      const filed = await requestApproval(scoped, {
        candidateId: input.candidateId,
        kind: "outreach",
        subject,
        contentSha256: sha,
        facts: null,
        actor: "system",
        idempotencyKey,
      });
      if (!filed.ok) return refuse(filed.error, "refused_by_gate");
      let inserted: { id: string }[];
      try {
        inserted = await tx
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
      } catch {
        // A fresh error with no cause: the driver's message lists the insert's parameters, which
        // are the note's body and the person's address (ADR-0085 item 4).
        throw new Error("OutreachDraftNotStored");
      }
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
// the Gmail draft writer; null when there is none (forgotten, opted out, or not the candidate's).
export async function readOutreachDraft(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  requestId: string,
): Promise<
  | (OutreachPackage & {
      contentSha256: string;
      // Filed under the follow-up's own subject (slice 4c-3): the writer verifies that one.
      followUp: boolean;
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
      optedOutAt: outreachTarget.optedOutAt,
      requestSubject: approvalRequest.subject,
    })
    .from(outreachDraft)
    .innerJoin(outreachTarget, eq(outreachTarget.id, outreachDraft.targetId))
    .innerJoin(approvalRequest, eq(approvalRequest.id, outreachDraft.requestId))
    .where(and(eq(outreachDraft.requestId, requestId), eq(outreachDraft.candidateId, candidateId)));
  // An opted-out person's note is never shown or written (ADR-0085 item 5), whichever of their
  // targets the opt-out was given on.
  if (!row || row.optedOutAt !== null || (await addressOptedOut(db, candidateId, row.to)))
    return null;
  const { optedOutAt: _, requestSubject, ...note } = row;
  return {
    ...note,
    followUp: requestSubject === outreachFollowUpSubject(note.targetId),
    emailStatus: note.emailStatus as "verified" | "pattern_guess",
  };
}

// Why a follow-up to this person may not be filed now (slice 4c-3, OUT-006), or null. Read under
// the candidate's lock, by the Gate's clock:
// - the first note (the target's own subject) must be in Paul's Gmail drafts (a draft record for a
//   decision on it), at least FOLLOW_UP_AFTER_DAYS ago;
// - the person gets one follow-up, ever: any request under the follow-up subject counts;
// - an email from the company's own domain (`verified_by = 'company'`) linked to any of Paul's
//   applications at that company since the person was picked stops it (migration 0194's guard
//   reads the same rule when it closes an open one).
async function followUpRefusal(
  tx: Tx,
  candidateId: CandidateId,
  targetId: string,
): Promise<OutreachRefusal | null> {
  const result = (await tx.execute(sql`
    select
      (select min(rr.recorded_at) from outreach_draft od
        join approval_request r on r.id = od.request_id and r.candidate_id = od.candidate_id
        join approval_decision d on d.request_id = r.id and d.candidate_id = r.candidate_id
        join reply_draft_record rr on rr.decision_id = d.id and rr.candidate_id = r.candidate_id
        where od.target_id = ${targetId} and od.candidate_id = ${candidateId}
          and r.subject = ${outreachSubject(targetId)}) as written_at,
      northstar_gate_now() as now,
      exists (select 1 from approval_request r
        where r.candidate_id = ${candidateId}
          and r.subject = ${outreachFollowUpSubject(targetId)}) as followed_up,
      exists (select 1 from outreach_target t
        join application a on a.id = t.application_id and a.candidate_id = t.candidate_id
        join job j on j.id = a.job_id and j.candidate_id = t.candidate_id
        join job oj on oj.company_id = j.company_id and oj.candidate_id = t.candidate_id
        join application oa on oa.job_id = oj.id and oa.candidate_id = t.candidate_id
        join mail_link m on m.application_id = oa.id and m.candidate_id = t.candidate_id
        where t.id = ${targetId} and t.candidate_id = ${candidateId}
          and m.verified_by = 'company' and m.received_at >= t.created_at) as replied
  `)) as unknown as {
    rows: {
      written_at: string | Date | null;
      now: string | Date;
      followed_up: boolean;
      replied: boolean;
    }[];
  };
  const row = result.rows[0];
  if (!row || row.written_at === null) return { kind: "NoFirstNote" };
  if (row.followed_up) return { kind: "AlreadyFollowedUp" };
  if (row.replied) return { kind: "CompanyReplied" };
  const waited = new Date(row.now).getTime() - new Date(row.written_at).getTime();
  if (waited < FOLLOW_UP_AFTER_DAYS * 86_400_000) return { kind: "TooSoon" };
  return null;
}

// Files the one follow-up to a person (slice 4c-3, OUT-006): fixed words code writes
// (followUpNote), to the target's own address, answering the first note's subject and citing what
// it cited. Paul's press only; never rule-approved, never sent.
export async function fileOutreachFollowUp(
  db: Db,
  input: { candidateId: CandidateId; targetId: string },
): Promise<FileResult> {
  const [first] = await db
    .select({
      to: outreachDraft.toAddress,
      subject: outreachDraft.subject,
      cites: outreachDraft.cites,
      firstName: outreachTarget.firstName,
    })
    .from(outreachDraft)
    .innerJoin(outreachTarget, eq(outreachTarget.id, outreachDraft.targetId))
    .innerJoin(approvalRequest, eq(approvalRequest.id, outreachDraft.requestId))
    // The note that went into Paul's Gmail drafts, never one he turned down: a draft record for a
    // decision on it, the first such.
    .innerJoin(
      approvalDecision,
      and(
        eq(approvalDecision.requestId, approvalRequest.id),
        eq(approvalDecision.candidateId, input.candidateId),
      ),
    )
    .innerJoin(
      replyDraftRecord,
      and(
        eq(replyDraftRecord.decisionId, approvalDecision.id),
        eq(replyDraftRecord.candidateId, input.candidateId),
      ),
    )
    .where(
      and(
        eq(outreachDraft.targetId, input.targetId),
        eq(outreachDraft.candidateId, input.candidateId),
        eq(approvalRequest.subject, outreachSubject(input.targetId)),
      ),
    )
    .orderBy(asc(replyDraftRecord.recordedAt))
    .limit(1);
  if (!first) return { ok: false, error: { kind: "NoFirstNote" } };
  const words = followUpNote({ firstName: first.firstName, firstSubject: first.subject });
  return fileNote(
    db,
    {
      candidateId: input.candidateId,
      note: { targetId: input.targetId, to: first.to, ...words, cites: first.cites },
    },
    true,
  );
}

// Closes every open follow-up whose company answered (slice 4c-3, OUT-006): run after each inbox
// read links mail. Through withdrawApproval by `system` with reason `company_replied`, which
// migration 0194's guard allows only for a follow-up with such an email. Returns how many it
// closed; one it can't close (decided meanwhile) is left for the writer's own checks.
export async function stopOutreachFollowUps(db: Db, candidateId: CandidateId): Promise<number> {
  return db.transaction(async (tx) => {
    // The filing's lock: a follow-up filed while this runs is either seen here or saw the email.
    await lockCandidate(tx, candidateId);
    return stopUnderLock(tx, candidateId);
  });
}

async function stopUnderLock(tx: Tx, candidateId: CandidateId): Promise<number> {
  const db = tx as unknown as Db;
  const result = (await db.execute(sql`
    select r.id from approval_request r
    join outreach_draft od on od.request_id = r.id and od.candidate_id = r.candidate_id
    join outreach_target t on t.id = od.target_id and t.candidate_id = od.candidate_id
    join application a on a.id = t.application_id and a.candidate_id = t.candidate_id
    join job j on j.id = a.job_id and j.candidate_id = t.candidate_id
    where r.candidate_id = ${candidateId} and r.kind = 'outreach'
      and r.subject = 'outreach_follow_up:' || od.target_id::text
      and not exists (select 1 from approval_withdrawal w where w.request_id = r.id)
      and not exists (
        select 1 from approval_decision d
        where d.request_id = r.id and d.decision = 'rejected'
          and not exists (select 1 from approval_undo u where u.decision_id = d.id))
      and not exists (
        select 1 from approval_decision d
        join reply_draft_record rr on rr.decision_id = d.id
        where d.request_id = r.id)
      and exists (
        select 1 from job oj
        join application oa on oa.job_id = oj.id and oa.candidate_id = t.candidate_id
        join mail_link m on m.application_id = oa.id and m.candidate_id = t.candidate_id
        where oj.company_id = j.company_id and oj.candidate_id = t.candidate_id
          and m.verified_by = 'company' and m.received_at >= t.created_at)
  `)) as unknown as { rows: { id: string }[] };
  let closed = 0;
  for (const { id } of result.rows) {
    const done = await withdrawApproval(db, {
      candidateId,
      requestId: id,
      by: "system",
      companyReplied: true,
    });
    if (done.ok) closed += 1;
  }
  return closed;
}
