import { randomUUID } from "node:crypto";
import {
  AnswerDraft,
  answerText,
  atomEvidence,
  type CandidateId,
  type Result,
  storyEvidence,
  validateAnswerDraft,
} from "@northstar/domain";
import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { answerDraft } from "./answer-draft-schema.js";
import { type BankKind, type DraftKind, FIELD_ANSWER_ID } from "./answer-schema.js";
import { answerContentSha256, type SaveAnswerError, saveApprovedAnswer } from "./answer-write.js";
import { readSavedApplicationAnswers } from "./application-answer-write.js";
import { approvalRequest } from "./approval-schema.js";
import {
  decideApprovals,
  type RequestError,
  type RequestResult,
  requestApprovalIfEligible,
  requestTypedAnswer,
  withdrawApproval,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { experienceAtom, profileSource } from "./profile-schema.js";
import { story } from "./story-schema.js";

// Answer drafts filed with the Approval Gate (NS-281 slice 3, ANS-004, ANS-005): a drafted answer
// for a narrative form question enters the `answer` Gate; a grounded draft may use Paul's optional
// rule, while the rest wait for him. Once approved the stored draft is banked through
// saveApprovedAnswer (ANS-006). Nothing here drafts or submits.
// The texts are drafted from Paul's stories and atoms: never in an event, span or error.

export type AnswerDraftInput = {
  candidateId: CandidateId;
  // Chosen by the caller: the request's subject is `answer:<answerId>`, the banked answer's id.
  answerId: string;
  applicationId: string;
  fieldName: string;
  canonicalId: string;
  kind: DraftKind;
  // The employer's question, for a `this_application` answer only (NS-374 item 10): shown to Paul
  // in To approve, and covered by the Gate's hash. Untrusted text.
  question?: string | null;
  shortText: string;
  longText: string | null;
  confidence: number;
  storyIds: readonly string[];
  atomIds: readonly string[];
  // A model draft's exact sentence/citation structure. Absent on older drafts and Paul-typed
  // answers, which always wait for manual approval.
  grounding?: AnswerDraft;
};

const Uuid = z.uuid();
const NO_CONTROL = /^[^\p{Cc}]*$/u;
// A `this_application` answer names its form field (FIELD_ANSWER_ID) and carries the question;
// every other kind names a catalog question and carries none.
const DraftShape = z
  .object({
    answerId: Uuid,
    applicationId: Uuid,
    fieldName: z.string().min(1).max(200).regex(NO_CONTROL),
    canonicalId: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    kind: z.enum(["reusable_narrative", "company_specific", "this_application"]),
    question: z.string().trim().min(1).max(1000).regex(NO_CONTROL).nullish(),
    shortText: z.string().trim().min(1).max(5000),
    longText: z.string().trim().min(1).max(10000).nullable(),
    confidence: z.number().min(0).max(1),
    storyIds: z.array(Uuid).max(50),
    atomIds: z.array(Uuid).max(50),
    grounding: AnswerDraft.optional(),
  })
  .refine((d) => (d.kind === "this_application") === (d.question != null), { path: ["question"] })
  .refine((d) => (d.kind === "this_application") === FIELD_ANSWER_ID.test(d.canonicalId), {
    path: ["canonicalId"],
  });

export type FiledAnswer = RequestResult & { stored: boolean };

// The Gate's hash (answerContentSha256) covers what is banked as the answer: its question, kind,
// texts and application. The citations and confidence are fixed by this row instead, which is
// append-only, one per request, and the only thing bankApprovedAnswer reads. A new draft for the
// same question (after a rejection, say) needs a new answer id: the answer id is unique here.
// Files the draft with the Gate and stores it, in one transaction: Paul's Queue never holds an
// answer request with nothing to show. The request carries no policy facts; eligibility comes
// from rechecking the stored evidence below. Filing the same draft again stores nothing.
export function fileAnswerDraft(
  db: Db,
  input: AnswerDraftInput,
): Promise<{ ok: true; value: FiledAnswer } | { ok: false; error: RequestError }> {
  // AlreadyWaiting comes only from a typed answer (byPaul), never from here.
  return fileDraft(db, input, false) as Promise<
    { ok: true; value: FiledAnswer } | { ok: false; error: RequestError }
  >;
}

// The worker's earlier validation is advisory. The Gate repeats it using stored evidence inside
// the filing transaction, so stale stories or a superseded resume cannot earn policy approval.
// Missing structure on an older draft leaves it in the manual queue.
async function groundedInCurrentEvidence(
  db: Db,
  candidateId: CandidateId,
  d: z.infer<typeof DraftShape>,
): Promise<boolean> {
  const grounding = d.grounding;
  if (grounding?.followUps.length !== 0 || d.longText !== null) return false;
  if (answerText(grounding) !== d.shortText) return false;
  const cites = grounding.sentences.flatMap((sentence) => sentence.cites.map((cite) => cite.id));
  if (cites.length === 0) return false;

  const stories = [...new Set(d.storyIds)];
  const atoms = [...new Set(d.atomIds)];
  if (atoms.length > 0) {
    // A resume import supersedes its old source in place. Keep the current source stable through
    // the policy decision and draft insert, so that decision cannot cite a just-stale line.
    await db.execute(sql`select id from profile_source
      where candidate_id = ${candidateId} and kind = 'resume' and superseded_at is null
      for share`);
  }
  const evidence = [
    ...(stories.length === 0
      ? []
      : await db
          .select({
            id: story.id,
            title: story.title,
            situation: story.situation,
            task: story.task,
            action: story.action,
            result: story.result,
          })
          .from(story)
          .where(
            and(
              eq(story.candidateId, candidateId),
              eq(story.status, "approved"),
              inArray(story.id, stories),
            ),
          )
    ).map(storyEvidence),
    ...(atoms.length === 0
      ? []
      : await db
          .select({ id: experienceAtom.id, sourceQuote: experienceAtom.sourceQuote })
          .from(experienceAtom)
          .innerJoin(profileSource, eq(experienceAtom.sourceId, profileSource.id))
          .where(
            and(
              eq(experienceAtom.candidateId, candidateId),
              eq(profileSource.candidateId, candidateId),
              eq(profileSource.kind, "resume"),
              isNull(profileSource.supersededAt),
              inArray(experienceAtom.id, atoms),
            ),
          )
    ).map(atomEvidence),
  ];
  const found = new Set(evidence.map((item) => item.id));
  if (found.size !== stories.length + atoms.length) return false;
  if (cites.some((id) => !found.has(id))) return false;
  if (stories.some((id) => !cites.includes(id)) || atoms.some((id) => !cites.includes(id))) {
    return false;
  }
  if (!validateAnswerDraft(grounding, evidence, null).ok) return false;
  // The database's own rule (answer_grounding_ok, migration 0138), over exactly what is stored:
  // the commit-time check runs the same function, so a draft this code passes but the database
  // would refuse (a trailing line break, a ligature NFKC folds) waits for Paul instead of rolling
  // the whole filing back.
  const held = (await db.execute(sql`
    select answer_grounding_ok(
      ${candidateId}, ${JSON.stringify(grounding)}::jsonb, ${JSON.stringify(stories)}::jsonb,
      ${JSON.stringify(atoms)}::jsonb, ${d.shortText}, ${d.longText}
    ) as ok`)) as unknown as { rows: { ok: boolean }[] };
  return held.rows[0]?.ok === true;
}

export type TypedAnswerInput = {
  candidateId: CandidateId;
  applicationId: string;
  fieldName: string;
  canonicalId: string;
  kind: DraftKind;
  // The employer's question, for a `this_application` answer only (NS-374 item 10).
  question?: string | null;
  confidence: number;
  text: string;
};

// An answer Paul typed himself for a question an application stopped at (NS-341). The same row and
// Gate request as a drafted answer, under a fresh bank id, citing nothing: the words are his own,
// and the request is filed as `user` (requestTypedAnswer) so the Queue says so. It still waits for
// his approval in To approve, and only that approval banks it.
export function fileTypedAnswer(
  db: Db,
  input: TypedAnswerInput,
): Promise<{ ok: true; value: FiledAnswer } | { ok: false; error: TypedAnswerError }> {
  return fileDraft(
    db,
    {
      candidateId: input.candidateId,
      answerId: randomUUID(),
      applicationId: input.applicationId,
      fieldName: input.fieldName,
      canonicalId: input.canonicalId,
      kind: input.kind,
      question: input.question ?? null,
      shortText: input.text,
      longText: null,
      confidence: input.confidence,
      storyIds: [],
      atomIds: [],
      grounding: undefined,
    },
    true,
  );
}

// A typed answer is refused while another answer for the same application and question is open
// (not rejected or withdrawn): two saves at once, or one racing a drafted answer, file one request.
export type TypedAnswerError = RequestError | { kind: "AlreadyWaiting" };

async function fileDraft(
  db: Db,
  input: AnswerDraftInput,
  byPaul: boolean,
): Promise<{ ok: true; value: FiledAnswer } | { ok: false; error: TypedAnswerError }> {
  const parsed = DraftShape.safeParse(input);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))];
    return { ok: false, error: { kind: "InvalidRequest", fields } };
  }
  const d = parsed.data;
  const question = d.question ?? null;
  const sha = answerContentSha256({
    canonicalId: d.canonicalId,
    kind: d.kind,
    shortText: d.shortText,
    longText: d.longText,
    applicationId: d.applicationId,
    question,
  });
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    // Under the application's row lock, taken before anything is inserted (whose foreign keys
    // would hold a key-share lock that FOR UPDATE then waits on), so two saves count one after
    // another. NO KEY UPDATE serializes them without conflicting with those key-share locks.
    const locked = (await tx.execute(sql`
      select status from application
      where id = ${d.applicationId} and candidate_id = ${input.candidateId}
      for no key update`)) as unknown as { rows: { status: string }[] };
    // A withdrawn application (Paul removed it from his queue, NS-405, or its posting closed)
    // never gets a new draft from Northstar: one that finished after the removal would wait in To
    // approve for a job that is gone. Paul's own words still file (an edit of a reusable answer
    // Remove left waiting, so he can bank it).
    if (!byPaul && locked.rows[0]?.status === "withdrawn") {
      return {
        ok: false as const,
        error: { kind: "InvalidRequest" as const, fields: ["applicationId"] },
      };
    }
    if (byPaul) {
      if (await openAnswerFor(scoped, input.candidateId, d.applicationId, d.canonicalId)) {
        return { ok: false as const, error: { kind: "AlreadyWaiting" as const } };
      }
    }
    const request = {
      candidateId: input.candidateId,
      subject: `answer:${d.answerId}`,
      contentSha256: sha,
      idempotencyKey: `answer:${d.answerId}:${sha}`,
    };
    let eligible = false;
    // An answer for this application only is never rule-approved: it answers an employer's own
    // question no catalog question matches, so Paul reads every one (NS-374 item 10).
    if (!byPaul && d.grounding && d.kind !== "this_application") {
      try {
        // A failed evidence read rolls back only this savepoint; filing can still wait for Paul.
        eligible = await scoped.transaction((gate) =>
          groundedInCurrentEvidence(gate as unknown as Db, input.candidateId, d),
        );
      } catch {
        eligible = false;
      }
    }
    const filed = byPaul
      ? await requestTypedAnswer(scoped, request)
      : await requestApprovalIfEligible(
          scoped,
          { ...request, kind: "answer", facts: null, actor: "system" },
          eligible ? "answer" : null,
        );
    if (!filed.ok) return filed;
    let stored: boolean;
    try {
      const inserted = await scoped
        .insert(answerDraft)
        .values({
          candidateId: input.candidateId,
          requestId: filed.value.requestId,
          answerId: d.answerId,
          applicationId: d.applicationId,
          fieldName: d.fieldName,
          canonicalId: d.canonicalId,
          kind: d.kind,
          question,
          shortText: d.shortText,
          longText: d.longText,
          confidence: d.confidence,
          storyIds: [...new Set(d.storyIds)],
          atomIds: [...new Set(d.atomIds)],
          grounding: d.grounding ?? null,
          contentSha256: sha,
        })
        .onConflictDoNothing({ target: answerDraft.requestId })
        .returning({ id: answerDraft.id });
      stored = inserted.length > 0;
    } catch {
      // A fresh error with no cause: the driver's message lists the insert's parameters, which
      // hold the answer's text.
      throw new Error("answer_draft insert failed");
    }
    return { ok: true as const, value: { ...filed.value, stored } };
  });
}

