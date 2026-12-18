import type { DedupeCandidate, JobFields, PreferenceValues } from "@northstar/db";
import { canonicalUrl } from "../fetch.js";
import { type IngestDeps, storeProviderPosting } from "../ingest.js";
import { type JobDataPorts, type JobDataResult, requestJobData } from "./client.js";
import type { JobDataPosting } from "./postings.js";
import { providerQuery } from "./query.js";

// One pass of the job-data provider's poll (NS-527): one `active-ats` request built from Paul's
// stored preferences, then each posting saved through `storeProviderPosting`, which shares
// dedupe and the write path with every other source and never reaches discovery or the
// watchlist (the provider's terms §9.7). Its answer is counts and codes only: never a title,
// place, link or key, so a caller may put all of it on a span.

export type ProviderPassDeps = {
  client: JobDataPorts;
  preferences: () => Promise<PreferenceValues | null>;
  // The jobs dedupe compares against (`readDedupeCandidates`), read once a pass.
  existing: () => Promise<DedupeCandidate[]>;
  // Only the save: no `discover` port is ever part of this pass.
  store: Pick<IngestDeps["store"], "save">;
  // Renews the sourcing lease the caller holds; false when it was lost. Asked after the request
  // and every RENEW_EVERY saves, so a long pass never saves beside another sourcing pass.
  renew?: () => Promise<boolean>;
};

// Saves between lease renewals: well inside the lease's 5 minutes.
export const RENEW_EVERY = 20;

// A client answer other than jobs, passed through by its kind.
type NotJobs = Exclude<JobDataResult["kind"], "jobs" | "expired">;

export type ProviderPassResult =
  | { status: "no_titles" }
  | { status: NotJobs; code?: string }
  | {
      status: "jobs";
      // What the provider answered, and what became of each posting.
      asked: number;
      dropped: number;
      created: number;
      merged: number;
      unchanged: number;
      refused: number;
      failed: number;
      // Postings left unsaved because the lease was lost partway; the next pass asks again.
      unsaved: number;
    };

// Which provider this is, as the database names it (JOB_PROVIDERS).
const PROVIDER = "fantastic_jobs" as const;

// A posting as a source's fields: only what the provider's normalized answer holds. Nothing is
// invented (no requirements, pay or level), and remote only from the posting's own TELECOMMUTE.
export function providerFields(p: JobDataPosting): JobFields {
  return {
    title: p.title,
    company: p.company,
    location: p.places.length === 0 ? null : p.places.join("; "),
    remote: p.remote ? "remote" : null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryPeriod: null,
    seniority: null,
    requirements: [],
    niceToHaves: [],
    applyUrl: p.url,
    ats: null,
    description: p.description,
    postedAt: p.postedAt,
  };
}

export async function providerPass(deps: ProviderPassDeps): Promise<ProviderPassResult> {
  const query = providerQuery(await deps.preferences());
  // No title to ask for: no request, so no quota spent on the provider's whole feed.
  if (query === null) return { status: "no_titles" };
  // Read before the request: once a request is sent (and counted against the quota), nothing
  // that could throw is left before the saves, so a retry never sends a second paid request for
  // a database read that failed.
  const existing = await deps.existing();
  const answer = await requestJobData(deps.client, "active-ats", query);
  if (answer.kind === "expired") return { status: "failed", code: "invalid_answer" };
  if (answer.kind !== "jobs") {
    return answer.kind === "failed"
      ? { status: "failed", code: answer.code }
      : { status: answer.kind };
  }
  const counts = { created: 0, merged: 0, unchanged: 0, refused: 0, failed: 0, unsaved: 0 };
  for (const [i, posting] of answer.postings.entries()) {
    // Still the one sourcing pass? If not, nothing more is saved beside the other one.
    if (i % RENEW_EVERY === 0 && deps.renew && !(await held(deps.renew))) {
      counts.unsaved = answer.postings.length - i;
      break;
    }
    const fields = providerFields(posting);
    try {
      const saved = await storeProviderPosting({ store: deps.store }, existing, {
        provider: PROVIDER,
        providerPostingId: posting.providerId,
        url: posting.url,
        fields,
      });
      // Refused (a bad link or id) or not a job: kept out, and counted as refused.
      if (saved.status === "refused" || saved.status === "not_a_job") {
        counts.refused++;
        continue;
      }
      if (saved.status === "failed") {
        counts.failed++;
        continue;
      }
      counts[saved.status]++;
      // So a later posting in this answer is compared against this one too.
      if (saved.status === "created" || saved.status === "merged") {
        remember(existing, saved.jobId, posting.url, fields);
      }
    } catch {
      // One posting that can't be saved never stops the others; the pass counts it.
      counts.failed++;
    }
  }
  return { status: "jobs", asked: answer.postings.length, dropped: answer.dropped, ...counts };
}

// The saved posting as dedupe sees it, beside the jobs read at the start of the pass.
function remember(existing: DedupeCandidate[], jobId: string, url: string, f: JobFields): void {
  // As the store saved it: tracking parameters removed, so a repeat link matches.
  const source = { url: canonicalUrl(url), ats: null, atsPostingId: null };
  const job = existing.find((j) => j.jobId === jobId);
  if (job) {
    job.sources.push(source);
    return;
  }
  existing.push({
    jobId,
    company: f.company,
    title: f.title,
    location: f.location,
    description: f.description,
    sources: [source],
  });
}

// Whether the lease is still held. A renewal that throws counts as lost, never as a thrown pass:
// the request was already sent, and a retry would spend another.
async function held(renew: () => Promise<boolean>): Promise<boolean> {
  try {
    return await renew();
  } catch {
    return false;
  }
}
