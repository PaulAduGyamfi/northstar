import {
  type CandidateId,
  isNudgeBody,
  isRecruiterReplyBody,
  parseReplyPackage,
  replyContentSha256,
  replySubject,
} from "@northstar/domain";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { approvalRequest } from "./approval-schema.js";
import {
  type EditError,
  type EditResult,
  editRequest,
  type RequestError,
  type RequestResult,
  requestApprovalIfEligible,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { replyDraft } from "./reply-schema.js";

// Files a checked reply draft with the Approval Gate and stores it (NS-237, RPL-002): Paul approves
// exactly the recipient, subject, thread headers and body a later writer puts in the Gmail draft.
// One message has one live reply (the subject is keyed by its Gmail id). Nothing here writes to
// Gmail. The Gate's own `approval.requested` event is the feed line; the body, recipient and
// subject never go into an event, span or error.

export type FiledReply = RequestResult & { stored: boolean };

export async function fileReplyDraft(
  db: Db,
  input: { candidateId: CandidateId; reply: unknown },
): Promise<{ ok: true; value: FiledReply } | { ok: false; error: RequestError }> {
  const parsed = parseReplyPackage(input.reply);
  if (!parsed.ok) {
    return { ok: false, error: { kind: "InvalidRequest", fields: parsed.error.fields } };
  }
  const reply = parsed.value;
  const sha = replyContentSha256(reply);
  // One transaction: the request and the draft behind it commit together, so Paul's queue never
  // holds a reply request with nothing to show (the Gate's own transaction nests as a savepoint).
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    // A reply carries no policy facts. Only one that is exactly a follow-up nudge (ADR-0043) or,
    // since NS-408, exactly the fixed reply to a graded recruiter email (ADR-0051) may meet a rule
    // of that kind, decided here from the reply and storage; every other reply always waits for him.
    const eligible = (await isEligibleNudge(scoped, input.candidateId, reply))
      ? "follow_up_nudge"
      : (await isEligibleRecruiterReply(scoped, input.candidateId, reply))
        ? "recruiter_reply"
        : null;
    const filed = await requestApprovalIfEligible(
      scoped,
      {
        candidateId: input.candidateId,
        kind: "email_reply",
        subject: replySubject(reply.gmailMessageId),
        contentSha256: sha,
        facts: null,
        actor: "system",
        idempotencyKey: `reply:${reply.gmailMessageId}:${sha}`,
      },
      eligible,
    );
    if (!filed.ok) return filed;
    let stored: boolean;
    try {
      const inserted = await scoped
        .insert(replyDraft)
        .values({
          candidateId: input.candidateId,
          requestId: filed.value.requestId,
          gmailMessageId: reply.gmailMessageId,
          threadId: reply.threadId,
          toAddress: reply.envelope.to,
          subject: reply.envelope.subject,
          inReplyTo: reply.envelope.inReplyTo,
          references: reply.envelope.references,
          body: reply.body,
          replyToOtherDomain: reply.replyToOtherDomain,
          cites: reply.cites,
          followUps: reply.followUps,
          contentSha256: sha,
        })
        .onConflictDoNothing({ target: replyDraft.requestId })
        .returning({ id: replyDraft.id });
      stored = inserted.length > 0;
    } catch {
      // A fresh error with no cause: the driver's message lists the insert's parameters, which
      // are the body and the recipient's address.
      throw new Error("reply_draft insert failed");
    }
    return { ok: true as const, value: { ...filed.value, stored } };
  });
}

