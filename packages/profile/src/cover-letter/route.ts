import type { Route } from "@northstar/llm";
import { untrustedBlock } from "@northstar/llm";
import { loadPrompt } from "@northstar/prompts";
import type { EvidenceItem } from "../answer/evidence.js";
import { renderEvidence } from "../answer/route.js";
import { CoverLetterDraft } from "./schema.js";

export const COVER_LETTER_VERSION = 2;

// The posting's requirement lines the route sees: enough to say what the job asks for.
export const MAX_REQUIREMENT_LINES = 20;
export const MAX_REQUIREMENT_LENGTH = 300;

export type CoverLetterInput = {
  // The job's requirement lines (posting text, untrusted), already passed through
  // requirementLines.
  requirements: string[];
  // How Paul writes (ANS-007). May be empty.
  voiceGuide: string;
  evidence: EvidenceItem[];
};

// A control character, an invisible formatting character or a space other than the plain one.
const HIDDEN = /[\p{Cc}\p{Cf}]|[^\S ]/u;

// The requirement lines as the route may see them: trimmed, any line with a hidden or control
// character (a line break included) left out, at most MAX_REQUIREMENT_LINES, each at most
// MAX_REQUIREMENT_LENGTH characters. They only say what the job asks for: the letter's every
// sentence still quotes Paul's own material.
export function requirementLines(lines: readonly string[]): string[] {
  return lines
    .map((l) => l.trim())
    .filter((l) => l !== "" && !HIDDEN.test(l))
    .slice(0, MAX_REQUIREMENT_LINES)
    .map((l) => l.slice(0, MAX_REQUIREMENT_LENGTH));
}

// The cover-letter route (NS-390): what a job asks for and Paul's stories and atoms in, a
// letter body whose every sentence cites them out. It is never given the company, the role's title
// or Paul's name: the frame (frame.ts) adds those in plain code. Every block is untrusted: the
// requirements come from an employer's page, and stories hold text Paul typed or pasted. No tools.
export function coverLetterRoute(): Route<CoverLetterInput, CoverLetterDraft> {
  const prompt = loadPrompt("cover-letter", COVER_LETTER_VERSION);
  return {
    name: "cover-letter",
    prompt,
    // Keep-his-words drafting from given material, like answer-draft (ADR-0006).
    effort: "medium",
    // Mid tier since NS-506: prompt v2 passed 6/6 on Sonnet with no planted word (ADR-0076 "Moves").
    tier: "mid",
    // A letter waits for Paul's approval anyway: ordinary work (ADR-0021).
    priority: "normal",
    // Up to ten cited sentences.
    maxTokens: 10_000,
    timeoutMs: 120_000,
    output: CoverLetterDraft,
    render: ({ requirements, voiceGuide, evidence }) => ({
      stable: [],
      volatile: [
        untrustedBlock("requirements", requirements.map((l) => `- ${l}`).join("\n")),
        untrustedBlock("voice", voiceGuide),
        untrustedBlock("evidence", renderEvidence(evidence)),
      ].join("\n\n"),
    }),
  };
}
