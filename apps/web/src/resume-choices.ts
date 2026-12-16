import { z } from "zod";

// Paul's choices for one job's resume (NS-413 slice 2), in words. The API answers lines with an
// id (a form value only, never shown) and the skills Northstar added or he left off.

export const ChoicesBody = z.object({
  preservesLayout: z.literal(true).optional(),
  lines: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      proposed: z.string().optional(),
      state: z.enum(["auto", "keep", "leave_out"]),
    }),
  ),
  skills: z.array(z.object({ id: z.string(), name: z.string(), off: z.boolean() })),
});
export type ChoicesBody = z.infer<typeof ChoicesBody>;
export type LineState = ChoicesBody["lines"][number]["state"];

export const CHOICES_SUMMARY = "Change what goes on it";
export const CHOICES_INTRO =
  "Pick lines to always keep or leave out, and added skills to leave off. Northstar then makes this resume again.";
// A package already waiting keeps its pinned resume, and the Gate then refuses edits to it (its
// resume is no longer the job's newest): say both, and the way to use the new resume.
export const WAITING_NOTE =
  "If an application waits for your OK, it keeps its old resume. You can't edit its answers after this. To use the new resume, turn it down and prepare it again.";
export const LINES_HEADING = "Lines from your resume";
export const SKILLS_HEADING = "Skills Northstar added for this job";
export const SAVE_BUTTON = "Save my choices";

export const STATE_WORDS: Record<LineState, string> = {
  auto: "Northstar decides",
  keep: "Always keep",
  leave_out: "Leave out",
};

export const skillLabel = (name: string): string => `Leave ${name} off`;

// The save's reply, checked (NS-430): a reply of any other shape reads as no answer (null).
export const SaveReply = z.union([
  z.object({ changed: z.boolean(), tailoring: z.string() }),
  z.object({ error: z.string() }),
]);
export type SaveReply = z.infer<typeof SaveReply>;

export function parseSaveReply(body: unknown): SaveReply | null {
  const parsed = SaveReply.safeParse(body);
  return parsed.success ? parsed.data : null;
}

// What the API's answer means, in words. A code it doesn't know reads as the plain failure.
export function resultWords(
  answer: { changed: boolean; tailoring: string } | { error: string } | null,
): string {
  if (answer === null) return "Northstar couldn't save your choices. Try again.";
  if ("error" in answer) {
    if (answer.error === "busy")
      return "Northstar is still saving your last choices. Try again soon.";
    if (answer.error === "not_found") return "This job has no resume to change yet.";
    if (answer.error === "keep_and_leave_out") return "A line can't be both kept and left out.";
    if (answer.error === "unknown_line" || answer.error === "unknown_skill") {
      return "The resume changed while you chose. Open it again and choose once more.";
    }
    return "Northstar couldn't save your choices. Try again.";
  }
  switch (answer.tailoring) {
    case "tailored":
      return answer.changed
        ? "Saved. Open the resume to see your changes."
        : "Nothing changed: these were already your choices.";
    case "invalid":
      return "Saved, but the new resume failed its own check, so it won't be sent. Try other choices.";
    // NS-430: refused isn't "soon": the tailor can't make a resume for this job now (no resume
    // added, or the job isn't ready), so say so and where to look.
    case "refused":
      return "Saved, but Northstar can't make a resume for this job right now. Check that your resume is added in Settings.";
    // failed: the choices are stored and the next tailoring uses them, so "soon" holds.
    default:
      return "Saved. Northstar will make the new resume soon.";
  }
}
