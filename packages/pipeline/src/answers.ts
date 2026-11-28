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
  // A call was held back (switch, breaker, spend cap) or failed: the rest wait for a later run.
  stoppedBy: "held_back" | "failed" | null;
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
  input: { applicationId: string; questions: readonly DraftableQuestion[] },
): Promise<DraftReport> {
  const report: DraftReport = {
    off: false,
    filed: 0,
    alreadyDrafted: 0,
    needsHuman: {},
    refused: {},
    stoppedBy: null,
  };
  if (input.questions.length === 0) return report;
  const keys = await ports.keys();
  // One draft per application and question, ever: a rejected or withdrawn one means Paul answers
  // it himself. And none while an open draft elsewhere already answers the question.
  const taken = new Set(
    keys.filter((k) => k.applicationId === input.applicationId || k.open).map((k) => k.canonicalId),
  );
  let evidence: Awaited<ReturnType<AnswerDrafterPorts["evidence"]>> | null = null;
  let calls = 0;
  for (const q of input.questions) {
    const kind = narrativeKindOf(q.canonicalId);
    if (kind === null) continue;
    if (taken.has(q.canonicalId)) {
      report.alreadyDrafted += 1;
      continue;
    }
    if (calls >= MAX_DRAFTS_PER_RUN) break;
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
      continue;
    }
    // A draft with questions for Paul is too thin to bank as it is: he answers it himself.
    if (result.draft.followUps.length > 0) {
      count(report.needsHuman, "follow_ups");
      continue;
    }
    const kinds = new Map(evidence.items.map((i) => [i.id, i.kind]));
    const cited = new Set(result.draft.sentences.flatMap((s) => s.cites.map((c) => c.id)));
    const ofKind = (k: "story" | "atom") => [...cited].filter((id) => kinds.get(id) === k).sort();
    const filed = await ports.file({
      answerId: answerIdFor(input.applicationId, q.canonicalId),
      applicationId: input.applicationId,
      fieldName: q.fieldName,
      canonicalId: q.canonicalId,
      kind,
      shortText: answerText(result.draft),
      longText: null,
      confidence: q.confidence,
      storyIds: ofKind("story"),
      atomIds: ofKind("atom"),
    });
    if (!filed.ok) {
      count(report.refused, filed.error.kind);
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
