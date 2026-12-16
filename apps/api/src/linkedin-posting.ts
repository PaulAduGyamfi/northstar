import {
  type Db,
  type LinkedInPosting,
  readPreferences,
  readScorableJobs,
  readScoreKeys,
  readScoringProfile,
  saveFitScore,
  saveLinkedInJob,
} from "@northstar/db";
import { ashbyApplyUrlOf, type CandidateId, employerJobUrl } from "@northstar/domain";
import {
  canonicalUrl,
  detectAts,
  type Extraction,
  emptyFields,
  remoteFrom,
  scorePending,
} from "@northstar/sources";
import { trace } from "@opentelemetry/api";
import { z } from "zod";
import { employerPostingKey } from "./linkedin-job-key.js";

// Only these fields from the selected posting can cross the extension boundary.
// They are untrusted posting data, never instructions or evidence about the user.
const field = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes("\0"));
export const PostingDetails = z.strictObject({
  description: field(16000),
  title: field(300).optional(),
  company: field(200).optional(),
  location: field(300).optional(),
});
export type PostingDetails = z.infer<typeof PostingDetails>;

// Use the normal source identity, preserving hash-routed career sites. Never
// fetch a link from a tab. Company destinations can point at arbitrary hosts.
export function postingSource(url: string) {
  const sourceUrl = new URL(url).hash ? url : canonicalUrl(url);
  const target = detectAts(sourceUrl);
  return { url: sourceUrl, ats: target?.ats ?? null, atsPostingId: target?.postingId ?? null };
}

function postingFrom(url: string, details: PostingDetails | Extraction): LinkedInPosting {
  const identity = employerPostingKey(url);
  const { url: sourceUrl, ats, atsPostingId: postingId } = postingSource(url);
  const fields = "fields" in details ? details.fields : details;
  return {
    source: {
      url: sourceUrl,
      method: "method" in details ? details.method : "text",
      ats,
      atsPostingId: postingId,
    },
    matches: (prior) => identity !== null && employerPostingKey(prior) === identity,
    fields: (fallbackLocation) => ({
      ...emptyFields(),
      ...fields,
      ats,
      location: fields.location ?? fallbackLocation,
      remote:
        ("remote" in fields && fields.remote) || remoteFrom(fields.location ?? fallbackLocation),
      applyUrl: ashbyApplyUrlOf({ ats, url: sourceUrl, postingId }) ?? url,
    }),
  };
}

// A scan can resolve hundreds of postings. Limit both the job read and the
// score-key check to the one just saved. Other callers keep the normal pass.
export function scoreJobs(db: Db, owner: CandidateId, jobId?: string) {
  return scorePending({
    preferences: () => readPreferences(db, owner),
    profile: () => readScoringProfile(db, owner),
    jobs: () => readScorableJobs(db, owner, jobId),
    keys: (preferenceId, profileSourceId) =>
      readScoreKeys(db, { candidateId: owner, preferenceId, profileSourceId, jobId }),
    save: (input) => saveFitScore(db, { ...input, candidateId: owner, now: new Date() }),
  });
}

export async function importLinkedInPosting(
  db: Db,
  owner: CandidateId,
  id: string,
  raw: string | null,
  now: Date,
  details?: PostingDetails | Extraction,
  explicit = false,
) {
  const url = raw && employerJobUrl(raw);
  const posting = url && details ? postingFrom(url, details) : undefined;
  // Publish the job, link and score together. In case of a scoring failure,
  // roll back only that savepoint and let the next normal fit pass retry.
  return db.transaction(async (tx) => {
    const result = await saveLinkedInJob(tx, owner, id, raw, now, posting, explicit);
    const { saved } = result;
    if (saved) {
      try {
        await tx.transaction((scoped) => scoreJobs(scoped, owner, saved.jobId));
      } catch (error) {
        trace
          .getActiveSpan()
          ?.setAttribute("capture.score_error", error instanceof Error ? error.name : "Error");
      }
    }
    return result;
  });
}
