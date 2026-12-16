import { z } from "zod";
import { apiFetch } from "./client-fetch";

// The signed-in reader decides which exact fields can share an answer. A change to
// any prompt, choice or job in the group invalidates the id reviewed by the user.
export const Reuse = z.object({
  id: z.string().min(1),
  scope: z.string().min(1),
  hint: z.string().optional(),
  count: z.number().int().positive(),
});
const CommonQuestionShape = Reuse.omit({ count: true }).extend({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).nonempty().optional(),
  maxLength: z.number().int().positive().nullable().optional(),
  jobs: z
    .array(
      z.object({
        applicationId: z.uuid(),
        company: z.string().nullable(),
        jobTitle: z.string().nullable(),
      }),
    )
    .refine((jobs) => new Set(jobs.map((job) => job.applicationId)).size === jobs.length),
});
export type CommonQuestion = z.infer<typeof CommonQuestionShape>;
export const CommonQuestionsBody = z
  .object({ items: z.array(CommonQuestionShape) })
  .transform(({ items }) => ({
    items: items
      .filter((item) => item.jobs.length > 1)
      .sort((a, b) => b.jobs.length - a.jobs.length),
  }));

const Saved = z
  .object({
    saved: z.literal(true),
    matched: z.number().int().positive(),
    started: z.number().int().nonnegative(),
    stillWaiting: z.number().int().nonnegative().optional(),
  })
  .refine((reply) => reply.started <= reply.matched && (reply.stillWaiting ?? 0) <= reply.matched);
export type CommonResult = Omit<z.infer<typeof Saved>, "saved">;

export function commonResult({ matched, started, stillWaiting }: CommonResult): string {
  const saved =
    matched === 1
      ? "Saved for this job and future matches."
      : `Saved for ${matched} jobs and future matches.`;
  const pickup = !started
    ? "Northstar will check again when it can start."
    : matched === 1
      ? "Northstar was asked to try this job again."
      : started < matched
        ? `Northstar was asked to retry ${started} of ${matched} jobs. It will check the rest when it can start.`
        : `Northstar was asked to retry all ${matched} jobs.`;
  const remaining =
    stillWaiting === undefined
      ? ""
      : stillWaiting === 0
        ? "No more questions right now."
        : stillWaiting === 1
          ? "1 job still needs answers."
          : `${stillWaiting} jobs still need answers.`;
  return [saved, pickup, remaining].filter(Boolean).join(" ");
}

export const COMMON_ERROR = {
  invalid: "This answer does not fit all matching forms. Check the format or save it for one job.",
  signed_out: "You are signed out. Sign in again to save.",
  changed: "The question or the jobs changed. Check the latest list before saving.",
  unknown: "We could not confirm the save. Check your saved answers before trying again.",
};

type Outcome = ({ kind: "saved" } & CommonResult) | { kind: keyof typeof COMMON_ERROR };

// Used only after explicit consent. Never send a second write to guess whether
// the first one worked. A missing reply can mean the answer is already stored.
export async function saveCommonAnswer(
  id: string,
  text: string,
  post = apiFetch,
): Promise<Outcome> {
  try {
    const response = await post("/api/applications/common-answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, text, remember: true }),
    });
    if (response.status === 409) return { kind: "changed" };
    if (response.status === 401) return { kind: "signed_out" };
    if (response.status === 400) return { kind: "invalid" };
    if (response.ok) {
      const parsed = Saved.safeParse(await response.json());
      if (parsed.success)
        return {
          kind: "saved",
          matched: parsed.data.matched,
          started: parsed.data.started,
          stillWaiting: parsed.data.stillWaiting,
        };
    }
  } catch {
    /* Keep the answer visible and ask the user to check. */
  }
  return { kind: "unknown" };
}
