import type { DismissResult, DuplicateSuggestionItem } from "@northstar/db";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Saved jobs that look like the same role (NS-284, #469 item 3), behind Paul's session: the pairs
// job embeddings suggested (listDuplicateSuggestions, dismissed ones left out) and Paul's "Not the
// same job". Titles and companies come from postings (untrusted): they pass postingText. Nothing
// here merges, edits or deletes a job, and no similarity text or vector leaves the API.

export type DuplicatesPorts = {
  list: () => Promise<DuplicateSuggestionItem[]>;
  dismiss: (suggestionId: string) => Promise<DismissResult>;
};

const Job = z.object({
  jobId: z.string(),
  title: z.string().nullable(),
  company: z.string().nullable(),
});

export function duplicateEndpoints(ports: DuplicatesPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/jobs/duplicates",
    auth: "session",
    input: z.object({}),
    output: z.object({
      pairs: z.array(
        z.object({
          suggestionId: z.string(),
          // How alike, as a whole percent.
          alike: z.number().int().min(0).max(100),
          jobs: z.tuple([Job, Job]),
        }),
      ),
    }),
    handler: async () => {
      let items: DuplicateSuggestionItem[];
      try {
        items = await ports.list();
      } catch {
        // Never the database's message.
        return { ok: false, status: 503, error: "unavailable" };
      }
      const shown = (j: DuplicateSuggestionItem["jobs"][number]) => ({
        jobId: j.jobId,
        title: j.title === null ? null : postingText(j.title),
        company: j.company === null ? null : postingText(j.company),
      });
      return {
        ok: true,
        body: {
          pairs: items.map((i) => ({
            suggestionId: i.suggestionId,
            alike: Math.round(i.similarity * 100),
            jobs: [shown(i.jobs[0]), shown(i.jobs[1])] as [
              ReturnType<typeof shown>,
              ReturnType<typeof shown>,
            ],
          })),
        },
      };
    },
  });
  // "Not the same job": one dismissal for one of Paul's suggestions (dismissDuplicateSuggestion).
  const dismiss = endpoint({
    method: "POST",
    path: "/jobs/duplicates/dismiss",
    auth: "session",
    input: z.object({ suggestionId: z.uuid() }),
    output: z.object({ result: z.enum(["dismissed", "already"]) }),
    handler: async ({ suggestionId }) => {
      let answer: DismissResult;
      try {
        answer = await ports.dismiss(suggestionId);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (!answer.ok) return { ok: false, status: 404, error: "not_found" };
      return { ok: true, body: { result: answer.status } };
    },
  });
  return [list, dismiss];
}
