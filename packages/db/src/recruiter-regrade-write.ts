import type { CandidateId, Result } from "@northstar/domain";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { withdrawApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { mailLinkDecision } from "./mail-link-decision-schema.js";
import { mailLink } from "./mail-link-schema.js";
import { recruiterGrade } from "./recruiter-grade-schema.js";
import { recruiterRegrade } from "./recruiter-regrade-schema.js";
import { refreshRecruiterWeights } from "./recruiter-weight-write.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// Paul's own letter for a graded recruiter message (NS-238 item 3, REC-003). It records what he
// thinks the grade should be: no draft, filing, send or archive follows from it. Since NS-408
// (ADR-0053) it also withdraws, for him, a reply a recruiter reply rule approved and Gmail drafts
// don't hold yet, once the new letter no longer fits its sentence, so it never goes out and the
// feed says so.
// Each stored regrade relearns bounded weight adjustments (recruiter-weight-write.ts, slice 2).

export const LETTERS = ["A", "B", "C", "D", "F"] as const;
export type Letter = (typeof LETTERS)[number];

const GMAIL_ID = /^[0-9a-f]{1,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type RegradeError =
  | { kind: "InvalidRegrade"; fields: string[] }
  // No stored recruiter_grade for the message: there's nothing to regrade.
  | { kind: "NotGraded" };

export async function regradeRecruiterMessage(
  db: Db,
  input: { candidateId: CandidateId; gmailMessageId: string; grade: string },
): Promise<Result<{ recorded: boolean }, RegradeError>> {
  const fields: string[] = [];
  if (!GMAIL_ID.test(input.gmailMessageId)) fields.push("gmailMessageId");
  if (!(LETTERS as readonly string[]).includes(input.grade)) fields.push("grade");
  if (fields.length > 0) return { ok: false, error: { kind: "InvalidRegrade", fields } };
  const grade = input.grade as Letter;
  return inSpan("db.recruiter_regrade.record", { "northstar.recruiter.regrade": grade }, (span) =>
    db.transaction(async (tx) => {
      // The candidate's row lock serializes regrades, so two clicks can't both store one.
      await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
      const [graded] = await tx
        .select({ grade: recruiterGrade.grade })
        .from(recruiterGrade)
        .where(
          and(
            eq(recruiterGrade.candidateId, input.candidateId),
            eq(recruiterGrade.gmailMessageId, input.gmailMessageId),
          ),
        );
      if (!graded) return { ok: false as const, error: { kind: "NotGraded" as const } };
      const [current] = await tx
        .select({ grade: recruiterRegrade.grade })
        .from(recruiterRegrade)
        .where(
          and(
            eq(recruiterRegrade.candidateId, input.candidateId),
            eq(recruiterRegrade.gmailMessageId, input.gmailMessageId),
          ),
        )
        .orderBy(desc(recruiterRegrade.position))
        .limit(1);
      // The same letter as his current one: a repeat stores nothing.
      if (current?.grade === grade) return { ok: true as const, value: { recorded: false } };
      const [row] = await tx
        .insert(recruiterRegrade)
        .values({ candidateId: input.candidateId, gmailMessageId: input.gmailMessageId, grade })
        .returning({ id: recruiterRegrade.id, regradedAt: recruiterRegrade.regradedAt });
      if (!row) throw new Error("no regrade row written");
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `recruiter_regrade:${row.id}`,
        type: "recruiter.regraded",
        actor: "user",
        // The feed shows this reason: fixed words and two letters only.
        reason: `You regraded a recruiter email: ${graded.grade} to ${grade}`,
        payload: {
          gmailMessageId: input.gmailMessageId,
          systemGrade: graded.grade,
          grade,
        },
        // Each stored row is its own regrade.
        idempotencyKey: `recruiter_regrade:${row.id}`,
        at: row.regradedAt,
      });
      // Grading learns from the new letter in the same transaction (slice 2): a version only when
      // the learned adjustments change.
      await refreshRecruiterWeights(tx, span, input.candidateId);
      await withdrawUnfitReplies(tx as unknown as Db, input.candidateId, input.gmailMessageId);
      return { ok: true as const, value: { recorded: true } };
    }),
  );
}

