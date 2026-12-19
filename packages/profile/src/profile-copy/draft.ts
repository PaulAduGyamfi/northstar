import type { CallRecord, LlmGateway } from "@northstar/llm";
import { type EvidenceItem, selectEvidence } from "../answer/evidence.js";
import { findAvoided } from "../voice/edits.js";
import { words } from "../voice/words.js";
import { profileCopyDraftRoute } from "./route.js";
import type { ProfileCopyDraft, ProfileCopyKind } from "./schema.js";
import { type ProfileCopyFailure, profileCopyText, validateProfileCopy } from "./validate.js";

// Drafting a replacement for one of the Profile grade's text fixes (GRD-003, NS-558). Code
// decides: code picks the evidence, the model drafts, and the check decides whether Paul sees the
// draft. Nothing is stored or written anywhere here: Paul copies it and applies it himself
// (Northstar never writes to LinkedIn, ADR-0003).

// The most evidence items a draft is given: enough for a few lines about Paul, few enough to
// keep the request small.
export const PROFILE_COPY_EVIDENCE = 8;

export type ProfileCopyRequest = {
  kind: ProfileCopyKind;
  // The roles Paul is after, in his own saved words. Picks which evidence leads.
  focus: string;
  // How Paul writes (renderVoiceGuide). May be empty.
  voiceGuide: string;
  // Phrases Paul keeps deleting from drafts (ANS-008).
  avoid?: readonly string[];
  // Paul's approved stories and his current resume atoms (storyEvidence, atomEvidence).
  items: readonly EvidenceItem[];
};

export type ProfileCopyResult =
  // The route is off (ADR-0016 item 8): hand-written fixtures until Paul records real ones.
  | { kind: "off" }
  // Nothing in Paul's stories or lines fits the roles he is after: no copy without evidence.
  | { kind: "no_evidence" }
  | { kind: "drafted"; draft: ProfileCopyDraft; evidence: string[]; record: CallRecord }
  | {
      kind: "needs_human";
      reason: "refused" | "truncated" | "invalid_output" | "provenance" | "voice";
      failures: ProfileCopyFailure[];
      record: CallRecord;
    };

// Stories first, then by id in code-point order, so every machine sends the same request.
const fixedOrder = (a: EvidenceItem, b: EvidenceItem) =>
  (a.kind === b.kind ? 0 : a.kind === "story" ? -1 : 1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// The evidence a draft is given. The focus only orders it: what it names leads, and the rest of
// Paul's items fill up to the limit in a fixed order. Profile copy is about Paul, not one job, so
// a focus that is empty or names none of his items still drafts from them.
export function pickEvidence(focus: string, items: readonly EvidenceItem[]): EvidenceItem[] {
  const led = selectEvidence(focus, items, PROFILE_COPY_EVIDENCE);
  const taken = new Set(led.map((e) => e.id));
  const rest = items.filter((e) => !taken.has(e.id)).sort(fixedOrder);
  return [...led, ...rest].slice(0, PROFILE_COPY_EVIDENCE);
}

export async function draftProfileCopy(
  // `enabled` is false unless the caller turns the route on from config.
  deps: { gateway: LlmGateway; enabled?: boolean },
  request: ProfileCopyRequest,
): Promise<ProfileCopyResult> {
  if (deps.enabled !== true) return { kind: "off" };
  const evidence = pickEvidence(request.focus, request.items);
  if (evidence.length === 0) return { kind: "no_evidence" };
  // Only plain words reach the prompt (as in draftOutreach).
  const avoid = (request.avoid ?? []).map((p) => words(p).join(" ")).filter((p) => p !== "");
  const voiceGuide =
    avoid.length === 0
      ? request.voiceGuide
      : [request.voiceGuide, `Avoid: ${avoid.map((p) => `"${p}"`).join(", ")}.`]
          .filter((line) => line !== "")
          .join("\n");
  // A transport error or a held-back call throws, for the caller to answer (llm.md).
  const outcome = await deps.gateway.call(profileCopyDraftRoute(), {
    kind: request.kind,
    focus: request.focus,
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
      const check = validateProfileCopy(outcome.output, evidence, request.kind);
      if (!check.ok) {
        return {
          kind: "needs_human",
          reason: "provenance",
          failures: check.failures,
          record: outcome.record,
        };
      }
      // A phrase Paul deleted from three drafts never reaches him again (ANS-008), named by its
      // position in `avoid`, never its text.
      const avoided = findAvoided(profileCopyText(outcome.output), avoid);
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
