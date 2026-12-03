import { z } from "zod";

// "Your stories" (NS-324 slice 4b, CPG-003): the API's interview answers and the words for them.
// The API runs `profile interview` one step at a time with the command's own check, holds each
// checked draft and saves only that one, so the page never sends story text, only Paul's answers.

const Part = z.object({ text: z.string(), quotes: z.array(z.string()) });
export const DraftBody = z.object({
  draftId: z.string(),
  title: z.string(),
  situation: Part,
  task: Part,
  action: Part,
  result: Part,
  competencies: z.array(z.string()),
});
export type StoryDraftView = z.infer<typeof DraftBody>;

const FollowUp = z.object({ position: z.number(), question: z.string() });
export type FollowUpView = z.infer<typeof FollowUp>;

export const InterviewBody = z.object({
  atom: z
    .object({
      id: z.string(),
      line: z.string(),
      employer: z.string().nullable(),
      title: z.string().nullable(),
    })
    .nullable(),
  interviewId: z.string().nullable(),
  questions: z.array(
    z.object({
      position: z.number(),
      question: z.string(),
      required: z.boolean(),
      answer: z.string().nullable(),
    }),
  ),
  followUps: z.array(FollowUp).nullable(),
  draft: DraftBody.nullable(),
  stories: z.array(z.object({ title: z.string(), competencies: z.array(z.string()) })),
});
export type InterviewView = z.infer<typeof InterviewBody>;

// What a draft request answers.
export const DraftResult = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("draft"), draft: DraftBody }),
  z.object({ kind: z.literal("follow_ups"), followUps: z.array(FollowUp) }),
  z.object({ kind: z.literal("rejected"), reason: z.string(), parts: z.array(z.string()) }),
]);
export type DraftResultView = z.infer<typeof DraftResult>;

// The script's questions in the page's own words, by position (the command's wording talks about
// the terminal). The server stores its own wording with each answer.
export const SCRIPT_WORDS = [
  "What was going on, and why did it matter?",
  "What were you in charge of?",
  "What did you do, step by step?",
  "What changed? Add any numbers you can stand behind.",
  "Anything else worth telling? You can leave this empty.",
] as const;
export const MAX_ANSWER = 4000;
// A draft waits on the AI helper (the route allows 2 minutes); the proxy allows 4.
export const STORY_TIMEOUT_MS = 180_000;

// The script questions as the page asks them: the page's words, with what Paul answered so far.
export function scriptRows(view: InterviewView) {
  return view.questions
    .filter((q) => q.position < SCRIPT_WORDS.length)
    .map((q) => ({
      position: q.position,
      label: SCRIPT_WORDS[q.position] ?? q.question,
      required: q.required,
      answer: q.answer,
    }));
}

// Follow-up questions Paul answered, with the model's question as it was asked.
export const answeredFollowUps = (view: InterviewView) =>
  view.questions.filter((q) => q.position >= SCRIPT_WORDS.length);

// True when every script question has an answer stored, so a draft can be asked for.
export const scriptDone = (view: InterviewView): boolean =>
  scriptRows(view).every((q) => q.answer !== null);

// The answers to send: positions not yet stored, in order. A required empty one is a problem.
export function unsaved(
  view: InterviewView,
  typed: Record<number, string>,
): { send: { position: number; answer: string }[]; problem: string | null } {
  const send: { position: number; answer: string }[] = [];
  for (const row of scriptRows(view)) {
    if (row.answer !== null) continue;
    const text = (typed[row.position] ?? "").trim();
    if (text === "" && row.required) {
      return { send: [], problem: `Answer this first: "${row.label}"` };
    }
    if (text.length > MAX_ANSWER) {
      return { send: [], problem: `Use at most ${MAX_ANSWER} letters for each answer.` };
    }
    send.push({ position: row.position, answer: text });
  }
  return { send, problem: null };
}

// A story's tags in words; an unknown tag is left out.
const TAG_WORDS: Record<string, string> = {
  leadership: "Leading others",
  conflict: "Handling a disagreement",
  ambiguity: "Working with unclear goals",
  scale: "Working at large scale",
  failure: "Learning from a mistake",
  ownership: "Taking ownership",
  collaboration: "Working with others",
  "technical-depth": "Deep technical skill",
  "customer-impact": "Helping customers",
  learning: "Learning fast",
};
export const tagWords = (tags: readonly string[]): string[] =>
  tags.flatMap((t) => (TAG_WORDS[t] === undefined ? [] : [TAG_WORDS[t]]));

// The four parts of a draft in order, each with a heading in words.
export const PART_HEADINGS = [
  ["situation", "What was going on"],
  ["task", "What you were in charge of"],
  ["action", "What you did"],
  ["result", "What changed"],
] as const;

// A refused draft's parts in words; an unknown one is left out.
const PART_WORDS: Record<string, string> = {
  title: "the title",
  situation: "what was going on",
  task: "what you were in charge of",
  action: "what you did",
  result: "what changed",
  atomIds: "the resume line",
};

// Why a draft was thrown away, in words, with the parts that went wrong.
export function rejectedLines(reason: string, parts: readonly string[]): string[] {
  const named = parts.flatMap((p) => (PART_WORDS[p] === undefined ? [] : [PART_WORDS[p]]));
  if (reason === "provenance") {
    return [
      "Northstar threw this draft away. It said things your answers don't.",
      ...(named.length > 0 ? [`It got these parts wrong: ${named.join(", ")}.`] : []),
      "Draft again, or add more to your answers in a new story.",
    ];
  }
  if (reason === "refused") return ["The AI helper didn't write this story. Draft again, or skip."];
  if (reason === "cut_off") return ["The draft was cut off before it ended. Draft again."];
  return ["The draft came back broken. Draft again."];
}

// The words for an answer the API gave to a step, when it wasn't a success.
export function stepProblem(status: number, body: { error?: unknown }): string {
  const error = typeof body.error === "string" ? body.error : "";
  if (status === 401) return "You've been signed out. Sign in again, then try again.";
  if (status === 503 && error === "paused") {
    return "Writing stories is paused right now. You can turn it back on from the Status page.";
  }
  if (status === 409 && error === "busy") return "A draft is already being written. Wait a moment.";
  if (status === 409 && error === "too_many_rounds") {
    return "That's a lot of drafts for one story. Try again in an hour, or skip this line.";
  }
  if (status === 409 && error === "expired") {
    return "That draft is no longer waiting. Your answers are saved. Draft again.";
  }
  if (status === 409 && error === "closed") {
    return "This story is already saved or skipped. Here is the next line.";
  }
  if (status === 409 && error === "not_finished") return "Answer every question first.";
  if (status === 400 && error === "empty") return "Answer every question that needs one.";
  return "Northstar couldn't do this right now. Your answers are saved. Try again in a minute.";
}

// The words after Approve.
export const savedLines = (careerDnaLater: boolean): string[] => [
  "Saved to your stories. Here is the next line.",
  ...(careerDnaLater ? ["Your Career DNA will update next time."] : []),
];
