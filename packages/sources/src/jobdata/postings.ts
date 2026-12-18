import { z } from "zod";
import { termsFor } from "../terms.js";

// The job-data provider's answers (NS-514), parsed into Northstar's own shape. Only the fields
// below ever leave this file: never the raw answer, an `ai_*` field (terms §1.4: they "may contain
// inaccuracies"), an `org_*` field or a hiring manager's name or email. Zod drops every field it
// isn't told about. The text is the employer's posting: untrusted, never an instruction.

const MAX_TEXT = 200_000;

// One job as the provider documents it, reading only what Northstar keeps.
const ProviderJob = z.object({
  id: z.number().int().nonnegative(),
  title: z.string().min(1).max(500),
  organization: z.string().max(500).nullish(),
  url: z.string().max(2_000),
  date_posted: z.string().nullish(),
  date_created: z.string(),
  date_valid_through: z.string().nullish(),
  locations_normalized: z.array(z.string().max(300)).nullish(),
  location_type: z.string().nullish(),
  source_type: z.string(),
  description_text: z.string().max(MAX_TEXT).nullish(),
});

// What a caller gets: the employer's own posting link and plain facts.
export type JobDataPosting = {
  providerId: string;
  title: string;
  company: string | null;
  url: string;
  postedAt: Date | null;
  createdAt: Date;
  validThrough: Date | null;
  places: string[];
  remote: boolean;
  description: string | null;
};

export type ParsedJobs = { postings: JobDataPosting[]; dropped: number };

const when = (raw: string | null | undefined): Date | null => {
  if (!raw) return null;
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? null : at;
};

// The posting's own link, kept only when https and on a site Northstar may read (ADR-0003).
function postingUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return termsFor(url.href).terms === "prohibited" ? null : url.href;
}

// One job, or null when it must not be kept: not from a career site, no usable link or no date.
function normalize(job: z.infer<typeof ProviderJob>): JobDataPosting | null {
  // The career-site feed only (terms: never the job-board resale).
  if (job.source_type !== "ats") return null;
  const url = postingUrl(job.url);
  const createdAt = when(job.date_created);
  if (!url || !createdAt) return null;
  const company = job.organization?.trim() || null;
  return {
    providerId: String(job.id),
    title: job.title.trim(),
    company,
    url,
    postedAt: when(job.date_posted),
    createdAt,
    validThrough: when(job.date_valid_through),
    places: (job.locations_normalized ?? []).map((p) => p.trim()).filter((p) => p !== ""),
    // The provider's "TELECOMMUTE" is the posting's own schema.org value, not its ai_* guess.
    remote: job.location_type === "TELECOMMUTE",
    description: job.description_text?.trim() || null,
  };
}

// A jobs answer: a JSON array. Anything else refuses the whole answer; one bad job is dropped.
export function parseJobs(body: unknown): ParsedJobs | null {
  if (!Array.isArray(body)) return null;
  const postings: JobDataPosting[] = [];
  let dropped = 0;
  for (const item of body) {
    const job = ProviderJob.safeParse(item);
    const posting = job.success ? normalize(job.data) : null;
    if (posting) postings.push(posting);
    else dropped++;
  }
  return { postings, dropped };
}

// An expired-jobs answer: a JSON array of the provider's ids, as strings.
export function parseExpiredIds(body: unknown): string[] | null {
  const ids = z.array(z.number().int().nonnegative()).safeParse(body);
  return ids.success ? ids.data.map(String) : null;
}
