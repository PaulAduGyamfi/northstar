import { createHash } from "node:crypto";
import {
  answerRequestIds,
  batchAnswers,
  cardRequests,
  type Db,
  decideApprovals,
  editAnswerDraft,
  editPackage,
  editReplyDraft,
  genericPackageSites,
  listPendingApprovals,
  missingAnswerDrafts,
  missingPackages,
  missingReplyDrafts,
  otherDomainReplies,
  outreachRequestIds,
  packagesOfferedByHand,
  packagesWithCoverLetter,
  packagesWithExtraFiles,
  readAnswerDraft,
  readGenericPackageView,
  readGenericTickContext,
  readPackageAnswers,
  readPackageInputs,
  readQueueNames,
  readReplyDraft,
  readRequestFacts,
  readRequestUrgency,
  readUndoableAutoApprovals,
  rewordedPackageRequests,
  routineRequests,
  ruleAnswerReview,
  setAnswerLock,
  tickGenericLaterValues,
  undoDecision,
} from "@northstar/db";
import {
  type CandidateId,
  type LaterPageValue,
  oracleSettingAllowed,
  valueKeyId,
} from "@northstar/domain";
import {
  draftableForApplication,
  type TickableValue,
  tickableLaterAnswers,
  tickableLaterValues,
} from "@northstar/pipeline";
import type { ApprovalPorts } from "./approvals.js";

// The approval queue's ports on the Gate's real write paths (NS-139). The candidate is always the
// server's own, never the request's, and the Gate records every decision here as Paul's.
export function dbApprovalPorts(db: Db, candidateId: () => Promise<CandidateId>): ApprovalPorts {
  return {
    list: async (kind) => listPendingApprovals(db, await candidateId(), kind),
    names: async (requestIds) => readQueueNames(db, await candidateId(), requestIds),
    routine: async (requestIds) => routineRequests(db, await candidateId(), requestIds),
    // The server's candidate comes last, so nothing in the input can ever replace it.
    decide: async (input) => decideApprovals(db, { ...input, candidateId: await candidateId() }),
    undo: async (decisionId) => undoDecision(db, { candidateId: await candidateId(), decisionId }),
    autoApproved: async () => readUndoableAutoApprovals(db, await candidateId()),
    requestFacts: async (requestIds) => readRequestFacts(db, await candidateId(), requestIds),
    urgency: async (requestIds) => readRequestUrgency(db, await candidateId(), requestIds),
    rewordedResumes: async (requestIds) =>
      rewordedPackageRequests(db, await candidateId(), requestIds),
    readReply: async (requestId) => {
      const draft = await readReplyDraft(db, await candidateId(), requestId);
      return draft === null
        ? null
        : {
            to: draft.envelope.to,
            replyToOtherDomain: draft.replyToOtherDomain,
            subject: draft.envelope.subject,
            body: draft.body,
            cites: draft.cites,
            followUps: draft.followUps,
          };
    },
    missingReplies: async (requestIds) => missingReplyDrafts(db, await candidateId(), requestIds),
    otherDomainReplies: async (requestIds) =>
      otherDomainReplies(db, await candidateId(), requestIds),
    cardRequests: async (requestIds) => cardRequests(db, await candidateId(), requestIds),
    // Field by field: the draft's ids and hash never leave this port.
    readAnswer: async (requestId) => {
      const draft = await readAnswerDraft(db, await candidateId(), requestId);
      return draft === null
        ? null
        : {
            canonicalId: draft.canonicalId,
            kind: draft.kind,
            // The employer's question, for an answer for this application only (NS-374 item 10).
            ...(draft.kind === "this_application" ? { question: draft.question } : {}),
            shortText: draft.shortText,
            longText: draft.longText,
            storyCount: draft.storyIds.length,
            atomCount: draft.atomIds.length,
            // Only when true (NS-341): a drafted answer's view is unchanged.
            ...(draft.writtenByPaul ? { writtenByYou: true } : {}),
          };
    },
    missingAnswers: async (requestIds) => missingAnswerDrafts(db, await candidateId(), requestIds),
    answerRequests: async (requestIds) => answerRequestIds(db, await candidateId(), requestIds),
    outreachRequests: async (requestIds) => outreachRequestIds(db, await candidateId(), requestIds),
    missingPackages: async (requestIds) => missingPackages(db, await candidateId(), requestIds),
    // The server's candidate comes last here too.
    editReply: async (input) => editReplyDraft(db, { ...input, candidateId: await candidateId() }),
    answerContext: async (requestId) => {
      const id = await candidateId();
      const draft = await readAnswerDraft(db, id, requestId);
      if (draft === null) return { company: null, maxLength: null, reused: true };
      const inputs = await readPackageInputs(db, id, draft.applicationId);
      // The form's own limit, from the pipeline's reader of the questions it waits on (as typed
      // answers read it); a question no longer listed falls back to the bank's bound.
      const questions = await draftableForApplication(db, {
        candidateId: id,
        applicationId: draft.applicationId,
      });
      const question = questions.find((q) => q.fieldName === draft.fieldName);
      return {
        company: inputs?.companyName ?? null,
        maxLength: question?.maxLength ?? null,
        reused: draft.kind !== "this_application",
      };
    },
    editAnswer: async (input) =>
      editAnswerDraft(db, { ...input, candidateId: await candidateId() }),
    readPackage: async (requestId) => readPackageAnswers(db, await candidateId(), requestId),
    readGenericPackage: async (requestId) =>
      readGenericPackageView(db, await candidateId(), requestId),
    sites: async (requestIds) => genericPackageSites(db, await candidateId(), requestIds),
    // The server's candidate comes last here too.
    editPackage: async (input) => editPackage(db, { ...input, candidateId: await candidateId() }),
    ruleBankedAnswers: async (requestIds) => ruleAnswerReview(db, await candidateId(), requestIds),
    answerLocks: async () => (await batchAnswers(db, await candidateId())).filter((o) => o.locked),
    setAnswerLock: async (input) => setAnswerLock(db, await candidateId(), input),
    coverLetters: async (requestIds) =>
      packagesWithCoverLetter(db, await candidateId(), requestIds),
    tickableLater: async (requestId) =>
      tickableAnswer(await readGenericTickContext(db, await candidateId(), requestId)),
    // Paul's ticks are matched again against what may be ticked now, each by its id and the
    // SHA-256 of the text he saw: a value is never the browser's, and an id no longer offered, or a
    // text that changed since, refuses the whole tick.
    tickLater: async ({ requestId, ticks }) => {
      const tickable = await tickableFor(requestId);
      if (tickable === null) return { ok: false, error: { kind: "NotFound" } };
      const picked = pickTicked(tickable, ticks);
      if (!picked.ok) return picked;
      return tickGenericLaterValues(db, {
        candidateId: await candidateId(),
        requestId,
        values: picked.value,
      });
    },
    extraFiles: async (requestIds) => packagesWithExtraFiles(db, await candidateId(), requestIds),
    offeredByHand: async (requestIds) => packagesOfferedByHand(db, await candidateId(), requestIds),
  };

  async function tickableFor(requestId: string) {
    const context = await readGenericTickContext(db, await candidateId(), requestId);
    return context === null ? null : tickableOf(context);
  }
}

