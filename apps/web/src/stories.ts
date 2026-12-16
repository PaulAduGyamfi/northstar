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
  stories: z.array(
    z.object({
      title: z.string(),
      competencies: z.array(z.string()),
      facts: z.string().optional(),
    }),
  ),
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

// True when every script question has an answer stored (by the server, or saved on this page
// since it loaded), so a draft can be asked for.
export const scriptDone = (view: InterviewView, saved: Record<number, string> = {}): boolean =>
  scriptRows(view).every((q) => q.answer !== null || saved[q.position] !== undefined);

// The answers to send: positions not yet stored, in order. A required empty one is a problem.
export function unsaved(
  view: InterviewView,
  typed: Record<number, string>,
  saved: Record<number, string> = {},
): { send: { position: number; answer: string }[]; problem: string | null } {
  const send: { position: number; answer: string }[] = [];
  for (const row of scriptRows(view)) {
    if (row.answer !== null || saved[row.position] !== undefined) continue;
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
      "Draft again, or skip this line.",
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
  if (status === 404) return "This line isn't on your resume any more. Reload the page.";
  return "Northstar couldn't do this right now. Try again in a minute.";
}

// The words after Approve.
export const savedLines = (careerDnaLater: boolean): string[] => [
  "Saved to your stories. Here is the next line.",
  ...(careerDnaLater ? ["Your Career DNA will update next time."] : []),
];

// One step's call to the API: the page binds it to `apiFetch`, tests to a fake. Never throws for
// an answer the API gave; a request with no answer throws (the page words that).
export type Post = (
  path: "start" | "answer" | "draft" | "approve" | "skip",
  body: unknown,
  timeoutMs?: number,
) => Promise<{ status: number; json: unknown }>;

const errorOf = (json: unknown): { error?: unknown } =>
  typeof json === "object" && json !== null ? (json as { error?: unknown }) : {};

// Saves the answers not yet saved, in order, opening the interview first if there isn't one.
// `saved` holds what this call saved, so the page shows them as text even when it stopped part way.
export async function saveAnswers(
  post: Post,
  view: InterviewView,
  typed: Record<number, string>,
  alreadySaved: Record<number, string>,
  interviewId: string | null,
): Promise<{
  interviewId: string | null;
  saved: Record<number, string>;
  problem: string | null;
  // The line was kept or skipped meanwhile (another tab): the page moves on.
  closed?: true;
}> {
  const { send, problem } = unsaved(view, typed, alreadySaved);
  if (problem !== null) return { interviewId, saved: {}, problem };
  let id = interviewId;
  if (id === null) {
    const res = await post("start", { atomId: view.atom?.id });
    const body = errorOf(res.json) as { interviewId?: unknown; error?: unknown };
    if (res.status !== 200 || typeof body.interviewId !== "string") {
      return { interviewId: null, saved: {}, problem: stepProblem(res.status, body) };
    }
    id = body.interviewId;
  }
  const saved: Record<number, string> = {};
  for (const { position, answer } of send) {
    const res = await post("answer", { interviewId: id, position, answer });
    if (res.status !== 200) {
      const body = errorOf(res.json);
      const closed = body.error === "closed" ? { closed: true as const } : {};
      return { interviewId: id, saved, problem: stepProblem(res.status, body), ...closed };
    }
    saved[position] = answer;
  }
  return { interviewId: id, saved, problem: null };
}

// Sends the follow-up answers (an empty one is fine). `expired`: the server no longer holds the
// questions, so the page goes back to drafting.
export async function sendFollowUps(
  post: Post,
  interviewId: string,
  followUps: readonly FollowUpView[],
  typed: Record<number, string>,
): Promise<{ problem: string | null; expired: boolean }> {
  for (const f of followUps) {
    const answer = (typed[f.position] ?? "").trim();
    if (answer.length > MAX_ANSWER) {
      return { problem: `Use at most ${MAX_ANSWER} letters for each answer.`, expired: false };
    }
    const res = await post("answer", { interviewId, position: f.position, answer });
    if (res.status !== 200) {
      const body = errorOf(res.json);
      return { problem: stepProblem(res.status, body), expired: body.error === "expired" };
    }
  }
  return { problem: null, expired: false };
}

// Asks for one draft and says what came back.
export async function requestDraft(
  post: Post,
  interviewId: string,
): Promise<
  | { kind: "draft"; draft: StoryDraftView }
  | { kind: "follow_ups"; followUps: FollowUpView[] }
  | { kind: "problem"; lines: string[] }
  // The line was kept or skipped meanwhile (another tab): the page moves on.
  | { kind: "closed"; lines: string[] }
> {
  const res = await post("draft", { interviewId }, STORY_TIMEOUT_MS);
  const parsed = res.status === 200 ? DraftResult.safeParse(res.json) : null;
  if (parsed === null || !parsed.success) {
    const body = errorOf(res.json);
    const lines = [stepProblem(res.status, body)];
    return body.error === "closed" ? { kind: "closed", lines } : { kind: "problem", lines };
  }
  const result = parsed.data;
  if (result.kind === "rejected") {
    return { kind: "problem", lines: rejectedLines(result.reason, result.parts) };
  }
  return result;
}

// Keeps the draft the server holds: only the ids go, never the story. `done`: the line is finished
// (kept, or already kept or skipped), so the page moves on to the next one.
export async function keepStory(
  post: Post,
  interviewId: string,
  draftId: string,
): Promise<{ done: boolean; lines: string[] }> {
  const res = await post("approve", { interviewId, draftId });
  const body = errorOf(res.json) as { careerDnaLater?: unknown; error?: unknown };
  if (res.status === 200) return { done: true, lines: savedLines(body.careerDnaLater === true) };
  return { done: body.error === "closed", lines: [stepProblem(res.status, body)] };
}

// Skips the line; its answers stay stored.
export async function skipLine(
  post: Post,
  interviewId: string,
): Promise<{ done: boolean; lines: string[] }> {
  const res = await post("skip", { interviewId });
  if (res.status === 200) {
    return { done: true, lines: ["Skipped. Your answers are kept. Here is the next line."] };
  }
  const body = errorOf(res.json);
  return { done: body.error === "closed", lines: [stepProblem(res.status, body)] };
}
