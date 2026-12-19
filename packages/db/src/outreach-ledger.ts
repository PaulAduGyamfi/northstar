import type { CandidateId } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { gateNow } from "./apply-write.js";
import type { Db } from "./db.js";
import { replyDraftClaim, replyDraftRecord } from "./reply-ledger-schema.js";
import {
  claimBudget,
  DRAFT_CLAIM_LEASE_MS,
  type DraftClaim,
  DraftClaimsExhausted,
  MAX_DRAFT_CLAIMS,
  recordDraft,
} from "./reply-ledger-write.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// The outreach note writer's claims (NS-538), on the reply writer's ledger tables. A note starts a
// new thread, so the writer can't look in a thread for a draft an earlier run may have made: an
// attempt whose outcome is unknown must never be followed by a blind second create (NS-453). So:
// - the writer marks an attempt it knows wrote nothing (`markNothingWritten`: Gmail answered an
//   error, a guard held it back, or its last check refused), and a marked attempt counts as clean;
// - an unmarked attempt is in doubt, and while one is, the claim answers `unknown` and takes no
//   attempt (the writer letters it, asking Paul to look in his Gmail drafts);
// - Paul's Try again on that letter (a `draft_outcome_unknown` letter resolved `retry`) is his own
//   check, so attempts before it no longer count as in doubt, and the next run writes once. Its
//   letter is its own kind, `mail.outreach_draft`, whose Try again says to look first.

export const NOTHING_WRITTEN_TYPE = "outreach.draft_not_written";

