import { z } from "zod";

// "Your one-line summary" (NS-324 slice 2c, DX-009): the API's answer and the words for each
// answer. The API checks the line with the command's own check (`thesisProblems`); the page only
// says what to fix, never which word failed.

export const ThesisBody = z.object({
  hasResume: z.boolean(),
  lines: z.array(z.object({ id: z.string(), text: z.string() })),
  current: z.object({ text: z.string(), atomIds: z.array(z.string()) }).nullable(),
  // The saved summary as Paul's LinkedIn headline (NS-231): word for word while his resume backs
  // it, `stale` when it doesn't, null before he saves one. The API checks it; the page only shows it.
  headline: z
    .discriminatedUnion("status", [
      z.object({ status: z.literal("ready"), text: z.string() }),
      z.object({ status: z.literal("stale") }),
    ])
    .nullable(),
});
export type ThesisView = z.infer<typeof ThesisBody>;

export const MAX_THESIS = 200;

// The lines ticked when the page opens: the saved thesis's lines that are still in the resume. A
// re-import gives every line a new id, so a saved thesis can cite lines that no longer show; ticking
// those would send lines Paul can't see or untick, and every save would be refused.
export function initialPicks(view: ThesisView): string[] {
  const shown = new Set(view.lines.map((l) => l.id));
  return (view.current?.atomIds ?? []).filter((id) => shown.has(id));
}

// The ticked lines that are on the page, each once.
export function visiblePicks(view: ThesisView, picked: readonly string[]): string[] {
  const shown = new Set(view.lines.map((l) => l.id));
  return [...new Set(picked)].filter((id) => shown.has(id));
}

// What to fix before sending, or null.
export function thesisProblem(text: string, picked: readonly string[]): string | null {
  const line = text.trim();
  if (line === "") return "Write your summary first.";
  if (line.length > MAX_THESIS) return `Use at most ${MAX_THESIS} letters.`;
  if (/[\r\n]/.test(line)) return "Keep it to one line.";
  if (picked.length === 0) return "Tick at least one line from your resume that backs it up.";
  return null;
}

// Each kind the API names, in words.
const PROBLEM_WORDS: Record<string, string> = {
  no_citation: "Tick at least one line from your resume that backs it up.",
  unknown_atom: "One line you ticked isn't in your resume any more. Tick your lines again.",
  not_one_sentence: "Write it as one sentence.",
  unbacked_number: "A number in it isn't in the lines you ticked.",
  unbacked_name: "A name in it isn't in the lines you ticked, your past jobs or your skills.",
};

// The words for a save, one sentence per problem the API found.
export function thesisSaveWords(
  status: number,
  body: { status?: unknown; error?: unknown },
): string[] {
  if (status === 200) return [body.status === "unchanged" ? "Nothing changed." : "Saved."];
  if (status === 401) return ["You've been signed out. Sign in again, then save."];
  const error = typeof body.error === "string" ? body.error : "";
  if (status === 400 && error.startsWith("invalid:")) {
    const words = error
      .slice("invalid:".length)
      .split(",")
      .flatMap((code) => (PROBLEM_WORDS[code] === undefined ? [] : [PROBLEM_WORDS[code]]));
    if (words.length > 0) return ["Not saved yet.", ...words];
  }
  if (status === 400 && error === "bad_shape")
    return [`Write one line of at most ${MAX_THESIS} letters.`];
  if (status === 409 && error === "resume_changed") {
    return ["Your resume changed since you opened this page. Tick your lines again."];
  }
  if (status === 409 && error === "no_resume") return ["Add your resume first."];
  return ["Northstar couldn't save this right now. Try again in a minute."];
}

// "Draft it for me" (NS-195): the API's answer to a draft request. Each draft passed the same check
// a save runs, and cites only lines on the page.
export const DraftBody = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("drafted"),
    theses: z.array(z.object({ text: z.string(), atomIds: z.array(z.string()) })),
    dropped: z.number(),
  }),
  z.object({ status: z.literal("none") }),
  z.object({ status: z.literal("failed") }),
]);
export type DraftAnswer = z.infer<typeof DraftBody>;
export type ThesisDraft = { text: string; atomIds: string[] };

// Said with the drafts, since the check only proves each draft matches the lines it cites.
export const DRAFT_NOTE = "Read each draft and check it is true before you save it.";

// A draft can take a minute (the route's own limit is 60 seconds), longer than the usual 15.
export const THESIS_DRAFT_TIMEOUT_MS = 120_000;

// Nothing is saved by a draft, so a timeout says to try again, never to reload.
export const DRAFT_TIMED_OUT = "No draft came back in time. Try again in a minute.";

// The drafts to show, and the words for the answer.
export function draftWords(
  status: number,
  body: unknown,
): { drafts: ThesisDraft[]; messages: string[] } {
  if (status === 401) return { drafts: [], messages: ["You've been signed out. Sign in again."] };
  if (status === 409) return { drafts: [], messages: ["A draft is already on its way."] };
  if (status === 503 && (body as { error?: unknown } | null)?.error === "paused") {
    return {
      drafts: [],
      messages: ["Drafting is paused right now. Check Status, or write your own."],
    };
  }
  const parsed = status === 200 ? DraftBody.safeParse(body) : null;
  if (parsed?.success !== true) {
    return {
      drafts: [],
      messages: ["Northstar couldn't draft this right now. Try again in a minute."],
    };
  }
  const answer = parsed.data;
  if (answer.status === "none") return { drafts: [], messages: ["Add your resume first."] };
  if (answer.status === "failed") {
    return { drafts: [], messages: ["Northstar couldn't draft one this time. Write your own."] };
  }
  if (answer.theses.length === 0) {
    return { drafts: [], messages: ["No draft passed the check this time. Write your own."] };
  }
  return { drafts: answer.theses, messages: [DRAFT_NOTE] };
}

// The headline card (NS-231, DX-009). Northstar never writes to LinkedIn (ADR-0003): Paul copies it.
export const HEADLINE_TITLE = "Your LinkedIn headline";
export const HEADLINE_NOTE =
  "Use your summary as the headline on LinkedIn. Northstar never changes LinkedIn, so copy it and paste it there yourself.";
export const HEADLINE_STALE =
  "Your resume no longer backs your summary, so it can't be your headline yet. Save a new summary above.";
export const COPIED = "Copied. Paste it into the headline on your LinkedIn profile.";
export const COPY_FAILED = "Couldn't copy. Select the headline and copy it yourself.";
