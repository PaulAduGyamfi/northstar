import { type BriefSection, quotable } from "@northstar/domain";
import type { CallRecord, LlmGateway, Route } from "@northstar/llm";
import { untrustedBlock } from "@northstar/llm";
import { loadPrompt } from "@northstar/prompts";
import { z } from "zod";

// The interview brief's summary (NS-283 slice 5, CAL-005). The model writes a few plain sentences
// from a brief `checkInterviewBrief` already accepted; plain code (`summaryProblems`) keeps a
// sentence only when every number and name in it comes from the brief lines it cites (ADR-0004).
// The lines quote job postings and the company's own site, so they reach the model as untrusted
// data. Off by default until Paul records real fixtures (ADR-0016 item 8); no caller yet.

export const BRIEF_SUMMARY_VERSION = 1;
export const MAX_SUMMARY_SENTENCES = 4;
export const MAX_SUMMARY_SENTENCE_LENGTH = 240;

export type BriefSummaryInput = {
  // The company the interview is with, as stored (never taken from a posting).
  company: string;
  // The checked brief's lines, in order; a sentence cites them by number, from 1.
  lines: readonly { section: BriefSection; text: string }[];
};

export const BriefSummary = z
  .object({
    sentences: z
      .array(
        z
          .object({
            text: z.string().min(1).max(MAX_SUMMARY_SENTENCE_LENGTH),
            lines: z.array(z.number().int().min(1)).min(1),
          })
          .strict(),
      )
      .max(MAX_SUMMARY_SENTENCES),
  })
  .strict();
export type BriefSummary = z.infer<typeof BriefSummary>;
export type SummarySentence = BriefSummary["sentences"][number];

export function renderBrief(input: BriefSummaryInput): string {
  return [
    `Company: ${input.company}`,
    ...input.lines.map((l, i) => `[${i + 1}] (${l.section}) ${l.text}`),
  ].join("\n");
}

// The route: the brief in one untrusted block, up to four sentences out. No tools.
export function briefSummaryRoute(): Route<BriefSummaryInput, BriefSummary> {
  return {
    name: "interview-brief-summary",
    prompt: loadPrompt("interview-brief-summary", BRIEF_SUMMARY_VERSION),
    // Short plain writing from given lines, checked by code afterwards.
    effort: "medium",
    maxTokens: 1_200,
    timeoutMs: 60_000,
    priority: "normal",
    output: BriefSummary,
    render: (input) => ({ stable: [], volatile: untrustedBlock("brief", renderBrief(input)) }),
  };
}

// Words as the check reads them: runs of letters and digits, keeping inner ".", "-", "'", "+"
// and "#" so "Node.js", "C++", "C#", "3,000" and "38%"'s "38" stay one token each.
const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}.,'’+#-]*[\p{L}\p{N}+#])?/gu;
const words = (text: string): string[] => text.match(WORD) ?? [];

// Numbers written as words: each must be in a cited line too, as digits must.
const NUMBER_WORDS = new Set(
  (
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen " +
    "fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty " +
    "ninety hundred thousand million billion dozen"
  ).split(" "),
);

// Ordinary words a sentence may open with, capitalised only because they open it. Any other
// capitalised first word is a name and needs its source like every other name.
const OPENERS = new Set(
  (
    "the this that these those your you it its they their there a an and but both each " +
    "prepare expect be bring review mention ask show talk focus use lead plan practice"
  ).split(" "),
);

const hasCapital = (word: string) => /\p{Lu}/u.test(word);
const hasDigit = (word: string) => /\p{N}/u.test(word);
// Only the first letter capitalised: "The", not "GitHub" or "AWS".
const onlyFirstCapital = (word: string) => !hasCapital(word.slice(1));

export type SummaryProblem =
  | "uncited"
  | "unknown_line"
  | "not_quotable"
  | "link"
  | "unbacked_number"
  | "unbacked_name";

// Why a sentence can't be shown, or [] when it can. This proves "backed by the cited lines", not
// "true": a line quoting a posting's own claim passes when cited.
export function summaryProblems(
  sentence: SummarySentence,
  input: BriefSummaryInput,
): SummaryProblem[] {
  const problems: SummaryProblem[] = [];
  const cited = [...new Set(sentence.lines)];
  if (cited.length === 0) problems.push("uncited");
  if (cited.some((n) => n < 1 || n > input.lines.length)) problems.push("unknown_line");
  const text = sentence.text.trim();
  if (!quotable(text) || /[\r\n]/.test(text)) problems.push("not_quotable");
  if (/https?:|www\.|@/i.test(text)) problems.push("link");

  const sourceWords = cited.flatMap((n) => words(input.lines[n - 1]?.text ?? ""));
  const backed = new Set(sourceWords);
  const backedLower = new Set(sourceWords.map((w) => w.toLowerCase()));
  // The company's stored name may back a name, never a number.
  const company = new Set(words(input.company));

  const said = words(text);
  const numberUnbacked = said.some(
    (w) => (hasDigit(w) || NUMBER_WORDS.has(w.toLowerCase())) && !backedLower.has(w.toLowerCase()),
  );
  if (numberUnbacked) problems.push("unbacked_number");

  const nameUnbacked = said.some((w, i) => {
    if (!hasCapital(w) || hasDigit(w)) return false;
    if (backed.has(w) || company.has(w)) return false;
    // A sentence's own first word, capitalised only because it opens it.
    const lower = w.toLowerCase();
    return !(i === 0 && onlyFirstCapital(w) && (OPENERS.has(lower) || backedLower.has(lower)));
  });
  if (nameUnbacked) problems.push("unbacked_name");
  return problems;
}

export type BriefSummaryResult =
  | { kind: "summarized"; sentences: SummarySentence[]; dropped: number; record: CallRecord }
  // off: not turned on; no_lines: nothing to summarize, so no call.
  | { kind: "skipped"; reason: "off" | "no_lines" }
  | { kind: "failed"; reason: "refused" | "truncated" | "invalid_output"; record: CallRecord };

// Summarizes a checked brief and keeps only the sentences that pass. `enabled` is false unless
// the caller turns the route on. A transport error or a held-back call throws for a retry.
export async function summarizeBrief(
  deps: { gateway: LlmGateway; enabled?: boolean },
  input: BriefSummaryInput,
): Promise<BriefSummaryResult> {
  if (deps.enabled !== true) return { kind: "skipped", reason: "off" };
  if (input.lines.length === 0) return { kind: "skipped", reason: "no_lines" };
  const outcome = await deps.gateway.call(briefSummaryRoute(), input);
  switch (outcome.kind) {
    case "Refused":
      return { kind: "failed", reason: "refused", record: outcome.record };
    case "Truncated":
      return { kind: "failed", reason: "truncated", record: outcome.record };
    case "InvalidOutput":
      return { kind: "failed", reason: "invalid_output", record: outcome.record };
    case "Ok": {
      const passing = outcome.output.sentences
        .map((s) => ({ text: s.text.trim(), lines: [...new Set(s.lines)] }))
        .filter((s) => summaryProblems(s, input).length === 0);
      return {
        kind: "summarized",
        sentences: passing,
        dropped: outcome.output.sentences.length - passing.length,
        record: outcome.record,
      };
    }
  }
}