// ADR-0053: the replies to this message a recruiter reply rule approved (its newest live decision,
// not withdrawn, not yet in Gmail drafts) whose sentence the message's current letter no longer
// takes, by the database's own rule (recruiter_reply_fits, migration 0158). Each is withdrawn as
// Paul's, since his regrade is why: readApprovedReplies would leave it out anyway, and this puts
// it in the feed instead of letting it vanish.
async function withdrawUnfitReplies(
  db: Db,
  candidateId: CandidateId,
  gmailMessageId: string,
): Promise<void> {
  const result = (await db.execute(sql`
    select rd.request_id from reply_draft rd
    join lateral (
      select d.id, d.decided_by, d.policy_set_id, d.rule_name from approval_decision d
      where d.request_id = rd.request_id and d.candidate_id = rd.candidate_id
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      order by d.decided_at desc limit 1
    ) d on true
    where rd.candidate_id = ${candidateId} and rd.gmail_message_id = ${gmailMessageId}
      and d.decided_by = 'policy'
      and approval_policy_rule_kind(d.policy_set_id, d.rule_name) = 'recruiter_reply'
      and not exists (select 1 from approval_withdrawal w where w.request_id = rd.request_id)
      and not exists (select 1 from reply_draft_record rr where rr.decision_id = d.id)
      and not recruiter_reply_fits(rd.body, recruiter_current_letter(${candidateId}, ${gmailMessageId}))
  `)) as unknown as { rows: { request_id: string }[] };
  for (const row of result.rows) {
    const withdrawn = await withdrawApproval(db, {
      candidateId,
      requestId: row.request_id,
      by: "user",
    });
    // Closed meanwhile is fine; anything else rolls the regrade back, so the two never disagree.
    if (!withdrawn.ok && withdrawn.error.kind !== "AlreadyClosed") {
      throw new Error(`reply withdrawal refused: ${withdrawn.error.kind}`);
    }
  }
}

// Paul's current letter per message, among the given messages, the candidate's own only.
export async function readRegrades(
  db: Db,
  candidateId: CandidateId,
  gmailMessageIds: readonly string[],
): Promise<Map<string, Letter>> {
  if (gmailMessageIds.length === 0) return new Map();
  const rows = await db
    .select({ gmailMessageId: recruiterRegrade.gmailMessageId, grade: recruiterRegrade.grade })
    .from(recruiterRegrade)
    .where(
      and(
        eq(recruiterRegrade.candidateId, candidateId),
        inArray(recruiterRegrade.gmailMessageId, [...gmailMessageIds]),
      ),
    )
    .orderBy(desc(recruiterRegrade.position));
  const out = new Map<string, Letter>();
  // Newest first: the first row per message is current.
  for (const r of rows)
    if (!out.has(r.gmailMessageId)) out.set(r.gmailMessageId, r.grade as Letter);
  return out;
}

// The Inbox shows threads, so Paul regrades a thread: the newest graded message the Inbox shows for
// that row gets his letter. The rules are the Inbox read's: a message counts under the application
// matching or Paul linked it to (null: still queued), and a message he dismissed counts nowhere.
export async function regradeThread(
  db: Db,
  input: {
    candidateId: CandidateId;
    gmailThreadId: string;
    // The row's application; null or absent for the confirm queue's row.
    applicationId?: string | null;
    grade: string;
  },
): Promise<Result<{ recorded: boolean }, RegradeError>> {
  const applicationId = input.applicationId ?? null;
  const fields: string[] = [];
  if (!GMAIL_ID.test(input.gmailThreadId)) fields.push("gmailThreadId");
  if (applicationId !== null && !UUID.test(applicationId)) fields.push("applicationId");
  if (fields.length > 0) return { ok: false, error: { kind: "InvalidRegrade", fields } };
  const linkedTo = sql<
    string | null
  >`coalesce(${mailLink.applicationId}, ${mailLinkDecision.applicationId})`;
  const [newest] = await db
    .select({ gmailMessageId: recruiterGrade.gmailMessageId })
    .from(recruiterGrade)
    .innerJoin(
      mailLink,
      and(
        eq(mailLink.candidateId, recruiterGrade.candidateId),
        eq(mailLink.gmailMessageId, recruiterGrade.gmailMessageId),
      ),
    )
    .leftJoin(
      mailLinkDecision,
      and(
        eq(mailLinkDecision.candidateId, mailLink.candidateId),
        eq(mailLinkDecision.gmailMessageId, mailLink.gmailMessageId),
      ),
    )
    .where(
      and(
        eq(recruiterGrade.candidateId, input.candidateId),
        eq(mailLink.gmailThreadId, input.gmailThreadId),
        // A dismissed message has left the Inbox.
        sql`${mailLinkDecision.decision} is distinct from 'dismissed'`,
        applicationId === null ? isNull(linkedTo) : eq(linkedTo, applicationId),
      ),
    )
    .orderBy(desc(mailLink.receivedAt), desc(mailLink.gmailMessageId))
    .limit(1);
  if (!newest) return { ok: false, error: { kind: "NotGraded" } };
  return regradeRecruiterMessage(db, {
    candidateId: input.candidateId,
    gmailMessageId: newest.gmailMessageId,
    grade: input.grade,
  });
}
