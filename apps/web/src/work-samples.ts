import { z } from "zod";

export const SAMPLE_KINDS = {
  sample: "Work sample",
  portfolio: "Portfolio",
  case_study: "Case study",
  certification: "Certification",
  writing: "Writing",
  commit: "GitHub commit",
  pull: "GitHub pull request",
} as const;
export const WorkSamplesBody = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid(),
        sample: z.object({
          kind: z.enum(Object.keys(SAMPLE_KINDS) as (keyof typeof SAMPLE_KINDS)[]),
          title: z.string().min(1).max(100),
          contribution: z.string().min(1).max(300),
          skills: z.array(z.string().max(50)).max(8),
          url: z
            .url({ protocol: /^https$/ })
            .max(500)
            .nullable(),
        }),
      }),
    )
    .max(50),
});
export type SampleList = z.infer<typeof WorkSamplesBody>["items"];

export function sampleError(error?: string) {
  if (error === "duplicate")
    return "You already added this link. Remove the old sample first to replace it.";
  if (error === "limit") return "You have 50 samples. Remove one to make room.";
  if (error === "stale") return "That sample changed. Reload the page and try again.";
  if (error === "invalid_input")
    return "Check your link and text. Use a plain https link with no extra codes or passwords.";
  return "We couldn't confirm that change. Reload the page to check.";
}