// The same advisory lock as claimDraft and recordDraft: one decision decides at a time.
const lockDecision = (tx: Pick<Db, "execute">, candidateId: CandidateId, decisionId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`reply_draft:${candidateId}:${decisionId}`}))`,
  );

export async function claimOutreachDraft(
  db: Db,
  candidateId: CandidateId,
  decisionId: string,
  round = 0,
): Promise<DraftClaim> {
  return inSpan("db.outreach_draft.claim", {}, (span) =>
    db.transaction(async (tx) => {
      await lockDecision(tx, candidateId, decisionId);
      const [record] = await tx
        .select({ draftMessageId: replyDraftRecord.draftMessageId })
        .from(replyDraftRecord)
        .where(
          and(
            eq(replyDraftRecord.candidateId, candidateId),
            eq(replyDraftRecord.decisionId, decisionId),
          ),
        );
      const answer = (state: string) => span.setAttribute("northstar.outreach_draft.claim", state);
      if (record) {
        answer("done");
        return { state: "done" as const, draftMessageId: record.draftMessageId };
      }
      const attempts = await tx
        .select({ attempt: replyDraftClaim.attempt, claimedAt: replyDraftClaim.claimedAt })
        .from(replyDraftClaim)
        .where(
          and(
            eq(replyDraftClaim.candidateId, candidateId),
            eq(replyDraftClaim.decisionId, decisionId),
          ),
        );
      const at = await gateNow(tx);
      const newest = attempts.reduce((a, b) => Math.max(a, b.attempt), 0);
      const latest = attempts.find((a) => a.attempt === newest);
      if (latest && at < new Date(latest.claimedAt.getTime() + DRAFT_CLAIM_LEASE_MS)) {
        answer("in_progress");
        return {
          state: "in_progress" as const,
          retryAt: new Date(latest.claimedAt.getTime() + DRAFT_CLAIM_LEASE_MS),
        };
      }
      const clean = await cleanAttempts(tx, candidateId, decisionId);
      const checkedAt = await paulCheckedAt(tx, candidateId, decisionId);
      const inDoubt = attempts.some(
        (a) => !clean.has(a.attempt) && (checkedAt === null || a.claimedAt > checkedAt),
      );
      if (inDoubt) {
        answer("unknown");
        return { state: "unknown" as const };
      }
      if (newest >= claimBudget(MAX_DRAFT_CLAIMS, round)) throw new DraftClaimsExhausted();
      await tx
        .insert(replyDraftClaim)
        .values({ candidateId, decisionId, attempt: newest + 1, claimedAt: at });
      answer("new");
      return { state: "new" as const, attempt: newest + 1 };
    }),
  );
}

// Marks one attempt (the caller's own, from its claim) as one that wrote nothing, with a fixed-word
// feed line and ids only. Never the decision's newest: a late run must not clear a newer run's
// attempt. Safe to repeat: one mark per attempt.
export async function markNothingWritten(
  db: Db,
  candidateId: CandidateId,
  decisionId: string,
  attempt: number,
): Promise<void> {
  await inSpan("db.outreach_draft.nothing_written", {}, (span) =>
    db.transaction(async (tx) => {
      await lockDecision(tx, candidateId, decisionId);
      const [row] = await tx
        .select({ attempt: replyDraftClaim.attempt })
        .from(replyDraftClaim)
        .where(
          and(
            eq(replyDraftClaim.candidateId, candidateId),
            eq(replyDraftClaim.decisionId, decisionId),
            eq(replyDraftClaim.attempt, attempt),
          ),
        );
      if (!row) return;
      const key = `outreach_draft:${candidateId}:${decisionId}:attempt:${attempt}:nothing_written`;
      // Under the decision's lock, so two marks of one attempt can't both pass this.
      const marked = (await tx.execute(sql`
        select 1 from domain_event where candidate_id = ${candidateId} and idempotency_key = ${key}
      `)) as unknown as { rows: unknown[] };
      if (marked.rows.length > 0) return;
      await appendEvent(tx, span, {
        candidateId,
        aggregate: `approval_decision:${decisionId}`,
        type: NOTHING_WRITTEN_TYPE,
        actor: "system",
        reason: "Your approved note didn't reach Gmail yet; Northstar tries again",
        payload: { decisionId, attempt },
        idempotencyKey: key,
        at: await gateNow(tx),
      });
    }),
  );
}

async function cleanAttempts(
  tx: Pick<Db, "execute">,
  candidateId: CandidateId,
  decisionId: string,
): Promise<Set<number>> {
  const result = (await tx.execute(sql`
    select (payload->>'attempt')::int as attempt from domain_event
    where candidate_id = ${candidateId} and type = ${NOTHING_WRITTEN_TYPE}
      and payload->>'decisionId' = ${decisionId}
  `)) as unknown as { rows: { attempt: number }[] };
  return new Set(result.rows.map((r) => Number(r.attempt)));
}

// When Paul last pressed Try again on this decision's "can't tell" letter, or null.
async function paulCheckedAt(
  tx: Pick<Db, "execute">,
  candidateId: CandidateId,
  decisionId: string,
): Promise<Date | null> {
  const result = (await tx.execute(sql`
    select max(r.resolved_at) as at from dead_letter l
    join dead_letter_resolution r on r.dead_letter_id = l.id and r.candidate_id = l.candidate_id
    where l.candidate_id = ${candidateId} and l.kind = 'mail.outreach_draft'
      and l.subject = ${`approval_decision:${decisionId}`}
      and l.reason_code = 'draft_outcome_unknown' and r.action = 'retry'
  `)) as unknown as { rows: { at: Date | string | null }[] };
  const at = result.rows[0]?.at ?? null;
  return at === null ? null : new Date(at);
}

// Binds the outreach ledger to writeOutreachDraft's ports: its own claim, the shared record (with
// the note's own `outreach.draft_created` event) and the nothing-written mark.
export function dbOutreachLedger(db: Db) {
  return {
    claimDraft: (candidateId: CandidateId, decisionId: string, round?: number) =>
      claimOutreachDraft(db, candidateId, decisionId, round),
    recordDraft: (candidateId: CandidateId, decisionId: string, draftMessageId: string) =>
      recordDraft(db, candidateId, decisionId, draftMessageId, "outreach"),
    markNothingWritten: (candidateId: CandidateId, decisionId: string, attempt: number) =>
      markNothingWritten(db, candidateId, decisionId, attempt),
  };
}