// Whether an answer for this application and question is open: filed and not rejected (undone
// rejections aside) or withdrawn. The same reading as readAnswerDraftKeys' `open`.
async function openAnswerFor(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
  canonicalId: string,
): Promise<boolean> {
  const result = (await db.execute(sql`
    select 1 from answer_draft ad
    where ad.candidate_id = ${candidateId}
      and ad.application_id = ${applicationId}
      and ad.canonical_id = ${canonicalId}
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = ad.request_id and w.candidate_id = ad.candidate_id)
      and not exists (
        select 1 from approval_decision d
        where d.request_id = ad.request_id and d.candidate_id = ad.candidate_id
          and d.decision = 'rejected'
          and not exists (select 1 from approval_undo u where u.decision_id = d.id))
    limit 1
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

export type StoredAnswerDraft = {
  requestId: string;
  answerId: string;
  applicationId: string;
  fieldName: string;
  canonicalId: string;
  kind: DraftKind;
  // The employer's question, for a `this_application` answer only (NS-374 item 10). Untrusted.
  question: string | null;
  shortText: string;
  longText: string | null;
  confidence: number;
  storyIds: string[];
  atomIds: string[];
  contentSha256: string;
  // NS-341: Paul typed it himself (its request was filed as `user`), so it cites nothing.
  writtenByPaul: boolean;
};

// The stored draft behind one of the candidate's `answer` requests, or null.
export async function readAnswerDraft(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<StoredAnswerDraft | null> {
  if (!Uuid.safeParse(requestId).success) return null;
  const [found] = await db
    .select({ row: answerDraft, actor: approvalRequest.actor })
    .from(answerDraft)
    .innerJoin(approvalRequest, eq(approvalRequest.id, answerDraft.requestId))
    .where(and(eq(answerDraft.candidateId, candidateId), eq(answerDraft.requestId, requestId)));
  if (!found) return null;
  const row = found.row;
  return {
    writtenByPaul: found.actor === "user",
    requestId: row.requestId,
    answerId: row.answerId,
    applicationId: row.applicationId,
    fieldName: row.fieldName,
    canonicalId: row.canonicalId,
    kind: row.kind as DraftKind,
    question: row.question,
    shortText: row.shortText,
    longText: row.longText,
    confidence: row.confidence,
    storyIds: row.storyIds,
    atomIds: row.atomIds,
    contentSha256: row.contentSha256,
  };
}

// The ids among requestIds that are the candidate's `answer` requests with no stored draft (NS-281
// slice 3b): the Queue never lets Paul approve one, since there is nothing behind it to show or bank.
export async function missingAnswerDrafts(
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
        eq(approvalRequest.kind, "answer"),
        inArray(approvalRequest.id, [...requestIds]),
        notExists(
          db
            .select({ one: answerDraft.id })
            .from(answerDraft)
            .where(eq(answerDraft.requestId, approvalRequest.id)),
        ),
      ),
    );
  return rows.map((r) => r.id);
}

// Which of the given request ids are the candidate's answer requests (#794 audit M1): the API
// approves an answer only once it served its text to Paul. Read-only, ids only.
export async function answerRequestIds(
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
        eq(approvalRequest.kind, "answer"),
        inArray(approvalRequest.id, [...requestIds]),
      ),
    );
  return rows.map((r) => r.id);
}

export type AnswerDraftKey = { applicationId: string; canonicalId: string; open: boolean };

type KeyRow = { application_id: string; canonical_id: string; open: boolean };

// Every answer draft the candidate has filed, as its application and canonical question, with
// whether it is still open (NS-281 slice 3c): its request isn't withdrawn and no decision on it is
// a live rejection. A drafter reads it so it never files a second draft for an application's
// question, nor one for a question an open draft already answers. Ids only.
export async function readAnswerDraftKeys(
  db: Db,
  candidateId: CandidateId,
): Promise<AnswerDraftKey[]> {
  const result = (await db.execute(sql`
    select ad.application_id, ad.canonical_id,
      (
        not exists (
          select 1 from approval_withdrawal w
          where w.request_id = ad.request_id and w.candidate_id = ad.candidate_id
        )
        and not exists (
          select 1 from approval_decision d
          where d.request_id = ad.request_id and d.candidate_id = ad.candidate_id
            and d.decision = 'rejected'
            and not exists (select 1 from approval_undo u where u.decision_id = d.id)
        )
      ) as open
    from answer_draft ad
    where ad.candidate_id = ${candidateId}
    order by ad.created_at, ad.id
  `)) as unknown as { rows: KeyRow[] };
  return result.rows.map((r) => ({
    applicationId: r.application_id,
    canonicalId: r.canonical_id,
    open: r.open,
  }));
}

// Session callers scope this to one application. A decided answer remains visible until
// preparation picks it up, but can no longer be changed from the answer box.
export async function readApplicationAnswerDrafts(db: Db, candidateId: CandidateId, id: string) {
  const result = (await db.execute(sql`
    select distinct on (ad.canonical_id) ad.canonical_id as "canonicalId",
      ad.request_id as "requestId", ad.short_text as text, (d.id is not null) as approved,
      d.id as "decisionId", d.effective_at as "effectiveAt",
      coalesce(d.effective_at <= northstar_gate_now(), false) as effective
    from answer_draft ad
    left join approval_decision d on d.request_id = ad.request_id
      and not exists (select 1 from approval_undo u where u.decision_id = d.id)
    where ad.candidate_id = ${candidateId} and ad.application_id = ${id}
      and (d.id is null or d.decision = 'approved')
      and not exists (select 1 from approval_withdrawal w where w.request_id = ad.request_id)
    order by ad.canonical_id, ad.created_at desc, ad.id desc
  `)) as unknown as {
    rows: {
      canonicalId: string;
      requestId: string;
      text: string;
      approved: boolean;
      decisionId: string | null;
      effectiveAt: Date | string | null;
      effective: boolean;
    }[];
  };
  return result.rows.map((draft) => ({
    ...draft,
    effectiveAt: draft.effectiveAt === null ? null : new Date(draft.effectiveAt),
  }));
}

class AnswerReviewConflict extends Error {}

// Approve the exact draft or replace it with Paul's wording and approve that in one transaction.
export async function reviewApplicationAnswer(
  db: Db,
  input: TypedAnswerInput & { requestId?: string | undefined },
): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      const scoped = tx as unknown as Db;
      await tx.execute(sql`select 1 from application
        where id = ${input.applicationId} and candidate_id = ${input.candidateId} for no key update`);
      const current = (
        await readApplicationAnswerDrafts(scoped, input.candidateId, input.applicationId)
      ).find((draft) => draft.canonicalId === input.canonicalId);
      if (current?.requestId !== input.requestId) return false;
      if (current?.approved) return current.text === input.text;
      let requestId = current?.requestId;
      if (!current || current.text !== input.text) {
        if (current) {
          await tx.execute(
            sql`select 1 from approval_request where id = ${current.requestId} for update`,
          );
          const fresh = (
            await readApplicationAnswerDrafts(scoped, input.candidateId, input.applicationId)
          ).find((draft) => draft.requestId === current.requestId);
          if (!fresh || fresh.approved) return false;
          const withdrawn = await withdrawApproval(scoped, {
            candidateId: input.candidateId,
            requestId: current.requestId,
            by: "user",
          });
          if (!withdrawn.ok) return false;
        }
        const filed = await fileTypedAnswer(scoped, input);
        if (!filed.ok) throw new AnswerReviewConflict();
        requestId = filed.value.requestId;
      }
      if (!requestId) return false;
      const decision = await decideApprovals(scoped, {
        candidateId: input.candidateId,
        requestIds: [requestId],
        decision: "approve",
      });
      if (!decision.ok || !decision.value[0]?.result.ok) throw new AnswerReviewConflict();
      return true;
    });
  } catch (error) {
    if (error instanceof AnswerReviewConflict) return false;
    throw error;
  }
}

export type EditAnswerError =
  | { kind: "NotFound" }
  | { kind: "NotPending" }
  | { kind: "Unchanged" }
  // The Gate refused the edited text's shape: nothing changed, and it isn't a "gone" answer.
  | { kind: "Refused" };

// Rolls an answer edit back with its refusal: thrown inside the transaction, caught outside it.
class EditAnswerRollback extends Error {
  constructor(readonly error: EditAnswerError) {
    super("answer edit rolled back");
  }
}

// Paul edits a waiting answer from To approve (NS-203 slice 6, APR-002), by #710's lighter rule: in
// one transaction, under the application's row lock, the waiting request is withdrawn by him and
// his wording is filed as his own typed answer (fileTypedAnswer: a fresh answer id, citing nothing,
// filed as `user`, so no rule ever approves it). Unlike reviewApplicationAnswer it approves nothing:
// the edited answer waits in To approve for his OK. A new subject, so no approval_edit row.
export async function editAnswerDraft(
  db: Db,
  input: { candidateId: CandidateId; requestId: string; text: string },
): Promise<Result<{ requestId: string }, EditAnswerError>> {
  const text = input.text.trim();
  const draft = await readAnswerDraft(db, input.candidateId, input.requestId);
  if (!draft) return { ok: false, error: { kind: "NotFound" } };
  if (text === draft.shortText) return { ok: false, error: { kind: "Unchanged" } };
  try {
    return await db.transaction(async (tx) => {
      const scoped = tx as unknown as Db;
      // The application's lock first, as fileTypedAnswer takes it, then the request's: a decision
      // landing meanwhile waits on the request row and finds it withdrawn.
      await tx.execute(sql`select 1 from application
        where id = ${draft.applicationId} and candidate_id = ${input.candidateId}
        for no key update`);
      await tx.execute(
        sql`select 1 from approval_request where id = ${draft.requestId} for update`,
      );
      if (!(await stillPending(scoped, input.candidateId, draft.requestId))) {
        return { ok: false as const, error: { kind: "NotPending" as const } };
      }
      const withdrawn = await withdrawApproval(scoped, {
        candidateId: input.candidateId,
        requestId: draft.requestId,
        by: "user",
      });
      if (!withdrawn.ok) throw new EditAnswerRollback({ kind: "NotPending" });
      const filed = await fileTypedAnswer(scoped, {
        candidateId: input.candidateId,
        applicationId: draft.applicationId,
        fieldName: draft.fieldName,
        canonicalId: draft.canonicalId,
        kind: draft.kind,
        question: draft.question,
        confidence: draft.confidence,
        text,
      });
      // Another answer for the question opened meanwhile, or the Gate refused the text: nothing of
      // the edit stays, the withdrawal included.
      if (!filed.ok) {
        throw new EditAnswerRollback({
          kind: filed.error.kind === "InvalidRequest" ? "Refused" : "NotPending",
        });
      }
      return { ok: true as const, value: { requestId: filed.value.requestId } };
    });
  } catch (error) {
    if (error instanceof EditAnswerRollback) return { ok: false, error: error.error };
    throw error;
  }
}

// The candidate's request has no live decision (none, or only undone ones) and no withdrawal: the
// same rule as approval-write.ts's isWithdrawn and liveDecision. Change them together.
async function stillPending(db: Db, candidateId: CandidateId, requestId: string) {
  const result = (await db.execute(sql`
    select 1 from approval_request r
    where r.id = ${requestId} and r.candidate_id = ${candidateId}
      and not exists (select 1 from approval_withdrawal w where w.request_id = r.id)
      and not exists (
        select 1 from approval_decision d
        where d.request_id = r.id
          and not exists (select 1 from approval_undo u where u.decision_id = d.id))
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

// At most this many approved drafts a run, newest first.
export const APPROVED_ANSWER_LIMIT = 50;

export type ApprovedAnswerDraft = { requestId: string; decisionId: string };

type Row = { request_id: string; decision_id: string };

// The answer drafts Paul approved that aren't banked yet, by readApprovedReplies' rule: the newest
// live decision is an approval past its undo window by the Gate's clock, not undone, the request
// not withdrawn, and no bank answer under the draft's answer id. Ids only.
export async function readApprovedAnswerDrafts(
  db: Db,
  candidateId: CandidateId,
): Promise<ApprovedAnswerDraft[]> {
  const result = (await db.execute(sql`
    select ad.request_id, d.id as decision_id
    from answer_draft ad
    join approval_request r
      on r.id = ad.request_id and r.candidate_id = ad.candidate_id and r.kind = 'answer'
    join lateral (
      select d.id, d.decision, d.effective_at
      from approval_decision d
      where d.request_id = r.id and d.candidate_id = r.candidate_id
        and d.effective_at <= northstar_gate_now()
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      order by d.effective_at desc
      limit 1
    ) d on true
    where ad.candidate_id = ${candidateId}
      and d.decision = 'approved'
      -- An answer for one application only is never banked (NS-374 item 10).
      and ad.kind <> 'this_application'
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = r.id and w.candidate_id = r.candidate_id
      )
      -- Already banked: the bank answer's id is the draft's answer id.
      and not exists (
        select 1 from bank_answer b
        where b.id = ad.answer_id and b.candidate_id = ad.candidate_id
      )
    order by d.effective_at desc, ad.request_id
    limit ${APPROVED_ANSWER_LIMIT}
  `)) as unknown as { rows: Row[] };
  return result.rows.map((row) => ({ requestId: row.request_id, decisionId: row.decision_id }));
}

// One approved answer for this application only (NS-374 item 10), for assembly to fill its field.
export type FieldAnswer = {
  fieldName: string;
  canonicalId: string;
  // The employer's question it was approved for: assembly uses it only while the form still asks
  // exactly that.
  question: string;
  text: string;
  answerId: string;
};

// The application's `this_application` answers Paul approved: the newest live decision on each is
// an approval past its undo window by the Gate's clock, not undone, the request not withdrawn. The
// newest such answer per field. Read-only; the candidate's own application only.
export async function readFieldAnswers(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<FieldAnswer[]> {
  if (!Uuid.safeParse(applicationId).success) return [];
  const result = (await db.execute(sql`
    select distinct on (ad.field_name)
      ad.field_name, ad.canonical_id, ad.question, ad.short_text, ad.answer_id
    from answer_draft ad
    join approval_request r
      on r.id = ad.request_id and r.candidate_id = ad.candidate_id and r.kind = 'answer'
    join lateral (
      select d.decision, d.effective_at
      from approval_decision d
      where d.request_id = r.id and d.candidate_id = r.candidate_id
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
      order by d.effective_at desc
      limit 1
    ) d on true
    where ad.candidate_id = ${candidateId}
      and ad.application_id = ${applicationId}
      and ad.kind = 'this_application'
      and d.decision = 'approved'
      and d.effective_at <= northstar_gate_now()
      and not exists (
        select 1 from approval_withdrawal w
        where w.request_id = r.id and w.candidate_id = r.candidate_id
      )
    order by ad.field_name, d.effective_at desc, ad.request_id
  `)) as unknown as {
    rows: {
      field_name: string;
      canonical_id: string;
      question: string;
      short_text: string;
      answer_id: string;
    }[];
  };
  const saved = await readSavedApplicationAnswers(db, candidateId, applicationId);
  return [
    ...saved,
    ...result.rows
      .filter((row) => !saved.some((a) => a.fieldName === row.field_name))
      .map((row) => ({
        fieldName: row.field_name,
        canonicalId: row.canonical_id,
        question: row.question,
        text: row.short_text,
        answerId: row.answer_id,
      })),
  ];
}

// NotBankable: an answer for one application only (NS-374 item 10), which is never banked.
export type BankDraftError = { kind: "NotFound" } | { kind: "NotBankable" } | SaveAnswerError;

// Banks one approved draft: the stored row is what Paul approved (its hash is the request's, by
// the foreign key), and saveApprovedAnswer verifies the approval again at the moment it stores.
// Banking it again stores nothing (`saved: false`).
export async function bankApprovedAnswer(
  db: Db,
  input: { candidateId: CandidateId; requestId: string; decisionId: string },
): Promise<Result<{ answerId: string; version: number; saved: boolean }, BankDraftError>> {
  const draft = await readAnswerDraft(db, input.candidateId, input.requestId);
  if (draft === null) return { ok: false, error: { kind: "NotFound" } };
  if (draft.kind === "this_application") return { ok: false, error: { kind: "NotBankable" } };
  const kind: BankKind = draft.kind;
  try {
    return await saveApprovedAnswer(db, {
      candidateId: input.candidateId,
      answerId: draft.answerId,
      kind,
      canonicalId: draft.canonicalId,
      shortText: draft.shortText,
      longText: draft.longText,
      decisionId: input.decisionId,
      applicationId: draft.applicationId,
      // Paul approves the draft as filed; an edit would be a new request (NS-203).
      edited: false,
      confidence: draft.confidence,
      storyIds: draft.storyIds,
      atomIds: draft.atomIds,
      traceId: null,
    });
  } catch {
    // A fresh error with no cause: a driver error (a race on the bank answer's id, say) lists the
    // insert's parameters, which hold the answer's text.
    throw new Error("bank_answer save failed");
  }
}
