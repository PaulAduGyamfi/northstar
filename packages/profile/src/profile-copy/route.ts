import type { Route } from "@northstar/llm";
import { untrustedBlock } from "@northstar/llm";
import { loadPrompt } from "@northstar/prompts";
import type { EvidenceItem } from "../answer/evidence.js";
import { renderEvidence } from "../answer/route.js";
import { ProfileCopyDraft, type ProfileCopyKind } from "./schema.js";

export const PROFILE_COPY_DRAFT_VERSION = 1;

export type ProfileCopyDraftInput = {
  // What to draft: a LinkedIn About section or a GitHub profile README.
  kind: ProfileCopyKind;
  // The roles Paul is after, in his own saved words (search preferences), to pick what to lead
  // with. May be empty.
  focus: string;
  // How Paul writes (ANS-007). May be empty.
  voiceGuide: string;
  evidence: EvidenceItem[];
};

// The profile-copy-draft route (GRD-003, NS-558): Paul's stories and atoms in, profile copy whose
// every sentence cites them out. It reads nothing from outside Northstar (no scanned page text),
// yet every block is untrusted: stories hold text Paul typed or pasted. No tools. The top tier
// until Paul records it; a move to mid follows ADR-0076 item 6.
export function profileCopyDraftRoute(): Route<ProfileCopyDraftInput, ProfileCopyDraft> {
  const prompt = loadPrompt("profile-copy-draft", PROFILE_COPY_DRAFT_VERSION);
  return {
    name: "profile-copy-draft",
    prompt,
    effort: "medium",
    // Profile copy can wait; it is never urgent work (ADR-0021).
    priority: "low",
    maxTokens: 4_000,
    timeoutMs: 120_000,
    output: ProfileCopyDraft,
    render: ({ kind, focus, voiceGuide, evidence }) => ({
      stable: [],
      volatile: [
        untrustedBlock("kind", kind),
        untrustedBlock("focus", focus),
        untrustedBlock("voice", voiceGuide),
        untrustedBlock("evidence", renderEvidence(evidence)),
      ].join("\n\n"),
    }),
  };
}
