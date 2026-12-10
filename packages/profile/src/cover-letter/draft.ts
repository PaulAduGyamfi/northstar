import type { CallRecord, LlmGateway } from "@northstar/llm";
import { type EvidenceItem, selectEvidence } from "../answer/evidence.js";
import { findAvoided } from "../voice/edits.js";
import { words } from "../voice/words.js";
import { coverLetterRoute, requirementLines } from "./route.js";
import type { CoverLetterDraft } from "./schema.js";
import {
  COVER_LETTER_MAX_CHARS,
  type CoverLetterFailure,
  coverLetterBody,
  validateCoverLetter,
} from "./validate.js";

// Drafting a cover letter's body (NS-390). Code decides: it picks the evidence by what the job
// asks for, the model drafts from it, and the check decides whether Paul sees the draft or a
// needs-human item. Nothing is stored or sent here: a letter is used only once Paul approves it
// through the Gate (slice 2).

export type CoverLetterRequest = {
  // The job's requirement lines (posting text, untrusted).
  requirements: readonly string[];
  // How Paul writes (renderVoiceGuide). May be empty.
  voiceGuide: string;
  // Phrases Paul keeps deleting from drafts (avoidedPhrases, ANS-008).
  avoid?: readonly string[];
  // Paul's approved stories and his atoms (storyEvidence, atomEvidence).
  items: readonly EvidenceItem[];
  // The most characters the body may have; COVER_LETTER_MAX_CHARS when the form sets none.
  limit?: number;
};

export type CoverLetterReason =
  | "no_requirements"
  | "no_evidence"
  | "refused"
  | "truncated"
  | "invalid_output"
  | "provenance"
  | "voice";

export type CoverLetterResult =
  // The route is off (ADR-0016 item 8): its fixtures are hand-written until Paul records real
  // ones and sets the baseline.
  | { kind: "off" }
  | { kind: "drafted"; draft: CoverLetterDraft; evidence: string[]; record: CallRecord }
  | {
      kind: "needs_human";
      reason: CoverLetterReason;
      failures: CoverLetterFailure[];
      // For the caller's domain event; null when no call was made.
      record: CallRecord | null;
    };

export async function draftCoverLetter(
  // `enabled` is false unless the caller turns the route on from config.
  deps: { gateway: LlmGateway; enabled?: boolean },
  request: CoverLetterRequest,
): Promise<CoverLetterResult> {
  if (deps.enabled !== true) return { kind: "off" };
  const stop = (reason: CoverLetterReason) => ({
    kind: "needs_human" as const,
    reason,
    failures: [],
    record: null,
  });
  const requirements = requirementLines(request.requirements);
  // Nothing says what the job asks for: a letter would be generic at best.
  if (requirements.length === 0) return stop("no_requirements");
  const evidence = selectEvidence(requirements.join("\n"), request.items);
  // Nothing of Paul's meets the job: asking the model would only invite invention.
  if (evidence.length === 0) return stop("no_evidence");
  // Only the plain words the check below uses reach the prompt (as draftAnswer does).
  const avoid = (request.avoid ?? []).map((p) => words(p).join(" ")).filter((p) => p !== "");
  const voiceGuide =
    avoid.length === 0
      ? request.voiceGuide
      : [request.voiceGuide, `Avoid: ${avoid.map((p) => `"${p}"`).join(", ")}.`]
          .filter((line) => line !== "")
          .join("\n");
  // A transport error throws, so the caller's retry policy handles it (llm.md).
  const outcome = await deps.gateway.call(coverLetterRoute(), {
    requirements,
    voiceGuide,
    evidence,
  });
  const needsHuman = (reason: "refused" | "truncated" | "invalid_output") => ({
    kind: "needs_human" as const,
    reason,
    failures: [],
    record: outcome.record,
  });
  switch (outcome.kind) {
    case "Refused":
      return needsHuman("refused");
    case "Truncated":
      return needsHuman("truncated");
    case "InvalidOutput":
      return needsHuman("invalid_output");
    case "Ok": {
      const check = validateCoverLetter(
        outcome.output,
        evidence,
        request.limit ?? COVER_LETTER_MAX_CHARS,
      );
      if (!check.ok) {
        return {
          kind: "needs_human",
          reason: "provenance",
          failures: check.failures,
          record: outcome.record,
        };
      }
      // A phrase Paul deleted from three drafts never reaches him again (ANS-008). The failure
      // names the phrase by its position in `avoid`, never the text.
      const avoided = findAvoided(coverLetterBody(outcome.output), avoid);
      if (avoided.length > 0) {
        return {
          kind: "needs_human",
          reason: "voice",
          failures: avoided.map((i) => ({
            sentence: null,
            problem: `avoided phrase ${i} is in the draft`,
          })),
          record: outcome.record,
        };
      }
      return {
        kind: "drafted",
        draft: outcome.output,
        evidence: evidence.map((e) => e.id),
        record: outcome.record,
      };
    }
  }
}
