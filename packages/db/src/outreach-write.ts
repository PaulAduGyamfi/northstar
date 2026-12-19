import { randomUUID } from "node:crypto";
import {
  type CandidateId,
  type EmailSource,
  guessAddress,
  isApplicationStatus,
  isTerminal,
  normalizeAddress,
  type OutreachPackage,
  outreachContentSha256,
  outreachSubject,
  parseOutreachPackage,
  statusOfSource,
} from "@northstar/domain";
import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { approvalRequest } from "./approval-schema.js";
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
        inArray(approvalRequest.subject, targetIds.map(outreachSubject)),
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
      const idempotencyKey = `outreach:${note.targetId}:${sha}`;
      const [already] = await tx
        .select({ id: approvalRequest.id })
        .from(approvalRequest)
        .where(
          and(
            eq(approvalRequest.candidateId, input.candidateId),
            eq(approvalRequest.idempotencyKey, idempotencyKey),
          ),
        );
      if (!already && (await notesFiledToday(tx, input.candidateId)) >= MAX_OUTREACH_PER_DAY)
        return refuse({ kind: "DailyLimit" }, "daily_limit");
      const filed = await requestApproval(scoped, {
        candidateId: input.candidateId,
        kind: "outreach",
        subject: outreachSubject(note.targetId),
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
    })
    .from(outreachDraft)
    .innerJoin(outreachTarget, eq(outreachTarget.id, outreachDraft.targetId))
    .where(and(eq(outreachDraft.requestId, requestId), eq(outreachDraft.candidateId, candidateId)));
  // An opted-out person's note is never shown or written (ADR-0085 item 5), whichever of their
  // targets the opt-out was given on.
  if (!row || row.optedOutAt !== null || (await addressOptedOut(db, candidateId, row.to)))
    return null;
  const { optedOutAt: _, ...note } = row;
  return { ...note, emailStatus: note.emailStatus as "verified" | "pattern_guess" };
}
