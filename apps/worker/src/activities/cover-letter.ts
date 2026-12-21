import type { CandidateId } from "@northstar/domain";
import type { CoverLetterDrafterPorts, LetterOutcome } from "@northstar/pipeline";
import { descriptionRequirements } from "@northstar/sources";

// The job pipeline's cover-letter step (NS-390 slice 3): when a package stopped for Paul and its
// form requires a cover letter upload he has no letter for, draft one through the `cover-letter`
// route and store it once for the application. The package then sends it, and Paul reads it in To
// approve before anything goes out (a letter counts `new`, so no rule approves it). This adds what
// one call of draftLetterForApplication can't know:
// - a cap on the route's model calls per UTC day, across every application and run;
// - a `pipeline.cover_letter` dead letter when drafting gives up on an application, so it is passed
//   over until Paul sends it back with Retry, instead of asking the model again every day.
// Ids and reason codes only: the letter and the job's words never reach a letter, span or error.

// The cover-letter route's name, as the gateway records its spend.
export const COVER_LETTER_ROUTE = "cover-letter";
// At most this many cover-letter model calls a UTC day (each letter Paul then reads in To approve).
export const MAX_COVER_LETTER_CALLS_PER_DAY = 15;
export const COVER_LETTER_LETTER_KIND = "pipeline.cover_letter";

export type CoverLetterStepPorts = {
  // The route's model calls the gateway recorded today (countRouteCallsToday).
  callsToday: (candidateId: CandidateId) => Promise<number>;
  // Every pipeline.cover_letter letter with Paul's resolution (readDeadLetterKeys), oldest first.
  letters: (
    candidateId: CandidateId,
  ) => Promise<{ idempotencyKey: string; action: "retry" | "skip" | "hand_off" | null }[]>;
  recordLetter: (letter: {
    candidateId: CandidateId;
    applicationId: string;
    reasonCode: string;
    idempotencyKey: string;
  }) => Promise<void>;
  drafter: (candidateId: CandidateId, applicationId: string) => CoverLetterDrafterPorts;
  // Claude refusing the request itself (a non-retryable 400, 413 or 422), which a retry won't
  // change: the application gets a letter instead of a model call every day.
  isRefusal: (error: unknown) => boolean;
  // draftLetterForApplication, bound by the caller (a seam for tests).
  run: (ports: CoverLetterDrafterPorts) => Promise<LetterOutcome>;
};

export type CoverLetterStepReport =
  | { kind: "passed_over" }
  | { kind: "daily_cap_reached" }
  | LetterOutcome
  | { kind: "model_refused" };

// This application's letters: whether to pass it over (its newest letter isn't a Retry) and how
// many it has, so the next one gets its own key.
function lettersFor(
  rows: readonly { idempotencyKey: string; action: "retry" | "skip" | "hand_off" | null }[],
  applicationId: string,
): { passOver: boolean; count: number } {
  const prefix = `${COVER_LETTER_LETTER_KIND}:${applicationId}:`;
  const own = rows.filter((r) => r.idempotencyKey.startsWith(prefix));
  const newest = own.at(-1);
  return { passOver: newest !== undefined && newest.action !== "retry", count: own.length };
}

export async function runCoverLetterDraft(
  ports: CoverLetterStepPorts,
  input: { candidateId: CandidateId; applicationId: string },
): Promise<CoverLetterStepReport> {
  const { candidateId, applicationId } = input;
  const letters = lettersFor(await ports.letters(candidateId), applicationId);
  if (letters.passOver) return { kind: "passed_over" };
  if ((await ports.callsToday(candidateId)) >= MAX_COVER_LETTER_CALLS_PER_DAY) {
    return { kind: "daily_cap_reached" };
  }
  const letter = (reasonCode: string) =>
    ports.recordLetter({
      candidateId,
      applicationId,
      reasonCode,
      idempotencyKey: `${COVER_LETTER_LETTER_KIND}:${applicationId}:${letters.count + 1}`,
    });
  let outcome: LetterOutcome;
  try {
    outcome = await ports.run(ports.drafter(candidateId, applicationId));
  } catch (error) {
    // Anything else (no answer, a held-back call, storage) throws on: a later run tries again.
    if (!ports.isRefusal(error)) throw error;
    await letter("letter_model_refused");
    return { kind: "model_refused" };
  }
  // The route or the check stopped it: the package's `cover_letter` stop stays Paul's line, and
  // the letter keeps the model from being asked again for this application.
  // Its own codes (`letter_<reason>`), so the Status page words them for a letter, not an answer.
  if (outcome.kind === "needs_human") await letter(`letter_${outcome.reason}`);
  // Drafted but not stored: visible, and passed over until Paul retries it.
  if (outcome.kind === "save_failed") await letter("letter_save_failed");
  return outcome;
}

// The `pipeline.cover_letter` span's attributes (OBS-001): the outcome and its reason code only.
export function coverLetterSpanAttributes(
  report: CoverLetterStepReport,
): Record<string, string | boolean> {
  return {
    "northstar.cover_letter.outcome": report.kind,
    ...(report.kind === "needs_human" ? { "northstar.cover_letter.reason": report.reason } : {}),
    ...(report.kind === "drafted" ? { "northstar.cover_letter.saved": report.saved } : {}),
  };
}

// What a letter is written for. A board that stores only a description (Greenhouse, Ashby) has no
// requirement lines, so the letter step would stop at "the posting lists nothing it asks for" on
// every one of its jobs. Fall back to the bullets under the description's requirements heading,
// the same ones scoring reads; never the preferred list, and never free marketing text.
export function letterTarget(
  target: { title: string | null; requirements: string[]; description: string | null } | null,
): { title: string | null; requirements: string[] } | null {
  if (target === null) return null;
  const requirements =
    target.requirements.length > 0
      ? target.requirements
      : descriptionRequirements(target.description).must;
  return { title: target.title, requirements };
}
