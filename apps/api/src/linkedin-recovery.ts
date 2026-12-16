import {
  type Db,
  employerSourceJobs,
  knownLinkedInUrl,
  pendingLinkedInDetails,
  readJobDetail,
  unscoredLinkedInJobs,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import {
  dbPollGuard,
  detectAts,
  type Extraction,
  type FetchDeps,
  postingFetch,
  readEmployerPosting,
} from "@northstar/sources";
import { trace } from "@opentelemetry/api";
import type { RecoveryContext } from "./alert-link-scan.js";
import { employerPostingKey, sameRole } from "./linkedin-job-key.js";
import {
  importLinkedInPosting,
  type PostingDetails,
  postingSource,
  scoreJobs,
} from "./linkedin-posting.js";

type Pending = Awaited<ReturnType<typeof pendingLinkedInDetails>>[number];
const BATCH = 32;
const PARALLEL = 3;

// The company and role on a manually supplied link must not conflict with
// the alert. Lever and Ashby return board slugs as their company names.
function compatible(item: Pending, data: Extraction) {
  const fields = data.fields;
  const slug = data.method === "ats_api" && (data.ats === "ashby" || data.ats === "lever");
  const company = (slug && item.company) || fields.company || item.company;
  const title = fields.title || item.title;
  if (!title || !company || !fields.description) return null;
  if (
    !sameRole({ title, company }, { title: item.title ?? title, company: item.company ?? company })
  )
    return null;
  return { ...data, fields: { ...fields, title, company } };
}

async function publicPosting(
  db: Db,
  owner: CandidateId,
  url: string,
  signal: AbortSignal,
  transport: (signal: AbortSignal) => FetchDeps,
) {
  const ats = detectAts(url)?.ats;
  const guard = dbPollGuard(db, owner);
  const dependency = `source:${ats}:details`;
  if (ats && !(await guard.isOn(`source:${ats}`))) return null;
  const admission = ats ? await guard.acquire(dependency) : null;
  if (admission && !admission.allowed) return null;
  let failed = false;
  try {
    const web = transport(signal);
    return await readEmployerPosting(
      {
        now: () => new Date(),
        signal,
        resolve: web.resolve,
        async fetch(input, init) {
          try {
            const res = await web.fetch(input, init);
            failed = res.status === 429 || res.status >= 500;
            return res;
          } catch (error) {
            failed = !signal.aborted;
            throw error;
          }
        },
      },
      url,
    );
  } finally {
    if (admission)
      await guard.report(
        dependency,
        failed ? { ok: false, error: "PostingUnavailable" } : { ok: true },
        admission.probe ? admission.probeToken : null,
      );
  }
}

// Use indexed URL/ATS lookups before making a public read. Never copy an
// unrelated description just because another job has the same role name.
async function recoverOne(
  db: Db,
  owner: CandidateId,
  item: Pending,
  context: RecoveryContext,
  read: (url: string) => Promise<Extraction | null>,
) {
  const key = employerPostingKey(item.url);
  if (!key) return false;
  const sources = await employerSourceJobs(db, owner, postingSource(item.url));
  const [source] = sources;
  let details: Extraction | PostingDetails | null = null;
  if (source) {
    if (sources.length > 1 || source.removed || employerPostingKey(source.sourceUrl) !== key)
      return false;
    const job = await readJobDetail(db, owner, source.jobId);
    if (!job || job.closed) return false;
    if (job.status === "ready" && job.description && job.company && job.title) {
      if (!sameRole(job, item)) return false;
      details = { description: job.description, title: job.title, company: job.company };
    }
  }
  // Chrome or the board poll may have just filled this job. Read only the
  // still-current employer URL and recheck it before saving the response.
  const current = async () =>
    (await knownLinkedInUrl(db, owner, item.postingId, new Date())) === item.url;
  if (!details) {
    if (!(await current()) || !(await context.allowed())) return false;
    const data = await read(item.url);
    details = data && compatible(item, data);
  }
  if (!details || !(await current()) || !(await context.allowed())) return false;
  const result = await importLinkedInPosting(
    db,
    owner,
    item.postingId,
    item.url,
    new Date(),
    details,
  );
  return !!result.saved;
}

// One pass per manual Check now. Do not block the click, Gmail or Chrome
// on any particular employer. Process a bounded page at a time, publishing
// each completed posting immediately. Never submit or prepare an application.
export async function recoverLinkedInJobs(
  db: Db,
  owner: CandidateId,
  context: RecoveryContext,
  transport: (signal: AbortSignal) => FetchDeps = postingFetch,
) {
  if (!(await context.allowed())) return;
  // Finish unrelated postings even if one save fails. Keep details out
  // of diagnostics and surface an incomplete run once all work settles.
  let failed = false;
  function onError(error: unknown) {
    if (context.signal.aborted) return;
    failed = true;
    trace
      .getActiveSpan()
      ?.setAttribute("recovery.error", error instanceof Error ? error.name : "Error");
  }
  const retryScores = async () => {
    for (const jobId of await unscoredLinkedInJobs(db, owner, new Date())) {
      if (!(await context.allowed())) return;
      try {
        const scored = await scoreJobs(db, owner, jobId);
        if (scored.status !== "done") return;
        context.report(scored.counts.jobs > 0);
      } catch (error) {
        onError(error);
        context.report(false);
      }
    }
  };
  const recoverDetails = async () => {
    const attempted: string[] = [];
    while (await context.allowed()) {
      const batch = await pendingLinkedInDetails(db, owner, new Date(), BATCH, attempted);
      if (!batch.length) return;
      // Two LinkedIn IDs can name the very same company posting. Share
      // the response for this page only and verify each role separately.
      const requests = new Map<string, Promise<Extraction | null>>();
      function read(url: string) {
        const request =
          requests.get(url) ?? publicPosting(db, owner, url, context.signal, transport);
        requests.set(url, request);
        return request;
      }
      const work = async () => {
        for (let item = batch.shift(); item; item = batch.shift()) {
          if (!(await context.allowed())) return;
          attempted.push(item.postingId);
          try {
            context.report(await recoverOne(db, owner, item, context, read));
          } catch (error) {
            onError(error);
            context.report(false);
          }
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, () => work().catch(onError)));
      if (batch.length) return;
    }
  };
  await Promise.all([retryScores().catch(onError), recoverDetails().catch(onError)]);
  if (failed) throw new Error("Could not finish recovering saved jobs");
}
