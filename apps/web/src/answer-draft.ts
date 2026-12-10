import { z } from "zod";
import type { QueueItem } from "./approvals";

// An answer draft as the Queue shows it before Paul approves it (NS-281 slice 3b, ANS-004): the
// API's GET /approvals/answer answer, and its lines in words. Approving it banks the answer for
// later forms (ANS-006), so Paul reads exactly the text that would be banked.

export const AnswerBody = z.object({
  // The canon's wording, or null when the canon doesn't know the question any more. For an answer
  // for this application only (NS-374 item 10), the employer's own question, already cleaned by
  // the API; shown as text only.
  question: z.string().nullable(),
  kind: z.enum(["reusable_narrative", "company_specific", "this_application"]),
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
  this_application: "Written for this job's own question. Northstar won't reuse it.",
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// What Paul reads before he approves an answer, line by line, as plain text: the question, the
// answer, its longer version when there is one, how it is reused, and what it cites.
export function answerLines(answer: AnswerBody): string[] {
  const lines = [
    answer.kind === "this_application"
      ? `The job's question: ${answer.question ?? "a question Northstar can't show"}`
      : `Question: ${answer.question ?? "a question Northstar no longer knows"}`,
  ];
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

// The bank's own bound on an answer (the API's MAX_ANSWER_CHARS).
export const MAX_ANSWER_TEXT = 5_000;

// Why an edited answer can't be saved, or null when it can (NS-203 slice 6). Nothing goes out for
// these: the API would refuse them, and an unchanged answer would only file the same words again.
export function answerEditProblem(original: string, edited: string): string | null {
  const text = edited.trim();
  if (text.length === 0) return "The answer can't be empty.";
  if (text.length > MAX_ANSWER_TEXT) {
    return `The answer is too long: at most ${MAX_ANSWER_TEXT.toLocaleString("en-US")} characters.`;
  }
  if (text === original.trim()) return "Nothing changed, so there's nothing to save.";
  return null;
}

// The edit's answer in plain words. A 409 `not_pending` is usually a second click after the first
// one went through, so it reads as done, not failed.
export function answerEditResultWords(status: number, code: unknown): string {
  if (status === 200) return "Saved. Your words now wait for your OK.";
  if (status === 401) return "You've been signed out. Sign in again to edit.";
  if (code === "not_pending") return "That answer isn't waiting any more, so nothing changed.";
  if (code === "unchanged") return "Nothing changed, so there's nothing to save.";
  if (code === "not_found") return "That answer is gone. Reload the page.";
  if (code === "invalid:names_company") {
    return "Write {company} instead of the company's name. The answer is reused for other jobs.";
  }
  if (code === "invalid:empty") return "The answer can't be empty.";
  if (code === "invalid:too_long") return "The answer is too long for this form.";
  if (code === "invalid:refused")
    return "Northstar couldn't accept that text. Check it and try again.";
  if (status >= 500) return "That didn't save. Try again.";
  return "That edit couldn't be saved.";
}
