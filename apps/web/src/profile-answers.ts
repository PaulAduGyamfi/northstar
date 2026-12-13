import { z } from "zod";

export const ProfileAnswersBody = z.object({
  items: z.array(
    z.object({ canonicalId: z.string(), question: z.string(), text: z.string().nullable() }),
  ),
});
export type ProfileAnswer = z.infer<typeof ProfileAnswersBody>["items"][number];

// A local draft file changes only known questions and is never uploaded as a file.
export function importedAnswers(
  raw: unknown,
  items: ProfileAnswer[],
): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const known = new Set(items.map((item) => item.canonicalId));
  const entries = Object.entries(raw).filter(
    ([key, value]) =>
      known.has(key) &&
      typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= 5000,
  ) as [string, string][];
  return entries.length === 0 ? null : Object.fromEntries(entries);
}
