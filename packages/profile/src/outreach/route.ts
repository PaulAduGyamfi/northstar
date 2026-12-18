import type { Route } from "@northstar/llm";
import { untrustedBlock } from "@northstar/llm";
import { loadPrompt } from "@northstar/prompts";
import type { EvidenceItem } from "../answer/evidence.js";
import { renderEvidence } from "../answer/route.js";
import { OutreachDraft } from "./schema.js";

export const OUTREACH_DRAFT_VERSION = 1;

// The most characters of the posting the route sees: enough for its requirements.
export const POSTING_LIMIT = 4_000;

export type OutreachDraftInput = {
  // The framing sentences code allows for this person and job (outreachFraming), one per line:
  // the model copies from these, and validate.ts checks it did.
  framing: string[];
  // The job's posting text, cut to POSTING_LIMIT. Untrusted.
  posting: string;
  // How Paul writes (ANS-007). May be empty.
  voiceGuide: string;
  evidence: EvidenceItem[];
};

// The outreach-draft route (OUT-004, NS-538): a person, a job and Paul's stories and atoms in, a
// short note whose every claim cites them out. Every block is untrusted: the posting comes from
// outside, the framing holds the posting's title and company, and stories hold text Paul typed or
// pasted. No tools. The mid tier (ADR-0076): short drafting from given material, checked by code.
export function outreachDraftRoute(): Route<OutreachDraftInput, OutreachDraft> {
  const prompt = loadPrompt("outreach-draft", OUTREACH_DRAFT_VERSION);
  return {
    name: "outreach-draft",
    prompt,
    tier: "mid",
    effort: "medium",
    // Outreach can wait; it is never urgent work (ADR-0021).
    priority: "low",
    maxTokens: 4_000,
    timeoutMs: 120_000,
    output: OutreachDraft,
    render: ({ framing, posting, voiceGuide, evidence }) => ({
      stable: [],
      volatile: [
        untrustedBlock("framing", framing.join("\n")),
        untrustedBlock("posting", posting),
        untrustedBlock("voice", voiceGuide),
        untrustedBlock("evidence", renderEvidence(evidence)),
      ].join("\n\n"),
    }),
  };
}
