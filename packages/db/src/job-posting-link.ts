import { employerJobUrl } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { job, jobSource } from "./schema.js";

// Only LinkedIn-first jobs need alternate links. A later extension capture
// adds a source without changing the job URL used for dedupe and submission.
export const linkedInSources = sql<string[] | null>`case
  when ${job.url} ~* '^https?://([a-z0-9-]+[.])*(linkedin[.]com|lnkd[.]in)[.]?([:/?#]|$)'
  then array(select ${jobSource.url} from ${jobSource}
    where ${jobSource.candidateId} = ${job.candidateId} and ${jobSource.jobId} = ${job.id})
  end`;

// A direct link and its safety/go wrapper can denote the same job. Never
// guess between distinct destinations or treat the form's apply URL as a posting.
export function postingUrl(original: string, sources: string[] | null): string {
  if (sources === null) return original;
  const urls = new Set([original, ...sources].map(employerJobUrl).filter((url) => url !== null));
  return urls.size === 1 ? (urls.values().next().value ?? original) : original;
}
