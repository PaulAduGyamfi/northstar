import type { EvidenceItem } from "../answer/evidence.js";
import { type AnswerFailure, validateAnswerDraft } from "../answer/validate.js";
import { claimWordFailures, hasHiddenSpace } from "../reply/validate.js";
import { normalize } from "../validate.js";
import type { ProfileCopyDraft, ProfileCopyKind } from "./schema.js";

// The deterministic check for drafted profile copy (GRD-003, ADR-0004, NS-558): plain code, no
// model. Every sentence is a claim about Paul, so every sentence passes the answer-draft rules
// (cites, verbatim quotes of at least two words, numbers and names backed) and adds no link,
// symbol, time or commitment word its quotes don't hold, as a reply's claims do. A failure names
// the sentence and the problem, never the text.
export type ProfileCopyFailure = AnswerFailure;
export type ProfileCopyValidation = { ok: true } | { ok: false; failures: ProfileCopyFailure[] };

// Each kind's size: an About section reads as a short paragraph or two; a profile README as a
// few lines under its name. Both well under LinkedIn's and GitHub's own limits.
export const PROFILE_COPY_LIMITS: Record<
  ProfileCopyKind,
  { minSentences: number; maxSentences: number; maxWords: number }
> = {
  linkedin_about: { minSentences: 3, maxSentences: 8, maxWords: 160 },
  github_readme: { minSentences: 2, maxSentences: 6, maxWords: 110 },
};

const wordCount = (text: string) => normalize(text).split(" ").filter(Boolean).length;

export function validateProfileCopy(
  draft: ProfileCopyDraft,
  evidence: readonly EvidenceItem[],
  kind: ProfileCopyKind,
): ProfileCopyValidation {
  const failures: ProfileCopyFailure[] = [];
  const limits = PROFILE_COPY_LIMITS[kind];

  if (draft.sentences.length < limits.minSentences) {
    failures.push({ sentence: null, problem: "too few sentences" });
  }
  if (draft.sentences.length > limits.maxSentences) {
    failures.push({ sentence: null, problem: "too many sentences" });
  }

  // Every sentence is a claim: the answer-draft rules, which also refuse a sentence citing nothing.
  const check = validateAnswerDraft({ sentences: draft.sentences, followUps: [] }, evidence, null);
  if (!check.ok) failures.push(...check.failures);

  draft.sentences.forEach((sentence, index) => {
    if (sentence.cites.length > 0) {
      claimWordFailures(sentence, (problem) => failures.push({ sentence: index, problem }));
    }
    if (hasHiddenSpace(sentence.text)) {
      failures.push({ sentence: index, problem: "the sentence has a hidden or unusual space" });
    }
  });

  const words = draft.sentences.reduce((n, s) => n + wordCount(s.text), 0);
  if (words > limits.maxWords) {
    failures.push({ sentence: null, problem: `more than ${limits.maxWords} words` });
  }

  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}

// The copy as Paul pastes it: sentences joined with spaces.
export function profileCopyText(draft: ProfileCopyDraft): string {
  return draft.sentences.map((s) => s.text.trim()).join(" ");
}
