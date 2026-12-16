import { employerJobUrl } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { job, jobSource, postingCheck } from "./schema.js";

// A capture can add a canonicalized source while the lookup still has
// tracking parameters. Use lookup results only when no usable source exists.
type Links = { sources: string[]; recovered: string[] };
export const linkedInSources = sql`case
  when ${job.url} ~* '^https?://([a-z0-9-]+[.])*(linkedin[.]com|lnkd[.]in)[.]?([:/?#]|$)'
  then jsonb_build_object(
    'sources', array(select ${jobSource.url} from ${jobSource}
      where ${jobSource.candidateId} = ${job.candidateId} and ${jobSource.jobId} = ${job.id}),
    'recovered', array(select ${postingCheck.employerUrl} from ${postingCheck}
      where ${postingCheck.candidateId} = ${job.candidateId} and ${postingCheck.jobId} = ${job.id}))
  end`.mapWith(
  (links: Links | null) =>
    links && (links.sources.some((url) => employerJobUrl(url)) ? links.sources : links.recovered),
);

// A direct link and its safety/go wrapper can denote the same job. Never
// guess between distinct destinations or treat the form's apply URL as a posting.
export function postingUrl(original: string, sources: string[] | null): string {
  if (sources === null) return original;
  const urls = new Set([original, ...sources].map(employerJobUrl).filter((url) => url !== null));
  return urls.size === 1 ? (urls.values().next().value ?? original) : original;
}
