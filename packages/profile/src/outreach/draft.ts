import type { CallRecord, LlmGateway } from "@northstar/llm";
import { type EvidenceItem, selectEvidence } from "../answer/evidence.js";
import { findAvoided } from "../voice/edits.js";
import { words } from "../voice/words.js";
import { outreachDraftRoute, POSTING_LIMIT } from "./route.js";
import type { OutreachDraft } from "./schema.js";
import {
  type OutreachFailure,
  type OutreachJob,
  type OutreachTarget,
  outreachFraming,
  outreachText,
  validateOutreachDraft,
} from "./validate.js";

// Drafting a note to one person at a company Paul applies to (OUT-004, NS-538). Code decides:
// code builds the only framing the note may use, picks the evidence, the model drafts, and the
// check decides whether Paul sees the draft or a needs-human item. Nothing is stored, filed, sent
// or written to Gmail here: a later slice files the draft with the Gate as kind `outreach`.

export type OutreachRequest = {
  target: OutreachTarget;
  job: OutreachJob;
  // The posting's text. Untrusted.
  posting: string;
  // How Paul writes (renderVoiceGuide). May be empty.
  voiceGuide: string;
  // Phrases Paul keeps deleting from drafts (ANS-008).
  avoid?: readonly string[];
  // Paul's approved stories and his atoms (storyEvidence, atomEvidence).
  items: readonly EvidenceItem[];
};

export type OutreachResult =
  // The route is off (ADR-0016 item 8): hand-written fixtures until Paul records real ones.
  | { kind: "off" }
  // Nothing in Paul's stories or lines to offer as a proof point: no note without one (OUT-004).
  | { kind: "no_evidence" }
  | { kind: "drafted"; draft: OutreachDraft; evidence: string[]; record: CallRecord }
  | {
      kind: "needs_human";
      reason: "refused" | "truncated" | "invalid_output" | "provenance" | "voice";
      failures: OutreachFailure[];
      record: CallRecord;
    };

export async function draftOutreach(
  // `enabled` is false unless the caller turns the route on from config.
  deps: { gateway: LlmGateway; enabled?: boolean },
  request: OutreachRequest,
): Promise<OutreachResult> {
  if (deps.enabled !== true) return { kind: "off" };
  const posting = request.posting.slice(0, POSTING_LIMIT);
  const evidence = selectEvidence(`${request.job.title}\n${posting}`, request.items);
  if (evidence.length === 0) return { kind: "no_evidence" };
  // Only plain words reach the prompt (as in draftReply).
  const avoid = (request.avoid ?? []).map((p) => words(p).join(" ")).filter((p) => p !== "");
  const voiceGuide =
    avoid.length === 0
      ? request.voiceGuide
      : [request.voiceGuide, `Avoid: ${avoid.map((p) => `"${p}"`).join(", ")}.`]
          .filter((line) => line !== "")
          .join("\n");
  // A transport error or a held-back call throws, for the caller's retry policy (llm.md).
  const outcome = await deps.gateway.call(outreachDraftRoute(), {
    framing: [...outreachFraming(request.target, request.job)],
    posting,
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
      const check = validateOutreachDraft(outcome.output, evidence, request.target, request.job);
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
      const avoided = findAvoided(outreachText(outcome.output), avoid);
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
