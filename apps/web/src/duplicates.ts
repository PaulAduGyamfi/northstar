import { z } from "zod";

// Saved jobs that look like the same job (NS-284, #469 item 3): the API's pairs and the plain
// words the Jobs page shows them in, with "Not the same job". Titles and companies come from job
// postings: the API has already cleaned them, and the page shows them as text only. Nothing here
// merges, edits or deletes a job.

const PairJob = z.object({
  jobId: z.string(),
  title: z.string().nullable(),
  company: z.string().nullable(),
  application: z.object({ id: z.string(), status: z.string() }).nullable().optional(),
});

export const DuplicatesBody = z.object({
  pairs: z.array(
    z.object({
      suggestionId: z.string(),
      alike: z.number(),
      jobs: z.tuple([PairJob, PairJob]),
    }),
  ),
});
export type DuplicatesBody = z.infer<typeof DuplicatesBody>;

export const DUPLICATES_HEADING = "These look like the same job";
export const DUPLICATES_INTRO =
  "Check both listings, then mark matching roles as the same job. Northstar keeps both records and avoids adding the same role to its queue twice. Existing applications stay as they are.";
export const NOT_SAME_BUTTON = "Not the same job";

export type PairRow = {
  key: string;
  suggestionId: string;
  first: string;
  second: string;
  alike: string;
  jobs: DuplicatesBody["pairs"][number]["jobs"];
};

// One job as a line: its title, then its company when known.
function jobWords(j: z.infer<typeof PairJob>): string {
  const title = j.title ?? "Job without a title";
  return j.company === null ? title : `${title} at ${j.company}`;
}

export function pairRow(pair: DuplicatesBody["pairs"][number]): PairRow {
  return {
    key: pair.suggestionId,
    jobs: pair.jobs,
    suggestionId: pair.suggestionId,
    first: jobWords(pair.jobs[0]),
    second: jobWords(pair.jobs[1]),
    alike: `${pair.alike}% alike`,
  };
}

// What "Not the same job" came to, from the API's result or error code.
export function notSameWords(code: unknown): string {
  if (code === "dismissed" || code === "already") {
    return "Got it. Northstar won't show this pair again.";
  }
  if (code === "already_resolved")
    return "This pair was already resolved. Reload to see its current state.";
  if (code === "not_found") return "Northstar can't find this pair now.";
  return "Northstar couldn't save that. Try again.";
}