// The most tickable values the API offers at once (the web page reads at most this many).
export const MAX_TICKABLE = 50;

// The tickable list as the API answers it: null with no generic package, nothing once the
// request no longer waits (a tick is an edit, and only a waiting request can be edited), else each
// value's id, question and Paul's own value, with the SHA-256 of that text, which a tick names
// back so the tick takes only the text Paul saw.
export function tickableAnswer(
  context: Awaited<ReturnType<typeof readGenericTickContext>>,
): { id: string; question: string; value: string; sha: string }[] | null {
  if (context === null) return null;
  if (!context.pending) return [];
  // At most MAX_TICKABLE, the page's own limit: a longer list would fail the page's check and
  // show nothing at all. Settings come first, so a long bank never hides one.
  return tickableOf(context)
    .slice(0, MAX_TICKABLE)
    .map((t) => ({
      id: valueKeyId(t.value.key),
      question: t.question,
      value: t.value.value,
      sha: textSha256(t.value.value),
    }));
}

// The SHA-256 of a value's text, lowercase hex: what Paul saw, named back by his tick.
export function textSha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// What may be ticked on a stored generic package now, from Paul's settings read now.
function tickableOf(
  context: NonNullable<Awaited<ReturnType<typeof readGenericTickContext>>>,
): TickableValue[] {
  // Settings first, then banked answers (each with its whole text, slice 3c).
  const bank = new Map(
    context.bank.map((b) => [
      b.canonicalId,
      { shortText: b.shortText, longText: b.longText, answerId: b.answerId, version: b.version },
    ]),
  );
  const settings = tickableLaterValues(
    context.settings,
    context.firstPage,
    context.laterPageValues,
  );
  // An Oracle site's sections answer only the settings `oracleSettingAllowed` names (NS-391 slice
  // 4b) and take no banked answer: the Gate would refuse any other tick, so none is offered.
  if (context.oracle) {
    return settings.filter(
      (t) =>
        t.value.key.source === "setting" &&
        oracleSettingAllowed(t.value.key.field, t.value.key.qualifier, context.companyName),
    );
  }
  return [
    ...settings,
    ...tickableLaterAnswers(bank, context.companyName, context.firstPage, context.laterPageValues),
  ];
}

// The values behind Paul's ticks, matched against what may be ticked now: a value is never the
// browser's. A tick names a value by its id and the SHA-256 of the text he saw, so an id no longer
// offered, or one whose text changed since the page showed it (a newer banked version, a changed
// setting), refuses the whole tick, naming its place only.
export function pickTicked(
  tickable: readonly TickableValue[],
  ticks: readonly { id: string; sha: string }[],
):
  | { ok: true; value: LaterPageValue[] }
  | { ok: false; error: { kind: "InvalidRequest"; fields: string[] } } {
  const byId = new Map(tickable.map((t) => [valueKeyId(t.value.key), t.value]));
  const values = ticks.map((t) => {
    const value = byId.get(t.id);
    return value !== undefined && textSha256(value.value) === t.sha ? value : undefined;
  });
  const refused = values.flatMap((v, i) => (v === undefined ? [`ticks.${i}`] : []));
  if (refused.length > 0) return { ok: false, error: { kind: "InvalidRequest", fields: refused } };
  return { ok: true, value: values.filter((v): v is LaterPageValue => v !== undefined) };
}
