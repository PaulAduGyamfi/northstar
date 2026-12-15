import type { readAlertPage } from "@northstar/db";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { endpoint } from "./endpoint.js";

const State = z.enum([
  "connected",
  "connect",
  "reconnect",
  "setup",
  "reads_paused",
  "feeds_paused",
]);
type Page = Awaited<ReturnType<typeof readAlertPage>>;
export function linkedInJobs(
  read: (page: number) => Promise<Page & { state: z.infer<typeof State> }>,
) {
  return endpoint({
    method: "GET",
    path: "/jobs/linkedin",
    auth: "session",
    input: z.object({
      page: z
        .string()
        .regex(/^[1-9]\d{0,5}$/)
        .optional(),
    }),
    output: z.object({
      state: State,
      more: z.boolean(),
      jobs: z.array(
        z.object({
          title: z.string(),
          company: z.string(),
          location: z.string(),
          seen: z.iso.datetime(),
          postingId: z.string().regex(/^[1-9]\d{0,19}$/),
          jobId: z.uuid().nullable(),
          closed: z.boolean(),
        }),
      ),
    }),
    handler: async ({ page }) => {
      try {
        const result = await read(Number(page ?? 1));
        return {
          ok: true,
          body: {
            state: result.state,
            more: result.more,
            jobs: result.jobs.map((row) => ({
              title: postingText(row.title),
              company: postingText(row.company),
              location: postingText(row.location),
              seen: row.seen.toISOString(),
              postingId: row.postingId,
              jobId: row.jobId,
              closed: row.closed,
            })),
          },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
}
