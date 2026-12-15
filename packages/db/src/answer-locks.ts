import { createHash } from "node:crypto";
import { CANONICAL_QUESTIONS, type CandidateId, labelReuse } from "@northstar/domain";
import { and, desc, eq, sql } from "drizzle-orm";
import { bankAnswer } from "./answer-schema.js";
import { approvalDecision } from "./approval-schema.js";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate, domainEvent } from "./schema.js";

const CHANGED = "profile.answer_batch_lock_changed";
export type AnswerLock = {
  key: string;
  revision: string | null;
  locked: boolean;
  question: string;
  text: string;
};

// Only the latest immutable policy answer and a literal catalog wording. Another
// variant, employer-specific wording or a new bank version has no inherited trust.
export async function batchAnswers(db: Pick<Db, "selectDistinctOn">, candidateId: CandidateId) {
  const rows = await db
    .selectDistinctOn([bankAnswer.canonicalId], {
      answer: bankAnswer,
      by: approvalDecision.decidedBy,
    })
    .from(bankAnswer)
    .leftJoin(
      approvalDecision,
      and(
        eq(approvalDecision.id, bankAnswer.approvalDecisionId),
        eq(approvalDecision.candidateId, candidateId),
      ),
    )
    .where(eq(bankAnswer.candidateId, candidateId))
    .orderBy(bankAnswer.canonicalId, desc(bankAnswer.version));
  const keyColumn = sql<string>`${domainEvent.payload}->>'key'`;
  const changes = await db
    .selectDistinctOn([keyColumn], {
      key: keyColumn,
      id: domainEvent.id,
      payload: domainEvent.payload,
    })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, CHANGED),
        eq(domainEvent.actor, "user"),
      ),
    )
    .orderBy(keyColumn, desc(domainEvent.position));
  const latest = new Map(changes.map((c) => [c.key, c]));
  const choices: AnswerLock[] = [];
  for (const { answer, by } of rows) {
    if (by !== "policy" || answer.kind !== "reusable_narrative") continue;
    const canonical = CANONICAL_QUESTIONS.find(
      (q) => q.id === answer.canonicalId && q.kind === "reusable_narrative",
    );
    if (!canonical) continue;
    for (const question of [canonical.text, ...canonical.examples]) {
      if (labelReuse(question, canonical.id, "") !== "bank_exact") continue;
      for (const text of new Set([answer.shortText, answer.longText])) {
        if (!text || text.includes("{company}")) continue;
        const key = createHash("sha256")
          .update(JSON.stringify([answer.id, question, text]))
          .digest("hex");
        const event = latest.get(key);
        choices.push({
          key,
          revision: event?.id ?? null,
          locked: event?.payload.locked === true,
          question,
          text,
        });
      }
    }
  }
  return choices;
}

// Locking changes only eligibility for an explicit batch decision. Answer
// provenance, automatic approvals, notifications and submission are untouched.
export async function setAnswerLock(
  db: Db,
  candidateId: CandidateId,
  input: Pick<AnswerLock, "key" | "revision" | "locked">,
) {
  return inSpan("profile.answer_batch_lock", {}, (span) =>
    db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, candidateId))
        .for("no key update");
      if (!owner) return false;
      const choice = (await batchAnswers(tx, candidateId)).find((c) => c.key === input.key);
      if (!choice) return false;
      if (choice.locked === input.locked) return true;
      if (input.revision !== choice.revision) return false;
      const aggregate = `profile:${candidateId}`;
      await appendEvent(tx, span, {
        candidateId,
        aggregate,
        type: CHANGED,
        actor: "user",
        reason: input.locked
          ? "Verified a reusable answer for batch review"
          : "Removed an answer from batch review",
        payload: { key: choice.key, locked: input.locked },
        idempotencyKey: `answer-lock:${choice.key}:${choice.revision ?? "initial"}`,
        at: new Date(),
      });
      return true;
    }),
  );
}