// Whether a reply is a follow-up nudge Paul's nudge rule may approve (ADR-0043 item 2): its body is
// exactly a nudge's fixed text (`isNudgeBody`), it cites nothing and asks nothing, its Reply-To
// isn't on another domain, and the message it answers is linked to one of Paul's applications in a
// nudge stage, with the company's own domain vouching for the sender (NS-345). Its recipient must
// be on one of that company's own domains Paul entered (`company_domain`, newest row an `add`), so
// a caller can't point a nudge elsewhere. Approving it only puts it in Gmail drafts; Paul still
// presses Send. Migration 0132's commit-time trigger checks the same from the stored draft.
async function isEligibleNudge(
  db: Db,
  candidateId: CandidateId,
  reply: {
    gmailMessageId: string;
    envelope: { to: string };
    body: string;
    cites: readonly unknown[];
    followUps: readonly unknown[];
    replyToOtherDomain: boolean;
  },
): Promise<boolean> {
  if (!isNudgeBody(reply.body)) return false;
  if (reply.cites.length > 0 || reply.followUps.length > 0 || reply.replyToOtherDomain)
    return false;
  const result = (await db.execute(sql`
    select 1 from mail_link ml
    join application a on a.id = ml.application_id and a.candidate_id = ml.candidate_id
    join job j on j.id = a.job_id and j.candidate_id = a.candidate_id
    join company_domain cd on cd.candidate_id = ml.candidate_id and cd.company_id = j.company_id
      and cd.domain = lower(split_part(${reply.envelope.to}, '@', 2))
    where ml.candidate_id = ${candidateId}
      and ml.gmail_message_id = ${reply.gmailMessageId}
      and ml.verified_by = 'company'
      and a.status in ('submitted', 'confirmed', 'in_process')
      and cd.action = 'add'
      and not exists (
        select 1 from company_domain later
        where later.candidate_id = cd.candidate_id and later.company_id = cd.company_id
          and later.domain = cd.domain and later.position > cd.position
      )
    limit 1`)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

// Whether a reply is the fixed reply to a graded recruiter email that a recruiter-reply rule may
// approve (ADR-0051 item 2): the message has a stored grade, its current letter (Paul's newest
// regrade, else the weighted grade, else the grade) is A to D, and the body is exactly the
// greeting, the thank-you and that letter's sentence (`isRecruiterReplyBody`). It cites nothing,
// asks nothing and has no Reply-To on another domain. Approving it only puts it in Gmail drafts;
// Paul still presses Send. Migration 0156's commit-time trigger checks the same from the stored
// draft.
async function isEligibleRecruiterReply(
  db: Db,
  candidateId: CandidateId,
  reply: {
    gmailMessageId: string;
    body: string;
    cites: readonly unknown[];
    followUps: readonly unknown[];
    replyToOtherDomain: boolean;
  },
): Promise<boolean> {
  if (reply.cites.length > 0 || reply.followUps.length > 0 || reply.replyToOtherDomain)
    return false;
  const result = (await db.execute(sql`
    select coalesce(
      (select rr.grade from recruiter_regrade rr
        where rr.candidate_id = rg.candidate_id and rr.gmail_message_id = rg.gmail_message_id
        order by rr.position desc limit 1),
      rg.weighted_grade, rg.grade) as letter
    from recruiter_grade rg
    where rg.candidate_id = ${candidateId} and rg.gmail_message_id = ${reply.gmailMessageId}
    limit 1`)) as unknown as { rows: { letter: string }[] };
  const letter = result.rows[0]?.letter;
  if (letter !== "A" && letter !== "B" && letter !== "C" && letter !== "D") return false;
  return isRecruiterReplyBody(reply.body, letter);
}

// Paul edits a waiting reply's body before approving it (NS-203, APR-002). The recipient, subject,
// thread headers, cites and follow-ups stay as filed; the Gate withdraws the old request and files
// one pinning the edited content (editRequest), and the new draft is stored with it, in one
// transaction. Paul's own words are not checked against citations (ADR-0004 covers what the model
// drafts); he approves the edited text as his. Errors never carry the body.
export async function editReplyDraft(
  db: Db,
  input: { candidateId: CandidateId; requestId: string; body: string },
): Promise<{ ok: true; value: EditResult } | { ok: false; error: EditError }> {
  // Windows line breaks become \n; the package schema then refuses any other control or
  // invisible formatting character and a body over 5,000 characters.
  const body = input.body.replace(/\r\n/g, "\n");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.requestId)) {
    return { ok: false, error: { kind: "NotFound" } };
  }
  if (body.trim().length === 0) {
    return { ok: false, error: { kind: "InvalidRequest", fields: ["body"] } };
  }
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    const old = await readReplyDraft(scoped, input.candidateId, input.requestId);
    // No stored draft behind it: nothing of the candidate's to edit here.
    if (old === null) return { ok: false as const, error: { kind: "NotFound" as const } };
    const parsed = parseReplyPackage({
      gmailMessageId: old.gmailMessageId,
      threadId: old.threadId,
      envelope: old.envelope,
      body,
      replyToOtherDomain: old.replyToOtherDomain,
      cites: old.cites,
      followUps: old.followUps,
    });
    if (!parsed.ok) {
      return { ok: false as const, error: { kind: "InvalidRequest" as const, fields: ["body"] } };
    }
    const reply = parsed.value;
    const sha = replyContentSha256(reply);
    const edited = await editRequest(scoped, {
      candidateId: input.candidateId,
      requestId: old.requestId,
      newContentSha256: sha,
    });
    if (!edited.ok || edited.value.replayed) return edited;
    try {
      await scoped.insert(replyDraft).values({
        candidateId: input.candidateId,
        requestId: edited.value.requestId,
        gmailMessageId: reply.gmailMessageId,
        threadId: reply.threadId,
        toAddress: reply.envelope.to,
        subject: reply.envelope.subject,
        inReplyTo: reply.envelope.inReplyTo,
        references: reply.envelope.references,
        body: reply.body,
        replyToOtherDomain: reply.replyToOtherDomain,
        cites: reply.cites,
        followUps: reply.followUps,
        contentSha256: sha,
      });
    } catch {
      // A fresh error with no cause: the driver's message lists the body and the address.
      throw new Error("reply_draft insert failed");
    }
    return edited;
  });
}

