import { z } from "zod";
import { Reuse } from "./common-questions";

// Typing an answer for a question an application stopped at (NS-341): the API's
// GET /applications/questions answer and the words around it. Saving sends the answer to To
// approve; nothing is saved for later forms until Paul approves it there.

export const SavedApplicationAnswer = z.object({
  answerId: z.uuid(),
  fieldName: z.string(),
  canonicalId: z.string(),
  question: z.string(),
  text: z.string(),
});
const AnswerApproval = z.object({
  decisionId: z.uuid(),
  effective: z.boolean(),
  // An older server may omit the deadline. Never start a new two minutes from page load.
  effectiveAt: z.iso.datetime().optional().catch(undefined),
});
export const QuestionsBody = z.object({
  saved: z.array(SavedApplicationAnswer).optional(),
  questions: z.array(
    z.object({
      fieldName: z.string(),
      options: z.array(z.string()).optional(),
      multiple: z.literal(true).optional(),
      // A malformed opt-in cannot hide the field itself. Keep the job-only path available.
      reuse: Reuse.optional().catch(undefined),
      choiceVersion: z.string().optional(),
      confirmationVersion: z.string().optional(),
      savedAnswer: SavedApplicationAnswer.optional(),
      question: z.string(),
      maxLength: z.number().int().nullable(),
      waiting: z.boolean(),
      draft: z.object({ requestId: z.string(), text: z.string() }).optional(),
      approval: AnswerApproval.optional(),
    }),
  ),
  // #794: which "Answers for application forms" answers the form waits on, by key and why.
  settings: z.array(z.object({ field: z.string(), reason: z.string() })).optional(),
  blockedFields: z
    .array(z.object({ fieldName: z.string(), question: z.string(), reason: z.string() }))
    .optional(),
});
export type WaitingQuestion = z.infer<typeof QuestionsBody>["questions"][number];

// Checkbox answers are specific to this exact list. Keep its order even when
// someone checks the last option first. The API validates the selection again.
export function updateSelection(
  options: readonly string[],
  text: string,
  option: string,
  checked: boolean,
): string {
  const selected = new Set(text.split("\n"));
  if (checked) selected.add(option);
  else selected.delete(option);
  return options.filter((item) => selected.has(item)).join("\n");
}

// The bank's own limit; a form may set a lower one.
export const MAX_ANSWER_CHARS = 5000;
const FIELD_REASONS: ReadonlyMap<string, string> = new Map([
  ["multiple", "This field may take more than one choice. Check it on the job site."],
  ["ambiguous_choices", "Northstar could not read a clear list of choices. Check the job site."],
  ["no_label", "The employer’s form gives this field no usable label."],
  ["label_refused", "Northstar cannot reliably read what this field asks for."],
  ["no_value", "There is no usable saved value for this field."],
  ["no_option", "None of the form’s choices matches the saved answer."],
  ["too_long", "The saved answer is longer than this field allows."],
]);

export function blockedFieldWords(reason: string): string {
  return FIELD_REASONS.get(reason) ?? "Northstar cannot fill this field from here.";
}
export const answerLimit = (maxLength: number | null) =>
  Math.min(maxLength ?? MAX_ANSWER_CHARS, MAX_ANSWER_CHARS);

export const TYPED_WORDS = {
  title: "Answers this application needs",
  intro:
    "The job's form asks these questions, and you have no saved answer for them yet. Type each in your own words.",
  after:
    "Each answer goes to Review first. Once you approve it, Northstar uses it for this question on this and later applications.",
  company:
    "Write {company} where a company's name goes. Northstar puts in the right name for each job.",
  none: "This application isn't waiting on any question you can answer here.",
  waiting: "Your answer is waiting for your OK in Review.",
  save: "Save my answer",
  back: "Back to the application",
} as const;

// How long the answer may be, in words a person reads.
export function limitLine(maxLength: number | null): string {
  return `Up to ${answerLimit(maxLength)} characters.`;
}

// What the page checks before sending, so a refusal is rare: empty, or longer than the form takes.
export function answerProblem(text: string, maxLength: number | null): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "Type an answer first.";
  if (trimmed.length > answerLimit(maxLength)) {
    return `Make it shorter. The form takes up to ${answerLimit(maxLength)} characters.`;
  }
  return null;
}

// A save's answer, in words. Codes never show.
export function savedWords(status: number, error: string | null): string {
  if (status === 200) return "Saved. It is waiting for your OK in Review.";
  if (status === 409 && (error === "answer_changed" || error === "question_changed"))
    return "This question changed. Load the latest version before saving.";
  if (status === 409) return "An answer for this question is already waiting in Review.";
  if (status === 404) return "This application isn't waiting on that question any more.";
  if (status === 400 && error === "invalid:too_long")
    return "That answer is too long for the form.";
  if (status === 400 && error === "invalid:option")
    return "That option changed. Refresh the application and choose again.";
  if (status === 400 && error === "invalid:names_company") {
    return "Write {company} instead of the company's name, so the answer fits other jobs too.";
  }
  if (status === 400 && error === "invalid:empty") return "Type an answer first.";
  if (status === 400)
    return "We could not save this answer. Load the latest question and check the form.";
  if (status === 401) return "You are signed out. Sign in again, then save.";
  return "That did not save. Try again in a minute.";
}

// Where a question sits among the ones waiting (#574 walkthrough item 5: the drawer's activity
// line counted two while the questions weren't numbered). Nothing when there is only one.
export function questionPlace(index: number, count: number): string | null {
  return count > 1 ? `Question ${index + 1} of ${count}` : null;
}

export const AnswerSaveBody = z.union([
  z.object({ status: z.literal("saved"), answer: SavedApplicationAnswer, startedNow: z.boolean() }),
  z.object({ status: z.literal("filed") }),
  AnswerApproval.extend({ status: z.literal("approved"), requestId: z.uuid() }),
]);

// One page refresh covers all pending decisions, including an undo in another tab.
export function hasPendingApproval(questions: WaitingQuestion[]): boolean {
  return questions.some((q) => !q.savedAnswer && q.approval?.effective === false);
}

export function inlineApprovalWords(approval: WaitingQuestion["approval"]): string | null {
  if (!approval) return null;
  if (approval.effective) return "Approved and ready. Northstar can use this answer now.";
  return approval.effectiveAt
    ? "Approved."
    : "Approved. We can’t tell how much time is left to undo.";
}
