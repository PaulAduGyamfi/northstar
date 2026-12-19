import type { Route } from "@northstar/llm";
import { untrustedBlock } from "@northstar/llm";
import { loadPrompt } from "@northstar/prompts";
import { capPreviewText, PreviewExtract } from "./preview.js";

// v2 (NS-540, after Paul's live run of v1): at most 10 verbatim bullets and their tools, no
// roles or dates. v1, a copy of profile-extract, filled the 2,000-token cap on a short resume.
export const CAREER_DNA_PREVIEW_VERSION = 2;

// The public preview's extraction route (NS-540, ADR-0086 item 4). Its prompt asks only for what
// the rubric reads (see CAREER_DNA_PREVIEW_VERSION), and every setting that could
// make one stranger's call cost more is fixed: the text is capped, thinking is off, the model
// can't fall back to another, and nothing retries. So one call's price has a ceiling.
export function careerDnaPreviewRoute(): Route<{ text: string }, PreviewExtract> {
  const prompt = loadPrompt("career-dna-preview", CAREER_DNA_PREVIEW_VERSION);
  return {
    name: "career-dna-preview",
    // ADR-0086: mid, like profile-extract; its own eval run records the measured cost.
    tier: "mid",
    prompt,
    effort: "medium",
    // A cut-off extraction is refused as `too_long`, never shown partly (ADR-0086 item 4).
    maxTokens: 2_000,
    timeoutMs: 30_000,
    // Strangers' calls pause before anything of Paul's (ADR-0021).
    priority: "low",
    thinking: "off",
    serverFallback: false,
    retries: 0,
    output: PreviewExtract,
    // Capped here too, so no caller can send the model more than ADR-0086 allows.
    render: ({ text }) => ({
      stable: [],
      volatile: untrustedBlock("resume", capPreviewText(text)),
    }),
  };
}
