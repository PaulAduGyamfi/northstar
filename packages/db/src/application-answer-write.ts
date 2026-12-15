import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { readApplicationAnswerDrafts } from "./answer-draft-write.js";
import { withdrawApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { domainEvent } from "./schema.js";

// A session user's explicit confirmation, scoped to the exact form question. A source request
// remains attached when a generated draft was shown: confirming it never claims authorship.
export type SavedApplicationAnswer = {
  answerId: string;
  fieldName: string;
  canonicalId: string;
  question: string;
  text: string;
};

export async function readSavedApplicationAnswers(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<SavedApplicationAnswer[]> {
  const result = (await db.execute(sql`
    select distinct on (field_name) id as "answerId", field_name as "fieldName",
      canonical_id as "canonicalId", question, answer_text as text
    from application_answer
    where candidate_id = ${candidateId} and application_id = ${applicationId}
    order by field_name, position desc
  `)) as unknown as { rows: SavedApplicationAnswer[] };
  return result.rows;
}

export async function saveApplicationAnswer(
  db: Db,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    fieldName: string;
    canonicalId: string;
    question: string;
    text: string;
    draftCanonicalId: string;
    requestId?: string | undefined;
  },
): Promise<SavedApplicationAnswer | null> {
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    const locked = (await tx.execute(sql`select id from application
      where id = ${input.applicationId} and candidate_id = ${input.candidateId}
        and status in ('queued', 'package_ready', 'needs_human') for no key update`)) as unknown as {
      rows: unknown[];
    };
    if (locked.rows.length === 0) return null;
    const existing = (
      await readSavedApplicationAnswers(scoped, input.candidateId, input.applicationId)
    ).find((a) => a.fieldName === input.fieldName && a.canonicalId === input.canonicalId);
    if (existing?.text === input.text) return existing;
    const draft = (
      await readApplicationAnswerDrafts(scoped, input.candidateId, input.applicationId)
    ).find((a) => a.canonicalId === input.draftCanonicalId);
    if (draft?.requestId !== input.requestId || draft?.approved) return null;
    if (draft) {
      const withdrawn = await withdrawApproval(scoped, {
        candidateId: input.candidateId,
        requestId: draft.requestId,
        by: "user",
      });
      if (!withdrawn.ok) return null;
    }
    const answerId = randomUUID();
    await tx.execute(sql`insert into application_answer
      (id, candidate_id, application_id, field_name, canonical_id, question, answer_text, source_request_id)
      values (${answerId}, ${input.candidateId}, ${input.applicationId}, ${input.fieldName},
        ${input.canonicalId}, ${input.question}, ${input.text}, ${input.requestId ?? null})`);
    await tx.insert(domainEvent).values({
      id: randomUUID(),
      candidateId: input.candidateId,
      aggregate: `application:${input.applicationId}`,
      type: "answer.approved",
      actor: "user",
      reason: "You saved an answer for this application",
      inputsSummary: "",
      links: [],
      traceId: null,
      payload: { answerId, applicationId: input.applicationId, scope: "application" },
      idempotencyKey: `application-answer:${answerId}`,
      occurredAt: new Date(),
    });
    return (
      (await readSavedApplicationAnswers(scoped, input.candidateId, input.applicationId)).find(
        (a) => a.answerId === answerId,
      ) ?? null
    );
  });
}
