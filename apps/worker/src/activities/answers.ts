import type { CandidateId } from "@northstar/domain";
import {
  type AnswerDrafterPorts,
  answerIdFor,
  type DraftableQuestion,
  type DraftReport,
  draftMissingAnswers,
} from "@northstar/pipeline";

// The job pipeline's answer-draft step (NS-281 slice 3c-2, ANS-004/005): when the package step
// stops for Paul at questions the bank can't answer yet, draft each through the `answer-draft`
// route and file it with the Gate (never auto-approved; packages/pipeline's answers.ts). This adds
// what one call of draftMissingAnswers can't know:
// - a cap on the route's model calls per UTC day, across every application and run;
// - a `pipeline.answer_draft` dead letter for each question drafting gave up on, so a question
//   Paul has to answer himself is passed over until he sends it back with Retry, instead of being
//   drafted again every day.
// Ids and reason codes only: the question's words and the draft never reach a letter.

// The answer-draft route's name, as the gateway records its spend.
export const ANSWER_DRAFT_ROUTE = "answer-draft";
// At most this many answer-draft model calls a UTC day (each one Paul then reads in his Queue).
export const MAX_ANSWER_DRAFT_CALLS_PER_DAY = 10;
const LETTER_KIND = "pipeline.answer_draft";

export type AnswerDraftStepPorts = {
  // The route's model calls the gateway recorded today (countRouteCallsToday).
  callsToday: (candidateId: CandidateId) => Promise<number>;
  // Every pipeline.answer_draft letter with Paul's resolution (readDeadLetterKeys), oldest first.
  letters: (
    candidateId: CandidateId,
  ) => Promise<{ idempotencyKey: string; action: "retry" | "skip" | "hand_off" | null }[]>;
  recordLetter: (letter: {
    candidateId: CandidateId;
    applicationId: string;
    reasonCode: string;
    idempotencyKey: string;
  }) => Promise<void>;
  drafter: (candidateId: CandidateId) => AnswerDrafterPorts;
};

// Per answer id: whether to pass it over (its newest letter isn't a Retry) and how many letters it
// has, so the next one gets its own key.
export function letterState(
  rows: readonly { idempotencyKey: string; action: "retry" | "skip" | "hand_off" | null }[],
): { passOver: Set<string>; count: Map<string, number> } {
  const newest = new Map<string, string | null>();
  const count = new Map<string, number>();
  const prefix = `${LETTER_KIND}:`;
  for (const row of rows) {
    if (!row.idempotencyKey.startsWith(prefix)) continue;
    const answerId = row.idempotencyKey.slice(prefix.length).split(":")[0];
    if (!answerId) continue;
    newest.set(answerId, row.action);
    count.set(answerId, (count.get(answerId) ?? 0) + 1);
  }
  const passOver = new Set([...newest].filter(([, a]) => a !== "retry").map(([id]) => id));
  return { passOver, count };
}

export type AnswerStepReport =
  | { kind: "nothing_to_draft" }
  | { kind: "daily_cap_reached" }
  | { kind: "drafted"; report: DraftReport };

export async function runAnswerDrafts(
  ports: AnswerDraftStepPorts,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    questions: readonly DraftableQuestion[];
  },
): Promise<AnswerStepReport> {
  const { candidateId, applicationId } = input;
  const letters = letterState(await ports.letters(candidateId));
  const questions = input.questions.filter(
    (q) => !letters.passOver.has(answerIdFor(applicationId, q.canonicalId)),
  );
  if (questions.length === 0) return { kind: "nothing_to_draft" };
  const left = MAX_ANSWER_DRAFT_CALLS_PER_DAY - (await ports.callsToday(candidateId));
  if (left <= 0) return { kind: "daily_cap_reached" };
  const report = await draftMissingAnswers(ports.drafter(candidateId), {
    applicationId,
    questions,
    maxCalls: left,
  });
  for (const gave of report.gaveUp) {
    const n = (letters.count.get(gave.answerId) ?? 0) + 1;
    await ports.recordLetter({
      candidateId,
      applicationId,
      reasonCode: gave.reason,
      idempotencyKey: `${LETTER_KIND}:${gave.answerId}:${n}`,
    });
  }
  return { kind: "drafted", report };
}

// The `pipeline.answers_draft` span's attributes (OBS-001): the outcome, counts and reason codes
// only, never a question, an answer or an id beyond the run's own.
export function draftSpanAttributes(result: AnswerStepReport): Record<string, string | number> {
  if (result.kind !== "drafted") return { "northstar.answers.outcome": result.kind };
  const r = result.report;
  const sum = (record: Record<string, number>) => Object.values(record).reduce((a, b) => a + b, 0);
  return {
    "northstar.answers.outcome": r.off ? "off" : (r.stoppedBy ?? "drafted"),
    "northstar.answers.filed": r.filed,
    "northstar.answers.already_drafted": r.alreadyDrafted,
    "northstar.answers.needs_human": sum(r.needsHuman),
    "northstar.answers.refused": sum(r.refused),
    "northstar.answers.gave_up": r.gaveUp.length,
    "northstar.answers.reasons": [...new Set(r.gaveUp.map((g) => g.reason))].sort().join(","),
  };
}

// The `pipeline.answers_bank` span's attributes: counts and refusal kinds only.
export function bankSpanAttributes(report: {
  banked: number;
  refused: Record<string, number>;
  failed: number;
}): Record<string, string | number> {
  return {
    "northstar.answers.banked": report.banked,
    "northstar.answers.bank_refused": Object.values(report.refused).reduce((a, b) => a + b, 0),
    "northstar.answers.bank_refusals": Object.keys(report.refused).sort().join(","),
    "northstar.answers.bank_failed": report.failed,
  };
}
