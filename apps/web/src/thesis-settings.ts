import { z } from "zod";

// "Your one-line summary" (NS-324 slice 2c, DX-009): the API's answer and the words for each
// answer. The API checks the line with the command's own check (`thesisProblems`); the page only
// says what to fix, never which word failed.

export const ThesisBody = z.object({
  hasResume: z.boolean(),
  lines: z.array(z.object({ id: z.string(), text: z.string() })),
  current: z.object({ text: z.string(), atomIds: z.array(z.string()) }).nullable(),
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