// The stored draft behind a Gate request, for the approval view and the later Gmail writer.
export async function readReplyDraft(db: Db, candidateId: CandidateId, requestId: string) {
  const [row] = await db
    .select()
    .from(replyDraft)
    .where(and(eq(replyDraft.candidateId, candidateId), eq(replyDraft.requestId, requestId)));
  if (!row) return null;
  return {
    requestId: row.requestId,
    gmailMessageId: row.gmailMessageId,
    threadId: row.threadId,
    envelope: {
      to: row.toAddress,
      subject: row.subject,
      inReplyTo: row.inReplyTo,
      references: row.references,
    },
    body: row.body,
    replyToOtherDomain: row.replyToOtherDomain,
    cites: row.cites,
    followUps: row.followUps,
    contentSha256: row.contentSha256,
  };
}

// The ids among requestIds that are the candidate's email_reply requests with no stored draft
// (NS-237 slice 2): the approval queue never lets Paul approve one, since there is nothing behind
// it to show or to write.
export async function missingReplyDrafts(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  if (requestIds.length === 0) return [];
  const rows = await db
    .select({ id: approvalRequest.id })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.kind, "email_reply"),
        inArray(approvalRequest.id, [...requestIds]),
        notExists(
          db
            .select({ one: replyDraft.id })
            .from(replyDraft)
            .where(eq(replyDraft.requestId, approvalRequest.id)),
        ),
      ),
    );
  return rows.map((r) => r.id);
}

// The ids among requestIds whose stored reply draft goes to another domain than the sender's
// (NS-237 slice 2): the queue approves one of these only on its own, never in a batch, so Paul has
// it in front of him with its warning.
export async function otherDomainReplies(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  if (requestIds.length === 0) return [];
  const rows = await db
    .select({ id: replyDraft.requestId })
    .from(replyDraft)
    .where(
      and(
        eq(replyDraft.candidateId, candidateId),
        eq(replyDraft.replyToOtherDomain, true),
        inArray(replyDraft.requestId, [...requestIds]),
      ),
    );
  return rows.map((r) => r.id);
}
