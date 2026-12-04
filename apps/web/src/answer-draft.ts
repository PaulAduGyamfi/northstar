import { z } from "zod";
import type { QueueItem } from "./approvals";

// An answer draft as the Queue shows it before Paul approves it (NS-281 slice 3b, ANS-004): the
// API's GET /approvals/answer answer, and its lines in words. Approving it banks the answer for
// later forms (ANS-006), so Paul reads exactly the text that would be banked.

export const AnswerBody = z.object({
  // The canon's wording, or null when the canon doesn't know the question any more.
  question: z.string().nullable(),
  kind: z.enum(["reusable_narrative", "company_specific"]),
  shortText: z.string(),
  longText: z.string().nullable(),
  storyCount: z.number().int().nonnegative(),
  atomCount: z.number().int().nonnegative(),
  // NS-341: Paul typed it himself; sent only when true.
  writtenByYou: z.literal(true).optional(),
});
export type AnswerBody = z.infer<typeof AnswerBody>;

// Which Queue items get "Show the answer": only an answer's request. Typed by the queue's own
// kinds, so a renamed kind fails to compile instead of hiding the view.
export function hasAnswerPreview(kind: QueueItem["kind"]): boolean {
  return kind === "answer";
}

const KIND_WORDS: Record<AnswerBody["kind"], string> = {
  reusable_narrative: "Reused for other companies once you approve it.",
  company_specific: "Written for this company only.",
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// What Paul reads before he approves an answer, line by line, as plain text: the question, the
// answer, its longer version when there is one, how it is reused, and what it cites.
export function answerLines(answer: AnswerBody): string[] {
  const lines = [`Question: ${answer.question ?? "a question Northstar no longer knows"}`];
  lines.push(`Answer: ${answer.shortText}`);
  if (answer.longText !== null) lines.push(`Longer version: ${answer.longText}`);
  lines.push(KIND_WORDS[answer.kind]);
  // His own words cite nothing, and never claim to (NS-341).
  if (answer.writtenByYou === true) {
    lines.push("You wrote this answer yourself.");
    return lines;
  }
  const { storyCount: s, atomCount: a } = answer;
  lines.push(
    s + a === 0
      ? "It uses none of your stories or resume lines."
      : `It uses ${count(s, "story", "stories")} and ${count(a, "resume line", "resume lines")} of yours.`,
  );
  return lines;
}
