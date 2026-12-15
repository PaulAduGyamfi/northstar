import { type SQL, sql } from "drizzle-orm";
import { fitScore } from "./fit-schema.js";
import { application, job } from "./schema.js";

export type JobFit = { score: number; band: string };

// Use the same candidate, job and tie-breaker everywhere an application is shown.
// Select only the display fields, never scoring evidence or preferences.
function newest<T>(
  projection: SQL,
  owner: typeof job.candidateId | typeof application.candidateId = application.candidateId,
) {
  return sql<T | null>`(select ${projection} from ${fitScore}
    where ${fitScore.jobId} = ${job.id} and ${fitScore.candidateId} = ${owner}
    order by ${fitScore.scoredAt} desc, ${fitScore.id} limit 1)`;
}

export const latestFit = (column: "score" | "band") => newest(sql`${fitScore[column]}`);
const displayFit = sql`json_build_object('score', ${fitScore.score}, 'band', ${fitScore.band})`;
export const applicationFit = newest<JobFit>(displayFit);
// Direct job events can predate any application.
export const jobFit = newest<JobFit>(displayFit, job.candidateId);
