import { createHash } from "node:crypto";
import type {
  AnswerDraftInput,
  AnswerDraftKey,
  ApprovedAnswerDraft,
  BankDraftError,
  FiledAnswer,
  RequestError,
} from "@northstar/db";
import type { Result } from "@northstar/domain";
import {
  answerText,
  type DraftRequest,
  type DraftResult,
  type EvidenceItem,
  narrativeKindOf,
} from "@northstar/profile";
import type { DraftableQuestion } from "./assemble.js";

// Answer drafts for questions the package step couldn't answer (NS-281 slice 3c, ANS-004/005/006):
// plain code over ports. Code picks the questions (draftableQuestions), draftAnswer drafts and
// checks each one, and every draft goes to Paul as its own Gate `answer` request, with no policy
// facts, so nothing is ever auto-approved. Once he approves one, bankApprovedDrafts banks it, and
// the next package round reuses it like any other answer of his. Nothing here submits or sends.

// At most this many model calls a run: the rest wait for a later run.
export const MAX_DRAFTS_PER_RUN = 3;

export type AnswerDrafterPorts = {
  // Every draft already filed (readAnswerDraftKeys).
  keys: () => Promise<AnswerDraftKey[]>;
  // Paul's approved stories and imported atoms, his voice guide and the phrases he avoids.
  evidence: () => Promise<{ items: EvidenceItem[]; voiceGuide: string; avoid: string[] }>;
  // draftAnswer bound to the gateway and the caller's on/off setting.
  draft: (request: DraftRequest) => Promise<DraftResult>;
  // fileAnswerDraft for the caller's candidate.
  file: (
    input: Omit<AnswerDraftInput, "candidateId">,
  ) => Promise<{ ok: true; value: FiledAnswer } | { ok: false; error: RequestError }>;
  // NS-357: whether a thrown draft error is the model refusing this request itself, so asking
  // again gets the same answer. Such a question is given up on (`model_refused`, a letter) and the
  // run stops; any other error stops it with no letter. Absent, every error is the latter.
  isRefusal?: (error: unknown) => boolean;
};

export type DraftReport = {
  // The route is off: nothing was drafted.
  off: boolean;
  filed: number;
  // Already drafted for this application, or answered by an open draft elsewhere.
  alreadyDrafted: number;
  // Drafts that need Paul instead, by reason (draftAnswer's, or `follow_ups`).
  needsHuman: Record<string, number>;
  // Drafts the Gate refused to file, by its error kind.
  refused: Record<string, number>;
  // Each question drafting gave up on, by its answer id (`answerIdFor`) and a reason code (a
  // needs-human reason, `follow_ups`, `model_refused`, `answer_refused` or `file_failed`): codes
  // and ids only, for the caller's dead
  // letters, so a question Paul has to answer isn't drafted again every run.
  gaveUp: { answerId: string; reason: string }[];
  // A call was held back (switch, breaker, spend cap) or failed: the rest wait for a later run.
  // `refused`: the model refused one question's request, which got a letter (NS-357).
  stoppedBy: "held_back" | "failed" | "refused" | null;
};

