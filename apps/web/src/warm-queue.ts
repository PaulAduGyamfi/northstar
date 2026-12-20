import { z } from "zod";

// Warm paths in the queue (NS-570, OUT-003): how many people Paul knows at a queued job's
// company, from `GET /network/queue` (counts only, never names), and a link to the application's
// own "People to write to" section, where he picks someone to write to (NS-538). Nothing drafts,
// files or sends from the queue.

export const WarmQueueBody = z.object({
  warm: z.array(z.object({ applicationId: z.string(), people: z.number().int().positive() })),
});

// The counts by application, for the rows. A failed read gives none: the flag is a suggestion,
// never a claim that nobody is there.
export function warmByApplication(
  body: z.infer<typeof WarmQueueBody> | null,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const w of body?.warm ?? []) out[w.applicationId] = w.people;
  return out;
}

export function warmWords(people: number): string {
  return people === 1 ? "You know 1 person there" : `You know ${people} people there`;
}

export const ASK_FIRST = "Ask them first";

// The application's "People to write to" section (`#outreach-people` on its page).
export function askFirstHref(applicationId: string): string {
  return `/pipeline/${encodeURIComponent(applicationId)}#outreach-people`;
}