// The answer's bank id: one per application and question, so a rerun files the same request.
// A version 8 (custom) UUID from the hash, like packageIdFor.
export function answerIdFor(applicationId: string, canonicalId: string): string {
  const hex = createHash("sha256")
    .update(`answer:${applicationId}:${canonicalId}`)
    .digest("hex")
    .slice(0, 32)
    .split("");
  hex[12] = "8";
  hex[16] = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const count = (record: Record<string, number>, key: string) => {
  record[key] = (record[key] ?? 0) + 1;
};

export async function draftMissingAnswers(
  ports: AnswerDrafterPorts,
  input: {
    applicationId: string;
    questions: readonly DraftableQuestion[];
    // The caller's own budget of model calls (what is left of a daily cap, say); never more than
    // MAX_DRAFTS_PER_RUN.
    maxCalls?: number;
  },
): Promise<DraftReport> {
  const maxCalls = Math.max(0, Math.min(MAX_DRAFTS_PER_RUN, input.maxCalls ?? MAX_DRAFTS_PER_RUN));
  const report: DraftReport = {
    off: false,
    filed: 0,
    alreadyDrafted: 0,
    needsHuman: {},
    refused: {},
    gaveUp: [],
    stoppedBy: null,
  };
  if (input.questions.length === 0 || maxCalls === 0) return report;
  const keys = await ports.keys();
  // One draft per application and question, ever: a rejected or withdrawn one means Paul answers
  // it himself. And none while an open draft elsewhere already answers the question.
  // A field answer's id (`field-…`) names a form field, not a question: another application's
  // field of the same name is another question, so only this application's count (NS-374 item 10).
  const taken = new Set(
    keys
      .filter(
        (k) =>
          k.applicationId === input.applicationId ||
          (k.open && !k.canonicalId.startsWith("field-")),
      )
      .map((k) => k.canonicalId),
  );
  let evidence: Awaited<ReturnType<AnswerDrafterPorts["evidence"]>> | null = null;
  let calls = 0;
  for (const q of input.questions) {
    const kind = q.thisApplication === true ? "this_application" : narrativeKindOf(q.canonicalId);
    if (kind === null) continue;
    const answerId = answerIdFor(input.applicationId, q.canonicalId);
    if (taken.has(q.canonicalId)) {
      report.alreadyDrafted += 1;
      continue;
    }
    if (calls >= maxCalls) break;
    evidence ??= await ports.evidence();
    calls += 1;
    let result: DraftResult;
    try {
      result = await ports.draft({
        question: q.question,
        limit: q.maxLength,
        voiceGuide: evidence.voiceGuide,
        avoid: evidence.avoid,
        items: evidence.items,
      });
    } catch (error) {
      // The model refused this request itself (NS-357): asking again tomorrow gets the same
      // answer, so the question is given up on (a letter, passed over until Paul retries it). The
      // run stops there: a refusal caused by what every request shares (the evidence, a bug in
      // how it is built) costs one letter a run, not one per question.
      if (ports.isRefusal?.(error)) {
        count(report.needsHuman, "model_refused");
        report.gaveUp.push({ answerId, reason: "model_refused" });
        report.stoppedBy = "refused";
        break;
      }
      // Held back by the switch, breaker or spend cap, or the model didn't answer: drafting stops
      // for this run and the package step's needs-you line stands. A later run tries again.
      report.stoppedBy =
        error instanceof Error && error.name === "HeldBack" ? "held_back" : "failed";
      break;
    }
    if (result.kind === "off") {
      report.off = true;
      break;
    }
    // Asked once this run, whatever the outcome: a form asking the same question twice gets one
    // call, and one that needs Paul isn't drafted again until a later run.
    taken.add(q.canonicalId);
    if (result.kind === "needs_human") {
      // No evidence to stand on: draftAnswer made no model call, so it doesn't count toward the cap.
      if (result.record === null) calls -= 1;
      count(report.needsHuman, result.reason);
      report.gaveUp.push({ answerId, reason: result.reason });
      continue;
    }
    // A draft with questions for Paul is too thin to bank as it is: he answers it himself.
    if (result.draft.followUps.length > 0) {
      count(report.needsHuman, "follow_ups");
      report.gaveUp.push({ answerId, reason: "follow_ups" });
      continue;
    }
    const kinds = new Map(evidence.items.map((i) => [i.id, i.kind]));
    const cited = new Set(result.draft.sentences.flatMap((s) => s.cites.map((c) => c.id)));
    const ofKind = (k: "story" | "atom") => [...cited].filter((id) => kinds.get(id) === k).sort();
    let filed: Awaited<ReturnType<AnswerDrafterPorts["file"]>>;
    try {
      filed = await ports.file({
        answerId,
        applicationId: input.applicationId,
        fieldName: q.fieldName,
        canonicalId: q.canonicalId,
        kind,
        // The employer's question, stored for Paul to read in To approve (NS-374 item 10).
        ...(q.thisApplication === true ? { question: q.question } : {}),
        shortText: answerText(result.draft),
        longText: null,
        confidence: q.confidence,
        storyIds: ofKind("story"),
        atomIds: ofKind("atom"),
        grounding: result.draft,
      });
    } catch {
      // The model call is paid for: a letter passes this question over, so a failing store never
      // costs another call every run. The error itself may quote the draft: never kept.
      report.gaveUp.push({ answerId, reason: "file_failed" });
      continue;
    }
    // Another run filed this question's request first (its subject is already open): it waits in
    // Paul's Queue, so nothing is lost and nothing needs a letter.
    if (!filed.ok && filed.error.kind === "SubjectAlreadyRequested") {
      taken.add(q.canonicalId);
      report.alreadyDrafted += 1;
      continue;
    }
    if (!filed.ok) {
      count(report.refused, filed.error.kind);
      report.gaveUp.push({ answerId, reason: "answer_refused" });
      continue;
    }
    report.filed += 1;
  }
  return report;
}

export type BankPorts = {
  approved: () => Promise<ApprovedAnswerDraft[]>;
  bank: (
    draft: ApprovedAnswerDraft,
  ) => Promise<Result<{ answerId: string; version: number; saved: boolean }, BankDraftError>>;
};

export type BankReport = { banked: number; refused: Record<string, number>; failed: number };

// Banks every answer draft Paul approved and the bank doesn't hold yet (ANS-006). A refusal or a
// failed store leaves that draft listed, so a later run tries it again; it never stops the rest.
export async function bankApprovedDrafts(ports: BankPorts): Promise<BankReport> {
  const report: BankReport = { banked: 0, refused: {}, failed: 0 };
  for (const draft of await ports.approved()) {
    try {
      const banked = await ports.bank(draft);
      if (banked.ok) {
        if (banked.value.saved) report.banked += 1;
      } else count(report.refused, banked.error.kind);
    } catch {
      report.failed += 1;
    }
  }
  return report;
}
